/* v12 內建 llama-server 測試：
   - vendor/llama.cpp 逐檔 SHA-256 / PE x86-64 / NOTICE / manifest 驗證
   - 偵測優先序（指定 > 內建 > 一鍵下載 runtime > PATH）
   - 埠管理（偏好埠可用/被佔用自動改埠/strict 報錯/自動選埠）
   - mock llama-server 真子程序：啟動、/health 就緒、OpenAI 相容
     chat（總結路徑）、狀態、停止後程序消失且埠釋放、killSync
   - 子程序因埠被佔用早退時換埠重試；其他早退不重試並回 log
   - 打包設定（electron extraResources / Tauri resources）
   不連外網、不執行真 llama-server.exe（Windows PE，Linux 無法跑）。 */
const assert = require('assert');
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');
const MM = require('../src/model-manager.js');
const Llm = require('../src/llm-core.js');
const LlmNode = require('../src/llm-node.js');
const FetchLlama = require('../scripts/fetch-llama-server.js');

let passed = 0;
function ok(cond, name) { assert(cond, name); passed++; console.log('ok -', name); }

const ROOT = path.join(__dirname, '..');

/* mock llama-server：node script，檔名 llama-server.exe 放進假內建目錄。
   /health 前兩次回 503（載入中）之後 200；/v1/chat/completions 回固定文。
   marker 檔控制早退行為：bind-fail-once / always-fail。 */
const MOCK_SERVER = `#!/usr/bin/env node
const fs = require('fs');
const http = require('http');
const path = require('path');
const args = process.argv.slice(2);
const port = parseInt(args[args.indexOf('--port') + 1], 10);
const dir = __dirname;
const countFile = path.join(dir, 'spawn-count');
const count = (fs.existsSync(countFile) ? parseInt(fs.readFileSync(countFile, 'utf8'), 10) : 0) + 1;
fs.writeFileSync(countFile, String(count));
if (fs.existsSync(path.join(dir, 'always-fail'))) {
  console.error('error loading model: out of memory');
  process.exit(1);
}
if (fs.existsSync(path.join(dir, 'bind-fail-once')) && count === 1) {
  console.error('failed to bind to port ' + port + ': Address already in use');
  process.exit(1);
}
let healthHits = 0;
const srv = http.createServer((req, res) => {
  let body = '';
  req.on('data', d => { body += d; });
  req.on('end', () => {
    if (req.url === '/health') {
      healthHits++;
      const ready = healthHits > 2;
      res.writeHead(ready ? 200 : 503, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: ready ? 'ok' : 'loading model' }));
    } else if (req.url === '/v1/models') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: [{ id: 'mock-model' }] }));
    } else if (req.url === '/v1/chat/completions') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: '內建模型總結結果' } }] }));
    } else { res.writeHead(404); res.end('{}'); }
  });
});
srv.listen(port, '127.0.0.1', () => console.log('listening on ' + port));
`;

function makeBundledDir(tmp, name, markers) {
  const dir = path.join(tmp, name);
  fs.mkdirSync(dir, { recursive: true });
  const exe = path.join(dir, 'llama-server.exe');
  fs.writeFileSync(exe, MOCK_SERVER);
  fs.chmodSync(exe, 0o755); for (const dll of MM.LLAMA_CORE_FILES) if (dll !== 'llama-server.exe') fs.writeFileSync(path.join(dir, dll), 'mock');
  for (const m of markers || []) fs.writeFileSync(path.join(dir, m), '1');
  return dir;
}
function bindPort(port) {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(port, '127.0.0.1', () => resolve(srv));
  });
}
async function canBind(port) {
  try { const s = await bindPort(port); await new Promise(r => s.close(r)); return true; }
  catch (e) { return false; }
}
function pidAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return false; }
}

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'v12-llama-test-'));
  const modelPath = path.join(tmp, 'mock-q4_k_m.gguf');
  fs.writeFileSync(modelPath, 'GGUF-mock');

  /* ---------- vendor 內建二進位驗證 ---------- */
  const verify = FetchLlama.verifyDir(FetchLlama.VENDOR_DIR);
  ok(verify.ok, 'vendor/llama.cpp 逐檔 SHA-256 + PE 驗證通過' +
    (verify.ok ? '' : '：' + verify.problems.join('; ')));
  ok(verify.totalBytes === 60215581, '內建檔案總大小 60,215,581 bytes（CPU+GPU，#98）（實測 ' + verify.totalBytes + '）');
  const manifest = JSON.parse(fs.readFileSync(
    path.join(FetchLlama.VENDOR_DIR, 'manifest.json'), 'utf8'));
  ok(manifest.version === 'b13642' &&
     manifest.zipSha256 === MM.LLAMA_RUNTIME.sha256 &&
     manifest.url === MM.LLAMA_RUNTIME.url,
    'manifest 版本/URL/SHA 與 model-manager 固定值一致');
  ok(Object.keys(manifest.files).length === 24 &&
     manifest.files['llama-server.exe'] &&
     manifest.files['ggml-cpu-haswell.dll'] &&
     manifest.files['ggml-vulkan.dll'] &&
     manifest.files['LICENSE-LLVM-OpenMP'],
    'manifest 含 exe + CPU backend + ggml-vulkan.dll GPU backend + 授權共 24 檔（#98）');
  const notice = fs.readFileSync(
    path.join(FetchLlama.VENDOR_DIR, 'NOTICE-llama.cpp.txt'), 'utf8');
  ok(notice.includes('MIT License') && notice.includes('The ggml authors') &&
     notice.includes('b13642') && notice.includes(MM.LLAMA_RUNTIME.sha256),
    'NOTICE 含 MIT 全文/版本/SHA-256');
  const exeBuf = fs.readFileSync(path.join(FetchLlama.VENDOR_DIR, 'llama-server.exe'));
  ok(FetchLlama.peMachine(exeBuf) === 0x8664, 'llama-server.exe 為 x86-64 PE');

  /* ---------- 打包設定 ---------- */
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  ok(pkg.build.extraResources.some(r =>
    r.from === 'vendor/llama.cpp' && r.to === 'llama.cpp'),
    'electron-builder extraResources 打包 vendor/llama.cpp -> llama.cpp');
  const tauriConf = JSON.parse(fs.readFileSync(
    path.join(ROOT, 'src-tauri', 'tauri.conf.json'), 'utf8'));
  ok(tauriConf.bundle.resources['../vendor/llama.cpp'] === 'llama.cpp',
    'Tauri bundle.resources 打包 vendor/llama.cpp -> llama.cpp');

  /* ---------- 偵測優先序 ---------- */
  const bundledDir = makeBundledDir(tmp, 'bundled');
  const modelDir = path.join(tmp, 'models');
  const runtimeExe = MM.llamaRuntimeServerPath(modelDir);
  fs.mkdirSync(path.dirname(runtimeExe), { recursive: true });
  fs.writeFileSync(runtimeExe, 'downloaded');
  const pathDir = path.join(tmp, 'pathbin');
  fs.mkdirSync(pathDir, { recursive: true });
  fs.writeFileSync(path.join(pathDir, 'llama-server'), 'path-version');
  const env = { PATH: pathDir };

  let det = MM.detectLlamaServer({ dir: modelDir, bundledDir, env, platform: 'linux' });
  ok(det.found && det.bundled && det.path === path.join(bundledDir, 'llama-server.exe'),
    '偵測：內建優先於一鍵下載 runtime 與 PATH');
  det = MM.detectLlamaServer({ explicitPath: runtimeExe, dir: modelDir, bundledDir, env });
  ok(det.found && det.path === runtimeExe && det.source === '使用者指定',
    '偵測：使用者指定優先於內建');
  det = MM.detectLlamaServer({ dir: modelDir, bundledDir: '', env, platform: 'linux' });
  ok(det.found && det.path === runtimeExe, '偵測：無內建時用一鍵下載 runtime');
  det = MM.detectLlamaServer({ dir: path.join(tmp, 'empty'), bundledDir: '', env, platform: 'linux' });
  ok(det.found && det.source === 'PATH', '偵測：最後 fallback PATH');
  det = MM.detectLlamaServer({ dir: path.join(tmp, 'empty'), bundledDir: '',
    env: { PATH: path.join(tmp, 'nope') }, platform: 'linux' });
  ok(!det.found, '偵測：都沒有時 found=false');

  const info = MM.llamaRuntimeInfo(modelDir, { bundledDir });
  ok(info.installed && info.bundled &&
     info.path === path.join(bundledDir, 'llama-server.exe'),
    'llamaRuntimeInfo：內建視為已安裝');
  const install = await MM.installLlamaRuntime({
    dir: path.join(tmp, 'fresh-models'), bundledDir,
    fetchImpl: async () => { throw new Error('不應下載'); }
  });
  ok(install.alreadyInstalled && install.bundled, 'installLlamaRuntime：已內建直接成功、不下載');

  /* ---------- 埠管理 ---------- */
  const freePreferred = await MM.findFreePort(0);
  ok(freePreferred >= 1024, 'findFreePort(0) 配到空閒埠');
  ok(await MM.findFreePort(freePreferred) === freePreferred,
    'findFreePort：偏好埠可用就用偏好埠');
  const blocker = await bindPort(0);
  const occupied = blocker.address().port;
  const autoPort = await MM.findFreePort(occupied);
  ok(autoPort !== occupied && autoPort >= 1024, 'findFreePort：偏好埠被佔用自動改埠');
  let strictErr = null;
  try { await MM.findFreePort(occupied, { strict: true }); } catch (e) { strictErr = e; }
  ok(strictErr && strictErr.code === 'port-in-use', 'findFreePort strict：被佔用報錯');
  ok(MM.isPortInUseLog('failed to bind: Address already in use') &&
     !MM.isPortInUseLog('out of memory'), 'isPortInUseLog 判斷');

  /* ---------- 啟動/健康/chat/停止（偏好埠被佔用 -> 自動改埠） ---------- */
  if (process.platform === 'win32') { blocker.close(); fs.rmSync(tmp, { recursive: true, force: true }); console.log('skip - Windows 無法執行 shebang mock，真 llama-server 由 CI smoke 驗證'); console.log('v12 llama bundled test: ' + passed + ' passed (Windows partial)'); return; } const mgr = MM.createInferenceManager();
  const started = await mgr.start({
    kind: 'llama', modelPath, bundledDir, dir: modelDir,
    port: occupied, pollMs: 50, healthTimeoutMs: 15000
  });
  ok(started.running && started.bundled && started.port !== occupied,
    '啟動：內建 server、偏好埠被佔用自動改埠（實際 ' + started.port + '）');
  ok(started.llmPrefs.llmEngine === 'llama' &&
     started.llmPrefs.llmLlamaUrl === 'http://localhost:' + started.port + '/v1',
    'llmPrefs 指向實際埠的 OpenAI 相容端點');
  ok(started.pid && pidAlive(started.pid), '子程序執行中（pid ' + started.pid + '）');
  const again = await mgr.start({
    kind: 'llama', modelPath, bundledDir, dir: modelDir, port: occupied
  });
  ok(again.port === started.port && again.pid === started.pid,
    '同模型重複啟動回現況、不重啟');
  const cfg = Llm.normalizeConfig(Object.assign({ llmStream: false }, started.llmPrefs));
  const chat = await LlmNode.chat(cfg,
    [{ role: 'user', content: '總結這份文件' }], { timeoutMs: 5000 });
  ok(chat.text === '內建模型總結結果', '總結走內建 server /v1/chat/completions');
  const full = await mgr.fullStatus({ dir: modelDir, bundledDir, ollamaUrl: 'http://127.0.0.1:1' });
  ok(full.inference.running && full.llamaServer.bundled && full.llamaRuntime.bundled,
    'fullStatus：推論中 + 內建偵測');
  const pid = started.pid, usedPort = started.port;
  const stopped = await mgr.stop();
  ok(!stopped.running && stopped.stopped === 'llama', '停止回報');
  await new Promise(r => setTimeout(r, 200));
  ok(!pidAlive(pid), '停止後子程序消失');
  ok(await canBind(usedPort), '停止後埠釋放');
  blocker.close();

  /* ---------- strictPort 被佔用：報錯且不啟動 ---------- */
  const blocker2 = await bindPort(0);
  let err = null;
  try {
    await mgr.start({ kind: 'llama', modelPath, bundledDir, dir: modelDir,
      port: blocker2.address().port, strictPort: true, pollMs: 50 });
  } catch (e) { err = e; }
  ok(err && /已被其他服務佔用/.test(err.message), 'strictPort 被佔用報錯');
  ok(!mgr.status().running, 'strictPort 失敗後無推論在跑');
  blocker2.close();

  /* ---------- 埠競態早退 -> 換埠重試成功 ---------- */
  const retryDir = makeBundledDir(tmp, 'bundled-retry', ['bind-fail-once']);
  const retried = await mgr.start({
    kind: 'llama', modelPath, bundledDir: retryDir, dir: modelDir,
    port: 0, pollMs: 50, healthTimeoutMs: 15000
  });
  ok(retried.running && retried.port >= 1024, 'bind 失敗早退自動換埠重試成功');
  ok(fs.readFileSync(path.join(retryDir, 'spawn-count'), 'utf8') === '2',
    '重試確實 spawn 第二次');
  /* killSync 同步清理 */
  const pid2 = retried.pid;
  ok(mgr.killSync() === true, 'killSync 回報有殺子程序');
  await new Promise(r => setTimeout(r, 300));
  ok(!pidAlive(pid2) && !mgr.status().running, 'killSync 後子程序消失');

  /* ---------- 非埠錯誤早退：不重試、回 log ---------- */
  const failDir = makeBundledDir(tmp, 'bundled-fail', ['always-fail']);
  err = null;
  try {
    await mgr.start({ kind: 'llama', modelPath, bundledDir: failDir, dir: modelDir,
      port: 0, pollMs: 50, healthTimeoutMs: 15000 });
  } catch (e) { err = e; }
  ok(err && /out of memory/.test(err.message), '早退錯誤含 server log');
  ok(fs.readFileSync(path.join(failDir, 'spawn-count'), 'utf8') === '1',
    '非埠錯誤不重試');

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('\nv12 llama bundled test: ' + passed + ' passed');
})().catch(e => { console.error(e); process.exit(1); });
