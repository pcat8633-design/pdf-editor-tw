/* #351 翻譯取代進度條跟按鈕黏在一起：進度條要有上下間距；
   同族全域進度條、模型下載進度卡本來就有間距，一併守住不退步。
   執行：node test/translate-progress-spacing-test.js */
'use strict';
const fs = require('fs');
const path = require('path');
const css = fs.readFileSync(
  path.join(__dirname, '..', 'src', 'renderer', 'styles.css'), 'utf8')
  .replace(/\r\n/g, '\n');
let pass = 0, fail = 0;
const check = (n, ok, d) => { ok ? pass++ : fail++;
  console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? ' — ' + d : '')); };
const rule = (sel) => {
  const m = css.match(new RegExp(
    sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\{([^}]*)\\}'));
  return m ? m[1] : '';
};
const marginTop = (body) => {
  const m = body.match(/margin:\s*(\d+)px/);
  return m ? Number(m[1]) : 0;
};

check('#351 翻譯進度條上間距 >=10px（不黏按鈕列）',
  marginTop(rule('#ai-tr-progress')) >= 10, rule('#ai-tr-progress'));
check('#351 翻譯進度條 hidden 時不佔位',
  /display:\s*none/.test(rule('#ai-tr-progress[hidden]')));
check('同族：全域進度條仍有上下間距',
  marginTop(rule('#progress-bar')) >= 10, rule('#progress-bar'));
check('同族：模型下載進度卡仍有外距',
  marginTop(rule('.mm-progress-card')) >= 8, rule('.mm-progress-card'));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
