/* 保護功能延伸（主程序 / Node，CommonJS）：
   1. verifySignatures：解析 PDF 簽章字典的 /ByteRange 與 /Contents（PKCS#7），
      重算 SHA-256 並與 PKCS#7 認證屬性 messageDigest 比對，判斷是否被竄改。
   2. RFC 3161 時間戳記：組 TimeStampReq、解析 TimeStampResp、向 TSA 發送請求
      （requestTimestamp 只在被明確呼叫時才連網）。
   3. attachTimestampToken：把時間戳記 token 以附件（timestamp-token.tsr）嵌入 PDF。

   已知限制（誠實說明）：
   - 驗證只比對 ByteRange 摘要與 messageDigest，不驗證憑證鏈信任、撤銷狀態
     （CRL/OCSP），也不驗證 SignerInfo 簽名值本身的密碼學正確性。
   - 只支援 SHA-256 摘要的簽章比對；其他摘要演算法會回 verdict 'unknown'
     或比對不符，detail 會說明。
   - attachTimestampToken 用 @cantoo/pdf-lib 重新存檔，會改變檔案位元組，
     因此會使既有數位簽章的 ByteRange 失效；它只是把 token 隨檔保存，
     不是 PAdES / DSS 增量嵌入。請在簽署前先附上，或接受此限制。
   - 簽章字典若位於物件串流（object stream）或被加密，原始位元組掃描找不到，
     會回傳空陣列。 */
'use strict';

const crypto = require('crypto');

const OID_MESSAGE_DIGEST = '1.2.840.113549.1.9.4';
const OID_SIGNING_TIME = '1.2.840.113549.1.9.5';
const OID_SHA256 = '2.16.840.1.101.3.4.2.1';

function toBuffer(bytes) {
  if (!bytes) throw new Error('缺少 PDF 位元組資料');
  if (Buffer.isBuffer(bytes)) return bytes;
  if (bytes instanceof ArrayBuffer) return Buffer.from(new Uint8Array(bytes));
  if (ArrayBuffer.isView(bytes)) {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  if (Array.isArray(bytes)) return Buffer.from(bytes);
  throw new Error('不支援的位元組格式');
}

/* ---------- DER 小工具 ---------- */

// 回傳 offset 處一個 DER 元素（tag+length+value）的總長度，無法解析回 -1
function derElementLength(buf, offset) {
  if (offset < 0 || offset >= buf.length) return -1;
  let p = offset;
  const firstTag = buf[p++];
  if ((firstTag & 0x1f) === 0x1f) { // 多位元組 tag
    while (p < buf.length && (buf[p++] & 0x80)) { /* 繼續 */ }
  }
  if (p >= buf.length) return -1;
  const lenByte = buf[p++];
  let valueLen;
  if (lenByte & 0x80) {
    const n = lenByte & 0x7f;
    if (n === 0 || n > 4 || p + n > buf.length) return -1; // 不定長度不是 DER
    valueLen = 0;
    for (let i = 0; i < n; i++) valueLen = valueLen * 256 + buf[p++];
  } else {
    valueLen = lenByte;
  }
  const total = (p - offset) + valueLen;
  return offset + total <= buf.length ? total : -1;
}

// /Contents 常被零填充到固定大小，依 DER 宣告長度截斷
function trimDer(buf) {
  const len = derElementLength(buf, 0);
  return len > 0 ? buf.slice(0, len) : buf;
}

/* ---------- PDF 字串 / 日期解析 ---------- */

function decodePdfStringBytes(raw) {
  // raw: Buffer（已去除跳脫）
  if (raw.length >= 2 && raw[0] === 0xfe && raw[1] === 0xff) {
    let out = '';
    for (let i = 2; i + 1 < raw.length; i += 2) {
      out += String.fromCharCode((raw[i] << 8) | raw[i + 1]);
    }
    return out;
  }
  if (raw.length >= 2 && raw[0] === 0xff && raw[1] === 0xfe) {
    let out = '';
    for (let i = 2; i + 1 < raw.length; i += 2) {
      out += String.fromCharCode((raw[i + 1] << 8) | raw[i]);
    }
    return out;
  }
  const utf8 = raw.toString('utf8');
  return utf8.indexOf('\uFFFD') === -1 ? utf8 : raw.toString('latin1');
}

// 在字典文字中找 /Key 的字串值（字面字串或十六進位字串），找不到回 null
function pdfDictString(text, key) {
  const re = new RegExp('/' + key + '(?![A-Za-z0-9])', 'g');
  let m;
  while ((m = re.exec(text)) !== null) {
    let p = m.index + m[0].length;
    while (p < text.length && /\s/.test(text[p])) p++;
    if (text[p] === '(') {
      const bytes = [];
      let depth = 1;
      p++;
      while (p < text.length && depth > 0) {
        const ch = text[p];
        if (ch === '\\') {
          const nxt = text[p + 1];
          const esc = { n: 10, r: 13, t: 9, b: 8, f: 12, '(': 40, ')': 41, '\\': 92 };
          if (nxt in esc) { bytes.push(esc[nxt]); p += 2; }
          else if (nxt >= '0' && nxt <= '7') {
            let oct = '';
            let q = p + 1;
            while (q < text.length && oct.length < 3 && text[q] >= '0' && text[q] <= '7') {
              oct += text[q++];
            }
            bytes.push(parseInt(oct, 8) & 0xff);
            p = q;
          } else if (nxt === '\n' || nxt === '\r') {
            p += 2;
            if (nxt === '\r' && text[p] === '\n') p++;
          } else { bytes.push(nxt.charCodeAt(0) & 0xff); p += 2; }
        } else if (ch === '(') { depth++; bytes.push(40); p++; }
        else if (ch === ')') { depth--; if (depth > 0) bytes.push(41); p++; }
        else { bytes.push(ch.charCodeAt(0) & 0xff); p++; }
      }
      return decodePdfStringBytes(Buffer.from(bytes));
    }
    if (text[p] === '<' && text[p + 1] !== '<') {
      const end = text.indexOf('>', p);
      if (end === -1) return null;
      let hex = text.slice(p + 1, end).replace(/\s+/g, '');
      if (hex.length % 2) hex += '0';
      return decodePdfStringBytes(Buffer.from(hex, 'hex'));
    }
    // 不是字串值（例如參考或數字），繼續找下一個同名鍵
  }
  return null;
}

// PDF 日期 D:YYYYMMDDHHmmSS+08'00' -> ISO 字串；無法解析回原字串
function parsePdfDate(str) {
  if (!str) return null;
  const m = /^D:(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?\s*(Z|[+-]\d{2}'?\d{2}'?)?/.exec(str.trim());
  if (!m) return str;
  const [, y, mo = '01', d = '01', h = '00', mi = '00', s = '00', tz] = m;
  let iso = `${y}-${mo}-${d}T${h}:${mi}:${s}`;
  if (!tz || tz === 'Z') iso += 'Z';
  else {
    const t = /([+-])(\d{2})'?(\d{2})/.exec(tz);
    iso += t ? `${t[1]}${t[2]}:${t[3]}` : 'Z';
  }
  const dt = new Date(iso);
  return isNaN(dt.getTime()) ? str : dt.toISOString();
}

// ASN.1 UTCTime / GeneralizedTime 字串 -> ISO
function parseAsn1Time(str, isUtc) {
  if (!str || typeof str !== 'string') return null;
  const m = /^(\d{2}|\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?(\.\d+)?(Z|[+-]\d{4})?$/.exec(str.trim());
  if (!m) return null;
  let year = parseInt(m[1], 10);
  if (isUtc || m[1].length === 2) year += year < 50 ? 2000 : 1900;
  const frac = m[7] ? '.' + (m[7].slice(1) + '000').slice(0, 3) : '';
  let iso = `${year}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6] || '00'}${frac}`;
  if (!m[8] || m[8] === 'Z') iso += 'Z';
  else iso += `${m[8].slice(0, 3)}:${m[8].slice(3)}`;
  const dt = new Date(iso);
  return isNaN(dt.getTime()) ? null : dt.toISOString();
}

/* ---------- PKCS#7 解析（node-forge） ---------- */

function oidOf(node) {
  try {
    const forge = require('node-forge');
    if (node && node.type === forge.asn1.Type.OID && typeof node.value === 'string') {
      return forge.asn1.derToOid(node.value);
    }
  } catch (e) { /* 忽略 */ }
  return null;
}

// 遞迴找認證屬性 SEQ { OID, SET OF value }，回傳第一個 value 節點
function findAttributeValue(node, oid) {
  if (!node || !Array.isArray(node.value)) return null;
  if (node.value.length >= 2 && oidOf(node.value[0]) === oid &&
      Array.isArray(node.value[1].value) && node.value[1].value.length > 0) {
    return node.value[1].value[0];
  }
  for (const child of node.value) {
    const found = findAttributeValue(child, oid);
    if (found) return found;
  }
  return null;
}

function formatDN(attrs) {
  if (!attrs || !attrs.length) return null;
  return attrs.map(a => `${a.shortName || a.name || a.type}=${a.value}`).join(', ');
}

function normalizeSerialHex(hex) {
  return String(hex || '').toLowerCase().replace(/^0+/, '') || '0';
}

// 解析 PKCS#7 DER，回傳 { messageDigestHex, signingTime, cert }
function parsePkcs7(derBuf) {
  const forge = require('node-forge');
  const result = { messageDigestHex: null, signingTime: null, cert: null };
  const root = forge.asn1.fromDer(
    forge.util.createBuffer(trimDer(derBuf).toString('binary')));

  const mdNode = findAttributeValue(root, OID_MESSAGE_DIGEST);
  if (mdNode && typeof mdNode.value === 'string') {
    result.messageDigestHex = Buffer.from(mdNode.value, 'binary').toString('hex');
  }
  const stNode = findAttributeValue(root, OID_SIGNING_TIME);
  if (stNode && typeof stNode.value === 'string') {
    result.signingTime = parseAsn1Time(
      stNode.value, stNode.type === forge.asn1.Type.UTCTIME);
  }

  // SignedData：ContentInfo SEQ { OID, [0] { SignedData SEQ } }
  let signedData = null;
  if (Array.isArray(root.value) && root.value.length >= 2 &&
      Array.isArray(root.value[1].value) && root.value[1].value.length > 0) {
    signedData = root.value[1].value[0];
  }
  if (signedData && Array.isArray(signedData.value)) {
    const certsNode = signedData.value.find(n =>
      n.tagClass === forge.asn1.Class.CONTEXT_SPECIFIC && n.type === 0 &&
      Array.isArray(n.value));
    const signerInfosNode = signedData.value[signedData.value.length - 1];

    // SignerInfo 的 issuerAndSerialNumber 序號，用來挑對應憑證
    let signerSerial = null;
    try {
      const si = signerInfosNode.value[0];
      const ias = si.value[1]; // SEQ { issuer, serial INTEGER }
      const serialNode = ias.value[ias.value.length - 1];
      if (typeof serialNode.value === 'string') {
        signerSerial = normalizeSerialHex(
          Buffer.from(serialNode.value, 'binary').toString('hex'));
      }
    } catch (e) { /* 挑不到就用第一張 */ }

    if (certsNode) {
      const certs = [];
      for (const certAsn1 of certsNode.value) {
        try { certs.push(forge.pki.certificateFromAsn1(certAsn1)); }
        catch (e) { /* 跳過無法解析的憑證 */ }
      }
      const chosen = certs.find(c =>
        signerSerial && normalizeSerialHex(c.serialNumber) === signerSerial) ||
        certs[0] || null;
      if (chosen) {
        result.cert = {
          subject: formatDN(chosen.subject.attributes),
          issuer: formatDN(chosen.issuer.attributes),
          validFrom: chosen.validity.notBefore
            ? chosen.validity.notBefore.toISOString() : null,
          validTo: chosen.validity.notAfter
            ? chosen.validity.notAfter.toISOString() : null,
          serial: chosen.serialNumber || null
        };
        const cn = chosen.subject.attributes.find(a => a.shortName === 'CN');
        result.certCommonName = cn ? cn.value : null;
      }
    }
  }
  return result;
}

/* ---------- 1. 簽章驗證 ---------- */

/* 回傳型別統一為物件 { error, signatures }：正常時 error=null，
   損壞/非 PDF 時 error 為繁中訊息、signatures=[]。呼叫端一律讀
   .error 與 .signatures，不可直接當陣列用（Rust 版同形狀）。 */
function verifySignatures(bytes) {
  const buf = toBuffer(bytes);
  if (buf.slice(0, 5).toString('latin1') !== '%PDF-') {
    return { error: '檔案損壞或不是 PDF，無法驗證簽章。', signatures: [] };
  }
  const text = buf.toString('latin1');
  const results = [];
  const brRe = /\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/g;
  let m;
  let index = 0;
  while ((m = brRe.exec(text)) !== null) {
    index++;
    const byteRange = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
    const [a, b, c, d] = byteRange;

    // 簽章字典文字：ByteRange 之前（到物件開頭）+ Contents 之後（到 endobj）
    const dictStart = Math.max(
      text.lastIndexOf('obj', m.index), m.index - 4000, 0);
    const afterContents = (c > 0 && c <= buf.length) ? c : m.index + m[0].length;
    let dictEnd = text.indexOf('endobj', afterContents);
    if (dictEnd === -1 || dictEnd > afterContents + 8000) {
      dictEnd = Math.min(text.length, afterContents + 8000);
    }
    const dictText = text.slice(dictStart, m.index) + '\n' +
      text.slice(afterContents, dictEnd);

    // 欄位名稱：簽章物件編號 -> widget 的 /V 參考 -> 同物件的 /T
    let fieldName = pdfDictString(dictText, 'T');
    if (!fieldName) {
      const objMatches = [...text.slice(0, m.index)
        .matchAll(/(\d+)\s+\d+\s+obj\b/g)];
      const sigObjNum = objMatches.length
        ? objMatches[objMatches.length - 1][1] : null;
      if (sigObjNum) {
        const vRe = new RegExp('/V\\s+' + sigObjNum + '\\s+\\d+\\s+R', 'g');
        let vm;
        while ((vm = vRe.exec(text)) !== null && !fieldName) {
          const winStart = Math.max(0, vm.index - 1500);
          const win = text.slice(winStart, vm.index + 1500);
          fieldName = pdfDictString(win, 'T');
        }
      }
    }

    const entry = {
      fieldName: fieldName || null,
      signerName: pdfDictString(dictText, 'Name'),
      reason: pdfDictString(dictText, 'Reason'),
      location: pdfDictString(dictText, 'Location'),
      signingTime: parsePdfDate(pdfDictString(dictText, 'M')),
      byteRange,
      digestMatches: false,
      messageDigestMatches: null,
      cert: null,
      modifiedAfterSigning: false,
      verdict: 'unknown',
      detail: ''
    };

    const rangesValid = a >= 0 && b > 0 && c > a + b && d > 0 &&
      a + b <= buf.length && c + d <= buf.length;
    if (!rangesValid) {
      entry.detail = 'ByteRange 無效或超出檔案範圍（可能是尚未簽署的預留欄位），無法驗證。';
      entry.modifiedAfterSigning = true;
      results.push(entry);
      continue;
    }

    // /Contents 恰位於兩個 ByteRange 之間的缺口：<hex>
    let contentsHex = text.slice(a + b, c).replace(/[<>\s]/g, '');
    if (!/^[0-9A-Fa-f]+$/.test(contentsHex) || contentsHex.length < 32) {
      // 備援：在字典附近找 /Contents <hex>
      const cm = /\/Contents\s*<([0-9A-Fa-f\s]+)>/.exec(
        text.slice(Math.max(0, m.index - 2000), Math.min(text.length, c + 2000)));
      contentsHex = cm ? cm[1].replace(/\s+/g, '') : '';
    }
    if (!contentsHex || contentsHex.length % 2 !== 0) {
      entry.detail = '找不到簽章 /Contents 內容，無法驗證。';
      results.push(entry);
      continue;
    }

    const computedDigest = crypto.createHash('sha256')
      .update(buf.slice(a, a + b))
      .update(buf.slice(c, c + d))
      .digest('hex');

    // 簽署後附加內容：第二段 ByteRange 結束後仍有非空白位元組
    const trailing = buf.slice(c + d).toString('latin1');
    const hasTrailing = /\S/.test(trailing);

    let pkcs7 = null;
    try {
      pkcs7 = parsePkcs7(Buffer.from(contentsHex, 'hex'));
    } catch (e) {
      entry.detail = 'PKCS#7 簽章內容無法解析（' + e.message + '），無法驗證。';
      entry.modifiedAfterSigning = hasTrailing;
      results.push(entry);
      continue;
    }

    entry.cert = pkcs7.cert;
    if (!entry.signerName && pkcs7.certCommonName) {
      entry.signerName = pkcs7.certCommonName;
    }
    if (!entry.signingTime && pkcs7.signingTime) {
      entry.signingTime = pkcs7.signingTime;
    }

    if (!pkcs7.messageDigestHex) {
      entry.messageDigestMatches = null;
      entry.digestMatches = false;
      entry.modifiedAfterSigning = hasTrailing;
      entry.verdict = 'unknown';
      entry.detail = '簽章中找不到 messageDigest 認證屬性，無法比對摘要。';
      results.push(entry);
      continue;
    }

    const matches = computedDigest.toLowerCase() ===
      pkcs7.messageDigestHex.toLowerCase();
    entry.digestMatches = matches;
    entry.messageDigestMatches = matches;
    entry.modifiedAfterSigning = hasTrailing || !matches;

    if (!matches) {
      entry.verdict = 'tampered';
      entry.detail = '文件摘要與簽章內的 messageDigest 不符，簽署涵蓋的內容已被竄改。';
    } else if (hasTrailing) {
      entry.verdict = 'valid';
      entry.detail = '摘要相符，簽署涵蓋範圍未被竄改；但簽署後檔案尾端有附加內容' +
        '（可能是增量更新或後續簽章），請留意附加內容。';
    } else {
      entry.verdict = 'valid';
      entry.detail = '摘要相符，文件在簽署後未被竄改。' +
        '（未驗證憑證鏈信任與撤銷狀態。）';
    }
    results.push(entry);
  }
  return { error: null, signatures: results };
}

/* ---------- 2. RFC 3161 時間戳記 ---------- */

function normalizeHashHex(hashHex) {
  const hex = String(hashHex || '').trim().replace(/^0x/i, '').replace(/\s+/g, '');
  if (!/^[0-9A-Fa-f]{64}$/.test(hex)) {
    throw new Error('hashHex 必須是 64 個十六進位字元的 SHA-256 摘要');
  }
  return hex.toLowerCase();
}

function integerBytes(value) {
  let buf;
  if (value === undefined) {
    buf = crypto.randomBytes(8); // 預設隨機 nonce
  } else if (value === null || value === false) {
    return null; // 明確表示不放 nonce
  } else if (typeof value === 'bigint') {
    let hex = value.toString(16);
    if (hex.length % 2) hex = '0' + hex;
    buf = Buffer.from(hex, 'hex');
  } else if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 0) throw new Error('nonce 必須是非負整數');
    return integerBytes(BigInt(Math.floor(value)));
  } else if (typeof value === 'string') {
    if (!/^\d+$/.test(value.trim())) throw new Error('nonce 字串必須是十進位整數');
    return integerBytes(BigInt(value.trim()));
  } else if (ArrayBuffer.isView(value) || Array.isArray(value)) {
    buf = Buffer.from(value);
  } else {
    throw new Error('不支援的 nonce 格式');
  }
  if (buf.length === 0) buf = Buffer.from([0]);
  if (buf[0] & 0x80) buf = Buffer.concat([Buffer.from([0]), buf]); // 保持正數
  return buf;
}

// RFC 3161 TimeStampReq（DER）：version 1、messageImprint(SHA-256)、
// nonce（預設隨機；傳 null 省略）、certReq TRUE
function buildTimestampRequest(hashHex, nonce) {
  const forge = require('node-forge');
  const { Class, Type } = forge.asn1;
  const hex = normalizeHashHex(hashHex);
  const seq = v => forge.asn1.create(Class.UNIVERSAL, Type.SEQUENCE, true, v);
  const oid = o => forge.asn1.create(
    Class.UNIVERSAL, Type.OID, false, forge.asn1.oidToDer(o).getBytes());
  const int = buf => forge.asn1.create(
    Class.UNIVERSAL, Type.INTEGER, false, buf.toString('binary'));

  const messageImprint = seq([
    seq([oid(OID_SHA256),
      forge.asn1.create(Class.UNIVERSAL, Type.NULL, false, '')]),
    forge.asn1.create(Class.UNIVERSAL, Type.OCTETSTRING, false,
      Buffer.from(hex, 'hex').toString('binary'))
  ]);

  const children = [int(Buffer.from([1])), messageImprint];
  const nonceBuf = integerBytes(nonce);
  if (nonceBuf) children.push(int(nonceBuf));
  // node-forge 的 BOOLEAN 值要用 '\xff' 表示 TRUE（傳 true 會編成字串 "true"）
  children.push(forge.asn1.create(
    Class.UNIVERSAL, Type.BOOLEAN, false, '\xff'));

  const der = forge.asn1.toDer(seq(children)).getBytes();
  return new Uint8Array(Buffer.from(der, 'binary'));
}

const PKI_STATUS_TEXT = {
  0: '已核發（granted）',
  1: '已核發但有修改（grantedWithMods）',
  2: '已拒絕（rejection）',
  3: '等待中（waiting）',
  4: '撤銷警告（revocationWarning）',
  5: '撤銷通知（revocationNotification）'
};

// 從 token（ContentInfo/SignedData）的 eContent 取 TSTInfo 的 genTime
function extractGenTime(tokenAsn1) {
  const forge = require('node-forge');
  try {
    const signedData = tokenAsn1.value[1].value[0];
    const encapContentInfo = signedData.value[2];
    const eContent = encapContentInfo.value[1]; // [0] EXPLICIT OCTET STRING
    const octet = eContent.value[0];
    const tstInfo = forge.asn1.fromDer(
      forge.util.createBuffer(octet.value));
    // TSTInfo ::= SEQ { version, policy, messageImprint, serial, genTime, ... }
    const genTimeNode = tstInfo.value[4];
    if (genTimeNode && typeof genTimeNode.value === 'string') {
      return parseAsn1Time(genTimeNode.value,
        genTimeNode.type === forge.asn1.Type.UTCTIME);
    }
  } catch (e) { /* 取不到就回 null */ }
  return null;
}

// 解析 RFC 3161 TimeStampResp（DER）
function parseTimestampResponse(bytes) {
  const forge = require('node-forge');
  const buf = toBuffer(bytes);
  const root = forge.asn1.fromDer(
    forge.util.createBuffer(trimDer(buf).toString('binary')));
  if (!Array.isArray(root.value) || root.value.length < 1 ||
      !Array.isArray(root.value[0].value) || root.value[0].value.length < 1) {
    throw new Error('TimeStampResp 格式不正確');
  }
  const statusNode = root.value[0].value[0];
  let status = -1;
  if (typeof statusNode.value === 'string' && statusNode.value.length > 0) {
    status = Buffer.from(statusNode.value, 'binary').readUIntBE(
      0, Math.min(4, statusNode.value.length));
  }
  const tokenPresent = root.value.length >= 2;
  const granted = status === 0 || status === 1;

  // token 原始 DER 位元組：外層 SEQ 內第二個元素
  let tokenBytes = null;
  if (tokenPresent) {
    const outerHeader = derElementLength(buf, 0) -
      (function () { // 外層 value 長度
        let p = 1;
        const lenByte = buf[p++];
        if (lenByte & 0x80) {
          const n = lenByte & 0x7f;
          let v = 0;
          for (let i = 0; i < n; i++) v = v * 256 + buf[p++];
          return v;
        }
        return lenByte;
      })();
    const firstLen = derElementLength(buf, outerHeader);
    if (firstLen > 0) {
      const tokenStart = outerHeader + firstLen;
      const tokenLen = derElementLength(buf, tokenStart);
      if (tokenLen > 0) {
        tokenBytes = new Uint8Array(buf.slice(tokenStart, tokenStart + tokenLen));
      }
    }
    if (!tokenBytes) { // 備援：重新編碼
      tokenBytes = new Uint8Array(Buffer.from(
        forge.asn1.toDer(root.value[1]).getBytes(), 'binary'));
    }
  }

  return {
    status,
    statusText: PKI_STATUS_TEXT[status] || ('未知狀態（' + status + '）'),
    granted,
    tokenPresent,
    genTime: tokenPresent ? extractGenTime(root.value[1]) : null,
    tokenBytes
  };
}

// 向 TSA 發送 RFC 3161 請求。只在被明確呼叫時才連網。
// opts（選用）：{ timeoutMs, nonce }
function requestTimestamp(url, hashHex, opts) {
  const options = opts || {};
  const body = Buffer.from(buildTimestampRequest(hashHex, options.nonce));
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(url); } catch (e) {
      reject(new Error('TSA 網址不正確：' + url));
      return;
    }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') {
      reject(new Error('TSA 網址必須是 http 或 https'));
      return;
    }
    const lib = u.protocol === 'https:' ? require('https') : require('http');
    const req = lib.request(u, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/timestamp-query',
        'Accept': 'application/timestamp-reply',
        'Content-Length': body.length
      },
      timeout: options.timeoutMs || 15000
    }, res => {
      const chunks = [];
      res.on('data', ch => chunks.push(ch));
      res.on('end', () => {
        const respBuf = Buffer.concat(chunks);
        if (res.statusCode !== 200) {
          reject(new Error('TSA 回應 HTTP ' + res.statusCode));
          return;
        }
        try {
          const parsed = parseTimestampResponse(respBuf);
          resolve({
            status: parsed.status,
            statusText: parsed.statusText,
            granted: parsed.granted,
            tokenBytes: parsed.granted ? parsed.tokenBytes : null,
            genTime: parsed.genTime
          });
        } catch (e) {
          reject(new Error('無法解析 TSA 回應：' + e.message));
        }
      });
    });
    req.on('timeout', () => req.destroy(new Error('TSA 請求逾時')));
    req.on('error', err => reject(new Error('TSA 連線失敗：' + err.message)));
    req.end(body);
  });
}

/* ---------- 3. 把 token 附進 PDF ---------- */

// info（選用）：{ genTime, tsaUrl, hashHex, description, visibleNote }
// 注意：重新存檔會使既有簽章失效（見檔頭限制說明）。
async function attachTimestampToken(bytes, tokenBytes, info) {
  const { PDFDocument, StandardFonts, rgb } = require('@cantoo/pdf-lib');
  const opts = info || {};
  const token = toBuffer(tokenBytes);
  if (token.length === 0) throw new Error('時間戳記 token 為空');

  const doc = await PDFDocument.load(toBuffer(bytes), { ignoreEncryption: true });
  const genDate = opts.genTime ? new Date(opts.genTime) : null;
  const description = opts.description ||
    ('RFC 3161 timestamp token' +
      (opts.genTime ? '，genTime: ' + opts.genTime : '') +
      (opts.tsaUrl ? '，TSA: ' + opts.tsaUrl : '') +
      (opts.hashHex ? '，SHA-256: ' + opts.hashHex : ''));
  await doc.attach(new Uint8Array(token), 'timestamp-token.tsr', {
    mimeType: 'application/timestamp-reply',
    description,
    creationDate: genDate && !isNaN(genDate.getTime()) ? genDate : new Date(),
    modificationDate: new Date()
  });

  // 可見註記（標準字型只支援 ASCII，故用英文；info.visibleNote === false 可關閉）
  if (opts.visibleNote !== false && doc.getPageCount() > 0) {
    try {
      const font = await doc.embedFont(StandardFonts.Helvetica);
      const page = doc.getPage(0);
      const lines = ['RFC 3161 timestamp token attached: timestamp-token.tsr'];
      if (opts.genTime) lines.push('Timestamp genTime: ' + opts.genTime);
      lines.forEach((line, i) => {
        page.drawText(line, {
          x: 36, y: 36 - i * 11, size: 8, font, color: rgb(0.35, 0.35, 0.35)
        });
      });
    } catch (e) { /* 註記失敗不影響附件本身 */ }
  }

  return doc.save({ useObjectStreams: false });
}

module.exports = {
  verifySignatures,
  buildTimestampRequest,
  parseTimestampResponse,
  requestTimestamp,
  attachTimestampToken
};
