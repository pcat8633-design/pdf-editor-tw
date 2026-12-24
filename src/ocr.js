/* 離線 OCR（主程序 / Node）：tesseract.js + 本地 chi_tra/eng 語言資料，無 CDN */
const fs = require('fs');
const os = require('os');
const path = require('path');

function langDir(baseDir) {
  const dir = path.join(baseDir || os.tmpdir(), 'pdf-editor-tw-tessdata');
  fs.mkdirSync(dir, { recursive: true });
  for (const code of ['chi_tra', 'eng']) {
    const pkg = require('@tesseract.js-data/' + code);
    const src = path.join(pkg.langPath, code + '.traineddata.gz');
    const dst = path.join(dir, code + '.traineddata.gz');
    if (!fs.existsSync(dst) || fs.statSync(dst).size !== fs.statSync(src).size) {
      fs.copyFileSync(src, dst);
    }
  }
  return dir;
}

async function createOcrWorker(onProgress, baseDir, lang) {
  const { createWorker } = require('tesseract.js');
  const langs = String(lang || 'chi_tra+eng').split('+')
    .filter(c => ['chi_tra', 'eng'].includes(c));
  const worker = await createWorker(langs.length ? langs : ['chi_tra', 'eng'], 1, {
    langPath: langDir(baseDir),
    gzip: true,
    cacheMethod: 'none',
    logger: m => {
      if (onProgress && m.status === 'recognizing text') onProgress(m.progress);
    }
  });
  return worker;
}

function collectWords(data) {
  const words = [];
  const push = w => {
    if (w && w.text && w.bbox) words.push({ text: w.text, bbox: w.bbox, confidence: w.confidence });
  };
  (data.words || []).forEach(push);
  if (!words.length && data.blocks) {
    for (const b of data.blocks) {
      for (const p of (b.paragraphs || [])) {
        for (const l of (p.lines || [])) {
          (l.words || []).forEach(push);
        }
      }
    }
  }
  return words;
}

async function recognize(worker, image) {
  // image: Buffer / Uint8Array / dataUrl / 檔案路徑
  let input = image;
  if (typeof image === 'string' && image.startsWith('data:')) {
    input = Buffer.from(image.split(',')[1], 'base64');
  } else if (image instanceof Uint8Array && !Buffer.isBuffer(image)) {
    input = Buffer.from(image);
  }
  const { data } = await worker.recognize(input, {}, { text: true, blocks: true });
  return { text: data.text || '', words: collectWords(data) };
}

module.exports = { createOcrWorker, recognize, langDir };
