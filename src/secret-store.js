/* API 金鑰保存（Electron 主程序用；Tauri 版見 core-lib secrets.rs）。
   真因：llmApiKey / searchApiKey / hfToken 原本以明文寫在
   pdf-editor-tw-store.json，任何能讀使用者設定檔的程式/備份外流
   都直接拿到金鑰。改為寫入磁碟前以作業系統保護機制加密
   （Electron safeStorage：Windows 為 DPAPI、macOS 為 Keychain），
   讀出時才解密給 renderer；舊版明文在下一次 store-set 時自動
   遷移成密文。加密不可用（部分 Linux 環境）時維持明文並由
   呼叫端標示，不假裝已加密。
   注意：這是「保存時」保護；renderer 執行期間仍持有明文金鑰
   （要填入密碼欄並送往使用者指定的 API），無法也不宣稱防禦
   已攻陷 renderer 的攻擊者。 */
'use strict';

var SECRET_KEYS = ['llmApiKey', 'searchApiKey', 'hfToken'];
var PREFIX = 'safestorage:v1:';

function clone(v) { return v == null ? v : JSON.parse(JSON.stringify(v)); }

/* 對 store.prefs 與 store 頂層的金鑰欄位套用 transform(value)->value。
   只處理字串、非空值；其餘設定原樣保留。回傳新物件，不改輸入。 */
function mapSecrets(store, transform) {
  var out = clone(store || {});
  [out, out.prefs].forEach(function (obj) {
    if (!obj || typeof obj !== 'object') return;
    SECRET_KEYS.forEach(function (k) {
      if (typeof obj[k] === 'string' && obj[k] !== '') obj[k] = transform(obj[k]);
    });
  });
  return out;
}

/* encrypt: function(plaintext)->base64 string，或 null（不可用）。
   已是密文前綴的值不重複加密。 */
function encryptStoreForDisk(store, encrypt) {
  if (!encrypt) return clone(store || {});
  return mapSecrets(store, function (v) {
    return v.indexOf(PREFIX) === 0 ? v : PREFIX + encrypt(v);
  });
}

/* decrypt: function(base64)->plaintext。解密失敗（換電腦/換使用者
   帳號複製設定檔）回空字串要求重填，不把密文當金鑰送出；
   無前綴的舊明文原樣回傳（下次寫入時遷移）。 */
function decryptStoreFromDisk(store, decrypt) {
  return mapSecrets(store, function (v) {
    if (v.indexOf(PREFIX) !== 0) return v;
    if (!decrypt) return '';
    try { return String(decrypt(v.slice(PREFIX.length)) || ''); }
    catch (e) { return ''; }
  });
}

module.exports = {
  SECRET_KEYS: SECRET_KEYS, PREFIX: PREFIX,
  encryptStoreForDisk: encryptStoreForDisk,
  decryptStoreFromDisk: decryptStoreFromDisk
};
