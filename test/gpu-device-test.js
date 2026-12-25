/* GPU/CPU 裝置選擇：偵測解析、resolve、啟動參數、Vulkan runtime 規格、
   缺 GPU 後端明確報錯（不假裝 GPU）。 */
const assert = require('assert');
const fs = require('fs'); const os = require('os'); const path = require('path');
const M = require('../src/model-manager.js');
let n = 0; const ok = (name, fn) => { fn(); n++; console.log('PASS ' + name); };

ok('parseGpuList 多 GPU + 過濾虛擬顯示', () => {
  const g = M.parseGpuList('NVIDIA GeForce RTX 4060|8589934592\r\n' +
    'Intel(R) UHD Graphics|1073741824\nMicrosoft Basic Display Adapter|\n');
  assert.strictEqual(g.length, 2);
  assert.strictEqual(g[0].device, 'Vulkan0');
  assert.strictEqual(g[1].name, 'Intel(R) UHD Graphics');
  assert.strictEqual(g[0].vramBytes, 8589934592);
});
ok('VRAM 16GB 不截斷（qwMemorySize 優先於 AdapterRAM）', () => {
  const g = M.parseGpuList('NVIDIA GeForce RTX 5070 Ti|17179869184');
  assert.strictEqual(g[0].vramBytes, 17179869184);
  assert.ok(M.GPU_DETECT_SCRIPT.includes('qwMemorySize'));
});
ok('resolveDevice 預設 auto 有 GPU 用 GPU', () => {
  const d = M.resolveDevice({}, [{ name: 'A' }, { name: 'B' }]);
  assert.deepStrictEqual([d.device, d.gpuIndex, d.gpuLayers], ['gpu', 0, 999]);
});
ok('resolveDevice 指定第二顆 GPU + layers', () => {
  const d = M.resolveDevice({ deviceMode: 'gpu', gpuIndex: 1, gpuLayers: 20 },
    [{ name: 'A' }, { name: 'B' }]);
  assert.deepStrictEqual([d.device, d.gpuIndex, d.gpuLayers, d.gpuName],
    ['gpu', 1, 20, 'B']);
});
ok('resolveDevice CPU / 無 GPU 提示', () => {
  assert.strictEqual(M.resolveDevice({ deviceMode: 'cpu' }, [{ name: 'A' }]).device, 'cpu');
  const d = M.resolveDevice({ deviceMode: 'gpu' }, []);
  assert.strictEqual(d.device, 'cpu');
  assert.ok(d.note.includes('未偵測到 GPU'));
});
ok('buildLlamaArgs GPU/CPU 參數白名單', () => {
  const g = M.buildLlamaArgs('m.gguf', 8080, null,
    { device: 'gpu', gpuIndex: 1, gpuLayers: 999 });
  assert.ok(g.includes('--device') && g.includes('Vulkan1'));
  assert.ok(g.includes('--n-gpu-layers') && g.includes('999'));
  const c = M.buildLlamaArgs('m.gguf', 8080, null, { device: 'cpu' });
  assert.ok(c.includes('--n-gpu-layers') && c[c.length - 1] === '0');
  assert.ok(!c.includes('--device'));
});
ok('#98 GPU 版內建隨包（vendor 含 ggml-vulkan.dll）', () => {
  const vendor = path.join(__dirname, '..', 'vendor', 'llama.cpp');
  assert.ok(fs.existsSync(path.join(vendor, 'ggml-vulkan.dll')),
    'vendor/llama.cpp/ggml-vulkan.dll 存在');
  assert.ok(fs.statSync(path.join(vendor, 'ggml-vulkan.dll')).size > 1000000);
  const info = M.llamaRuntimeInfo('/tmp/models', { bundledDir: vendor });
  assert.strictEqual(info.bundledHasGpu, true);
  assert.strictEqual(info.vulkan.installed, true);
  assert.strictEqual(info.vulkan.bundled, true);
  assert.strictEqual(M.LLAMA_RUNTIME.assetName,
    'llama-b13642-bin-win-vulkan-x64.zip');
  const fetchScript = require('../scripts/fetch-llama-server.js');
  assert.ok(fetchScript.BUNDLED_FILES.includes('ggml-vulkan.dll'));
  assert.strictEqual(fetchScript.RUNTIME.assetName,
    'llama-b13642-bin-win-vulkan-x64.zip');
  const manifest = JSON.parse(fs.readFileSync(
    path.join(vendor, 'manifest.json'), 'utf8'));
  assert.ok(manifest.files['ggml-vulkan.dll']);
  assert.strictEqual(manifest.assetName,
    'llama-b13642-bin-win-vulkan-x64.zip');
});
ok('Vulkan runtime 規格（官方包已核實）', () => {
  assert.strictEqual(M.LLAMA_RUNTIME_VULKAN.assetName,
    'llama-b13642-bin-win-vulkan-x64.zip');
  assert.strictEqual(M.LLAMA_RUNTIME_VULKAN.sha256,
    'bc28e0f0d391e16449a807cea6ff3ab49b036aaab85c621f5e629d81a30db3b8');
  assert.ok(M.llamaRuntimeDir('/m', 'vulkan').endsWith('llama.cpp-b13642-vulkan'));
});
ok('systemSpecs 回 RAM/CPU/磁碟規格', () => {
  const s = M.systemSpecs(os.tmpdir());
  assert.ok(s.ramTotalBytes > 0 && s.cpuCores >= 1);
  assert.ok(s.diskFreeBytes === null || s.diskFreeBytes >= 0);
});
(async () => {
  // 缺 GPU 後端：start 必須明確報錯 gpu-runtime-missing，不啟動 CPU 冒充
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gpu-test-'));
  const model = path.join(dir, 'm.gguf'); fs.writeFileSync(model, 'x');
  const mgr = M.createInferenceManager({ fetchImpl: async () => { throw new Error('no'); } });
  const cpuDir = path.join(dir, 'cpu'); fs.mkdirSync(cpuDir);
  const fakeServer = path.join(cpuDir, 'llama-server.exe');
  fs.writeFileSync(fakeServer, 'fake');
  fs.writeFileSync(path.join(cpuDir, 'ggml-cpu-x64.dll'), 'fake');
  assert.strictEqual(M.serverHasGpuBackend(fakeServer), false);
  let err = null;
  try {
    await mgr.start({ kind: 'llama', modelPath: model, dir,
      bundledDir: '', serverPath: fakeServer, deviceMode: 'gpu',
      gpus: [{ name: 'Fake GPU' }] });
  } catch (e) { err = e; }
  assert.ok(err && err.code === 'gpu-runtime-missing', err && err.message);
  n++; console.log('PASS 缺 GPU 後端不假裝啟動 — ' + err.message.slice(0, 60));
  console.log('ALL PASS ' + n + '/' + n);
})().catch(e => { console.error('FAIL', e); process.exit(1); });
