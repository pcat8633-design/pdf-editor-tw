#!/usr/bin/env node
/* 品牌圖示與程式圖示一致守門（wang 2026-12-28：標題列 icon 要改成
   跟程式圖一樣）。標題列與歡迎頁共用 .app-logo，內嵌圖來自
   src-tauri/icons/icon.png.b64（台灣形狀＋萬丹亮黃）縮 96px；
   不得退回舊鉛筆文件 SVG（#i-app）。截圖依 wang 指示不上傳。 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
let pass = 0, fail = 0;
function ok(cond, name) {
  if (cond) { pass++; console.log('  ok ' + name); }
  else { fail++; console.log('  FAIL ' + name); }
}
const html = fs.readFileSync(path.join(ROOT, 'src/renderer/index.html'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'src/renderer/styles.css'), 'utf8');

console.log('brand-icon');
ok(!html.includes('#i-app"') && !html.includes('id="i-app"'),
  '舊鉛筆文件圖示 #i-app 已移除（標題列/歡迎頁不再引用）');
ok((html.match(/class="app-logo"/g) || []).length === 1,
  '標題列品牌圖示為 .app-logo');
ok((html.match(/class="app-logo app-logo-welcome"/g) || []).length === 1,
  '歡迎頁品牌圖示同為 .app-logo（放大版）');
const m = css.match(/\.app-logo\{[^}]*background:url\("data:image\/png;base64,([A-Za-z0-9+/=]+)"\)/);
ok(!!m, 'styles.css .app-logo 內嵌 PNG data URI（Electron/Tauri 共用、不靠外部檔）');
if (m) {
  const png = Buffer.from(m[1], 'base64');
  ok(png[0] === 0x89 && png.toString('latin1', 1, 4) === 'PNG', '內嵌圖為 PNG');
  ok(png.readUInt32BE(16) === 96 && png.readUInt32BE(20) === 96, '內嵌圖 96x96（標題列 24px/歡迎頁 52px 的 2x）');
  /* 萬丹亮黃是程式圖示的識別色：解壓 IDAT 後粗掃黃色像素，
     確認內嵌的是新程式圖、不是舊藍圖或佔位圖 */
  const zlib = require('zlib');
  let off = 8, idat = [];
  while (off < png.length) {
    const len = png.readUInt32BE(off);
    const type = png.toString('latin1', off + 4, off + 8);
    if (type === 'IDAT') idat.push(png.subarray(off + 8, off + 8 + len));
    off += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  let yellow = 0;
  for (let i = 0; i + 2 < raw.length; i++) {
    if (raw[i] > 200 && raw[i + 1] > 180 && raw[i + 2] < 80) yellow++;
  }
  ok(yellow > 20, '內嵌圖含萬丹亮黃像素（與程式圖示同圖，yellow=' + yellow + '）');
}
ok(/\.app-logo\{[^}]*width:22px;height:22px/.test(css), '標題列圖示 22px（#330 全介面再縮小）');
ok(/\.app-logo-welcome\{width:44px;height:44px/.test(css), '歡迎頁圖示 44px（#330）');
ok(html.includes('<span id="brand" data-no-i18n><b>PWD-Editor</b></span>'),
  '標題列只顯示 PWD-Editor（wang 2026-12-28：屏東萬丹 PDF 編輯器不用顯示）');
ok(!html.includes('屏東萬丹 PDF 編輯器') && !css.includes('#brand small'),
  '標題列副標文字與 #brand small 樣式已移除');
console.log(`brand-icon: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
