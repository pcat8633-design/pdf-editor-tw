//! v12 掃描器（Windows WIA，Tauri Rust 後端）：與 JS 版 src/scanner.js 同規格，
//! 經 PowerShell + WIA COM 列出裝置並掃描單頁。
//! 非 Windows / 找不到裝置時回操作指引與替代流程（用掃描器附贈軟體或
//! Windows 掃描 App 存成圖片，再以「從圖片建立」或「監看資料夾」轉入），
//! 不只是叫使用者換版本。實際掃描需在裝有 WIA 掃描器的 Windows 真機驗證。

use crate::util;
use serde_json::{json, Value};
use std::path::PathBuf;
use std::time::Duration;

pub const SCANNER_GUIDANCE: &str = "找不到掃描器。請依序確認：1) 掃描器已開機並以 USB/網路連接電腦；2) 已安裝廠商 WIA 驅動程式（Windows 設定 → 藍牙與裝置 → 印表機與掃描器應看得到裝置）；3) 沒有其他程式正占用掃描器。替代流程：先用掃描器附贈軟體或 Windows「掃描」App 掃成 PNG/JPG，再用本程式「建立 → 從圖片建立 PDF」，或把圖片放進「工具 → 監看資料夾」自動轉成 PDF。";

fn ps_quote(value: &str) -> String {
    format!("'{}'", value.replace('\'', "''"))
}

pub fn sanitize_dpi(dpi: Option<u64>) -> u64 {
    dpi.unwrap_or(300).clamp(50, 1200)
}

pub fn build_list_script() -> String {
    [
        "$ErrorActionPreference = 'Stop'",
        "$manager = New-Object -ComObject WIA.DeviceManager",
        "foreach ($device in $manager.DeviceInfos) {",
        "  if ($device.Type -eq 1) {",
        "    $name = ''",
        "    try { $name = [string]$device.Properties.Item('Name').Value } catch { }",
        "    if ([string]::IsNullOrWhiteSpace($name)) { $name = [string]$device.DeviceID }",
        "    [PSCustomObject]@{ id = [string]$device.DeviceID; name = $name } | ConvertTo-Json -Compress",
        "  }",
        "}",
    ]
    .join("\n")
}

pub fn build_scan_script(device_id: &str, out_path: &str, dpi: Option<u64>) -> String {
    let is_png = out_path.to_lowercase().ends_with(".png");
    // WIA 格式 GUID：JPEG {...F331}、PNG {...F32F}
    let format_id = if is_png {
        "{B96B3CAF-0728-11D3-9D7B-0000F81EF32F}"
    } else {
        "{B96B3CAF-0728-11D3-9D7B-0000F81EF331}"
    };
    [
        "$ErrorActionPreference = 'Stop'".to_string(),
        format!("$deviceId = {}", ps_quote(device_id)),
        format!("$outPath = {}", ps_quote(out_path)),
        format!("$dpi = {}", sanitize_dpi(dpi)),
        format!("$formatId = {}", ps_quote(format_id)),
        "$manager = New-Object -ComObject WIA.DeviceManager".into(),
        "$deviceInfo = $null".into(),
        "foreach ($candidate in $manager.DeviceInfos) {".into(),
        "  if ($candidate.Type -ne 1) { continue }".into(),
        "  if ([string]::IsNullOrWhiteSpace($deviceId) -or $candidate.DeviceID -eq $deviceId) {".into(),
        "    $deviceInfo = $candidate; break".into(),
        "  }".into(),
        "}".into(),
        "if (-not $deviceInfo) { throw '找不到掃描器，請確認掃描器已開機並連接電腦' }".into(),
        "$device = $deviceInfo.Connect()".into(),
        "$item = $device.Items.Item(1)".into(),
        "function Set-WiaProperty($target, $id, $value) {".into(),
        "  try { $target.Properties.Item($id).Value = $value } catch { }".into(),
        "}".into(),
        "Set-WiaProperty $item 6146 1".into(),
        "Set-WiaProperty $item 6147 $dpi".into(),
        "Set-WiaProperty $item 6148 $dpi".into(),
        "$image = $item.Transfer($formatId)".into(),
        "if (Test-Path -LiteralPath $outPath) { Remove-Item -LiteralPath $outPath -Force }".into(),
        "$image.SaveFile($outPath)".into(),
        "Write-Output ('OK ' + $outPath)".into(),
    ]
    .join("\n")
}

/// 解析列出掃描器輸出：容忍雜訊行，只取 JSON 行/陣列。
pub fn parse_scanner_list(stdout: &str) -> Vec<Value> {
    let mut found: Vec<Value> = Vec::new();
    let mut seen: Vec<String> = Vec::new();
    let add = |obj: &Value, found: &mut Vec<Value>, seen: &mut Vec<String>| {
        let id = obj
            .get("id")
            .or_else(|| obj.get("DeviceID"))
            .and_then(|v| v.as_str())
            .unwrap_or("");
        if id.is_empty() || seen.iter().any(|s| s == id) {
            return;
        }
        seen.push(id.to_string());
        let name = obj
            .get("name")
            .or_else(|| obj.get("Name"))
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
            .unwrap_or(id);
        found.push(json!({ "id": id, "name": name }));
    };
    let trimmed = stdout.trim();
    if trimmed.starts_with('[') {
        if let Ok(Value::Array(arr)) = serde_json::from_str::<Value>(trimmed) {
            for obj in &arr {
                add(obj, &mut found, &mut seen);
            }
            return found;
        }
    }
    for line in stdout.lines() {
        let s = line.trim();
        if !s.starts_with('{') {
            continue;
        }
        if let Ok(obj) = serde_json::from_str::<Value>(s) {
            add(&obj, &mut found, &mut seen);
        }
    }
    found
}

fn run_powershell(script: &str, timeout: Duration) -> Result<String, String> {
    if !cfg!(windows) {
        return Err(SCANNER_GUIDANCE.into());
    }
    // -EncodedCommand（UTF-16LE base64）避免引號與繁中編碼問題
    let utf16: Vec<u8> = script
        .encode_utf16()
        .flat_map(|u| u.to_le_bytes())
        .collect();
    let encoded = util::base64_encode(&utf16);
    let args: Vec<String> = [
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-EncodedCommand",
        &encoded,
    ]
    .iter()
    .map(|s| s.to_string())
    .collect();
    let out = util::run_with_timeout(&PathBuf::from("powershell.exe"), &args, timeout)
        .map_err(|e| format!("{}\n（{}）", SCANNER_GUIDANCE, e))?;
    let stdout = String::from_utf8_lossy(&out.stdout).into_owned();
    if out.success {
        Ok(stdout)
    } else {
        let detail = String::from_utf8_lossy(&out.stderr).trim().to_string();
        Err(if detail.is_empty() { stdout } else { detail })
    }
}

pub fn list_scanners() -> Result<Value, String> {
    let stdout = run_powershell(&build_list_script(), Duration::from_secs(30))
        .map_err(|e| {
            if e.contains("替代流程") {
                e
            } else {
                format!("{}\n（WIA 列舉失敗：{}）", SCANNER_GUIDANCE, e.trim())
            }
        })?;
    let scanners = parse_scanner_list(&stdout);
    if scanners.is_empty() {
        return Err(SCANNER_GUIDANCE.into());
    }
    Ok(json!(scanners))
}

/// 掃描一頁，回傳 {name, base64}（JPEG）。
pub fn scan_page(device_id: &str, dpi: Option<u64>) -> Result<Value, String> {
    let dir = util::temp_dir("scan")?;
    let out_path = dir.join("scan.jpg");
    let result = (|| {
        let script = build_scan_script(device_id, &out_path.to_string_lossy(), dpi);
        run_powershell(&script, Duration::from_secs(180)).map_err(|e| {
            if e.contains("替代流程") || e.contains("找不到掃描器") {
                if e.contains("替代流程") {
                    e
                } else {
                    format!("{}\n（{}）", SCANNER_GUIDANCE, e.trim())
                }
            } else {
                format!("掃描失敗（Windows WIA）：{}。請確認紙張已放好、掃描器沒有卡紙或忙碌中，再重試。", e.trim())
            }
        })?;
        let bytes = std::fs::read(&out_path)
            .map_err(|_| "掃描失敗：找不到掃描輸出檔案，請重試或改用替代流程。".to_string())?;
        if bytes.is_empty() {
            return Err("掃描失敗：掃描輸出檔案是空的，請重試。".into());
        }
        Ok(json!({
            "name": "scan.jpg",
            "base64": util::base64_encode(&bytes),
        }))
    })();
    let _ = std::fs::remove_dir_all(&dir);
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_list_tolerates_noise() {
        let out = "WARNING: something\n{\"id\":\"dev1\",\"name\":\"掃描器甲\"}\n\n{\"DeviceID\":\"dev2\",\"Name\":\"Scanner B\"}\n{\"id\":\"dev1\",\"name\":\"重複\"}\n";
        let list = parse_scanner_list(out);
        assert_eq!(list.len(), 2);
        assert_eq!(list[0]["name"], "掃描器甲");
        assert_eq!(list[1]["id"], "dev2");
        let arr = parse_scanner_list("[{\"id\":\"x\",\"name\":\"X\"}]");
        assert_eq!(arr.len(), 1);
    }

    #[test]
    fn scripts_contain_wia_and_quoting() {
        let list = build_list_script();
        assert!(list.contains("WIA.DeviceManager"));
        let scan = build_scan_script("dev'ice", "C:\\tmp\\a'b.jpg", Some(9999));
        assert!(scan.contains("dev''ice"));
        assert!(scan.contains("$dpi = 1200"));
        assert!(scan.contains("6147"));
        assert_eq!(sanitize_dpi(None), 300);
        assert_eq!(sanitize_dpi(Some(10)), 50);
    }

    #[test]
    fn non_windows_guidance() {
        if !cfg!(windows) {
            let err = list_scanners().unwrap_err();
            assert!(err.contains("替代流程"), "{}", err);
            assert!(err.contains("監看資料夾"));
        }
    }
}
