/* 圖片轉 CAD 圖塊：描形狀＋細節、DXF 圖塊定義/插入、UI 入口。
   執行：node test/image-cad-block-test.js */
'use strict';
const fs = require('fs');
const path = require('path');
const C = require('../src/image-cad-core.js');
// 自帶最小 DXF 讀回（舊 dxf-core 已隨 PDF 轉 CAD 取消移除）
const D = { parseDxf(dxf){ const lines=dxf.split('\n'); const ents=[]; let cur=null;
  for(let i=0;i+1<lines.length;i+=2){ const code=lines[i].trim(), val=lines[i+1].trim();
    if(code==='0'){ if(cur)ents.push(cur); cur={type:val,pts:[]}; }
    else if(cur&&(code==='10'||code==='11'))cur.pts.push([parseFloat(val),0]);
    else if(cur&&(code==='20'||code==='21')&&cur.pts.length)cur.pts[cur.pts.length-1][1]=parseFloat(val); }
  if(cur)ents.push(cur);
  return { entities: ents.filter(e=>['LWPOLYLINE','LINE','CIRCLE','ELLIPSE','TEXT'].includes(e.type)) }; },
  bounds(ents){ let minX=1e9,minY=1e9,maxX=-1e9,maxY=-1e9;
    ents.forEach(e=>e.pts.forEach(pt=>{minX=Math.min(minX,pt[0]);maxX=Math.max(maxX,pt[0]);minY=Math.min(minY,pt[1]);maxY=Math.max(maxY,pt[1]);}));
    return {minX,minY,maxX,maxY}; } };
let pass = 0, fail = 0;
const check = (n, ok, d) => { ok ? pass++ : fail++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? ' — ' + d : '')); };

function canvas(w, h) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) data.set([255, 255, 255, 255], i * 4);
  return { width: w, height: h, data,
    set(x, y, rgb) { if (x >= 0 && y >= 0 && x < w && y < h) data.set([...rgb, 255], (y * w + x) * 4); } };
}
// 花瓶：外形 + 橫條紋細節
function vase() {
  const img = canvas(200, 240);
  for (let y = 20; y < 220; y++) {
    const t = (y - 20) / 200, half = 18 + 55 * Math.sin(Math.PI * Math.min(1, t * 1.15));
    for (let x = 0; x < 200; x++)
      if (Math.abs(x - 100) < half) img.set(x, y, y % 36 < 7 ? [30, 30, 160] : [70, 120, 200]);
  }
  return img;
}
// 腳踏車：兩輪圈 + 車架粗線 + 座椅/把手
function bicycle() {
  const img = canvas(320, 200);
  const thick = (x, y, r, rgb) => { for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) img.set(x + dx, y + dy, rgb); };
  const line = (x1, y1, x2, y2, rgb) => {
    const n = Math.ceil(Math.hypot(x2 - x1, y2 - y1));
    for (let i = 0; i <= n; i++) thick(Math.round(x1 + (x2 - x1) * i / n), Math.round(y1 + (y2 - y1) * i / n), 2, rgb);
  };
  for (const cx of [70, 250]) for (let a = 0; a < Math.PI * 2; a += 0.01)
    thick(Math.round(cx + 48 * Math.cos(a)), Math.round(140 + 48 * Math.sin(a)), 2, [20, 20, 20]);
  line(70, 140, 150, 70, [180, 30, 30]); line(150, 70, 235, 75, [180, 30, 30]);
  line(235, 75, 250, 140, [180, 30, 30]); line(150, 70, 165, 140, [180, 30, 30]);
  line(165, 140, 70, 140, [180, 30, 30]); line(165, 140, 235, 75, [180, 30, 30]);
  line(135, 62, 168, 62, [20, 20, 20]); line(228, 58, 248, 66, [20, 20, 20]);
  return img;
}

const v = C.imageToBlockDxf(vase(), { detail: 65, targetWidthMm: 120, name: 'vase-1', mode: 'trace' });
check('花瓶描出外形', v.stats.outline === 1, JSON.stringify(v.stats));
check('花瓶有細節線', v.stats.detail >= 5, 'detail=' + v.stats.detail);
check('圖塊寬度照指定 mm', Math.abs(v.stats.widthMm - 120) < 0.01);
check('圖塊名正規化', v.block.name === 'VASE_1');
check('DXF 含 BLOCK 定義與 INSERT', v.dxf.includes('\nBLOCK\n') && v.dxf.includes('\nINSERT\n') && v.dxf.includes('VASE_1'));
check('DXF 圖層分外形/細節', v.dxf.includes('BLOCK-OUTLINE') && v.dxf.includes('BLOCK-DETAIL'));
check('DXF 單位 mm', v.dxf.includes('$INSUNITS'));
const parsed = D.parseDxf(v.dxf);
const b = D.bounds(parsed.entities);
check('DXF 讀回圖元數一致', parsed.entities.length === v.stats.entities, parsed.entities.length + '/' + v.stats.entities);
check('DXF 讀回寬度約 120mm', b && Math.abs((b.maxX - b.minX) - 120) < 2, b && (b.maxX - b.minX).toFixed(2));
check('圖塊原點在左下附近', b && Math.abs(b.minX) < 2 && Math.abs(b.minY) < 2);

const bike = C.traceImageToBlock(bicycle(), { detail: 65, targetWidthMm: 1800, name: 'BICYCLE', mode: 'trace' });
check('腳踏車描出多部件', bike.stats.entities >= 3, JSON.stringify(bike.stats));
check('腳踏車寬高比例合理', bike.stats.widthMm === 1800 && bike.stats.heightMm > 700 && bike.stats.heightMm < 1200,
  bike.stats.widthMm + 'x' + bike.stats.heightMm);

const low = C.traceImageToBlock(vase(), { detail: 10, targetWidthMm: 100, mode: 'trace' });
const high = C.traceImageToBlock(vase(), { detail: 95, targetWidthMm: 100, mode: 'trace' });
check('細節量越高保留越多', high.stats.points > low.stats.points && high.stats.detail >= low.stats.detail,
  `low ${low.stats.detail}/${low.stats.points} high ${high.stats.detail}/${high.stats.points}`);

let threw = false;
try { C.traceImageToBlock(canvas(50, 50), {}); } catch (e) { threw = /找不到|描不出/.test(e.message); }
check('空白圖誠實失敗不產空圖塊', threw);

// UI 入口與打包
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'src/renderer/index.html'), 'utf8');
const app = fs.readFileSync(path.join(root, 'src/renderer/app.js'), 'utf8');
const prepare = fs.readFileSync(path.join(root, 'scripts/prepare-tauri-frontend.js'), 'utf8');
const convert = html.slice(html.indexOf('data-panel="convert"'), html.indexOf('data-panel="share"'));
check('轉換頁籤有圖片轉圖塊入口', convert.includes('data-act="imageToCadBlock"') && convert.includes('圖片轉 DXF/DWG') && convert.includes('描形狀成圖塊'));
check('入口在轉換頁籤 CAD 群組（新做法加回雙向）', convert.includes('>CAD</div>') && convert.includes('data-act="pdfToCad"') && convert.includes('data-act="cadToPdf"'));
check('renderer 載入 image-cad-core', html.includes('../image-cad-core.js'));
check('Tauri 打包清單含 image-cad-core', prepare.includes("'image-cad-core.js'"));
check('action 實作描圖存檔', app.includes('imageToCadBlock: async') && app.includes('ImageCadCore.imageToBlockDxf'));
const core = fs.readFileSync(path.join(root, 'src/image-cad-core.js'), 'utf8');
check('自帶 DXF 寫入不依賴 dxf-core', core.includes('blockToDxf') && !core.includes('DxfCore.entitiesToDxf') && !app.slice(app.indexOf('imageToCadBlock: async'), app.indexOf('exportImages: async')).includes('DxfCore'));
const i18n = require('../src/i18n-core.js');
for (const k of ['圖片轉圖塊', '圖片轉 CAD 圖塊', '細節量', '圖塊寬度 mm', '圖塊名稱'])
  check('英俄同步 ' + k, !!i18n.DICT.en[k] && !!i18n.DICT.ru[k]);


// --- 乾淨線條：直線吸附 + 圓弧 bulge ---
const rect=[]; for(let x=0;x<=100;x+=5)rect.push([x,0.4*Math.sin(x)]); for(let y=5;y<=60;y+=5)rect.push([100.3,y]);
for(let x=95;x>=0;x-=5)rect.push([x,60]); for(let y=55;y>=5;y-=5)rect.push([0.2,y]);
const rf=C.fitLinesArcs(rect);
const hv=rf.points.filter((p,i)=>{const q=rf.points[(i+1)%rf.points.length];return Math.abs(p[0]-q[0])<0.01||Math.abs(p[1]-q[1])<0.01;}).length;
check('近水平/垂直吸附成正直線', hv>=3, 'hv='+hv+' pts='+rf.points.length);
const circ=[]; for(let a=0;a<Math.PI*2;a+=0.12)circ.push([50+40*Math.cos(a),50+40*Math.sin(a)]);
const cf=C.fitLinesArcs(circ);
check('圓擬合成圓弧 bulge', cf.bulges.some(b=>Math.abs(b)>0.05) && cf.points.length<circ.length,
  'pts '+circ.length+'->'+cf.points.length+' bulges='+cf.bulges.filter(Boolean).length);
check('DXF 寫出圓弧 bulge 42', v.dxf.includes('\n42\n'));
// --- 本地 AI 輔助固定規格 ---
check('AI 提示詞要求固定 JSON 不要簡化逐部件', /固定 JSON/.test(C.buildAiAssistPrompt()) && /不要簡化/.test(C.buildAiAssistPrompt()) && /box/.test(C.buildAiAssistPrompt()));
const spec=C.parseAiAssistSpec('{"detail":80,"outlineLayer":"a-wall","keepText":true}');
check('AI 規格驗證正規化', spec.detail===80 && spec.outlineLayer==='A-WALL');
let aiThrew=false; try{C.parseAiAssistSpec({detail:50,points:[[0,0]]});}catch(e){aiThrew=/不得含座標/.test(e.message);}
check('AI 規格含座標拒絕', aiThrew);
const aiRun=C.traceImageToBlock(vase(),{targetWidthMm:100,mode:'trace',aiSpec:{detail:80,outlineLayer:'A-OUT',detailLayer:'A-DET'}});
check('AI 規格套用圖層與細節', aiRun.stats.aiAssist && aiRun.block.entities[0].layer==='A-OUT');
// --- PDF 頁：向量/OCG 照圖層、圖片頁描圖 ---
const pdfV=C.tracePdfPageToBlock({vectorEntities:[{layer:'A-WALL',points:[[0,0],[100,0],[100,50],[0,50]]},
  {layer:'A-DOOR',points:[[10,0],[40,0],[40,30]]}]},{name:'plan'});
check('PDF 向量/OCG 圖層精準保留', pdfV.stats.source==='pdf-vector-ocg' && pdfV.block.entities[1].layer==='A-DOOR');
const pdfR=C.tracePdfPageToBlock({image:vase()},{targetWidthMm:100,mode:'trace'});
check('PDF 圖片頁走描圖管線', pdfR.stats.source==='pdf-raster-trace' && pdfR.stats.entities>1);

// --- 基本形狀方式（預設）：矩形/直線/真圓/橢圓/多邊形 + script ---
function equipment() {
  const img = canvas(300, 400);
  const rect = (x0,y0,x1,y1,rgb)=>{for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++)img.set(x,y,rgb);};
  rect(80,60,220,330,[120,120,120]);          // 筒身
  rect(50,330,260,365,[90,90,90]);            // 底座
  rect(235,40,252,330,[185,198,212]);         // 淺色管（白管在白底靠被包住辨識，合成圖用淺灰）
  for(let y=0;y<400;y++)for(let x=0;x<300;x++) // 紅手輪真圓
    if(Math.hypot(x-245,y-200)<26) img.set(x,y,[200,30,30]);
  for(let y=0;y<400;y++)for(let x=0;x<300;x++) // 橢圓蓋
    if(((x-150)/70)**2+((y-45)/18)**2<1) img.set(x,y,[60,60,160]);
  return img;
}
const eq = C.imageToBlockDxf(equipment(), { detail: 35, targetWidthMm: 840, name: 'RK75PE' });
check('基本形狀為預設方式', eq.stats.mode === 'basic', JSON.stringify(eq.stats.shapes));
check('基本形狀含矩形部件與底座梯形', eq.stats.shapes.rect >= 1 && eq.stats.shapes.polygon >= 1, JSON.stringify(eq.stats.shapes));
check('基本形狀含真圓或橢圓', eq.stats.shapes.circle + eq.stats.shapes.ellipse >= 1, JSON.stringify(eq.stats.shapes));
check('基本形狀圖層分部件', eq.dxf.includes('BLOCK-BODY') && /BLOCK-(PIPE|PART|ROUND)/.test(eq.dxf));
check('script 樣式分圖層（筒身/管路/閥門）', eq.block.entities.some(e=>e.layer==='BLOCK-BODY') &&
  eq.block.entities.some(e=>e.layer==='BLOCK-PIPE') && eq.block.entities.some(e=>e.layer==='BLOCK-VALVE'),
  JSON.stringify([...new Set(eq.block.entities.map(e=>e.layer))]));
check('不用歪多邊形湊部件', eq.stats.shapes.polygon <= 1, JSON.stringify(eq.stats.shapes));
check('閥門真圓加輻條', eq.stats.shapes.circle >= 2 && eq.stats.shapes.line >= 4, JSON.stringify(eq.stats.shapes));
check('筒身/杯身橢圓蓋', eq.stats.shapes.ellipse >= 1, JSON.stringify(eq.stats.shapes));
const eqLabel = C.imageToBlockDxf(equipment(), { detail: 35, targetWidthMm: 840, name: 'EQ2',
  aiSpec: { detail: 35, labelText: 'RK2' } });
check('script 含圖層顏色與 TEXT', eq.script.includes('BLOCK-VALVE') && eq.script.includes('CIRCLE'));
check('DXF 含 CIRCLE/ELLIPSE/LINE 基本圖元', /CIRCLE|ELLIPSE/.test(eq.dxf));
check('script 可在 AutoCAD 畫基本形狀', eq.script.includes('-LAYER') && eq.script.includes('PLINE') &&
  /CIRCLE|ELLIPSE/.test(eq.script) && eq.script.includes('ZOOM'));
const eqParsed = D.parseDxf(eq.dxf);
check('基本形狀 DXF 讀回有圖元', eqParsed.entities.length >= 3, String(eqParsed.entities.length));
const spec2 = C.parseAiAssistSpec({detail:35, parts:[{kind:'body',layer:'BODY'},{kind:'round',layer:'VALVE'}]});
check('AI 規格部件圖層', spec2.parts.body === 'BODY' && spec2.parts.round === 'VALVE');
let partThrew=false; try{C.parseAiAssistSpec({detail:35,parts:[{kind:'body',layer:'BODY',x:1}]});}catch(e){partThrew=/不得含座標/.test(e.message);}
check('AI 部件規格含座標拒絕', partThrew);
const eqAi = C.traceImageToBlock(equipment(), { detail:35, targetWidthMm:840,
  aiSpec:{detail:35, parts:[{kind:'body',layer:'BODY'}]} });
check('AI 部件圖層套用主體', eqAi.block.entities.some(e=>e.layer==='BODY'));
check('UI 基本形狀與 script 輸出選項', app.includes('icb-mode') && app.includes('本地 AI＋AutoCAD script（不簡化，全部部件）') &&
  app.includes('icb-output') && app.includes('r.script'));
for (const k of ['轉換方式','輸出格式','DXF 圖塊＋AutoCAD script','本地 AI＋AutoCAD script（不簡化，全部部件）','不簡化（全部部件）','本地 AI 輔助'])
  check('英俄同步 ' + k, !!i18n.DICT.en[k] && !!i18n.DICT.ru[k]);


// --- 不要簡化：本地 AI 逐部件規格 + 程式量測補齊 + script ---
const aiParts = { detail: 95, noSimplify: true, parts: [
  {kind:'cup',shape:'rect',layer:'BLOCK-CUP',box:[250,20,750,180]},
  {kind:'cup',shape:'ellipse',layer:'BLOCK-CUP',box:[250,0,750,60]},
  {kind:'body',shape:'rect',layer:'BLOCK-BODY',box:[260,180,740,820]},
  {kind:'pipe',shape:'rect',layer:'BLOCK-PIPE',box:[780,80,830,820]},
  {kind:'pipe',shape:'line',layer:'BLOCK-PIPE',box:[740,300,830,320]},
  {kind:'valve',shape:'circle',layer:'BLOCK-VALVE',spokes:6,box:[760,430,880,550]},
  {kind:'valve',shape:'circle',layer:'BLOCK-VALVE',spokes:4,box:[700,600,780,680]},
  {kind:'equip',shape:'rect',layer:'BLOCK-EQUIP',box:[300,820,700,930]},
  {kind:'equip',shape:'circle',layer:'BLOCK-EQUIP',spokes:8,box:[420,830,580,990]},
  {kind:'base',shape:'polygon',layer:'BLOCK-BASE',box:[160,900,880,990]},
  {kind:'label',shape:'text',layer:'BLOCK-LABEL',label:'RK75PE',box:[380,420,620,500]} ]};
const spec3 = C.parseAiAssistSpec(aiParts);
check('AI 逐部件規格保留全部部件', spec3.partList.length === 11 && spec3.partList.every(pt=>pt.box) && spec3.noSimplify);
const badBox = C.parseAiAssistSpec({detail:95,parts:[{kind:'body',shape:'rect',box:[900,900,100,100]}]});
check('AI 無效 box 丟棄不假造', badBox.partList[0].box === null);
const fullAi = C.imageToBlockDxf(equipment(), { detail: 95, targetWidthMm: 840, name: 'RK75PE', aiSpec: aiParts });
check('本地 AI 部件全畫出不簡化', fullAi.stats.aiParts === 11 && fullAi.stats.noSimplify &&
  fullAi.stats.entities > eq.stats.entities, fullAi.stats.entities + ' vs ' + eq.stats.entities);
check('AI 部件 script 含真圓橢圓文字圖層', fullAi.script.includes('CIRCLE') && fullAi.script.includes('ELLIPSE') &&
  fullAi.script.includes('RK75PE') && fullAi.script.includes('BLOCK-PIPE'));
check('AI 部件 DXF 含全部圖層', ['BLOCK-CUP','BLOCK-BODY','BLOCK-PIPE','BLOCK-VALVE','BLOCK-EQUIP','BLOCK-BASE','BLOCK-LABEL']
  .every(L => fullAi.dxf.includes(L)));
const fullMeasured = C.traceImageToBlock(equipment(), { detail: 95, targetWidthMm: 840 });
const simpMeasured = C.traceImageToBlock(equipment(), { detail: 35, targetWidthMm: 840 });
check('程式量測不簡化保留更多圖元', fullMeasured.stats.noSimplify &&
  fullMeasured.stats.entities >= simpMeasured.stats.entities,
  fullMeasured.stats.entities + ' vs ' + simpMeasured.stats.entities);
check('UI 本地 AI 輔助接線', app.includes('imageCadAiSpec') && app.includes('icb-ai') &&
  app.includes("cfg.engine === 'api'") && app.includes('aiSpec'));
check('UI 預設不簡化與 DXF+script', app.includes('value="95" selected') && app.includes('value="both" selected'));

// wang 指定 script 圖樣式：主體一個乾淨形狀+橢圓蓋、底座梯形，細節部件全保留（不拆碎主體）
const bodyRects = fullAi.block.entities.filter(e=>e.layer==='BLOCK-BODY'&&e.type==='polyline');
check('script 樣式主筒身合成乾淨主形狀', bodyRects.length>=1 && bodyRects.length<=3, String(bodyRects.length));
check('script 樣式橢圓蓋不碎裂', fullMeasured.stats.shapes.ellipse>=1 && fullMeasured.stats.shapes.ellipse<=4, String(fullMeasured.stats.shapes.ellipse));
check('script 樣式底座梯形', fullMeasured.block.entities.some(e=>e.layer==='BLOCK-BASE'&&e.kind==='polygon'));
check('script 樣式細節部件全保留', ['BLOCK-PIPE','BLOCK-VALVE','BLOCK-EQUIP','BLOCK-CUP','BLOCK-LABEL'].every(L=>fullAi.block.entities.some(e=>e.layer===L)));

// --- wang：圖片轉 CAD 不要刪除任何檔案 ---
const icbFlow = app.slice(app.indexOf('imageToCadBlock: async'), app.indexOf('exportImages: async'));
check('圖片轉 CAD 流程不刪檔', !/unlink|rmSync|removeFile|deleteFile/.test(icbFlow));
check('DXF/script 存檔都永不覆寫且保護原圖路徑',
  (icbFlow.match(/noOverwrite: true/g) || []).length >= 2 &&
  icbFlow.includes('protectPaths: protect') && icbFlow.includes('protect.concat(saved'));
check('介面明說原圖只讀不刪不覆寫', icbFlow.includes('原圖只讀取，不會刪除或覆寫'));
const mainJs = fs.readFileSync(path.join(root, 'src/main.js'), 'utf8');
const preloadJs = fs.readFileSync(path.join(root, 'src/preload.js'), 'utf8');
const bridgeJs = fs.readFileSync(path.join(root, 'src/renderer/bridge.js'), 'utf8');
const commandsRs = fs.readFileSync(path.join(root, 'src-tauri/src/commands.rs'), 'utf8');
const libRs = fs.readFileSync(path.join(root, 'src-tauri/src/lib.rs'), 'utf8');
check('Electron 存檔同名自動改名且 wx 只建新檔',
  mainJs.includes('uniqueNewPath') && mainJs.includes("{ flag: 'wx' }") &&
  mainJs.includes('opts.protectPaths'));
check('preload 轉交存檔保護選項', preloadJs.includes("ipcRenderer.invoke('save-file', bytes, defaultName, opts"));
check('Tauri 存檔同名自動改名且保護原圖',
  bridgeJs.includes('write_file_base64_no_overwrite') && bridgeJs.includes('numberedPath') &&
  bridgeJs.includes('opts.protectPaths'));
check('Rust 只建新檔不覆寫且已註冊',
  commandsRs.includes('write_file_base64_no_overwrite') && commandsRs.includes('.create_new(true)') &&
  libRs.includes('commands::write_file_base64_no_overwrite'));
const noDeleteKey = '原圖只讀取，不會刪除或覆寫；存檔位置若已有同名檔案，會自動改用新檔名，不覆寫任何檔案。';
check('英俄同步 不刪原圖說明', !!i18n.DICT.en[noDeleteKey] && !!i18n.DICT.ru[noDeleteKey]);

// --- wang：PDF 內圖片右鍵轉 CAD ---
const uxJs = fs.readFileSync(path.join(root, 'src/renderer/ux.js'), 'utf8');
check('已選取圖片右鍵選單有轉成 CAD 圖塊',
  uxJs.includes("label: '轉成 CAD 圖塊…'") && uxJs.includes('pdfImageToCadBlock(a.dataUrl'));
check('頁面內嵌圖片右鍵偵測並給轉成 CAD 圖塊',
  uxJs.includes('pageImages(pageIdx)') && uxJs.includes('extractImageDataUrl(imgHit.page, imgHit.name)') &&
  uxJs.includes('wholePageDataUrl'));
check('PDF 圖片轉換沿用同一流程且保護原 PDF',
  icbFlow.includes('pdfImageToCadBlock: async') && icbFlow.includes('preset.dataUrl') &&
  icbFlow.includes('protectPath: sources[0] ? sources[0].path : null'));
check('擷取不到像素明說不產空檔',
  uxJs.includes('此圖片無法擷取像素，無法轉成 CAD 圖塊') &&
  icbFlow.includes('此圖片無法擷取像素，無法轉成 CAD 圖塊'));
for (const k of ['轉成 CAD 圖塊…', '選取此圖片', '此圖片無法擷取像素，無法轉成 CAD 圖塊'])
  check('英俄同步 ' + k, !!i18n.DICT.en[k] && !!i18n.DICT.ru[k]);

console.log(`\nimage-cad-block: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
