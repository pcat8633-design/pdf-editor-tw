/* AI 執行裝置 UI：GPU 清單偵測顯示、多 GPU 選擇保存、無 GPU 提示。
   執行：xvfb-run -a npx electron --no-sandbox test/ui-gpu-test.js */
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs'); const path = require('path');
const ROOT = path.join(__dirname, '..');
app.commandLine.appendSwitch('no-sandbox'); app.disableHardwareAcceleration();
let store = { prefs: { aiDeviceMode: 'gpu', aiGpuIndex: 1, aiGpuName: 'Intel(R) UHD Graphics' } };
let statusDelay = 900;
let gpus = [
  { index: 0, name: 'NVIDIA GeForce RTX 4060', vramBytes: 8589934592, device: 'Vulkan0' },
  { index: 1, name: 'Intel(R) UHD Graphics', vramBytes: 1073741824, device: 'Vulkan1' }
];
ipcMain.handle('store-get', async () => store);
ipcMain.handle('store-set', async (_e, d) => { store = Object.assign({}, store, d); return store; });
ipcMain.handle('read-font', async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/NotoSansTC-Regular.otf'))));
ipcMain.handle('read-icc', async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/sRGB.icc'))));
for (const ch of ['open-pdf','open-files','open-external','save-pdf','save-file','choose-folder',
  'encrypt-pdf','sign-pdf','office-to-pdf','scanner-list','scanner-scan','verify-signatures',
  'tsa-request','pending-open','app-version','read-file-path','open-image','save-overwrite',
  'save-to-folder','email-document','url-to-pdf','html-to-pdf','ocr-start','ocr-recognize',
  'ocr-cancel','check-update','open-app-folder','watch-folder-start','watch-folder-stop',
  'rust-engine','llm-chat','llm-test','model-cancel','model-start','model-stop',
  'model-runtime-install','list-printers','print-html','print-pdf','clipboard-read',
  'clipboard-write-text','clipboard-write-image'])
  ipcMain.handle(ch, async () => null);
ipcMain.handle('model-list', async () => ({ dir: '/tmp/models', models: [], recommended: [] }));
ipcMain.handle('model-status', async () => { if (statusDelay) await new Promise(r => setTimeout(r, statusDelay)); return ({ dir: '/tmp/models',
  inference: { running: false }, llamaServer: { found: true, path: 'llama-server.exe' },
  ollama: { running: false, models: [] },
  llamaRuntime: { version: 'b13642', installed: true, bundledHasGpu: true,
    vulkan: { installed: true, bundled: true } },
  gpus }); });
let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log('  ok', n); } else { fail++; console.log('  FAIL', n); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1500, height: 950, show: true,
    webPreferences: { preload: path.join(ROOT, 'src/preload.js'), contextIsolation: true } });
  const errors = [];
  win.webContents.on('console-message', (_e, lv, m) => { if (lv >= 3) errors.push(m); });
  await win.loadFile(path.join(ROOT, 'src/renderer/index.html'));
  await sleep(1500);
  const js = s => win.webContents.executeJavaScript(s);
  await js(`window.ModelManagerUI.openPanel();0`);
  await sleep(300);
  /* #46：偵測未完成就重選 GPU，不可誤報 CPU、不可洗掉記住的顯示卡 */
  ok(await js(`document.querySelector('[data-device-mode="gpu"]').classList.contains('mm-seg-on')`),
    '重開面板立即還原上次 GPU 選擇（不等偵測）');
  await js(`document.querySelector('[data-device-mode="gpu"]').click()`);
  await sleep(300);
  const earlyMsg = await js(`document.getElementById('mm-msg').textContent`);
  ok(!earlyMsg.includes('未偵測到 GPU') && store.prefs.aiGpuIndex === 1 &&
     store.prefs.aiGpuName === 'Intel(R) UHD Graphics',
    '偵測中選擇不誤報 CPU 且保留記住的卡：' + earlyMsg);
  statusDelay = 0;
  await sleep(1200);
  const lateMsg = await js(`document.getElementById('mm-msg').textContent`);
  ok(lateMsg.includes('Intel'), '偵測完成後訊息更新為記住的卡：' + lateMsg);
  ok(await js(`document.getElementById('mm-gpu-select').value`) === '1',
    '下拉還原記住的顯示卡');
  const opts = await js(`[...document.querySelectorAll('#mm-gpu-select option')].map(o=>o.textContent)`);
  ok(opts.length === 2 && opts[0].includes('RTX 4060') && opts[1].includes('Intel'),
    'GPU 清單顯示兩顆：' + JSON.stringify(opts));
  const hint = await js(`document.getElementById('mm-gpu-hint').textContent`);
  ok((hint.includes('偵測到 2 顆顯示卡') || hint.includes('detected 2 graphics')) && (hint.includes('GPU 版已內建') || hint.includes('built in')),
    '提示預設 GPU + GPU 版已內建不用下載：' + hint.slice(0, 80));
  ok(await js(`document.querySelector('[data-device-mode="gpu"]').classList.contains('mm-seg-on')`),
    '裝置三段選擇：還原記住的 GPU');
  await js(`document.querySelector('[data-device-mode="cpu"]').click()`);
  await sleep(400);
  ok(store.prefs.aiDeviceMode === 'cpu' &&
     await js(`document.querySelector('[data-device-mode="cpu"]').classList.contains('mm-seg-on')`),
    '點 CPU 三段按鈕即時儲存並切換選定狀態');
  await js(`document.querySelector('[data-device-mode="auto"]').click()`);
  await sleep(400);
  ok(await js(`document.getElementById('mm-device-mode').value`) === 'auto',
    '預設自動（有 GPU 用 GPU）');
  await js(`(()=>{const s=document.getElementById('mm-gpu-select'); s.value='1';
    s.dispatchEvent(new Event('change',{bubbles:true}));
    const m=document.getElementById('mm-device-mode'); m.value='gpu';
    m.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await sleep(500);
  ok(store.prefs.aiGpuIndex === 1 && store.prefs.aiDeviceMode === 'gpu' && store.prefs.aiGpuName === 'Intel(R) UHD Graphics',
    '選擇第二顆 GPU 已保存：' + JSON.stringify(store.prefs));
  // 無 GPU
  gpus = [];
  await js(`document.getElementById('mm-refresh').click()`);
  await sleep(1000);
  const hint2 = await js(`document.getElementById('mm-gpu-hint').textContent`);
  ok((hint2.includes('未偵測到顯示卡') || hint2.includes('No graphics card')) && hint2.includes('CPU'),
    '無 GPU 明確提示用 CPU：' + hint2.slice(0, 60));
  ok(errors.length === 0, 'console error 0' + (errors.length ? '：' + errors[0] : ''));
  console.log(`\nui-gpu: ${pass} passed, ${fail} failed`);
  app.exit(fail ? 1 : 0);
});
