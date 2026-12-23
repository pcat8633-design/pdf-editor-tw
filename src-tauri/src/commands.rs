//! Tauri commands：原 Electron main/IPC 的等效實作 + LLM + Rust 核心。
//! 前端經 src/renderer/bridge.js 對映 window.api 介面，操作方式不變。
//! 尚無等效實作的 Electron 功能（OCR/加密/簽章/Office 轉檔/掃描器/
//! 資料夾監看/網頁轉 PDF/TSA）在 bridge.js 明確回中文錯誤，清單見 ENGINE.md。

use base64::{engine::general_purpose::STANDARD, Engine as _};
use pdf_editor_core_lib::{llm, models, ops};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::time::Duration;
use tauri::ipc::Channel;
use tauri::Manager;
use tauri_plugin_opener::OpenerExt;

/// 原 rust-core sidecar 協定（條碼/向量解析/向量改寫/運算子計數），
/// 直接呼叫 core-lib，不再需要 sidecar exe。
#[tauri::command]
pub fn rust_engine(req: Value) -> Value {
    let line = req.to_string();
    serde_json::from_str(&ops::handle(&line))
        .unwrap_or_else(|_| json!({ "error": "rust core 回應解析失敗" }))
}

/// LLM chat（兩引擎，串流 delta 經 Channel 回前端）。
/// 金鑰只在 config 內傳到本機後端並放進 Authorization 標頭，不寫 log。
#[tauri::command]
pub async fn llm_chat(
    config: Value,
    messages: Value,
    on_delta: Channel<String>,
) -> Result<Value, String> {
    let cfg = llm::normalize_config(&config);
    let text = tauri::async_runtime::spawn_blocking(move || {
        llm::chat(&cfg, &messages, Duration::from_secs(300), |delta| {
            let _ = on_delta.send(delta.to_string());
        })
    })
    .await
    .map_err(|e| format!("LLM 工作執行失敗：{}", e))??;
    Ok(json!({ "text": text, "backend": "rust" }))
}

#[tauri::command]
pub async fn llm_test(config: Value) -> Result<Value, String> {
    let cfg = llm::normalize_config(&config);
    let reply = tauri::async_runtime::spawn_blocking(move || llm::test_connection(&cfg))
        .await
        .map_err(|e| format!("LLM 工作執行失敗：{}", e))??;
    Ok(json!({ "ok": true, "reply": reply, "backend": "rust" }))
}

fn file_json(path: &Path) -> Result<Value, String> {
    let bytes = std::fs::read(path)
        .map_err(|e| format!("讀取檔案失敗（{}）：{}", path.display(), e))?;
    Ok(json!({
        "name": path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(),
        "path": path.to_string_lossy(),
        "base64": STANDARD.encode(&bytes),
    }))
}

#[tauri::command]
pub fn read_file_base64(path: String) -> Result<Value, String> {
    file_json(Path::new(&path))
}

#[tauri::command]
pub fn write_file_base64(path: String, base64: String) -> Result<String, String> {
    let bytes = STANDARD
        .decode(&base64)
        .map_err(|e| format!("檔案內容解碼失敗：{}", e))?;
    std::fs::write(&path, &bytes)
        .map_err(|e| format!("寫入檔案失敗（{}）：{}", path, e))?;
    Ok(path)
}

/// 原地覆寫儲存：先備份 .bak，再寫暫存檔後 rename 取代（與 Electron 版同行為）。
#[tauri::command]
pub fn save_overwrite(
    path: String,
    base64: String,
    make_backup: bool,
) -> Result<Value, String> {
    if !path.to_lowercase().ends_with(".pdf") {
        return Err("原地覆寫只支援既有 PDF 路徑".into());
    }
    let target = Path::new(&path);
    if !target.exists() {
        return Err(format!("原檔案不存在：{}", path));
    }
    let backup = if make_backup {
        let bak = format!("{}.bak", path);
        std::fs::copy(target, &bak).map_err(|e| format!("備份失敗：{}", e))?;
        Some(bak)
    } else {
        None
    };
    let bytes = STANDARD
        .decode(&base64)
        .map_err(|e| format!("檔案內容解碼失敗：{}", e))?;
    let tmp = format!(
        "{}.tmp-{}",
        path,
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0)
    );
    std::fs::write(&tmp, &bytes).map_err(|e| format!("寫入暫存檔失敗：{}", e))?;
    if let Err(e) = std::fs::rename(&tmp, target) {
        let _ = std::fs::remove_file(&tmp);
        return Err(format!("取代原檔案失敗：{}", e));
    }
    Ok(json!({ "path": path, "backup": backup }))
}

fn store_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("取得設定目錄失敗：{}", e))?;
    std::fs::create_dir_all(&dir).map_err(|e| format!("建立設定目錄失敗：{}", e))?;
    Ok(dir.join("pdf-editor-tw-store.json"))
}

#[tauri::command]
pub fn store_get(app: tauri::AppHandle) -> Value {
    let path = match store_path(&app) {
        Ok(p) => p,
        Err(_) => return json!({}),
    };
    std::fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_else(|| json!({}))
}

#[tauri::command]
pub fn store_set(app: tauri::AppHandle, data: Value) -> Result<Value, String> {
    let path = store_path(&app)?;
    let mut merged = store_get(app);
    if let (Some(dst), Some(src)) = (merged.as_object_mut(), data.as_object()) {
        for (k, v) in src {
            dst.insert(k.clone(), v.clone());
        }
    }
    let text = serde_json::to_string_pretty(&merged).map_err(|e| e.to_string())?;
    std::fs::write(&path, text).map_err(|e| format!("寫入設定檔失敗：{}", e))?;
    Ok(merged)
}

#[tauri::command]
pub fn app_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

/// 讀取打包資源（字型/ICC）；前端 bridge 會先 fetch dist 內 assets，
/// 此 command 為備援路徑。
#[tauri::command]
pub fn read_asset_base64(app: tauri::AppHandle, name: String) -> Result<Value, String> {
    let safe = Path::new(&name)
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(res) = app.path().resource_dir() {
        candidates.push(res.join("assets").join(&safe));
        candidates.push(res.join(&safe));
    }
    candidates.push(PathBuf::from("assets").join(&safe));
    candidates.push(PathBuf::from("../assets").join(&safe));
    for cand in &candidates {
        if cand.exists() {
            let bytes = std::fs::read(cand)
                .map_err(|e| format!("讀取資源失敗（{}）：{}", cand.display(), e))?;
            return Ok(json!({ "name": safe, "base64": STANDARD.encode(&bytes) }));
        }
    }
    Err(format!("找不到資源檔：{}", safe))
}

#[tauri::command]
pub async fn http_get_json(url: String) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || llm::http_get_json(&url))
        .await
        .map_err(|e| format!("連線工作失敗：{}", e))?
}

/// TSA 時間戳記：原 Electron 版以 Node 函式庫組 ASN.1 請求，
/// Rust 版尚未移植，誠實回錯誤（見 ENGINE.md 缺口清單）。
#[tauri::command]
pub fn tsa_request(_url: String, _hash_hex: String) -> Result<Value, String> {
    Err("Tauri 版尚未支援 TSA 時間戳記請求（原 Electron 主程序功能）；請先用 Electron fallback 版。".into())
}

/// 命令列 --open 檔案 --page N，或直接傳入 .pdf 路徑（檔案關聯）。
#[tauri::command]
pub fn pending_open() -> Option<Value> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let mut target: Option<String> = None;
    let mut page: u64 = 1;
    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--open" if i + 1 < args.len() => {
                target = Some(args[i + 1].clone());
                i += 1;
            }
            "--page" if i + 1 < args.len() => {
                page = args[i + 1].parse().unwrap_or(1);
                i += 1;
            }
            a if a.to_lowercase().ends_with(".pdf") && target.is_none() => {
                target = Some(a.to_string());
            }
            _ => {}
        }
        i += 1;
    }
    let path = target?;
    if !Path::new(&path).exists() {
        return None;
    }
    let mut v = file_json(Path::new(&path)).ok()?;
    v["page"] = json!(page);
    Some(v)
}

fn temp_file(name: &str, base64: &str) -> Result<PathBuf, String> {
    let bytes = STANDARD
        .decode(base64)
        .map_err(|e| format!("檔案內容解碼失敗：{}", e))?;
    let dir = std::env::temp_dir().join("pdf-editor-tw");
    std::fs::create_dir_all(&dir).map_err(|e| format!("建立暫存目錄失敗：{}", e))?;
    let safe: String = name
        .chars()
        .map(|c| if "\\/:*?\"<>|".contains(c) { '_' } else { c })
        .collect();
    let path = dir.join(safe);
    std::fs::write(&path, &bytes).map_err(|e| format!("寫入暫存檔失敗：{}", e))?;
    Ok(path)
}

/// 列印：寫暫存 PDF 並以系統預設程式開啟供列印
/// （Tauri 無 Electron printToPDF 等效 API，誠實標示於 ENGINE.md）。
#[tauri::command]
pub fn print_pdf(app: tauri::AppHandle, base64: String) -> Result<String, String> {
    let name = format!(
        "pdf-editor-tw-print-{}.pdf",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0)
    );
    let path = temp_file(&name, &base64)?;
    app.opener()
        .open_path(path.to_string_lossy().into_owned(), None::<&str>)
        .map_err(|e| format!("開啟列印檔案失敗：{}", e))?;
    Ok(path.to_string_lossy().into_owned())
}

/// 寄送 Email：附件寫暫存檔、開啟 mailto、顯示附件所在資料夾
/// （mailto 無法自動夾帶附件，與 Electron 版同限制）。
#[tauri::command]
pub fn email_document(
    app: tauri::AppHandle,
    name: String,
    base64: String,
    mailto: Option<String>,
) -> Result<String, String> {
    let file_name = if name.to_lowercase().ends_with(".pdf") {
        name
    } else {
        format!("{}.pdf", name)
    };
    let path = temp_file(&file_name, &base64)?;
    if let Some(url) = mailto {
        let _ = app.opener().open_url(url, None::<&str>);
    }
    if let Some(dir) = path.parent() {
        let _ = app
            .opener()
            .open_path(dir.to_string_lossy().into_owned(), None::<&str>);
    }
    Ok(path.to_string_lossy().into_owned())
}

#[tauri::command]
pub fn open_app_folder(app: tauri::AppHandle) -> Result<String, String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let dir = exe
        .parent()
        .map(|p| p.to_path_buf())
        .unwrap_or_else(|| PathBuf::from("."));
    app.opener()
        .open_path(dir.to_string_lossy().into_owned(), None::<&str>)
        .map_err(|e| format!("開啟程式資料夾失敗：{}", e))?;
    Ok(dir.to_string_lossy().into_owned())
}

/* ---------- v11 本機模型管理器（HuggingFace / llama-server / Ollama） ----------
   邏輯在 core-lib models 模組，與 Electron 版 src/model-manager.js 同規格。
   HF token 由前端偏好設定傳入，只放 Authorization 標頭，不寫 log。
   模型資料夾預設 app data/models，可由偏好設定 modelDir 改路徑（opts.dir）。 */

fn model_dir_of(app: &tauri::AppHandle, opts: &Value) -> Result<PathBuf, String> {
    let dir = opts
        .get("dir")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .map(Ok)
        .unwrap_or_else(|| {
            app.path()
                .app_data_dir()
                .map(|d| d.join("models"))
                .map_err(|e| format!("取得設定目錄失敗：{}", e))
        })?;
    std::fs::create_dir_all(&dir).map_err(|e| format!("建立模型資料夾失敗：{}", e))?;
    Ok(dir)
}

#[tauri::command]
pub async fn hf_search(opts: Value) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || models::hf_search(&opts))
        .await
        .map_err(|e| format!("模型搜尋工作失敗：{}", e))?
}

#[tauri::command]
pub async fn hf_files(opts: Value) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || models::hf_files(&opts))
        .await
        .map_err(|e| format!("模型檔案查詢工作失敗：{}", e))?
}

/// 下載進度經 Channel 回前端（與 Electron model-download-progress 同格式）。
#[tauri::command]
pub async fn model_download(
    app: tauri::AppHandle,
    mut opts: Value,
    on_progress: Channel<Value>,
) -> Result<Value, String> {
    let dir = model_dir_of(&app, &opts)?;
    opts["dir"] = json!(dir.to_string_lossy());
    tauri::async_runtime::spawn_blocking(move || {
        models::download_model(&opts, |p| {
            let _ = on_progress.send(p);
        })
    })
    .await
    .map_err(|e| format!("模型下載工作失敗：{}", e))?
}

#[tauri::command]
pub fn model_cancel(id: String) -> bool {
    models::cancel_download(&id)
}

#[tauri::command]
pub fn model_list(app: tauri::AppHandle, opts: Value) -> Result<Value, String> {
    let dir = model_dir_of(&app, &opts)?;
    Ok(json!({
        "dir": dir.to_string_lossy(),
        "models": models::list_local_models(&dir),
        "recommended": models::recommended_json(),
    }))
}

/// 啟動推論（llama-server / Ollama）；Ollama pull 進度經 Channel 回前端。
/// 回傳含 llmPrefs，前端寫入偏好設定後總結/翻譯直接可用。
#[tauri::command]
pub async fn model_start(
    opts: Value,
    on_progress: Channel<Value>,
) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        models::start_inference(&opts, |p| {
            let _ = on_progress.send(p);
        })
    })
    .await
    .map_err(|e| format!("推論啟動工作失敗：{}", e))?
}

#[tauri::command]
pub async fn model_stop() -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(models::stop_inference)
        .await
        .map_err(|e| format!("推論停止工作失敗：{}", e))
}

#[tauri::command]
pub async fn model_status(app: tauri::AppHandle, opts: Value) -> Result<Value, String> {
    let dir = model_dir_of(&app, &opts)?;
    let mut status = tauri::async_runtime::spawn_blocking(move || models::full_status(&opts))
        .await
        .map_err(|e| format!("模型狀態查詢工作失敗：{}", e))?;
    status["dir"] = json!(dir.to_string_lossy());
    Ok(status)
}
