/* v12 Tauri 全功能支援靜態測試（node 直接跑）：
   - bridge.js 的 window.api 與 Electron preload 介面逐項對齊
   - bridge invoke 的每個 command 都已在 src-tauri/src/lib.rs 註冊
   - bridge / commands / core-lib 新模組無「尚未支援」或叫使用者換版文案
   - prepare 腳本打包 forge + OCR WASM 資產、CSP 允許 wasm
   - 簽章 fixture 經 JS 版 verifySignatures 驗證為 valid（跨實作對照） */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log('ok -', name); }
  else { fail++; console.log('FAIL -', name, detail || ''); }
}
function read(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8'); }

const bridge = read('src/renderer/bridge.js');
const preload = read('src/preload.js');
const commands = read('src-tauri/src/commands.rs');
const libRs = read('src-tauri/src/lib.rs');
const prepare = read('scripts/prepare-tauri-frontend.js');

/* api 介面對齊 */
function apiKeys(src, marker) {
  const start = src.indexOf(marker);
  const body = src.slice(start);
  const keys = new Set();
  for (const m of body.matchAll(/^\s{2,4}([A-Za-z][A-Za-z0-9]*):/gm)) keys.add(m[1]);
  return keys;
}
const preloadKeys = apiKeys(preload, 'exposeInMainWorld');
const bridgeKeys = apiKeys(bridge, 'window.api = {');
const missingInBridge = [...preloadKeys].filter(k => !bridgeKeys.has(k));
check('bridge api 涵蓋 preload 全部介面', missingInBridge.length === 0,
  'missing: ' + missingInBridge.join(','));
check('preload api 數量 >= 40', preloadKeys.size >= 40, String(preloadKeys.size));

/* invoke command 註冊對齊 */
const invoked = new Set();
for (const m of bridge.matchAll(/invoke\('([a-z_]+)'/g)) invoked.add(m[1]);
for (const m of bridge.matchAll(/invoke\("(plugin:[a-z]+\|[a-z_]+)"/g)) invoked.add(m[1]);
const registered = new Set();
for (const m of libRs.matchAll(/commands::([a-z_]+)/g)) registered.add(m[1]);
const unregistered = [...invoked].filter(c => !c.startsWith('plugin:') && !registered.has(c));
check('bridge invoke 的 command 全部已註冊', unregistered.length === 0,
  'unregistered: ' + unregistered.join(','));
for (const cmd of ['office_to_pdf', 'web_to_pdf', 'ocr_status', 'ocr_recognize_cli',
  'verify_signatures', 'tsa_request', 'scanner_list', 'scanner_scan', 'list_dir']) {
  check('command 已註冊: ' + cmd, registered.has(cmd));
  check('bridge 有呼叫: ' + cmd, invoked.has(cmd));
}

/* 無「尚未支援」/ 換版文案 */
const coreFiles = ['office.rs', 'protect.rs', 'scanner.rs', 'ocr.rs', 'web.rs', 'util.rs', 'der.rs'];
const sources = { 'bridge.js': bridge, 'commands.rs': commands };
for (const f of coreFiles) sources[f] = read('src-tauri/core-lib/src/' + f);
for (const [name, src] of Object.entries(sources)) {
  check(name + ' 無「尚未支援」', !src.includes('尚未支援'));
  check(name + ' 無「請用 Electron」', !src.includes('請用 Electron'));
  check(name + ' 無 tauri-gap', !src.includes('tauri-gap'));
}
check('bridge 無 gap() 佔位函式', !/function gap\(/.test(bridge));

/* 功能實作存在（非空殼） */
for (const [name, needle] of [
  ['Office 內建 blocks 排版', 'renderBlocksToPdf'],
  ['加密前端實作', 'encryptPdfFrontend'],
  ['簽章前端實作', 'signPdfFrontend'],
  ['OCR WASM 備援', 'tesseract.min.js'],
  ['OCR CLI 優先', 'ocr_status'],
  ['監看輪詢', 'watchPoll'],
  ['剪貼簿圖片讀取', 'navigator.clipboard.read'],
  ['forge 載入', 'forge.min.js']
]) check('bridge 含' + name, bridge.includes(needle));

for (const [name, needle] of [
  ['LibreOffice 偵測', 'find_libreoffice'],
  ['docx 解析', 'docx_blocks'],
  ['xlsx 解析', 'xlsx_blocks'],
  ['pptx 解析', 'pptx_blocks'],
  ['內建品質說明', 'BUILTIN_NOTE']
]) check('office.rs 含' + name, sources['office.rs'].includes(needle));

/* 打包資產與 CSP */
for (const asset of ['node-forge/dist/forge.min.js', 'tesseract.js/dist/worker.min.js',
  'tesseract-core-simd-lstm.wasm.js', '4.0.0_best_int']) {
  check('prepare 打包 ' + asset, prepare.includes(asset));
}
check('tauri.conf CSP 允許 wasm',
  read('src-tauri/tauri.conf.json').includes('wasm-unsafe-eval'));
check('index.html CSP 允許 wasm',
  read('src/renderer/index.html').includes('wasm-unsafe-eval'));

/* 簽章 fixture 跨實作驗證 */
const signed = Buffer.from(fs.readFileSync(path.join(ROOT, 'test/fixtures/signed-sample.pdf.b64'), 'utf8').replace(/\s/g, ''), 'base64');
const verify = require(path.join(ROOT, 'src/protect3.js')).verifySignatures(signed);
check('signed fixture JS 驗證 valid',
  verify.error === null && Array.isArray(verify.signatures) &&
  verify.signatures.length === 1 && verify.signatures[0].verdict === 'valid',
  JSON.stringify(verify).slice(0, 200));

console.log(`\nv12-tauri-test: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
