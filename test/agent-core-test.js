/* #55 AI Agent 第一期＋第二期翻譯取代：白名單 schema 驗證/解析/描述/提示。 */
const A = require('../src/agent-core.js');
let pass = 0, fail = 0;
const check = (n, ok, d) => { ok ? pass++ : fail++;
  console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? ' — ' + d : '')); };
const V = (plan, pc = 10) => A.validatePlan(plan, { pageCount: pc });

check('合法計畫通過', V({ summary: 'x', actions: [
  { action: 'add_highlight', query: '警告' },
  { action: 'add_bookmark', page: 3, title: '保固', depth: 0 },
  { action: 'goto_page', page: 1 }] }).ok);
check('未知動作拒絕', !V({ actions: [{ action: 'delete_page', page: 1 }] }).ok);
check('未知欄位拒絕', !V({ actions: [{ action: 'goto_page', page: 1, script: 'x' }] }).ok);
check('未知頂層欄位拒絕', !V({ actions: [{ action: 'search', query: 'a' }], run: 1 }).ok);
check('頁碼超範圍拒絕', !V({ actions: [{ action: 'goto_page', page: 11 }] }).ok);
check('頁碼非整數拒絕', !V({ actions: [{ action: 'goto_page', page: 1.5 }] }).ok);
check('缺必填拒絕', !V({ actions: [{ action: 'add_note', page: 1 }] }).ok);
check('空 actions 拒絕', !V({ actions: [] }).ok);
check('過多 actions 拒絕', !V({ actions:
  Array.from({ length: 51 }, () => ({ action: 'search', query: 'a' })) }).ok);
check('壞顏色拒絕', !V({ actions: [{ action: 'add_note', page: 1, text: 't', color: 'red' }] }).ok);
check('整批拒絕不留半套', V({ actions: [
  { action: 'search', query: 'a' }, { action: 'nope' }] }).actions.length === 0);
check('parsePlan 圍欄', A.parsePlan('說明\n```json\n{"actions":[]}\n```').actions.length === 0);
check('parsePlan 前後文字', !!A.parsePlan('好的 {"actions":[{"action":"search","query":"x"}]} 完成'));
let threw = false; try { A.parsePlan('沒有 JSON'); } catch (e) { threw = true; }
check('parsePlan 無 JSON 拋錯', threw);
check('describe', A.describeAction({ action: 'add_bookmark', page: 3, title: '保固' })
  .includes('第 3 頁'));
const msgs = A.buildMessages('標記警告', { name: 'a.pdf', pageCount: 5, currentPage: 2, context: '內容' });
check('prompt 含 schema 與頁數', msgs[0].content.includes('add_highlight') &&
  msgs[1].content.includes('共 5 頁'));
check('repair 帶錯誤', A.repairMessages(msgs, '{}', ['頁碼錯誤'])[3].content.includes('頁碼錯誤'));
check('mutating 標記', A.ACTIONS.add_note.mutating && !A.ACTIONS.search.mutating);

/* 第二期翻譯取代 */
check('英文可翻', A.isTranslatable('Warning: read the safety guide'));
check('純數字不翻', !A.isTranslatable('2026-12-24  1,234.50'));
check('已中文不翻', !A.isTranslatable('警告：請閱讀安全指南'));
check('網址不翻', !A.isTranslatable('https://example.com/a'));
const segs = Array.from({length:45},(_,i)=>({id:'s'+i,text:'Segment number '+i+' text'}));
const chunks = A.chunkSegments(segs, 3000, 20);
check('切批段數', chunks.length===3 && chunks[0].length===20);
const tm = A.buildTranslateMessages([{id:'p1b0',text:'Warning'}]);
check('翻譯 prompt 台灣用語+JSON', tm[0].content.includes('台灣') && tm[0].content.includes('translations'));
const pr = A.parseTranslations('{"translations":[{"id":"p1b0","text":"警告"}]}', ['p1b0','p1b1']);
check('譯文解析+漏段', pr.translations.p1b0==='警告' && pr.missing[0]==='p1b1');
let badId=false; try{ A.parseTranslations('{"translations":[{"id":"x","text":"y"}]}',['p1b0']); }catch(e){ badId=true; }
check('未知 id 拒絕', badId);
let dup=false; try{ A.parseTranslations('{"translations":[{"id":"p1b0","text":"a"},{"id":"p1b0","text":"b"}]}',['p1b0']); }catch(e){ dup=true; }
check('重複 id 拒絕', dup);
let empty=false; try{ A.parseTranslations('{"translations":[{"id":"p1b0","text":"  "}]}',['p1b0']); }catch(e){ empty=true; }
check('空譯文拒絕', empty);
check('短譯文不縮字', A.fitFontSize(14,'警告',200,20)===14);
check('長譯文縮字塞入', A.fitFontSize(14,'警告：請務必閱讀安全與操作指南的所有內容說明',200,20)<14);
check('字級下限 6', A.fitFontSize(14,'字'.repeat(500),100,15)>=6);

console.log(pass + '/' + (pass + fail));
process.exit(fail ? 1 : 0);
