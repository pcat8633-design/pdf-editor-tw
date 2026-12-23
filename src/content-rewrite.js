/* 內容串流真改寫（v5）：位置式移除文字運算子、定位圖片放置矩陣。
   只處理頁面內容串流中的一般文字/圖片運算子；表單 XObject 內的文字
   不在此範圍（呼叫端保留遮蓋並警告）。原創實作。 */
(function (global) {
  'use strict';

  function tokenize(s) {
    var toks = [], i = 0, n = s.length;
    while (i < n) {
      var c = s[i];
      if (c === '%') { while (i < n && s[i] !== '\n') i++; continue; }
      if (/\s/.test(c)) { i++; continue; }
      var start = i;
      if (c === '(') {
        i++; var depth = 1;
        while (i < n && depth > 0) {
          if (s[i] === '\\') { i += 2; continue; }
          if (s[i] === '(') depth++;
          else if (s[i] === ')') depth--;
          i++;
        }
        toks.push({ type: 'string', value: s.slice(start, i), start: start, end: i });
      } else if (c === '<' && s[i + 1] === '<') {
        toks.push({ type: 'dictStart', value: '<<', start: start, end: i + 2 }); i += 2;
      } else if (c === '>' && s[i + 1] === '>') {
        toks.push({ type: 'dictEnd', value: '>>', start: start, end: i + 2 }); i += 2;
      } else if (c === '<') {
        while (i < n && s[i] !== '>') i++;
        i++;
        toks.push({ type: 'hex', value: s.slice(start, i), start: start, end: i });
      } else if (c === '[' || c === ']') {
        toks.push({ type: c === '[' ? 'arrStart' : 'arrEnd', value: c, start: start, end: i + 1 }); i++;
      } else if (c === '/') {
        i++;
        while (i < n && !/[\s\[\]<>(){}\/%]/.test(s[i])) i++;
        toks.push({ type: 'name', value: s.slice(start + 1, i), start: start, end: i });
      } else {
        while (i < n && !/[\s\[\]<>(){}\/%]/.test(s[i])) i++;
        var word = s.slice(start, i);
        var num = Number(word);
        if (word !== '' && Number.isFinite(num) && /^[+-]?(\d+\.?\d*|\.\d+)$/.test(word)) {
          toks.push({ type: 'number', value: num, start: start, end: i });
        } else {
          toks.push({ type: 'op', value: word, start: start, end: i });
          if (word === 'ID') {
            // inline image 資料：跳到 EI
            var ei = s.indexOf(' EI', i);
            if (ei < 0) ei = n - 3;
            toks.push({ type: 'raw', value: '', start: i, end: ei + 1 });
            i = ei + 1;
          }
        }
      }
    }
    return toks;
  }

  function mul(m, n2) { // m ∘ n2（先 n2 後 m），PDF 矩陣 [a b c d e f]
    return [
      m[0] * n2[0] + m[2] * n2[1],
      m[1] * n2[0] + m[3] * n2[1],
      m[0] * n2[2] + m[2] * n2[3],
      m[1] * n2[2] + m[3] * n2[3],
      m[0] * n2[4] + m[2] * n2[5] + m[4],
      m[1] * n2[4] + m[3] * n2[5] + m[5]
    ];
  }
  function apply(m, x, y) { return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]; }
  var IDENT = [1, 0, 0, 1, 0, 0];

  /* 解析運算子序列，回傳每個運算子的 operands、範圍與狀態快照 */
  function parseOps(s) {
    var toks = tokenize(s);
    var ops = [], operands = [];
    var ctm = IDENT.slice(), stack = [];
    var lineMat = IDENT.slice(), textMat = IDENT.slice(), leading = 0, fontSize = 12;
    var lastCm = null;
    for (var ti = 0; ti < toks.length; ti++) {
      var t = toks[ti];
      if (t.type !== 'op') { operands.push(t); continue; }
      var nums = operands.filter(function (o) { return o.type === 'number'; })
        .map(function (o) { return o.value; });
      var op = {
        name: t.value, operands: operands,
        start: operands.length ? operands[0].start : t.start, end: t.end,
        ctm: ctm.slice(), lineMat: lineMat.slice(), fontSize: fontSize, lastCm: lastCm
      };
      ops.push(op);
      switch (t.value) {
        case 'q': stack.push(ctm.slice()); break;
        case 'Q': ctm = stack.pop() || IDENT.slice(); break;
        case 'cm':
          if (nums.length >= 6) { ctm = mul(ctm, nums.slice(0, 6)); lastCm = op; }
          break;
        case 'BT': lineMat = IDENT.slice(); textMat = IDENT.slice(); break;
        case 'Tm':
          if (nums.length >= 6) { lineMat = nums.slice(0, 6); textMat = lineMat.slice(); }
          break;
        case 'Td': case 'TD':
          if (nums.length >= 2) {
            // Td 位移在文字空間：先位移再套 lineMat（含 Tm 縮放），
            // 順序寫反會讓縮放字體的後續行原點算錯、舊字擦不掉（#53）
            lineMat = mul(lineMat, [1, 0, 0, 1, nums[0], nums[1]]);
            textMat = lineMat.slice();
            if (t.value === 'TD') leading = -nums[1];
          }
          break;
        case 'TL': if (nums.length) leading = nums[0]; break;
        case 'T*': case "'": case '"':
          // ' 與 " 先移到下一行才顯示文字，原點要含這次位移
          lineMat = mul(lineMat, [1, 0, 0, 1, 0, -leading]);
          textMat = lineMat.slice();
          if (t.value !== 'T*') op.lineMat = lineMat.slice();
          break;
        case 'Tf': if (nums.length) fontSize = nums[nums.length - 1]; break;
      }
      op.lineMatAfter = lineMat.slice();
      operands = [];
      if (t.value !== 'cm') { /* lastCm 保留給緊接的 Do 判斷 */ }
    }
    return ops;
  }

  function textOrigin(op) {
    // 文字原點 = lineMat 平移經 CTM 變換
    return apply(op.ctm, op.lineMat[4], op.lineMat[5]);
  }
  function inRect(pt, r, padX, padY) {
    return pt[0] >= r.x - padX && pt[0] <= r.x + r.w + padX &&
      pt[1] >= r.y - padY && pt[1] <= r.y + r.h + padY;
  }
  function placementRect(ctm) {
    var corners = [[0, 0], [1, 0], [0, 1], [1, 1]].map(function (p) { return apply(ctm, p[0], p[1]); });
    var xs = corners.map(function (p) { return p[0]; }), ys = corners.map(function (p) { return p[1]; });
    return { x: Math.min.apply(null, xs), y: Math.min.apply(null, ys),
      w: Math.max.apply(null, xs) - Math.min.apply(null, xs),
      h: Math.max.apply(null, ys) - Math.min.apply(null, ys) };
  }

  /* opts: { eraseRects:[{x,y,w,h}], imageAdjusts:[{name, orig:{x,y,w,h}, rect:{x,y,w,h}, rotation}] }
     回傳 { content, erasedTextOps, erasedPerRect:[n...], imagePlacements:[{name,rect}], adjustedImages:[name] } */
  function rewriteContent(content, opts) {
    opts = opts || {};
    var eraseRects = opts.eraseRects || [];
    var adjusts = opts.imageAdjusts || [];
    var ops = parseOps(content);
    var removals = [], replacements = [];
    var erasedPerRect = eraseRects.map(function () { return 0; });
    var placements = [], adjusted = [];
    ops.forEach(function (op) {
      if (['Tj', 'TJ', "'", '"'].indexOf(op.name) >= 0 && eraseRects.length) {
        var pt = textOrigin(op);
        for (var ri = 0; ri < eraseRects.length; ri++) {
          var r = eraseRects[ri];
          var effSize = op.fontSize * Math.hypot(op.lineMat[2], op.lineMat[3]);
          if (inRect(pt, r, 3, Math.max(4, (effSize || op.fontSize) * 0.45))) {
            removals.push([op.start, op.end]);
            erasedPerRect[ri]++;
            break;
          }
        }
      }
      if (op.name === 'Do') {
        var nameTok = op.operands.filter(function (o) { return o.type === 'name'; })[0];
        if (!nameTok) return;
        var rect = placementRect(op.ctm);
        placements.push({ name: nameTok.value, rect: rect });
        adjusts.forEach(function (adj) {
          if (adj.name && adj.name !== nameTok.value) return;
          var cx = rect.x + rect.w / 2, cy = rect.y + rect.h / 2;
          var ocx = adj.orig.x + adj.orig.w / 2, ocy = adj.orig.y + adj.orig.h / 2;
          var overlap = Math.max(0, Math.min(rect.x + rect.w, adj.orig.x + adj.orig.w) - Math.max(rect.x, adj.orig.x)) *
            Math.max(0, Math.min(rect.y + rect.h, adj.orig.y + adj.orig.h) - Math.max(rect.y, adj.orig.y));
          var match = Math.hypot(cx - ocx, cy - ocy) < 6 ||
            overlap > 0.7 * Math.min(rect.w * rect.h, adj.orig.w * adj.orig.h);
          if (!match || !op.lastCm) return;
          var rot = (adj.rotation || 0) * Math.PI / 180;
          var cos = Math.cos(rot), sin = Math.sin(rot);
          // 以 ann 矩形為準重寫 cm（假設 cm 前 CTM 為單位矩陣的常見情況；
          // 非單位時仍以絕對矩形近似，呼叫端會驗證放置結果）
          var m = [adj.rect.w * cos, adj.rect.w * sin, -adj.rect.h * sin, adj.rect.h * cos,
            adj.rect.x, adj.rect.y];
          replacements.push({
            start: op.lastCm.start, end: op.lastCm.end,
            text: m.map(function (v) { return Math.round(v * 100) / 100; }).join(' ') + ' cm'
          });
          adjusted.push(nameTok.value);
          adj._matchedName = nameTok.value;
        });
      }
    });
    var edits = removals.map(function (r) { return { start: r[0], end: r[1], text: '' }; })
      .concat(replacements)
      .sort(function (a, b) { return b.start - a.start; });
    var out = content;
    edits.forEach(function (e) { out = out.slice(0, e.start) + e.text + out.slice(e.end); });
    return {
      content: out,
      erasedTextOps: erasedPerRect.reduce(function (a, b) { return a + b; }, 0),
      erasedPerRect: erasedPerRect,
      imagePlacements: placements,
      adjustedImages: adjusted
    };
  }

  var api = { tokenize: tokenize, parseOps: parseOps, rewriteContent: rewriteContent, placementRect: placementRect };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.ContentRewrite = api;
})(typeof window !== 'undefined' ? window : globalThis);
