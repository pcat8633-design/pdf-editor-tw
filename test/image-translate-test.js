const assert=require('assert'); const Core=require('../src/translate-replace-core.js'); const Core3=require('../src/core3.js');
let n=0; const ok=(c,m)=>{assert(c,m);n++;};
// OCR words (quote image) -> items -> blocks
const words=[{text:'報價單',confidence:92,x:200,y:700,w:60,h:18},{text:'報價-2025-001',confidence:90,x:270,y:700,w:110,h:18},
{text:'服務',confidence:88,x:50,y:640,w:36,h:16},{text:'安裝',confidence:85,x:50,y:600,w:36,h:14},{text:'9000',confidence:95,x:95,y:600,w:40,h:14},{text:'BTU',confidence:90,x:140,y:600,w:30,h:14},
{text:'x',confidence:10,x:10,y:10,w:5,h:5}];
const items=Core.ocrWordsToTranslateItems(words,[]);
ok(items.length===6,'low conf noise dropped '+items.length);
ok(items.every(i=>i.ocr),'ocr flag');
const blocks=Core3.groupTextBlocks(items);
ok(blocks.length>=2,'blocks '+blocks.length);
ok(blocks.some(b=>/報價單/.test(b.text)),'title block '+JSON.stringify(blocks.map(b=>b.text)));
ok(Core.isTranslatable('安裝 9000 BTU 分離式冷氣機','ru'),'zh to ru translatable');
// dedupe vs text layer
const exist=[{str:'報價單',width:60,height:18,transform:[16,0,0,16,200,700]}];
ok(Core.ocrWordsToTranslateItems(words,exist).length===5,'dedupe overlap');
// vision parse
const v=Core.parseVisionOcrItems('```json\n{"lines":[{"text":"總計： $10,045","x":700,"y":900,"w":250,"h":30},{"text":"bad","x":-1,"y":0,"w":10,"h":10}]}\n```',612,792);
ok(v.length===1&&v[0].vision,'vision parse');
ok(Math.abs(v[0].transform[4]-428.4)<1,'vision x');
ok(Core.buildVisionOcrMessages()[1].content.includes('不要翻譯'),'vision prompt no translate');
ok(!/請先 OCR/.test(Core.emptyTranslateMessage('ru',1)),'empty msg no manual ocr');
ok(/自動 OCR/.test(Core.emptyTranslateMessage('ru',1)),'empty msg auto ocr');
// renderer wiring
const fs=require('fs'); const agent=fs.readFileSync('src/renderer/translate-replace.js','utf8');
ok(agent.includes('imageTranslateItems')&&agent.includes('ocrRecognize'),'agent ocr wiring');
ok(agent.includes('visionCapability')&&agent.includes('parseVisionOcrItems'),'agent vision wiring');
ok(!agent.includes('掃描件無文字層無法定位取代，請先 OCR'),'old block removed');
ok(agent.includes('preserveBackground: true') && agent.includes("bg: 'transparent'"),'#408 image source also transparent bg, tight cover only');
console.log('image-translate '+n+' passed');
