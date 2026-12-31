/* AI 對話富文字解析（#470）：Markdown 子集 -> AST，瀏覽器與 Node 共用。
   安全原則：只產出 AST、不產 HTML；renderer 以 DOM 節點建立，
   AI／文件文字永遠不經 innerHTML。連結只允許 http/https/mailto，
   圖片只允許 http/https 與 data:image（png/jpeg/gif/webp），
   javascript:/file:/data:text/html 等一律退回純文字。 */
(function (global) {
  'use strict';

  function safeLink(url) {
    var u = String(url || '').trim();
    return /^(https?|mailto):/i.test(u) ? u : null;
  }
  function safeImage(url) {
    var u = String(url || '').trim();
    if (/^https?:\/\//i.test(u)) return u;
    if (/^data:image\/(png|jpe?g|gif|webp);base64,[a-z0-9+/=]+$/i.test(u)) return u;
    return null;
  }
  function isImageUrl(url) {
    return /^https?:\/\/[^\s]+\.(png|jpe?g|gif|webp|avif)(\?[^\s]*)?$/i.test(String(url || ''));
  }
  /* 裸網址尾端標點不屬於網址；右括號在網址內無左括號時也剝掉 */
  function trimUrlTail(url) {
    var tail = '';
    var u = url;
    while (u && /[.,;:!?，。；：！？、]$/.test(u)) {
      tail = u.slice(-1) + tail; u = u.slice(0, -1);
    }
    while (u.endsWith(')') && (u.split('(').length - 1) < (u.split(')').length - 1)) {
      tail = ')' + tail; u = u.slice(0, -1);
    }
    return { url: u, tail: tail };
  }

  var INLINE_RE = new RegExp([
    '!\\[([^\\]]*)\\]\\(\\s*([^)\\s]+)(?:\\s+"[^"]*")?\\s*\\)',      // 1,2 圖片
    '\\[([^\\]]+)\\]\\(\\s*([^)\\s]+)(?:\\s+"[^"]*")?\\s*\\)',       // 3,4 連結
    '<((?:https?|mailto):[^>\\s]+)>',                                // 5 autolink
    '`([^`]+)`',                                                     // 6 行內程式碼
    '\\*\\*([^*]+)\\*\\*',                                           // 7 粗體
    '__([^_]+)__',                                                   // 8 粗體
    '\\*([^\\s*][^*]*?)\\*',                                         // 9 斜體
    '(https?://[^\\s<>"\']+)'                                        // 10 裸網址
  ].join('|'), 'g');

  function parseInline(text) {
    var src = String(text == null ? '' : text);
    var out = [];
    var last = 0, m;
    /* 遞迴解析（粗體/連結內文）不可共用 lastIndex，否則外層迴圈卡死 */
    var re = new RegExp(INLINE_RE.source, 'g');
    function pushText(t) { if (t) out.push({ t: 'text', text: t }); }
    while ((m = re.exec(src)) !== null) {
      if (m.index > last) pushText(src.slice(last, m.index));
      last = re.lastIndex;
      if (m[2] !== undefined) {                       /* 圖片 */
        var img = safeImage(m[2]);
        if (img) out.push({ t: 'image', src: img, alt: m[1] || '' });
        else pushText(m[0]);
      } else if (m[4] !== undefined) {                /* 連結 */
        var href = safeLink(m[4]);
        if (href && isImageUrl(href) && m[3] === m[4])
          out.push({ t: 'image', src: href, alt: '' });
        else if (href) out.push({ t: 'link', href: href, children: parseInline(m[3]) });
        else pushText(m[0]);
      } else if (m[5] !== undefined) {                /* autolink */
        var a = safeLink(m[5]);
        if (a) out.push({ t: 'link', href: a, children: [{ t: 'text', text: a }] });
        else pushText(m[0]);
      } else if (m[6] !== undefined) {
        out.push({ t: 'code', text: m[6] });
      } else if (m[7] !== undefined || m[8] !== undefined) {
        out.push({ t: 'strong', children: parseInline(m[7] !== undefined ? m[7] : m[8]) });
      } else if (m[9] !== undefined) {
        out.push({ t: 'em', children: parseInline(m[9]) });
      } else if (m[10] !== undefined) {               /* 裸網址 */
        var parts = trimUrlTail(m[10]);
        if (isImageUrl(parts.url))
          out.push({ t: 'image', src: parts.url, alt: '' });
        else
          out.push({ t: 'link', href: parts.url,
            children: [{ t: 'text', text: parts.url }] });
        pushText(parts.tail);
      }
    }
    if (last < src.length) pushText(src.slice(last));
    return out;
  }

  function isTableSep(line) {
    return /^\s*\|?[\s:|-]+\|?\s*$/.test(line) && line.indexOf('-') >= 0 &&
      line.indexOf('|') >= 0;
  }
  function splitRow(line) {
    var s = line.trim().replace(/^\|/, '').replace(/\|$/, '');
    return s.split('|').map(function (c) { return c.trim(); });
  }

  /* parseChatRich(text) -> blocks[]
     block: {t:'p'|'h'|'quote', level?, children} | {t:'ul'|'ol', items:[children]}
            | {t:'code', text} | {t:'hr'} | {t:'table', head:[children], rows:[[children]]} */
  function parseChatRich(text) {
    var lines = String(text == null ? '' : text).replace(/\r\n?/g, '\n').split('\n');
    var blocks = [];
    var para = [];
    function flushPara() {
      if (!para.length) return;
      var children = [];
      para.forEach(function (line, i) {
        if (i) children.push({ t: 'br' });
        children = children.concat(parseInline(line));
      });
      blocks.push({ t: 'p', children: children });
      para = [];
    }
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      var fence = line.match(/^\s*```/);
      if (fence) {
        flushPara();
        var code = [];
        i++;
        while (i < lines.length && !/^\s*```/.test(lines[i])) code.push(lines[i++]);
        blocks.push({ t: 'code', text: code.join('\n') });
        continue;
      }
      if (!line.trim()) { flushPara(); continue; }
      var h = line.match(/^(#{1,6})\s+(.*)$/);
      if (h) {
        flushPara();
        blocks.push({ t: 'h', level: h[1].length, children: parseInline(h[2]) });
        continue;
      }
      if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
        flushPara(); blocks.push({ t: 'hr' }); continue;
      }
      if (line.indexOf('|') >= 0 && i + 1 < lines.length && isTableSep(lines[i + 1])) {
        flushPara();
        var head = splitRow(line).map(parseInline);
        var rows = [];
        i += 2;
        while (i < lines.length && lines[i].trim() && lines[i].indexOf('|') >= 0) {
          rows.push(splitRow(lines[i]).map(parseInline));
          i++;
        }
        i--;
        blocks.push({ t: 'table', head: head, rows: rows });
        continue;
      }
      var ul = line.match(/^\s*[-*+]\s+(.*)$/);
      var ol = line.match(/^\s*\d+[.)]\s+(.*)$/);
      if (ul || ol) {
        flushPara();
        var items = [];
        var re = ul ? /^\s*[-*+]\s+(.*)$/ : /^\s*\d+[.)]\s+(.*)$/;
        while (i < lines.length) {
          var mm = lines[i].match(re);
          if (!mm) break;
          items.push(parseInline(mm[1]));
          i++;
        }
        i--;
        blocks.push({ t: ul ? 'ul' : 'ol', items: items });
        continue;
      }
      var q = line.match(/^\s*>\s?(.*)$/);
      if (q) {
        flushPara();
        var qlines = [q[1]];
        while (i + 1 < lines.length && /^\s*>\s?/.test(lines[i + 1]))
          qlines.push(lines[++i].replace(/^\s*>\s?/, ''));
        blocks.push({ t: 'quote', children: parseInline(qlines.join(' ')) });
        continue;
      }
      para.push(line);
    }
    flushPara();
    return blocks;
  }

  var api = { parseChatRich: parseChatRich, parseInline: parseInline,
    safeLink: safeLink, safeImage: safeImage, isImageUrl: isImageUrl };
  global.ChatRichCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
