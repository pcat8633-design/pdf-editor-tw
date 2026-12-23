//! v12 網頁 / HTML 轉 PDF（Tauri 後端）。
//! 優先使用系統瀏覽器 headless 列印（Windows 內建 Edge 或 Chrome，
//! 版面含 CSS/圖片）；找不到瀏覽器或列印失敗時，抓取 HTML 內建解析成
//! blocks 由前端排版（文字與結構保留，CSS 版面與 JavaScript 內容不還原）。

use crate::office;
use crate::util;
use serde_json::{json, Value};
use std::io::Read;
use std::path::PathBuf;
use std::time::Duration;

pub const WEB_BUILTIN_NOTE: &str =
    "內建轉換（未使用系統瀏覽器列印）：文字、標題、清單與表格已保留，CSS 版面、圖片與 JavaScript 產生的內容未還原。";

pub fn find_browser() -> Option<PathBuf> {
    util::find_program(
        "PDF_EDITOR_BROWSER",
        &[
            "msedge.exe",
            "chrome.exe",
            "chromium.exe",
            "microsoft-edge",
            "google-chrome",
            "google-chrome-stable",
            "chromium",
            "chromium-browser",
        ],
        &[
            "%ProgramFiles(x86)%\\Microsoft\\Edge\\Application\\msedge.exe",
            "%ProgramFiles%\\Microsoft\\Edge\\Application\\msedge.exe",
            "%ProgramFiles%\\Google\\Chrome\\Application\\chrome.exe",
            "%ProgramFiles(x86)%\\Google\\Chrome\\Application\\chrome.exe",
            "%LocalAppData%\\Google\\Chrome\\Application\\chrome.exe",
            "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
            "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
            "/usr/bin/microsoft-edge",
            "/usr/bin/google-chrome",
            "/usr/bin/chromium",
        ],
    )
}

fn browser_print_to_pdf(browser: &PathBuf, target: &str) -> Result<Vec<u8>, String> {
    let dir = util::temp_dir("web-pdf")?;
    let result = (|| {
        let out_pdf = dir.join("page.pdf");
        let profile = dir.join("profile");
        let args: Vec<String> = vec![
            "--headless".into(),
            "--disable-gpu".into(),
            "--no-first-run".into(),
            "--no-default-browser-check".into(),
            format!("--user-data-dir={}", profile.to_string_lossy()),
            format!("--print-to-pdf={}", out_pdf.to_string_lossy()),
            "--print-to-pdf-no-header".into(),
            target.to_string(),
        ];
        let out = util::run_with_timeout(browser, &args, Duration::from_secs(90))?;
        if out_pdf.exists() {
            let data = std::fs::read(&out_pdf)
                .map_err(|e| format!("讀取列印結果失敗：{}", e))?;
            if data.starts_with(b"%PDF-") && data.len() > 200 {
                return Ok(data);
            }
        }
        Err(format!(
            "系統瀏覽器列印失敗：{}",
            String::from_utf8_lossy(&out.stderr).trim().chars().take(300).collect::<String>()
        ))
    })();
    let _ = std::fs::remove_dir_all(&dir);
    result
}

fn fetch_html(url: &str) -> Result<String, String> {
    let agent = ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(30))
        .redirects(5)
        .build();
    let response = agent
        .get(url)
        .set("User-Agent", "Mozilla/5.0 (compatible; PDF-Editor-TW)")
        .call()
        .map_err(|e| match e {
            ureq::Error::Status(code, _) => format!("網頁回應 HTTP {}", code),
            ureq::Error::Transport(t) => format!("抓取網頁失敗：{}", t),
        })?;
    let mut bytes = Vec::new();
    response
        .into_reader()
        .take(8 * 1024 * 1024)
        .read_to_end(&mut bytes)
        .map_err(|e| format!("讀取網頁失敗：{}", e))?;
    // 以 UTF-8 解碼（多數網站）；非 UTF-8 編碼可能出現亂碼，屬內建路徑限制
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

/// url 或 html 二擇一。回傳同 office_to_pdf 格式。
pub fn web_to_pdf(url: Option<&str>, html: Option<&str>) -> Result<Value, String> {
    web_to_pdf_with(url, html, find_browser())
}

pub fn web_to_pdf_with(
    url: Option<&str>,
    html: Option<&str>,
    browser: Option<PathBuf>,
) -> Result<Value, String> {
    if url.is_none() && html.is_none() {
        return Err("缺少網址或 HTML 內容".into());
    }
    if let Some(u) = url {
        if !u.starts_with("http://") && !u.starts_with("https://") {
            return Err("網址必須以 http:// 或 https:// 開頭".into());
        }
    }
    let mut browser_error: Option<String> = None;
    if let Some(browser) = browser {
        // HTML 先寫暫存檔再以 file:// 列印
        let mut temp_html: Option<(PathBuf, PathBuf)> = None;
        let target = match (url, html) {
            (Some(u), _) => u.to_string(),
            (None, Some(h)) => {
                let dir = util::temp_dir("web-html")?;
                let file = dir.join("page.html");
                std::fs::write(&file, h).map_err(|e| format!("寫入暫存 HTML 失敗：{}", e))?;
                let target = format!(
                    "file:///{}",
                    file.to_string_lossy().replace('\\', "/").trim_start_matches('/')
                );
                temp_html = Some((dir, file));
                target
            }
            _ => unreachable!(),
        };
        let printed = browser_print_to_pdf(&browser, &target);
        if let Some((dir, _)) = temp_html {
            let _ = std::fs::remove_dir_all(&dir);
        }
        match printed {
            Ok(pdf) => {
                return Ok(json!({
                    "engine": "browser",
                    "base64": util::base64_encode(&pdf),
                    "title": url.unwrap_or("網頁"),
                    "note": "已用系統瀏覽器列印成 PDF，版面接近原網頁。",
                }));
            }
            Err(e) => browser_error = Some(e),
        }
    }
    // 內建路徑
    let html_text = match (url, html) {
        (_, Some(h)) => h.to_string(),
        (Some(u), None) => fetch_html(u)?,
        _ => unreachable!(),
    };
    let (title, blocks) = office::html_to_blocks(&html_text);
    Ok(json!({
        "engine": "builtin",
        "blocks": blocks,
        "title": if title.is_empty() { url.unwrap_or("網頁").to_string() } else { title },
        "note": match browser_error {
            Some(e) => format!("系統瀏覽器列印未成功（{}），已改用{}。", e, WEB_BUILTIN_NOTE),
            None => WEB_BUILTIN_NOTE.to_string(),
        },
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use std::net::TcpListener;

    #[test]
    fn html_builtin_blocks() {
        let r = web_to_pdf_with(None, Some("<title>標題</title><h1>大標</h1><p>內文</p>"), None)
            .unwrap();
        assert_eq!(r["engine"], "builtin");
        assert_eq!(r["title"], "標題");
        assert!(r["blocks"].as_array().unwrap().iter().any(|b| b["kind"] == "h1"));
    }

    #[test]
    fn url_builtin_fetch_mock() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let handle = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut buf = [0u8; 8192];
            let _ = stream.read(&mut buf);
            let body = "<html><head><title>測試頁</title></head><body><h1>你好</h1><p>世界</p></body></html>";
            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\n\r\n{}",
                body.len(),
                body
            );
            let _ = stream.write_all(resp.as_bytes());
        });
        let r = web_to_pdf_with(Some(&format!("http://127.0.0.1:{}/", port)), None, None)
            .unwrap();
        handle.join().unwrap();
        assert_eq!(r["engine"], "builtin");
        assert_eq!(r["title"], "測試頁");
    }

    #[test]
    fn browser_path_with_fake_browser() {
        if !cfg!(unix) {
            return;
        }
        // 假瀏覽器：解析 --print-to-pdf= 並寫入最小 PDF
        let dir = util::temp_dir("fake-browser").unwrap();
        let script = dir.join("fake-browser");
        std::fs::write(
            &script,
            "#!/bin/sh\nfor a in \"$@\"; do case \"$a\" in --print-to-pdf=*) out=\"${a#--print-to-pdf=}\";; esac; done\nprintf '%%PDF-1.4 fake-browser-output-padding-padding-padding-padding-padding-padding-padding-padding-padding-padding-padding-padding-padding-padding-padding-padding-padding-padding-padding-padding-padding-padding-padding' > \"$out\"\n",
        )
        .unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        let r = web_to_pdf_with(
            None,
            Some("<h1>hi</h1>"),
            Some(script),
        )
        .unwrap();
        assert_eq!(r["engine"], "browser");
        let pdf = util::base64_decode(r["base64"].as_str().unwrap()).unwrap();
        assert!(pdf.starts_with(b"%PDF-"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn invalid_url_rejected() {
        assert!(web_to_pdf_with(Some("ftp://example.com"), None, None).is_err());
        assert!(web_to_pdf_with(None, None, None).is_err());
    }
}
