/* 記住上次顏色/粗細/透明度/字級/字型跨重開 */
const fs = require('fs'); const path = require('path');
const V8 = require('../src/v8-core.js');
let pass = 0, fail = 0;
const check = (n, ok) => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + n); };
const saved = { defaultColor: '#123456', defaultLineWidth: 5, defaultOpacity: 60,
  defaultFontSize: 20, defaultFontFamily: 'dfkai' };
const p = V8.mergePrefs(saved);
check('跨重開保留顏色/粗細/透明度/字級/字型',
  p.defaultColor === '#123456' && p.defaultLineWidth === 5 &&
  p.defaultOpacity === 60 && p.defaultFontSize === 20 && p.defaultFontFamily === 'dfkai');
check('未知字型正規化回預設', V8.mergePrefs({ defaultFontFamily: 'nope' }).defaultFontFamily === 'jhenghei');
check('偏好有字型選項', V8.PREF_CATEGORIES.flatMap(c => c.settings).some(s => s.key === 'defaultFontFamily' && s.options.length > 5));
const v8 = fs.readFileSync(path.join(__dirname, '..', 'src/renderer/v8.js'), 'utf8');
check('工具列變更寫回偏好', v8.includes("'opt-color'") && v8.includes("'opt-linewidth'") &&
  v8.includes("'opt-opacity'") && v8.includes("'opt-size'") && v8.includes("'prop-font'") &&
  v8.includes('savePrefs'));
const te = fs.readFileSync(path.join(__dirname, '..', 'src/renderer/textedit.js'), 'utf8');
check('新增文字套用記住的字型', te.includes('defaultFontFamily'));
console.log(pass + '/' + (pass + fail));
process.exit(fail ? 1 : 0);
