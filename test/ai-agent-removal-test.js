/* AI Agent 取消守門（wang 2026-12-28 指示，#342）：
   功能與頁面一併移除，不得悄悄長回來；翻譯取代保留（拆出改名）。 */
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
let pass = 0, fail = 0;
function ok(cond, name) {
  if (cond) { pass++; } else { fail++; console.log('FAIL:', name); }
}
function read(p) { return fs.readFileSync(path.join(root, p), 'utf8'); }

ok(!fs.existsSync(path.join(root, 'src/agent-core.js')), 'Agent 核心檔已移除');
ok(!fs.existsSync(path.join(root, 'src/renderer/agent.js')), 'Agent UI 檔已移除');
ok(!fs.existsSync(path.join(root, 'test/ui-agent-test.js')), 'Agent UI 測試已移除');
ok(fs.existsSync(path.join(root, 'src/translate-replace-core.js')), '翻譯取代核心保留');
ok(fs.existsSync(path.join(root, 'src/renderer/translate-replace.js')), '翻譯取代 UI 保留');

const index = read('src/renderer/index.html');
ok(!index.includes('aiAgent') && !index.includes('v10AiTabAgent'), '功能列無 AI Agent 入口');
ok(!index.includes('agent-core') && !index.includes('"agent.js"'), 'index 無 Agent script');
ok(index.includes('translate-replace-core.js') &&
   index.includes('translate-replace.js'), 'index 載入翻譯取代');

const v10 = read('src/renderer/v10.js');
ok(!v10.includes('ai-tab-agent') && !v10.includes('data-ai-tab="agent"'),
  'AI 面板無 Agent 頁籤');
ok(v10.includes("const tabs = ['model', 'summary', 'chat', 'translate']"),
  'AI 面板只剩 4 頁籤');
ok(v10.includes('window.TranslateReplaceUI.translateWholeDocReplace'),
  '整份翻譯取代入口保留');

const styles = read('src/renderer/styles.css');
ok(!styles.includes('#ai-agent'), '樣式無 ai-agent 殘留');

const prep = read('scripts/prepare-tauri-frontend.js');
ok(!prep.includes('agent-core') && prep.includes('translate-replace-core.js'),
  'Tauri 打包清單改翻譯取代核心');

const i18n = read('src/i18n-core.js');
ok(!i18n.includes('"AI Agent 操作 PDF"'), '字典無 AI Agent 詞條');
ok(!i18n.includes('開啟 AI 面板「AI Agent」頁籤'), '字典無 Agent 頁籤詞條');

const parity = read('FEATURE_PARITY.md');
ok(/AI Agent 操作 PDF \| 不做/.test(parity), '功能對照表誠實標不做');
ok(/翻譯取代原文 \| 部分完成/.test(parity), '翻譯取代仍列部分完成');

const core = require('../src/translate-replace-core.js');
ok(typeof core.parseTranslations === 'function' &&
   typeof core.validatePlan === 'undefined' &&
   typeof core.fuzzySearchText === 'undefined',
  '核心只留翻譯取代、無計畫/模糊搜尋');

console.log('ai-agent-removal: ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
