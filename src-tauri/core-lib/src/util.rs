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
    let mut cmd = Command::new(program);
    #[cfg(windows)]
    { use std::os::windows::process::CommandExt; cmd.creation_flags(0x0800_0000); }
    cmd
}

pub struct RunOutput {
    pub success: bool,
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
    Ok(RunOutput { success: status.success(), stdout, stderr })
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

/// 目錄列表（監看資料夾輪詢用）：name/path/isDir/size/mtimeMs。
pub fn list_dir(path: &str) -> Result<Value, String> {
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

#[cfg(test)]
mod tests {
    use super::*;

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
