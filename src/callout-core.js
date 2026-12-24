/* 繁中 PDF 編輯器 - 標註（callout）樣式庫（#60，瀏覽器與 Node 共用）
   14 種樣式：7 色邊框版、6 色雲朵填滿版、黑虛線。 */
(function (global) {
  'use strict';
  var COLORS = [
    ['紅色', '#d32f2f'], ['紫色', '#8e24aa'], ['靛色', '#3949ab'],
    ['藍色', '#1e88e5'], ['綠色', '#43a047'], ['黃色', '#f9a825'],
    ['黑色', '#212121']
  ];
  var STYLES = COLORS.map(function (c) {
    return { name: c[0], color: c[1], fill: null, cloud: false, dashed: false };
  }).concat(COLORS.slice(0, 6).map(function (c) {
    return { name: c[0].replace('色', '色雲'), color: c[1], fill: c[1],
      cloud: true, dashed: false };
  })).concat([
    { name: '黑色虛線', color: '#212121', fill: null, cloud: false, dashed: true }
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
  /* 引線：目標點 -> 折點 -> 文字框靠目標側中點 */
  function leaderPoints(target, box) {
    var midY = box.y + box.h / 2;
    var sideX = target[0] < box.x + box.w / 2 ? box.x : box.x + box.w;
    var elbowX = (target[0] + sideX) / 2;
    return [target, [elbowX, target[1]], [elbowX, midY], [sideX, midY]];
  }
  var api = { STYLES: STYLES, styleByName: styleByName,
    cloudPoints: cloudPoints, leaderPoints: leaderPoints };
  global.CalloutCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
