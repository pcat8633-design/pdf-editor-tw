/* wang 實機：mtp- 輔助檔被列主模型卡、補下載卡片文字直排一字一行 */
const assert=require('assert'),fs=require('fs'),vm=require('vm');
let n=0;const ok=(c,m)=>{assert(c,m);n++;console.log('ok',m)};
const src=fs.readFileSync('src/renderer/model-manager.js','utf8');
const css=fs.readFileSync('src/renderer/styles.css','utf8');
const sandbox={window:{AppBridge:{esc:s=>String(s),store:{}},addEventListener(){}},document:{querySelector:()=>null,body:{}},MutationObserver:class{observe(){}},localStorage:{getItem:()=>null,setItem(){}},setInterval:()=>0,setTimeout:()=>0,console};
sandbox.window.window=sandbox.window;vm.createContext(sandbox);
try{vm.runInContext(src,sandbox)}catch(e){}
const T=sandbox.window.ModelManagerUI._test;
for(const name of ['mtp-gemma-4-E2B-it.gguf','mtp-gemma-4-26B-A4B-it.gguf'])
  ok(T.classifyModelFile(name,{auxKind:'main'}).auxType==='mtp',name+' 檔頭 main 仍認輔助檔');
ok(T.classifyModelFile('mmproj-F16.gguf',{auxKind:'main'}).auxType==='mmproj','mmproj- 優先於檔頭 main');
ok(T.classifyModelFile('gemma-4-E2B-it-MTP-Q4_K_M.gguf',{auxKind:'main'}).kind==='main','內建 MTP 主模型不誤判');
const compat={status:'unknown',detail:'檔頭確認為視覺 mmproj；與主模型是否配對要 llama.cpp 啟動載入才知道'};
const html=T.auxDownloadHtml([{type:'mmproj',label:'視覺 mmproj',file:{name:'mmproj-F16.gguf',size:940e6},recommended:true,hasMtp:false,have:{},compat}],{name:'mtp-gemma-4-E2B-it.gguf'});
ok(!html.includes('aux-dl-compat'),'補下載卡片無重複相容欄擠壓主欄');
ok((html.match(/相容性無法確認/g)||[]).length<=2,'相容文字不重複三次');
const confirm=T.downloadConfirmHtml({repoId:'x/y',fileName:'main.gguf',size:1e9,saveTo:'D:/models',hasPreselection:false,auxPairs:[{type:'mmproj',label:'視覺 mmproj',file:{name:'mmproj-F16.gguf',size:940e6},recommended:true,hasMtp:false,chosen:false,compat}]});
ok(confirm.includes('aux-compat-badge')&&!confirm.includes('aux-dl-compat'),'下載確認框相容徽章只在右欄');
ok(css.includes('.aux-dl-main{flex:1 1 auto;min-width:180px}'),'主欄有最小寬度不直排');
ok(css.includes('.aux-dl-meta{flex:0 1 190px'),'右欄可縮不擠主欄');
console.log('model-layout-aux',n,'passed');
