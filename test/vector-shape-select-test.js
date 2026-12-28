/* 既有向量線條選取編輯：縮放/移動/改色線寬/刪除/虛線保留，存檔真改寫 */
const V8 = require('../src/v8-core.js');
let pass=0,fail=0;
const check=(n,ok,d)=>{ok?pass++:fail++;console.log((ok?'PASS ':'FAIL ')+n+(d?' — '+d:''));};
const content='1 0 0 RG 2 w [6 3] 0 d 1 J 100 100 m 300 200 l S\n0 0 1 rg 50 50 80 60 re f\n';
const shapes=V8.parseVectorPaths(content);
check('解析2形狀',shapes.length===2);
check('虛線解析',!!shapes[0].dash&&shapes[0].dash.array.join()=='6,3');
const rw=V8.rewriteVectorShapes(content,[{index:0,scaleX:0.5,scaleY:2,dx:10,dy:-10,stroke:'#00ff00',lineWidth:4}]);
const after=V8.parseVectorPaths(rw.content);
check('縮放移動 bbox',after[0].bbox.join()==='110,90,100,200',after[0].bbox.join());
check('改色線寬',after[0].stroke[1]===1&&after[0].lineWidth===4);
check('虛線保留',!!after[0].dash&&after[0].dash.array.join()=='6,3',rw.content);
const del=V8.rewriteVectorShapes(content,[{index:0,delete:true}]);
check('刪除真移除',V8.parseVectorPaths(del.content).length===1&&!del.content.includes('300 200'));
const fs=require('fs');
const app=fs.readFileSync(__dirname+'/../src/renderer/app.js','utf8');
const ux=fs.readFileSync(__dirname+'/../src/renderer/ux.js','utf8');
check('頁面選取框控制點',app.includes('drawVectorSelection')&&app.includes('selectedVector'));
check('拖曳縮放移動',ux.includes('既有向量選取')&&ux.includes('scaleX'));
check('形狀工具點選既有',ux.includes('點一下既有線條'));

check('#378 距離判定', app.includes('shapeHitDistance') && app.includes('10 / Math.max'));
check('#378 不截斷內容串流', !app.slice(app.indexOf('pickVectorNear'), app.indexOf('function selectVector')).includes('slice(0, limit)'));
check('#378 選取工具點線', ux.includes("B.tool === 'select'") && ux.includes('點一下既有線條'));
check('#378 節點拖曳', ux.includes('節點拖曳改端點') && app.includes('拖節點改端點'));
const nodeRw=V8.rewriteVectorShapes(content,[{index:0,points:[[100,100],[350,260]]}]);
check('#378 節點改寫', V8.parseVectorPaths(nodeRw.content)[0].bbox.join()==='100,100,250,160');
console.log(pass+' pass, '+fail+' fail');
process.exit(fail?1:0);
// #378 CAD 細線命中：距離判定/最近優先/不截斷/選取工具/節點
