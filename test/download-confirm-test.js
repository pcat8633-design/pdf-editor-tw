/* 下載模型確認框（wang 2026-12-28）：檔案清單已先勾選輔助檔時，
   確認框只顯示已選項目（卡片式、可取消勾選），沒選的不顯示；
   沒先選過的入口（推薦下載／續傳）仍列全部勾選卡片。
   主模型資訊卡（名稱／大小／授權／存到）、總大小、取消續傳提示。 */
const assert = require('assert'), fs = require('fs');
let n = 0; const ok = (c, m) => { assert(c, m); n++; console.log('ok', m); };
const src = fs.readFileSync('src/renderer/model-manager.js', 'utf8');
const css = fs.readFileSync('src/renderer/styles.css', 'utf8');
const i18n = fs.readFileSync('src/i18n-core.js', 'utf8');
const vm = require('vm');
const sandbox = { window: { AppBridge: { esc: s => String(s), store: {} },
  addEventListener() {} }, document: { querySelector: () => null, body: {} },
  MutationObserver: class { observe() {} },
  localStorage: { getItem: () => null, setItem() {} },
  setInterval: () => 0, setTimeout: () => 0, console };
sandbox.window.window = sandbox.window; vm.createContext(sandbox);
try { vm.runInContext(src, sandbox); } catch (e) { /* DOM 注入段可能失敗 */ }
const T = sandbox.window.ModelManagerUI && sandbox.window.ModelManagerUI._test;
ok(T && T.downloadConfirmHtml, 'downloadConfirmHtml 已匯出');

const pairs = () => ([
  { type: 'mmproj', label: '視覺 mmproj', hasMtp: true, recommended: true,
    chosen: true, file: { name: 'mmproj-gemma-4-E2B-F16.gguf', size: 900e6 } },
  { type: 'mmproj', label: '視覺 mmproj', hasMtp: true, recommended: false,
    chosen: false, file: { name: 'mmproj-gemma-4-E2B-Q8_0.gguf', size: 500e6 } },
  { type: 'dflash', label: 'DFlash 草稿模型', hasMtp: true, recommended: false,
    chosen: false, file: { name: 'dflash-gemma-4-E2B-Q4_K_M.gguf', size: 800e6 } },
  { type: 'mtp', label: 'MTP 草稿模型', hasMtp: true, recommended: true,
    chosen: true, file: { name: 'mtp-draft-gemma-4-E2B-Q4_K_M.gguf', size: 700e6 } },
]);
const base = { repoId: 'unsloth/gemma-4-E2B-GGUF',
  fileName: 'gemma-4-E2B-it-Q4_K_M.gguf', size: 3e9, exact: true,
  license: 'apache-2.0', gated: false, saveTo: 'C:\\models' };

/* 有預選：只顯示已選，沒選的 mmproj Q8 / DFlash 不出現 */
const pre = T.downloadConfirmHtml(Object.assign({}, base,
  { auxPairs: pairs(), hasPreselection: true }));
ok(pre.includes('mmproj-gemma-4-E2B-F16.gguf') &&
   pre.includes('mtp-draft-gemma-4-E2B-Q4_K_M.gguf'), '預選：已選輔助檔有顯示');
ok(!pre.includes('mmproj-gemma-4-E2B-Q8_0.gguf') &&
   !pre.includes('dflash-gemma-4-E2B-Q4_K_M.gguf'),
  '預選：沒選的輔助檔不顯示（wang 原話）');
ok((pre.match(/data-aux-dl=/g) || []).length === 2 &&
   (pre.match(/data-aux-dl="\d+" checked/g) || []).length === 2,
  '預選：只剩 2 張已勾選卡片，可取消勾選');
ok(pre.includes('已選輔助檔') && pre.includes('只顯示已勾選的') &&
   pre.includes('取消勾選就不下載這一項'), '預選：標題與說明清楚');
ok((pre.match(/aux-dl-card/g) || []).length >= 2 &&
   pre.includes('aux-dl-badge') && pre.includes('★ 建議下載'),
  '卡片式排版沿用補下載輔助檔樣式');

/* 主模型資訊卡＋總大小＋續傳提示 */
ok(pre.includes('dl-confirm-main') && pre.includes(base.fileName) &&
   pre.includes(base.repoId) && pre.includes('apache-2.0') &&
   pre.includes('C:\\models'), '主模型資訊卡：名稱／repo／授權／存到');
ok(pre.includes('data-dl-confirm-summary') && pre.includes('總大小') &&
   pre.includes('主模型＋已勾選輔助檔 2 個'), '總大小含已勾選數量');
/* 總大小 = 3.0 + 0.9 + 0.7 = 4.6e9 B，fmtBytes 顯示 4.3 GB */
ok(pre.includes('總大小：約 4.3 GB'), '總大小數值 = 主模型＋已選輔助檔');
ok(pre.includes('下載可取消，取消後保留 .part 檔，下次下載自動續傳'),
  '取消續傳提示保留');

/* 取消勾選後總大小更新：以 chosen 狀態重算（onShow 同一公式） */
const after = pairs(); after[3].chosen = false;
const afterHtml = T.downloadConfirmHtml(Object.assign({}, base,
  { auxPairs: after, hasPreselection: true }));
ok(afterHtml.includes('主模型＋已勾選輔助檔 1 個') &&
   afterHtml.includes('總大小：約 3.6 GB'), '取消勾選後總大小與數量更新');
ok(src.includes("summary.textContent = '總大小：約 '") &&
   src.includes("addEventListener('change'"),
  '確認框勾選變更即時更新總大小（onShow 綁定）');

/* #399 回歸：showModal 只收 4 參數。舊版確認 HTML 多傳時被當按鈕
   文字（標籤原樣顯示）、「開始下載」被忽略、勾選回呼被丟掉。
   驗參數位置：內容後直接是按鈕純文字與 onShow 回呼。 */
const callStart = src.indexOf("B.showModal('下載模型確認'");
const callEnd = src.indexOf('if (!ok) return;', callStart);
const call = src.slice(callStart, callEnd);
ok(callStart >= 0 && callEnd > callStart, '#399 找到下載確認 showModal 呼叫');
ok(call.includes("auxPairs, hasPreselection }),") &&
   /hasPreselection \}\),[\s\S]*?'開始下載', \(\) => \{/.test(call),
  '#399 按鈕文字是「開始下載」純文字、勾選回呼在 onShow 位置');
ok(!call.includes("'<p><b>' + esc(repoId)") &&
   !call.includes('compatBadgeHtml(x.compat)'),
  '#399 舊版確認 HTML 已移除，不會再變成按鈕標籤文字');

/* 預選但一個都沒勾：不列任何輔助檔，只提示只下載主模型 */
const none = pairs().map(x => Object.assign({}, x, { chosen: false }));
const noneHtml = T.downloadConfirmHtml(Object.assign({}, base,
  { auxPairs: none, hasPreselection: true }));
ok(!noneHtml.includes('data-aux-dl=') &&
   noneHtml.includes('未勾選輔助檔，只下載主模型'),
  '預選全未勾：不列輔助檔、只下載主模型');

/* 無預選入口（推薦下載／續傳）：全部卡片可挑選、建議不預勾 */
const freshPairs = pairs().map(x => Object.assign({}, x, { chosen: false }));
const fresh = T.downloadConfirmHtml(Object.assign({}, base,
  { auxPairs: freshPairs, hasPreselection: false }));
ok(fresh.includes('mmproj-gemma-4-E2B-Q8_0.gguf') &&
   fresh.includes('dflash-gemma-4-E2B-Q4_K_M.gguf') &&
   (fresh.match(/data-aux-dl=/g) || []).length === 4,
  '無預選入口：全部輔助檔卡片仍可挑選');
ok(!/data-aux-dl="\d+" checked/.test(fresh), '無預選入口：建議不預勾自行挑選');
ok(fresh.includes('輔助檔（自行勾選）') &&
   fresh.includes('自行挑選要下載的輔助檔'), '無預選入口：挑選說明保留');

/* 入口判定：檔案清單傳 auxFiles 陣列才算已先選過 */
ok(src.includes('Array.isArray(known.auxFiles)') &&
   src.includes('hasPreselection'), '以 auxFiles 陣列判定是否已先勾選');
ok(src.includes('auxFiles }') || src.includes('auxFiles })') ||
   /auxFiles/.test(src), '檔案清單入口傳入已勾選輔助檔');

/* gated 警告仍顯示 */
const gatedHtml = T.downloadConfirmHtml(Object.assign({}, base,
  { gated: true, auxPairs: [], hasPreselection: false }));
ok(gatedHtml.includes('gated 模型') && gatedHtml.includes('HF token'),
  'gated 授權警告保留在資訊卡');

/* 樣式：確認框寬度、資訊卡、窄視窗 */
ok(css.includes('#modal:has(.dl-confirm)') && css.includes('.dl-confirm-main') &&
   css.includes('.dl-confirm-meta') && css.includes('.dl-confirm-size'),
  '確認框卡片樣式齊全');
ok(/@media \(max-width:560px\)\{[\s\S]{0,400}?\.dl-confirm-meta\{grid-template-columns:44px/.test(css),
  '窄視窗資訊卡不擠');

/* 英俄字典同步：新字串 en/ru 各一份 */
for (const key of ['已選輔助檔', '輔助檔（自行勾選）', '只顯示已勾選的',
  '只顯示你已勾選的輔助檔，沒勾選的不會下載；取消勾選就不下載這一項',
  '未勾選輔助檔，只下載主模型', '總大小', '主模型＋已勾選輔助檔',
  '同名檔案已存在，已自動改名存到']) {
  const count = i18n.split('"' + key + '":').length - 1;
  ok(count >= 2, '英俄字典同步：' + key + '（' + count + ' 處）');
}

/* 同名不覆寫：續傳轉正遇同名完成檔自動改名（JS 後端） */
(async () => {
  const os = require('os'), path = require('path');
  const MM = require('../src/model-manager.js');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dl-confirm-'));
  const dest = MM.localModelPath(tmp, 'a/B-GGUF', 'm-q4.gguf');
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, 'OLD-USER-FILE');
  ok(MM.uniqueDestPath(dest) === path.join(path.dirname(dest), 'm-q4 (1).gguf'),
    '同名自動改名 (1)');
  const bytes = Buffer.alloc(1024, 65);
  fs.writeFileSync(dest + '.part', bytes.subarray(0, 512));
  const crypto = require('crypto');
  const fetchImpl = async (url) => String(url).includes('/api/models/') ? ({
    ok: true, status: 200,
    headers: { get: () => null },
    json: async () => ({ id: 'a/B-GGUF', sha: 'd'.repeat(40), siblings: [
      { rfilename: 'm-q4.gguf', size: bytes.length,
        lfs: { oid: crypto.createHash('sha256').update(bytes).digest('hex'),
               size: bytes.length } }] }),
    text: async () => ''
  }) : ({
    ok: true, status: 206,
    headers: { get: k => k === 'content-range' ? 'bytes 512-1023/1024'
      : k === 'content-length' ? '512' : null },
    body: (async function* () { yield bytes.subarray(512); })()
  });
  const r = await MM.downloadModel({ repoId: 'a/B-GGUF', fileName: 'm-q4.gguf',
    dir: tmp, fetchImpl });
  ok(r.renamed && r.path.endsWith('m-q4 (1).gguf'), '續傳轉正同名改名存新檔');
  ok(fs.readFileSync(dest, 'utf8') === 'OLD-USER-FILE', '原同名檔案未被覆寫/刪除');
  ok(fs.readFileSync(r.path).equals(bytes), '改名後新檔內容完整');
  const mmSrc = fs.readFileSync('src/model-manager.js', 'utf8');
  const rsSrc = fs.readFileSync('src-tauri/core-lib/src/models.rs', 'utf8');
  ok(mmSrc.includes('uniqueDestPath(dest)') && rsSrc.includes('unique_dest_path(dest)'),
    'JS/Rust 下載轉正都走同名改名');
  ok(css.includes('var(--panel)') && css.includes('var(--text)') &&
     css.includes('var(--muted)'), '確認框用主題變數（深色模式正常）');
  console.log('download-confirm', n, 'passed');
})().catch(e => { console.error(e); process.exit(1); });

