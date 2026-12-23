//! 最小 DER 解析/編碼（簽章驗證、TSA 用），不新增 crate 相依。

#[derive(Clone, Debug)]
pub struct DerNode {
    pub class: u8,       // 0 universal, 1 application, 2 context, 3 private
    pub constructed: bool,
    pub tag: u32,
    pub header_len: usize,
    pub content: Vec<u8>,
    pub children: Vec<DerNode>,
    /// 在原始緩衝中的起始位置（擷取原始位元組用）
    pub offset: usize,
    /// 元素總長（header + content）
    pub total_len: usize,
}

impl DerNode {
    pub fn is_universal(&self, tag: u32) -> bool {
        self.class == 0 && self.tag == tag
    }
    pub fn oid_string(&self) -> Option<String> {
        if !self.is_universal(6) || self.content.is_empty() {
            return None;
        }
        let first = self.content[0] as u32;
        let mut parts = vec![first / 40, first % 40];
        let mut acc: u64 = 0;
        for b in &self.content[1..] {
            acc = (acc << 7) | (*b as u64 & 0x7f);
            if b & 0x80 == 0 {
                parts.push(acc as u32);
                acc = 0;
            }
        }
        Some(parts.iter().map(|p| p.to_string()).collect::<Vec<_>>().join("."))
    }
    pub fn int_value(&self) -> Option<i64> {
        if self.content.is_empty() || self.content.len() > 8 {
            return None;
        }
        let mut v: i64 = if self.content[0] & 0x80 != 0 { -1 } else { 0 };
        for b in &self.content {
            v = (v << 8) | *b as i64;
        }
        Some(v)
    }
    pub fn hex_content(&self) -> String {
        self.content.iter().map(|b| format!("{:02x}", b)).collect()
    }
}

/// 解析一個 DER 元素（buf 需恰好或至少包含該元素；多餘尾端忽略）。
pub fn parse(buf: &[u8]) -> Result<DerNode, String> {
    parse_at(buf, 0).map(|(node, _)| node)
}

pub fn parse_at(buf: &[u8], offset: usize) -> Result<(DerNode, usize), String> {
    if offset >= buf.len() {
        return Err("DER 資料不足".into());
    }
    let mut p = offset;
    let first = buf[p];
    p += 1;
    let class = first >> 6;
    let constructed = first & 0x20 != 0;
    let mut tag = (first & 0x1f) as u32;
    if tag == 0x1f {
        tag = 0;
        loop {
            if p >= buf.len() {
                return Err("DER tag 不完整".into());
            }
            let b = buf[p];
            p += 1;
            tag = (tag << 7) | (b as u32 & 0x7f);
            if b & 0x80 == 0 {
                break;
            }
        }
    }
    if p >= buf.len() {
        return Err("DER 長度缺失".into());
    }
    let len_byte = buf[p];
    p += 1;
    let content_len: usize = if len_byte & 0x80 == 0 {
        len_byte as usize
    } else {
        let n = (len_byte & 0x7f) as usize;
        if n == 0 || n > 4 || p + n > buf.len() {
            return Err("DER 長度不合法（不定長度不是 DER）".into());
        }
        let mut v = 0usize;
        for i in 0..n {
            v = (v << 8) | buf[p + i] as usize;
        }
        p += n;
        v
    };
    let header_len = p - offset;
    if p + content_len > buf.len() {
        return Err("DER 內容超出緩衝範圍".into());
    }
    let content = buf[p..p + content_len].to_vec();
    let mut children = Vec::new();
    if constructed {
        let mut q = 0usize;
        while q < content.len() {
            match parse_at(&content, q) {
                Ok((child, used)) => {
                    children.push(child);
                    q += used;
                }
                Err(_) => {
                    children.clear();
                    break;
                }
            }
        }
    }
    let total_len = header_len + content_len;
    Ok((
        DerNode { class, constructed, tag, header_len, content, children, offset, total_len },
        total_len,
    ))
}

/// 遞迴尋找認證屬性 SEQ { OID, SET OF value } 的第一個 value。
pub fn find_attribute_value<'a>(node: &'a DerNode, oid: &str) -> Option<&'a DerNode> {
    if node.children.len() >= 2 {
        if let Some(found_oid) = node.children[0].oid_string() {
            if found_oid == oid
                && node.children[1].is_universal(17)
                && !node.children[1].children.is_empty()
            {
                return Some(&node.children[1].children[0]);
            }
        }
    }
    for child in &node.children {
        if let Some(v) = find_attribute_value(child, oid) {
            return Some(v);
        }
    }
    None
}

/* ---------- 時間 ---------- */

/// ASN.1 UTCTime(tag 23) / GeneralizedTime(tag 24) -> ISO 8601 UTC。
pub fn parse_asn1_time(node: &DerNode) -> Option<String> {
    let s = String::from_utf8_lossy(&node.content).trim().to_string();
    parse_asn1_time_str(&s, node.tag == 23)
}

pub fn parse_asn1_time_str(s: &str, is_utc: bool) -> Option<String> {
    let bytes = s.as_bytes();
    let mut i = 0usize;
    let read_num = |bytes: &[u8], i: &mut usize, n: usize| -> Option<u32> {
        if *i + n > bytes.len() {
            return None;
        }
        let part = std::str::from_utf8(&bytes[*i..*i + n]).ok()?;
        if !part.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        *i += n;
        part.parse().ok()
    };
    let year_raw = if is_utc { read_num(bytes, &mut i, 2)? } else { read_num(bytes, &mut i, 4)? };
    let year = if is_utc {
        if year_raw < 50 { 2000 + year_raw } else { 1900 + year_raw }
    } else {
        year_raw
    };
    let month = read_num(bytes, &mut i, 2)?;
    let day = read_num(bytes, &mut i, 2)?;
    let hour = read_num(bytes, &mut i, 2)?;
    let min = read_num(bytes, &mut i, 2)?;
    let sec = if i + 1 < bytes.len() && bytes[i].is_ascii_digit() {
        read_num(bytes, &mut i, 2)?
    } else {
        0
    };
    // 小數秒略過
    if i < bytes.len() && (bytes[i] == b'.' || bytes[i] == b',') {
        i += 1;
        while i < bytes.len() && bytes[i].is_ascii_digit() {
            i += 1;
        }
    }
    let mut offset_min: i64 = 0;
    if i < bytes.len() && (bytes[i] == b'+' || bytes[i] == b'-') {
        let sign = if bytes[i] == b'-' { -1 } else { 1 };
        i += 1;
        let oh = read_num(bytes, &mut i, 2)? as i64;
        let om = read_num(bytes, &mut i, 2)? as i64;
        offset_min = sign * (oh * 60 + om);
    }
    let epoch = civil_to_epoch(year as i64, month, day, hour, min, sec) - offset_min * 60;
    Some(epoch_to_iso(epoch))
}

pub fn civil_to_epoch(y: i64, mo: u32, d: u32, h: u32, mi: u32, s: u32) -> i64 {
    // days from civil (Howard Hinnant 演算法）
    let yy = if mo <= 2 { y - 1 } else { y };
    let era = if yy >= 0 { yy } else { yy - 399 } / 400;
    let yoe = yy - era * 400;
    let mp = ((mo + 9) % 12) as i64;
    let doy = (153 * mp + 2) / 5 + d as i64 - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146097 + doe - 719468;
    days * 86400 + h as i64 * 3600 + mi as i64 * 60 + s as i64
}

pub fn epoch_to_iso(epoch: i64) -> String {
    let days = epoch.div_euclid(86400);
    let secs = epoch.rem_euclid(86400);
    let (h, mi, s) = (secs / 3600, (secs % 3600) / 60, secs % 60);
    // civil from days
    let z = days + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let mo = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if mo <= 2 { y + 1 } else { y };
    format!(
        "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}.000Z",
        year, mo, d, h, mi, s
    )
}

/* ---------- DN ---------- */

fn oid_short_name(oid: &str) -> &str {
    match oid {
        "2.5.4.3" => "CN",
        "2.5.4.4" => "SN",
        "2.5.4.5" => "serialNumber",
        "2.5.4.6" => "C",
        "2.5.4.7" => "L",
        "2.5.4.8" => "ST",
        "2.5.4.9" => "street",
        "2.5.4.10" => "O",
        "2.5.4.11" => "OU",
        "2.5.4.12" => "title",
        "2.5.4.17" => "postalCode",
        "2.5.4.42" => "GN",
        "1.2.840.113549.1.9.1" => "emailAddress",
        "0.9.2342.19200300.100.1.25" => "DC",
        "0.9.2342.19200300.100.1.1" => "UID",
        _ => oid,
    }
}

pub fn der_string_value(node: &DerNode) -> String {
    match node.tag {
        30 => {
            // BMPString UTF-16BE
            let mut out = String::new();
            let mut i = 0;
            while i + 1 < node.content.len() {
                let cp = ((node.content[i] as u32) << 8) | node.content[i + 1] as u32;
                if let Some(c) = char::from_u32(cp) {
                    out.push(c);
                }
                i += 2;
            }
            out
        }
        28 => {
            // UniversalString UTF-32BE
            let mut out = String::new();
            let mut i = 0;
            while i + 3 < node.content.len() {
                let cp = ((node.content[i] as u32) << 24)
                    | ((node.content[i + 1] as u32) << 16)
                    | ((node.content[i + 2] as u32) << 8)
                    | node.content[i + 3] as u32;
                if let Some(c) = char::from_u32(cp) {
                    out.push(c);
                }
                i += 4;
            }
            out
        }
        _ => String::from_utf8_lossy(&node.content).into_owned(),
    }
}

/// Name ::= SEQUENCE OF RDN(SET OF SEQ { OID, value }) -> "CN=..., O=..."
pub fn format_dn(name: &DerNode) -> Option<String> {
    let mut parts = Vec::new();
    for rdn in &name.children {
        for atv in &rdn.children {
            if atv.children.len() >= 2 {
                if let Some(oid) = atv.children[0].oid_string() {
                    parts.push(format!(
                        "{}={}",
                        oid_short_name(&oid),
                        der_string_value(&atv.children[1])
                    ));
                }
            }
        }
    }
    if parts.is_empty() { None } else { Some(parts.join(", ")) }
}

pub fn dn_common_name(name: &DerNode) -> Option<String> {
    for rdn in &name.children {
        for atv in &rdn.children {
            if atv.children.len() >= 2
                && atv.children[0].oid_string().as_deref() == Some("2.5.4.3")
            {
                return Some(der_string_value(&atv.children[1]));
            }
        }
    }
    None
}

/* ---------- 編碼（TSA 請求） ---------- */

pub fn encode_len(len: usize) -> Vec<u8> {
    if len < 128 {
        vec![len as u8]
    } else {
        let mut bytes = Vec::new();
        let mut v = len;
        while v > 0 {
            bytes.push((v & 0xff) as u8);
            v >>= 8;
        }
        bytes.reverse();
        let mut out = vec![0x80 | bytes.len() as u8];
        out.extend(bytes);
        out
    }
}

pub fn encode_tlv(tag: u8, content: &[u8]) -> Vec<u8> {
    let mut out = vec![tag];
    out.extend(encode_len(content.len()));
    out.extend_from_slice(content);
    out
}

pub fn encode_oid(oid: &str) -> Vec<u8> {
    let parts: Vec<u32> = oid.split('.').filter_map(|p| p.parse().ok()).collect();
    if parts.len() < 2 {
        return encode_tlv(0x06, &[0]);
    }
    let mut content = vec![(parts[0] * 40 + parts[1]) as u8];
    for part in &parts[2..] {
        let mut v = *part;
        let mut stack = vec![(v & 0x7f) as u8];
        v >>= 7;
        while v > 0 {
            stack.push(((v & 0x7f) as u8) | 0x80);
            v >>= 7;
        }
        stack.reverse();
        content.extend(stack);
    }
    encode_tlv(0x06, &content)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn oid_roundtrip() {
        let der = encode_oid("2.16.840.1.101.3.4.2.1");
        let node = parse(&der).unwrap();
        assert_eq!(node.oid_string().unwrap(), "2.16.840.1.101.3.4.2.1");
    }

    #[test]
    fn time_parse() {
        assert_eq!(
            parse_asn1_time_str("261223000000Z", true).unwrap(),
            "2026-12-23T00:00:00.000Z"
        );
        assert_eq!(
            parse_asn1_time_str("20261223080000+0800", false).unwrap(),
            "2026-12-23T00:00:00.000Z"
        );
        assert_eq!(epoch_to_iso(0), "1970-01-01T00:00:00.000Z");
    }

    #[test]
    fn parse_sequence() {
        // SEQ { INTEGER 5, UTF8String "hi" }
        let der = [0x30, 0x07, 0x02, 0x01, 0x05, 0x0c, 0x02, b'h', b'i'];
        let node = parse(&der).unwrap();
        assert_eq!(node.children.len(), 2);
        assert_eq!(node.children[0].int_value(), Some(5));
        assert_eq!(der_string_value(&node.children[1]), "hi");
    }
}
