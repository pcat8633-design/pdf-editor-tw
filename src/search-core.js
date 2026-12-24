/* 繁中 PDF 編輯器 - AI 搜尋引用格式化（#63，瀏覽器與 Node 共用） */
(function (global) {
  'use strict';
  function searchContext(results) {
    if (!results || !results.length) return '';
    var lines = ['【網路搜尋結果】以下是即時搜尋到的公開來源，請據此回答並在引用處標示 [編號]，不要捏造來源：'];
    results.forEach(function (r, i) {
      lines.push('[' + (i + 1) + '] ' + r.title + '\n' + r.url +
        (r.snippet ? '\n' + r.snippet : ''));
    });
    return lines.join('\n\n');
  }
  function citationFooter(results) {
    if (!results || !results.length) return '';
    return '\n\n— 來源 —\n' + results.map(function (r, i) {
      return '[' + (i + 1) + '] ' + r.title + ' ' + r.url;
    }).join('\n');
  }
  var api = { searchContext: searchContext, citationFooter: citationFooter };
  global.SearchCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
