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
      lines.push(tr(ln.label) + colon +
        (ln.translateValue ? tr(String(ln.value)) : String(ln.value)));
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
    var entities = [], layers = {}, insUnits = 0, section = null;
    var cur = null, polyVerts = null;
    var diag = createDiagnostics();
    var unsupported = null; // ENTITIES 內不支援圖元（記錄型別/圖層供遺失清單）
    var layerTable = {}, tableLayer = null; // TABLES 圖層表（凍結/關閉狀態）
    var blockDefs = 0, blockEntities = 0, inBlockDef = false, awaitBlockName = false;
    function flushUnsupported() {
      if (!unsupported) return;
      diag.add('skipped', 'unsupported-entity', '不支援的圖元未轉換',
        '內建 DXF 渲染不支援此圖元型別，已跳過；複雜圖面請用 AutoCAD 出圖。',
        { entityType: unsupported.type, layer: unsupported.layer });
      unsupported = null;
    }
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
      else if (cur.type === 'TEXT' || cur.type === 'MTEXT') {
        var cleaned = cleanMtext(cur.text || '');
        if (/\\[A-Za-z]/.test(cur.text || ''))
          diag.add('approx', 'mtext-formatting', '文字格式碼已移除',
            'MTEXT 內嵌字型、顏色與段落格式碼不保留，只保留文字內容。',
            { entityType: cur.type, layer: cur.layer });
        entities.push({ type: 'text', layer: cur.layer, x: cur.cx, y: cur.cy,
          height: cur.h || 2.5, text: cleaned, rotation: cur.rotation || 0 });
      }
      else if (cur.type === 'POINT') entities.push({ type: 'point', layer: cur.layer,
        x: cur.cx, y: cur.cy });
      if (cur.type === 'ARC')
        diag.add('approx', 'arc-segments', '圓弧以折線近似',
          '圓弧在 PDF 內以 48 段折線繪製，放大檢視可能看出折角。',
          { entityType: 'ARC', layer: cur.layer });
      if ((cur.type === 'LWPOLYLINE' || cur.type === 'POLYLINE') &&
          (cur.bulges || []).some(function (b) { return b; }))
        diag.add('approx', 'polyline-bulge', '多段線圓弧段以直線近似',
          'bulge 圓弧段在 PDF 內以直線連接兩端點，弧形會變成直角切線。',
          { entityType: cur.type, layer: cur.layer });
      if ((cur.linetype && !/^(bylayer|continuous)$/i.test(cur.linetype)) ||
          (cur.color != null && cur.color !== 256 && cur.color !== 0) ||
          cur.trueColor != null || (cur.lineweight != null && cur.lineweight > 0) ||
          (cur.thickness != null && cur.thickness !== 0))
        diag.add('approx', 'entity-style', '線型、顏色或線寬未保留',
          '內建 DXF 渲染一律以黑色細實線繪製，原線型、顏色、線寬與厚度不保留。',
          { entityType: cur.type, layer: cur.layer });
      cur = null;
    }
    var expectInsUnits = false;
    for (var k = 0; k < pairs.length; k++) {
      var code = pairs[k][0], val = pairs[k][1].trim();
      if (code === 0 && val === 'SECTION') { section = null; continue; }
      if (code === 2 && section === null && pairs[k - 1] && pairs[k - 1][1].trim() === 'SECTION') {
        section = val; continue;
      }
      if (code === 0 && val === 'ENDSEC') {
        flush(); flushUnsupported(); tableLayer = null; inBlockDef = false;
        section = null; continue;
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
      if (section === 'BLOCKS') {
        if (code === 0 && val === 'BLOCK') { inBlockDef = true; awaitBlockName = true; }
        else if (code === 0 && val === 'ENDBLK') inBlockDef = false;
        else if (inBlockDef && awaitBlockName && code === 2) {
          awaitBlockName = false;
          if (!/^\*(Model_Space|Paper_Space)/i.test(val)) blockDefs++;
        }
        else if (inBlockDef && code === 0) blockEntities++;
        continue;
      }
      if (section === 'HEADER') {
        if (code === 9 && val === '$INSUNITS') expectInsUnits = true;
        else if (expectInsUnits && code === 70) { insUnits = parseInt(val, 10) || 0; expectInsUnits = false; }
        continue;
      }
      /* 只讀 ENTITIES：BLOCKS 是圖塊定義（未插入原件），混進來會在
         原點出現幽靈圖塊；INSERT 展開為已知限制，見 app.js 註記。 */
      if (section !== 'ENTITIES') continue;
      if (unsupported && code === 8) { unsupported.layer = val || '0'; continue; }
      if (code === 0) {
        if (val !== 'VERTEX' && val !== 'SEQEND') flushUnsupported();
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
            mx: 1, my: 0, ratio: 1, h: 0, text: '', rotation: 0,
            linetype: '', color: null, trueColor: null, lineweight: null, thickness: null };
        else if (val !== 'VERTEX' && val !== 'SEQEND')
          unsupported = { type: val, layer: '0' };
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
        case 50: cur.start = num(val); cur.rotation = num(val); break;
        case 6: cur.linetype = val; break;
        case 62: cur.color = parseInt(val, 10); break;
        case 420: cur.trueColor = parseInt(val, 10); break;
        case 370: cur.lineweight = parseInt(val, 10); break;
        case 39: cur.thickness = num(val); break;
        case 51: cur.end = num(val); break;
        case 70: cur.flags = parseInt(val, 10) || 0; break;
        case 1: cur.text += val; break;
        case 3: cur.text += val; break;
      }
    }
    flush(); flushUnsupported();
    var beforeFilter = entities.length;
    entities = entities.filter(function (e) {
      return e.type !== 'polyline' || e.points.length >= 2;
    });
    if (beforeFilter > entities.length)
      diag.add('skipped', 'degenerate-polyline', '點數不足的多段線已跳過',
        '只有 0 或 1 個頂點的多段線無法繪製，已跳過。',
        { count: beforeFilter - entities.length });
    Object.keys(layerTable).forEach(function (name) {
      var rec = layerTable[name];
      var hidden = (rec.flags & 1) || rec.color < 0;
      if (!hidden) return;
      var n = entities.filter(function (e) { return e.layer === name; }).length;
      if (n) diag.add('approx', 'hidden-layer', '凍結或關閉圖層仍被繪製',
        '內建 DXF 渲染不套用圖層凍結/關閉狀態，該圖層圖元仍會出現在 PDF。',
        { layer: name, count: n });
    });
    if (blockDefs > 0)
      diag.add('info', 'block-definitions', '圖塊定義未直接繪製',
        'BLOCKS 內的圖塊原件不會直接出現在 PDF；只有 INSERT 插入處才會顯示，' +
        '而本版不展開 INSERT（見上方跳過項目）。',
        { count: blockDefs });
    if (!insUnits)
      diag.add('normalized', 'unit-assumed-mm', 'DXF 未指定單位，以 mm 計算',
        '檔內沒有 $INSUNITS，座標單位假設為 mm；若原圖不是 mm，比例會不對。');
    else if (!{ 1: 1, 2: 1, 4: 1, 5: 1, 6: 1 }[insUnits])
      diag.add('approx', 'unit-unknown', '不認識的 DXF 單位代碼，以 mm 計算',
        '單位代碼不在支援清單（英吋/英尺/mm/cm/m）內，座標以 mm 計算，比例可能不對。');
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
    var diagnostics = diag.list();
    return { entities: entities, layers: Object.keys(layers), insUnits: insUnits, bbox: bbox,
      diagnostics: diagnostics, summary: summarizeDiagnostics(diagnostics) };
  }

  function cleanMtext(s) {
    return String(s || '').replace(/\\P/g, ' ').replace(/\\[A-Za-z][^;]*;/g, '')
      .replace(/[{}]/g, '').trim();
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
    endsec();
    section('BLOCKS');
    pair(0, 'BLOCK'); pair(5, H()); pair(330, 0);
    pair(100, 'AcDbEntity'); pair(8, '0'); pair(100, 'AcDbBlockBegin');
    pair(2, '*Model_Space'); pair(70, 0); pair(10, 0); pair(20, 0); pair(30, 0);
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
    pair(0, 'EOF');
    var ext = entitiesExtents(entities);
    var header = [];
    function hpair(c, v) {
      header.push(String(c));
      header.push(typeof v === 'number' ? String(+v.toFixed(6)) : String(v));
    }
    hpair(0, 'SECTION'); hpair(2, 'HEADER');
    hpair(9, '$ACADVER'); hpair(1, 'AC1015');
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
      pair(1, String(e.text || '').replace(/\n/g, '\\P')); return true;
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
    createDiagnostics: createDiagnostics, summarizeDiagnostics: summarizeDiagnostics,
    formatDiagnostics: formatDiagnostics, formatConversionLog: formatConversionLog,
    DIAG_KIND_LABEL: DIAG_KIND_LABEL,
    insUnitsToMm: insUnitsToMm, fitCircle: fitCircle, sanitizeLayer: sanitizeLayer,
    STANDARD_LAYERS: STANDARD_LAYERS, remapToStandardLayers: remapToStandardLayers,
    SEMANTIC_SCHEMA: SEMANTIC_SCHEMA, buildSemanticPrompt: buildSemanticPrompt,
    parseSemanticSpec: parseSemanticSpec, semanticPartsToEntities: semanticPartsToEntities };
  global.CadCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
