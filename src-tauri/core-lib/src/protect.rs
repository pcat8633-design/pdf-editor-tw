//! v12 簽章驗證 + RFC 3161 時間戳記（Tauri Rust 後端）。
//! 與 JS 版 src/protect3.js 同規格：比對 ByteRange 摘要與 PKCS#7
//! messageDigest、擷取憑證主體/核發者/有效期。
//! 已知限制：不驗證憑證鏈信任與撤銷狀態（CRL/OCSP），不驗證 SignerInfo
//! 簽名值本身；只支援 SHA-256 摘要比對；簽章字典位於物件串流或加密
//! 文件時原始位元組掃描找不到，回傳空陣列。

use crate::der;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::time::Duration;

const OID_MESSAGE_DIGEST: &str = "1.2.840.113549.1.9.4";
const OID_SIGNING_TIME: &str = "1.2.840.113549.1.9.5";
const OID_SHA256: &str = "2.16.840.1.101.3.4.2.1";

/* ---------- PDF 字典字串 ---------- */

fn decode_pdf_string_bytes(raw: &[u8]) -> String {
    if raw.len() >= 2 && raw[0] == 0xfe && raw[1] == 0xff {
        let mut out = String::new();
        let mut i = 2;
        while i + 1 < raw.len() {
            let cp = ((raw[i] as u32) << 8) | raw[i + 1] as u32;
            if let Some(c) = char::from_u32(cp) {
                out.push(c);
            }
            i += 2;
        }
        return out;
    }
    if raw.len() >= 2 && raw[0] == 0xff && raw[1] == 0xfe {
        let mut out = String::new();
        let mut i = 2;
        while i + 1 < raw.len() {
            let cp = ((raw[i + 1] as u32) << 8) | raw[i] as u32;
            if let Some(c) = char::from_u32(cp) {
                out.push(c);
            }
            i += 2;
        }
        return out;
    }
    match std::str::from_utf8(raw) {
        Ok(s) => s.to_string(),
        Err(_) => raw.iter().map(|b| *b as char).collect(),
    }
}

/// 在字典文字（latin1 視角的 bytes）中找 /Key 的字串值。
fn find_subslice(haystack: &[u8], needle: &[u8], from: usize) -> Option<usize> {
    if needle.is_empty() || haystack.len() < needle.len() || from > haystack.len() - needle.len() {
        return None;
    }
    haystack[from..]
        .windows(needle.len())
        .position(|w| w == needle)
        .map(|p| p + from)
}

fn pdf_dict_string(text: &[u8], key: &str) -> Option<String> {
    let needle = format!("/{}", key);
    let needle = needle.as_bytes();
    let mut search_from = 0usize;
    while let Some(idx) = find_subslice(text, needle, search_from) {
        let after = idx + needle.len();
        if after < text.len() && text[after].is_ascii_alphanumeric() {
            search_from = after;
            continue;
        }
        let mut p = after;
        while p < text.len() && text[p].is_ascii_whitespace() {
            p += 1;
        }
        if p < text.len() && text[p] == b'(' {
            let mut raw: Vec<u8> = Vec::new();
            let mut depth = 1i32;
            p += 1;
            while p < text.len() && depth > 0 {
                let ch = text[p];
                if ch == b'\\' && p + 1 < text.len() {
                    let nxt = text[p + 1];
                    match nxt {
                        b'n' => { raw.push(10); p += 2; }
                        b'r' => { raw.push(13); p += 2; }
                        b't' => { raw.push(9); p += 2; }
                        b'b' => { raw.push(8); p += 2; }
                        b'f' => { raw.push(12); p += 2; }
                        b'(' | b')' | b'\\' => { raw.push(nxt); p += 2; }
                        b'0'..=b'7' => {
                            let mut oct = String::new();
                            let mut q = p + 1;
                            while q < text.len() && oct.len() < 3 && (b'0'..=b'7').contains(&text[q]) {
                                oct.push(text[q] as char);
                                q += 1;
                            }
                            raw.push(u8::from_str_radix(&oct, 8).unwrap_or(0));
                            p = q;
                        }
                        b'\n' => { p += 2; }
                        b'\r' => {
                            p += 2;
                            if p < text.len() && text[p] == b'\n' {
                                p += 1;
                            }
                        }
                        _ => { raw.push(nxt); p += 2; }
                    }
                } else if ch == b'(' {
                    depth += 1;
                    raw.push(ch);
                    p += 1;
                } else if ch == b')' {
                    depth -= 1;
                    if depth > 0 {
                        raw.push(ch);
                    }
                    p += 1;
                } else {
                    raw.push(ch);
                    p += 1;
                }
            }
            return Some(decode_pdf_string_bytes(&raw));
        }
        if p + 1 < text.len() && text[p] == b'<' && text[p + 1] != b'<' {
            if let Some(end) = find_subslice(text, b">", p) {
                let hex: String = text[p + 1..end]
                    .iter()
                    .filter(|c| !c.is_ascii_whitespace())
                    .map(|c| *c as char)
                    .collect();
                let hex = if hex.len() % 2 == 1 { format!("{}0", hex) } else { hex };
                if let Ok(raw) = hex_decode(&hex) {
                    return Some(decode_pdf_string_bytes(&raw));
                }
            }
            return None;
        }
        search_from = after;
    }
    None
}

fn hex_decode(hex: &str) -> Result<Vec<u8>, String> {
    if hex.len() % 2 != 0 {
        return Err("hex 長度為奇數".into());
    }
    let mut out = Vec::with_capacity(hex.len() / 2);
    let bytes = hex.as_bytes();
    for i in (0..bytes.len()).step_by(2) {
        let hi = (bytes[i] as char).to_digit(16).ok_or("hex 字元不合法")?;
        let lo = (bytes[i + 1] as char).to_digit(16).ok_or("hex 字元不合法")?;
        out.push(((hi << 4) | lo) as u8);
    }
    Ok(out)
}

/// PDF 日期 D:YYYYMMDDHHmmSS+08'00' -> ISO；無法解析回原字串。
fn parse_pdf_date(s: &str) -> Option<String> {
    let t = s.trim().strip_prefix("D:")?;
    let digits: String = t.chars().take_while(|c| c.is_ascii_digit()).collect();
    if digits.len() < 4 {
        return Some(s.to_string());
    }
    let get = |from: usize, default: u32| -> u32 {
        digits
            .get(from..from + 2)
            .and_then(|p| p.parse().ok())
            .unwrap_or(default)
    };
    let year: i64 = digits[..4].parse().ok()?;
    let (mo, d, h, mi, sec) = (get(4, 1), get(6, 1), get(8, 0), get(10, 0), get(12, 0));
    let rest = &t[digits.len()..];
    let mut offset_min: i64 = 0;
    if rest.starts_with('+') || rest.starts_with('-') {
        let sign = if rest.starts_with('-') { -1 } else { 1 };
        let nums: String = rest.chars().filter(|c| c.is_ascii_digit()).collect();
        let oh: i64 = nums.get(..2).and_then(|p| p.parse().ok()).unwrap_or(0);
        let om: i64 = nums.get(2..4).and_then(|p| p.parse().ok()).unwrap_or(0);
        offset_min = sign * (oh * 60 + om);
    }
    let epoch = der::civil_to_epoch(year, mo, d, h, mi, sec) - offset_min * 60;
    Some(der::epoch_to_iso(epoch))
}

/* ---------- PKCS#7 解析 ---------- */

struct Pkcs7Info {
    message_digest_hex: Option<String>,
    signing_time: Option<String>,
    cert: Option<Value>,
    cert_common_name: Option<String>,
}

fn normalize_serial_hex(hex: &str) -> String {
    let trimmed = hex.trim_start_matches('0');
    if trimmed.is_empty() { "0".into() } else { trimmed.to_lowercase() }
}

fn parse_pkcs7(der_bytes: &[u8]) -> Result<Pkcs7Info, String> {
    let root = der::parse(der_bytes)?;
    let message_digest_hex =
        der::find_attribute_value(&root, OID_MESSAGE_DIGEST).map(|n| n.hex_content());
    let signing_time =
        der::find_attribute_value(&root, OID_SIGNING_TIME).and_then(der::parse_asn1_time);

    let mut cert = None;
    let mut cert_common_name = None;
    // ContentInfo SEQ { OID, [0] { SignedData SEQ } }
    let signed_data = root
        .children
        .get(1)
        .and_then(|n| n.children.first());
    if let Some(sd) = signed_data {
        // SignerInfo issuerAndSerialNumber 序號（挑對應憑證）
        let mut signer_serial: Option<String> = None;
        if let Some(signer_infos) = sd.children.last() {
            if let Some(si) = signer_infos.children.first() {
                if let Some(ias) = si.children.get(1) {
                    if let Some(serial_node) = ias.children.last() {
                        signer_serial =
                            Some(normalize_serial_hex(&serial_node.hex_content()));
                    }
                }
            }
        }
        let certs_node = sd
            .children
            .iter()
            .find(|n| n.class == 2 && n.tag == 0 && !n.children.is_empty());
        if let Some(certs_node) = certs_node {
            let mut chosen: Option<&der::DerNode> = None;
            for cert_node in &certs_node.children {
                if let Some(serial) = cert_serial_hex(cert_node) {
                    if signer_serial.as_deref() == Some(normalize_serial_hex(&serial).as_str()) {
                        chosen = Some(cert_node);
                        break;
                    }
                }
                if chosen.is_none() {
                    chosen = Some(cert_node);
                }
            }
            if let Some(cert_node) = chosen {
                if let Some((cert_json, cn)) = cert_info(cert_node) {
                    cert = Some(cert_json);
                    cert_common_name = cn;
                }
            }
        }
    }
    Ok(Pkcs7Info { message_digest_hex, signing_time, cert, cert_common_name })
}

/// Certificate SEQ { tbs SEQ { [0] version?, serial, signature, issuer, validity, subject, ... }, ... }
fn cert_tbs(cert: &der::DerNode) -> Option<&der::DerNode> {
    cert.children.first()
}

fn cert_serial_hex(cert: &der::DerNode) -> Option<String> {
    let tbs = cert_tbs(cert)?;
    let mut idx = 0;
    if tbs.children.first().map(|n| n.class == 2 && n.tag == 0).unwrap_or(false) {
        idx = 1;
    }
    tbs.children.get(idx).map(|n| n.hex_content())
}

fn cert_info(cert: &der::DerNode) -> Option<(Value, Option<String>)> {
    let tbs = cert_tbs(cert)?;
    let mut idx = 0;
    if tbs.children.first().map(|n| n.class == 2 && n.tag == 0).unwrap_or(false) {
        idx = 1;
    }
    let serial = tbs.children.get(idx).map(|n| n.hex_content());
    let issuer = tbs.children.get(idx + 2);
    let validity = tbs.children.get(idx + 3);
    let subject = tbs.children.get(idx + 4);
    let valid_from = validity
        .and_then(|v| v.children.first())
        .and_then(der::parse_asn1_time);
    let valid_to = validity
        .and_then(|v| v.children.get(1))
        .and_then(der::parse_asn1_time);
    let cn = subject.and_then(der::dn_common_name);
    Some((
        json!({
            "subject": subject.and_then(der::format_dn),
            "issuer": issuer.and_then(der::format_dn),
            "validFrom": valid_from,
            "validTo": valid_to,
            "serial": serial,
        }),
        cn,
    ))
}

/* ---------- 簽章驗證 ---------- */

fn find_byte_ranges(bytes: &[u8]) -> Vec<(usize, [usize; 4])> {
    let mut out = Vec::new();
    let mut from = 0usize;
    while let Some(idx) = find_subslice(bytes, b"/ByteRange", from) {
        let rest = &bytes[idx + "/ByteRange".len()..];
        let text = String::from_utf8_lossy(rest).into_owned();
        let trimmed = text.trim_start();
        if trimmed.starts_with('[') {
            if let Some(end) = trimmed.find(']') {
                let nums: Vec<usize> = trimmed[1..end]
                    .split_whitespace()
                    .filter_map(|p| p.parse().ok())
                    .collect();
                if nums.len() == 4 {
                    out.push((idx, [nums[0], nums[1], nums[2], nums[3]]));
                }
            }
        }
        from = idx + 1;
    }
    out
}

pub fn verify_signatures(bytes: &[u8]) -> Value {
    if !bytes.starts_with(b"%PDF-") {
        return json!({
            "error": "檔案損壞或不是 PDF，無法驗證簽章。",
            "signatures": []
        });
    }
    let mut results = Vec::new();
    for (m_index, byte_range) in find_byte_ranges(bytes) {
        let [a, b, c, d] = byte_range;
        let dict_start = bytes[..m_index]
            .windows(3)
            .rposition(|w| w == b"obj")
            .unwrap_or_else(|| m_index.saturating_sub(4000))
            .max(m_index.saturating_sub(4000));
        let after_contents = if c > 0 && c <= bytes.len() { c } else { m_index + 10 };
        let mut dict_end = find_subslice(bytes, b"endobj", after_contents.min(bytes.len()))
            .unwrap_or_else(|| (after_contents + 8000).min(bytes.len()));
        if dict_end > after_contents + 8000 {
            dict_end = (after_contents + 8000).min(bytes.len());
        }
        let mut dict_bytes: Vec<u8> = Vec::new();
        dict_bytes.extend_from_slice(&bytes[dict_start..m_index]);
        dict_bytes.push(b'\n');
        dict_bytes.extend_from_slice(&bytes[after_contents.min(bytes.len())..dict_end]);

        let mut field_name = pdf_dict_string(&dict_bytes, "T");
        if field_name.is_none() {
            let before = &bytes[..m_index];
            let sig_obj = before.windows(3).rposition(|w| w == b"obj").and_then(|obj_pos| {
                let head = String::from_utf8_lossy(&before[..obj_pos]).into_owned();
                let nums: Vec<&str> = head.split_whitespace().collect();
                if nums.len() >= 2 {
                    nums[nums.len() - 2].parse::<usize>().ok()
                } else {
                    None
                }
            });
            if let Some(sig_obj) = sig_obj {
                let needle = format!("/V {} ", sig_obj);
                let mut from = 0usize;
                while field_name.is_none() {
                    match find_subslice(bytes, needle.as_bytes(), from) {
                        Some(v_idx) => {
                            let win_start = v_idx.saturating_sub(1500);
                            let win_end = (v_idx + 1500).min(bytes.len());
                            field_name = pdf_dict_string(&bytes[win_start..win_end], "T");
                            from = v_idx + 1;
                        }
                        None => break,
                    }
                }
            }
        }

        let mut entry = json!({
            "fieldName": field_name,
            "signerName": pdf_dict_string(&dict_bytes, "Name"),
            "reason": pdf_dict_string(&dict_bytes, "Reason"),
            "location": pdf_dict_string(&dict_bytes, "Location"),
            "signingTime": pdf_dict_string(&dict_bytes, "M")
                .and_then(|s| parse_pdf_date(&s)),
            "byteRange": byte_range,
            "digestMatches": false,
            "messageDigestMatches": Value::Null,
            "cert": Value::Null,
            "modifiedAfterSigning": false,
            "verdict": "unknown",
            "detail": "",
        });

        let ranges_valid = b > 0
            && c > a + b
            && d > 0
            && a + b <= bytes.len()
            && c + d <= bytes.len();
        if !ranges_valid {
            entry["detail"] =
                json!("ByteRange 無效或超出檔案範圍（可能是尚未簽署的預留欄位），無法驗證。");
            entry["modifiedAfterSigning"] = json!(true);
            results.push(entry);
            continue;
        }

        let gap = &bytes[a + b..c];
        let mut contents_hex: String = gap
            .iter()
            .filter(|ch| ch.is_ascii_hexdigit())
            .map(|ch| *ch as char)
            .collect();
        if contents_hex.len() < 32 {
            let win_start = m_index.saturating_sub(2000);
            let win_end = (c + 2000).min(bytes.len());
            if let Some(pos) = find_subslice(&bytes[win_start..win_end], b"/Contents", 0) {
                let after = &bytes[win_start + pos + "/Contents".len()..win_end];
                if let Some(lt) = find_subslice(after, b"<", 0) {
                    if let Some(gt) = find_subslice(after, b">", lt) {
                        contents_hex = after[lt + 1..gt]
                            .iter()
                            .filter(|ch| ch.is_ascii_hexdigit())
                            .map(|ch| *ch as char)
                            .collect();
                    }
                }
            }
        }
        if contents_hex.is_empty() || contents_hex.len() % 2 != 0 {
            entry["detail"] = json!("找不到簽章 /Contents 內容，無法驗證。");
            results.push(entry);
            continue;
        }

        let mut hasher = Sha256::new();
        hasher.update(&bytes[a..a + b]);
        hasher.update(&bytes[c..c + d]);
        let computed: String =
            hasher.finalize().iter().map(|x| format!("{:02x}", x)).collect();
        let has_trailing = bytes[c + d..].iter().any(|x| !x.is_ascii_whitespace());

        let pkcs7_bytes = match hex_decode(&contents_hex) {
            Ok(v) => v,
            Err(_) => {
                entry["detail"] = json!("簽章 /Contents 不是有效的十六進位內容，無法驗證。");
                results.push(entry);
                continue;
            }
        };
        let pkcs7 = match parse_pkcs7(&pkcs7_bytes) {
            Ok(p) => p,
            Err(e) => {
                entry["detail"] =
                    json!(format!("PKCS#7 簽章內容無法解析（{}），無法驗證。", e));
                entry["modifiedAfterSigning"] = json!(has_trailing);
                results.push(entry);
                continue;
            }
        };
        if let Some(cert) = pkcs7.cert {
            entry["cert"] = cert;
        }
        if entry["signerName"].is_null() {
            if let Some(cn) = pkcs7.cert_common_name {
                entry["signerName"] = json!(cn);
            }
        }
        if entry["signingTime"].is_null() {
            if let Some(st) = pkcs7.signing_time {
                entry["signingTime"] = json!(st);
            }
        }
        match pkcs7.message_digest_hex {
            None => {
                entry["modifiedAfterSigning"] = json!(has_trailing);
                entry["detail"] = json!("簽章中找不到 messageDigest 認證屬性，無法比對摘要。");
            }
            Some(md) => {
                let matches = computed.eq_ignore_ascii_case(&md);
                entry["digestMatches"] = json!(matches);
                entry["messageDigestMatches"] = json!(matches);
                entry["modifiedAfterSigning"] = json!(has_trailing || !matches);
                if !matches {
                    entry["verdict"] = json!("tampered");
                    entry["detail"] =
                        json!("文件摘要與簽章內的 messageDigest 不符，簽署涵蓋的內容已被竄改。");
                } else if has_trailing {
                    entry["verdict"] = json!("valid");
                    entry["detail"] = json!("摘要相符，簽署涵蓋範圍未被竄改；但簽署後檔案尾端有附加內容（可能是增量更新或後續簽章），請留意附加內容。");
                } else {
                    entry["verdict"] = json!("valid");
                    entry["detail"] =
                        json!("摘要相符，文件在簽署後未被竄改。（未驗證憑證鏈信任與撤銷狀態。）");
                }
            }
        }
        results.push(entry);
    }
    // 回傳型別與 JS 版統一：{ error, signatures }，正常時 error=null
    json!({ "error": null, "signatures": results })
}

/* ---------- RFC 3161 TSA ---------- */

pub fn build_timestamp_request(hash_hex: &str, nonce: Option<&[u8]>) -> Result<Vec<u8>, String> {
    let hex = hash_hex.trim().trim_start_matches("0x").replace(char::is_whitespace, "");
    if hex.len() != 64 || !hex.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("hashHex 必須是 64 個十六進位字元的 SHA-256 摘要".into());
    }
    let digest = hex_decode(&hex.to_lowercase())?;
    let algorithm = der::encode_tlv(
        0x30,
        &[der::encode_oid(OID_SHA256), der::encode_tlv(0x05, &[])].concat(),
    );
    let message_imprint =
        der::encode_tlv(0x30, &[algorithm, der::encode_tlv(0x04, &digest)].concat());
    let mut children = vec![
        der::encode_tlv(0x02, &[1]),
        message_imprint,
    ];
    if let Some(nonce_bytes) = nonce {
        let mut n = nonce_bytes.to_vec();
        if n.is_empty() {
            n = vec![0];
        }
        if n[0] & 0x80 != 0 {
            n.insert(0, 0);
        }
        children.push(der::encode_tlv(0x02, &n));
    }
    children.push(der::encode_tlv(0x01, &[0xff])); // certReq TRUE
    Ok(der::encode_tlv(0x30, &children.concat()))
}

const PKI_STATUS_TEXT: [&str; 6] = [
    "已核發（granted）",
    "已核發但有修改（grantedWithMods）",
    "已拒絕（rejection）",
    "等待中（waiting）",
    "撤銷警告（revocationWarning）",
    "撤銷通知（revocationNotification）",
];

fn extract_gen_time(token: &der::DerNode) -> Option<String> {
    // ContentInfo -> [0] -> SignedData -> encapContentInfo(第3) -> [0] -> OCTET STRING -> TSTInfo
    let signed_data = token.children.get(1)?.children.first()?;
    let encap = signed_data.children.get(2)?;
    let e_content = encap.children.get(1)?;
    let octet = e_content.children.first()?;
    let tst_info = der::parse(&octet.content).ok()?;
    let gen_time = tst_info.children.get(4)?;
    der::parse_asn1_time(gen_time)
}

pub fn parse_timestamp_response(bytes: &[u8]) -> Result<Value, String> {
    let root = der::parse(bytes).map_err(|e| format!("TimeStampResp 解析失敗：{}", e))?;
    let status_node = root
        .children
        .first()
        .and_then(|n| n.children.first())
        .ok_or("TimeStampResp 格式不正確")?;
    let status = status_node.int_value().unwrap_or(-1);
    let granted = status == 0 || status == 1;
    let token_present = root.children.len() >= 2;
    let (token_base64, gen_time) = if token_present {
        let token = &root.children[1];
        // token 原始位元組：外層 SEQ 內容中第二個元素
        let first_len = root.children[0].total_len;
        let token_start = root.header_len + first_len;
        let token_bytes = &bytes[token_start..token_start + token.total_len];
        (
            Some(crate::util::base64_encode(token_bytes)),
            extract_gen_time(token),
        )
    } else {
        (None, None)
    };
    Ok(json!({
        "status": status,
        "statusText": PKI_STATUS_TEXT.get(status as usize).copied()
            .map(|s| s.to_string())
            .unwrap_or_else(|| format!("未知狀態（{}）", status)),
        "granted": granted,
        "tokenPresent": token_present,
        "genTime": gen_time,
        "tokenBase64": if granted { token_base64 } else { None },
    }))
}

/// 向 TSA 發送 RFC 3161 請求（只在使用者明確操作時呼叫）。
pub fn request_timestamp(url: &str, hash_hex: &str) -> Result<Value, String> {
    if !url.starts_with("http://") && !url.starts_with("https://") {
        return Err("TSA 網址必須是 http 或 https".into());
    }
    // 隨機 nonce：以系統時間奈秒 + 程序 id 混合（不需密碼學強度）
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let nonce = (nanos ^ ((std::process::id() as u128) << 64)).to_be_bytes();
    let body = build_timestamp_request(hash_hex, Some(&nonce[8..]))?;
    let agent = ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(15))
        .build();
    let response = agent
        .post(url)
        .set("Content-Type", "application/timestamp-query")
        .set("Accept", "application/timestamp-reply")
        .send_bytes(&body)
        .map_err(|e| match e {
            ureq::Error::Status(code, _) => format!("TSA 回應 HTTP {}", code),
            ureq::Error::Transport(t) => format!("TSA 連線失敗：{}", t),
        })?;
    let mut resp_bytes = Vec::new();
    use std::io::Read;
    response
        .into_reader()
        .take(4 * 1024 * 1024)
        .read_to_end(&mut resp_bytes)
        .map_err(|e| format!("讀取 TSA 回應失敗：{}", e))?;
    parse_timestamp_response(&resp_bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;

    #[test]
    fn verify_no_signature_and_bad_pdf() {
        let bad = verify_signatures(b"not pdf");
        assert!(bad["error"].as_str().is_some());
        assert_eq!(bad["signatures"].as_array().unwrap().len(), 0);
        let v = verify_signatures(b"%PDF-1.7\n%%EOF");
        assert!(v["error"].is_null());
        assert_eq!(v["signatures"].as_array().unwrap().len(), 0);
    }

    #[test]
    fn verify_signed_fixture() {
        // fixture 由前端簽章實作（forge PKCS#7）產生，見 scripts/gen-test-fixtures.js；
        // 版控內為 .b64 文字形式（#20），cargo test 直接解碼，不需先物化。
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../test/fixtures/signed-sample.pdf.b64");
        let b64 = std::fs::read_to_string(path).expect("signed-sample.pdf.b64 fixture 應存在");
        let bytes = crate::util::base64_decode(&b64).expect("signed-sample.pdf.b64 應可解碼");
        let v = verify_signatures(&bytes);
        assert!(v["error"].is_null());
        let sigs = v["signatures"].as_array().expect("signatures 應為陣列");
        assert_eq!(sigs.len(), 1, "{}", v);
        assert_eq!(sigs[0]["verdict"], "valid", "{}", v);
        assert_eq!(sigs[0]["digestMatches"], true);
        assert_eq!(sigs[0]["fieldName"], "Signature1");
        assert!(sigs[0]["cert"]["subject"].as_str().unwrap().contains("CN="));
        // 竄改內容後應判定 tampered
        let mut tampered = bytes.clone();
        let pos = tampered.windows(7).position(|w| w == b"%PDF-1.").unwrap();
        tampered[pos + 5] = b'9';
        let v2 = verify_signatures(&tampered);
        assert_eq!(v2["signatures"][0]["verdict"], "tampered", "{}", v2);
    }

    #[test]
    fn tsa_request_build_and_parse() {
        let req = build_timestamp_request(&"ab".repeat(32), Some(&[1, 2, 3])).unwrap();
        let root = der::parse(&req).unwrap();
        assert_eq!(root.children[0].int_value(), Some(1));
        assert!(build_timestamp_request("xyz", None).is_err());
        // 組一個 granted 回應：SEQ { SEQ { INTEGER 0 }, token SEQ { OID } }
        let token = der::encode_tlv(0x30, &der::encode_oid("1.2.840.113549.1.7.2"));
        let status = der::encode_tlv(0x30, &der::encode_tlv(0x02, &[0]));
        let resp = der::encode_tlv(0x30, &[status, token].concat());
        let parsed = parse_timestamp_response(&resp).unwrap();
        assert_eq!(parsed["granted"], true);
        assert_eq!(parsed["status"], 0);
        assert!(parsed["tokenBase64"].as_str().is_some());
    }

    #[test]
    fn tsa_http_roundtrip_mock() {
        let token = der::encode_tlv(0x30, &der::encode_oid("1.2.840.113549.1.7.2"));
        let status = der::encode_tlv(0x30, &der::encode_tlv(0x02, &[0]));
        let resp_body = der::encode_tlv(0x30, &[status, token].concat());
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let handle = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut buf = [0u8; 65536];
            let mut req = Vec::new();
            loop {
                let n = stream.read(&mut buf).unwrap();
                if n == 0 {
                    break;
                }
                req.extend_from_slice(&buf[..n]);
                let text = String::from_utf8_lossy(&req).into_owned();
                if let Some(pos) = text.find("\r\n\r\n") {
                    let want: usize = text[..pos]
                        .to_lowercase()
                        .lines()
                        .find_map(|l| l.strip_prefix("content-length:"))
                        .and_then(|v| v.trim().parse().ok())
                        .unwrap_or(0);
                    if req.len() - (pos + 4) >= want {
                        break;
                    }
                }
            }
            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/timestamp-reply\r\nContent-Length: {}\r\n\r\n",
                resp_body.len()
            );
            let _ = stream.write_all(resp.as_bytes());
            let _ = stream.write_all(&resp_body);
            String::from_utf8_lossy(&req).into_owned()
        });
        let r = request_timestamp(
            &format!("http://127.0.0.1:{}/tsr", port),
            &"cd".repeat(32),
        )
        .unwrap();
        assert_eq!(r["granted"], true);
        let req_text = handle.join().unwrap();
        assert!(req_text.to_lowercase().contains("application/timestamp-query"));
    }
}
