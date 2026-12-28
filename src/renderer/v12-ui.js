/* 繁中 PDF 編輯器 v12 介面層：Ribbon 顯示設定（#148）。
   全域：圖示大小（小/中/大/特大快捷鈕 + 圖示 80–160% / 文字 80–140%
   雙滑桿）與文字顯示（圖示+文字/僅圖示/僅文字），偏好設定「工具列/版面」
   與 Ribbon 右鍵選單下半部共用同一套用函式，持久化到 store.prefs。
   上方緊湊化（#321，wang 2026-12-28）後，wang 再說其他 UI 也要改、
   字型圖示再縮小些（#330）：預設「中」基準大圖示 24px、
   小圖示 12px、文字 11.5px（=100%/100%）。
   大/特大/滑桿百分比不變（大=133.3%/112% 約 32/16/12.9px、
   特大=150%/120% 36/18/13.8px、滑桿上限 160% 約 38px 仍比舊大還大），
   想放大的人照舊自行放大；逐顆大/特大絕對值保留（37/42px）。
   舊版存的大 125/110、特大 140/115 會遷移到新預設。
   逐顆（#148 選項 C 混合式）：右鍵點功能區大/小按鈕（快速存取列不做），
   選單上半部可個別調該顆圖示/文字 px（雙滑桿分開、可連動、預設不連動）、
   小/中/大/特大快捷、跟隨全域、恢復這顆、套用到同群組全部。
   只存調過的按鈕到 prefs.ribbonButtonSizes，鍵=面板:識別:序號
   （同功能跨分頁各調各的）；沒調過的跟隨全域，調過的不受全域切換影響，
   也不參與 rb-fit 自動縮小（使用者親手放大的優先，放不下就橫捲）。
   純介面行為，不碰文件資料與後端。 */
(function () {
  'use strict';
  var ICON_SIZES = ['small', 'medium', 'large', 'xlarge', 'custom'];
  var PRESET_SIZES = ['small', 'medium', 'large', 'xlarge'];
  var PRESETS = {
    small: { ribbonIconScale: 80, ribbonTextScale: 90 },
    medium: { ribbonIconScale: 100, ribbonTextScale: 100 },
    large: { ribbonIconScale: 133.3, ribbonTextScale: 112 },
    xlarge: { ribbonIconScale: 150, ribbonTextScale: 120 }
  };
  /* #148 前的預設百分比：存了舊大/舊特大的用戶遷移到新預設（名稱不變） */
  var OLD_PRESETS = {
    large: { ribbonIconScale: 125, ribbonTextScale: 110 },
    xlarge: { ribbonIconScale: 140, ribbonTextScale: 115 }
  };
  /* 基準 px（中=100%，#330 全介面再縮小一階）：大按鈕圖示 24、小按鈕圖示 12、文字 11.5
     （小按鈕文字實際再 +0.5px，見 styles.css .rb-sm） */
  var BASE_PX = { lgIcon: 24, smIcon: 12, label: 11.5 };
  /* 逐顆範圍與快捷組合（絕對 px；上限大圖示 56、文字 18，wang 確認） */
  var BTN_RANGE = {
    lg: { icon: [20, 56], label: [10, 18] },
    sm: { icon: [10, 32], label: [10, 18] }
  };
  var BTN_PRESETS = {
    lg: {
      small: { icon: 20, label: 10.5 }, medium: { icon: 24, label: 11.5 },
      large: { icon: 37, label: 13.5 }, xlarge: { icon: 42, label: 14.5 }
    },
    sm: {
      small: { icon: 10, label: 11 }, medium: { icon: 12, label: 12 },
      large: { icon: 19, label: 13.5 }, xlarge: { icon: 21, label: 14.5 }
    }
  };
  var SCALE_RANGE = { ribbonIconScale: [80, 160], ribbonTextScale: [80, 140] };
  var LABEL_MODES = ['iconText', 'iconOnly', 'textOnly'];
  var ICON_LABEL = { small: '小', medium: '中', large: '大', xlarge: '特大', custom: '自訂' };
  var MODE_LABEL = { iconText: '圖示+文字', iconOnly: '僅圖示', textOnly: '僅文字' };
  var current = { ribbonIconSize: 'medium', ribbonLabelMode: 'iconText',
    ribbonIconScale: 100, ribbonTextScale: 100 };
  /* 逐顆覆寫：{ 'home:tool:select#1': {icon:44,label:14}, ... } 只存調過的 */
  var buttonSizes = {};
  var menuBtn = null; /* 右鍵選單目前針對的按鈕 {el,key,kind,name}，null=全域 */
  var linkOn = false; /* 連動開關，預設關 */
  var lastScanAt = 0;
  var overflowReady = false; /* 群組收合模組初始化完成後 apply 才觸發重算 */

  function round1(v) { return Math.round(v * 10) / 10; }
  function clampBtn(v, kind, field, fallback) {
    v = parseFloat(v);
    if (!isFinite(v)) return fallback;
    var r = (BTN_RANGE[kind] || BTN_RANGE.lg)[field];
    return Math.round(Math.min(r[1], Math.max(r[0], v)) * 2) / 2;
  }
  /* 讀取/匯入逐顆設定逐筆驗證：壞鍵/非數字丟棄、超範圍夾回上下限、
     未知鍵保留但不生效（按鈕日後改名/移除不會讓程式壞掉） */
  var BTN_KEY_RE = /^[A-Za-z0-9_-]+:(tool|act|pane|id|btn):[^:#\s]{1,80}#\d{1,3}$/;
  function sanitizeButtonSizes(obj) {
    var out = {};
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return out;
    Object.keys(obj).slice(0, 600).forEach(function (k) {
      if (!BTN_KEY_RE.test(k)) return;
      var v = obj[k];
      if (!v || typeof v !== 'object') return;
      var icon = parseFloat(v.icon), label = parseFloat(v.label);
      if (!isFinite(icon) || !isFinite(label)) return;
      out[k] = {
        icon: Math.round(Math.min(56, Math.max(10, icon)) * 2) / 2,
        label: Math.round(Math.min(18, Math.max(10, label)) * 2) / 2
      };
    });
    return out;
  }
  /* 全域設定下某種按鈕目前的實際 px（逐顆滑桿初始值/跟隨全域顯示） */
  function globalButtonSize(kind) {
    return {
      icon: round1((kind === 'sm' ? BASE_PX.smIcon : BASE_PX.lgIcon) *
        current.ribbonIconScale / 100),
      label: round1(BASE_PX.label * current.ribbonTextScale / 100 +
        (kind === 'sm' ? 0.5 : 0))
    };
  }
  function btnKind(el) {
    return el.classList && el.classList.contains('rb-sm') ? 'sm' : 'lg';
  }
  function btnName(el) {
    var lab = el.querySelector ? el.querySelector('.rb-label') : null;
    var name = lab && lab.textContent ? lab.textContent.trim() : '';
    if (!name && el.getAttribute) name = (el.getAttribute('title') || '').trim();
    return name || (el.dataset && el.dataset.rbKey) || '按鈕';
  }
  /* 鍵=面板:識別:同名序號。識別依序 data-tool→data-act→data-pane→id→
     標籤文字；同功能跨分頁面板不同所以各調各的，同面板同名靠序號分開。 */
  function btnBaseKey(el) {
    var panelEl = el.closest ? el.closest('[data-panel]') : null;
    var panel = panelEl && panelEl.dataset ? panelEl.dataset.panel : 'ribbon';
    var d = el.dataset || {};
    if (d.tool) return panel + ':tool:' + d.tool;
    if (d.act) return panel + ':act:' + d.act;
    if (d.pane) return panel + ':pane:' + d.pane;
    if (el.id) return panel + ':id:' + el.id;
    return panel + ':btn:' + encodeURIComponent(btnName(el)).slice(0, 60);
  }
  function applyBtnSize(el) {
    if (!el.dataset || !el.dataset.rbKey) return;
    var s = buttonSizes[el.dataset.rbKey];
    var kind = btnKind(el);
    if (s) {
      if (el.style && el.style.setProperty) {
        el.style.setProperty('--rb-btn-icon',
          clampBtn(s.icon, kind, 'icon', 36) + 'px');
        el.style.setProperty('--rb-btn-label',
          clampBtn(s.label, kind, 'label', 12.5) + 'px');
      }
      el.dataset.rbCustom = '1';
      if (el.classList) el.classList.add('rb-custom-size');
    } else {
      if (el.style && el.style.removeProperty) {
        el.style.removeProperty('--rb-btn-icon');
        el.style.removeProperty('--rb-btn-label');
      }
      delete el.dataset.rbCustom;
      if (el.classList) el.classList.remove('rb-custom-size');
    }
  }
  /* 掃描功能區大/小按鈕（快速存取列不在 .panel 內，不處理）：標鍵+套用。
     動態注入的按鈕（v8/v9 群組）靠 MutationObserver/定期掃描補上。 */
  function scanButtons(force) {
    var now = Date.now();
    if (!force && now - lastScanAt < 1000) return [];
    lastScanAt = now;
    if (!document.querySelectorAll) return [];
    var btns = document.querySelectorAll(
      '#ribbon .panel .rb-lg:not(.rb-group-trigger), ' +
      '#ribbon .panel .rb-sm');
    var seen = {};
    var list = [];
    Array.prototype.forEach.call(btns, function (el) {
      var base = btnBaseKey(el);
      seen[base] = (seen[base] || 0) + 1;
      el.dataset.rbKey = base + '#' + seen[base];
      applyBtnSize(el);
      list.push(el);
    });
    return list;
  }
  function findBtnEl(key) {
    if (!document.querySelector) return null;
    try {
      return document.querySelector('[data-rb-key="' + key + '"]');
    } catch (e) { return null; }
  }
  function effectiveBtnSize(key, kind) {
    var s = buttonSizes[key];
    if (!s) return globalButtonSize(kind);
    return { icon: clampBtn(s.icon, kind, 'icon', 36),
      label: clampBtn(s.label, kind, 'label', 12.5) };
  }
  function statusMsg(msg) {
    if (window.AppBridge && window.AppBridge.status) window.AppBridge.status(msg);
  }
  function setButtonSize(key, kind, icon, label, opts) {
    opts = opts || {};
    var cur = effectiveBtnSize(key, kind);
    buttonSizes[key] = {
      icon: clampBtn(icon, kind, 'icon', cur.icon),
      label: clampBtn(label, kind, 'label', cur.label)
    };
    var el = opts.el || findBtnEl(key);
    if (el) { el.dataset.rbKey = key; applyBtnSize(el); }
    if (opts.persist) persist(); else persistSoon();
    if (opts.announce) {
      statusMsg('已設定「' + (opts.name || key) + '」：圖示 ' +
        buttonSizes[key].icon + 'px、文字 ' + buttonSizes[key].label + 'px');
    }
    return Object.assign({}, buttonSizes[key]);
  }
  function clearButtonSize(key, opts) {
    opts = opts || {};
    var had = !!buttonSizes[key];
    delete buttonSizes[key];
    var el = opts.el || findBtnEl(key);
    if (el) { el.dataset.rbKey = key; applyBtnSize(el); }
    if (opts.persist === false) persistSoon(); else persist();
    if (opts.announce) {
      statusMsg('已恢復「' + (opts.name || key) + '」為跟隨全域');
    }
    return had;
  }
  function clearAllButtonSizes(opts) {
    opts = opts || {};
    var n = Object.keys(buttonSizes).length;
    buttonSizes = {};
    scanButtons(true);
    persist();
    if (opts.announce !== false) {
      statusMsg(n ? '已清除 ' + n + ' 顆按鈕的個別大小，全部跟隨全域'
        : '沒有個別設定過的按鈕');
    }
    return n;
  }
  /* 套用到同群組全部：依來源按鈕相對基準的放大比例換算，
     大/小按鈕各套自己的 px（大 42px 套到小按鈕是 21px，不是夾到 32） */
  function applyToGroup(srcEl) {
    if (!srcEl || !srcEl.closest) return 0;
    var group = srcEl.closest('.group');
    if (!group || !group.querySelectorAll) return 0;
    scanButtons(true);
    var srcKind = btnKind(srcEl);
    var src = effectiveBtnSize(srcEl.dataset.rbKey, srcKind);
    var ratio = src.icon / (srcKind === 'sm' ? BASE_PX.smIcon : BASE_PX.lgIcon);
    var n = 0;
    Array.prototype.forEach.call(
      group.querySelectorAll('.rb-lg, .rb-sm'), function (el) {
        var kind = btnKind(el);
        var icon = (kind === 'sm' ? BASE_PX.smIcon : BASE_PX.lgIcon) * ratio;
        var label = src.label + (kind === 'sm' ? 0.5 : 0) -
          (srcKind === 'sm' ? 0.5 : 0);
        setButtonSize(el.dataset.rbKey, kind, icon, label, { el: el });
        n++;
      });
    persist();
    statusMsg('已套用到同群組 ' + n + ' 顆按鈕');
    return n;
  }

  function clampScale(v, key, fallback) {
    v = parseFloat(v);
    if (!isFinite(v)) return fallback;
    var r = SCALE_RANGE[key];
    return Math.round(Math.min(r[1], Math.max(r[0], v)) * 10) / 10;
  }
  function hasScale(p, key) {
    return p[key] !== undefined && p[key] !== null && p[key] !== '' &&
      isFinite(parseFloat(p[key]));
  }
  function presetFor(iconScale, textScale) {
    for (var i = 0; i < PRESET_SIZES.length; i++) {
      var s = PRESET_SIZES[i];
      if (Math.abs(PRESETS[s].ribbonIconScale - iconScale) < 0.05 &&
          Math.abs(PRESETS[s].ribbonTextScale - textScale) < 0.05) return s;
    }
    return 'custom';
  }
  /* 正規化：分辨這次是「改大小名稱」還是「改百分比」，避免舊 prefs 經
     mergePrefs 補上預設 100% 後，把使用者原本的 large 蓋回 medium。
     - 只改名稱（百分比未變）→ 套該預設百分比（custom 則保留百分比）
     - 只改百分比（名稱未變）→ 名稱依百分比重算（對不上預設=custom）
     - 兩者都改 → 以較具體的百分比為準，名稱依百分比重算
     - 都沒改 → 維持現況 */
  function normalize(p, prev) {
    p = p || {};
    prev = prev || current;
    var size = ICON_SIZES.indexOf(p.ribbonIconSize) >= 0
      ? p.ribbonIconSize : prev.ribbonIconSize;
    var iconScale = hasScale(p, 'ribbonIconScale')
      ? clampScale(p.ribbonIconScale, 'ribbonIconScale', prev.ribbonIconScale)
      : prev.ribbonIconScale;
    var textScale = hasScale(p, 'ribbonTextScale')
      ? clampScale(p.ribbonTextScale, 'ribbonTextScale', prev.ribbonTextScale)
      : prev.ribbonTextScale;
    var sizeChanged = size !== prev.ribbonIconSize;
    var scaleChanged = iconScale !== prev.ribbonIconScale ||
      textScale !== prev.ribbonTextScale;
    if (sizeChanged && !scaleChanged && PRESETS[size]) {
      iconScale = PRESETS[size].ribbonIconScale;
      textScale = PRESETS[size].ribbonTextScale;
    } else if (scaleChanged) {
      size = presetFor(iconScale, textScale);
    }
    return {
      ribbonIconSize: size,
      ribbonLabelMode: LABEL_MODES.indexOf(p.ribbonLabelMode) >= 0
        ? p.ribbonLabelMode : prev.ribbonLabelMode,
      ribbonIconScale: iconScale,
      ribbonTextScale: textScale
    };
  }
  /* 舊預設遷移：完整 prefs（store.prefs 本人）裡大小名稱與舊百分比
     完全吻合時換成新預設；自訂百分比（名稱 custom）不動。 */
  function migrateOldPreset(p) {
    if (!p || !OLD_PRESETS[p.ribbonIconSize]) return false;
    var old = OLD_PRESETS[p.ribbonIconSize];
    if (parseFloat(p.ribbonIconScale) === old.ribbonIconScale &&
        parseFloat(p.ribbonTextScale) === old.ribbonTextScale) {
      p.ribbonIconScale = PRESETS[p.ribbonIconSize].ribbonIconScale;
      p.ribbonTextScale = PRESETS[p.ribbonIconSize].ribbonTextScale;
      return true;
    }
    return false;
  }
  function isFullPrefs(p) {
    try {
      var B = window.AppBridge;
      return !!(p && B && B.store && B.store.prefs === p);
    } catch (e) { return false; }
  }
  function apply(p, opts) {
    opts = opts || {};
    var fullPrefs = isFullPrefs(p);
    if (fullPrefs) migrateOldPreset(p);
    current = normalize(Object.assign({}, current, p || {}), current);
    /* 逐顆設定：完整 prefs 以它為準（還原預設值/匯入時缺欄位=全部清除，
       不把舊值寫回）；部分更新只有帶 ribbonButtonSizes 才同步。 */
    if (fullPrefs || (p && 'ribbonButtonSizes' in p)) {
      buttonSizes = sanitizeButtonSizes(p && p.ribbonButtonSizes);
      scanButtons(true);
    }
    var b = document.body;
    ICON_SIZES.forEach(function (s) {
      b.classList.toggle('ribbon-icon-' + s, current.ribbonIconSize === s);
    });
    b.classList.toggle('ribbon-label-icon-text', current.ribbonLabelMode === 'iconText');
    b.classList.toggle('ribbon-label-icon-only', current.ribbonLabelMode === 'iconOnly');
    b.classList.toggle('ribbon-label-text-only', current.ribbonLabelMode === 'textOnly');
    b.dataset.ribbonIconSize = current.ribbonIconSize;
    b.dataset.ribbonLabelMode = current.ribbonLabelMode;
    b.dataset.ribbonIconScale = String(current.ribbonIconScale);
    b.dataset.ribbonTextScale = String(current.ribbonTextScale);
    if (b.style && b.style.setProperty) {
      b.style.setProperty('--rb-icon-scale', String(current.ribbonIconScale / 100));
      b.style.setProperty('--rb-text-scale', String(current.ribbonTextScale / 100));
    }
    /* applyPrefs 傳入的正是 store.prefs 本人時，把換算/夾限後的百分比
       回寫記憶體，避免偏好設定表單讀到舊值（mergePrefs 補的 100%）再存回去。 */
    try {
      if (fullPrefs) {
        p.ribbonIconSize = current.ribbonIconSize;
        p.ribbonIconScale = current.ribbonIconScale;
        p.ribbonTextScale = current.ribbonTextScale;
        p.ribbonButtonSizes = JSON.parse(JSON.stringify(buttonSizes));
      }
    } catch (e) { /* ignore */ }
    syncPrefsForm();
    if (overflowReady) { closeFlyout(); fitRibbon(true); }
    if (menu && !menu.hidden) syncMenu();
    if (opts.persist) persist();
    if (opts.announce && window.AppBridge && window.AppBridge.status) {
      window.AppBridge.status('功能區顯示：圖示' + ICON_LABEL[current.ribbonIconSize] +
        '（圖示 ' + current.ribbonIconScale + '%、文字 ' + current.ribbonTextScale +
        '%）、' + MODE_LABEL[current.ribbonLabelMode]);
    }
    return Object.assign({}, current,
      { ribbonButtonSizes: JSON.parse(JSON.stringify(buttonSizes)) });
  }
  /* 偏好設定表單若開著，同步欄位（正在輸入的欄位不覆寫，避免打字被夾限打斷） */
  function syncPrefsForm() {
    if (!document.querySelector) return;
    ['ribbonIconSize', 'ribbonIconScale', 'ribbonTextScale', 'ribbonLabelMode']
      .forEach(function (k) {
        var el = document.querySelector('#pref-' + k);
        if (el && document.activeElement !== el &&
            String(el.value) !== String(current[k])) el.value = current[k];
      });
  }
  function persist() {
    try {
      var B = window.AppBridge;
      if (B && B.store) {
        B.store.prefs = B.store.prefs || {};
        B.store.prefs.ribbonIconSize = current.ribbonIconSize;
        B.store.prefs.ribbonIconScale = current.ribbonIconScale;
        B.store.prefs.ribbonTextScale = current.ribbonTextScale;
        B.store.prefs.ribbonLabelMode = current.ribbonLabelMode;
        B.store.prefs.ribbonButtonSizes =
          JSON.parse(JSON.stringify(buttonSizes));
        if (window.api && window.api.storeSet) {
          var r = window.api.storeSet({ prefs: B.store.prefs });
          if (r && r.catch) r.catch(function () { /* 存檔失敗不擋介面 */ });
        }
        return;
      }
    } catch (e) { /* 落到 localStorage 備援 */ }
    try {
      localStorage.setItem('ribbonDisplay', JSON.stringify(Object.assign({},
        current, { ribbonButtonSizes: buttonSizes })));
    } catch (e) { /* ignore */ }
  }
  var persistTimer = null;
  function persistSoon() {
    if (persistTimer) clearTimeout(persistTimer);
    persistTimer = setTimeout(function () { persistTimer = null; persist(); }, 300);
  }
  function applyFromPrefs() {
    var B = window.AppBridge;
    if (B && B.store && B.store.prefs &&
        (B.store.prefs.ribbonIconSize || B.store.prefs.ribbonLabelMode ||
         B.store.prefs.ribbonIconScale || B.store.prefs.ribbonTextScale ||
         B.store.prefs.ribbonButtonSizes)) {
      /* 舊 prefs 無百分比或舊大/特大百分比：換算後回寫持久化完成遷移 */
      var old = OLD_PRESETS[B.store.prefs.ribbonIconSize];
      var migrate = !hasScale(B.store.prefs, 'ribbonIconScale') ||
        !hasScale(B.store.prefs, 'ribbonTextScale') ||
        !!(old && parseFloat(B.store.prefs.ribbonIconScale) ===
          old.ribbonIconScale &&
          parseFloat(B.store.prefs.ribbonTextScale) === old.ribbonTextScale);
      apply(B.store.prefs, { persist: migrate });
      return true;
    }
    /* 無 store 時讀 localStorage 備援（含逐顆設定） */
    try {
      var raw = localStorage.getItem('ribbonDisplay');
      if (raw) {
        var saved = JSON.parse(raw);
        if (saved && typeof saved === 'object') {
          apply(saved);
          return true;
        }
      }
    } catch (e) { /* ignore */ }
    return false;
  }

  /* ---------- Ribbon 右鍵選單 ---------- */
  var menu = null;
  function buildMenu() {
    if (menu) return menu;
    menu = document.createElement('div');
    menu.id = 'ribbon-ctx-menu';
    menu.hidden = true;
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', '功能區顯示設定');
    document.body.appendChild(menu);
    return menu;
  }
  function sliderHtml(key, label) {
    var r = SCALE_RANGE[key];
    return '<div class="rcm-slider"><label for="rcm-' + key + '">' + label +
      ' <span data-rcm-val="' + key + '">' + current[key] + '%</span></label>' +
      '<input id="rcm-' + key + '" type="range" min="' + r[0] + '" max="' + r[1] +
      '" step="1" value="' + current[key] + '" data-rcm-scale="' + key +
      '" aria-label="' + label + '大小百分比"></div>';
  }
  function escHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;',
        '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function btnSliderHtml(field, label, value, kind, disabled) {
    var r = BTN_RANGE[kind][field];
    var step = field === 'label' ? '0.5' : (kind === 'lg' ? '2' : '1');
    return '<div class="rcm-slider"><label for="rcm-btn-' + field + '">' +
      label + ' <span data-rcm-btn-val="' + field + '">' + value +
      'px</span></label>' +
      '<input id="rcm-btn-' + field + '" type="range" min="' + r[0] +
      '" max="' + r[1] + '" step="' + step + '" value="' + value +
      '" data-rcm-btn="' + field + '" aria-label="這顆按鈕' + label +
      '大小"' + (disabled ? ' disabled' : '') + '></div>';
  }
  /* 逐顆區（右鍵點到大/小按鈕時）：雙滑桿+快捷+跟隨全域+連動+恢復+同群組 */
  function btnSectionHtml() {
    if (!menuBtn) return '';
    var kind = menuBtn.kind;
    var eff = effectiveBtnSize(menuBtn.key, kind);
    var custom = !!buttonSizes[menuBtn.key];
    var iconOnly = current.ribbonLabelMode === 'iconOnly';
    var textOnly = current.ribbonLabelMode === 'textOnly';
    return '<div class="rcm-head rcm-btn-head"><span>這顆按鈕</span>：' +
      '<span class="rcm-btn-name" data-no-i18n>' + escHtml(menuBtn.name) +
      '</span>' + (custom
        ? ' <span class="rcm-badge">已個別設定</span>' : '') + '</div>' +
      btnSliderHtml('icon', '圖示', eff.icon, kind, textOnly) +
      btnSliderHtml('label', '文字', eff.label, kind, iconOnly) +
      (iconOnly ? '<div class="rcm-note">目前是僅圖示模式，文字大小暫不生效</div>' : '') +
      (textOnly ? '<div class="rcm-note">目前是僅文字模式，圖示大小暫不生效</div>' : '') +
      '<div class="rcm-presets">' + PRESET_SIZES.map(function (s) {
        var p = BTN_PRESETS[kind][s];
        return '<button type="button" data-rcm-btn-preset="' + s +
          '" title="圖示 ' + p.icon + 'px、文字 ' + p.label + 'px">' +
          ICON_LABEL[s] + '</button>';
      }).join('') + '</div>' +
      '<label class="rcm-check-row"><input type="checkbox" data-rcm-follow' +
      (custom ? '' : ' checked') + '> <span>跟隨全域設定</span>' +
      '<span class="rcm-note-inline">（目前：' +
      ICON_LABEL[current.ribbonIconSize] + '）</span></label>' +
      '<label class="rcm-check-row"><input type="checkbox" data-rcm-link' +
      (linkOn ? ' checked' : '') + '> <span>連動圖示與文字</span></label>' +
      '<button type="button" data-rcm-kind="btn-reset">' +
      '<span class="rcm-check"></span><span>恢復這顆預設</span></button>' +
      '<button type="button" data-rcm-kind="btn-group">' +
      '<span class="rcm-check"></span><span>套用到同群組全部按鈕</span></button>' +
      '<div class="rcm-sep"></div><div class="rcm-head">全域設定</div>';
  }
  function renderMenu() {
    var m = buildMenu();
    var item = function (kind, value, label) {
      var on = kind === 'icon'
        ? current.ribbonIconSize === value
        : current.ribbonLabelMode === value;
      return '<button type="button" role="menuitemradio" aria-checked="' + on +
        '" data-rcm-kind="' + kind + '" data-rcm-value="' + value + '">' +
        '<span class="rcm-check">' + (on ? '✓' : '') + '</span>' + label + '</button>';
    };
    m.innerHTML = btnSectionHtml() +
      '<div class="rcm-head">圖示大小</div>' +
      PRESET_SIZES.map(function (s) {
        return item('icon', s, ICON_LABEL[s] + '（圖示 ' +
          PRESETS[s].ribbonIconScale + '%、文字 ' + PRESETS[s].ribbonTextScale + '%）');
      }).join('') +
      sliderHtml('ribbonIconScale', '圖示') +
      sliderHtml('ribbonTextScale', '文字') +
      '<div class="rcm-sep"></div><div class="rcm-head">文字顯示</div>' +
      LABEL_MODES.map(function (s) { return item('label', s, MODE_LABEL[s]); }).join('') +
      '<div class="rcm-sep"></div>' +
      '<button type="button" data-rcm-kind="prefs"><span class="rcm-check"></span>偏好設定…</button>';
    m.querySelectorAll('button[data-rcm-kind]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var kind = btn.dataset.rcmKind, value = btn.dataset.rcmValue;
        if (kind === 'icon') {
          /* 快捷鈕不關選單：可連續比較大小、再用滑桿微調，點外面或 Esc 關閉 */
          apply({ ribbonIconSize: value }, { persist: true, announce: true });
        } else if (kind === 'label') {
          hideMenu();
          apply({ ribbonLabelMode: value }, { persist: true, announce: true });
        } else if (kind === 'prefs') {
          hideMenu();
          if (window.AppBridge && window.AppBridge.actions &&
              window.AppBridge.actions.prefs) window.AppBridge.actions.prefs();
        } else if (kind === 'btn-reset' && menuBtn) {
          clearButtonSize(menuBtn.key,
            { el: menuBtn.el, name: menuBtn.name, announce: true });
          renderMenu();
        } else if (kind === 'btn-group' && menuBtn) {
          applyToGroup(menuBtn.el);
          renderMenu();
        }
      });
    });
    m.querySelectorAll('input[data-rcm-scale]').forEach(function (input) {
      var key = input.dataset.rcmScale;
      input.addEventListener('input', function () {
        var p = {}; p[key] = input.value;
        apply(p); /* 即時生效（CSS var），不重繪選單以免打斷拖曳 */
        persistSoon();
      });
      input.addEventListener('change', function () {
        if (persistTimer) { clearTimeout(persistTimer); persistTimer = null; }
        apply({}, { persist: true, announce: true });
      });
    });
    /* 逐顆快捷：小/中/大/特大一鍵到位（選單不關，可連續比較） */
    m.querySelectorAll('button[data-rcm-btn-preset]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (!menuBtn) return;
        var p = BTN_PRESETS[menuBtn.kind][btn.dataset.rcmBtnPreset];
        if (!p) return;
        setButtonSize(menuBtn.key, menuBtn.kind, p.icon, p.label,
          { el: menuBtn.el, name: menuBtn.name, persist: true, announce: true });
        renderMenu();
      });
    });
    /* 逐顆雙滑桿：拖曳即時預覽、放開保存；連動開時另一邊等比例跟 */
    m.querySelectorAll('input[data-rcm-btn]').forEach(function (input) {
      var field = input.dataset.rcmBtn;
      input.addEventListener('input', function () {
        if (!menuBtn) return;
        var kind = menuBtn.kind;
        var prev = effectiveBtnSize(menuBtn.key, kind);
        var next = { icon: prev.icon, label: prev.label };
        next[field] = clampBtn(input.value, kind, field, prev[field]);
        if (linkOn && prev[field] > 0) {
          var other = field === 'icon' ? 'label' : 'icon';
          next[other] = clampBtn(prev[other] * next[field] / prev[field],
            kind, other, prev[other]);
        }
        setButtonSize(menuBtn.key, kind, next.icon, next.label,
          { el: menuBtn.el });
        syncMenu();
      });
      input.addEventListener('change', function () {
        if (!menuBtn) return;
        if (persistTimer) { clearTimeout(persistTimer); persistTimer = null; }
        persist();
        var s = buttonSizes[menuBtn.key];
        if (s) statusMsg('已設定「' + menuBtn.name + '」：圖示 ' + s.icon +
          'px、文字 ' + s.label + 'px');
        renderMenu();
      });
    });
    m.querySelectorAll('input[data-rcm-follow]').forEach(function (input) {
      input.addEventListener('change', function () {
        if (!menuBtn) return;
        if (input.checked) {
          clearButtonSize(menuBtn.key,
            { el: menuBtn.el, name: menuBtn.name, announce: true });
        } else {
          var eff = effectiveBtnSize(menuBtn.key, menuBtn.kind);
          setButtonSize(menuBtn.key, menuBtn.kind, eff.icon, eff.label,
            { el: menuBtn.el, name: menuBtn.name, persist: true, announce: true });
        }
        renderMenu();
      });
    });
    m.querySelectorAll('input[data-rcm-link]').forEach(function (input) {
      input.addEventListener('change', function () { linkOn = !!input.checked; });
    });
  }
  /* 選單開著時把勾選/滑桿位置/百分比同步到 current（不重繪 DOM） */
  function syncMenu() {
    if (!menu || !menu.querySelectorAll) return;
    menu.querySelectorAll('button[data-rcm-kind="icon"]').forEach(function (btn) {
      var on = current.ribbonIconSize === btn.dataset.rcmValue;
      btn.setAttribute('aria-checked', String(on));
      var chk = btn.querySelector ? btn.querySelector('.rcm-check') : null;
      if (chk) chk.textContent = on ? '✓' : '';
    });
    menu.querySelectorAll('input[data-rcm-scale]').forEach(function (input) {
      var key = input.dataset.rcmScale;
      if (String(input.value) !== String(current[key])) input.value = current[key];
    });
    menu.querySelectorAll('[data-rcm-val]').forEach(function (span) {
      span.textContent = current[span.dataset.rcmVal] + '%';
    });
    if (menuBtn) {
      var eff = effectiveBtnSize(menuBtn.key, menuBtn.kind);
      menu.querySelectorAll('input[data-rcm-btn]').forEach(function (input) {
        var v = eff[input.dataset.rcmBtn];
        if (String(input.value) !== String(v)) input.value = v;
      });
      menu.querySelectorAll('[data-rcm-btn-val]').forEach(function (span) {
        span.textContent = eff[span.dataset.rcmBtnVal] + 'px';
      });
      menu.querySelectorAll('input[data-rcm-follow]').forEach(function (input) {
        input.checked = !buttonSizes[menuBtn.key];
      });
    }
  }
  function showMenu(x, y, btnEl) {
    if (btnEl) {
      scanButtons(true);
      menuBtn = { el: btnEl, key: btnEl.dataset.rbKey,
        kind: btnKind(btnEl), name: btnName(btnEl) };
    } else {
      menuBtn = null;
    }
    renderMenu();
    var m = buildMenu();
    m.hidden = false;
    var r = m.getBoundingClientRect();
    m.style.left = Math.max(4, Math.min(x, window.innerWidth - r.width - 4)) + 'px';
    m.style.top = Math.max(4, Math.min(y, window.innerHeight - r.height - 4)) + 'px';
  }
  function hideMenu() { if (menu) menu.hidden = true; }
  /* 右鍵落點分流：大/小按鈕→逐顆+全域；分割箭頭→所屬主按鈕；
     面板空白/群組名/分頁列→全域（快速存取列不在面板內，不攔截） */
  function btnFromTarget(target) {
    if (!target || !target.closest) return null;
    if (target.closest('.rb-group-trigger')) return null;
    var btn = target.closest('#ribbon .panel .rb-lg, #ribbon .panel .rb-sm');
    if (btn) return btn;
    var arrow = target.closest('#ribbon .panel .split-arrow');
    if (arrow && arrow.closest('.split')) {
      return arrow.closest('.split').querySelector('.rb-lg, .rb-sm');
    }
    return null;
  }

  document.addEventListener('contextmenu', function (e) {
    if (!e.target.closest) return;
    if (!e.target.closest('#ribbon .panel, #ribbon #tabs')) return;
    if (e.target.closest('input, textarea, select')) return;
    e.preventDefault();
    showMenu(e.clientX, e.clientY, btnFromTarget(e.target));
  });
  document.addEventListener('pointerdown', function (e) {
    if (menu && !menu.hidden && !e.target.closest('#ribbon-ctx-menu')) hideMenu();
  }, true);
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') { hideMenu(); closeFlyout(); return; }
    /* 鍵盤：按鈕聚焦後 Shift+F10 / ContextMenu 鍵開逐顆選單 */
    if ((e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) &&
        document.activeElement) {
      var btn = btnFromTarget(document.activeElement);
      if (btn) {
        e.preventDefault();
        var r = btn.getBoundingClientRect
          ? btn.getBoundingClientRect() : { left: 10, bottom: 10 };
        showMenu(r.left, r.bottom, btn);
      }
    }
  });

  /* 啟動：先套預設，再等 app init 讀完 store 後套用已存設定；
     v8 偏好設定 applyPrefs 也會呼叫 RibbonDisplay.apply。 */
  apply(current);
  scanButtons(true);
  /* v8/v9 等模組在 v12 之後注入群組按鈕：監看 DOM 補標鍵+套用逐顆設定 */
  try {
    var ribbonEl = document.querySelector('#ribbon');
    if (ribbonEl && typeof MutationObserver !== 'undefined') {
      new MutationObserver(function () { scanButtons(true); })
        .observe(ribbonEl, { childList: true, subtree: true });
    }
  } catch (e) { /* 定期掃描兜底 */ }
  var tries = 0;
  var timer = setInterval(function () {
    tries++;
    if (applyFromPrefs() || tries > 40) clearInterval(timer);
  }, 150);


  /* ribbon 溢出「更多」按鈕：面板比視窗寬時出現，點擊橫捲，所有功能可達 */
  var moreBtn = document.createElement('button');
  moreBtn.id = 'ribbon-more';
  moreBtn.type = 'button';
  moreBtn.title = '更多功能（向右捲動功能區）';
  moreBtn.textContent = '›';
  moreBtn.hidden = true;
  var ribbon = document.querySelector('#ribbon');
  if (ribbon) ribbon.appendChild(moreBtn);
  function activePanel() { return document.querySelector('.panel.active'); }

  /* ===== Ribbon 群組漸進收合為下拉按鈕（取代 rb-fit-2/3 一口氣藏字）=====
     寬度不足時：先緊湊間距（rb-fit-1，絕不藏字），再依優先級逐組收合
     為單顆代表按鈕，點開把原 .group-body（及群組內其他直接子節點，如
     工具群組的新分頁小按鈕）搬入 body 上的 fixed 浮層，關閉歸位。
     搬移原 DOM 節點：事件、滑桿/下拉 id、i18n 動態翻譯零重綁、零重複 id。
     浮層開啟中 fitRibbon 不重算，避免操作滑桿/色票時面板跳動；簽章
     （頁籤/寬度/縮放/標籤模式/語系/按鈕數）未變也不重算，避免閃爍。 */
  var flyoutEl = null;
  var openFlyout = null; /* { group, nodes:[{el,next}], trigger } */
  var lastFitSig = '';

  function ensureFlyout() {
    if (flyoutEl) return flyoutEl;
    flyoutEl = document.createElement('div');
    flyoutEl.id = 'ribbon-group-flyout';
    flyoutEl.hidden = true;
    flyoutEl.setAttribute('role', 'dialog');
    document.body.appendChild(flyoutEl);
    /* 點浮層內動作按鈕自動關閉；滑桿/輸入框/下拉/標籤/分割箭頭保持開啟 */
    flyoutEl.addEventListener('click', function (e) {
      var t = e.target;
      if (!t.closest) return;
      if (t.closest('input, select, textarea, label, .split-arrow')) return;
      if (t.closest('.rb-lg, .rb-sm')) setTimeout(closeFlyout, 0);
    });
    return flyoutEl;
  }
  function closeFlyout() {
    if (!openFlyout) return;
    var g = openFlyout.group, trig = openFlyout.trigger;
    openFlyout.nodes.forEach(function (n) {
      g.insertBefore(n.el, n.next && n.next.parentNode === g ? n.next : null);
    });
    trig.setAttribute('aria-expanded', 'false');
    trig.classList.remove('active');
    ensureFlyout().hidden = true;
    openFlyout = null;
  }
  function openGroupFlyout(group, trigger) {
    if (openFlyout && openFlyout.group === group) { closeFlyout(); return; }
    closeFlyout();
    var nodes = Array.prototype.slice.call(group.children).filter(function (el) {
      return !el.classList.contains('glabel') &&
        !el.classList.contains('rb-group-trigger');
    });
    if (!nodes.length) return;
    var fl = ensureFlyout();
    fl.innerHTML = '';
    var moved = nodes.map(function (el) {
      return { el: el, next: el.nextSibling };
    });
    moved.forEach(function (n) { fl.appendChild(n.el); });
    fl.hidden = false;
    fl.setAttribute('aria-label', trigger.title || '');
    trigger.setAttribute('aria-expanded', 'true');
    trigger.classList.add('active');
    var tr = trigger.getBoundingClientRect();
    var fr = fl.getBoundingClientRect();
    var left = Math.max(6, Math.min(tr.left, window.innerWidth - fr.width - 6));
    var top = Math.min(tr.bottom + 4, window.innerHeight - fr.height - 6);
    fl.style.left = left + 'px';
    fl.style.top = Math.max(6, top) + 'px';
    openFlyout = { group: group, nodes: moved, trigger: trigger };
  }
  function ensureGroupTrigger(group) {
    var trig = group.querySelector(':scope > .rb-group-trigger');
    var glabel = group.querySelector(':scope > .glabel');
    var labelText = glabel ? glabel.textContent.trim() : '';
    if (!labelText) {
      var firstLab = group.querySelector('.group-body .rb-label');
      labelText = firstLab ? firstLab.textContent.trim() : '';
    }
    if (!trig) {
      trig = document.createElement('button');
      trig.type = 'button';
      trig.className = 'rb-lg rb-group-trigger';
      trig.setAttribute('aria-haspopup', 'true');
      trig.setAttribute('aria-expanded', 'false');
      var iconHref = group.dataset.collapseIcon
        ? ('#' + group.dataset.collapseIcon) : null;
      if (!iconHref) {
        var useEl = group.querySelector('.group-body svg.ic use');
        iconHref = useEl ? (useEl.getAttribute('href') || '#i-manage') : '#i-manage';
      }
      trig.innerHTML = '<svg class="ic" aria-hidden="true"><use href="' +
        iconHref + '"/></svg>' +
        '<span class="rb-label"></span>' +
        '<span class="rb-group-caret" aria-hidden="true">▾</span>';
      trig.addEventListener('click', function (e) {
        e.stopPropagation();
        openGroupFlyout(group, trig);
      });
      group.insertBefore(trig, group.firstChild);
    }
    var lab = trig.querySelector('.rb-label');
    if (lab && lab.textContent !== labelText) lab.textContent = labelText;
    trig.title = labelText;
    return trig;
  }
  function sortedCollapseGroups(panel) {
    var groups = Array.prototype.slice.call(
      panel.querySelectorAll(':scope > .group'));
    return groups.map(function (g, idx) {
      var pri = g.dataset.collapsePriority
        ? parseInt(g.dataset.collapsePriority, 10) : 1000;
      /* 含逐顆自訂放大按鈕的群組最後收合，保護使用者設定 */
      var hasCustom = !!g.querySelector('.rb-custom-size');
      return { g: g, idx: idx, pri: pri, hasCustom: hasCustom };
    }).sort(function (a, b) {
      if (a.hasCustom !== b.hasCustom) return a.hasCustom ? 1 : -1;
      if (a.pri !== b.pri) return a.pri - b.pri;
      return b.idx - a.idx; /* 同級由右到左 */
    }).map(function (x) { return x.g; });
  }
  function fitRibbon(force) {
    if (openFlyout) {
      var openPanel = openFlyout.group.closest
        ? openFlyout.group.closest('.panel') : null;
      if (openPanel && openPanel.classList.contains('active')) return;
      closeFlyout(); /* 已切頁籤：歸位後照常重算 */
    }
    var p = activePanel(); if (!p) return;
    var sig = [p.dataset.panel, p.clientWidth, current.ribbonIconScale,
      current.ribbonTextScale, current.ribbonLabelMode,
      document.documentElement ? document.documentElement.lang : '',
      p.querySelectorAll(':scope > .group').length,
      p.querySelectorAll('.rb-lg, .rb-sm').length,
      p.querySelectorAll('.rb-custom-size').length].join('|');
    if (!force && sig === lastFitSig) return;
    lastFitSig = sig;
    /* 階段 0：清除收合與舊藏字等級 */
    document.body.classList.remove('rb-fit-1', 'rb-fit-2', 'rb-fit-3');
    p.querySelectorAll(':scope > .group.rb-collapsed').forEach(function (g) {
      g.classList.remove('rb-collapsed');
    });
    if (p.scrollWidth <= p.clientWidth + 4) return;
    /* 階段 1：緊湊間距（只縮間距/滑桿，絕不藏字） */
    document.body.classList.add('rb-fit-1');
    if (p.scrollWidth <= p.clientWidth + 4) return;
    /* 階段 2：逐組收合為下拉按鈕，放得下立即停止 */
    var candidates = sortedCollapseGroups(p);
    for (var i = 0; i < candidates.length; i++) {
      ensureGroupTrigger(candidates[i]);
      candidates[i].classList.add('rb-collapsed');
      if (p.scrollWidth <= p.clientWidth + 4) break;
    }
    /* 階段 3：全收合仍溢出，靠 syncMore 顯示「更多」橫捲按鈕兜底 */
  }
  function syncMore() {
    scanButtons(); /* 節流掃描：補動態按鈕的逐顆設定 */
    fitRibbon();
    var p = activePanel();
    if (!p) { moreBtn.hidden = true; return; }
    var overflow = p.scrollWidth > p.clientWidth + 4;
    var atEnd = p.scrollLeft + p.clientWidth >= p.scrollWidth - 4;
    moreBtn.hidden = !overflow || atEnd;
    moreBtn.textContent = '›';
  }
  moreBtn.addEventListener('click', function () {
    var p = activePanel();
    if (p) p.scrollBy({ left: Math.max(240, p.clientWidth * 0.6), behavior: 'smooth' });
    setTimeout(syncMore, 350);
  });
  document.addEventListener('click', function (e) {
    var tab = e.target.closest && e.target.closest('#tabs .tab');
    if (tab) {
      closeFlyout();
      setTimeout(syncMore, 60);
      /* 全頁籤檢查（2026-12-28）：頁籤列溢出時（英/俄/窄視窗），
         作用中頁籤捲到可見處，且不被 sticky 尋找/搜尋蓋住。 */
      var bar = document.getElementById('tabs');
      var tools = bar && bar.querySelector('.tab-tools');
      if (bar && bar.scrollWidth > bar.clientWidth + 4) {
        var tr = tab.getBoundingClientRect();
        var limit = tools ? tools.getBoundingClientRect().left
          : window.innerWidth;
        if (tr.right > limit) bar.scrollLeft += tr.right - limit + 8;
        else if (tr.left < 0) bar.scrollLeft += tr.left - 8;
      }
    }
  });
  /* 頁籤列滑鼠滾輪橫捲（溢出時找得到後面的頁籤） */
  (function () {
    var bar = document.getElementById && document.getElementById('tabs');
    if (!bar || !bar.addEventListener) return;
    bar.addEventListener('wheel', function (e) {
      if (bar.scrollWidth <= bar.clientWidth + 4) return;
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        bar.scrollLeft += e.deltaY;
        e.preventDefault();
      }
    }, { passive: false });
  })();
  /* 點浮層外部關閉（左鍵；色票盤開啟時不關樣式浮層） */
  document.addEventListener('pointerdown', function (e) {
    if (!openFlyout || e.button !== 0) return;
    var t = e.target;
    if (t.closest && (t.closest('#ribbon-group-flyout') ||
        t.closest('.rb-group-trigger') ||
        t.closest('.color-picker-pop'))) return;
    closeFlyout();
  });
  document.querySelectorAll('.panel').forEach(function (p) {
    p.addEventListener('scroll', syncMore);
  });
  window.addEventListener('resize', function () {
    closeFlyout();
    lastFitSig = '';
    syncMore();
  });
  setInterval(syncMore, 800);
  overflowReady = true;
  syncMore();
  window.RibbonOverflow = { sync: syncMore, fit: fitRibbon, closeFlyout: closeFlyout };

  window.RibbonDisplay = {
    apply: apply,
    applyFromPrefs: applyFromPrefs,
    get: function () {
      return Object.assign({}, current,
        { ribbonButtonSizes: JSON.parse(JSON.stringify(buttonSizes)) });
    },
    showMenu: showMenu,
    hideMenu: hideMenu,
    ICON_SIZES: ICON_SIZES.slice(),
    LABEL_MODES: LABEL_MODES.slice(),
    PRESETS: JSON.parse(JSON.stringify(PRESETS)),
    SCALE_RANGE: JSON.parse(JSON.stringify(SCALE_RANGE)),
    BASE_PX: Object.assign({}, BASE_PX),
    BTN_RANGE: JSON.parse(JSON.stringify(BTN_RANGE)),
    BTN_PRESETS: JSON.parse(JSON.stringify(BTN_PRESETS)),
    normalize: normalize,
    clampScale: clampScale,
    /* #148 逐顆 */
    scanButtons: scanButtons,
    buttonSizes: function () {
      return JSON.parse(JSON.stringify(buttonSizes));
    },
    setButtonSize: setButtonSize,
    clearButtonSize: clearButtonSize,
    clearAllButtonSizes: clearAllButtonSizes,
    applyToGroup: applyToGroup,
    sanitizeButtonSizes: sanitizeButtonSizes,
    globalButtonSize: globalButtonSize,
    effectiveBtnSize: effectiveBtnSize
  };
})();
