/* 繁中 PDF 編輯器 v7 核心：表單格式/計算/資料、OCR 前處理、匯出版面分析。
   UMD：renderer 以 window.V7Core 使用，Node 測試以 require 使用。原創實作。 */
(function (global) {
'use strict';
function esc(s){return String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');}

/* ================= 表單：格式 / 驗證 / 計算（表單 JavaScript 產生 + 本機即時運算） ================= */
function jsStr(s){return JSON.stringify(String(s));}
function formatScript(fmt){
  if(!fmt||fmt==='none')return '';
  if(fmt==='number')return 'if(event.value!==""){var n=Number(String(event.value).replace(/,/g,""));if(!isNaN(n))event.value=n.toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2});}';
  if(fmt==='currency')return 'if(event.value!==""){var n=Number(String(event.value).replace(/[^0-9.\\-]/g,""));if(!isNaN(n))event.value="NT$ "+n.toLocaleString("en-US",{minimumFractionDigits:0,maximumFractionDigits:0});}';
  if(fmt==='percent')return 'if(event.value!==""){var n=Number(String(event.value).replace(/%/g,""));if(!isNaN(n))event.value=n.toFixed(1)+"%";}';
  if(fmt==='date')return 'if(event.value!==""){var d=new Date(event.value);if(!isNaN(d))event.value=d.getFullYear()+"/"+("0"+(d.getMonth()+1)).slice(-2)+"/"+("0"+d.getDate()).slice(-2);}';
  if(fmt==='phone')return 'if(event.value!==""){var v=String(event.value).replace(/\\D/g,"");if(v.length===10)event.value=v.slice(0,4)+"-"+v.slice(4,7)+"-"+v.slice(7);}';
  return '';
}
function validateScript(expr){
  expr=String(expr||'').trim(); if(!expr)return '';
  var m=expr.match(/^(-?[\d.]+)\s*-\s*(-?[\d.]+)$/);
  if(m)return 'if(event.value!==""&&(Number(event.value)<'+m[1]+'||Number(event.value)>'+m[2]+')){app.alert("數值必須在 '+m[1]+' 到 '+m[2]+' 之間");event.rc=false;}';
  m=expr.match(/^regex:(.+)$/);
  if(m){try{new RegExp(m[1]);}catch(e){return '';}
    return 'if(event.value!==""&&!new RegExp('+jsStr(m[1])+').test(event.value)){app.alert("格式不正確");event.rc=false;}';}
  m=expr.match(/^len:(\d+)-(\d+)$/);
  if(m)return 'if(event.value!==""&&(String(event.value).length<'+m[1]+'||String(event.value).length>'+m[2]+')){app.alert("長度必須在 '+m[1]+' 到 '+m[2]+' 字之間");event.rc=false;}';
  return '';
}
function calcScript(expr){
  expr=String(expr||'').trim(); if(!expr)return '';
  var m=expr.match(/^(SUM|AVG|PRODUCT|MIN|MAX)\((.+)\)$/i);
  if(m){
    var fields=m[2].split(/[,，]/).map(function(s){return s.trim();}).filter(Boolean);
    if(!fields.length)return '';
    var vals=fields.map(function(f){return '(Number(this.getField('+jsStr(f)+').value)||0)';});
    var fn=m[1].toUpperCase();
    var body=fn==='SUM'?vals.join(' + '):fn==='AVG'?'('+vals.join(' + ')+')/'+vals.length:
      fn==='PRODUCT'?vals.join(' * '):fn==='MIN'?'Math.min('+vals.join(',')+')':'Math.max('+vals.join(',')+')';
    return 'event.value = '+body+';';
  }
  var js=expr.replace(/\[([^\]]+)\]/g,function(_,n){return '(Number(this.getField('+jsStr(n)+').value)||0)';});
  var probe=js.replace(/\(Number\(this\.getField\("(?:[^"\\]|\\.)*"\)\.value\)\|\|0\)/g,'0');
  if(/^[0-9+\-*/().\s]+$/.test(probe))return 'event.value = '+js+';';
  return '';
}
/* 本機即時計算（程式內填表時同步算，不等 表單 JavaScript） */
function evalCalc(expr,values){
  expr=String(expr||'').trim(); if(!expr)return null;
  var num=function(n){var v=values?values[n]:0;var x=Number(String(v==null?'':v).replace(/[^0-9.\-]/g,''));return isNaN(x)?0:x;};
  var m=expr.match(/^(SUM|AVG|PRODUCT|MIN|MAX)\((.+)\)$/i);
  if(m){var vs=m[2].split(/[,，]/).map(function(s){return num(s.trim());});
    if(!vs.length)return null;
    var fn=m[1].toUpperCase();
    if(fn==='SUM')return vs.reduce(function(a,b){return a+b;},0);
    if(fn==='AVG')return vs.reduce(function(a,b){return a+b;},0)/vs.length;
    if(fn==='PRODUCT')return vs.reduce(function(a,b){return a*b;},1);
    if(fn==='MIN')return Math.min.apply(null,vs);
    return Math.max.apply(null,vs);}
  var js=expr.replace(/\[([^\]]+)\]/g,function(_,n){return '('+num(n)+')';});
  if(!/^[0-9+\-*/().\s]+$/.test(js))return null;
  /* CSP（script-src 無 unsafe-eval）下動態函式建構會被擋並靜默失效：
     改走 v8-core 的 CSP 安全運算式解析器。介面中 v8-core 先載入；
     Node 單獨 require 本檔時才後備 require。 */
  try{
    var V8=global.V8Core||(typeof require!=='undefined'?require('./v8-core.js'):null);
    if(!V8||!V8.evalArithmetic)return null;
    var r=V8.evalArithmetic(js);
    return typeof r==='number'&&isFinite(r)?r:null;
  }catch(e){return null;}
}
function applyFormat(fmt,value){
  if(value==null||value==='')return value;
  var n=Number(String(value).replace(/[^0-9.\-]/g,''));
  if(fmt==='number'&&!isNaN(n))return n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
  if(fmt==='currency'&&!isNaN(n))return 'NT$ '+n.toLocaleString('en-US',{maximumFractionDigits:0});
  if(fmt==='percent'&&!isNaN(n))return n.toFixed(1)+'%';
  if(fmt==='date'){var d=new Date(value);if(!isNaN(d))return d.getFullYear()+'/'+('0'+(d.getMonth()+1)).slice(-2)+'/'+('0'+d.getDate()).slice(-2);}
  if(fmt==='phone'){var v=String(value).replace(/\D/g,'');if(v.length===10)return v.slice(0,4)+'-'+v.slice(4,7)+'-'+v.slice(7);}
  return value;
}
/* 表單資料 CSV 往返 + 批次填入 */
function formValuesToCsv(values){
  var names=Object.keys(values||{});
  var cell=function(v){return '"'+String(v==null?'':v).replace(/"/g,'""')+'"';};
  return '﻿'+names.map(cell).join(',')+'\r\n'+names.map(function(n){return cell(values[n]);}).join(',')+'\r\n';
}
function parseCsvRows(text){
  var src=String(text||'').replace(/^﻿/,'');var rows=[],row=[],field='',q=false;
  for(var i=0;i<src.length;i++){var ch=src[i];
    if(q){if(ch==='"'){if(src[i+1]==='"'){field+='"';i++;}else q=false;}else field+=ch;}
    else if(ch==='"'&&field==='')q=true;
    else if(ch===','){row.push(field);field='';}
    else if(ch==='\n'||ch==='\r'){if(ch==='\r'&&src[i+1]==='\n')i++;row.push(field);field='';rows.push(row);row=[];}
    else field+=ch;}
  if(field!==''||row.length){row.push(field);rows.push(row);}
  return rows.filter(function(r){return r.some(function(c){return String(c).trim()!=='';});});
}
function csvToFormRows(text){ /* 回傳 [{欄位:值},...]，第一列為欄位名 */
  var rows=parseCsvRows(text); if(rows.length<2)return [];
  var head=rows[0].map(function(s){return String(s).trim();});
  return rows.slice(1).map(function(r){var o={};head.forEach(function(h,i){if(h)o[h]=r[i]==null?'':r[i];});return o;});
}
/* 自動辨識強化：日期/金額/電話標籤推測格式、表格冒號、簽名區 */
function guessFieldFormat(name){
  var n=String(name||'');
  if(/日期|年月日|date/i.test(n))return 'date';
  if(/金額|總計|合計|費用|價格|單價|amount|total/i.test(n))return 'currency';
  if(/電話|手機|phone|tel/i.test(n))return 'phone';
  if(/數量|件數|人數|qty/i.test(n))return 'number';
  return 'none';
}
function detectFormCandidatesV7(items,pageIndex,baseDetect){
  var out=baseDetect?baseDetect(items,pageIndex):[];
  items.forEach(function(it){
    var s=it.str||'',x=it.transform[4],y=it.transform[5];
    var h=it.height||Math.abs(it.transform[3])||12;
    if(/簽名|簽章|signature/i.test(s)&&s.trim().length<=14){
      out.push({name:'簽名',fieldType:'signature',page:pageIndex,x:x+it.width+6,y:y-4,w:160,h:Math.max(28,h+16),reason:'簽名標籤'});}
    var m=s.match(/^(.{1,16}?)[：:]\s*$/);
    if(m&&/日期|金額|電話|手機|數量/.test(m[1])){
      var nm=m[1].trim();
      if(!out.some(function(c){return c.page===pageIndex&&Math.abs(c.x-(x+it.width+6))<10&&Math.abs(c.y-y)<10;}))
        out.push({name:nm,fieldType:'text',page:pageIndex,x:x+it.width+6,y:y-2,w:170,h:Math.max(16,h+6),format:guessFieldFormat(nm),reason:'標籤格式推測'});}
  });
  out.forEach(function(c){if(!c.format)c.format=guessFieldFormat(c.name);});
  return out.filter(function(c,i){return !out.some(function(o,j){return j<i&&o.page===c.page&&Math.abs(o.x-c.x)<8&&Math.abs(o.y-c.y)<8&&o.fieldType===c.fieldType;});});
}

/* ================= OCR 前處理（純像素運算，可測） ================= */
function toGray(img){ /* img {data:Uint8ClampedArray RGBA,w,h} -> {gray:Float32Array,w,h} */
  var n=img.w*img.h,g=new Float32Array(n);
  for(var i=0;i<n;i++){var o=i*4;g[i]=0.299*img.data[o]+0.587*img.data[o+1]+0.114*img.data[o+2];}
  return {gray:g,w:img.w,h:img.h};
}
function contrastStretch(g){
  var lo=255,hi=0,i;for(i=0;i<g.gray.length;i+=7){if(g.gray[i]<lo)lo=g.gray[i];if(g.gray[i]>hi)hi=g.gray[i];}
  if(hi-lo<10)return g;
  var out=new Float32Array(g.gray.length),k=255/(hi-lo);
  for(i=0;i<g.gray.length;i++)out[i]=Math.max(0,Math.min(255,(g.gray[i]-lo)*k));
  return {gray:out,w:g.w,h:g.h};
}
function otsuThreshold(g){
  var hist=new Array(256).fill(0),i;
  for(i=0;i<g.gray.length;i++)hist[Math.max(0,Math.min(255,Math.round(g.gray[i])))]++;
  var total=g.gray.length,sum=0;for(i=0;i<256;i++)sum+=i*hist[i];
  var sumB=0,wB=0,max=0,thr=127;
  for(i=0;i<256;i++){wB+=hist[i];if(!wB)continue;var wF=total-wB;if(!wF)break;
    sumB+=i*hist[i];var mB=sumB/wB,mF=(sum-sumB)/wF;
    var between=wB*wF*(mB-mF)*(mB-mF);if(between>max){max=between;thr=i;}}
  return thr;
}
function binarize(g,thr){
  var out=new Float32Array(g.gray.length);
  for(var i=0;i<g.gray.length;i++)out[i]=g.gray[i]<=thr?0:255;
  return {gray:out,w:g.w,h:g.h};
}
function upscaleGray(g,factor){ /* bilinear */
  if(factor<=1)return g;
  var w2=Math.round(g.w*factor),h2=Math.round(g.h*factor),out=new Float32Array(w2*h2);
  for(var y=0;y<h2;y++){var sy=y/factor,y0=Math.floor(sy),y1=Math.min(g.h-1,y0+1),fy=sy-y0;
    for(var x=0;x<w2;x++){var sx=x/factor,x0=Math.floor(sx),x1=Math.min(g.w-1,x0+1),fx=sx-x0;
      var a=g.gray[y0*g.w+x0],b=g.gray[y0*g.w+x1],c=g.gray[y1*g.w+x0],d=g.gray[y1*g.w+x1];
      out[y*w2+x]=a*(1-fx)*(1-fy)+b*fx*(1-fy)+c*(1-fx)*fy+d*fx*fy;}}
  return {gray:out,w:w2,h:h2};
}
/* 去歪斜角度估計：二值圖水平投影變異最大化，搜尋 -5..5 度 */
function estimateSkew(g){
  var thr=otsuThreshold(g),pts=[];
  var step=Math.max(1,Math.floor(Math.max(g.w,g.h)/900));
  for(var y=0;y<g.h;y+=step)for(var x=0;x<g.w;x+=step)
    if(g.gray[y*g.w+x]<=thr)pts.push([x-g.w/2,y-g.h/2]);
  if(pts.length<200)return 0;
  var best=0,bestScore=-1;
  for(var deg=-5;deg<=5;deg+=0.5){
    var rad=deg*Math.PI/180,sin=Math.sin(rad),cos=Math.cos(rad);
    var rows={};
    for(var i=0;i<pts.length;i++){var ry=Math.round(pts[i][0]*sin+pts[i][1]*cos);rows[ry]=(rows[ry]||0)+1;}
    var score=0;for(var k in rows)score+=rows[k]*rows[k];
    if(score>bestScore){bestScore=score;best=deg;}
  }
  return best;
}
function rotateGray(g,deg){
  if(!deg)return g;
  var rad=deg*Math.PI/180,sin=Math.sin(rad),cos=Math.cos(rad);
  var out=new Float32Array(g.w*g.h).fill(255),cx=g.w/2,cy=g.h/2;
  for(var y=0;y<g.h;y++)for(var x=0;x<g.w;x++){
    var dx=x-cx,dy=y-cy,sx=Math.round(cx+dx*cos-dy*sin),sy=Math.round(cy+dx*sin+dy*cos);
    if(sx>=0&&sx<g.w&&sy>=0&&sy<g.h)out[y*g.w+x]=g.gray[sy*g.w+sx];}
  return {gray:out,w:g.w,h:g.h};
}
function grayToRgba(g){
  var data=new Uint8ClampedArray(g.w*g.h*4);
  for(var i=0;i<g.w*g.h;i++){var o=i*4,v=g.gray[i];data[o]=v;data[o+1]=v;data[o+2]=v;data[o+3]=255;}
  return {data:data,w:g.w,h:g.h};
}
/* 完整前處理管線。opts {deskew,contrast,binarize,upscale} 回傳 {image,angle,threshold} */
function preprocessOcr(img,opts){
  opts=opts||{};
  var g=toGray(img),angle=0,thr=null;
  if(opts.deskew!==false){angle=estimateSkew(g);if(Math.abs(angle)>=0.5)g=rotateGray(g,-angle);else angle=0;}
  if(opts.contrast!==false)g=contrastStretch(g);
  if(opts.upscale&&opts.upscale>1)g=upscaleGray(g,opts.upscale);
  if(opts.binarize){thr=otsuThreshold(g);g=binarize(g,thr);}
  return {image:grayToRgba(g),angle:angle,threshold:thr};
}
function lowConfidenceWords(words,limit){
  return (words||[]).filter(function(w){return w.confidence!=null&&w.confidence<(limit==null?60:limit)&&String(w.text||'').trim();})
    .sort(function(a,b){return a.confidence-b.confidence;});
}
function applyOcrCorrections(text,corrections){
  var out=String(text||'');
  Object.keys(corrections||{}).forEach(function(k){
    if(k&&corrections[k]!=null)out=out.split(k).join(corrections[k]);});
  return out;
}

/* ================= 匯出版面分析 ================= */
/* items: pdfjs text items {str,transform,width,height,fontName?}
   回傳 blocks: [{type:'heading'|'para'|'list'|'table',level?,text?,rows?}] */
function itemsToBlocks(items,opts){
  opts=opts||{};
  /* #387 第一期：格線表格優先 + 雙欄閱讀順序（不靠 AI） */
  var C=(typeof AiConvertCore!=='undefined')?AiConvertCore:
    (typeof require!=='undefined'?require('./ai-convert-core.js'):null);
  if(C&&(opts.shapes||opts.grid)){
    var grid=opts.grid||C.extractGridLines(opts.shapes);
    var region=C.gridTableRegion(grid);
    if(region){
      var norm=(items||[]).filter(function(it){return it.str&&it.str.trim();})
        .map(function(it){return {it:it,x:it.transform[4],y:-it.transform[5],
          w:it.width||0,h:Math.abs(it.transform[3])||it.height||12};});
      var inside=norm.filter(function(n){var cx=n.x+n.w/2,cy=n.y+n.h/2;
        return cx>=region.x0-2&&cx<=region.x1+2&&cy>=region.yTopNorm-2&&cy<=region.yBotNorm+2;});
      if(inside.length>=4){
        var outside=norm.filter(function(n){return inside.indexOf(n)<0;});
        var above=outside.filter(function(n){return n.y<region.yTopNorm;}).map(function(n){return n.it;});
        var below=outside.filter(function(n){return n.y>=region.yTopNorm;}).map(function(n){return n.it;});
        var t=C.itemsToTable(inside.map(function(n){return n.it;}),
          {grid:grid,pageW:opts.pageW});
        var table={type:'table',rows:t.rows,y:-region.yTopNorm,borders:'all',
          colWidths:region.colBounds.slice(1).map(function(x,i){return x-region.colBounds[i];}),
          rowStyles:t.styledRows.map(function(r){return r.map(function(c){return c.style;});})};
        return itemsToBlocks(above).concat([table],itemsToBlocks(below));
      }
    }
  }
  if(C&&!opts._seg){
    var segs=C.segmentBlocks(items||[],{});
    if(segs.length>1){
      /* segmentBlocks 用正規化座標；還原成 transform 項目逐區塊轉 */
      var byStr={};
      return segs.reduce(function(acc,seg){
        var segItems=seg.items.map(function(n){
          return {str:n.str,transform:[n.size||n.h,0,0,n.h,n.x,-n.y],
            width:n.w,height:n.h,fontName:n.bold?'Bold':''};});
        return acc.concat(itemsToBlocks(segItems,Object.assign({},opts,{_seg:1})));
      },[]);
    }
  }
  var lines=[];
  (items||[]).forEach(function(it){
    if(!it.str||!it.str.trim())return;
    /* OCR 噪聲（#238 報價單實測）：格線被認成符號、低信心字直接濾掉 */
    if(it.confidence!=null&&it.confidence<35)return;
    if(/^[|ˍ﹍_~﹁﹂【】\[\]{}()<>\\\/+=*•·.,:;'"`^﹒﹕-]+$/.test(it.str.trim()))return;
    var y=it.transform[5],size=Math.min(32,Math.abs(it.transform[3])||it.height||12);
    var line=null;
    for(var i=0;i<lines.length;i++)if(Math.abs(lines[i].y-y)<Math.max(3,size*0.35)){line=lines[i];break;}
    if(!line){line={y:y,cells:[],size:size};lines.push(line);}
    line.cells.push({x:it.transform[4],w:it.width||0,text:it.str,size:size,bold:/bold|black|heavy/i.test(it.fontName||''),italic:/italic|oblique/i.test(it.fontName||'')});
    line.size=Math.max(line.size,size);
  });
  lines.sort(function(a,b){return b.y-a.y;});
  var rows=lines.map(function(line){
    line.cells.sort(function(a,b){return a.x-b.x;});
    var cells=[],meta=[],cur=null,curEnd=0;
    line.cells.forEach(function(c){
      if(cur===null||c.x-curEnd>18){cur=c.text;cells.push(cur);
        meta.push({x:c.x,end:c.x+c.w,size:c.size,bold:!!c.bold,italic:!!c.italic});}
      else{cells[cells.length-1]+=(/[\u4e00-\u9fff]$/.test(cells[cells.length-1])||/^[\u4e00-\u9fff]/.test(c.text)?'':' ')+c.text;
        var m=meta[meta.length-1];m.end=c.x+c.w;m.size=Math.max(m.size,c.size);m.bold=m.bold||!!c.bold;}
      curEnd=c.x+c.w;});
    return {y:line.y,size:line.size,cells:cells,meta:meta,text:cells.join(' ')};
  });
  var pageRight=Math.max.apply(null,rows.map(function(r){
    return r.meta.length?r.meta[r.meta.length-1].end:0;}).concat([595]));
  var alignOf=function(r){
    if(!r.meta.length)return 'left';
    var x=r.meta[0].x,end=r.meta[r.meta.length-1].end;
    if(x>pageRight*0.55)return 'right';
    if(x>pageRight*0.22&&Math.abs((x+end)/2-pageRight/2)<pageRight*0.14)return 'center';
    return 'left';};
  var sizes=rows.map(function(r){return r.size;}).sort(function(a,b){return a-b;});
  var median=sizes.length?sizes[Math.floor(sizes.length/2)]:12;
  var blocks=[],i=0;
  while(i<rows.length){
    var r=rows[i];
    /* 表格：連續 >=2 列每列 >=3 欄；或兩欄價格表（描述+金額，報價單）
       連續 >=3 列、右欄多為金額/數字。照原欄位位置給欄寬比例與對齊。 */
    var isMoney=function(t){
      var u=String(t||'').replace(/\s+/g,'').replace(/[﹩＄]/g,'$')
        .replace(/[﹒。]/g,'.').replace(/，/g,',')
        .replace(/[０-９]/g,function(c){return String.fromCharCode(c.charCodeAt(0)-65248);});
      return /^[-+()]?[$NT€£¥]?[\d,]+(\.\d+)?%?[)]?$/.test(u)||
        /^[$][\d,]+(\.\d+)?/.test(u);};
    var tableEnd=-1;
    if(r.cells.length>=3){var j=i;while(j<rows.length&&rows[j].cells.length>=3)j++;
      if(j-i>=2)tableEnd=j;}
    else if(r.cells.length>=2){var j2=i;
      while(j2<rows.length&&rows[j2].cells.length>=2&&
        (isMoney(rows[j2].cells[rows[j2].cells.length-1])||j2===i))j2++;
      var money=rows.slice(i,j2).filter(function(x){
        return isMoney(x.cells[x.cells.length-1]);}).length;
      if(j2-i>=3&&money>=2&&money>=(j2-i-1))tableEnd=j2;}
    if(tableEnd>i){
      var trows=rows.slice(i,tableEnd),ncol=Math.max.apply(null,trows.map(function(x){return x.cells.length;}));
      var starts=[],ends=[];
      for(var ci=0;ci<ncol;ci++){starts.push(Math.min.apply(null,trows.map(function(x){return x.meta[ci]?x.meta[ci].x:1e9;})));
        ends.push(Math.max.apply(null,trows.map(function(x){return x.meta[ci]?x.meta[ci].end:0;})));}
      var colWidths=starts.map(function(st,ci){
        var next=ci+1<ncol?starts[ci+1]:ends[ci];return Math.max(8,next-st);});
      blocks.push({type:'table',y:trows[0].y,rows:trows.map(function(x){return x.cells;}),
        colWidths:colWidths,
        rowStyles:trows.map(function(x,ri){return x.cells.map(function(t,ci){
          var m=x.meta[ci]||{};
          return {align:isMoney(t)?'right':'left',bold:!!m.bold||ri===0,
            italic:!!m.italic,size:m.size||x.size,
            fill:null};});})});
      i=tableEnd;continue;
    }
    if(r.size>=median*1.45&&r.text.length<=80){blocks.push({type:'heading',y:r.y,level:1,text:r.text,style:{size:r.size,bold:true,align:alignOf(r)}});i++;continue;}
    if(r.size>=median*1.2&&r.text.length<=80){blocks.push({type:'heading',y:r.y,level:2,text:r.text,style:{size:r.size,bold:true,align:alignOf(r)}});i++;continue;}
    if(/^\s*([•·\-*]|\d+[.)、])\s+/.test(r.text)){
      var items2=[];while(i<rows.length&&/^\s*([•·\-*]|\d+[.)、])\s+/.test(rows[i].text)){
        items2.push(rows[i].text.replace(/^\s*([•·\-*]|\d+[.)、])\s+/,''));i++;}
      blocks.push({type:'list',items:items2});continue;}
    /* 段落：相鄰行距接近且同字級則併段 */
    var para=[r.text],prev=r;i++;
    while(i<rows.length){
      var n=rows[i];
      if(n.cells.length>=3||(n.cells.length===2&&isMoney(n.cells[1]))||n.size>=median*1.2||/^\s*([•·\-*]|\d+[.)、])\s+/.test(n.text))break;
      if(prev.y-n.y>median*2.2)break;
      para.push(n.text);prev=n;i++;}
    blocks.push({type:'para',y:r.y,text:para.join(/[\u4e00-\u9fff]$/.test(para[0])?'':' '),style:{size:r.size,align:alignOf(r)}});
  }
  return blocks;
}
function blocksToText(blocks,mode){
  return (blocks||[]).map(function(b){
    if(b.type==='table')return b.rows.map(function(r){return r.join(mode==='layout'?'    ':'\t');}).join('\n');
    if(b.type==='list')return b.items.map(function(t){return '• '+t;}).join('\n');
    return b.text||'';
  }).join('\n\n');
}
async function buildDocxLayout(JSZip,pagesBlocks,title,opts){
  opts=opts||{}; var pageSizes=opts.pageSizes||[];
  var zip=new JSZip();
  zip.file('[Content_Types].xml','<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'+
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'+
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'+
    '<Default Extension="xml" ContentType="application/xml"/>'+
    '<Default Extension="png" ContentType="image/png"/><Default Extension="jpg" ContentType="image/jpeg"/>'+
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'+
    '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>');
  zip.file('_rels/.rels','<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'+
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'+
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  zip.file('word/styles.xml','<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'+
    '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'+
    '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:rPr><w:rFonts w:ascii="Calibri" w:eastAsia="Microsoft JhengHei"/><w:sz w:val="22"/></w:rPr></w:style>'+
    '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:pPr><w:spacing w:before="360" w:after="120"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:sz w:val="36"/></w:rPr></w:style>'+
    '<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:pPr><w:spacing w:before="240" w:after="80"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:sz w:val="28"/></w:rPr></w:style>'+
    '<w:style w:type="paragraph" w:styleId="ListBullet"><w:name w:val="List Bullet"/><w:pPr><w:ind w:left="420" w:hanging="210"/></w:pPr></w:style></w:styles>');
  var hex=function(c){var m=String(c||'').match(/^#?([0-9a-fA-F]{6})$/);return m?m[1].toUpperCase():null;};
  var run=function(t,st){
    st=st||{};
    return '<w:r><w:rPr>'+(st.bold?'<w:b/>':'')+(st.italic?'<w:i/>':'')+
      (st.strike?'<w:strike/>':'')+(hex(st.color)?'<w:color w:val="'+hex(st.color)+'"/>':'')+
      (st.size?'<w:sz w:val="'+Math.round(Math.min(48,Math.max(7,st.size))*2)+'"/>':'')+
      '<w:rFonts w:ascii="Calibri" w:eastAsia="Microsoft JhengHei"/></w:rPr>'+
      '<w:t xml:space="preserve">'+esc(t)+'</w:t></w:r>';};
  var para=function(text,st,styleId){
    st=st||{};
    var jc=st.align==='center'?'center':st.align==='right'?'right':null;
    return '<w:p><w:pPr>'+(styleId?'<w:pStyle w:val="'+styleId+'"/>':'')+
      (hex(st.fill)?'<w:shd w:val="clear" w:fill="'+hex(st.fill)+'"/>':'')+
      (jc?'<w:jc w:val="'+jc+'"/>':'')+
      '<w:spacing w:after="80" w:line="300" w:lineRule="auto"/></w:pPr>'+
      String(text==null?'':text).split('\n').map(function(line){return run(line,st);}).join('<w:r><w:br/></w:r>')+'</w:p>';};

  var media=[], mediaRels=[];
  var imagePara=function(b,pageWpt){
    var m=String(b.dataUrl||'').match(/^data:image\/(png|jpe?g);base64,(.+)$/);
    if(!m)return '';
    var ext=m[1]==='png'?'png':'jpg';
    var idx=media.length+1, name='media/image'+idx+'.'+ext;
    media.push({name:name,base64:m[2]});
    var rid='rIdImg'+idx;
    mediaRels.push({id:rid,target:name});
    var wpt=Math.max(24,Math.min(b.w||240,(pageWpt||595)-72));
    var hpt=Math.max(12,(b.h||wpt*0.75)*wpt/Math.max(1,b.w||wpt));
    var cx=Math.round(wpt*12700), cy=Math.round(hpt*12700);
    return '<w:p><w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" distT="0" distB="0" distL="0" distR="0">'+
      '<wp:extent cx="'+cx+'" cy="'+cy+'"/><wp:docPr id="'+idx+'" name="圖片'+idx+'"/>'+
      '<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">'+
      '<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="'+idx+'" name="image'+idx+'.'+ext+'"/><pic:cNvPicPr/></pic:nvPicPr>'+
      '<pic:blipFill><a:blip xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:embed="'+rid+'"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>'+
      '<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="'+cx+'" cy="'+cy+'"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>'+
      '</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>';
  };
  var body='';
  var firstText='';
  (pagesBlocks||[]).forEach(function(blocks){(blocks||[]).forEach(function(b){
    if(!firstText&&b.text)firstText=b.text;});});
  /* 標題與首個標題區塊重複時不重複印（報價單範例曾出現兩次） */
  var norm=function(t){return String(t||'').replace(/[\s_\-]/g,'').toLowerCase();};
  var codeOf=function(t){var m=norm(t).match(/[a-z]*\d{4,}[a-z0-9]*/);return m?m[0]:'';};
  if(title&&!(codeOf(title)&&codeOf(title)===codeOf(firstText))&&
     norm(firstText).indexOf(norm(title).slice(0,8))<0&&
     norm(title).indexOf(norm(firstText).slice(0,8))<0)
    body+=para(title,{bold:true,size:20},'Heading1');
  var sectPrOf=function(pi){
    var ps=pageSizes[pi]||{};
    var w=Math.round((ps.w||595.3)*20), h=Math.round((ps.h||841.9)*20);
    var mar=Math.round(Math.min(72,(ps.w||595)*0.09)*20);
    return '<w:sectPr><w:pgSz w:w="'+w+'" w:h="'+h+'"'+(w>h?' w:orient="landscape"':'')+'/>'+
      '<w:pgMar w:top="'+mar+'" w:bottom="'+mar+'" w:left="'+mar+'" w:right="'+mar+'"/></w:sectPr>';
  };
  (pagesBlocks||[]).forEach(function(blocks,pi){
    if(pi>0)body+='<w:p><w:pPr>'+sectPrOf(pi-1)+'</w:pPr></w:p>';
    (blocks||[]).forEach(function(b){
      var st=b.style||{};
      if(b.type==='image')body+=imagePara(b,(pageSizes[pi]&&pageSizes[pi].w)||595);
      else if(b.type==='heading')
        body+=para(b.text,Object.assign({bold:true},st),'Heading'+Math.min(2,b.level||1));
      else if(b.type==='list')b.items.forEach(function(t){
        body+=para('• '+t,st,'ListBullet');});
      else if(b.type==='table'&&b.rows&&b.rows.length){
        var cols=Math.max.apply(null,b.rows.map(function(r){return r.length;}).concat([1]));
        var ratios=(Array.isArray(b.colWidths)&&b.colWidths.length>=cols)
          ?b.colWidths.slice(0,cols):null;
        if(!ratios){ratios=[];for(var q=0;q<cols;q++)ratios.push(1);}
        var total=ratios.reduce(function(a,n){return a+(Number(n)||0);},0)||cols;
        var widths=ratios.map(function(n){
          return Math.max(400,Math.round(((pageSizes[pi]&&pageSizes[pi].w)||595.3)*20*0.86*(Number(n)||1)/total));});
        var bmode=b.borders||'all';
        var bEdge=function(e){
          var on=bmode==='all'||(bmode==='horizontal'&&['top','bottom','insideH'].indexOf(e)>=0)||
            (bmode==='vertical'&&['left','right','insideV'].indexOf(e)>=0)||
            (bmode==='outer'&&['top','left','bottom','right'].indexOf(e)>=0)||
            (bmode==='bottom'&&['bottom','insideH'].indexOf(e)>=0);
          return '<w:'+e+(on?' w:val="single" w:sz="4" w:color="BFBFBF"':' w:val="nil"')+'/>';
        };
        body+='<w:tbl><w:tblPr><w:tblW w:w="'+Math.round(((pageSizes[pi]&&pageSizes[pi].w)||595.3)*20*0.86)+'" w:type="dxa"/><w:tblLayout w:type="fixed"/>'+
          '<w:tblBorders>'+['top','left','bottom','right','insideH','insideV'].map(bEdge).join('')+
          '</w:tblBorders><w:tblCellMar><w:top w:w="60" w:type="dxa"/>'+
          '<w:bottom w:w="60" w:type="dxa"/><w:left w:w="110" w:type="dxa"/>'+
          '<w:right w:w="110" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>'+
          widths.map(function(w){return '<w:gridCol w:w="'+w+'"/>';}).join('')+'</w:tblGrid>';
        b.rows.forEach(function(r,ri){
          var isHeader=ri===0&&b.header!==false;
          body+='<w:tr>'+(isHeader?'<w:trPr><w:tblHeader/></w:trPr>':'');
          for(var ci=0;ci<cols;ci++){
            var cell=r[ci],cst=(b.rowStyles&&b.rowStyles[ri]&&b.rowStyles[ri][ci])||{};
            var span=(b.cellSpans&&b.cellSpans[ri]&&b.cellSpans[ri][ci])||{};
            if(cell&&typeof cell==='object'){cst=Object.assign({},cell.style||{},cst);
              if(cell.colSpan)span=Object.assign({},span,{colSpan:cell.colSpan});
              if(cell.rowSpan)span=Object.assign({},span,{rowSpan:cell.rowSpan});
              if(cell.covered)span=Object.assign({},span,{covered:true});
              cell=cell.text;}
            if(span.covered&&span._vmergeOnly!==false){
              /* 被合併涵蓋：橫向合併直接略過格，縱向合併需 vMerge 佔位 */
              var above=(b.cellSpans&&b.cellSpans[ri-1]&&b.cellSpans[ri-1][ci])||{};
              var inRowSpan=false;
              for(var ur=ri-1;ur>=0;ur--){var us=(b.cellSpans&&b.cellSpans[ur]&&b.cellSpans[ur][ci])||{};
                if((us.rowSpan||1)>ri-ur){inRowSpan=true;break;} if(!us.covered)break;}
              if(inRowSpan)
                body+='<w:tc><w:tcPr><w:tcW w:w="'+widths[ci]+'" w:type="dxa"/>'+
                  ((span.colSpan||1)>1?'<w:gridSpan w:val="'+span.colSpan+'"/>':'')+
                  '<w:vMerge/></w:tcPr><w:p/></w:tc>';
              continue;
            }
            if(isHeader&&!cst.fill)cst=Object.assign({},cst,{fill:'F2F2F2',bold:true});
            var cellW=widths.slice(ci,ci+(span.colSpan||1)).reduce(function(a,n){return a+n;},0);
            body+='<w:tc><w:tcPr><w:tcW w:w="'+cellW+'" w:type="dxa"/>'+
              ((span.colSpan||1)>1?'<w:gridSpan w:val="'+span.colSpan+'"/>':'')+
              ((span.rowSpan||1)>1?'<w:vMerge w:val="restart"/>':'')+
              (hex(cst.fill)?'<w:shd w:val="clear" w:fill="'+hex(cst.fill)+'"/>':'')+
              '<w:vAlign w:val="'+(cst.valign==='top'?'top':cst.valign==='bottom'?'bottom':'center')+'"/></w:tcPr>'+
              para(cell||'',cst)+'</w:tc>';}
          body+='</w:tr>';});
        body+='</w:tbl><w:p/>';}
      else if(b.text)body+=para(b.text,st);
    });
  });
  media.forEach(function(mf){
    var bin=typeof atob!=='undefined'?atob(mf.base64):Buffer.from(mf.base64,'base64').toString('binary');
    var bytes=new Uint8Array(bin.length);
    for(var bi=0;bi<bin.length;bi++)bytes[bi]=bin.charCodeAt(bi);
    zip.file('word/'+mf.name,bytes);});
  if(mediaRels.length)zip.file('word/_rels/document.xml.rels',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'+
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'+
    mediaRels.map(function(r){return '<Relationship Id="'+r.id+
      '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="'+r.target+'"/>';}).join('')+
    '</Relationships>');
  zip.file('word/document.xml','<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'+
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'+body+
    sectPrOf(Math.max(0,(pagesBlocks||[]).length-1))+'</w:body></w:document>');
  return zip.generateAsync({type:'uint8array'});
}
function pagesBlocksToHtml(pagesBlocks,title){
  var body=(pagesBlocks||[]).map(function(blocks,i){
    var inner=(blocks||[]).map(function(b){
      if(b.type==='heading')return '<h'+((b.level||1)+1)+'>'+esc(b.text)+'</h'+((b.level||1)+1)+'>';
      if(b.type==='list')return '<ul>'+b.items.map(function(t){return '<li>'+esc(t)+'</li>';}).join('')+'</ul>';
      if(b.type==='table')return '<table>'+b.rows.map(function(r,ri){
        return '<tr>'+r.map(function(c){return '<'+(ri===0?'th':'td')+'>'+esc(c)+'</'+(ri===0?'th':'td')+'>';}).join('')+'</tr>';}).join('')+'</table>';
      return '<p>'+esc(b.text||'')+'</p>';
    }).join('\n');
    return '<section><h2>第 '+(i+1)+' 頁</h2>\n'+inner+'</section>';
  }).join('\n');
  return '<!DOCTYPE html><html lang="zh-Hant"><head><meta charset="UTF-8"><title>'+esc(title||'文件')+
    '</title><style>body{font-family:"Microsoft JhengHei",sans-serif;max-width:900px;margin:24px auto;line-height:1.7;padding:0 16px}'+
    'section{border-bottom:1px solid #ccc;padding:12px 0}table{border-collapse:collapse;margin:10px 0}th,td{border:1px solid #999;padding:5px 9px}th{background:#eaf0fa}</style></head><body><h1>'+
    esc(title||'文件')+'</h1>'+body+'</body></html>';
}
/* PPTX：標題取第一個 heading 或首行，其餘條列；表格轉文字列 */
function blocksToSlideLines(blocks){
  var title='',lines=[];
  (blocks||[]).forEach(function(b){
    if(b.type==='heading'&&!title)title=b.text;
    else if(b.type==='heading')lines.push(b.text);
    else if(b.type==='list')b.items.forEach(function(t){lines.push('• '+t);});
    else if(b.type==='table')b.rows.forEach(function(r){lines.push(r.join(' | '));});
    else if(b.text)lines.push(b.text);
  });
  if(!title&&lines.length)title=lines.shift();
  return {title:title||'（無標題）',lines:lines.slice(0,24)};
}

var api={formatScript:formatScript,validateScript:validateScript,calcScript:calcScript,
  evalCalc:evalCalc,applyFormat:applyFormat,formValuesToCsv:formValuesToCsv,
  parseCsvRows:parseCsvRows,csvToFormRows:csvToFormRows,guessFieldFormat:guessFieldFormat,
  detectFormCandidatesV7:detectFormCandidatesV7,
  toGray:toGray,contrastStretch:contrastStretch,otsuThreshold:otsuThreshold,binarize:binarize,
  upscaleGray:upscaleGray,estimateSkew:estimateSkew,rotateGray:rotateGray,preprocessOcr:preprocessOcr,
  lowConfidenceWords:lowConfidenceWords,applyOcrCorrections:applyOcrCorrections,
  itemsToBlocks:itemsToBlocks,blocksToText:blocksToText,buildDocxLayout:buildDocxLayout,
  pagesBlocksToHtml:pagesBlocksToHtml,blocksToSlideLines:blocksToSlideLines,esc:esc};
if(typeof module!=='undefined'&&module.exports)module.exports=api;
global.V7Core=api;
})(typeof window!=='undefined'?window:globalThis);
