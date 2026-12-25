#!/usr/bin/env node
/* 取得/驗證內建 llama-server（llama.cpp 官方 Windows Vulkan x64 release，
 * 同包含 CPU backend + ggml-vulkan.dll GPU backend，CPU/GPU 都內建）。
 *
 * 用法：
 *   node scripts/fetch-llama-server.js           已有且驗證通過就跳過；否則下載
 *   node scripts/fetch-llama-server.js --force   強制重新下載
 *   node scripts/fetch-llama-server.js --check   只驗證 vendor/llama.cpp（不連網）
 *   LLAMA_ZIP_PATH=/path/to/zip node scripts/fetch-llama-server.js
 *                                                用本機 zip（離線/CI 快取），仍驗 SHA-256
 *
 * 固定版本與雜湊與 src/model-manager.js 的 LLAMA_RUNTIME 同步
 * （b13642，2026-12-23 實際下載核實：大小與 SHA-256 相符）。
 * 只保留 llama-server.exe、其 import 相依 DLL、ggml-cpu-* CPU backend、
 * ggml-vulkan.dll GPU backend 與授權檔；其餘工具 exe/dll 不打包。
 * Vulkan 包與 CPU 包核心檔案逐檔相同，只多 ggml-vulkan.dll
 * （8,511,488 bytes，zip 內約 2.5 MB），故單包內建 CPU+GPU，
 * 不必兩份、使用者不用另外下載 GPU 版（#98）。
 * 產出：vendor/llama.cpp/（二進位 + NOTICE-llama.cpp.txt +
 * LICENSE-LLVM-OpenMP + manifest.json 逐檔 SHA-256）。
 * Electron 以 extraResources、Tauri 以 bundle.resources 打包此目錄。
 * llama.cpp 授權 MIT；libomp 為 Apache-2.0 WITH LLVM-exception
 * （LICENSE-LLVM-OpenMP 隨附）。 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');

const ROOT = path.join(__dirname, '..');
const VENDOR_DIR = path.join(ROOT, 'vendor', 'llama.cpp');

const RUNTIME = {
  version: 'b13642',
  assetName: 'llama-b13642-bin-win-vulkan-x64.zip',
  url: 'https://github.com/ggml-org/llama.cpp/releases/download/b13642/llama-b13642-bin-win-vulkan-x64.zip',
  sha256: 'bc28e0f0d391e16449a807cea6ff3ab49b036aaab85c621f5e629d81a30db3b8',
  sizeBytes: 31158122,
  license: 'MIT',
  source: 'https://github.com/ggml-org/llama.cpp'
};

/* 打包白名單：llama-server.exe 的 import 相依閉包（PE import table
   實測）+ ggml-cpu-* 執行期載入的 CPU backend（依 CPU 特性分流，
   缺了會找不到 CPU backend）+ 授權檔。 */
const BUNDLED_FILES = [
  'llama-server.exe',
  'llama-server-impl.dll',
  'llama-common.dll',
  'llama.dll',
  'mtmd.dll',
  'ggml.dll',
  'ggml-base.dll',
  'libomp.dll',
  'ggml-vulkan.dll',
  'ggml-cpu-alderlake.dll',
  'ggml-cpu-cannonlake.dll',
  'ggml-cpu-cascadelake.dll',
  'ggml-cpu-cooperlake.dll',
  'ggml-cpu-haswell.dll',
  'ggml-cpu-icelake.dll',
  'ggml-cpu-ivybridge.dll',
  'ggml-cpu-piledriver.dll',
  'ggml-cpu-sandybridge.dll',
  'ggml-cpu-sapphirerapids.dll',
  'ggml-cpu-skylakex.dll',
  'ggml-cpu-sse42.dll',
  'ggml-cpu-x64.dll',
  'ggml-cpu-zen4.dll',
  'LICENSE-LLVM-OpenMP'
];

const MIT_LICENSE = [
  'MIT License',
  '',
  'Copyright (c) 2023-2026 The ggml authors',
  '',
  'Permission is hereby granted, free of charge, to any person obtaining a copy',
  'of this software and associated documentation files (the "Software"), to deal',
  'in the Software without restriction, including without limitation the rights',
  'to use, copy, modify, merge, publish, distribute, sublicense, and/or sell',
  'copies of the Software, and to permit persons to whom the Software is',
  'furnished to do so, subject to the following conditions:',
  '',
  'The above copyright notice and this permission notice shall be included in all',
  'copies or substantial portions of the Software.',
  '',
  'THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR',
  'IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,',
  'FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE',
  'AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER',
  'LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,',
  'OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE',
  'SOFTWARE.',
  ''
].join('\n');

function noticeText() {
  return [
    'llama-server 來源與授權（本程式內建）',
    '====================================',
    '本目錄的 llama-server.exe 與相依 DLL 來自 llama.cpp 官方',
    'GitHub Releases，未經修改、僅挑選必要檔案打包：',
    '  來源：' + RUNTIME.source,
    '  版本：' + RUNTIME.version + '（Windows Vulkan x64，含 CPU backend，CPU/GPU 都可用）',
    '  下載檔：' + RUNTIME.assetName + '（' + RUNTIME.sizeBytes + ' bytes）',
    '  下載 URL：' + RUNTIME.url,
    '  ZIP SHA-256：' + RUNTIME.sha256,
    '  逐檔 SHA-256 見同目錄 manifest.json；',
    '  重新取得/驗證：node scripts/fetch-llama-server.js [--check]',
    '',
    'llama.cpp 授權：MIT License（全文如下）',
    'libomp.dll（LLVM OpenMP runtime）授權：',
    '  Apache License 2.0 WITH LLVM-exception，',
    '  全文見同目錄 LICENSE-LLVM-OpenMP（官方包內原檔）。',
    '',
    '執行期相依（未隨附）：Microsoft Visual C++ Redistributable',
    '（MSVCP140.dll / VCRUNTIME140.dll 等，官方包本身亦未含）。',
    '多數 Windows 電腦已安裝；若啟動失敗提示缺 DLL，',
    '請安裝 Microsoft 官方 VC++ 2015-2022 x64 Redistributable。',
    '',
    '----------------------------------------',
    MIT_LICENSE
  ].join('\n');
}

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

/* PE 檢查：MZ + PE 簽名 + machine 0x8664（x86-64）。 */
function peMachine(buf) {
  if (!buf || buf.length < 0x40 || buf[0] !== 0x4d || buf[1] !== 0x5a) return 0;
  const pe = buf.readUInt32LE(0x3c);
  if (pe + 6 > buf.length || buf.toString('latin1', pe, pe + 4) !== 'PE\0\0') return 0;
  return buf.readUInt16LE(pe + 4);
}

function verifyDir(dir) {
  const problems = [];
  let manifest = null;
  try {
    manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  } catch (e) { problems.push('manifest.json 不存在或無法解析'); }
  if (manifest) {
    if (manifest.version !== RUNTIME.version)
      problems.push('manifest 版本 ' + manifest.version + ' != 固定版本 ' + RUNTIME.version);
    if (manifest.zipSha256 !== RUNTIME.sha256)
      problems.push('manifest zipSha256 與固定雜湊不符');
  }
  let total = 0;
  for (const name of BUNDLED_FILES) {
    const p = path.join(dir, name);
    if (!fs.existsSync(p)) { problems.push('缺檔：' + name); continue; }
    const buf = fs.readFileSync(p);
    total += buf.length;
    if (/\.(exe|dll)$/i.test(name) && peMachine(buf) !== 0x8664)
      problems.push(name + ' 不是 x86-64 PE 檔');
    const entry = manifest && manifest.files && manifest.files[name];
    if (!entry) { problems.push('manifest 缺 ' + name); continue; }
    if (entry.size !== buf.length)
      problems.push(name + ' 大小不符（' + buf.length + ' != ' + entry.size + '）');
    if (entry.sha256 !== sha256(buf))
      problems.push(name + ' SHA-256 不符');
  }
  if (!fs.existsSync(path.join(dir, 'NOTICE-llama.cpp.txt')))
    problems.push('缺 NOTICE-llama.cpp.txt');
  return { ok: problems.length === 0, problems, totalBytes: total };
}

/* 最小 ZIP 解壓（中央目錄 + zlib inflate；stored/deflate），
   只解白名單、拒絕路徑穿越。與 model-manager extractRuntimeZip 同作法。 */
function extractBundled(zipBuf, destDir) {
  let eocd = -1;
  for (let i = zipBuf.length - 22; i >= Math.max(0, zipBuf.length - 22 - 65536); i--) {
    if (zipBuf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('下載檔不是有效的 ZIP（找不到中央目錄）。');
  const count = zipBuf.readUInt16LE(eocd + 10);
  let off = zipBuf.readUInt32LE(eocd + 16);
  const want = new Set(BUNDLED_FILES);
  const extracted = [];
  fs.mkdirSync(destDir, { recursive: true });
  for (let n = 0; n < count; n++) {
    if (zipBuf.readUInt32LE(off) !== 0x02014b50)
      throw new Error('ZIP 中央目錄損壞。');
    const method = zipBuf.readUInt16LE(off + 10);
    const compSize = zipBuf.readUInt32LE(off + 20);
    const nameLen = zipBuf.readUInt16LE(off + 28);
    const extraLen = zipBuf.readUInt16LE(off + 30);
    const commentLen = zipBuf.readUInt16LE(off + 32);
    const localOff = zipBuf.readUInt32LE(off + 42);
    const name = zipBuf.toString('utf8', off + 46, off + 46 + nameLen);
    off += 46 + nameLen + extraLen + commentLen;
    const baseName = name.split(/[\\/]/).pop();
    if (!want.has(baseName)) continue; /* 白名單外一律跳過；容忍 ./ 或子目錄前綴 */
    const entryName = baseName;
    if (zipBuf.readUInt32LE(localOff) !== 0x04034b50)
      throw new Error('ZIP 本機檔頭損壞（' + name + '）。');
    const lNameLen = zipBuf.readUInt16LE(localOff + 26);
    const lExtraLen = zipBuf.readUInt16LE(localOff + 28);
    const dataStart = localOff + 30 + lNameLen + lExtraLen;
    const comp = zipBuf.subarray(dataStart, dataStart + compSize);
    let data;
    if (method === 0) data = Buffer.from(comp);
    else if (method === 8) data = zlib.inflateRawSync(comp);
    else throw new Error('ZIP 使用不支援的壓縮方式（' + method + '，' + name + '）。');
    fs.writeFileSync(path.join(destDir, entryName), data);
    extracted.push(entryName);
  }
  const missing = BUNDLED_FILES.filter(f => !extracted.includes(f));
  if (missing.length)
    throw new Error('官方 ZIP 缺少必要檔案：' + missing.join(', '));
  return extracted;
}

async function obtainZip() {
  if (process.env.LLAMA_ZIP_PATH) {
    console.log('使用本機 ZIP：' + process.env.LLAMA_ZIP_PATH);
    return fs.readFileSync(process.env.LLAMA_ZIP_PATH);
  }
  let lastErr = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      console.log('下載 ' + RUNTIME.url + '（第 ' + attempt + ' 次）…');
      const res = await fetch(RUNTIME.url, { redirect: 'follow' });
      if (!res.ok) throw new Error('下載失敗（HTTP ' + res.status + '）：' + RUNTIME.url);
      return Buffer.from(await res.arrayBuffer());
    } catch (e) {
      lastErr = e;
      if (attempt < 3) await new Promise(r => setTimeout(r, attempt * 3000));
    }
  }
  throw lastErr;
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--check')) {
    const r = verifyDir(VENDOR_DIR);
    if (r.ok) {
      console.log('OK：vendor/llama.cpp ' + RUNTIME.version + '，' +
        BUNDLED_FILES.length + ' 檔，共 ' + r.totalBytes + ' bytes，' +
        '逐檔 SHA-256 與 PE x86-64 檢查通過。');
      return;
    }
    console.error('驗證失敗：\n- ' + r.problems.join('\n- '));
    process.exit(1);
  }
  if (!args.includes('--force')) {
    const r = verifyDir(VENDOR_DIR);
    if (r.ok) {
      console.log('已內建且驗證通過（' + RUNTIME.version + '，' +
        r.totalBytes + ' bytes），跳過下載。--force 可強制重抓。');
      return;
    }
    console.log('vendor/llama.cpp 未就緒（' + r.problems[0] + '），開始取得…');
  }
  const zip = await obtainZip();
  if (zip.length !== RUNTIME.sizeBytes)
    throw new Error('ZIP 大小不符（' + zip.length + ' != ' + RUNTIME.sizeBytes + '），已中止。');
  const digest = sha256(zip);
  if (digest !== RUNTIME.sha256)
    throw new Error('ZIP SHA-256 不符（實際 ' + digest + '），已中止，請勿使用此檔。');
  console.log('ZIP 大小與 SHA-256 驗證通過。');
  const staging = VENDOR_DIR + '.staging';
  fs.rmSync(staging, { recursive: true, force: true });
  try {
    const extracted = extractBundled(zip, staging);
    const files = {};
    let total = 0;
    for (const name of extracted.slice().sort()) {
      const buf = fs.readFileSync(path.join(staging, name));
      if (/\.(exe|dll)$/i.test(name) && peMachine(buf) !== 0x8664)
        throw new Error(name + ' 不是 x86-64 PE 檔，已中止。');
      files[name] = { size: buf.length, sha256: sha256(buf) };
      total += buf.length;
    }
    fs.writeFileSync(path.join(staging, 'NOTICE-llama.cpp.txt'), noticeText());
    fs.writeFileSync(path.join(staging, 'manifest.json'), JSON.stringify({
      name: 'llama.cpp llama-server（內建，CPU+GPU Vulkan）',
      version: RUNTIME.version,
      assetName: RUNTIME.assetName,
      url: RUNTIME.url,
      source: RUNTIME.source,
      license: RUNTIME.license,
      zipSizeBytes: RUNTIME.sizeBytes,
      zipSha256: RUNTIME.sha256,
      totalBytes: total,
      files
    }, null, 2) + '\n');
    fs.mkdirSync(VENDOR_DIR, { recursive: true });
    for (const name of fs.readdirSync(staging))
      fs.copyFileSync(path.join(staging, name), path.join(VENDOR_DIR, name));
    fs.rmSync(staging, { recursive: true, force: true });
    console.log('完成：vendor/llama.cpp 共 ' + extracted.length +
      ' 檔、' + total + ' bytes（+ NOTICE/manifest）。');
  } catch (e) {
    fs.rmSync(staging, { recursive: true, force: true });
    throw e;
  }
}

if (require.main === module) {
  main().catch(e => { console.error('錯誤：' + e.message); process.exit(1); });
}
module.exports = { RUNTIME, BUNDLED_FILES, VENDOR_DIR, verifyDir, peMachine, noticeText };
