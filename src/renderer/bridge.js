/* 繁中 PDF 編輯器 v10：執行環境 bridge。
   同一份 renderer 介面跑在兩種殼層：
     Electron（fallback 版）：window.api 由 preload.js 提供，本檔不介入。
     Tauri（Rust 後端）：偵測 window.__TAURI__，把 window.api 介面
       對映到 Tauri invoke / dialog / opener plugin，介面操作方式不變。
   Tauri 尚無等效實作的 Electron 主程序功能（OCR worker、加密/簽章
   Node 函式庫、Office 轉檔、掃描器、資料夾監看、網頁轉 PDF 等）
   在此明確回中文錯誤，不假裝可用；清單見 ENGINE.md。 */
(function () {
  'use strict';
  var isTauri = typeof window !== 'undefined' && !!window.__TAURI__;
  window.__APP_RUNTIME__ = isTauri ? 'tauri' : 'electron';
  if (!isTauri || window.api) return;

  var invoke = window.__TAURI__.core.invoke;
  var Channel = window.__TAURI__.core.Channel;

  function bytesToBase64(bytes) {
    var u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
    var s = '';
    var CHUNK = 0x8000;
    for (var i = 0; i < u8.length; i += CHUNK)
      s += String.fromCharCode.apply(null, u8.subarray(i, i + CHUNK));
    return btoa(s);
  }
  function base64ToBytes(b64) {
    var bin = atob(b64 || '');
    var u8 = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return u8;
  }
  function fileResult(r) {
    return r ? { name: r.name, path: r.path, bytes: base64ToBytes(r.base64) } : null;
  }
  async function dialogOpen(options) {
    return invoke('plugin:dialog|open', { options: options });
  }
  async function dialogSave(options) {
    return invoke('plugin:dialog|save', { options: options });
  }
  function gap(name) {
    return function () {
      var msg = 'Tauri 版尚未支援「' + name + '」。替代路徑：請用 Electron 版執行此功能，' +
        '或到 GitHub Issues 認領移植（清單見 ENGINE.md）。';
      document.dispatchEvent(new CustomEvent('tauri-gap', { detail: { name: name, message: msg } }));
      return Promise.reject(new Error(msg));
    };
  }
  async function readAsset(name) {
    try {
      var res = await fetch('assets/' + name);
      if (res.ok) return new Uint8Array(await res.arrayBuffer());
    } catch (e) { /* 改走 Rust 資源讀取 */ }
    var r = await invoke('read_asset_base64', { name: name });
    return base64ToBytes(r.base64);
  }

  window.api = {
    rustEngine: function (req) { return invoke('rust_engine', { req: req }); },
    llmChat: function (req) {
      var onDelta = new Channel();
      onDelta.onmessage = function (delta) {
        if (window.__llmDeltaHandler) window.__llmDeltaHandler({ id: req.id, delta: delta });
      };
      return invoke('llm_chat', {
        config: req.config, messages: req.messages, onDelta: onDelta
      });
    },
    llmTest: function (config) { return invoke('llm_test', { config: config }); },
    onLlmDelta: function (cb) { window.__llmDeltaHandler = cb; },

    /* v11 本機模型管理：Rust commands（core-lib models 模組），
       下載/pull 進度經 Channel 回前端，介面與 Electron 版相同。 */
    hfSearch: function (opts) { return invoke('hf_search', { opts: opts || {} }); },
    hfFiles: function (opts) { return invoke('hf_files', { opts: opts || {} }); },
    modelDownload: function (opts) {
      var onProgress = new Channel();
      onProgress.onmessage = function (p) {
        if (window.__modelProgressHandler) window.__modelProgressHandler(p);
      };
      return invoke('model_download', { opts: opts || {}, onProgress: onProgress });
    },
    modelCancel: function (id) { return invoke('model_cancel', { id: id }); },
    modelList: function (opts) { return invoke('model_list', { opts: opts || {} }); },
    modelStart: function (opts) {
      var onProgress = new Channel();
      onProgress.onmessage = function (p) {
        if (window.__modelProgressHandler) window.__modelProgressHandler(p);
      };
      return invoke('model_start', { opts: opts || {}, onProgress: onProgress });
    },
    modelStop: function () { return invoke('model_stop'); },
    modelStatus: function (opts) { return invoke('model_status', { opts: opts || {} }); },
    onModelDownloadProgress: function (cb) { window.__modelProgressHandler = cb; },

    openPdf: async function (multi) {
      var picked = await dialogOpen({
        title: '開啟 PDF', multiple: !!multi,
        filters: [{ name: 'PDF 檔案', extensions: ['pdf'] }]
      });
      if (!picked) return [];
      var paths = Array.isArray(picked) ? picked : [picked];
      var out = [];
      for (var i = 0; i < paths.length; i++)
        out.push(fileResult(await invoke('read_file_base64', { path: paths[i] })));
      return out;
    },
    openFiles: async function (opts) {
      opts = opts || {};
      var picked = await dialogOpen({
        title: opts.title || '開啟檔案', multiple: !!opts.multi,
        filters: opts.filters || [{ name: '所有檔案', extensions: ['*'] }]
      });
      if (!picked) return [];
      var paths = Array.isArray(picked) ? picked : [picked];
      var out = [];
      for (var i = 0; i < paths.length; i++)
        out.push(fileResult(await invoke('read_file_base64', { path: paths[i] })));
      return out;
    },
    readFilePath: async function (p) {
      try { return fileResult(await invoke('read_file_base64', { path: p })); }
      catch (e) { return null; }
    },
    openImage: async function () {
      var picked = await dialogOpen({
        title: '插入圖片', multiple: false,
        filters: [{ name: '圖片', extensions: ['png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp'] }]
      });
      if (!picked) return null;
      var path = Array.isArray(picked) ? picked[0] : picked;
      var r = await invoke('read_file_base64', { path: path });
      var ext = (path.split('.').pop() || '').toLowerCase();
      var mime = ext === 'jpg' ? 'image/jpeg' : 'image/' + ext;
      return { name: r.name, path: r.path,
        dataUrl: 'data:' + mime + ';base64,' + r.base64 };
    },
    savePdf: function (bytes, defaultName) { return saveAs(bytes, defaultName || '文件.pdf'); },
    saveFile: function (bytes, defaultName) { return saveAs(bytes, defaultName || '文件.bin'); },
    saveOverwrite: function (filePath, bytes, makeBackup) {
      return invoke('save_overwrite', {
        path: filePath, base64: bytesToBase64(bytes), makeBackup: makeBackup !== false
      });
    },
    chooseFolder: async function (title) {
      var picked = await dialogOpen({ title: title || '選擇資料夾', directory: true });
      return picked ? (Array.isArray(picked) ? picked[0] : picked) : null;
    },
    saveToFolder: async function (folder, files) {
      var saved = [];
      var sep = folder.indexOf('\\') >= 0 ? '\\' : '/';
      for (var i = 0; i < files.length; i++) {
        var safe = String(files[i].name).replace(/[\\/:*?"<>|]/g, '_');
        var p = folder.replace(/[\\/]+$/, '') + sep + safe;
        await invoke('write_file_base64', { path: p, base64: bytesToBase64(files[i].bytes) });
        saved.push(p);
      }
      return saved;
    },
    printPdf: function (bytes) {
      return invoke('print_pdf', { base64: bytesToBase64(bytes) });
    },
    readFont: function () { return readAsset('NotoSansTC-Regular.otf'); },
    readIcc: function () { return readAsset('sRGB.icc'); },
    openExternal: function (url) {
      return invoke('plugin:opener|open_url', { url: url, with: null });
    },
    emailDocument: function (opts) {
      return invoke('email_document', {
        name: opts.name, base64: bytesToBase64(opts.bytes), mailto: opts.mailto || null
      });
    },
    clipboardText: async function (text) {
      await navigator.clipboard.writeText(String(text || ''));
      return true;
    },
    clipboardImage: async function (dataUrl) {
      var blob = await (await fetch(dataUrl)).blob();
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      return true;
    },
    clipboardRead: async function () {
      var text = '';
      try { text = await navigator.clipboard.readText(); } catch (e) { /* 權限不足 */ }
      return { hasImage: false, imageDataUrl: null, text: text || '' };
    },
    storeGet: function () { return invoke('store_get'); },
    storeSet: function (data) { return invoke('store_set', { data: data }); },
    checkUpdate: function (url) { return invoke('http_get_json', { url: url }); },
    tsaRequest: async function (url, hashHex) {
      var r = await invoke('tsa_request', { url: url, hashHex: hashHex });
      return { status: r.status, granted: r.granted, genTime: r.genTime,
        tokenBytes: r.tokenBase64 ? base64ToBytes(r.tokenBase64) : null };
    },
    pendingOpen: async function () {
      var r = await invoke('pending_open');
      if (!r) return null;
      return { name: r.name, path: r.path, bytes: base64ToBytes(r.base64), page: r.page };
    },
    appVersion: function () { return invoke('app_version'); },
    openAppFolder: function () { return invoke('open_app_folder'); },

    /* 尚無 Tauri 等效實作（誠實標記，見 ENGINE.md 缺口清單） */
    urlToPdf: gap('網頁轉 PDF'),
    htmlToPdf: gap('HTML 轉 PDF'),
    ocrStart: gap('OCR'),
    ocrRecognize: gap('OCR'),
    ocrCancel: function () { return Promise.resolve(true); },
    onOcrProgress: function () { /* 無 OCR worker，不註冊 */ },
    encryptPdf: gap('PDF 加密'),
    signPdf: gap('數位簽章'),
    officeToPdf: gap('Office 轉 PDF'),
    scannerList: gap('掃描器'),
    scannerScan: gap('掃描器'),
    verifySignatures: gap('簽章驗證'),
    watchFolderStart: gap('監看資料夾'),
    watchFolderStop: function () { return Promise.resolve(true); },
    onWatchConverted: function () { /* 無監看，不註冊 */ }
  };

  async function saveAs(bytes, defaultName) {
    var ext = (String(defaultName).split('.').pop() || 'bin').toLowerCase();
    var picked = await dialogSave({
      title: '另存新檔', defaultPath: defaultName,
      filters: [{ name: ext.toUpperCase() + ' 檔案', extensions: [ext] },
        { name: '所有檔案', extensions: ['*'] }]
    });
    if (!picked) return null;
    await invoke('write_file_base64', { path: picked, base64: bytesToBase64(bytes) });
    return picked;
  }
})();
