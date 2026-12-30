/* 保護功能（主程序 / Node）：AES-256 密碼加密（@cantoo/pdf-lib）、
   node-forge 自簽憑證 + signpdf 數位簽章 */
async function encryptPdf(bytes, opts) {
  const { PDFDocument } = require('@cantoo/pdf-lib');
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const p = opts.permissions || {};
  doc.encrypt({
    algorithm: opts.algorithm === 'AES-128' ? 'AES-128' : 'AES-256',
    userPassword: opts.userPassword || undefined,
    ownerPassword: opts.ownerPassword || opts.userPassword || undefined,
    permissions: {
      printing: p.print === false ? 'none' : 'highResolution',
      modifying: p.modify !== false,
      copying: p.copy !== false,
      annotating: p.annotate !== false,
      fillingForms: true,
      contentAccessibility: true,
      documentAssembly: p.modify !== false
    }
  });
  return doc.save();
}

async function decryptPdfWithReport(bytes, password) {
  const PDFLib = require('@cantoo/pdf-lib');
  const DecryptCore = require('./decrypt-core.js');
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  /* 真解密並保留書籤／表單／附件／圖層等文件結構，回報保留／未保留清單；
     失敗一律友善中文錯誤，不開半套文件（舊做法只複製頁面，結構靜默遺失）。 */
  return DecryptCore.decryptPdfBytes(PDFLib, u8, password || '');
}

async function decryptPdf(bytes, password) {
  const report = await decryptPdfWithReport(bytes, password);
  return report.bytes;
}

function makeSelfSignedP12(commonName, password) {
  const forge = require('node-forge');
  const keys = forge.pki.rsa.generateKeyPair(2048);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = '01';
  cert.validity.notBefore = new Date();
  cert.validity.notAfter = new Date(Date.now() + 5 * 365 * 24 * 3600 * 1000);
  const attrs = [{ name: 'commonName', value: commonName || 'PDF Editor TW User' },
    { name: 'organizationName', value: 'Self Signed' }];
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.setExtensions([
    { name: 'basicConstraints', cA: false },
    { name: 'keyUsage', digitalSignature: true, nonRepudiation: true },
    { name: 'extKeyUsage', emailProtection: true }
  ]);
  cert.sign(keys.privateKey, forge.md.sha256.create());
  const asn1 = forge.pkcs12.toPkcs12Asn1(keys.privateKey, [cert], password || '', { algorithm: '3des' });
  return Buffer.from(forge.asn1.toDer(asn1).getBytes(), 'binary');
}

async function signPdfBytes(bytes, opts) {
  const { PDFDocument } = require('pdf-lib');
  const { pdflibAddPlaceholder } = require('@signpdf/placeholder-pdf-lib');
  const { P12Signer } = require('@signpdf/signer-p12');
  const signpdf = require('@signpdf/signpdf').default;
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const wasEncrypted = !!doc.isEncrypted;
  pdflibAddPlaceholder({
    pdfDoc: doc,
    reason: opts.reason || '文件簽署',
    contactInfo: opts.contact || '',
    name: opts.name || '',
    location: opts.location || ''
  });
  const withPlaceholder = await doc.save({ useObjectStreams: false });
  const p12 = opts.p12Buffer || makeSelfSignedP12(opts.name, opts.p12Password || '');
  const signer = new P12Signer(p12, { passphrase: opts.p12Password || '' });
  const signed = await signpdf.sign(Buffer.from(withPlaceholder), signer);
  const outBytes = new Uint8Array(signed);
  if (wasEncrypted) {
    /* 簽署不得靜默降級：原本加密的文件簽完若變未加密，寧可中止報錯，
       不交出看似成功但保護已消失的檔案。 */
    const check = await PDFDocument.load(outBytes, { ignoreEncryption: true });
    if (!check.isEncrypted) {
      throw new Error('簽署後文件加密狀態遺失，已中止簽署以免保護被靜默移除。請先解密另存後再簽署，或改用一般另存。');
    }
  }
  return outBytes;
}

module.exports = { encryptPdf, decryptPdf, decryptPdfWithReport, makeSelfSignedP12, signPdfBytes };
