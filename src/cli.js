/* 繁中 PDF 編輯器 - 命令列介面（Node CommonJS，不啟動 Electron）
   文法（簡化版，一次一個指令）：
     --open <file.pdf> [--page N]            開啟檔案（由主程式處理；runCli 僅提示）
     --merge <a.pdf> <b.pdf> [...] -o <out.pdf>
     [--watermark "文字"] [--pagenumbers] [--rotate 90] <in.pdf> [...] -o <out.pdf|資料夾>
     --macro <macro.json> <file.pdf> [...] -o <輸出資料夾>
     --convert <file.docx> -o <out.pdf|out.html>   轉換（PDF 需主程式；.html 可直接輸出）
     --help
   位置參數一律視為輸入檔案；-o / --output 指定輸出。
   浮水印/頁碼/旋轉可組合在同一個 transform 指令；輸入多檔時 -o 視為輸出資料夾。
   parseCliArgs 只做語法檢查（未知選項、缺值、數字格式、指令衝突）；
   語意檢查（檔案數、是否缺 -o）由 runCli 做，回傳碼 2。
   runCli 回傳：0 成功、2 用法錯誤（含巨集定義錯誤）、1 執行錯誤。 */
'use strict';

const fs = require('fs');
const path = require('path');
const PDFLib = require('@cantoo/pdf-lib');
const fontkit = require('@cantoo/fontkit');
const ExportCore = require('./export-core.js');

const HELP_TEXT = [
  '繁中 PDF 編輯器 命令列用法：',
  '  --open <file.pdf> [--page N]                  開啟檔案並跳到第 N 頁（由主程式處理）',
  '  --merge <a.pdf> <b.pdf> [...] -o <out.pdf>    合併多個 PDF',
  '  --watermark "文字" <in.pdf> -o <out.pdf>      加浮水印（可與 --pagenumbers / --rotate 組合）',
  '  --pagenumbers <in.pdf> -o <out.pdf>           加頁碼',
  '  --rotate 90 <in.pdf> -o <out.pdf>             旋轉頁面（90 / 180 / 270）',
  '  --macro <macro.json> <file.pdf> [...] -o <資料夾>   套用巨集到多個檔案',
  '  --convert <file.docx> -o <out.pdf>            Office 轉 PDF（需主程式；輸出 .html 則直接寫出）',
  '  --help                                        顯示這份說明',
  '浮水印/頁碼/旋轉輸入多個檔案時，-o 視為輸出資料夾，檔名維持原名。'
].join('\n');

/* ---------- 參數解析 ---------- */
function parseCliArgs(argv) {
  const result = {
    command: null, files: [], output: null, page: null,
    watermark: null, rotate: null, pagenumbers: false,
    macro: null, help: false, errors: []
  };
  const args = Array.isArray(argv) ? argv.map(String) : [];
  const setCommand = cmd => {
    if (result.command && result.command !== cmd) {
      result.errors.push('一次只能執行一個指令（已指定 --' + result.command + '，又出現 --' + cmd + '）');
    } else result.command = cmd;
  };

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    const nextValue = label => {
      if (i + 1 >= args.length || /^--/.test(args[i + 1])) {
        result.errors.push(label + ' 缺少參數值');
        return null;
      }
      return args[++i];
    };
    switch (arg) {
      case '--help': case '-h':
        result.help = true;
        if (!result.command) result.command = 'help';
        break;
      case '--open': {
        setCommand('open');
        const f = nextValue('--open');
        if (f) result.files.push(f);
        break;
      }
      case '--page': {
        const v = nextValue('--page');
        if (v != null) {
          const n = parseInt(v, 10);
          if (!Number.isFinite(n) || String(n) !== v.trim() || n < 1) {
            result.errors.push('--page 需要大於 0 的整數，收到：' + v);
          } else result.page = n;
        }
        break;
      }
      case '--merge':
        setCommand('merge');
        break;
      case '--watermark': {
        setCommand('transform');
        const v = nextValue('--watermark');
        if (v != null) result.watermark = v;
        break;
      }
      case '--pagenumbers':
        setCommand('transform');
        result.pagenumbers = true;
        break;
      case '--rotate': {
        setCommand('transform');
        const v = nextValue('--rotate');
        if (v != null) {
          const n = Number(v);
          if (!Number.isFinite(n) || n % 90 !== 0) {
            result.errors.push('--rotate 需要 90 的倍數（例如 90、180、270、-90），收到：' + v);
          } else result.rotate = ((n % 360) + 360) % 360;
        }
        break;
      }
      case '--macro': {
        setCommand('macro');
        const v = nextValue('--macro');
        if (v != null) result.macro = v;
        break;
      }
      case '--convert': {
        setCommand('convert');
        const f = nextValue('--convert');
        if (f) result.files.push(f);
        break;
      }
      case '-o': case '--output': {
        const v = nextValue(arg);
        if (v != null) result.output = v;
        break;
      }
      default:
        if (/^-/.test(arg) && arg !== '-') result.errors.push('未知選項：' + arg);
        else result.files.push(arg);
    }
  }
  if (!result.command && !result.help && !result.errors.length) {
    result.errors.push('未指定指令（可用 --merge、--watermark、--pagenumbers、--rotate、--macro、--convert、--open 或 --help）');
  }
  return result;
}

/* 語意檢查：回傳錯誤訊息陣列（空陣列代表可用） */
function validateUsage(parsed) {
  const errors = [];
  switch (parsed.command) {
    case 'help':
      break;
    case 'open':
      if (parsed.files.length !== 1) errors.push('--open 需要恰好一個檔案');
      break;
    case 'merge':
      if (parsed.files.length < 2) errors.push('--merge 需要至少兩個 PDF 檔案');
      if (!parsed.output) errors.push('--merge 需要以 -o 指定輸出檔案');
      break;
    case 'transform':
      if (!parsed.files.length) errors.push('需要至少一個輸入 PDF 檔案');
      if (!parsed.output) errors.push('需要以 -o 指定輸出檔案（多檔時為輸出資料夾）');
      if (parsed.watermark == null && !parsed.pagenumbers && !parsed.rotate) {
        errors.push('未指定任何處理動作（--watermark / --pagenumbers / --rotate）');
      }
      break;
    case 'macro':
      if (!parsed.macro) errors.push('--macro 需要巨集 JSON 檔案路徑');
      if (!parsed.files.length) errors.push('--macro 需要至少一個輸入 PDF 檔案');
      if (!parsed.output) errors.push('--macro 需要以 -o 指定輸出資料夾');
      break;
    case 'convert':
      if (parsed.files.length !== 1) errors.push('--convert 需要恰好一個輸入檔案');
      if (!parsed.output) errors.push('--convert 需要以 -o 指定輸出檔案');
      break;
    default:
      errors.push('未指定有效指令');
  }
  return errors;
}

/* ---------- 巨集 ---------- */
/* 巨集格式：{name, actions:[
     {type:'watermark', text, size?, opacity?, rotation?} |
     {type:'pagenumbers', prefix?, pad?} |
     {type:'rotate', angle} |
     {type:'optimize'} ]}
   回傳 {ok, errors, actions}，actions 為補上預設值後的正規化動作（只含有效者）。 */
function validateMacro(obj) {
  const errors = [];
  const actions = [];
  let macro = obj;
  if (typeof macro === 'string') {
    try { macro = JSON.parse(macro); }
    catch (e) { return { ok: false, errors: ['巨集不是有效的 JSON：' + e.message], actions }; }
  }
  if (!macro || typeof macro !== 'object' || Array.isArray(macro)) {
    return { ok: false, errors: ['巨集必須是 JSON 物件 {name, actions:[...]}'], actions };
  }
  if (macro.name != null && typeof macro.name !== 'string') errors.push('巨集 name 必須是字串');
  if (!Array.isArray(macro.actions) || !macro.actions.length) {
    errors.push('巨集 actions 必須是非空陣列');
    return { ok: false, errors, actions };
  }
  macro.actions.forEach((a, idx) => {
    const label = '第 ' + (idx + 1) + ' 個動作';
    if (!a || typeof a !== 'object') { errors.push(label + ' 不是物件'); return; }
    switch (a.type) {
      case 'watermark': {
        if (typeof a.text !== 'string' || a.text.trim() === '') {
          errors.push(label + '（watermark）需要非空的 text'); return;
        }
        const size = a.size == null ? 48 : Number(a.size);
        const opacity = a.opacity == null ? 0.18 : Number(a.opacity);
        const rotation = a.rotation == null ? 45 : Number(a.rotation);
        if (!Number.isFinite(size) || size <= 0 || size > 500) { errors.push(label + '（watermark）size 需介於 1–500'); return; }
        if (!Number.isFinite(opacity) || opacity < 0 || opacity > 1) { errors.push(label + '（watermark）opacity 需介於 0–1'); return; }
        if (!Number.isFinite(rotation)) { errors.push(label + '（watermark）rotation 需為數字'); return; }
        actions.push({ type: 'watermark', text: a.text, size, opacity, rotation });
        break;
      }
      case 'pagenumbers': {
        const prefix = a.prefix == null ? '' : a.prefix;
        const pad = a.pad == null ? 1 : Number(a.pad);
        if (typeof prefix !== 'string') { errors.push(label + '（pagenumbers）prefix 必須是字串'); return; }
        if (!Number.isInteger(pad) || pad < 1 || pad > 10) { errors.push(label + '（pagenumbers）pad 需為 1–10 的整數'); return; }
        actions.push({ type: 'pagenumbers', prefix, pad });
        break;
      }
      case 'rotate': {
        const angle = Number(a.angle);
        if (!Number.isFinite(angle) || angle % 90 !== 0 || ((angle % 360) + 360) % 360 === 0) {
          errors.push(label + '（rotate）angle 需為 90 / 180 / 270（或 -90 等 90 的非零倍數）'); return;
        }
        actions.push({ type: 'rotate', angle: ((angle % 360) + 360) % 360 });
        break;
      }
      case 'optimize':
        actions.push({ type: 'optimize' });
        break;
      default:
        errors.push(label + ' 的 type 不支援：' + String(a.type) +
          '（支援 watermark、pagenumbers、rotate、optimize）');
    }
  });
  return { ok: errors.length === 0, errors, actions };
}

let cachedFontBytes = null;
function loadFontBytes() {
  if (!cachedFontBytes) {
    cachedFontBytes = fs.readFileSync(path.join(__dirname, '..', 'assets', 'NotoSansTC-Regular.otf'));
  }
  return cachedFontBytes;
}

function pageNumberFooter(prefix, pad) {
  // export-core 的 {n} 會依 headerFooter.pad 補零；pad=1 時直接用 {page}
  return {
    footerCenter: (prefix || '') + (pad && pad > 1 ? '{n}' : '{page}'),
    pad: pad || 1
  };
}

async function applyMacro(bytes, macro) {
  const checked = validateMacro(macro);
  if (!checked.ok) throw new Error('巨集定義錯誤：' + checked.errors.join('；'));
  const fontBytes = loadFontBytes();
  let current = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (const action of checked.actions) {
    const opts = { PDFLib, fontkit, fontBytes, bytes: current };
    if (action.type === 'watermark') {
      opts.watermark = { text: action.text, size: action.size, opacity: action.opacity, rotation: action.rotation };
    } else if (action.type === 'pagenumbers') {
      opts.headerFooter = pageNumberFooter(action.prefix, action.pad);
    } else if (action.type === 'rotate') {
      opts.rotate = action.angle;
    } else if (action.type === 'optimize') {
      opts.optimize = true;
    }
    current = await ExportCore.batchTransform(opts);
  }
  return current instanceof Uint8Array ? current : new Uint8Array(current);
}

/* ---------- 執行 ---------- */
function ensureParentDir(file) {
  const dir = path.dirname(path.resolve(file));
  fs.mkdirSync(dir, { recursive: true });
}

async function runCli(argv, io) {
  const log = (io && typeof io.log === 'function') ? io.log
    : (typeof io === 'function' ? io : (...a) => console.log(...a));
  const logError = (io && typeof io.error === 'function') ? io.error : log;

  const parsed = parseCliArgs(argv);
  if (parsed.help && !parsed.errors.length) {
    log(HELP_TEXT);
    return 0;
  }
  const usageErrors = parsed.errors.concat(parsed.errors.length ? [] : validateUsage(parsed));
  if (usageErrors.length) {
    usageErrors.forEach(e => logError('用法錯誤：' + e));
    logError('輸入 --help 查看用法。');
    return 2;
  }

  try {
    if (parsed.command === 'open') {
      // 開啟檔案需由 Electron 主程式處理；獨立 CLI 不啟動 Electron
      if (!fs.existsSync(parsed.files[0])) throw new Error('找不到檔案：' + parsed.files[0]);
      logError('開啟檔案需由主程式處理：' + parsed.files[0] +
        (parsed.page ? '（第 ' + parsed.page + ' 頁）' : ''));
      return 1;
    }

    if (parsed.command === 'merge') {
      const out = await PDFLib.PDFDocument.create();
      let total = 0;
      for (const file of parsed.files) {
        log('讀取：' + file);
        const src = await PDFLib.PDFDocument.load(fs.readFileSync(file), { ignoreEncryption: true });
        const copied = await out.copyPages(src, src.getPageIndices());
        copied.forEach(p => out.addPage(p));
        total += copied.length;
      }
      ensureParentDir(parsed.output);
      fs.writeFileSync(parsed.output, await out.save());
      log('合併完成：共 ' + total + ' 頁，已輸出到 ' + parsed.output);
      return 0;
    }

    if (parsed.command === 'transform') {
      const multi = parsed.files.length > 1;
      if (multi) fs.mkdirSync(parsed.output, { recursive: true });
      for (const file of parsed.files) {
        log('處理：' + file);
        const opts = { PDFLib, fontkit, fontBytes: loadFontBytes(), bytes: fs.readFileSync(file) };
        if (parsed.rotate) opts.rotate = parsed.rotate;
        if (parsed.watermark != null) opts.watermark = { text: parsed.watermark };
        if (parsed.pagenumbers) opts.headerFooter = { footerCenter: '第 {page} 頁 / 共 {total} 頁' };
        const outBytes = await ExportCore.batchTransform(opts);
        const dest = multi ? path.join(parsed.output, path.basename(file)) : parsed.output;
        ensureParentDir(dest);
        fs.writeFileSync(dest, outBytes);
        log('完成：' + dest);
      }
      return 0;
    }

    if (parsed.command === 'macro') {
      let macroObj;
      try {
        macroObj = JSON.parse(fs.readFileSync(parsed.macro, 'utf8'));
      } catch (e) {
        logError('無法讀取巨集檔案 ' + parsed.macro + '：' + e.message);
        return 1;
      }
      const checked = validateMacro(macroObj);
      if (!checked.ok) {
        checked.errors.forEach(e => logError('巨集定義錯誤：' + e));
        return 2;
      }
      fs.mkdirSync(parsed.output, { recursive: true });
      log('套用巨集「' + (macroObj.name || '未命名巨集') + '」（' + checked.actions.length + ' 個動作）');
      for (const file of parsed.files) {
        log('處理：' + file);
        const outBytes = await applyMacro(fs.readFileSync(file), macroObj);
        const dest = path.join(parsed.output, path.basename(file));
        fs.writeFileSync(dest, outBytes);
        log('完成：' + dest);
      }
      return 0;
    }

    if (parsed.command === 'convert') {
      const office = require('./office.js');
      const { html, title } = await office.officeFileToHtml(
        path.basename(parsed.files[0]), fs.readFileSync(parsed.files[0]));
      if (/\.html?$/i.test(parsed.output)) {
        ensureParentDir(parsed.output);
        fs.writeFileSync(parsed.output, html, 'utf8');
        log('轉換完成：' + title + '，已輸出 HTML 到 ' + parsed.output);
        return 0;
      }
      logError('轉成 PDF 需要主程式（Electron 列印）處理；獨立 CLI 可改輸出 .html：' +
        parsed.files[0] + ' -> ' + parsed.output);
      return 1;
    }

    logError('用法錯誤：未指定有效指令');
    return 2;
  } catch (e) {
    logError('錯誤：' + (e && e.message ? e.message : e));
    return 1;
  }
}

module.exports = { parseCliArgs, validateMacro, applyMacro, runCli, HELP_TEXT };

if (require.main === module) {
  runCli(process.argv.slice(2)).then(
    code => { process.exitCode = code; },
    err => { console.error('錯誤：' + (err && err.message ? err.message : err)); process.exitCode = 1; });
}
