#!/usr/bin/env node
/* 圖示入版控（CI 修復）：二進位 icon.png/icon.ico 以 base64 文字檔
   （src-tauri/icons/*.b64）進版控，本腳本還原並驗證格式。
   Tauri Windows 建置需要 icon.ico，缺了 CI 會失敗；
   本機已有正確圖示時不覆寫。 */
'use strict';
const fs = require('fs');
const path = require('path');
const DIR = path.join(__dirname, '..', 'src-tauri', 'icons');
function check(name, buf) {
  if (name.endsWith('.png'))
    return buf.length > 8 && buf[0] === 0x89 && buf.toString('latin1', 1, 4) === 'PNG';
  return buf.length > 6 && buf.readUInt16LE(0) === 0 && buf.readUInt16LE(2) === 1;
}
for (const name of ['icon.png', 'icon.ico']) {
  const dest = path.join(DIR, name);
  if (fs.existsSync(dest) && check(name, fs.readFileSync(dest))) {
    console.log(name + ' 已存在且格式正確，跳過');
    continue;
  }
  const b64 = fs.readFileSync(dest + '.b64', 'utf8').replace(/\s+/g, '');
  const buf = Buffer.from(b64, 'base64');
  if (!check(name, buf)) throw new Error(name + '.b64 解碼後格式不正確');
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(dest, buf);
  console.log(name + ' 已由 .b64 還原（' + buf.length + ' bytes）');
}
