//! v12 共用工具：base64、外部程式偵測/執行（逾時）、暫存目錄、目錄列表。
//! 不新增 crate 相依（base64 自寫），維持離線可建。

use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

/* ---------- base64（標準字母表，含 padding） ---------- */

const B64: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

pub fn base64_encode(data: &[u8]) -> String {
    let mut out = String::with_capacity((data.len() + 2) / 3 * 4);
    for chunk in data.chunks(3) {
        let b = [chunk[0], *chunk.get(1).unwrap_or(&0), *chunk.get(2).unwrap_or(&0)];
        let n = ((b[0] as u32) << 16) | ((b[1] as u32) << 8) | b[2] as u32;
        out.push(B64[(n >> 18) as usize & 63] as char);
        out.push(B64[(n >> 12) as usize & 63] as char);
        out.push(if chunk.len() > 1 { B64[(n >> 6) as usize & 63] as char } else { '=' });
        out.push(if chunk.len() > 2 { B64[n as usize & 63] as char } else { '=' });
    }
    out
}

pub fn base64_decode(s: &str) -> Result<Vec<u8>, String> {
    let mut table = [255u8; 256];
    for (i, c) in B64.iter().enumerate() {
        table[*c as usize] = i as u8;
    }
    let clean: Vec<u8> = s.bytes().filter(|b| !b.is_ascii_whitespace()).collect();
    if clean.len() % 4 != 0 {
        return Err("base64 長度不正確".into());
    }
    let mut out = Vec::with_capacity(clean.len() / 4 * 3);
    for chunk in clean.chunks(4) {
        let mut vals = [0u32; 4];
        let mut pad = 0;
        for (i, c) in chunk.iter().enumerate() {
            if *c == b'=' {
                pad += 1;
                vals[i] = 0;
            } else {
                let v = table[*c as usize];
                if v == 255 {
                    return Err("base64 含非法字元".into());
                }
                vals[i] = v as u32;
            }
        }
        if pad > 2 {
            return Err("base64 padding 不正確".into());
        }
        let n = (vals[0] << 18) | (vals[1] << 12) | (vals[2] << 6) | vals[3];
        out.push((n >> 16) as u8);
        if pad < 2 {
            out.push((n >> 8) as u8);
        }
        if pad < 1 {
            out.push(n as u8);
        }
    }
    Ok(out)
}

/* ---------- 外部程式偵測 ---------- */

/// 依序檢查：環境變數覆寫（使用者自訂路徑/測試）→ PATH → 已知安裝路徑。
/// env 覆寫值若為空字串或不存在，視為「明確停用」回 None（不繼續找），
/// 讓使用者能強制走內建路徑，也讓測試可模擬未安裝。
pub fn find_program(env_var: &str, names: &[&str], candidates: &[&str]) -> Option<PathBuf> {
    if let Ok(v) = std::env::var(env_var) {
        if v.trim().is_empty() {
            return None;
        }
        let p = PathBuf::from(v.trim());
        return if p.exists() { Some(p) } else { None };
    }
    if let Some(path_var) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&path_var) {
            for name in names {
                let p = dir.join(name);
                if p.is_file() {
                    return Some(p);
                }
            }
        }
    }
    for cand in candidates {
        let expanded = expand_env_prefix(cand);
        let p = PathBuf::from(&expanded);
        if p.is_file() {
            return Some(p);
        }
    }
    None
}

/// 展開路徑開頭的 %VAR%（Windows）或 $VAR（Unix）。
fn expand_env_prefix(path: &str) -> String {
    if let Some(rest) = path.strip_prefix('%') {
        if let Some(end) = rest.find('%') {
            let var = &rest[..end];
            if let Ok(val) = std::env::var(var) {
                return format!("{}{}", val, &rest[end + 1..]);
            }
        }
    }
    if let Some(rest) = path.strip_prefix('$') {
        let var: String = rest.chars().take_while(|c| c.is_ascii_alphanumeric() || *c == '_').collect();
        if !var.is_empty() {
            if let Ok(val) = std::env::var(&var) {
                return format!("{}{}", val, &rest[var.len()..]);
            }
        }
    }
    path.to_string()
}

/// 安靜運行外部程式，不彈 CMD 視窗（Windows CREATE_NO_WINDOW）。
/// 所有外部程序一律經此建立，守門測試掃描禁止直接 Command::new。
pub fn no_window_command<S: AsRef<std::ffi::OsStr>>(program: S) -> Command {
    #[allow(unused_mut)]
    let mut cmd = Command::new(program);
    #[cfg(windows)]
    { use std::os::windows::process::CommandExt; cmd.creation_flags(0x0800_0000); }
    cmd
}

pub struct RunOutput {
    pub success: bool,
    pub code: Option<i32>,
    pub stdout: Vec<u8>,
    pub stderr: Vec<u8>,
}

/// 執行外部程式並等待，逾時 kill。stdout/stderr 以執行緒讀取避免 pipe 塞滿。
pub fn run_with_timeout(
    program: &Path,
    args: &[String],
    timeout: Duration,
) -> Result<RunOutput, String> {
    let mut cmd = no_window_command(program);
    let mut child = cmd
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("無法啟動 {}：{}", program.display(), e))?;
    let mut out_pipe = child.stdout.take();
    let mut err_pipe = child.stderr.take();
    let out_thread = std::thread::spawn(move || {
        let mut buf = Vec::new();
        if let Some(p) = out_pipe.as_mut() {
            use std::io::Read;
            let _ = p.read_to_end(&mut buf);
        }
        buf
    });
    let err_thread = std::thread::spawn(move || {
        let mut buf = Vec::new();
        if let Some(p) = err_pipe.as_mut() {
            use std::io::Read;
            let _ = p.read_to_end(&mut buf);
        }
        buf
    });
    let start = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(s)) => break s,
            Ok(None) => {
                if start.elapsed() > timeout {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(format!(
                        "{} 執行逾時（{} 秒），已中止",
                        program.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(),
                        timeout.as_secs()
                    ));
                }
                std::thread::sleep(Duration::from_millis(50));
            }
            Err(e) => return Err(format!("等待外部程式失敗：{}", e)),
        }
    };
    let stdout = out_thread.join().unwrap_or_default();
    let stderr = err_thread.join().unwrap_or_default();
    Ok(RunOutput { success: status.success(), code: status.code(), stdout, stderr })
}

/// 建立唯一暫存目錄（呼叫端負責用完刪除）。
pub fn temp_dir(tag: &str) -> Result<PathBuf, String> {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let dir = std::env::temp_dir().join(format!(
        "pdf-editor-tw-{}-{}-{}",
        tag,
        std::process::id(),
        nanos
    ));
    std::fs::create_dir_all(&dir).map_err(|e| format!("建立暫存目錄失敗：{}", e))?;
    Ok(dir)
}

pub fn sanitize_file_name(name: &str) -> String {
    let safe: String = name
        .chars()
        .map(|c| if "\\/:*?\"<>|".contains(c) || (c as u32) < 0x20 { '_' } else { c })
        .collect();
    let trimmed = safe.trim().trim_matches('.');
    if trimmed.is_empty() { "document".into() } else { trimmed.to_string() }
}

/* ---------- 路徑守衛（Tauri 自訂指令） ----------
   capability 只限制內建 plugin；自訂 Rust 指令收到的路徑來自 WebView，
   必須在 Rust 端自己限制，否則畫面層被攻破時可讀寫任意檔案。
   原則：使用者正常開/存文件的位置（桌面、文件、下載、其他磁碟、
   網路磁碟）全部放行；只擋系統目錄、憑證目錄、啟動資料夾，
   以及寫入可執行/腳本檔、讀取憑證檔。 */

fn norm_path_components(path: &str) -> Vec<String> {
    let mut s = path.trim().replace('\\', "/");
    if let Some(rest) = s.strip_prefix("//?/") {
        s = rest.to_string();
    }
    let mut out: Vec<String> = Vec::new();
    for part in s.split('/') {
        let p = part.trim().trim_end_matches(['.', ' ']).to_lowercase();
        if p.is_empty() || p == "." {
            continue;
        }
        if p == ".." {
            // 詞彙層先消掉 ..，避免 C:/Users/x/../../Windows 繞過
            if out.last().map(|l: &String| l.len() != 2 || !l.ends_with(':')).unwrap_or(false) {
                out.pop();
            }
            continue;
        }
        out.push(p);
    }
    out
}

fn is_drive_component(c: &str) -> bool {
    c.len() == 2 && c.ends_with(':') && c.as_bytes()[0].is_ascii_alphabetic()
}

/// 系統/憑證/啟動等敏感位置（讀、寫、列目錄一律拒絕）。
pub fn is_sensitive_path(path: &str) -> bool {
    let comps = norm_path_components(path);
    if comps.is_empty() {
        return true;
    }
    // UNC 管理分享（\\主機\C$\Windows、ADMIN$、IPC$）等同本機磁碟根，
    // 不能因前面多了主機名就繞過系統目錄檢查；一般網路分享照常放行。
    let trimmed = path.trim().replace('\\', "/");
    let unc = if comps[0] == "unc" && comps.len() > 2 {
        Some((2usize, 3usize))
    } else if trimmed.starts_with("//") && !trimmed.starts_with("//?/") && comps.len() > 1 {
        Some((1usize, 2usize))
    } else {
        None
    };
    if let Some((share_idx, rest_idx)) = unc {
        let share = &comps[share_idx];
        if share == "admin$" || share == "ipc$" {
            return true;
        }
        let admin_drive = share.len() == 2
            && share.as_bytes()[0].is_ascii_alphabetic()
            && share.as_bytes()[1] == b'$';
        if admin_drive {
            if let Some(first) = comps.get(rest_idx) {
                if [
                    "windows", "program files", "program files (x86)", "programdata",
                    "system volume information", "$recycle.bin", "recovery", "boot", "efi",
                ]
                .contains(&first.as_str())
                {
                    return true;
                }
            }
        }
    }
    // 磁碟根目錄下的系統資料夾：C:\Windows、D:\Program Files 等
    let root_idx = if is_drive_component(&comps[0]) { 1 } else { 0 };
    if let Some(first) = comps.get(root_idx) {
        if [
            "windows",
            "program files",
            "program files (x86)",
            "programdata",
            "system volume information",
            "$recycle.bin",
            "recovery",
            "boot",
            "efi",
        ]
        .contains(&first.as_str())
        {
            return true;
        }
    }
    // Unix 系統目錄（絕對路徑）
    if path.trim().starts_with('/')
        && ["etc", "root", "proc", "sys", "dev", "boot"].contains(&comps[0].as_str())
    {
        return true;
    }
    for (i, c) in comps.iter().enumerate() {
        if [".ssh", ".aws", ".gnupg", ".kube", ".docker"].contains(&c.as_str()) {
            return true;
        }
        if c == "appdata" {
            // AppData\Local\Temp 是 Windows 系統暫存區，開/存暫存 PDF、
            // 列暫存資料夾是正常路徑（CI 的 list_dir 測試也在這裡），豁免；
            // AppData 其他位置（Roaming 憑證、啟動資料夾等）照擋。
            let is_temp = comps.get(i + 1).map(|v| v.as_str()) == Some("local")
                && comps.get(i + 2).map(|v| v.as_str()) == Some("temp");
            if !is_temp {
                return true;
            }
        }
    }
    // 啟動資料夾：.../Start Menu/Programs/Startup
    if comps.windows(3).any(|w| {
        w[0] == "start menu" && w[1] == "programs" && w[2] == "startup"
    }) {
        return true;
    }
    false
}

fn path_file_name(path: &str) -> String {
    norm_path_components(path).pop().unwrap_or_default()
}

fn path_extension(path: &str) -> String {
    let name = path_file_name(path);
    match name.rfind('.') {
        Some(i) if i > 0 => name[i + 1..].to_string(),
        _ => String::new(),
    }
}

/// 含 ADS（file.pdf:hidden）或保留裝置名的路徑一律拒絕。
fn has_ads_or_reserved_name(path: &str) -> bool {
    let comps = norm_path_components(path);
    for (i, c) in comps.iter().enumerate() {
        if c.contains(':') && !(i == 0 && is_drive_component(c)) {
            return true;
        }
    }
    let stem = path_file_name(path)
        .split('.')
        .next()
        .unwrap_or("")
        .to_string();
    ["con", "prn", "aux", "nul"]
        .contains(&stem.as_str())
        || ((stem.starts_with("com") || stem.starts_with("lpt"))
            && stem.len() == 4
            && stem.as_bytes()[3].is_ascii_digit())
}

/// 詞彙檢查看不到 junction/symlink：把路徑（或最近的既有上層資料夾，
/// 寫新檔時用）解析成真實位置再檢查一次，避免桌面連結指向
/// AppData/Windows 就繞過。解析不到（路徑不存在）只靠詞彙檢查。
fn canonical_is_sensitive(path: &str) -> bool {
    let p = Path::new(path);
    for anc in p.ancestors() {
        if anc.as_os_str().is_empty() {
            continue;
        }
        if let Ok(real) = anc.canonicalize() {
            return is_sensitive_path(&real.to_string_lossy());
        }
    }
    false
}

/// 讀檔守衛：擋敏感位置、憑證檔與可執行檔；文件/圖片/設定照常。
pub fn guard_read_path(path: &str) -> Result<(), String> {
    if is_sensitive_path(path) || canonical_is_sensitive(path) || has_ads_or_reserved_name(path) {
        return Err(format!("拒絕讀取受保護路徑：{}", path));
    }
    let name = path_file_name(path);
    if name.starts_with(".env")
        || name == "credentials"
        || name.starts_with("id_rsa")
        || name.starts_with("id_ed25519")
        || name.starts_with("id_ecdsa")
        || name.starts_with("id_dsa")
        || name == "ntuser.dat"
        || ["pem", "key", "pfx", "p12", "kdbx", "ppk", "ovpn", "exe", "dll", "com", "msi"]
            .contains(&path_extension(path).as_str())
    {
        return Err(format!("拒絕讀取受保護檔案：{}", path));
    }
    Ok(())
}

/// 寫檔守衛：擋敏感位置與可執行/腳本檔（.scr 為 CAD 腳本功能，
/// 保留放行，但啟動資料夾仍擋）。文件類副檔名照常。
pub fn guard_write_path(path: &str) -> Result<(), String> {
    if is_sensitive_path(path) || canonical_is_sensitive(path) || has_ads_or_reserved_name(path) {
        return Err(format!("拒絕寫入受保護路徑：{}", path));
    }
    if [
        "exe", "dll", "com", "bat", "cmd", "ps1", "psm1", "vbs", "vbe", "js",
        "jse", "wsf", "wsh", "msi", "msp", "jar", "lnk", "reg", "hta", "cpl",
        "inf", "scf", "gadget", "url", "chm", "msc", "application", "appref-ms",
        "xbap", "library-ms", "search-ms", "website",
    ]
    .contains(&path_extension(path).as_str())
    {
        return Err(format!("拒絕寫入可執行/腳本檔：{}", path));
    }
    Ok(())
}

/// 資料夾守衛（列目錄、模型資料夾、開啟資料夾）：
/// 擋敏感位置與磁碟根目錄本身。
pub fn guard_dir_path(path: &str) -> Result<(), String> {
    if is_sensitive_path(path) || canonical_is_sensitive(path) {
        return Err(format!("拒絕存取受保護資料夾：{}", path));
    }
    let comps = norm_path_components(path);
    if comps.len() <= 1 {
        return Err(format!("拒絕使用根目錄：{}", path));
    }
    Ok(())
}

/// 目錄列表（監看資料夾輪詢用）：name/path/isDir/size/mtimeMs。
pub fn list_dir(path: &str) -> Result<Value, String> {
    guard_dir_path(path)?;
    let dir = Path::new(path);
    if !dir.is_dir() {
        return Err(format!("資料夾不存在：{}", path));
    }
    let mut entries = Vec::new();
    let rd = std::fs::read_dir(dir).map_err(|e| format!("讀取資料夾失敗：{}", e))?;
    for entry in rd.flatten() {
        let meta = match entry.metadata() {
            Ok(m) => m,
            Err(_) => continue,
        };
        let mtime_ms = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        entries.push(json!({
            "name": entry.file_name().to_string_lossy(),
            "path": entry.path().to_string_lossy(),
            "isDir": meta.is_dir(),
            "size": meta.len(),
            "mtimeMs": mtime_ms,
        }));
    }
    entries.sort_by(|a, b| {
        a["name"].as_str().unwrap_or("").cmp(b["name"].as_str().unwrap_or(""))
    });
    Ok(json!(entries))
}

/// RGBA（上到下）轉 Windows CF_DIB（BITMAPINFOHEADER + BGRA，負高度 top-down）。
/// 整頁快照剪貼簿走原生路徑，避免 WebView2 navigator.clipboard 在
/// 長時間渲染後因使用者啟用逾時/權限而靜默失敗（wang 實機：整頁快照沒作用）。
pub fn rgba_to_dib(width: u32, height: u32, rgba: &[u8]) -> Result<Vec<u8>, String> {
    if width == 0 || height == 0 { return Err("圖片尺寸為 0".into()); }
    let need = (width as usize).checked_mul(height as usize).and_then(|n| n.checked_mul(4))
        .ok_or("圖片尺寸過大")?;
    if rgba.len() < need { return Err("RGBA 資料不足".into()); }
    let mut dib = Vec::with_capacity(40 + need);
    dib.extend_from_slice(&40u32.to_le_bytes());
    dib.extend_from_slice(&(width as i32).to_le_bytes());
    dib.extend_from_slice(&(-(height as i32)).to_le_bytes());
    dib.extend_from_slice(&1u16.to_le_bytes());
    dib.extend_from_slice(&32u16.to_le_bytes());
    dib.extend_from_slice(&0u32.to_le_bytes()); // BI_RGB
    dib.extend_from_slice(&(need as u32).to_le_bytes());
    dib.extend_from_slice(&[0u8; 16]);
    for px in rgba[..need].chunks_exact(4) {
        dib.extend_from_slice(&[px[2], px[1], px[0], px[3]]);
    }
    Ok(dib)
}

/// Windows CF_DIB / CF_DIBV5 轉 RGBA（上到下）。
/// 貼上剪貼簿圖片走原生路徑：WebView2 的 navigator.clipboard.read()
/// 需要 clipboard-read 權限，Tauri 殼層未授權時會被拒，前端 catch 後
/// 就誤報「剪貼簿是空的」（wang 2026-12-28 實機：截圖與複製文字都貼不上）。
/// 支援 24/32bpp、BI_RGB 與 32bpp BI_BITFIELDS（預設 BGRA 遮罩）、
/// top-down（負高度）與 bottom-up（正高度）。截圖工具的 DIB alpha 常全為 0，
/// 全 0 時視為不透明，避免貼上變全透明看不見。
pub fn dib_to_rgba(dib: &[u8]) -> Result<(u32, u32, Vec<u8>), String> {
    if dib.len() < 40 { return Err("DIB 資料太短".into()); }
    let header_size = u32::from_le_bytes(dib[0..4].try_into().unwrap()) as usize;
    if header_size < 40 || dib.len() < header_size { return Err("DIB 標頭不正確".into()); }
    let width_i = i32::from_le_bytes(dib[4..8].try_into().unwrap());
    let height_i = i32::from_le_bytes(dib[8..12].try_into().unwrap());
    let planes = u16::from_le_bytes(dib[12..14].try_into().unwrap());
    let bpp = u16::from_le_bytes(dib[14..16].try_into().unwrap());
    let compression = u32::from_le_bytes(dib[16..20].try_into().unwrap());
    let colors_used = u32::from_le_bytes(dib[32..36].try_into().unwrap()) as usize;
    if planes != 1 { return Err("DIB planes 不正確".into()); }
    if width_i <= 0 || height_i == 0 { return Err("DIB 尺寸不正確".into()); }
    if bpp != 24 && bpp != 32 { return Err(format!("不支援的 DIB 位元深度：{}", bpp)); }
    // BI_RGB=0；BI_BITFIELDS=3 只接受 32bpp 預設 BGRA 遮罩（截圖常見）
    if compression != 0 && !(compression == 3 && bpp == 32) {
        return Err(format!("不支援的 DIB 壓縮方式：{}", compression));
    }
    let width = width_i as u32;
    let height = height_i.unsigned_abs();
    if width > 20000 || height > 20000
        || (width as u64) * (height as u64) > 100_000_000 {
        return Err("DIB 圖片尺寸過大".into());
    }
    // 像素資料在標頭＋調色盤（24/32bpp 通常 0）＋bitfields 遮罩之後
    let mut offset = header_size + colors_used * 4;
    if compression == 3 && header_size == 40 { offset += 12; }
    let bytes_pp = (bpp / 8) as usize;
    let stride = ((width as usize * bytes_pp) + 3) & !3;
    let need = stride.checked_mul(height as usize).ok_or("DIB 尺寸過大")?;
    if dib.len() < offset + need { return Err("DIB 像素資料不足".into()); }
    let top_down = height_i < 0;
    let mut rgba = vec![0u8; width as usize * height as usize * 4];
    let mut any_alpha = false;
    for row in 0..height as usize {
        let src_row = if top_down { row } else { height as usize - 1 - row };
        let src = offset + src_row * stride;
        let dst = row * width as usize * 4;
        for col in 0..width as usize {
            let s = src + col * bytes_pp;
            let d = dst + col * 4;
            rgba[d] = dib[s + 2];
            rgba[d + 1] = dib[s + 1];
            rgba[d + 2] = dib[s];
            rgba[d + 3] = if bpp == 32 { dib[s + 3] } else { 255 };
            if rgba[d + 3] != 0 { any_alpha = true; }
        }
    }
    if !any_alpha {
        for px in rgba.chunks_exact_mut(4) { px[3] = 255; }
    }
    Ok((width, height, rgba))
}

/// CF_UNICODETEXT bytes（UTF-16LE，NUL 結尾）轉 String。
pub fn utf16le_bytes_to_string(bytes: &[u8]) -> String {
    let units: Vec<u16> = bytes.chunks_exact(2)
        .map(|c| u16::from_le_bytes([c[0], c[1]]))
        .take_while(|&u| u != 0)
        .collect();
    String::from_utf16_lossy(&units)
}

/// String 轉 CF_UNICODETEXT bytes（UTF-16LE＋NUL 結尾）。
pub fn string_to_utf16le_bytes(text: &str) -> Vec<u8> {
    let mut out = Vec::with_capacity((text.len() + 1) * 2);
    for u in text.encode_utf16() { out.extend_from_slice(&u.to_le_bytes()); }
    out.extend_from_slice(&[0, 0]);
    out
}

/* ---------- renderer 檔案指令守衛 ----------
   Tauri 自訂 command 不受 capabilities 限制：renderer 任何 JS 都能
   invoke。正常流程是使用者在對話框選路徑後寫文件，但被攻陷的
   renderer 可直接指定任意路徑。故寫入拒絕可執行/腳本副檔名與
   本程式設定檔（覆寫 store 可植入 CAD 路徑/端點，繞過匯入清理），
   讀取拒絕設定檔（內含加密金鑰與全部偏好）；一般文件/圖片/
   試算表等輸出不受影響。ADS（file.pdf:evil）一併拒絕。 */
const BLOCKED_WRITE_EXTS: [&str; 24] = [
    "exe", "dll", "com", "scr", "msi", "msp", "bat", "cmd", "ps1", "psm1",
    "vbs", "vbe", "js", "jse", "wsf", "wsh", "hta", "lnk", "url", "reg",
    "inf", "sys", "ocx", "cpl",
];

fn final_component(path: &str) -> &str {
    path.rsplit(['/', '\\']).next().unwrap_or(path)
}

pub fn guard_renderer_write_path(path: &str) -> Result<(), String> {
    let name = final_component(path.trim());
    if name.is_empty() || name.contains(':') {
        return Err("不允許的檔案路徑".into());
    }
    if name.eq_ignore_ascii_case("pdf-editor-tw-store.json") {
        return Err("不允許直接覆寫程式設定檔".into());
    }
    // 雙副檔名（a.pdf.exe）與尾隨點/空白（Windows 會剝除）都要擋
    let trimmed = name.trim_end_matches(['.', ' ']);
    if let Some(ext) = trimmed.rsplit('.').next() {
        if trimmed.contains('.')
            && BLOCKED_WRITE_EXTS
                .iter()
                .any(|e| ext.eq_ignore_ascii_case(e))
        {
            return Err(format!(
                "不允許寫入可執行/腳本檔案（.{}）",
                ext.to_lowercase()
            ));
        }
    }
    Ok(())
}

pub fn guard_renderer_read_path(path: &str) -> Result<(), String> {
    let name = final_component(path.trim());
    if name.eq_ignore_ascii_case("pdf-editor-tw-store.json") {
        return Err("不允許直接讀取程式設定檔".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn renderer_path_guards() {
        for ok in ["C:\\docs\\a.pdf", "/tmp/a.xlsx", "D:\\圖\\b (1).png", "a.dxf"] {
            assert!(guard_renderer_write_path(ok).is_ok(), "{}", ok);
        }
        for bad in [
            "C:\\Users\\x\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Startup\\evil.exe",
            "a.pdf.exe", "a.BAT", "a.ps1 ", "a.lnk", "doc.pdf:evil",
            "C:\\data\\pdf-editor-tw-store.json", "PDF-EDITOR-TW-STORE.JSON",
        ] {
            assert!(guard_renderer_write_path(bad).is_err(), "{}", bad);
        }
        assert!(guard_renderer_read_path("C:\\data\\pdf-editor-tw-store.json").is_err());
        assert!(guard_renderer_read_path("C:\\docs\\a.pdf").is_ok());
    }

    #[test]
    fn base64_roundtrip() {
        for data in [&b""[..], b"f", b"fo", b"foo", b"hello world", &[0u8, 255, 128, 1, 2, 3]] {
            assert_eq!(base64_decode(&base64_encode(data)).unwrap(), data);
        }
        assert_eq!(base64_encode(b"foo"), "Zm9v");
        assert!(base64_decode("!!").is_err());
        assert!(base64_decode("Zm9").is_err());
    }

    #[test]
    fn find_program_env_override() {
        std::env::set_var("PDF_EDITOR_TEST_PROG", "");
        assert!(find_program("PDF_EDITOR_TEST_PROG", &["sh"], &[]).is_none());
        std::env::remove_var("PDF_EDITOR_TEST_PROG");
        // PATH 應找得到 sh（Linux 測試環境）
        if cfg!(unix) {
            assert!(find_program("PDF_EDITOR_TEST_PROG_X", &["sh"], &[]).is_some());
        }
    }

    #[test]
    fn rgba_to_dib_layout() {
        let dib = rgba_to_dib(2, 1, &[255, 0, 0, 255, 0, 0, 255, 128]).unwrap();
        assert_eq!(dib.len(), 40 + 8);
        assert_eq!(&dib[40..44], &[0, 0, 255, 255]); // BGRA 紅
        assert_eq!(&dib[44..48], &[255, 0, 0, 128]); // BGRA 藍
        assert_eq!(i32::from_le_bytes(dib[8..12].try_into().unwrap()), -1);
        assert!(rgba_to_dib(2, 2, &[0; 4]).is_err());
    }

    #[test]
    fn dib_to_rgba_roundtrip_and_screenshot_alpha() {
        // 自家 rgba_to_dib（top-down 32bpp）往返
        let src = [255, 0, 0, 255, 0, 255, 0, 128, 0, 0, 255, 255, 9, 8, 7, 255];
        let dib = rgba_to_dib(2, 2, &src).unwrap();
        let (w, h, rgba) = dib_to_rgba(&dib).unwrap();
        assert_eq!((w, h), (2, 2));
        assert_eq!(rgba, src);
        // 截圖 DIB：alpha 全 0 必須視為不透明，否則貼上看不見
        let mut shot = rgba_to_dib(1, 1, &[10, 20, 30, 0]).unwrap();
        shot[40 + 3] = 0;
        let (_, _, rgba) = dib_to_rgba(&shot).unwrap();
        assert_eq!(rgba, [10, 20, 30, 255]);
    }

    #[test]
    fn dib_to_rgba_24bpp_bottom_up() {
        // 2x2 24bpp bottom-up：檔案第一列是圖片最下列，列寬補齊 4 bytes
        let mut dib = Vec::new();
        dib.extend_from_slice(&40u32.to_le_bytes());
        dib.extend_from_slice(&2i32.to_le_bytes());
        dib.extend_from_slice(&2i32.to_le_bytes()); // 正高度 = bottom-up
        dib.extend_from_slice(&1u16.to_le_bytes());
        dib.extend_from_slice(&24u16.to_le_bytes());
        dib.extend_from_slice(&0u32.to_le_bytes());
        dib.extend_from_slice(&16u32.to_le_bytes());
        dib.extend_from_slice(&[0u8; 16]);
        // 最下列（BGR）：藍、白 + 補齊 2 bytes
        dib.extend_from_slice(&[255, 0, 0, 255, 255, 255, 0, 0]);
        // 最上列（BGR）：紅、綠 + 補齊 2 bytes
        dib.extend_from_slice(&[0, 0, 255, 0, 255, 0, 0, 0]);
        let (w, h, rgba) = dib_to_rgba(&dib).unwrap();
        assert_eq!((w, h), (2, 2));
        assert_eq!(rgba, [255, 0, 0, 255, 0, 255, 0, 255,
                           0, 0, 255, 255, 255, 255, 255, 255]);
        // 截斷/不支援格式要報錯，不可產出假圖
        assert!(dib_to_rgba(&dib[..50]).is_err());
        assert!(dib_to_rgba(&[0u8; 10]).is_err());
    }

    #[test]
    fn utf16le_clipboard_text_roundtrip() {
        let bytes = string_to_utf16le_bytes("貼上文字 ABC");
        assert_eq!(&bytes[bytes.len() - 2..], &[0, 0]);
        assert_eq!(utf16le_bytes_to_string(&bytes), "貼上文字 ABC");
        // NUL 之後的殘留資料不可讀進來
        let mut dirty = bytes.clone();
        dirty.extend_from_slice(&string_to_utf16le_bytes("殘留"));
        assert_eq!(utf16le_bytes_to_string(&dirty), "貼上文字 ABC");
        assert_eq!(utf16le_bytes_to_string(&[]), "");
    }

    #[test]
    fn path_guard_blocks_sensitive_and_allows_documents() {
        // 正常文件位置全放行（含其他磁碟、中文資料夾、CAD .scr）
        for ok in [
            r"C:\Users\wang\Desktop\圖面.pdf",
            r"D:\文件\windows\說明.pdf",
            r"C:\Users\wang\Downloads\表單.xlsx",
            r"E:\models\gemma.gguf",
            r"C:\Users\wang\Desktop\圖塊.scr",
            "/home/wang/Documents/a.pdf",
        ] {
            assert!(guard_read_path(ok).is_ok(), "read {ok}");
            assert!(guard_write_path(ok).is_ok(), "write {ok}");
        }
        // 系統/憑證/啟動位置拒絕（含 .. 繞過與 ADS）
        for bad in [
            r"C:\Windows\System32\config\SAM",
            r"C:\Program Files\app\a.pdf",
            r"C:\Users\wang\AppData\Roaming\a.pdf",
            r"C:\Users\wang\.ssh\id_ed25519",
            r"C:\Users\wang\Desktop\..\AppData\x.pdf",
            r"C:\Users\wang\AppData\Roaming\Microsoft\Windows\Start Menu\Programs\Startup\x.pdf",
            r"C:\Users\wang\Desktop\a.pdf:hidden",
            "/etc/passwd",
        ] {
            assert!(guard_read_path(bad).is_err(), "read {bad}");
            assert!(guard_write_path(bad).is_err(), "write {bad}");
        }
        // 憑證檔與可執行檔
        assert!(guard_read_path(r"C:\Users\wang\Desktop\.env").is_err());
        assert!(guard_read_path(r"C:\Users\wang\Desktop\cert.pem").is_err());
        assert!(guard_write_path(r"C:\Users\wang\Desktop\evil.exe").is_err());
        assert!(guard_write_path(r"C:\Users\wang\Desktop\evil.PDF.EXE").is_err());
        assert!(guard_write_path(r"C:\Users\wang\Desktop\evil.bat ").is_err());
        assert!(guard_write_path(r"C:\Users\wang\Desktop\run.ps1").is_err());
        // 資料夾守衛：根目錄與系統目錄拒絕，一般資料夾放行
        assert!(guard_dir_path(r"C:\").is_err());
        assert!(guard_dir_path(r"C:\Windows").is_err());
        assert!(guard_dir_path(r"D:\models").is_ok());
        assert!(list_dir(r"C:\Windows").is_err());
        // AppData\Local\Temp（Windows 暫存區）放行，Roaming 照擋
        assert!(guard_read_path(r"C:\Users\wang\AppData\Local\Temp\a.pdf").is_ok());
        assert!(guard_write_path(r"C:\Users\wang\AppData\Local\Temp\a.pdf").is_ok());
        assert!(guard_dir_path(r"C:\Users\wang\AppData\Local\Temp").is_ok());
        // UNC 管理分享不能繞過，一般網路分享放行
        assert!(guard_write_path(r"\\localhost\C$\Windows\evil.pdf").is_err());
        assert!(guard_read_path(r"\\127.0.0.1\ADMIN$\x.pdf").is_err());
        assert!(guard_read_path(r"\\server\share\文件\a.pdf").is_ok());
        assert!(guard_write_path(r"C:\Users\wang\Desktop\evil.url").is_err());
        assert!(guard_read_path(r"C:\Users\wang\Desktop\key.ppk").is_err());
    }

    #[cfg(unix)]
    #[test]
    fn path_guard_resolves_symlink_to_sensitive_dir() {
        let dir = temp_dir("guard-link").unwrap();
        let target = dir.join("AppData").join("Roaming");
        std::fs::create_dir_all(&target).unwrap();
        std::fs::write(target.join("a.pdf"), b"hi").unwrap();
        let link = dir.join("link");
        std::os::unix::fs::symlink(&target, &link).unwrap();
        assert!(guard_read_path(link.join("a.pdf").to_str().unwrap()).is_err());
        assert!(guard_write_path(link.join("new.pdf").to_str().unwrap()).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn list_dir_basic() {
        let dir = temp_dir("list-test").unwrap();
        std::fs::write(dir.join("a.txt"), b"hi").unwrap();
        std::fs::create_dir(dir.join("sub")).unwrap();
        let v = list_dir(dir.to_str().unwrap()).unwrap();
        let arr = v.as_array().unwrap();
        assert_eq!(arr.len(), 2);
        assert_eq!(arr[0]["name"], "a.txt");
        assert_eq!(arr[0]["size"], 2);
        assert_eq!(arr[1]["isDir"], true);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
