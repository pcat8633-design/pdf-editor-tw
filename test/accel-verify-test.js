/* #449 加速速度驗證：同模型同問題開/不開比 tok/s。
   快->保留；慢->換 n-max 再測；換了還慢->自動關加速；快取不重測。 */
'use strict';
const fs = require('fs'); const os = require('os'); const path = require('path');
const { EventEmitter } = require('events');
process.env.HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'accel-home-'));
const Core = require('../src/accel-verify-core.js');
const MM = require('../src/model-manager.js');
let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log('  ok', n); }
  else { fail++; console.log('  FAIL', n); } };

ok(Core.decide({ off: { tokPerSec: 50 }, on: { tokPerSec: 80 } }).action === 'keep', '快保留');
ok(Core.decide({ off: { tokPerSec: 50 }, on: { tokPerSec: 51 } }).action === 'tune', '沒明顯快換參數');
ok(Core.decide({ off: { tokPerSec: 50 }, on: { tokPerSec: 40 },
  tuned: { tokPerSec: 60 } }).nMax === 5, '換參數快保留 n-max 5');
ok(Core.decide({ off: { tokPerSec: 50 }, on: { tokPerSec: 40 },
  tuned: { tokPerSec: 45 } }).action === 'disable', '換了還慢關閉');
ok(Core.tokensPerSecond({ timings: { predicted_per_second: 42 } }, 999).tokPerSec === 42,
  '速度以 llama.cpp timings 為準');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'accel-'));
const serverDir = path.join(tmp, 'llama.cpp'); fs.mkdirSync(serverDir);
const serverPath = path.join(serverDir, 'llama-server.exe');
fs.writeFileSync(serverPath, 'MZ');
for (const f of MM.LLAMA_CORE_FILES.concat(['ggml-cpu-x64.dll']))
  fs.writeFileSync(path.join(serverDir, f), 'dll');
const modelPath = path.join(tmp, 'main.gguf'); fs.writeFileSync(modelPath, 'GGUF');
const draftPath = path.join(tmp, 'mtp-draft.gguf'); fs.writeFileSync(draftPath, 'GGUF');

function makeMgr(speeds) {
  const calls = []; let curArgs = []; let spawned=false;
  const spawnImpl = (exe, args) => {
    calls.push(args); curArgs = args; spawned=true;
    const c = new EventEmitter();
    c.stdout = new EventEmitter(); c.stderr = new EventEmitter(); c.pid = 1;
    c.kill = () => { spawned=false; setImmediate(() => c.emit('exit', 0, null)); return true; };
    return c;
  };
  const fetchImpl = async (url) => {
    if (String(url).includes('/v1/chat/completions')) {
      const nMax = curArgs[curArgs.indexOf('--spec-draft-n-max') + 1];
      const key = !curArgs.includes('--model-draft') ? 'off'
        : (nMax === '5' ? 'tuned' : 'on');
      return { ok: true, json: async () => ({
        timings: { predicted_per_second: speeds[key], predicted_n: 160 },
        usage: { completion_tokens: 160 } }) };
    }
    return { ok: spawned, json: async () => ({}) };
  };
  return { mgr: MM.createInferenceManager({ spawnImpl, fetchImpl }), calls };
}
const base = { kind: 'llama', modelPath, draftPath, serverPath, dir: tmp,
  port: 0, healthTimeoutMs: 5000, pollMs: 10, gpus: [], deviceMode: 'cpu' };

(async () => {
  /* 慢 -> 換參數還慢 -> 自動關加速，最終啟動不帶 draft */
  let { mgr, calls } = makeMgr({ on: 40, off: 50, tuned: 45 });
  let r = await mgr.start(Object.assign({}, base, { accelVerifyForce: true }));
  ok(r.accelVerify.action === 'disable', '慢自動關加速：' + r.accelVerify.reason);
  ok(!calls[calls.length - 1].includes('--model-draft'), '最終不用加速啟動');
  ok(calls.some(a => a[a.indexOf('--spec-draft-n-max') + 1] === '5'), '有關之前先換參數測');
  await mgr.stop();
  /* 快取：同組合再啟動直接不用加速，不重測 */
  ({ mgr, calls } = makeMgr({ on: 40, off: 50, tuned: 45 }));
  r = await mgr.start(Object.assign({}, base));
  ok(calls.length === 1 && !calls[0].includes('--model-draft') &&
    r.accelVerify.cached, '快取結論直接套用不重測');
  await mgr.stop();
  /* 快 -> 保留加速 */
  fs.rmSync(path.join(process.env.HOME, '.pdf-editor-tw-hardware.json'),
    { force: true });
  ({ mgr, calls } = makeMgr({ on: 90, off: 50, tuned: 60 }));
  r = await mgr.start(Object.assign({}, base, { accelVerifyForce: true }));
  ok(r.accelVerify.action === 'keep' &&
    calls[calls.length - 1].includes('--model-draft'), '快保留加速');
  await mgr.stop();
  console.log(pass + ' pass / ' + fail + ' fail');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
