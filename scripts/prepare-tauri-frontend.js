/* v10 Tauri 前端組裝：把既有 Electron renderer（src/renderer/）原樣複製到
   dist-tauri/，只改寫相對路徑（../../node_modules -> node_modules、
   ../<core>.js -> lib/<core>.js），介面與操作方式完全不變。
   用法：node scripts/prepare-tauri-frontend.js（tauri.conf.json 的
   beforeBuildCommand / beforeDevCommand 會自動執行）。 */
'use strict';
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
require('./materialize-icons.js'); /* CI fresh clone 還原 icon.png/icon.ico */
const out = path.join(root, 'dist-tauri');

function copyFile(src, dest) {
  if (!fs.existsSync(src)) throw new Error('缺少前端檔案：' + src);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
}
function copyDir(src, dest) {
  if (!fs.existsSync(src)) throw new Error('缺少前端目錄：' + src);
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) copyDir(s, d);
    else if (entry.isFile()) fs.copyFileSync(s, d);
  }
}

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

/* renderer 本體（index.html / styles.css / *.js） */
const rendererDir = path.join(root, 'src', 'renderer');
for (const name of fs.readdirSync(rendererDir)) {
  const src = path.join(rendererDir, name);
  if (!fs.statSync(src).isFile()) continue;
  if (name === 'index.html' || name === 'app.js') {
    let text = fs.readFileSync(src, 'utf8');
    text = text.split('../../node_modules/').join('node_modules/');
    text = text.replace(/\.\.\/([a-z0-9\-]+\.js)/g, 'lib/$1');
    /* app.js 在 dist 根目錄，pdfjs 路徑需往上一層 */
    if (name === 'app.js')
      text = text.split("'node_modules/").join("'./node_modules/")
                 .split('new URL(\'node_modules/').join('new URL(\'./node_modules/');
    fs.writeFileSync(path.join(out, name), text);
  } else {
    fs.copyFileSync(src, path.join(out, name));
  }
}

/* src/ 共用核心（renderer 以 <script src="../x.js"> 載入者） */
const coreFiles = ['content-rewrite.js', 'barcode.js', 'v8-core.js', 'v9-core.js',
  'llm-core.js', 'image-core.js', 'engine.js', 'export-core.js', 'core2.js', 'core3.js',
  'v6-core.js', 'v7-core.js', 'dxf-core.js', 'print-core.js', 'callout-core.js', 'stamp-core.js', 'search-core.js', 'agent-core.js'];
for (const name of coreFiles)
  copyFile(path.join(root, 'src', name), path.join(out, 'lib', name));

/* node_modules 中 renderer 直接載入的檔案（與 package.json build.files 對齊子集） */
const nmFiles = [
  '@cantoo/pdf-lib/dist/pdf-lib.min.js',
  '@cantoo/fontkit/dist/fontkit.umd.min.js',
  'jszip/dist/jszip.min.js',
  'qrcode-generator/dist/qrcode.js',
  'pdfjs-dist/build/pdf.min.mjs',
  'pdfjs-dist/build/pdf.worker.min.mjs',
  /* v12 全功能：數位簽章（forge PKCS#7）與 OCR 內建 WASM 引擎
     （系統無 Tesseract CLI 時使用；語言資料用 best_int 小型版，
      core 只打包 LSTM 變體，OEM 1 專用） */
  'node-forge/dist/forge.min.js',
  'tesseract.js/dist/tesseract.min.js',
  'tesseract.js/dist/worker.min.js',
  'tesseract.js-core/tesseract-core-lstm.wasm.js',
  'tesseract.js-core/tesseract-core-simd-lstm.wasm.js',
  'tesseract.js-core/tesseract-core-relaxedsimd-lstm.wasm.js'
];
for (const rel of nmFiles)
  copyFile(path.join(root, 'node_modules', rel), path.join(out, 'node_modules', rel));
copyDir(path.join(root, 'node_modules', 'pdfjs-dist', 'cmaps'),
  path.join(out, 'node_modules', 'pdfjs-dist', 'cmaps'));
copyDir(path.join(root, 'node_modules', 'pdfjs-dist', 'standard_fonts'),
  path.join(out, 'node_modules', 'pdfjs-dist', 'standard_fonts'));

/* OCR 語言資料（best_int）：bridge 以 langPath 目錄讀取
   <lang>.traineddata.gz，平放於 @tesseract.js-data/ 下 */
for (const lang of ['chi_tra', 'eng']) {
  copyFile(
    path.join(root, 'node_modules', '@tesseract.js-data', lang,
      '4.0.0_best_int', lang + '.traineddata.gz'),
    path.join(out, 'node_modules', '@tesseract.js-data', lang + '.traineddata.gz'));
}

/* 字型 / ICC（bridge.js 以 fetch('assets/...') 讀取） */
copyFile(path.join(root, 'assets', 'NotoSansTC-Regular.otf'),
  path.join(out, 'assets', 'NotoSansTC-Regular.otf'));
copyFile(path.join(root, 'assets', 'sRGB.icc'),
  path.join(out, 'assets', 'sRGB.icc'));

/* 驗證 index.html 引用的每個 script 都存在，缺檔直接失敗不假裝 */
const html = fs.readFileSync(path.join(out, 'index.html'), 'utf8');
const missing = [];
for (const m of html.matchAll(/<script[^>]+src="([^"]+)"/g)) {
  if (!fs.existsSync(path.join(out, m[1]))) missing.push(m[1]);
}
if (missing.length) throw new Error('dist-tauri 缺少 script：' + missing.join(', '));
console.log('Tauri 前端已組裝到 dist-tauri/（script 引用全部存在）');
