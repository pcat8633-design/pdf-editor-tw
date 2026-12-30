/* wang 2026-12-27：點選文字/圖片自動出現的屬性視窗改浮動（同位置右側
   全高覆蓋），不擠壓 PDF 頁面；圖片編輯器右側面板同理；
   點「編輯文字」聚焦不捲頁（preventScroll + 開啟前後還原捲動位置）。 */
'use strict';
const fs = require('fs');
const read = p => fs.readFileSync(p, 'utf8');
let pass = 0, fail = 0;
const check = (n, ok) => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + n); };
const css = read('src/renderer/styles.css');
const te = read('src/renderer/textedit.js');
const ux = read('src/renderer/ux.js');
check('#main 為定位基準', /#main\{position:relative\}/.test(css));
check('屬性視窗浮動右側全高', /#props\{position:absolute;top:0;right:0;bottom:0;z-index:70/.test(css));
check('屬性視窗層級高於未釘選 AI 面板（不被蓋住）',
  /#ai-dock\.ai-unpinned\{[^}]*z-index:66/.test(css));
check('屬性視窗有浮動陰影', /#props\{position:absolute[^}]*box-shadow:-10px 0 28px/.test(css));
check('圖片編輯面板浮動右側全高',
  /#ie-main\{position:relative\}/.test(css) &&
  /#ie-panel\{position:absolute;top:0;right:0;bottom:0/.test(css));
check('編輯器聚焦不捲頁', te.includes('el.focus({ preventScroll: true });') &&
  !/[^.]el\.focus\(\);/.test(te.replace(/el\.focus\(\{ preventScroll: true \}\);/g, '')));
check('開啟編輯前記下捲動位置', te.includes("const scrollKeep = ['#viewer-wrap', '#scroll-view', '#split-scroll', '#viewer']"));
check('開啟編輯後還原捲動位置',
  te.includes('scrollKeep.forEach(({ elm, l, t }) => { elm.scrollLeft = l; elm.scrollTop = t; });'));
check('右鍵屬性欄位聚焦不捲頁', ux.includes('el.focus({ preventScroll: true })'));
console.log(pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
