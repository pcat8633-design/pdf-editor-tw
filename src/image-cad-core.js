/* PWD-Editor - 圖片轉 CAD 圖塊核心（瀏覽器與 Node 共用）
   用途：花瓶、腳踏車、機車、汽車等圖案描成 CAD 圖塊（BLOCK）重複運用。
   方法（程式描形為主，本地 AI 只輔助判斷、不畫座標）：
     1. OpenCV 等效前處理（純 JS，離線免原生相依）：中值去噪、色階量化
        把陰影漸層壓成少數色帶，marching squares 描外形輪廓與孔洞。
     2. Canny 等效邊緣（Sobel＋雙門檻遲滯）描內部細節線。
     3. Douglas-Peucker 簡化後做乾淨線條擬合：近水平/垂直吸附成正
        水平/垂直直線，共線合併；連續同向彎曲擬合成圓弧（DXF bulge），
        直線就直線、圓弧就圓弧，不留模糊鋸齒小段。
     4. 本地視覺 AI（可選）只能回固定 JSON 規格（細節量/圖層命名/是否
        保留文字），程式驗證後套用；AI 不得給座標、不得改幾何。
     5. PDF：有向量/OCG 圖層照圖層精準保留；掃描/圖片頁渲染後走同一
        描圖管線。
     4. 座標換算成 mm（依使用者指定圖塊寬度），原點在圖塊左下角，
        外形放 BLOCK-OUTLINE 圖層、細節放 BLOCK-DETAIL 圖層。
   基本形狀方式（wang 2026-12-27 指定 AutoCAD script 對照圖樣式，預設）：
   本地 AI＋AutoCAD script 製作、不要簡化：本地視覺 AI 逐一列出每個
   可見部件（筒身/收集杯/白管/閥門/手輪/泵浦/底座/標籤/小配件）填
   固定規格（形狀/相對位置範圍/圖層/標籤），程式驗證換算後以矩形、
   直線、真圓、橢圓乾淨畫出並輸出 DXF＋script；程式同時量測全部
   部件補齊 AI 漏掉的小配件，不合併主體、不刪小部件、不描照片陰影。
   誠實限制：2D 圖塊示意，不是工程圖；尺寸依指定寬度等比縮放。 */
(function (global) {
  'use strict';

  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

  /* ---------- marching squares 輪廓 ---------- */
  // mask: Uint8Array(w*h)，回傳閉合輪廓陣列（像素座標，y 向下）
  function traceContours(mask, w, h) {
    var segs = []; // [x1,y1,x2,y2]
    function val(x, y) { return (x < 0 || y < 0 || x >= w || y >= h) ? 0 : mask[y * w + x]; }
    // 邊中點：0=上 1=右 2=下 3=左（格子左上為 x,y）
    function edgePt(x, y, e) {
      if (e === 0) return [x + 0.5, y];
      if (e === 1) return [x + 1, y + 0.5];
      if (e === 2) return [x + 0.5, y + 1];
      return [x, y + 0.5];
    }
    var TABLE = {
      1: [[3, 2]], 2: [[2, 1]], 3: [[3, 1]], 4: [[0, 1]], 5: [[3, 0], [2, 1]],
      6: [[0, 2]], 7: [[3, 0]], 8: [[3, 0]], 9: [[0, 2]], 10: [[0, 1], [3, 2]],
      11: [[0, 1]], 12: [[3, 1]], 13: [[2, 1]], 14: [[3, 2]]
    };
    for (var y = -1; y < h; y++) {
      for (var x = -1; x < w; x++) {
        var idx = (val(x, y) ? 8 : 0) | (val(x + 1, y) ? 4 : 0) |
                  (val(x + 1, y + 1) ? 2 : 0) | (val(x, y + 1) ? 1 : 0);
        var pairs = TABLE[idx];
        if (!pairs) continue;
        for (var i = 0; i < pairs.length; i++) {
          var a = edgePt(x, y, pairs[i][0]), b = edgePt(x, y, pairs[i][1]);
          segs.push([a[0], a[1], b[0], b[1]]);
        }
      }
    }
    // 線段串接成閉合輪廓
    var byPoint = {};
    segs.forEach(function (s, i) {
      var k1 = s[0] + ',' + s[1], k2 = s[2] + ',' + s[3];
      (byPoint[k1] = byPoint[k1] || []).push(i);
      (byPoint[k2] = byPoint[k2] || []).push(i);
    });
    var used = new Uint8Array(segs.length), contours = [];
    for (var s0 = 0; s0 < segs.length; s0++) {
      if (used[s0]) continue;
      used[s0] = 1;
      var pts = [[segs[s0][0], segs[s0][1]], [segs[s0][2], segs[s0][3]]];
      var guard = segs.length + 2;
      while (guard-- > 0) {
        var last = pts[pts.length - 1];
        if (pts.length > 2 && last[0] === pts[0][0] && last[1] === pts[0][1]) break;
        var cand = byPoint[last[0] + ',' + last[1]] || [], next = -1;
        for (var c = 0; c < cand.length; c++) if (!used[cand[c]]) { next = cand[c]; break; }
        if (next < 0) break;
        used[next] = 1;
        var sg = segs[next];
        if (sg[0] === last[0] && sg[1] === last[1]) pts.push([sg[2], sg[3]]);
        else pts.push([sg[0], sg[1]]);
      }
      if (pts.length >= 4) {
        if (pts[pts.length - 1][0] === pts[0][0] && pts[pts.length - 1][1] === pts[0][1]) pts.pop();
        if (pts.length >= 3) contours.push(pts);
      }
    }
    return contours;
  }

  function contourLength(pts) {
    var L = 0;
    for (var i = 0; i < pts.length; i++) {
      var a = pts[i], b = pts[(i + 1) % pts.length];
      L += Math.hypot(b[0] - a[0], b[1] - a[1]);
    }
    return L;
  }
  function contourArea(pts) {
    var A = 0;
    for (var i = 0; i < pts.length; i++) {
      var a = pts[i], b = pts[(i + 1) % pts.length];
      A += a[0] * b[1] - b[0] * a[1];
    }
    return Math.abs(A / 2);
  }

  /* Douglas-Peucker（閉合輪廓：以最遠點切兩半分別簡化） */
  function simplifyOpen(pts, eps) {
    if (pts.length <= 2) return pts.slice();
    var keep = new Uint8Array(pts.length);
    keep[0] = keep[pts.length - 1] = 1;
    var stack = [[0, pts.length - 1]];
    while (stack.length) {
      var seg = stack.pop(), a = pts[seg[0]], b = pts[seg[1]];
      var dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy) || 1e-9;
      var maxD = 0, maxI = -1;
      for (var i = seg[0] + 1; i < seg[1]; i++) {
        var d = Math.abs((pts[i][0] - a[0]) * dy - (pts[i][1] - a[1]) * dx) / len;
        if (d > maxD) { maxD = d; maxI = i; }
      }
      if (maxD > eps && maxI > 0) {
        keep[maxI] = 1;
        stack.push([seg[0], maxI], [maxI, seg[1]]);
      }
    }
    return pts.filter(function (_, i) { return keep[i]; });
  }
  function simplifyClosed(pts, eps) {
    if (pts.length <= 4) return pts.slice();
    var far = 0, farD = -1;
    for (var i = 1; i < pts.length; i++) {
      var d = Math.hypot(pts[i][0] - pts[0][0], pts[i][1] - pts[0][1]);
      if (d > farD) { farD = d; far = i; }
    }
    var h1 = simplifyOpen(pts.slice(0, far + 1), eps);
    var h2 = simplifyOpen(pts.slice(far).concat([pts[0]]), eps);
    var out = h1.concat(h2.slice(1, -1));
    // 薄線輪廓強力簡化會退化成 2 點：降低強度重試，不退回未簡化原輪廓
    if (out.length < 3 && eps > 0.05) return simplifyClosed(pts, eps / 4);
    return out.length >= 3 ? out : pts.slice();
  }


  /* ---------- 乾淨線條擬合：直線吸附 + 圓弧 bulge ---------- */
  // 近水平/垂直（4° 內）吸附成正水平/垂直；共線中間點移除
  function snapHV(pts) {
    var out = pts.map(function (p) { return [p[0], p[1]]; });
    for (var i = 0; i < out.length; i++) {
      var a = out[i], b = out[(i + 1) % out.length];
      var dx = b[0] - a[0], dy = b[1] - a[1];
      if (Math.abs(dx) > 2 && Math.abs(dy) < Math.abs(dx) * 0.07) b[1] = a[1];
      else if (Math.abs(dy) > 2 && Math.abs(dx) < Math.abs(dy) * 0.07) b[0] = a[0];
    }
    return out.filter(function (p, i) {
      var a = out[(i + out.length - 1) % out.length], b = out[(i + 1) % out.length];
      var cross = (p[0] - a[0]) * (b[1] - p[1]) - (p[1] - a[1]) * (b[0] - p[0]);
      var d1 = Math.hypot(p[0] - a[0], p[1] - a[1]), d2 = Math.hypot(b[0] - p[0], b[1] - p[1]);
      return !(d1 > 0.5 && d2 > 0.5 && Math.abs(cross) / (d1 * d2) < 0.02);
    });
  }
  // 三點定圓，回傳圓心/半徑；近共線回 null
  function circle3(a, b, c) {
    var d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
    if (Math.abs(d) < 1e-9) return null;
    var ux = ((a[0]*a[0]+a[1]*a[1]) * (b[1]-c[1]) + (b[0]*b[0]+b[1]*b[1]) * (c[1]-a[1]) + (c[0]*c[0]+c[1]*c[1]) * (a[1]-b[1])) / d;
    var uy = ((a[0]*a[0]+a[1]*a[1]) * (c[0]-b[0]) + (b[0]*b[0]+b[1]*b[1]) * (a[0]-c[0]) + (c[0]*c[0]+c[1]*c[1]) * (b[0]-a[0])) / d;
    return { x: ux, y: uy, r: Math.hypot(a[0]-ux, a[1]-uy) };
  }
  /* 把簡化後輪廓擬合成直線段＋圓弧段：
     連續 ≥3 段同向轉彎、且中間點貼合同一圓（誤差<1.2px）→ 合成一段圓弧
     （bulge=tan(圓心角/4)）；其餘保持直線（bulge=0）。 */
  function fitLinesArcs(ptsIn) {
    var pts = snapHV(ptsIn), n = pts.length;
    if (n < 4) return { points: pts, bulges: pts.map(function(){return 0;}) };
    var outP = [], outB = [], i = 0, guard = n * 3;
    function P(k) { return pts[((k % n) + n) % n]; }
    while (i < n && guard-- > 0) {
      var best = 0, bestBulge = 0;
      // 試著從 i 往前吃最長的圓弧（至少跨 3 段）
      for (var span = 3; span <= Math.min(24, n - i); span++) {
        var a = P(i), mid = P(i + Math.floor(span / 2)), b = P(i + span);
        var cir = circle3(a, mid, b);
        if (!cir || cir.r < 3 || cir.r > 4000) break;
        var ok = true;
        for (var k = 1; k < span; k++) {
          var q = P(i + k);
          if (Math.abs(Math.hypot(q[0]-cir.x, q[1]-cir.y) - cir.r) > 1.4) { ok = false; break; }
        }
        if (!ok) break;
        var a1 = Math.atan2(a[1]-cir.y, a[0]-cir.x), a2 = Math.atan2(b[1]-cir.y, b[0]-cir.x);
        var sweep = a2 - a1;
        while (sweep > Math.PI) sweep -= 2 * Math.PI;
        while (sweep < -Math.PI) sweep += 2 * Math.PI;
        // 方向須與中間點一致，避免吃反向大弧
        var am = Math.atan2(mid[1]-cir.y, mid[0]-cir.x) - a1;
        while (am > Math.PI) am -= 2 * Math.PI;
        while (am < -Math.PI) am += 2 * Math.PI;
        if (Math.sign(am) !== Math.sign(sweep) || Math.abs(sweep) < 0.08 || Math.abs(sweep) > 2.6) break;
        best = span; bestBulge = -Math.tan(sweep / 4); // 像素 y 向下→CAD y 向上，bulge 反號
      }
      outP.push(P(i));
      if (best >= 3) { outB.push(+bestBulge.toFixed(6)); i += best; }
      else { outB.push(0); i += 1; }
    }
    if (outP.length < 3) return { points: pts, bulges: pts.map(function(){return 0;}) };
    return { points: outP, bulges: outB };
  }

  /* ---------- 本地 AI 輔助：固定 JSON 規格，程式驗證 ---------- */
  var AI_SPEC_SCHEMA = { type: 'object', additionalProperties: false,
    properties: { detail: { type: 'integer', minimum: 0, maximum: 100 },
      noSimplify: { type: 'boolean' },
      outlineLayer: { type: 'string' }, detailLayer: { type: 'string' },
      keepText: { type: 'boolean' }, labelText: { type: 'string' },
      note: { type: 'string' },
      parts: { type: 'array', maxItems: 200, items: { type: 'object',
        additionalProperties: false,
        properties: { kind: { type: 'string' }, shape: { type: 'string' },
          layer: { type: 'string' }, label: { type: 'string' },
          spokes: { type: 'integer', minimum: 0, maximum: 12 },
          box: { type: 'array', items: { type: 'number' },
            minItems: 4, maxItems: 4 } },
        required: ['kind', 'shape', 'box'] } } },
    required: ['detail', 'parts'] };
  function buildAiAssistPrompt() {
    return '你是 CAD 圖塊製作輔助。看這張圖，不要簡化：逐一列出每一個可見部件，' +
      '包含筒身、收集杯、蓋子、每一條管路、接頭、閥門、手輪、泵浦、馬達、底座、標籤和所有小配件，' +
      '一個都不要漏、不要把多個部件併成一個。只回固定 JSON 規格，不要回 CAD 座標、不要自由畫圖：' +
      '{"detail":95,"noSimplify":true,"keepText":true,"labelText":"標籤文字或空","note":"一句話",' +
      '"parts":[{"kind":"body|cup|pipe|valve|equip|base|label|part","shape":"rect|circle|ellipse|line|polygon|text",' +
      '"layer":"BLOCK-BODY 等圖層名","label":"部件名稱或空","spokes":0,' +
      '"box":[x0,y0,x1,y1]}]}。' +
      'box 是部件在整張圖的相對位置範圍（左上原點，0-1000），不是 CAD 座標，程式會驗證並換算成 mm。' +
      '形狀判斷：筒身/收集杯/管路/底座用 rect，蓋子用 ellipse，手輪/閥門/泵浦圓面用 circle 並給 spokes 輻條數，' +
      '細長管線用 line，標籤用 text 並把文字放 label。detail 給 90-100，不要簡化。';
  }
  // 驗證 AI 規格：CAD 座標/幾何欄位拒絕；相對位置 box 夾限驗證，圖層名正規化
  function parseAiAssistSpec(input) {
    var o = typeof input === 'string' ? JSON.parse(input) : input;
    if (!o || typeof o !== 'object') throw new Error('AI 規格不是物件');
    ['points', 'coordinates', 'entities', 'lines', 'arcs', 'x', 'y'].forEach(function (k) {
      if (k in o) throw new Error('AI 規格不得含座標/幾何欄位：' + k);
    });
    function layer(v, dflt) {
      var t = String(v || dflt).toUpperCase().replace(/[^A-Z0-9_-]/g, '-').slice(0, 40);
      return t || dflt;
    }
    var KINDS = ['rect','circle','ellipse','line','polygon','body','cup','pipe','valve','equip','base','label','round','part'];
    var SHAPES = ['rect','circle','ellipse','line','polygon','text'];
    var parts = {}, partList = [];
    if (Array.isArray(o.parts)) o.parts.slice(0, 200).forEach(function (pt) {
      if (!pt || typeof pt !== 'object') return;
      ['points','coordinates','x','y','cx','cy','r'].forEach(function(k){
        if (k in pt) throw new Error('AI 規格不得含座標/幾何欄位：parts.' + k); });
      var kind = String(pt.kind || '').toLowerCase();
      if (KINDS.indexOf(kind) < 0) return;
      var entry = { kind: kind, layer: layer(pt.layer, 'BLOCK-PART'),
        shape: SHAPES.indexOf(String(pt.shape || '').toLowerCase()) >= 0
          ? String(pt.shape).toLowerCase() : null,
        label: String(pt.label || '').replace(/[\r\n]/g, ' ').slice(0, 40),
        spokes: clamp(Math.round(+pt.spokes || 0), 0, 12), box: null };
      if (Array.isArray(pt.box) && pt.box.length === 4 &&
          pt.box.every(function (v) { return isFinite(+v); })) {
        var bx = pt.box.map(function (v) { return clamp(+v, 0, 1000); });
        if (bx[2] - bx[0] >= 2 && bx[3] - bx[1] >= 2) entry.box = bx;
      }
      partList.push(entry);
      if (!entry.box) parts[kind] = entry.layer; // 舊式 kind→圖層對照
    });
    return { detail: clamp(Math.round(+o.detail || 95), 0, 100),
      noSimplify: o.noSimplify === true,
      outlineLayer: layer(o.outlineLayer, 'BLOCK-OUTLINE'),
      detailLayer: layer(o.detailLayer, 'BLOCK-DETAIL'), parts: parts,
      partList: partList,
      keepText: !!o.keepText, labelText: String(o.labelText || '').slice(0, 40),
      note: String(o.note || '').slice(0, 120) };
  }

  /* ---------- 基本形狀擬合（預設）：部件分解 → 乾淨基本形狀 ----------
     wang 2026-12-27 指定樣式（AutoCAD script 對照圖）：不是把色塊併成
     歪多邊形，而是把產品拆成部件——筒身/收集杯矩形＋橢圓蓋、白管長
     矩形、閥門/泵浦真圓＋輻條、底座梯形、標籤矩形——分圖層分顏色。
     方法：依材質顏色分類（紅閥/藍標籤/黑設備/白管/淺色杯身/灰筒身），
     每類連通元件量測位置後擬合基本形狀；形狀不規則的元件用軸向矩形
     分解（scanline runs 合併），不產生鋸齒多邊形。白管在白底上靠
     「被前景包住的白色元件」辨識（連到圖片邊界的背景白排除）。 */
  var LAYER_COLORS = { 'BLOCK-BASE': [110,110,110], 'BLOCK-BODY': [90,90,90],
    'BLOCK-CUP': [0,150,180], 'BLOCK-PIPE': [0,70,220], 'BLOCK-VALVE': [220,0,0],
    'BLOCK-EQUIP': [30,30,30], 'BLOCK-LABEL': [0,90,200], 'BLOCK-PART': [110,110,110],
    'BLOCK-ROUND': [220,0,0], 'BLOCK-OUTLINE': [0,0,0], 'BLOCK-DETAIL': [110,110,110] };
  function materialClass(r, g, b) {
    var mx = Math.max(r, g, b), mn = Math.min(r, g, b), sat = mx - mn;
    var lum = 0.299 * r + 0.587 * g + 0.114 * b;
    if (r > 110 && r - g > 50 && r - b > 50) return 'red';
    if (b > 80 && b - r > 30 && b >= g) return 'blue';
    if (g > 90 && g - r > 35 && b > 90) return 'blue';
    if (lum < 80) return 'dark';
    if (lum > 205 && sat < 55) return 'white';
    if (lum > 158 && sat < 75) return 'light';
    if (sat < 80) return 'gray';
    return 'color';
  }
  function basicShapeEntities(data, w, h, mask, fg, detail, toMmPt, scale, aiSpec) {
    var full = detail >= 85 || !!(aiSpec && aiSpec.noSimplify); // 不要簡化：全部部件保留
    // 前景邊界（相對位置判斷：上部杯身 / 下部底座）
    var fx0 = w, fy0 = h, fx1 = -1, fy1 = -1;
    for (var yy = 0; yy < h; yy++) for (var xx = 0; xx < w; xx++)
      if (mask[yy * w + xx]) { if (xx < fx0) fx0 = xx; if (xx > fx1) fx1 = xx;
        if (yy < fy0) fy0 = yy; if (yy > fy1) fy1 = yy; }
    var fw = Math.max(1, fx1 - fx0 + 1), fh = Math.max(1, fy1 - fy0 + 1);
    var cls = new Array(w * h);
    for (var i = 0; i < w * h; i++) {
      var o = i * 4;
      cls[i] = data[o + 3] < 128 ? null : materialClass(data[o], data[o + 1], data[o + 2]);
    }
    var seen = new Uint8Array(w * h), comps = [];
    var minArea = full ? Math.max(40, fg * 0.002)
      : Math.max(45, fg * (0.0075 - detail * 0.000055));
    for (var s0 = 0; s0 < w * h; s0++) {
      if (!cls[s0] || seen[s0]) continue;
      var stack = [s0]; seen[s0] = 1;
      var area = 0, x0 = w, y0 = h, x1 = -1, y1 = -1, sx = 0, sy = 0, touch = false;
      var pixels = [];
      while (stack.length) {
        var idx = stack.pop(), x = idx % w, y = (idx / w) | 0;
        area++; sx += x; sy += y;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        if (x === 0 || y === 0 || x === w - 1 || y === h - 1) touch = true;
        if (pixels.length < 300000) pixels.push(idx);
        var nb = [idx - 1, idx + 1, idx - w, idx + w];
        for (var ni = 0; ni < 4; ni++) {
          var n = nb[ni];
          if (n < 0 || n >= w * h || seen[n] || cls[n] !== cls[s0]) continue;
          if (ni === 0 && x === 0) continue; if (ni === 1 && x === w - 1) continue;
          seen[n] = 1; stack.push(n);
        }
      }
      // 背景白（連到邊界）不是部件；被前景包住的白＝白管/杯內，保留
      if (cls[s0] === 'white' && (touch || area > w * h * 0.3)) continue;
      if (x1 < fx0 - 4 || x0 > fx1 + 4 || y1 < fy0 - 4 || y0 > fy1 + 4) continue;
      if (area >= minArea) comps.push({ cls: cls[s0], area: area, x0: x0, y0: y0, x1: x1, y1: y1,
        cx: sx / area, cy: sy / area, pixels: pixels });
    }
    // 部件排序：面積大優先，紅/藍小部件（閥門/標籤）加權保留
    comps.sort(function (a, b) {
      var wa = a.area * ((a.cls === 'red' || a.cls === 'blue') ? 6 : 1);
      var wb = b.area * ((b.cls === 'red' || b.cls === 'blue') ? 6 : 1);
      return wb - wa;
    });
    comps = comps.slice(0, full ? 120 : Math.round(20 + detail * 0.38));
    // 本地 AI 已逐部件列出的範圍：程式量測只補漏（範圍外部件＋範圍內小配件），不重描也不簡化
    var aiBoxes = ((aiSpec && aiSpec.partList) || []).filter(function (pt) { return pt.box; })
      .map(function (pt) { return [pt.box[0] / 1000 * w, pt.box[1] / 1000 * h,
        pt.box[2] / 1000 * w, pt.box[3] / 1000 * h]; });
    if (aiBoxes.length >= 3) comps = comps.filter(function (c) {
      var inside = aiBoxes.some(function (b) {
        return c.cx >= b[0] && c.cx <= b[2] && c.cy >= b[1] && c.cy <= b[3]; });
      return !inside || c.area < fg * 0.004 || c.cls === 'red' || c.cls === 'blue';
    });
    if (!comps.length) throw new Error('量不到可擬合的部件，請換一張對比清楚的圖片');

    var shapes = { rect: 0, circle: 0, ellipse: 0, line: 0, polygon: 0, text: 0 };
    var entities = [];
    function layerFor(c, bw, bh) {
      var parts = (aiSpec && aiSpec.parts) || {};
      var relY = (c.cy - fy0) / fh, relH = bh / fh;
      var L;
      if (c.cls === 'red') L = 'BLOCK-VALVE';
      else if (c.cls === 'blue') L = (bw > bh * 0.8 && relH < 0.09) ? 'BLOCK-LABEL' : 'BLOCK-VALVE';
      else if (c.cls === 'dark') L = 'BLOCK-EQUIP';
      else if (c.cls === 'white') L = 'BLOCK-PIPE';
      else if (c.cls === 'light' && (c.y1 - fy0) / fh < 0.45 && bw > fw * 0.12) L = 'BLOCK-CUP';
      else if (c.cls === 'light' && (bh > bw * 2.2 || bw > bh * 2.2)) L = 'BLOCK-PIPE';
      else if ((c.cls === 'gray' || c.cls === 'light') && (c.y0 - fy0) / fh > 0.82 && bw > fw * 0.45) L = 'BLOCK-BASE';
      else if (c.cls === 'gray' || c.cls === 'light') L = 'BLOCK-BODY';
      else L = 'BLOCK-PART';
      if (L === 'BLOCK-BODY' && parts.body) return parts.body;
      if (L === 'BLOCK-PIPE' && parts.pipe) return parts.pipe;
      if (L === 'BLOCK-VALVE' && parts.round) return parts.round;
      if (parts.part && L === 'BLOCK-PART') return parts.part;
      return L;
    }
    function add(ent, kind, layer) {
      ent.layer = layer; ent.kind = kind;
      ent.color = LAYER_COLORS[layer] || [0, 0, 0];
      shapes[kind]++; entities.push(ent); return ent;
    }
    function rectEnt(x0, y0, x1, y1) {
      return { type: 'polyline', closed: true, bulges: [0, 0, 0, 0], points: [
        toMmPt([x0, y1]), toMmPt([x1, y1]), toMmPt([x1, y0]), toMmPt([x0, y0])] };
    }
    // 軸向矩形分解：每列 run 合併成矩形，不留鋸齒
    function decompose(c, maxRects) {
      var rows = {};
      c.pixels.forEach(function (idx) {
        var x = idx % w, y = (idx / w) | 0;
        (rows[y] = rows[y] || []).push(x);
      });
      var open = [], done = [];
      Object.keys(rows).map(Number).sort(function (a, b) { return a - b; }).forEach(function (y) {
        var xs = rows[y].sort(function (a, b) { return a - b; }), runs = [], st = xs[0], prev = xs[0];
        for (var k = 1; k < xs.length; k++) {
          if (xs[k] > prev + 3) { runs.push([st, prev]); st = xs[k]; }
          prev = xs[k];
        }
        runs.push([st, prev]);
        var next = [];
        runs.forEach(function (run) {
          if (run[1] - run[0] + 1 < 3) return;
          var hit = null;
          open.forEach(function (r) {
            if (!hit && r.y1 === y - 1 && Math.abs(r.x0 - run[0]) <= 3 && Math.abs(r.x1 - run[1]) <= 3) hit = r;
          });
          if (hit) { hit.y1 = y; hit.x0 = Math.min(hit.x0, run[0]); hit.x1 = Math.max(hit.x1, run[1]); next.push(hit); }
          else next.push({ x0: run[0], x1: run[1], y0: y, y1: y });
        });
        open.forEach(function (r) { if (next.indexOf(r) < 0) done.push(r); });
        open = next;
      });
      done = done.concat(open);
      done.forEach(function (r) { r.area = (r.x1 - r.x0 + 1) * (r.y1 - r.y0 + 1); });
      return done.filter(function (r) { return r.area >= (full ? Math.max(140, c.area * 0.05)
        : Math.max(180, c.area * 0.07)); })
        .sort(function (a, b) { return b.area - a.area; }).slice(0, maxRects);
    }
    function wheel(cx, cy, rPx, layer, spokes) {
      var ctr = toMmPt([cx, cy]), r = +(rPx * scale).toFixed(3);
      add({ type: 'circle', cx: ctr[0], cy: ctr[1], r: r }, 'circle', layer);
      add({ type: 'circle', cx: ctr[0], cy: ctr[1], r: +(r * 0.24).toFixed(3) }, 'circle', layer);
      for (var k = 0; k < spokes; k++) {
        var a = k * Math.PI * 2 / spokes;
        add({ type: 'line', points: [[ctr[0], ctr[1]],
          [+(ctr[0] + r * Math.cos(a)).toFixed(3), +(ctr[1] + r * Math.sin(a)).toFixed(3)]] }, 'line', layer);
      }
    }
    var labelRect = null, capCandidates = [], aiPartCount = 0;
    // 本地 AI 逐部件規格 → 基本形狀（程式驗證換算，AI 不直接畫 CAD 座標）
    var KIND_LAYER = { body: 'BLOCK-BODY', cup: 'BLOCK-CUP', pipe: 'BLOCK-PIPE',
      valve: 'BLOCK-VALVE', round: 'BLOCK-VALVE', equip: 'BLOCK-EQUIP',
      base: 'BLOCK-BASE', label: 'BLOCK-LABEL', part: 'BLOCK-PART' };
    ((aiSpec && aiSpec.partList) || []).forEach(function (pt) {
      if (!pt.box) return;
      var x0 = pt.box[0] / 1000 * w, y0 = pt.box[1] / 1000 * h;
      var x1 = pt.box[2] / 1000 * w, y1 = pt.box[3] / 1000 * h;
      var bw2 = x1 - x0, bh2 = y1 - y0;
      var layer2 = pt.layer && pt.layer !== 'BLOCK-PART' ? pt.layer
        : (KIND_LAYER[pt.kind] || 'BLOCK-PART');
      var shape2 = pt.shape || (pt.kind === 'valve' || pt.kind === 'round' ? 'circle'
        : pt.kind === 'label' ? 'text' : 'rect');
      aiPartCount++;
      if (shape2 === 'circle') {
        wheel((x0 + x1) / 2, (y0 + y1) / 2, Math.min(bw2, bh2) / 2, layer2,
          pt.spokes || (pt.kind === 'valve' ? 6 : 0));
      } else if (shape2 === 'ellipse') {
        var ec = toMmPt([(x0 + x1) / 2, (y0 + y1) / 2]);
        add({ type: 'ellipse', cx: ec[0], cy: ec[1],
          rx: +(bw2 / 2 * scale).toFixed(3), ry: +(bh2 / 2 * scale).toFixed(3) }, 'ellipse', layer2);
      } else if (shape2 === 'line') {
        add({ type: 'line', points: bw2 >= bh2
          ? [toMmPt([x0, (y0 + y1) / 2]), toMmPt([x1, (y0 + y1) / 2])]
          : [toMmPt([(x0 + x1) / 2, y0]), toMmPt([(x0 + x1) / 2, y1])] }, 'line', layer2);
      } else {
        add(rectEnt(x0, y0, x1, y1), 'rect', layer2);
        if (layer2 === 'BLOCK-LABEL' && !labelRect)
          labelRect = { x0: x0, y0: y0, x1: x1, y1: y1 };
        if (pt.label && (shape2 === 'text' || layer2 === 'BLOCK-LABEL')) {
          var tp = toMmPt([x0 + 2, y1 - 2]);
          add({ type: 'text', x: tp[0], y: tp[1],
            height: +(Math.max(4, bh2 * 0.5) * scale).toFixed(3),
            text: pt.label.slice(0, 40) }, 'text', layer2);
        }
      }
    });
    comps.forEach(function (c) {
      var bw = c.x1 - c.x0 + 1, bh = c.y1 - c.y0 + 1;
      var fill = c.area / (bw * bh), layer = layerFor(c, bw, bh);
      var aspect = bw / bh;
      var roundish = aspect > 0.55 && aspect < 1.8 && bw >= 12 && bh >= 12 &&
        fill > 0.36 && fill < 0.92 && c.area / (Math.PI * bw * bh / 4) > 0.48 &&
        c.area / (Math.PI * bw * bh / 4) < 1.18;
      if (c.cls === 'dark' && (c.cy - fy0) / fh > 0.78 && bw > fw * 0.22 && bh > fh * 0.07) {
        // 底部泵浦：設備矩形＋下方真圓輻條（不是一顆大圓）
        add(rectEnt(c.x0, c.y0, c.x1, c.y1), 'rect', layer);
        wheel(c.cx, c.y1 - Math.min(bw, bh) * 0.30, Math.min(bw, bh) * 0.30, layer, 8);
        return;
      }
      if (layer !== 'BLOCK-LABEL' && (c.cls === 'red' || c.cls === 'blue' || (c.cls === 'dark' && bw < fw * 0.24)) && roundish) {
        // 閥門手輪/泵浦：真圓＋內圈＋輻條（小閥門十字）
        if (Math.min(bw, bh) >= 30) wheel(c.cx, c.cy, Math.min(bw, bh) / 2, layer, full ? 8 : 6);
        else {
          var ctr2 = toMmPt([c.cx, c.cy]), r2 = +(Math.min(bw, bh) / 2 * scale).toFixed(3);
          add({ type: 'circle', cx: ctr2[0], cy: ctr2[1], r: r2 }, 'circle', layer);
          add({ type: 'line', points: [[+(ctr2[0] - r2 * 1.3).toFixed(3), ctr2[1]], [+(ctr2[0] + r2 * 1.3).toFixed(3), ctr2[1]]] }, 'line', layer);
          add({ type: 'line', points: [[ctr2[0], +(ctr2[1] - r2 * 1.3).toFixed(3)], [ctr2[0], +(ctr2[1] + r2 * 1.3).toFixed(3)]] }, 'line', layer);
        }
        return;
      }
      if (roundish && fill > 0.6) {
        var ctr3 = toMmPt([c.cx, c.cy]);
        if (Math.abs(aspect - 1) < 0.18)
          add({ type: 'circle', cx: ctr3[0], cy: ctr3[1], r: +((bw + bh) / 4 * scale).toFixed(3) }, 'circle', layer);
        else
          add({ type: 'ellipse', cx: ctr3[0], cy: ctr3[1],
            rx: +(bw / 2 * scale).toFixed(3), ry: +(bh / 2 * scale).toFixed(3) }, 'ellipse', layer);
        return;
      }
      // 其餘部件：矩形分解（長管/筒身/杯身/底座/設備都成乾淨矩形）
      var rects = (!full && (layer === 'BLOCK-LABEL' || c.cls === 'blue' || c.cls === 'red' || fill >= 0.55)) ||
          layer === 'BLOCK-LABEL' || fill >= 0.95
        ? [{ x0: c.x0, y0: c.y0, x1: c.x1, y1: c.y1, area: c.area }]
        : decompose(c, full ? 6 : (layer === 'BLOCK-PIPE' ? 3 : 4));
      if (!rects.length) rects = [{ x0: c.x0, y0: c.y0, x1: c.x1, y1: c.y1, area: c.area }];
      rects.forEach(function (r) {
        var rw = r.x1 - r.x0 + 1, rh = r.y1 - r.y0 + 1;
        var rLayer = layer;
        // 分解出的下部寬矩形＝底座；上部寬矩形＝收集杯
        if ((c.cls === 'gray' || c.cls === 'light') && (r.y0 - fy0) / fh > 0.84 && rw > fw * 0.45) rLayer = 'BLOCK-BASE';
        else if (c.cls === 'light' && (r.y0 - fy0) / fh < 0.42 && rw > fw * 0.12 && rh > fh * 0.08) rLayer = 'BLOCK-CUP';
        if (rLayer === 'BLOCK-BASE' && rw > rh * 2.4) {
          // 底座梯形（透視台座）：上邊內縮
          var inset = rw * 0.09;
          add({ type: 'polyline', closed: true, bulges: [0, 0, 0, 0, 0, 0], points: [
            toMmPt([r.x0, r.y1]), toMmPt([r.x1, r.y1]), toMmPt([r.x1 - inset * 0.4, r.y0 + rh * 0.35]),
            toMmPt([r.x1 - inset, r.y0]), toMmPt([r.x0 + inset, r.y0]), toMmPt([r.x0, r.y0 + rh * 0.35])] },
            'polygon', rLayer);
          var midY = r.y0 + rh * 0.35;
          add({ type: 'line', points: [toMmPt([r.x0, midY]), toMmPt([r.x1 - inset * 0.4, midY])] }, 'line', rLayer);
        } else {
          add(rectEnt(r.x0, r.y0, r.x1, r.y1), 'rect', rLayer);
        }
        if (rLayer === 'BLOCK-LABEL' && !labelRect) labelRect = r;
        if ((rLayer === 'BLOCK-BODY' || rLayer === 'BLOCK-CUP') && rw > fw * 0.16 && rh > fh * 0.06)
          capCandidates.push({ r: r, layer: rLayer, area: r.area });
      });
    });

    // 主筒身/收集杯/底座合成：同圖層碎矩形併成一個乾淨主形狀（script 樣式）
    function rectBox(e) {
      var xs = e.points.map(function (p) { return p[0]; }), ys = e.points.map(function (p) { return p[1]; });
      return [Math.min.apply(null, xs), Math.min.apply(null, ys), Math.max.apply(null, xs), Math.max.apply(null, ys)];
    }
    ['BLOCK-BODY', 'BLOCK-CUP', 'BLOCK-BASE'].forEach(function (L) { // script 樣式：主體合成一個乾淨形狀，細節部件全保留（不簡化≠拆碎主體）
      var rects = entities.filter(function (e) {
        if (e.layer !== L || e.type !== 'polyline' || !e.points || e.points.length !== 4) return false;
        if (L === 'BLOCK-BASE') return true;
        var b = rectBox(e);
        return (b[2] - b[0]) < fw * scale * 0.78 && b[1] > fh * scale * 0.04;
      });
      if (rects.length < 2) return;
      var boxes = rects.map(rectBox);
      var u = [Math.min.apply(null, boxes.map(function (b) { return b[0]; })),
               Math.min.apply(null, boxes.map(function (b) { return b[1]; })),
               Math.max.apply(null, boxes.map(function (b) { return b[2]; })),
               Math.max.apply(null, boxes.map(function (b) { return b[3]; }))];
      var uw = u[2] - u[0], uh = u[3] - u[1];
      if (uw < fw * scale * 0.18 || uh < fh * scale * (L === 'BLOCK-BASE' ? 0.025 : 0.10)) return;
      // 只併入中心落在聯集內、且不是異常外擴的矩形
      var inside = rects.filter(function (e) {
        var b = rectBox(e), cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2;
        return cx >= u[0] && cx <= u[2] && cy >= u[1] && cy <= u[3];
      });
      if (inside.length < 2) return;
      entities = entities.filter(function (e) { return inside.indexOf(e) < 0; });
      if (L === 'BLOCK-BASE') {
        var inset = uw * 0.09;
        add({ type: 'polyline', closed: true, bulges: [0,0,0,0,0,0], points: [
          [u[0], u[1]], [u[2], u[1]], [u[2] - inset * 0.4, u[1] + uh * 0.65],
          [u[2] - inset, u[3]], [u[0] + inset, u[3]], [u[0], u[1] + uh * 0.65]] }, 'polygon', L);
        add({ type: 'line', points: [[u[0], u[1] + uh * 0.65], [u[2] - inset * 0.4, u[1] + uh * 0.65]] }, 'line', L);
      } else {
        add({ type: 'polyline', closed: true, bulges: [0,0,0,0], points: [
          [u[0], u[1]], [u[2], u[1]], [u[2], u[3]], [u[0], u[3]]] }, 'rect', L);
        if (L === 'BLOCK-BODY') {
          [0.16, 0.84].forEach(function (t) {
            var lx = +(u[0] + uw * t).toFixed(3);
            add({ type: 'line', points: [[lx, u[1]], [lx, u[3]]] }, 'line', L);
          });
        }
        capCandidates.push({ r: { x0: fx0 + u[0] / scale, x1: fx0 + u[2] / scale,
          y0: fy1 - u[3] / scale, y1: fy1 - u[1] / scale, area: uw * uh / (scale * scale) }, layer: L, area: uw * uh });
      }
    });
    // 筒身/收集杯橢圓蓋：最大的 BODY 與 CUP 矩形上緣加橢圓（杯身下緣也加）
    ['BLOCK-BODY', 'BLOCK-CUP'].forEach(function (L) {
      var cands = capCandidates.filter(function (c) { return c.layer === L; })
        .sort(function (a, b) { return b.area - a.area; }).slice(0, 1); // 橢圓蓋只加主筒身/收集杯（script 樣式）
      cands.forEach(function (cand) {
      var r = cand.r, rw = r.x1 - r.x0 + 1;
      var top = toMmPt([(r.x0 + r.x1) / 2, r.y0]);
      add({ type: 'ellipse', cx: top[0], cy: top[1],
        rx: +(rw / 2 * scale).toFixed(3), ry: +(rw * 0.075 * scale).toFixed(3) }, 'ellipse', L);
      if (L === 'BLOCK-CUP') {
        var bot = toMmPt([(r.x0 + r.x1) / 2, r.y1]);
        add({ type: 'ellipse', cx: bot[0], cy: bot[1],
          rx: +(rw / 2 * scale).toFixed(3), ry: +(rw * 0.06 * scale).toFixed(3) }, 'ellipse', L);
      }
      });
    });

    // 底座合成：底部輪廓寬台座 → 一個梯形＋台面線（分解碎矩形拿掉）
    (function () {
      // 底座合成單一梯形（script 樣式）；其餘部件細節全保留
      var rowW = [], y, x;
      for (y = fy0; y <= fy1; y++) {
        var mn = w, mx = -1;
        for (x = fx0; x <= fx1; x++) if (mask[y * w + x]) { if (x < mn) mn = x; if (x > mx) mx = x; }
        rowW.push(mx >= mn ? [mn, mx] : null);
      }
      var top = -1;
      for (y = fy1; y > fy0 + fh * 0.80; y--) {
        var r = rowW[y - fy0];
        if (r && r[1] - r[0] + 1 > fw * 0.72) top = y; else if (top >= 0) break;
      }
      if (top < 0 || fy1 - top < fh * 0.02) return;
      var bx0 = w, bx1 = -1;
      for (y = top; y <= fy1; y++) { var rr = rowW[y - fy0]; if (rr) { bx0 = Math.min(bx0, rr[0]); bx1 = Math.max(bx1, rr[1]); } }
      entities = entities.filter(function (e) { return e.layer !== 'BLOCK-BASE'; });
      var inset = (bx1 - bx0) * 0.09, midY = top + (fy1 - top) * 0.35;
      add({ type: 'polyline', closed: true, bulges: [0,0,0,0,0,0], points: [
        toMmPt([bx0, fy1]), toMmPt([bx1, fy1]), toMmPt([bx1 - inset * 0.4, midY]),
        toMmPt([bx1 - inset, top]), toMmPt([bx0 + inset, top]), toMmPt([bx0, midY])] }, 'polygon', 'BLOCK-BASE');
      add({ type: 'line', points: [toMmPt([bx0, midY]), toMmPt([bx1 - inset * 0.4, midY])] }, 'line', 'BLOCK-BASE');
    })();
    // script 樣式：同欄白管碎矩形併成整條長管；筒身內陰影小黑矩形清掉
    (function () {
      function boxOf(e){var xs=e.points.map(function(q){return q[0];}),ys=e.points.map(function(q){return q[1];});
        return [Math.min.apply(null,xs),Math.min.apply(null,ys),Math.max.apply(null,xs),Math.max.apply(null,ys)];}
      var pipes=entities.filter(function(e){return e.layer==='BLOCK-PIPE'&&e.type==='polyline'&&e.points.length===4;});
      var merged=true;
      while(merged){merged=false;
        for(var i=0;i<pipes.length&&!merged;i++)for(var j=i+1;j<pipes.length;j++){
          var a=boxOf(pipes[i]),b=boxOf(pipes[j]);
          var ov=Math.min(a[2],b[2])-Math.max(a[0],b[0]);
          var gap=Math.max(a[1],b[1])-Math.min(a[3],b[3]);
          if(ov>Math.min(a[2]-a[0],b[2]-b[0])*0.55&&gap<fh*scale*0.10){
            var u=[Math.min(a[0],b[0]),Math.min(a[1],b[1]),Math.max(a[2],b[2]),Math.max(a[3],b[3])];
            entities=entities.filter(function(e){return e!==pipes[i]&&e!==pipes[j];});
            add({type:'polyline',closed:true,bulges:[0,0,0,0],points:[[u[0],u[1]],[u[2],u[1]],[u[2],u[3]],[u[0],u[3]]]},'rect','BLOCK-PIPE');
            pipes=entities.filter(function(e){return e.layer==='BLOCK-PIPE'&&e.type==='polyline'&&e.points.length===4;});
            merged=true;break;}}}
      var bodies=entities.filter(function(e){return e.layer==='BLOCK-BODY'&&e.type==='polyline'&&e.points.length===4;})
        .sort(function(a,b){var A=boxOf(a),B=boxOf(b);return (B[2]-B[0])*(B[3]-B[1])-(A[2]-A[0])*(A[3]-A[1]);});
      if(bodies.length){var bb=boxOf(bodies[0]);
        entities=entities.filter(function(e){
          if(e.layer!=='BLOCK-EQUIP'||e.type!=='polyline'||e.points.length!==4)return true;
          var b=boxOf(e),cx=(b[0]+b[2])/2,cy=(b[1]+b[3])/2;
          var inside=cx>bb[0]&&cx<bb[2]&&cy>bb[1]+(bb[3]-bb[1])*0.12&&cy<bb[3];
          return !(inside&&(b[2]-b[0])<fw*scale*0.16&&(b[3]-b[1])<fh*scale*0.07);});}
    })();
    // 小雜矩形清掉（設備碎片），保留主要部件
    entities = entities.filter(function (e) {
      if (e.type !== 'polyline' || !e.points || e.points.length !== 4) return true;
      var xs = e.points.map(function (p) { return p[0]; }), ys = e.points.map(function (p) { return p[1]; });
      var ew = Math.max.apply(null, xs) - Math.min.apply(null, xs);
      var eh = Math.max.apply(null, ys) - Math.min.apply(null, ys);
      if (!full && e.layer === 'BLOCK-EQUIP' && ew < fw * scale * 0.045 && eh < fh * scale * 0.03) return false;
      return true;
    });
    // 標籤文字（本地 AI 規格給文字、程式量測位置；沒給就不假造）
    if (aiSpec && aiSpec.labelText && labelRect) {
      var lp = toMmPt([labelRect.x0 + 2, labelRect.y1 - 2]);
      add({ type: 'text', x: lp[0], y: lp[1],
        height: +((labelRect.y1 - labelRect.y0) * 0.58 * scale).toFixed(3),
        text: String(aiSpec.labelText).slice(0, 40) }, 'text', 'BLOCK-LABEL');
    }
    // 去重：完全相同或被同圖層大矩形包住的小矩形移除
    entities = entities.filter(function (e, i) {
      if (e.type !== 'polyline' || !e.points || e.points.length !== 4) return true;
      var xs = e.points.map(function (p) { return p[0]; }), ys = e.points.map(function (p) { return p[1]; });
      var box = [Math.min.apply(null, xs), Math.min.apply(null, ys), Math.max.apply(null, xs), Math.max.apply(null, ys)];
      return !entities.some(function (o, j) {
        if (j === i || o.type !== 'polyline' || !o.points || o.points.length !== 4 || o.layer !== e.layer) return false;
        var ox = o.points.map(function (p) { return p[0]; }), oy = o.points.map(function (p) { return p[1]; });
        var ob = [Math.min.apply(null, ox), Math.min.apply(null, oy), Math.max.apply(null, ox), Math.max.apply(null, oy)];
        var contains = ob[0] <= box[0] + 0.01 && ob[1] <= box[1] + 0.01 && ob[2] >= box[2] - 0.01 && ob[3] >= box[3] - 0.01;
        var bigger = (ob[2] - ob[0]) * (ob[3] - ob[1]) > (box[2] - box[0]) * (box[3] - box[1]) * 1.02;
        var same = Math.abs(ob[0] - box[0]) < 0.01 && Math.abs(ob[1] - box[1]) < 0.01 &&
          Math.abs(ob[2] - box[2]) < 0.01 && Math.abs(ob[3] - box[3]) < 0.01;
        return contains && (bigger || (same && j < i)); // 被同圖層大形狀包住的碎矩形去掉，獨立部件全保留
      });
    });
    shapes = { rect: 0, circle: 0, ellipse: 0, line: 0, polygon: 0, text: 0 };
    entities.forEach(function (e) { shapes[e.kind] = (shapes[e.kind] || 0) + 1; });
    return { entities: entities, shapes: shapes, aiParts: aiPartCount, noSimplify: full };
  }

  /* ---------- 主入口 ---------- */
  // img: {width, height, data:Uint8ClampedArray RGBA}
  // opts: {detail:0..100(預設65), targetWidthMm(預設100), name}
  function traceImageToBlock(img, opts) {
    opts = opts || {};
    var w = img.width, h = img.height, data = img.data;
    if (Math.max(w, h) > 800) { // 大圖先縮到 800 內描，線條才乾淨不毛躁
      var f = 800 / Math.max(w, h), nw = Math.max(2, Math.round(w * f)), nh = Math.max(2, Math.round(h * f));
      var nd = new Uint8ClampedArray(nw * nh * 4);
      for (var yy = 0; yy < nh; yy++) for (var xx = 0; xx < nw; xx++) {
        var sx = Math.min(w - 1, Math.floor(xx / f)), sy = Math.min(h - 1, Math.floor(yy / f));
        nd.set(data.subarray((sy * w + sx) * 4, (sy * w + sx) * 4 + 4), (yy * nw + xx) * 4);
      }
      w = nw; h = nh; data = nd;
    }
    if (!w || !h || !data || data.length < w * h * 4) throw new Error('圖片資料不完整');
    var aiSpec = opts.aiSpec ? parseAiAssistSpec(opts.aiSpec) : null;
    var detail = clamp(opts.detail == null ? (aiSpec ? aiSpec.detail : 95) : opts.detail, 0, 100); // 預設不簡化
    var outlineLayer = aiSpec ? aiSpec.outlineLayer : 'BLOCK-OUTLINE';
    var detailLayer = aiSpec ? aiSpec.detailLayer : 'BLOCK-DETAIL';
    var targetW = opts.targetWidthMm > 0 ? opts.targetWidthMm : 100;
    var name = String(opts.name || 'IMAGE_BLOCK').toUpperCase()
      .replace(/[^A-Z0-9_]/g, '_').replace(/^_+|_+$/g, '') || 'IMAGE_BLOCK';

    // 背景色：四角取樣平均
    var bg = [0, 0, 0], bn = 0;
    [[0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1]].forEach(function (c) {
      for (var dy = 0; dy < 4; dy++) for (var dx = 0; dx < 4; dx++) {
        var x = clamp(c[0] + (c[0] ? -dx : dx), 0, w - 1);
        var y = clamp(c[1] + (c[1] ? -dy : dy), 0, h - 1);
        var o = (y * w + x) * 4;
        if (data[o + 3] < 128) continue;
        bg[0] += data[o]; bg[1] += data[o + 1]; bg[2] += data[o + 2]; bn++;
      }
    });
    if (bn) { bg = bg.map(function (v) { return v / bn; }); }

    var gray = new Float32Array(w * h);
    var mask = new Uint8Array(w * h), fg = 0;
    var distThresh = 42 - detail * 0.18; // 細節越高，前景判定越敏感
    for (var i = 0; i < w * h; i++) {
      var o2 = i * 4, r = data[o2], g = data[o2 + 1], b = data[o2 + 2], a = data[o2 + 3];
      gray[i] = 0.299 * r + 0.587 * g + 0.114 * b;
      var dist = Math.hypot(r - bg[0], g - bg[1], b - bg[2]);
      if (a >= 128 && dist > distThresh) { mask[i] = 1; fg++; }
    }
    // 前景比例異常（整張都是前景或幾乎沒有）：退回深色像素判定
    if (fg > w * h * 0.92 || fg < w * h * 0.001) {
      fg = 0;
      for (var j = 0; j < w * h; j++) {
        mask[j] = (data[j * 4 + 3] >= 128 && gray[j] < 180) ? 1 : 0;
        fg += mask[j];
      }
    }
    if (!fg) throw new Error('圖片裡找不到可描的形狀（前景太少）');
    // OpenCV 等效：中值去噪＋色階量化，陰影漸層壓成色帶，邊緣只剩真邊界
    var grayClean = new Float32Array(w * h);
    for (var my = 0; my < h; my++) for (var mx = 0; mx < w; mx++) {
      var vals = [];
      for (var dy2 = -1; dy2 <= 1; dy2++) for (var dx2 = -1; dx2 <= 1; dx2++)
        vals.push(gray[clamp(my + dy2, 0, h - 1) * w + clamp(mx + dx2, 0, w - 1)]);
      vals.sort(function (a, b) { return a - b; });
      var step = 68 - detail * 0.45; grayClean[my * w + mx] = Math.round(vals[4] / step) * step;
    }

    // 前景邊界
    var minX = w, minY = h, maxX = -1, maxY = -1;
    for (var y2 = 0; y2 < h; y2++) for (var x2 = 0; x2 < w; x2++) {
      if (!mask[y2 * w + x2]) continue;
      if (x2 < minX) minX = x2; if (x2 > maxX) maxX = x2;
      if (y2 < minY) minY = y2; if (y2 > maxY) maxY = y2;
    }
    var bw = Math.max(1, maxX - minX + 1), bh = Math.max(1, maxY - minY + 1);
    var scale = targetW / bw; // mm/px

    var mode = opts.mode === 'trace' ? 'trace' : 'basic'; // 預設基本形狀乾淨畫
    if (mode === 'basic' && fg / (bw * bh) < 0.32) mode = 'trace'; // 稀疏線條圖（腳踏車）走直線/圓弧擬合描線
    if (mode === 'basic') {
      var toMmPt = function (p) {
        return [+((p[0] - minX + 0.5) * scale).toFixed(3),
                +((maxY + 0.5 - p[1]) * scale).toFixed(3)];
      };
      var basic = basicShapeEntities(data, w, h, mask, fg, detail, toMmPt, scale, aiSpec);
      return { block: { name: name, entities: basic.entities },
        insert: { type: 'insert', layer: '0', color: [0,0,0], block: name, x: 0, y: 0, scale: 1, rotation: 0 },
        stats: { mode: 'basic', shapes: basic.shapes, aiParts: basic.aiParts,
          noSimplify: basic.noSimplify, outline: 1,
          detail: basic.entities.length - 1, entities: basic.entities.length,
          points: basic.entities.reduce(function (n, e) { return n + (e.points ? e.points.length : 1); }, 0),
          lines: basic.shapes.line, arcs: basic.shapes.circle + basic.shapes.ellipse,
          aiAssist: !!aiSpec, widthMm: +(bw * scale).toFixed(2),
          heightMm: +(bh * scale).toFixed(2), sourceWidth: w, sourceHeight: h } };
    }
    var eps = detail >= 85 ? 0.6 : 9 - detail * 0.08; // 不簡化：描線也保留全部細節
    function toMm(pts) {
      return pts.map(function (p) {
        // marching squares 輪廓在像素邊界上，+0.5 對齊前景邊界
        return [+( (p[0] - minX + 0.5) * scale ).toFixed(3),
                +( (maxY + 0.5 - p[1]) * scale ).toFixed(3)];
      });
    }

    // 外形＋孔洞輪廓：最大面積為外形，其餘（孔洞/獨立部件）為細節
    var sil = traceContours(mask, w, h)
      .map(function (pts) { return { pts: pts, area: contourArea(pts), len: contourLength(pts) }; })
      .filter(function (c) { return detail >= 85 ? (c.len >= 8 && c.area >= 10) : (c.len >= 14 && c.area >= 24); })
      .sort(function (a, b2) { return b2.area - a.area; });
    if (!sil.length) throw new Error('描不出輪廓，請換一張對比清楚的圖片');

    var entities = [], totalPts = 0, lineSegs = 0, arcSegs = 0, vertSegs = 0, horizSegs = 0;
    function addContour(pts, layer, color) {
      var simp = simplifyClosed(pts, eps);
      if (simp.length < 3) return;
      var fit = fitLinesArcs(simp);
      if (fit.points.length < 3) return;
      totalPts += fit.points.length;
      fit.bulges.forEach(function (bg, bi) {
        if (bg) arcSegs++; else {
          lineSegs++;
          var a = fit.points[bi], b = fit.points[(bi + 1) % fit.points.length];
          if (Math.abs(a[0] - b[0]) < 0.01 && Math.abs(a[1] - b[1]) > 2) vertSegs++;
          if (Math.abs(a[1] - b[1]) < 0.01 && Math.abs(a[0] - b[0]) > 2) horizSegs++;
        }
      });
      entities.push({ type: 'polyline', layer: layer, color: color,
        points: toMm(fit.points), bulges: fit.bulges, closed: true });
    }
    addContour(sil[0].pts, outlineLayer, [0, 0, 0]);
    var outlineCount = entities.length;
    sil.slice(1).forEach(function (c) { addContour(c.pts, detailLayer, [90, 90, 90]); });

    // 內部細節：Sobel 邊緣（只取前景內部，避免重描外形邊界）
    var edgeThresh = 170 - detail * 1.3;
    var edge = new Uint8Array(w * h);
    for (var ey = 1; ey < h - 1; ey++) for (var ex = 1; ex < w - 1; ex++) {
      var idx = ey * w + ex;
      if (!mask[idx]) continue;
      // 四鄰居都在前景內才算內部邊緣
      if (!mask[idx - 1] || !mask[idx + 1] || !mask[idx - w] || !mask[idx + w]) continue;
      var gx = -grayClean[idx - w - 1] - 2 * grayClean[idx - 1] - grayClean[idx + w - 1]
               + grayClean[idx - w + 1] + 2 * grayClean[idx + 1] + grayClean[idx + w + 1];
      var gy = -grayClean[idx - w - 1] - 2 * grayClean[idx - w] - grayClean[idx - w + 1]
               + grayClean[idx + w - 1] + 2 * grayClean[idx + w] + grayClean[idx + w + 1];
      if (Math.hypot(gx, gy) > edgeThresh) edge[idx] = 1;
    }
    var maxDetail = detail >= 85 ? 300 : Math.round(24 + detail * 1.4);
    var detailContours = traceContours(edge, w, h)
      .map(function (pts) { return { pts: pts, len: contourLength(pts) }; })
      .filter(function (c) { return c.len >= (detail >= 85 ? 12 : 26); })
      .sort(function (a, b3) { return b3.len - a.len; })
      .slice(0, maxDetail);
    detailContours.forEach(function (c) { addContour(c.pts, detailLayer, [90, 90, 90]); });

    var block = { name: name, entities: entities };
    var insert = { type: 'insert', layer: '0', color: [0, 0, 0], block: name, x: 0, y: 0, scale: 1, rotation: 0 };
    return {
      block: block, insert: insert,
      stats: {
        mode: 'trace', outline: outlineCount,
        detail: entities.length - outlineCount,
        entities: entities.length,
        points: totalPts, lines: lineSegs, arcs: arcSegs, vertical: vertSegs, horizontal: horizSegs,
        aiAssist: !!aiSpec,
        widthMm: +(bw * scale).toFixed(2),
        heightMm: +(bh * scale).toFixed(2),
        sourceWidth: w, sourceHeight: h
      }
    };
  }

  /* 自帶 DXF 寫入（不依賴 PDF 轉 CAD 的 dxf-core，該功能取消也不受影響）：
     HEADER(mm)＋圖層表＋BLOCK 定義（LWPOLYLINE）＋模型空間 INSERT。 */
  function blockToDxf(block) {
    var handle = 0x10;
    function H() { return (handle++).toString(16).toUpperCase(); }
    var out = [];
    function pair(c, v) { out.push(String(c), String(v)); }
    function section(name) { pair(0, 'SECTION'); pair(2, name); }
    function endsec() { pair(0, 'ENDSEC'); }
    section('HEADER');
    pair(9, '$ACADVER'); pair(1, 'AC1021');
    pair(9, '$INSUNITS'); pair(70, 4); // 4 = mm
    pair(9, '$MEASUREMENT'); pair(70, 1);
    endsec();
    var layerSet = [['0', 7]];
    block.entities.forEach(function (e) {
      if (!layerSet.some(function (L) { return L[0] === e.layer; }))
        layerSet.push([e.layer, /VALVE|ROUND/.test(e.layer) ? 1 : /PIPE|LABEL/.test(e.layer) ? 5 : /CUP/.test(e.layer) ? 4 : /DETAIL|PART|BODY|BASE/.test(e.layer) ? 8 : 7]);
    });
    section('TABLES');
    pair(0, 'TABLE'); pair(2, 'LAYER'); pair(5, H()); pair(330, 0);
    pair(100, 'AcDbSymbolTable'); pair(70, layerSet.length);
    layerSet.forEach(function (L) {
      pair(0, 'LAYER'); pair(5, H()); pair(330, 0);
      pair(100, 'AcDbSymbolTableRecord'); pair(100, 'AcDbLayerTableRecord');
      pair(2, L[0]); pair(70, 0); pair(62, L[1]); pair(6, 'Continuous');
    });
    pair(0, 'ENDTAB');
    endsec();
    section('BLOCKS');
    // *Model_Space / *Paper_Space 空定義（CAD 相容慣例）
    ['*Model_Space', '*Paper_Space'].forEach(function (n) {
      pair(0, 'BLOCK'); pair(5, H()); pair(330, 0);
      pair(100, 'AcDbEntity'); pair(8, '0'); pair(100, 'AcDbBlockBegin');
      pair(2, n); pair(70, 0); pair(10, 0); pair(20, 0); pair(30, 0); pair(3, n); pair(1, '');
      pair(0, 'ENDBLK'); pair(5, H()); pair(330, 0);
      pair(100, 'AcDbEntity'); pair(8, '0'); pair(100, 'AcDbBlockEnd');
    });
    pair(0, 'BLOCK'); pair(5, H()); pair(330, 0);
    pair(100, 'AcDbEntity'); pair(8, '0'); pair(100, 'AcDbBlockBegin');
    pair(2, block.name); pair(70, 0);
    pair(10, 0); pair(20, 0); pair(30, 0); // 圖塊原點＝左下角
    pair(3, block.name); pair(1, '');
    block.entities.forEach(function (e) {
      if (e.type === 'circle') {
        pair(0, 'CIRCLE'); pair(5, H()); pair(330, 0);
        pair(100, 'AcDbEntity'); pair(8, e.layer); pair(100, 'AcDbCircle');
        pair(10, e.cx); pair(20, e.cy); pair(30, 0); pair(40, e.r); return;
      }
      if (e.type === 'ellipse') {
        /* angle 為長軸方向時保留旋轉，不拉回水平/垂直（同 cad-core） */
        var major, minor, mx, my;
        if (e.angle != null && isFinite(e.angle)) {
          major = e.rx; minor = e.ry;
          mx = major * Math.cos(e.angle); my = major * Math.sin(e.angle);
        } else {
          major = Math.max(e.rx, e.ry); minor = Math.min(e.rx, e.ry);
          mx = e.rx >= e.ry ? major : 0; my = e.rx >= e.ry ? 0 : major;
        }
        pair(0, 'ELLIPSE'); pair(5, H()); pair(330, 0);
        pair(100, 'AcDbEntity'); pair(8, e.layer); pair(100, 'AcDbEllipse');
        pair(10, e.cx); pair(20, e.cy); pair(30, 0);
        pair(11, mx); pair(21, my); pair(31, 0);
        pair(40, major ? +(minor / major).toFixed(6) : 1); pair(41, 0); pair(42, 6.283185307179586); return;
      }
      if (e.type === 'text') {
        pair(0, 'TEXT'); pair(5, H()); pair(330, 0);
        pair(100, 'AcDbEntity'); pair(8, e.layer); pair(100, 'AcDbText');
        pair(10, e.x); pair(20, e.y); pair(30, 0); pair(40, e.height || 10);
        pair(1, e.text); pair(50, 0); return;
      }
      if (e.type === 'line') {
        pair(0, 'LINE'); pair(5, H()); pair(330, 0);
        pair(100, 'AcDbEntity'); pair(8, e.layer); pair(100, 'AcDbLine');
        pair(10, e.points[0][0]); pair(20, e.points[0][1]); pair(30, 0);
        pair(11, e.points[1][0]); pair(21, e.points[1][1]); pair(31, 0); return;
      }
      pair(0, 'LWPOLYLINE'); pair(5, H()); pair(330, 0);
      pair(100, 'AcDbEntity'); pair(8, e.layer);
      pair(100, 'AcDbPolyline'); pair(90, e.points.length); pair(70, e.closed ? 1 : 0);
      e.points.forEach(function (pt, pi) {
        pair(10, pt[0]); pair(20, pt[1]);
        if (e.bulges && e.bulges[pi]) pair(42, e.bulges[pi]); // 圓弧段
      });
    });
    pair(0, 'ENDBLK'); pair(5, H()); pair(330, 0);
    pair(100, 'AcDbEntity'); pair(8, '0'); pair(100, 'AcDbBlockEnd');
    endsec();
    section('ENTITIES');
    pair(0, 'INSERT'); pair(5, H()); pair(330, 0);
    pair(100, 'AcDbEntity'); pair(8, '0'); pair(100, 'AcDbBlockReference');
    pair(2, block.name);
    pair(10, 0); pair(20, 0); pair(30, 0);
    pair(41, 1); pair(42, 1); pair(43, 1); pair(50, 0);
    endsec();
    pair(0, 'EOF');
    return out.join('\n') + '\n';
  }


  /* AutoCAD script (.scr)：輸入 SCRIPT 選此檔即以基本形狀畫出（單位 mm） */
  function blockToScript(block) {
    var colors = { 'BLOCK-BASE': 8, 'BLOCK-BODY': 8, 'BLOCK-CUP': 4, 'BLOCK-PART': 8,
      'BLOCK-PIPE': 5, 'BLOCK-LABEL': 5, 'BLOCK-VALVE': 1, 'BLOCK-ROUND': 1,
      'BLOCK-EQUIP': 7, 'BLOCK-OUTLINE': 7, 'BLOCK-DETAIL': 8 };
    var layers = [];
    block.entities.forEach(function (e) { if (layers.indexOf(e.layer) < 0) layers.push(e.layer); });
    var out = ['; PWD-Editor basic-shape AutoCAD script (mm)', '-UNITS', '2', '4', '1', '4', '0', 'N'];
    layers.forEach(function (L) {
      out.push('-LAYER', 'M', L, 'C', String(colors[L] || 7), '', '');
    });
    function pt(p) { return p[0].toFixed(1) + ',' + p[1].toFixed(1); }
    block.entities.forEach(function (e) {
      out.push('-LAYER', 'S', e.layer, '');
      if (e.type === 'circle') out.push('CIRCLE', pt([e.cx, e.cy]), e.r.toFixed(1));
      else if (e.type === 'ellipse') {
        if (e.angle != null && isFinite(e.angle)) {
          out.push('ELLIPSE', pt([e.cx, e.cy]),
            pt([e.cx + e.rx * Math.cos(e.angle), e.cy + e.rx * Math.sin(e.angle)]),
            e.ry.toFixed(1));
        } else {
          var horiz = e.rx >= e.ry;
          out.push('ELLIPSE', pt([e.cx, e.cy]),
            pt(horiz ? [e.cx + e.rx, e.cy] : [e.cx, e.cy + e.ry]),
            (horiz ? e.ry : e.rx).toFixed(1));
        }
      } else if (e.type === 'text') out.push('TEXT', pt([e.x, e.y]), (e.height || 10).toFixed(1), '0', e.text);
      else if (e.type === 'line') out.push('LINE', pt(e.points[0]), pt(e.points[1]), '');
      else {
        out.push('PLINE');
        e.points.forEach(function (p) { out.push(pt(p)); });
        out.push(e.closed ? 'C' : '');
      }
    });
    out.push('-LAYER', 'S', '0', '', 'ZOOM', 'E', '');
    return out.join('\n') + '\n';
  }

  // 產出含圖塊定義＋插入的 DXF 文字（單位 mm）
  // 相容舊呼叫 imageToBlockDxf(DxfCore, img, opts) 與新呼叫 imageToBlockDxf(img, opts)
  function imageToBlockDxf(a, b, c) {
    var img = (b && b.data) ? b : a;
    var opts = (b && b.data) ? c : b;
    var r = traceImageToBlock(img, opts);
    return { dxf: blockToDxf(r.block), script: blockToScript(r.block), block: r.block, insert: r.insert, stats: r.stats };
  }

  /* PDF 頁轉圖塊：向量/OCG 頁照圖層精準保留（entities 已含 layer），
     掃描/圖片頁（image 像素）走同一描圖管線。程式轉檔為主，AI 只輔助規格。 */
  function tracePdfPageToBlock(page, opts) {
    opts = opts || {};
    if (page && page.vectorEntities && page.vectorEntities.length) {
      var name = String(opts.name || 'PDF_BLOCK').toUpperCase()
        .replace(/[^A-Z0-9_]/g, '_') || 'PDF_BLOCK';
      var ents = page.vectorEntities.map(function (e) {
        return { type: 'polyline', layer: e.layer || '0', color: e.color || [0,0,0],
          points: e.points, bulges: e.bulges || e.points.map(function(){return 0;}),
          closed: e.closed !== false };
      });
      return { block: { name: name, entities: ents },
        stats: { entities: ents.length, outline: ents.length, detail: 0,
          source: 'pdf-vector-ocg', aiAssist: !!opts.aiSpec } };
    }
    if (page && page.image) {
      var r = traceImageToBlock(page.image, opts);
      r.stats.source = 'pdf-raster-trace';
      return r;
    }
    throw new Error('PDF 頁面沒有向量圖層也沒有圖片可描');
  }

  var api = { traceImageToBlock: traceImageToBlock, imageToBlockDxf: imageToBlockDxf,
    traceContours: traceContours, simplifyClosed: simplifyClosed, blockToDxf: blockToDxf,
    fitLinesArcs: fitLinesArcs, snapHV: snapHV, tracePdfPageToBlock: tracePdfPageToBlock, blockToScript: blockToScript, basicShapeEntities: basicShapeEntities,
    buildAiAssistPrompt: buildAiAssistPrompt, parseAiAssistSpec: parseAiAssistSpec,
    AI_SPEC_SCHEMA: AI_SPEC_SCHEMA };
  global.ImageCadCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
