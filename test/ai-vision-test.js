/* #72 視覺看圖 + 版面座標純邏輯測試 */
const L = require('../src/llm-core.js');
let n = 0;
const ok = (c, name) => { if (!c) { console.error('FAIL ' + name); process.exit(1); } n++; console.log('PASS ' + name); };

const layout = L.layoutLinesText(
  [{ text: 'Invoice', x0: 60, baseline: 750 },
   { text: 'Total', x0: 400, baseline: 100 }], 595, 842);
ok(layout.includes('[x10% y11%] Invoice'), '座標左上百分比');
ok(layout.includes('[x67% y88%] Total'), '座標右下百分比');
ok(L.layoutLinesText([{ text: 'a' }], 0, 0) === 'a', '無座標退回純文字');

const img = 'data:image/jpeg;base64,AAA';
const m1 = L.attachImages([{ role: 'system', content: 's' },
  { role: 'user', content: 'q' }], [img], 'llama');
ok(Array.isArray(m1[1].content) && m1[1].content[1].type === 'image_url' &&
   m1[1].content[1].image_url.url === img, 'llama/api 多模態 content');
const m2 = L.attachImages([{ role: 'user', content: 'q' }], [img], 'ollama');
ok(m2[0].content === 'q' && m2[0].images[0] === 'AAA', 'ollama images base64');
ok(L.attachImages([{ role: 'user', content: 'q' }], [], 'api')[0].content === 'q',
  '無圖不改訊息');
ok(L.isVisionModelName('gemma-4-E2B-it-UD-IQ2_M.gguf'), 'gemma 視覺判定');
ok(!L.isVisionModelName('qwen2.5-7b-instruct'), '純文字模型判定');
console.log('ai-vision 測試通過 ' + n + ' 項');
