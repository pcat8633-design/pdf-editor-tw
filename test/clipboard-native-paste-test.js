/* wang 2026-12-28 實機：PDF 編輯區截圖貼不上、複製文字也貼不上，
   狀態列誤報「剪貼簿是空的」。真因：Tauri bridge 的 clipboardRead
   只靠 WebView2 navigator.clipboard.read()/readText()，需 clipboard-read
   權限未授權被拒，catch 後回空。修法：Rust 原生讀 CF_UNICODETEXT＋
   CF_DIB/CF_DIBV5 優先，Web API 備援；寫文字同走原生 CF_UNICODETEXT。
   本測試守接線不退化；DIB/UTF-16 解析本身由 core-lib Rust 單元測試守。 */
'use strict';
const fs = require('fs');
const read = p => fs.readFileSync(p, 'utf8');
let pass = 0, fail = 0;
const check = (n, ok) => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + n); };

const bridge = read('src/renderer/bridge.js');
const commands = read('src-tauri/src/commands.rs');
const lib = read('src-tauri/src/lib.rs');
const util = read('src-tauri/core-lib/src/util.rs');
const app = read('src/renderer/app.js');

// bridge：原生優先、Web 備援
const readIdx = bridge.indexOf('clipboardRead: async function');
const nativeIdx = bridge.indexOf("invoke('clipboard_read_native'", readIdx);
const webIdx = bridge.indexOf('await navigator.clipboard.read()', readIdx);
check('clipboardRead 先走原生 clipboard_read_native', nativeIdx > readIdx && nativeIdx < webIdx);
check('原生 RGBA 轉 dataUrl 貼上', bridge.includes('native.imageRgbaBase64') &&
  bridge.includes("cv.toDataURL('image/png')"));
check('原生讀到內容即回傳不碰 Web API', bridge.includes('if (imageDataUrl || text)'));
check('Web API 備援保留', webIdx > 0 && bridge.includes('navigator.clipboard.readText()'));
const textIdx = bridge.indexOf('clipboardText: async function');
check('clipboardText 先走原生 clipboard_write_text_native',
  bridge.indexOf("invoke('clipboard_write_text_native'", textIdx) > textIdx &&
  bridge.indexOf("invoke('clipboard_write_text_native'", textIdx) <
    bridge.indexOf('await navigator.clipboard.writeText', textIdx));

// Rust command 與註冊
check('commands 有 clipboard_read_native', commands.includes('pub fn clipboard_read_native()'));
check('讀 CF_UNICODETEXT(13) 與 CF_DIB(8)/CF_DIBV5(17)',
  commands.includes('copy_format(13)') && commands.includes('copy_format(8)') &&
  commands.includes('copy_format(17)'));
check('commands 有 clipboard_write_text_native',
  commands.includes('pub fn clipboard_write_text_native(text: String)'));
check('lib.rs 註冊兩個 command',
  lib.includes('commands::clipboard_read_native') &&
  lib.includes('commands::clipboard_write_text_native'));

// core-lib 解析純函式
check('util 有 dib_to_rgba', util.includes('pub fn dib_to_rgba('));
check('截圖 DIB alpha 全 0 視為不透明', util.includes('if !any_alpha'));
check('util 有 UTF-16 剪貼簿文字轉換',
  util.includes('pub fn utf16le_bytes_to_string(') &&
  util.includes('pub fn string_to_utf16le_bytes('));

// 貼上入口不變：Ctrl+V/右鍵仍走 pasteClipboardAt，空剪貼簿才提示
check('pasteClipboardAt 讀 clipboardRead', app.includes('window.api.clipboardRead()'));
check('真空才提示剪貼簿是空的', app.includes('剪貼簿是空的，請先複製圖片或文字'));

console.log(pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
