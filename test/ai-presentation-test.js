/* AI 製作簡報核心：大綱提示/解析/退路/pptx 產生（mock，不需模型）。 */
const C = require('../src/ai-presentation-core.js');
const JSZip = require('jszip');
let pass = 0, fail = 0;
const check = (n, ok, d) => { ok ? pass++ : fail++;
  console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? ' — ' + d : '')); };

check('頁數夾限', C.clampPages(1) === 3 && C.clampPages(99) === 30 &&
  C.clampPages(10) === 10);
const msgs = C.buildOutlineMessages({ type: 'teaching', slideCount: 8,
  docName: '手冊.pdf', text: '【第 1 頁】安全檢查' });
check('提示詞含類型流程與頁數', msgs[0].content.includes('教學簡報') &&
  msgs[0].content.includes('共 8 頁') && msgs[1].content.includes('安全檢查'));
const msgs2 = C.buildOutlineMessages({ type: 'teaching', slideCount: 8,
  docName: '手冊.pdf', text: '內容', userPrompt: '強調安全，適合新手',
  templateLabel: '工程藍圖' });
check('使用者提示詞與範本風格進提示', msgs2[0].content.includes('使用者提示') &&
  msgs2[0].content.includes('強調安全，適合新手') &&
  msgs2[0].content.includes('工程藍圖'));
check('36 範本 6 分類各 6 種', C.TEMPLATES.length === 36 &&
  C.TEMPLATE_CATEGORIES.length === 6 &&
  C.TEMPLATE_CATEGORIES.every(c =>
    C.TEMPLATES.filter(t => t.category === c.id).length === 6) &&
  new Set(C.TEMPLATES.map(t => t.id)).size === 36);
check('快速標籤 6 個', C.QUICK_TAGS.length === 6 &&
  C.QUICK_TAGS.includes('強調安全') && C.QUICK_TAGS.includes('正式商務風'));
check('範本版型與舊風格相容', C.templateById('engineering-blueprint').layout === 'bottom' &&
  C.templateById('dark').id === 'dark-tech' &&
  C.TEMPLATES.every(t => /^[0-9A-F]{6}$/.test(t.accent)));

const deck = C.parseOutlineReply('```json\n{"title":"飛行教學","slides":[' +
  '{"title":"封面","bullets":[],"notes":"開場","sourcePage":1},' +
  '{"title":"安全檢查","bullets":["檢查電池","檢查槳葉"],"notes":"照著講","sourcePage":3},' +
  '{"title":"結論","bullets":["重點整理"],"sourcePage":0}]}\n```', { slideCount: 10 });
check('解析大綱', deck.title === '飛行教學' && deck.slides.length === 3 &&
  deck.slides[1].bullets.length === 2 && deck.slides[1].sourcePage === 3);
let threw = false;
try { C.parseOutlineReply('抱歉做不到', {}); } catch (e) { threw = true; }
check('無 JSON 拋錯走退路', threw);

const fb = C.fallbackOutline({ type: 'intro', slideCount: 5, docName: '產品.pdf',
  bookmarks: [{ title: '亮點', page: 0 }, { title: '規格', page: 2 }],
  pageTexts: [{ page: 0, text: '亮點\n續航長\n畫質好' },
    { page: 2, text: '規格\n重量輕' }] });
check('退路大綱含封面與結論', fb.slides[0].title === '產品.pdf' &&
  fb.slides[fb.slides.length - 1].title === '結論' &&
  fb.slides.some(s => s.title === '亮點' && s.bullets.includes('續航長')));

(async () => {
  const bytes = await C.buildPptx(JSZip, { slides: deck.slides, template: 'engineering-blueprint',
    withNotes: true, showSource: true, typeLabel: '教學簡報' });
  const zip = await JSZip.loadAsync(bytes);
  const names = Object.keys(zip.files);
  check('pptx 含投影片與備註', names.includes('ppt/slides/slide2.xml') &&
    names.includes('ppt/notesSlides/notesSlide2.xml') &&
    names.includes('ppt/presentation.xml'));
  const slide2 = await zip.file('ppt/slides/slide2.xml').async('string');
  check('投影片含標題條列來源', slide2.includes('安全檢查') &&
    slide2.includes('檢查電池') && slide2.includes('原 PDF 第 3 頁'));
  const notes = await zip.file('ppt/notesSlides/notesSlide2.xml').async('string');
  check('講者備註寫入', notes.includes('照著講'));
  const cover = await zip.file('ppt/slides/slide1.xml').async('string');
  check('封面含類型標籤', cover.includes('教學簡報'));
  check('範本配色版型套用到 pptx', cover.includes('0891B2') &&
    cover.includes('name="Accent"'));
  console.log('ai-presentation: ' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
