// 將 test/fixtures/*.b64（版控內的文字形式，#20）還原成二進位 fixture。
// fresh clone 後跑：node scripts/materialize-fixtures.js（或 npm run fixtures）
// npm test 的 pretest 會自動執行；已存在且 SHA-256 相符的檔案不重寫。
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const FIXTURES = ['ocr-chinese.png', 'sample.pdf', 'signed-sample.pdf'];
const dir = path.join(__dirname, '..', 'test', 'fixtures');

function sha256(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }

function expectedHashes() {
  const manifest = path.join(dir, 'fixtures.sha256');
  const map = {};
  if (!fs.existsSync(manifest)) return map;
  for (const line of fs.readFileSync(manifest, 'utf8').split(/\r?\n/)) {
    const m = line.trim().match(/^([0-9a-f]{64})\s+(\S+)$/);
    if (m) map[m[2]] = m[1];
  }
  return map;
}

function materialize() {
  const hashes = expectedHashes();
  for (const name of FIXTURES) {
    const b64Path = path.join(dir, name + '.b64');
    const outPath = path.join(dir, name);
    if (!fs.existsSync(b64Path)) throw new Error('缺少 fixture 文字檔：' + b64Path);
    const bytes = Buffer.from(fs.readFileSync(b64Path, 'utf8').replace(/\s/g, ''), 'base64');
    if (hashes[name] && sha256(bytes) !== hashes[name])
      throw new Error(name + '.b64 解碼後 SHA-256 與 fixtures.sha256 不符，檔案可能損壞');
    if (fs.existsSync(outPath) && fs.readFileSync(outPath).equals(bytes)) continue;
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(outPath, bytes);
    console.log('已還原', outPath, bytes.length, 'bytes');
  }
}

if (require.main === module) {
  try { materialize(); } catch (e) { console.error(e.message); process.exit(1); }
}
module.exports = { materialize, FIXTURES };
