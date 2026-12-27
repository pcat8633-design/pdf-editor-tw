/* AI 簡報移除守門（wang 2026-12-27 指示拿掉，#240）：
   模型已啟動卻誤判無模型、寫稿能力待商榷，入口與功能一併移除，
   不得悄悄長回來。一般 pptx 開啟（office 匯入）不受影響。 */
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
let pass = 0, fail = 0;
function ok(cond, name) {
  if (cond) { pass++; } else { fail++; console.log('FAIL:', name); }
}
function read(p) { return fs.readFileSync(path.join(root, p), 'utf8'); }

ok(!fs.existsSync(path.join(root, 'src/ai-presentation-core.js')), '核心檔已移除');
ok(!fs.existsSync(path.join(root, 'src/renderer/ai-presentation.js')), 'UI 檔已移除');
ok(!fs.existsSync(path.join(root, 'test/ui-ai-presentation-test.js')), 'UI 測試已移除');

const index = read('src/renderer/index.html');
ok(!index.includes('aiPresentation'), '功能列無 AI 簡報入口');
ok(!index.includes('ai-presentation'), 'index 無 AI 簡報 script');

const styles = read('src/renderer/styles.css');
ok(!styles.includes('.aipres-'), '樣式無 aipres 殘留');

const prep = read('scripts/prepare-tauri-frontend.js');
ok(!prep.includes('ai-presentation'), 'Tauri 打包清單無 AI 簡報核心');

const i18n = read('src/i18n-core.js');
ok(!i18n.includes('"AI 製作簡報"'), '字典無 AI 簡報詞條');
ok(!i18n.includes('"AI 簡報大綱預覽"'), '字典無大綱預覽詞條');

const parity = read('FEATURE_PARITY.md');
ok(/AI 製作簡報 \| 不做/.test(parity), '功能對照表誠實標不做');

console.log('ai-presentation-removal: ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
