//! v12 OCR（Tauri 後端）：優先使用系統 Tesseract CLI（chi_tra+eng），
//! 未安裝時由前端內建 WASM 引擎（tesseract.js + best_int 語言資料）
//! 辨識，兩條路都能完成，不需換版本。CLI 路徑以 TSV 輸出取得
//! 字詞座標與信心值，與前端 words 格式相同。

use crate::util;
use serde_json::{json, Value};
use std::path::PathBuf;
use std::time::Duration;

pub fn find_tesseract() -> Option<PathBuf> {
    util::find_program(
        "PDF_EDITOR_TESSERACT",
        &["tesseract", "tesseract.exe"],
        &[
            "%ProgramFiles%\\Tesseract-OCR\\tesseract.exe",
            "%ProgramFiles(x86)%\\Tesseract-OCR\\tesseract.exe",
            "/usr/bin/tesseract",
            "/opt/homebrew/bin/tesseract",
            "/usr/local/bin/tesseract",
        ],
    )
}

/// {cli: bool, path, langs: [...], hasChiTra, hasEng}
pub fn ocr_status() -> Value {
    match find_tesseract() {
        Some(path) => {
            let langs = list_langs(&path);
            json!({
                "cli": true,
                "path": path.to_string_lossy(),
                "langs": langs,
                "hasChiTra": langs.iter().any(|l| l == "chi_tra"),
                "hasEng": langs.iter().any(|l| l == "eng"),
            })
        }
        None => json!({
            "cli": false,
            "path": Value::Null,
            "langs": [],
            "hasChiTra": false,
            "hasEng": false,
        }),
    }
}

fn list_langs(tesseract: &PathBuf) -> Vec<String> {
    let args = vec!["--list-langs".to_string()];
    match util::run_with_timeout(tesseract, &args, Duration::from_secs(15)) {
        Ok(out) => {
            let text = format!(
                "{}\n{}",
                String::from_utf8_lossy(&out.stdout),
                String::from_utf8_lossy(&out.stderr)
            );
            text.lines()
                .map(|l| l.trim().to_string())
                .filter(|l| {
                    !l.is_empty()
                        && !l.contains(':')
                        && l.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
                })
                .collect()
        }
        Err(_) => Vec::new(),
    }
}

/// 解析 tesseract TSV 輸出 -> {text, words:[{text,bbox:{x0,y0,x1,y1},confidence}]}
pub fn parse_tsv(tsv: &str) -> Value {
    let mut words: Vec<Value> = Vec::new();
    let mut lines: Vec<(String, String)> = Vec::new(); // (line key, text)
    let mut header: Vec<String> = Vec::new();
    for (i, raw_line) in tsv.lines().enumerate() {
        let cols: Vec<&str> = raw_line.split('\t').collect();
        if i == 0 {
            header = cols.iter().map(|c| c.trim().to_string()).collect();
            continue;
        }
        let get = |name: &str| -> &str {
            header
                .iter()
                .position(|h| h == name)
                .and_then(|idx| cols.get(idx))
                .copied()
                .unwrap_or("")
        };
        if get("level") != "5" {
            continue;
        }
        let text = get("text").trim();
        if text.is_empty() {
            continue;
        }
        let conf: f64 = get("conf").parse().unwrap_or(-1.0);
        if conf < 0.0 {
            continue;
        }
        let left: i64 = get("left").parse().unwrap_or(0);
        let top: i64 = get("top").parse().unwrap_or(0);
        let width: i64 = get("width").parse().unwrap_or(0);
        let height: i64 = get("height").parse().unwrap_or(0);
        words.push(json!({
            "text": text,
            "bbox": { "x0": left, "y0": top, "x1": left + width, "y1": top + height },
            "confidence": conf,
        }));
        let key = format!(
            "{}-{}-{}-{}",
            get("block_num"),
            get("par_num"),
            get("line_num"),
            get("page_num")
        );
        match lines.iter_mut().find(|(k, _)| *k == key) {
            Some((_, line_text)) => {
                // 中文字間不加空白，英文詞間加空白
                let prev_ascii = line_text.chars().last().map(|c| c.is_ascii_alphanumeric()).unwrap_or(false);
                let cur_ascii = text.chars().next().map(|c| c.is_ascii_alphanumeric()).unwrap_or(false);
                if prev_ascii && cur_ascii {
                    line_text.push(' ');
                }
                line_text.push_str(text);
            }
            None => lines.push((key, text.to_string())),
        }
    }
    let text = lines
        .iter()
        .map(|(_, t)| t.as_str())
        .collect::<Vec<_>>()
        .join("\n");
    json!({ "text": text, "words": words })
}

/// 以系統 Tesseract CLI 辨識圖片 bytes（png/jpg）。
pub fn recognize_cli(image_bytes: &[u8], mime: &str) -> Result<Value, String> {
    let tesseract = find_tesseract().ok_or(
        "系統未安裝 Tesseract CLI；前端將改用內建 OCR 引擎辨識。".to_string(),
    )?;
    recognize_with(&tesseract, image_bytes, mime)
}

pub fn recognize_with(
    tesseract: &PathBuf,
    image_bytes: &[u8],
    mime: &str,
) -> Result<Value, String> {
    let ext = if mime.contains("jpeg") || mime.contains("jpg") { "jpg" } else { "png" };
    let dir = util::temp_dir("ocr")?;
    let result = (|| {
        let input = dir.join(format!("page.{}", ext));
        std::fs::write(&input, image_bytes)
            .map_err(|e| format!("寫入暫存圖片失敗：{}", e))?;
        let langs = list_langs(tesseract);
        let lang_arg = if langs.iter().any(|l| l == "chi_tra") && langs.iter().any(|l| l == "eng") {
            "chi_tra+eng"
        } else if langs.iter().any(|l| l == "chi_tra") {
            "chi_tra"
        } else {
            "eng"
        };
        let args: Vec<String> = vec![
            input.to_string_lossy().into_owned(),
            "stdout".into(),
            "-l".into(),
            lang_arg.into(),
            "tsv".into(),
        ];
        let out = util::run_with_timeout(tesseract, &args, Duration::from_secs(300))?;
        if !out.success {
            return Err(format!(
                "OCR 辨識失敗：{}",
                String::from_utf8_lossy(&out.stderr).trim().chars().take(300).collect::<String>()
            ));
        }
        let mut result = parse_tsv(&String::from_utf8_lossy(&out.stdout));
        result["engine"] = json!("tesseract-cli");
        result["lang"] = json!(lang_arg);
        Ok(result)
    })();
    let _ = std::fs::remove_dir_all(&dir);
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_tsv_words_and_text() {
        let tsv = "level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext\n\
5\t1\t1\t1\t1\t1\t10\t20\t50\t30\t95.5\t繁體\n\
5\t1\t1\t1\t1\t2\t65\t20\t50\t30\t90\t中文\n\
5\t1\t1\t1\t2\t1\t10\t60\t80\t30\t88\tHello\n\
5\t1\t1\t1\t2\t2\t95\t60\t80\t30\t-1\t\n";
        let r = parse_tsv(tsv);
        assert_eq!(r["words"].as_array().unwrap().len(), 3);
        assert_eq!(r["words"][0]["bbox"]["x1"], 60);
        assert_eq!(r["text"], "繁體中文\nHello");
    }

    #[test]
    fn status_shape() {
        let s = ocr_status();
        assert!(s["cli"].is_boolean());
        assert!(s["langs"].is_array());
    }

    #[test]
    fn recognize_with_fake_cli() {
        if !cfg!(unix) {
            return;
        }
        // 假 tesseract 腳本：--list-langs 與 tsv 輸出
        let dir = util::temp_dir("ocr-fake").unwrap();
        let script = dir.join("tesseract");
        std::fs::write(
            &script,
            "#!/bin/sh\nif [ \"$1\" = \"--list-langs\" ]; then printf 'List of available languages (2):\\nchi_tra\\neng\\n'; exit 0; fi\nprintf 'level\\tpage_num\\tblock_num\\tpar_num\\tline_num\\tword_num\\tleft\\ttop\\twidth\\theight\\tconf\\ttext\\n5\\t1\\t1\\t1\\t1\\t1\\t0\\t0\\t40\\t20\\t99\\t測試\\n'\n",
        )
        .unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        let r = recognize_with(&script, b"\x89PNG fake", "image/png").unwrap();
        assert_eq!(r["text"], "測試");
        assert_eq!(r["lang"], "chi_tra+eng");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
