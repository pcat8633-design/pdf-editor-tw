const assert=require('assert'),fs=require('fs'),path=require('path');
const app=fs.readFileSync(path.join(__dirname,'..','src/renderer/app.js'),'utf8');
const ux=fs.readFileSync(path.join(__dirname,'..','src/renderer/ux.js'),'utf8');
const I=require('../src/i18n-core.js'); let n=0; const ok=(c,m)=>{assert(c,m);n++;};
ok(app.includes('pageProperties: async'),'action exists');
for(const z of ['頁面大小','點數尺寸','方向','旋轉角度','註解數量','表單欄位','MediaBox','CropBox','TrimBox','BleedBox','ArtBox','真實頁面預覽','裁切頁面…','調整頁面尺寸…'])
  ok(app.includes(z),'dialog field '+z);
ok(app.includes('renderPageToCanvas(pg'),'real preview render');
ok(app.includes("$('#props')")&&app.includes("$('#props-body')"),'built-in props panel');
ok(!app.includes('pagePropsModalSize'),'no separate modal');
ok(ux.includes("label: '頁面屬性'"),'thumb context menu entry');
ok(ux.includes('pageProperties(idx)'),'menu opens clicked page');
for(const z of ['頁面屬性…','裁切頁面…','調整頁面尺寸…']){
  ok(I.t('en',z)!==z,'en '+z); ok(I.t('ru',z)!==z,'ru '+z);}
console.log('page-properties',n,'passed');
