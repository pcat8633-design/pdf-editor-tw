/* v10 核心測試：LLM 兩引擎（OpenAI 相容 API / 本機 Ollama）mock server、
   總結分段合併、翻譯段落保留、串流解析、錯誤處理、金鑰不進 log/錯誤、
   偏好設定 AI 分類、Tauri 前端組裝產物檢查。 */
const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const Llm = require('../src/llm-core.js');
const LlmNode = require('../src/llm-node.js');
const V8 = require('../src/v8-core.js');

let passed = 0;
function ok(cond, name) { assert(cond, name); passed++; console.log('ok -', name); }

const SECRET = 'sk-testsecret123456';
const captured = { logs: [] };
const origLog = console.log;
console.log = (...args) => { captured.logs.push(args.join(' ')); origLog(...args); };

function startMock(handler) {
  return new Promise(resolve => {
    const requests = [];
    const server = http.createServer((req, res) => {
      let body = '';
      req.on('data', d => { body += d; });
      req.on('end', () => {
        requests.push({ method: req.method, url: req.url,
          headers: req.headers, body: body ? JSON.parse(body) : null });
        handler(req, res, requests[requests.length - 1].body);
      });
    });
    server.listen(0, '127.0.0.1', () =>
      resolve({ server, requests, base: 'http://127.0.0.1:' + server.address().port }));
  });
}

(async () => {
  /* ---------- 設定正規化 / 驗證 ---------- */
  const def = Llm.normalizeConfig({});
  ok(def.engine === 'ollama' && def.ollamaUrl === 'http://localhost:11434',
    '預設引擎本機 Ollama + 預設端點');
  ok(Llm.validateConfig(def).includes('模型名'), '未填 Ollama 模型名給中文錯誤');
  const apiNoKey = Llm.normalizeConfig({ llmEngine: 'api', llmApiModel: 'm' });
  ok(Llm.validateConfig(apiNoKey).includes('金鑰'), 'API 未填金鑰給中文錯誤');
  ok(Llm.languageLabel('zh-TW') === '繁體中文（台灣用語）', '預設目標語言繁中台灣用語');

  /* ---------- 分段 ---------- */
  const longText = Array.from({ length: 10 }, (_, i) =>
    '第' + (i + 1) + '段。' + '內容'.repeat(400)).join('\n\n');
  const chunks = Llm.chunkText(longText, 2000);
  ok(chunks.length > 1 && chunks.every(c => c.length <= 2000),
    '長文件分段且每段不超過上限: ' + chunks.length + ' 段');

  /* ---------- Ollama mock：NDJSON 串流總結（分段+合併） ---------- */
  const ollama = await startMock((req, res, body) => {
    assert.strictEqual(req.url, '/api/chat');
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
    const isMerge = body.messages[1].content.includes('段總結');
    const reply = isMerge ? '合併總結：主旨與重點。' : '段落總結。';
    res.write(JSON.stringify({ message: { role: 'assistant', content: reply.slice(0, 3) }, done: false }) + '\n');
    res.end(JSON.stringify({ message: { role: 'assistant', content: reply.slice(3) }, done: true }) + '\n');
  });
  const ollamaCfg = Llm.normalizeConfig({
    llmEngine: 'ollama', llmOllamaUrl: ollama.base,
    llmOllamaModel: 'test-model', llmChunkChars: 2000
  });
  const progress = [];
  const deltas = [];
  const summary = await Llm.summarize(longText, ollamaCfg,
    (messages, opts) => LlmNode.chat(ollamaCfg, messages, opts),
    p => progress.push(p.stage), d => deltas.push(d));
  ok(summary.text.includes('合併總結'), 'Ollama 分段總結後合併: ' + summary.text);
  ok(summary.chunks > 1 && ollama.requests.length === summary.chunks + 1,
    '分段數+1 次合併呼叫: ' + ollama.requests.length);
  ok(progress.includes('merge'), '進度回呼含合併階段');
  ok(deltas.join('').length > 0, '串流 delta 有逐段回呼');
  ok(ollama.requests[0].body.model === 'test-model' &&
     ollama.requests[0].body.stream === true, 'Ollama 請求 body 正確');
  ok(!ollama.requests[0].headers.authorization, 'Ollama 請求不帶金鑰標頭');
  ollama.server.close();

  /* ---------- API mock：SSE 串流翻譯（段落保留） ---------- */
  const api = await startMock((req, res, body) => {
    assert.strictEqual(req.url, '/v1/chat/completions');
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    const src = body.messages[1].content;
    const reply = '譯文：' + src.slice(0, 12);
    res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: reply.slice(0, 4) } }] }) + '\n\n');
    res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: reply.slice(4) } }] }) + '\n\n');
    res.end('data: [DONE]\n\n');
  });
  const apiCfg = Llm.normalizeConfig({
    llmEngine: 'api', llmApiBaseUrl: api.base + '/v1',
    llmApiKey: SECRET, llmApiModel: 'test-model', llmChunkChars: 2000
  });
  const translated = await Llm.translate('第一段原文。\n\n第二段原文。', apiCfg,
    (messages, opts) => LlmNode.chat(apiCfg, messages, opts));
  ok(translated.text.startsWith('譯文：'), 'API SSE 翻譯回應解析: ' + translated.text);
  ok(api.requests[0].headers.authorization === 'Bearer ' + SECRET,
    'API 請求帶 Authorization 標頭');
  ok(api.requests[0].body.messages[0].content.includes('繁體中文（台灣用語）'),
    '翻譯提示指定繁中台灣用語且保留段落');
  api.server.close();

  /* ---------- 非串流回應 ---------- */
  const plain = await startMock((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ message: { role: 'assistant', content: '正常' }, done: true }));
  });
  const plainCfg = Llm.normalizeConfig({
    llmEngine: 'ollama', llmOllamaUrl: plain.base,
    llmOllamaModel: 'test-model', llmStream: false
  });
  const test = await LlmNode.testConnection(plainCfg);
  ok(test.ok && test.reply === '正常', '非串流連線測試');
  plain.server.close();

  /* ---------- 錯誤處理 ---------- */
  const unauthorized = await startMock((req, res) => {
    res.writeHead(401, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: { message: 'bad key ' + SECRET } }));
  });
  const badCfg = Llm.normalizeConfig({
    llmEngine: 'api', llmApiBaseUrl: unauthorized.base + '/v1',
    llmApiKey: SECRET, llmApiModel: 'test-model'
  });
  let err401 = null;
  try { await LlmNode.chat(badCfg, [{ role: 'user', content: 'hi' }]); }
  catch (e) { err401 = e; }
  ok(err401 && err401.status === 401 && err401.message.includes('驗證失敗'),
    '401 翻成中文驗證失敗說明');
  ok(err401 && !err401.message.includes(SECRET), '401 錯誤訊息不含金鑰');
  unauthorized.server.close();

  const notFound = await startMock((req, res) => {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'model not found' }));
  });
  const nfCfg = Llm.normalizeConfig({
    llmEngine: 'ollama', llmOllamaUrl: notFound.base, llmOllamaModel: 'nope'
  });
  let err404 = null;
  try { await LlmNode.chat(nfCfg, [{ role: 'user', content: 'hi' }]); }
  catch (e) { err404 = e; }
  ok(err404 && err404.message.includes('ollama pull'), 'Ollama 404 提示先 pull 模型');
  notFound.server.close();

  /* 連不上 Ollama（綁 port 後釋放） */
  const dead = await startMock((req, res) => res.end());
  const deadBase = dead.base;
  await new Promise(r => dead.server.close(r));
  const deadCfg = Llm.normalizeConfig({
    llmEngine: 'ollama', llmOllamaUrl: deadBase, llmOllamaModel: 'test-model'
  });
  let errConn = null;
  try { await LlmNode.chat(deadCfg, [{ role: 'user', content: 'hi' }]); }
  catch (e) { errConn = e; }
  ok(errConn && errConn.message.includes('連不上本機 Ollama') &&
     errConn.message.includes('ollama.com'), '連不上 Ollama 給安裝/啟動指引');

  /* ---------- 金鑰不進 log ---------- */
  ok(!captured.logs.join('\n').includes(SECRET), '全部 log 不含 API 金鑰');
  ok(Llm.redactKey('Bearer ' + SECRET, SECRET) === 'Bearer ***', 'redactKey 遮罩');

  /* ---------- 偏好設定 AI 分類 ---------- */
  const aiCat = V8.PREF_CATEGORIES.find(c => c.id === 'ai');
  ok(!!aiCat && aiCat.settings.length === 13, '偏好設定新增 AI / LLM 分類（13 項，含搜尋 API）');
  ok(V8.PREF_CATEGORIES.length === 37, '偏好設定共 37 類');
  const defaults = V8.prefDefaults();
  ok(defaults.llmEngine === 'ollama' && defaults.llmApiKey === '' &&
     defaults.llmOllamaUrl === 'http://localhost:11434', 'AI 偏好預設值正確');
  const merged = V8.mergePrefs({ llmApiKey: SECRET });
  ok(merged.llmApiKey === SECRET, '金鑰保存在本機偏好（匯出時由 UI 排除）');

  /* ---------- Tauri 結構檔案 ---------- */
  const root = path.join(__dirname, '..');
  for (const rel of ['src-tauri/Cargo.toml', 'src-tauri/tauri.conf.json',
    'src-tauri/src/main.rs', 'src-tauri/src/lib.rs', 'src-tauri/src/commands.rs',
    'src-tauri/core-lib/Cargo.toml', 'src-tauri/core-lib/src/lib.rs',
    'src-tauri/core-lib/src/llm.rs', 'src-tauri/core-lib/src/ops.rs',
    'src-tauri/capabilities/default.json', 'src/renderer/bridge.js',
    'src/renderer/v10.js', 'scripts/prepare-tauri-frontend.js']) {
    ok(fs.existsSync(path.join(root, rel)), '存在 ' + rel);
  }
  const conf = JSON.parse(fs.readFileSync(path.join(root, 'src-tauri/tauri.conf.json'), 'utf8'));
  ok(conf.version === require('../package.json').version && conf.app.withGlobalTauri === true,
    'tauri.conf.json 版本與 package.json 一致 + global Tauri');
  const commands = fs.readFileSync(path.join(root, 'src-tauri/src/commands.rs'), 'utf8');
  for (const name of ['rust_engine', 'llm_chat', 'llm_test', 'read_file_base64',
    'write_file_base64', 'save_overwrite', 'store_get', 'store_set', 'pending_open'])
    ok(commands.includes('pub fn ' + name) || commands.includes('pub async fn ' + name),
      'Tauri command ' + name);

  console.log = origLog;
  console.log('\nv10 測試通過 ' + passed + ' 項');
})().catch(e => { console.error(e); process.exit(1); });
