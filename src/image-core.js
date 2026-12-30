/* 繁中 PDF 編輯器 v11 - 圖片編輯核心（瀏覽器與 Node 共用）
   純像素運算：輸入皆為 RGBA 像素陣列（Uint8ClampedArray 或一般陣列，
   長度 = w*h*4），就地修改後回傳。
   - removeBackground / floodRemove 回傳「被去背（alpha 變 0）的像素數」
   - adjustPixels / convolve 回傳修改後的 data 本身
   容差 tolerance：RGB 歐氏距離門檻（0~441，預設 32）。
   去背帶羽化：距離 <= tolerance 完全透明，tolerance ~ tolerance+羽化寬
   之間 alpha 漸變，避免邊緣鋸齒/白邊。 */
(function (global) {
  'use strict';

  function clamp255(v) { return v < 0 ? 0 : v > 255 ? 255 : v; }

  /* rgb 可為 [r,g,b]、{r,g,b} 或 '#rrggbb' / '#rgb' */
  function parseRgb(rgb) {
    if (Array.isArray(rgb)) return [rgb[0] || 0, rgb[1] || 0, rgb[2] || 0];
    if (rgb && typeof rgb === 'object') return [rgb.r || 0, rgb.g || 0, rgb.b || 0];
    var h = String(rgb || '#000000').replace('#', '');
    if (h.length === 3) h = h.split('').map(function (c) { return c + c; }).join('');
    var n = parseInt(h, 16);
    if (isNaN(n)) return [0, 0, 0];
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  function colorDistance(r1, g1, b1, r2, g2, b2) {
    var dr = r1 - r2, dg = g1 - g2, db = b1 - b2;
    return Math.sqrt(dr * dr + dg * dg + db * db);
  }

  function checkData(data, w, h) {
    if (!data || typeof data.length !== 'number') throw new Error('像素資料不存在');
    if (w != null && h != null && data.length < w * h * 4) {
      throw new Error('像素資料長度不足：需要 ' + (w * h * 4) + '，實際 ' + data.length);
    }
  }

  /* 顏色容差去背：整張圖中與目標色夠接近的像素變透明（不論是否連通）。
     回傳完全透明化的像素數。 */
  function removeBackground(data, w, h, rgb, tolerance) {
    checkData(data, w, h);
    var c = parseRgb(rgb);
    var tol = tolerance == null ? 32 : Math.max(0, tolerance);
    var feather = Math.max(8, tol * 0.5);
    var removed = 0;
    for (var i = 0; i < w * h * 4; i += 4) {
      if (data[i + 3] === 0) continue;
      var d = colorDistance(data[i], data[i + 1], data[i + 2], c[0], c[1], c[2]);
      if (d <= tol) { data[i + 3] = 0; removed++; }
      else if (d < tol + feather) {
        data[i + 3] = Math.round(data[i + 3] * (d - tol) / feather);
      }
    }
    return removed;
  }

  /* 魔術棒連通去背：只去除與種子點 (x,y) 四方向連通、且顏色在容差內
     的區域（同色但被其他顏色隔開的區域不受影響）。
     回傳被去除的像素數；種子點超出範圍回傳 0。 */
  function floodRemove(data, w, h, x, y, tolerance) {
    checkData(data, w, h);
    x = Math.floor(x); y = Math.floor(y);
    if (x < 0 || y < 0 || x >= w || y >= h) return 0;
    var tol = tolerance == null ? 32 : Math.max(0, tolerance);
    var si = (y * w + x) * 4;
    var sr = data[si], sg = data[si + 1], sb = data[si + 2];
    var visited = new Uint8Array(w * h);
    var stack = [y * w + x];
    visited[y * w + x] = 1;
    var removed = 0;
    while (stack.length) {
      var p = stack.pop();
      var i = p * 4;
      if (data[i + 3] !== 0 &&
          colorDistance(data[i], data[i + 1], data[i + 2], sr, sg, sb) <= tol) {
        data[i + 3] = 0;
        removed++;
      } else {
        continue; // 不符合的像素不往外擴散（區域邊界）
      }
      var px = p % w, py = (p - px) / w;
      if (px > 0 && !visited[p - 1]) { visited[p - 1] = 1; stack.push(p - 1); }
      if (px < w - 1 && !visited[p + 1]) { visited[p + 1] = 1; stack.push(p + 1); }
      if (py > 0 && !visited[p - w]) { visited[p - w] = 1; stack.push(p - w); }
      if (py < h - 1 && !visited[p + w]) { visited[p + w] = 1; stack.push(p + w); }
    }
    return removed;
  }

  /* 像素調整。opts：
       brightness  -100~100（加減亮度，100 = +255）
       contrast    -100~100（對比）
       saturation  -100~100（飽和度，-100 = 灰階）
       grayscale   true 時轉灰階
       invert      true 時反相
       opacity     0~1 整體不透明度倍率（>1 視為百分比，如 50 = 0.5）
     順序：亮度/對比 → 飽和/灰階 → 反相 → 透明度。透明像素的 RGB 不動
     （避免去背邊緣在調整後浮出底色），但 opacity 仍作用於 alpha。 */
  function adjustPixels(data, opts) {
    checkData(data);
    opts = opts || {};
    var brightness = Math.max(-100, Math.min(100, opts.brightness || 0));
    var contrast = Math.max(-100, Math.min(100, opts.contrast || 0));
    var saturation = Math.max(-100, Math.min(100, opts.saturation || 0));
    var bAdd = brightness / 100 * 255;
    var cVal = contrast / 100 * 255;
    var cFactor = (259 * (cVal + 255)) / (255 * (259 - cVal));
    var sFactor = 1 + saturation / 100;
    var opacity = opts.opacity == null ? 1 : opts.opacity;
    if (opacity > 1) opacity = opacity / 100;
    opacity = Math.max(0, Math.min(1, opacity));
    for (var i = 0; i < data.length; i += 4) {
      if (opacity !== 1) data[i + 3] = Math.round(data[i + 3] * opacity);
      if (data[i + 3] === 0 && opacity !== 0) continue; // 全透明像素不調整顏色
      var r = data[i], g = data[i + 1], b = data[i + 2];
      if (brightness || contrast) {
        r = cFactor * (r + bAdd - 128) + 128;
        g = cFactor * (g + bAdd - 128) + 128;
        b = cFactor * (b + bAdd - 128) + 128;
      }
      if (opts.grayscale || saturation) {
        var gray = 0.299 * r + 0.587 * g + 0.114 * b;
        if (opts.grayscale) { r = g = b = gray; }
        else {
          r = gray + (r - gray) * sFactor;
          g = gray + (g - gray) * sFactor;
          b = gray + (b - gray) * sFactor;
        }
      }
      if (opts.invert) { r = 255 - r; g = 255 - g; b = 255 - b; }
      data[i] = clamp255(Math.round(r));
      data[i + 1] = clamp255(Math.round(g));
      data[i + 2] = clamp255(Math.round(b));
    }
    return data;
  }

  /* 卷積（模糊/銳化等）。kernel 可為：
       - 扁平陣列，長度 9（3x3）或 25（5x5），權重已含除數
       - { weights:[...], divisor, offset }
     邊緣以最外圈像素複製（clamp）處理；alpha 不參與卷積、保持不變。 */
  function convolve(data, w, h, kernel) {
    checkData(data, w, h);
    var weights, divisor = 1, offset = 0;
    if (Array.isArray(kernel)) weights = kernel;
    else if (kernel && Array.isArray(kernel.weights)) {
      weights = kernel.weights;
      divisor = kernel.divisor || 1;
      offset = kernel.offset || 0;
    } else throw new Error('卷積核心格式不正確');
    var size = Math.round(Math.sqrt(weights.length));
    if (size * size !== weights.length || size % 2 === 0) {
      throw new Error('卷積核心必須是奇數邊長的方形（如 3x3、5x5）');
    }
    var half = (size - 1) / 2;
    var src = (typeof Uint8ClampedArray !== 'undefined' && data instanceof Uint8ClampedArray)
      ? new Uint8ClampedArray(data) : Array.prototype.slice.call(data);
    for (var y = 0; y < h; y++) {
      for (var x = 0; x < w; x++) {
        var r = 0, g = 0, b = 0;
        for (var ky = 0; ky < size; ky++) {
          var sy = Math.min(h - 1, Math.max(0, y + ky - half));
          for (var kx = 0; kx < size; kx++) {
            var sx = Math.min(w - 1, Math.max(0, x + kx - half));
            var si = (sy * w + sx) * 4;
            var kv = weights[ky * size + kx];
            r += src[si] * kv; g += src[si + 1] * kv; b += src[si + 2] * kv;
          }
        }
        var di = (y * w + x) * 4;
        data[di] = clamp255(Math.round(r / divisor + offset));
        data[di + 1] = clamp255(Math.round(g / divisor + offset));
        data[di + 2] = clamp255(Math.round(b / divisor + offset));
      }
    }
    return data;
  }

  /* #415 未編輯既有圖片判定：抽取時記原圖 dataUrl 指紋，之後像素／
     位置／尺寸／旋轉／翻轉／不透明度／混色任一改動即不再是未編輯。
     未編輯時畫面不畫白框、存檔不替換不疊圖，透明底與背景原樣保留。
     舊資料沒有指紋時不冒充未編輯，避免已編輯像素被略過。 */
  function dataUrlHash(dataUrl) {
    var s = String(dataUrl || '');
    var h = 0x811c9dc5;
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return s.length + ':' + h.toString(16);
  }
  function pixelsHash(data, w, h) {
    var hash = 0x811c9dc5;
    for (var i = 0; i < data.length; i++) {
      hash ^= data[i];
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return w + 'x' + h + ':' + hash.toString(16);
  }
  function isUneditedImageEdit(ann) {
    if (!ann || ann.type !== 'imageedit' || !ann.orig || !ann.dataUrl) return false;
    if (!ann.origDataHash || ann.origDataHash !== dataUrlHash(ann.dataUrl)) return false;
    var o = ann.orig, eps = 0.01;
    if (Math.abs((ann.x || 0) - o.x) > eps || Math.abs((ann.y || 0) - o.y) > eps ||
        Math.abs((ann.w || 0) - o.w) > eps || Math.abs((ann.h || 0) - o.h) > eps) return false;
    if (ann.rotation) return false;
    if (ann.flipH) return false;
    if (ann.opacity != null && ann.opacity !== 1) return false;
    if (ann.blendMode && ann.blendMode !== 'Normal' && ann.blendMode !== 'normal') return false;
    return true;
  }

  /* #415 編輯／移動既有圖片時重建原圖底下的背景：
     rendered = alpha*img + (1-alpha)*bg，alpha<1 可反解 bg；
     alpha≈1 處底下看不見，以周圍已知背景逐層擴散填補（邊緣取樣）。
     回傳不透明 RGBA 背景，遮原圖用真實背景而非白色方框。 */
  function reconstructBackground(rendered, img, w, h) {
    checkData(rendered, w, h); checkData(img, w, h);
    var out = new Uint8ClampedArray(w * h * 4);
    var known = new Uint8Array(w * h);
    var queue = [];
    for (var p = 0; p < w * h; p++) {
      var i = p * 4, a = img[i + 3] / 255;
      /* 只用幾乎全透明的像素當已知背景種子：半透明邊緣反解會受
         對齊／捨入誤差污染（原圖色被當背景向內擴散成殘影），
         其餘像素一律靠周圍真背景擴散填補。 */
      if (a < 0.05) {
        var inv = 1 / (1 - a);
        out[i] = clamp255(Math.round((rendered[i] - a * img[i]) * inv));
        out[i + 1] = clamp255(Math.round((rendered[i + 1] - a * img[i + 1]) * inv));
        out[i + 2] = clamp255(Math.round((rendered[i + 2] - a * img[i + 2]) * inv));
        known[p] = 1; queue.push(p);
      }
      out[i + 3] = 255;
    }
    if (!queue.length) { // 整片不透明且無邊緣取樣：退回 rendered 本身
      for (var j = 0; j < out.length; j += 4) {
        out[j] = rendered[j]; out[j + 1] = rendered[j + 1]; out[j + 2] = rendered[j + 2];
      }
      return out;
    }
    for (var head = 0; head < queue.length; head++) {
      var cur = queue[head], cx = cur % w, cy = (cur / w) | 0;
      var nb = [cx > 0 ? cur - 1 : -1, cx < w - 1 ? cur + 1 : -1,
        cy > 0 ? cur - w : -1, cy < h - 1 ? cur + w : -1];
      for (var k = 0; k < 4; k++) {
        var n = nb[k];
        if (n < 0 || known[n]) continue;
        known[n] = 1;
        out[n * 4] = out[cur * 4];
        out[n * 4 + 1] = out[cur * 4 + 1];
        out[n * 4 + 2] = out[cur * 4 + 2];
        queue.push(n);
      }
    }
    return out;
  }
  function hasAlphaPixels(data) {
    if (!data) return false;
    for (var i = 3; i < data.length; i += 4) if (data[i] < 250) return true;
    return false;
  }

  var KERNELS = {
    blur: { weights: [1, 1, 1, 1, 1, 1, 1, 1, 1], divisor: 9 },
    gaussian: { weights: [1, 2, 1, 2, 4, 2, 1, 2, 1], divisor: 16 },
    sharpen: [0, -1, 0, -1, 5, -1, 0, -1, 0],
    sharpenStrong: [-1, -1, -1, -1, 9, -1, -1, -1, -1],
    edge: [-1, -1, -1, -1, 8, -1, -1, -1, -1],
    emboss: [-2, -1, 0, -1, 1, 1, 0, 1, 2]
  };

  var api = {
    removeBackground: removeBackground,
    floodRemove: floodRemove,
    adjustPixels: adjustPixels,
    convolve: convolve,
    parseRgb: parseRgb,
    dataUrlHash: dataUrlHash,
    pixelsHash: pixelsHash,
    isUneditedImageEdit: isUneditedImageEdit,
    reconstructBackground: reconstructBackground,
    hasAlphaPixels: hasAlphaPixels,
    colorDistance: colorDistance,
    KERNELS: KERNELS
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.ImageCore = api;
})(typeof window !== 'undefined' ? window : globalThis);
