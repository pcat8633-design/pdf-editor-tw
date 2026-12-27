/* PWD-Editor - CAD 雙向轉換共用核心（瀏覽器與 Node 共用，純邏輯）
   - parseDxf：ASCII DXF 解析（LINE/LWPOLYLINE/POLYLINE/CIRCLE/ARC/
     ELLIPSE/TEXT/MTEXT/POINT，圖層與 $INSUNITS 單位）。
   - pdfVectorToDxf：PDF 向量形狀＋文字 → 標準 DXF（HEADER/TABLES/
     BLOCKS/ENTITIES/EOF），OCG 圖層名保留，單位 mm/cm/m 換算。
   - 圖片轉 DXF 標準圖層 OUTLINE/STRUCTURE/CIRCLES_MECH/
     PIPING_DETAIL/ANNOTATION 與 Gemma 4 E2B 語意分層規格
     （0–100 百分比座標、部件上限 20、扁平 JSON，llmJsonSchema 強制）。
   誠實限制：DWG 二進位不內建解析（嚴禁 GPLv3 LibreDWG），由 Rust
   cad.rs 外部引擎分級（AutoCAD/ODA）橋接；本檔只處理 DXF 文字格式。 */
(function (global) {
  'use strict';

  var STANDARD_LAYERS = ['OUTLINE', 'STRUCTURE', 'CIRCLES_MECH', 'PIPING_DETAIL', 'ANNOTATION'];
  var LAYER_COLORS = { OUTLINE: 7, STRUCTURE: 8, CIRCLES_MECH: 1, PIPING_DETAIL: 5, ANNOTATION: 3 };

  /* ---------- DXF 解析 ---------- */
  function parseDxf(text) {
    var lines = String(text || '').split(/\r\n|\r|\n/);
    var pairs = [];
    for (var i = 0; i + 1 < lines.length; i += 2) {
      var code = parseInt(lines[i].trim(), 10);
      if (isNaN(code)) continue;
      pairs.push([code, lines[i + 1]]);
    }
    var entities = [], layers = {}, insUnits = 0, section = null;
    var cur = null, polyVerts = null;
    function num(v) { var n = parseFloat(v); return isNaN(n) ? 0 : n; }
    function flush() {
      if (!cur) return;
      if (cur.type === 'LINE') entities.push({ type: 'line', layer: cur.layer,
        points: [[cur.x1, cur.y1], [cur.x2, cur.y2]] });
      else if (cur.type === 'LWPOLYLINE' || cur.type === 'POLYLINE')
        entities.push({ type: 'polyline', layer: cur.layer, points: cur.points,
          bulges: cur.bulges, closed: !!(cur.flags & 1) });
      else if (cur.type === 'CIRCLE') entities.push({ type: 'circle', layer: cur.layer,
        cx: cur.cx, cy: cur.cy, r: cur.r });
      else if (cur.type === 'ARC') entities.push({ type: 'arc', layer: cur.layer,
        cx: cur.cx, cy: cur.cy, r: cur.r, startDeg: cur.start, endDeg: cur.end });
      else if (cur.type === 'ELLIPSE') entities.push({ type: 'ellipse', layer: cur.layer,
        cx: cur.cx, cy: cur.cy, rx: Math.hypot(cur.mx, cur.my),
        ry: Math.hypot(cur.mx, cur.my) * (cur.ratio || 1),
        angle: Math.atan2(cur.my, cur.mx) });
      else if (cur.type === 'TEXT' || cur.type === 'MTEXT')
        entities.push({ type: 'text', layer: cur.layer, x: cur.cx, y: cur.cy,
          height: cur.h || 2.5, text: cleanMtext(cur.text || '') });
      else if (cur.type === 'POINT') entities.push({ type: 'point', layer: cur.layer,
        x: cur.cx, y: cur.cy });
      cur = null;
    }
    var expectInsUnits = false;
    for (var k = 0; k < pairs.length; k++) {
      var code = pairs[k][0], val = pairs[k][1].trim();
      if (code === 0 && val === 'SECTION') { section = null; continue; }
      if (code === 2 && section === null && pairs[k - 1] && pairs[k - 1][1].trim() === 'SECTION') {
        section = val; continue;
      }
      if (code === 0 && val === 'ENDSEC') { flush(); section = null; continue; }
      if (section === 'HEADER') {
        if (code === 9 && val === '$INSUNITS') expectInsUnits = true;
        else if (expectInsUnits && code === 70) { insUnits = parseInt(val, 10) || 0; expectInsUnits = false; }
        continue;
      }
      /* 只讀 ENTITIES：BLOCKS 是圖塊定義（未插入原件），混進來會在
         原點出現幽靈圖塊；INSERT 展開為已知限制，見 app.js 註記。 */
      if (section !== 'ENTITIES') continue;
      if (code === 0) {
        if (val === 'VERTEX') { polyVerts = polyVerts || []; continue; }
        if (val === 'SEQEND') {
          if (cur && cur.type === 'POLYLINE' && polyVerts) {
            cur.points = polyVerts.map(function (v) { return [v.x, v.y]; });
            cur.bulges = polyVerts.map(function (v) { return v.bulge || 0; });
          }
          polyVerts = null; continue;
        }
        flush();
        if (['LINE', 'LWPOLYLINE', 'POLYLINE', 'CIRCLE', 'ARC', 'ELLIPSE', 'TEXT', 'MTEXT', 'POINT']
            .indexOf(val) >= 0)
          cur = { type: val, layer: '0', points: [], bulges: [], flags: 0,
            x1: 0, y1: 0, x2: 0, y2: 0, cx: 0, cy: 0, r: 0, start: 0, end: 360,
            mx: 1, my: 0, ratio: 1, h: 0, text: '' };
        continue;
      }
      if (!cur) continue;
      if (polyVerts && cur.type === 'POLYLINE') {
        var last = polyVerts[polyVerts.length - 1];
        if (code === 10) polyVerts.push({ x: num(val), y: 0, bulge: 0 });
        else if (code === 20 && last) last.y = num(val);
        else if (code === 42 && last) last.bulge = num(val);
        continue;
      }
      switch (code) {
        case 8: cur.layer = val || '0'; layers[cur.layer] = true; break;
        case 10:
          if (cur.type === 'LWPOLYLINE') cur.points.push([num(val), 0]);
          else { cur.x1 = num(val); cur.cx = num(val); }
          break;
        case 20:
          if (cur.type === 'LWPOLYLINE') { if (cur.points.length) cur.points[cur.points.length - 1][1] = num(val); }
          else { cur.y1 = num(val); cur.cy = num(val); }
          break;
        case 11: cur.x2 = num(val); cur.mx = num(val); break;
        case 21: cur.y2 = num(val); cur.my = num(val); break;
        case 40: cur.r = num(val); cur.ratio = num(val); cur.h = num(val); break;
        case 41: break;
        case 42:
          if (cur.type === 'LWPOLYLINE') {
            while (cur.bulges.length < cur.points.length - 1) cur.bulges.push(0);
            cur.bulges.push(num(val));
          }
          break;
        case 50: cur.start = num(val); break;
        case 51: cur.end = num(val); break;
        case 70: cur.flags = parseInt(val, 10) || 0; break;
        case 1: cur.text += val; break;
        case 3: cur.text += val; break;
      }
    }
    flush();
    entities = entities.filter(function (e) {
      return e.type !== 'polyline' || e.points.length >= 2;
    });
    var bbox = null;
    entities.forEach(function (e) {
      var pts = e.points || (e.cx !== undefined ? [[e.cx - (e.r || e.rx || 0), e.cy - (e.r || e.ry || 0)],
        [e.cx + (e.r || e.rx || 0), e.cy + (e.r || e.ry || 0)]]
        : [[e.x, e.y], [e.x, e.y]]);
      pts.forEach(function (p) {
        if (!bbox) bbox = { minX: p[0], minY: p[1], maxX: p[0], maxY: p[1] };
        else {
          bbox.minX = Math.min(bbox.minX, p[0]); bbox.minY = Math.min(bbox.minY, p[1]);
          bbox.maxX = Math.max(bbox.maxX, p[0]); bbox.maxY = Math.max(bbox.maxY, p[1]);
        }
      });
    });
    return { entities: entities, layers: Object.keys(layers), insUnits: insUnits, bbox: bbox };
  }

  function cleanMtext(s) {
    return String(s || '').replace(/\\P/g, ' ').replace(/\\[A-Za-z][^;]*;/g, '')
      .replace(/[{}]/g, '').trim();
  }

  /* $INSUNITS → mm 倍率（1=英吋 2=英尺 4=mm 5=cm 6=m，0=未指定當 mm） */
  function insUnitsToMm(u) {
    return { 1: 25.4, 2: 304.8, 4: 1, 5: 10, 6: 1000 }[u] || 1;
  }

  /* ---------- DXF 寫出（標準結構） ---------- */
  function dxfDocument(entities, opts) {
    opts = opts || {};
    var out = [], handle = 0x10;
    function pair(c, v) {
      out.push(String(c));
      out.push(typeof v === 'number' ? String(+v.toFixed(6)) : String(v));
    }
    function H() { return (handle++).toString(16).toUpperCase(); }
    function section(name) { pair(0, 'SECTION'); pair(2, name); }
    function endsec() { pair(0, 'ENDSEC'); }
    var layerSet = { '0': true };
    entities.forEach(function (e) { layerSet[e.layer || '0'] = true; });
    var insUnits = opts.insUnits || 4;
    section('HEADER');
    pair(9, '$ACADVER'); pair(1, 'AC1015');
    pair(9, '$INSUNITS'); pair(70, insUnits);
    endsec();
    section('TABLES');
    pair(0, 'TABLE'); pair(2, 'LAYER'); pair(70, Object.keys(layerSet).length);
    Object.keys(layerSet).forEach(function (L) {
      pair(0, 'LAYER'); pair(5, H()); pair(330, 0);
      pair(100, 'AcDbSymbolTableRecord'); pair(100, 'AcDbLayerTableRecord');
      pair(2, L); pair(70, 0); pair(62, LAYER_COLORS[L] || 7); pair(6, 'Continuous');
    });
    pair(0, 'ENDTAB');
    endsec();
    section('BLOCKS');
    pair(0, 'BLOCK'); pair(5, H()); pair(330, 0);
    pair(100, 'AcDbEntity'); pair(8, '0'); pair(100, 'AcDbBlockBegin');
    pair(2, '*Model_Space'); pair(70, 0); pair(10, 0); pair(20, 0); pair(30, 0);
    pair(0, 'ENDBLK'); pair(5, H()); pair(330, 0);
    pair(100, 'AcDbEntity'); pair(8, '0'); pair(100, 'AcDbBlockEnd');
    endsec();
    section('ENTITIES');
    entities.forEach(function (e) { writeEntity(pair, H, e); });
    endsec();
    pair(0, 'EOF');
    return out.join('\n') + '\n';
  }

  function writeEntity(pair, H, e) {
    var layer = e.layer || '0';
    if (e.type === 'circle') {
      pair(0, 'CIRCLE'); pair(5, H()); pair(330, 0);
      pair(100, 'AcDbEntity'); pair(8, layer); pair(100, 'AcDbCircle');
      pair(10, e.cx); pair(20, e.cy); pair(30, 0); pair(40, e.r); return;
    }
    if (e.type === 'arc') {
      pair(0, 'ARC'); pair(5, H()); pair(330, 0);
      pair(100, 'AcDbEntity'); pair(8, layer); pair(100, 'AcDbCircle');
      pair(10, e.cx); pair(20, e.cy); pair(30, 0); pair(40, e.r);
      pair(100, 'AcDbArc'); pair(50, e.startDeg || 0); pair(51, e.endDeg || 360); return;
    }
    if (e.type === 'ellipse') {
      /* angle 為長軸方向（parseDxf 產出，rx=長半軸、ry=短半軸）；
         無 angle 時 rx/ry 為水平/垂直半軸。長軸向量不可忽略角度，
         否則旋轉橢圓會被拉回水平/垂直。 */
      var major, minor, mx, my;
      if (e.angle != null && isFinite(e.angle)) {
        /* DXF 群碼 40 為 minor/major，必須 <=1：rx<ry 時交換長短軸，
           主軸方向轉 90° 指向原本較長的 ry 方向，形狀不變。 */
        if (e.rx < e.ry) {
          major = e.ry; minor = e.rx;
          var ang = e.angle + Math.PI / 2;
          mx = major * Math.cos(ang); my = major * Math.sin(ang);
        } else {
          major = e.rx; minor = e.ry;
          mx = major * Math.cos(e.angle); my = major * Math.sin(e.angle);
        }
      } else {
        major = Math.max(e.rx, e.ry); minor = Math.min(e.rx, e.ry);
        mx = e.rx >= e.ry ? major : 0; my = e.rx >= e.ry ? 0 : major;
      }
      pair(0, 'ELLIPSE'); pair(5, H()); pair(330, 0);
      pair(100, 'AcDbEntity'); pair(8, layer); pair(100, 'AcDbEllipse');
      pair(10, e.cx); pair(20, e.cy); pair(30, 0);
      pair(11, mx); pair(21, my); pair(31, 0);
      pair(40, major ? +(minor / major).toFixed(6) : 1); pair(41, 0); pair(42, 6.283185307179586);
      return;
    }
    if (e.type === 'text') {
      pair(0, 'MTEXT'); pair(5, H()); pair(330, 0);
      pair(100, 'AcDbEntity'); pair(8, layer); pair(100, 'AcDbMText');
      pair(10, e.x); pair(20, e.y); pair(30, 0);
      pair(40, e.height || 2.5); pair(41, 0); pair(71, 1); pair(72, 1);
      pair(1, String(e.text || '').replace(/\n/g, '\\P')); return;
    }
    if (e.type === 'line') {
      pair(0, 'LINE'); pair(5, H()); pair(330, 0);
      pair(100, 'AcDbEntity'); pair(8, layer); pair(100, 'AcDbLine');
      pair(10, e.points[0][0]); pair(20, e.points[0][1]); pair(30, 0);
      pair(11, e.points[1][0]); pair(21, e.points[1][1]); pair(31, 0); return;
    }
    if (e.type === 'point') {
      pair(0, 'POINT'); pair(5, H()); pair(330, 0);
      pair(100, 'AcDbEntity'); pair(8, layer); pair(100, 'AcDbPoint');
      pair(10, e.x); pair(20, e.y); pair(30, 0); return;
    }
    /* 未知型別或點數不足直接略過，不中斷整批匯出 */
    if (!Array.isArray(e.points) || e.points.length < 2) return;
    pair(0, 'LWPOLYLINE'); pair(5, H()); pair(330, 0);
    pair(100, 'AcDbEntity'); pair(8, layer); pair(100, 'AcDbPolyline');
    pair(90, e.points.length); pair(70, e.closed ? 1 : 0);
    e.points.forEach(function (pt, pi) {
      pair(10, pt[0]); pair(20, pt[1]);
      if (e.bulges && e.bulges[pi]) pair(42, e.bulges[pi]);
    });
  }

  /* ---------- PDF 向量 → DXF ----------
     shapes: V8Core 內容樹形狀 {points:[[x,y]...](PDF pt, y 向下由呼叫端
     已轉 y 向上或傳 pageHeightPt), closed, layer(OCG 名), segments}
     texts: [{text,x,y,height}]（PDF pt）
     unit: mm/cm/m，座標由 pt 換算（1pt=25.4/72 mm）。 */
  function pdfVectorToDxf(shapes, texts, opts) {
    opts = opts || {};
    var unit = opts.unit || 'mm';
    var perPt = { mm: 25.4 / 72, cm: 2.54 / 72, m: 0.0254 / 72 }[unit] || 25.4 / 72;
    var pageH = opts.pageHeightPt || 0;
    function X(x) { return x * perPt; }
    function Y(y) { return (pageH ? pageH - y : y) * perPt; }
    var entities = [];
    (shapes || []).forEach(function (sh) {
      var pts = sh.points || [];
      if (pts.length < 2 && sh.segments) {
        pts = [];
        sh.segments.forEach(function (sg) {
          (sg.pts || []).forEach(function (p) { pts.push(p); });
        });
      }
      if (pts.length < 2) return;
      var layer = sanitizeLayer(sh.layer || opts.defaultLayer || 'PDF-VECTOR');
      // 近圓封閉形狀擬合真圓（圓度達標才換，不硬猜）
      var circle = sh.closed ? fitCircle(pts) : null;
      if (circle) {
        entities.push({ type: 'circle', layer: layer,
          cx: X(circle.cx), cy: Y(circle.cy), r: circle.r * perPt });
        return;
      }
      entities.push({ type: 'polyline', layer: layer, closed: !!sh.closed,
        points: pts.map(function (p) { return [X(p[0]), Y(p[1])]; }),
        bulges: sh.bulges || [] });
    });
    (texts || []).forEach(function (t) {
      if (!t.text || !String(t.text).trim()) return;
      entities.push({ type: 'text', layer: sanitizeLayer(t.layer || 'ANNOTATION'),
        x: X(t.x), y: Y(t.y), height: Math.max(0.5, (t.height || 10) * perPt),
        text: String(t.text) });
    });
    return { dxf: dxfDocument(entities, { insUnits: { mm: 4, cm: 5, m: 6 }[unit] || 4 }),
      entities: entities, unit: unit };
  }

  function sanitizeLayer(name) {
    return String(name || '0').replace(/[<>\/\\":;?*|=`,]/g, '_').slice(0, 255) || '0';
  }

  /* 圓擬合：點到圓心距離變異小且覆蓋角度足夠才成立 */
  function fitCircle(pts) {
    if (!pts || pts.length < 8) return null;
    var cx = 0, cy = 0;
    pts.forEach(function (p) { cx += p[0]; cy += p[1]; });
    cx /= pts.length; cy /= pts.length;
    var rs = pts.map(function (p) { return Math.hypot(p[0] - cx, p[1] - cy); });
    var r = rs.reduce(function (a, b) { return a + b; }, 0) / rs.length;
    if (r < 1) return null;
    var maxDev = Math.max.apply(null, rs.map(function (v) { return Math.abs(v - r); }));
    if (maxDev > Math.max(0.5, r * 0.02)) return null;
    var angles = pts.map(function (p) { return Math.atan2(p[1] - cy, p[0] - cx); })
      .sort(function (a, b) { return a - b; });
    var maxGap = 0;
    for (var i = 0; i < angles.length; i++) {
      var next = angles[(i + 1) % angles.length] + (i === angles.length - 1 ? Math.PI * 2 : 0);
      maxGap = Math.max(maxGap, next - angles[i]);
    }
    if (maxGap > Math.PI * 0.75) return null;
    return { cx: cx, cy: cy, r: r };
  }

  /* ---------- 圖片轉 DXF：標準圖層 + AI 語意分層 ---------- */
  var BLOCK_LAYER_MAP = {
    'BLOCK-OUTLINE': 'OUTLINE', 'BLOCK-BODY': 'STRUCTURE', 'BLOCK-BASE': 'STRUCTURE',
    'BLOCK-CUP': 'STRUCTURE', 'BLOCK-PART': 'STRUCTURE', 'BLOCK-EQUIP': 'STRUCTURE',
    'BLOCK-ROUND': 'CIRCLES_MECH', 'BLOCK-VALVE': 'CIRCLES_MECH',
    'BLOCK-PIPE': 'PIPING_DETAIL', 'BLOCK-DETAIL': 'PIPING_DETAIL',
    'BLOCK-LABEL': 'ANNOTATION'
  };
  function remapToStandardLayers(block) {
    return { name: block.name, entities: (block.entities || []).map(function (e) {
      var copy = Object.assign({}, e);
      copy.layer = BLOCK_LAYER_MAP[e.layer] ||
        (STANDARD_LAYERS.indexOf(e.layer) >= 0 ? e.layer :
          (e.type === 'circle' || e.type === 'ellipse' ? 'CIRCLES_MECH' :
           e.type === 'text' ? 'ANNOTATION' : 'STRUCTURE'));
      return copy;
    }) };
  }

  /* Gemma 4 E2B 輕量語意規格：0–100 百分比、部件上限 20、扁平 JSON。
     送圖長邊 768–1024px，演算法吃原圖描邊；AI 只分層不給頂點。 */
  var SEMANTIC_SCHEMA = {
    type: 'object', additionalProperties: false,
    required: ['category', 'parts'],
    properties: {
      category: { type: 'string', enum: ['vehicle', 'equipment', 'general'] },
      parts: { type: 'array', maxItems: 20, items: {
        type: 'object', additionalProperties: false,
        required: ['name', 'shape', 'layer', 'x', 'y', 'w', 'h'],
        properties: {
          name: { type: 'string' },
          shape: { type: 'string', enum: ['circle', 'rect', 'ellipse', 'line', 'contour'] },
          layer: { type: 'string', enum: STANDARD_LAYERS },
          x: { type: 'integer', minimum: 0, maximum: 100 },
          y: { type: 'integer', minimum: 0, maximum: 100 },
          w: { type: 'integer', minimum: 0, maximum: 100 },
          h: { type: 'integer', minimum: 0, maximum: 100 }
        } } }
    }
  };
  function buildSemanticPrompt(kind) {
    return '你是 CAD 圖塊語意分層助手。看圖後只回 JSON，不要說明文字。' +
      'category 依物體選 vehicle（腳踏車/汽車）/equipment（工業或水處理設備）/general。' +
      'parts 最多 20 個可見部件，座標一律 0–100 整數百分比（x,y 左上角，w,h 寬高），' +
      'shape 選 circle/rect/ellipse/line/contour，layer 選 OUTLINE/STRUCTURE/' +
      'CIRCLES_MECH/PIPING_DETAIL/ANNOTATION。不要輸出頂點座標，不要簡化部件。' +
      (kind ? ' 使用者指定物體類型：' + kind + '。' : '');
  }
  function parseSemanticSpec(raw) {
    var obj = raw;
    if (typeof raw === 'string') {
      var a = raw.indexOf('{'), b = raw.lastIndexOf('}');
      if (a < 0 || b <= a) return null;
      try { obj = JSON.parse(raw.slice(a, b + 1)); } catch (e) { return null; }
    }
    if (!obj || !Array.isArray(obj.parts)) return null;
    var parts = obj.parts.slice(0, 20).filter(function (p) {
      return p && STANDARD_LAYERS.indexOf(p.layer) >= 0 &&
        ['circle', 'rect', 'ellipse', 'line', 'contour'].indexOf(p.shape) >= 0 &&
        [p.x, p.y, p.w, p.h].every(function (v) {
          return Number.isFinite(v) && v >= 0 && v <= 100;
        }) && p.w > 0 && p.h > 0;
    }).map(function (p) {
      return { name: String(p.name || ''), shape: p.shape, layer: p.layer,
        x: Math.round(p.x), y: Math.round(p.y), w: Math.round(p.w), h: Math.round(p.h) };
    });
    if (!parts.length) return null;
    return { category: ['vehicle', 'equipment', 'general'].indexOf(obj.category) >= 0
      ? obj.category : 'general', parts: parts };
  }
  /* 語意部件框 → 基本形狀實體（百分比換算 mm，y 翻轉） */
  function semanticPartsToEntities(spec, widthMm, heightMm) {
    if (!spec) return [];
    return spec.parts.map(function (p) {
      var x = p.x / 100 * widthMm, w = p.w / 100 * widthMm;
      var h = p.h / 100 * heightMm, yTop = p.y / 100 * heightMm;
      var y = heightMm - yTop - h;
      if (p.shape === 'circle')
        return { type: 'circle', layer: p.layer, cx: x + w / 2, cy: y + h / 2, r: Math.min(w, h) / 2 };
      if (p.shape === 'ellipse')
        return { type: 'ellipse', layer: p.layer, cx: x + w / 2, cy: y + h / 2, rx: w / 2, ry: h / 2 };
      if (p.shape === 'line')
        return { type: 'line', layer: p.layer, points: [[x, y], [x + w, y + h]] };
      return { type: 'polyline', layer: p.layer, closed: true,
        points: [[x, y], [x + w, y], [x + w, y + h], [x, y + h]] };
    });
  }

  var api = { parseDxf: parseDxf, dxfDocument: dxfDocument, pdfVectorToDxf: pdfVectorToDxf,
    insUnitsToMm: insUnitsToMm, fitCircle: fitCircle, sanitizeLayer: sanitizeLayer,
    STANDARD_LAYERS: STANDARD_LAYERS, remapToStandardLayers: remapToStandardLayers,
    SEMANTIC_SCHEMA: SEMANTIC_SCHEMA, buildSemanticPrompt: buildSemanticPrompt,
    parseSemanticSpec: parseSemanticSpec, semanticPartsToEntities: semanticPartsToEntities };
  global.CadCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
