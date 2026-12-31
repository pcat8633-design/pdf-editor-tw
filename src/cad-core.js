/* PWD-Editor - CAD 雙向轉換共用核心（瀏覽器與 Node 共用，純邏輯）
   - parseDxf：ASCII DXF 解析（LINE/LWPOLYLINE/POLYLINE/CIRCLE/ARC/
     ELLIPSE/TEXT/MTEXT/POINT/SOLID/SPLINE，INSERT 圖塊展開
     （巢狀/旋轉/縮放/陣列/ATTRIB），圖層與 $INSUNITS 單位）。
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

  /* ---------- 轉換遺失清單（診斷） ----------
     轉換時每跳過、近似或正規化一項就記一筆，轉完逐項列給使用者，
     不默默丟東西。kind: skipped（跳過未轉）/ approx（近似轉換）/
     normalized（正規化處理）/ info（提醒）。相同 code+圖層+圖元型別
     自動合併計數，避免清單被同類項目洗版。 */
  var DIAG_KIND_ORDER = { skipped: 0, approx: 1, normalized: 2, info: 3 };
  function createDiagnostics() {
    var items = [], byKey = {};
    return {
      add: function (kind, code, title, detail, opts) {
        opts = opts || {};
        var key = [code, opts.layer || '', opts.entityType || ''].join('|');
        var it = byKey[key];
        if (!it) {
          it = byKey[key] = { kind: kind, code: code, title: title, detail: detail || '',
            count: 0, layer: opts.layer || '', entityType: opts.entityType || '' };
          items.push(it);
        }
        it.count += opts.count || 1;
        return it;
      },
      list: function () {
        return items.slice().sort(function (a, b) {
          return (DIAG_KIND_ORDER[a.kind] - DIAG_KIND_ORDER[b.kind]) || (b.count - a.count);
        });
      }
    };
  }
  function summarizeDiagnostics(items) {
    var sum = { skipped: 0, approx: 0, normalized: 0, info: 0, total: 0 };
    (items || []).forEach(function (it) {
      if (sum[it.kind] != null) sum[it.kind] += it.count || 0;
      sum.total += it.count || 0;
    });
    return sum;
  }
  var DIAG_KIND_LABEL = { skipped: '已跳過', approx: '已近似', normalized: '已正規化', info: '提醒' };
  /* opts.translate：把繁中原文翻成目前介面語言（renderer 傳 I18nCore.t）；
     opts.locale 決定標點與量詞。未傳時維持繁中原文（複製/log 共用）。 */
  function formatDiagnostics(items, heading, opts) {
    opts = opts || {};
    var tr = typeof opts.translate === 'function' ? opts.translate
      : function (z) { return z; };
    var zh = !opts.locale || opts.locale === 'zh-Hant';
    var lines = [heading || tr('轉換遺失清單')];
    if (!items || !items.length) lines.push(tr('沒有偵測到跳過或近似項目。'));
    (items || []).forEach(function (it) {
      var where = [it.entityType, it.layer ? tr('所在圖層') + ' ' + it.layer : '']
        .filter(Boolean).join(zh ? '／' : ' / ');
      lines.push((zh ? '【' : '[') + tr(DIAG_KIND_LABEL[it.kind] || it.kind) +
        (zh ? '】' : '] ') + tr(it.title) +
        (it.count > 1 ? ' ×' + it.count : '') +
        (where ? (zh ? '（' + where + '）' : ' (' + where + ')') : '') +
        (it.detail ? (zh ? '：' : ': ') + tr(it.detail) : ''));
    });
    return lines.join('\n');
  }
  /* 儲存 log 的完整文字：轉換資訊（類型/時間/來源/輸出/引擎等）＋
     遺失摘要＋遺失清單逐項，全部依目前介面語言輸出。
     meta.lines: [{label, value, translateValue}]；檔名/路徑等使用者
     資料不翻譯，只有程式產生的說明文字（備註等）才 translateValue。 */
  function formatConversionLog(items, meta, opts) {
    opts = opts || {};
    meta = meta || {};
    var tr = typeof opts.translate === 'function' ? opts.translate
      : function (z) { return z; };
    var zh = !opts.locale || opts.locale === 'zh-Hant';
    var colon = zh ? '：' : ': ';
    var sum = summarizeDiagnostics(items);
    var unit = zh ? ' 項' : '';
    var lines = ['PWD-Editor ' + tr('轉換紀錄')];
    if (meta.type) lines.push(tr('轉換類型') + colon + tr(meta.type));
    if (meta.time) lines.push(tr('轉換時間') + colon + meta.time);
    (meta.lines || []).forEach(function (ln) {
      if (!ln || ln.value == null || ln.value === '') return;
      var val = String(ln.value);
      if (ln.translateValue) {
        var whole = tr(val);
        /* 頁籤清單等以「、」串接的值逐項翻譯（模型/圖紙版面），
           使用者自訂頁籤名不在字典內原樣保留 */
        val = whole !== val ? whole
          : val.split('、').map(function (part) { return tr(part); })
              .join(zh ? '、' : ', ');
      }
      lines.push(tr(ln.label) + colon + val);
    });
    lines.push(tr('遺失摘要') + colon +
      tr('已跳過') + ' ' + sum.skipped + unit + (zh ? '・' : ' · ') +
      tr('已近似') + ' ' + sum.approx + unit + (zh ? '・' : ' · ') +
      tr('已正規化') + ' ' + sum.normalized + unit + (zh ? '・' : ' · ') +
      tr('提醒') + ' ' + sum.info + unit);
    lines.push('');
    lines.push(formatDiagnostics(items, null, opts));
    lines.push('');
    lines.push(tr('這份清單只列程式能偵測到的項目；外部引擎內部處理無法逐項檢查。'));
    return lines.join('\n') + '\n';
  }

  /* ---------- DXF 解析 ---------- */
  function parseDxf(text) {
    var lines = String(text || '').split(/\r\n|\r|\n/);
    var pairs = [];
    for (var i = 0; i + 1 < lines.length; i += 2) {
      var code = parseInt(lines[i].trim(), 10);
      if (isNaN(code)) continue;
      pairs.push([code, lines[i + 1]]);
    }
    var rawEntities = [], layers = {}, insUnits = 0, section = null;
    var cur = null, polyVerts = null;
    var diag = createDiagnostics();
    var unsupported = null; // 不支援圖元（記錄型別/圖層/名稱供遺失清單與 DIMENSION 圖塊展開）
    var layerTable = {}, tableLayer = null; // TABLES 圖層表（凍結/關閉狀態）
    /* #455 BLOCKS 圖塊定義：name（大寫鍵）→ {name, base, entities}。
       ENTITIES 的 INSERT 依插入點/旋轉/縮放/陣列展開，巢狀圖塊遞迴；
       *Model_Space/*Paper_Space 是圖面本身不存，避免重複繪製。 */
    var blocks = {}, currentBlock = null, blockHeader = null;
    /* #464 OBJECTS 的 LAYOUT 物件：頁籤名稱/順序/紙張尺寸。
       模型頁籤 tabOrder 0、名稱 Model；其餘為圖紙版面頁籤。 */
    var layoutObjects = [], curLayoutObj = null;
    var sink = rawEntities; // 目前圖元收集處（ENTITIES 或圖塊定義內）
    var attribInsert = null; // 剛結束的 INSERT，後續 ATTRIB 歸它
    function num(v) { var n = parseFloat(v); return isNaN(n) ? 0 : n; }
    function flushUnsupported() {
      if (!unsupported) return;
      if (sink) sink.push({ type: 'unsupported', rawType: unsupported.type,
        layer: unsupported.layer, name: unsupported.name || '',
        paperSpace: !!unsupported.paperSpace, layout: unsupported.layout || '' });
      unsupported = null;
    }
    function flush() {
      if (!cur) return;
      var e = null;
      if (cur.type === 'LINE') e = { type: 'line', layer: cur.layer,
        points: [[cur.x1, cur.y1], [cur.x2, cur.y2]] };
      else if (cur.type === 'LWPOLYLINE' || cur.type === 'POLYLINE')
        e = { type: 'polyline', layer: cur.layer, points: cur.points,
          bulges: cur.bulges, closed: !!(cur.flags & 1) };
      else if (cur.type === 'SPLINE')
        e = { type: 'polyline', layer: cur.layer, points: cur.points,
          bulges: [], closed: !!(cur.flags & 1), _spline: true };
      else if (cur.type === 'SOLID' || cur.type === 'TRACE' || cur.type === '3DFACE') {
        var q = cur.pts4;
        var pts = [q.p1, q.p2, q.p4, q.p3].filter(Boolean);
        if (pts.length === 4 && pts[2][0] === pts[3][0] && pts[2][1] === pts[3][1])
          pts = pts.slice(0, 3);
        e = { type: 'polyline', layer: cur.layer, points: pts, bulges: [], closed: true };
      }
      else if (cur.type === 'CIRCLE') e = { type: 'circle', layer: cur.layer,
        cx: cur.cx, cy: cur.cy, r: cur.r };
      else if (cur.type === 'ARC') e = { type: 'arc', layer: cur.layer,
        cx: cur.cx, cy: cur.cy, r: cur.r, startDeg: cur.start, endDeg: cur.end };
      else if (cur.type === 'ELLIPSE') e = { type: 'ellipse', layer: cur.layer,
        cx: cur.cx, cy: cur.cy, rx: Math.hypot(cur.mx, cur.my),
        ry: Math.hypot(cur.mx, cur.my) * (cur.ratio || 1),
        angle: Math.atan2(cur.my, cur.mx) };
      else if (cur.type === 'TEXT' || cur.type === 'MTEXT' ||
          cur.type === 'ATTRIB' || cur.type === 'ATTDEF') {
        /* %% 控制碼與 MTEXT 格式碼在解析端就解碼：%%c 直徑 Ø、
           %%d °、%%p ±、%%o/%%u 上/下劃線開關（線徑 mm² 上劃線
           標法）保留為 segments 供繪製端真的畫線，不原樣印出。 */
        var decoded = decodeCadText(cur.text || '', cur.type === 'MTEXT');
        e = { type: cur.type === 'ATTDEF' ? 'attdef' : 'text', layer: cur.layer,
          x: cur.cx, y: cur.cy, height: cur.h || 2.5, text: decoded.text,
          segments: decoded.segments,
          rotation: cur.rotation || 0, tag: cur.tag || '', flags: cur.flags,
          extrusion: cur.extrusion, halign: cur.halign || 0,
          valign: cur.valign || 0, alignX: cur.alignX, alignY: cur.alignY,
          widthFactor: cur.widthFactor || 1, attach: cur.attach || 1,
          _mtextFormat: cur.type === 'MTEXT' && mtextHasFormatting(cur.text || '') };
      }
      else if (cur.type === 'POINT') e = { type: 'point', layer: cur.layer,
        x: cur.cx, y: cur.cy };
      else if (cur.type === 'VIEWPORT')
        e = { type: 'viewport', layer: cur.layer, cx: cur.cx, cy: cur.cy,
          width: cur.vpWidth, height: cur.vpHeight,
          viewCx: cur.viewCx, viewCy: cur.viewCy, viewHeight: cur.viewHeight,
          twist: cur.rotation || 0, status: cur.vpStatus, id: cur.vpId };
      else if (cur.type === 'INSERT')
        e = { type: 'insert', layer: cur.layer, name: cur.name || '',
          x: cur.cx, y: cur.cy, sx: cur.sx == null ? 1 : cur.sx,
          sy: cur.sy == null ? 1 : cur.sy, rotation: cur.rotation || 0,
          colCount: Math.max(1, cur.colCount || 1),
          rowCount: Math.max(1, cur.rowCount || 1),
          colSpacing: cur.colSpacing || 0, rowSpacing: cur.rowSpacing || 0,
          extrusion: cur.extrusion, attribs: [] };
      if (e) {
        e._rawType = cur.type;
        e.paperSpace = !!cur.paperSpace;
        e.layout = cur.layout || '';
        e._style = !!((cur.linetype && !/^(bylayer|continuous)$/i.test(cur.linetype)) ||
          (cur.color != null && cur.color !== 256 && cur.color !== 0) ||
          cur.trueColor != null || (cur.lineweight != null && cur.lineweight > 0) ||
          (cur.thickness != null && cur.thickness !== 0));
        if (cur.type === 'ATTRIB' && attribInsert) attribInsert.attribs.push(e);
        else if (sink) sink.push(e);
        if (cur.type === 'INSERT') attribInsert = e;
      }
      cur = null;
    }
    var SUPPORTED = ['LINE', 'LWPOLYLINE', 'POLYLINE', 'CIRCLE', 'ARC', 'ELLIPSE',
      'TEXT', 'MTEXT', 'POINT', 'INSERT', 'ATTRIB', 'ATTDEF', 'SOLID', 'TRACE',
      '3DFACE', 'SPLINE', 'VIEWPORT'];
    function startEntity(val) {
      if (val !== 'ATTRIB' && val !== 'SEQEND') attribInsert = null;
      if (SUPPORTED.indexOf(val) >= 0)
        cur = { type: val, layer: '0', points: [], bulges: [], flags: 0,
          x1: 0, y1: 0, x2: 0, y2: 0, cx: 0, cy: 0, r: 0, start: 0, end: 360,
          mx: 1, my: 0, ratio: 1, h: 0, text: '', rotation: 0, name: '', tag: '',
          sx: null, sy: null, colCount: 1, rowCount: 1, colSpacing: 0,
          rowSpacing: 0, pts4: {}, extrusion: [0, 0, 1],
          halign: 0, valign: 0, alignX: null, alignY: null, widthFactor: 1,
          attach: 1, paperSpace: false, layout: '',
          viewCx: 0, viewCy: 0, viewHeight: 0, vpWidth: 0, vpHeight: 0,
          vpStatus: 0, vpId: 0,
          linetype: '', color: null, trueColor: null, lineweight: null, thickness: null };
      else unsupported = { type: val, layer: '0', name: '', paperSpace: false, layout: '' };
    }
    function entityCode(code, val, rawVal) {
      if (unsupported) {
        if (code === 8) unsupported.layer = val || '0';
        else if (code === 2) unsupported.name = val;
        else if (code === 67) unsupported.paperSpace = parseInt(val, 10) === 1;
        else if (code === 410) unsupported.layout = val;
        return;
      }
      if (!cur) return;
      if (polyVerts && cur.type === 'POLYLINE') {
        var last = polyVerts[polyVerts.length - 1];
        if (code === 10) polyVerts.push({ x: num(val), y: 0, bulge: 0 });
        else if (code === 20 && last) last.y = num(val);
        else if (code === 42 && last) last.bulge = num(val);
        return;
      }
      switch (code) {
        case 8: cur.layer = val || '0'; break;
        case 2: cur.name = val; cur.tag = val; break;
        case 10:
          if (cur.type === 'LWPOLYLINE' || cur.type === 'SPLINE') cur.points.push([num(val), 0]);
          else if (cur.pts4 && (cur.type === 'SOLID' || cur.type === 'TRACE' || cur.type === '3DFACE'))
            cur.pts4.p1 = [num(val), 0];
          else { cur.x1 = num(val); cur.cx = num(val); }
          break;
        case 20:
          if (cur.type === 'LWPOLYLINE' || cur.type === 'SPLINE') {
            if (cur.points.length) cur.points[cur.points.length - 1][1] = num(val);
          } else if (cur.type === 'SOLID' || cur.type === 'TRACE' || cur.type === '3DFACE') {
            if (cur.pts4.p1) cur.pts4.p1[1] = num(val);
          } else { cur.y1 = num(val); cur.cy = num(val); }
          break;
        case 11:
          if (cur.type === 'SOLID' || cur.type === 'TRACE' || cur.type === '3DFACE')
            cur.pts4.p2 = [num(val), 0];
          else if (cur.type !== 'SPLINE') {
            cur.x2 = num(val); cur.mx = num(val);
            if (cur.type === 'TEXT' || cur.type === 'ATTRIB' || cur.type === 'ATTDEF')
              cur.alignX = num(val);
          }
          break;
        case 21:
          if (cur.type === 'SOLID' || cur.type === 'TRACE' || cur.type === '3DFACE') {
            if (cur.pts4.p2) cur.pts4.p2[1] = num(val);
          } else if (cur.type !== 'SPLINE') {
            cur.y2 = num(val); cur.my = num(val);
            if (cur.type === 'TEXT' || cur.type === 'ATTRIB' || cur.type === 'ATTDEF')
              cur.alignY = num(val);
            else if (cur.type === 'MTEXT' && (cur.mx || cur.my))
              cur.rotation = Math.atan2(cur.my, cur.mx) * 180 / Math.PI;
          }
          break;
        case 12:
          if (cur.type === 'VIEWPORT') cur.viewCx = num(val);
          else if (cur.type === 'SOLID' || cur.type === 'TRACE' || cur.type === '3DFACE')
            cur.pts4.p3 = [num(val), 0];
          break;
        case 22:
          if (cur.type === 'VIEWPORT') cur.viewCy = num(val);
          else if ((cur.type === 'SOLID' || cur.type === 'TRACE' || cur.type === '3DFACE') && cur.pts4.p3)
            cur.pts4.p3[1] = num(val);
          break;
        case 13:
          if (cur.type === 'SOLID' || cur.type === 'TRACE' || cur.type === '3DFACE')
            cur.pts4.p4 = [num(val), 0];
          break;
        case 23:
          if ((cur.type === 'SOLID' || cur.type === 'TRACE' || cur.type === '3DFACE') && cur.pts4.p4)
            cur.pts4.p4[1] = num(val);
          break;
        case 40:
          if (cur.type === 'VIEWPORT') cur.vpWidth = num(val);
          else if (cur.type !== 'SPLINE') { cur.r = num(val); cur.ratio = num(val); cur.h = num(val); }
          break;
        case 41:
          if (cur.type === 'INSERT') cur.sx = num(val);
          else if (cur.type === 'VIEWPORT') cur.vpHeight = num(val);
          else if (cur.type === 'TEXT' || cur.type === 'ATTRIB' || cur.type === 'ATTDEF')
            cur.widthFactor = num(val) || 1;
          break;
        case 42:
          if (cur.type === 'LWPOLYLINE') {
            while (cur.bulges.length < cur.points.length - 1) cur.bulges.push(0);
            cur.bulges.push(num(val));
          } else if (cur.type === 'INSERT') cur.sy = num(val);
          break;
        case 44: if (cur.type === 'INSERT') cur.colSpacing = num(val); break;
        case 45:
          if (cur.type === 'INSERT') cur.rowSpacing = num(val);
          else if (cur.type === 'VIEWPORT') cur.viewHeight = num(val);
          break;
        case 50: cur.start = num(val); cur.rotation = num(val); break;
        case 6: cur.linetype = val; break;
        case 62: cur.color = parseInt(val, 10); break;
        case 420: cur.trueColor = parseInt(val, 10); break;
        case 370: cur.lineweight = parseInt(val, 10); break;
        case 39: cur.thickness = num(val); break;
        case 51:
          cur.end = num(val);
          if (cur.type === 'VIEWPORT') cur.rotation = num(val);
          break;
        case 67: cur.paperSpace = parseInt(val, 10) === 1; break;
        case 410: cur.layout = val; break;
        case 68: if (cur.type === 'VIEWPORT') cur.vpStatus = parseInt(val, 10) || 0; break;
        case 69: if (cur.type === 'VIEWPORT') cur.vpId = parseInt(val, 10) || 0; break;
        case 72:
          if (cur.type === 'TEXT' || cur.type === 'ATTRIB' || cur.type === 'ATTDEF')
            cur.halign = parseInt(val, 10) || 0;
          break;
        case 73:
          if (cur.type === 'TEXT' || cur.type === 'ATTRIB' || cur.type === 'ATTDEF')
            cur.valign = parseInt(val, 10) || 0;
          break;
        /* OCS 擠出方向（210/220/230）：INSERT/TEXT/ATTRIB 座標在
           OCS 內，230=-1 代表鏡射，展開時要換算回圖面座標。 */
        case 210: cur.extrusion[0] = num(val); break;
        case 220: cur.extrusion[1] = num(val); break;
        case 230: cur.extrusion[2] = num(val); break;
        case 70:
          cur.flags = parseInt(val, 10) || 0;
          if (cur.type === 'INSERT') cur.colCount = cur.flags;
          break;
        case 71:
          if (cur.type === 'INSERT') cur.rowCount = parseInt(val, 10) || 1;
          else if (cur.type === 'MTEXT') cur.attach = parseInt(val, 10) || 1;
          break;
        /* 文字值不 trim：MTEXT 分段邊界或字首/字尾的空白是內容，
           trim 掉會讓長文字往返時少字。群碼 3 依序在群碼 1 之前
           出現，串接順序即原文順序。 */
        case 1: cur.text += rawVal; break;
        case 3: if (cur.type === 'MTEXT') cur.text += rawVal; break;
      }
    }
    /* code 0 邊界（ENTITIES 與 BLOCKS 共用）：VERTEX/SEQEND 特殊處理 */
    function entityBoundary(val) {
      if (val === 'VERTEX') {
        flushUnsupported();
        polyVerts = polyVerts || [];
        return;
      }
      if (val === 'SEQEND') {
        flushUnsupported();
        if (cur && cur.type === 'POLYLINE' && polyVerts) {
          cur.points = polyVerts.map(function (v) { return [v.x, v.y]; });
          cur.bulges = polyVerts.map(function (v) { return v.bulge || 0; });
          polyVerts = null;
        } else { flush(); attribInsert = null; }
        return;
      }
      flushUnsupported();
      flush();
      startEntity(val);
    }
    var expectInsUnits = false;
    for (var k = 0; k < pairs.length; k++) {
      var code = pairs[k][0], val = pairs[k][1].trim();
      if (code === 0 && val === 'SECTION') { section = null; continue; }
      if (code === 2 && section === null && pairs[k - 1] && pairs[k - 1][1].trim() === 'SECTION') {
        section = val; continue;
      }
      if (code === 0 && val === 'ENDSEC') {
        flush(); flushUnsupported(); tableLayer = null;
        if (curLayoutObj && curLayoutObj.name) layoutObjects.push(curLayoutObj);
        curLayoutObj = null;
        currentBlock = null; blockHeader = null; attribInsert = null;
        sink = rawEntities; section = null; continue;
      }
      if (section === 'TABLES') {
        if (code === 0) tableLayer = val === 'LAYER' ? { name: '', flags: 0, color: 7 } : null;
        else if (tableLayer) {
          if (code === 2) tableLayer.name = val;
          else if (code === 70) tableLayer.flags = parseInt(val, 10) || 0;
          else if (code === 62) tableLayer.color = parseInt(val, 10);
          if (tableLayer.name) layerTable[tableLayer.name] = tableLayer;
        }
        continue;
      }
      if (section === 'HEADER') {
        if (code === 9 && val === '$INSUNITS') expectInsUnits = true;
        else if (expectInsUnits && code === 70) { insUnits = parseInt(val, 10) || 0; expectInsUnits = false; }
        continue;
      }
      if (section === 'BLOCKS') {
        if (code === 0 && val === 'BLOCK') {
          flush(); flushUnsupported(); attribInsert = null;
          currentBlock = { name: '', base: [0, 0], layer: '0', entities: [] };
          blockHeader = currentBlock; sink = null;
          continue;
        }
        if (code === 0 && val === 'ENDBLK') {
          flush(); flushUnsupported(); attribInsert = null;
          if (currentBlock && currentBlock.name &&
              !/^\*(Model_Space|Paper_Space)/i.test(currentBlock.name))
            blocks[currentBlock.name.toUpperCase()] = currentBlock;
          currentBlock = null; blockHeader = null; sink = null;
          continue;
        }
        if (!currentBlock) continue;
        if (blockHeader) {
          if (code === 0) {
            blockHeader = null; sink = currentBlock.entities;
            entityBoundary(val);
          } else if (code === 2 && !blockHeader.name) blockHeader.name = val;
          else if (code === 8) blockHeader.layer = val || '0';
          else if (code === 10) blockHeader.base[0] = num(val);
          else if (code === 20) blockHeader.base[1] = num(val);
          continue;
        }
        if (code === 0) entityBoundary(val);
        else entityCode(code, val, pairs[k][1]);
        continue;
      }
      if (section === 'OBJECTS') {
        if (code === 0) {
          if (curLayoutObj && curLayoutObj.name) layoutObjects.push(curLayoutObj);
          curLayoutObj = val === 'LAYOUT'
            ? { name: '', tabOrder: null, paperWidthMm: 0, paperHeightMm: 0,
                paperName: '', rotation: 0, inLayout: false } : null;
        } else if (curLayoutObj) {
          if (code === 100 && val === 'AcDbLayout') curLayoutObj.inLayout = true;
          else if (curLayoutObj.inLayout && code === 1) curLayoutObj.name = val;
          else if (curLayoutObj.inLayout && code === 71)
            curLayoutObj.tabOrder = parseInt(val, 10);
          else if (!curLayoutObj.inLayout && code === 44)
            curLayoutObj.paperWidthMm = num(val);
          else if (!curLayoutObj.inLayout && code === 45)
            curLayoutObj.paperHeightMm = num(val);
          else if (!curLayoutObj.inLayout && code === 4)
            curLayoutObj.paperName = val;
          else if (!curLayoutObj.inLayout && code === 73)
            curLayoutObj.rotation = parseInt(val, 10) || 0;
        }
        continue;
      }
      if (section !== 'ENTITIES') continue;
      sink = rawEntities;
      if (code === 0) entityBoundary(val);
      else entityCode(code, val, pairs[k][1]);
    }
    flush(); flushUnsupported();
    if (curLayoutObj && curLayoutObj.name) layoutObjects.push(curLayoutObj);
    curLayoutObj = null;

    /* ---------- INSERT 圖塊展開 ---------- */
    var IDENT = [1, 0, 0, 1, 0, 0];
    function compose(m2, m1) { // 先 m1 後 m2
      return [m2[0] * m1[0] + m2[2] * m1[1], m2[1] * m1[0] + m2[3] * m1[1],
        m2[0] * m1[2] + m2[2] * m1[3], m2[1] * m1[2] + m2[3] * m1[3],
        m2[0] * m1[4] + m2[2] * m1[5] + m2[4], m2[1] * m1[4] + m2[3] * m1[5] + m2[5]];
    }
    function applyM(m, x, y) { return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]; }
    function applyV(m, x, y) { return [m[0] * x + m[2] * y, m[1] * x + m[3] * y]; }
    var entities = [], expandedInserts = 0, expansionStopped = false;
    var MAX_EXPANDED = 300000;
    var arrayCells = 0; // 陣列總格數（空圖塊不產生圖元也要有上限，防巨大陣列卡死）
    function stopExpansion() {
      if (expansionStopped) return;
      expansionStopped = true;
      diag.add('skipped', 'block-expansion-limit', '圖塊展開數量超過上限',
        '展開後圖元或陣列格數超過 300000，後段圖元未繪製；請用 AutoCAD 出圖。',
        { entityType: 'INSERT' });
    }
    /* OCS 擠出方向 → 平面投影基底 [a,b,c,d]（OCS x 軸、y 軸投影到
       圖面 XY）。任意軸演算法：N 近 ±Z 時 Ax=Wy×N，否則 Ax=Wz×N，
       Ay=N×Ax。N=(0,0,-1) 得 diag(-1,1) 鏡射；N 非 ±Z 時為正投影，
       深度方向不保留，列提醒清單。 */
    function ocsBasis(extr, entityType, layer) {
      var n = extr || [0, 0, 1];
      var len = Math.hypot(n[0], n[1], n[2]);
      if (!len) return [1, 0, 0, 1];
      var nx = n[0] / len, ny = n[1] / len, nz = n[2] / len;
      if (Math.abs(nx) < 1e-9 && Math.abs(ny) < 1e-9)
        return nz < 0 ? [-1, 0, 0, 1] : [1, 0, 0, 1];
      diag.add('approx', 'ocs-extrusion-projection',
        '擠出方向非 Z 軸以平面投影繪製',
        '圖元擠出方向不是 ±Z，已依 OCS 基底投影到平面繪製，深度方向不保留。',
        { entityType: entityType, layer: layer });
      var ax, ay, az;
      if (Math.abs(nx) < 1 / 64 && Math.abs(ny) < 1 / 64) {
        ax = nz; ay = 0; az = -nx; // Wy×N = (Nz, 0, -Nx)
      } else {
        ax = -ny; ay = nx; az = 0; // Wz×N = (-Ny, Nx, 0)
      }
      var al = Math.hypot(ax, ay, az) || 1;
      ax /= al; ay /= al; az /= al;
      var bx = ny * az - nz * ay, by = nz * ax - nx * az; // Ay = N×Ax（取 XY）
      return [ax, ay, bx, by];
    }
    function entityDiag(e, layer) {
      if (e._mtextFormat)
        diag.add('approx', 'mtext-formatting', '文字格式碼已移除',
          'MTEXT 內嵌字型、顏色與段落格式碼不保留，只保留文字內容。',
          { entityType: e._rawType, layer: layer });
      if (e.type === 'arc')
        diag.add('approx', 'arc-segments', '圓弧以折線近似',
          '圓弧在 PDF 內以 48 段折線繪製，放大檢視可能看出折角。',
          { entityType: 'ARC', layer: layer });
      if (e._spline)
        diag.add('approx', 'spline-polyline', '曲線以控制點折線近似',
          'SPLINE 在 PDF 內以控制點連成的折線繪製，曲線形狀為近似。',
          { entityType: 'SPLINE', layer: layer });
      if ((e.bulges || []).some(function (b) { return b; }))
        diag.add('approx', 'polyline-bulge', '多段線圓弧段以直線近似',
          'bulge 圓弧段在 PDF 內以直線連接兩端點，弧形會變成直角切線。',
          { entityType: e._rawType, layer: layer });
      if (e._style)
        diag.add('approx', 'entity-style', '線型、顏色或線寬未保留',
          '內建 DXF 渲染一律以黑色細實線繪製，原線型、顏色、線寬與厚度不保留。',
          { entityType: e._rawType, layer: layer });
    }
    function transformEntity(e, m, inheritLayer, space) {
      /* ATTRIB/ATTDEF flags bit 1 = invisible：原圖不顯示，不繪製 */
      if ((e._rawType === 'ATTRIB' || e._rawType === 'ATTDEF') && (e.flags & 1))
        return;
      var layer = (e.layer === '0' && inheritLayer) ? inheritLayer : e.layer;
      layers[layer] = true;
      var det = m[0] * m[3] - m[1] * m[2];
      var out = null;
      if (e.type === 'line' || e.type === 'polyline') {
        out = { type: e.type, layer: layer,
          points: e.points.map(function (p) { return applyM(m, p[0], p[1]); }) };
        if (e.type === 'polyline') {
          out.closed = e.closed;
          out.bulges = (e.bulges || []).map(function (b) { return det < 0 ? -b : b; });
        }
      } else if (e.type === 'circle' || e.type === 'arc' || e.type === 'ellipse') {
        var c = applyM(m, e.cx, e.cy);
        var u, v;
        if (e.type === 'ellipse') {
          u = applyV(m, e.rx * Math.cos(e.angle), e.rx * Math.sin(e.angle));
          v = applyV(m, -e.ry * Math.sin(e.angle), e.ry * Math.cos(e.angle));
        } else {
          u = applyV(m, e.r, 0); v = applyV(m, 0, e.r);
        }
        var lu = Math.hypot(u[0], u[1]), lv = Math.hypot(v[0], v[1]);
        var uniform = Math.abs(lu - lv) <= 1e-9 * Math.max(1, lu, lv) &&
          Math.abs(u[0] * v[0] + u[1] * v[1]) <= 1e-9 * Math.max(1, lu * lv);
        if (e.type === 'circle' && uniform)
          out = { type: 'circle', layer: layer, cx: c[0], cy: c[1], r: lu };
        else if (e.type === 'arc' && uniform) {
          var sweep = ((e.endDeg - e.startDeg) % 360 + 360) % 360;
          if (!sweep) sweep = 360;
          var a0 = Math.atan2(applyV(m, Math.cos(e.startDeg * Math.PI / 180),
            Math.sin(e.startDeg * Math.PI / 180))[1],
            applyV(m, Math.cos(e.startDeg * Math.PI / 180),
            Math.sin(e.startDeg * Math.PI / 180))[0]) * 180 / Math.PI;
          var a1 = Math.atan2(applyV(m, Math.cos(e.endDeg * Math.PI / 180),
            Math.sin(e.endDeg * Math.PI / 180))[1],
            applyV(m, Math.cos(e.endDeg * Math.PI / 180),
            Math.sin(e.endDeg * Math.PI / 180))[0]) * 180 / Math.PI;
          out = { type: 'arc', layer: layer, cx: c[0], cy: c[1], r: lu,
            startDeg: det < 0 ? a1 : a0, endDeg: (det < 0 ? a1 : a0) + sweep };
        } else if (e.type === 'arc') {
          var sweep2 = ((e.endDeg - e.startDeg) % 360 + 360) % 360;
          if (!sweep2) sweep2 = 360;
          var pts = [];
          for (var si = 0; si <= 48; si++) {
            var rad = (e.startDeg + sweep2 * si / 48) * Math.PI / 180;
            pts.push(applyM(m, e.cx + e.r * Math.cos(rad), e.cy + e.r * Math.sin(rad)));
          }
          out = { type: 'polyline', layer: layer, points: pts, bulges: [], closed: false };
        } else {
          /* 橢圓（或非等比圓）：共軛直徑 u/v → 協方差特徵值求半軸 */
          var sxx = u[0] * u[0] + v[0] * v[0], syy = u[1] * u[1] + v[1] * v[1];
          var sxy = u[0] * u[1] + v[0] * v[1];
          var tr = sxx + syy, disc = Math.sqrt(Math.max(0,
            (sxx - syy) * (sxx - syy) / 4 + sxy * sxy));
          var lmax = tr / 2 + disc, lmin = Math.max(0, tr / 2 - disc);
          out = { type: 'ellipse', layer: layer, cx: c[0], cy: c[1],
            rx: Math.sqrt(lmax), ry: Math.sqrt(lmin),
            angle: (function (a) { return a < 0 ? a + Math.PI : a; })(
              0.5 * Math.atan2(2 * sxy, sxx - syy)) };
        }
      } else if (e.type === 'text') {
        /* TEXT/ATTRIB/ATTDEF 插入點在 OCS 內（MTEXT 在圖面座標），
           先套 OCS 基底（230=-1 鏡射）再套上層變換。 */
        var tm = m;
        if (e._rawType !== 'MTEXT' && e.extrusion &&
            (e.extrusion[0] || e.extrusion[1] || e.extrusion[2] !== 1)) {
          var ob = ocsBasis(e.extrusion, e._rawType, layer);
          tm = compose(m, [ob[0], ob[1], ob[2], ob[3], 0, 0]);
        }
        var tdet = tm[0] * tm[3] - tm[1] * tm[2];
        var p = applyM(tm, e.x, e.y);
        var dir = applyV(tm, Math.cos(e.rotation * Math.PI / 180),
          Math.sin(e.rotation * Math.PI / 180));
        var up = applyV(tm, -Math.sin(e.rotation * Math.PI / 180),
          Math.cos(e.rotation * Math.PI / 180));
        var rotDeg = Math.atan2(dir[1], dir[0]) * 180 / Math.PI;
        if (tdet < 0) {
          diag.add('approx', 'mirrored-text', '鏡射圖塊文字以正向繪製',
            '圖塊被鏡射插入，文字位置已換算但不鏡射字形，以免文字反向難讀。',
            { entityType: e._rawType, layer: layer });
          /* 鏡射後基線若指向左/下（>90° 或 <=-90°），字會倒著畫；
             翻 180° 保持正向可讀，並沿原基線方向移一個估計字寬，
             讓文字仍落在原鏡射範圍內（寬字 1.0、窄字 0.6 倍字高）。 */
          if (rotDeg > 90 || rotDeg <= -90) {
            var estW = 0;
            String(e.text || '').split('\n').forEach(function (ln) {
              var w = 0;
              for (var ci = 0; ci < ln.length; ci++)
                w += ln.charCodeAt(ci) >= 0x1100 ? 1 : (ln[ci] === ' ' ? 0.3 : 0.6);
              if (w > estW) estW = w;
            });
            var dl = Math.hypot(dir[0], dir[1]) || 1;
            var shift = estW * (e.height || 2.5) * dl;
            p = [p[0] + dir[0] / dl * shift, p[1] + dir[1] / dl * shift];
            rotDeg += rotDeg > 90 ? -180 : 180;
          }
        }
        var ap = (e.alignX != null && e.alignY != null)
          ? applyM(tm, e.alignX, e.alignY) : null;
        out = { type: 'text', layer: layer, x: p[0], y: p[1],
          height: (e.height || 2.5) * Math.hypot(up[0], up[1]),
          text: e.text, segments: e.segments || null,
          halign: e.halign || 0, valign: e.valign || 0,
          alignX: ap ? ap[0] : null, alignY: ap ? ap[1] : null,
          attach: e.attach || 1,
          widthFactor: (e.widthFactor || 1) *
            (Math.hypot(up[0], up[1]) ? Math.hypot(dir[0], dir[1]) /
              Math.hypot(up[0], up[1]) : 1),
          rotation: (function (r) {
            return Math.abs(r - Math.round(r)) < 1e-9 ? Math.round(r) : r;
          })(rotDeg) };
      } else if (e.type === 'point') {
        var pp = applyM(m, e.x, e.y);
        out = { type: 'point', layer: layer, x: pp[0], y: pp[1] };
      }
      if (out) {
        out._rawType = e._rawType;
        out.paperSpace = space ? !!space.paperSpace : !!e.paperSpace;
        out.layout = space ? (space.layout || '') : (e.layout || '');
        entityDiag(e, layer); entities.push(out);
      }
    }
    function expandList(list, m, inheritLayer, stack, space) {
      for (var i = 0; i < list.length; i++) {
        if (expansionStopped) return;
        if (entities.length >= MAX_EXPANDED) { stopExpansion(); return; }
        var e = list[i];
        if (e.type === 'unsupported') {
          /* DIMENSION 的匿名圖塊（*D…）已含標註圖形，展開它 */
          var dimBlock = e.rawType === 'DIMENSION' && e.name &&
            blocks[e.name.toUpperCase()];
          if (dimBlock && stack.indexOf(e.name.toUpperCase()) < 0) {
            expandedInserts++;
            expandList(dimBlock.entities, m, e.layer,
              stack.concat([e.name.toUpperCase()]),
              space || { paperSpace: e.paperSpace, layout: e.layout });
          } else
            diag.add('skipped', 'unsupported-entity', '不支援的圖元未轉換',
              '內建 DXF 渲染不支援此圖元型別，已跳過；複雜圖面請用 AutoCAD 出圖。',
              { entityType: e.rawType, layer: e.layer });
          continue;
        }
        if (e.type === 'attdef') continue; // 屬性定義本身不繪製（值由 ATTRIB 帶）
        if (e.type === 'viewport') {
          var vp = Object.assign({}, e);
          vp.paperSpace = space ? !!space.paperSpace : !!e.paperSpace;
          vp.layout = space ? (space.layout || '') : (e.layout || '');
          entities.push(vp); continue;
        }
        if (e.type !== 'insert') { transformEntity(e, m, inheritLayer, space); continue; }
        var key = (e.name || '').toUpperCase();
        var block = blocks[key];
        var insLayer = (e.layer === '0' && inheritLayer) ? inheritLayer : e.layer;
        if (!block) {
          diag.add('skipped', 'block-not-found', '圖塊定義找不到未繪製',
            'INSERT 引用的圖塊在 BLOCKS 內找不到定義，該插入處未繪製。',
            { entityType: 'INSERT', layer: insLayer });
          continue;
        }
        if (stack.indexOf(key) >= 0 || stack.length >= 24) {
          diag.add('skipped', 'block-cycle', '圖塊循環巢狀未展開',
            '圖塊直接或間接插入自己，已停止該支展開，避免無限遞迴。',
            { entityType: 'INSERT', layer: insLayer });
          continue;
        }
        expandedInserts++;
        var rot = e.rotation * Math.PI / 180;
        var cosR = Math.cos(rot), sinR = Math.sin(rot);
        /* INSERT 插入點/陣列間距在 OCS 內：先在 OCS 算旋轉縮放，
           再以 OCS 基底換回圖面（230=-1 鏡射、非 Z 軸投影彙報）。 */
        var ob = ocsBasis(e.extrusion, 'INSERT', insLayer);
        var la = cosR * e.sx, lb = sinR * e.sx, lc = -sinR * e.sy, ld = cosR * e.sy;
        var lin = [ob[0] * la + ob[2] * lb, ob[1] * la + ob[3] * lb,
          ob[0] * lc + ob[2] * ld, ob[1] * lc + ob[3] * ld];
        var firstCellM = null;
        for (var row = 0; row < e.rowCount; row++)
          for (var col = 0; col < e.colCount; col++) {
            /* 空圖塊不產生圖元，圖元上限擋不住巨大陣列雙迴圈；
               總格數一併計入同一上限，超限列遺失清單並停止。 */
            if (++arrayCells > MAX_EXPANDED) { stopExpansion(); return; }
            var ox = col * e.colSpacing, oy = row * e.rowSpacing;
            var ix = e.x + ox * cosR - oy * sinR;
            var iy = e.y + ox * sinR + oy * cosR;
            var wx = ob[0] * ix + ob[2] * iy, wy = ob[1] * ix + ob[3] * iy;
            var local = [lin[0], lin[1], lin[2], lin[3],
              wx - (lin[0] * block.base[0] + lin[2] * block.base[1]),
              wy - (lin[1] * block.base[0] + lin[3] * block.base[1])];
            var cellM = compose(m, local);
            if (!firstCellM) firstCellM = cellM;
            expandList(block.entities, cellM, insLayer, stack.concat([key]),
              space || { paperSpace: e.paperSpace, layout: e.layout });
            if (expansionStopped) return;
          }
        /* ATTRIB 座標已是上層圖面座標，只套上層變換；常數屬性
           （ATTDEF flags bit 2）無 ATTRIB 時以定義預設值繪製 */
        var seenTags = {};
        (e.attribs || []).forEach(function (at) {
          seenTags[(at.tag || '').toUpperCase()] = true;
          if (at.text) transformEntity(at, m, insLayer,
              space || { paperSpace: e.paperSpace, layout: e.layout });
        });
        block.entities.forEach(function (be) {
          if (be.type === 'attdef' && (be.flags & 2) && !(be.flags & 1) && be.text &&
              !seenTags[(be.tag || '').toUpperCase()] && firstCellM)
            transformEntity({ type: 'text', layer: be.layer, x: be.x, y: be.y,
              height: be.height, text: be.text, segments: be.segments,
              rotation: be.rotation, halign: be.halign, valign: be.valign,
              alignX: be.alignX, alignY: be.alignY,
              widthFactor: be.widthFactor, attach: be.attach,
              flags: be.flags, extrusion: be.extrusion,
              _rawType: 'ATTDEF', _style: be._style }, firstCellM, insLayer,
              space || { paperSpace: e.paperSpace, layout: e.layout });
        });
      }
    }
    expandList(rawEntities, IDENT, null, []);
    /* ---------- #464 全部頁籤建頁（模型＋各圖紙版面） ----------
       舊版只繪第一個有視埠的版面（或只繪模型），其他頁籤列遺失
       清單跳過。現在每個頁籤各建一頁：模型頁＝模型空間圖元；
       圖紙版面頁＝該版面圖元＋各視埠把模型圖依比例/中心變換
       進版面並裁切。頁籤清單來自 OBJECTS 的 LAYOUT 物件（名稱/
       順序/紙張），缺 OBJECTS 時退回圖元 410 版面名。entities
       維持舊語意（第一個有視埠版面，否則模型，否則第一版面），
       供既有呼叫端相容；轉 PDF 改用 pages 逐頁籤出頁。 */
    var expandedEntities = entities.filter(function (e) {
      return e.type !== 'polyline' || e.points.length >= 2;
    });
    if (expandedEntities.length < entities.length)
      diag.add('skipped', 'degenerate-polyline', '點數不足的多段線已跳過',
        '只有 0 或 1 個頂點的多段線無法繪製，已跳過。',
        { count: entities.length - expandedEntities.length });
    var modelEnts = expandedEntities.filter(function (e) {
      return e.type !== 'viewport' && !e.paperSpace; });
    var paperEnts = expandedEntities.filter(function (e) {
      return e.type !== 'viewport' && e.paperSpace; });
    var allViewports = expandedEntities.filter(function (e) {
      return e.type === 'viewport'; });
    function usableVp(v) {
      return v.id !== 1 && v.status !== -1 && v.viewHeight > 0 &&
        v.width > 0 && v.height > 0;
    }
    /* 頁籤清單：LAYOUT 物件優先（依 tabOrder），圖元版面名補漏 */
    var tabs = [];
    var seenTab = {};
    layoutObjects.slice().sort(function (a, b) {
      return (a.tabOrder == null ? 999 : a.tabOrder) -
        (b.tabOrder == null ? 999 : b.tabOrder);
    }).forEach(function (lo) {
      var isModel = lo.tabOrder === 0 || /^model$/i.test(lo.name);
      var id = isModel ? 'model' : 'layout:' + lo.name;
      if (seenTab[id]) return;
      seenTab[id] = true;
      tabs.push({ id: id, name: isModel ? '模型' : lo.name,
        kind: isModel ? 'model' : 'layout', layoutName: isModel ? '' : lo.name,
        tabOrder: lo.tabOrder, paperWidthMm: lo.paperWidthMm || 0,
        paperHeightMm: lo.paperHeightMm || 0, paperName: lo.paperName || '',
        rotation: lo.rotation || 0 });
    });
    if (!seenTab.model) {
      tabs.unshift({ id: 'model', name: '模型', kind: 'model', layoutName: '',
        tabOrder: 0, paperWidthMm: 0, paperHeightMm: 0, paperName: '',
        rotation: 0 });
      seenTab.model = true;
    }
    expandedEntities.forEach(function (e) {
      if (!e.paperSpace) return;
      var ln = e.layout || '';
      var id = 'layout:' + ln;
      if (seenTab[id]) return;
      /* 無名版面圖元歸到既有第一個圖紙頁籤，不另開假頁籤 */
      if (!ln && tabs.some(function (t) { return t.kind === 'layout'; })) return;
      seenTab[id] = true;
      tabs.push({ id: id, name: ln || '圖紙版面', kind: 'layout',
        layoutName: ln, tabOrder: null, paperWidthMm: 0, paperHeightMm: 0,
        paperName: '', rotation: 0 });
    });
    var firstLayoutTab = tabs.filter(function (t) {
      return t.kind === 'layout'; })[0] || null;
    function tabPaperEnts(tab) {
      return paperEnts.filter(function (e) {
        var ln = e.layout || '';
        return ln === tab.layoutName ||
          (!ln && firstLayoutTab && tab.id === firstLayoutTab.id);
      });
    }
    function tabViewports(tab) {
      return allViewports.filter(function (v) {
        var ln = v.layout || '';
        return (ln === tab.layoutName ||
          (!ln && firstLayoutTab && tab.id === firstLayoutTab.id)) &&
          usableVp(v);
      });
    }
    function mapThroughViewport(e, vp, layoutName) {
      var k = vp.height / vp.viewHeight;
      var tw = -(vp.twist || 0) * Math.PI / 180;
      var cosT = Math.cos(tw), sinT = Math.sin(tw);
      function mp(x, y) {
        var dx = (x - vp.viewCx) * k, dy = (y - vp.viewCy) * k;
        return [vp.cx + dx * cosT - dy * sinT, vp.cy + dx * sinT + dy * cosT];
      }
      var o = Object.assign({}, e);
      o.paperSpace = true; o.layout = layoutName;
      o.clipRect = { minX: vp.cx - vp.width / 2, minY: vp.cy - vp.height / 2,
        maxX: vp.cx + vp.width / 2, maxY: vp.cy + vp.height / 2 };
      if (e.points) o.points = e.points.map(function (pt) { return mp(pt[0], pt[1]); });
      if (e.cx !== undefined && e.cy !== undefined) {
        var c = mp(e.cx, e.cy); o.cx = c[0]; o.cy = c[1];
        if (e.r) o.r = e.r * k;
        if (e.rx) o.rx = e.rx * k;
        if (e.ry) o.ry = e.ry * k;
        if (e.startDeg !== undefined) {
          o.startDeg = e.startDeg - (vp.twist || 0);
          o.endDeg = e.endDeg - (vp.twist || 0);
        }
        if (e.angle !== undefined) o.angle = e.angle + tw;
      }
      if (e.type === 'text' || e.type === 'point') {
        var q = mp(e.x, e.y); o.x = q[0]; o.y = q[1];
        if (e.type === 'text') {
          o.height = (e.height || 2.5) * k;
          o.rotation = (e.rotation || 0) - (vp.twist || 0);
          if (e.alignX != null && e.alignY != null) {
            var a = mp(e.alignX, e.alignY); o.alignX = a[0]; o.alignY = a[1];
          }
        }
      }
      return o;
    }
    var totalUsableVps = 0;
    var pages = tabs.map(function (tab) {
      var ents;
      if (tab.kind === 'model') ents = modelEnts.slice();
      else {
        ents = tabPaperEnts(tab).slice();
        var vps = tabViewports(tab);
        totalUsableVps += vps.length;
        vps.forEach(function (vp) {
          modelEnts.forEach(function (e) {
            ents.push(mapThroughViewport(e, vp, tab.layoutName));
          });
        });
      }
      return { id: tab.id, name: tab.name, kind: tab.kind,
        layoutName: tab.layoutName, tabOrder: tab.tabOrder,
        paperWidthMm: tab.paperWidthMm, paperHeightMm: tab.paperHeightMm,
        paperName: tab.paperName, rotation: tab.rotation,
        entities: ents, entityCount: ents.length, empty: ents.length === 0,
        bbox: null };
    });
    if (totalUsableVps > 0)
      diag.add('info', 'paper-space-viewport', '已依圖紙版面視埠繪製',
        '檔案含圖紙版面與視埠，模型圖元已依視埠比例與中心變換到圖紙座標並裁切到視埠範圍，比例與原版面一致。',
        { count: totalUsableVps });
    if (pages.length > 1)
      diag.add('info', 'layouts-listed', '全部頁籤已列出可勾選轉換',
        '模型與各圖紙版面頁籤都可勾選，每個勾選頁籤出 PDF 一頁；未勾選頁籤不出現在 PDF。',
        { count: pages.length });
    var emptyTabs = pages.filter(function (pg) { return pg.empty; });
    if (emptyTabs.length && pages.length > 1)
      diag.add('info', 'empty-layout', '空白頁籤預設不勾選',
        '空白頁籤沒有可繪製圖元，勾選視窗預設不勾；主動勾選會出一頁空白頁。',
        { count: emptyTabs.length });
    /* 舊語意 entities：第一個有可用視埠的版面，否則模型，否則第一版面 */
    var legacyPage = pages.filter(function (pg) {
      return pg.kind === 'layout' && tabViewports(
        tabs.filter(function (t) { return t.id === pg.id; })[0]).length;
    })[0] || pages.filter(function (pg) {
      return pg.kind === 'model' && pg.entities.length; })[0] ||
      pages.filter(function (pg) { return pg.entities.length; })[0] ||
      pages[0];
    entities = legacyPage ? legacyPage.entities : [];
    Object.keys(layerTable).forEach(function (name) {
      var rec = layerTable[name];
      var hidden = (rec.flags & 1) || rec.color < 0;
      if (!hidden) return;
      var n = entities.filter(function (e) { return e.layer === name; }).length;
      if (n) diag.add('approx', 'hidden-layer', '凍結或關閉圖層仍被繪製',
        '內建 DXF 渲染不套用圖層凍結/關閉狀態，該圖層圖元仍會出現在 PDF。',
        { layer: name, count: n });
    });
    var blockDefs = Object.keys(blocks).length;
    if (expandedInserts > 0)
      diag.add('info', 'block-expanded', '圖塊已展開繪製',
        'INSERT 圖塊已依插入點、旋轉、縮放與陣列展開，圖塊內圖元已繪製到 PDF。',
        { count: expandedInserts });
    if (blockDefs > 0)
      diag.add('info', 'block-definitions', '圖塊定義未直接繪製',
        'BLOCKS 內的圖塊原件不會直接出現在 PDF；只有 INSERT 插入處展開後才會顯示。',
        { count: blockDefs });
    if (!insUnits)
      diag.add('normalized', 'unit-assumed-mm', 'DXF 未指定單位，以 mm 計算',
        '檔內沒有 $INSUNITS，座標單位假設為 mm；若原圖不是 mm，比例會不對。');
    else if (!{ 1: 1, 2: 1, 4: 1, 5: 1, 6: 1 }[insUnits])
      diag.add('approx', 'unit-unknown', '不認識的 DXF 單位代碼，以 mm 計算',
        '單位代碼不在支援清單（英吋/英尺/mm/cm/m）內，座標以 mm 計算，比例可能不對。');
    function bboxOf(list) {
    var bbox = null;
    list.forEach(function (e) {
      var pts;
      if (e.type === 'text') {
        /* 文字範圍用估計字寬算四角（含對齊與寬度係數），只用插入點
           會讓右/中對齊文字伸出圖面範圍被裁掉或比例算錯。 */
        var h = e.height || 2.5, wf = e.widthFactor || 1;
        var lines = String(e.text || '').split('\n');
        var estW = 0;
        lines.forEach(function (ln) {
          var w = 0;
          for (var ci = 0; ci < ln.length; ci++)
            w += ln.charCodeAt(ci) >= 0x1100 ? 1 : (ln[ci] === ' ' ? 0.3 : 0.6);
          if (w > estW) estW = w;
        });
        estW *= h * wf;
        var x0 = (e.halign === 1 || e.halign === 4) ? -estW / 2
          : e.halign === 2 ? -estW : 0;
        var yTop = h, yBot = -h * 0.25 - (lines.length - 1) * h * 1.2;
        if (e.valign === 3) { yTop = 0; yBot = -h * 1.25 - (lines.length - 1) * h * 1.2; }
        else if (e.valign === 2) { yTop = h / 2; yBot = -h / 2 - (lines.length - 1) * h * 1.2; }
        else if (e.valign === 1) { yTop = h * 1.25; yBot = -(lines.length - 1) * h * 1.2; }
        var ox = (e.halign || e.valign) && e.alignX != null ? e.alignX : e.x;
        var oy = (e.halign || e.valign) && e.alignY != null ? e.alignY : e.y;
        var rr = (e.rotation || 0) * Math.PI / 180;
        var cosR2 = Math.cos(rr), sinR2 = Math.sin(rr);
        pts = [[x0, yBot], [x0 + estW, yBot], [x0 + estW, yTop], [x0, yTop]]
          .map(function (q) {
            return [ox + q[0] * cosR2 - q[1] * sinR2,
              oy + q[0] * sinR2 + q[1] * cosR2];
          });
      } else if (e.points) pts = e.points;
      else if (e.cx !== undefined)
        pts = [[e.cx - (e.r || e.rx || 0), e.cy - (e.r || e.ry || 0)],
          [e.cx + (e.r || e.rx || 0), e.cy + (e.r || e.ry || 0)]];
      else pts = [[e.x, e.y], [e.x, e.y]];
      if (e.clipRect)
        pts = pts.map(function (q) {
          return [Math.max(e.clipRect.minX, Math.min(e.clipRect.maxX, q[0])),
            Math.max(e.clipRect.minY, Math.min(e.clipRect.maxY, q[1]))];
        }).concat([[e.clipRect.minX, e.clipRect.minY],
          [e.clipRect.maxX, e.clipRect.maxY]]);
      pts.forEach(function (p) {
        if (!bbox) bbox = { minX: p[0], minY: p[1], maxX: p[0], maxY: p[1] };
        else {
          bbox.minX = Math.min(bbox.minX, p[0]); bbox.minY = Math.min(bbox.minY, p[1]);
          bbox.maxX = Math.max(bbox.maxX, p[0]); bbox.maxY = Math.max(bbox.maxY, p[1]);
        }
      });
    });
    return bbox;
    }
    pages.forEach(function (pg) { pg.bbox = bboxOf(pg.entities); });
    var bbox = legacyPage ? legacyPage.bbox : null;
    var diagnostics = diag.list();
    return { entities: entities, layers: Object.keys(layers), insUnits: insUnits, bbox: bbox,
      pages: pages,
      layouts: pages.map(function (pg) {
        return { id: pg.id, name: pg.name, kind: pg.kind,
          layoutName: pg.layoutName, tabOrder: pg.tabOrder,
          paperWidthMm: pg.paperWidthMm, paperHeightMm: pg.paperHeightMm,
          paperName: pg.paperName, rotation: pg.rotation,
          entityCount: pg.entityCount, empty: pg.empty };
      }),
      blockCount: blockDefs, expandedInserts: expandedInserts,
      diagnostics: diagnostics, summary: summarizeDiagnostics(diagnostics) };
  }

  /* MTEXT 寫出跳脫：反斜線與 { } 是格式碼字元，字面出現時必須
     跳脫（\\ \{ \}），否則讀取端會把括號當分組吃掉。順序先跳脫
     反斜線、再括號、最後換行轉 \P，避免把 \P 的反斜線重複跳脫。 */
  function escapeMtext(text) {
    return String(text == null ? '' : text).replace(/\r\n?/g, '\n')
      .replace(/\\/g, '\\\\').replace(/\{/g, '\\{').replace(/\}/g, '\\}')
      .replace(/\n/g, '\\P');
  }
  /* MTEXT 長文字分段：規格群碼 3 每段最多 250 字元、群碼 1 為
     最後一段（同樣 <=250）；同時限制 UTF-8 位元組 <=250，
     避免 250 個中文字（750 bytes）被以位元組計長的讀取端截斷。
     切點不落在跳脫序列（\\ \{ \} \P）或 surrogate pair 中間；
     附近有不靠空白的切點時優先用它，避免某段以空白開頭/結尾
     被其他讀取端 trim 掉。 */
  function utf8Bytes(str) {
    var n = 0;
    for (var i = 0; i < str.length; i++) {
      var cc = str.charCodeAt(i);
      if (cc < 0x80) n += 1;
      else if (cc < 0x800) n += 2;
      else if (cc >= 0xD800 && cc <= 0xDBFF && i + 1 < str.length &&
          str.charCodeAt(i + 1) >= 0xDC00 && str.charCodeAt(i + 1) <= 0xDFFF) {
        n += 4; i++;
      } else n += 3;
    }
    return n;
  }
  function splitMtextChunks(escaped) {
    var s = String(escaped || ''), chunks = [], start = 0;
    while (s.length - start > 250 || utf8Bytes(s.slice(start)) > 250) {
      var bounds = [], i = start, bytes = 0;
      while (i < s.length && i - start <= 250) {
        var step = 1, cc = s.charCodeAt(i);
        if (s[i] === '\\' && i + 1 < s.length) step = 2;
        else if (cc >= 0xD800 && cc <= 0xDBFF && i + 1 < s.length &&
            s.charCodeAt(i + 1) >= 0xDC00 && s.charCodeAt(i + 1) <= 0xDFFF) step = 2;
        var stepBytes = utf8Bytes(s.slice(i, i + step));
        if (bytes + stepBytes > 250) break;
        bytes += stepBytes;
        i += step;
        if (i - start <= 250) bounds.push(i);
      }
      var end = bounds[bounds.length - 1];
      for (var bi = bounds.length - 1; bi >= 0 && bounds[bi] > start + 200; bi--) {
        var b = bounds[bi];
        if (!/[ \t]/.test(s[b - 1]) && !/[ \t]/.test(s[b])) { end = b; break; }
      }
      chunks.push(s.slice(start, end));
      start = end;
    }
    chunks.push(s.slice(start));
    return chunks;
  }
  /* MTEXT 讀取清理：還原跳脫字元（\\ \{ \}）、\P/\N 換行、
     \~ 不斷行空白；移除分組括號與真格式碼（\f字型; \C顏色;
     \H字高; \p段落; 等以 ; 結尾者，及 \L\l\O\o\K\k 開關碼）。
     不認識且無 ; 的 \x 保留原樣，不吃掉可能是路徑等字面文字。 */
  /* 真 MTEXT 格式碼判定：只認已知碼字母且參數形狀正確。
     路徑文字 C:\\temp; 的 \\t 後面是 emp（追蹤碼參數必須是數字），
     未知 \\x; 也不是格式碼，兩者都要保留字面，不能整段吃掉。 */
  function mtextFormatCodeEnd(s, i) {
    var n = s[i + 1];
    if (!n || !/[A-Za-z]/.test(n)) return -1;
    var semi = s.indexOf(';', i + 2);
    if (semi <= i + 1 || semi - i > 64) return -1;
    var arg = s.slice(i + 2, semi);
    if (/[\\{}\n]/.test(arg)) return -1;
    var ok = false;
    if ('fF'.indexOf(n) >= 0) ok = /^[A-Za-z0-9 _\-\u4e00-\u9fff]+(\|[A-Za-z0-9]+)*$/.test(arg);
    else if ('Cc'.indexOf(n) >= 0) ok = /^\d+$/.test(arg);
    else if ('HhWwQqTt'.indexOf(n) >= 0) ok = /^-?\d+(\.\d+)?x?$/.test(arg);
    else if ('Aa'.indexOf(n) >= 0) ok = /^\d$/.test(arg);
    else if (n === 'p') ok = /^[A-Za-z0-9.,+\- ]*$/.test(arg);
    else if (n === 'S') ok = /^[^;]*[\^#\/][^;]*$/.test(arg);
    return ok ? semi : -1;
  }
  /* CAD 文字解碼：%% 控制碼（TEXT/ATTRIB/MTEXT 通用）與 MTEXT
     格式碼。%%c 直徑 Ø、%%d °、%%p ±、%%% %、%%nnn 字元碼、
     %%o/%%u/%%k 上劃線/下劃線/刪除線開關（台灣電力單線圖線徑
     mm² 以數字上劃線標示，%%o5.5%%o 不是直徑、是上劃線 5.5）；
     \U+XXXX Unicode 碼點。回傳純文字與帶線段落 segments，
     繪製端依 segments 真的畫上/下劃線，不原樣印出控制碼。 */
  function decodeCadText(s, isMtext) {
    s = String(s || '');
    var segments = [], cur = null;
    var over = false, under = false, strike = false;
    function push(txt) {
      if (!txt) return;
      if (!cur || cur.overline !== over || cur.underline !== under ||
          cur.strike !== strike) {
        cur = { text: '', overline: over, underline: under, strike: strike };
        segments.push(cur);
      }
      cur.text += txt;
    }
    for (var i = 0; i < s.length; i++) {
      var ch = s[i];
      if (ch === '%' && s[i + 1] === '%') {
        var n = s[i + 2];
        if (n == null) { push('%'); break; }
        var low = n.toLowerCase();
        if (low === 'c') { push('\u00D8'); i += 2; continue; }
        if (low === 'd') { push('\u00B0'); i += 2; continue; }
        if (low === 'p') { push('\u00B1'); i += 2; continue; }
        if (n === '%') { push('%'); i += 2; continue; }
        if (low === 'o') { over = !over; i += 2; continue; }
        if (low === 'u') { under = !under; i += 2; continue; }
        if (low === 'k') { strike = !strike; i += 2; continue; }
        if (/^\d{3}$/.test(s.slice(i + 2, i + 5))) {
          push(String.fromCharCode(parseInt(s.slice(i + 2, i + 5), 10)));
          i += 4; continue;
        }
        push('%%'); i += 1; continue;
      }
      if (ch === '\\' && (s[i + 1] === 'U' || s[i + 1] === 'u') &&
          s[i + 2] === '+' && /^[0-9A-Fa-f]{4}$/.test(s.slice(i + 3, i + 7))) {
        var hex = s.slice(i + 3, i + 7);
        push(String.fromCodePoint(parseInt(hex, 16)));
        i += 2 + hex.length; continue;
      }
      if (isMtext && (ch === '{' || ch === '}')) continue;
      if (isMtext && ch === '\\') {
        var m = s[i + 1];
        if (m == null) { push('\\'); break; }
        if (m === '\\' || m === '{' || m === '}') { push(m); i++; continue; }
        if (m === 'P' || m === 'N') { push('\n'); i++; continue; }
        if (m === '~') { push('\u00A0'); i++; continue; }
        if (m === 'O') { over = true; i++; continue; }
        if (m === 'o') { over = false; i++; continue; }
        if (m === 'L') { under = true; i++; continue; }
        if (m === 'l') { under = false; i++; continue; }
        if (m === 'K') { strike = true; i++; continue; }
        if (m === 'k') { strike = false; i++; continue; }
        if (/[A-Za-z]/.test(m)) {
          var semi = mtextFormatCodeEnd(s, i);
          if (semi > 0) { i = semi; continue; }
        }
        push(ch + m); i++; continue;
      }
      push(ch);
    }
    return { text: segments.map(function (g) { return g.text; }).join(''),
      segments: segments };
  }
  function cleanMtext(s) { return decodeCadText(s, true).text; }
  /* 是否含真格式碼（供遺失清單）：跳脫字元不算，分組括號、
     換行/開關碼與以 ; 結尾的格式碼才算。 */
  function mtextHasFormatting(s) {
    s = String(s || '');
    for (var i = 0; i < s.length; i++) {
      var ch = s[i];
      if (ch === '{' || ch === '}') return true;
      if (ch !== '\\') continue;
      var n = s[i + 1];
      if (n == null) break;
      if (n === '\\' || n === '{' || n === '}') { i++; continue; }
      if (n === 'P' || n === 'N' || n === '~' || 'LlOoKk'.indexOf(n) >= 0) return true;
      if (mtextFormatCodeEnd(s, i) > 0) return true;
      i++;
    }
    return false;
  }

  /* 圖面等比縮放置中：回傳 pt/單位 k 與左下偏移（置中，不是靠左下）。
     文字大小 = 字高 × k，不設最小字級下限——下限會讓小比例圖面的
     文字相對放大好幾倍擠成黑團；向量 PDF 放大檢視仍可讀。 */
  function fitToPage(bbox, pageW, pageH, margin, mmPerUnit) {
    var bb = bbox || { minX: 0, minY: 0, maxX: 100, maxY: 100 };
    var w = Math.max(1e-9, bb.maxX - bb.minX);
    var h = Math.max(1e-9, bb.maxY - bb.minY);
    var mm = mmPerUnit || 1;
    var k = Math.min((pageW - margin * 2) / (w * mm * 72 / 25.4),
      (pageH - margin * 2) / (h * mm * 72 / 25.4)) * mm * 72 / 25.4;
    return { k: k, minX: bb.minX, minY: bb.minY,
      offsetX: (pageW - w * k) / 2, offsetY: (pageH - h * k) / 2,
      widthPt: w * k, heightPt: h * k };
  }

  /* $INSUNITS → mm 倍率（1=英吋 2=英尺 4=mm 5=cm 6=m，0=未指定當 mm） */
  function insUnitsToMm(u) {
    return { 1: 25.4, 2: 304.8, 4: 1, 5: 10, 6: 1000 }[u] || 1;
  }

  function rgbToTrueColor(c) {
    if (!Array.isArray(c) || c.length < 3) return null;
    var v = c.slice(0, 3).map(function (x) {
      return Math.max(0, Math.min(255, Math.round((+x || 0) * 255)));
    });
    return (v[0] << 16) | (v[1] << 8) | v[2];
  }
  /* DXF 群碼 370 線寬只允許固定列舉值（1/100 mm），寫任意整數
     （如 212/423）會被 CAD 軟體判定無效，必須吸附到最近的合法值。 */
  var LINEWEIGHTS = [0, 5, 9, 13, 15, 18, 20, 25, 30, 35, 40, 50, 53, 60,
    70, 80, 90, 100, 106, 120, 140, 158, 200, 211];
  function snapLineweight(v) {
    var best = LINEWEIGHTS[0];
    LINEWEIGHTS.forEach(function (w) {
      if (Math.abs(w - v) < Math.abs(best - v)) best = w;
    });
    return best;
  }
  function stylePairs(pair, e) {
    if (e.linetype && !/^continuous$/i.test(e.linetype)) pair(6, e.linetype);
    var tc = e.trueColor != null ? e.trueColor : rgbToTrueColor(e.color);
    if (tc != null) pair(420, tc);
    if (e.lineweight != null && e.lineweight > 0)
      pair(370, snapLineweight(Math.round(e.lineweight)));
  }
  /* 圖元範圍（$EXTMIN/$EXTMAX 用）：缺這兩個 HEADER 變數時，
     部分 CAD 檢視器（如 LibreOffice Draw）會直接拒絕載入整個 DXF。 */
  function entitiesExtents(entities) {
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    function eat(x, y) {
      if (!isFinite(x) || !isFinite(y)) return;
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
    }
    (entities || []).forEach(function (e) {
      (e.points || []).forEach(function (p) { eat(p[0], p[1]); });
      (e.controlPoints || []).forEach(function (p) { eat(p[0], p[1]); });
      if (e.cx != null && e.cy != null) {
        var r = Math.max(e.r || 0, e.rx || 0, e.ry || 0);
        eat(e.cx - r, e.cy - r); eat(e.cx + r, e.cy + r);
      }
      if (e.x != null && e.y != null) eat(e.x, e.y);
    });
    if (!isFinite(minX)) return { minX: 0, minY: 0, maxX: 1, maxY: 1 };
    if (maxX <= minX) maxX = minX + 1;
    if (maxY <= minY) maxY = minY + 1;
    return { minX: minX, minY: minY, maxX: maxX, maxY: maxY };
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
    /* HEADER 最後組裝（$HANDSEED 要大於所有已用 handle）；
       $EXTMIN/$EXTMAX 必填，缺了部分檢視器拒載整個檔案。 */
    out = [];
    var layerStyle = {}, linetypes = { Continuous: null }, styles = {};
    entities.forEach(function (e) {
      var L = e.layer || '0';
      if (!layerStyle[L] && (e.layerColor || e.color)) layerStyle[L] = e.layerColor || e.color;
      if (e.linetype) linetypes[e.linetype] = e.dashPattern || null;
      if (e.style || e.font) styles[e.style || e.font] = e.font || e.style;
    });
    section('TABLES');
    /* 表頭要有自己的 handle（5）與 AcDbSymbolTable，記錄的 330 指向表頭；
       缺表頭 handle 會被判定無效表格。 */
    function tableHead(name, count) {
      var th = H();
      pair(0, 'TABLE'); pair(2, name); pair(5, th); pair(330, 0);
      pair(100, 'AcDbSymbolTable'); pair(70, count);
      return th;
    }
    var ltypeTable = tableHead('LTYPE', Object.keys(linetypes).length);
    Object.keys(linetypes).forEach(function (name) {
      var pat = linetypes[name] || [];
      pair(0, 'LTYPE'); pair(5, H()); pair(330, ltypeTable);
      pair(100, 'AcDbSymbolTableRecord'); pair(100, 'AcDbLinetypeTableRecord');
      pair(2, name); pair(70, 0); pair(3, name); pair(72, 65);
      pair(73, pat.length); pair(40, pat.reduce(function (a, b) { return a + Math.abs(b); }, 0));
      pat.forEach(function (d) { pair(49, d); pair(74, 0); });
    });
    pair(0, 'ENDTAB');
    var styleTable = tableHead('STYLE', Object.keys(styles).length + 1);
    [['Standard', 'txt']].concat(Object.keys(styles).map(function (k) { return [k, styles[k]]; }))
      .forEach(function (st) {
        pair(0, 'STYLE'); pair(5, H()); pair(330, styleTable);
        pair(100, 'AcDbSymbolTableRecord'); pair(100, 'AcDbTextStyleTableRecord');
        pair(2, st[0]); pair(70, 0); pair(40, 0); pair(41, 1); pair(50, 0);
        pair(71, 0); pair(42, 2.5); pair(3, st[1]); pair(4, '');
      });
    pair(0, 'ENDTAB');
    var layerTable = tableHead('LAYER', Object.keys(layerSet).length);
    Object.keys(layerSet).forEach(function (L) {
      pair(0, 'LAYER'); pair(5, H()); pair(330, layerTable);
      pair(100, 'AcDbSymbolTableRecord'); pair(100, 'AcDbLayerTableRecord');
      pair(2, L); pair(70, 0); pair(62, LAYER_COLORS[L] || 7);
      var tc = rgbToTrueColor(layerStyle[L]); if (tc != null) pair(420, tc);
      pair(6, 'Continuous');
    });
    pair(0, 'ENDTAB');
    /* BLOCK_RECORD 表：嚴格讀取端（ODA 封裝 DWG）要求 *Model_Space/
       *Paper_Space 有對應記錄，缺了可能整檔拒絕轉換（#455）。 */
    var blockRecTable = tableHead('BLOCK_RECORD', 2);
    ['*Model_Space', '*Paper_Space'].forEach(function (bn) {
      pair(0, 'BLOCK_RECORD'); pair(5, H()); pair(330, blockRecTable);
      pair(100, 'AcDbSymbolTableRecord'); pair(100, 'AcDbBlockTableRecord');
      pair(2, bn); pair(70, 0);
    });
    pair(0, 'ENDTAB');
    endsec();
    section('BLOCKS');
    pair(0, 'BLOCK'); pair(5, H()); pair(330, 0);
    pair(100, 'AcDbEntity'); pair(8, '0'); pair(100, 'AcDbBlockBegin');
    pair(2, '*Model_Space'); pair(70, 0); pair(10, 0); pair(20, 0); pair(30, 0);
    pair(0, 'ENDBLK'); pair(5, H()); pair(330, 0);
    pair(100, 'AcDbEntity'); pair(8, '0'); pair(100, 'AcDbBlockEnd');
    pair(0, 'BLOCK'); pair(5, H()); pair(330, 0);
    pair(100, 'AcDbEntity'); pair(8, '0'); pair(100, 'AcDbBlockBegin');
    pair(2, '*Paper_Space'); pair(70, 0); pair(10, 0); pair(20, 0); pair(30, 0);
    pair(0, 'ENDBLK'); pair(5, H()); pair(330, 0);
    pair(100, 'AcDbEntity'); pair(8, '0'); pair(100, 'AcDbBlockEnd');
    endsec();
    section('ENTITIES');
    entities.forEach(function (e) {
      if (!writeEntity(pair, H, e) && opts.onDiagnostic)
        opts.onDiagnostic('skipped', 'unknown-entity', '未知或不完整的圖元未寫入',
          '圖元型別不認識或點數不足，寫出 DXF 時已跳過，不中斷整批匯出。',
          { entityType: e.type || '', layer: e.layer || '' });
    });
    endsec();
    /* OBJECTS 根字典：AC1015+ 標準結構，缺了嚴格讀取端可能拒載 */
    section('OBJECTS');
    pair(0, 'DICTIONARY'); pair(5, H()); pair(330, 0);
    pair(100, 'AcDbDictionary'); pair(281, 1);
    endsec();
    pair(0, 'EOF');
    var ext = entitiesExtents(entities);
    var header = [];
    function hpair(c, v) {
      header.push(String(c));
      header.push(typeof v === 'number' ? String(+v.toFixed(6)) : String(v));
    }
    hpair(0, 'SECTION'); hpair(2, 'HEADER');
    hpair(9, '$ACADVER'); hpair(1, 'AC1021');
    hpair(9, '$DWGCODEPAGE'); hpair(3, 'ANSI_1252');
    hpair(9, '$EXTMIN'); hpair(10, ext.minX); hpair(20, ext.minY); hpair(30, 0);
    hpair(9, '$EXTMAX'); hpair(10, ext.maxX); hpair(20, ext.maxY); hpair(30, 0);
    hpair(9, '$LIMMIN'); hpair(10, ext.minX); hpair(20, ext.minY);
    hpair(9, '$LIMMAX'); hpair(10, ext.maxX); hpair(20, ext.maxY);
    hpair(9, '$HANDSEED'); hpair(5, handle.toString(16).toUpperCase());
    hpair(9, '$INSUNITS'); hpair(70, insUnits);
    hpair(0, 'ENDSEC');
    return header.concat(out).join('\n') + '\n';
  }

  function writeEntity(pair, H, e) {
    var layer = e.layer || '0';
    if (e.type === 'circle') {
      pair(0, 'CIRCLE'); pair(5, H()); pair(330, 0);
      pair(100, 'AcDbEntity'); pair(8, layer); stylePairs(pair, e); pair(100, 'AcDbCircle');
      pair(10, e.cx); pair(20, e.cy); pair(30, 0); pair(40, e.r); return true;
    }
    if (e.type === 'arc') {
      pair(0, 'ARC'); pair(5, H()); pair(330, 0);
      pair(100, 'AcDbEntity'); pair(8, layer); stylePairs(pair, e); pair(100, 'AcDbCircle');
      pair(10, e.cx); pair(20, e.cy); pair(30, 0); pair(40, e.r);
      pair(100, 'AcDbArc'); pair(50, e.startDeg || 0); pair(51, e.endDeg || 360); return true;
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
      pair(100, 'AcDbEntity'); pair(8, layer); stylePairs(pair, e); pair(100, 'AcDbEllipse');
      pair(10, e.cx); pair(20, e.cy); pair(30, 0);
      pair(11, mx); pair(21, my); pair(31, 0);
      pair(40, major ? +(minor / major).toFixed(6) : 1); pair(41, 0); pair(42, 6.283185307179586);
      return true;
    }
    if (e.type === 'text') {
      pair(0, 'MTEXT'); pair(5, H()); pair(330, 0);
      pair(100, 'AcDbEntity'); pair(8, layer); stylePairs(pair, e); pair(100, 'AcDbMText');
      pair(10, e.x); pair(20, e.y); pair(30, 0);
      pair(40, e.height || 2.5); pair(41, e.width || 0); pair(71, 1); pair(72, 1);
      if (e.rotation) pair(50, e.rotation);
      pair(7, e.style || e.font || 'Standard');
      /* 跳脫後分段：群碼 3 為前段（每段 <=250 字元），
         群碼 1 為最後一段（<=250），依序串接即完整文字。 */
      var chunks = splitMtextChunks(escapeMtext(e.text || ''));
      chunks.forEach(function (chunk, ci) {
        pair(ci < chunks.length - 1 ? 3 : 1, chunk);
      });
      return true;
    }
    if (e.type === 'line') {
      pair(0, 'LINE'); pair(5, H()); pair(330, 0);
      pair(100, 'AcDbEntity'); pair(8, layer); stylePairs(pair, e); pair(100, 'AcDbLine');
      pair(10, e.points[0][0]); pair(20, e.points[0][1]); pair(30, 0);
      pair(11, e.points[1][0]); pair(21, e.points[1][1]); pair(31, 0); return true;
    }
    if (e.type === 'point') {
      pair(0, 'POINT'); pair(5, H()); pair(330, 0);
      pair(100, 'AcDbEntity'); pair(8, layer); stylePairs(pair, e); pair(100, 'AcDbPoint');
      pair(10, e.x); pair(20, e.y); pair(30, 0); return true;
    }
    if (e.type === 'spline' && Array.isArray(e.controlPoints) && e.controlPoints.length >= 4) {
      pair(0, 'SPLINE'); pair(5, H()); pair(330, 0);
      pair(100, 'AcDbEntity'); pair(8, layer); stylePairs(pair, e); pair(100, 'AcDbSpline');
      pair(210, 0); pair(220, 0); pair(230, 1);
      pair(70, e.closed ? 11 : 8); pair(71, 3);
      pair(72, e.controlPoints.length + 4); pair(73, e.controlPoints.length); pair(74, 0);
      pair(42, 0.0000001); pair(43, 0.0000001); pair(44, 0.0000001);
      var nSeg = e.controlPoints.length - 3;
      [0,0,0,0].forEach(function (k) { pair(40, k); });
      for (var ki = 1; ki < nSeg; ki++) pair(40, ki);
      [nSeg,nSeg,nSeg,nSeg].forEach(function (k) { pair(40, k); });
      e.controlPoints.forEach(function (pt) { pair(10, pt[0]); pair(20, pt[1]); pair(30, 0); });
      return true;
    }
    if (e.type === 'hatch' && Array.isArray(e.points) && e.points.length >= 3) {
      pair(0, 'HATCH'); pair(5, H()); pair(330, 0);
      pair(100, 'AcDbEntity'); pair(8, layer); stylePairs(pair, e); pair(100, 'AcDbHatch');
      pair(10, 0); pair(20, 0); pair(30, 0);
      pair(210, 0); pair(220, 0); pair(230, 1);
      pair(2, 'SOLID'); pair(70, 1); pair(71, 0); pair(91, 1);
      pair(92, 7); pair(72, 0); pair(73, 1); pair(93, e.points.length);
      e.points.forEach(function (pt) { pair(10, pt[0]); pair(20, pt[1]); });
      pair(97, 0); pair(75, 0); pair(76, 1); pair(98, 0);
      return true;
    }
    /* 未知型別或點數不足直接略過，不中斷整批匯出（遺失清單會列出） */
    if (!Array.isArray(e.points) || e.points.length < 2) return false;
    pair(0, 'LWPOLYLINE'); pair(5, H()); pair(330, 0);
    pair(100, 'AcDbEntity'); pair(8, layer); stylePairs(pair, e); pair(100, 'AcDbPolyline');
    pair(90, e.points.length); pair(70, e.closed ? 1 : 0);
    e.points.forEach(function (pt, pi) {
      pair(10, pt[0]); pair(20, pt[1]);
      if (e.bulges && e.bulges[pi]) pair(42, e.bulges[pi]);
    });
    return true;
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
    var diag = createDiagnostics();
    (shapes || []).forEach(function (sh) {
      var pts = sh.points || [];
      if (pts.length < 2 && sh.segments) {
        pts = [];
        sh.segments.forEach(function (sg) {
          (sg.pts || []).forEach(function (p) { pts.push(p); });
        });
      }
      if (pts.length < 2) {
        diag.add('skipped', 'degenerate-shape', '點數不足的形狀已跳過',
          '只有 0 或 1 個點的向量形狀無法轉成 CAD 圖元，已跳過。',
          { layer: sh.layer || '' });
        return;
      }
      var rawLayer = sh.layer || opts.defaultLayer || 'PDF-VECTOR';
      var layer = sanitizeLayer(rawLayer);
      if (layer !== rawLayer)
        diag.add('normalized', 'layer-name-sanitized', '圖層名稱已修正',
          '圖層名稱含 DXF 不允許的字元，已換成底線。', { layer: layer });
      var isFill = sh.paint === 'fill' || sh.paint === 'fillStroke';
      var isStroke = sh.paint !== 'fill';
      var dashPat = sh.dash && sh.dash.array && sh.dash.array.length
        ? sh.dash.array.map(function (d, i) { return (i % 2 ? -1 : 1) * Math.abs(d) * perPt; }) : null;
      var baseStyle = { layer: layer, layerColor: sh.stroke || sh.fill,
        color: isStroke ? sh.stroke : sh.fill,
        /* 370 線寬固定以 1/100 mm 計，與座標輸出單位無關 */
        lineweight: sh.lineWidth ? Math.max(0, Math.round(sh.lineWidth * 25.4 / 72 * 100)) : null,
        linetype: dashPat ? 'PDF-DASH-' + dashPat.map(function (d) { return Math.round(Math.abs(d) * 100); }).join('-') : null,
        dashPattern: dashPat };
      if (sh.clipRect && sh.bbox) {
        var cr = sh.clipRect, bb = sh.bbox;
        if (bb[0] + bb[2] < cr[0] || bb[1] + bb[3] < cr[1] || bb[0] > cr[0] + cr[2] || bb[1] > cr[1] + cr[3]) {
          diag.add('skipped', 'clipped-out', '裁切範圍外形狀已跳過',
            '形狀完全在 PDF 裁切範圍外，不寫入 DXF。', { layer: layer }); return;
        }
        if (bb[0] < cr[0] || bb[1] < cr[1] || bb[0] + bb[2] > cr[0] + cr[2] || bb[1] + bb[3] > cr[1] + cr[3])
          diag.add('approx', 'clip-partial', '裁切邊界未精確套用',
            '形狀跨越裁切邊界，DXF 保留完整形狀，邊界外部分可能出現。', { layer: layer });
      } else if (sh.hasClip && !sh.clipRect)
        diag.add('approx', 'clip-lost', '裁切範圍未保留',
          'PDF 裁切路徑不寫入 DXF，被裁掉的部分可能完整出現。', { layer: layer });
      var circle = sh.closed ? fitCircle(pts) : null;
      if (circle && !isFill) {
        diag.add('normalized', 'circle-fitted', '近圓形狀擬合為真圓',
          '封閉形狀圓度達標，改以真正的 CIRCLE 圖元輸出。', { layer: layer });
        entities.push(Object.assign({}, baseStyle, { type: 'circle',
          cx: X(circle.cx), cy: Y(circle.cy), r: circle.r * perPt }));
        return;
      }
      // 依 segments 拆：直線段 LWPOLYLINE、貝茲段真 SPLINE（控制點不折線化）
      var segs = sh.segments || [];
      var emitted = false;
      if (segs.length) {
        var cur = null, run = [];
        var flushRun = function () {
          if (run.length >= 2) { entities.push(Object.assign({}, baseStyle,
            { type: 'polyline', closed: false, points: run })); emitted = true; }
          run = [];
        };
        segs.forEach(function (sg) {
          if (sg.op === 'm') { flushRun(); cur = sg.pts[0]; run = [[X(cur[0]), Y(cur[1])]]; }
          else if (sg.op === 'l' || sg.op === 're') {
            (sg.pts || []).forEach(function (pt) { run.push([X(pt[0]), Y(pt[1])]); cur = pt; });
          } else if (sg.op === 'c' || sg.op === 'v' || sg.op === 'y') {
            flushRun();
            if (!cur) return;
            var c1 = sg.op === 'v' ? cur : sg.pts[0];
            var c2 = sg.op === 'y' ? sg.pts[1] : sg.pts[1];
            var end = sg.pts[sg.pts.length - 1];
            entities.push(Object.assign({}, baseStyle, { type: 'spline',
              controlPoints: [cur, c1, c2, end].map(function (pt) { return [X(pt[0]), Y(pt[1])]; }) }));
            emitted = true; cur = end; run = [[X(cur[0]), Y(cur[1])]];
          } else if (sg.op === 'h') { /* 封閉由 hatch/closed 處理 */ }
        });
        flushRun();
      }
      if (!emitted)
        entities.push(Object.assign({}, baseStyle, { type: 'polyline', closed: !!sh.closed,
          points: pts.map(function (pt) { return [X(pt[0]), Y(pt[1])]; }),
          bulges: sh.bulges || [] }));
      else if (sh.closed && isStroke && segs.length && !segs.some(function (sg) {
          return sg.op === 'c' || sg.op === 'v' || sg.op === 'y'; })) {
        // 純直線封閉形狀：最後一條 polyline 標封閉
        var lastE = entities[entities.length - 1];
        if (lastE && lastE.type === 'polyline') lastE.closed = true;
      }
      if (isFill && sh.closed && pts.length >= 3) {
        entities.push(Object.assign({}, baseStyle, { type: 'hatch',
          color: sh.fill, points: pts.map(function (pt) { return [X(pt[0]), Y(pt[1])]; }) }));
        if (segs.some(function (sg) { return sg.op === 'c' || sg.op === 'v' || sg.op === 'y'; }))
          diag.add('approx', 'hatch-boundary', '填色邊界以折線近似',
            '填色本身以 SOLID HATCH 保留，曲線邊界在 HATCH 內以折線表示。', { layer: layer });
      }
    });
    (texts || []).forEach(function (t) {
      if (!t.text || !String(t.text).trim()) {
        diag.add('skipped', 'empty-text', '空白文字已跳過',
          '沒有內容的文字段落不寫入 DXF。', { layer: t.layer || '' });
        return;
      }
      if (!t.font && !t.fontName)
        diag.add('approx', 'text-style', '文字字型未保留',
          '來源未提供字型名稱，文字以 Standard 樣式輸出；顏色與旋轉保留。',
          { layer: sanitizeLayer(t.layer || 'ANNOTATION') });
      entities.push({ type: 'text', layer: sanitizeLayer(t.layer || 'ANNOTATION'),
        x: X(t.x), y: Y(t.y), height: Math.max(0.5, (t.height || 10) * perPt),
        text: String(t.text), rotation: t.rotation || 0, color: t.color || null,
        font: sanitizeLayer(t.font || t.fontName || 'Standard'),
        style: sanitizeLayer(t.font || t.fontName || 'Standard') });
    });
    diag.add('normalized', 'unit-converted', '座標單位已換算',
      'PDF pt 座標已換算為選定的 CAD 單位，圖層名稱保留。');
    var diagnostics = diag.list();
    return { dxf: dxfDocument(entities, { insUnits: { mm: 4, cm: 5, m: 6 }[unit] || 4,
        onDiagnostic: function (kind, code, title, detail, o) {
          diag.add(kind, code, title, detail, o); diagnostics = diag.list();
        } }),
      entities: entities, unit: unit, diagnostics: diagnostics,
      summary: summarizeDiagnostics(diagnostics) };
  }

  /* ---------- 註解與表單文字 → DXF texts ----------
     內容文字（getTextContent）不含註解外觀與表單值，過去轉 DXF
     時整批默默遺失。這裡把兩邊都收進來，座標一律 PDF pt、
     y 為 PDF 向上座標（與內容文字 transform[5] 同系，呼叫端不傳
     pageHeightPt 時 pdfVectorToDxf 的 Y() 直接使用，不翻轉）：
     - editorAnns：編輯器 pg.anns。text/typewriter 用 x/yTop/size，
       note/callout/textblock/cover/placeholder/stamp/proof 用
       x/y/w/h（y 為底邊）/size，formfield 用 x/y/w/h 與值
       （opts.newFieldValues 目前值優先，否則 defaultValue）。
     - sourceAnnots：來源 PDF page.getAnnotations()。FreeText/Text
       取 contents，Widget 取 fieldValue（opts.fieldValues 為編輯器
       目前填寫值，優先於檔案內舊值），rect 為 [x1,y1,x2,y2]。
     轉成的文字計 info；空值、非文字註解逐型別計 skipped，不默默丟。
     Popup 是 Text 的附屬窗，不獨立計（內容已由母註解轉出）。 */
  function hexToRgb(hex) {
    var m = /^#([0-9a-f]{6})$/i.exec(String(hex || ''));
    if (!m) return null;
    var n = parseInt(m[1], 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }
  function annTextValue(v) {
    if (Array.isArray(v)) return v.map(function (x) { return String(x); }).join('\n');
    if (typeof v === 'string') return v;
    if (typeof v === 'number' && isFinite(v)) return String(v);
    return null;
  }
  function annChecked(v) {
    return v === true || v === 1 ||
      (typeof v === 'string' && !/^(off|false|no|0|)$/i.test(v.trim()));
  }
  function collectAnnotationTexts(editorAnns, sourceAnnots, opts) {
    opts = opts || {};
    var texts = [], diag = createDiagnostics(), converted = 0;
    function push(text, x, y, height, extra) {
      if (text == null || !String(text).trim()) return false;
      texts.push(Object.assign({ text: String(text), x: +x || 0, y: +y || 0,
        height: height > 0 ? height : 12, layer: 'ANNOTATION',
        fontName: 'Standard' }, extra || {}));
      converted++;
      return true;
    }
    function empty(type) {
      diag.add('skipped', 'annotation-empty', '空值註解或欄位未轉換',
        '註解或表單欄位沒有文字內容（或未勾選、未選取），不寫入 DXF。',
        { entityType: type || '' });
    }
    function nontext(type) {
      diag.add('skipped', 'annotation-nontext', '非文字註解未轉換',
        '此註解不是文字註解（圖形、圖片、連結或簽名等），不轉成 DXF 文字。',
        { entityType: type || '' });
    }
    function fieldHeight(fontSize, h) {
      return fontSize > 0 ? fontSize
        : Math.max(6, Math.min(12, (h || 16) - 4));
    }
    (editorAnns || []).forEach(function (a) {
      if (!a || !a.type) { nontext(''); return; }
      var size = a.size || a.fontSize || (a.type === 'stamp' ? 18 : 12);
      var extra = {};
      if (a.fontFamily) extra.fontName = a.fontFamily;
      var rgb = hexToRgb(a.textColor || a.color);
      if (rgb) extra.color = rgb;
      var rot = a.rotation != null ? a.rotation : a.origAngle;
      if (rot) extra.rotation = rot;
      var x = a.x || 0, y = a.y || 0, h = a.h || size;
      switch (a.type) {
        case 'text': case 'typewriter': {
          var yTop = a.yTop != null ? a.yTop : y + h;
          if (!push(a.text, x, yTop - size, size, extra)) empty(a.type);
          break;
        }
        case 'note': case 'callout': case 'textblock': case 'cover':
        case 'placeholder': case 'stamp': {
          if (a.type === 'stamp' && a.dataUrl && !a.text) { nontext(a.type); break; }
          var inset = a.type === 'note' ? 6 : a.type === 'callout' ? 8 : 0;
          if (!push(a.text, x + inset, y + h - size, size, extra)) empty(a.type);
          break;
        }
        case 'proof':
          if (!push(a.text, x + 6, y + h + 2, size, extra)) empty(a.type);
          break;
        case 'measure': {
          var pts = a.points || [];
          if (!pts.length) { empty(a.type); break; }
          var cx = 0, cy = 0;
          pts.forEach(function (p) { cx += p[0]; cy += p[1]; });
          if (!push(a.text, cx / pts.length, cy / pts.length + 3, 11, extra))
            empty(a.type);
          break;
        }
        case 'barcode':
          if (!push(a.text, x, y + 2,
              Math.min(12, Math.max(6, h * 0.22)), extra)) empty(a.type);
          break;
        case 'formfield': {
          var val = opts.newFieldValues && opts.newFieldValues[a.name] != null
            ? opts.newFieldValues[a.name]
            : (a.defaultValue != null ? a.defaultValue : a.value);
          var fh = fieldHeight(a.fontSize, a.h);
          var fy = y + (a.h || fh) / 2 - fh * 0.35;
          if (a.fieldType === 'signature' || a.fieldType === 'image')
            nontext(a.type);
          else if (a.fieldType === 'checkbox') {
            if (!annChecked(val) || !push('X', x + 3, fy, fh, extra)) empty(a.type);
          } else if (a.fieldType === 'radiogroup') {
            if (!a.option || val == null || String(val) !== String(a.option) ||
                !push(a.option, x + 3, fy, fh, extra)) empty(a.type);
          } else if (a.fieldType === 'button') {
            if (!push(annTextValue(val) || a.name, x + 3, fy, fh, extra))
              empty(a.type);
          } else if (!push(annTextValue(val), x + 3, fy, fh, extra))
            empty(a.type);
          break;
        }
        default:
          nontext(a.type);
      }
    });
    (sourceAnnots || []).forEach(function (a) {
      if (!a || !a.subtype) { nontext(''); return; }
      if (a.subtype === 'Popup') return;
      var rect = Array.isArray(a.rect) ? a.rect : [0, 0, 0, 0];
      var x1 = Math.min(rect[0] || 0, rect[2] || 0);
      var y1 = Math.min(rect[1] || 0, rect[3] || 0);
      var y2 = Math.max(rect[1] || 0, rect[3] || 0);
      var rh = y2 - y1;
      if (a.subtype === 'FreeText' || a.subtype === 'Text') {
        var contents = a.contentsObj && a.contentsObj.str != null
          ? a.contentsObj.str
          : (a.contents != null ? a.contents : a.content);
        var daSize = a.defaultAppearanceData && a.defaultAppearanceData.fontSize;
        var size = daSize > 0 ? daSize
          : (a.subtype === 'FreeText' ? Math.max(6, Math.min(14, rh - 4 || 12)) : 12);
        if (!push(contents, x1 + 2, y2 - size, size)) empty(a.subtype);
        return;
      }
      if (a.subtype !== 'Widget') { nontext(a.subtype); return; }
      var val = opts.fieldValues && opts.fieldValues[a.fieldName] != null
        ? opts.fieldValues[a.fieldName] : a.fieldValue;
      var fh = fieldHeight(0, rh);
      var fy = y1 + rh / 2 - fh * 0.35;
      if (a.fieldType === 'Sig') nontext(a.subtype);
      else if (a.checkBox) {
        if (!annChecked(val) || !push('X', x1 + 3, fy, fh)) empty(a.subtype);
      } else if (a.radioButton) {
        if (a.buttonValue == null)
          diag.add('skipped', 'annotation-radio-unknown',
            '單選欄位位置無法判定未轉換',
            '來源單選欄位沒有標明每個按鈕的值，無法判定選取位置，不寫入 DXF。',
            { entityType: a.subtype });
        else if (val == null || String(val) !== String(a.buttonValue) ||
            !push(a.buttonValue, x1 + 3, fy, fh)) empty(a.subtype);
      } else if (a.fieldType === 'Btn') {
        if (!push(annTextValue(val), x1 + 3, fy, fh)) nontext(a.subtype);
      } else if (!push(annTextValue(val), x1 + 3, fy, fh)) empty(a.subtype);
    });
    if (converted)
      diag.add('info', 'annotation-text-converted', '註解與表單文字已轉換',
        '編輯器與來源 PDF 的文字註解、表單欄位值已轉成 MTEXT；框線、引線與欄位外觀不轉。',
        { count: converted });
    return { texts: texts, diagnostics: diag.list(), converted: converted };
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
    escapeMtext: escapeMtext, cleanMtext: cleanMtext, decodeCadText: decodeCadText,
    collectAnnotationTexts: collectAnnotationTexts,
    createDiagnostics: createDiagnostics, summarizeDiagnostics: summarizeDiagnostics,
    formatDiagnostics: formatDiagnostics, formatConversionLog: formatConversionLog,
    DIAG_KIND_LABEL: DIAG_KIND_LABEL,
    insUnitsToMm: insUnitsToMm, fitToPage: fitToPage, fitCircle: fitCircle, sanitizeLayer: sanitizeLayer,
    STANDARD_LAYERS: STANDARD_LAYERS, remapToStandardLayers: remapToStandardLayers,
    SEMANTIC_SCHEMA: SEMANTIC_SCHEMA, buildSemanticPrompt: buildSemanticPrompt,
    parseSemanticSpec: parseSemanticSpec, semanticPartsToEntities: semanticPartsToEntities };
  global.CadCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
