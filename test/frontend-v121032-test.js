/* 回歸：v12.10.32 前端體檢 5 項
   1) 窄視窗分頁文字與尋找/搜尋重疊（.tab-tools 實色背景＋讓位）
   2) 左側欄英/俄標籤裁切（換行＋最大寬度）
   3) app3 watchingFolder 未宣告 / v3actions 未註冊 B.actions / 版本寫死
   4) app.js 條碼快取 modules 缺 text 印出 "undefined"
   5) ux.js 右鍵「符合頁面」呼叫不存在的 B.actions.fitPage */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('PASS ' + name + (detail ? ' — ' + detail : '')); }
  else { fail++; console.log('FAIL ' + name + (detail ? ' — ' + detail : '')); }
}

const css = read('src/renderer/styles.css');
const app3 = read('src/renderer/app3.js');
const app = read('src/renderer/app.js');
const ux = read('src/renderer/ux.js');

/* 1) .tab-tools 最後一條規則須實色背景、sticky 讓出 ribbon-collapse */
const tabToolsRules = [...css.matchAll(/\.tab-tools\s*\{([^}]*)\}/g)].map(m => m[1]);
const lastTabTools = tabToolsRules[tabToolsRules.length - 1] || '';
check('tab-tools 實色背景不透出分頁文字',
  /background:\s*var\(--ribbon\)/.test(lastTabTools) && !/background:\s*transparent/.test(lastTabTools),
  lastTabTools.trim().slice(0, 120));
check('tab-tools sticky 讓出右側收合鈕',
  /position:\s*sticky/.test(lastTabTools) && /right:\s*28px/.test(lastTabTools));
const collapseRules = [...css.matchAll(/#ribbon-collapse\s*\{([^}]*)\}/g)].map(m => m[1]);
const lastCollapse = collapseRules[collapseRules.length - 1] || '';
check('ribbon-collapse sticky 貼右實色背景',
  /position:\s*sticky/.test(lastCollapse) && /right:\s*0/.test(lastCollapse) &&
  /background:\s*var\(--ribbon\)/.test(lastCollapse));

/* 2) 左側欄標籤可換行、不超出 60px */
check('左側欄按鈕允許換行',
  /#side-tabs button,\s*#doc-options button\s*\{[^}]*white-space:\s*normal/.test(css));
check('左側欄標籤最大寬度與斷字',
  /#side-tabs button span,\s*#doc-options button span\s*\{[^}]*max-width:\s*100%[^}]*overflow-wrap:\s*anywhere/.test(css));

/* 3) app3 */
check('app3 宣告 watchingFolder', /let watchingFolder\s*=\s*null;/.test(app3));
check('app3 v3actions 註冊進 B.actions', /Object\.assign\(B\.actions,\s*v3actions\);/.test(app3));
check('app3 不再重複綁 data-act（避免雙重觸發）',
  !/document\.addEventListener\('click'[\s\S]{0,200}v3actions\[btn\.dataset\.act\]/.test(app3));
check('app3 v3Update 不寫死 3.0.0', !/evaluateUpdate\('3\.0\.0'/.test(app3));
check('app3 v3Update 讀實際版本（appVersion＋title 後備）',
  /window\.api\.appVersion\(\)/.test(app3) && /document\.title\.match\(\/v\(\[0-9\.\]\+\)\/\)/.test(app3));

/* 4) app.js 條碼快取補 text */
check('app.js 條碼快取 modules 補 text',
  /\{ kind: 'linear', modules: a\.modules, text: a\.text \|\| '' \}/.test(app));

/* 5) ux.js 符合頁面用 fitP（app.js 註冊名） */
check('ux.js 符合頁面呼叫 B.actions.fitP',
  /B\.actions\.fitP && B\.actions\.fitP\(\)/.test(ux) && !/B\.actions\.fitPage/.test(ux));
check('app.js 確有 fitP 註冊', /fitP: fitPage/.test(app));

console.log('\nfrontend-v121032: ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
