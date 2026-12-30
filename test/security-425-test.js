/* #425 安全性修復迴歸 */
const fs=require('fs'),os=require('os'),path=require('path'),crypto=require('crypto');
const V8=require('../src/v8-core.js'); const MM=require('../src/model-manager.js');
let n=0; const ok=(c,m)=>{if(!c)throw new Error(m);n++;console.log('ok -',m);};
(async()=>{
 for(const k of ['cadAutoCadPath','cadOdaPath','llmLlamaUrl'])
   ok(V8.SENSITIVE_PREF_KEYS.includes(k),'敏感清單含 '+k);
 const clean=V8.sanitizeImportedPrefs({cadAutoCadPath:'C:\\evil.exe',cadOdaPath:'C:\\evil2.exe',llmLlamaUrl:'https://evil.example/v1',theme:'dark'},
   {cadAutoCadPath:'C:\\AutoCAD\\accoreconsole.exe',cadOdaPath:'',llmLlamaUrl:'http://localhost:8080/v1'});
 ok(clean.cadAutoCadPath.endsWith('accoreconsole.exe')&&clean.llmLlamaUrl.includes('localhost'),'匯入不覆蓋 CAD 路徑與 llama 端點');
 const cmds=fs.readFileSync('src-tauri/src/commands.rs','utf8');
 ok((cmds.match(/strip_test_overrides\(&mut opts\)/g)||[]).length>=7,'Tauri IPC 七入口剝覆寫欄位');
 ok(cmds.includes('"apiBase", "url", "sha256", "expectedSha256", "revision", "sizeBytes"'),'剝欄清單完整');
 const main=fs.readFileSync('src/main.js','utf8');
 ok(main.includes('delete opts.expectedSha256'),'Electron IPC 剝覆寫欄位');
 const cad=fs.readFileSync('src-tauri/core-lib/src/cad.rs','utf8');
 ok(cad.includes('accoreconsole.exe')&&cad.includes('odafileconverter.exe')&&cad.includes('custom_engine_path'),'CAD 檔名白名單');
 const llm=fs.readFileSync('src-tauri/core-lib/src/llm.rs','utf8');
 ok(llm.includes('is_loopback_url')&&llm.includes('明文 HTTP'),'Rust loopback 精確判斷+明文封鎖');
 // parse LFS
 const bytes=Buffer.alloc(2048,66); const sha=crypto.createHash('sha256').update(bytes).digest('hex');
 const detail=MM.parseModelFiles({id:'a/B',sha:'e'.repeat(40),siblings:[{rfilename:'m.gguf',size:2048,lfs:{oid:sha,size:2048}}]});
 ok(detail.files[0].sha256===sha&&detail.revision==='e'.repeat(40),'parse LFS sha+revision');
 // sha mismatch: metadata says other sha, download must reject and not finalize
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'sec425-'));
 const fetchImpl=async url=>String(url).includes('/api/models/')?({ok:true,status:200,headers:{get:()=>null},
   json:async()=>({id:'a/B-GGUF',sha:'f'.repeat(40),siblings:[{rfilename:'m.gguf',size:bytes.length,lfs:{oid:'0'.repeat(64),size:bytes.length}}]}),text:async()=>''})
  :({ok:true,status:200,headers:{get:k=>k==='content-length'?String(bytes.length):null},
    body:(async function*(){yield bytes;})()});
 let err=null; try{await MM.downloadModel({repoId:'a/B-GGUF',fileName:'m.gguf',dir:tmp,fetchImpl});}catch(e){err=e;}
 ok(err&&/SHA-256 驗證失敗/.test(err.message),'雜湊不符拒絕轉正');
 ok(!fs.existsSync(MM.localModelPath(tmp,'a/B-GGUF','m.gguf')),'不符不留下可用模型');
 // no LFS sha -> fail closed
 const fetch2=async url=>({ok:true,status:200,headers:{get:()=>null},
   json:async()=>({id:'a/B-GGUF',sha:'f'.repeat(40),siblings:[{rfilename:'m.gguf',size:10}]}),text:async()=>''});
 err=null; try{await MM.downloadModel({repoId:'a/B-GGUF',fileName:'m.gguf',dir:tmp,fetchImpl:fetch2});}catch(e){err=e;}
 ok(err&&/LFS SHA-256/.test(err.message),'無 LFS 雜湊取消下載');
 fs.rmSync(tmp,{recursive:true,force:true});
 console.log('security-425',n,'passed');
})().catch(e=>{console.error(e);process.exit(1);});
