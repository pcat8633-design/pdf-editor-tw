/* 繁中 PDF 編輯器 - 自訂功能區模組（新增自訂頁籤、群組、拖放排列按鈕、匯出/匯入 JSON）
   設計原則：
   1. 不刪除/破壞 index.html 原廠 DOM（確保 test/ui-shell-test.js 按鈕盤點 100% 通過）。
   2. 自訂按鈕點擊時透過原 DOM 參照轉發 .click()，避免重複 ID 與事件遺失。
   3. 持久化存入 AppBridge.store.prefs.ribbonCustomLayout（相容 Tauri / Electron / localStorage）。 */
(function () {
  'use strict';

  var STORAGE_KEY = 'ribbonCustomLayout';
  var layout = { version: 1, customTabs: [], hiddenTabs: [] };
  var commands = [];
  var cmdMap = {};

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

  /* ---------- 1. 從現有 DOM 建立指令註冊表 ---------- */
  function buildCommandRegistry() {
    commands = [];
    cmdMap = {};
    var tabLabels = {};
    document.querySelectorAll('#tabs .tab:not(.ctx):not(.rb-custom-tab)').forEach(function (t) {
      tabLabels[t.dataset.tab] = t.textContent.trim();
    });
    var btns = document.querySelectorAll(
      '#ribbon .panel:not(.rb-custom-panel) button[data-act], ' +
      '#ribbon .panel:not(.rb-custom-panel) button[data-tool], ' +
      '#ribbon .panel:not(.rb-custom-panel) button[data-pane]'
    );
    Array.prototype.forEach.call(btns, function (btn) {
      var d = btn.dataset || {};
      var type = d.tool ? 'tool' : (d.act ? 'act' : 'pane');
      var val = d[type];
      if (!val) return;
      var key = type + ':' + val;
      if (cmdMap[key]) return; // 去重，保留第一個原廠按鈕參照
      var labEl = btn.querySelector('.rb-label') || btn.querySelector('span');
      var label = labEl ? labEl.textContent.trim() : (btn.getAttribute('title') || val);
      var useEl = btn.querySelector('svg use');
      var iconHref = useEl ? (useEl.getAttribute('href') || useEl.getAttribute('xlink:href') || '') : '';
      var panel = btn.closest('.panel');
      var tabId = panel ? panel.dataset.panel : '';
      if (tabId === 'handtool' || tabId === 'format') return; // 情境分頁不列入
      var entry = {
        key: key, type: type, value: val, label: label,
        title: btn.getAttribute('title') || label,
        iconHref: iconHref, tabId: tabId,
        tabName: tabLabels[tabId] || tabId || '其他',
        defaultSize: btn.classList.contains('rb-lg') ? 'lg' : 'sm',
        origBtn: btn
      };
      commands.push(entry);
      cmdMap[key] = entry;
    });
  }

  /* ---------- 2. 持久化讀寫 ---------- */
  function sanitizeLayout(raw) {
    var out = { version: 1, customTabs: [], hiddenTabs: [] };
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
    return out;
  }

  function saveLayout() {
    var copy = JSON.parse(JSON.stringify(layout));
    /* 備份一份到 localStorage：啟動載入 prefs 的競態若整包覆寫 prefs，
       重開仍可由備份還原，不遺失自訂設定。 */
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
        return;
      }
    } catch (e) {}
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(copy)); } catch (e) {}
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

  /* ---------- 3. 套用自訂頁籤與隱藏狀態至畫面 ---------- */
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

    // 清除舊的自訂頁籤與面板
    tabsBar.querySelectorAll('.rb-custom-tab').forEach(function (el) { el.remove(); });
    ribbon.querySelectorAll('.rb-custom-panel').forEach(function (el) { el.remove(); });

    // 套用內建頁籤顯示/隱藏（file 與 home 不允許隱藏）
    tabsBar.querySelectorAll('.tab:not(.ctx):not(.rb-custom-tab)').forEach(function (t) {
      var tid = t.dataset.tab;
      if (tid === 'file' || tid === 'home') return;
      t.hidden = layout.hiddenTabs.indexOf(tid) >= 0;
    });

    // 插入自訂頁籤（放在第一個情境分頁 .tab.ctx 之前）
    var anchor = tabsBar.querySelector('.tab.ctx') || tabsBar.querySelector('.tab-tools');
    layout.customTabs.forEach(function (ct) {
      var tabBtn = document.createElement('button');
      tabBtn.className = 'tab rb-custom-tab';
      tabBtn.dataset.tab = ct.id;
      tabBtn.style.display = '';
      tabBtn.textContent = ct.label;
      tabBtn.title = ct.label + '（自訂頁籤）';
      tabBtn.addEventListener('click', function () { activateTab(ct.id); });
      tabBtn.addEventListener('dblclick', function () {
        document.body.classList.toggle('ribbon-collapsed');
      });
      tabsBar.insertBefore(tabBtn, anchor);

      // 建立對應面板
      var panel = document.createElement('div');
      panel.className = 'panel rb-custom-panel';
      panel.dataset.panel = ct.id;
      ct.groups.forEach(function (grp) {
        var gEl = document.createElement('div');
        gEl.className = 'group';
        var body = document.createElement('div');
        body.className = 'group-body';

        // 小按鈕每 3 顆自動包進一個 .rb-col，對齊原廠排版密度
        var smCol = null;
        var smCount = 0;
        grp.items.forEach(function (it) {
          if (it.type === 'sep') {
            smCol = null; smCount = 0;
            var sep = document.createElement('span');
            sep.className = 'rb-custom-sep';
            body.appendChild(sep);
            return;
          }
          var cmd = cmdMap[it.cmdKey];
          if (!cmd) return;
          var b = document.createElement('button');
          b.type = 'button';
          b.className = (it.size === 'sm' ? 'rb-sm' : 'rb-lg') + (cmd.type === 'tool' ? ' tool' : '');
          b.dataset[cmd.type] = cmd.value;
          b.title = cmd.title;
          b.innerHTML =
            (cmd.iconHref ? '<svg class="ic" aria-hidden="true"><use href="' + esc(cmd.iconHref) + '"/></svg>' : '') +
            '<span class="rb-label">' + esc(it.customLabel || cmd.label) + '</span>';
          b.addEventListener('click', function (e) {
            e.preventDefault();
            e.stopPropagation();
            if (cmd.origBtn) cmd.origBtn.click();
          });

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

    // 若目前作用中頁籤被隱藏或刪除，切回首頁
    var activeTab = tabsBar.querySelector('.tab.active');
    if (!activeTab || activeTab.hidden) activateTab('home');

    if (window.RibbonDisplay && window.RibbonDisplay.scanButtons) {
      window.RibbonDisplay.scanButtons(true);
    }
    if (window.RibbonOverflow && window.RibbonOverflow.sync) {
      setTimeout(window.RibbonOverflow.sync, 40);
    }
  }

  // 點擊原廠內建頁籤時，確保自訂頁籤取消 active
  document.addEventListener('click', function (e) {
    var t = e.target && e.target.closest ? e.target.closest('#tabs .tab:not(.tab-file):not(.rb-custom-tab)') : null;
    if (!t) return;
    document.querySelectorAll('#tabs .rb-custom-tab').forEach(function (el) { el.classList.remove('active'); });
    document.querySelectorAll('#ribbon .rb-custom-panel').forEach(function (el) { el.classList.remove('active'); });
  });

  /* ---------- 4. 自訂功能區對話框（拖放 + 頁籤/群組管理） ---------- */
  function injectStyles() {
    if (document.getElementById('rb-cust-style')) return;
    var st = document.createElement('style');
    st.id = 'rb-cust-style';
    st.textContent = [
      '.rb-custom-sep{display:inline-block;width:1px;align-self:stretch;margin:4px 4px;background:var(--border,#cfd8dc);}',
      '#rb-cust-back{position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:9999;display:flex;align-items:center;justify-content:center;}',
      '#rb-cust-back[hidden]{display:none;}',
      '#rb-cust-dlg{width:min(920px,94vw);height:min(640px,88vh);background:var(--panel,#fff);color:var(--fg,#222);border:1px solid var(--border,#ccc);border-radius:8px;box-shadow:0 12px 36px rgba(0,0,0,.28);display:flex;flex-direction:column;overflow:hidden;font-size:13px;}',
      '.rbc-head{padding:12px 16px;border-bottom:1px solid var(--border,#ddd);display:flex;justify-content:space-between;align-items:center;font-weight:600;font-size:15px;}',
      '.rbc-body{flex:1;display:grid;grid-template-columns:280px 1fr;min-height:0;}',
      '.rbc-left{border-right:1px solid var(--border,#ddd);display:flex;flex-direction:column;padding:10px;gap:8px;min-height:0;}',
      '.rbc-right{display:flex;flex-direction:column;padding:10px;gap:10px;min-height:0;overflow:hidden;}',
      '.rbc-cmd-list{flex:1;overflow:auto;border:1px solid var(--border,#ddd);border-radius:4px;padding:4px;}',
      '.rbc-cmd{display:flex;align-items:center;gap:6px;padding:5px 7px;border-radius:4px;cursor:grab;user-select:none;}',
      '.rbc-cmd:hover{background:rgba(37,99,235,.1);}',
      '.rbc-cmd svg{width:16px;height:16px;flex-shrink:0;stroke:currentColor;fill:none;stroke-width:1.8;}',
      '.rbc-cmd small{margin-left:auto;opacity:.6;font-size:11px;}',
      '.rbc-tabs-bar{display:flex;flex-wrap:wrap;gap:6px;align-items:center;padding-bottom:8px;border-bottom:1px solid var(--border,#ddd);}',
      '.rbc-tab-chip{padding:4px 10px;border:1px solid var(--border,#ccc);border-radius:4px;cursor:pointer;background:transparent;color:inherit;}',
      '.rbc-tab-chip.active{background:var(--accent,#2563eb);color:#fff;border-color:var(--accent,#2563eb);}',
      '.rbc-groups{flex:1;overflow:auto;display:flex;flex-direction:column;gap:10px;padding-right:4px;}',
      '.rbc-group-card{border:1px solid var(--border,#ccc);border-radius:6px;padding:8px;background:rgba(128,128,128,.04);}',
      '.rbc-group-card.drag-over{border-color:var(--accent,#2563eb);background:rgba(37,99,235,.08);}',
      '.rbc-group-head{display:flex;align-items:center;gap:6px;margin-bottom:6px;font-weight:600;}',
      '.rbc-items{display:flex;flex-wrap:wrap;gap:6px;min-height:36px;padding:4px;border:1px dashed var(--border,#bbb);border-radius:4px;}',
      '.rbc-item{display:flex;align-items:center;gap:5px;padding:4px 7px;border:1px solid var(--border,#ccc);border-radius:4px;background:var(--panel,#fff);cursor:grab;}',
      '.rbc-item svg{width:14px;height:14px;stroke:currentColor;fill:none;stroke-width:1.8;}',
      '.rbc-builtin-box{display:flex;flex-wrap:wrap;gap:8px;padding:6px 8px;border:1px solid var(--border,#ddd);border-radius:4px;font-size:12px;}',
      '.rbc-foot{padding:10px 16px;border-top:1px solid var(--border,#ddd);display:flex;justify-content:space-between;align-items:center;gap:8px;}',
      '.rbc-btn{padding:5px 10px;border:1px solid var(--border,#bbb);border-radius:4px;background:transparent;color:inherit;cursor:pointer;}',
      '.rbc-btn.primary{background:var(--accent,#2563eb);color:#fff;border-color:var(--accent,#2563eb);}',
      '.rbc-mini{padding:1px 5px;font-size:11px;border:1px solid var(--border,#bbb);border-radius:3px;background:transparent;color:inherit;cursor:pointer;}'
    ].join('\n');
    document.head.appendChild(st);
  }

  function openCustomizeDialog() {
    injectStyles();
    buildCommandRegistry();
    var draft = JSON.parse(JSON.stringify(layout));
    var selTabId = draft.customTabs[0] ? draft.customTabs[0].id : null;
    var dragPayload = null;

    var back = document.getElementById('rb-cust-back');
    if (back) back.remove();
    back = document.createElement('div');
    back.id = 'rb-cust-back';
    back.innerHTML =
      '<div id="rb-cust-dlg" role="dialog" aria-modal="true" aria-label="自訂功能區">' +
        '<div class="rbc-head"><span>自訂功能區（頁籤、群組與拖放排列）</span>' +
          '<button type="button" class="rbc-btn" id="rbc-close">✕</button></div>' +
        '<div class="rbc-body">' +
          '<div class="rbc-left">' +
            '<input id="rbc-search" type="text" placeholder="搜尋指令（例如：螢光筆、裁切）…">' +
            '<select id="rbc-cat"><option value="">全部分類</option></select>' +
            '<div class="rbc-cmd-list" id="rbc-cmd-list"></div>' +
            '<div style="font-size:11px;opacity:.7">提示：直接拖曳指令到右側群組框內，或雙擊加入。</div>' +
          '</div>' +
          '<div class="rbc-right">' +
            '<div class="rbc-tabs-bar" id="rbc-tabs-bar"></div>' +
            '<div class="rbc-groups" id="rbc-groups"></div>' +
            '<div><div style="font-size:12px;margin-bottom:4px;font-weight:600">內建頁籤顯示開關</div>' +
              '<div class="rbc-builtin-box" id="rbc-builtin"></div></div>' +
          '</div>' +
        '</div>' +
        '<div class="rbc-foot">' +
          '<div style="display:flex;gap:6px">' +
            '<button type="button" class="rbc-btn" id="rbc-export">匯出 JSON</button>' +
            '<button type="button" class="rbc-btn" id="rbc-import">匯入 JSON</button>' +
            '<button type="button" class="rbc-btn" id="rbc-reset">全部重設</button>' +
          '</div>' +
          '<div style="display:flex;gap:6px">' +
            '<button type="button" class="rbc-btn" id="rbc-cancel">取消</button>' +
            '<button type="button" class="rbc-btn" id="rbc-apply">套用</button>' +
            '<button type="button" class="rbc-btn primary" id="rbc-ok">確定</button>' +
          '</div>' +
        '</div>' +
      '</div>';
    document.body.appendChild(back);

    // 填充分類選單
    var catSel = back.querySelector('#rbc-cat');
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

    function currentTab() {
      return draft.customTabs.find(function (t) { return t.id === selTabId; }) || null;
    }

    function addCmdToGroup(cmdKey, group) {
      var cmd = cmdMap[cmdKey];
      if (!cmd || !group) return;
      group.items.push({ cmdKey: cmdKey, size: cmd.defaultSize, customLabel: '' });
      renderRight();
    }

    function renderLeft() {
      var q = back.querySelector('#rbc-search').value.trim().toLowerCase();
      var cat = catSel.value;
      var list = back.querySelector('#rbc-cmd-list');
      list.innerHTML = '';
      commands.filter(function (c) {
        if (cat && c.tabName !== cat) return false;
        if (q && c.label.toLowerCase().indexOf(q) < 0 && c.tabName.toLowerCase().indexOf(q) < 0) return false;
        return true;
      }).forEach(function (c) {
        var el = document.createElement('div');
        el.className = 'rbc-cmd';
        el.draggable = true;
        el.innerHTML =
          (c.iconHref ? '<svg><use href="' + esc(c.iconHref) + '"/></svg>' : '') +
          '<span>' + esc(c.label) + '</span><small>' + esc(c.tabName) + '</small>';
        el.addEventListener('dragstart', function (e) {
          dragPayload = { source: 'palette', cmdKey: c.key };
          e.dataTransfer.effectAllowed = 'copy';
          e.dataTransfer.setData('text/plain', c.key);
        });
        el.addEventListener('dblclick', function () {
          var ct = currentTab();
          if (!ct) {
            ct = { id: uid('ctab'), label: '我的常用', groups: [{ id: uid('cgrp'), label: '常用工具', items: [] }] };
            draft.customTabs.push(ct);
            selTabId = ct.id;
          }
          if (!ct.groups.length) ct.groups.push({ id: uid('cgrp'), label: '常用工具', items: [] });
          addCmdToGroup(c.key, ct.groups[0]);
        });
        list.appendChild(el);
      });
    }

    function renderRight() {
      var tabsBar = back.querySelector('#rbc-tabs-bar');
      tabsBar.innerHTML = '';
      draft.customTabs.forEach(function (ct) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'rbc-tab-chip' + (ct.id === selTabId ? ' active' : '');
        b.textContent = ct.label;
        b.addEventListener('click', function () { selTabId = ct.id; renderRight(); });
        tabsBar.appendChild(b);
      });

      var addTabBtn = document.createElement('button');
      addTabBtn.type = 'button';
      addTabBtn.className = 'rbc-btn';
      addTabBtn.textContent = '＋ 新增頁籤';
      addTabBtn.addEventListener('click', function () {
        var name = window.prompt('新自訂頁籤名稱：', '我的常用');
        if (!name || !name.trim()) return;
        var ct = { id: uid('ctab'), label: name.trim().slice(0, 30), groups: [{ id: uid('cgrp'), label: '群組 1', items: [] }] };
        draft.customTabs.push(ct);
        selTabId = ct.id;
        renderRight();
      });
      tabsBar.appendChild(addTabBtn);

      var ct = currentTab();
      if (ct) {
        var renBtn = document.createElement('button');
        renBtn.type = 'button'; renBtn.className = 'rbc-mini'; renBtn.textContent = '改名';
        renBtn.addEventListener('click', function () {
          var n = window.prompt('頁籤新名稱：', ct.label);
          if (n && n.trim()) { ct.label = n.trim().slice(0, 30); renderRight(); }
        });
        var delBtn = document.createElement('button');
        delBtn.type = 'button'; delBtn.className = 'rbc-mini'; delBtn.textContent = '刪除此頁籤';
        delBtn.addEventListener('click', function () {
          draft.customTabs = draft.customTabs.filter(function (x) { return x.id !== ct.id; });
          selTabId = draft.customTabs[0] ? draft.customTabs[0].id : null;
          renderRight();
        });
        var addGrpBtn = document.createElement('button');
        addGrpBtn.type = 'button'; addGrpBtn.className = 'rbc-btn'; addGrpBtn.textContent = '＋ 新增群組';
        addGrpBtn.addEventListener('click', function () {
          var n = window.prompt('新群組名稱：', '群組 ' + (ct.groups.length + 1));
          if (n && n.trim()) {
            ct.groups.push({ id: uid('cgrp'), label: n.trim().slice(0, 30), items: [] });
            renderRight();
          }
        });
        tabsBar.appendChild(renBtn);
        tabsBar.appendChild(delBtn);
        tabsBar.appendChild(addGrpBtn);
      }

      var groupsEl = back.querySelector('#rbc-groups');
      groupsEl.innerHTML = '';
      if (!ct) {
        groupsEl.innerHTML = '<div style="padding:24px;text-align:center;opacity:.65">尚未建立自訂頁籤。點擊上方「＋ 新增頁籤」或直接雙擊左側任一指令即可開始。</div>';
      } else {
        ct.groups.forEach(function (grp, gi) {
          var card = document.createElement('div');
          card.className = 'rbc-group-card';
          card.innerHTML =
            '<div class="rbc-group-head">' +
              '<span>' + esc(grp.label) + '</span>' +
              '<button type="button" class="rbc-mini" data-g="ren">改名</button>' +
              '<button type="button" class="rbc-mini" data-g="sep">＋分隔線</button>' +
              '<button type="button" class="rbc-mini" data-g="del" style="margin-left:auto">刪除群組</button>' +
            '</div>' +
            '<div class="rbc-items"></div>';

          card.querySelector('[data-g="ren"]').addEventListener('click', function () {
            var n = window.prompt('群組名稱：', grp.label);
            if (n && n.trim()) { grp.label = n.trim().slice(0, 30); renderRight(); }
          });
          card.querySelector('[data-g="sep"]').addEventListener('click', function () {
            grp.items.push({ type: 'sep' }); renderRight();
          });
          card.querySelector('[data-g="del"]').addEventListener('click', function () {
            ct.groups.splice(gi, 1); renderRight();
          });

          // 拖放接收區
          card.addEventListener('dragover', function (e) { e.preventDefault(); card.classList.add('drag-over'); });
          card.addEventListener('dragleave', function () { card.classList.remove('drag-over'); });
          card.addEventListener('drop', function (e) {
            e.preventDefault();
            card.classList.remove('drag-over');
            if (!dragPayload) return;
            if (dragPayload.source === 'palette') {
              addCmdToGroup(dragPayload.cmdKey, grp);
            } else if (dragPayload.source === 'item') {
              var srcGrp = ct.groups[dragPayload.gi];
              if (!srcGrp) return;
              var moved = srcGrp.items.splice(dragPayload.ii, 1)[0];
              if (moved) grp.items.push(moved);
              renderRight();
            }
            dragPayload = null;
          });

          var itemsWrap = card.querySelector('.rbc-items');
          if (!grp.items.length) {
            itemsWrap.innerHTML = '<span style="opacity:.5;font-size:12px;padding:6px">將左側指令拖曳到此處…</span>';
          } else {
            grp.items.forEach(function (it, ii) {
              var chip = document.createElement('div');
              chip.className = 'rbc-item';
              chip.draggable = true;
              if (it.type === 'sep') {
                chip.innerHTML = '<span>｜分隔線</span><button type="button" class="rbc-mini" data-i="rm">✕</button>';
              } else {
                var cmd = cmdMap[it.cmdKey] || { label: it.cmdKey, iconHref: '' };
                chip.innerHTML =
                  (cmd.iconHref ? '<svg><use href="' + esc(cmd.iconHref) + '"/></svg>' : '') +
                  '<span>' + esc(it.customLabel || cmd.label) + '</span>' +
                  '<button type="button" class="rbc-mini" data-i="sz" title="切換大/小按鈕">' + (it.size === 'sm' ? '小' : '大') + '</button>' +
                  '<button type="button" class="rbc-mini" data-i="rm">✕</button>';
                chip.querySelector('[data-i="sz"]').addEventListener('click', function () {
                  it.size = it.size === 'sm' ? 'lg' : 'sm'; renderRight();
                });
              }
              chip.querySelector('[data-i="rm"]').addEventListener('click', function () {
                grp.items.splice(ii, 1); renderRight();
              });
              chip.addEventListener('dragstart', function (e) {
                dragPayload = { source: 'item', gi: gi, ii: ii };
                e.dataTransfer.effectAllowed = 'move';
              });
              itemsWrap.appendChild(chip);
            });
          }
          groupsEl.appendChild(card);
        });
      }

      // 內建頁籤顯示開關
      var builtinBox = back.querySelector('#rbc-builtin');
      builtinBox.innerHTML = '';
      document.querySelectorAll('#tabs .tab:not(.ctx):not(.rb-custom-tab)').forEach(function (t) {
        var tid = t.dataset.tab;
        if (tid === 'file' || tid === 'home') return;
        var lab = document.createElement('label');
        var checked = draft.hiddenTabs.indexOf(tid) < 0;
        lab.innerHTML = '<input type="checkbox"' + (checked ? ' checked' : '') + '> ' + esc(t.textContent.trim());
        lab.querySelector('input').addEventListener('change', function (e) {
          if (e.target.checked) draft.hiddenTabs = draft.hiddenTabs.filter(function (x) { return x !== tid; });
          else if (draft.hiddenTabs.indexOf(tid) < 0) draft.hiddenTabs.push(tid);
        });
        builtinBox.appendChild(lab);
      });
    }

    function commit(closeAfter) {
      layout = sanitizeLayout(draft); 
      saveLayout(); 
      applyLayoutToDOM(); 
      statusMsg('已更新自訂功能區設定'); 
      if (closeAfter) back.remove(); 
    }

    back.querySelector('#rbc-search').addEventListener('input', renderLeft);
    catSel.addEventListener('change', renderLeft);
    back.querySelector('#rbc-close').addEventListener('click', function () { back.remove(); });
    back.querySelector('#rbc-cancel').addEventListener('click', function () { back.remove(); });
    back.querySelector('#rbc-apply').addEventListener('click', function () { commit(false); });
    back.querySelector('#rbc-ok').addEventListener('click', function () { commit(true); });
    back.querySelector('#rbc-reset').addEventListener('click', function () {
      if (!window.confirm('確定要清除所有自訂頁籤並恢復內建頁籤顯示嗎？')) return;
      draft = { version: 1, customTabs: [], hiddenTabs: [] };
      selTabId = null;
      renderRight();
    });
    back.querySelector('#rbc-export').addEventListener('click', function () {
      var blob = new Blob([JSON.stringify(draft, null, 2)], { type: 'application/json' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'ribbon-custom-layout.json';
      a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
    });
    back.querySelector('#rbc-import').addEventListener('click', function () {
      var inp = document.createElement('input');
      inp.type = 'file'; inp.accept = '.json,application/json';
      inp.addEventListener('change', function () {
        var f = inp.files && inp.files[0];
        if (!f) return;
        var reader = new FileReader();
        reader.onload = function () {
          try {
            draft = sanitizeLayout(JSON.parse(reader.result));
            selTabId = draft.customTabs[0] ? draft.customTabs[0].id : null;
            renderRight();
            statusMsg('已匯入自訂功能區設定，請按「套用」或「確定」生效');
          } catch (e) { window.alert('JSON 格式錯誤，無法匯入。'); }
        };
        reader.readAsText(f);
      });
      inp.click();
    });

    renderLeft();
    renderRight();
  }

  /* ---------- 5. 自動掛載至 v12-ui.js 右鍵選單 ---------- */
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

  // 監聽右鍵事件，在 v12-ui.js 渲染完選單後補上入口
  document.addEventListener('contextmenu', function (e) {
    if (e.target && e.target.closest && e.target.closest('#ribbon .panel, #ribbon #tabs')) {
      setTimeout(hookContextMenu, 0);
    }
  });
  // v12-ui renderMenu() 每次重寫選單 innerHTML 會洗掉入口：監看補回（鍵盤開選單也涵蓋）
  try {
    var menuObs = new MutationObserver(function () {
      var menu = document.getElementById('ribbon-ctx-menu');
      if (menu && !menu.hidden) hookContextMenu();
    });
    menuObs.observe(document.body, { childList: true, subtree: true });
  } catch (e) { /* 右鍵補入口仍可用 */ }

  /* ---------- 6. 啟動初始化 ---------- */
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
    apply: applyLayoutToDOM,
    getLayout: function () { return JSON.parse(JSON.stringify(layout)); }
  };
})();
