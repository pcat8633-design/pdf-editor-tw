/* AI 製作簡報核心（wang 2026-12-26）：AI 參考開啟的 PDF 先產大綱，
   使用者改好大綱後再產生可編輯 pptx。純邏輯，renderer 與 node 測試共用。
   AI 只負責內容（大綱/條列/講者備註），寫檔用程式組 OOXML；
   無模型或 AI 回覆不合格時退回書籤/文字啟發式，不變空包彈。 */
(function (global) {
  'use strict';

  var TYPES = {
    teaching: { label: '教學簡報', flow: '目標、步驟、範例、重點整理、常見問題' },
    intro: { label: '介紹簡報', flow: '亮點、圖表、結論' },
    report: { label: '報告簡報', flow: '背景、現況、分析、結論、建議' }
  };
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

  /* 大綱提示詞：要求只回 JSON，標來源頁，條列不整段複製 */
  function buildOutlineMessages(opts) {
    var type = TYPES[opts.type] || TYPES.teaching;
    var pages = clampPages(opts.slideCount);
    return [
      { role: 'system', content:
        '你是簡報編輯。參考使用者提供的 PDF 內容製作' + type.label +
        '大綱，流程走「' + type.flow + '」。只回 JSON，不要說明文字。' +
        '格式：{"title":"簡報標題","slides":[{"title":"每頁標題",' +
        '"bullets":["重點條列"],"notes":"講者備註","sourcePage":來源頁碼}]}。' +
        '共 ' + pages + ' 頁（含封面與結尾）。每頁條列 3 到 5 點、每點不超過 40 字，' +
        '只留重點不要整段複製原文。sourcePage 填內容主要來自 PDF 第幾頁（1 起算），' +
        '不確定填 0。不要編造 PDF 沒有的數字或結論。' +
        (opts.userPrompt ? '使用者提示（重點與樣式，優先照做，但不得編造）：' +
          clean(opts.userPrompt, 500) + '。' : '') +
        (opts.templateLabel ? '簡報範本風格：' + clean(opts.templateLabel, 40) + '。' : '') },
      { role: 'user', content: '文件名稱：' + (opts.docName || '文件') +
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
      slides.push({
        title: title,
        bullets: bullets,
        notes: clean(s.notes, 600),
        sourcePage: Math.max(0, Math.round(Number(s.sourcePage) || 0))
      });
    });
    var max = clampPages(opts.slideCount || slides.length || 10);
    if (slides.length > max) slides = slides.slice(0, max);
    return slides;
  }

  function parseOutlineReply(reply, opts) {
    var obj = parseJsonReply(reply);
    var slides = normalizeSlides(obj, opts);
    if (slides.length < 2) throw new Error('AI 大綱頁數不足');
    return { title: clean(obj.title, 80), slides: slides };
  }

  /* 無 AI 退路：用書籤或頁面首行組大綱，條列取該頁前幾行重點 */
  function fallbackOutline(opts) {
    var pages = clampPages(opts.slideCount);
    var pageTexts = opts.pageTexts || [];
    var bookmarks = (opts.bookmarks || []).filter(function (b) { return b && b.title; });
    var slides = [{ title: clean(opts.docName, 80) || '簡報', bullets: [], notes: '', sourcePage: 1 }];
    var bodyCount = Math.max(1, pages - 2);
    if (bookmarks.length) {
      var step = Math.max(1, Math.floor(bookmarks.length / bodyCount));
      for (var i = 0; i < bookmarks.length && slides.length <= bodyCount; i += step) {
        var b = bookmarks[i];
        slides.push({ title: clean(b.title, 80), bullets: bulletsFromPage(pageTexts, b.page),
          notes: '', sourcePage: (b.page || 0) + 1 });
      }
    } else {
      var total = Math.max(1, pageTexts.length);
      for (var k = 0; k < bodyCount; k++) {
        var p = Math.min(total - 1, Math.floor(k * total / bodyCount));
        var lines = linesOf(pageTexts[p]);
        slides.push({ title: clean(lines[0], 80) || ('第 ' + (p + 1) + ' 頁'),
          bullets: lines.slice(1, 5).map(function (t) { return clean(t, 120); }),
          notes: '', sourcePage: p + 1 });
      }
    }
    var type = TYPES[opts.type] || TYPES.teaching;
    slides.push({ title: opts.type === 'teaching' ? '重點整理' : '結論',
      bullets: [], notes: '', sourcePage: 0 });
    return { title: slides[0].title, slides: slides, typeLabel: type.label };
  }
  function linesOf(pt) {
    return String((pt && pt.text) || '').split('\n')
      .map(function (t) { return t.trim().replace(/^\[x\d+% y\d+%\]\s*/, ''); })
      .filter(function (t) { return t.length >= 2 && t.indexOf('（每行開頭') !== 0; });
  }
  function bulletsFromPage(pageTexts, page) {
    var pt = (pageTexts || []).filter(function (p) { return p.page === page; })[0] ||
      (pageTexts || [])[page];
    return linesOf(pt).slice(1, 5).map(function (t) { return clean(t, 120); });
  }

  /* 產生 pptx（16:9）：封面大標、內頁標題+條列+色條、講者備註、來源頁碼 */
  async function buildPptx(JSZip, deck) {
    var style = templateById(deck.template || deck.style);
    var slides = normalizeSlides(deck.slides, { slideCount: 30 });
    if (!slides.length) throw new Error('沒有投影片內容');
    var zip = new JSZip();
    var n = slides.length;
    var ct = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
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
    slides.forEach(function (s, idx) {
      zip.file('ppt/slides/slide' + (idx + 1) + '.xml', slideXml(s, idx, style, deck));
      zip.file('ppt/slides/_rels/slide' + (idx + 1) + '.xml.rels', relsXml(
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>' +
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide' + (idx + 1) + '.xml"/>'));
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
  function para(text, size, bold, color, bullet) {
    return '<a:p>' + (bullet ? '<a:pPr marL="228600" indent="-228600"><a:buChar char="•"/></a:pPr>' : '') +
      '<a:r><a:rPr lang="zh-TW" sz="' + size + '"' + (bold ? ' b="1"' : '') +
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
  function slideXml(s, idx, style, deck) {
    var shapes = '';
    shapes += accentShapes(style);
    if (idx === 0) {
      shapes += textBox(3, 'Title', 914400, 2286000, 10363200, 1371600,
        para(s.title, 4000, true, style.title));
      var sub = deck.typeLabel || '';
      if (s.bullets.length) sub = s.bullets.join('　');
      if (sub) shapes += textBox(4, 'Subtitle', 914400, 3657600, 10363200, 914400,
        para(sub, 2000, false, style.text));
    } else {
      shapes += textBox(3, 'Title', 685800, 457200, 10820400, 914400,
        para(s.title, 3200, true, style.title));
      var paras = s.bullets.map(function (b) { return para(b, 2000, false, style.text, true); }).join('');
      if (!paras) paras = para('', 2000, false, style.text);
      shapes += textBox(4, 'Body', 914400, 1600200, 10363200, 4572000, paras);
    }
    if (deck.showSource && s.sourcePage > 0)
      shapes += textBox(5, 'Source', 914400, 6309360, 9144000, 365760,
        para('來源：原 PDF 第 ' + s.sourcePage + ' 頁', 1200, false, style.text));
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">' +
      '<p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="' + style.bg + '"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>' +
      '<p:spTree>' + grpPr() + shapes + '</p:spTree></p:cSld></p:sld>';
  }
  function notesXml(s, deck) {
    var text = deck.withNotes ? (s.notes || '') : '';
    if (s.sourcePage > 0) text += (text ? '\n' : '') + '來源：原 PDF 第 ' + s.sourcePage + ' 頁';
    var paras = String(text || '').split('\n').filter(Boolean)
      .map(function (t) { return para(t, 1400, false, '000000'); }).join('') ||
      para('', 1400, false, '000000');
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
    templateById: templateById, clampPages: clampPages,
    buildOutlineMessages: buildOutlineMessages, parseOutlineReply: parseOutlineReply,
    normalizeSlides: normalizeSlides, fallbackOutline: fallbackOutline, buildPptx: buildPptx };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.AiPresentationCore = api;
})(typeof window !== 'undefined' ? window : globalThis);
