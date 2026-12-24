/* 全面功能/屬性稽核（唯讀，不改 src/）：node scripts/property-audit.js
   輸出 docs-function-property-audit.md 的數字依據：
   - ribbon data-act / data-tool 入口與 handler 對應
   - 偏好設定消費點（嚴格版：排除定義檔 src/v8-core.js，
     避免「定義本身算消費點」的假通過；同名誤判清單見 FALSE_POSITIVE）
   - 格式/圖片編輯器/模型管理控制項 id 盤點
   - 主要配色對比（WCAG 相對亮度公式） */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const read = p => fs.readFileSync(path.join(ROOT, p), 'utf8');

const html = read('src/renderer/index.html');
const rendererFiles = fs.readdirSync(path.join(ROOT, 'src/renderer'))
  .filter(f => f.endsWith('.js') && f !== 'acad-ts.min.js');
const rendererSrc = rendererFiles.map(f => read('src/renderer/' + f)).join('\n');

/* --- ribbon 入口 --- */
const actsAll = [...html.matchAll(/data-act="(\w+)"/g)].map(m => m[1]);
const acts = [...new Set(actsAll)];
const hasHandler = name =>
  new RegExp('(^|[^\\w])' + name + '\\s*:\\s*(async\\s*)?(\\(|function|[\\w]+\\s*[,}])', 'm').test(rendererSrc) ||
  rendererSrc.includes('actions.' + name + ' =') ||
  rendererSrc.includes("act === '" + name + "'");
const toolsAll = [...html.matchAll(/data-tool="(\w+)"/g)].map(m => m[1]);
const tools = [...new Set(toolsAll)];
console.log('data-act 按鈕 ' + actsAll.length + '，不重複功能 ' + acts.length +
  '，無 handler：' + (acts.filter(a => !hasHandler(a)).join(',') || '無'));
console.log('data-tool 入口 ' + toolsAll.length + '，不重複工具 ' + tools.length +
  '，未被處理：' +
  (tools.filter(t => !rendererSrc.includes("'" + t + "'") && !rendererSrc.includes('"' + t + '"')).join(',') || '無'));

/* --- 偏好消費點（嚴格版） ---
   消費來源 = renderer 全部 JS + src/*.js，但排除定義檔 v8-core.js。
   注意：test/full-audit-test.js 的消費來源含 v8-core.js 本身，
   每個 key 都會命中自己的定義，該項斷言因此無法抓出未接線偏好；
   test/prefs-wiring-test.js 只查 renderer，較嚴格（notePopup 在該測試失敗）。 */
const V8 = require(path.join(ROOT, 'src/v8-core.js'));
const prefKeys = V8.PREF_CATEGORIES.flatMap(c => c.settings.map(s => s.key));
const consumerFiles = rendererFiles.map(f => 'src/renderer/' + f)
  .concat(fs.readdirSync(path.join(ROOT, 'src'))
    .filter(f => f.endsWith('.js') && f !== 'v8-core.js').map(f => 'src/' + f));
const consumerTexts = consumerFiles.map(f => [f, read(f)]);
/* 人工核對過的同名誤判：字串有出現，但讀的不是偏好物件 */
/* 2026-12-24 已逐項接線（notePopup/email/layout/restoreSession/
   autosaveRecovery/signerName/tsaUrl 皆有 prefs 讀取），同名誤判清單清空；
   日後新增同名誤判在此登記，嚴格檢查才不會假通過。 */
const FALSE_POSITIVE = {};
const suspect = [];
for (const k of prefKeys) {
  const re = new RegExp('\\.\\s*' + k + '\\b|\\[\\s*[\'"]' + k + '[\'"]\\s*\\]|\'' + k + '\'|"' + k + '"');
  const hits = consumerTexts.filter(([, t]) => re.test(t)).map(([f]) => f);
  if (!hits.length) suspect.push(k + '（無任何消費點）');
  else if (FALSE_POSITIVE[k]) suspect.push(k + '（同名誤判：' + FALSE_POSITIVE[k] + '）');
}
console.log('偏好設定 ' + prefKeys.length + ' 項（' + V8.PREF_CATEGORIES.length + ' 類），' +
  '嚴格消費點檢查疑似未接線 ' + suspect.length + ' 項：');
suspect.forEach(s => console.log('  - ' + s));

/* --- 控制項 id 盤點 --- */
const idsIn = (text, re) => [...new Set([...text.matchAll(re)].map(m => m[1]))];
console.log('註解頁籤格式控制 opt-*：' + idsIn(html, /id="(opt-[\w-]+)"/g).join(', '));
console.log('格式情境頁籤控制 fmt-*：' + idsIn(html, /id="(fmt-[\w-]+)"/g).join(', '));
console.log('屬性面板控制 prop-*（app.js 產生）：' +
  idsIn(read('src/renderer/app.js'), /id="(prop-[\w-]+)"/g).join(', '));
console.log('圖片編輯器控制 ie-*：' +
  idsIn(read('src/renderer/image-editor.js'), /id="(ie-[\w-]+)"/g).length + ' 個');
console.log('模型管理控制 mm-*：' +
  idsIn(read('src/renderer/model-manager.js'), /id="(mm-[\w-]+)"/g).length + ' 個');

/* --- 對比（WCAG 2.x 相對亮度） --- */
function lum(hex) {
  let h = hex.replace('#', '');
  if (h.length === 3) h = h.split('').map(c => c + c).join('');
  const [r, g, b] = [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16) / 255)
    .map(c => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a, b) => {
  const [l1, l2] = [lum(a), lum(b)].sort((x, y) => y - x);
  return ((l1 + 0.05) / (l2 + 0.05)).toFixed(2);
};
console.log('對比 淺色文字 #222/#fff=' + contrast('#222222', '#ffffff') +
  '，次要文字 #667/#fff=' + contrast('#666677', '#ffffff') +
  '，強調 #1f6fd6/#fff=' + contrast('#1f6fd6', '#ffffff') +
  '，白字/強調底=' + contrast('#ffffff', '#1f6fd6'));
console.log('對比 深色文字 #e8eaed/#2d323b=' + contrast('#e8eaed', '#2d323b') +
  '，次要 #a7adb8/#2d323b=' + contrast('#a7adb8', '#2d323b') +
  '，強調 #6ea8ff/#2b3038=' + contrast('#6ea8ff', '#2b3038') +
  '，深色字 #0b1f3a/深色強調底 #6ea8ff=' + contrast('#0b1f3a', '#6ea8ff') +
  '（--on-accent，舊白字 2.41 已修）');
