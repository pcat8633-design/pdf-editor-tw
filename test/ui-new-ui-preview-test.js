/* wang 核准預覽圖新 UI：深藍漸層標題列＋品牌、紅色檔案頁籤、白底功能區、
   左縮圖卡片、右 AI 面板卡片、淺藍灰文件區、狀態列。
   執行：xvfb-run -a npx electron --no-sandbox test/ui-new-ui-preview-test.js
   NEW_UI_SHOT=/path.png 存首頁+AI 面板真實截圖；NEW_UI_SHOT_AI=/path.png 存 AI 頁籤截圖。 */
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs'); const path = require('path');
const ROOT = path.join(__dirname, '..');
app.commandLine.appendSwitch('no-sandbox'); app.disableHardwareAcceleration();
let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log('  ok', n); } else { fail++; console.log('  FAIL', n); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
let store = { prefs: { llmEngine: 'llama', llmLlamaModel: 'gemma-4-E2B.gguf',
  uiLanguage: 'zh-Hant', aiDeviceMode: 'gpu', aiGpuIndex: 0, aiGpuName: 'NVIDIA GeForce RTX 5070 Ti' } };
ipcMain.handle('store-get', async () => store);
ipcMain.handle('store-set', async (_e, d) => { store = Object.assign({}, store, d); return store; });
ipcMain.handle('read-font', async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/NotoSansTC-Regular.otf'))));
ipcMain.handle('read-icc', async () => { try { return new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/sRGB.icc'))); } catch { return null; } });
ipcMain.handle('read-file-path', async (_e, p) => fs.existsSync(p)
  ? { name: path.basename(p), path: p, bytes: new Uint8Array(fs.readFileSync(p)) } : null);
for (const ch of ['open-pdf','open-files','save-pdf','save-file','choose-folder','encrypt-pdf',
  'sign-pdf','office-to-pdf','scanner-list','scanner-scan','verify-signatures','tsa-request',
  'pending-open','app-version','open-image','save-overwrite','save-to-folder',
  'email-document','url-to-pdf','html-to-pdf','ocr-start','ocr-recognize','ocr-cancel',
  'check-update','open-app-folder','watch-folder-start','watch-folder-stop','rust-engine',
  'llm-chat','llm-test','model-cancel','model-stop','model-delete','model-runtime-install',
  'list-printers','print-html','print-pdf','clipboard-read','clipboard-write-image',
  'model-search','open-external','open-folder','clipboard-write-text','model-download','model-files'])
  ipcMain.handle(ch, async () => null);
ipcMain.handle('model-list', async () => ({ dir: 'C:\\models',
  models: [{ name: 'gemma-4-E2B.gguf', partial: false, path: 'C:\\models\\gemma-4-E2B.gguf' }], recommended: [] }));
ipcMain.handle('model-status', async () => ({ dir: 'C:\\models',
  inference: { running: true }, llamaServer: { found: true, filesOk: true, path: 'llama-server.exe' },
  ollama: { running: false, models: [] },
  llamaRuntime: { installed: true, bundledHasGpu: true, vulkan: { installed: true } },
  gpus: [{ index: 0, name: 'NVIDIA GeForce RTX 5070 Ti', vramBytes: 17179869184 }] }));
ipcMain.handle('model-start', async () => ({ port: 8080, device: 'gpu' }));

app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1920, height: 1080, show: true,
    webPreferences: { preload: path.join(ROOT, 'src/preload.js'), contextIsolation: true } });
  const errors = [];
  win.webContents.on('console-message', (_e, lv, m) => { if (lv >= 3) errors.push(m); });
  await win.loadFile(path.join(ROOT, 'src/renderer/index.html'));
  await sleep(1500);
  const js = s => win.webContents.executeJavaScript(s);
  /* 開真實文件（範例 PDF）讓縮圖/文件區/分頁都出現 */
  const pdfPath = path.join(ROOT, 'test/fixtures/sample.pdf');
  await js(`window.api.readFilePath(${JSON.stringify(pdfPath)}).then(f =>
    window.AppBridge.openDocument(f.name, f.bytes, f.path)).then(() => 1)`);
  await sleep(2500);
  await js('window.V10UI.openAiPane(); window.V10UI.showAiTab("model");0');
  await sleep(1200);

  const brand = await js(`(()=>{const b=document.getElementById('brand');
    return b?{text:b.textContent.replace(/\\s+/g,''),vis:b.getBoundingClientRect().width>80}:null})()`);
  ok(brand && brand.vis && brand.text.includes('PWD-Editor') && brand.text.includes('屏東萬丹'),
    '標題列顯示 PWD-Editor＋屏東萬丹品牌：' + JSON.stringify(brand));
  const tb = await js(`(()=>{const e=document.getElementById('titlebar'),cs=getComputedStyle(e);
    return {bg:cs.backgroundImage,h:e.getBoundingClientRect().height}})()`);
  ok(/linear-gradient/.test(tb.bg) && tb.h >= 48, '深藍漸層標題列高度≥48：' + JSON.stringify(tb));
  const fileTab = await js(`getComputedStyle(document.querySelector('.tab-file')).backgroundColor`);
  ok(fileTab === 'rgb(211, 47, 47)' || fileTab === 'rgb(198, 40, 40)', '檔案頁籤紅底：' + fileTab);
  const viewerBg = await js(`getComputedStyle(document.getElementById('viewer-wrap')).backgroundColor`);
  ok(viewerBg !== 'rgb(201, 209, 221)', '文件區改淺藍灰（非舊灰）：' + viewerBg);
  const aiCard = await js(`(()=>{const p=document.getElementById('ai-pane-body')||document.querySelector('.ai-pane');
    const host=document.getElementById('ai-dock'); if(!host) return null;
    const cs=getComputedStyle(host); return {w:host.getBoundingClientRect().width,bg:cs.backgroundColor}})()`);
  ok(aiCard && aiCard.w >= 340, '右側 AI 面板加寬成大面板：' + JSON.stringify(aiCard));
  const thumb = await js(`(()=>{const t=document.querySelector('.thumb.current canvas,.thumb canvas');
    return t?getComputedStyle(t).borderRadius:null})()`);
  ok(thumb && thumb !== '0px', '縮圖卡片圓角：' + thumb);
  /* 真實滑鼠點 AI 頁籤 */
  const rect = await js(`(()=>{const b=document.querySelector('[data-tab="ai"]');const r=b.getBoundingClientRect();
    return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
  win.webContents.sendInputEvent({ type: 'mouseDown', x: Math.round(rect.x), y: Math.round(rect.y), button: 'left', clickCount: 1 });
  win.webContents.sendInputEvent({ type: 'mouseUp', x: Math.round(rect.x), y: Math.round(rect.y), button: 'left', clickCount: 1 });
  await sleep(800);
  ok(await js(`document.querySelector('[data-tab="ai"]').classList.contains('active')`), '真實滑鼠點 AI 頁籤切換');
  if (process.env.NEW_UI_SHOT_AI) {
    fs.writeFileSync(process.env.NEW_UI_SHOT_AI, (await win.webContents.capturePage()).toPNG());
  }
  /* 回首頁拍主畫面 */
  const home = await js(`(()=>{const b=document.querySelector('[data-tab="home"]');const r=b.getBoundingClientRect();
    return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
  win.webContents.sendInputEvent({ type: 'mouseDown', x: Math.round(home.x), y: Math.round(home.y), button: 'left', clickCount: 1 });
  win.webContents.sendInputEvent({ type: 'mouseUp', x: Math.round(home.x), y: Math.round(home.y), button: 'left', clickCount: 1 });
  await sleep(800);
  if (process.env.NEW_UI_SHOT) {
    fs.writeFileSync(process.env.NEW_UI_SHOT, (await win.webContents.capturePage()).toPNG());
  }
  ok(errors.length === 0, 'console error 0' + (errors.length ? '：' + errors[0] : ''));
  console.log(`\nui-new-ui-preview: ${pass} passed, ${fail} failed`);
  app.exit(fail ? 1 : 0);
});
