//! CAD 雙向轉換（DWG/DXF ↔ PDF）外部引擎分級偵測 + DXF 中介橋接。
//!
//! 授權紅線：嚴禁 GPLv3 LibreDWG（本專案 MIT）。DWG 二進位一律交給
//! 使用者電腦上既有的外部專業引擎，比照 office.rs 偵測 LibreOffice：
//!   1. AutoCAD accoreconsole.exe（-PLOT 直接出 PDF）
//!   2. ODA File Converter（DWG↔DXF，再由前端內建 DXF 渲染出 PDF）
//!   3. 無外部工具：.dxf 內建渲染；.dwg 誠實中文指引，不靜默失敗。
//!
//! 共通約束（wang 指示）：不刪除/覆寫任何使用者檔案——輸入只讀取，
//! 轉換在程式自產暫存目錄進行且只清該暫存；外部程序一律經
//! util::run_with_timeout 安靜運行，不彈命令視窗。

use crate::util;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::time::Duration;

const TIMEOUT: Duration = Duration::from_secs(300);

#[derive(Clone, Debug, Default)]
pub struct CadEngines {
    pub autocad: Option<PathBuf>,
    pub oda: Option<PathBuf>,
}

impl CadEngines {
    pub fn to_json(&self) -> Value {
        json!({
            "hasAutoCad": self.autocad.is_some(),
            "autoCadPath": self.autocad.as_ref().map(|p| p.to_string_lossy().into_owned()),
            "hasOda": self.oda.is_some(),
            "odaPath": self.oda.as_ref().map(|p| p.to_string_lossy().into_owned()),
            // #464 有 ODA 先走 DXF 橋接，才能列出全部頁籤勾選轉換；
            // AutoCAD 直接出圖只出目前版面，作備援。
            "engine": if self.oda.is_some() { "oda" }
                      else if self.autocad.is_some() { "autocad" } else { "builtin" },
        })
    }
}

/// 掃描 %ProgramFiles%\<vendor>\<pattern>*\<exe>（版本目錄不寫死）。
fn scan_program_files(vendor: &str, dir_prefix: &str, exe: &str) -> Option<PathBuf> {
    for var in ["ProgramFiles", "ProgramFiles(x86)"] {
        if let Ok(root) = std::env::var(var) {
            let base = PathBuf::from(root).join(vendor);
            if let Ok(rd) = std::fs::read_dir(&base) {
                let mut dirs: Vec<PathBuf> = rd
                    .flatten()
                    .map(|e| e.path())
                    .filter(|p| {
                        p.file_name()
                            .map(|n| n.to_string_lossy().starts_with(dir_prefix))
                            .unwrap_or(false)
                    })
                    .collect();
                dirs.sort();
                // 版本目錄字典序最大者視為最新版，優先使用
                for d in dirs.iter().rev() {
                    let p = d.join(exe);
                    if p.is_file() {
                        return Some(p);
                    }
                }
            }
            let direct = base.join(exe);
            if direct.is_file() {
                return Some(direct);
            }
        }
    }
    None
}

/// 自訂 CAD 引擎路徑檔名白名單（#425）：只接受預期引擎執行檔，
/// 匯入設定或偏好被植入其他 exe 時拒絕執行，不偷換別的引擎。
fn custom_engine_path(custom: Option<&str>, allowed: &[&str]) -> Option<PathBuf> {
    let c = custom.map(str::trim).filter(|s| !s.is_empty())?;
    let p = PathBuf::from(c);
    let name = p.file_name()?.to_string_lossy().to_lowercase();
    if allowed.contains(&name.as_str()) && p.is_file() { Some(p) } else { None }
}

fn custom_or_scan(
    custom: Option<&str>,
    allowed: &[&str],
    scan: impl Fn() -> Option<PathBuf>,
) -> Option<PathBuf> {
    if custom.map(str::trim).filter(|s| !s.is_empty()).is_some() {
        // 自訂路徑填了就以它為準；檔名不在白名單或不存在回 None 誠實呈現
        return custom_engine_path(custom, allowed);
    }
    scan()
}

/// 引擎偵測：偏好自訂路徑優先，其次掃描 Windows 預設安裝路徑與 PATH。
pub fn detect_cad_engines(autocad_custom: Option<&str>, oda_custom: Option<&str>) -> CadEngines {
    CadEngines {
        autocad: custom_or_scan(autocad_custom, &["accoreconsole.exe", "accoreconsole"], || {
            scan_program_files("Autodesk", "AutoCAD", "accoreconsole.exe").or_else(|| {
                util::find_program(
                    "PDF_EDITOR_ACCORECONSOLE",
                    &["accoreconsole.exe", "accoreconsole"],
                    &[],
                )
            })
        }),
        oda: custom_or_scan(oda_custom, &["odafileconverter.exe", "odafileconverter"], || {
            scan_program_files("ODA", "ODAFileConverter", "ODAFileConverter.exe").or_else(|| {
                util::find_program(
                    "PDF_EDITOR_ODA",
                    &["ODAFileConverter.exe", "ODAFileConverter"],
                    &[],
                )
            })
        }),
    }
}

pub fn cad_status(autocad_custom: Option<&str>, oda_custom: Option<&str>) -> Value {
    detect_cad_engines(autocad_custom, oda_custom).to_json()
}

fn ext_of(name: &str) -> String {
    name.rsplit('.').next().unwrap_or("").to_lowercase()
}

fn stem_of(name: &str) -> String {
    PathBuf::from(name)
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "drawing".into())
}

/// AutoCAD -PLOT script：出 PDF 到指定路徑（暫存內），不改原圖。
pub fn autocad_plot_script(pdf_out: &Path) -> String {
    format!(
        "FILEDIA\n0\nCMDDIA\n0\n-PLOT\nY\n\nDWG To PDF.pc3\nISO A3 (420.00 x 297.00 MM)\nM\nL\nN\nE\nF\nC\nY\n.\nY\nA\n{}\nN\nY\nQUIT\nY\n",
        pdf_out.to_string_lossy()
    )
}

/// ODA 參數：<輸入夾> <輸出夾> <版本> <格式> <遞迴0/1> <稽核0/1> [篩選]
pub fn oda_args(in_dir: &Path, out_dir: &Path, version: &str, format: &str) -> Vec<String> {
    vec![
        in_dir.to_string_lossy().into_owned(),
        out_dir.to_string_lossy().into_owned(),
        normalize_dwg_version(version),
        format.to_uppercase(),
        "0".into(),
        "1".into(),
    ]
}

pub fn normalize_dwg_version(v: &str) -> String {
    match v.trim().to_uppercase().as_str() {
        "ACAD2010" | "2010" => "ACAD2010".into(),
        "ACAD2013" | "2013" => "ACAD2013".into(),
        _ => "ACAD2018".into(),
    }
}

fn find_output(dir: &Path, ext: &str) -> Option<PathBuf> {
    std::fs::read_dir(dir).ok().and_then(|rd| {
        rd.flatten().map(|e| e.path()).find(|p| {
            p.extension()
                .map(|e| e.to_string_lossy().eq_ignore_ascii_case(ext))
                .unwrap_or(false)
        })
    })
}

fn oda_failure_message(format: &str, out: &util::RunOutput, what: &str) -> String {
    let detail = [String::from_utf8_lossy(&out.stderr).into_owned(),
                  String::from_utf8_lossy(&out.stdout).into_owned()]
        .iter()
        .map(|t| t.trim().to_string())
        .filter(|t| !t.is_empty())
        .collect::<Vec<_>>()
        .join("；")
        .chars()
        .take(500)
        .collect::<String>();
    format!(
        "ODA File Converter 轉 {} 失敗：{}（結束狀態：{}{}）。{}請確認 ODA 版本與授權狀態、來源檔是否損壞，或改選 DXF 輸出；原檔未被刪除或覆寫。",
        format.to_uppercase(),
        what,
        if out.success { "成功" } else { "失敗" },
        out.code.map(|c| format!("，代碼 {}", c)).unwrap_or_default(),
        if detail.is_empty() {
            "ODA 沒有輸出錯誤訊息。".to_string()
        } else {
            format!("ODA 訊息：{}。", detail)
        }
    )
}

fn run_oda(
    oda: &Path,
    input_name: &str,
    input_bytes: &[u8],
    version: &str,
    format: &str,
) -> Result<Vec<u8>, String> {
    let dir = util::temp_dir("cad-oda")?;
    let result = (|| {
        let in_dir = dir.join("in");
        let out_dir = dir.join("out");
        std::fs::create_dir_all(&in_dir).map_err(|e| e.to_string())?;
        std::fs::create_dir_all(&out_dir).map_err(|e| e.to_string())?;
        // 暫存輸入檔名固定 ASCII：原檔名含中文時部分 ODA 版本
        // 命令列篩選會找不到檔案而無輸出、無錯誤訊息（#455）。
        let input_ext = ext_of(input_name);
        let temp_name = if input_ext.is_empty() {
            "input".to_string()
        } else {
            format!("input.{}", input_ext)
        };
        std::fs::write(in_dir.join(temp_name), input_bytes)
            .map_err(|e| format!("寫入暫存檔失敗：{}", e))?;
        let args = oda_args(&in_dir, &out_dir, version, format);
        let out = util::run_with_timeout(oda, &args, TIMEOUT)?;
        match find_output(&out_dir, &format.to_lowercase()) {
            Some(p) => {
                let data = std::fs::read(&p)
                    .map_err(|e| format!("讀取轉換結果失敗：{}", e))?;
                if data.is_empty() {
                    Err(oda_failure_message(format, &out, "輸出檔是空的"))
                } else {
                    Ok(data)
                }
            }
            // 失敗訊息絕不空白：帶結束狀態與 ODA 輸出摘要，
            // 沒輸出也要明說並給下一步（#455 錯誤視窗空白）。
            None => Err(oda_failure_message(format, &out, "沒有產生輸出檔")),
        }
    })();
    let _ = std::fs::remove_dir_all(&dir); // 只清程式自產暫存
    result
}

fn run_autocad_plot(
    accore: &Path,
    input_name: &str,
    input_bytes: &[u8],
) -> Result<Vec<u8>, String> {
    let dir = util::temp_dir("cad-acad")?;
    let result = (|| {
        let input = dir.join(util::sanitize_file_name(input_name));
        std::fs::write(&input, input_bytes).map_err(|e| format!("寫入暫存檔失敗：{}", e))?;
        let pdf_out = dir.join(format!("{}.pdf", stem_of(input_name)));
        let scr = dir.join("plot.scr");
        std::fs::write(&scr, autocad_plot_script(&pdf_out))
            .map_err(|e| format!("寫入暫存 script 失敗：{}", e))?;
        let args = vec![
            "/i".to_string(),
            input.to_string_lossy().into_owned(),
            "/s".to_string(),
            scr.to_string_lossy().into_owned(),
        ];
        let out = util::run_with_timeout(accore, &args, TIMEOUT)?;
        let pdf_path = if pdf_out.exists() {
            Some(pdf_out)
        } else {
            find_output(&dir, "pdf")
        };
        match pdf_path {
            Some(p) => {
                let data = std::fs::read(&p).map_err(|e| format!("讀取轉換結果失敗：{}", e))?;
                if data.starts_with(b"%PDF-") {
                    Ok(data)
                } else {
                    Err("AutoCAD 輸出不是 PDF".into())
                }
            }
            None => Err(format!(
                "AutoCAD 出圖失敗：沒有產生 PDF（結束狀態：{}{}）。{}原檔未被刪除或覆寫。",
                if out.success { "成功" } else { "失敗" },
                out.code.map(|c| format!("，代碼 {}", c)).unwrap_or_default(),
                {
                    let d = String::from_utf8_lossy(&out.stderr).trim().chars().take(300).collect::<String>();
                    if d.is_empty() { "AutoCAD 沒有輸出錯誤訊息。".to_string() }
                    else { format!("AutoCAD 訊息：{}。", d) }
                }
            )),
        }
    })();
    let _ = std::fs::remove_dir_all(&dir);
    result
}

pub const NO_ENGINE_DWG_GUIDE: &str = "這台電腦沒有偵測到 AutoCAD 或 ODA File Converter，無法直接轉 DWG（二進位格式）。請安裝免費的 ODA File Converter，或在偏好設定「CAD 轉換」指定 AutoCAD（accoreconsole.exe）路徑後再試；DXF 檔不需外部工具即可轉 PDF。原檔未被刪除或覆寫。";

/// DWG/DXF → PDF。
/// 回傳 {engine:"autocad", base64, title, note}（真 PDF）或
/// {engine:"oda"|"builtin", dxfText, title, note}（前端內建 DXF 渲染，
/// 嵌入 NotoSansTC 出 PDF）。無引擎且為 .dwg → 誠實中文指引錯誤。
pub fn dwg_to_pdf(
    name: &str,
    bytes: &[u8],
    engines: &CadEngines,
) -> Result<Value, String> {
    let ext = ext_of(name);
    if ext != "dwg" && ext != "dxf" {
        return Err(format!("不支援的 CAD 格式：.{}（支援 .dwg、.dxf）", ext));
    }
    let title = stem_of(name);
    let mut errors: Vec<String> = Vec::new();
    if ext == "dxf" {
        // DXF 是文字格式，內建渲染即可列全部頁籤勾選，不必等外部引擎
        let text = String::from_utf8_lossy(bytes).into_owned();
        if !text.contains("ENTITIES") {
            return Err("這個 DXF 檔看不到 ENTITIES 區段，可能已損壞或不是 ASCII DXF。".into());
        }
        return Ok(json!({
            "engine": "builtin",
            "dxfText": text,
            "title": title,
            "note": "已用內建 DXF 渲染轉 PDF（線條/圓/文字/圖層），全部頁籤可勾選轉換。",
        }));
    }
    // .dwg：#464 有 ODA 先橋接成 DXF，前端才能列出模型＋各圖紙
    // 版面頁籤勾選、逐頁籤出頁；ODA 失敗才退 AutoCAD 直接出圖
    // （只出目前版面，完成視窗會明說）。
    if let Some(oda) = &engines.oda {
        match run_oda(oda, name, bytes, "ACAD2018", "DXF") {
            Ok(dxf) => {
                return Ok(json!({
                    "engine": "oda",
                    "dxfText": String::from_utf8_lossy(&dxf).into_owned(),
                    "title": title,
                    "note": "已用 ODA File Converter 把 DWG 轉成 DXF，再以內建渲染出 PDF，全部頁籤可勾選轉換。",
                }))
            }
            Err(e) => errors.push(e),
        }
    }
    if let Some(accore) = &engines.autocad {
        match run_autocad_plot(accore, name, bytes) {
            Ok(pdf) => {
                return Ok(json!({
                    "engine": "autocad",
                    "base64": util::base64_encode(&pdf),
                    "title": title,
                    "note": if errors.is_empty() {
                        "已用 AutoCAD（accoreconsole）出圖為 PDF（只出目前版面；安裝 ODA File Converter 後可勾選全部頁籤轉換）。".to_string()
                    } else {
                        format!("ODA 橋接未成功（{}），已改用 AutoCAD 直接出圖（只出目前版面）。", errors.join("；"))
                    },
                }))
            }
            Err(e) => errors.push(e),
        }
    }
    Err(if errors.is_empty() {
        NO_ENGINE_DWG_GUIDE.to_string()
    } else {
        format!("{}；{}", errors.join("；"), NO_ENGINE_DWG_GUIDE)
    })
}

/// DXF → DWG 封裝（PDF→CAD 與圖片→CAD 共用）：有 ODA 才轉，
/// 無 ODA 誠實回報改存 DXF，絕不假裝產出 DWG。
pub fn dxf_to_dwg(
    name: &str,
    dxf_text: &str,
    version: &str,
    engines: &CadEngines,
) -> Result<Value, String> {
    let title = stem_of(name);
    match &engines.oda {
        Some(oda) => {
            let dwg = run_oda(oda, &format!("{}.dxf", title), dxf_text.as_bytes(), version, "DWG")?;
            if dwg.len() < 6 || !dwg.starts_with(b"AC") {
                return Err("ODA 輸出不是有效的 DWG（檔頭不符）。".into());
            }
            Ok(json!({
                "engine": "oda",
                "base64": util::base64_encode(&dwg),
                "ext": "dwg",
                "title": title,
                "note": format!("已用 ODA File Converter 封裝為 {} DWG。", normalize_dwg_version(version)),
            }))
        }
        None => Ok(json!({
            "engine": "builtin",
            "ext": "dxf",
            "title": title,
            "note": "這台電腦沒有 ODA File Converter，無法封裝 DWG，已改存 DXF（內容相同，CAD 都能開）。安裝免費 ODA File Converter 後即可輸出 DWG。",
        })),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const DXF: &str = "0\nSECTION\n2\nENTITIES\n0\nLINE\n8\nWALL\n10\n0\n20\n0\n11\n100\n21\n0\n0\nENDSEC\n0\nEOF\n";

    #[test]
    fn detect_custom_path_missing_is_none() {
        let e = detect_cad_engines(Some("/no/such/accoreconsole.exe"), Some(""));
        assert!(e.autocad.is_none());
        let j = e.to_json();
        assert_eq!(j["hasAutoCad"], false);
    }

    #[test]
    fn oda_args_and_version() {
        let a = oda_args(Path::new("/tmp/in"), Path::new("/tmp/out"), "2013", "dwg");
        assert_eq!(a, vec!["/tmp/in", "/tmp/out", "ACAD2013", "DWG", "0", "1"]);
        assert_eq!(normalize_dwg_version("junk"), "ACAD2018");
        assert!(autocad_plot_script(Path::new("/tmp/x.pdf")).contains("-PLOT"));
    }

    #[test]
    fn dxf_builtin_and_dwg_no_engine_honest() {
        let none = CadEngines::default();
        let r = dwg_to_pdf("plan.dxf", DXF.as_bytes(), &none).unwrap();
        assert_eq!(r["engine"], "builtin");
        assert!(r["dxfText"].as_str().unwrap().contains("ENTITIES"));
        let err = dwg_to_pdf("plan.dwg", b"AC1032....", &none).unwrap_err();
        assert!(err.contains("ODA File Converter"), "{}", err);
        assert!(dwg_to_pdf("x.txt", b"hi", &none).is_err());
        let r2 = dxf_to_dwg("plan", DXF, "ACAD2018", &none).unwrap();
        assert_eq!(r2["ext"], "dxf");
        assert!(r2["note"].as_str().unwrap().contains("改存 DXF"));
    }

    #[cfg(unix)]
    #[test]
    fn mock_oda_cli_dwg_bridge_and_dwg_pack() {
        use std::os::unix::fs::PermissionsExt;
        let dir = util::temp_dir("cad-mock").unwrap();
        let mock = dir.join("ODAFileConverter");
        // mock：依參數格式在輸出夾產出對應檔案（DXF 文字 / DWG 檔頭）
        std::fs::write(&mock, "#!/bin/sh\nout=\"$2\"; fmt=\"$4\"\nif [ \"$fmt\" = \"DXF\" ]; then printf '0\\nSECTION\\n2\\nENTITIES\\n0\\nENDSEC\\n0\\nEOF\\n' > \"$out/mock.dxf\"; else printf 'AC1032mockdwg' > \"$out/mock.dwg\"; fi\n").unwrap();
        std::fs::set_permissions(&mock, std::fs::Permissions::from_mode(0o755)).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(50));
        let engines = CadEngines { autocad: None, oda: Some(mock) };
        let r = dwg_to_pdf("plan.dwg", b"AC1032....", &engines).unwrap();
        assert_eq!(r["engine"], "oda");
        assert!(r["dxfText"].as_str().unwrap().contains("ENTITIES"));
        let r2 = dxf_to_dwg("plan", DXF, "ACAD2010", &engines).unwrap();
        assert_eq!(r2["ext"], "dwg");
        assert_eq!(util::base64_decode(r2["base64"].as_str().unwrap()).unwrap(), b"AC1032mockdwg");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn mock_autocad_plot() {
        use std::os::unix::fs::PermissionsExt;
        let dir = util::temp_dir("cad-mock-acad").unwrap();
        let mock = dir.join("accoreconsole");
        // mock：讀 /s script 內 .pdf 路徑並寫出最小 PDF
        std::fs::write(&mock, "#!/bin/sh\nscr=\"$4\"\npdf=$(grep -o '/[^ ]*\\.pdf' \"$scr\" | head -1)\nprintf '%%PDF-1.4 mock' > \"$pdf\"\n").unwrap();
        std::fs::set_permissions(&mock, std::fs::Permissions::from_mode(0o755)).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(50));
        let engines = CadEngines { autocad: Some(mock), oda: None };
        let r = dwg_to_pdf("plan.dwg", b"AC1032....", &engines).unwrap();
        assert_eq!(r["engine"], "autocad");
        assert!(util::base64_decode(r["base64"].as_str().unwrap()).unwrap().starts_with(b"%PDF-"));
        let _ = std::fs::remove_dir_all(&dir);
    }
    #[cfg(unix)]
    #[test]
    fn oda_preferred_over_autocad_for_layout_selection() {
        // #464 雙引擎都在時先走 ODA 橋接，前端才能勾選全部頁籤
        use std::os::unix::fs::PermissionsExt;
        let dir = util::temp_dir("cad-mock-both").unwrap();
        let oda = dir.join("ODAFileConverter");
        std::fs::write(&oda, "#!/bin/sh\nout=\"$2\"\nprintf '0\\nSECTION\\n2\\nENTITIES\\n0\\nENDSEC\\n0\\nEOF\\n' > \"$out/mock.dxf\"\n").unwrap();
        std::fs::set_permissions(&oda, std::fs::Permissions::from_mode(0o755)).unwrap();
        let acad = dir.join("accoreconsole");
        std::fs::write(&acad, "#!/bin/sh\nexit 9\n").unwrap();
        std::fs::set_permissions(&acad, std::fs::Permissions::from_mode(0o755)).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(50));
        let engines = CadEngines { autocad: Some(acad), oda: Some(oda) };
        assert_eq!(engines.to_json()["engine"], "oda");
        let r = dwg_to_pdf("plan.dwg", b"AC1032....", &engines).unwrap();
        assert_eq!(r["engine"], "oda");
        assert!(r["note"].as_str().unwrap().contains("全部頁籤可勾選"));
        let _ = std::fs::remove_dir_all(&dir);
    }
    #[cfg(unix)]
    #[test]
    fn mock_oda_no_output_error_not_blank() {
        use std::os::unix::fs::PermissionsExt;
        let dir = util::temp_dir("cad-mock-fail").unwrap();
        let mock = dir.join("ODAFileConverter");
        // mock：不產出任何檔案、無 stderr、結束碼 3（#455 空白錯誤回歸）
        std::fs::write(&mock, "#!/bin/sh\nexit 3\n").unwrap();
        std::fs::set_permissions(&mock, std::fs::Permissions::from_mode(0o755)).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(50));
        let engines = CadEngines { autocad: None, oda: Some(mock) };
        let err = dxf_to_dwg("圖面", DXF, "ACAD2018", &engines).unwrap_err();
        assert!(err.contains("沒有產生輸出檔"), "{}", err);
        assert!(err.contains("代碼 3"), "{}", err);
        assert!(err.contains("ODA 沒有輸出錯誤訊息"), "{}", err);
        assert!(err.len() > 40, "{}", err);
        let _ = std::fs::remove_dir_all(&dir);
    }


    #[cfg(unix)]
    #[test]
    fn oda_fail_falls_back_to_autocad_current_layout() {
        // #464 ODA 橋接失敗退 AutoCAD 直接出圖，備註明說只出目前版面
        use std::os::unix::fs::PermissionsExt;
        let dir = util::temp_dir("cad-oda-fail-fallback").unwrap();
        let oda = dir.join("ODAFileConverter");
        std::fs::write(&oda, "#!/bin/sh\necho oda-boom >&2\nexit 3\n").unwrap();
        std::fs::set_permissions(&oda, std::fs::Permissions::from_mode(0o755)).unwrap();
        let acad = dir.join("accoreconsole");
        std::fs::write(&acad, "#!/bin/sh\nscr=\"$4\"\npdf=$(grep -o '/[^ ]*\\.pdf' \"$scr\" | head -1)\nprintf '%%PDF-1.4 mock' > \"$pdf\"\n").unwrap();
        std::fs::set_permissions(&acad, std::fs::Permissions::from_mode(0o755)).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(50));
        let engines = CadEngines { autocad: Some(acad), oda: Some(oda) };
        let r = dwg_to_pdf("plan.dwg", b"AC1032....", &engines).unwrap();
        assert_eq!(r["engine"], "autocad");
        assert!(r["note"].as_str().unwrap().contains("只出目前版面"),
            "{}", r["note"]);
        let _ = std::fs::remove_dir_all(&dir);
    }
    #[test]
    fn custom_engine_filename_whitelist() {
        // #425 植入其他 exe 拒絕，預期檔名才接受
        let dir = util::temp_dir("cad-whitelist").unwrap();
        let evil = dir.join("evil.exe");
        std::fs::write(&evil, b"x").unwrap();
        assert!(custom_engine_path(evil.to_str(), &["accoreconsole.exe"]).is_none());
        let good = dir.join("accoreconsole.exe");
        std::fs::write(&good, b"x").unwrap();
        assert!(custom_engine_path(good.to_str(), &["accoreconsole.exe"]).is_some());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
