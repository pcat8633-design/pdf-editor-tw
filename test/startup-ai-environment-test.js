/* 啟動偵測 AI 系統環境：軟體一開就偵測顯卡/CPU/記憶體/llama 引擎，
   結果快取共用、不重跑；偵測中不誤報 CPU；無顯卡明說 CPU only。 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const M = require('../src/model-manager.js');
let n = 0;
const ok = (name, fn) => { fn(); n++; console.log('PASS ' + name); };

ok('buildAiEnvironment 有顯卡+GPU 後端可跑 GPU', () => {
  const env = M.buildAiEnvironment({
    gpus: [{ name: 'NVIDIA GeForce RTX 5070 Ti', vramBytes: 17179869184 }],
    system: { cpuModel: 'CPU X', cpuCores: 16, ramTotalBytes: 34359738368 },
    llamaServer: { found: true },
    llamaRuntime: { bundled: true, bundledHasGpu: true }
  });
  assert.strictEqual(env.detected, true);
  assert.strictEqual(env.hasGpu, true);
  assert.strictEqual(env.cpuOnly, false);
  assert.strictEqual(env.canRunGpu, true);
  assert.strictEqual(env.acceleration, 'gpu');
  assert.strictEqual(env.cpuCores, 16);
});

ok('buildAiEnvironment 無顯卡明說 CPU only', () => {
  const env = M.buildAiEnvironment({
    gpus: [],
    system: { cpuModel: 'CPU Y', cpuCores: 4, ramTotalBytes: 8589934592 },
    llamaServer: { found: true },
    llamaRuntime: { bundled: true, bundledHasGpu: true }
  });
  assert.strictEqual(env.hasGpu, false);
  assert.strictEqual(env.cpuOnly, true);
  assert.strictEqual(env.canRunGpu, false);
  assert.strictEqual(env.acceleration, 'cpu');
});

ok('啟動接線：Electron/Tauri/renderer 都在啟動時偵測', () => {
  const root = path.join(__dirname, '..');
  const main = fs.readFileSync(path.join(root, 'src/main.js'), 'utf8');
  assert.ok(main.includes('startAiEnvironmentDetection'),
    'Electron whenReady 背景偵測');
  const lib = fs.readFileSync(path.join(root, 'src-tauri/src/lib.rs'), 'utf8');
  assert.ok(lib.includes('start_startup_detection'),
    'Tauri setup 背景偵測');
  const renderer = fs.readFileSync(
    path.join(root, 'src/renderer/model-manager.js'), 'utf8');
  assert.ok(renderer.includes('detectAiEnvironmentAtStartup'),
    'renderer 啟動背景取得環境');
  assert.ok(renderer.includes('ai-environment-detected'),
    '偵測完成廣播供 AI 面板同步');
  assert.ok(renderer.includes('顯示卡偵測中'),
    '偵測中明說，不誤報未偵測到顯示卡');
  const modelsRs = fs.readFileSync(
    path.join(root, 'src-tauri/core-lib/src/models.rs'), 'utf8');
  assert.ok(modelsRs.includes('start_ai_environment_detection'));
  assert.ok(modelsRs.includes('"aiEnvironment"'));
});

(async () => {
  // 偵測只跑一次：execFileImpl 注入假 PowerShell，計數呼叫次數
  let calls = 0;
  const execFileImpl = (file, args, opts, cb) => {
    calls++;
    assert.strictEqual(opts.windowsHide, true, '不彈命令視窗');
    setTimeout(() => cb(null, 'NVIDIA GeForce RTX 5070 Ti|17179869184\n', ''), 20);
  };
  const opts = { platform: 'win32', execFileImpl, dir: __dirname,
    bundledDir: '', system: { cpuModel: 'CPU X', cpuCores: 8,
      ramTotalBytes: 17179869184 } };
  const p1 = M.startAiEnvironmentDetection(opts);
  assert.strictEqual(M.aiEnvironmentState().detecting, true,
    '偵測中狀態明說');
  const p2 = M.detectAiEnvironment(opts);
  assert.strictEqual(p1, p2, '進行中偵測共用同一份，不重跑');
  const env = await p1;
  assert.strictEqual(env.hasGpu, true);
  assert.strictEqual(M.aiEnvironmentState().detecting, false);
  assert.strictEqual(M.aiEnvironmentState().detected, true);
  const again = await M.detectAiEnvironment(opts);
  assert.strictEqual(again, env, '結果快取共用');
  assert.strictEqual(calls, 1, 'PowerShell 只跑一次');
  n++; console.log('PASS 啟動偵測只跑一次、快取共用、不彈命令視窗');

  // fullStatus 共用啟動偵測結果，不再重跑
  const mgr = M.createInferenceManager({
    fetchImpl: async () => { throw new Error('no ollama'); } });
  const status = await mgr.fullStatus(opts);
  assert.strictEqual(status.aiEnvironment, env);
  assert.strictEqual(status.gpus.length, 1);
  assert.strictEqual(status.aiEnvironmentDetecting, false);
  assert.strictEqual(calls, 1, '打開模型管理不重跑偵測');
  n++; console.log('PASS fullStatus 共用啟動偵測結果');

  console.log('ALL PASS ' + n + '/' + n);
})().catch(e => { console.error('FAIL', e); process.exit(1); });
