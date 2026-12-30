/* #358 Windows 內建字型回歸測試：
   清單完整（繁中常用＋常見西文）、fallback 鏈、舊值正規化、
   介面字型選擇記住（mergePrefs）、本機偵測、本機未偵測到標示、
   存檔替代提醒清單、三處選單＋偏好設定接線、英/俄字典同步。 */
const fs = require('fs');
const path = require('path');
const V8 = require('../src/v8-core.js');
const I = require('../src/i18n-core.js');
let pass = 0, fail = 0;
const check = (n, ok, d) => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? ' — ' + d : '')); };

/* ---- 清單完整 ---- */
const families = V8.WINDOWS_FONTS.map(f => f.family);
['Microsoft JhengHei', 'Microsoft JhengHei UI', 'DFKai-SB', 'PMingLiU', 'MingLiU',
 'Microsoft YaHei', 'SimSun', 'Segoe UI', 'Arial', 'Times New Roman', 'Calibri',
 'Cambria', 'Consolas', 'Courier New', 'Georgia', 'Verdana', 'Tahoma',
 'Trebuchet MS', 'Comic Sans MS', 'Impact', 'Palatino Linotype', 'Lucida Console']
  .forEach(f => check('清單含 ' + f, families.includes(f)));
check('清單共 26 種（含 3 通用）', V8.WINDOWS_FONTS.length === 26, String(V8.WINDOWS_FONTS.length));
check('id 不重複', new Set(V8.WINDOWS_FONTS.map(f => f.id)).size === V8.WINDOWS_FONTS.length);
check('預設微軟正黑體', V8.DEFAULT_FONT_ID === 'jhenghei' && V8.fontLabel('jhenghei') === '微軟正黑體');

/* ---- fallback 鏈 ---- */
check('標楷體 fallback 到新細明體/serif',
  V8.fontCss('dfkai') === '"DFKai-SB","PMingLiU","Noto Serif TC",serif', V8.fontCss('dfkai'));
check('西文字型 fallback 到微軟正黑體（繁中不亂碼）',
  V8.fontCss('arial').includes('"Microsoft JhengHei"') && V8.fontCss('arial').endsWith('sans-serif'));
check('等寬 fallback 到 monospace', V8.fontCss('consolas').endsWith('monospace'));
check('通用字型原樣', V8.fontCss('generic-serif') === 'serif');
check('每種字型都有 generic 結尾',
  V8.WINDOWS_FONTS.every(f => /(sans-serif|serif|monospace)$/.test(V8.fontCss(f.id))));

/* ---- 舊值正規化（編輯文字代號/屬性面板舊 CSS 堆疊） ---- */
check('舊代號 sans=微軟正黑體', V8.normalizeFontId('sans') === 'jhenghei');
check('舊代號 serif=新細明體', V8.normalizeFontId('serif') === 'pmingliu');
check('舊代號 kai=標楷體', V8.normalizeFontId('kai') === 'dfkai');
check('舊 CSS 堆疊 DFKai-SB', V8.normalizeFontId('"DFKai-SB","BiauKai",serif') === 'dfkai');
check('舊 CSS 堆疊 PMingLiU', V8.normalizeFontId('"PMingLiU","MingLiU",serif') === 'pmingliu');
check('JhengHei UI 不被 JhengHei 吃掉', V8.normalizeFontId(V8.fontCss('jhenghei-ui')) === 'jhenghei-ui');
check('未知/空值回預設', V8.normalizeFontId('不存在的字型XYZ') === 'jhenghei' && V8.normalizeFontId('') === 'jhenghei');

/* ---- 介面字型選擇記住 ---- */
const appearance = V8.PREF_CATEGORIES.find(c => c.id === 'appearance');
const uiFont = appearance.settings.find(s => s.key === 'uiFont');
check('偏好設定「外觀」有介面字型選項', !!uiFont && uiFont.type === 'select');
check('介面字型選項=完整清單', uiFont.options.length === V8.WINDOWS_FONTS.length);
check('介面字型預設微軟正黑體', uiFont.def === 'jhenghei');
check('選擇記住（mergePrefs 保留）', V8.mergePrefs({ uiFont: 'dfkai' }).uiFont === 'dfkai');
check('壞值回預設不亂碼', V8.mergePrefs({ uiFont: '";evil' }).uiFont === 'jhenghei');
check('舊設定無 uiFont 用預設', V8.mergePrefs({}).uiFont === 'jhenghei');

/* ---- 本機偵測（假 measure，不依賴本機字型） ---- */
const widths = { 'sans-serif': 100, 'serif': 90, 'monospace': 120 };
const avail = V8.detectFonts(css => {
  if (widths[css] != null) return widths[css];
  if (css.includes('Arial')) return 111;      // 與基準不同=偵測到
  return widths[css.split(',').pop()];        // 其餘=fallback 寬度=未偵測到
});
check('偵測到 Arial', avail.arial === true);
check('未偵測到標楷體（Linux 無此字型情境）', avail.dfkai === false);
check('通用字型永遠可用', avail['generic-sans'] && avail['generic-serif'] && avail['generic-mono']);
const opts = V8.fontOptions(avail);
check('未偵測到有標示', opts.find(o => o[0] === 'dfkai')[1].includes('本機未偵測到'));
check('偵測到不標示', !opts.find(o => o[0] === 'arial')[1].includes('本機未偵測到'));
check('無偵測結果時不標示（不假裝）',
  V8.fontOptions(null).every(o => !o[1].includes('本機未偵測到')));

/* ---- 存檔替代提醒清單 ---- */
check('非預設字型列入提醒',
  JSON.stringify(V8.substitutedFontLabels([{ anns: [
    { fontFamily: 'dfkai' }, { fontFamily: 'arial' }, { fontFamily: 'kai' }] }]))
  === JSON.stringify(['標楷體', 'Arial']));
check('預設字型不提醒',
  V8.substitutedFontLabels([{ anns: [{ fontFamily: 'jhenghei' }, {}] }]).length === 0);
check('無標註不提醒', V8.substitutedFontLabels([]).length === 0 &&
  V8.substitutedFontLabels(null).length === 0);

/* ---- 接線（選單共用清單、套用、存檔提醒） ---- */
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const app = read('src/renderer/app.js');
const textedit = read('src/renderer/textedit.js');
const imageEditor = read('src/renderer/image-editor.js');
const v8 = read('src/renderer/v8.js');
const bridge = read('src/renderer/bridge.js');
const styles = read('src/renderer/styles.css');
check('標註屬性選單用共用清單', app.includes("id=\"prop-font\"") && app.includes('V8Core.fontOptions'));
check('標註畫面套用所選字型（annFontCss）',
  app.includes('annFontCss(rich.fontFamily)') && app.includes('annFontCss(a.fontFamily)'));
check('編輯文字無浮動工具列字型選單（字型改右側屬性面板 prop-font）',
  !textedit.includes('te-font') && !textedit.includes('te-toolbar') &&
  app.includes('id="prop-font"') && app.includes('V8Core.fontOptions'));
check('編輯文字套用 fontCss', textedit.includes('V8Core.fontCss(style.fontFamily)'));
check('圖片編輯選單用共用清單', imageEditor.includes('ie-text-font') && imageEditor.includes('V8Core.fontOptions'));
check('介面字型套 CSS 變數', v8.includes("setProperty('--ui-font', V8.fontCss(p.uiFont))") &&
  styles.includes('var(--ui-font,'));
check('本機偵測不呼叫系統命令', bridge.includes('FontDetect') && bridge.includes('measureText') &&
  !/child_process|exec\(|spawn\(/.test(bridge.split('FontDetect')[1].split('if (!isTauri')[0]));
check('存檔前替代提醒', app.includes('substitutedFontLabels(pages)') && app.includes('字型存檔提醒'));

/* ---- 英/俄同步 ---- */
['介面字型（Windows 內建）', '微軟正黑體 UI', '細明體', '微軟雅黑', '宋體',
 '本機未偵測到', '字型存檔提醒'].forEach(z => {
  check('en 字典 ' + z, z in I.DICT.en);
  check('ru 字典 ' + z, z in I.DICT.ru);
});
check('偏好說明 en/ru 同步',
  appearance.note in I.DICT.en && appearance.note in I.DICT.ru);
const fontsCat = V8.PREF_CATEGORIES.find(c => c.id === 'fonts');
check('字型類說明 en/ru 同步', fontsCat.note in I.DICT.en && fontsCat.note in I.DICT.ru);

console.log(`\nwindows-fonts-test: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
