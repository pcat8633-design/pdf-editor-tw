/* wang：AI 面板模型狀態加入 GPU/CPU 選擇，與模型管理同步。
   執行：xvfb-run -a npx electron --no-sandbox test/ui-ai-device-panel-test.js
   AI_DEVICE_SHOT=/path.png 時存 AI 面板模型狀態截圖。 */
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs'); const path = require('path');
const ROOT = path.join(__dirname, '..');
app.commandLine.appendSwitch('no-sandbox'); app.disableHardwareAcceleration();
let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log('  ok', n); } else { fail++; console.log('  FAIL', n); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
let store = { prefs: { llmEngine: 'llama', llmLlamaModel: 'model-a.gguf',
  aiDeviceMode: 'gpu', aiGpuIndex: 1, aiGpuName: 'Intel(R) UHD Graphics' } };
const models = [{ name: 'model-a.gguf', partial: false, path: 'C:\\models\\model-a.gguf' }];
const gpus = [
  { index: 0, name: 'NVIDIA GeForce RTX 5070 Ti', vramBytes: 17179869184 },
  { index: 1, name: 'Intel(R) UHD Graphics', vramBytes: 1073741824 }];
let startArgs = null;
ipcMain.handle('store-get', async () => store);
ipcMain.handle('store-set', async (_e, d) => { store = Object.assign({}, store, d); return store; });
ipcMain.handle('read-font', async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/NotoSansTC-Regular.otf'))));
ipcMain.handle('read-icc', async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/sRGB.icc'))));
for (const ch of ['open-pdf','open-files','save-pdf','save-file','choose-folder','encrypt-pdf',
  'sign-pdf','office-to-pdf','scanner-list','scanner-scan','verify-signatures','tsa-request',
  'pending-open','app-version','read-file-path','open-image','save-overwrite','save-to-folder',
  'email-document','url-to-pdf','html-to-pdf','ocr-start','ocr-recognize','ocr-cancel',
  'check-update','open-app-folder','watch-folder-start','watch-folder-stop','rust-engine',
  'llm-chat','llm-test','model-cancel','model-stop','model-delete','model-runtime-install',
  'list-printers','print-html','print-pdf','clipboard-read','clipboard-write-image',
  'model-search','open-external','open-folder','clipboard-write-text','model-download',
  'model-files'])
  ipcMain.handle(ch, async () => null);
ipcMain.handle('model-list', async () => ({ dir: 'C:\\models', models, recommended: [] }));
ipcMain.handle('model-status', async () => ({ dir: 'C:\\models',
  inference: { running: false },
  llamaServer: { found: true, filesOk: true, path: 'llama-server.exe' },
  ollama: { running: false, models: [] },
  llamaRuntime: { installed: true, bundledHasGpu: true, vulkan: { installed: true } },
  gpus }));
ipcMain.handle('model-start', async (_e, a) => { startArgs = a;
  return { port: 8080, device: 'cpu', llmPrefs: { llmEngine: 'llama',
    llmLlamaUrl: 'http://localhost:8080/v1', llmLlamaModel: 'model-a.gguf' } }; });

app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1500, height: 950, show: true,
    webPreferences: { preload: path.join(ROOT, 'src/preload.js'), contextIsolation: true } });
  const errors = [];
  win.webContents.on('console-message', (_e, lv, m) => { if (lv >= 3) errors.push(m); });
  await win.loadFile(path.join(ROOT, 'src/renderer/index.html'));
  await sleep(1500);
  const js = s => win.webContents.executeJavaScript(s);
  await js('window.V10UI.openAiPane(); window.V10UI.showAiTab("model");0');
  await sleep(1000);
  ok(await js(`document.querySelector('[data-ai-device-mode="gpu"]').classList.contains('mm-seg-on')`),
    'AI 面板還原記住的 GPU 選擇');
  ok(await js(`document.getElementById('ai-gpu-select').value`) === '1',
    'AI 面板顯示卡下拉還原記住的卡');
  const cur = await js(`document.getElementById('ai-device-current').textContent`);
  ok(cur.includes('Intel'), 'AI 面板目前選擇顯示記住的卡：' + cur);
  if (process.env.AI_DEVICE_SHOT) {
    await js(`document.getElementById('ai-device-seg').scrollIntoView({block:'center'});0`);
    await sleep(400);
    const img = await win.webContents.capturePage();
    fs.writeFileSync(process.env.AI_DEVICE_SHOT, img.toPNG());
  }
  /* AI 面板改 CPU -> 儲存 + 模型管理同步 */
  await js(`document.querySelector('[data-ai-device-mode="cpu"]').click()`);
  await sleep(500);
  ok(store.prefs.aiDeviceMode === 'cpu', 'AI 面板點 CPU 即時儲存');
  await js(`window.ModelManagerUI.openPanel();0`);
  await sleep(1000);
  ok(await js(`document.querySelector('[data-device-mode="cpu"]').classList.contains('mm-seg-on')`),
    '模型管理同步 AI 面板的 CPU 選擇');
  /* 模型管理改 GPU + 第一顆卡 -> AI 面板同步 */
  await js(`(()=>{const s=document.getElementById('mm-gpu-select'); s.value='0';
    s.dispatchEvent(new Event('change',{bubbles:true}));
    document.querySelector('[data-device-mode="gpu"]').click();})()`);
  await sleep(600);
  ok(store.prefs.aiDeviceMode === 'gpu' && store.prefs.aiGpuIndex === 0 &&
     store.prefs.aiGpuName.includes('5070'),
    '模型管理改 GPU/第一顆卡已儲存：' + JSON.stringify(store.prefs.aiGpuName));
  ok(await js(`document.querySelector('[data-ai-device-mode="gpu"]').classList.contains('mm-seg-on')`) &&
     await js(`document.getElementById('ai-gpu-select').value`) === '0',
    'AI 面板即時同步模型管理的 GPU 選擇');
  /* AI 面板啟動帶裝置參數（舊版漏帶，選了 GPU 也不生效） */
  await js(`document.querySelector('#mm-close') ? document.querySelector('#mm-close').click() : 0`);
  await sleep(300);
  await js(`document.getElementById('ai-llama-start').click()`);
  await sleep(800);
  ok(startArgs && startArgs.deviceMode === 'gpu' && startArgs.gpuIndex === 0,
    'AI 面板啟動帶 deviceMode/gpuIndex：' + JSON.stringify(startArgs && [startArgs.deviceMode, startArgs.gpuIndex]));
  ok(errors.length === 0, 'console error 0' + (errors.length ? '：' + errors[0] : ''));
  console.log(`\nui-ai-device-panel: ${pass} passed, ${fail} failed`);
  app.exit(fail ? 1 : 0);
});
