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
check('簡報語言三選一與正規化', C.LANGUAGES.map(l => l.id).join() === 'zh-TW,en,ru' &&
  C.normalizeLanguage('zh-Hant') === 'zh-TW' && C.normalizeLanguage('en-US') === 'en' &&
  C.normalizeLanguage('ru-RU') === 'ru' && C.normalizeLanguage('ja') === 'zh-TW' &&
  C.normalizeLanguage('') === 'zh-TW');
const msgsZh = C.buildOutlineMessages({ type: 'teaching', slideCount: 8,
  docName: 'manual.pdf', text: '【第 1 頁】Safety checks', language: 'zh-TW' });
check('選繁中時提示要求翻譯成繁中', msgsZh[0].content.includes('繁體中文（台灣用語）') &&
  msgsZh[0].content.includes('講者備註全部必須使用') &&
  msgsZh[0].content.includes('不要直接複製原文語言'));
const msgsRu = C.buildOutlineMessages({ type: 'report', slideCount: 8,
  docName: 'manual.pdf', text: 'Safety', language: 'ru' });
check('選俄文時提示要求俄文內容', msgsRu[0].content.includes('русский язык') &&
  msgsRu[1].content.includes('簡報語言：русский язык'));
check('原文語言粗分', C.detectTextLanguage('安全檢查步驟說明') === 'zh-TW' &&
  C.detectTextLanguage('Safety checks before flight') === 'en' &&
  C.detectTextLanguage('Проверка безопасности перед полётом') === 'ru');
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

/* #240：英文 PDF + 選繁中 + 無模型 → 明說未翻譯，標題繁中不靜默全英文 */
const fbEn = C.fallbackOutline({ type: 'teaching', slideCount: 5,
  docName: 'OperatorManual.pdf', language: 'zh-TW',
  bookmarks: [{ title: 'Controller Settings', page: 2 }],
  pageTexts: [{ page: 2, text: 'Controller Settings\nCheck the battery before flight' }] });
check('無模型英文原文選繁中明說未翻譯', fbEn.untranslated === true &&
  fbEn.notice.includes('尚未翻譯') && fbEn.notice.includes('啟動模型'));
check('未翻譯時標題與結尾繁中、條列保留原文摘錄',
  fbEn.slides[1].title === '第 3 頁重點' &&
  fbEn.slides[fbEn.slides.length - 1].title === '重點整理' &&
  fbEn.slides[1].bullets.some(b => b.includes('battery')) &&
  fbEn.slides[1].notes.includes('未翻譯'));
const fbRu = C.fallbackOutline({ type: 'intro', slideCount: 4,
  docName: 'manual.pdf', language: 'ru', bookmarks: [],
  pageTexts: [{ page: 0, text: 'Safety\nCheck the battery' }] });
check('無模型選俄文標題俄文並明說', fbRu.untranslated === true &&
  fbRu.slides[1].title.includes('страница') &&
  fbRu.slides[fbRu.slides.length - 1].title === 'Заключение' &&
  fbRu.notice.includes('без перевода'));
const fbMatch = C.fallbackOutline({ type: 'intro', slideCount: 4,
  docName: 'manual.pdf', language: 'en', bookmarks: [],
  pageTexts: [{ page: 0, text: 'Safety\nCheck the battery' }] });
check('原文與所選語言相同不誤報未翻譯', fbMatch.untranslated === false &&
  fbMatch.notice === '' && fbMatch.slides[1].title === 'Safety');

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

  /* #240 圖片輔助：來源頁圖片進 pptx media＋圖文版型＋圖片來源頁碼；
     無圖頁不放圖、不合格圖片資料不亂生 */
  const png1x1 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';
  const imgSlides = [
    { title: '封面', bullets: [], notes: '', sourcePage: 1 },
    { title: '安全檢查', bullets: ['檢查電池'], notes: '照著講', sourcePage: 3,
      image: { dataUrl: png1x1, width: 800, height: 600, sourcePage: 3 } },
    { title: '結論', bullets: ['重點整理'], notes: '', sourcePage: 0,
      image: { dataUrl: 'data:image/png;base64,AAAA', width: 10, height: 10 } }
  ];
  const bytes2 = await C.buildPptx(JSZip, { slides: imgSlides,
    template: 'simple-blue', withNotes: true, showSource: false,
    language: 'zh-TW', typeLabel: '教學簡報' });
  const zip2 = await JSZip.loadAsync(bytes2);
  const media = Object.keys(zip2.files)
    .filter(n => n.startsWith('ppt/media/') && !n.endsWith('/'));
  check('pptx 內含來源頁圖片 media', media.length === 1 && media[0].endsWith('.png'),
    media.join(','));
  const imgSlide = await zip2.file('ppt/slides/slide2.xml').async('string');
  check('圖文版型含圖片與圖片來源頁碼', imgSlide.includes('<p:pic>') &&
    imgSlide.includes('r:embed="rId3"') &&
    imgSlide.includes('圖片來源：原 PDF 第 3 頁'));
  const rels2 = await zip2.file('ppt/slides/_rels/slide2.xml.rels').async('string');
  check('投影片關聯指向 media', rels2.includes('../media/' + media[0].split('/')[2]));
  const noImgSlide = await zip2.file('ppt/slides/slide3.xml').async('string');
  check('無圖/不合格圖片頁不放圖', !noImgSlide.includes('<p:pic>'));
  const ct2 = await zip2.file('[Content_Types].xml').async('string');
  check('content types 宣告 png', ct2.includes('Extension="png"'));

  /* 語言套用到 pptx 來源文案與 lang 屬性 */
  const bytes3 = await C.buildPptx(JSZip, { slides: imgSlides,
    template: 'simple-blue', withNotes: true, showSource: true,
    language: 'en', typeLabel: 'Teaching presentation' });
  const zip3 = await JSZip.loadAsync(bytes3);
  const enSlide = await zip3.file('ppt/slides/slide2.xml').async('string');
  check('英文簡報來源文案與 lang', enSlide.includes('Image source: original PDF page 3') &&
    enSlide.includes('lang="en-US"'));
  console.log('ai-presentation: ' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
