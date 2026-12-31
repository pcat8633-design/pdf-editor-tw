/* #453 AI 面板放大排版真實量測（真實滑鼠）：最大化後字體維持
   一般大小、翻譯取代/文字翻譯/AI 對話左設定右內容填滿、
   模型狀態兩欄、窄面板上下排。截圖存 AILAYOUT_SHOT_DIR。 */
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
app.commandLine.appendSwitch('no-sandbox');
app.disableHardwareAcceleration();
let prefs = { uiLanguage: 'zh-Hant' };
ipcMain.handle('store-get', async () => ({ prefs }));
ipcMain.handle('store-set', async (_e, d) => d);
ipcMain.handle('pending-open', async () => null);
ipcMain.handle('app-version', async () => '12.10.45-test');
ipcMain.handle('read-font', async () => new Uint8Array());
ipcMain.handle('window-control', async () => null);
for (const ch of ['read-file-path', 'open-pdf', 'open-files', 'save-pdf', 'save-file',
  'choose-folder', 'save-to-folder', 'open-external', 'url-to-pdf', 'encrypt-pdf',
  'sign-pdf', 'clipboard-read', 'clipboard-write-text', 'clipboard-write-image',
  'office-to-pdf', 'scanner-list', 'scanner-scan', 'verify-signatures', 'tsa-request',
  'open-app-folder', 'watch-folder-start', 'watch-folder-stop', 'read-icc',
  'check-update', 'rust-engine', 'web-search', 'email-document', 'save-overwrite',
  'html-to-pdf', 'open-folder', 'llm-chat', 'llm-test', 'model-search', 'model-files',
  'model-download', 'model-cancel', 'model-list', 'model-start', 'model-stop',
  'model-delete', 'model-status', 'model-runtime-install', 'ocr-start',
  'ocr-recognize', 'ocr-cancel', 'list-printers', 'print-pdf', 'print-html',
  'open-image']) ipcMain.handle(ch, async () => null);
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('PASS ' + name + (detail ? ' — ' + detail : '')); }
  else { fail++; console.log('FAIL ' + name + (detail ? ' — ' + detail : '')); }
}
const MEASURE = `(() => {
  const q = s => document.querySelector(s);
  const R = s => { const e = q(s); if (!e) return null;
    const r = e.getBoundingClientRect();
    return { x: Math.round(r.left), y: Math.round(r.top),
      w: Math.round(r.width), h: Math.round(r.height),
      right: Math.round(r.right), bottom: Math.round(r.bottom) }; };
  const dock = q('#ai-dock');
  const tab = q('#ai-dock .ai-tab.active');
  const plan = q('#ai-tr-plan');
  return { dock: R('#ai-dock'), hidden: !dock || dock.hidden,
    isMax: !!(dock && dock.classList.contains('ai-maximized')),
    scale: dock && dock.dataset.aiScale ? parseFloat(dock.dataset.aiScale) : 1,
    tabFont: tab ? parseFloat(getComputedStyle(tab).fontSize) : 0,
    planFont: plan ? parseFloat(getComputedStyle(plan).fontSize) : 0,
    trSide: R('#ai-tab-translate .ai-split-side'),
    trMain: R('#ai-tab-translate .ai-split-main'),
    trPreview: R('#ai-tr-preview'),
    sumSide: R('#ai-tab-summary .ai-split-side'),
    sumMain: R('#ai-tab-summary .ai-split-main'),
    result: R('#ai-result'), copy: R('#ai-copy'),
    progress: R('#ai-progress'), lang: R('#ai-lang'),
    chatInput: R('#ai-chat-input'), chatSend: R('#ai-chat-send'),
    fixedHead: R('#ai-fixed-head'), llamaStart: R('#ai-llama-start'),
    llamaModel: R('#ai-llama-model'), deviceSeg: R('#ai-device-seg'),
    chatSide: R('#ai-tab-chat .ai-split-side'),
    chatMain: R('#ai-tab-chat .ai-split-main'),
    chatLog: R('#ai-chat-log'),
    modelCols: (() => { const e = q('#ai-fixed-head');
      return e ? getComputedStyle(e).columnCount : ''; })(),
    hint: (q('#ai-tab-translate .ai-split-side .hint') || {}).textContent || '' };
})()`;
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1600, height: 1000, show: true,
    webPreferences: { preload: path.join(ROOT, 'src/preload.js'),
      contextIsolation: true, nodeIntegration: false } });
  const errs = [];
  win.webContents.on('console-message', (_e, l, m) => { if (l >= 3) errs.push(m); });
  const wc = win.webContents;
  const ev = c => wc.executeJavaScript(c, true);
  async function click(sel) {
    const pt = await ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)});
      if (!e) return null; const r = e.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2),
        y: Math.round(r.top + r.height / 2) }; })()`);
    if (!pt) return false;
    wc.sendInputEvent({ type: 'mouseMove', x: pt.x, y: pt.y });
    wc.sendInputEvent({ type: 'mouseDown', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
    wc.sendInputEvent({ type: 'mouseUp', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
    await sleep(500); return true;
  }
  async function shot(name) {
    const dir = process.env.AILAYOUT_SHOT_DIR;
    if (!dir) return;
    fs.mkdirSync(dir, { recursive: true });
    const img = await wc.capturePage();
    const p = path.join(dir, name);
    fs.writeFileSync(p, img.toPNG()); console.log('SHOT ' + p);
  }
  await win.loadFile(path.join(ROOT, 'src/renderer/index.html'));
  await sleep(2400);
  await ev(`localStorage.removeItem('aiDockPinned');
    localStorage.removeItem('aiDockWindow'); location.reload()`);
  await sleep(2400);
  await click('#side-tabs button[data-side="ai"]');
  /* 模擬翻譯進行中：進度文字出現時窄版要在結果框上方（原順序） */
  await ev(`document.querySelector('#ai-progress').textContent =
    '翻譯中… 第 3/10 段'`);
  let m = await ev(MEASURE);
  console.log('MEASURE narrow', JSON.stringify(m));
  check('窄面板上下排（原順序：結果在複製按鈕上方、字體一般大小）',
    !m.hidden && m.result && m.copy && m.result.bottom <= m.copy.y + 2 &&
    m.tabFont <= 14, JSON.stringify(m.result) + ' ' + JSON.stringify(m.copy));
  check('窄版翻譯進度在結果框上方（不被排到最下面）',
    m.progress && m.result && m.copy && m.lang &&
    m.progress.y >= m.lang.bottom - 2 &&
    m.progress.bottom <= m.result.y + 2 && m.progress.y < m.copy.y,
    'lang ' + JSON.stringify(m.lang) + ' progress ' +
    JSON.stringify(m.progress) + ' result ' + JSON.stringify(m.result));
  const narrowTabFont = m.tabFont;
  await shot('ailayout-01-narrow.png');

  await click('#ai-dock-max');
  await click('[data-ai-tab="translate"]');
  m = await ev(MEASURE);
  console.log('MEASURE max translate', JSON.stringify(m));
  check('最大化後字體不放大（scale=1、頁籤/按鈕字級不變）',
    m.isMax && m.scale === 1 && Math.abs(m.tabFont - narrowTabFont) < 0.6 &&
    m.planFont <= 15, 'tabFont ' + narrowTabFont + '->' + m.tabFont +
    ' planFont=' + m.planFont);
  check('翻譯取代左右分欄（左欄約320、右欄在右邊且更寬）',
    m.trSide && m.trMain && m.trSide.w >= 300 && m.trSide.w <= 345 &&
    m.trMain.x >= m.trSide.right && m.trMain.w > m.trSide.w * 1.5,
    JSON.stringify(m.trSide) + ' ' + JSON.stringify(m.trMain));
  check('譯文預覽填滿右欄高度（不再下半部空白）',
    m.trPreview && m.trMain && m.trPreview.h > m.trMain.h * 0.55 &&
    m.trMain.bottom >= m.dock.bottom - 70,
    JSON.stringify(m.trPreview) + ' main ' + JSON.stringify(m.trMain));
  check('說明縮短簡潔（含掃描頁自動 OCR 一句）',
    m.hint.length > 0 && m.hint.length < 80 && m.hint.includes('自動 OCR'), m.hint);
  await shot('ailayout-02-max-translate.png');

  await click('[data-ai-tab="summary"]');
  m = await ev(MEASURE);
  check('文字翻譯左右分欄、結果填滿右欄',
    m.sumSide && m.sumMain && m.sumMain.x >= m.sumSide.right &&
    m.result && m.result.h > m.sumMain.h * 0.8,
    JSON.stringify(m.sumSide) + ' ' + JSON.stringify(m.result));
  await shot('ailayout-03-max-summary.png');

  await click('[data-ai-tab="chat"]');
  m = await ev(MEASURE);
  check('AI 對話左右分欄、對話紀錄填滿',
    m.chatSide && m.chatMain && m.chatMain.x >= m.chatSide.right &&
    m.chatLog && m.chatLog.h > m.chatMain.h * 0.5,
    JSON.stringify(m.chatSide) + ' ' + JSON.stringify(m.chatLog));
  await shot('ailayout-04-max-chat.png');

  await click('[data-ai-tab="model"]');
  /* 切到內建 llama.cpp 引擎才看得到整塊設定，驗兩欄平均不斷出空白 */
  await ev(`(() => { const e = document.querySelector('#ai-engine');
    e.value = 'llama'; e.dispatchEvent(new Event('change',
    { bubbles: true })); })()`);
  await sleep(800);
  m = await ev(MEASURE);
  check('模型狀態寬時兩欄', m.modelCols === '2', 'columns=' + m.modelCols);
  console.log('MEASURE model', JSON.stringify({ fixedHead: m.fixedHead,
    llamaModel: m.llamaModel, deviceSeg: m.deviceSeg,
    llamaStart: m.llamaStart }));
  check('模型狀態兩欄平均（左欄有內容、不是整片空白）',
    m.fixedHead && m.llamaModel && m.llamaStart &&
    m.llamaModel.x < m.fixedHead.x + m.fixedHead.w / 2 &&
    m.llamaModel.y > m.fixedHead.y + 60 &&
    m.llamaStart.x > m.fixedHead.x + m.fixedHead.w / 2,
    'head ' + JSON.stringify(m.fixedHead) + ' model ' +
    JSON.stringify(m.llamaModel) + ' start ' +
    JSON.stringify(m.llamaStart));
  await shot('ailayout-05-max-model.png');

  /* 寬版矮高度：對話紀錄最小高度要壓得下，輸入框/送出不被擠出 */
  win.setSize(1600, 520);
  await sleep(700);
  await click('[data-ai-tab="chat"]');
  m = await ev(MEASURE);
  console.log('MEASURE max-short chat', JSON.stringify(m));
  check('寬版矮高度對話紀錄壓得下、輸入與送出在面板內',
    m.chatLog && m.chatLog.h < 140 && m.chatInput && m.chatSend &&
    m.chatSend.bottom <= m.dock.bottom + 2,
    'log ' + JSON.stringify(m.chatLog) + ' send ' +
    JSON.stringify(m.chatSend) + ' dock ' + JSON.stringify(m.dock));
  await shot('ailayout-06-max-short-chat.png');
  win.setSize(1600, 1000);
  await sleep(700);

  await click('#ai-dock-max');
  m = await ev(MEASURE);
  check('還原回窄面板上下排', !m.isMax && m.dock.w < 600,
    JSON.stringify(m.dock));
  check('無主控台錯誤', errs.length === 0, errs.slice(0, 3).join(' | '));
  console.log(`\nui-ai-panel-layout-453-test: ${pass} passed, ${fail} failed`);
  app.exit(fail ? 1 : 0);
});
