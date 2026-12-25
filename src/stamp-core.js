/* 繁中 PDF 編輯器 - 圖章樣式庫（#109）
   參考常見文件控制圖章分類：核准審閱/文件狀態/財務收發/簽署/動態。
   每種樣式含形狀、顏色、邊框，調色盤預覽與蓋章/匯出共用同一份定義。 */
(function (global) {
  'use strict';
  var CATEGORIES = ['核准與審閱', '文件狀態', '財務與收發', '簽署提示', '動態圖章'];
  // shape: rect|rounded|oval|circle；border: single|double|dashed
  function S(id, cat, label, text, color, shape, border, extra) {
    return Object.assign({ id: id, category: cat, label: label, text: text,
      color: color, shape: shape || 'rect', border: border || 'double',
      w: 150, h: 56, size: 20 }, extra || {});
  }
  var STAMPS = [
    S('approved', '核准與審閱', '已核准', '已核准', '#2e7d32', 'rounded', 'double'),
    S('reviewed', '核准與審閱', '已審閱', '已審閱', '#1565c0', 'rect', 'double'),
    S('rejected', '核准與審閱', '退回修正', '退回修正', '#c62828', 'rect', 'double'),
    S('not-approved', '核准與審閱', '未核准', '未核准', '#c62828', 'rounded', 'dashed'),
    S('for-comment', '核准與審閱', '請提供意見', '請提供意見', '#6a1b9a', 'rounded', 'single', { size: 17 }),
    S('completed', '核准與審閱', '已完成', '已完成', '#00838f', 'oval', 'double'),
    S('verified', '核准與審閱', '已驗證', '已驗證', '#2e7d32', 'circle', 'double', { w: 92, h: 92, size: 17 }),
    S('confidential', '文件狀態', '機密', '機密', '#c62828', 'rect', 'double'),
    S('top-secret', '文件狀態', '極機密', '極機密', '#b71c1c', 'rect', 'double'),
    S('internal', '文件狀態', '僅供內部使用', '僅供內部使用', '#ef6c00', 'rounded', 'single', { size: 16, w: 170 }),
    S('draft', '文件狀態', '草稿', '草稿', '#ef6c00', 'rect', 'dashed'),
    S('final', '文件狀態', '定稿', '定稿', '#1565c0', 'rounded', 'double'),
    S('void', '文件狀態', '作廢', '作廢', '#c62828', 'rect', 'double'),
    S('copy', '文件狀態', '副本', '副本', '#616161', 'oval', 'single'),
    S('original', '文件狀態', '正本', '正本', '#37474f', 'oval', 'double'),
    S('expired', '文件狀態', '已過期', '已過期', '#8e24aa', 'rounded', 'dashed'),
    S('do-not-distribute', '文件狀態', '請勿轉發', '請勿轉發', '#c62828', 'rect', 'single', { size: 18 }),
    S('paid', '財務與收發', '已付款', '已付款', '#2e7d32', 'rounded', 'double'),
    S('received', '財務與收發', '已收到', '已收到', '#1565c0', 'rect', 'single'),
    S('filed', '財務與收發', '已歸檔', '已歸檔', '#616161', 'rect', 'single'),
    S('urgent', '財務與收發', '急件', '急件', '#c62828', 'circle', 'double', { w: 84, h: 84, size: 19 }),
    S('sign-here', '簽署提示', '請在此簽名', '請在此簽名 →', '#1565c0', 'rounded', 'dashed', { size: 16, w: 170 }),
    S('initial-here', '簽署提示', '請在此簽章', '請在此簽章', '#6a1b9a', 'rounded', 'dashed', { size: 16 }),
    S('accepted', '簽署提示', '已接受', '已接受', '#2e7d32', 'oval', 'double'),
    S('witness', '簽署提示', '見證人', '見證人', '#37474f', 'rect', 'single'),
    S('__date__', '動態圖章', '日期章', '日期\n{日期}', '#c62828', 'rect', 'double', { size: 15 }),
    S('__dyn__', '動態圖章', '動態章（姓名+日期）', '{姓名}\n{日期}', '#c62828', 'rect', 'double', { size: 15 }),
    S('__approved-date__', '動態圖章', '核准章（姓名+日期）', '已核准 {姓名}\n{日期}', '#2e7d32', 'rounded', 'double', { size: 14, w: 180 }),
    S('__received-date__', '動態圖章', '收文章（日期+時間）', '已收到\n{日期} {時間}', '#1565c0', 'rect', 'single', { size: 14, w: 170 })
  ];
  function byId(id) {
    // 舊版下拉值是中文文字本身，相容對應
    return STAMPS.find(function (s) { return s.id === id || s.text === id || s.label === id; }) || null;
  }
  var api = { CATEGORIES: CATEGORIES, STAMPS: STAMPS, byId: byId };
  global.StampCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
