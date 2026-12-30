//! API 金鑰保存時加密（Tauri 版；Electron 版見 src/secret-store.js）。
//!
//! 真因：llmApiKey / searchApiKey / hfToken 原本以明文寫在
//! pdf-editor-tw-store.json，設定檔被複製/備份外流即洩漏金鑰。
//! Windows 上以 DPAPI（CryptProtectData，綁目前使用者帳號）加密後
//! 才寫入，讀出時解密給 renderer；舊明文在下一次 store_set 自動
//! 遷移。非 Windows（開發環境）無 DPAPI，維持明文，不假裝加密。
//! 這是保存時保護：renderer 執行期間仍持有明文（要填密碼欄並送往
//! 使用者指定的 API），不宣稱防禦已攻陷 renderer 的攻擊者。

use serde_json::Value;

pub const SECRET_KEYS: [&str; 3] = ["llmApiKey", "searchApiKey", "hfToken"];
pub const PREFIX: &str = "dpapi:v1:";

fn map_secrets(store: &Value, transform: &dyn Fn(&str) -> String) -> Value {
    let mut out = store.clone();
    for key in SECRET_KEYS {
        if let Some(v) = out.get(key).and_then(|v| v.as_str()) {
            if !v.is_empty() {
                let nv = transform(v);
                out[key] = Value::String(nv);
            }
        }
        if let Some(v) = out
            .get("prefs")
            .and_then(|p| p.get(key))
            .and_then(|v| v.as_str())
        {
            if !v.is_empty() {
                let nv = transform(v);
                out["prefs"][key] = Value::String(nv);
            }
        }
    }
    out
}

/// 寫入磁碟前加密；encrypt 回 None（平台不支援/失敗）時該值維持
/// 原樣（明文），不遺失金鑰。已加密值不重複加密。
pub fn encrypt_store_for_disk(store: &Value, encrypt: &dyn Fn(&str) -> Option<String>) -> Value {
    map_secrets(store, &|v| {
        if v.starts_with(PREFIX) {
            v.to_string()
        } else {
            match encrypt(v) {
                Some(b64) => format!("{}{}", PREFIX, b64),
                None => v.to_string(),
            }
        }
    })
}

/// 從磁碟讀出後解密；解密失敗（換電腦/換帳號複製設定檔）回空字串
/// 要求重填，不把密文當金鑰送出。舊明文原樣回傳待下次寫入遷移。
pub fn decrypt_store_from_disk(store: &Value, decrypt: &dyn Fn(&str) -> Option<String>) -> Value {
    map_secrets(store, &|v| match v.strip_prefix(PREFIX) {
        Some(b64) => decrypt(b64).unwrap_or_default(),
        None => v.to_string(),
    })
}

/// 平台加密：Windows DPAPI（回 base64 密文）；其他平台 None。
pub fn platform_encrypt(plaintext: &str) -> Option<String> {
    #[cfg(windows)]
    {
        dpapi::protect(plaintext.as_bytes())
            .map(|bytes| crate::util::base64_encode(&bytes))
    }
    #[cfg(not(windows))]
    {
        let _ = plaintext;
        None
    }
}

/// 平台解密：Windows DPAPI；其他平台 None（密文視為無法解密）。
pub fn platform_decrypt(b64: &str) -> Option<String> {
    #[cfg(windows)]
    {
        let bytes = crate::util::base64_decode(b64).ok()?;
        let plain = dpapi::unprotect(&bytes)?;
        String::from_utf8(plain).ok()
    }
    #[cfg(not(windows))]
    {
        let _ = b64;
        None
    }
}

#[cfg(windows)]
mod dpapi {
    //! crypt32 DPAPI FFI（比照 commands.rs 剪貼簿 Win32 FFI 寫法，
    //! 不新增 crate 相依）。CRYPTPROTECT_UI_FORBIDDEN：不彈 UI。
    use std::ffi::c_void;

    #[repr(C)]
    struct DataBlob {
        cb_data: u32,
        pb_data: *mut u8,
    }

    #[link(name = "crypt32")]
    extern "system" {
        fn CryptProtectData(
            data_in: *const DataBlob,
            description: *const u16,
            optional_entropy: *const DataBlob,
            reserved: *mut c_void,
            prompt_struct: *const c_void,
            flags: u32,
            data_out: *mut DataBlob,
        ) -> i32;
        fn CryptUnprotectData(
            data_in: *const DataBlob,
            description: *mut *mut u16,
            optional_entropy: *const DataBlob,
            reserved: *mut c_void,
            prompt_struct: *const c_void,
            flags: u32,
            data_out: *mut DataBlob,
        ) -> i32;
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn LocalFree(mem: *mut c_void) -> *mut c_void;
    }

    const UI_FORBIDDEN: u32 = 0x1;

    fn call(input: &[u8], protect: bool) -> Option<Vec<u8>> {
        let in_blob = DataBlob {
            cb_data: input.len() as u32,
            pb_data: input.as_ptr() as *mut u8,
        };
        let mut out_blob = DataBlob {
            cb_data: 0,
            pb_data: std::ptr::null_mut(),
        };
        let ok = unsafe {
            if protect {
                CryptProtectData(
                    &in_blob,
                    std::ptr::null(),
                    std::ptr::null(),
                    std::ptr::null_mut(),
                    std::ptr::null(),
                    UI_FORBIDDEN,
                    &mut out_blob,
                )
            } else {
                CryptUnprotectData(
                    &in_blob,
                    std::ptr::null_mut(),
                    std::ptr::null(),
                    std::ptr::null_mut(),
                    std::ptr::null(),
                    UI_FORBIDDEN,
                    &mut out_blob,
                )
            }
        };
        if ok == 0 || out_blob.pb_data.is_null() {
            return None;
        }
        let bytes = unsafe {
            std::slice::from_raw_parts(out_blob.pb_data, out_blob.cb_data as usize).to_vec()
        };
        unsafe { LocalFree(out_blob.pb_data as *mut c_void) };
        Some(bytes)
    }

    pub fn protect(plain: &[u8]) -> Option<Vec<u8>> {
        call(plain, true)
    }
    pub fn unprotect(cipher: &[u8]) -> Option<Vec<u8>> {
        call(cipher, false)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn fake_enc(v: &str) -> Option<String> {
        Some(crate::util::base64_encode(
            v.bytes().rev().collect::<Vec<u8>>().as_slice(),
        ))
    }
    fn fake_dec(b64: &str) -> Option<String> {
        let bytes = crate::util::base64_decode(b64).ok()?;
        String::from_utf8(bytes.into_iter().rev().collect()).ok()
    }

    #[test]
    fn encrypts_only_secret_keys_in_prefs_and_top_level() {
        let store = json!({
            "prefs": {"llmApiKey": "sk-test", "hfToken": "hf_x", "theme": "dark"},
            "searchApiKey": "s-key", "recent": ["a.pdf"]
        });
        let disk = encrypt_store_for_disk(&store, &fake_enc);
        let text = disk.to_string();
        assert!(!text.contains("sk-test") && !text.contains("hf_x") && !text.contains("s-key"));
        assert!(disk["prefs"]["llmApiKey"].as_str().unwrap().starts_with(PREFIX));
        assert_eq!(disk["prefs"]["theme"], "dark");
        assert_eq!(disk["recent"][0], "a.pdf");
        let back = decrypt_store_from_disk(&disk, &fake_dec);
        assert_eq!(back["prefs"]["llmApiKey"], "sk-test");
        assert_eq!(back["searchApiKey"], "s-key");
    }

    #[test]
    fn legacy_plaintext_reads_through_and_migrates_on_write() {
        let store = json!({"prefs": {"llmApiKey": "sk-old"}});
        let read = decrypt_store_from_disk(&store, &fake_dec);
        assert_eq!(read["prefs"]["llmApiKey"], "sk-old");
        let disk = encrypt_store_for_disk(&read, &fake_enc);
        assert!(!disk.to_string().contains("sk-old"));
    }

    #[test]
    fn decrypt_failure_yields_empty_not_ciphertext() {
        let store = json!({"prefs": {"llmApiKey": "dpapi:v1:AAAA"}});
        let read = decrypt_store_from_disk(&store, &|_| None);
        assert_eq!(read["prefs"]["llmApiKey"], "");
    }

    #[test]
    fn encrypt_unavailable_keeps_value_and_no_double_encrypt() {
        let store = json!({"prefs": {"llmApiKey": "sk-x", "hfToken": "dpapi:v1:AAAA"}});
        let disk = encrypt_store_for_disk(&store, &|_| None);
        assert_eq!(disk["prefs"]["llmApiKey"], "sk-x");
        let disk2 = encrypt_store_for_disk(&store, &fake_enc);
        assert_eq!(disk2["prefs"]["hfToken"], "dpapi:v1:AAAA");
    }
}
