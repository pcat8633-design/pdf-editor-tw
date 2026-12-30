/* 翻譯取代核心（原 #55 第二期；AI Agent 已取消 #342）。 */
const A = require('../src/translate-replace-core.js');
let pass = 0, fail = 0;
const check = (n, ok, d) => { ok ? pass++ : fail++;
  console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? ' — ' + d : '')); };
/* 翻譯取代 */
check('英文可翻', A.isTranslatable('Warning: read the safety guide'));
check('純數字不翻', !A.isTranslatable('2026-12-24  1,234.50'));
check('已中文不翻', !A.isTranslatable('警告：請閱讀安全指南'));
check('網址不翻', !A.isTranslatable('https://example.com/a'));
const segs = Array.from({length:45},(_,i)=>({id:'s'+i,text:'Segment number '+i+' text'}));
const chunks = A.chunkSegments(segs, 3000, 20);
check('切批段數', chunks.length===3 && chunks[0].length===20);
const tm = A.buildTranslateMessages([{id:'p1b0',text:'Warning'}]);
check('翻譯 prompt 台灣用語+JSON', tm[0].content.includes('台灣') && tm[0].content.includes('translations'));
const pr = A.parseTranslations('{"translations":[{"id":"p1b0","text":"警告"}]}', ['p1b0','p1b1']);
check('譯文解析+漏段', pr.translations.p1b0==='警告' && pr.missing[0]==='p1b1');
/* 小模型容錯：未知 id 依序補位、重複保留第一筆、空譯文算漏段，
   都不整批失敗（wang 回報小模型一直未知段落 id 失敗） */
const unk = A.parseTranslations('{"translations":[{"id":"x","text":"y"}]}',['p1b0']);
check('未知 id 自動補位不整批失敗', unk.translations.p1b0==='y' && unk.repaired===1);
const dup = A.parseTranslations('{"translations":[{"id":"p1b0","text":"a"},{"id":"p1b0","text":"b"}]}',['p1b0']);
check('重複 id 保留第一筆', dup.translations.p1b0==='a');
const emp = A.parseTranslations('{"translations":[{"id":"p1b0","text":"  "},{"id":"p1b1","text":"乙"}]}',['p1b0','p1b1']);
check('空譯文算漏段不整批失敗', emp.missing[0]==='p1b0' && emp.translations.p1b1==='乙');
check('方括號 id 對位', A.parseTranslations('{"translations":[{"id":"[p1b0]","text":"甲"}]}',['p1b0']).translations.p1b0==='甲');
check('數字序號 id 對位', A.parseTranslations('{"translations":[{"id":1,"text":"甲"},{"id":"2","text":"乙"}]}',['p1b0','p1b1']).translations.p1b1==='乙');
check('對照表根層', A.parseTranslations('{"p1b0":"甲"}',['p1b0']).translations.p1b0==='甲');
check('單段純文字救援', A.parseTranslations('警告：請閱讀',['p1b0']).translations.p1b0==='警告：請閱讀');
check('純文字逐行救援', A.parseTranslations('[p1b0] 甲\n[p1b1] 乙',['p1b0','p1b1']).translations.p1b1==='乙');
let garbage=false; try{ A.parseTranslations('抱歉無法翻譯',['p1b0','p1b1']); }catch(e){ garbage=/逐段重送/.test(e.message); }
check('完全救不到才白話錯誤', garbage);
check('短譯文不縮字', A.fitFontSize(14,'警告',200,20)===14);
check('長譯文縮字塞入', A.fitFontSize(14,'警告：請務必閱讀安全與操作指南的所有內容說明',200,20)<14);
check('字級下限 6', A.fitFontSize(14,'字'.repeat(500),100,15)>=6);
/* 清單逐項拆段（wang：翻譯取代清單擠段落換行亂） */
const listBlk={x:60,y:623,w:400,h:89,fontSize:12,lineHeight:1.5,lines:[
 {x:60,y:700,w:300,size:12,text:'1. Check the battery level'},
 {x:60,y:682,w:280,size:12,text:'2. Inspect propellers for damage'},
 {x:78,y:664,w:200,size:12,text:'and replace if cracked'},
 {x:60,y:646,w:320,size:12,text:'3. Calibrate the compass'}]};
const parts=A.splitTranslateBlock(listBlk);
check('清單逐項拆 3 項（續行併入）', parts && parts.length===3 && parts[1].text.includes('replace'));
check('清單項原位置/欄寬/行距', parts && parts[0].x===60 && parts[0].w===400 &&
  Math.abs(parts[0].y+parts[0].h-712)<0.01 && parts[0].lineHeight===1.5);
check('清單項不重疊', parts && parts[0].y>=parts[1].y+parts[1].h-1 &&
  parts[1].y>=parts[2].y+parts[2].h-1);
const paraBlk={x:60,y:641,w:400,h:71,fontSize:12,lineHeight:1.5,lines:[
 {x:60,y:700,w:398,size:12,text:'This paragraph wraps across the full column width and'},
 {x:60,y:682,w:395,size:12,text:'continues on the next line with more explanation and'},
 {x:60,y:664,w:180,size:12,text:'ends here.'}]};
check('一般段落不拆', A.splitTranslateBlock(paraBlk)===null);
/* 表格逐格拆段（wang 截圖 #193：檢查表整表併成一段） */
const tblLines=[];
[['Arms',90],['Findings',470],['Notes',540]].forEach(([t,x])=>
  tblLines.push({x,y:700,w:50,size:9,text:t,bold:true}));
let tblY=700;
for(let i=1;i<=5;i++){ tblY-=16; const y=tblY;
  tblLines.push({x:65,y,w:12,size:9,text:String(i)});
  tblLines.push({x:90,y,w:360,size:9,text:'Inspection item description number '+i});
  tblLines.push({x:470,y,w:20,size:9,text:'OK'});
  if(i===2){ tblY-=13; tblLines.push({x:90,y:tblY,w:60,size:9,text:'wrapped tail'}); }
}
const tblBlk={x:60,y:600,w:540,h:110,fontSize:9,lineHeight:1.25,lines:tblLines};
const tblParts=A.splitTranslateBlock(tblBlk);
check('表格逐格拆（表頭+編號/說明/結果）', tblParts && tblParts.length===3+5*3);
check('表格格欄位保留（說明欄寬不跨結果欄）', tblParts &&
  tblParts.filter(u=>u.x===90).every(u=>u.x+u.w<=470) &&
  tblParts.some(u=>u.text==='OK'&&u.x===470));
check('表格續行併回說明格', tblParts &&
  tblParts.some(u=>u.text.includes('number 2 wrapped tail')));
check('表格格不重疊整表', tblParts && tblParts.every(u=>u.h<60));
/* 同列被併成一段（parts 含大間隔）也要逐格拆 */
const mergedBlk={x:60,y:640,w:540,h:60,fontSize:9,lineHeight:1.25,lines:[1,2,3].map(i=>({
  x:65,y:700-i*16,w:475,size:9,text:i+' Item text here OK',
  parts:[{str:String(i),x:65,w:8},{str:'Item text here',x:90,w:90},
    {str:'OK',x:470,w:20}]}))};
const mergedParts=A.splitTranslateBlock(mergedBlk);
check('同列併段仍逐格拆', mergedParts && mergedParts.length===9 &&
  mergedParts.some(u=>u.text==='OK'&&u.x===470));
/* 單列表頭多欄逐格 */
const headParts=A.splitTranslateBlock({x:60,y:690,w:540,h:14,fontSize:9,lines:[
  {x:90,y:700,w:40,size:9,text:'Arms'},{x:470,y:700,w:50,size:9,text:'Findings'},
  {x:540,y:700,w:40,size:9,text:'Notes'}]});
check('單列表頭逐格拆', headParts && headParts.length===3);
check('顯式換行計入字級配框', A.fitFontSize(12,'第一行文字\n第二行文字\n第三行文字',400,18,1.5)<12);
check('翻譯 prompt 保留清單編號', A.buildTranslateMessages([{id:'p1b0s0',text:'1. Check'}])[0]
  .content.includes('清單'));


/* wang 截圖：整份譯俄文後半中文殘留被計入已取代、□亂碼、重疊 */
check('俄文譯文照抄中文被拒', !A.validateTranslation(
  '區間3168（潮州 → 后里）09:14', '區間3168（潮州 → 后里）09:14', 'ru').ok);
check('俄文譯文殘留中文被拒', !A.validateTranslation(
  '詳細資訊', 'Подробная информация 詳細資訊', 'ru').ok);
check('俄文正確譯文通過', A.validateTranslation(
  '區間3168（潮州 → 后里）', 'Линия 3168 (Чжау → Хоули)', 'ru').ok);
check('圖示亂碼清除', A.cleanTranslateText('□ 自強�(3000)116') === '自強 (3000)116');
const ruParse = A.parseTranslations(JSON.stringify({translations:[
  {id:'p1',text:'詳細資訊'},{id:'p2',text:'Подробная информация'}]}),
  [{id:'p1',text:'詳細資訊'},{id:'p2',text:'詳細資訊'}], 'ru');
check('殘留段算漏段不計成功', ruParse.missing.includes('p1') &&
  ruParse.translations.p2 && ruParse.rejected.p1);
check('嚴格重送提示要求音譯不留中文',
  A.buildTranslateMessages([{id:'p1',text:'潮州'}],'俄文',{strict:true})[0]
    .content.includes('不可留下中文漢字'));
check('送翻前清亂碼', !A.buildTranslateMessages(
  [{id:'p1',text:'□潮州'}],'俄文')[1].content.includes('□'));
check('俄文長詞塞框縮字', A.fitFontSize(12,
  'Подробная информация о расписании поездов', 180, 15, 1.3) < 12);
/* #193 wang 2026-12-26 截圖：單一「快」殘留佔比低被放行計入已取代 */
check('#193 單字快殘留被拒', !A.validateTranslation(
  '區間快3054（枋寮 → 新左營）',
  'Сегмент 快3054（Фанляо → СиньЦзяо）', 'ru').ok);
check('#193 時刻表列完整俄文無CJK通過', A.validateTranslation(
  '區間快3054（枋寮 → 新左營）',
  'Пригородный экспресс 3054 (Фанляо → Синьцзоин)', 'ru').ok);
check('#193 詳細資訊完整俄文通過', A.validateTranslation(
  '詳細資訊', 'Подробная информация', 'ru').ok);
check('#193 英文目標單字殘留被拒', !A.validateTranslation(
  '區間快3054（枋寮 → 新左營）',
  'Local Express 快3054 (Fangliao to Xinzuoying)', 'en').ok);
const ruParse193 = A.parseTranslations(JSON.stringify({translations:[
  {id:'p2b0',text:'Сегмент 快3054（Фанляо → СиньЦзяо）'},
  {id:'p2b1',text:'Подробная информация'}]}),
  [{id:'p2b0',text:'區間快3054（枋寮 → 新左營）'},
   {id:'p2b1',text:'詳細資訊'}], 'ru');
check('#193 單字殘留段算漏段不計成功', ruParse193.missing.includes('p2b0') &&
  ruParse193.translations.p2b1 && ruParse193.rejected.p2b0);
check('#193 單一中文字段落納入翻譯', A.isTranslatable('快', 'ru') === true);
check('#193 單字目標繁中不翻', A.isTranslatable('快', 'zh-tw') === false);
check('#193 混排俄文含中文納入重翻',
  A.isTranslatable('Сегмент 快3054（Фанляо → СиньЦзяо）', 'ru') === true);
check('#193 純俄文段落跳過',
  A.isTranslatable('Подробная информация о расписании', 'ru') === false);
check('#193 嚴格提示含車種站名範例',
  A.buildTranslateMessages([{id:'p1',text:'區間快3054'}],'俄文',{strict:true})[0]
    .content.includes('區間快3054'));
check('#193 一般提示也要求不留漢字',
  A.buildTranslateMessages([{id:'p1',text:'潮州'}],'俄文')[0]
    .content.includes('不可留下中文漢字（任何一個都不行）'));


/* #193 wang 截圖：翻譯排版防遮擋（字級/換行/表格欄寬/圖片線條/溢出） */
const layoutImg=A.planTranslateLayout(
  {x:60,y:700,w:180,h:15,fontSize:12},
  'Подробная информация о расписании поездов',
  [{x:260,y:650,w:200,h:120,kind:'image'}],{w:612,h:792});
check('#193 排版避開右方圖片不擴入', !layoutImg.overflow &&
  layoutImg.x+layoutImg.w<=256 && layoutImg.lines.length>=2);
const layoutTable=A.planTranslateLayout(
  {x:60,y:700,w:90,h:30,fontSize:12},
  'Функция препятствия и описание работы системы',
  [{x:55,y:690,w:1,h:50,kind:'line'},{x:155,y:690,w:1,h:50,kind:'line'},
   {x:55,y:689,w:101,h:1,kind:'line'},{x:55,y:739,w:101,h:1,kind:'line'}],
  {w:612,h:792});
check('#193 表格欄寬約束不跨格線', layoutTable.inTable &&
  layoutTable.x>=56 && layoutTable.x+layoutTable.w<=154 &&
  layoutTable.y>=690 && layoutTable.y+layoutTable.h<=738);
check('#193 表格內自動縮字適框', layoutTable.size<12 && !layoutTable.overflow);
const layoutLine=A.planTranslateLayout(
  {x:60,y:700,w:220,h:15,fontSize:12},
  'Подробная информация о расписании поездов и безопасности полёта',
  [{x:40,y:682,w:500,h:1,kind:'line'}],{w:612,h:792});
check('#193 換行不壓下方分隔線', layoutLine.overflow || layoutLine.y>=686);
const layoutOverflow=A.planTranslateLayout(
  {x:60,y:700,w:70,h:15,fontSize:12},
  'Подробная информация о расписании поездов и безопасности полёта '.repeat(4),
  [{x:140,y:650,w:200,h:120,kind:'image'},
   {x:40,y:682,w:500,h:1,kind:'line'}],{w:612,h:792});
check('#193 放不下標溢出不靜默套用', layoutOverflow.overflow===true &&
  /放不下/.test(layoutOverflow.reason));
check('#193 俄文單字整體換行不斷字',
  A.wrapTranslateText('Функция препятствия',90,12).every(l=>
    l==='Функция'||l==='препятствия'));
const layoutHeading=A.planTranslateLayout(
  {x:60,y:700,w:120,h:28,fontSize:24,bold:true},
  'Начало работы',[],{w:612,h:792});
check('#193 標題安全擴寬不亂縮', !layoutHeading.overflow &&
  layoutHeading.size>=20 && layoutHeading.w>120);

/* 翻譯炸開根本修正：整頁聯合排版、母區塊障礙、優先縮字不擴框 */
(function(){
  const items=[];
  for(let r=0;r<8;r++) for(let c=0;c<2;c++)
    items.push({page:0,x:60+c*260,y:700-r*36,w:220,h:26,fontSize:12,
      pageW:612,pageH:792,
      translated:'Подробная информация о расписании поездов и безопасности полёта, описание функции препятствия и работы системы',
      obstacles:[{x:50,y:430,w:512,h:300,kind:'text'}]});
  const plans=A.planTranslateLayouts(items);
  const okPlans=plans.filter(p=>p&&!p.overflow);
  let overlap=false;
  for(let i=0;i<okPlans.length;i++) for(let j=i+1;j<okPlans.length;j++){
    const a=okPlans[i],b=okPlans[j];
    const ix=Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x);
    const iy=Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y);
    if(ix>2&&iy>2) overlap=true;
  }
  check('炸開修正：密集整頁譯文框互不重疊', !overlap && okPlans.length>=12);
  check('炸開修正：譯文框不擴進鄰欄原文',
    okPlans.every(p=>p.x<320 ? p.x+p.w<=322 : p.x>=318));
  const parent=A.planTranslateLayout({x:60,y:700,w:180,h:15,fontSize:12},
    'Подробная информация о расписании поездов',
    [{x:40,y:600,w:500,h:160,kind:'text'},
     {x:260,y:690,w:200,h:40,kind:'text'}],{w:612,h:792});
  check('炸開修正：母區塊不讓鄰字避讓失效',
    parent.overflow || parent.x+parent.w<=254);
  const shrink=A.planTranslateLayout({x:60,y:700,w:300,h:30,fontSize:12},
    'Подробная информация о расписании поездов и безопасности полёта '.repeat(2),
    [],{w:612,h:792});
  check('炸開修正：優先縮字留在原框附近不炸開',
    !shrink.overflow && shrink.w<=330 && shrink.h<=52);
})();
/* 誤判放不下（wang 截圖 Skydio 投影片）：原文印在整頁背景圖上，
   背景圖不是障礙；大標題/條列自動調字級放得下，不取消勾選 */
(function(){
  const bg=[{x:0,y:0,w:960,h:540,kind:'image'}];
  const title=A.planTranslateLayout({x:300,y:180,w:360,h:55,fontSize:44},
    'Представление Skydio X2',bg,{w:960,h:540});
  check('誤判修正：背景圖上大標題自動調字級一行放下',
    !title.overflow && title.lines.length===1 && title.size>=28 && title.size<44);
  const mk=(y,t)=>({page:0,x:180,y,w:320,h:40,fontSize:32,pageW:960,pageH:540,
    translated:t,obstacles:bg});
  const bullets=A.planTranslateLayouts([
    mk(420,'Контроллер Skydio X2'),mk(350,'Беспилотник Skydio X2'),
    mk(280,'Представление экрана управления'),mk(210,'Настройка режима работы')]);
  check('誤判修正：背景圖上條列全放得下不誤判',
    bullets.every(p=>p&&!p.overflow&&p.size>=20));
  const relax=A.planTranslateLayout({x:60,y:700,w:220,h:15,fontSize:12},
    ('Подробная информация о расписании поездов и безопасности полёта, '+
     'описание функции препятствия и работы системы. ').repeat(3),[],{w:612,h:792});
  check('誤判修正：判放不下前自動縮字用安全框再試',
    !relax.overflow && relax.size<=7);
})();
/* 放寬限制（wang：翻譯塞不進去、連「好的」都被取消勾選）：
   表格小列高安全框至少保留原格高、格線留白改小、需高不加
   過嚴 padding、字級/行距下限放寬；短譯文不縮字、長譯文
   自動縮字塞進格內，真的放不下才 overflow。 */
(function(){
  const cell=(x,y,w,h)=>[{x:x-3,y:600,w:1,h:180,kind:'line'},
    {x:x+w+2,y:600,w:1,h:180,kind:'line'},
    {x:x-3,y:y-2,w:w+6,h:1,kind:'line'},
    {x:x-3,y:y+h+1,w:w+6,h:1,kind:'line'}];
  const ok=A.planTranslateLayout({x:260,y:700,w:50,h:11,fontSize:9},
    '好的',cell(260,700,50,11),{w:612,h:792});
  check('放寬：表格小列高短譯文不誤判不縮字',
    !ok.overflow && ok.size===9 && ok.inTable);
  const item=A.planTranslateLayout({x:60,y:700,w:180,h:11,fontSize:9},
    '9 導航相機鏡頭：無顆粒/刮痕',cell(60,700,180,11),{w:612,h:792});
  check('放寬：檢查表編號格原字級放得下',
    !item.overflow && item.size===9 && item.lines.length===1);
  const ru=A.planTranslateLayout({x:60,y:700,w:180,h:11,fontSize:9},
    '9. Навигационная камера: без частиц и царапин',
    cell(60,700,180,11),{w:612,h:792});
  check('放寬：長譯文自動縮字塞進格內不取消勾選',
    !ru.overflow && ru.size<9 && ru.size>=6 &&
    ru.x+ru.w<=241 && ru.y>=698 && ru.y+ru.h<=712);
  const narrow=A.planTranslateLayout({x:60,y:700,w:90,h:11,fontSize:9},
    'Проверка камеры и линзы',cell(60,700,90,11),{w:612,h:792});
  check('放寬：窄欄譯文縮字一行放下', !narrow.overflow);
})();
/* 誤判放不下（wang 2026-12-30 投影片段落，自己複製貼上明明
   放得下）：斜置照片外框/設計線本來就擦到原文框，安全框不得
   切到比原框小、原框候選不得全被拒；障礙只擋擴出原框之外。
   截圖不上傳，本測試以合成幾何重現。 */
(function(){
  const zh='Skydio X2E 是企業應用的頂尖智能空中工具，將突破性的自主性軟體與堅固可摺疊的機身設計結合，方便打包即走，並具備高達三十五分鐘的飛行時間，配備六支航拍導航鏡頭，實現障礙避開，並搭載雙感測器負載。無論是情境感知、資產檢視、安全與巡邏等應用，都能讓企業與民間機構輕鬆擴充無人機隊，且僅需少量訓練，徹底消除進入無人機革命的門檻。';
  const seg={x:55,y:300,w:460,h:180,fontSize:16,lineHeight:1.25,
    lines:Array.from({length:11},()=>({}))};
  const slide=A.planTranslateLayout(seg,zh,
    [{x:150,y:400,w:760,h:140,kind:'image'},
     {x:55,y:255,w:460,h:30,kind:'text'}],{w:960,h:540});
  check('誤判修正：斜置圖片外框擦原框不判放不下',
    !slide.overflow && slide.w<=460 && slide.h<=180 && slide.size>=12);
  const line=A.planTranslateLayout(seg,zh,
    [{x:40,y:320,w:500,h:1,kind:'line'}],{w:960,h:540});
  check('誤判修正：設計線穿原框留在原框不亂擴',
    !line.overflow && line.w<=460 && line.h<=180);
  const tight=A.planTranslateLayout(
    {x:60,y:700,w:200,h:60,fontSize:20,lineHeight:1.3,lines:[{},{},{}]},
    '這是企業應用的頂尖智能空中工具，具備自主性軟體與堅固可摺疊的機身設計，方便打包即走，飛行時間長，配備航拍導航鏡頭與雙感測器負載，適用於資產檢視、安全與巡邏等應用，訓練需求少量。',
    [{x:268,y:680,w:200,h:120,kind:'image'},
     {x:60,y:672,w:200,h:25,kind:'text'}],{w:612,h:792});
  check('誤判修正：原框保底縮字塞得下不取消勾選',
    !tight.overflow && tight.w<=200 && tight.h<=60 && tight.size<=9);
})();
console.log(pass + '/' + (pass + fail));
process.exit(fail ? 1 : 0);
