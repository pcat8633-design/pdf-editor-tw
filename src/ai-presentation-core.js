/* AI 製作簡報核心（wang 2026-12-26）：AI 參考開啟的 PDF 先產大綱，
   使用者改好大綱後再產生可編輯 pptx。純邏輯，renderer 與 node 測試共用。
   AI 只負責內容（大綱/條列/講者備註），寫檔用程式組 OOXML；
   無模型或 AI 回覆不合格時退回書籤/文字啟發式，不變空包彈。
   #240 修正：簡報語言可選（繁中/English/Русский，AI 內容與備註依所選
   語言產生；無模型無法翻譯時明說並以所選語言下標題，不靜默全英文）、
   來源頁擷取的圖片以圖文版型放入 pptx 對應頁（無圖頁不放）。 */
(function (global) {
  'use strict';

  var TYPES = {
    teaching: { label: '教學簡報', flow: '目標、步驟、範例、重點整理、常見問題' },
    intro: { label: '介紹簡報', flow: '亮點、圖表、結論' },
    report: { label: '報告簡報', flow: '背景、現況、分析、結論、建議' }
  };
  /* 簡報語言（內容語言，與介面語言分開選；預設跟介面，介面未知時繁中） */
  var LANGUAGES = [
    { id: 'zh-TW', label: '繁體中文', promptName: '繁體中文（台灣用語）',
      xmlLang: 'zh-TW' },
    { id: 'en', label: 'English', promptName: 'English', xmlLang: 'en-US' },
    { id: 'ru', label: 'Русский', promptName: 'русский язык', xmlLang: 'ru-RU' }
  ];
  function normalizeLanguage(v) {
    var s = String(v || '').toLowerCase();
    if (s.indexOf('zh') === 0) return 'zh-TW';
    if (s.indexOf('ru') === 0) return 'ru';
    if (s.indexOf('en') === 0) return 'en';
    return 'zh-TW';
  }
  function languageById(id) {
    var want = normalizeLanguage(id);
    return LANGUAGES.filter(function (l) { return l.id === want; })[0];
  }
  /* 各語言固定文案：類型名、結尾、來源頁、無模型未翻譯提示 */
  var STR = {
    'zh-TW': {
      types: { teaching: '教學簡報', intro: '介紹簡報', report: '報告簡報' },
      closingTeaching: '重點整理', closing: '結論',
      closingBullets: ['回顧本簡報重點', '確認下一步行動'],
      pageTitle: function (p) { return '第 ' + p + ' 頁重點'; },
      source: function (p) { return '來源：原 PDF 第 ' + p + ' 頁'; },
      imageSource: function (p) { return '圖片來源：原 PDF 第 ' + p + ' 頁'; },
      untranslated: '尚未翻譯：目前沒有可用模型，無法把原文翻成繁體中文。' +
        '以下標題先以繁體中文呈現，條列為原文摘錄；啟動模型後重新產生大綱即可取得繁體中文內容。',
      untranslatedNote: '未翻譯（無模型）：條列為原文摘錄，啟動模型後重新產生可取得繁體中文。'
    },
    en: {
      types: { teaching: 'Teaching presentation', intro: 'Intro presentation',
        report: 'Report presentation' },
      closingTeaching: 'Key takeaways', closing: 'Conclusion',
      closingBullets: ['Review the key points', 'Confirm next steps'],
      pageTitle: function (p) { return 'Key points — page ' + p; },
      source: function (p) { return 'Source: original PDF page ' + p; },
      imageSource: function (p) { return 'Image source: original PDF page ' + p; },
      untranslated: 'Not translated yet: no model is available to translate the ' +
        'source text into English. Titles are in English and bullets are original-' +
        'language excerpts; start a model and regenerate the outline for English content.',
      untranslatedNote: 'Untranslated (no model): bullets are source excerpts; ' +
        'start a model and regenerate for English.'
    },
    ru: {
      types: { teaching: 'Учебная презентация', intro: 'Презентация-обзор',
        report: 'Презентация-отчёт' },
      closingTeaching: 'Ключевые выводы', closing: 'Заключение',
      closingBullets: ['Повторите ключевые моменты', 'Подтвердите следующие шаги'],
      pageTitle: function (p) { return 'Ключевые моменты — страница ' + p; },
      source: function (p) { return 'Источник: страница ' + p + ' исходного PDF'; },
      imageSource: function (p) {
        return 'Источник изображения: страница ' + p + ' исходного PDF'; },
      untranslated: 'Пока без перевода: нет доступной модели, чтобы перевести ' +
        'исходный текст на русский язык. Заголовки даны по-русски, пункты — ' +
        'выдержки из оригинала; запустите модель и создайте структуру заново.',
      untranslatedNote: 'Без перевода (нет модели): пункты — выдержки из ' +
        'оригинала; запустите модель и создайте заново для русского текста.'
    }
  };
  function strings(lang) { return STR[normalizeLanguage(lang)]; }
  function typeLabel(type, lang) {
    return strings(lang).types[type] || strings(lang).types.teaching;
  }
  /* 粗分原文語言（只為判斷退路是否需要未翻譯提示）：漢字/西里爾/拉丁 */
  function detectTextLanguage(text) {
    var s = String(text || '');
    var cjk = (s.match(/[一-鿿]/g) || []).length;
    var cyr = (s.match(/[Ѐ-ӿ]/g) || []).length;
    var lat = (s.match(/[A-Za-z]/g) || []).length;
    if (!cjk && !cyr && !lat) return '';
    if (cjk >= cyr && cjk * 3 >= lat) return 'zh-TW';
    if (cyr >= cjk && cyr * 2 >= lat) return 'ru';
    return 'en';
  }
  var TEMPLATE_CATEGORIES = [
    { id: 'teaching', label: '教學' }, { id: 'business', label: '商務' },
    { id: 'tech', label: '科技' }, { id: 'engineering', label: '工程' },
    { id: 'marketing', label: '行銷' }, { id: 'minimal', label: '極簡' }
  ];
  /* 36 種自製範本（wang 2026-12-26 v3 設計圖）：6 分類各 6 種，
     配色與版型（top/side/cards/chart/circle/bottom）套用到 pptx。 */
  var TEMPLATES = [
    ['simple-blue', '簡潔藍', 'teaching', 'FFFFFF', '2563EB', '1E3A8A', '1F2937', 'top'],
    ['classroom-fun', '課堂活潑', 'teaching', 'FDF4FF', '9333EA', '581C87', '374151', 'side'],
    ['step-teaching', '步驟教學', 'teaching', 'F0FDF9', '0D9488', '134E4A', '1F2937', 'cards'],
    ['blackboard', '黑板粉筆', 'teaching', '1F2937', 'FACC15', 'F9FAFB', 'E5E7EB', 'bottom'],
    ['kids-colorful', '兒童繽紛', 'teaching', 'FFF7ED', 'EC4899', '9D174D', '374151', 'circle'],
    ['training-pro', '培訓專業', 'teaching', 'EFF6FF', '0284C7', '0C4A6E', '1F2937', 'chart'],
    ['corporate', '企業商務', 'business', 'FFFFFF', '1D4ED8', '172554', '1F2937', 'side'],
    ['annual-report', '年度報告', 'business', 'F8FAFC', '334155', '0F172A', '334155', 'top'],
    ['proposal', '提案簡報', 'business', 'F0FDFA', '0891B2', '164E63', '1F2937', 'cards'],
    ['finance-chart', '財務圖表', 'business', 'F0FDF4', '16A34A', '14532D', '1F2937', 'chart'],
    ['executive', '高階匯報', 'business', 'FAFAF9', '44403C', '1C1917', '44403C', 'bottom'],
    ['meeting-notes', '會議紀錄', 'business', 'EEF2FF', '6366F1', '312E81', '374151', 'circle'],
    ['dark-tech', '深色科技', 'tech', '111827', '38BDF8', 'F9FAFB', 'E5E7EB', 'side'],
    ['ai-future', 'AI 未來', 'tech', 'FDF4FF', '7C3AED', '4C1D95', '374151', 'circle'],
    ['product-launch', '產品發表', 'tech', '030712', 'F97316', 'F9FAFB', 'E5E7EB', 'side'],
    ['data-dashboard', '數據儀表', 'tech', 'ECFEFF', '0369A1', '082F49', '1F2937', 'chart'],
    ['cyber-security', '網路資安', 'tech', 'FFF1F2', 'E11D48', '881337', '374151', 'cards'],
    ['innovation-violet', '創新藍紫', 'tech', 'EEF2FF', '4F46E5', '1E1B4B', '374151', 'bottom'],
    ['engineering-blueprint', '工程藍圖', 'engineering', 'EFF6FF', '0891B2', '164E63', '1F2937', 'bottom'],
    ['architecture', '建築設計', 'engineering', 'FAFAF9', '78716C', '292524', '44403C', 'top'],
    ['construction-progress', '施工進度', 'engineering', 'FFFBEB', 'EA580C', '7C2D12', '292524', 'chart'],
    ['mep-systems', '機電系統', 'engineering', 'F0FDFA', '0F766E', '134E4A', '1F2937', 'cards'],
    ['safety-audit', '安全稽核', 'engineering', 'FEF2F2', 'DC2626', '7F1D1D', '374151', 'side'],
    ['site-field', '工地現場', 'engineering', 'FEFCE8', 'A16207', '713F12', '44403C', 'circle'],
    ['warm-orange', '暖色橘', 'marketing', 'FFFBEB', 'EA580C', '7C2D12', '292524', 'top'],
    ['promotion', '促銷活動', 'marketing', 'FFF1F2', 'F43F5E', '881337', '374151', 'circle'],
    ['social-post', '社群貼文', 'marketing', 'FDF4FF', 'C026D3', '701A75', '374151', 'cards'],
    ['brand-story', '品牌故事', 'marketing', 'FDF6EC', 'B45309', '78350F', '44403C', 'side'],
    ['product-catalog', '產品型錄', 'marketing', 'F0FDF9', '059669', '064E3B', '1F2937', 'chart'],
    ['event-plan', '活動企劃', 'marketing', 'EFF6FF', '2563EB', '1E3A8A', '374151', 'bottom'],
    ['minimal-white', '極簡白', 'minimal', 'FFFFFF', '111827', '111827', '4B5563', 'top'],
    ['whitespace-big', '留白大字', 'minimal', 'FFFFFF', '9CA3AF', '111827', '6B7280', 'bottom'],
    ['black-white', '黑白', 'minimal', '111827', 'F9FAFB', 'F9FAFB', 'D1D5DB', 'side'],
    ['thin-gray', '細線灰階', 'minimal', 'F9FAFA', '6B7280', '1F2937', '4B5563', 'top'],
    ['big-headline', '大標題', 'minimal', 'FFFFFF', 'DC2626', '111827', '374151', 'circle'],
    ['calm-cream', '靜謐米白', 'minimal', 'FAF7F0', 'A8A29E', '292524', '57534E', 'cards']
  ].map(function (t) {
    return { id: t[0], label: t[1], category: t[2], bg: t[3],
      accent: t[4], title: t[5], text: t[6], layout: t[7] };
  });
  var QUICK_TAGS = ['強調安全', '適合新手', '多放圖片', '少字大圖',
    '加常見問題', '正式商務風'];
  function templateById(id) {
    var legacy = { blue: 'simple-blue', dark: 'dark-tech',
      green: 'finance-chart', orange: 'warm-orange' };
    var want = legacy[id] || id;
    return TEMPLATES.filter(function (t) { return t.id === want; })[0] ||
      TEMPLATES[0];
  }
  /* 相容舊版風格鍵（blue/dark/green/orange） */
  var STYLES = {};
  ['blue', 'dark', 'green', 'orange'].forEach(function (k) {
    STYLES[k] = templateById(k);
  });

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
  function clean(s, max) {
    return String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, max || 200);
  }
  function clampPages(n) {
    n = Math.round(Number(n) || 10);
    return Math.max(3, Math.min(30, n));
  }

  /* 大綱提示詞：要求只回 JSON，標來源頁，條列不整段複製；
     內容語言依使用者所選（#240：中文演講不能產出全英文），
     PDF 是其他語言時也要翻譯後再寫，專有名詞/型號可保留原文。 */
  function buildOutlineMessages(opts) {
    var type = TYPES[opts.type] || TYPES.teaching;
    var pages = clampPages(opts.slideCount);
    var lang = languageById(opts.language);
    return [
      { role: 'system', content:
        '你是簡報編輯。參考使用者提供的 PDF 內容製作' + type.label +
        '大綱，流程走「' + type.flow + '」。只回 JSON，不要說明文字。' +
        '【簡報語言】簡報標題、每頁標題、重點條列與講者備註全部必須使用' +
        lang.promptName + '撰寫；PDF 原文若是其他語言，先理解並翻譯成' +
        lang.promptName + '再寫，不要直接複製原文語言（產品名、型號、' +
        '專有名詞可保留原文）。' +
        '格式：{"title":"簡報標題","slides":[{"title":"每頁標題",' +
        '"bullets":["重點條列"],"notes":"講者備註","sourcePage":來源頁碼}]}。' +
        '共 ' + pages + ' 頁（含封面與結尾）。每頁條列 3 到 5 點、每點不超過 40 字，' +
        '只留重點不要整段複製原文。sourcePage 填內容主要來自 PDF 第幾頁（1 起算），' +
        '不確定填 0。不要編造 PDF 沒有的數字或結論。' +
        (opts.userPrompt ? '使用者提示（重點與樣式，優先照做，但不得編造）：' +
          clean(opts.userPrompt, 500) + '。' : '') +
        (opts.templateLabel ? '簡報範本風格：' + clean(opts.templateLabel, 40) + '。' : '') },
      { role: 'user', content: '文件名稱：' + (opts.docName || '文件') +
        '\n簡報語言：' + lang.promptName +
        '\n\nPDF 內容（【第 N 頁】為頁碼標記）：\n' + String(opts.text || '').slice(0, 60000) }
    ];
  }

  function parseJsonReply(reply) {
    var s = String(reply || '');
    var m = s.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (m) s = m[1];
    var i = s.indexOf('{'), j = s.lastIndexOf('}');
    if (i < 0 || j <= i) throw new Error('AI 回覆沒有 JSON');
    return JSON.parse(s.slice(i, j + 1));
  }

  /* 驗證/正規化投影片清單：標題必填、條列截長、頁數上限 */
  function normalizeSlides(raw, opts) {
    opts = opts || {};
    var list = Array.isArray(raw) ? raw : (raw && raw.slides) || [];
    var slides = [];
    list.forEach(function (s) {
      if (!s) return;
      var title = clean(s.title, 80);
      if (!title) return;
      var bullets = (Array.isArray(s.bullets) ? s.bullets : [])
        .map(function (b) { return clean(b, 120); }).filter(Boolean).slice(0, 6);
      var slide = {
        title: title,
        bullets: bullets,
        notes: clean(s.notes, 600),
        sourcePage: Math.max(0, Math.round(Number(s.sourcePage) || 0))
      };
      /* 來源頁擷取的圖片（renderer 放入；AI 大綱本身不帶圖） */
      if (s.image && (s.image.dataUrl || s.image.data || s.image.base64))
        slide.image = s.image;
      slides.push(slide);
    });
    var max = clampPages(opts.slideCount || slides.length || 10);
    if (slides.length > max) slides = slides.slice(0, max);
    return slides;
  }

  function parseOutlineReply(reply, opts) {
    var obj = parseJsonReply(reply);
    var slides = normalizeSlides(obj, opts);
    if (slides.length < 2) throw new Error('AI 大綱頁數不足');
    return { title: clean(obj.title, 80), slides: slides,
      language: normalizeLanguage(opts && opts.language) };
  }

  /* 無 AI 退路：用書籤或頁面首行組大綱，條列取該頁前幾行重點。
     原文語言與所選簡報語言不同且無模型可翻譯時（#240）：不靜默產出
     全原文語言——標題/結尾/備註以所選語言呈現，條列保留原文摘錄，
     並回傳 notice 明說尚未翻譯、啟動模型後重新產生。 */
  function fallbackOutline(opts) {
    var pages = clampPages(opts.slideCount);
    var lang = normalizeLanguage(opts.language);
    var S = strings(lang);
    var pageTexts = opts.pageTexts || [];
    var bookmarks = (opts.bookmarks || []).filter(function (b) { return b && b.title; });
    /* 取樣先清掉版面標記/說明行，免得中文標記把英文手冊誤判成中文 */
    var sample = bookmarks.map(function (b) { return b.title; }).join(' ') + ' ' +
      pageTexts.slice(0, 12).map(function (p) {
        return linesOf(p).join(' '); }).join(' ');
    var srcLang = detectTextLanguage(sample);
    var untranslated = !!srcLang && srcLang !== lang;
    var note = untranslated ? S.untranslatedNote : '';
    var slides = [{ title: clean(opts.docName, 80) || typeLabel(opts.type, lang),
      bullets: untranslated ? [S.untranslatedNote] : [typeLabel(opts.type, lang)],
      notes: note, sourcePage: 1 }];
    var bodyCount = Math.max(1, pages - 2);
    if (bookmarks.length) {
      var step = Math.max(1, Math.floor(bookmarks.length / bodyCount));
      for (var i = 0; i < bookmarks.length && slides.length <= bodyCount; i += step) {
        var b = bookmarks[i];
        slides.push({
          title: untranslated ? S.pageTitle((b.page || 0) + 1) : clean(b.title, 80),
          bullets: bulletsFromPage(pageTexts, b.page),
          notes: note, sourcePage: (b.page || 0) + 1 });
      }
    } else {
      var total = Math.max(1, pageTexts.length);
      for (var k = 0; k < bodyCount; k++) {
        var p = Math.min(total - 1, Math.floor(k * total / bodyCount));
        var lines = linesOf(pageTexts[p]);
        slides.push({
          title: untranslated ? S.pageTitle(p + 1)
            : (clean(lines[0], 80) || S.pageTitle(p + 1)),
          bullets: lines.slice(untranslated ? 0 : 1, untranslated ? 4 : 5)
            .map(function (t) { return clean(t, 120); }),
          notes: note, sourcePage: p + 1 });
      }
    }
    slides.push({ title: opts.type === 'teaching' ? S.closingTeaching : S.closing,
      bullets: S.closingBullets.slice(), notes: note, sourcePage: 0 });
    return { title: slides[0].title, slides: slides, language: lang,
      typeLabel: typeLabel(opts.type, lang),
      untranslated: untranslated,
      notice: untranslated ? S.untranslated : '' };
  }
  function linesOf(pt) {
    return String((pt && pt.text) || '').split('\n')
      .map(function (t) { return t.trim().replace(/^\[x\d+% y\d+%\]\s*/, ''); })
      .filter(function (t) {
        return t.length >= 2 && t.indexOf('（每行開頭') !== 0 &&
          !/^【第 \d+ 頁】$/.test(t);
      });
  }
  function bulletsFromPage(pageTexts, page) {
    var pt = (pageTexts || []).filter(function (p) { return p.page === page; })[0] ||
      (pageTexts || [])[page];
    return linesOf(pt).slice(1, 5).map(function (t) { return clean(t, 120); });
  }

  /* 圖片資料正規化：接受 dataUrl / base64 / Uint8Array，只認 PNG/JPEG
     （以檔頭判斷，不信任副檔名）；不合格回 null，該頁就不放圖不亂生。 */
  function imageBytes(img) {
    if (!img) return null;
    var bytes = null;
    try {
      if (img.data && typeof img.data !== 'string')
        bytes = img.data instanceof Uint8Array ? img.data : new Uint8Array(img.data);
      else {
        var b64 = String(img.dataUrl || img.base64 || img.data || '');
        var comma = b64.indexOf(',');
        if (b64.indexOf('data:') === 0 && comma >= 0) b64 = b64.slice(comma + 1);
        if (!b64) return null;
        if (typeof Buffer !== 'undefined') bytes = new Uint8Array(Buffer.from(b64, 'base64'));
        else {
          var bin = atob(b64);
          bytes = new Uint8Array(bin.length);
          for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        }
      }
    } catch (e) { return null; }
    if (!bytes || bytes.length < 24) return null;
    var ext = '';
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4E && bytes[3] === 0x47)
      ext = 'png';
    else if (bytes[0] === 0xFF && bytes[1] === 0xD8) ext = 'jpg';
    else return null;
    return { bytes: bytes, ext: ext,
      width: Math.max(1, Number(img.width) || 4),
      height: Math.max(1, Number(img.height) || 3),
      sourcePage: Math.max(0, Math.round(Number(img.sourcePage) || 0)) };
  }

  /* 產生 pptx（16:9）：封面大標、內頁標題+條列+色條、講者備註、來源頁碼；
     有來源頁圖片的頁改圖文版型（左文右圖＋圖片來源頁碼），無圖頁維持純文。 */
  async function buildPptx(JSZip, deck) {
    var style = templateById(deck.template || deck.style);
    var slides = normalizeSlides(deck.slides, { slideCount: 30 });
    if (!slides.length) throw new Error('沒有投影片內容');
    deck = Object.assign({}, deck, { language: normalizeLanguage(deck.language) });
    /* 圖片去重：同一來源頁圖片被多頁引用時只存一份 media */
    var media = [], mediaByKey = {};
    slides.forEach(function (s) {
      s._img = null;
      var img = imageBytes(s.image);
      if (!img) return;
      if (!img.sourcePage) img.sourcePage = s.sourcePage;
      var hash = 2166136261;
      for (var hi = 0; hi < img.bytes.length; hi += Math.max(1, img.bytes.length >> 12)) {
        hash ^= img.bytes[hi];
        hash = Math.imul(hash, 16777619);
      }
      var key = img.ext + ':' + img.bytes.length + ':' + (hash >>> 0);
      if (!mediaByKey[key]) {
        img.name = 'image' + (media.length + 1) + '.' + img.ext;
        mediaByKey[key] = img;
        media.push(img);
      }
      s._img = mediaByKey[key];
    });
    var zip = new JSZip();
    var n = slides.length;
    var ct = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      (media.some(function (m) { return m.ext === 'png'; })
        ? '<Default Extension="png" ContentType="image/png"/>' : '') +
      (media.some(function (m) { return m.ext === 'jpg'; })
        ? '<Default Extension="jpg" ContentType="image/jpeg"/>' : '') +
      '<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>' +
      '<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>' +
      '<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>' +
      '<Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>' +
      '<Override PartName="/ppt/notesMasters/notesMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesMaster+xml"/>';
    for (var i = 1; i <= n; i++) {
      ct += '<Override PartName="/ppt/slides/slide' + i + '.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>';
      ct += '<Override PartName="/ppt/notesSlides/notesSlide' + i + '.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml"/>';
    }
    zip.file('[Content_Types].xml', ct + '</Types>');
    zip.file('_rels/.rels', relsXml(
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>'));
    var sldIds = '', presRels = '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/>' +
      '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesMaster" Target="notesMasters/notesMaster1.xml"/>';
    for (i = 1; i <= n; i++) {
      sldIds += '<p:sldId id="' + (255 + i) + '" r:id="rId' + (i + 2) + '"/>';
      presRels += '<Relationship Id="rId' + (i + 2) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide' + i + '.xml"/>';
    }
    zip.file('ppt/presentation.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">' +
      '<p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>' +
      '<p:notesMasterIdLst><p:notesMasterId r:id="rId2"/></p:notesMasterIdLst>' +
      '<p:sldIdLst>' + sldIds + '</p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/></p:presentation>');
    zip.file('ppt/_rels/presentation.xml.rels', relsXml(presRels));
    zip.file('ppt/theme/theme1.xml', themeXml(style));
    zip.file('ppt/slideMasters/slideMaster1.xml', masterXml('p:sldMaster', style));
    zip.file('ppt/slideMasters/_rels/slideMaster1.xml.rels', relsXml(
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>' +
      '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/>'));
    zip.file('ppt/notesMasters/notesMaster1.xml', masterXml('p:notesMaster', style));
    zip.file('ppt/notesMasters/_rels/notesMaster1.xml.rels', relsXml(
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/>'));
    zip.file('ppt/slideLayouts/slideLayout1.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="blank">' +
      '<p:cSld name="Blank"><p:spTree>' + grpPr() + '</p:spTree></p:cSld></p:sldLayout>');
    zip.file('ppt/slideLayouts/_rels/slideLayout1.xml.rels', relsXml(
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/>'));
    media.forEach(function (m) { zip.file('ppt/media/' + m.name, m.bytes); });
    slides.forEach(function (s, idx) {
      zip.file('ppt/slides/slide' + (idx + 1) + '.xml', slideXml(s, idx, style, deck));
      zip.file('ppt/slides/_rels/slide' + (idx + 1) + '.xml.rels', relsXml(
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>' +
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide' + (idx + 1) + '.xml"/>' +
        (s._img ? '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/' + s._img.name + '"/>' : '')));
      zip.file('ppt/notesSlides/notesSlide' + (idx + 1) + '.xml', notesXml(s, deck));
      zip.file('ppt/notesSlides/_rels/notesSlide' + (idx + 1) + '.xml.rels', relsXml(
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="../slides/slide' + (idx + 1) + '.xml"/>' +
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesMaster" Target="../notesMasters/notesMaster1.xml"/>'));
    });
    return zip.generateAsync({ type: 'uint8array' });
  }
  function relsXml(inner) {
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + inner + '</Relationships>';
  }
  function grpPr() {
    return '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>';
  }
  function themeXml(style) {
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="PWD"><a:themeElements>' +
      '<a:clrScheme name="PWD"><a:dk1><a:srgbClr val="' + style.text + '"/></a:dk1>' +
      '<a:lt1><a:srgbClr val="' + style.bg + '"/></a:lt1><a:dk2><a:srgbClr val="44546A"/></a:dk2>' +
      '<a:lt2><a:srgbClr val="E7E6E6"/></a:lt2><a:accent1><a:srgbClr val="' + style.accent + '"/></a:accent1>' +
      '<a:accent2><a:srgbClr val="ED7D31"/></a:accent2><a:accent3><a:srgbClr val="A5A5A5"/></a:accent3>' +
      '<a:accent4><a:srgbClr val="FFC000"/></a:accent4><a:accent5><a:srgbClr val="5B9BD5"/></a:accent5>' +
      '<a:accent6><a:srgbClr val="70AD47"/></a:accent6><a:hlink><a:srgbClr val="0563C1"/></a:hlink>' +
      '<a:folHlink><a:srgbClr val="954F72"/></a:folHlink></a:clrScheme>' +
      '<a:fontScheme name="PWD"><a:majorFont><a:latin typeface="Microsoft JhengHei"/></a:majorFont>' +
      '<a:minorFont><a:latin typeface="Microsoft JhengHei"/></a:minorFont></a:fontScheme>' +
      '<a:fmtScheme name="PWD"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst>' +
      '<a:lnStyleLst><a:ln><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst>' +
      '<a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>' +
      '<a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme>' +
      '</a:themeElements></a:theme>';
  }
  function masterXml(tag, style) {
    var extra = tag === 'p:sldMaster'
      ? '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>' +
        '<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>'
      : '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>';
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<' + tag + ' xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">' +
      '<p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="' + style.bg + '"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>' +
      '<p:spTree>' + grpPr() + '</p:spTree></p:cSld>' + extra + '</' + tag + '>';
  }
  function textBox(id, name, x, y, cx, cy, paras) {
    return '<p:sp><p:nvSpPr><p:cNvPr id="' + id + '" name="' + name + '"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>' +
      '<p:spPr><a:xfrm><a:off x="' + x + '" y="' + y + '"/><a:ext cx="' + cx + '" cy="' + cy + '"/></a:xfrm>' +
      '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>' +
      '<p:txBody><a:bodyPr wrap="square"><a:normAutofit/></a:bodyPr><a:lstStyle/>' + paras + '</p:txBody></p:sp>';
  }
  function para(text, size, bold, color, bullet, xmlLang) {
    return '<a:p>' + (bullet ? '<a:pPr marL="228600" indent="-228600"><a:buChar char="•"/></a:pPr>' : '') +
      '<a:r><a:rPr lang="' + (xmlLang || 'zh-TW') + '" sz="' + size + '"' + (bold ? ' b="1"' : '') +
      '><a:solidFill><a:srgbClr val="' + color + '"/></a:solidFill></a:rPr>' +
      '<a:t>' + esc(text) + '</a:t></a:r></a:p>';
  }

  function rectShape(id, name, x, y, cx, cy, color, geom) {
    return '<p:sp><p:nvSpPr><p:cNvPr id="' + id + '" name="' + name + '"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>' +
      '<p:spPr><a:xfrm><a:off x="' + x + '" y="' + y + '"/><a:ext cx="' + cx + '" cy="' + cy + '"/></a:xfrm>' +
      '<a:prstGeom prst="' + (geom || 'rect') + '"><a:avLst/></a:prstGeom>' +
      '<a:solidFill><a:srgbClr val="' + color + '"/></a:solidFill><a:ln><a:noFill/></a:ln></p:spPr>' +
      '<p:txBody><a:bodyPr/><a:lstStyle/><a:p/></p:txBody></p:sp>';
  }
  /* 範本版型裝飾：頂條/側欄/底條/圓形/三卡片/圖表柱 */
  function accentShapes(style) {
    var a = style.accent;
    switch (style.layout) {
      case 'top': return rectShape(2, 'Accent', 0, 0, 12192000, 274320, a);
      case 'bottom': return rectShape(2, 'Accent', 0, 6583680, 12192000, 274320, a);
      case 'circle':
        return rectShape(2, 'Accent', 10972800, 274320, 914400, 914400, a, 'ellipse') +
          rectShape(6, 'Accent2', 274320, 5669280, 548640, 548640, a, 'ellipse');
      case 'cards':
        return [0, 1, 2].map(function (i) {
          return rectShape(2 + i, 'Card' + i, 914400 + i * 3657600, 5943600,
            3200400, 457200, a, 'roundRect');
        }).join('');
      case 'chart':
        return [0, 1, 2, 3].map(function (i) {
          var h = 457200 + i * 228600;
          return rectShape(2 + i, 'Bar' + i, 9144000 + i * 640080,
            6400800 - h, 457200, h, a);
        }).join('');
      default: return rectShape(2, 'Accent', 0, 0, 182880, 6858000, a);
    }
  }
  /* 圖片以 contain 方式放進指定框（等比例不變形、置中） */
  function picXml(img, box) {
    var scale = Math.min(box.cx / img.width, box.cy / img.height);
    var cx = Math.round(img.width * scale), cy = Math.round(img.height * scale);
    var x = Math.round(box.x + (box.cx - cx) / 2);
    var y = Math.round(box.y + (box.cy - cy) / 2);
    return '<p:pic><p:nvPicPr><p:cNvPr id="10" name="SourceImage"/>' +
      '<p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>' +
      '<p:blipFill><a:blip r:embed="rId3"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>' +
      '<p:spPr><a:xfrm><a:off x="' + x + '" y="' + y + '"/>' +
      '<a:ext cx="' + cx + '" cy="' + cy + '"/></a:xfrm>' +
      '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>';
  }
  function slideXml(s, idx, style, deck) {
    var S = strings(deck.language);
    var xl = languageById(deck.language).xmlLang;
    var shapes = '';
    shapes += accentShapes(style);
    if (idx === 0) {
      var titleW = s._img ? 5943600 : 10363200;
      shapes += textBox(3, 'Title', 914400, 2011680, titleW, 1645920,
        para(s.title, s._img ? 3400 : 4000, true, style.title, false, xl));
      var sub = deck.typeLabel || '';
      if (s.bullets.length) sub = s.bullets.join('　');
      if (sub) shapes += textBox(4, 'Subtitle', 914400, 3749040, titleW, 1371600,
        para(sub, 1800, false, style.text, false, xl));
      if (s._img)
        shapes += picXml(s._img, { x: 6858000, y: 1371600, cx: 4572000, cy: 4114800 });
    } else {
      shapes += textBox(3, 'Title', 685800, 457200, 10820400, 914400,
        para(s.title, 3200, true, style.title, false, xl));
      var paras = s.bullets.map(function (b) {
        return para(b, 2000, false, style.text, true, xl); }).join('');
      if (!paras) paras = para('', 2000, false, style.text, false, xl);
      /* 圖文版型：左文右圖；無圖維持全寬條列 */
      shapes += textBox(4, 'Body', 914400, 1600200,
        s._img ? 5486400 : 10363200, 4572000, paras);
      if (s._img)
        shapes += picXml(s._img, { x: 6858000, y: 1600200, cx: 4572000, cy: 4114800 });
    }
    /* 有圖必標圖片來源頁；無圖時依使用者勾選標來源頁 */
    if (s._img && s._img.sourcePage > 0)
      shapes += textBox(5, 'Source', 6858000, 5813560, 4572000, 365760,
        para(S.imageSource(s._img.sourcePage), 1200, false, style.text, false, xl));
    else if (deck.showSource && s.sourcePage > 0)
      shapes += textBox(5, 'Source', 914400, 6309360, 9144000, 365760,
        para(S.source(s.sourcePage), 1200, false, style.text, false, xl));
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">' +
      '<p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="' + style.bg + '"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>' +
      '<p:spTree>' + grpPr() + shapes + '</p:spTree></p:cSld></p:sld>';
  }
  function notesXml(s, deck) {
    var S = strings(deck.language);
    var xl = languageById(deck.language).xmlLang;
    var text = deck.withNotes ? (s.notes || '') : '';
    if (s.sourcePage > 0) text += (text ? '\n' : '') + S.source(s.sourcePage);
    var paras = String(text || '').split('\n').filter(Boolean)
      .map(function (t) { return para(t, 1400, false, '000000', false, xl); }).join('') ||
      para('', 1400, false, '000000', false, xl);
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<p:notes xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">' +
      '<p:cSld><p:spTree>' + grpPr() +
      '<p:sp><p:nvSpPr><p:cNvPr id="2" name="Notes"/><p:cNvSpPr/><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr>' +
      '<p:spPr><a:xfrm><a:off x="685800" y="3657600"/><a:ext cx="5486400" cy="3657600"/></a:xfrm>' +
      '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>' +
      '<p:txBody><a:bodyPr wrap="square"><a:normAutofit/></a:bodyPr><a:lstStyle/>' + paras + '</p:txBody></p:sp>' +
      '</p:spTree></p:cSld></p:notes>';
  }

  var api = { TYPES: TYPES, STYLES: STYLES, TEMPLATES: TEMPLATES,
    TEMPLATE_CATEGORIES: TEMPLATE_CATEGORIES, QUICK_TAGS: QUICK_TAGS,
    LANGUAGES: LANGUAGES, normalizeLanguage: normalizeLanguage,
    typeLabel: typeLabel, detectTextLanguage: detectTextLanguage,
    templateById: templateById, clampPages: clampPages,
    buildOutlineMessages: buildOutlineMessages, parseOutlineReply: parseOutlineReply,
    normalizeSlides: normalizeSlides, fallbackOutline: fallbackOutline, buildPptx: buildPptx };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.AiPresentationCore = api;
})(typeof window !== 'undefined' ? window : globalThis);
