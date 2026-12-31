/* #470 AI 對話富文字＋原始語言自動偵測＋貼上翻譯（Node） */
const assert = require('assert');
const Rich = require('../src/chat-rich-core.js');
const Llm = require('../src/llm-core.js');
const Google = require('../src/google-translate.js');
let pass = 0;
const queue=[]; function ok(name, fn) { queue.push([name,fn]); }

ok('來源裸網址變連結、尾標點剝離', () => {
  const b = Rich.parseChatRich('— 來源 —\n[1] 法規 https://moda.gov.tw/ACS/676。');
  const links = JSON.stringify(b);
  assert(links.includes('"t":"link"'));
  assert(links.includes('https://moda.gov.tw/ACS/676"'));
});
ok('Markdown 連結/粗體/清單/圖片', () => {
  const b = Rich.parseChatRich('**重點**\n- [法規](https://example.com/a)\n- ![圖](https://example.com/x.png)');
  const s = JSON.stringify(b);
  assert(s.includes('"t":"strong"') && s.includes('"t":"ul"'));
  assert(s.includes('"t":"image"') && s.includes('x.png'));
});
ok('惡意連結/HTML 不變連結', () => {
  const b = Rich.parseChatRich('[x](javascript:alert(1)) <script>alert(1)</script> [y](file:///etc/passwd)');
  const s = JSON.stringify(b);
  assert(!s.includes('"t":"link"'), s);
});
ok('圖片網址裸貼直接顯示、svg 不當圖片', () => {
  assert(Rich.isImageUrl('https://a.com/b.JPG?w=1'));
  assert(!Rich.isImageUrl('https://a.com/b.svg'));
  assert.strictEqual(Rich.safeImage('data:text/html;base64,PHNjcmlwdD4='), null);
  assert(Rich.safeImage('data:image/png;base64,iVBORw0KGgo='));
});
ok('表格與程式碼區塊', () => {
  const b = Rich.parseChatRich('| A | B |\n|---|---|\n| 1 | 2 |\n\n```\ncode <b>\n```');
  assert.strictEqual(b[0].t, 'table'); assert.strictEqual(b[1].t, 'code');
});
ok('原始語言自動偵測', () => {
  assert.strictEqual(Llm.detectLanguage('これは日本語の文章です。テストです。').code, 'ja');
  assert.strictEqual(Llm.detectLanguage('This is the document and it is for you').code, 'en');
  assert.strictEqual(Llm.detectLanguage('這是繁體中文的文件說明與內容').code, 'zh-TW');
  assert.strictEqual(Llm.detectLanguage('这是简体中文的文件说明与内容').code, 'zh-CN');
  assert.strictEqual(Llm.detectLanguage('Это русский текст для перевода').code, 'ru');
  assert.strictEqual(Llm.detectLanguage('한국어 문서입니다 번역해 주세요').code, 'ko');
  assert.strictEqual(Llm.detectLanguage('12345').code, 'auto');
});
ok('翻譯提示帶原始/目標語言', async () => {
  let seen = '';
  const r = await Llm.translate('Hello world, this is a test.',
    Llm.normalizeConfig({ llmSourceLang: 'auto', llmTargetLang: 'zh-TW' }),
    async (msgs) => { seen = msgs[0].content; return { text: '你好' }; });
  assert(seen.includes('原文是英文') && seen.includes('繁體中文'));
  assert.strictEqual(r.detectedLang, 'en');
});
ok('對話歷史保留圖片、送模型時剝除', () => {
  const img = 'data:image/jpeg;base64,/9j/abc';
  const trimmed = Llm.trimChatHistory([
    { role: 'user', content: '看圖', images: [img, 'javascript:x'] },
    { role: 'assistant', content: '好' }]);
  assert.deepStrictEqual(trimmed.history[0].images, [img]);
  const built = Llm.buildChatMessages(trimmed.history, '', 'zh-TW', 4000);
  assert(!JSON.stringify(built.messages).includes('data:image'));
});
ok('Google 翻譯解析/切段/mock 呼叫', async () => {
  const parsed = Google.parseGoogleTranslate(
    [[['譯文一', 'Hello', null, null, 3], ['譯文二', 'world']], null, 'en']);
  assert.strictEqual(parsed.text, '譯文一譯文二');
  assert.strictEqual(parsed.detectedLang, 'en');
  assert.strictEqual(Google.parseGoogleTranslate([null, null, 'en']), null);
  const chunks = Google.chunkForGoogle('段落。'.repeat(800), 1500);
  assert(chunks.length >= 2 && chunks.every(c => c.length <= 1501));
  let seenUrl = '', seenBody = '';
  const r = await Google.translateGoogle('Hello world', 'auto', 'zh-TW',
    async (url, opts) => { seenUrl = url; seenBody = opts.body;
      return { ok: true, json: async () =>
        [[['你好世界', 'Hello world']], null, 'en'] }; });
  assert(seenUrl.startsWith('https://translate.googleapis.com/') &&
    seenUrl.includes('sl=auto') && seenUrl.includes('tl=zh-TW'));
  assert(seenBody.includes(encodeURIComponent('Hello world')));
  assert.strictEqual(r.text, '你好世界');
  assert.strictEqual(r.detectedLang, 'en');
  await assert.rejects(
    () => Google.translateGoogle('hi', 'auto', 'auto', async () => ({})),
    /譯成語言/);
  await assert.rejects(
    () => Google.translateGoogle('hi', 'auto', 'en',
      async () => ({ ok: false, status: 429 })), /429/);
});
(async () => { for (const [name, fn] of queue) { await fn(); pass++;
  console.log('PASS ' + name); }
  console.log('\nai-chat-rich-470-test: ' + pass + ' passed'); })()
  .catch(e => { console.error(e); process.exit(1); });
