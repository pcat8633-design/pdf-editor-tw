/* mmproj 配對檢查（#40/#42）UI 實測。
   執行：xvfb-run -a npx electron --no-sandbox test/ui-mmproj-test.js */
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
app.commandLine.appendSwitch('no-sandbox');
app.disableHardwareAcceleration();
let store = {}, clipText = null, clipImage = null, clipRead = { hasImage: false, imageDataUrl: null, text: '' };
ipcMain.handle('store-get', async () => store);
ipcMain.handle('store-set', async (_e, d) => { store = Object.assign({}, store, d); return store; });
ipcMain.handle('read-font', async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/NotoSansTC-Regular.otf'))));
ipcMain.handle('read-icc', async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/sRGB.icc'))));
for (const ch of ['open-pdf','open-files','open-external','save-pdf','save-file','choose-folder',
  'encrypt-pdf','sign-pdf',
  'office-to-pdf','scanner-list','scanner-scan','verify-signatures','tsa-request','pending-open',
  'app-version','read-file-path','open-image','save-overwrite','save-to-folder','email-document',
  'url-to-pdf','html-to-pdf','ocr-start','ocr-recognize','ocr-cancel','check-update',
  'open-app-folder','watch-folder-start','watch-folder-stop','rust-engine','llm-chat','llm-test',
  'model-cancel','model-start',
  'model-stop','model-runtime-install','list-printers','print-html','print-pdf'])
  ipcMain.handle(ch, async () => null);
ipcMain.handle('clipboard-read', async () => clipRead);
ipcMain.handle('clipboard-write-text', async (_e, t) => { clipText = t; return true; });
ipcMain.handle('clipboard-write-image', async (_e, d) => { clipImage = d; return true; });
let models = [{ name: 'gemma-4-E2B-it-UD-IQ2_M.gguf', repoId: 'unsloth/gemma-4-E2B-it-GGUF',
  repoFolder: 'unsloth_gemma-4-E2B-it-GGUF', size: 2130000000, partial: false,
  path: 'C:\\models\\unsloth_gemma-4-E2B-it-GGUF\\gemma-4-E2B-it-UD-IQ2_M.gguf' }];
let downloaded = null, downloadedOpts = null;
ipcMain.handle('model-list', async () => ({ dir: 'C:\\models', models, recommended: [] }));
ipcMain.handle('model-status', async () => ({ dir: 'C:\\models', llamaServer: { found: true }, ollama: { ok: false } }));
ipcMain.handle('model-files', async () => ({ id: 'unsloth/gemma-4-E2B-it-GGUF', files: [
  { name: 'gemma-4-E2B-it-UD-IQ2_M.gguf', size: 2130000000 },
  { name: 'mmproj-gemma-4-E2B-it-f16.gguf', size: 900000000 }] }));
ipcMain.handle('model-download', async (_e, o) => { downloaded = o.fileName; downloadedOpts = o;
  models = models.concat([{ name: o.fileName, repoFolder: 'unsloth_gemma-4-E2B-it-GGUF',
    size: 900000000, partial: false,
    path: 'C:\\models\\unsloth_gemma-4-E2B-it-GGUF\\' + o.fileName }]);
  return { path: 'x', size: 900000000 }; });
let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log('  ok', n); } else { fail++; console.log('  FAIL', n); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1600, height: 972, show: true,
    webPreferences: { preload: path.join(ROOT, 'src/preload.js'), contextIsolation: true } });
  const errors = [];
  win.webContents.on('console-message', (_e, level, msg) => { if (level >= 3) errors.push(msg); });
  await win.loadFile(path.join(ROOT, 'src/renderer/index.html'));
  await sleep(1500);
  const js = s => win.webContents.executeJavaScript(s);

    const st = await js(`(()=>{const T=window.ModelManagerUI._test;
    const m={name:'gemma-4-E2B-it-UD-IQ2_M.gguf',repoFolder:'unsloth_gemma-4-E2B-it-GGUF',
      path:'C:/models/unsloth_gemma-4-E2B-it-GGUF/gemma-4-E2B-it-UD-IQ2_M.gguf'};
    const other=[{name:'mmproj-other.gguf',repoFolder:'other_repo',partial:false,path:'C:/models/other/mmproj-other.gguf'}];
    const same=other.concat([{name:'mmproj-gemma.gguf',repoFolder:'unsloth_gemma-4-E2B-it-GGUF',partial:false,path:'C:/models/unsloth_gemma-4-E2B-it-GGUF/mmproj-gemma.gguf'}]);
    return {vision:T.isVisionModel(m), missingOther:T.mmprojState(m,other).missing,
      pairedSame:!!T.mmprojState(m,same).paired,
      text:T.isVisionModel({name:'qwen2.5-7b-q4.gguf'})}})()`);
  ok(st.vision && st.missingOther && st.pairedSame && !st.text,
    'mmproj 同資料夾配對判定 ' + JSON.stringify(st));
  await js(`window.ModelManagerUI.openPanel();0`);
  await sleep(1200);
  const listText = await js(`document.getElementById('mm-local').innerText`);
  ok(/缺視覺 mmproj/.test(listText), '已下載清單標示缺視覺');
  const hasBtn = await js(`!!document.querySelector('[data-mmproj]')`);
  ok(hasBtn, '一鍵補下載按鈕存在');
  await js(`document.querySelector('[data-mmproj]').click()`);
  await sleep(800);
  const modalText = await js(`document.getElementById('modal-body').innerText`);
  ok(/mmproj-gemma-4-E2B-it-f16/.test(modalText), '補下載確認框顯示對應 mmproj');
  await js(`document.getElementById('modal-ok').click()`);
  await sleep(1500);
  ok(downloaded === 'mmproj-gemma-4-E2B-it-f16.gguf', '補下載已執行 ' + downloaded);
  ok(downloadedOpts && downloadedOpts.destDir === 'C:/models/unsloth_gemma-4-E2B-it-GGUF',
    '補下載 destDir=主模型同一資料夾 ' + (downloadedOpts && downloadedOpts.destDir));
  const listText2 = await js(`document.getElementById('mm-local').innerText`);
  ok(/已配對/.test(listText2) && !/缺視覺/.test(listText2), '補下載後清單顯示已配對');
  ok(errors.length === 0, 'console error 0' + (errors[0] ? ' ' + errors[0] : ''));
  console.log(`ui-mmproj-test: ${pass} pass, ${fail} fail`);
  app.exit(fail ? 1 : 0);
});
