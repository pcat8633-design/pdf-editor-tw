//! 本機模型管理器（Rust 版，與 src/model-manager.js 同規格）。
//!
//! - HuggingFace 公開 API 搜尋 GGUF 模型、列 repo 內 GGUF 檔案與大小
//! - 下載（進度/速度/取消/Range 斷點續傳 .part 檔）、gated 帶 HF token
//! - 偵測並啟動 llama-server（llama.cpp，OpenAI 相容 /v1，預設 port 8080）
//!   或偵測本機 Ollama（預設 localhost:11434）pull/run
//! - 啟動後回傳要寫入偏好設定的 llm* 欄位，總結/翻譯直接可用
//! HF token 只存本機偏好設定、只放 Authorization 標頭，不寫 log、
//! 不出現在錯誤訊息（redact_token 保底遮罩）。
//! 下載重導向手動跟隨：跨 host 時移除 Authorization（HF resolve 會
//! 302 到 CDN 簽名網址，帶 token 過去可能被拒）。

use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

pub const HF_DEFAULT_BASE: &str = "https://huggingface.co";
pub const LLAMA_DEFAULT_PORT: u64 = 8080;
pub const OLLAMA_DEFAULT_URL: &str = "http://localhost:11434";

/// 推薦清單（與 JS 版 RECOMMENDED 同步；大小為約略值，
/// 實際以下載前即時抓取的檔案大小與授權為準）。
pub fn recommended_json() -> Value {
    json!([
        {
            "repoId": "Qwen/Qwen2.5-1.5B-Instruct-GGUF",
            "fileName": "qwen2.5-1.5b-instruct-q4_k_m.gguf",
            "label": "Qwen2.5 1.5B Instruct（Q4_K_M）",
            "sizeBytesApprox": 1_000_000_000u64, "ramGb": 4, "license": "apache-2.0",
            "ollamaModel": "qwen2.5:1.5b",
            "note": "最輕量，舊電腦也能跑；總結品質普通，適合先試流程。"
        },
        {
            "repoId": "Qwen/Qwen2.5-3B-Instruct-GGUF",
            "fileName": "qwen2.5-3b-instruct-q4_k_m.gguf",
            "label": "Qwen2.5 3B Instruct（Q4_K_M）",
            "sizeBytesApprox": 2_000_000_000u64, "ramGb": 8, "license": "qwen-research",
            "ollamaModel": "qwen2.5:3b",
            "note": "速度與品質平衡，繁中表現不錯；授權為 Qwen Research（非商用條款，下載前請確認）。"
        },
        {
            "repoId": "bartowski/Qwen2.5-7B-Instruct-GGUF",
            "fileName": "Qwen2.5-7B-Instruct-Q4_K_M.gguf",
            "label": "Qwen2.5 7B Instruct（Q4_K_M）",
            "sizeBytesApprox": 4_700_000_000u64, "ramGb": 16, "license": "apache-2.0",
            "ollamaModel": "qwen2.5:7b",
            "note": "推薦主力：繁中總結/翻譯品質明顯較好；8GB 記憶體可跑但較慢。"
        },
        {
            "repoId": "bartowski/Phi-3.5-mini-instruct-GGUF",
            "fileName": "Phi-3.5-mini-instruct-Q4_K_M.gguf",
            "label": "Phi-3.5 mini Instruct（Q4_K_M）",
            "sizeBytesApprox": 2_400_000_000u64, "ramGb": 8, "license": "mit",
            "ollamaModel": "phi3.5",
            "note": "MIT 授權、英文推理強；繁中略遜 Qwen 系列。"
        }
    ])
}

/* ---------- 純函式 ---------- */

pub fn format_bytes(n: Option<u64>) -> String {
    let n = match n {
        Some(v) => v,
        None => return "未知大小".into(),
    };
    if n < 1024 {
        return format!("{} B", n);
    }
    let units = ["KB", "MB", "GB", "TB"];
    let mut v = n as f64 / 1024.0;
    let mut i = 0;
    while v >= 1024.0 && i < units.len() - 1 {
        v /= 1024.0;
        i += 1;
    }
    if v >= 100.0 {
        format!("{:.0} {}", v, units[i])
    } else {
        format!("{:.1} {}", v, units[i])
    }
}

pub fn quant_of(file_name: &str) -> String {
    let upper = file_name.to_uppercase();
    for q in [
        "IQ1_S", "IQ1_M", "IQ2_XXS", "IQ2_XS", "IQ2_S", "IQ2_M", "IQ3_XXS", "IQ3_XS",
        "IQ3_S", "IQ3_M", "IQ4_XS", "IQ4_NL", "Q2_K", "Q3_K_S", "Q3_K_M", "Q3_K_L",
        "Q4_0", "Q4_1", "Q4_K_S", "Q4_K_M", "Q5_0", "Q5_1", "Q5_K_S", "Q5_K_M",
        "Q6_K", "Q8_0", "F16", "F32", "BF16",
    ] {
        if upper.contains(q) {
            return q.to_string();
        }
    }
    String::new()
}

pub fn license_of(model: &Value) -> String {
    if let Some(lic) = model.pointer("/cardData/license") {
        if let Some(s) = lic.as_str() {
            return s.to_string();
        }
        if let Some(arr) = lic.as_array() {
            let parts: Vec<&str> = arr.iter().filter_map(|v| v.as_str()).collect();
            if !parts.is_empty() {
                return parts.join(", ");
            }
        }
    }
    if let Some(tags) = model.get("tags").and_then(|v| v.as_array()) {
        for t in tags {
            if let Some(s) = t.as_str() {
                if let Some(rest) = s.strip_prefix("license:") {
                    return rest.to_string();
                }
            }
        }
    }
    String::new()
}

pub fn parse_search_results(json: &Value) -> Value {
    let arr = match json.as_array() {
        Some(a) => a,
        None => return json!([]),
    };
    let out: Vec<Value> = arr
        .iter()
        .filter(|m| m.get("id").and_then(|v| v.as_str()).is_some())
        .map(|m| {
            json!({
                "id": m["id"].as_str().unwrap_or(""),
                "downloads": m.get("downloads").and_then(|v| v.as_u64()).unwrap_or(0),
                "likes": m.get("likes").and_then(|v| v.as_u64()).unwrap_or(0),
                "license": license_of(m),
                "gated": m.get("gated").cloned().unwrap_or(json!(false)),
                "pipelineTag": m.get("pipeline_tag").and_then(|v| v.as_str()).unwrap_or(""),
                "lastModified": m.get("lastModified").and_then(|v| v.as_str()).unwrap_or(""),
            })
        })
        .collect();
    Value::Array(out)
}

pub fn parse_model_files(json: &Value) -> Value {
    let mut files: Vec<Value> = json
        .get("siblings")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|s| {
                    let name = s.get("rfilename").and_then(|v| v.as_str())?;
                    if !name.to_lowercase().ends_with(".gguf") {
                        return None;
                    }
                    Some(json!({
                        "name": name,
                        "size": s.get("size").and_then(|v| v.as_u64()),
                        "quant": quant_of(name),
                    }))
                })
                .collect()
        })
        .unwrap_or_default();
    files.sort_by_key(|f| f.get("size").and_then(|v| v.as_u64()).unwrap_or(0));
    json!({
        "id": json.get("id").and_then(|v| v.as_str()).unwrap_or(""),
        "license": license_of(json),
        "gated": json.get("gated").cloned().unwrap_or(json!(false)),
        "downloads": json.get("downloads").and_then(|v| v.as_u64()).unwrap_or(0),
        "likes": json.get("likes").and_then(|v| v.as_u64()).unwrap_or(0),
        "files": files,
    })
}

fn enc_segment(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' => {
                out.push(b as char)
            }
            _ => out.push_str(&format!("%{:02X}", b)),
        }
    }
    out
}

fn enc_path(s: &str) -> String {
    s.split('/').map(enc_segment).collect::<Vec<_>>().join("/")
}

pub fn build_search_url(api_base: &str, search: &str, sort: &str, limit: u64) -> String {
    let base = if api_base.is_empty() { HF_DEFAULT_BASE } else { api_base }
        .trim_end_matches('/');
    let sort = if ["downloads", "likes", "lastModified"].contains(&sort) {
        sort
    } else {
        "downloads"
    };
    let limit = limit.clamp(1, 100);
    format!(
        "{}/api/models?search={}&filter=gguf&sort={}&direction=-1&limit={}&full=true",
        base,
        enc_segment(search),
        sort,
        limit
    )
}

pub fn valid_repo_id(repo_id: &str) -> bool {
    let parts: Vec<&str> = repo_id.split('/').collect();
    parts.len() == 2
        && parts.iter().all(|p| {
            !p.is_empty()
                && p.chars().next().map(|c| c.is_ascii_alphanumeric()).unwrap_or(false)
                && p.chars()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
        })
}

pub fn valid_file_name(file_name: &str) -> bool {
    !file_name.is_empty()
        && !file_name.contains('\\')
        && !file_name.starts_with('/')
        && file_name.to_lowercase().ends_with(".gguf")
        && file_name
            .split('/')
            .all(|seg| !seg.is_empty() && seg != "." && seg != "..")
}

pub fn local_model_path(dir: &Path, repo_id: &str, file_name: &str) -> PathBuf {
    let folder: String = repo_id
        .chars()
        .map(|c| if "\\/:*?\"<>|".contains(c) { '_' } else { c })
        .collect();
    let base = Path::new(file_name)
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| file_name.to_string());
    dir.join(folder).join(base)
}

pub fn redact_token(text: &str, token: &str) -> String {
    let mut s = crate::llm::redact_key(text, token);
    // hf_<token> 樣式遮罩
    while let Some(idx) = s.find("hf_") {
        let after = &s[idx + 3..];
        let token_len: usize = after
            .chars()
            .take_while(|c| c.is_ascii_alphanumeric())
            .map(|c| c.len_utf8())
            .sum();
        if token_len >= 8 {
            s = format!("{}***{}", &s[..idx], &after[token_len..]);
        } else {
            break;
        }
    }
    s
}

fn http_error(status: u16, what: &str, token: &str, body: &str) -> String {
    let msg = match status {
        401 | 403 => format!(
            "{}失敗（HTTP {}）：此模型可能為 gated（需先在 HuggingFace 模型頁同意授權條款），\
             或 HF token 無效/權限不足。請在模型管理面板填入 HF token\
             （HuggingFace 網站 Settings → Access Tokens 建立，只存本機），並確認已同意該模型授權。",
            what, status
        ),
        404 => format!(
            "{}失敗（HTTP 404）：找不到該模型或檔案，請確認 repo id / 檔名正確。",
            what
        ),
        429 => format!(
            "{}失敗（HTTP 429）：請求太頻繁，請稍後再試（填 HF token 可提高額度）。",
            what
        ),
        _ => {
            if body.is_empty() {
                format!("{}失敗（HTTP {}）", what, status)
            } else {
                format!(
                    "{}失敗（HTTP {}）：{}",
                    what,
                    status,
                    body.chars().take(300).collect::<String>()
                )
            }
        }
    };
    redact_token(&msg, token)
}

fn get_str<'a>(opts: &'a Value, key: &str) -> &'a str {
    opts.get(key).and_then(|v| v.as_str()).unwrap_or("")
}

/* ---------- HTTP（手動重導向、跨 host 移除 Authorization） ---------- */

fn host_of(url: &str) -> String {
    let rest = url.split("://").nth(1).unwrap_or(url);
    rest.split('/').next().unwrap_or("").to_lowercase()
}

fn resolve_location(base_url: &str, location: &str) -> String {
    if location.starts_with("http://") || location.starts_with("https://") {
        return location.to_string();
    }
    let scheme_end = base_url.find("://").map(|i| i + 3).unwrap_or(0);
    let host_end = base_url[scheme_end..]
        .find('/')
        .map(|i| scheme_end + i)
        .unwrap_or(base_url.len());
    if location.starts_with('/') {
        format!("{}{}", &base_url[..host_end], location)
    } else {
        let dir_end = base_url.rfind('/').unwrap_or(host_end);
        format!("{}/{}", &base_url[..dir_end], location)
    }
}

/// GET，回傳任何狀態碼的 Response（4xx/5xx 也回 Ok，由呼叫端判斷）；
/// 只有傳輸層錯誤回 Err。overall_timeout 為 None 時只設連線/讀取逾時
/// （大檔下載用，避免整體逾時中斷）。
fn http_get(
    url: &str,
    token: &str,
    range_from: Option<u64>,
    overall_timeout: Option<Duration>,
) -> Result<ureq::Response, String> {
    let mut current = url.to_string();
    let mut send_token = !token.is_empty();
    for _ in 0..=5 {
        let mut builder = ureq::AgentBuilder::new()
            .redirects(0)
            .timeout_connect(Duration::from_secs(15))
            .timeout_read(Duration::from_secs(120));
        if let Some(t) = overall_timeout {
            builder = builder.timeout(t);
        }
        let agent = builder.build();
        let mut req = agent.get(&current);
        if send_token {
            req = req.set("Authorization", &format!("Bearer {}", token));
        }
        if let Some(from) = range_from {
            if from > 0 {
                req = req.set("Range", &format!("bytes={}-", from));
            }
        }
        let resp = match req.call() {
            Ok(r) => r,
            Err(ureq::Error::Status(_, r)) => r,
            Err(ureq::Error::Transport(t)) => {
                return Err(redact_token(
                    &format!("連線失敗（{}）：{}", current.split('?').next().unwrap_or(""), t),
                    token,
                ))
            }
        };
        let status = resp.status();
        if [301, 302, 303, 307, 308].contains(&status) {
            if let Some(loc) = resp.header("location") {
                let next = resolve_location(&current, loc);
                if host_of(&next) != host_of(&current) {
                    send_token = false;
                }
                current = next;
                continue;
            }
        }
        return Ok(resp);
    }
    Err("重導向次數過多".into())
}

fn hf_get_json(url: &str, token: &str) -> Result<Value, String> {
    let resp = http_get(url, token, None, Some(Duration::from_secs(30)))
        .map_err(|e| format!("連不上 HuggingFace，請確認網路連線。{}", e))?;
    let status = resp.status();
    let mut text = String::new();
    let _ = resp
        .into_reader()
        .take(32 * 1024 * 1024)
        .read_to_string(&mut text);
    if !(200..300).contains(&status) {
        return Err(http_error(status, "HuggingFace 查詢", token, &text));
    }
    serde_json::from_str(&text).map_err(|e| format!("HuggingFace 回應不是 JSON：{}", e))
}

pub fn hf_search(opts: &Value) -> Result<Value, String> {
    let url = build_search_url(
        get_str(opts, "apiBase"),
        get_str(opts, "search"),
        get_str(opts, "sort"),
        opts.get("limit").and_then(|v| v.as_u64()).unwrap_or(20),
    );
    let json = hf_get_json(&url, get_str(opts, "token"))?;
    Ok(parse_search_results(&json))
}

pub fn hf_files(opts: &Value) -> Result<Value, String> {
    let repo_id = get_str(opts, "repoId");
    if !valid_repo_id(repo_id) {
        return Err(format!("repo id 格式不對（應為 owner/name）：{}", repo_id));
    }
    let base = {
        let b = get_str(opts, "apiBase");
        if b.is_empty() { HF_DEFAULT_BASE } else { b }.trim_end_matches('/')
    };
    let url = format!("{}/api/models/{}?blobs=true", base, enc_path(repo_id));
    let json = hf_get_json(&url, get_str(opts, "token"))?;
    Ok(parse_model_files(&json))
}

/* ---------- 下載（進度/速度/取消/Range 續傳） ---------- */

fn downloads_registry() -> &'static Mutex<HashMap<String, Arc<AtomicBool>>> {
    static REG: OnceLock<Mutex<HashMap<String, Arc<AtomicBool>>>> = OnceLock::new();
    REG.get_or_init(|| Mutex::new(HashMap::new()))
}

pub fn cancel_download(id: &str) -> bool {
    if let Some(flag) = downloads_registry().lock().unwrap().get(id) {
        flag.store(true, Ordering::SeqCst);
        true
    } else {
        false
    }
}

pub fn list_active_downloads() -> Value {
    let ids: Vec<Value> = downloads_registry()
        .lock()
        .unwrap()
        .keys()
        .map(|id| json!({ "id": id }))
        .collect();
    Value::Array(ids)
}

fn cancelled_error() -> String {
    "下載已取消（.part 檔保留，下次下載會自動續傳）。".into()
}

/// opts: {id, repoId, fileName, dir, token, apiBase}
/// on_progress 收到 {kind:"download", id, received, total, percent, speedBps, resumedFrom}
pub fn download_model(
    opts: &Value,
    mut on_progress: impl FnMut(Value),
) -> Result<Value, String> {
    let repo_id = get_str(opts, "repoId");
    let file_name = get_str(opts, "fileName");
    let dir = get_str(opts, "dir");
    let token = get_str(opts, "token");
    let id = {
        let v = get_str(opts, "id");
        if v.is_empty() {
            format!(
                "dl-{}",
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|d| d.as_millis())
                    .unwrap_or(0)
            )
        } else {
            v.to_string()
        }
    };
    if !valid_repo_id(repo_id) {
        return Err(format!("repo id 格式不對（應為 owner/name）：{}", repo_id));
    }
    if !valid_file_name(file_name) {
        return Err(format!("檔案名稱不合法（需為 .gguf 相對路徑）：{}", file_name));
    }
    if dir.is_empty() {
        return Err("尚未指定模型資料夾。".into());
    }
    let dest = local_model_path(Path::new(dir), repo_id, file_name);
    let part = PathBuf::from(format!("{}.part", dest.to_string_lossy()));
    if let Some(parent) = dest.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("建立模型資料夾失敗：{}", e))?;
    }
    let mut resumed_from = std::fs::metadata(&part).map(|m| m.len()).unwrap_or(0);
    if resumed_from == 0 && dest.exists() {
        let size = std::fs::metadata(&dest).map(|m| m.len()).unwrap_or(0);
        return Ok(json!({
            "id": id, "path": dest.to_string_lossy(), "size": size,
            "resumedFrom": 0, "alreadyComplete": true
        }));
    }

    let cancel_flag = Arc::new(AtomicBool::new(false));
    downloads_registry()
        .lock()
        .unwrap()
        .insert(id.clone(), cancel_flag.clone());
    let result = download_inner(
        opts, &id, &dest, &part, &mut resumed_from, &cancel_flag, &mut on_progress,
    );
    downloads_registry().lock().unwrap().remove(&id);
    let _ = token;
    result
}

fn download_inner(
    opts: &Value,
    id: &str,
    dest: &Path,
    part: &Path,
    resumed_from: &mut u64,
    cancel_flag: &Arc<AtomicBool>,
    on_progress: &mut impl FnMut(Value),
) -> Result<Value, String> {
    let repo_id = get_str(opts, "repoId");
    let file_name = get_str(opts, "fileName");
    let token = get_str(opts, "token");
    let base = {
        let b = get_str(opts, "apiBase");
        if b.is_empty() { HF_DEFAULT_BASE } else { b }.trim_end_matches('/')
    };
    let url = format!(
        "{}/{}/resolve/main/{}",
        base,
        enc_path(repo_id),
        enc_path(file_name)
    );
    let resp = http_get(&url, token, Some(*resumed_from), None)
        .map_err(|e| format!("下載連線失敗：{}", e))?;
    let status = resp.status();

    if status == 416 && *resumed_from > 0 {
        std::fs::rename(part, dest).map_err(|e| format!("模型檔轉正失敗：{}", e))?;
        on_progress(json!({
            "kind": "download", "id": id, "repoId": repo_id, "fileName": file_name,
            "received": *resumed_from, "total": *resumed_from, "percent": 100.0,
            "speedBps": 0, "resumedFrom": *resumed_from
        }));
        return Ok(json!({
            "id": id, "path": dest.to_string_lossy(), "size": *resumed_from,
            "resumedFrom": *resumed_from, "alreadyComplete": true
        }));
    }
    if !(200..300).contains(&status) {
        let mut body = String::new();
        let _ = resp.into_reader().take(8192).read_to_string(&mut body);
        return Err(http_error(status, "模型下載", token, &body));
    }

    let append = status == 206 && *resumed_from > 0;
    if !append {
        *resumed_from = 0;
    }
    let range_total = resp
        .header("content-range")
        .and_then(|v| v.rsplit('/').next().and_then(|n| n.trim().parse::<u64>().ok()));
    let content_length = resp
        .header("content-length")
        .and_then(|v| v.trim().parse::<u64>().ok());
    let total: Option<u64> = range_total.or_else(|| {
        content_length.map(|n| n + if append { *resumed_from } else { 0 })
    });

    let mut received: u64 = if append { *resumed_from } else { 0 };
    let mut out = std::fs::OpenOptions::new()
        .create(true)
        .write(true)
        .append(append)
        .truncate(!append)
        .open(part)
        .map_err(|e| format!("開啟 .part 檔失敗：{}", e))?;
    let mut reader = resp.into_reader();
    let mut buf = vec![0u8; 64 * 1024];
    let mut last_emit = Instant::now() - Duration::from_millis(200);
    let mut last_sample_at = Instant::now();
    let mut last_sample_bytes = received;
    let mut speed_bps: u64 = 0;
    use std::io::Write;
    loop {
        if cancel_flag.load(Ordering::SeqCst) {
            return Err(cancelled_error());
        }
        let n = reader.read(&mut buf).map_err(|e| {
            redact_token(
                &format!("下載中斷（已保留 .part 檔，可續傳）：{}", e),
                token,
            )
        })?;
        if n == 0 {
            break;
        }
        out.write_all(&buf[..n])
            .map_err(|e| format!("寫入模型檔失敗（磁碟空間不足？）：{}", e))?;
        received += n as u64;
        if last_emit.elapsed() >= Duration::from_millis(100) {
            last_emit = Instant::now();
            if last_sample_at.elapsed() >= Duration::from_millis(500) {
                speed_bps = ((received - last_sample_bytes) as f64
                    / last_sample_at.elapsed().as_secs_f64()) as u64;
                last_sample_at = Instant::now();
                last_sample_bytes = received;
            }
            on_progress(json!({
                "kind": "download", "id": id, "repoId": repo_id, "fileName": file_name,
                "received": received, "total": total,
                "percent": total.map(|t| (received as f64 * 100.0 / t as f64).min(100.0)),
                "speedBps": speed_bps, "resumedFrom": *resumed_from
            }));
        }
    }
    out.flush().ok();
    drop(out);

    let final_size = std::fs::metadata(part).map(|m| m.len()).unwrap_or(0);
    if let Some(t) = total {
        if final_size != t {
            return Err(format!(
                "下載大小不符（收到 {}，應為 {}），已保留 .part 檔，請再按一次下載續傳。",
                format_bytes(Some(final_size)),
                format_bytes(Some(t))
            ));
        }
    }
    std::fs::rename(part, dest).map_err(|e| format!("模型檔轉正失敗：{}", e))?;
    on_progress(json!({
        "kind": "download", "id": id, "repoId": repo_id, "fileName": file_name,
        "received": final_size, "total": total.or(Some(final_size)), "percent": 100.0,
        "speedBps": speed_bps, "resumedFrom": *resumed_from
    }));
    Ok(json!({
        "id": id, "path": dest.to_string_lossy(), "size": final_size,
        "resumedFrom": *resumed_from
    }))
}

pub fn list_local_models(dir: &Path) -> Value {
    let mut out: Vec<Value> = Vec::new();
    fn scan(folder: &Path, repo_folder: &str, out: &mut Vec<Value>) {
        let entries = match std::fs::read_dir(folder) {
            Ok(e) => e,
            Err(_) => return,
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let name = entry.file_name().to_string_lossy().into_owned();
            if path.is_dir() && repo_folder.is_empty() {
                scan(&path, &name, out);
                continue;
            }
            if !path.is_file() {
                continue;
            }
            let lower = name.to_lowercase();
            let size = std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
            if lower.ends_with(".gguf") {
                out.push(json!({
                    "name": name, "path": path.to_string_lossy(),
                    "repoFolder": repo_folder, "size": size,
                    "partial": false, "partSize": 0
                }));
            } else if lower.ends_with(".gguf.part") {
                let full = path.to_string_lossy().into_owned();
                out.push(json!({
                    "name": name.trim_end_matches(".part"),
                    "path": full.trim_end_matches(".part"),
                    "repoFolder": repo_folder, "size": 0,
                    "partial": true, "partSize": size
                }));
            }
        }
    }
    if dir.exists() {
        scan(dir, "", &mut out);
    }
    let complete: std::collections::HashSet<String> = out
        .iter()
        .filter(|m| m["partial"] == json!(false))
        .filter_map(|m| m["path"].as_str().map(|s| s.to_string()))
        .collect();
    out.retain(|m| {
        m["partial"] == json!(false)
            || !complete.contains(m["path"].as_str().unwrap_or(""))
    });
    out.sort_by(|a, b| {
        a["name"].as_str().unwrap_or("").cmp(b["name"].as_str().unwrap_or(""))
    });
    Value::Array(out)
}

/* ---------- llama-server 偵測 ---------- */

pub fn detect_llama_server(explicit_path: &str) -> Value {
    if !explicit_path.is_empty() {
        let found = Path::new(explicit_path).exists();
        return json!({
            "found": found, "path": explicit_path,
            "source": if found { "使用者指定" } else { "使用者指定（檔案不存在）" }
        });
    }
    let names: &[&str] = if cfg!(windows) {
        &["llama-server.exe", "llama-server"]
    } else {
        &["llama-server"]
    };
    if let Some(path_env) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&path_env) {
            for name in names {
                let cand = dir.join(name);
                if cand.exists() {
                    return json!({
                        "found": true, "path": cand.to_string_lossy(), "source": "PATH"
                    });
                }
            }
        }
    }
    json!({ "found": false, "path": "", "source": "" })
}

/* ---------- Ollama ---------- */

fn ollama_base(opts: &Value) -> String {
    let u = get_str(opts, "ollamaUrl");
    if u.is_empty() { OLLAMA_DEFAULT_URL } else { u }
        .trim_end_matches('/')
        .to_string()
}

pub fn probe_ollama(url: &str) -> Value {
    let base = if url.is_empty() { OLLAMA_DEFAULT_URL } else { url }
        .trim_end_matches('/');
    match http_get(
        &format!("{}/api/tags", base),
        "",
        None,
        Some(Duration::from_secs(3)),
    ) {
        Ok(resp) if (200..300).contains(&resp.status()) => {
            let mut text = String::new();
            let _ = resp.into_reader().read_to_string(&mut text);
            let models: Vec<Value> = serde_json::from_str::<Value>(&text)
                .ok()
                .and_then(|j| j.get("models").and_then(|m| m.as_array()).cloned())
                .unwrap_or_default()
                .iter()
                .filter_map(|m| m.get("name").and_then(|n| n.as_str()).map(|s| json!(s)))
                .collect();
            json!({ "running": true, "url": base, "models": models })
        }
        _ => json!({ "running": false, "url": base, "models": [] }),
    }
}

fn ollama_post(
    url: &str,
    body: &Value,
    timeout: Duration,
) -> Result<ureq::Response, String> {
    let agent = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(15))
        .timeout(timeout)
        .build();
    match agent
        .post(url)
        .set("Content-Type", "application/json")
        .send_string(&body.to_string())
    {
        Ok(r) => Ok(r),
        Err(ureq::Error::Status(_, r)) => Ok(r),
        Err(ureq::Error::Transport(t)) => Err(t.to_string()),
    }
}

pub fn ollama_pull(
    base_url: &str,
    model: &str,
    id: &str,
    mut on_progress: impl FnMut(Value),
) -> Result<Value, String> {
    let cancel_flag = Arc::new(AtomicBool::new(false));
    downloads_registry()
        .lock()
        .unwrap()
        .insert(id.to_string(), cancel_flag.clone());
    let result = (|| {
        let resp = ollama_post(
            &format!("{}/api/pull", base_url),
            &json!({ "model": model, "stream": true }),
            Duration::from_secs(3600),
        )
        .map_err(|_| {
            format!(
                "連不上本機 Ollama（{}），無法 pull 模型。請確認 Ollama 已安裝並正在執行。",
                base_url
            )
        })?;
        let status = resp.status();
        if !(200..300).contains(&status) {
            return Err(http_error(status, "Ollama pull", "", ""));
        }
        let reader = BufReader::new(resp.into_reader());
        for line in reader.lines() {
            if cancel_flag.load(Ordering::SeqCst) {
                return Err(cancelled_error());
            }
            let line = line.map_err(|e| format!("Ollama pull 中斷：{}", e))?;
            let line = line.trim();
            if line.is_empty() {
                continue;
            }
            let j: Value = match serde_json::from_str(line) {
                Ok(v) => v,
                Err(_) => continue,
            };
            if let Some(err) = j.get("error").and_then(|v| v.as_str()) {
                return Err(format!("Ollama pull 失敗：{}", err));
            }
            let completed = j.get("completed").and_then(|v| v.as_u64()).unwrap_or(0);
            let total = j.get("total").and_then(|v| v.as_u64());
            on_progress(json!({
                "kind": "ollama-pull", "id": id,
                "status": j.get("status").and_then(|v| v.as_str()).unwrap_or(""),
                "completed": completed, "total": total,
                "percent": total.map(|t| (completed as f64 * 100.0 / t as f64).min(100.0))
            }));
        }
        Ok(json!({ "id": id, "model": model }))
    })();
    downloads_registry().lock().unwrap().remove(id);
    result
}

/* ---------- 推論啟動/停止 ---------- */

struct Inference {
    kind: String,
    model: String,
    model_path: String,
    port: Option<u64>,
    base_url: String,
    server_path: String,
    pid: Option<u32>,
    started_at: String,
    child: Option<Child>,
    log_tail: Arc<Mutex<String>>,
}

fn inference_slot() -> &'static Mutex<Option<Inference>> {
    static SLOT: OnceLock<Mutex<Option<Inference>>> = OnceLock::new();
    SLOT.get_or_init(|| Mutex::new(None))
}

fn now_string() -> String {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs().to_string())
        .unwrap_or_default()
}

fn status_json(inf: &Inference) -> Value {
    json!({
        "running": true, "kind": inf.kind, "model": inf.model,
        "modelPath": inf.model_path, "port": inf.port, "baseUrl": inf.base_url,
        "serverPath": inf.server_path, "pid": inf.pid, "startedAt": inf.started_at
    })
}

fn llm_prefs_for(kind: &str, model: &str, port: Option<u64>, base_url: &str) -> Value {
    if kind == "llama" {
        json!({
            "llmEngine": "api",
            "llmApiBaseUrl": format!("http://localhost:{}/v1", port.unwrap_or(LLAMA_DEFAULT_PORT)),
            "llmApiModel": model
        })
    } else {
        json!({
            "llmEngine": "ollama",
            "llmOllamaUrl": base_url,
            "llmOllamaModel": model
        })
    }
}

pub fn inference_status() -> Value {
    let mut slot = inference_slot().lock().unwrap();
    if let Some(inf) = slot.as_mut() {
        if let Some(child) = inf.child.as_mut() {
            if let Ok(Some(status)) = child.try_wait() {
                let tail = inf.log_tail.lock().unwrap().clone();
                *slot = None;
                return json!({
                    "running": false, "exited": true,
                    "exitCode": status.code(),
                    "logTail": tail.chars().rev().take(800).collect::<String>()
                        .chars().rev().collect::<String>()
                });
            }
        }
        return status_json(inf);
    }
    json!({ "running": false })
}

pub fn stop_inference() -> Value {
    let prev = inference_slot().lock().unwrap().take();
    match prev {
        None => json!({ "running": false, "stopped": null }),
        Some(mut inf) => {
            if let Some(child) = inf.child.as_mut() {
                let _ = child.kill();
                let _ = child.wait();
            } else if inf.kind == "ollama" {
                let _ = ollama_post(
                    &format!("{}/api/generate", inf.base_url),
                    &json!({ "model": inf.model, "keep_alive": 0 }),
                    Duration::from_secs(5),
                );
            }
            json!({ "running": false, "stopped": inf.kind })
        }
    }
}

fn probe_ok(url: &str, timeout_ms: u64) -> bool {
    match http_get(url, "", None, Some(Duration::from_millis(timeout_ms))) {
        Ok(resp) => (200..300).contains(&resp.status()),
        Err(_) => false,
    }
}

pub fn start_inference(
    opts: &Value,
    on_progress: impl FnMut(Value),
) -> Result<Value, String> {
    if get_str(opts, "kind") == "ollama" {
        start_ollama(opts, on_progress)
    } else {
        start_llama(opts)
    }
}

fn start_llama(opts: &Value) -> Result<Value, String> {
    let port = opts
        .get("port")
        .and_then(|v| v.as_u64())
        .filter(|p| *p > 0)
        .unwrap_or(LLAMA_DEFAULT_PORT);
    let model_path = get_str(opts, "modelPath").to_string();
    if model_path.is_empty() || !Path::new(&model_path).exists() {
        return Err(format!(
            "找不到模型檔：{}，請先下載模型。",
            if model_path.is_empty() { "（未指定）" } else { &model_path }
        ));
    }
    {
        let slot = inference_slot().lock().unwrap();
        if let Some(inf) = slot.as_ref() {
            if inf.kind == "llama" && inf.model_path == model_path && inf.port == Some(port) {
                let mut s = status_json(inf);
                s["llmPrefs"] = llm_prefs_for("llama", &inf.model, inf.port, &inf.base_url);
                return Ok(s);
            }
        }
    }
    let detected = detect_llama_server(get_str(opts, "serverPath"));
    if detected["found"] != json!(true) {
        return Err(
            "找不到 llama-server（llama.cpp）。請先安裝 llama.cpp 並把 llama-server \
             放進 PATH，或在模型管理面板指定 llama-server 路徑；也可以改用 Ollama 啟動。\
             （打包評估見 ENGINE.md，目前不內建二進位檔。）"
                .into(),
        );
    }
    let server_path = detected["path"].as_str().unwrap_or("").to_string();
    stop_inference();
    let base_url = format!("http://127.0.0.1:{}", port);
    if probe_ok(&format!("{}/health", base_url), 800)
        || probe_ok(&format!("{}/v1/models", base_url), 800)
    {
        return Err(format!(
            "port {} 已有其他服務在跑，請先關閉它，或換一個 port 再啟動。",
            port
        ));
    }
    let mut cmd = Command::new(&server_path);
    cmd.args([
        "--model",
        &model_path,
        "--host",
        "127.0.0.1",
        "--port",
        &port.to_string(),
    ]);
    if let Some(extra) = opts.get("extraArgs").and_then(|v| v.as_array()) {
        for a in extra {
            if let Some(s) = a.as_str() {
                cmd.arg(s);
            }
        }
    }
    cmd.stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let mut child = cmd
        .spawn()
        .map_err(|e| format!("啟動 llama-server 失敗：{}", e))?;
    let pid = child.id();
    let log_tail = Arc::new(Mutex::new(String::new()));
    for stream in [
        child.stdout.take().map(|s| Box::new(s) as Box<dyn Read + Send>),
        child.stderr.take().map(|s| Box::new(s) as Box<dyn Read + Send>),
    ]
    .into_iter()
    .flatten()
    {
        let tail = log_tail.clone();
        std::thread::spawn(move || {
            let mut reader = BufReader::new(stream);
            let mut buf = [0u8; 4096];
            loop {
                match reader.read(&mut buf) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => {
                        let text = String::from_utf8_lossy(&buf[..n]).into_owned();
                        let mut t = tail.lock().unwrap();
                        t.push_str(&text);
                        if t.len() > 4000 {
                            let cut = t.len() - 4000;
                            *t = t[cut..].to_string();
                        }
                    }
                }
            }
        });
    }

    let health_timeout = opts
        .get("healthTimeoutMs")
        .and_then(|v| v.as_u64())
        .unwrap_or(180_000);
    let poll_ms = opts.get("pollMs").and_then(|v| v.as_u64()).unwrap_or(500);
    let deadline = Instant::now() + Duration::from_millis(health_timeout);
    loop {
        if let Ok(Some(status)) = child.try_wait() {
            let tail = log_tail.lock().unwrap().clone();
            return Err(format!(
                "llama-server 已結束（exit {}）。llama-server 輸出（末段）：{}",
                status.code().map(|c| c.to_string()).unwrap_or_else(|| "?".into()),
                if tail.trim().is_empty() {
                    "（無）".to_string()
                } else {
                    tail.trim().chars().rev().take(800).collect::<String>()
                        .chars().rev().collect()
                }
            ));
        }
        if probe_ok(&format!("{}/health", base_url), 1500)
            || probe_ok(&format!("{}/v1/models", base_url), 1500)
        {
            let model = Path::new(&model_path)
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default();
            let inf = Inference {
                kind: "llama".into(),
                model: model.clone(),
                model_path,
                port: Some(port),
                base_url: base_url.clone(),
                server_path,
                pid: Some(pid),
                started_at: now_string(),
                child: Some(child),
                log_tail,
            };
            let mut s = status_json(&inf);
            s["llmPrefs"] = llm_prefs_for("llama", &model, Some(port), &base_url);
            *inference_slot().lock().unwrap() = Some(inf);
            return Ok(s);
        }
        if Instant::now() >= deadline {
            let _ = child.kill();
            let _ = child.wait();
            let tail = log_tail.lock().unwrap().clone();
            return Err(format!(
                "llama-server 啟動逾時（模型載入太久或記憶體不足）。輸出（末段）：{}",
                if tail.trim().is_empty() {
                    "（無）".to_string()
                } else {
                    tail.trim().chars().rev().take(800).collect::<String>()
                        .chars().rev().collect()
                }
            ));
        }
        std::thread::sleep(Duration::from_millis(poll_ms));
    }
}

fn start_ollama(
    opts: &Value,
    on_progress: impl FnMut(Value),
) -> Result<Value, String> {
    let base_url = ollama_base(opts);
    let model = get_str(opts, "ollamaModel").trim().to_string();
    if model.is_empty() {
        return Err("尚未填 Ollama 模型名（例如 qwen2.5:7b）。".into());
    }
    {
        let slot = inference_slot().lock().unwrap();
        if let Some(inf) = slot.as_ref() {
            if inf.kind == "ollama" && inf.model == model && inf.base_url == base_url {
                let mut s = status_json(inf);
                s["llmPrefs"] = llm_prefs_for("ollama", &inf.model, None, &inf.base_url);
                return Ok(s);
            }
        }
    }
    let probe = probe_ollama(&base_url);
    if probe["running"] != json!(true) {
        return Err(format!(
            "連不上本機 Ollama（{}）。請確認：1) 已安裝 Ollama（https://ollama.com 下載）；\
             2) Ollama 正在執行（Windows 工作列圖示，或終端機 ollama serve）；\
             3) 端點網址正確。也可以改用 llama-server 啟動已下載的 GGUF 模型。",
            base_url
        ));
    }
    stop_inference();
    let has = probe["models"]
        .as_array()
        .map(|arr| {
            arr.iter().filter_map(|m| m.as_str()).any(|m| {
                m == model
                    || m == format!("{}:latest", model)
                    || m.split(':').next() == Some(model.as_str())
            })
        })
        .unwrap_or(false);
    if !has {
        let id = {
            let v = get_str(opts, "id");
            if v.is_empty() { "pull-1".to_string() } else { v.to_string() }
        };
        ollama_pull(&base_url, &model, &id, on_progress)?;
    }
    let resp = ollama_post(
        &format!("{}/api/generate", base_url),
        &json!({ "model": model, "prompt": "", "stream": false, "keep_alive": "30m" }),
        Duration::from_secs(300),
    )
    .map_err(|e| format!("Ollama 載入模型失敗：{}", e))?;
    if !(200..300).contains(&resp.status()) {
        return Err(http_error(resp.status(), "Ollama 載入模型", "", ""));
    }
    let inf = Inference {
        kind: "ollama".into(),
        model: model.clone(),
        model_path: String::new(),
        port: None,
        base_url: base_url.clone(),
        server_path: String::new(),
        pid: None,
        started_at: now_string(),
        child: None,
        log_tail: Arc::new(Mutex::new(String::new())),
    };
    let mut s = status_json(&inf);
    s["llmPrefs"] = llm_prefs_for("ollama", &model, None, &base_url);
    *inference_slot().lock().unwrap() = Some(inf);
    Ok(s)
}

/// 綜合狀態：目前推論 + llama-server 偵測 + Ollama 偵測 + 下載中清單。
pub fn full_status(opts: &Value) -> Value {
    json!({
        "inference": inference_status(),
        "llamaServer": detect_llama_server(get_str(opts, "serverPath")),
        "ollama": probe_ollama(&ollama_base(opts)),
        "downloads": list_active_downloads(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use std::net::TcpListener;

    /// mock HTTP server：依序處理 requests 次連線，handler 收到
    /// (請求文字) 回傳完整 HTTP 回應字串；回傳 base URL 與請求紀錄。
    fn mock_server<F>(handler: F) -> (String, Arc<Mutex<Vec<String>>>)
    where
        F: Fn(&str) -> String + Send + Sync + 'static,
    {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let requests = Arc::new(Mutex::new(Vec::new()));
        let reqs = requests.clone();
        let handler = Arc::new(handler);
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let mut stream = match stream {
                    Ok(s) => s,
                    Err(_) => break,
                };
                let reqs = reqs.clone();
                let handler = handler.clone();
                std::thread::spawn(move || {
                    let mut buf = [0u8; 65536];
                    let mut req = String::new();
                    loop {
                        match stream.read(&mut buf) {
                            Ok(0) | Err(_) => break,
                            Ok(n) => {
                                req.push_str(&String::from_utf8_lossy(&buf[..n]));
                                if let Some(pos) = req.find("\r\n\r\n") {
                                    let headers = req[..pos].to_lowercase();
                                    let want: usize = headers
                                        .lines()
                                        .find_map(|l| l.strip_prefix("content-length:"))
                                        .and_then(|v| v.trim().parse().ok())
                                        .unwrap_or(0);
                                    if req.len() - (pos + 4) >= want {
                                        break;
                                    }
                                }
                            }
                        }
                    }
                    let resp = handler(&req);
                    reqs.lock().unwrap().push(req);
                    let _ = stream.write_all(resp.as_bytes());
                    let _ = stream.flush();
                });
            }
        });
        (format!("http://127.0.0.1:{}", port), requests)
    }

    fn http_json(body: &str) -> String {
        format!(
            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{}",
            body.len(),
            body
        )
    }

    #[test]
    fn parse_and_format() {
        let parsed = parse_search_results(&json!([
            {"id": "bartowski/Qwen2.5-7B-Instruct-GGUF", "downloads": 123, "likes": 4,
             "gated": false, "cardData": {"license": "apache-2.0"}},
            {"id": "meta-llama/X-GGUF", "downloads": 1, "likes": 0,
             "gated": "manual", "tags": ["license:llama3.1"]}
        ]));
        assert_eq!(parsed[0]["license"], "apache-2.0");
        assert_eq!(parsed[1]["gated"], "manual");
        assert_eq!(parsed[1]["license"], "llama3.1");

        let files = parse_model_files(&json!({
            "id": "bartowski/Qwen2.5-7B-Instruct-GGUF",
            "cardData": {"license": "apache-2.0"},
            "siblings": [
                {"rfilename": "README.md", "size": 10},
                {"rfilename": "qwen2.5-7b-instruct-q8_0.gguf", "size": 200},
                {"rfilename": "Qwen2.5-7B-Instruct-Q4_K_M.gguf", "size": 100}
            ]
        }));
        assert_eq!(files["files"].as_array().unwrap().len(), 2);
        assert_eq!(files["files"][0]["quant"], "Q4_K_M");

        assert_eq!(format_bytes(Some(4_683_074_240)), "4.4 GB");
        assert!(valid_repo_id("bartowski/Qwen2.5-7B-Instruct-GGUF"));
        assert!(!valid_repo_id("../etc/passwd"));
        assert!(valid_file_name("a/b-q4_k_m.gguf"));
        assert!(!valid_file_name("../x.gguf"));
        assert_eq!(recommended_json().as_array().unwrap().len(), 4);
        assert!(!redact_token("hf_abcdefgh12345678", "").contains("abcdefgh"));
    }

    #[test]
    fn search_and_files_via_mock() {
        let (base, requests) = mock_server(|req| {
            if req.starts_with("GET /api/models?") {
                http_json(r#"[{"id":"bartowski/Qwen2.5-7B-Instruct-GGUF","downloads":9,"likes":1,"gated":false,"cardData":{"license":"apache-2.0"}}]"#)
            } else if req.contains("blobs=true") {
                http_json(r#"{"id":"bartowski/Qwen2.5-7B-Instruct-GGUF","gated":false,"cardData":{"license":"apache-2.0"},"siblings":[{"rfilename":"m-q4_k_m.gguf","size":42}]}"#)
            } else {
                "HTTP/1.1 404 Not Found\r\nContent-Length: 2\r\n\r\n{}".into()
            }
        });
        let found = hf_search(&json!({
            "search": "qwen", "sort": "downloads", "token": "hf_testtoken123",
            "apiBase": base
        }))
        .unwrap();
        assert_eq!(found[0]["id"], "bartowski/Qwen2.5-7B-Instruct-GGUF");
        let reqs = requests.lock().unwrap().clone();
        assert!(reqs[0].contains("filter=gguf"), "{}", reqs[0]);
        assert!(reqs[0].contains("direction=-1"), "{}", reqs[0]);
        assert!(
            reqs[0].to_lowercase().contains("authorization: bearer hf_testtoken123"),
            "未帶 token"
        );
        drop(reqs);
        let detail = hf_files(&json!({
            "repoId": "bartowski/Qwen2.5-7B-Instruct-GGUF", "apiBase": base
        }))
        .unwrap();
        assert_eq!(detail["files"][0]["size"], 42);
    }

    #[test]
    fn download_and_resume() {
        // mock 以字串回應，測試內容用 ASCII 範圍位元組。
        let bytes: Vec<u8> = (0..200 * 1024).map(|i| b'A' + (i % 26) as u8).collect();
        let bytes2 = bytes.clone();
        let (base, requests) = mock_server(move |req| {
            let lower = req.to_lowercase();
            let range_from: Option<usize> = lower
                .lines()
                .find_map(|l| l.strip_prefix("range: bytes="))
                .and_then(|v| v.trim().trim_end_matches('-').parse().ok());
            match range_from {
                Some(start) if start > 0 && start < bytes2.len() => {
                    let slice = &bytes2[start..];
                    format!(
                        "HTTP/1.1 206 Partial Content\r\nContent-Length: {}\r\n\
                         Content-Range: bytes {}-{}/{}\r\n\r\n{}",
                        slice.len(),
                        start,
                        bytes2.len() - 1,
                        bytes2.len(),
                        String::from_utf8_lossy(slice)
                    )
                }
                _ => format!(
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n{}",
                    bytes2.len(),
                    String::from_utf8_lossy(&bytes2)
                ),
            }
        });
        let dir = std::env::temp_dir().join(format!("v11-rust-dl-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let mut progress = Vec::new();
        let r = download_model(
            &json!({
                "id": "dl-rust-1", "repoId": "bartowski/Qwen2.5-7B-Instruct-GGUF",
                "fileName": "m-q4_k_m.gguf", "dir": dir.to_string_lossy(),
                "apiBase": base
            }),
            |p| progress.push(p),
        )
        .unwrap();
        let path = r["path"].as_str().unwrap().to_string();
        assert_eq!(std::fs::read(&path).unwrap(), bytes);
        assert_eq!(progress.last().unwrap()["percent"], 100.0);

        // 續傳：預置 .part 半檔
        let dir2 = std::env::temp_dir().join(format!("v11-rust-resume-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir2);
        let dest = local_model_path(&dir2, "bartowski/Qwen2.5-7B-Instruct-GGUF", "m-q4_k_m.gguf");
        std::fs::create_dir_all(dest.parent().unwrap()).unwrap();
        let half = bytes.len() / 2;
        std::fs::write(format!("{}.part", dest.to_string_lossy()), &bytes[..half]).unwrap();
        let r2 = download_model(
            &json!({
                "id": "dl-rust-2", "repoId": "bartowski/Qwen2.5-7B-Instruct-GGUF",
                "fileName": "m-q4_k_m.gguf", "dir": dir2.to_string_lossy(),
                "apiBase": base
            }),
            |_| {},
        )
        .unwrap();
        assert_eq!(r2["resumedFrom"], half as u64);
        assert_eq!(std::fs::read(&dest).unwrap(), bytes);
        let reqs = requests.lock().unwrap().clone();
        assert!(
            reqs.iter().any(|r| r.to_lowercase().contains(&format!("range: bytes={}-", half))),
            "未送 Range 續傳標頭"
        );

        let listed = list_local_models(&dir);
        assert_eq!(listed.as_array().unwrap().len(), 1);
        assert_eq!(listed[0]["partial"], false);
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_dir_all(&dir2);
    }

    #[test]
    fn ollama_probe_pull_start_stop() {
        let has_model = Arc::new(AtomicBool::new(false));
        let has = has_model.clone();
        let (base, requests) = mock_server(move |req| {
            if req.contains("/api/tags") {
                if has.load(Ordering::SeqCst) {
                    http_json(r#"{"models":[{"name":"qwen2.5:7b"}]}"#)
                } else {
                    http_json(r#"{"models":[]}"#)
                }
            } else if req.contains("/api/pull") {
                has.store(true, Ordering::SeqCst);
                let body = "{\"status\":\"downloading\",\"completed\":50,\"total\":100}\n\
                            {\"status\":\"success\"}\n";
                format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/x-ndjson\r\nContent-Length: {}\r\n\r\n{}",
                    body.len(),
                    body
                )
            } else if req.contains("/api/generate") {
                http_json(r#"{"done":true}"#)
            } else {
                "HTTP/1.1 404 Not Found\r\nContent-Length: 2\r\n\r\n{}".into()
            }
        });
        let probe = probe_ollama(&base);
        assert_eq!(probe["running"], true);
        let mut progress = Vec::new();
        let started = start_inference(
            &json!({
                "kind": "ollama", "ollamaModel": "qwen2.5:7b",
                "ollamaUrl": base, "id": "pull-rust-1"
            }),
            |p| progress.push(p),
        )
        .unwrap();
        assert_eq!(started["llmPrefs"]["llmEngine"], "ollama");
        assert_eq!(started["llmPrefs"]["llmOllamaModel"], "qwen2.5:7b");
        assert!(progress.iter().any(|p| p["percent"] == 50.0));
        assert_eq!(inference_status()["running"], true);
        let stopped = stop_inference();
        assert_eq!(stopped["stopped"], "ollama");
        let reqs = requests.lock().unwrap().clone();
        assert!(reqs.iter().any(|r| r.contains("/api/pull")));
        assert!(reqs.iter().any(|r| r.contains("\"keep_alive\":0")));
    }

    #[test]
    fn llama_detect_and_missing() {
        let missing = detect_llama_server("/no/such/llama-server");
        assert_eq!(missing["found"], false);
        let err = start_inference(
            &json!({
                "kind": "llama", "modelPath": "/no/such/model.gguf",
                "serverPath": "/no/such/llama-server"
            }),
            |_| {},
        )
        .unwrap_err();
        assert!(err.contains("找不到模型檔"), "{}", err);
    }
}
