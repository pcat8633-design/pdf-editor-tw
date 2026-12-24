/* AI 上網搜尋解析/引用測試（#63，mock） */
const { parseDdgLite, parseCustomJson } = require('../src/web-search.js');
const SearchCore = require('../src/search-core.js');
let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log('  ok', n); } else { fail++; console.log('  FAIL', n); } };
const html = `<a rel="nofollow" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fa&amp;rut=x" class='result-link'>範例 &amp; 標題</a>
<td class='result-snippet'>摘要 <b>內容</b>一</td>
<a href="https://example.org/b" class='result-link'>第二筆</a>
<td class='result-snippet'>摘要二</td>`;
const r = parseDdgLite(html, 6);
ok(r.length === 2 && r[0].url === 'https://example.com/a' && r[0].snippet.includes('摘要'),
  'DDG Lite 解析 ' + JSON.stringify(r[0]));
const c = parseCustomJson({ webPages: { value: [{ name: 'T', url: 'https://x.tw', snippet: 'S' }] } });
ok(c.length === 1 && c[0].title === 'T', '自填 API JSON 解析');
const ctx = SearchCore.searchContext(r);
ok(ctx.includes('[1]') && ctx.includes('https://example.com/a'), '搜尋上下文含編號來源');
const foot = SearchCore.citationFooter(r);
ok(foot.includes('來源') && foot.includes('[2]'), '引用頁尾');
console.log(`search-test: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
