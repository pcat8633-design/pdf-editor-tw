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

async function decryptPdf(bytes, password) {
  const { PDFDocument } = require('@cantoo/pdf-lib');
  const src = await PDFDocument.load(bytes, { password: password || '' });
  // 真解密：把頁面複製到新文件（內容串流在記憶體中已解密），
  // 避免存檔時加密來源被靜默洗成空白頁（QA B-1）
  const out = await PDFDocument.create();
  const copied = await out.copyPages(src, src.getPageIndices());
  copied.forEach(pg => out.addPage(pg));
  try { if (src.getTitle()) out.setTitle(src.getTitle()); } catch (e) { /* ignore */ }
  try { if (src.getAuthor()) out.setAuthor(src.getAuthor()); } catch (e) { /* ignore */ }
  return out.save();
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
  const doc = await PDFDocument.load(bytes);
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
  return new Uint8Array(signed);
}

module.exports = { encryptPdf, decryptPdf, makeSelfSignedP12, signPdfBytes };
