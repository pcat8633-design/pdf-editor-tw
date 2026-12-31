/* #470 AI 對話泡泡連結/圖片＋貼上翻譯＋原始語言自動偵測（真實滑鼠/鍵盤） */
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const ROOT = path.join(__dirname, '..');
app.commandLine.appendSwitch('no-sandbox');
app.disableHardwareAcceleration();
let prefs = { uiLanguage: 'zh-Hant', llmEngine: 'ollama',
  llmOllamaModel: 'test-model', llmTargetLang: 'zh-TW',
  llmSourceLang: 'auto', llmStream: false };
let opened = [];
ipcMain.handle('store-get', async () => ({ prefs }));
ipcMain.handle('store-set', async (_e, d) => { if (d && d.prefs) prefs = d.prefs; return d; });
ipcMain.handle('pending-open', async () => null);
ipcMain.handle('app-version', async () => 'test');
ipcMain.handle('read-font', async () => new Uint8Array());
ipcMain.handle('window-control', async () => null);
ipcMain.handle('open-external', async (_e, url) => { opened.push(url); return true; });
let googleCalls = [];
ipcMain.handle('google-translate', async (_e, opts) => {
  googleCalls.push(opts);
  return { text: 'Google譯文。', detectedLang: 'en', chunks: 1,
    backend: 'google' };
});
ipcMain.handle('llm-chat', async (_e, req) => {
  const sys = (req.messages[0] || {}).content || '';
  if (sys.includes('專業翻譯'))
    return { text: '這是譯文。', backend: 'js' };
  return { text: '**重點**如下：\n- 資料鏈路加密\n\n— 來源 —\n' +
    '[1] 法規 https://moda.gov.tw/ACS/676\n' +
    '![示意圖](data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=)\n' +
    '<script>window.__xss=1</script> [壞連結](javascript:alert(1))',
    backend: 'js' };
});
for (const ch of ['read-file-path','open-pdf','open-files','save-pdf','save-file',
  'choose-folder','save-to-folder','url-to-pdf','encrypt-pdf','sign-pdf',
  'clipboard-read','clipboard-write-text','clipboard-write-image','office-to-pdf',
  'scanner-list','scanner-scan','verify-signatures','tsa-request','open-app-folder',
  'watch-folder-start','watch-folder-stop','read-icc','check-update','rust-engine',
  'web-search','email-document','save-overwrite','html-to-pdf','open-folder',
  'llm-test','model-search','model-files','model-download','model-cancel',
  'model-list','model-start','model-stop','model-delete','model-status',
  'model-runtime-install','ocr-start','ocr-recognize','ocr-cancel','list-printers',
  'print-pdf','print-html','open-image','llm-chat-cancel'])
  ipcMain.handle(ch, async () => null);
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('PASS ' + name + (detail ? ' — ' + detail : '')); }
  else { fail++; console.log('FAIL ' + name + (detail ? ' — ' + detail : '')); }
}
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1500, height: 950, show: true,
    webPreferences: { preload: path.join(ROOT, 'src/preload.js'),
      contextIsolation: true, nodeIntegration: false } });
  const errs = [];
  win.webContents.on('console-message', (_e, l, m) => { if (l >= 3) errs.push(m); });
  const wc = win.webContents;
  const ev = c => wc.executeJavaScript(c, true);
  async function click(sel) {
    const pt = await ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)});
      if (!e) return null; e.scrollIntoView({block:'center'});
      const r = e.getBoundingClientRect();
      return { x: Math.round(r.left + r.width/2), y: Math.round(r.top + r.height/2) }; })()`);
    if (!pt) return false;
    await sleep(150);
    wc.sendInputEvent({ type: 'mouseMove', x: pt.x, y: pt.y });
    wc.sendInputEvent({ type: 'mouseDown', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
    wc.sendInputEvent({ type: 'mouseUp', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
    await sleep(600); return true;
  }
  async function type(sel, text) {
    await click(sel);
    for (const ch of text) wc.sendInputEvent({ type: 'char', keyCode: ch });
    await sleep(300);
  }
  await win.loadFile(path.join(ROOT, 'src/renderer/index.html'));
  await sleep(2400);
  await click('#side-tabs button[data-side="ai"]');
  await click('#ai-dock-max');
  /* 文字翻譯：原始語言自動偵測＋譯成並排、貼上翻譯（無文件） */
  await click('[data-ai-tab="summary"]');
  let m = await ev(`(() => { const q=s=>document.querySelector(s);
    const R=s=>{const e=q(s);if(!e)return null;const r=e.getBoundingClientRect();
      return {x:r.left,y:r.top,w:r.width,h:r.height,right:r.right,bottom:r.bottom}};
    return { src:R('#ai-source-lang'), tgt:R('#ai-lang'),
      srcVal:q('#ai-source-lang').value,
      paste:!!q('#ai-paste-input'), b1:R('#ai-paste-translate'),
      b2:R('#ai-paste-run') }; })()`);
  check('原始語言自動偵測與譯成並排', m.src && m.tgt && m.srcVal === 'auto' &&
    Math.abs(m.src.y - m.tgt.y) < 4 && m.tgt.x > m.src.right, JSON.stringify(m));
  check('貼上翻譯按鈕寬時並排不重疊', m.paste && m.b1 && m.b2 &&
    Math.abs(m.b1.y - m.b2.y) < 4 && m.b2.x >= m.b1.right, JSON.stringify(m));
  await type('#ai-paste-input', 'Hello world, this is a test document.');
  await click('#ai-paste-run');
  await sleep(1200);
  m = await ev(`(() => ({ result: document.querySelector('#ai-result').value,
    detected: document.querySelector('#ai-detected-lang').textContent }))()`);
  check('貼上文字翻譯完成並顯示偵測語言',
    m.result.includes('這是譯文') && m.detected.includes('英文'), JSON.stringify(m));
  /* wang：中間雙向箭頭 ⇄ 點了直接交換語言（自動偵測用偵測結果），
     貼上文字與譯文一併交換；再點一次換回來 */
  await click('#ai-lang-swap');
  m = await ev(`(() => ({ src: document.querySelector('#ai-source-lang').value,
    tgt: document.querySelector('#ai-lang').value,
    inp: document.querySelector('#ai-paste-input').value,
    out: document.querySelector('#ai-result').value,
    arrow: document.querySelector('#ai-lang-swap').textContent }))()`);
  check('雙向箭頭交換語言與文字（自動偵測→英文）',
    m.arrow.includes('⇄') && m.src === 'zh-TW' && m.tgt === 'en' &&
    m.inp.includes('這是譯文') && m.out.includes('Hello world'),
    JSON.stringify(m));
  await click('#ai-lang-swap');
  m = await ev(`(() => ({ src: document.querySelector('#ai-source-lang').value,
    tgt: document.querySelector('#ai-lang').value,
    inp: document.querySelector('#ai-paste-input').value }))()`);
  check('雙向箭頭再點換回來', m.src === 'en' && m.tgt === 'zh-TW' &&
    m.inp.includes('Hello world'), JSON.stringify(m));
  /* 翻譯取代同一組語言也有雙向箭頭 */
  await click('[data-ai-tab="translate"]');
  await ev(`document.querySelector('#ai-tr-source-lang').value='en'`);
  await click('#ai-tr-lang-swap');
  m = await ev(`(() => ({ src: document.querySelector('#ai-tr-source-lang').value,
    tgt: document.querySelector('#ai-tr-lang').value }))()`);
  check('翻譯取代雙向箭頭交換語言', m.src === 'zh-TW' && m.tgt === 'en',
    JSON.stringify(m));
  /* wang：AI/Google 翻譯可選，兩處同步，Google 明示文字送出 */
  await click('[data-ai-tab="summary"]');
  m = await ev(`(() => ({
    ai: document.querySelector('input[name="ai-translate-engine"][value="ai"]').checked,
    note: document.querySelector('#ai-google-note').hidden }))()`);
  check('翻譯方式預設 AI 模型', m.ai && m.note, JSON.stringify(m));
  await click('input[name="ai-translate-engine"][value="google"]');
  await sleep(400);
  m = await ev(`(() => ({
    g: document.querySelector('input[name="ai-translate-engine"][value="google"]').checked,
    trg: document.querySelector('input[name="ai-tr-translate-engine"][value="google"]').checked,
    note: !document.querySelector('#ai-google-note').hidden,
    trnote: !document.querySelector('#ai-tr-google-note').hidden }))()`);
  check('選 Google 兩處同步並顯示送出提示',
    m.g && m.trg && m.note && m.trnote, JSON.stringify(m));
  await click('#ai-paste-run');
  await sleep(1200);
  m = await ev(`(() => document.querySelector('#ai-result').value)()`);
  check('Google 翻譯貼上文字', m.includes('Google譯文') &&
    googleCalls.length >= 1 && googleCalls[0].target === 'zh-TW',
    m + ' calls=' + JSON.stringify(googleCalls));
  await click('input[name="ai-translate-engine"][value="ai"]');
  await sleep(300);
  /* AI 對話泡泡 */
  await click('[data-ai-tab="chat"]');
  await ev(`['#ai-chat-ctx','#ai-vision','#ai-web-search'].forEach(s=>{
    const e=document.querySelector(s); if(e) e.checked=false; })`);
  await type('#ai-chat-input', '重點是什麼？');
  await click('#ai-chat-send');
  await sleep(1500);
  m = await ev(`(() => { const log=document.querySelector('#ai-chat-log');
    return { bubbles: log.querySelectorAll('.ai-chat-bubble').length,
      user: log.querySelectorAll('.ai-chat-user').length,
      links: [...log.querySelectorAll('a.ai-chat-link')].map(a=>a.href),
      imgs: log.querySelectorAll('img.ai-chat-img').length,
      strong: log.querySelectorAll('strong').length,
      scripts: log.querySelectorAll('script').length,
      xss: window.__xss || 0,
      btns: [...document.querySelectorAll('#ai-tab-chat .ai-btn-row button')]
        .map(b=>{const r=b.getBoundingClientRect();
          return {x:r.left,y:r.top,right:r.right,bottom:r.bottom}}) }; })()`);
  check('對話泡泡你/AI 分開、粗體排版', m.bubbles >= 2 && m.user === 1 && m.strong >= 1,
    JSON.stringify(m));
  check('來源連結可點、圖片顯示', m.links.some(u => u.includes('moda.gov.tw')) &&
    m.imgs >= 1, JSON.stringify(m.links));
  check('惡意 script/連結不執行', m.scripts === 0 && m.xss === 0 &&
    !m.links.some(u => u.startsWith('javascript:')), JSON.stringify(m));
  check('對話按鈕不重疊', m.btns.length === 4 && m.btns.every((b, i) =>
    i === 0 || b.x >= m.btns[i-1].right - 1 || b.y >= m.btns[i-1].bottom - 1),
    JSON.stringify(m.btns));
  await click('#ai-chat-log a.ai-chat-link');
  await sleep(500);
  check('點連結走系統瀏覽器開啟', opened.some(u => u.includes('moda.gov.tw')),
    opened.join(','));
  /* 窄視窗按鈕換行不擠出 */
  win.setSize(760, 950); await sleep(800);
  m = await ev(`(() => { const dock=document.querySelector('#ai-dock');
    const dr=dock.getBoundingClientRect();
    const btns=[...document.querySelectorAll('#ai-tab-chat .ai-btn-row button')]
      .map(b=>{const r=b.getBoundingClientRect();return{right:r.right,bottom:r.bottom}});
    return { dockRight: dr.right, btns }; })()`);
  check('窄時按鈕換行不超出面板',
    m.btns.every(b => b.right <= m.dockRight + 2), JSON.stringify(m));
  if (process.env.CHATRICH_SHOT) {
    const fs = require('fs');
    win.setSize(1500, 950); await sleep(700);
    fs.writeFileSync(process.env.CHATRICH_SHOT,
      (await wc.capturePage()).toPNG());
  }
  check('無主控台錯誤', errs.length === 0, errs.slice(0, 3).join(' | '));
  console.log(`\nui-ai-chat-rich-470-test: ${pass} passed, ${fail} failed`);
  app.exit(fail ? 1 : 0);
});
