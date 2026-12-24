/* #55 AI Agent 第一期：白名單 schema 驗證/解析/描述/提示。 */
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
console.log(pass + '/' + (pass + fail));
process.exit(fail ? 1 : 0);
