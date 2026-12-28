#!/usr/bin/env node
/* #340 無原生標題列守門（wang 2026-12-28）：原生那一行消失，
   最小化/最大化/關閉三圖示在藍色標題列右邊，Tauri/Electron 兩殼同步。
   截圖依 wang 指示不上傳。 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
let pass = 0, fail = 0;
function ok(cond, name) {
  if (cond) { pass++; console.log('  ok ' + name); }
  else { fail++; console.log('  FAIL ' + name); }
}
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const html = read('src/renderer/index.html');
const css = read('src/renderer/styles.css');
const wc = read('src/renderer/window-controls.js');
const main = read('src/main.js');
const preload = read('src/preload.js');
const tauri = JSON.parse(read('src-tauri/tauri.conf.json'));
const caps = JSON.parse(read('src-tauri/capabilities/default.json'));

console.log('frameless-titlebar');
ok(tauri.app.windows[0].decorations === false, 'Tauri decorations:false（原生標題列那行消失）');
ok(/frame:\s*false/.test(main), 'Electron frame:false（fallback 版同步）');
for (const perm of ['core:window:allow-minimize', 'core:window:allow-toggle-maximize',
  'core:window:allow-close', 'core:window:allow-start-dragging',
  'core:window:allow-is-maximized'])
  ok(caps.permissions.includes(perm), 'Tauri 權限 ' + perm);
for (const id of ['win-min', 'win-max', 'win-close'])
  ok(html.includes('id="' + id + '"'), '藍色標題列有 #' + id + ' 按鈕');
ok(html.indexOf('id="win-controls"') > html.indexOf('data-act="v3Layout"'),
  '三圖示在標題列最右邊（版面配置鈕之後）');
ok(html.includes('<script src="window-controls.js"></script>'), 'window-controls.js 已載入');
ok(wc.includes('getCurrentWindow') && wc.includes('startDragging'),
  'Tauri 路徑：getCurrentWindow＋拖曳');
ok(wc.includes("act('minimize')") && wc.includes("act('toggle-maximize')") &&
  wc.includes("act('close')"), '三圖示動作接線');
ok(wc.includes('e.detail === 2'), '標題列雙擊最大化/還原');
ok(main.includes("ipcMain.handle('window-control'"), 'Electron window-control IPC');
ok(preload.includes('windowControl'), 'preload 暴露 windowControl');
ok(css.includes('#appicon,#brand,#docname{-webkit-app-region:drag}'), 'Electron 標題列可拖曳');
ok(css.includes('-webkit-app-region:no-drag'), '按鈕/輸入欄不可拖');
ok(css.includes('.win-btn.win-close:hover{background:#e81123'), '關閉鈕 hover 紅底（Windows 慣例）');
ok(css.includes('body.win-maximized .win-btn .win-ic-restore{display:block}'),
  '最大化後換還原圖示');
console.log(`frameless-titlebar: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
