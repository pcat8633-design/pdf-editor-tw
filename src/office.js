/* 繁中 PDF 編輯器 - Office / 文字檔轉 HTML（Node CommonJS）
   用途：把 docx / xlsx / csv / pptx / md / txt 轉成完整 HTML 文件，
   再由主程式以 Electron printToPDF 或瀏覽器列印成 PDF。
   限制：以「內容可讀、版面近似」為目標，不追求與 Office 原生排版完全一致
   （docx 經 mammoth 轉換，浮動圖文、文字方塊、頁首頁尾等可能遺失或移位；
    pptx 只擷取文字段落與內嵌圖片，不還原圖形、動畫與精確位置）。 */
'use strict';

const path = require('path');

function escapeHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function decodeXmlEntities(s) {
  return String(s == null ? '' : s)
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&'); // &amp; 必須最後還原，避免二次解碼
}

const BASE_CSS = [
  '@page { size: A4; margin: 18mm 16mm; }',
  'body { font-family: "Noto Sans TC", "Microsoft JhengHei", "PingFang TC", sans-serif;',
  '  color: #222; line-height: 1.7; font-size: 15px; margin: 40px; word-wrap: break-word; }',
  'h1 { font-size: 26px; line-height: 1.4; } h2 { font-size: 21px; } h3 { font-size: 18px; }',
  'p { margin: 0.55em 0; }',
  'table { border-collapse: collapse; margin: 12px 0; max-width: 100%; }',
  'th, td { border: 1px solid #999; padding: 6px 10px; text-align: left; vertical-align: top; }',
  'th { background: #f0f0f0; font-weight: bold; }',
  'img { max-width: 100%; height: auto; }',
  'a { color: #1a5fb4; }',
  'blockquote { border-left: 4px solid #ccc; margin: 12px 0; padding: 4px 16px; color: #555; }',
  'code { font-family: Consolas, "Courier New", monospace; background: #f3f3f3;',
  '  padding: 1px 5px; border-radius: 3px; font-size: 0.92em; }',
  'pre { background: #f3f3f3; padding: 12px 16px; overflow-x: auto; border-radius: 4px; }',
  'pre code { background: none; padding: 0; }',
  'hr { border: none; border-top: 1px solid #bbb; margin: 20px 0; }',
  'section.sheet { page-break-after: always; }',
  'section.sheet:last-child { page-break-after: auto; }',
  'section.slide { page-break-after: always; border: 1px solid #ddd; border-radius: 6px;',
  '  padding: 28px 36px; margin-bottom: 24px; min-height: 320px; }',
  'section.slide:last-child { page-break-after: auto; }',
  '.slide-number { color: #888; font-size: 12px; text-align: right; margin-bottom: 12px; }',
  '.slide-title { font-size: 24px; font-weight: bold; margin: 0.4em 0; }',
  '.media-note { color: #888; font-size: 13px; }'
].join('\n');

function wrapHtml(title, bodyHtml) {
  return '<!DOCTYPE html>\n<html lang="zh-Hant">\n<head>\n<meta charset="utf-8">\n' +
    '<title>' + escapeHtml(title) + '</title>\n<style>\n' + BASE_CSS + '\n</style>\n</head>\n<body>\n' +
    bodyHtml + '\n</body>\n</html>\n';
}

function toBuffer(bytes) {
  if (Buffer.isBuffer(bytes)) return bytes;
  if (bytes instanceof Uint8Array) return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes instanceof ArrayBuffer) return Buffer.from(bytes);
  throw new Error('檔案內容格式不正確（需要 Buffer 或 Uint8Array）');
}

function firstHeadingText(html) {
  const m = String(html).match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  if (!m) return '';
  return decodeXmlEntities(m[1].replace(/<[^>]+>/g, '')).trim();
}

/* ---------- Word (.docx) ---------- */
async function docxToHtml(bytes) {
  const mammoth = require('mammoth');
  let result;
  try {
    result = await mammoth.convertToHtml({ buffer: toBuffer(bytes) });
  } catch (e) {
    throw new Error('無法讀取 Word 文件：' + (e && e.message ? e.message : e));
  }
  // result.messages 為 mammoth 警告（不支援的樣式等），依規格忽略
  const body = result.value || '<p>（文件沒有可讀取的內容）</p>';
  const title = firstHeadingText(body) || 'Word 文件';
  return { html: wrapHtml(title, body), title };
}

/* ---------- 表格共用（xlsx / csv） ---------- */
function rowsToTable(rows) {
  const clean = (rows || []).filter(r => Array.isArray(r));
  // 去掉尾端整列空白
  while (clean.length && clean[clean.length - 1].every(c => c == null || String(c) === '')) clean.pop();
  if (!clean.length) return '<p>（沒有資料）</p>';
  const cols = Math.max.apply(null, clean.map(r => r.length).concat([0]));
  let out = '<table>\n';
  clean.forEach((row, ri) => {
    const tag = ri === 0 ? 'th' : 'td';
    out += '<tr>';
    for (let ci = 0; ci < cols; ci++) {
      const v = row[ci];
      out += '<' + tag + '>' + escapeHtml(v == null ? '' : v) + '</' + tag + '>';
    }
    out += '</tr>\n';
  });
  return out + '</table>';
}

/* ---------- Excel (.xlsx) ---------- */
function xlsxToHtml(bytes) {
  const XLSX = require('xlsx');
  let wb;
  try {
    wb = XLSX.read(toBuffer(bytes), { type: 'buffer', cellDates: true });
  } catch (e) {
    throw new Error('無法讀取 Excel 檔案：' + (e && e.message ? e.message : e));
  }
  if (!wb.SheetNames || !wb.SheetNames.length) throw new Error('Excel 檔案裡沒有工作表');
  const sections = wb.SheetNames.map(name => {
    const ws = wb.Sheets[name];
    // raw:false 取格式化後文字（日期、百分比等以顯示值呈現）
    const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: false });
    const body = rows.length ? rowsToTable(rows) : '<p>（空白工作表）</p>';
    return '<section class="sheet"><h2>' + escapeHtml(name) + '</h2>\n' + body + '\n</section>';
  });
  const title = 'Excel 試算表';
  return { html: wrapHtml(title, sections.join('\n')), title };
}

/* ---------- CSV ---------- */
function parseCsv(text) {
  const src = String(text == null ? '' : text).replace(/^\uFEFF/, '');
  const firstLine = src.split(/\r\n|\r|\n/, 1)[0] || '';
  const delimiter = (firstLine.split('\t').length > firstLine.split(',').length) ? '\t' : ',';
  const rows = [];
  let row = [], field = '', inQuotes = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += ch;
    } else if (ch === '"' && field === '') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field); field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(field); field = '';
      rows.push(row); row = [];
    } else field += ch;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}

function csvToHtml(text) {
  const str = (typeof text === 'string') ? text : toBuffer(text).toString('utf8');
  const title = 'CSV 資料';
  return { html: wrapHtml(title, rowsToTable(parseCsv(str))), title };
}

/* ---------- PowerPoint (.pptx) ---------- */
const IMAGE_MIME = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
  bmp: 'image/bmp', webp: 'image/webp', svg: 'image/svg+xml'
};

function resolvePptxTarget(target) {
  let parts;
  if (target.charAt(0) === '/') parts = target.slice(1).split('/');
  else parts = ('ppt/slides/' + target).split('/');
  const out = [];
  parts.forEach(p => {
    if (p === '' || p === '.') return;
    if (p === '..') out.pop();
    else out.push(p);
  });
  return out.join('/');
}

async function pptxToHtml(bytes) {
  const JSZip = require('jszip');
  let zip;
  try {
    zip = await JSZip.loadAsync(toBuffer(bytes));
  } catch (e) {
    throw new Error('無法讀取 PowerPoint 檔案：' + (e && e.message ? e.message : e));
  }
  const slideFiles = Object.keys(zip.files)
    .map(name => {
      const m = name.match(/^ppt\/slides\/slide(\d+)\.xml$/);
      return m ? { name, num: parseInt(m[1], 10) } : null;
    })
    .filter(Boolean)
    .sort((a, b) => a.num - b.num);
  if (!slideFiles.length) throw new Error('無法讀取 PowerPoint 檔案：找不到投影片（ppt/slides/slideN.xml）');

  const sections = [];
  let title = '';
  for (let idx = 0; idx < slideFiles.length; idx++) {
    const sf = slideFiles[idx];
    const xml = await zip.file(sf.name).async('string');

    // 段落：每個 <a:p> 內的 <a:t> 文字串接
    const paragraphs = [];
    const pMatches = xml.match(/<a:p(?:\s[^>]*)?>[\s\S]*?<\/a:p>/g) || [];
    pMatches.forEach(pXml => {
      let text = '';
      const tRe = /<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>/g;
      let tm;
      while ((tm = tRe.exec(pXml)) !== null) text += decodeXmlEntities(tm[1]);
      if (text.trim() !== '') paragraphs.push(text);
    });
    if (idx === 0 && paragraphs.length) title = paragraphs[0].trim().slice(0, 80);

    // 圖片：解析 slide 的 .rels，只嵌入 slide XML 以 r:embed 引用的圖片
    const relsFile = zip.file('ppt/slides/_rels/slide' + sf.num + '.xml.rels');
    const relMap = {};
    if (relsFile) {
      const relsXml = await relsFile.async('string');
      const relTags = relsXml.match(/<Relationship\b[^>]*>/g) || [];
      relTags.forEach(tag => {
        const id = (tag.match(/\bId="([^"]*)"/) || [])[1];
        const type = (tag.match(/\bType="([^"]*)"/) || [])[1] || '';
        const target = (tag.match(/\bTarget="([^"]*)"/) || [])[1];
        if (id && target && /\/image$/.test(type)) relMap[id] = resolvePptxTarget(decodeXmlEntities(target));
      });
    }
    const imageHtml = [];
    const seen = {};
    const embedRe = /r:embed="([^"]+)"/g;
    let em;
    while ((em = embedRe.exec(xml)) !== null) {
      const mediaPath = relMap[em[1]];
      if (!mediaPath || seen[mediaPath]) continue;
      seen[mediaPath] = true;
      const ext = (mediaPath.split('.').pop() || '').toLowerCase();
      const entry = zip.file(mediaPath);
      if (entry && IMAGE_MIME[ext]) {
        const b64 = await entry.async('base64');
        imageHtml.push('<p><img alt="投影片圖片" src="data:' + IMAGE_MIME[ext] + ';base64,' + b64 + '"></p>');
      } else {
        // emf/wmf 等瀏覽器無法顯示的格式：列出檔名，不硬嵌入
        imageHtml.push('<p class="media-note">圖片（此格式無法預覽）：' + escapeHtml(path.posix.basename(mediaPath)) + '</p>');
      }
    }

    let body = '<div class="slide-number">第 ' + (idx + 1) + ' 張 / 共 ' + slideFiles.length + ' 張</div>\n';
    paragraphs.forEach((text, pi) => {
      body += (pi === 0)
        ? '<p class="slide-title">' + escapeHtml(text) + '</p>\n'
        : '<p>' + escapeHtml(text) + '</p>\n';
    });
    if (!paragraphs.length && !imageHtml.length) body += '<p>（此張投影片沒有可擷取的文字）</p>\n';
    body += imageHtml.join('\n');
    sections.push('<section class="slide">\n' + body + '\n</section>');
  }

  if (!title) title = 'PowerPoint 簡報';
  return { html: wrapHtml(title, sections.join('\n')), title, slideCount: slideFiles.length };
}

/* ---------- Markdown（小型安全渲染器） ---------- */
function isSafeUrl(url, allowDataImage) {
  const u = String(url || '').trim();
  if (!u) return false;
  if (/^(https?:\/\/|mailto:|#|\/|\.\/|\.\.\/)/i.test(u)) return true;
  if (allowDataImage && /^data:image\//i.test(u)) return true;
  return !/^[a-z][a-z0-9+.-]*:/i.test(u); // 無協定的相對路徑可，javascript: 等一律擋
}

function mdEmphasis(s) {
  return s
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/__([^_]+)__/g, '<strong>$1</strong>')
    .replace(/~~([^~]+)~~/g, '<del>$1</del>')
    .replace(/\*([^*]+)\*/g, '<em>$1</em>')
    .replace(/(^|[^\w])_([^_]+)_(?=[^\w]|$)/g, '$1<em>$2</em>');
}

function mdInline(text) {
  // 先跳脫原始 HTML，再套 Markdown 語法；code / 連結以佔位符保護，避免被強調語法誤傷
  let s = escapeHtml(text);
  const stash = [];
  const keep = html => {
    stash.push(html);
    return '\uE000' + (stash.length - 1) + '\uE001';
  };
  s = s.replace(/`([^`]+)`/g, (_, code) => keep('<code>' + code + '</code>'));
  s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (m, alt, url) => {
    const href = url.replace(/&amp;/g, '&');
    if (!isSafeUrl(href, true)) return keep(alt);
    return keep('<img alt="' + alt + '" src="' + escapeHtml(href) + '">');
  });
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, label, url) => {
    const href = url.replace(/&amp;/g, '&');
    const inner = mdEmphasis(label);
    if (!isSafeUrl(href, false)) return keep(inner);
    return keep('<a href="' + escapeHtml(href) + '">' + inner + '</a>');
  });
  s = mdEmphasis(s);
  return s.replace(/\uE000(\d+)\uE001/g, (_, i) => stash[Number(i)]);
}

function splitTableRow(line) {
  let s = line.trim();
  if (s.charAt(0) === '|') s = s.slice(1);
  if (s.charAt(s.length - 1) === '|' && s.charAt(s.length - 2) !== '\\') s = s.slice(0, -1);
  return s.split('|').map(c => c.trim().replace(/\\\|/g, '|'));
}

function isTableSeparator(line) {
  if (!line || line.indexOf('-') === -1) return false;
  const cells = splitTableRow(line);
  return cells.length > 0 && cells.every(c => /^:?-{1,}:?$/.test(c));
}

const LIST_RE = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;

function parseMdList(lines, start) {
  const first = lines[start].match(LIST_RE);
  const baseIndent = first[1].length;
  const ordered = /\d/.test(first[2]);
  const items = [];
  let i = start;
  while (i < lines.length) {
    const m = lines[i].match(LIST_RE);
    if (!m) break;
    const indent = m[1].length;
    if (indent < baseIndent) break;
    if (indent > baseIndent) {
      if (!items.length) break;
      const nested = parseMdList(lines, i);
      items[items.length - 1].children += nested.html;
      i = nested.next;
      continue;
    }
    if (/\d/.test(m[2]) !== ordered) break;
    items.push({ text: m[3], children: '' });
    i++;
  }
  const tag = ordered ? 'ol' : 'ul';
  const html = '<' + tag + '>\n' + items.map(it =>
    '<li>' + mdInline(it.text) + it.children + '</li>').join('\n') + '\n</' + tag + '>';
  return { html, next: i };
}

function mdBlocks(lines) {
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (/^\s*$/.test(line)) { i++; continue; }

    const fence = line.match(/^\s*```/);
    if (fence) {
      const buf = [];
      i++;
      while (i < lines.length && !/^\s*```/.test(lines[i])) { buf.push(lines[i]); i++; }
      i++; // 跳過結尾 ```
      out.push('<pre><code>' + escapeHtml(buf.join('\n')) + '</code></pre>');
      continue;
    }

    const heading = line.match(/^(#{1,6})\s+(.*?)\s*#*\s*$/);
    if (heading) {
      const level = heading[1].length;
      out.push('<h' + level + '>' + mdInline(heading[2]) + '</h' + level + '>');
      i++;
      continue;
    }

    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) { out.push('<hr>'); i++; continue; }

    if (/^\s*>/.test(line)) {
      const buf = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) {
        buf.push(lines[i].replace(/^\s*>\s?/, ''));
        i++;
      }
      out.push('<blockquote>\n' + mdBlocks(buf) + '\n</blockquote>');
      continue;
    }

    if (line.indexOf('|') !== -1 && isTableSeparator(lines[i + 1])) {
      const header = splitTableRow(line);
      const aligns = splitTableRow(lines[i + 1]).map(c => {
        const l = c.charAt(0) === ':', r = c.charAt(c.length - 1) === ':';
        return l && r ? 'center' : r ? 'right' : l ? 'left' : '';
      });
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim() !== '' && lines[i].indexOf('|') !== -1) {
        rows.push(splitTableRow(lines[i]));
        i++;
      }
      const cell = (tag, v, ci) => '<' + tag +
        (aligns[ci] ? ' style="text-align:' + aligns[ci] + '"' : '') + '>' +
        mdInline(v == null ? '' : v) + '</' + tag + '>';
      let table = '<table>\n<tr>' + header.map((h, ci) => cell('th', h, ci)).join('') + '</tr>\n';
      rows.forEach(r => {
        table += '<tr>' + header.map((_, ci) => cell('td', r[ci], ci)).join('') + '</tr>\n';
      });
      out.push(table + '</table>');
      continue;
    }

    if (LIST_RE.test(line)) {
      const list = parseMdList(lines, i);
      out.push(list.html);
      i = list.next;
      continue;
    }

    const buf = [line.trim()];
    i++;
    while (i < lines.length && lines[i].trim() !== '' &&
           !/^(#{1,6})\s+/.test(lines[i]) && !/^\s*>/.test(lines[i]) &&
           !/^\s*```/.test(lines[i]) && !LIST_RE.test(lines[i]) &&
           !/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(lines[i]) &&
           !(lines[i].indexOf('|') !== -1 && isTableSeparator(lines[i + 1]))) {
      buf.push(lines[i].trim());
      i++;
    }
    out.push('<p>' + buf.map(mdInline).join('<br>\n') + '</p>');
  }
  return out.join('\n');
}

function markdownToHtml(text) {
  const src = String(text == null ? '' : text).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const body = mdBlocks(src.split('\n'));
  let title = firstHeadingText(body);
  if (!title) {
    const m = body.match(/<h[2-6][^>]*>([\s\S]*?)<\/h[2-6]>/i);
    if (m) title = decodeXmlEntities(m[1].replace(/<[^>]+>/g, '')).trim();
  }
  if (!title) title = 'Markdown 文件';
  return { html: wrapHtml(title, body), title };
}

/* ---------- 純文字 ---------- */
function txtToHtml(text) {
  const src = String(text == null ? '' : text).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const paras = src.split(/\n{2,}/).map(p => p.trim()).filter(Boolean);
  const body = paras.length
    ? paras.map(p => '<p>' + p.split('\n').map(escapeHtml).join('<br>\n') + '</p>').join('\n')
    : '<p>（空白文件）</p>';
  const title = '文字文件';
  return { html: wrapHtml(title, body), title };
}

/* ---------- 依副檔名分派 ---------- */
async function officeFileToHtml(name, bytes) {
  const ext = path.extname(String(name || '')).slice(1).toLowerCase();
  let result;
  switch (ext) {
    case 'docx': result = await docxToHtml(bytes); break;
    case 'xlsx': result = xlsxToHtml(bytes); break;
    case 'csv': result = csvToHtml(toBuffer(bytes).toString('utf8')); break;
    case 'pptx': result = await pptxToHtml(bytes); break;
    case 'md': result = markdownToHtml(toBuffer(bytes).toString('utf8')); break;
    case 'txt': result = txtToHtml(toBuffer(bytes).toString('utf8')); break;
    default:
      throw new Error('不支援的檔案格式：' + (ext ? '.' + ext : '（無副檔名）') +
        '（支援 docx、xlsx、csv、pptx、md、txt）');
  }
  // 以檔名（去副檔名）作為文件標題，較符合使用者預期
  const stem = path.basename(String(name || ''), path.extname(String(name || ''))).trim();
  if (stem) {
    result.title = stem;
    // 用函式回傳取代字串，避免檔名含 $& / $' 時被 replace 特殊語法展開
    result.html = result.html.replace(/<title>[\s\S]*?<\/title>/,
      () => '<title>' + escapeHtml(stem) + '</title>');
  }
  return result;
}

module.exports = {
  docxToHtml, xlsxToHtml, csvToHtml, pptxToHtml, markdownToHtml, txtToHtml,
  officeFileToHtml, escapeHtml
};
