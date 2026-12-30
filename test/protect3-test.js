/* protect3 測試：簽章驗證 / RFC 3161 時間戳記請求與解析 / token 附件
   執行：node test/protect3-test.js */
'use strict';

const crypto = require('crypto');
const http = require('http');
const forge = require('node-forge');
const { PDFDocument, StandardFonts } = require('@cantoo/pdf-lib');
const { signPdfBytes } = require('../src/protect.js');
const Protect3 = require('../src/protect3.js');

let pass = 0, fail = 0;
function check(name, cond) {
  if (cond) { pass++; console.log('  PASS', name); }
  else { fail++; console.log('  FAIL', name); }
}

async function makePdf() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([595, 842]);
  page.drawText('Hello Signature Test', { x: 50, y: 800, size: 20, font });
  return doc.save();
}

// 用 node-forge 組 mock TimeStampResp：status 0 + dummy token sequence
function mockGrantedResponseDummy() {
  const { Class, Type } = forge.asn1;
  const seq = v => forge.asn1.create(Class.UNIVERSAL, Type.SEQUENCE, true, v);
  const int = n => forge.asn1.create(
    Class.UNIVERSAL, Type.INTEGER, false, String.fromCharCode(n));
  const oid = o => forge.asn1.create(
    Class.UNIVERSAL, Type.OID, false, forge.asn1.oidToDer(o).getBytes());
  const resp = seq([
    seq([int(0)]),                       // PKIStatusInfo { status = granted }
    seq([oid('1.2.840.113549.1.7.2')])   // dummy token
  ]);
  return Buffer.from(forge.asn1.toDer(resp).getBytes(), 'binary');
}

// 較真實的 mock：token 內含 TSTInfo（genTime = 2026-12-21T06:00:00Z）
function mockGrantedResponseWithTstInfo() {
  const { Class, Type } = forge.asn1;
  const seq = v => forge.asn1.create(Class.UNIVERSAL, Type.SEQUENCE, true, v);
  const set = v => forge.asn1.create(Class.UNIVERSAL, Type.SET, true, v);
  const int = n => forge.asn1.create(
    Class.UNIVERSAL, Type.INTEGER, false, String.fromCharCode(n));
  const oid = o => forge.asn1.create(
    Class.UNIVERSAL, Type.OID, false, forge.asn1.oidToDer(o).getBytes());
  const ctx0 = v => forge.asn1.create(Class.CONTEXT_SPECIFIC, 0, true, v);
  const octet = b => forge.asn1.create(
    Class.UNIVERSAL, Type.OCTETSTRING, false, b.toString('binary'));

  const tstInfo = seq([
    int(1),
    oid('1.2.3.4.1'),
    seq([seq([oid('2.16.840.1.101.3.4.2.1'),
      forge.asn1.create(Class.UNIVERSAL, Type.NULL, false, '')]),
      octet(Buffer.alloc(32, 0x11))]),
    int(42),
    forge.asn1.create(Class.UNIVERSAL, Type.GENERALIZEDTIME, false,
      '20261221060000Z')
  ]);
  const tstInfoDer = Buffer.from(forge.asn1.toDer(tstInfo).getBytes(), 'binary');
  const token = seq([
    oid('1.2.840.113549.1.7.2'),
    ctx0([seq([                       // SignedData
      int(1),
      set([]),
      seq([oid('1.2.840.113549.1.9.16.1.4'), ctx0([octet(tstInfoDer)])]),
      set([])
    ])])
  ]);
  const resp = seq([seq([int(0)]), token]);
  return Buffer.from(forge.asn1.toDer(resp).getBytes(), 'binary');
}

(async () => {
  const unsigned = await makePdf();

  console.log('== 未簽署 PDF ==');
  const unsignedRes = Protect3.verifySignatures(unsigned);
  check('unsigned -> {error:null,signatures:[]}',
    unsignedRes.error === null && Array.isArray(unsignedRes.signatures) &&
    unsignedRes.signatures.length === 0);
  const badRes = Protect3.verifySignatures(Buffer.from('not a pdf'));
  check('損壞檔同形狀 {error,signatures:[]}',
    typeof badRes.error === 'string' && badRes.error.length > 0 &&
    Array.isArray(badRes.signatures) && badRes.signatures.length === 0);

  console.log('== 簽署後驗證 ==');
  const signed = await signPdfBytes(unsigned, {
    name: 'Wang Test', reason: '測試簽署', location: 'Taipei'
  });
  const sigs = Protect3.verifySignatures(signed).signatures;
  check('找到 1 個簽章', sigs.length === 1);
  const sig = sigs[0] || {};
  check('digestMatches = true', sig.digestMatches === true);
  check('messageDigestMatches = true', sig.messageDigestMatches === true);
  check("verdict = 'valid'", sig.verdict === 'valid');
  check('modifiedAfterSigning = false', sig.modifiedAfterSigning === false);
  check('fieldName = Signature1', sig.fieldName === 'Signature1');
  check('signerName 含 Wang Test',
    !!sig.signerName && sig.signerName.indexOf('Wang Test') !== -1);
  check('reason 解碼正確（繁中）', sig.reason === '測試簽署');
  check('location = Taipei', sig.location === 'Taipei');
  check('signingTime 有值', !!sig.signingTime);
  check('byteRange 為 4 個數字',
    Array.isArray(sig.byteRange) && sig.byteRange.length === 4);
  check('cert.subject 含 Wang Test',
    !!sig.cert && !!sig.cert.subject &&
    sig.cert.subject.indexOf('Wang Test') !== -1);
  check('cert.issuer 有值', !!sig.cert && !!sig.cert.issuer);
  check('cert 有效期間有值',
    !!sig.cert && !!sig.cert.validFrom && !!sig.cert.validTo &&
    sig.cert.validFrom < sig.cert.validTo);
  check('cert.serial 有值', !!sig.cert && !!sig.cert.serial);
  check('detail 為繁中說明', !!sig.detail && sig.detail.length > 0);

  console.log('== 權限密碼 PDF 簽署驗證 ==');
  const { encryptPdf } = require('../src/protect.js');
  const permProtected = await encryptPdf(unsigned, { userPassword: '', ownerPassword: 'owner-secret', allowPrint: true });
  const signedPerm = await signPdfBytes(permProtected, { name: 'Perm Signer', reason: '權限檔簽署' });
  const permSigs = Protect3.verifySignatures(signedPerm).signatures;
  check('權限密碼 PDF 簽署成功且可驗證', permSigs.length === 1 && permSigs[0].verdict === 'valid');

  console.log('== 竄改內容後驗證 ==');
  const tampered = Buffer.from(signed);
  const tamperedText = tampered.toString('latin1');
  const streamIdx = tamperedText.indexOf('stream\n');
  const flipIdx = streamIdx + 12; // 頁面內容串流內，不在 /Contents 缺口
  check('竄改位置在第一段 ByteRange 內',
    flipIdx > sig.byteRange[0] && flipIdx < sig.byteRange[0] + sig.byteRange[1]);
  tampered[flipIdx] = tampered[flipIdx] ^ 0xff;
  const tamperedSigs = Protect3.verifySignatures(tampered).signatures;
  check('竄改後仍找到 1 個簽章', tamperedSigs.length === 1);
  check('竄改後 digestMatches = false',
    tamperedSigs.length === 1 && tamperedSigs[0].digestMatches === false);
  check("竄改後 verdict = 'tampered'",
    tamperedSigs.length === 1 && tamperedSigs[0].verdict === 'tampered');
  check('竄改後 modifiedAfterSigning = true',
    tamperedSigs.length === 1 && tamperedSigs[0].modifiedAfterSigning === true);

  console.log('== 簽署後尾端附加內容 ==');
  const appended = Buffer.concat([
    Buffer.from(signed), Buffer.from('\n% incremental junk\n')]);
  const appendedSigs = Protect3.verifySignatures(appended).signatures;
  check('附加內容時 modifiedAfterSigning = true',
    appendedSigs.length === 1 && appendedSigs[0].modifiedAfterSigning === true);
  check('附加內容但涵蓋範圍未改，digest 仍相符',
    appendedSigs.length === 1 && appendedSigs[0].digestMatches === true);

  console.log('== RFC 3161 TimeStampReq ==');
  const hashHex = crypto.createHash('sha256').update(signed).digest('hex');
  const req = Protect3.buildTimestampRequest(hashHex, 12345);
  check('DER 以 0x30 開頭', req[0] === 0x30);
  check('DER 內含 hash 位元組',
    Buffer.from(req).indexOf(Buffer.from(hashHex, 'hex')) !== -1);
  check('DER 內含 SHA-256 OID',
    Buffer.from(req).indexOf(
      Buffer.from('0609608648016503040201', 'hex')) !== -1);
  check('DER 內含 certReq TRUE（01 01 ff）',
    Buffer.from(req).indexOf(Buffer.from([0x01, 0x01, 0xff])) !== -1);
  const req2 = Protect3.buildTimestampRequest(hashHex, 12345);
  check('相同 nonce 產生相同 DER',
    Buffer.from(req).equals(Buffer.from(req2)));
  const reqNoNonce = Protect3.buildTimestampRequest(hashHex, null);
  check('nonce=null 時 DER 較短', reqNoNonce.length < req.length);
  let threw = false;
  try { Protect3.buildTimestampRequest('abcd'); } catch (e) { threw = true; }
  check('hashHex 長度錯誤會丟例外', threw);

  console.log('== RFC 3161 TimeStampResp 解析 ==');
  const parsedDummy = Protect3.parseTimestampResponse(mockGrantedResponseDummy());
  check('mock granted status = 0', parsedDummy.status === 0);
  check('mock granted = true', parsedDummy.granted === true);
  check('mock tokenPresent = true', parsedDummy.tokenPresent === true);
  check('dummy token genTime = null', parsedDummy.genTime === null);
  check('statusText 為繁中', parsedDummy.statusText.indexOf('核發') !== -1);

  const parsedReal = Protect3.parseTimestampResponse(
    mockGrantedResponseWithTstInfo());
  check('含 TSTInfo 時 granted = true', parsedReal.granted === true);
  check('genTime 解析正確',
    parsedReal.genTime === '2026-12-21T06:00:00.000Z');
  check('tokenBytes 有值且以 0x30 開頭',
    !!parsedReal.tokenBytes && parsedReal.tokenBytes[0] === 0x30);

  console.log('== requestTimestamp（本機 mock TSA） ==');
  let seenContentType = null;
  let seenBody = null;
  const server = http.createServer((reqHttp, res) => {
    seenContentType = reqHttp.headers['content-type'];
    const chunks = [];
    reqHttp.on('data', ch => chunks.push(ch));
    reqHttp.on('end', () => {
      seenBody = Buffer.concat(chunks);
      res.writeHead(200, { 'Content-Type': 'application/timestamp-reply' });
      res.end(mockGrantedResponseWithTstInfo());
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const url = 'http://127.0.0.1:' + server.address().port + '/tsa';
    const tsResult = await Protect3.requestTimestamp(url, hashHex);
    check('requestTimestamp granted = true', tsResult.granted === true);
    check('requestTimestamp tokenBytes 有值',
      !!tsResult.tokenBytes && tsResult.tokenBytes.length > 0);
    check('requestTimestamp genTime 正確',
      tsResult.genTime === '2026-12-21T06:00:00.000Z');
    check('POST Content-Type 正確',
      seenContentType === 'application/timestamp-query');
    check('POST body 為 DER 且含 hash',
      !!seenBody && seenBody[0] === 0x30 &&
      seenBody.indexOf(Buffer.from(hashHex, 'hex')) !== -1);
  } finally {
    server.close();
  }

  console.log('== attachTimestampToken ==');
  const tokenBytes = parsedReal.tokenBytes;
  const withToken = await Protect3.attachTimestampToken(unsigned, tokenBytes, {
    genTime: parsedReal.genTime, hashHex
  });
  check('附上 token 後檔案變大', withToken.length > unsigned.length);
  const reloaded = await PDFDocument.load(withToken);
  check('附上 token 後可重新載入且頁數相同',
    reloaded.getPageCount() === 1);
  check('檔案內含附件名稱 timestamp-token.tsr',
    Buffer.from(withToken).toString('latin1')
      .indexOf('timestamp-token.tsr') !== -1);

  console.log('');
  console.log('結果：PASS ' + pass + ' / FAIL ' + fail);
  process.exit(fail > 0 ? 1 : 0);
})().catch(err => {
  console.error('測試執行錯誤：', err);
  process.exit(1);
});
