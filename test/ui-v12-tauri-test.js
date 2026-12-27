/* v12 Tauri 模擬 bridge 環境 UI 測試（Electron 載入 dist-tauri 前端，
   以 preload 注入 window.__TAURI__ mock invoke）：
   1. 直接呼叫原缺口功能：Office 內建轉 PDF、網頁/HTML 轉 PDF、加密、
      簽章+驗證、TSA、掃描器指引、剪貼簿圖片、監看資料夾、OCR WASM。
   2. 全 ribbon 按鈕掃描：斷言零「尚未支援」彈窗、零 tauri-gap 事件。
   用法：xvfb-run -a npx electron --no-sandbox test/ui-v12-tauri-test.js */
'use strict';
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
app.commandLine.appendSwitch('no-sandbox');
app.disableHardwareAcceleration();

/* 先組裝 Tauri 前端，確保測的是目前 bridge.js */
const prep = spawnSync('node', ['scripts/prepare-tauri-frontend.js'],
  { cwd: ROOT, encoding: 'utf8' });
if (prep.status !== 0) {
  console.error('prepare-tauri-frontend 失敗', prep.stderr);
  process.exit(1);
}

let store = {};
let watchEntries = [];
const writes = [];
const fixturePdfPath = '/tmp/v12-fixture.pdf';
const pngFixture = fs.readFileSync(path.join(ROOT, 'test/fixtures/ocr-chinese.png'));

function b64(buf) { return Buffer.from(buf).toString('base64'); }
function fileJson(p, bytes) {
  return { name: path.basename(p), path: p, base64: b64(bytes) };
}

const builtinBlocks = [
  { kind: 'h1', text: '測試標題' },
  { kind: 'p', text: '這是內建轉換的段落，繁體中文排版測試。' },
  { kind: 'li', text: '清單項目一' },
  { kind: 'table', rows: [['甲', '乙'], ['1', '2']] },
  { kind: 'image', imageType: 'png', imageBase64: b64(pngFixture) }
];

ipcMain.handle('mock-invoke', async (_e, cmd, args) => {
  args = args || {};
  switch (cmd) {
    case 'plugin:dialog|open':
      return args.options && args.options.directory ? '/tmp/v12-watch' : null;
    case 'plugin:dialog|save':
      return '/tmp/v12-out.pdf';
    case 'plugin:opener|open_url':
    case 'plugin:opener|open_path':
      return true;
    case 'store_get': return store;
    case 'store_set': store = Object.assign({}, store, args.data); return store;
    case 'read_file_base64': {
      if (String(args.path).endsWith('.png'))
        return fileJson(args.path, pngFixture);
      return fileJson(args.path, fs.readFileSync(fixturePdfPath));
    }
    case 'write_file_base64':
      writes.push({ path: args.path, size: Buffer.from(args.base64, 'base64').length });
      return args.path;
    case 'read_asset_base64':
      return fileJson(args.name,
        fs.readFileSync(path.join(ROOT, 'assets', args.name)));
    case 'pending_open': return null;
    case 'app_version': return '12.0.0-test';
    case 'rust_engine': return null;
    case 'llm_chat': return { text: 'mock', backend: 'mock' };
    case 'llm_test': return { ok: true, reply: 'ok', backend: 'mock' };
    case 'hf_search': return { results: [] };
    case 'hf_files': return { files: [] };
    case 'model_list': return { dir: '/tmp/models', models: [], recommended: [] };
    case 'model_status':
      return { dir: '/tmp/models', llamaServer: null, ollama: { running: false }, inference: null };
    case 'model_cancel': return true;
    case 'model_stop': return { stopped: true };
    case 'http_get_json': return {};
    case 'print_pdf': return '/tmp/v12-print.pdf';
    case 'email_document': return '/tmp/v12-mail.pdf';
    case 'open_app_folder': return ROOT;
    case 'save_overwrite': return { path: args.path, backup: null };
    case 'office_to_pdf':
      return {
        engine: 'builtin', blocks: builtinBlocks,
        title: String(args.name || '文件').replace(/\.[^.]+$/, ''),
        note: '內建轉換：版面為近似排版（測試）'
      };
    case 'web_to_pdf':
      return {
        engine: 'builtin',
        blocks: [{ kind: 'h1', text: '網頁標題' }, { kind: 'p', text: '網頁內文' }],
        title: '網頁', note: '內建轉換：CSS 版面未還原（測試）'
      };
    case 'ocr_status':
      return { cli: false, path: null, langs: [], hasChiTra: false, hasEng: false };
    case 'ocr_recognize_cli':
      throw new Error('mock 不提供 CLI');
    case 'verify_signatures': {
      const bytes = Buffer.from(args.base64, 'base64');
      return require(path.join(ROOT, 'src/protect3.js')).verifySignatures(bytes);
    }
    case 'tsa_request':
      return {
        status: 0, granted: true, genTime: '2026-12-23T00:00:00.000Z',
        tokenBase64: b64(Buffer.from([0x30, 0x03, 0x02, 0x01, 0x05]))
      };
    case 'scanner_list':
      throw new Error('找不到掃描器。請確認掃描器已開機並連接。替代流程：先掃成圖片，再用「從圖片建立 PDF」或「監看資料夾」轉入。');
    case 'scanner_scan':
      return { name: 'scan.png', base64: b64(pngFixture) };
    case 'list_dir':
      return watchEntries;
    default:
      throw new Error('mock 未實作 command: ' + cmd);
  }
});

const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log('ok -', name); }
  else { fail++; console.log('FAIL -', name, detail || ''); }
}

app.whenReady().then(async () => {
  /* fixture PDF */
  const { PDFDocument } = require('@cantoo/pdf-lib');
  const doc = await PDFDocument.create();
  doc.addPage([595, 842]);
  fs.writeFileSync(fixturePdfPath, await doc.save());

  const preloadPath = '/tmp/v12-tauri-mock-preload.js';
  fs.writeFileSync(preloadPath, `
    const { ipcRenderer } = require('electron');
    window.__TAURI__ = {
      core: {
        invoke: (cmd, args) => ipcRenderer.invoke('mock-invoke', cmd, args || {}),
        Channel: class { constructor() { this.onmessage = null; } }
      }
    };
    window.__gapEvents = [];
    document.addEventListener('tauri-gap', (e) => {
      window.__gapEvents.push(e.detail && e.detail.message);
    });
  `);

  const win = new BrowserWindow({
    width: 1600, height: 950, show: true,
    webPreferences: {
      preload: preloadPath, contextIsolation: false, nodeIntegration: false
    }
  });
  const errs = [];
  win.webContents.on('console-message', (_e, lv, m) => { if (lv >= 3) errs.push(m); });
  await win.loadFile(path.join(ROOT, 'dist-tauri/index.html'));
  const wc = win.webContents;
  const js = s => wc.executeJavaScript(s);
  await sleep(1800);

  check('runtime 為 tauri', await js(`window.__APP_RUNTIME__ === 'tauri'`));
  check('window.api 存在', await js(`!!window.api && typeof window.api.officeToPdf === 'function'`));

  /* 開啟 fixture 文件 */
  const fixtureB64 = b64(fs.readFileSync(fixturePdfPath));
  await js(`(async () => {
    const bytes = Uint8Array.from(atob('${fixtureB64}'), c => c.charCodeAt(0));
    await window.AppBridge.openDocument('v12-fixture.pdf', bytes, '${fixturePdfPath}', false);
  })()`);
  await sleep(800);

  /* 1. 直接呼叫原缺口功能 */
  const office = await js(`(async () => {
    const r = await window.api.officeToPdf('測試.docx', new Uint8Array([1,2,3]));
    return { head: String.fromCharCode(...r.bytes.slice(0,5)), size: r.bytes.length,
      engine: r.engine, note: r.note, title: r.title };
  })()`);
  check('Office 內建轉 PDF 完成', office.head === '%PDF-' && office.size > 1000,
    JSON.stringify(office));
  check('Office 轉換附品質說明', /內建/.test(office.note || ''));

  const web = await js(`(async () => {
    const a = await window.api.urlToPdf('https://example.com');
    const b = await window.api.htmlToPdf('<h1>hi</h1>');
    const head = x => String.fromCharCode(...x.slice(0,5));
    return { a: head(a), b: head(b) };
  })()`);
  check('網頁/HTML 轉 PDF 完成', web.a === '%PDF-' && web.b === '%PDF-', JSON.stringify(web));

  const enc = await js(`(async () => {
    const bytes = Uint8Array.from(atob('${fixtureB64}'), c => c.charCodeAt(0));
    const out = await window.api.encryptPdf(bytes, {
      userPassword: '1234', ownerPassword: '5678',
      permissions: { print: true, modify: false, copy: false, annotate: true } });
    let s = '';
    for (let i = 0; i < out.length; i += 0x8000)
      s += String.fromCharCode.apply(null, out.subarray(i, i + 0x8000));
    return { head: s.slice(0,5), encrypted: s.includes('/Encrypt') };
  })()`);
  check('PDF 加密完成', enc.head === '%PDF-' && enc.encrypted, JSON.stringify(enc));

  const sign = await js(`(async () => {
    const bytes = Uint8Array.from(atob('${fixtureB64}'), c => c.charCodeAt(0));
    const signed = await window.api.signPdf(bytes,
      { name: '測試簽署人', reason: '核准文件', location: '台灣' });
    const v = await window.api.verifySignatures(signed);
    return { size: signed.length, verdict: v && v.signatures && v.signatures[0] && v.signatures[0].verdict,
      signer: v && v.signatures && v.signatures[0] && v.signatures[0].signerName };
  })()`);
  check('數位簽章 + 驗證 valid', sign.verdict === 'valid', JSON.stringify(sign));

  const tsa = await js(`(async () => {
    const r = await window.api.tsaRequest('https://example.com/tsr', '${'ab'.repeat(32)}');
    return { granted: r.granted, token: r.tokenBytes && r.tokenBytes.length };
  })()`);
  check('TSA 請求完成', tsa.granted === true && tsa.token > 0, JSON.stringify(tsa));

  const scanner = await js(`(async () => {
    try { await window.api.scannerList(); return { error: '' }; }
    catch (e) { return { error: e.message }; }
  })()`);
  check('掃描器無裝置給替代流程指引', /替代流程/.test(scanner.error), scanner.error);
  const scan = await js(`(async () => {
    const r = await window.api.scannerScan({ deviceId: 'x', dpi: 300 });
    return { name: r.name, size: r.bytes.length };
  })()`);
  check('掃描取得圖片', scan.size > 1000, JSON.stringify(scan));

  const clip = await js(`(async () => {
    const png = Uint8Array.from(atob('${b64(pngFixture)}'), c => c.charCodeAt(0));
    const blob = new Blob([png], { type: 'image/png' });
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      read: async () => [{ types: ['image/png', 'text/plain'],
        getType: async (t) => t === 'image/png' ? blob : new Blob(['剪貼文字'], { type: 'text/plain' }) }],
      readText: async () => '剪貼文字'
    }});
    const r = await window.api.clipboardRead();
    return { hasImage: r.hasImage, prefix: (r.imageDataUrl || '').slice(0, 15), text: r.text };
  })()`);
  check('剪貼簿圖片讀取', clip.hasImage && clip.prefix.startsWith('data:image/png'),
    JSON.stringify(clip));

  /* 監看資料夾：放入新檔後自動轉換 */
  watchEntries = [];
  await js(`window.__watchEvents = [];
    window.api.onWatchConverted(p => window.__watchEvents.push(p));
    window.api.watchFolderStart('/tmp/v12-watch')`);
  await sleep(300);
  watchEntries = [{
    name: '新文件.docx', path: '/tmp/v12-watch/新文件.docx',
    isDir: false, size: 1234, mtimeMs: Date.now()
  }];
  let watchOk = false;
  for (let i = 0; i < 12 && !watchOk; i++) {
    await sleep(1000);
    watchOk = writes.some(w => w.path.includes('已轉換') && w.path.endsWith('.pdf'));
  }
  const watchEvents = await js(`window.__watchEvents`);
  check('監看資料夾自動轉 PDF', watchOk, JSON.stringify({ writes, watchEvents }));
  await js(`window.api.watchFolderStop()`);

  /* OCR 內建 WASM（mock 無 CLI） */
  try {
    const ocr = await js(`(async () => {
      await window.api.ocrStart();
      const r = await window.api.ocrRecognize(
        'data:image/png;base64,${b64(pngFixture)}');
      return { text: (r.text || '').slice(0, 60), words: (r.words || []).length,
        engine: r.engine };
    })()`);
    check('OCR WASM 辨識完成', ocr.words > 0 && ocr.text.trim().length > 0,
      JSON.stringify(ocr));
    console.log('OCR 結果:', JSON.stringify(ocr));
  } catch (e) {
    check('OCR WASM 辨識完成', false, e.message);
  }
  await js(`window.api.ocrCancel()`).catch(() => {});

  /* 2. 全按鈕掃描：零尚未支援彈窗 */
  const tabs = await js(`[...document.querySelectorAll('.tab[data-tab]')]
    .filter(t => !t.hidden && t.dataset.tab !== 'file').map(t => t.dataset.tab)`);
  let total = 0;
  const gapModals = [];
  const modalTitles = {};
  for (const tab of tabs) {
    await js(`document.querySelector('.tab[data-tab="${tab}"]').click()`);
    await sleep(250);
    const count = await js(`[...document.querySelectorAll('.panel.active button')]
      .filter(b => b.offsetParent !== null).length`);
    for (let i = 0; i < count; i++) {
      await js(`(() => {
        const bs = [...document.querySelectorAll('.panel.active button')]
          .filter(x => x.offsetParent !== null);
        if (bs[${i}]) bs[${i}].click();
      })()`);
      total++;
      await sleep(200);
      const modal = await js(`({
        open: !document.querySelector('#modal-back').hidden,
        title: document.querySelector('#modal-title').textContent
      })`);
      if (modal.open) {
        modalTitles[modal.title] = (modalTitles[modal.title] || 0) + 1;
        if (modal.title.includes('尚未支援')) gapModals.push(tab + ':' + modal.title);
        await js(`(() => {
          const c = [...document.querySelectorAll('#modal-btns button')]
            .find(x => /取消|關閉|知道了/.test(x.textContent))
            || document.querySelector('#modal-btns button');
          if (c) c.click();
        })()`);
        await sleep(120);
      }
    }
  }
  const gapEvents = await js(`window.__gapEvents`);
  console.log('按鈕掃描總數:', total, '彈窗標題統計:', JSON.stringify(modalTitles));
  check('全按鈕掃描數量 >= 240', total >= 240, String(total));
  check('零「尚未支援」彈窗', gapModals.length === 0, gapModals.join(','));
  check('零 tauri-gap 事件', Array.isArray(gapEvents) && gapEvents.length === 0,
    JSON.stringify(gapEvents));
  if (errs.length) console.log('console errors (僅記錄):', errs.slice(0, 5));

  console.log(`\nui-v12-tauri-test: ${pass} passed, ${fail} failed`);
  app.exit(fail ? 1 : 0);
}).catch(e => {
  console.error('ui-v12-tauri-test 例外:', e);
  app.exit(1);
});
