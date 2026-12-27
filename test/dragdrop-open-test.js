// 拖曳 PDF 到視窗開啟回歸：Tauri 原生拖放攔截 HTML5，須聽 tauri://drag-drop
const fs=require('fs'),assert=require('assert');
const app=fs.readFileSync('src/renderer/app.js','utf8');
assert(app.includes("listen('tauri://drag-drop'"),'Tauri drag-drop listener');
assert(app.includes("listen('tauri://drag-enter'")&&app.includes("listen('tauri://drag-leave'"),'drag highlight');
assert(app.includes('window.api.readFilePath(p)'),'read dropped path');
assert(app.includes('openDroppedFiles'),'shared open path');
assert(/openDocument\(f\.name, f\.bytes, f\.path/.test(app),'keep original path');
assert(app.includes("addEventListener('drop'"),'Electron HTML5 drop kept');
const i18n=fs.readFileSync('src/i18n-core.js','utf8');
assert((i18n.match(/拖放開啟只支援/g)||[]).length>=2,'en+ru dict');
console.log('dragdrop-open: all passed');
