#!/usr/bin/env node
/* Windows 工作列圖示回歸測試（wang 2026-12-27 實機截圖：工作列顯示
   通用視窗圖示，不是台灣圖示）。
   真因：icon.ico 每個尺寸都是 PNG 壓縮；微軟規格小尺寸應為
   BMP/DIB、只有 256 用 PNG，Windows 載入視窗圖示失敗退回通用圖示。
   另：CI 缺圖示時曾產生藍色佔位圖、.b64 曾是舊文件圖示、
   Tauri/Electron 視窗都沒明確設定圖示。逐項守門。 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
let pass = 0, fail = 0;
function ok(cond, name) {
  if (cond) { pass++; console.log('  ok ' + name); }
  else { fail++; console.log('  FAIL ' + name); }
}
function icoEntries(buf) {
  const count = buf.readUInt16LE(4);
  const out = [];
  for (let i = 0; i < count; i++) {
    const e = 6 + i * 16;
    const size = buf[e] === 0 ? 256 : buf[e];
    const bytes = buf.readUInt32LE(e + 8);
    const offset = buf.readUInt32LE(e + 12);
    const isPng = buf[offset] === 0x89 && buf.toString('latin1', offset + 1, offset + 4) === 'PNG';
    const isDib = buf.readUInt32LE(offset) === 40;
    out.push({ size, bytes, offset, isPng, isDib, bpp: buf.readUInt16LE(e + 6) });
  }
  return out;
}

console.log('windows-taskbar-icon');
const ico = fs.readFileSync(path.join(ROOT, 'src-tauri/icons/icon.ico'));
const entries = icoEntries(ico);
const sizes = entries.map(e => e.size);
ok([16, 20, 24, 32, 40, 48, 64, 256].every(s => sizes.includes(s)),
  'ico 含工作列/標題列/高 DPI 所需尺寸 16/20/24/32/40/48/64/256（實際 ' + sizes.join(',') + '）');
ok(entries.filter(e => e.size < 256).every(e => e.isDib && !e.isPng),
  'ico 小尺寸全部 BMP/DIB（不是 PNG，Windows 才載得進視窗圖示）');
ok(entries.filter(e => e.size === 256).every(e => e.isPng),
  'ico 256 尺寸為 PNG');
ok(entries.every(e => e.bpp === 32), 'ico 全部 32bpp 含 alpha');

// .b64 必須與實際圖示一致，CI 還原才不會換回舊圖/佔位圖
const icoB64 = Buffer.from(fs.readFileSync(path.join(ROOT, 'src-tauri/icons/icon.ico.b64'), 'utf8').replace(/\s+/g, ''), 'base64');
ok(icoB64.equals(ico), 'icon.ico.b64 與 icon.ico 完全一致');
const pngB64 = Buffer.from(fs.readFileSync(path.join(ROOT, 'src-tauri/icons/icon.png.b64'), 'utf8').replace(/\s+/g, ''), 'base64');
ok(pngB64[0] === 0x89 && pngB64.readUInt32BE(16) >= 256,
  'icon.png.b64 是 >=256 台灣圖示（不是舊文件圖示）');
const png = fs.readFileSync(path.join(ROOT, 'src-tauri/icons/icon.png'));
ok(png[0] === 0x89 && png.readUInt32BE(16) >= 256, 'icon.png 存在且 >=256');

// materialize 以 .b64 為準覆寫舊 ico，且驗證格式
const mat = fs.readFileSync(path.join(ROOT, 'scripts/materialize-icons.js'), 'utf8');
ok(/isDib/.test(mat) && /小尺寸必須 BMP\/DIB/.test(mat), 'materialize-icons 驗證 ico 小尺寸 BMP/DIB');
ok(!/已存在且格式正確，跳過/.test(mat), 'materialize-icons 不再只看存在就跳過舊 ico');

// Tauri：明確設定視窗圖示 + 工作列顯示 + image-png feature
const lib = fs.readFileSync(path.join(ROOT, 'src-tauri/src/lib.rs'), 'utf8');
ok(/set_skip_taskbar\(false\)/.test(lib), 'Tauri 啟動明確 set_skip_taskbar(false)');
ok(/set_icon\(icon\)/.test(lib) && /icons\/icon\.png/.test(lib), 'Tauri 啟動明確 set_icon(台灣圖示)');
const cargo = fs.readFileSync(path.join(ROOT, 'src-tauri/Cargo.toml'), 'utf8');
ok(/tauri = \{[^}]*image-png/.test(cargo), 'Tauri 啟用 image-png feature 解碼圖示');
const conf = JSON.parse(fs.readFileSync(path.join(ROOT, 'src-tauri/tauri.conf.json'), 'utf8'));
ok(conf.app.windows[0].skipTaskbar === false, 'tauri.conf 主視窗 skipTaskbar=false');
ok(conf.bundle.icon.includes('icons/icon.ico'), 'tauri.conf bundle icon 含 icon.ico');

// Electron fallback 同步
const main = fs.readFileSync(path.join(ROOT, 'src/main.js'), 'utf8');
ok(/icon: path\.join\(__dirname, '\.\.', 'src-tauri', 'icons', 'icon\.png'\)/.test(main),
  'Electron 主視窗明確 icon');
ok(/skipTaskbar: false/.test(main), 'Electron 主視窗 skipTaskbar=false');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
ok(pkg.build.win.icon === 'src-tauri/icons/icon.ico', 'Electron Windows 打包 icon 指向 icon.ico');
ok(pkg.build.files.includes('src-tauri/icons/icon.png'), 'Electron 打包含 icon.png');

// 圖示還原保證鏈：測試前（pretest）與 Tauri 建置前（beforeBuildCommand
// → prepare-tauri-frontend）都跑 materialize-icons 以 .b64 覆寫舊 ico，
// 不靠 CI workflow 步驟。workflow 內舊的藍色佔位圖產生段落只在
// icon.ico 缺失時才觸發、且隨後會被 materialize 覆寫；該段落的移除
// 需經網頁介面改 workflow（connector 推送 workflow 回 403），
// 不在此守門，否則 CI 上 workflow 未更新時測試必掛（PR #269 實例）。
ok(/materialize-icons\.js/.test(pkg.scripts.pretest || ''),
  'pretest 先還原圖示再跑測試');
const prep = fs.readFileSync(path.join(ROOT, 'scripts/prepare-tauri-frontend.js'), 'utf8');
ok(/require\('\.\/materialize-icons\.js'\)/.test(prep),
  'prepare-tauri-frontend 建置前還原圖示');
ok(/prepare-tauri-frontend\.js/.test(conf.build.beforeBuildCommand || ''),
  'tauri.conf beforeBuildCommand 會還原圖示');

console.log('windows-taskbar-icon: ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
