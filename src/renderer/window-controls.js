/* 無原生標題列（wang 2026-12-28 #340）：Windows 原生那一行拿掉，
   最小化/最大化/關閉三圖示做到藍色程式標題列右邊。
   Tauri 走 __TAURI__.window，Electron 走 preload 的 windowControl；
   標題列空白處拖曳移動、雙擊最大化/還原，按鈕與輸入欄不拖。 */
(function () {
  'use strict';
  function init() {
    var bar = document.getElementById('titlebar');
    var minBtn = document.getElementById('win-min');
    var maxBtn = document.getElementById('win-max');
    var closeBtn = document.getElementById('win-close');
    if (!bar || !minBtn || !maxBtn || !closeBtn) return;

    var tauriWin = null;
    try {
      if (window.__TAURI__ && window.__TAURI__.window &&
          window.__TAURI__.window.getCurrentWindow)
        tauriWin = window.__TAURI__.window.getCurrentWindow();
    } catch (e) { tauriWin = null; }
    var api = window.api || null;

    function setMaximized(on) {
      document.body.classList.toggle('win-maximized', !!on);
      var label = on ? '還原' : '最大化';
      maxBtn.title = label;
      maxBtn.setAttribute('aria-label', label);
    }
    function refreshMaximized() {
      if (tauriWin && tauriWin.isMaximized)
        tauriWin.isMaximized().then(setMaximized).catch(function () {});
      else if (api && api.windowControl)
        api.windowControl('is-maximized').then(setMaximized).catch(function () {});
    }
    function act(name) {
      if (tauriWin) {
        if (name === 'minimize') tauriWin.minimize();
        else if (name === 'toggle-maximize')
          tauriWin.toggleMaximize().then(refreshMaximized).catch(function () {});
        else if (name === 'close') tauriWin.close();
      } else if (api && api.windowControl) {
        api.windowControl(name).then(function (r) {
          if (typeof r === 'boolean') setMaximized(r);
        }).catch(function () {});
      }
    }
    minBtn.addEventListener('click', function () { act('minimize'); });
    maxBtn.addEventListener('click', function () { act('toggle-maximize'); });
    closeBtn.addEventListener('click', function () { act('close'); });

    if (tauriWin && tauriWin.onResized)
      tauriWin.onResized(refreshMaximized).catch(function () {});
    if (api && api.onWindowMaximized) api.onWindowMaximized(setMaximized);
    refreshMaximized();

    /* 拖曳：只在標題列非互動區啟動（按鈕/輸入/選單不拖）。
       Electron 由 CSS -webkit-app-region 處理，這裡只補 Tauri。 */
    function isInteractive(el) {
      return !!(el && el.closest &&
        el.closest('button,input,select,textarea,a,#ql-list,#ui-lang-menu'));
    }
    bar.addEventListener('mousedown', function (e) {
      if (e.button !== 0 || isInteractive(e.target)) return;
      if (e.detail === 2) { act('toggle-maximize'); return; }
      if (tauriWin && tauriWin.startDragging) tauriWin.startDragging();
    });
  }
  if (document.readyState === 'loading')
    document.addEventListener('DOMContentLoaded', init);
  else init();
})();
