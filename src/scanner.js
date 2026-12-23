/* 繁中 PDF 編輯器 - 掃描器（Windows WIA，Node CommonJS）
   透過 PowerShell + WIA COM（WIA.DeviceManager）列出掃描器並掃描單頁。
   僅支援 Windows；非 Windows 或找不到裝置時丟出繁中錯誤訊息。
   注意：此模組在 Linux 開發環境只能驗證腳本產生與輸出解析，
   實際掃描行為（驅動相容性、解析度屬性、Transfer 是否跳出 UI）
   必須在裝有 WIA 掃描器的 Windows 真機上驗證。 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

/* PowerShell 單引號字串跳脫：單引號以兩個單引號表示，其餘字元皆為字面值 */
function psQuote(value) {
  return "'" + String(value == null ? '' : value).replace(/'/g, "''") + "'";
}

function sanitizeDpi(dpi) {
  const n = parseInt(dpi, 10);
  if (!Number.isFinite(n)) return 300;
  return Math.min(1200, Math.max(50, n));
}

/* 列出掃描器：WIA 裝置 Type 1 = Scanner，每台輸出 一行 JSON {id,name} */
function buildListScannersScript() {
  return [
    "$ErrorActionPreference = 'Stop'",
    '$manager = New-Object -ComObject WIA.DeviceManager',
    'foreach ($device in $manager.DeviceInfos) {',
    '  if ($device.Type -eq 1) {',
    "    $name = ''",
    "    try { $name = [string]$device.Properties.Item('Name').Value } catch { }",
    '    if ([string]::IsNullOrWhiteSpace($name)) { $name = [string]$device.DeviceID }',
    '    [PSCustomObject]@{ id = [string]$device.DeviceID; name = $name } | ConvertTo-Json -Compress',
    '  }',
    '}'
  ].join('\n');
}

/* 掃描單頁到檔案。deviceId 為空字串時使用第一台掃描器。
   輸出格式依 outPath 副檔名：.png 用 PNG，其餘用 JPEG。
   WIA 屬性 ID：6146 色彩意圖（1=彩色）、6147 水平 DPI、6148 垂直 DPI。
   不設定掃描範圍（6149-6152），使用裝置預設全幅，避免超出平台尺寸出錯。 */
function buildScanScript(deviceId, outPath, dpi) {
  if (!outPath) throw new Error('缺少掃描輸出路徑');
  const isPng = /\.png$/i.test(String(outPath));
  // WIA 格式 GUID：JPEG {B96B3CAF-0728-11D3-9D7B-0000F81EF331}、PNG {...F32F}
  const formatId = isPng
    ? '{B96B3CAF-0728-11D3-9D7B-0000F81EF32F}'
    : '{B96B3CAF-0728-11D3-9D7B-0000F81EF331}';
  return [
    "$ErrorActionPreference = 'Stop'",
    '$deviceId = ' + psQuote(deviceId || ''),
    '$outPath = ' + psQuote(outPath),
    '$dpi = ' + sanitizeDpi(dpi),
    '$formatId = ' + psQuote(formatId),
    '$manager = New-Object -ComObject WIA.DeviceManager',
    '$deviceInfo = $null',
    'foreach ($candidate in $manager.DeviceInfos) {',
    '  if ($candidate.Type -ne 1) { continue }',
    '  if ([string]::IsNullOrWhiteSpace($deviceId) -or $candidate.DeviceID -eq $deviceId) {',
    '    $deviceInfo = $candidate; break',
    '  }',
    '}',
    "if (-not $deviceInfo) { throw '找不到掃描器，請確認掃描器已開機並連接電腦' }",
    '$device = $deviceInfo.Connect()',
    '$item = $device.Items.Item(1)',
    'function Set-WiaProperty($target, $id, $value) {',
    '  try { $target.Properties.Item($id).Value = $value } catch { }',
    '}',
    'Set-WiaProperty $item 6146 1',
    'Set-WiaProperty $item 6147 $dpi',
    'Set-WiaProperty $item 6148 $dpi',
    '$image = $item.Transfer($formatId)',
    'if (Test-Path -LiteralPath $outPath) { Remove-Item -LiteralPath $outPath -Force }',
    '$image.SaveFile($outPath)',
    "Write-Output ('OK ' + $outPath)"
  ].join('\n');
}

/* 解析列出掃描器的輸出：容忍雜訊行（警告、空白行等），只取 JSON 行。
   同時接受整段 JSON 陣列、以及 id/DeviceID、name/Name 兩種欄位名。 */
function parseScannerList(stdout) {
  const text = String(stdout == null ? '' : stdout);
  const found = [];
  const seen = {};
  const add = obj => {
    if (!obj || typeof obj !== 'object') return;
    const id = obj.id != null ? obj.id : obj.DeviceID;
    if (id == null || String(id) === '' || seen[String(id)]) return;
    seen[String(id)] = true;
    const name = obj.name != null ? obj.name : obj.Name;
    found.push({ id: String(id), name: name ? String(name) : String(id) });
  };
  const trimmed = text.trim();
  if (trimmed.charAt(0) === '[') {
    try {
      const arr = JSON.parse(trimmed);
      if (Array.isArray(arr)) { arr.forEach(add); return found; }
    } catch (e) { /* 落回逐行解析 */ }
  }
  text.split(/\r\n|\r|\n/).forEach(line => {
    const s = line.trim();
    if (s.charAt(0) !== '{') return;
    try { add(JSON.parse(s)); } catch (e) { /* 雜訊行略過 */ }
  });
  return found;
}

function runPowerShell(script, timeoutMs) {
  // -EncodedCommand（UTF-16LE base64）避免引號與繁中編碼問題
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  return new Promise((resolve, reject) => {
    execFile('powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      { windowsHide: true, timeout: timeoutMs || 60000, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) {
          const detail = String(stderr || stdout || err.message || '').trim();
          reject(new Error(detail || 'PowerShell 執行失敗'));
        } else resolve(String(stdout || ''));
      });
  });
}

function assertWindows() {
  if (process.platform !== 'win32') {
    throw new Error('掃描功能僅支援 Windows WIA，目前的作業系統不支援，找不到掃描器。');
  }
}

async function listScanners() {
  assertWindows();
  let stdout;
  try {
    stdout = await runPowerShell(buildListScannersScript(), 30000);
  } catch (e) {
    throw new Error('找不到掃描器（WIA 列舉失敗）：' + e.message);
  }
  const scanners = parseScannerList(stdout);
  if (!scanners.length) {
    throw new Error('找不到掃描器，請確認掃描器已開機、連接電腦，並已安裝 WIA 驅動程式。');
  }
  return scanners;
}

/* 掃描一頁。opts: {deviceId（可省略=第一台）, dpi（預設 300）, outPath（可省略=暫存檔）}
   回傳 {path, bytes}；檔案保留在 path，呼叫端用完自行刪除。 */
async function scanPage(opts) {
  assertWindows();
  opts = opts || {};
  const outPath = opts.outPath || path.join(os.tmpdir(),
    'pdf-editor-scan-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8) + '.jpg');
  try {
    await runPowerShell(buildScanScript(opts.deviceId || '', outPath, opts.dpi), 180000);
  } catch (e) {
    if (/找不到掃描器/.test(e.message)) throw e;
    throw new Error('掃描失敗（Windows WIA）：' + e.message);
  }
  let bytes;
  try {
    bytes = fs.readFileSync(outPath);
  } catch (e) {
    throw new Error('掃描失敗：找不到掃描輸出檔案（' + outPath + '）');
  }
  if (!bytes.length) throw new Error('掃描失敗：掃描輸出檔案是空的');
  return { path: outPath, bytes };
}

module.exports = {
  buildListScannersScript, buildScanScript, parseScannerList, listScanners, scanPage
};
