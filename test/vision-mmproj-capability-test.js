/* #347：已下載並選好視覺 mmproj 仍誤報「不是多模態」回歸測試。
   wang 情境：Muse-Glimmer 主模型 + 同家族 BF16 mmproj 已選，
   名字不含 vision 關鍵字，舊判定在檢查 mmproj 前就退回文字/OCR。 */
const fs = require('fs');
const path = require('path');
const L = require('../src/llm-core.js');
const MM = require('../src/model-manager.js');
let n = 0;
const ok = (c, name) => { if (!c) { console.error('FAIL ' + name); process.exit(1); } n++; console.log('PASS ' + name); };
const read = p => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

ok(L.isVisionModelName('Muse-Glimmer-1.5-30B-Uncensored-AD-IQ2_V2.gguf'),
  'Muse-Glimmer 判定為多模態');
ok(!L.isVisionModelName('qwen2.5-7b-instruct.gguf'), '純文字模型仍非多模態');

const v10 = read('src/renderer/v10.js');
ok(v10.includes("localStorage.getItem('auxChoice:' + main.path)"),
  'llama 視覺判定讀已選 mmproj（auxChoice）');
ok(v10.includes('inf.mmproj') && v10.includes('目前運行未載入'),
  '運行中已載入 mmproj 為真相、未載入明說重啟');
ok(v10.indexOf("auxChoice:' + main.path") <
   v10.indexOf('不是多模態，已退回文字/OCR；到模型管理下載視覺模型'),
  '先查已選/配對 mmproj，才回不是多模態（不重演 #347）');
ok(v10.includes('視覺 mmproj 已下載，但尚未選用'),
  '已下載未選明說選好後重啟');

const app = read('src/renderer/app.js');
ok((app.match(/window\.V10UI\.visionCapability\(cfg\)/g) || []).length >= 2,
  'AI 轉換與圖片轉 CAD 共用同一視覺判定');

const mmUi = read('src/renderer/model-manager.js');
ok(/glimmer/.test(mmUi) && mmUi.includes('有配對檔就是多模態'),
  '模型管理名字判定補 glimmer、配對 mmproj 算多模態');

/* Glimmer 帶 mmproj 啟動補 --image-max-tokens 4096（官方說明） */
const built = MM.buildLlamaArgsWithNotes
  ? MM.buildLlamaArgsWithNotes(
      'C:/models/Muse-Glimmer-1.5-30B-Uncensored-AD-IQ2_V2.gguf', 8080,
      'C:/models/mmproj-Muse-Glimmer-1.5-30B-Uncensored-BF16.gguf',
      { device: 'cpu' }, '', '')
  : null;
if (built) {
  const i = built.args.indexOf('--image-max-tokens');
  ok(built.args.includes('--mmproj') && i > 0 && built.args[i + 1] === '4096',
    'Glimmer 啟動帶 --mmproj 與 --image-max-tokens 4096');
} else {
  const src = read('src/model-manager.js');
  ok(src.includes("'--image-max-tokens', '4096'") && /glimmer/i.test(src),
    'Glimmer 啟動帶 --image-max-tokens 4096（原始碼守門）');
}
const rust = read('src-tauri/core-lib/src/models.rs');
ok(rust.includes('"--image-max-tokens"') && rust.includes('contains("glimmer")'),
  'Rust 版同步 Glimmer image-max-tokens');

const i18n = read('src/i18n-core.js');
ok(i18n.includes('not loaded in the current run') &&
   i18n.includes('не подключён в текущем запуске'),
  '新提示英/俄同步');

console.log('vision-mmproj-capability 測試通過 ' + n + ' 項');
