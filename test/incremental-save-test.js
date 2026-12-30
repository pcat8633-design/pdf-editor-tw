/* 增量儲存（#5）回歸測試：
   1. 傳統 xref 表 PDF 增量附加中文便籤、螢光標記、矩形註解與中繼資料
   2. 驗證原檔位元組 [0..origLen) 一字不改、%%EOF 出現 2 次、/Prev 指向原 startxref
   3. 驗證存檔重開（@cantoo/pdf-lib）可讀回原頁與新增 /Annots、/Title、/Author
   4. 驗證連續第二次增量儲存（3 個 %%EOF 串鏈 /Prev），前兩次註解皆保留
   5. 驗證含數位簽章 PDF 增量儲存後，原簽章 ByteRange 摘要仍完全吻合（digestMatches=true）
   6. 驗證 PDF 1.5+ 交叉參照串流（useObjectStreams: true）增量儲存與重開
   7. 驗證 canIncrementalSave 守門（加密／刪頁／旋轉／向量改寫／擦除舊字正確回報不可增量） */
'use strict';
const fs = require('fs');
const path = require('path');
const PDFLib = require('@cantoo/pdf-lib');
const Inc = require('../src/incremental-save-core.js');
const Protect = require('../src/protect.js');
const Protect3 = require('../src/protect3.js');

let pass = 0, fail = 0;
const check = (name, ok, detail) => {
  if (ok) { pass++; console.log('PASS ' + name + (detail ? ' — ' + detail : '')); }
  else { fail++; console.log('FAIL ' + name + (detail ? ' — ' + detail : '')); }
};

function bytesEqualPrefix(orig, next) {
  if (next.length < orig.length) return false;
  for (let i = 0; i < orig.length; i++) if (orig[i] !== next[i]) return false;
  return true;
}

(async () => {
  // 建立基準傳統 xref PDF（useObjectStreams: false）
  const d0 = await PDFLib.PDFDocument.create();
  const f0 = await d0.embedFont(PDFLib.StandardFonts.Helvetica);
  const p0 = d0.addPage([612, 792]);
  p0.drawText('Original Page Content', { x: 60, y: 720, size: 16, font: f0 });
  const baseBytes = await d0.save({ useObjectStreams: false });

  // 1. 檢查原始 trailer
  const tr0 = Inc.inspectPdfTrailer(baseBytes);
  check('傳統 xref PDF trailer 解析成功', tr0.ok && !tr0.isXrefStream && tr0.size > 0, JSON.stringify(tr0));

  // 2. 增量附加註解與中繼資料
  const r1 = await Inc.buildIncrementalPdf({
    PDFLib,
    origBytes: baseBytes,
    pages: [{
      anns: [
        { type: 'note', x: 80, y: 650, w: 24, h: 24, text: '中文增量便籤', bg: '#fff59d', author: '測試者' },
        { type: 'highlight', color: '#ffeb3b', rects: [{ x: 60, y: 716, w: 140, h: 18 }] },
        { type: 'rect', x: 100, y: 500, w: 120, h: 60, color: '#d32f2f', lineWidth: 2 }
      ]
    }],
    metadata: { title: '增量文件標題', author: '萬丹編輯器' }
  });
  check('原檔位元組 [0..origLen) 一字不改', bytesEqualPrefix(baseBytes, r1.bytes),
    `orig=${baseBytes.length}, out=${r1.bytes.length}`);
  const txt1 = Buffer.from(r1.bytes).toString('latin1');
  const eofCount1 = (txt1.match(/%%EOF/g) || []).length;
  check('含 2 個 %%EOF 與正確 /Prev', eofCount1 === 2 && txt1.includes('/Prev ' + tr0.prevXrefOffset));

  // 3. 存檔重開驗證底層結果
  const loaded1 = await PDFLib.PDFDocument.load(r1.bytes);
  const annots1 = loaded1.context.lookup(loaded1.getPage(0).node.get(PDFLib.PDFName.of('Annots')));
  check('重開驗證頁數=1、/Annots 含 3 個註解',
    loaded1.getPageCount() === 1 && annots1 && annots1.asArray().length === 3,
    annots1 ? String(annots1.asArray().length) : 'null');
  check('重開驗證繁中 /Title 與 /Author 正確解碼',
    loaded1.getTitle() === '增量文件標題' && loaded1.getAuthor() === '萬丹編輯器',
    `${loaded1.getTitle()} / ${loaded1.getAuthor()}`);

  // 4. 連續第二次增量儲存（鏈式 /Prev）
  const r2 = await Inc.buildIncrementalPdf({
    PDFLib,
    origBytes: r1.bytes,
    pages: [{
      anns: [
        { type: 'line', points: [[50, 400], [200, 400]], color: '#1565c0', lineWidth: 1.5, text: '第二版增量線' }
      ]
    }]
  });
  check('第二次增量仍保留第一次完整位元組', bytesEqualPrefix(r1.bytes, r2.bytes));
  const eofCount2 = (Buffer.from(r2.bytes).toString('latin1').match(/%%EOF/g) || []).length;
  check('第二次增量含 3 個 %%EOF', eofCount2 === 3, String(eofCount2));
  const loaded2 = await PDFLib.PDFDocument.load(r2.bytes);
  const annots2 = loaded2.context.lookup(loaded2.getPage(0).node.get(PDFLib.PDFName.of('Annots')));
  check('第二次重開累計 4 個註解（3 + 1）',
    annots2 && annots2.asArray().length === 4,
    annots2 ? String(annots2.asArray().length) : 'null');

  // 5. 數位簽章 PDF 增量儲存：ByteRange 摘要維持有效
  const signedBytes = await Protect.signPdfBytes(baseBytes, { name: 'Signer Inc', reason: '簽章後增量' });
  const beforeSigs = Protect3.verifySignatures(signedBytes).signatures;
  check('基準已簽章 PDF 驗證有效', beforeSigs.length === 1 && beforeSigs[0].digestMatches === true);
  const signedInc = await Inc.buildIncrementalPdf({
    PDFLib,
    origBytes: signedBytes,
    pages: [{ anns: [{ type: 'note', x: 120, y: 600, w: 24, h: 24, text: '簽章後新增批註' }] }]
  });
  check('已簽章 PDF 增量儲存保留原檔位元組', bytesEqualPrefix(signedBytes, signedInc.bytes));
  const afterSigs = Protect3.verifySignatures(signedInc.bytes).signatures;
  check('已簽章 PDF 增量儲存後原簽章 ByteRange 摘要仍完全有效（digestMatches=true）',
    afterSigs.length === 1 && afterSigs[0].digestMatches === true && afterSigs[0].messageDigestMatches === true,
    JSON.stringify(afterSigs[0] && { digest: afterSigs[0].digestMatches, md: afterSigs[0].messageDigestMatches }));
  const loadedSigned = await PDFLib.PDFDocument.load(signedInc.bytes);
  const signedAnnots = loadedSigned.context.lookup(loadedSigned.getPage(0).node.get(PDFLib.PDFName.of('Annots')));
  check('已簽章 PDF 增量重開同時保留原簽章欄位與新批註（>=2）',
    signedAnnots && signedAnnots.asArray().length >= 2,
    signedAnnots ? String(signedAnnots.asArray().length) : 'null');

  // 6. PDF 1.5+ 交叉參照串流（useObjectStreams: true）增量儲存
  const streamBytes = await d0.save({ useObjectStreams: true });
  const trStream = Inc.inspectPdfTrailer(streamBytes);
  check('PDF 1.5+ XRef 串流偵測正確', trStream.ok && trStream.isXrefStream, JSON.stringify(trStream));
  const rStream = await Inc.buildIncrementalPdf({
    PDFLib,
    origBytes: streamBytes,
    pages: [{ anns: [{ type: 'note', x: 90, y: 550, w: 24, h: 24, text: 'XRef串流增量' }] }],
    metadata: { title: 'XRef增量標題' }
  });
  check('XRef 串流增量保留原位元組且格式為 xref-stream',
    rStream.format === 'xref-stream' && bytesEqualPrefix(streamBytes, rStream.bytes));
  const loadedStream = await PDFLib.PDFDocument.load(rStream.bytes);
  const streamAnnots = loadedStream.context.lookup(loadedStream.getPage(0).node.get(PDFLib.PDFName.of('Annots')));
  check('XRef 串流增量重開讀回標題與註解',
    loadedStream.getTitle() === 'XRef增量標題' && streamAnnots && streamAnnots.asArray().length === 1,
    loadedStream.getTitle());

  // 7. canIncrementalSave 守門檢查
  const encBytes = await Protect.encryptPdf(baseBytes, { userPassword: '', ownerPassword: 'pw' });
  check('canIncrementalSave：單源無結構更動回 ok=true',
    Inc.canIncrementalSave({ sources: [{ bytes: baseBytes, pageCount: 1 }], pages: [{ src: 0, srcIndex: 0, anns: [] }] }).ok === true);
  check('canIncrementalSave：加密 PDF 拒絕並說明',
    !Inc.canIncrementalSave({ sources: [{ bytes: encBytes, pageCount: 1 }], pages: [{ src: 0, srcIndex: 0, anns: [] }] }).ok);
  check('canIncrementalSave：頁面旋轉拒絕',
    !Inc.canIncrementalSave({ sources: [{ bytes: baseBytes, pageCount: 1 }], pages: [{ src: 0, srcIndex: 0, rot: 90, anns: [] }] }).ok);
  check('canIncrementalSave：頁數增刪拒絕',
    !Inc.canIncrementalSave({ sources: [{ bytes: baseBytes, pageCount: 2 }], pages: [{ src: 0, srcIndex: 0, anns: [] }] }).ok);
  check('canIncrementalSave：含 eraseRect 原文擦除拒絕',
    !Inc.canIncrementalSave({ sources: [{ bytes: baseBytes, pageCount: 1 }], pages: [{ src: 0, srcIndex: 0, anns: [{ type: 'textblock', eraseRect: { x: 0, y: 0, w: 10, h: 10 } }] }] }).ok);
  check('canIncrementalSave：含圖片／手寫簽名或 dataUrl 拒絕',
    !Inc.canIncrementalSave({ sources: [{ bytes: baseBytes, pageCount: 1 }], pages: [{ src: 0, srcIndex: 0, anns: [{ type: 'image', dataUrl: 'data:image/png;base64,AA==' }] }] }).ok &&
    !Inc.canIncrementalSave({ sources: [{ bytes: baseBytes, pageCount: 1 }], pages: [{ src: 0, srcIndex: 0, anns: [{ type: 'signature', dataUrl: 'data:image/png;base64,AA==' }] }] }).ok);

  // 8. Ink / PolyLine / Circle 註解序列化驗證
  const rExtra = await Inc.buildIncrementalPdf({
    PDFLib,
    origBytes: baseBytes,
    pages: [{
      anns: [
        { type: 'freehand', points: [[10, 20], [30, 40], [50, 30]], color: '#d32f2f', lineWidth: 2 },
        { type: 'measure', measureKind: 'measureAngle', points: [[100, 100], [50, 100], [50, 150]], text: '角度 90.0°' },
        { type: 'measure', measureKind: 'measureRadius', points: [[200, 200], [250, 200]], text: '半徑 50 pt' }
      ]
    }]
  });
  const extraTail = Buffer.from(rExtra.bytes.slice(baseBytes.length)).toString('latin1');
  check('增量儲存正確輸出 /Ink、/PolyLine、/Circle 物件',
    extraTail.includes('/Subtype /Ink') && extraTail.includes('/InkList [[10 20 30 40 50 30]]') &&
    extraTail.includes('/Subtype /PolyLine') && extraTail.includes('/Subtype /Circle'));

  console.log(`\nincremental-save-test: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
