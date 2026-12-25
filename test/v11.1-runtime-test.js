/* v11.1 llama-server 一鍵取得測試（mock，不連外網、不執行真 llama-server）：
   缺失偵測 → mock 官方 zip 下載（進度/取消/SHA-256 不符）→ 解壓白名單
   → runtime 路徑偵測 → 啟動指令組裝（mock spawn + mock /health）。
   官方固定版資產（b13642 / URL / SHA-256）另以實際下載核實，見 RELEASE-v11.1.md。 */
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { EventEmitter } = require('events');
const MM = require('../src/model-manager.js');

let passed = 0;
function ok(cond, name) { assert(cond, name); passed++; console.log('ok -', name); }

/* 最小 ZIP 產生器（deflate），供 mock 官方包 */
function crc32(buf) {
  let table = crc32.table;
  if (!table) {
    table = crc32.table = [];
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (const b of buf) crc = table[(crc ^ b) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
function makeZip(entries) {
  const locals = [], centrals = [];
  let offset = 0;
  for (const [name, text] of entries) {
    const data = Buffer.from(text);
    const comp = zlib.deflateRawSync(data);
    const nameBuf = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc32(data), 14);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    locals.push(local, nameBuf, comp);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc32(data), 16);
    central.writeUInt32LE(comp.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);
    offset += 30 + nameBuf.length + comp.length;
  }
  const centralSize = centrals.reduce((n, b) => n + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...centrals, eocd]);
}

function freePort() {
  return new Promise(resolve => {
    const s = http.createServer();
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => resolve(p));
    });
  });
}

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'v11.1-runtime-test-'));
  const modelsDir = path.join(tmp, 'models');
  fs.mkdirSync(modelsDir, { recursive: true });

  /* 固定版資訊完整（實際資產已於交付前下載核實） */
  ok(MM.LLAMA_RUNTIME.version === 'b13642' &&
     MM.LLAMA_RUNTIME.url ===
       'https://github.com/ggml-org/llama.cpp/releases/download/b13642/llama-b13642-bin-win-vulkan-x64.zip' &&
     /^[0-9a-f]{64}$/.test(MM.LLAMA_RUNTIME.sha256) &&
     MM.LLAMA_RUNTIME.license === 'MIT',
    '固定版 b13642 / 官方 URL / SHA-256 / MIT 授權');
  ok(MM.isRuntimeEntry('llama-server.exe') && MM.isRuntimeEntry('ggml.dll') &&
     MM.isRuntimeEntry('LICENSE-LLVM-OpenMP') &&
     !MM.isRuntimeEntry('llama-cli.exe') && !MM.isRuntimeEntry('../evil.dll') &&
     !MM.isRuntimeEntry('sub/llama.dll'),
    '解壓白名單（server+DLL+授權，擋其他 exe 與路徑穿越）');

  /* 缺失偵測 */
  const missing = MM.detectLlamaServer({ dir: modelsDir, env: { PATH: '' }, platform: 'win32', bundledDir: '' });
  ok(!missing.found, '缺 llama-server 時偵測 found=false');
  ok(!MM.llamaRuntimeInfo(modelsDir, { bundledDir: '' }).installed, 'runtime 尚未安裝');

  /* mock 官方 zip */
  const zip = makeZip([
    ['llama-server.exe', 'MZ-fake-server'],
    ['llama-server-impl.dll', 'impl'],
    ['llama-common.dll', 'common'],
    ['llama.dll', 'llama'],
    ['mtmd.dll', 'mtmd'],
    ['ggml.dll', 'ggml'],
    ['ggml-base.dll', 'base'],
    ['libomp.dll', 'omp'],
    ['ggml-vulkan.dll', 'vulkan'],
    ['ggml-cpu-x64.dll', 'cpu'],
    ['LICENSE-LLVM-OpenMP', 'license text'],
    ['llama-cli.exe', 'should-not-extract'],
    ['../evil.dll', 'should-not-extract']
  ]);
  const sha = crypto.createHash('sha256').update(zip).digest('hex');
  let slowMode = false;
  const server = http.createServer((req, res) => {
    if (slowMode) {
      res.writeHead(200, { 'Content-Length': zip.length });
      res.write(zip.subarray(0, 10));
      return; /* 不結束，等取消 */
    }
    res.writeHead(200, { 'Content-Length': zip.length });
    res.end(zip);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const url = 'http://127.0.0.1:' + server.address().port + '/llama.zip';

  /* SHA-256 不符 → 明確失敗且不留下半套 */
  let shaErr = null;
  try {
    await MM.installLlamaRuntime({ dir: modelsDir, url, sha256: '0'.repeat(64), sizeBytes: zip.length, bundledDir: '' });
  } catch (e) { shaErr = e; }
  ok(shaErr && /SHA-256 不符/.test(shaErr.message), 'SHA-256 不符回中文錯誤');
  ok(!fs.existsSync(MM.llamaRuntimeServerPath(modelsDir)), 'SHA 不符不留下 llama-server');

  /* 取消 */
  slowMode = true;
  const cancelPromise = MM.installLlamaRuntime({
    id: 'runtime-cancel-1', dir: modelsDir, url, sha256: sha, sizeBytes: zip.length, bundledDir: ''
  });
  await new Promise(r => setTimeout(r, 150));
  ok(MM.cancelDownload('runtime-cancel-1'), '可取消 runtime 下載');
  let cancelErr = null;
  try { await cancelPromise; } catch (e) { cancelErr = e; }
  ok(cancelErr && /取消/.test(cancelErr.message), '取消回中文訊息');
  slowMode = false;

  /* 正常下載 → 解壓 → 路徑設定 */
  const progress = [];
  const installed = await MM.installLlamaRuntime({
    id: 'runtime-1', dir: modelsDir, url, sha256: sha, sizeBytes: zip.length, bundledDir: '',
    onProgress: p => progress.push(p)
  });
  ok(installed.path === MM.llamaRuntimeServerPath(modelsDir) &&
     fs.existsSync(installed.path), '下載完成路徑指向 runtime/llama-server.exe');
  ok(installed.extracted.includes('llama-server.exe') &&
     installed.extracted.includes('llama-server-impl.dll') &&
     installed.extracted.includes('LICENSE-LLVM-OpenMP') &&
     !installed.extracted.includes('llama-cli.exe'),
    '只解出 server+相依 DLL+授權檔');
  ok(!fs.existsSync(path.join(tmp, 'evil.dll')) &&
     !fs.existsSync(path.join(installed.runtimeDir, 'llama-cli.exe')),
    '路徑穿越與其他工具 exe 未解出');
  const notice = fs.readFileSync(path.join(installed.runtimeDir, 'llama.cpp-NOTICE.txt'), 'utf8');
  ok(/ggml-org\/llama\.cpp/.test(notice) && /MIT/.test(notice) &&
     notice.includes(MM.LLAMA_RUNTIME.sha256), 'runtime 目錄含來源/授權/SHA 說明');
  ok(progress.some(p => p.kind === 'llama-runtime' && p.percent === 100),
    '下載進度回報到 100%');
  const detected = MM.detectLlamaServer({ dir: modelsDir, env: { PATH: '' }, platform: 'win32', bundledDir: '' });
  ok(detected.found && detected.path === installed.path && /一鍵下載/.test(detected.source),
    '安裝後偵測找到 runtime 路徑');
  const again = await MM.installLlamaRuntime({ dir: modelsDir, url, sha256: sha, bundledDir: '' });
  ok(again.alreadyInstalled && again.path === installed.path, '重複安裝直接回已安裝');

  /* 啟動指令組裝 + mock spawn 啟動已下載 GGUF */
  const modelPath = path.join(modelsDir, 'test.gguf');
  fs.writeFileSync(modelPath, 'GGUF-fake');
  ok(JSON.stringify(MM.buildLlamaArgs(modelPath, 18080, [])) ===
     JSON.stringify(['--model', modelPath, '--host', '127.0.0.1', '--port', '18080']),
    '啟動指令組裝 --model/--host/--port');
  const port = await freePort();
  let healthServer = null, spawned = null;
  const fakeSpawn = (cmd, args) => {
    spawned = { cmd, args };
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.pid = 777;
    healthServer = http.createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"status":"ok"}');
    });
    healthServer.listen(port, '127.0.0.1');
    child.kill = () => {
      if (healthServer) healthServer.close();
      setImmediate(() => child.emit('exit', 0));
      return true;
    };
    return child;
  };
  const mgr = MM.createInferenceManager({ spawnImpl: fakeSpawn });
  const started = await mgr.start({
    kind: 'llama', modelPath, dir: modelsDir, serverPath: '', bundledDir: '',
    port, pollMs: 50, healthTimeoutMs: 10000
  });
  ok(started.running && spawned.cmd === installed.path &&
     spawned.args.includes(modelPath) && spawned.args.includes(String(port)),
    '未填路徑也能用一鍵下載的 llama-server 啟動 GGUF（mock spawn）');
  await mgr.stop();

  /* 缺失時啟動錯誤指向一鍵下載按鈕 */
  const emptyDir = path.join(tmp, 'empty-models');
  fs.mkdirSync(emptyDir, { recursive: true });
  const mgr2 = MM.createInferenceManager({ spawnImpl: fakeSpawn });
  let missingErr = null;
  try {
    await mgr2.start({ kind: 'llama', modelPath, dir: emptyDir, serverPath: '', bundledDir: '', port });
  } catch (e) { missingErr = e; }
  /* 注意：本機 PATH 若真有 llama-server 會改走 PATH，此處只驗錯誤文案或已啟動 */
  ok(!missingErr || /一鍵下載 llama-server/.test(missingErr.message),
    '缺失時錯誤訊息指向一鍵下載按鈕');
  if (!missingErr) await mgr2.stop();

  /* 接線靜態檢查（兩後端行為一致） */
  const root = path.join(__dirname, '..');
  const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');
  ok(read('src/preload.js').includes('modelRuntimeInstall'), 'preload modelRuntimeInstall');
  ok(read('src/renderer/bridge.js').includes('modelRuntimeInstall') &&
     read('src/renderer/bridge.js').includes('model_runtime_install'), 'bridge 對映 model_runtime_install');
  ok(read('src/main.js').includes("'model-runtime-install'"), 'main IPC model-runtime-install');
  ok(read('src-tauri/src/commands.rs').includes('pub async fn model_runtime_install'),
    'Tauri command model_runtime_install');
  ok(read('src-tauri/src/lib.rs').includes('commands::model_runtime_install'),
    'lib.rs 註冊 model_runtime_install');
  const ui = read('src/renderer/model-manager.js');
  ok(ui.includes('一鍵下載 llama-server') && ui.includes('installRuntime') &&
     ui.includes('llamaServerPath = r.path'), 'UI 一鍵下載按鈕 + 自動填路徑');
  const rust = read('src-tauri/core-lib/src/models.rs');
  ok(rust.includes(MM.LLAMA_RUNTIME.sha256) && rust.includes('b13642'),
    'Rust 與 JS 固定版/雜湊一致');

  server.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('\nv11.1 llama-server 一鍵取得測試通過 ' + passed + ' 項');
})().catch(e => { console.error(e); process.exit(1); });
