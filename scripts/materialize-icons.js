#!/usr/bin/env node
/* 圖示入版控（CI 修復）：二進位 icon.png/icon.ico 以 base64 文字檔
   （src-tauri/icons/*.b64）進版控，本腳本還原並驗證格式。
   Tauri Windows 建置需要 icon.ico，缺了 CI 會失敗。

   Windows 工作列圖示修正：icon.ico 小尺寸（<256）必須是 BMP/DIB，
   只有 256 可以是 PNG。舊 ico 每個尺寸都是 PNG，Windows 載入
   視窗/工作列圖示時可能失敗，退回通用視窗圖示（wang 實機截圖）。
   因此本腳本以 .b64 為準：現有檔案與 .b64 不同就覆寫，
   不能只看「檔案存在」就跳過，否則舊 ico 會一直被打包。 */
'use strict';
const fs = require('fs');
const path = require('path');
const DIR = path.join(__dirname, '..', 'src-tauri', 'icons');

function checkPng(buf) {
  if (!(buf.length > 24 && buf[0] === 0x89 && buf.toString('latin1', 1, 4) === 'PNG')) return false;
  // IHDR 寬高至少 256，確保不是舊的小圖或佔位圖
  return buf.readUInt32BE(16) >= 256 && buf.readUInt32BE(20) >= 256;
}
function checkIco(buf) {
  if (!(buf.length > 6 && buf.readUInt16LE(0) === 0 && buf.readUInt16LE(2) === 1)) return false;
  const count = buf.readUInt16LE(4);
  if (count < 5 || buf.length < 6 + count * 16) return false;
  const sizes = new Set();
  for (let i = 0; i < count; i++) {
    const e = 6 + i * 16;
    const size = buf[e] === 0 ? 256 : buf[e];
    const bytes = buf.readUInt32LE(e + 8);
    const offset = buf.readUInt32LE(e + 12);
    if (offset + bytes > buf.length || bytes < 8) return false;
    const isPng = buf[offset] === 0x89 && buf.toString('latin1', offset + 1, offset + 4) === 'PNG';
    const isDib = buf.readUInt32LE(offset) === 40; // BITMAPINFOHEADER
    if (size < 256 && !isDib) return false; // 小尺寸必須 BMP/DIB
    if (size === 256 && !isPng) return false; // 256 用 PNG
    sizes.add(size);
  }
  return [16, 24, 32, 48, 256].every(s => sizes.has(s));
}
function check(name, buf) {
  return name.endsWith('.png') ? checkPng(buf) : checkIco(buf);
}
for (const name of ['icon.png', 'icon.ico']) {
  const dest = path.join(DIR, name);
  const b64 = fs.readFileSync(dest + '.b64', 'utf8').replace(/\s+/g, '');
  const buf = Buffer.from(b64, 'base64');
  if (!check(name, buf)) throw new Error(name + '.b64 解碼後格式不正確（ico 小尺寸須 BMP/DIB、256 須 PNG）');
  if (fs.existsSync(dest) && fs.readFileSync(dest).equals(buf)) {
    console.log(name + ' 已是正確版本，跳過');
    continue;
  }
  // .b64 是圖示唯一來源（2026-12-27 萬丹亮黃色新 Icon）：與現有檔案
  // 不同就覆寫，舊圖示不會被打包進新版。
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(dest, buf);
  console.log(name + ' 已由 .b64 還原（' + buf.length + ' bytes）');
}
