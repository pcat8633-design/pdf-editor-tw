/* #46 模型管理/AI 設定改版 + llama 啟動失敗真因/VC++ 連結 UI 實測。
   (a) 錯誤正規化不產生 undefined（字串/物件/無 message/exit code 各形狀）
   (b) VC++ 連結元素存在、href 精確、visible、點擊呼叫 openExternal bridge
   (c) 狀態卡顯示目前模型與下載進度欄位（大小/速度/續傳）
   執行：xvfb-run -a npx electron --no-sandbox test/ui-model-status-test.js */
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const LlmCore = require(path.join(ROOT, 'src/llm-core.js'));
const ModelManager = require(path.join(ROOT, 'src/model-manager.js'));
app.commandLine.appendSwitch('no-sandbox');
app.disableHardwareAcceleration();
let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log('  ok', n); } else { fail++; console.log('  FAIL', n); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const VC_URL = 'https://aka.ms/vs/17/release/vc_redist.x64.exe';

/* ---------- (a) 錯誤正規化單元測試 ---------- */
(function unit() {
  const shapes = [
    ['純字串（Tauri reject）', 'llama-server 已結束（exit -1073741515）'],
    ['Error 物件', new Error('spawn llama-server.exe ENOENT')],
    ['空物件', {}],
    ['null', null],
    ['undefined', undefined],
    ['message 為 undefined', { message: undefined }],
    ['只有 exitCode', { exitCode: -1073741515 }],
    ['code+message', { code: 'ENOENT', message: 'spawn fail' }],
    ['只有 stderr', { stderr: 'MSVCP140.dll not found' }],
    ['巢狀 error', { error: { message: 'nested cause' } }],
    ['Electron IPC 前綴', "Error invoking remote method 'model-start': Error: real cause"],
    ['message 是字串 undefined', { message: 'undefined' }],
    ['訊息夾帶 undefined', '啟動失敗：undefined'],
    ['數字', 42],
    ['signal', { signal: 'SIGKILL' }]
  ];
  for (const [name, input] of shapes) {
    const out = LlmCore.normalizeError(input);
    ok(typeof out === 'string' && out.length > 0 && !out.includes('undefined'),
      'normalizeError ' + name + ' -> ' + out);
  }
  ok(LlmCore.normalizeError({ exitCode: -1073741515 }).includes('0xC0000135'),
    'exit code 顯示十六進位 0xC0000135');
  ok(LlmCore.normalizeError("Error invoking remote method 'model-start': Error: real cause") === 'real cause',
    'Electron IPC 前綴剝除，只留真因');
  ok(LlmCore.isMissingVcRuntime('llama-server 已結束（exit -1073741515）') === true,
    '0xC0000135 判定缺 VC++');
  ok(LlmCore.isMissingVcRuntime(
    'llama-server 已結束（exit 1）。若提示缺 MSVCP140.dll / VCRUNTIME140.dll，請安裝 Microsoft Visual C++。') === false,
    '固定提醒句不誤報缺 VC++');
  ok(LlmCore.isMissingVcRuntime('找不到 MSVCP140.dll') === true,
    '明確缺 DLL 判定缺 VC++');
  const vcText = LlmCore.llamaStartErrorText({ exitCode: -1073741515 });
  ok(vcText.includes(VC_URL) && vcText.includes('重啟本程式') && !vcText.includes('undefined'),
    'llamaStartErrorText 附官方 VC++ 連結與重啟指示');
  ok(LlmCore.VC_REDIST_URL === VC_URL, 'VC_REDIST_URL 精確');
  const exitErr = ModelManager.describeLlamaExit(
    { kind: 'exit', code: -1073741515, signal: null }, '');
  ok(exitErr.message.includes('-1073741515') && exitErr.message.includes('0xC0000135') &&
     exitErr.message.includes(VC_URL) && exitErr.code === 'vc-runtime-missing',
    'describeLlamaExit 缺 DLL 真因+連結+code');
  const modelErr = ModelManager.describeLlamaExit(
    { kind: 'exit', code: 1, signal: null }, 'error loading model: bad gguf');
  ok(modelErr.message.includes('bad gguf') && !modelErr.message.includes(VC_URL),
    'describeLlamaExit 一般錯誤顯示 stderr、不誤附 VC++ 連結');
  const spawnErr = ModelManager.describeLlamaExit(
    { kind: 'error', error: Object.assign(new Error('spawn x ENOENT'), { code: 'ENOENT' }) }, '');
  ok(spawnErr.message.includes('ENOENT') && !spawnErr.message.includes('undefined'),
    'describeLlamaExit spawn 錯誤含錯誤碼');
})();

/* ---------- UI mock 後端 ---------- */
let store = { prefs: { llmEngine: 'llama', aiDeviceMode: 'cpu', llmLlamaModel: 'model-a.gguf' } };
let win = null;
const openExternalCalls = [];
const openFolderCalls = [];
let clipText = null;
const models = [
  { name: 'model-a.gguf', repoId: 'org/a', repoFolder: 'org__a', size: 2000000000,
    partial: false, path: 'C:\\models\\org__a\\model-a.gguf' },
  { name: 'model-b.gguf', repoId: 'org/b', repoFolder: 'org__b', size: 3000000000,
    partial: false, path: 'C:\\models\\org__b\\model-b.gguf' },
  { name: 'model-c.gguf', repoId: 'org/c', repoFolder: 'org__c', size: 0,
    partial: true, partSize: 500000000, path: 'C:\\models\\org__c\\model-c.gguf' }
];
const inference = { running: true, kind: 'llama', model: 'model-a.gguf', port: 8080,
  device: 'cpu', deviceNote: 'CPU 執行' };
ipcMain.handle('store-get', async () => store);
ipcMain.handle('store-set', async (_e, d) => { store = Object.assign({}, store, d); return store; });
ipcMain.handle('read-font', async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/NotoSansTC-Regular.otf'))));
ipcMain.handle('read-icc', async () => new Uint8Array(fs.readFileSync(path.join(ROOT, 'assets/sRGB.icc'))));
ipcMain.handle('open-external', async (_e, url) => { openExternalCalls.push(url); return true; });
ipcMain.handle('open-folder', async (_e, t) => { openFolderCalls.push(t); return t; });
ipcMain.handle('clipboard-write-text', async (_e, t) => { clipText = t; return true; });
for (const ch of ['open-pdf','open-files','save-pdf','save-file','choose-folder',
  'encrypt-pdf','sign-pdf','office-to-pdf','scanner-list','scanner-scan','verify-signatures',
  'tsa-request','pending-open','app-version','read-file-path','open-image','save-overwrite',
  'save-to-folder','email-document','url-to-pdf','html-to-pdf','ocr-start','ocr-recognize',
  'ocr-cancel','check-update','open-app-folder','watch-folder-start','watch-folder-stop',
  'rust-engine','llm-chat','llm-test','model-cancel','model-stop','model-delete',
  'model-runtime-install','list-printers','print-html','print-pdf','clipboard-read',
  'clipboard-write-image','model-search'])
  ipcMain.handle(ch, async () => null);
ipcMain.handle('model-list', async () => ({ dir: 'C:\\models', models,
  recommended: [{ repoId: 'org/rec', fileName: 'rec-model.gguf', label: 'Rec 模型',
    sizeBytesApprox: 1000000000, ramGb: 4, license: 'mit', ollamaModel: 'rec',
    note: '測試推薦' }] }));
ipcMain.handle('model-status', async () => ({ dir: 'C:\\models', inference,
  llamaServer: { found: true, path: 'C:\\app\\llama.cpp\\llama-server.exe',
    source: '本程式內建（llama.cpp b13642）', filesOk: false, missingFiles: ['ggml.dll'] },
  ollama: { running: false, url: 'http://localhost:11434', models: [] },
  llamaRuntime: { version: 'b13642', installed: true, bundled: true, bundledHasGpu: true,
    path: 'C:\\app\\llama.cpp\\llama-server.exe',
    bundledPath: 'C:\\app\\llama.cpp\\llama-server.exe',
    downloaded: false, downloadedPath: '',
    expectedPath: 'C:\\models\\runtime\\llama.cpp-b13642\\llama-server.exe',
    runtimeDir: 'C:\\models\\runtime\\llama.cpp-b13642',
    vulkan: { installed: true, bundled: true, downloaded: false,
      path: 'C:\\app\\llama.cpp\\llama-server.exe',
      expectedPath: 'C:\\models\\runtime\\llama.cpp-b13642-vulkan\\llama-server.exe' } },
  gpus: [] }));
ipcMain.handle('model-files', async () => ({ id: 'org/rec', license: 'mit', gated: false,
  files: [{ name: 'rec-model.gguf', size: 1000000000 }] }));
/* 模擬 Tauri 形狀：以純字串 reject，舊版 e.message 會變 undefined */
ipcMain.handle('model-start', async () => {
  throw 'llama-server 已結束（exit -1073741515）。llama-server 輸出（末段）：（無）。' +
    '若提示缺 MSVCP140.dll / VCRUNTIME140.dll，請安裝 Microsoft Visual C++ 2015-2022 x64 Redistributable 後再試。';
});
ipcMain.handle('model-download', async (_e, o) => {
  setTimeout(() => {
    if (win) win.webContents.send('model-download-progress', {
      id: o.id, received: 600000000, total: 1000000000, percent: 60,
      speedBps: 20000000, resumedFrom: 400000000 });
  }, 250);
  await sleep(1100);
  return { path: 'C:\\models\\org__rec\\rec-model.gguf', size: 1000000000, resumedFrom: 400000000 };
});

app.whenReady().then(async () => {
  win = new BrowserWindow({ width: 1600, height: 972, show: true,
    webPreferences: { preload: path.join(ROOT, 'src/preload.js'), contextIsolation: true } });
  const errors = [];
  win.webContents.on('console-message', (_e, level, msg) => { if (level >= 3) errors.push(msg); });
  await win.loadFile(path.join(ROOT, 'src/renderer/index.html'));
  await sleep(1500);
  const js = s => win.webContents.executeJavaScript(s);
  const hrefBefore = await js('location.href');

  /* ---------- (c) 狀態卡 + 清單徽章 ---------- */
  await js('window.ModelManagerUI.openPanel();0');
  await sleep(1200);
  const card = await js(`(()=>{const c=document.getElementById('mm-status');
    return {current:document.getElementById('mm-current-model').textContent, all:c.textContent,
      badge:document.getElementById('mm-current-badge').textContent,
      text:c.innerText}})()`);
  ok(card.current === 'model-a.gguf' && card.badge === '使用中',
    '狀態卡目前模型+使用中徽章 ' + JSON.stringify(card.current) + '/' + card.badge);
  ok(card.text.includes('已下載模型：2 個') && card.text.includes('1 個未完成，可續傳'),
    '狀態卡已下載/未完成數量');
  ok(card.all.includes('llama-server（llama.cpp）') && card.text.includes('CPU 執行') &&
     card.all.includes('http://localhost:8080/v1') &&
     card.text.includes('CPU＋GPU 已就緒') &&
     !card.text.includes('llama-server.exe'),
    '狀態卡第一屏簡潔（裝置/內建引擎），引擎/端點/路徑收詳細資訊');
  ok(card.text.includes('下載進度：目前沒有下載進行中'),
    '狀態卡下載進度欄位（閒置）');
  ok(card.text.includes('檔案不齊全') && card.text.includes('ggml.dll'),
    '狀態卡缺檔警告列出缺哪個 DLL');
  ok(card.all.includes('llama.cpp 存放位置與下載偵測') &&
     card.all.includes('C:\\app\\llama.cpp\\llama-server.exe') &&
     card.all.includes('內建版（CPU＋GPU）：已偵測到') &&
     card.all.includes('GPU 版（Vulkan）：已內建（可使用）'),
    '詳細資訊 llama.cpp 路徑+內建 CPU/GPU 偵測狀態明確');
  const openBtns = await js(`document.querySelectorAll('#mm-llama-paths [data-open-folder]').length`);
  ok(openBtns >= 1, '狀態卡有開啟資料夾按鈕（' + openBtns + '）');
  await js(`document.querySelector('#mm-llama-paths [data-open-folder]').click()`);
  await sleep(400);
  ok(openFolderCalls.length === 1 &&
     openFolderCalls[0] === 'C:\\app\\llama.cpp\\llama-server.exe',
    '點擊開啟資料夾呼叫 openFolder bridge 且路徑精確：' + JSON.stringify(openFolderCalls));
  const local = await js(`document.getElementById('mm-local').innerText`);
  ok(local.includes('使用中') && local.includes('運行中・埠 8080') &&
     local.includes('已下載') && local.includes('未完成・可續傳'),
    '清單徽章 使用中/已下載/未完成・可續傳');

  /* ---------- (b) 啟動失敗真因 + VC++ 連結 ---------- */
  await js(`document.querySelectorAll('[data-start]')[0].click()`); /* model-b */
  await sleep(1200);
  const failUi = await js(`(()=>{const help=document.getElementById('mm-vc-help');
    const link=document.getElementById('mm-vc-link');
    const r=link.getBoundingClientRect();
    return {msg:document.getElementById('mm-msg').textContent,
      helpHidden:help.hidden, helpDisplay:getComputedStyle(help).display,
      href:link.getAttribute('href'), linkText:link.textContent,
      linkVisible:r.width>0 && r.height>0,
      current:document.getElementById('mm-current-model').textContent,
      badge:document.getElementById('mm-current-badge').textContent}})()`);
  ok(failUi.msg.includes('-1073741515') && failUi.msg.includes('0xC0000135') &&
     !failUi.msg.includes('undefined'),
    '啟動失敗顯示 exit code 真因、無 undefined：' + failUi.msg.slice(0, 90));
  ok(failUi.msg.includes(VC_URL) && failUi.msg.includes('重啟本程式'),
    '啟動失敗訊息含官方連結與重啟指示');
  ok(!failUi.helpHidden && failUi.helpDisplay !== 'none' && failUi.linkVisible,
    'VC++ 說明區 visible');
  ok(failUi.href === VC_URL && failUi.linkText.includes('VC++'),
    'VC++ 連結 href 精確：' + failUi.href);
  ok(failUi.current === 'model-a.gguf' && failUi.badge === '使用中',
    '啟動失敗後狀態卡仍顯示原使用中模型');
  await js(`document.getElementById('mm-vc-link').click()`);
  await sleep(500);
  ok(openExternalCalls.length === 1 && openExternalCalls[0] === VC_URL,
    '點擊 VC++ 連結呼叫 openExternal bridge 1 次且 URL 精確：' +
    JSON.stringify(openExternalCalls));
  ok(await js('location.href') === hrefBefore, '點擊連結未造成 WebView 內導航');
  const errBox = await js(`(()=>{const b=document.getElementById('mm-error-box');
    return {hidden:b.hidden,
      detail:document.getElementById('mm-error-detail').textContent}})()`);
  ok(!errBox.hidden && errBox.detail.includes('-1073741515') &&
     errBox.detail.includes('model-b.gguf') && !errBox.detail.includes('undefined'),
    '錯誤詳情區 visible 且含 exit code/模型');
  await js(`document.getElementById('mm-copy-error').click()`);
  await sleep(400);
  ok(clipText && clipText.includes('錯誤詳情') && clipText.includes('-1073741515'),
    '一鍵複製錯誤詳情到剪貼簿');

  /* ---------- (c) 下載進度欄位 ---------- */
  await js(`document.querySelector('[data-rec]').click()`);
  await sleep(700);
  await js(`document.getElementById('modal-ok').click()`);
  await sleep(700);
  const prog = await js(`(()=>{const w=document.getElementById('mm-progress-wrap');
    return {hidden:w.hidden,
      file:document.getElementById('mm-progress-file').textContent,
      size:document.getElementById('mm-progress-size').textContent,
      speed:document.getElementById('mm-progress-speed').textContent,
      resume:document.getElementById('mm-progress-resume').textContent,
      percent:document.getElementById('mm-progress-percent').textContent,
      statusDl:document.getElementById('mm-status-download').textContent}})()`);
  ok(!prog.hidden && prog.file === 'rec-model.gguf', '進度卡 visible + 檔案欄位');
  ok(prog.size.includes('/') && /MB|GB/.test(prog.size), '進度大小欄位：' + prog.size);
  ok(prog.speed.includes('/s'), '進度速度欄位：' + prog.speed);
  ok(prog.resume.includes('續傳自'), '進度續傳提示：' + prog.resume);
  ok(prog.percent.includes('60'), '進度百分比欄位：' + prog.percent);
  ok(prog.statusDl.includes('rec-model.gguf') && prog.statusDl.includes('60'),
    '狀態卡同步下載進度：' + prog.statusDl.slice(0, 80));
  await sleep(1200);
  const doneMsg = await js(`document.getElementById('mm-msg').textContent`);
  ok(doneMsg.includes('下載完成') && doneMsg.includes('續傳自'),
    '下載完成訊息含續傳資訊：' + doneMsg.slice(0, 80));

  /* ---------- v10 AI 面板：目前模型卡 + VC++ 連結 ---------- */
  await js(`document.getElementById('mm-close').click(); window.V10UI.openAiPane();0`);
  await sleep(1000);
  const aiCard = await js(`({current:document.getElementById('ai-current-model').textContent,
    badge:document.getElementById('ai-current-badge').textContent})`);
  ok(aiCard.current === 'model-a.gguf' && aiCard.badge === '使用中',
    'AI 面板目前模型卡 ' + JSON.stringify(aiCard));
  await js(`(()=>{const s=document.getElementById('ai-llama-model');
    s.value='1'; s.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  const rel = await js(`document.getElementById('ai-llama-relation').textContent`);
  ok(rel.includes('已選待啟動') && rel.includes('model-b.gguf'),
    'AI 面板選模型即時顯示待啟動關係');
  await js(`document.getElementById('ai-llama-start').click()`);
  await sleep(1000);
  const aiFail = await js(`(()=>{const help=document.getElementById('ai-vc-help');
    const link=document.getElementById('ai-vc-link');
    const r=link.getBoundingClientRect();
    return {status:document.getElementById('ai-llama-status').textContent,
      helpHidden:help.hidden, href:link.getAttribute('href'),
      linkVisible:r.width>0 && r.height>0}})()`);
  ok(aiFail.status.includes('-1073741515') && !aiFail.status.includes('undefined'),
    'AI 面板啟動失敗顯示真因、無 undefined：' + aiFail.status.slice(0, 90));
  ok(!aiFail.helpHidden && aiFail.linkVisible && aiFail.href === VC_URL,
    'AI 面板 VC++ 連結 visible 且 href 精確');
  await js(`document.getElementById('ai-vc-link').click()`);
  await sleep(500);
  ok(openExternalCalls.length === 2 && openExternalCalls[1] === VC_URL,
    'AI 面板 VC++ 連結點擊呼叫 openExternal bridge（累計 2 次）');
  ok(await js('location.href') === hrefBefore, 'AI 面板連結未造成 WebView 內導航');
  clipText = null;
  await js(`document.getElementById('ai-copy-error').click()`);
  await sleep(400);
  ok(clipText && clipText.includes('llama.cpp 啟動失敗') &&
     clipText.includes('-1073741515'),
    'AI 面板一鍵複製錯誤詳情到剪貼簿');

  const verdict = await js(`(()=>{const T=window.ModelManagerUI._test;
    const big={label:'7B',sizeBytesApprox:4.7e9,ramGb:16};
    const small={label:'1.5B',sizeBytesApprox:1e9,ramGb:4};
    const strong=T.modelVerdict(big,{ramTotalBytes:32e9,cpuCores:16,diskFreeBytes:200e9},
      [{name:'RTX',vramBytes:12e9}]);
    const weak=T.modelVerdict(big,{ramTotalBytes:4e9,cpuCores:2,diskFreeBytes:2e9},[]);
    const weakSmall=T.modelVerdict(small,{ramTotalBytes:8e9,cpuCores:4,diskFreeBytes:50e9},[]);
    return {strong,weak,weakSmall,
      summary:T.specsSummary({ramTotalBytes:16e9,cpuCores:8,diskFreeBytes:50e9},
        [{name:'RTX 4060',vramBytes:8e9}])}})()`);
  ok(verdict.strong.level === 'ok' && verdict.strong.reasons.some(r => r.includes('顯存')),
    '規格強：7B 可以跑+顯存理由 ' + JSON.stringify(verdict.strong));
  ok(verdict.weak.level === 'no' && verdict.weak.warnings.length >= 3,
    '規格弱：7B 不建議+多重警告 ' + JSON.stringify(verdict.weak));
  ok(['perfect','good'].includes(verdict.strong.fitLevel) && verdict.strong.runMode === 'gpu' &&
    verdict.strong.compositeScore >= 70 && verdict.strong.estTpsLow < verdict.strong.estTpsHigh &&
    verdict.strong.suggestedContext >= 8192,
    'llmfit 式四軸評分：強機契合/模式/綜合分/速度區間/上下文 ' + JSON.stringify(verdict.strong));
  ok(verdict.weak.fitLevel === 'too-tight' && verdict.weak.compositeScore < verdict.strong.compositeScore,
    'llmfit 式四軸評分：弱機太緊且綜合分較低 ' + JSON.stringify(verdict.weak));
  const searchVerdict = await js(`(()=>{const T=window.ModelManagerUI._test;
    const sys={ramTotalBytes:64e9,cpuCores:20,diskFreeBytes:500e9};
    const gpu=[{name:'RTX 5070 Ti',vramBytes:16e9}];
    const repo='x/Qwen3-8B-GGUF';
    return {q2:T.fileVerdict(repo,{name:'Qwen3-8B-Q2_K.gguf',size:2.8e9},sys,gpu),
      q4:T.fileVerdict(repo,{name:'Qwen3-8B-Q4_K_M.gguf',size:4.9e9},sys,gpu),
      bf16:T.fileVerdict(repo,{name:'Qwen3-8B-BF16.gguf',size:16e9},sys,gpu),
      moe:T.parseParamsB('x/Qwen3.6-35B-A3B-GGUF'),
      factorQ2:T.quantQualityFactor('m-Q2_K.gguf'),
      factorQ4:T.quantQualityFactor('m-Q4_K_M.gguf'),
      factorBf16:T.quantQualityFactor('m-BF16.gguf'),
      chips:T.verdictChipsHtml(T.fileVerdict(repo,{name:'Qwen3-8B-Q4_K_M.gguf',size:4.9e9},sys,gpu))}})()`);
  ok(searchVerdict.q4.compositeScore > searchVerdict.q2.compositeScore &&
    searchVerdict.q4.compositeScore >= searchVerdict.bf16.compositeScore &&
    searchVerdict.factorQ2 < searchVerdict.factorQ4 &&
    searchVerdict.factorQ4 < searchVerdict.factorBf16 &&
    searchVerdict.moe.paramsB === 35 && searchVerdict.moe.activeParamsB === 3 &&
    searchVerdict.chips.includes('綜合分') && !searchVerdict.chips.includes('估算'),
    '評分看量化版本：同 repo 內 Q4 平衡最高分、Q2 不因檔案小勝出、MoE 參數解析 ' + JSON.stringify(searchVerdict));
  ok(verdict.summary.includes('記憶體') && verdict.summary.includes('顯存') &&
    verdict.summary.includes('CPU') && verdict.summary.includes('磁碟'),
    '規格摘要含 RAM/GPU/CPU/磁碟：' + verdict.summary);
  const sync1 = await js(`(()=>{window.dispatchEvent(new CustomEvent(
      'model-inference-changed',{detail:{running:true,kind:'llama',model:'model-b.gguf',port:8080}}));
    return {current:document.querySelector('#ai-current-model').textContent,
      badge:document.querySelector('#ai-current-badge').textContent,
      status:document.querySelector('#ai-llama-status').textContent}})()`);
  ok(sync1.current === 'model-b.gguf' && sync1.badge === '使用中' &&
    sync1.status.includes('model-b.gguf'),
    '單一來源：模型管理啟動同步 AI 面板 ' + JSON.stringify(sync1));
  const sync2 = await js(`(()=>{window.dispatchEvent(new CustomEvent(
      'model-inference-changed',{detail:{running:false}}));
    return {current:document.querySelector('#ai-current-model').textContent,
      badge:document.querySelector('#ai-current-badge').textContent}})()`);
  ok(sync2.current.includes('尚未啟動') && sync2.badge === '未啟動',
    '單一來源：停止同步 AI 面板 ' + JSON.stringify(sync2));
  ok(errors.length === 0, 'console error 0' + (errors[0] ? ' ' + errors[0] : ''));
  console.log(`\nui-model-status-test: ${pass} pass, ${fail} fail`);
  app.exit(fail ? 1 : 0);
});
