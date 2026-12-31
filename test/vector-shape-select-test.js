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
check('#378 節點拖曳', ux.includes('端點/中點控制點') && app.includes('vectorHandles'));
check('#406 右側屬性面板', app.includes('updateVectorProps') &&
  app.includes('vprop-stroke') && app.includes('vprop-opacity'));
check('#406 不透明度改寫', V8.rewriteVectorShapes(content,
  [{index:0,opacity:0.5}]).content.includes('/PWDV50 gs'));
const nodeRw=V8.rewriteVectorShapes(content,[{index:0,points:[[100,100],[350,260]]}]);
check('#378 節點改寫', V8.parseVectorPaths(nodeRw.content)[0].bbox.join()==='100,100,250,160');
/* #406 CAD CTM：座標縮小、原始線寬很大，有效粗細須換算成 pt */
const cad='q 0.2 0 0 0.2 0 0 cm 1 0 0 RG 5 w [30 15] 0 d 500 500 m 1500 500 l S Q';
const cadSh=V8.parseVectorPaths(cad)[0];
check('#406 CTM bbox',cadSh.bbox.join()==='100,100,200,0',cadSh.bbox.join());
check('#406 CTM 有效線寬',Math.abs(cadSh.lineWidth-1)<1e-9,String(cadSh.lineWidth));
check('#406 CTM 虛線換算',cadSh.dash.array.join()==='6,3');
const cadMove=V8.rewriteVectorShapes(cad,[{index:0,dx:10,dy:20,stroke:'#00ff00',lineWidth:2}]);
const cadAfter=V8.parseVectorPaths(cadMove.content);
check('#406 移動改色粗細存檔真改寫',cadAfter.length===1&&
  cadAfter[0].bbox.join()==='110,120,200,0'&&cadAfter[0].stroke[1]===1&&
  cadAfter[0].lineWidth===2,JSON.stringify(cadAfter[0]&&[cadAfter[0].bbox,cadAfter[0].lineWidth]));
check('#406 移動原處無殘留路徑',!cadMove.content.includes('500 500 m'));
const cadDel=V8.rewriteVectorShapes(cad,[{index:0,delete:true}]);
check('#406 刪除無殘留',V8.parseVectorPaths(cadDel.content).length===0&&
  !cadDel.content.includes('1500 500'));
const nested=V8.parseVectorPaths(
  'q 1 0 0 1 100 0 cm 2 0 0 2 0 0 cm 0 0 0 RG 1 w 10 0 m 20 0 l S Q')[0];
check('#406 巢狀 CTM 順序',nested.bbox.join()==='120,0,20,0'&&nested.lineWidth===2,
  nested.bbox.join()+'/'+nested.lineWidth);
check('#406 細藍高亮不粗藍',app.includes("ctx.lineWidth = 2;")&&
  !app.includes("(edit.lineWidth || sh.lineWidth || 1) * scale"));
check('#406 預覽遮原線無殘留',app.includes('drawVectorEditPreview')&&
  app.includes('drawVectorEditsPreview')&&app.includes("ctx.fillStyle = '#ffffff'"));
check('#406 預覽實際顏色粗細',app.includes('edit.stroke || rgbArrHex(sh.stroke)')&&
  app.includes('edit.lineWidth != null ? edit.lineWidth'));
check('#406 選取工具可拖線條',ux.includes("B.tool === 'select'")&&
  app.includes('vectorDragHit(px, py)'));
const v8js=fs.readFileSync(__dirname+'/../src/renderer/v8.js','utf8');
check('#406 內容窗格不截斷串流',!v8js.includes('content.slice(0, limit)'));
check('#430 遮罩後重繪交叉向量',app.includes('maskVectorOriginal')&&
  app.includes('drawVectorShapeAppearance(ctx, other, null)'));
check('#465 遮罩寬度蓋殘影不切交叉',app.includes('(sh.lineWidth || 1) * scale + 2')&&
  !app.includes('(sh.lineWidth || 1) * scale + 3'));
check('#430 多選狀態與增減',app.includes('selectedVectors')&&
  app.includes('opts.additive')&&ux.includes('additiveAtDown'));
check('#430 整組拖移',ux.includes('groupAnns')&&ux.includes('整組快照'));
/* #436 移動後重新選取：pickVectorNear 須用編輯後顯示座標，已刪跳過 */
check('#436 命中用編輯後座標',app.includes('editedShapeHitDistance(sh, edit, px, py)')&&
  app.includes('vectorEditOf(pg, sh.index)'));
check('#436 已刪形狀不選取',app.includes('if (edit.delete) continue;')&&
  app.includes('if (edit && edit.delete) return Infinity;'));
console.log(pass+' pass, '+fail+' fail');
process.exit(fail?1:0);
// #378 CAD 細線命中：距離判定/最近優先/不截斷/選取工具/節點
