//! 原 rust-core sidecar 功能併入 Tauri 後端（v10）：條碼編碼、向量形狀
//! 解析/改寫、內容串流運算子計數。協定不變（JSON 一行一請求），
//! Tauri command `rust_engine` 直接呼叫 handle()，不再需要 sidecar exe。
//!   {"op":"ping"} / {"op":"encodeBarcode",...} /
//!   {"op":"parseVectorShapes",...} / {"op":"rewriteVectorShapes",...} /
//!   {"op":"countOperators",...}
//! 無外部 crate 依賴（手寫最小 JSON 擷取），與原 sidecar 相同。

use std::collections::BTreeMap;
use std::io::{BufRead, Write};

// ISO/IEC 15417 Code 128 symbol patterns (values 0..=106), same standard
// table as ../src/barcode.js CODE128_BARS. Each entry is the 11-module
// bar/space pattern as a decimal-looking bit string; 106 (Stop) is
// 13 modules including the final 2-module bar.
const CODE128_BARS: [u64; 107] = [
    11011001100, 11001101100, 11001100110, 10010011000, 10010001100,
    10001001100, 10011001000, 10011000100, 10001100100, 11001001000,
    11001000100, 11000100100, 10110011100, 10011011100, 10011001110,
    10111001100, 10011101100, 10011100110, 11001110010, 11001011100,
    11001001110, 11011100100, 11001110100, 11101101110, 11101001100,
    11100101100, 11100100110, 11101100100, 11100110100, 11100110010,
    11011011000, 11011000110, 11000110110, 10100011000, 10001011000,
    10001000110, 10110001000, 10001101000, 10001100010, 11010001000,
    11000101000, 11000100010, 10110111000, 10110001110, 10001101110,
    10111011000, 10111000110, 10001110110, 11101110110, 11010001110,
    11000101110, 11011101000, 11011100010, 11011101110, 11101011000,
    11101000110, 11100010110, 11101101000, 11101100010, 11100011010,
    11101111010, 11001000010, 11110001010, 10100110000, 10100001100,
    10010110000, 10010000110, 10000101100, 10000100110, 10110010000,
    10110000100, 10011010000, 10011000010, 10000110100, 10000110010,
    11000010010, 11001010000, 11110111010, 11000010100, 10001111010,
    10100111100, 10010111100, 10010011110, 10111100100, 10011110100,
    10011110010, 11110100100, 11110010100, 11110010010, 11011011110,
    11011110110, 11110110110, 10101111000, 10100011110, 10001011110,
    10111101000, 10111100010, 11110101000, 11110100010, 10111011110,
    10111101110, 11101011110, 11110101110, 11010000100, 11010010000,
    11010011100, 11000111010,
];

/// Code 128 subset B. Returns (modules, codes incl. start/check/stop, checksum).
fn code128_modules(text: &str) -> Result<(Vec<u8>, Vec<u32>, u32), String> {
    let mut codes: Vec<u32> = vec![104]; // Start B
    for ch in text.chars() {
        let c = ch as u32;
        if !(32..=126).contains(&c) {
            return Err("Code128 only supports printable ASCII".to_string());
        }
        codes.push(c - 32);
    }
    let mut sum = codes[0];
    for (j, code) in codes.iter().enumerate().skip(1) {
        sum += code * j as u32;
    }
    let checksum = sum % 103;
    codes.push(checksum);
    codes.push(106); // Stop

    let mut modules = Vec::new();
    for &code in &codes {
        let pat = CODE128_BARS[code as usize].to_string();
        // Patterns are stored without leading zeros being an issue: every
        // 11-module pattern starts with '1', so the decimal string is exact.
        for b in pat.bytes() {
            modules.push(b - b'0');
        }
        if code == 106 {
            modules.extend_from_slice(&[1, 1]); // final bar, as in barcode.js
        }
    }
    Ok((modules, codes, checksum))
}

const EAN_L: [&str; 10] = [
    "0001101", "0011001", "0010011", "0111101", "0100011",
    "0110001", "0101111", "0111011", "0110111", "0001011",
];
const EAN_G: [&str; 10] = [
    "0100111", "0110011", "0011011", "0100001", "0011101",
    "0111001", "0000101", "0010001", "0001001", "0010111",
];
const EAN_R: [&str; 10] = [
    "1110010", "1100110", "1101100", "1000010", "1011100",
    "1001110", "1010000", "1000100", "1001000", "1110100",
];
const EAN_STRUCT: [&str; 10] = [
    "LLLLLL", "LLGLGG", "LLGGLG", "LLGGGL", "LGLLGG",
    "LGGLLG", "LGGGLL", "LGLGLG", "LGLGGL", "LGGLGL",
];

/// EAN-13, same semantics as barcode.js (12 digits -> append check digit).
fn ean13_modules(text: &str) -> Result<(Vec<u8>, String), String> {
    let mut digits: String = text.chars().filter(|c| c.is_ascii_digit()).collect();
    if digits.len() == 12 {
        let sum: u32 = digits
            .bytes()
            .enumerate()
            .map(|(i, b)| (b - b'0') as u32 * if i % 2 == 1 { 3 } else { 1 })
            .sum();
        digits.push(char::from_digit((10 - (sum % 10)) % 10, 10).unwrap());
    }
    if digits.len() != 13 {
        return Err("EAN-13 needs 12 or 13 digits".to_string());
    }
    let d: Vec<usize> = digits.bytes().map(|b| (b - b'0') as usize).collect();
    let struct_pat = EAN_STRUCT[d[0]].as_bytes();
    let mut bits = String::from("101");
    for a in 1..=6 {
        bits += if struct_pat[a - 1] == b'L' { EAN_L[d[a]] } else { EAN_G[d[a]] };
    }
    bits += "01010";
    for b in 7..=12 {
        bits += EAN_R[d[b]];
    }
    bits += "101";
    Ok((bits.bytes().map(|b| b - b'0').collect(), digits))
}

/// Count PDF content-stream operators. Skips literal strings (...),
/// hex strings <...>, comments %, names /..., numbers and arrays'
/// brackets; remaining bare words (incl. ' and ") are operators.
/// Input is the latin1-decoded stream as a String (chars 0..=255).
fn count_operators(content: &str) -> BTreeMap<String, u64> {
    let bytes: Vec<u8> = content.chars().map(|c| (c as u32).min(255) as u8).collect();
    let mut counts: BTreeMap<String, u64> = BTreeMap::new();
    let mut i = 0;
    let is_delim = |b: u8| matches!(b, b'(' | b')' | b'<' | b'>' | b'[' | b']' | b'{' | b'}' | b'/' | b'%');
    let is_ws = |b: u8| matches!(b, 0 | 9 | 10 | 12 | 13 | 32);
    while i < bytes.len() {
        let b = bytes[i];
        if is_ws(b) {
            i += 1;
        } else if b == b'%' {
            while i < bytes.len() && bytes[i] != b'\n' && bytes[i] != b'\r' {
                i += 1;
            }
        } else if b == b'(' {
            // literal string, honour \-escapes and nested parens
            let mut depth = 1;
            i += 1;
            while i < bytes.len() && depth > 0 {
                match bytes[i] {
                    b'\\' => i += 1, // skip escaped char below via +1
                    b'(' => depth += 1,
                    b')' => depth -= 1,
                    _ => {}
                }
                i += 1;
            }
        } else if b == b'<' {
            if i + 1 < bytes.len() && bytes[i + 1] == b'<' {
                i += 2; // dict open, not an operator
            } else {
                while i < bytes.len() && bytes[i] != b'>' {
                    i += 1;
                }
                i += 1; // past '>' (or EOF)
            }
        } else if b == b'>' {
            i += if i + 1 < bytes.len() && bytes[i + 1] == b'>' { 2 } else { 1 };
        } else if b == b'/' {
            i += 1;
            while i < bytes.len() && !is_ws(bytes[i]) && !is_delim(bytes[i]) {
                i += 1;
            }
        } else if matches!(b, b'[' | b']' | b'{' | b'}' | b')') {
            i += 1;
        } else {
            let start = i;
            while i < bytes.len() && !is_ws(bytes[i]) && !is_delim(bytes[i]) {
                i += 1;
            }
            let tok = String::from_utf8_lossy(&bytes[start..i]).into_owned();
            // numbers (incl. .5, -1, +2) are operands, not operators
            let is_number = tok.parse::<f64>().is_ok();
            if !is_number && !tok.is_empty() {
                *counts.entry(tok).or_insert(0) += 1;
            }
        }
    }
    counts
}


// ---- v7: vector shape parsing (toward content pane / shape editing) ----
#[derive(Clone, Debug)]
struct Shape {
    points: Vec<(f64, f64)>,
    closed: bool,
    stroke: Option<[f64; 3]>,
    fill: Option<[f64; 3]>,
    line_width: f64,
    paint: String,
}

fn tokenize_content(content: &str) -> Vec<String> {
    let bytes: Vec<u8> = content.chars().map(|c| (c as u32).min(255) as u8).collect();
    let mut toks = Vec::new();
    let mut i = 0;
    let is_delim = |b: u8| matches!(b, b'(' | b')' | b'<' | b'>' | b'[' | b']' | b'{' | b'}' | b'/' | b'%');
    let is_ws = |b: u8| matches!(b, 0 | 9 | 10 | 12 | 13 | 32);
    while i < bytes.len() {
        let b = bytes[i];
        if is_ws(b) { i += 1; }
        else if b == b'%' { while i < bytes.len() && bytes[i] != b'\n' { i += 1; } }
        else if b == b'(' {
            let mut depth = 1; i += 1;
            while i < bytes.len() && depth > 0 {
                match bytes[i] { b'\\' => i += 1, b'(' => depth += 1, b')' => depth -= 1, _ => {} }
                i += 1;
            }
            toks.push("(str)".to_string());
        } else if b == b'<' {
            if i + 1 < bytes.len() && bytes[i + 1] == b'<' { toks.push("<<".into()); i += 2; }
            else { while i < bytes.len() && bytes[i] != b'>' { i += 1; } i += 1; toks.push("<hex>".into()); }
        } else if b == b'>' {
            if i + 1 < bytes.len() && bytes[i + 1] == b'>' { toks.push(">>".into()); i += 2; }
            else { i += 1; }
        } else if matches!(b, b'[' | b']' | b'{' | b'}') {
            toks.push((b as char).to_string()); i += 1;
        } else if b == b'/' {
            let start = i; i += 1;
            while i < bytes.len() && !is_ws(bytes[i]) && !is_delim(bytes[i]) { i += 1; }
            toks.push(String::from_utf8_lossy(&bytes[start..i]).into_owned());
        } else {
            let start = i;
            while i < bytes.len() && !is_ws(bytes[i]) && !is_delim(bytes[i]) { i += 1; }
            if i > start { toks.push(String::from_utf8_lossy(&bytes[start..i]).into_owned()); }
        }
    }
    toks
}

// #406 CTM 線寬縮放與逆矩陣（與 JS v8-core 同規格）
fn ctm_scale_factor(m: [f64; 6]) -> f64 {
    let sx = (m[0] * m[0] + m[1] * m[1]).sqrt();
    let sy = (m[2] * m[2] + m[3] * m[3]).sqrt();
    let s = (sx * sy).sqrt();
    if s > 0.0 && s.is_finite() { s } else { sx.max(sy).max(1.0) }
}
fn invert_mat(m: [f64; 6]) -> Option<[f64; 6]> {
    let det = m[0] * m[3] - m[1] * m[2];
    if det == 0.0 || !det.is_finite() { return None; }
    Some([m[3] / det, -m[1] / det, -m[2] / det, m[0] / det,
        (m[2] * m[5] - m[3] * m[4]) / det, (m[1] * m[4] - m[0] * m[5]) / det])
}
fn compose_ctm(ctm: [f64; 6], m: [f64; 6]) -> [f64; 6] {
    // PDF cm：新變換先套用、再套既有 CTM（與 JS mulMat(ctm, m) 一致）
    [ctm[0] * m[0] + ctm[2] * m[1],
     ctm[1] * m[0] + ctm[3] * m[1],
     ctm[0] * m[2] + ctm[2] * m[3],
     ctm[1] * m[2] + ctm[3] * m[3],
     ctm[0] * m[4] + ctm[2] * m[5] + ctm[4],
     ctm[1] * m[4] + ctm[3] * m[5] + ctm[5]]
}
fn parse_vector_shapes(content: &str) -> Vec<Shape> {
    let toks = tokenize_content(content);
    let mut shapes = Vec::new();
    let mut nums: Vec<f64> = Vec::new();
    let mut path: Vec<(f64, f64)> = Vec::new();
    let mut closed = false;
    // graphics state (subset): CTM [a b c d e f], colors, line width
    let mut ctm = [1.0, 0.0, 0.0, 1.0, 0.0, 0.0];
    let mut stack: Vec<([f64; 6], Option<[f64; 3]>, Option<[f64; 3]>, f64)> = Vec::new();
    let mut stroke: Option<[f64; 3]> = Some([0.0, 0.0, 0.0]);
    let mut fill: Option<[f64; 3]> = Some([0.0, 0.0, 0.0]);
    let mut line_width = 1.0;
    let xform = |ctm: [f64; 6], x: f64, y: f64| (ctm[0] * x + ctm[2] * y + ctm[4], ctm[1] * x + ctm[3] * y + ctm[5]);
    let take = |nums: &mut Vec<f64>, n: usize| -> Vec<f64> {
        if nums.len() >= n { nums.split_off(nums.len() - n) } else { Vec::new() }
    };
    for tok in &toks {
        if let Ok(v) = tok.parse::<f64>() { nums.push(v); continue; }
        match tok.as_str() {
            "q" => stack.push((ctm, stroke, fill, line_width)),
            "Q" => { if let Some((c, s2, f2, w)) = stack.pop() { ctm = c; stroke = s2; fill = f2; line_width = w; } }
            "cm" => {
                let m = take(&mut nums, 6);
                if m.len() == 6 {
                    ctm = compose_ctm(ctm, [m[0], m[1], m[2], m[3], m[4], m[5]]);
                }
            }
            "m" | "l" => { let p = take(&mut nums, 2); if p.len() == 2 { path.push(xform(ctm, p[0], p[1])); } }
            "c" => { let p = take(&mut nums, 6); if p.len() == 6 { path.push(xform(ctm, p[4], p[5])); } }
            "v" | "y" => { let p = take(&mut nums, 4); if p.len() == 4 { path.push(xform(ctm, p[2], p[3])); } }
            "h" => { closed = true; }
            "re" => {
                let p = take(&mut nums, 4);
                if p.len() == 4 {
                    let (x, y, w, h) = (p[0], p[1], p[2], p[3]);
                    path.push(xform(ctm, x, y));
                    path.push(xform(ctm, x + w, y));
                    path.push(xform(ctm, x + w, y + h));
                    path.push(xform(ctm, x, y + h));
                    closed = true;
                }
            }
            "w" => { let p = take(&mut nums, 1); if p.len() == 1 { line_width = p[0]; } }
            "RG" => { let p = take(&mut nums, 3); if p.len() == 3 { stroke = Some([p[0], p[1], p[2]]); } }
            "rg" => { let p = take(&mut nums, 3); if p.len() == 3 { fill = Some([p[0], p[1], p[2]]); } }
            "G" => { let p = take(&mut nums, 1); if p.len() == 1 { stroke = Some([p[0], p[0], p[0]]); } }
            "g" => { let p = take(&mut nums, 1); if p.len() == 1 { fill = Some([p[0], p[0], p[0]]); } }
            "K" => { let p = take(&mut nums, 4); if p.len() == 4 { stroke = Some([1.0 - (p[0] + p[3]).min(1.0), 1.0 - (p[1] + p[3]).min(1.0), 1.0 - (p[2] + p[3]).min(1.0)]); } }
            "k" => { let p = take(&mut nums, 4); if p.len() == 4 { fill = Some([1.0 - (p[0] + p[3]).min(1.0), 1.0 - (p[1] + p[3]).min(1.0), 1.0 - (p[2] + p[3]).min(1.0)]); } }
            "S" | "s" | "f" | "F" | "f*" | "B" | "B*" | "b" | "b*" | "n" => {
                if !path.is_empty() && tok != "n" {
                    let paint = match tok.as_str() {
                        "S" | "s" => "stroke",
                        "f" | "F" | "f*" => "fill",
                        _ => "fillStroke",
                    };
                    shapes.push(Shape {
                        points: path.clone(),
                        closed: closed || matches!(tok.as_str(), "s" | "b" | "b*"),
                        stroke, fill,
                        line_width: line_width * ctm_scale_factor(ctm),
                        paint: paint.to_string(),
                    });
                }
                path.clear(); closed = false;
            }
            _ => {}
        }
        if !matches!(tok.as_str(), "m" | "l" | "c" | "v" | "y" | "h" | "re") {
            // operands consumed by operator; clear leftover numbers for non-path ops
            if tok.parse::<f64>().is_err() && !tok.starts_with('/') && tok != "[" && tok != "]" {
                nums.clear();
            }
        }
    }
    shapes
}

fn shapes_json(shapes: &[Shape]) -> String {
    let fmt = |v: f64| format!("{:.2}", v);
    let color = |c: Option<[f64; 3]>| match c {
        Some([r, g, b]) => format!("[{:.3},{:.3},{:.3}]", r, g, b),
        None => "null".to_string(),
    };
    let items: Vec<String> = shapes.iter().map(|sh| {
        let xs: Vec<f64> = sh.points.iter().map(|p| p.0).collect();
        let ys: Vec<f64> = sh.points.iter().map(|p| p.1).collect();
        let minx = xs.iter().cloned().fold(f64::INFINITY, f64::min);
        let maxx = xs.iter().cloned().fold(f64::NEG_INFINITY, f64::max);
        let miny = ys.iter().cloned().fold(f64::INFINITY, f64::min);
        let maxy = ys.iter().cloned().fold(f64::NEG_INFINITY, f64::max);
        let pts: Vec<String> = sh.points.iter().map(|p| format!("[{},{}]", fmt(p.0), fmt(p.1))).collect();
        format!(
            "{{\"bbox\":[{},{},{},{}],\"points\":[{}],\"closed\":{},\"stroke\":{},\"fill\":{},\"lineWidth\":{},\"paint\":\"{}\"}}",
            fmt(minx), fmt(miny), fmt(maxx - minx), fmt(maxy - miny),
            pts.join(","), sh.closed, color(sh.stroke), color(sh.fill), fmt(sh.line_width), sh.paint
        )
    }).collect();
    format!("{{\"shapes\":[{}],\"backend\":\"rust\"}}", items.join(","))
}

// ---- minimal JSON helpers (fixed protocol only) ----

/// Extract a top-level string field `"key":"..."` with JSON unescaping.
fn json_string_field<'a>(line: &'a str, key: &str) -> Option<String> {
    let pat = format!("\"{}\"", key);
    let mut search_from = 0;
    loop {
        let idx = line[search_from..].find(&pat)? + search_from;
        let rest = line[idx + pat.len()..].trim_start();
        if let Some(rest) = rest.strip_prefix(':') {
            let rest = rest.trim_start();
            if let Some(rest) = rest.strip_prefix('"') {
                return parse_json_string(rest);
            }
        }
        search_from = idx + pat.len();
    }
}

fn parse_json_string(s: &str) -> Option<String> {
    let mut out = String::new();
    let mut chars = s.chars();
    while let Some(c) = chars.next() {
        match c {
            '"' => return Some(out),
            '\\' => match chars.next()? {
                '"' => out.push('"'),
                '\\' => out.push('\\'),
                '/' => out.push('/'),
                'b' => out.push('\u{0008}'),
                'f' => out.push('\u{000C}'),
                'n' => out.push('\n'),
                'r' => out.push('\r'),
                't' => out.push('\t'),
                'u' => {
                    let hex: String = chars.by_ref().take(4).collect();
                    let mut code = u32::from_str_radix(&hex, 16).ok()?;
                    if (0xD800..0xDC00).contains(&code) {
                        // surrogate pair
                        let it = &mut chars;
                        if it.next() == Some('\\') && it.next() == Some('u') {
                            let hex2: String = it.take(4).collect();
                            let lo = u32::from_str_radix(&hex2, 16).ok()?;
                            code = 0x10000 + ((code - 0xD800) << 10) + (lo - 0xDC00);
                        } else {
                            return None;
                        }
                    }
                    out.push(char::from_u32(code)?);
                }
                _ => return None,
            },
            _ => out.push(c),
        }
    }
    None
}

fn json_escape(s: &str) -> String {
    let mut out = String::new();
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out
}

fn modules_json(modules: &[u8]) -> String {
    let parts: Vec<String> = modules.iter().map(|m| m.to_string()).collect();
    format!("[{}]", parts.join(","))
}

// ---- v8: vector shape content-stream rewrite (Rust step 3) ----
// Mirrors src/v8-core.js rewriteVectorShapes for delete/recolor/lineWidth/
// move edits. Curve control points are preserved (c/v/y segments kept).
// Protocol: {"op":"rewriteVectorShapes","content":"...","edits":[
//   {"index":0,"delete":true},{"index":1,"stroke":"#00ff00","dx":10}]}
// -> {"content":"...","applied":N,"backend":"rust"}
#[derive(Clone, Debug)]
struct Seg { op: String, pts: Vec<(f64, f64)> }
#[derive(Clone, Debug)]
struct PathShape {
    segments: Vec<Seg>, closed: bool,
    stroke: [f64; 3], fill: [f64; 3], line_width: f64,
    dash: Option<(Vec<f64>, f64)>, cap: f64, join: f64, ctm: [f64; 6],
    paint: String, paint_op: String, start: usize, end: usize,
}
fn tokenize_offsets(content: &str) -> Vec<(String, usize, usize)> {
    // content is latin1-decoded: char index == byte index for chars <= 255;
    // work on chars to keep offsets consistent with String slicing below.
    let chars: Vec<char> = content.chars().collect();
    let mut toks = Vec::new();
    let mut i = 0;
    let is_delim = |c: char| matches!(c, '(' | ')' | '<' | '>' | '[' | ']' | '{' | '}' | '/' | '%');
    while i < chars.len() {
        let c = chars[i];
        if c.is_whitespace() { i += 1; continue; }
        let start = i;
        if c == '%' { while i < chars.len() && chars[i] != '\n' { i += 1; } continue; }
        if c == '(' {
            let mut depth = 1; i += 1;
            while i < chars.len() && depth > 0 {
                match chars[i] { '\\' => i += 1, '(' => depth += 1, ')' => depth -= 1, _ => {} }
                i += 1;
            }
            toks.push(("(str)".into(), start, i));
        } else if c == '<' && i + 1 < chars.len() && chars[i + 1] == '<' {
            toks.push(("<<".into(), start, i + 2)); i += 2;
        } else if c == '>' && i + 1 < chars.len() && chars[i + 1] == '>' {
            toks.push((">>".into(), start, i + 2)); i += 2;
        } else if c == '<' {
            while i < chars.len() && chars[i] != '>' { i += 1; }
            i += 1; toks.push(("<hex>".into(), start, i));
        } else if matches!(c, '[' | ']' | '{' | '}') {
            toks.push((c.to_string(), start, i + 1)); i += 1;
        } else if c == '/' {
            i += 1;
            while i < chars.len() && !chars[i].is_whitespace() && !is_delim(chars[i]) { i += 1; }
            toks.push((chars[start..i].iter().collect(), start, i));
        } else {
            while i < chars.len() && !chars[i].is_whitespace() && !is_delim(chars[i]) { i += 1; }
            if i > start { toks.push((chars[start..i].iter().collect(), start, i)); }
            else { i += 1; }
        }
    }
    toks
}
fn parse_paths(content: &str) -> Vec<PathShape> {
    let toks = tokenize_offsets(content);
    let mut shapes = Vec::new();
    let mut operands: Vec<(String, usize, usize)> = Vec::new();
    let mut ctm = [1.0, 0.0, 0.0, 1.0, 0.0, 0.0];
    let mut stack: Vec<([f64; 6], [f64; 3], [f64; 3], f64, Option<(Vec<f64>, f64)>, f64, f64)> = Vec::new();
    let (mut stroke, mut fill, mut line_width) = ([0.0; 3], [0.0; 3], 1.0);
    let mut dash: Option<(Vec<f64>, f64)> = None;
    let (mut cap, mut join) = (0.0f64, 0.0f64);
    let mut path: Option<(Vec<Seg>, usize, [f64; 6])> = None;
    let xf = |ctm: [f64; 6], x: f64, y: f64| (ctm[0] * x + ctm[2] * y + ctm[4], ctm[1] * x + ctm[3] * y + ctm[5]);
    for (tok, tstart, tend) in &toks {
        if tok.parse::<f64>().is_ok() || tok.starts_with('/') ||
            matches!(tok.as_str(), "(str)" | "<hex>" | "<<" | ">>" | "[" | "]" | "{" | "}") {
            operands.push((tok.clone(), *tstart, *tend));
            continue;
        }
        let nums: Vec<f64> = operands.iter().filter_map(|o| o.0.parse::<f64>().ok()).collect();
        let last = |n: usize| -> Vec<f64> {
            if nums.len() >= n { nums[nums.len() - n..].to_vec() } else { Vec::new() }
        };
        let op_start = operands.first().map(|o| o.1).unwrap_or(*tstart);
        match tok.as_str() {
            "q" => stack.push((ctm, stroke, fill, line_width, dash.clone(), cap, join)),
            "Q" => if let Some((c, s2, f2, w, d2, cp, jn)) = stack.pop() { ctm = c; stroke = s2; fill = f2; line_width = w; dash = d2; cap = cp; join = jn; },
            "cm" => { let m = last(6); if m.len() == 6 {
                ctm = compose_ctm(ctm, [m[0], m[1], m[2], m[3], m[4], m[5]]);
            } }
            "w" => { let p = last(1); if p.len() == 1 { line_width = p[0]; } }
            "d" => { dash = if nums.is_empty() { None } else {
                Some((nums[..nums.len() - 1].to_vec(), nums[nums.len() - 1])) }; }
            "J" => { let p = last(1); if p.len() == 1 { cap = p[0]; } }
            "j" => { let p = last(1); if p.len() == 1 { join = p[0]; } }
            "RG" => { let p = last(3); if p.len() == 3 { stroke = [p[0], p[1], p[2]]; } }
            "rg" => { let p = last(3); if p.len() == 3 { fill = [p[0], p[1], p[2]]; } }
            "G" => { let p = last(1); if p.len() == 1 { stroke = [p[0]; 3]; } }
            "g" => { let p = last(1); if p.len() == 1 { fill = [p[0]; 3]; } }
            "m" | "l" => {
                let p = last(2);
                if p.len() == 2 {
                    let entry = path.get_or_insert_with(|| (Vec::new(), op_start, ctm));
                    entry.0.push(Seg { op: tok.clone(), pts: vec![xf(ctm, p[0], p[1])] });
                }
            }
            "c" => {
                let p = last(6);
                if p.len() == 6 {
                    let entry = path.get_or_insert_with(|| (Vec::new(), op_start, ctm));
                    entry.0.push(Seg { op: "c".into(), pts: vec![
                        xf(ctm, p[0], p[1]), xf(ctm, p[2], p[3]), xf(ctm, p[4], p[5])] });
                }
            }
            "v" | "y" => {
                let p = last(4);
                if p.len() == 4 {
                    let entry = path.get_or_insert_with(|| (Vec::new(), op_start, ctm));
                    entry.0.push(Seg { op: tok.clone(), pts: vec![
                        xf(ctm, p[0], p[1]), xf(ctm, p[2], p[3])] });
                }
            }
            "h" => if let Some(entry) = path.as_mut() {
                entry.0.push(Seg { op: "h".into(), pts: vec![] });
            },
            "re" => {
                let p = last(4);
                if p.len() == 4 {
                    let entry = path.get_or_insert_with(|| (Vec::new(), op_start, ctm));
                    entry.0.push(Seg { op: "re".into(), pts: vec![
                        xf(ctm, p[0], p[1]), xf(ctm, p[0] + p[2], p[1]),
                        xf(ctm, p[0] + p[2], p[1] + p[3]), xf(ctm, p[0], p[1] + p[3])] });
                }
            }
            "S" | "s" | "f" | "F" | "f*" | "B" | "B*" | "b" | "b*" | "n" => {
                if let Some((segments, start, path_ctm)) = path.take() {
                    if !segments.is_empty() && tok != "n" {
                        let paint = match tok.as_str() {
                            "S" | "s" => "stroke",
                            "f" | "F" | "f*" => "fill",
                            _ => "fillStroke",
                        };
                        let closed = segments.iter().any(|s| s.op == "h" || s.op == "re")
                            || matches!(tok.as_str(), "s" | "b" | "b*");
                        let lw_scale = ctm_scale_factor(ctm);
                        shapes.push(PathShape {
                            segments, closed, stroke, fill,
                            line_width: line_width * lw_scale,
                            dash: dash.clone().map(|(a, ph)| (
                                a.iter().map(|v| v * lw_scale).collect(), ph * lw_scale)),
                            cap, join, ctm: path_ctm,
                            paint: paint.into(), paint_op: tok.clone(),
                            start, end: *tend,
                        });
                    }
                }
            }
            _ => {}
        }
        operands.clear();
    }
    shapes
}
fn hex_rgb(hex: &str) -> Option<[f64; 3]> {
    let h = hex.trim_start_matches('#');
    if h.len() != 6 { return None; }
    let n = u32::from_str_radix(h, 16).ok()?;
    Some([((n >> 16) & 255) as f64 / 255.0,
          ((n >> 8) & 255) as f64 / 255.0,
          (n & 255) as f64 / 255.0])
}
fn json_number_field(obj: &str, key: &str) -> Option<f64> {
    let pat = format!("\"{}\"", key);
    let idx = obj.find(&pat)? + pat.len();
    let rest = obj[idx..].trim_start().strip_prefix(':')?.trim_start();
    let end = rest.find(|c: char| !(c.is_ascii_digit() || matches!(c, '.' | '-' | '+' | 'e' | 'E')))
        .unwrap_or(rest.len());
    rest[..end].parse::<f64>().ok()
}

/// 解析 edit 物件中的 "points":[[x,y],...]（v10 擴充：改端點，與 JS 版同規格）。
fn json_points_field(obj: &str) -> Vec<(f64, f64)> {
    let mut pts = Vec::new();
    let start = match obj.find("\"points\"") { Some(i) => i, None => return pts };
    let rest = &obj[start..];
    let arr_start = match rest.find('[') { Some(i) => i, None => return pts };
    // 找到配對的 ] ]（points 為二維陣列）
    let bytes: Vec<char> = rest[arr_start..].chars().collect();
    let mut depth = 0i32;
    let mut end = bytes.len();
    for (i, c) in bytes.iter().enumerate() {
        match c {
            '[' => depth += 1,
            ']' => { depth -= 1; if depth == 0 { end = i + 1; break; } }
            _ => {}
        }
    }
    let arr: String = bytes[..end].iter().collect();
    let nums: Vec<f64> = arr
        .split(|c: char| !(c.is_ascii_digit() || matches!(c, '.' | '-' | '+' | 'e' | 'E')))
        .filter(|t| !t.is_empty())
        .filter_map(|t| t.parse::<f64>().ok())
        .collect();
    for pair in nums.chunks_exact(2) {
        pts.push((pair[0], pair[1]));
    }
    pts
}

fn rewrite_vector_shapes(content: &str, line: &str) -> (String, usize) {
    // edits: array of flat objects; split on {"index" occurrences
    let mut edits: Vec<(usize, String)> = Vec::new();
    let mut search = 0;
    while let Some(pos) = line[search..].find("\"index\"") {
        let obj_start = search + pos;
        let obj_end = line[obj_start..].find('}').map(|e| obj_start + e + 1).unwrap_or(line.len());
        let obj = &line[obj_start..obj_end];
        if let Some(idx) = json_number_field(obj, "index") {
            edits.push((idx as usize, obj.to_string()));
        }
        search = obj_end;
    }
    let shapes = parse_paths(content);
    let chars: Vec<char> = content.chars().collect();
    let mut ranges: Vec<(usize, usize, String)> = Vec::new();
    let fmt = |v: f64| format!("{:.2}", v);
    for (idx, obj) in &edits {
        let sh = match shapes.get(*idx) { Some(s) => s, None => continue };
        if obj.contains("\"delete\":true") || obj.contains("\"delete\": true") {
            ranges.push((sh.start, sh.end, String::new()));
            continue;
        }
        let stroke = json_string_field(obj, "stroke").and_then(|h| hex_rgb(&h)).unwrap_or(sh.stroke);
        let fill = json_string_field(obj, "fill").and_then(|h| hex_rgb(&h)).unwrap_or(sh.fill);
        let lw = json_number_field(obj, "lineWidth").unwrap_or(sh.line_width);
        let dx = json_number_field(obj, "dx").unwrap_or(0.0);
        let dy = json_number_field(obj, "dy").unwrap_or(0.0);
        let mut out = vec!["q".to_string()];
        if sh.ctm != [1.0, 0.0, 0.0, 1.0, 0.0, 0.0] {
            if let Some(inv) = invert_mat(sh.ctm) {
                out.push(format!("{:.6} {:.6} {:.6} {:.6} {:.6} {:.6} cm",
                    inv[0], inv[1], inv[2], inv[3], inv[4], inv[5]));
            }
        }
        // #406 與 JS 版同規格：paint 覆寫（填充開關）＋不透明度 ExtGState 名稱
        let paint = json_string_field(obj, "paint").unwrap_or_else(|| sh.paint.clone());
        if let Some(op) = json_number_field(obj, "opacity") {
            if op < 0.999 {
                out.push(format!("/PWDV{} gs",
                    (op.clamp(0.0, 1.0) * 100.0).round() as i64));
            }
        }
        if paint != "fill" {
            out.push(format!("{} {} {} RG", fmt(stroke[0]), fmt(stroke[1]), fmt(stroke[2])));
        }
        if paint != "stroke" {
            out.push(format!("{} {} {} rg", fmt(fill[0]), fmt(fill[1]), fmt(fill[2])));
        }
        out.push(format!("{} w", fmt(lw)));
        match &sh.dash {
            Some((arr, phase)) => out.push(format!("[{}] {} d",
                arr.iter().map(|v| fmt(*v)).collect::<Vec<_>>().join(" "), fmt(*phase))),
            None => out.push("[] 0 d".into()),
        }
        out.push(format!("{} J", sh.cap as i64));
        out.push(format!("{} j", sh.join as i64));
        // v10：edit.points 依序取代各段端點（與 JS regenerateShape 同規格）
        let edit_points = json_points_field(obj);
        let scale_x = json_number_field(obj, "scaleX").unwrap_or(1.0);
        let scale_y = json_number_field(obj, "scaleY").unwrap_or(1.0);
        let (mut ox, mut oy) = (f64::MAX, f64::MAX);
        for seg in &sh.segments { for p in &seg.pts {
            ox = ox.min(p.0); oy = oy.min(p.1);
        } }
        if !ox.is_finite() { ox = 0.0; oy = 0.0; }
        let mut point_idx = 0usize;
        let mut pt = |p: &(f64, f64), point_idx: &mut usize| -> String {
            let (qx, qy) = if *point_idx < edit_points.len() {
                edit_points[*point_idx]
            } else {
                (ox + (p.0 - ox) * scale_x, oy + (p.1 - oy) * scale_y)
            };
            *point_idx += 1;
            format!("{} {}", fmt(qx + dx), fmt(qy + dy))
        };
        for seg in &sh.segments {
            if seg.op == "h" { out.push("h".into()); continue; }
            if seg.op == "re" {
                for (j, p) in seg.pts.iter().enumerate() {
                    out.push(format!("{} {}", pt(p, &mut point_idx),
                        if j == 0 { "m" } else { "l" }));
                }
                out.push("h".into());
                continue;
            }
            let pts: Vec<String> = seg.pts.iter()
                .map(|p| pt(p, &mut point_idx)).collect();
            out.push(format!("{} {}", pts.join(" "), seg.op));
        }
        out.push(if paint == sh.paint { sh.paint_op.clone() }
            else if paint == "stroke" { if sh.closed { "s".into() } else { "S".into() } }
            else if paint == "fill" { "f".into() }
            else if sh.closed { "b".into() } else { "B".into() });
        out.push("Q".into());
        ranges.push((sh.start, sh.end, out.join("\n")));
    }
    let applied = ranges.len();
    ranges.sort_by(|a, b| b.0.cmp(&a.0));
    // apply by char offsets: rebuild from char vec
    let mut out_chars = chars;
    for (start, end, text) in ranges {
        let text_chars: Vec<char> = text.chars().collect();
        out_chars.splice(start..end, text_chars);
    }
    (out_chars.iter().collect(), applied)
}


pub fn handle(line: &str) -> String {
    let op = match json_string_field(line, "op") {
        Some(op) => op,
        None => return "{\"error\":\"missing op\"}".to_string(),
    };
    match op.as_str() {
        "ping" => format!(
            "{{\"ok\":true,\"backend\":\"rust\",\"version\":\"{}\"}}",
            env!("CARGO_PKG_VERSION")
        ),
        "encodeBarcode" => {
            let format = json_string_field(line, "format").unwrap_or_default();
            let text = json_string_field(line, "text").unwrap_or_default();
            match format.as_str() {
                "qr" => "{\"error\":\"qr not implemented in rust core yet; use JS barcode.js\"}"
                    .to_string(),
                "ean13" => match ean13_modules(&text) {
                    Ok((modules, digits)) => format!(
                        "{{\"kind\":\"linear\",\"modules\":{},\"text\":\"{}\"}}",
                        modules_json(&modules),
                        json_escape(&digits)
                    ),
                    Err(e) => format!("{{\"error\":\"{}\"}}", json_escape(&e)),
                },
                // barcode.js defaults anything else to code128; keep parity.
                _ => match code128_modules(&text) {
                    Ok((modules, codes, checksum)) => format!(
                        "{{\"kind\":\"linear\",\"modules\":{},\"text\":\"{}\",\"codes\":[{}],\"checksum\":{}}}",
                        modules_json(&modules),
                        json_escape(&text),
                        codes.iter().map(|c| c.to_string()).collect::<Vec<_>>().join(","),
                        checksum
                    ),
                    Err(e) => format!("{{\"error\":\"{}\"}}", json_escape(&e)),
                },
            }
        }
        "parseVectorShapes" => {
            let content = json_string_field(line, "content").unwrap_or_default();
            shapes_json(&parse_vector_shapes(&content))
        }
        "rewriteVectorShapes" => {
            let content = json_string_field(line, "content").unwrap_or_default();
            let (out, applied) = rewrite_vector_shapes(&content, line);
            format!("{{\"content\":\"{}\",\"applied\":{},\"backend\":\"rust\"}}",
                json_escape(&out), applied)
        }
        "countOperators" => {
            let content = json_string_field(line, "content").unwrap_or_default();
            let counts = count_operators(&content);
            let total: u64 = counts.values().sum();
            let inner: Vec<String> = counts
                .iter()
                .map(|(k, v)| format!("\"{}\":{}", json_escape(k), v))
                .collect();
            format!("{{\"counts\":{{{}}},\"total\":{}}}", inner.join(","), total)
        }
        other => format!("{{\"error\":\"unknown op: {}\"}}", json_escape(other)),
    }
}


#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn code128_single_char() {
        // "A": Start B=104, 'A'-32=33, checksum (104+33)%103=34, Stop=106.
        let (modules, codes, checksum) = code128_modules("A").unwrap();
        assert_eq!(codes, vec![104, 33, 34, 106]);
        assert_eq!(checksum, 34);
        assert_eq!(modules.len(), 11 * 3 + 13);
        // Start B pattern 11010010000
        assert_eq!(&modules[..11], &[1, 1, 0, 1, 0, 0, 1, 0, 0, 0, 0]);
        // Stop pattern 11000111010 + final bar 11
        assert_eq!(&modules[modules.len() - 13..],
                   &[1, 1, 0, 0, 0, 1, 1, 1, 0, 1, 0, 1, 1]);
    }

    #[test]
    fn code128_rejects_non_ascii() {
        assert!(code128_modules("條碼").is_err());
        assert!(code128_modules("a\tb").is_err());
    }

    #[test]
    fn ean13_check_digit() {
        // Well-known example: 590123412345 -> check digit 7.
        let (modules, digits) = ean13_modules("590123412345").unwrap();
        assert_eq!(digits, "5901234123457");
        assert_eq!(modules.len(), 95);
        assert_eq!(&modules[..3], &[1, 0, 1]);
        assert_eq!(&modules[modules.len() - 3..], &[1, 0, 1]);
        assert!(ean13_modules("123").is_err());
    }

    #[test]
    fn count_operators_skips_strings_and_names() {
        let content = "BT /F1 12 Tf 72 720 Td (Hello \\(BT\\) Tj) Tj ET\n\
                       q 1 0 0 1 0 0 cm /Im1 Do Q % Tj comment\n\
                       <48656c6c6f> Tj [ (a) 10 (b) ] TJ";
        let counts = count_operators(content);
        assert_eq!(counts.get("BT"), Some(&1));
        assert_eq!(counts.get("Tf"), Some(&1));
        assert_eq!(counts.get("Td"), Some(&1));
        assert_eq!(counts.get("Tj"), Some(&2)); // not the ones in string/comment
        assert_eq!(counts.get("ET"), Some(&1));
        assert_eq!(counts.get("cm"), Some(&1));
        assert_eq!(counts.get("Do"), Some(&1));
        assert_eq!(counts.get("TJ"), Some(&1));
        assert_eq!(counts.values().sum::<u64>(), 11);
    }

    #[test]
    fn parse_vector_shapes_rect_and_line() {
        let content = "1 0 0 RG 2 w 100 100 200 50 re S 0 0 1 rg 10 10 m 110 10 l 110 60 l h f q 1 0 0 1 50 50 cm 0 0 20 20 re B Q (text re S) Tj";
        let shapes = parse_vector_shapes(content);
        assert_eq!(shapes.len(), 3);
        assert_eq!(shapes[0].paint, "stroke");
        assert!(shapes[0].closed);
        assert_eq!(shapes[0].points.len(), 4);
        assert_eq!(shapes[0].stroke, Some([1.0, 0.0, 0.0]));
        assert_eq!(shapes[0].line_width, 2.0);
        assert_eq!(shapes[1].paint, "fill");
        assert_eq!(shapes[1].fill, Some([0.0, 0.0, 1.0]));
        // cm translated rect: first point (50,50)
        assert_eq!(shapes[2].points[0], (50.0, 50.0));
        assert_eq!(shapes[2].paint, "fillStroke");
        let r = handle(r#"{"op":"parseVectorShapes","content":"0 0 10 10 re f"}"#);
        assert!(r.contains("\"backend\":\"rust\""), "{}", r);
        assert!(r.contains("\"bbox\":[0.00,0.00,10.00,10.00]"), "{}", r);
    }

    #[test]
    fn rewrite_vector_shapes_delete_and_recolor() {
        let content = "1 0 0 RG 100 100 m 200 100 l S 0 0 1 rg 50 50 80 60 re f";
        let (out, applied) = rewrite_vector_shapes(content,
            r##"{"edits":[{"index":0,"stroke":"#00ff00","dx":10},{"index":1,"delete":true}]}"##);
        assert_eq!(applied, 2);
        let shapes = parse_paths(&out);
        assert_eq!(shapes.len(), 1);
        assert_eq!(shapes[0].stroke, [0.0, 1.0, 0.0]);
        assert_eq!(shapes[0].segments[0].pts[0], (110.0, 100.0));
        let r = handle(r#"{"op":"rewriteVectorShapes","content":"0 0 10 10 re f","edits":[{"index":0,"delete":true}]}"#);
        assert!(r.contains("\"applied\":1"), "{}", r);
    }


    #[test]
    fn rewrite_vector_shapes_edit_points() {
        // v10 擴充：points 取代端點（原 JS 專有，現 Rust 同規格）
        let content = "100 100 m 200 100 l 200 200 l S";
        let (out, applied) = rewrite_vector_shapes(content,
            r#"{"edits":[{"index":0,"points":[[10,20],[30,40],[50,60]]}]}"#);
        assert_eq!(applied, 1);
        let shapes = parse_paths(&out);
        assert_eq!(shapes[0].segments[0].pts[0], (10.0, 20.0));
        assert_eq!(shapes[0].segments[1].pts[0], (30.0, 40.0));
        assert_eq!(shapes[0].segments[2].pts[0], (50.0, 60.0));
    }

    #[test]
    fn vector_ctm_effective_width_and_move_no_residue() {
        // #406 CAD CTM 縮小座標、原始線寬很大：有效粗細換算成 pt，
        // 移動改寫重置 CTM，原路徑不殘留。
        let content = "q 0.2 0 0 0.2 0 0 cm 1 0 0 RG 5 w [30 15] 0 d 500 500 m 1500 500 l S Q";
        let shapes = parse_paths(content);
        assert_eq!(shapes.len(), 1);
        assert!((shapes[0].line_width - 1.0).abs() < 1e-9, "{}", shapes[0].line_width);
        assert_eq!(shapes[0].segments[0].pts[0], (100.0, 100.0));
        let (out, applied) = rewrite_vector_shapes(content,
            r##"{"edits":[{"index":0,"dx":10,"dy":20,"stroke":"#00ff00","lineWidth":2}]}"##);
        assert_eq!(applied, 1);
        assert!(!out.contains("500 500 m"), "{}", out);
        let after = parse_paths(&out);
        assert_eq!(after.len(), 1);
        assert_eq!(after[0].segments[0].pts[0], (110.0, 120.0));
        assert_eq!(after[0].stroke, [0.0, 1.0, 0.0]);
        assert_eq!(after[0].line_width, 2.0);
        let (del, _) = rewrite_vector_shapes(content,
            r#"{"edits":[{"index":0,"delete":true}]}"#);
        assert_eq!(parse_paths(&del).len(), 0);
        assert!(!del.contains("1500 500"));
        // 巢狀 CTM：先平移外框、內層縮放，點 (10,0) -> 120
        let nested = parse_paths(
            "q 1 0 0 1 100 0 cm 2 0 0 2 0 0 cm 1 w 10 0 m 20 0 l S Q");
        assert_eq!(nested[0].segments[0].pts[0], (120.0, 0.0));
        assert_eq!(nested[0].line_width, 2.0);
    }

    #[test]
    fn handle_protocol() {
        assert!(handle(r#"{"op":"ping"}"#).contains("\"backend\":\"rust\""));
        let r = handle(r#"{"op":"encodeBarcode","format":"code128","text":"HELLO"}"#);
        assert!(r.contains("\"kind\":\"linear\""), "{}", r);
        assert!(r.contains("\"text\":\"HELLO\""), "{}", r);
        assert!(handle(r#"{"op":"encodeBarcode","format":"qr","text":"x"}"#)
            .contains("\"error\""));
        assert!(handle(r#"{"op":"nope"}"#).contains("unknown op"));
        assert!(handle(r#"{}"#).contains("missing op"));
        // JSON escapes in text round-trip through the extractor.
        let r = handle(r#"{"op":"encodeBarcode","format":"code128","text":"A\"B"}"#);
        assert!(r.contains(r#""text":"A\"B""#), "{}", r);
    }
}
