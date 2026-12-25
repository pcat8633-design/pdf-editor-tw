'use strict';
/* 色彩選擇：格子色票 + 漸層/RGB 兩種並存，可切換並記住偏好。
   全域攔截所有 input[type=color]（屬性面板、文字工具列、圖片編輯、表單、浮水印…），
   選色即時套用（dispatch input+change），與原本原生選色器行為一致。 */
(function (global) {
  var PREF_KEY = 'pdfEditorColorPickerMode'; // 'swatch' | 'gradient'
  var RECENT_KEY = 'pdfEditorRecentColors';
  // 標準色票：10 色相 × 6 明暗 + 灰階列
  var HUES = [0, 30, 45, 60, 90, 140, 180, 210, 250, 290, 330];
  var LIGHTS = [92, 78, 64, 50, 38, 26];
  function hslHex(h, s, l) {
    s /= 100; l /= 100;
    var c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = l - c / 2, r, g, b;
    if (h < 60) { r = c; g = x; b = 0; } else if (h < 120) { r = x; g = c; b = 0; }
    else if (h < 180) { r = 0; g = c; b = x; } else if (h < 240) { r = 0; g = x; b = c; }
    else if (h < 300) { r = x; g = 0; b = c; } else { r = c; g = 0; b = x; }
    return rgbHex(Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255));
  }
  function rgbHex(r, g, b) {
    return '#' + [r, g, b].map(function (v) { return Math.max(0, Math.min(255, v | 0)).toString(16).padStart(2, '0'); }).join('');
  }
  function hexRgb(hex) {
    var m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
    if (!m) return null;
    var n = parseInt(m[1], 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
  }
  function palette() {
    var rows = [];
    LIGHTS.forEach(function (l) { rows.push(HUES.map(function (h) { return hslHex(h, l === 92 ? 85 : 80, l); })); });
    rows.push(['#ffffff', '#e5e7eb', '#d1d5db', '#9ca3af', '#6b7280', '#4b5563', '#374151', '#1f2937', '#111827', '#000000', '#78350f']);
    return rows;
  }
  function getMode(storage) {
    try { return (storage || global.localStorage).getItem(PREF_KEY) === 'gradient' ? 'gradient' : 'swatch'; }
    catch (e) { return 'swatch'; }
  }
  function setMode(mode, storage) {
    try { (storage || global.localStorage).setItem(PREF_KEY, mode === 'gradient' ? 'gradient' : 'swatch'); } catch (e) {}
  }
  function recentColors(storage) {
    try { var a = JSON.parse((storage || global.localStorage).getItem(RECENT_KEY) || '[]'); return Array.isArray(a) ? a.filter(function (c) { return hexRgb(c); }).slice(0, 11) : []; }
    catch (e) { return []; }
  }
  function pushRecent(hex, storage) {
    var list = recentColors(storage).filter(function (c) { return c.toLowerCase() !== hex.toLowerCase(); });
    list.unshift(hex.toLowerCase());
    try { (storage || global.localStorage).setItem(RECENT_KEY, JSON.stringify(list.slice(0, 11))); } catch (e) {}
    return list.slice(0, 11);
  }
  var api = { palette: palette, hslHex: hslHex, rgbHex: rgbHex, hexRgb: hexRgb, getMode: getMode, setMode: setMode, recentColors: recentColors, pushRecent: pushRecent, PREF_KEY: PREF_KEY };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof document === 'undefined') return;
  global.PdfColorPicker = api;

  var pop = null, target = null, cur = { r: 211, g: 47, b: 47 }, hsv = { h: 0, s: 0.78, v: 0.83 };
  function rgbToHsv(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    var mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn, h = 0;
    if (d) { if (mx === r) h = 60 * (((g - b) / d) % 6); else if (mx === g) h = 60 * ((b - r) / d + 2); else h = 60 * ((r - g) / d + 4); }
    return { h: (h + 360) % 360, s: mx ? d / mx : 0, v: mx };
  }
  function hsvToRgb(h, s, v) {
    var c = v * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = v - c, r, g, b;
    if (h < 60) { r = c; g = x; b = 0; } else if (h < 120) { r = x; g = c; b = 0; }
    else if (h < 180) { r = 0; g = c; b = x; } else if (h < 240) { r = 0; g = x; b = c; }
    else if (h < 300) { r = x; g = 0; b = c; } else { r = c; g = 0; b = x; }
    return { r: Math.round((r + m) * 255), g: Math.round((g + m) * 255), b: Math.round((b + m) * 255) };
  }
  function apply(hex, commit) {
    var rgb = hexRgb(hex); if (!rgb || !target) return;
    cur = rgb; hsv = rgbToHsv(rgb.r, rgb.g, rgb.b);
    target.value = rgbHex(rgb.r, rgb.g, rgb.b);
    target.dispatchEvent(new Event('input', { bubbles: true }));
    target.dispatchEvent(new Event('change', { bubbles: true }));
    if (commit) pushRecent(target.value);
    syncUI();
  }
  function close() { if (pop) { pop.remove(); pop = null; target = null; document.removeEventListener('mousedown', onOutside, true); } }
  function onOutside(e) { if (pop && !pop.contains(e.target)) close(); }
  function syncUI() {
    if (!pop) return;
    var hex = rgbHex(cur.r, cur.g, cur.b);
    pop.querySelector('.cp-preview').style.background = hex;
    pop.querySelector('.cp-hex').textContent = hex.toUpperCase();
    ['r', 'g', 'b'].forEach(function (k) { var el = pop.querySelector('.cp-' + k); if (document.activeElement !== el) el.value = cur[k]; });
    var sv = pop.querySelector('.cp-sv');
    sv.style.background = 'linear-gradient(to top,#000,transparent),linear-gradient(to right,#fff,hsl(' + hsv.h + ',100%,50%))';
    var dot = pop.querySelector('.cp-sv-dot');
    dot.style.left = (hsv.s * 100) + '%'; dot.style.top = ((1 - hsv.v) * 100) + '%';
    pop.querySelector('.cp-hue').value = hsv.h;
    pop.querySelectorAll('.cp-cell').forEach(function (c) { c.classList.toggle('sel', c.dataset.color === hex); });
  }
  function open(input) {
    close(); target = input;
    var rgb = hexRgb(input.value) || { r: 0, g: 0, b: 0 }; cur = rgb; hsv = rgbToHsv(rgb.r, rgb.g, rgb.b);
    var mode = getMode();
    pop = document.createElement('div');
    pop.className = 'color-picker-pop'; pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-label', '選擇顏色');
    var cells = palette().map(function (row) {
      return '<div class="cp-row">' + row.map(function (c) {
        return '<button type="button" class="cp-cell" data-color="' + c + '" style="background:' + c + '" title="' + c.toUpperCase() + '" aria-label="' + c + '"></button>';
      }).join('') + '</div>';
    }).join('');
    var recent = recentColors();
    pop.innerHTML =
      '<div class="cp-tabs" role="tablist">' +
      '<button type="button" class="cp-tab" data-mode="swatch">▦ 格子色票</button>' +
      '<button type="button" class="cp-tab" data-mode="gradient">漸層 / RGB</button></div>' +
      '<div class="cp-pane cp-pane-swatch">' + cells +
      (recent.length ? '<div class="cp-recent-label">最近用過</div><div class="cp-row">' + recent.map(function (c) {
        return '<button type="button" class="cp-cell" data-color="' + c + '" style="background:' + c + '" title="' + c.toUpperCase() + '"></button>';
      }).join('') + '</div>' : '') + '</div>' +
      '<div class="cp-pane cp-pane-gradient">' +
      '<div class="cp-sv"><div class="cp-sv-dot"></div></div>' +
      '<input type="range" class="cp-hue" min="0" max="360" step="1" aria-label="色相">' +
      '<div class="cp-rgb">' + ['r', 'g', 'b'].map(function (k) {
        return '<label><input type="number" class="cp-' + k + '" min="0" max="255">' + k.toUpperCase() + '</label>';
      }).join('') + (global.EyeDropper ? '<button type="button" class="cp-eye" title="滴管吸色">滴管</button>' : '') + '</div></div>' +
      '<div class="cp-foot"><span class="cp-preview"></span><span class="cp-hex"></span>' +
      '<button type="button" class="cp-done">完成</button></div>';
    document.body.appendChild(pop);
    function showMode(m) {
      setMode(m);
      pop.querySelectorAll('.cp-tab').forEach(function (t) { t.classList.toggle('active', t.dataset.mode === m); });
      pop.querySelector('.cp-pane-swatch').style.display = m === 'swatch' ? '' : 'none';
      pop.querySelector('.cp-pane-gradient').style.display = m === 'gradient' ? '' : 'none';
      place();
    }
    function place() {
      var r = input.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight;
      pop.style.left = Math.max(6, Math.min(r.left, innerWidth - w - 6)) + 'px';
      pop.style.top = (r.bottom + h + 8 < innerHeight ? r.bottom + 6 : Math.max(6, r.top - h - 6)) + 'px';
    }
    pop.querySelectorAll('.cp-tab').forEach(function (t) { t.addEventListener('click', function () { showMode(t.dataset.mode); }); });
    pop.querySelectorAll('.cp-cell').forEach(function (c) {
      c.addEventListener('click', function () { apply(c.dataset.color, true); close(); });
      c.addEventListener('mouseenter', function () { /* 預覽不套用，避免滑過就改色 */ });
    });
    var sv = pop.querySelector('.cp-sv'), dragging = false;
    function svPick(e) {
      var r = sv.getBoundingClientRect();
      hsv.s = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
      hsv.v = 1 - Math.max(0, Math.min(1, (e.clientY - r.top) / r.height));
      var rgb2 = hsvToRgb(hsv.h, hsv.s, hsv.v); apply(rgbHex(rgb2.r, rgb2.g, rgb2.b), false);
    }
    sv.addEventListener('mousedown', function (e) { dragging = true; svPick(e); });
    document.addEventListener('mousemove', function (e) { if (dragging && pop) svPick(e); });
    document.addEventListener('mouseup', function () { if (dragging) { dragging = false; if (target) pushRecent(target.value); } });
    pop.querySelector('.cp-hue').addEventListener('input', function (e) {
      hsv.h = +e.target.value; var rgb2 = hsvToRgb(hsv.h, hsv.s, hsv.v); apply(rgbHex(rgb2.r, rgb2.g, rgb2.b), false);
    });
    ['r', 'g', 'b'].forEach(function (k) {
      pop.querySelector('.cp-' + k).addEventListener('input', function (e) {
        var v = Math.max(0, Math.min(255, parseInt(e.target.value, 10) || 0));
        var next = { r: cur.r, g: cur.g, b: cur.b }; next[k] = v;
        apply(rgbHex(next.r, next.g, next.b), false);
      });
    });
    var eye = pop.querySelector('.cp-eye');
    if (eye) eye.addEventListener('click', function () {
      new global.EyeDropper().open().then(function (res) { apply(res.sRGBHex, true); }).catch(function () {});
    });
    pop.querySelector('.cp-done').addEventListener('click', function () { if (target) pushRecent(target.value); close(); });
    showMode(mode); syncUI(); place();
    setTimeout(function () { document.addEventListener('mousedown', onOutside, true); }, 0);
  }
  document.addEventListener('click', function (e) {
    var input = e.target.closest && e.target.closest('input[type="color"]');
    if (!input || input.disabled) return;
    e.preventDefault(); e.stopPropagation();
    open(input);
  }, true);
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && pop) { e.stopPropagation(); close(); } }, true);
  api.open = open; api.close = close;
})(typeof window !== 'undefined' ? window : globalThis);
