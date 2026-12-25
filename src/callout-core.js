/* 繁中 PDF 編輯器 - 標註（callout）樣式庫（#60，瀏覽器與 Node 共用）
   14 種樣式：7 色邊框版、6 色雲朵填滿版、黑虛線。 */
(function (global) {
  'use strict';
  var COLORS = [
    ['紅色', '#d32f2f'], ['紫色', '#8e24aa'], ['靛色', '#3949ab'],
    ['藍色', '#1e88e5'], ['綠色', '#43a047'], ['黃色', '#f9a825'],
    ['黑色', '#212121']
  ];
  function mk(name, color, extra) {
    return Object.assign({ name: name, color: color, fill: null, cloud: false,
      dashed: false, shape: 'rect', borderStyle: 'solid', lineWidthMul: 1,
      textColor: null }, extra || {});
  }
  var STYLES = COLORS.map(function (c) { return mk(c[0], c[1]); })
  .concat(COLORS.slice(0, 6).map(function (c) {
    return mk(c[0].replace('色', '色雲'), c[1], { fill: c[1], cloud: true, shape: 'cloud', textColor: '#ffffff' });
  })).concat([
    mk('黑色虛線', '#212121', { dashed: true, borderStyle: 'dashed' }),
    // 網路常見 callout 形狀（圓角/橢圓/膠囊/雲朵）與邊框（虛線/點線/雙線/粗框）、淺底填色
    mk('紅色圓角', '#d32f2f', { shape: 'rounded' }),
    mk('藍色圓角', '#1e88e5', { shape: 'rounded' }),
    mk('綠色圓角', '#43a047', { shape: 'rounded' }),
    mk('紅色橢圓', '#d32f2f', { shape: 'oval' }),
    mk('藍色橢圓', '#1e88e5', { shape: 'oval' }),
    mk('紫色膠囊', '#8e24aa', { shape: 'pill', fill: '#f3e5f5', textColor: '#6a1b9a' }),
    mk('警告黃底', '#f9a825', { shape: 'rounded', fill: '#fff8e1', textColor: '#5d4037', lineWidthMul: 1.4 }),
    mk('注意紅底', '#d32f2f', { shape: 'rounded', fill: '#ffebee', textColor: '#b71c1c', lineWidthMul: 1.4 }),
    mk('資訊藍底', '#1e88e5', { shape: 'rounded', fill: '#e3f2fd', textColor: '#0d47a1' }),
    mk('成功綠底', '#43a047', { shape: 'rounded', fill: '#e8f5e9', textColor: '#1b5e20' }),
    mk('便籤黃', '#d9b310', { fill: '#fff59d', textColor: '#4e342e' }),
    mk('灰色便籤', '#616161', { fill: '#f5f5f5', textColor: '#212121' }),
    mk('紅色點線', '#d32f2f', { borderStyle: 'dotted', dashed: true }),
    mk('藍色點線', '#1e88e5', { borderStyle: 'dotted', dashed: true, shape: 'rounded' }),
    mk('黑色雙線', '#212121', { borderStyle: 'double' }),
    mk('紅色粗框', '#d32f2f', { lineWidthMul: 2.2 }),
    mk('黑色粗框', '#212121', { lineWidthMul: 2.2 }),
    mk('雲朵白底', '#d32f2f', { cloud: true, shape: 'cloud', fill: '#ffffff', textColor: '#d32f2f' }),
    mk('藍雲白底', '#1e88e5', { cloud: true, shape: 'cloud', fill: '#ffffff', textColor: '#1e88e5' }),
    mk('深色標籤', '#212121', { shape: 'pill', fill: '#212121', textColor: '#ffffff' }),
    mk('漫畫對話框', '#212121', { shape: 'speech', fill: '#ffffff', textColor: '#212121', lineWidthMul: 1.5 }),
    mk('漫畫黃對話框', '#212121', { shape: 'speech', fill: '#fff9c4', textColor: '#212121', lineWidthMul: 1.5 }),
    mk('思考泡泡', '#3949ab', { shape: 'thought', fill: '#ffffff', textColor: '#212121' }),
    mk('吶喊爆炸框', '#d32f2f', { shape: 'shout', fill: '#fff3e0', textColor: '#b71c1c', lineWidthMul: 1.4 }),
    mk('黃色爆炸框', '#212121', { shape: 'shout', fill: '#ffeb3b', textColor: '#212121', lineWidthMul: 1.4 }),
    mk('漫畫旁白框', '#212121', { shape: 'caption', fill: '#fffde7', textColor: '#212121' }),
    mk('悄悄話泡泡', '#616161', { shape: 'oval', fill: '#ffffff', textColor: '#424242', borderStyle: 'dashed', dashed: true }),
    mk('黑白漫畫框', '#000000', { shape: 'speech', fill: '#ffffff', textColor: '#000000', lineWidthMul: 2 })
  ]);
  function styleByName(name) {
    return STYLES.find(function (s) { return s.name === name; }) || STYLES[0];
  }
  /* 雲朵邊框取樣點（PDF 座標 y 向下或向上皆可，純幾何） */
  function cloudPoints(x, y, w, h, r) {
    r = r || 7;
    var pts = [];
    function edge(x0, y0, x1, y1, nx, ny) {
      var len = Math.hypot(x1 - x0, y1 - y0);
      var n = Math.max(1, Math.round(len / (r * 1.6)));
      for (var i = 0; i < n; i++) {
        var t0 = i / n, t1 = (i + 1) / n;
        for (var k = 0; k < 6; k++) {
          var t = t0 + (t1 - t0) * k / 6;
          var bulge = Math.sin(Math.PI * k / 6) * r * 0.55;
          pts.push([x0 + (x1 - x0) * t + nx * bulge,
                    y0 + (y1 - y0) * t + ny * bulge]);
        }
      }
    }
    edge(x, y, x + w, y, 0, -1);
    edge(x + w, y, x + w, y + h, 1, 0);
    edge(x + w, y + h, x, y + h, 0, 1);
    edge(x, y + h, x, y, -1, 0);
    return pts;
  }
  /* 形狀取樣點：rect/rounded/pill/oval/cloud，畫面與匯出共用 */
  function shapePoints(x, y, w, h, shape) {
    if (shape === 'cloud') return cloudPoints(x, y, w, h, 7);
    if (shape === 'oval') {
      var pts = [], cx = x + w / 2, cy = y + h / 2;
      for (var i = 0; i < 48; i++) { var t = i / 48 * Math.PI * 2;
        pts.push([cx + Math.cos(t) * w / 2, cy + Math.sin(t) * h / 2]); }
      return pts;
    }
    if (shape === 'speech') {
      var bh = h * 0.82, r2 = Math.min(16, w / 4, bh / 3);
      return [[x + r2, y], [x + w - r2, y], [x + w, y + r2], [x + w, y + bh - r2],
        [x + w - r2, y + bh], [x + w * 0.42, y + bh], [x + w * 0.28, y + h],
        [x + w * 0.34, y + bh], [x + r2, y + bh], [x, y + bh - r2], [x, y + r2]];
    }
    if (shape === 'thought') {
      var tp = [], tcx = x + w / 2, tcy = y + h * 0.44;
      for (var ti = 0; ti < 72; ti++) { var ta = ti / 72 * Math.PI * 2;
        var tr = 1 + Math.sin(ta * 9) * 0.045;
        tp.push([tcx + Math.cos(ta) * w / 2 * tr, tcy + Math.sin(ta) * h * 0.44 * tr]); }
      return tp;
    }
    if (shape === 'shout') {
      var sp = [], scx = x + w / 2, scy = y + h / 2;
      for (var si = 0; si < 32; si++) { var sa = si / 32 * Math.PI * 2;
        var sr = si % 2 ? 0.78 : 1;
        sp.push([scx + Math.cos(sa) * w / 2 * sr, scy + Math.sin(sa) * h / 2 * sr]); }
      return sp;
    }
    if (shape === 'caption') {
      return [[x, y], [x + w, y], [x + w, y + h], [x + 14, y + h], [x, y + h - 14]];
    }
    if (shape === 'rounded' || shape === 'pill') {
      var r = shape === 'pill' ? Math.min(w, h) / 2 : Math.min(12, w / 2, h / 2);
      var corners = [[x + w - r, y + r, -90], [x + w - r, y + h - r, 0],
                     [x + r, y + h - r, 90], [x + r, y + r, 180]], out = [];
      corners.forEach(function (cn) {
        for (var k = 0; k <= 8; k++) { var a = (cn[2] + k * 90 / 8) * Math.PI / 180;
          out.push([cn[0] + Math.cos(a) * r, cn[1] + Math.sin(a) * r]); }
      });
      return out;
    }
    return [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
  }
  /* 引線：目標點 -> 折點 -> 文字框靠目標側中點 */
  var LEADER_SHAPES = [
    { value: 'elbow', label: '折線' },
    { value: 'straight', label: '直線' }
  ];
  function normalizeLeaderShape(v) { return v === 'straight' ? 'straight' : 'elbow'; }
  function leaderPoints(target, box, shape) {
    var midY = box.y + box.h / 2;
    var sideX = target[0] < box.x + box.w / 2 ? box.x : box.x + box.w;
    if (normalizeLeaderShape(shape) === 'straight') return [target, [sideX, midY]];
    var elbowX = (target[0] + sideX) / 2;
    return [target, [elbowX, target[1]], [elbowX, midY], [sideX, midY]];
  }
  /* #94 箭頭樣式共用定義：箭頭工具、標註引線、圖片編輯器同一套，
     不要各寫一份造成不一致。value 存入註解 arrowStyle。 */
  var ARROW_STYLES = [
    { value: 'none', label: '無箭頭' },
    { value: 'solid', label: '實心三角' },
    { value: 'hollow', label: '空心三角' },
    { value: 'open', label: '開放箭頭' },
    { value: 'dot', label: '圓點' },
    { value: 'diamond', label: '菱形' },
    { value: 'double', label: '雙向箭頭' },
    { value: 'curved', label: '彎曲箭頭' },
    { value: 'thick', label: '粗箭頭' }
  ];
  var LEADER_STYLES = [
    { value: 'solid', label: '實線' },
    { value: 'dashed', label: '虛線' },
    { value: 'dotted', label: '點線' }
  ];
  function normalizeArrowStyle(v, fallback) {
    return ARROW_STYLES.some(function (x) { return x.value === v; })
      ? v : (fallback || 'solid');
  }
  function normalizeLeaderStyle(v) {
    return LEADER_STYLES.some(function (x) { return x.value === v; }) ? v : 'solid';
  }
  function clampArrowSize(v) {
    v = parseFloat(v);
    return isFinite(v) ? Math.max(0.4, Math.min(3, v)) : 1;
  }
  /* 箭頭頭幾何（tip 尖端、ang 指向尖端方向、head 頭長）：回傳三角兩翼點 */
  function arrowHeadPoints(tip, ang, head) {
    return [
      [tip[0] - head * Math.cos(ang - Math.PI / 6),
       tip[1] - head * Math.sin(ang - Math.PI / 6)],
      [tip[0] - head * Math.cos(ang + Math.PI / 6),
       tip[1] - head * Math.sin(ang + Math.PI / 6)]
    ];
  }
  var api = { STYLES: STYLES, styleByName: styleByName,
    cloudPoints: cloudPoints, shapePoints: shapePoints, leaderPoints: leaderPoints,
    ARROW_STYLES: ARROW_STYLES, LEADER_STYLES: LEADER_STYLES, LEADER_SHAPES: LEADER_SHAPES,
    normalizeLeaderShape: normalizeLeaderShape,
    normalizeArrowStyle: normalizeArrowStyle,
    normalizeLeaderStyle: normalizeLeaderStyle,
    clampArrowSize: clampArrowSize, arrowHeadPoints: arrowHeadPoints };
  global.CalloutCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
