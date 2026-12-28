/* 繁中 PDF 編輯器 - 自訂功能區模組（即時自訂模式）
   設計原則：
   1. 不刪除原廠 DOM：內建按鈕移除改加 .rb-user-hidden 隱藏，
      重設移除該 class 並依原廠結構快照還原，確保按鈕盤點完整。
   2. 非阻斷浮動視窗：無全螢幕遮罩，上方功能列與頁籤保持可見可切換，
      直接在功能列上以 Pointer Events + Ghost 拖拉增刪/重排。
   3. 不使用 window.prompt（Electron 不支援），改名用浮動視窗內嵌 input。
   4. 持久化存入 AppBridge.store.prefs.ribbonCustomLayout（version 2，
      向下相容讀取 version 1），每次變更即時生效並自動儲存。 */
(function () {
  'use strict';

  var STORAGE_KEY = 'ribbonCustomLayout';
  var layout = emptyLayout();
  var commands = [];
  var cmdMap = {};
  var origStructure = {}; /* panelId -> [ [descriptor,...] per group ] 原廠快照 */
  var customizing = false;
  var paletteTab = 'commands'; /* commands | manage */
  var suppressClickUntil = 0;

  function emptyLayout() {
    return { version: 2, customTabs: [], hiddenTabs: [], builtinOverrides: {} };
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function uid(prefix) {
    return prefix + '_' + Math.random().toString(36).slice(2, 8);
  }
  function statusMsg(msg) {
    if (window.AppBridge && window.AppBridge.status) window.AppBridge.status(msg);
  }
  function btnKey(btn) {
    var d = btn.dataset || {};
    if (d.tool) return 'tool:' + d.tool;
    if (d.act) return 'act:' + d.act;
    if (d.pane) return 'pane:' + d.pane;
    return '';
  }
  function btnLabel(btn) {
    var labEl = btn.querySelector('.rb-label') || btn.querySelector('span');
    return labEl ? labEl.textContent.trim() : (btn.getAttribute('title') || btnKey(btn));
  }

  /* ---------- 1. 從現有 DOM 建立指令註冊表 ---------- */
  function buildCommandRegistry() {
    commands = [];
    cmdMap = {};
    var tabLabels = {};
    document.querySelectorAll('#tabs .tab:not(.ctx):not(.rb-custom-tab)').forEach(function (t) {
      tabLabels[t.dataset.tab] = t.textContent.trim();
    });
    var btns = document.querySelectorAll(
      '#ribbon .panel:not(.rb-custom-panel) button[data-act]:not(.rb-custom-btn), ' +
      '#ribbon .panel:not(.rb-custom-panel) button[data-tool]:not(.rb-custom-btn), ' +
      '#ribbon .panel:not(.rb-custom-panel) button[data-pane]:not(.rb-custom-btn)'
    );
    Array.prototype.forEach.call(btns, function (btn) {
      var key = btnKey(btn);
      if (!key || cmdMap[key]) return; /* 去重，保留第一個原廠按鈕參照 */
      var d = btn.dataset || {};
      var type = d.tool ? 'tool' : (d.act ? 'act' : 'pane');
      var useEl = btn.querySelector('svg use');
      var iconHref = useEl ? (useEl.getAttribute('href') || useEl.getAttribute('xlink:href') || '') : '';
      var panel = btn.closest('.panel');
      var tabId = panel ? panel.dataset.panel : '';
      if (tabId === 'handtool' || tabId === 'format') return; /* 情境分頁不列入 */
      var entry = {
        key: key, type: type, value: d[type], label: btnLabel(btn),
        title: btn.getAttribute('title') || btnLabel(btn),
        iconHref: iconHref, tabId: tabId,
        tabName: tabLabels[tabId] || tabId || '其他',
        defaultSize: btn.classList.contains('rb-lg') ? 'lg' : 'sm',
        origBtn: btn
      };
      commands.push(entry);
      cmdMap[key] = entry;
    });
  }

  /* ---------- 2. 持久化讀寫（version 2，相容 version 1） ---------- */
  var KEY_RE = /^(act|tool|pane):[A-Za-z0-9_-]+$/;
  function sanitizeDescriptor(x, depth) {
    if (typeof x === 'string') {
      return /^[\w:/#-]+$/.test(x) && x.length <= 80 ? x : null;
    }
    if (x && typeof x === 'object' && depth < 2) {
      if (x.t === 'col' && Array.isArray(x.items)) {
        var items = x.items.slice(0, 12).map(function (i) {
          return sanitizeDescriptor(i, depth + 1);
        }).filter(Boolean);
        return items.length ? { t: 'col', items: items } : null;
      }
      if (x.t === 'split' && typeof x.id === 'string' && /^[\w:/#-]+$/.test(x.id)) {
        return { t: 'split', id: x.id };
      }
    }
    return null;
  }
  function sanitizeOverride(raw) {
    var out = { hiddenKeys: [], addedItems: [], separators: [], sizes: {}, order: {} };
    if (!raw || typeof raw !== 'object') return out;
    if (Array.isArray(raw.hiddenKeys)) {
      out.hiddenKeys = raw.hiddenKeys.filter(function (x, i, a) {
        return typeof x === 'string' && KEY_RE.test(x) && a.indexOf(x) === i;
      }).slice(0, 200);
    }
    function cleanAdded(it, prefix) {
      it = (it && typeof it === 'object') ? it : {};
      var idRe = new RegExp('^' + prefix + '_[a-z0-9]+$', 'i');
      return {
        id: (typeof it.id === 'string' && idRe.test(it.id)) ? it.id : uid(prefix),
        groupIndex: Math.max(0, Math.min(30, parseInt(it.groupIndex, 10) || 0)),
        beforeKey: (typeof it.beforeKey === 'string' && KEY_RE.test(it.beforeKey)) ? it.beforeKey : '',
        beforeUnit: (typeof it.beforeUnit === 'string' && /^[\w:/#-]+$/.test(it.beforeUnit)) ? it.beforeUnit : '',
        after: !!it.after,
        cmdKey: (typeof it.cmdKey === 'string' && KEY_RE.test(it.cmdKey)) ? it.cmdKey : '',
        size: it.size === 'sm' ? 'sm' : 'lg'
      };
    }
    if (Array.isArray(raw.addedItems)) {
      out.addedItems = raw.addedItems.slice(0, 200)
        .map(function (it) { return cleanAdded(it, 'cadd'); })
        .filter(function (it) { return it.cmdKey; });
    }
    if (Array.isArray(raw.separators)) {
      out.separators = raw.separators.slice(0, 100)
        .map(function (it) { return cleanAdded(it, 'csep'); });
    }
    if (raw.sizes && typeof raw.sizes === 'object') {
      Object.keys(raw.sizes).slice(0, 200).forEach(function (k) {
        if (KEY_RE.test(k) && (raw.sizes[k] === 'lg' || raw.sizes[k] === 'sm')) {
          out.sizes[k] = raw.sizes[k];
        }
      });
    }
    if (raw.order && typeof raw.order === 'object') {
      Object.keys(raw.order).slice(0, 40).forEach(function (gi) {
        if (!/^\d{1,2}$/.test(gi) || !Array.isArray(raw.order[gi])) return;
        var list = raw.order[gi].slice(0, 80).map(function (x) {
          return sanitizeDescriptor(x, 0);
        }).filter(Boolean);
        if (list.length) out.order[gi] = list;
      });
    }
    return out;
  }
  function sanitizeLayout(raw) {
    var out = emptyLayout();
    if (!raw || typeof raw !== 'object') return out;
    if (Array.isArray(raw.hiddenTabs)) {
      out.hiddenTabs = raw.hiddenTabs.filter(function (x, i, a) {
        return typeof x === 'string' && x !== 'file' && x !== 'home' && a.indexOf(x) === i;
      });
    }
    if (Array.isArray(raw.customTabs)) {
      var seenTabIds = {};
      out.customTabs = raw.customTabs.slice(0, 20).map(function (t) {
        t = (t && typeof t === 'object') ? t : {};
        var tid = (typeof t.id === 'string' && /^ctab_[a-z0-9]+$/i.test(t.id) && !seenTabIds[t.id])
          ? t.id : uid('ctab');
        seenTabIds[tid] = true;
        return {
          id: tid,
          label: String(t.label || '自訂頁籤').slice(0, 30),
          groups: Array.isArray(t.groups) ? t.groups.slice(0, 20).map(function (g) {
            g = (g && typeof g === 'object') ? g : {};
            return {
              id: (typeof g.id === 'string' && /^cgrp_[a-z0-9]+$/i.test(g.id)) ? g.id : uid('cgrp'),
              label: String(g.label || '自訂群組').slice(0, 30),
              items: Array.isArray(g.items) ? g.items.slice(0, 60).map(function (it) {
                if (it && it.type === 'sep') return { type: 'sep' };
                return {
                  cmdKey: String((it && it.cmdKey) || ''),
                  size: (it && it.size === 'sm') ? 'sm' : 'lg',
                  customLabel: String((it && it.customLabel) || '').slice(0, 30)
                };
              }).filter(function (it) { return it.type === 'sep' || it.cmdKey; }) : []
            };
          }) : []
        };
      });
    }
    if (raw.builtinOverrides && typeof raw.builtinOverrides === 'object') {
      Object.keys(raw.builtinOverrides).slice(0, 30).forEach(function (tabId) {
        if (/^[a-z0-9_-]+$/i.test(tabId)) {
          out.builtinOverrides[tabId] = sanitizeOverride(raw.builtinOverrides[tabId]);
        }
      });
    }
    return out;
  }

  function saveLayout() {
    var copy = JSON.parse(JSON.stringify(layout));
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(copy)); } catch (e) {}
    try {
      var B = window.AppBridge;
      if (B && B.store) {
        B.store.prefs = B.store.prefs || {};
        B.store.prefs[STORAGE_KEY] = copy;
        if (window.api && window.api.storeSet) {
          var r = window.api.storeSet({ prefs: B.store.prefs });
          if (r && r.catch) r.catch(function () {});
        }
      }
    } catch (e) {}
  }

  function loadLayout() {
    try {
      var B = window.AppBridge;
      if (B && B.store && B.store.prefs && B.store.prefs[STORAGE_KEY]) {
        layout = sanitizeLayout(B.store.prefs[STORAGE_KEY]);
        return true;
      }
    } catch (e) {}
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        layout = sanitizeLayout(JSON.parse(raw));
        return true;
      }
    } catch (e) {}
    return false;
  }
  function overrideFor(tabId) {
    if (!layout.builtinOverrides[tabId]) {
      layout.builtinOverrides[tabId] = sanitizeOverride(null);
    }
    return layout.builtinOverrides[tabId];
  }

  /* ---------- 3. 單位識別與原廠結構快照 ----------
     單位 = 群組 body 的直接子節點（按鈕/代理/分隔線/小按鈕欄/分割鈕/其他）。
     原廠按鈕第一次掃描時標上穩定 unitId（同鍵以出現序號區分），
     之後重排/還原都靠 unitId 對回同一個 DOM 節點，不刪除原廠 DOM。 */
  function assignUnitIds(panel) {
    var seen = {};
    panel.querySelectorAll('button').forEach(function (btn) {
      if (btn.classList.contains('rb-custom-btn') ||
          btn.classList.contains('rb-group-trigger')) return;
      var key = btnKey(btn);
      if (!key) return;
      seen[key] = (seen[key] || 0) + 1;
      if (!btn.dataset.rbUnitId) btn.dataset.rbUnitId = 'orig:' + key + '#' + seen[key];
      if (!btn.dataset.rbOrigSize) {
        btn.dataset.rbOrigSize = btn.classList.contains('rb-lg') ? 'lg' : 'sm';
      }
    });
    panel.querySelectorAll(':scope > .group').forEach(function (group, gi) {
      var body = group.querySelector(':scope > .group-body');
      if (!body) return;
      Array.prototype.forEach.call(body.children, function (el, idx) {
        if (!el.dataset.rbUnitId && !el.classList.contains('rb-col') &&
            !el.classList.contains('split') &&
            !el.classList.contains('rb-custom-btn') &&
            !el.classList.contains('rb-custom-sep') &&
            el.tagName !== 'BUTTON') {
          el.dataset.rbUnitId = 'node:' + panel.dataset.panel + ':' + gi + ':' + idx;
        }
      });
    });
  }
  function describeChild(el) {
    if (el.classList.contains('rb-custom-btn')) return 'add:' + (el.dataset.addedId || '');
    if (el.classList.contains('rb-custom-sep')) return 'sep:' + (el.dataset.sepId || '');
    if (el.classList.contains('rb-col')) {
      var items = Array.prototype.map.call(el.children, describeChild).filter(Boolean);
      return items.length ? { t: 'col', items: items } : null;
    }
    if (el.classList.contains('split')) {
      var main = el.querySelector('button[data-act], button[data-tool], button[data-pane]');
      return main && main.dataset.rbUnitId ? { t: 'split', id: main.dataset.rbUnitId } : null;
    }
    return el.dataset.rbUnitId || null;
  }
  function describeGroup(group) {
    var body = group.querySelector(':scope > .group-body');
    if (!body) return [];
    return Array.prototype.map.call(body.children, describeChild).filter(Boolean);
  }
  function snapshotOrigStructure(panel) {
    var pid = panel.dataset.panel;
    if (origStructure[pid]) return;
    assignUnitIds(panel);
    origStructure[pid] = Array.prototype.map.call(
      panel.querySelectorAll(':scope > .group'), describeGroup);
  }

  /* 依 descriptor 清單重建群組 body：節點全部重用原 DOM，
     清單外的新節點（動態注入等）附在最後，不遺失。 */
  function rebuildGroupBody(group, descriptors) {
    var body = group.querySelector(':scope > .group-body');
    if (!body || !descriptors) return;
    var pool = {};   /* unitId -> element */
    var cols = [];
    body.querySelectorAll('button, .rb-custom-sep, .split').forEach(function (el) {
      if (el.classList.contains('split')) {
        var main = el.querySelector('button[data-act], button[data-tool], button[data-pane]');
        if (main && main.dataset.rbUnitId) pool[main.dataset.rbUnitId] = el;
      } else if (el.closest('.split')) {
        /* 分割容器內的按鈕（主按鈕/箭頭/選單項目）由容器整體代表，
           不個別登記：否則主按鈕登記會覆蓋容器，重建只搬走主按鈕，
           箭頭+選單被附到群組最後，下拉箭頭跑到右邊（#317）。 */
        return;
      } else if (el.classList.contains('rb-custom-btn')) {
        pool['add:' + el.dataset.addedId] = el;
      } else if (el.classList.contains('rb-custom-sep')) {
        pool['sep:' + el.dataset.sepId] = el;
      } else if (el.dataset.rbUnitId) {
        pool[el.dataset.rbUnitId] = el;
      }
    });
    Array.prototype.forEach.call(body.children, function (el) {
      if (el.classList.contains('rb-col')) cols.push(el);
      else if (el.dataset.rbUnitId && !pool[el.dataset.rbUnitId]) {
        pool[el.dataset.rbUnitId] = el;
      }
    });
    var used = new Set();
    function take(desc) {
      if (typeof desc === 'string') {
        var el = pool[desc];
        if (!el || used.has(el)) return null;
        used.add(el);
        if (el.classList.contains('split')) {
          el.querySelectorAll('button').forEach(function (b) { used.add(b); });
        }
        return el;
      }
      if (desc && desc.t === 'split') return take(desc.id);
      if (desc && desc.t === 'col') {
        var col = cols.shift() || document.createElement('div');
        col.className = 'rb-col';
        desc.items.forEach(function (i) {
          var child = take(i);
          if (child) col.appendChild(child);
        });
        return col.children.length ? col : null;
      }
      return null;
    }
    var frag = document.createDocumentFragment();
    descriptors.forEach(function (desc) {
      var el = take(desc);
      if (el) frag.appendChild(el);
    });
    /* 清單外節點附最後（空的小按鈕欄不附，避免多餘間距） */
    Array.prototype.slice.call(body.children).forEach(function (el) {
      if (used.has(el)) return;
      if (el.classList.contains('rb-col')) {
        Array.prototype.slice.call(el.children).forEach(function (child) {
          if (!used.has(child)) { used.add(child); frag.appendChild(child); }
        });
        return;
      }
      used.add(el);
      frag.appendChild(el);
    });
    body.appendChild(frag);
  }

  /* ---------- 4. 套用版面至畫面 ---------- */
  function makeProxyButton(cmd, size, addedId) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = (size === 'sm' ? 'rb-sm' : 'rb-lg') +
      (cmd.type === 'tool' ? ' tool' : '') + ' rb-custom-btn';
    b.dataset[cmd.type] = cmd.value;
    b.dataset.cmdKey = cmd.key;
    if (addedId) b.dataset.addedId = addedId;
    b.title = cmd.title;
    b.innerHTML =
      (cmd.iconHref ? '<svg class="ic" aria-hidden="true"><use href="' + esc(cmd.iconHref) + '"/></svg>' : '') +
      '<span class="rb-label">' + esc(cmd.label) + '</span>';
    b.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      if (customizing) return; /* 編輯模式點擊由攔截處理，不執行功能 */
      if (cmd.origBtn) cmd.origBtn.click();
    });
    return b;
  }
  function makeSep(sepId) {
    var sep = document.createElement('span');
    sep.className = 'rb-custom-sep';
    if (sepId) sep.dataset.sepId = sepId;
    return sep;
  }
  function setBtnSizeClass(btn, size) {
    btn.classList.toggle('rb-lg', size === 'lg');
    btn.classList.toggle('rb-sm', size === 'sm');
  }

  function applyBuiltinPanel(panel) {
    var pid = panel.dataset.panel;
    snapshotOrigStructure(panel);
    assignUnitIds(panel);
    var ov = layout.builtinOverrides[pid];
    /* 清除舊代理/分隔線，還原隱藏與尺寸（原廠 DOM 不刪除） */
    panel.querySelectorAll('.rb-custom-btn, .rb-custom-sep').forEach(function (el) { el.remove(); });
    panel.querySelectorAll('button.rb-user-hidden').forEach(function (el) {
      el.classList.remove('rb-user-hidden');
    });
    panel.querySelectorAll('button.rb-user-size').forEach(function (el) {
      el.classList.remove('rb-user-size');
      setBtnSizeClass(el, el.dataset.rbOrigSize || 'lg');
    });
    var groups = panel.querySelectorAll(':scope > .group');
    if (ov) {
      panel.querySelectorAll('button[data-act], button[data-tool], button[data-pane]')
        .forEach(function (btn) {
          if (btn.classList.contains('rb-custom-btn')) return;
          var key = btnKey(btn);
          if (ov.hiddenKeys.indexOf(key) >= 0) btn.classList.add('rb-user-hidden');
          if (ov.sizes[key]) {
            setBtnSizeClass(btn, ov.sizes[key]);
            btn.classList.add('rb-user-size');
          }
        });
      var insertInto = function (el, item) {
        var group = groups[item.groupIndex] || groups[0];
        if (!group) return;
        var body = group.querySelector(':scope > .group-body');
        if (!body) return;
        var anchor = null;
        if (item.beforeUnit) {
          anchor = findUnitElement(group, item.beforeUnit);
        } else if (item.beforeKey) {
          anchor = Array.prototype.find.call(
            group.querySelectorAll('button[data-act], button[data-tool], button[data-pane]'),
            function (b) { return btnKey(b) === item.beforeKey; }) || null;
          if (anchor) anchor = topUnitOf(anchor, body);
        }
        if (anchor && anchor.parentNode === body) {
          body.insertBefore(el, item.after ? anchor.nextSibling : anchor);
        } else {
          body.appendChild(el);
        }
      };
      ov.addedItems.forEach(function (item) {
        var cmd = cmdMap[item.cmdKey];
        if (cmd) insertInto(makeProxyButton(cmd, item.size, item.id), item);
      });
      ov.separators.forEach(function (item) {
        insertInto(makeSep(item.id), item);
      });
    }
    groups.forEach(function (group, gi) {
      var desc = (ov && ov.order[gi]) || (origStructure[pid] && origStructure[pid][gi]);
      if (desc) rebuildGroupBody(group, desc);
    });
  }

  function activateTab(tabId) {
    document.querySelectorAll('#tabs .tab').forEach(function (t) {
      t.classList.toggle('active', t.dataset.tab === tabId);
    });
    document.querySelectorAll('#ribbon .panel').forEach(function (p) {
      p.classList.toggle('active', p.dataset.panel === tabId);
    });
    document.body.classList.remove('ribbon-collapsed');
    if (window.RibbonOverflow && window.RibbonOverflow.sync) {
      setTimeout(window.RibbonOverflow.sync, 30);
    }
  }

  function applyLayoutToDOM() {
    buildCommandRegistry();
    var tabsBar = document.getElementById('tabs');
    var ribbon = document.getElementById('ribbon');
    if (!tabsBar || !ribbon) return;
    var prevActive = tabsBar.querySelector('.tab.active');
    var prevActiveId = prevActive ? prevActive.dataset.tab : null;

    tabsBar.querySelectorAll('.rb-custom-tab').forEach(function (el) { el.remove(); });
    ribbon.querySelectorAll('.rb-custom-panel').forEach(function (el) { el.remove(); });

    tabsBar.querySelectorAll('.tab:not(.ctx):not(.rb-custom-tab)').forEach(function (t) {
      var tid = t.dataset.tab;
      if (tid === 'file' || tid === 'home') return;
      t.hidden = layout.hiddenTabs.indexOf(tid) >= 0;
    });

    var anchor = tabsBar.querySelector('.tab.ctx') || tabsBar.querySelector('.tab-tools');
    layout.customTabs.forEach(function (ct) {
      var tabBtn = document.createElement('button');
      tabBtn.className = 'tab rb-custom-tab';
      tabBtn.dataset.tab = ct.id;
      tabBtn.textContent = ct.label;
      tabBtn.title = ct.label + '（自訂頁籤）';
      tabBtn.addEventListener('click', function () { activateTab(ct.id); });
      tabBtn.addEventListener('dblclick', function () {
        document.body.classList.toggle('ribbon-collapsed');
      });
      tabsBar.insertBefore(tabBtn, anchor);

      var panel = document.createElement('div');
      panel.className = 'panel rb-custom-panel';
      panel.dataset.panel = ct.id;
      ct.groups.forEach(function (grp, gi) {
        var gEl = document.createElement('div');
        gEl.className = 'group';
        var body = document.createElement('div');
        body.className = 'group-body';
        var smCol = null, smCount = 0;
        grp.items.forEach(function (it, ii) {
          if (it.type === 'sep') {
            smCol = null; smCount = 0;
            var sep = makeSep('');
            sep.dataset.ctab = ct.id; sep.dataset.cgrp = gi; sep.dataset.citem = ii;
            body.appendChild(sep);
            return;
          }
          var cmd = cmdMap[it.cmdKey];
          if (!cmd) return;
          var b = makeProxyButton(cmd, it.size, '');
          if (it.customLabel) {
            var lab = b.querySelector('.rb-label');
            if (lab) lab.textContent = it.customLabel;
          }
          b.dataset.ctab = ct.id; b.dataset.cgrp = gi; b.dataset.citem = ii;
          if (it.size === 'sm') {
            if (!smCol || smCount >= 3) {
              smCol = document.createElement('div');
              smCol.className = 'rb-col';
              body.appendChild(smCol);
              smCount = 0;
            }
            smCol.appendChild(b);
            smCount++;
          } else {
            smCol = null; smCount = 0;
            body.appendChild(b);
          }
        });
        var glabel = document.createElement('div');
        glabel.className = 'glabel';
        glabel.textContent = grp.label;
        gEl.appendChild(body);
        gEl.appendChild(glabel);
        panel.appendChild(gEl);
      });
      ribbon.appendChild(panel);
    });

    ribbon.querySelectorAll('.panel:not(.rb-custom-panel)').forEach(applyBuiltinPanel);

    /* 還原作用中頁籤（自訂頁籤重建後不跳回首頁） */
    var stillThere = prevActiveId && Array.prototype.find.call(
      tabsBar.querySelectorAll('.tab'),
      function (t) { return t.dataset.tab === prevActiveId && !t.hidden; });
    if (stillThere) activateTab(prevActiveId);
    else if (!tabsBar.querySelector('.tab.active') ||
             tabsBar.querySelector('.tab.active').hidden) activateTab('home');

    if (window.RibbonDisplay && window.RibbonDisplay.scanButtons) {
      window.RibbonDisplay.scanButtons(true);
    }
    if (window.RibbonOverflow && window.RibbonOverflow.sync) {
      setTimeout(window.RibbonOverflow.sync, 40);
    }
  }

  document.addEventListener('click', function (e) {
    var t = e.target && e.target.closest ? e.target.closest('#tabs .tab:not(.tab-file):not(.rb-custom-tab)') : null;
    if (!t) return;
    document.querySelectorAll('#tabs .rb-custom-tab').forEach(function (el) { el.classList.remove('active'); });
    document.querySelectorAll('#ribbon .rb-custom-panel').forEach(function (el) { el.classList.remove('active'); });
  });

  function commit(msg) {
    saveLayout();
    applyLayoutToDOM();
    if (msg) statusMsg(msg);
  }

  /* ---------- 5. 拖放目標與單位操作 ---------- */
  function activePanel() {
    return document.querySelector('#ribbon .panel.active');
  }
  function topUnitOf(el, body) {
    var cur = el;
    while (cur && cur.parentNode !== body) cur = cur.parentNode;
    return cur;
  }
  function findUnitElement(group, unitId) {
    var body = group.querySelector(':scope > .group-body');
    if (!body) return null;
    var found = null;
    Array.prototype.forEach.call(body.children, function (el) {
      if (found) return;
      var desc = describeChild(el);
      var id = typeof desc === 'string' ? desc : (desc && desc.t === 'split' ? desc.id : null);
      if (id === unitId) found = el;
    });
    return found;
  }
  function recordGroupOrder(panel, groupIndex) {
    var groups = panel.querySelectorAll(':scope > .group');
    var group = groups[groupIndex];
    if (!group) return;
    overrideFor(panel.dataset.panel).order[groupIndex] = describeGroup(group);
  }
  function groupIndexOf(panel, group) {
    return Array.prototype.indexOf.call(
      panel.querySelectorAll(':scope > .group'), group);
  }

  /* 計算放開位置：回傳 {panel, group, groupIndex, anchorEl, after, targetBtn}
     或 {remove:true}（拖出功能列）或 null（取消） */
  function dropTargetAt(x, y, dragKind) {
    var ribbon = document.getElementById('ribbon');
    var panel = activePanel();
    if (!ribbon || !panel) return null;
    var rr = ribbon.getBoundingClientRect();
    var inRibbon = x >= rr.left && x <= rr.right && y >= rr.top && y <= rr.bottom;
    if (!inRibbon) return dragKind === 'ribbon' ? { remove: true } : null;
    var el = document.elementFromPoint(x, y);
    var group = el && el.closest ? el.closest('#ribbon .panel.active .group') : null;
    if (!group) {
      /* 落在功能列空白處：放進最後一個群組末尾 */
      var groups = panel.querySelectorAll(':scope > .group');
      group = groups[groups.length - 1];
      if (!group) return null;
      return { panel: panel, group: group, groupIndex: groupIndexOf(panel, group),
               anchorEl: null, after: true, targetBtn: null };
    }
    var body = group.querySelector(':scope > .group-body');
    var btn = el.closest('.rb-lg, .rb-sm, .rb-custom-sep');
    if (btn && btn.classList.contains('rb-group-trigger')) btn = null;
    if (btn && group.contains(btn) && body) {
      var rect = btn.getBoundingClientRect();
      var inCol = btn.parentNode && btn.parentNode.classList &&
        btn.parentNode.classList.contains('rb-col');
      var after = inCol ? (y > rect.top + rect.height / 2)
                        : (x > rect.left + rect.width / 2);
      return { panel: panel, group: group, groupIndex: groupIndexOf(panel, group),
               anchorEl: topUnitOf(btn, body), after: after, targetBtn: btn };
    }
    return { panel: panel, group: group, groupIndex: groupIndexOf(panel, group),
             anchorEl: null, after: true, targetBtn: null };
  }

  function insertLive(el, target) {
    var body = target.group.querySelector(':scope > .group-body');
    if (!body) return;
    if (target.anchorEl && target.anchorEl.parentNode === body &&
        target.anchorEl !== el) {
      body.insertBefore(el, target.after ? target.anchorEl.nextSibling : target.anchorEl);
    } else if (target.anchorEl !== el) {
      body.appendChild(el);
    }
  }

  /* 從指令清單拖入 / 雙擊加入目前頁籤 */
  function addCommandAt(cmdKey, target) {
    var cmd = cmdMap[cmdKey];
    if (!cmd || !target || target.remove) return;
    var panel = target.panel;
    if (panel.classList.contains('rb-custom-panel')) {
      var ct = layout.customTabs.find(function (t) { return t.id === panel.dataset.panel; });
      if (!ct) return;
      if (!ct.groups.length) ct.groups.push({ id: uid('cgrp'), label: '常用工具', items: [] });
      var grp = ct.groups[Math.min(target.groupIndex, ct.groups.length - 1)];
      var item = { cmdKey: cmdKey, size: cmd.defaultSize, customLabel: '' };
      var idx = customInsertIndex(target, grp);
      grp.items.splice(idx, 0, item);
      commit('已更新自訂功能區設定');
      return;
    }
    var ov = overrideFor(panel.dataset.panel);
    var added = {
      id: uid('cadd'), groupIndex: target.groupIndex,
      beforeKey: target.targetBtn ? btnKey(target.targetBtn) : '',
      beforeUnit: target.anchorEl ? (describeChild(target.anchorEl) || '') : '',
      after: !!target.after, cmdKey: cmdKey, size: cmd.defaultSize
    };
    if (typeof added.beforeUnit !== 'string') added.beforeUnit = '';
    ov.addedItems.push(added);
    insertLive(makeProxyButton(cmd, added.size, added.id), target);
    recordGroupOrder(panel, target.groupIndex);
    commit('已更新自訂功能區設定');
  }
  function customInsertIndex(target, grp) {
    var btn = target.targetBtn;
    if (btn && btn.dataset.citem != null &&
        parseInt(btn.dataset.cgrp, 10) === target.groupIndex) {
      return parseInt(btn.dataset.citem, 10) + (target.after ? 1 : 0);
    }
    return grp.items.length;
  }

  /* 功能列按鈕拖出移除 / 拖到其他位置重排 */
  function removeRibbonElement(el) {
    var panel = el.closest('.panel');
    if (!panel) return;
    if (panel.classList.contains('rb-custom-panel')) {
      var ct = layout.customTabs.find(function (t) { return t.id === panel.dataset.panel; });
      if (!ct) return;
      var grp = ct.groups[parseInt(el.dataset.cgrp, 10)];
      if (grp) grp.items.splice(parseInt(el.dataset.citem, 10), 1);
      commit('已更新自訂功能區設定');
      return;
    }
    var ov = overrideFor(panel.dataset.panel);
    if (el.classList.contains('rb-custom-btn')) {
      ov.addedItems = ov.addedItems.filter(function (i) { return i.id !== el.dataset.addedId; });
      el.remove();
      recordGroupOrder(panel, groupIndexOf(panel, el.closest('.group') ||
        panel.querySelector(':scope > .group')));
    } else if (el.classList.contains('rb-custom-sep')) {
      ov.separators = ov.separators.filter(function (i) { return i.id !== el.dataset.sepId; });
      var g0 = el.closest('.group');
      el.remove();
      if (g0) recordGroupOrder(panel, groupIndexOf(panel, g0));
    } else {
      /* 原廠按鈕：只隱藏不刪除，重設可完整還原 */
      var key = btnKey(el);
      if (key && ov.hiddenKeys.indexOf(key) < 0) ov.hiddenKeys.push(key);
    }
    commit('已更新自訂功能區設定');
  }
  function moveRibbonElement(el, target) {
    var panel = el.closest('.panel');
    if (!panel || !target || target.remove) return;
    if (panel.classList.contains('rb-custom-panel')) {
      var ct = layout.customTabs.find(function (t) { return t.id === panel.dataset.panel; });
      if (!ct) return;
      var srcGrp = ct.groups[parseInt(el.dataset.cgrp, 10)];
      var dstGrp = ct.groups[Math.min(target.groupIndex, ct.groups.length - 1)];
      if (!srcGrp || !dstGrp) return;
      var from = parseInt(el.dataset.citem, 10);
      var idx = customInsertIndex(target, dstGrp);
      var moved = srcGrp.items.splice(from, 1)[0];
      if (srcGrp === dstGrp && idx > from) idx--;
      dstGrp.items.splice(Math.max(0, idx), 0, moved);
      commit('已更新自訂功能區設定');
      return;
    }
    var srcGroup = el.closest('.group');
    var unit = el.classList.contains('rb-custom-sep') ? el
      : (el.closest('.split') || el);
    insertLive(unit, target);
    if (unit.classList.contains('rb-custom-btn')) {
      var ov = overrideFor(panel.dataset.panel);
      var item = ov.addedItems.find(function (i) { return i.id === unit.dataset.addedId; });
      if (item) item.groupIndex = target.groupIndex;
    }
    if (unit.classList.contains('rb-custom-sep')) {
      var ov2 = overrideFor(panel.dataset.panel);
      var sepItem = ov2.separators.find(function (i) { return i.id === unit.dataset.sepId; });
      if (sepItem) sepItem.groupIndex = target.groupIndex;
    }
    if (srcGroup) recordGroupOrder(panel, groupIndexOf(panel, srcGroup));
    recordGroupOrder(panel, target.groupIndex);
    commit('已更新自訂功能區設定');
  }

  /* ---------- 6. Pointer Events 拖曳引擎（Ghost + 插入線） ---------- */
  var drag = null;
  function ensureGhost(label) {
    var g = document.createElement('div');
    g.className = 'rb-drag-ghost';
    g.textContent = label;
    document.body.appendChild(g);
    return g;
  }
  function ensureIndicator() {
    var ind = document.getElementById('rb-drop-indicator');
    if (!ind) {
      ind = document.createElement('div');
      ind.id = 'rb-drop-indicator';
      ind.className = 'rb-drop-indicator';
      document.body.appendChild(ind);
    }
    return ind;
  }
  function hideIndicator() {
    var ind = document.getElementById('rb-drop-indicator');
    if (ind) ind.hidden = true;
  }
  function startDrag(e, kind, payload) {
    if (e.button !== 0) return;
    drag = {
      kind: kind, cmdKey: payload.cmdKey || '', el: payload.el || null,
      label: payload.label || '', startX: e.clientX, startY: e.clientY,
      active: false, ghost: null, target: null
    };
    window.addEventListener('pointermove', onDragMove, true);
    window.addEventListener('pointerup', onDragUp, true);
    window.addEventListener('pointercancel', onDragCancel, true);
  }
  function endDragListeners() {
    window.removeEventListener('pointermove', onDragMove, true);
    window.removeEventListener('pointerup', onDragUp, true);
    window.removeEventListener('pointercancel', onDragCancel, true);
    hideIndicator();
    if (drag && drag.ghost) drag.ghost.remove();
    drag = null;
  }
  function onDragMove(e) {
    if (!drag) return;
    if (!drag.active) {
      if (Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < 6) return;
      drag.active = true;
      drag.ghost = ensureGhost(drag.label);
      document.body.classList.add('rb-dragging');
    }
    e.preventDefault();
    drag.ghost.style.left = (e.clientX + 14) + 'px';
    drag.ghost.style.top = (e.clientY + 14) + 'px';
    drag.target = dropTargetAt(e.clientX, e.clientY, drag.kind);
    var ind = ensureIndicator();
    if (drag.target && drag.target.remove) {
      drag.ghost.classList.add('rb-drag-remove');
      drag.ghost.textContent = '✕ 放開以移除';
      ind.hidden = true;
    } else {
      drag.ghost.classList.remove('rb-drag-remove');
      drag.ghost.textContent = drag.label;
      if (drag.target && drag.target.targetBtn) {
        var r = drag.target.targetBtn.getBoundingClientRect();
        ind.hidden = false;
        ind.style.left = ((drag.target.after ? r.right : r.left) - 1) + 'px';
        ind.style.top = r.top + 'px';
        ind.style.height = r.height + 'px';
      } else if (drag.target && drag.target.group) {
        var gr = drag.target.group.getBoundingClientRect();
        ind.hidden = false;
        ind.style.left = (gr.right - 2) + 'px';
        ind.style.top = gr.top + 'px';
        ind.style.height = gr.height + 'px';
      } else {
        ind.hidden = true;
      }
    }
  }
  function onDragUp(e) {
    if (!drag) return;
    var wasActive = drag.active;
    var kind = drag.kind, cmdKey = drag.cmdKey, el = drag.el;
    var target = wasActive ? dropTargetAt(e.clientX, e.clientY, kind) : null;
    endDragListeners();
    document.body.classList.remove('rb-dragging');
    if (!wasActive) return; /* 未拖曳：交給 click / dblclick */
    suppressClickUntil = Date.now() + 400;
    e.preventDefault();
    e.stopPropagation();
    if (!target) return;
    if (kind === 'palette') addCommandAt(cmdKey, target);
    else if (target.remove) removeRibbonElement(el);
    else moveRibbonElement(el, target);
  }
  function onDragCancel() {
    endDragListeners();
    document.body.classList.remove('rb-dragging');
  }

  /* 編輯模式：攔截功能列按鈕執行、開始拖曳、右鍵快速選單 */
  document.addEventListener('pointerdown', function (e) {
    if (!customizing || e.button !== 0) return;
    var btn = e.target.closest
      ? e.target.closest('#ribbon .panel.active .rb-lg, #ribbon .panel.active .rb-sm, #ribbon .panel.active .rb-custom-sep')
      : null;
    if (!btn || btn.classList.contains('rb-group-trigger')) return;
    e.preventDefault();
    startDrag(e, 'ribbon', {
      el: btn,
      label: btn.classList.contains('rb-custom-sep') ? '分隔線' : btnLabel(btn)
    });
  }, true);
  document.addEventListener('click', function (e) {
    if (Date.now() < suppressClickUntil) {
      e.preventDefault(); e.stopPropagation(); return;
    }
    if (!customizing) return;
    var btn = e.target.closest
      ? e.target.closest('#ribbon .panel button')
      : null;
    if (btn) { e.preventDefault(); e.stopPropagation(); }
  }, true);

  var custMenu = null;
  function closeCustMenu() {
    if (custMenu) { custMenu.remove(); custMenu = null; }
  }
  document.addEventListener('contextmenu', function (e) {
    if (!customizing) return;
    var btn = e.target.closest
      ? e.target.closest('#ribbon .panel.active .rb-lg, #ribbon .panel.active .rb-sm, #ribbon .panel.active .rb-custom-sep')
      : null;
    if (!btn || btn.classList.contains('rb-group-trigger')) return;
    e.preventDefault();
    e.stopPropagation();
    closeCustMenu();
    var isSep = btn.classList.contains('rb-custom-sep');
    var curSize = btn.classList.contains('rb-lg') ? 'lg' : 'sm';
    custMenu = document.createElement('div');
    custMenu.id = 'rb-cust-menu';
    custMenu.setAttribute('role', 'menu');
    var items = [];
    if (!isSep) {
      items.push({
        label: curSize === 'lg' ? '切換為小按鈕' : '切換為大按鈕',
        fn: function () { toggleBtnSize(btn); }
      });
      items.push({ label: '加入分隔線', fn: function () { addSepAfter(btn); } });
    }
    items.push({ label: '從功能列移除', fn: function () { removeRibbonElement(btn); } });
    items.forEach(function (it) {
      var b = document.createElement('button');
      b.type = 'button';
      b.textContent = it.label;
      b.addEventListener('click', function () { closeCustMenu(); it.fn(); });
      custMenu.appendChild(b);
    });
    document.body.appendChild(custMenu);
    var r = custMenu.getBoundingClientRect();
    custMenu.style.left = Math.max(4, Math.min(e.clientX, window.innerWidth - r.width - 4)) + 'px';
    custMenu.style.top = Math.max(4, Math.min(e.clientY, window.innerHeight - r.height - 4)) + 'px';
  }, true);
  document.addEventListener('pointerdown', function (e) {
    if (custMenu && !custMenu.contains(e.target)) closeCustMenu();
  }, true);
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') closeCustMenu();
  });

  function toggleBtnSize(btn) {
    var panel = btn.closest('.panel');
    var next = btn.classList.contains('rb-lg') ? 'sm' : 'lg';
    if (panel.classList.contains('rb-custom-panel')) {
      var ct = layout.customTabs.find(function (t) { return t.id === panel.dataset.panel; });
      var grp = ct && ct.groups[parseInt(btn.dataset.cgrp, 10)];
      var item = grp && grp.items[parseInt(btn.dataset.citem, 10)];
      if (item) item.size = next;
    } else if (btn.classList.contains('rb-custom-btn')) {
      var ov = overrideFor(panel.dataset.panel);
      var added = ov.addedItems.find(function (i) { return i.id === btn.dataset.addedId; });
      if (added) added.size = next;
    } else {
      var ov2 = overrideFor(panel.dataset.panel);
      var key = btnKey(btn);
      if (next === (btn.dataset.rbOrigSize || 'lg')) delete ov2.sizes[key];
      else ov2.sizes[key] = next;
    }
    commit('已更新自訂功能區設定');
  }
  function addSepAfter(btn) {
    var panel = btn.closest('.panel');
    var group = btn.closest('.group');
    if (panel.classList.contains('rb-custom-panel')) {
      var ct = layout.customTabs.find(function (t) { return t.id === panel.dataset.panel; });
      var grp = ct && ct.groups[parseInt(btn.dataset.cgrp, 10)];
      if (grp) grp.items.splice(parseInt(btn.dataset.citem, 10) + 1, 0, { type: 'sep' });
      commit('已更新自訂功能區設定');
      return;
    }
    var body = group.querySelector(':scope > .group-body');
    var ov = overrideFor(panel.dataset.panel);
    var item = {
      id: uid('csep'), groupIndex: groupIndexOf(panel, group),
      beforeKey: btnKey(btn),
      beforeUnit: (function () {
        var d = describeChild(topUnitOf(btn, body));
        return typeof d === 'string' ? d : (d && d.t === 'split' ? d.id : '');
      })(),
      after: true, cmdKey: '', size: 'lg'
    };
    ov.separators.push(item);
    var sep = makeSep(item.id);
    var unit = topUnitOf(btn, body);
    body.insertBefore(sep, unit.nextSibling);
    recordGroupOrder(panel, item.groupIndex);
    commit('已更新自訂功能區設定');
  }

  /* ---------- 7. 非阻斷浮動視窗 ---------- */
  function closeCustomize() {
    var dlg = document.getElementById('rb-cust-dlg');
    if (dlg) dlg.remove();
    customizing = false;
    document.body.classList.remove('ribbon-customizing', 'rb-dragging');
    closeCustMenu();
    hideIndicator();
  }

  function openCustomizeDialog() {
    buildCommandRegistry();
    closeCustomize();
    customizing = true;
    paletteTab = 'commands';
    document.body.classList.add('ribbon-customizing');
    if (window.RibbonOverflow && window.RibbonOverflow.closeFlyout) {
      window.RibbonOverflow.closeFlyout();
    }
    var dlg = document.createElement('div');
    dlg.id = 'rb-cust-dlg';
    dlg.setAttribute('role', 'dialog');
    dlg.setAttribute('aria-label', '自訂功能區');
    dlg.innerHTML =
      '<div class="rbc-head"><span>自訂功能區</span>' +
        '<button type="button" class="rbc-btn" id="rbc-close" aria-label="完成">✕</button></div>' +
      '<div class="rbc-pal-tabs">' +
        '<button type="button" class="rbc-pal-tab active" data-pal="commands">指令清單</button>' +
        '<button type="button" class="rbc-pal-tab" data-pal="manage">頁籤與備份</button>' +
      '</div>' +
      '<div class="rbc-page" id="rbc-page-commands">' +
        '<input id="rbc-search" type="text" placeholder="搜尋指令（例如：螢光筆、裁切）…">' +
        '<select id="rbc-cat"><option value="">全部分類</option></select>' +
        '<div class="rbc-cmd-list" id="rbc-cmd-list"></div>' +
        '<div class="rbc-hint">直接將指令拖曳到上方功能列插入；將上方功能列的按鈕拖出功能列放開即可移除</div>' +
      '</div>' +
      '<div class="rbc-page" id="rbc-page-manage" hidden>' +
        '<div class="rbc-manage-scroll">' +
          '<div class="rbc-new-tab">' +
            '<input id="rbc-new-tab-name" type="text" placeholder="新頁籤名稱" maxlength="30">' +
            '<button type="button" class="rbc-btn" id="rbc-add-tab">＋ 新增頁籤</button>' +
          '</div>' +
          '<div id="rbc-custom-tabs"></div>' +
          '<div class="rbc-sec-title">內建頁籤顯示開關</div>' +
          '<div class="rbc-builtin-box" id="rbc-builtin"></div>' +
        '</div>' +
        '<div class="rbc-foot">' +
          '<button type="button" class="rbc-btn" id="rbc-export">匯出 JSON</button>' +
          '<button type="button" class="rbc-btn" id="rbc-import">匯入 JSON</button>' +
          '<button type="button" class="rbc-btn" id="rbc-reset">全部重設</button>' +
          '<button type="button" class="rbc-btn primary" id="rbc-done">完成</button>' +
        '</div>' +
      '</div>';
    document.body.appendChild(dlg);

    var catSel = dlg.querySelector('#rbc-cat');
    var seenCats = {};
    commands.forEach(function (c) {
      if (!seenCats[c.tabName]) {
        seenCats[c.tabName] = true;
        var opt = document.createElement('option');
        opt.value = c.tabName;
        opt.textContent = c.tabName;
        catSel.appendChild(opt);
      }
    });

    function renderCommands() {
      var q = dlg.querySelector('#rbc-search').value.trim().toLowerCase();
      var cat = catSel.value;
      var list = dlg.querySelector('#rbc-cmd-list');
      list.innerHTML = '';
      commands.filter(function (c) {
        if (cat && c.tabName !== cat) return false;
        if (q && c.label.toLowerCase().indexOf(q) < 0 &&
            c.tabName.toLowerCase().indexOf(q) < 0) return false;
        return true;
      }).forEach(function (c) {
        var el = document.createElement('div');
        el.className = 'rbc-cmd';
        el.dataset.cmdKey = c.key;
        el.innerHTML =
          (c.iconHref ? '<svg><use href="' + esc(c.iconHref) + '"/></svg>' : '') +
          '<span>' + esc(c.label) + '</span><small>' + esc(c.tabName) + '</small>';
        el.addEventListener('pointerdown', function (e) {
          startDrag(e, 'palette', { cmdKey: c.key, label: c.label });
        });
        el.addEventListener('dblclick', function () {
          var panel = activePanel();
          if (!panel) return;
          var groups = panel.querySelectorAll(':scope > .group');
          if (!groups.length) return;
          addCommandAt(c.key, {
            panel: panel, group: groups[0], groupIndex: 0,
            anchorEl: null, after: true, targetBtn: null
          });
        });
        list.appendChild(el);
      });
    }

    function renderManage() {
      var wrap = dlg.querySelector('#rbc-custom-tabs');
      wrap.innerHTML = '';
      if (!layout.customTabs.length) {
        wrap.innerHTML = '<div class="rbc-hint">尚未建立自訂頁籤。點擊上方「＋ 新增頁籤」或直接雙擊左側任一指令即可開始。</div>';
      }
      layout.customTabs.forEach(function (ct) {
        var card = document.createElement('div');
        card.className = 'rbc-tab-card';
        card.innerHTML =
          '<div class="rbc-tab-row">' +
            '<input type="text" class="rbc-name-input" maxlength="30" value="' + esc(ct.label) + '" aria-label="頁籤名稱">' +
            '<button type="button" class="rbc-mini" data-m="ren">改名</button>' +
            '<button type="button" class="rbc-mini" data-m="addgrp">＋ 新增群組</button>' +
            '<button type="button" class="rbc-mini" data-m="del">刪除此頁籤</button>' +
          '</div><div class="rbc-grp-rows"></div>';
        card.querySelector('[data-m="ren"]').addEventListener('click', function () {
          var n = card.querySelector('.rbc-name-input').value.trim();
          if (n) { ct.label = n.slice(0, 30); commit('已更新自訂功能區設定'); renderManage(); }
        });
        card.querySelector('[data-m="addgrp"]').addEventListener('click', function () {
          ct.groups.push({ id: uid('cgrp'), label: '群組 ' + (ct.groups.length + 1), items: [] });
          commit('已更新自訂功能區設定'); renderManage();
        });
        card.querySelector('[data-m="del"]').addEventListener('click', function () {
          layout.customTabs = layout.customTabs.filter(function (x) { return x.id !== ct.id; });
          commit('已更新自訂功能區設定'); renderManage();
        });
        var rows = card.querySelector('.rbc-grp-rows');
        ct.groups.forEach(function (grp, gi) {
          var row = document.createElement('div');
          row.className = 'rbc-tab-row';
          row.innerHTML =
            '<input type="text" class="rbc-name-input" maxlength="30" value="' + esc(grp.label) + '" aria-label="群組名稱">' +
            '<button type="button" class="rbc-mini" data-g="ren">改名</button>' +
            '<button type="button" class="rbc-mini" data-g="del">刪除群組</button>';
          row.querySelector('[data-g="ren"]').addEventListener('click', function () {
            var n = row.querySelector('.rbc-name-input').value.trim();
            if (n) { grp.label = n.slice(0, 30); commit('已更新自訂功能區設定'); renderManage(); }
          });
          row.querySelector('[data-g="del"]').addEventListener('click', function () {
            ct.groups.splice(gi, 1);
            commit('已更新自訂功能區設定'); renderManage();
          });
          rows.appendChild(row);
        });
        wrap.appendChild(card);
      });

      var builtinBox = dlg.querySelector('#rbc-builtin');
      builtinBox.innerHTML = '';
      document.querySelectorAll('#tabs .tab:not(.ctx):not(.rb-custom-tab)').forEach(function (t) {
        var tid = t.dataset.tab;
        var locked = (tid === 'file' || tid === 'home');
        var lab = document.createElement('label');
        var checked = locked || layout.hiddenTabs.indexOf(tid) < 0;
        lab.innerHTML = '<input type="checkbox"' + (checked ? ' checked' : '') +
          (locked ? ' disabled' : '') + '> ' + esc(t.textContent.trim());
        lab.querySelector('input').addEventListener('change', function (e) {
          if (e.target.checked) {
            layout.hiddenTabs = layout.hiddenTabs.filter(function (x) { return x !== tid; });
          } else if (layout.hiddenTabs.indexOf(tid) < 0) {
            layout.hiddenTabs.push(tid);
          }
          commit('已更新自訂功能區設定');
        });
        builtinBox.appendChild(lab);
      });
    }

    dlg.querySelectorAll('.rbc-pal-tab').forEach(function (tab) {
      tab.addEventListener('click', function () {
        paletteTab = tab.dataset.pal;
        dlg.querySelectorAll('.rbc-pal-tab').forEach(function (x) {
          x.classList.toggle('active', x === tab);
        });
        dlg.querySelector('#rbc-page-commands').hidden = paletteTab !== 'commands';
        dlg.querySelector('#rbc-page-manage').hidden = paletteTab !== 'manage';
        if (paletteTab === 'manage') renderManage();
      });
    });
    dlg.querySelector('#rbc-search').addEventListener('input', renderCommands);
    catSel.addEventListener('change', renderCommands);
    dlg.querySelector('#rbc-close').addEventListener('click', closeCustomize);
    dlg.querySelector('#rbc-done').addEventListener('click', closeCustomize);
    dlg.querySelector('#rbc-add-tab').addEventListener('click', function () {
      var inp = dlg.querySelector('#rbc-new-tab-name');
      var name = inp.value.trim() || '我的常用';
      var ct = {
        id: uid('ctab'), label: name.slice(0, 30),
        groups: [{ id: uid('cgrp'), label: '常用工具', items: [] }]
      };
      layout.customTabs.push(ct);
      inp.value = '';
      commit('已更新自訂功能區設定');
      renderManage();
      activateTab(ct.id);
    });
    var resetArmed = false;
    dlg.querySelector('#rbc-reset').addEventListener('click', function (e) {
      if (!resetArmed) {
        resetArmed = true;
        e.target.textContent = '確定重設？再按一次';
        setTimeout(function () {
          resetArmed = false;
          var b = dlg.querySelector('#rbc-reset');
          if (b) b.textContent = '全部重設';
        }, 4000);
        return;
      }
      layout = emptyLayout();
      commit('已更新自訂功能區設定');
      renderManage();
    });
    dlg.querySelector('#rbc-export').addEventListener('click', function () {
      var blob = new Blob([JSON.stringify(layout, null, 2)], { type: 'application/json' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'ribbon-custom-layout.json';
      a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
    });
    dlg.querySelector('#rbc-import').addEventListener('click', function () {
      var inp = document.createElement('input');
      inp.type = 'file'; inp.accept = '.json,application/json';
      inp.addEventListener('change', function () {
        var f = inp.files && inp.files[0];
        if (!f) return;
        var reader = new FileReader();
        reader.onload = function () {
          try {
            layout = sanitizeLayout(JSON.parse(reader.result));
            commit('已匯入自訂功能區設定');
            renderManage();
          } catch (err) { statusMsg('JSON 格式錯誤，無法匯入。'); }
        };
        reader.readAsText(f);
      });
      inp.click();
    });

    /* 標題列拖曳移動浮動視窗 */
    var head = dlg.querySelector('.rbc-head');
    head.addEventListener('pointerdown', function (e) {
      if (e.button !== 0 || e.target.closest('button')) return;
      var r = dlg.getBoundingClientRect();
      var dx = e.clientX - r.left, dy = e.clientY - r.top;
      dlg.style.left = r.left + 'px';
      dlg.style.top = r.top + 'px';
      dlg.style.right = 'auto';
      dlg.style.bottom = 'auto';
      function move(ev) {
        dlg.style.left = Math.max(0, Math.min(ev.clientX - dx,
          window.innerWidth - 80)) + 'px';
        dlg.style.top = Math.max(0, Math.min(ev.clientY - dy,
          window.innerHeight - 40)) + 'px';
      }
      function up() {
        window.removeEventListener('pointermove', move, true);
        window.removeEventListener('pointerup', up, true);
      }
      window.addEventListener('pointermove', move, true);
      window.addEventListener('pointerup', up, true);
    });

    renderCommands();
    statusMsg('自訂功能區編輯模式：拖曳按鈕增刪，點上方頁籤切換，右鍵按鈕可調整');
  }

  /* ---------- 8. 右鍵選單入口 ---------- */
  function hookContextMenu() {
    var menu = document.getElementById('ribbon-ctx-menu');
    if (!menu || menu.querySelector('[data-rcm-kind="customize-ribbon"]')) return;
    var sep = document.createElement('div');
    sep.className = 'rcm-sep';
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.dataset.rcmKind = 'customize-ribbon';
    btn.innerHTML = '<span class="rcm-check"></span>自訂功能區（新增頁籤／拖放按鈕）…';
    btn.addEventListener('click', function () {
      if (window.RibbonDisplay && window.RibbonDisplay.hideMenu) window.RibbonDisplay.hideMenu();
      openCustomizeDialog();
    });
    menu.appendChild(sep);
    menu.appendChild(btn);
  }
  document.addEventListener('contextmenu', function (e) {
    if (customizing) return; /* 編輯模式右鍵由快速選單處理 */
    if (e.target && e.target.closest && e.target.closest('#ribbon .panel, #ribbon #tabs')) {
      setTimeout(hookContextMenu, 0);
    }
  });
  try {
    var menuObs = new MutationObserver(function () {
      var menu = document.getElementById('ribbon-ctx-menu');
      if (menu && !menu.hidden) hookContextMenu();
    });
    menuObs.observe(document.body, { childList: true, subtree: true });
  } catch (e) { /* 右鍵補入口仍可用 */ }

  /* ---------- 9. 啟動初始化 ---------- */
  buildCommandRegistry();
  var tries = 0;
  var initTimer = setInterval(function () {
    tries++;
    if (loadLayout() || tries > 60) {
      clearInterval(initTimer);
      applyLayoutToDOM();
    }
  }, 150);

  window.RibbonCustomize = {
    open: openCustomizeDialog,
    close: closeCustomize,
    apply: applyLayoutToDOM,
    isCustomizing: function () { return customizing; },
    getLayout: function () { return JSON.parse(JSON.stringify(layout)); }
  };
})();
