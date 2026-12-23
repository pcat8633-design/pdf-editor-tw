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
  try{var r=Function('"use strict";return ('+js+')')();return typeof r==='number'&&isFinite(r)?r:null;}
  catch(e){return null;}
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
function itemsToBlocks(items){
  var lines=[];
  (items||[]).forEach(function(it){
    if(!it.str||!it.str.trim())return;
    var y=it.transform[5],size=Math.abs(it.transform[3])||it.height||12;
    var line=null;
    for(var i=0;i<lines.length;i++)if(Math.abs(lines[i].y-y)<Math.max(3,size*0.35)){line=lines[i];break;}
    if(!line){line={y:y,cells:[],size:size};lines.push(line);}
    line.cells.push({x:it.transform[4],w:it.width||0,text:it.str,size:size});
    line.size=Math.max(line.size,size);
  });
  lines.sort(function(a,b){return b.y-a.y;});
  var rows=lines.map(function(line){
    line.cells.sort(function(a,b){return a.x-b.x;});
    var cells=[],cur=null,curEnd=0;
    line.cells.forEach(function(c){
      if(cur===null||c.x-curEnd>18){cur=c.text;cells.push(cur);}
      else cells[cells.length-1]+=(/[\u4e00-\u9fff]$/.test(cells[cells.length-1])||/^[\u4e00-\u9fff]/.test(c.text)?'':' ')+c.text;
      curEnd=c.x+c.w;});
    return {y:line.y,size:line.size,cells:cells,text:cells.join(' ')};
  });
  var sizes=rows.map(function(r){return r.size;}).sort(function(a,b){return a-b;});
  var median=sizes.length?sizes[Math.floor(sizes.length/2)]:12;
  var blocks=[],i=0;
  while(i<rows.length){
    var r=rows[i];
    /* 表格：連續 >=2 列、每列 >=3 欄 */
    if(r.cells.length>=3){
      var j=i;while(j<rows.length&&rows[j].cells.length>=3)j++;
      if(j-i>=2){blocks.push({type:'table',rows:rows.slice(i,j).map(function(x){return x.cells;})});i=j;continue;}
    }
    if(r.size>=median*1.45&&r.text.length<=80){blocks.push({type:'heading',level:1,text:r.text});i++;continue;}
    if(r.size>=median*1.2&&r.text.length<=80){blocks.push({type:'heading',level:2,text:r.text});i++;continue;}
    if(/^\s*([•·\-*]|\d+[.)、])\s+/.test(r.text)){
      var items2=[];while(i<rows.length&&/^\s*([•·\-*]|\d+[.)、])\s+/.test(rows[i].text)){
        items2.push(rows[i].text.replace(/^\s*([•·\-*]|\d+[.)、])\s+/,''));i++;}
      blocks.push({type:'list',items:items2});continue;}
    /* 段落：相鄰行距接近且同字級則併段 */
    var para=[r.text],prev=r;i++;
    while(i<rows.length){
      var n=rows[i];
      if(n.cells.length>=3||n.size>=median*1.2||/^\s*([•·\-*]|\d+[.)、])\s+/.test(n.text))break;
      if(prev.y-n.y>median*2.2)break;
      para.push(n.text);prev=n;i++;}
    blocks.push({type:'para',text:para.join(/[\u4e00-\u9fff]$/.test(para[0])?'':' ')});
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
async function buildDocxLayout(JSZip,pagesBlocks,title){
  var zip=new JSZip();
  zip.file('[Content_Types].xml','<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'+
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'+
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'+
    '<Default Extension="xml" ContentType="application/xml"/>'+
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
  var run=function(t,bold,size){return '<w:r><w:rPr>'+(bold?'<w:b/>':'')+(size?'<w:sz w:val="'+size+'"/>':'')+
    '<w:rFonts w:eastAsia="Microsoft JhengHei"/></w:rPr><w:t xml:space="preserve">'+esc(t)+'</w:t></w:r>';};
  var body='';
  if(title)body+='<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr>'+run(title,true,40)+'</w:p>';
  (pagesBlocks||[]).forEach(function(blocks,pi){
    if(pi>0)body+='<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
    (blocks||[]).forEach(function(b){
      if(b.type==='heading')body+='<w:p><w:pPr><w:pStyle w:val="Heading'+(b.level||1)+'"/></w:pPr>'+run(b.text,true)+'</w:p>';
      else if(b.type==='list')b.items.forEach(function(t){
        body+='<w:p><w:pPr><w:pStyle w:val="ListBullet"/></w:pPr>'+run('• '+t)+'</w:p>';});
      else if(b.type==='table'){
        var cols=Math.max.apply(null,b.rows.map(function(r){return r.length;}).concat([1]));
        body+='<w:tbl><w:tblPr><w:tblBorders>'+
          ['top','left','bottom','right','insideH','insideV'].map(function(e){
            return '<w:'+e+' w:val="single" w:sz="6" w:color="999999"/>';}).join('')+
          '</w:tblBorders></w:tblPr>';
        b.rows.forEach(function(r,ri){
          body+='<w:tr>';
          for(var ci=0;ci<cols;ci++)body+='<w:tc>'+(ri===0?'<w:tcPr><w:shd w:fill="EAF0FA"/></w:tcPr>':'')+
            '<w:p>'+run(r[ci]||'',ri===0)+'</w:p></w:tc>';
          body+='</w:tr>';});
        body+='</w:tbl><w:p/>';}
      else body+='<w:p>'+run(b.text||'')+'</w:p>';
    });
  });
  zip.file('word/document.xml','<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'+
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'+body+
    '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:bottom="1134" w:left="1134" w:right="1134"/></w:sectPr></w:body></w:document>');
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
