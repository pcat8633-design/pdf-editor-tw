/* 條碼/QR 模組（v5）：QR 用 qrcode-generator（MIT），Code128 符號表為
   ISO/IEC 15417 標準編碼表（數值經 JsBarcode MIT 專案核對），EAN-13 為
   ISO/IEC 15420 標準編碼。輸出模組矩陣供向量繪製，非圖片。 */
(function (global) {
  'use strict';
  var CODE128_BARS = [11011001100,11001101100,11001100110,10010011000,10010001100,10001001100,10011001000,10011000100,10001100100,11001001000,11001000100,11000100100,10110011100,10011011100,10011001110,10111001100,10011101100,10011100110,11001110010,11001011100,11001001110,11011100100,11001110100,11101101110,11101001100,11100101100,11100100110,11101100100,11100110100,11100110010,11011011000,11011000110,11000110110,10100011000,10001011000,10001000110,10110001000,10001101000,10001100010,11010001000,11000101000,11000100010,10110111000,10110001110,10001101110,10111011000,10111000110,10001110110,11101110110,11010001110,11000101110,11011101000,11011100010,11011101110,11101011000,11101000110,11100010110,11101101000,11101100010,11100011010,11101111010,11001000010,11110001010,10100110000,10100001100,10010110000,10010000110,10000101100,10000100110,10110010000,10110000100,10011010000,10011000010,10000110100,10000110010,11000010010,11001010000,11110111010,11000010100,10001111010,10100111100,10010111100,10010011110,10111100100,10011110100,10011110010,11110100100,11110010100,11110010010,11011011110,11011110110,11110110110,10101111000,10100011110,10001011110,10111101000,10111100010,11110101000,11110100010,10111011110,10111101110,11101011110,11110101110,11010000100,11010010000,11010011100,1100011101011];
  function code128Modules(text) {
    var codes = [104]; // Start B
    for (var i = 0; i < text.length; i++) {
      var c = text.charCodeAt(i);
      if (c < 32 || c > 126) throw new Error('Code128 僅支援 ASCII 可印字元');
      codes.push(c - 32);
    }
    var sum = codes[0];
    for (var j = 1; j < codes.length; j++) sum += codes[j] * j;
    codes.push(sum % 103);
    codes.push(106); // Stop
    var bits = '';
    codes.forEach(function (code) {
      var b = String(CODE128_BARS[code]);
      bits += b; /* 106 Stop 圖樣 1100011101011 已含 termination bar，不再 append */
    });
    return bits.split('').map(Number);
  }
  var EAN_L = ['0001101','0011001','0010011','0111101','0100011','0110001','0101111','0111011','0110111','0001011'];
  var EAN_G = ['0100111','0110011','0011011','0100001','0011101','0111001','0000101','0010001','0001001','0010111'];
  var EAN_R = ['1110010','1100110','1101100','1000010','1011100','1001110','1010000','1000100','1001000','1110100'];
  var EAN_STRUCT = ['LLLLLL','LLGLGG','LLGGLG','LLGGGL','LGLLGG','LGGLLG','LGGGLL','LGLGLG','LGLGGL','LGGLGL'];
  function ean13Modules(text) {
    var digits = String(text).replace(/\D/g, '');
    if (digits.length === 12) {
      var sum = 0;
      for (var i = 0; i < 12; i++) sum += (+digits[i]) * (i % 2 ? 3 : 1);
      digits += String((10 - (sum % 10)) % 10);
    }
    if (digits.length !== 13) throw new Error('EAN-13 需要 12 或 13 位數字');
    var struct = EAN_STRUCT[+digits[0]];
    var bits = '101';
    for (var a = 1; a <= 6; a++) bits += (struct[a - 1] === 'L' ? EAN_L : EAN_G)[+digits[a]];
    bits += '01010';
    for (var b = 7; b <= 12; b++) bits += EAN_R[+digits[b]];
    bits += '101';
    return { modules: bits.split('').map(Number), text: digits };
  }
  function qrMatrix(text) {
    var qrFactory = null;
    if (typeof module !== 'undefined' && module.exports) {
      try { qrFactory = require('qrcode-generator'); } catch (e) { /* ignore */ }
    }
    if (!qrFactory && global.qrcode) qrFactory = global.qrcode;
    if (!qrFactory) throw new Error('QR 產生器未載入');
    if (qrFactory.stringToBytesFuncs && qrFactory.stringToBytesFuncs['UTF-8']) {
      qrFactory.stringToBytes = qrFactory.stringToBytesFuncs['UTF-8'];
    }
    var qr = null;
    for (var type = 0; type <= 20; type++) {
      try {
        qr = qrFactory(type, 'M');
        qr.addData(String(text), 'Byte');
        qr.make();
        break;
      } catch (e) { qr = null; }
    }
    if (!qr) throw new Error('QR 內容太長，無法產生');
    var n = qr.getModuleCount(), rows = [];
    for (var r = 0; r < n; r++) {
      var row = [];
      for (var c = 0; c < n; c++) row.push(qr.isDark(r, c) ? 1 : 0);
      rows.push(row);
    }
    return rows;
  }
  /* 回傳 {kind:'qr', rows} 或 {kind:'linear', modules, text} */
  function encode(format, text) {
    if (format === 'qr') return { kind: 'qr', rows: qrMatrix(text), text: String(text) };
    if (format === 'ean13') {
      var e = ean13Modules(text);
      return { kind: 'linear', modules: e.modules, text: e.text };
    }
    return { kind: 'linear', modules: code128Modules(String(text)), text: String(text) };
  }
  var api = { encode: encode, code128Modules: code128Modules, ean13Modules: ean13Modules, qrMatrix: qrMatrix };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.BarcodeCore = api;
})(typeof window !== 'undefined' ? window : globalThis);
