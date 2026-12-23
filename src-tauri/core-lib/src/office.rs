//! v12 Office / 文字檔轉 PDF（Tauri 後端）。
//!
//! 兩條路都能完成轉換：
//! 1. 系統裝有 LibreOffice 時以 headless 模式轉換（版面最接近原檔）。
//! 2. 無 LibreOffice（或轉換失敗）時內建解析 docx/xlsx/pptx（zip+xml）
//!    與 csv/md/txt，回傳結構化 blocks 由前端以內嵌繁中字型排版成 PDF。
//!    內建路徑品質限制（誠實說明）：段落/標題/清單/表格/內嵌圖片可保留；
//!    浮動圖文、文字方塊、頁首頁尾、欄位、圖形、動畫、精確位置與
//!    原始字型/色彩不還原，試算表公式取快取值、日期/百分比做基本格式化。

use crate::util;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::Read;
use std::path::PathBuf;
use std::time::Duration;

const MAX_BLOCKS: usize = 5000;
const MAX_TABLE_ROWS: usize = 2000;
const MAX_TABLE_COLS: usize = 32;
const MAX_IMAGE_BYTES: usize = 8 * 1024 * 1024;
const MAX_TOTAL_IMAGE_BYTES: usize = 24 * 1024 * 1024;

pub const BUILTIN_NOTE: &str =
    "內建轉換（未偵測到 LibreOffice）：段落、標題、清單、表格與圖片已保留，版面為近似排版；浮動圖文、文字方塊、頁首頁尾與精確位置可能不同。安裝 LibreOffice 後重新轉換可得到更接近原檔的版面。";

/* ---------- ZIP 讀取（stored / deflate） ---------- */

pub struct ZipEntry {
    pub name: String,
    pub method: u16,
    pub compressed_size: usize,
    pub local_offset: usize,
}

pub fn zip_entries(data: &[u8]) -> Result<Vec<ZipEntry>, String> {
    // 找 End of Central Directory（尾端 64KB 內掃描簽章）
    let sig = [0x50u8, 0x4b, 0x05, 0x06];
    let start = data.len().saturating_sub(65557);
    let mut eocd: Option<usize> = None;
    let mut i = data.len().saturating_sub(22);
    loop {
        if i >= start && data[i..i + 4] == sig {
            eocd = Some(i);
            break;
        }
        if i == 0 {
            break;
        }
        i -= 1;
    }
    let eocd = eocd.ok_or("不是有效的 Office 檔案（找不到 ZIP 目錄）")?;
    let u16le = |p: usize| -> usize {
        u16::from_le_bytes([data[p], data[p + 1]]) as usize
    };
    let u32le = |p: usize| -> usize {
        u32::from_le_bytes([data[p], data[p + 1], data[p + 2], data[p + 3]]) as usize
    };
    let count = u16le(eocd + 10);
    let mut p = u32le(eocd + 16);
    let mut entries = Vec::new();
    for _ in 0..count {
        if p + 46 > data.len() || data[p..p + 4] != [0x50, 0x4b, 0x01, 0x02] {
            return Err("Office 檔案 ZIP 目錄損壞".into());
        }
        let flags = u16le(p + 8);
        if flags & 0x1 != 0 {
            return Err("此 Office 檔案已加密，無法轉換；請先在原程式解除密碼後再試。".into());
        }
        let method = u16le(p + 10) as u16;
        let compressed_size = u32le(p + 20);
        let name_len = u16le(p + 28);
        let extra_len = u16le(p + 30);
        let comment_len = u16le(p + 32);
        let local_offset = u32le(p + 42);
        if compressed_size == 0xffff_ffff || local_offset == 0xffff_ffff {
            return Err("此 Office 檔案過大（ZIP64），內建轉換無法處理；請安裝 LibreOffice 後再轉換。".into());
        }
        let name = String::from_utf8_lossy(&data[p + 46..p + 46 + name_len]).into_owned();
        entries.push(ZipEntry { name, method, compressed_size, local_offset });
        p += 46 + name_len + extra_len + comment_len;
    }
    Ok(entries)
}

pub fn zip_read(data: &[u8], entry: &ZipEntry) -> Result<Vec<u8>, String> {
    let p = entry.local_offset;
    if p + 30 > data.len() || data[p..p + 4] != [0x50, 0x4b, 0x03, 0x04] {
        return Err("Office 檔案 ZIP 項目損壞".into());
    }
    let name_len = u16::from_le_bytes([data[p + 26], data[p + 27]]) as usize;
    let extra_len = u16::from_le_bytes([data[p + 28], data[p + 29]]) as usize;
    let start = p + 30 + name_len + extra_len;
    let end = start + entry.compressed_size;
    if end > data.len() {
        return Err("Office 檔案 ZIP 項目超出範圍".into());
    }
    let raw = &data[start..end];
    match entry.method {
        0 => Ok(raw.to_vec()),
        8 => {
            let mut decoder = flate2::read::DeflateDecoder::new(raw);
            let mut out = Vec::new();
            decoder
                .read_to_end(&mut out)
                .map_err(|e| format!("Office 檔案解壓失敗：{}", e))?;
            Ok(out)
        }
        m => Err(format!("Office 檔案使用不支援的壓縮方式（{}）", m)),
    }
}

pub struct ZipArchive<'a> {
    data: &'a [u8],
    entries: Vec<ZipEntry>,
}

impl<'a> ZipArchive<'a> {
    pub fn open(data: &'a [u8]) -> Result<Self, String> {
        Ok(ZipArchive { data, entries: zip_entries(data)? })
    }
    pub fn read(&self, name: &str) -> Option<Vec<u8>> {
        let entry = self.entries.iter().find(|e| e.name == name)?;
        zip_read(self.data, entry).ok()
    }
    pub fn read_text(&self, name: &str) -> Option<String> {
        self.read(name).map(|b| String::from_utf8_lossy(&b).into_owned())
    }
    pub fn names(&self) -> Vec<&str> {
        self.entries.iter().map(|e| e.name.as_str()).collect()
    }
}

/* ---------- 最小 XML DOM ---------- */

#[derive(Debug, Clone)]
pub enum XmlChild {
    Element(XmlNode),
    Text(String),
}

#[derive(Debug, Clone)]
pub struct XmlNode {
    pub name: String,
    pub attrs: Vec<(String, String)>,
    pub children: Vec<XmlChild>,
}

impl XmlNode {
    pub fn local(&self) -> &str {
        self.name.rsplit(':').next().unwrap_or(&self.name)
    }
    pub fn attr(&self, name: &str) -> Option<&str> {
        self.attrs
            .iter()
            .find(|(k, _)| k == name || k.rsplit(':').next() == Some(name))
            .map(|(_, v)| v.as_str())
    }
    pub fn child_elements(&self) -> impl Iterator<Item = &XmlNode> {
        self.children.iter().filter_map(|c| match c {
            XmlChild::Element(n) => Some(n),
            _ => None,
        })
    }
    pub fn find_child(&self, local: &str) -> Option<&XmlNode> {
        self.child_elements().find(|n| n.local() == local)
    }
    pub fn descendants<'a>(&'a self, local: &'a str, out: &mut Vec<&'a XmlNode>) {
        for child in self.child_elements() {
            if child.local() == local {
                out.push(child);
            }
            child.descendants(local, out);
        }
    }
    /// 全部後代文字串接（指定文字節點名，如 w:t 的 local "t"）。
    pub fn text_of(&self, text_local: &str) -> String {
        let mut out = String::new();
        self.collect_text(text_local, &mut out);
        out
    }
    fn collect_text(&self, text_local: &str, out: &mut String) {
        for child in &self.children {
            match child {
                XmlChild::Element(n) => {
                    if n.local() == text_local {
                        for c in &n.children {
                            if let XmlChild::Text(t) = c {
                                out.push_str(t);
                            }
                        }
                    } else if n.local() == "tab" {
                        out.push('\t');
                    } else if n.local() == "br" || n.local() == "cr" {
                        out.push('\n');
                    } else {
                        n.collect_text(text_local, out);
                    }
                }
                XmlChild::Text(_) => {}
            }
        }
    }
}

pub fn decode_entities(s: &str) -> String {
    if !s.contains('&') {
        return s.to_string();
    }
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(pos) = rest.find('&') {
        out.push_str(&rest[..pos]);
        let tail = &rest[pos..];
        if let Some(end) = tail.find(';') {
            if end <= 12 {
                let ent = &tail[1..end];
                let decoded: Option<String> = match ent {
                    "amp" => Some("&".into()),
                    "lt" => Some("<".into()),
                    "gt" => Some(">".into()),
                    "quot" => Some("\"".into()),
                    "apos" => Some("'".into()),
                    "nbsp" => Some(" ".into()),
                    _ => {
                        if let Some(hex) = ent.strip_prefix("#x").or_else(|| ent.strip_prefix("#X")) {
                            u32::from_str_radix(hex, 16).ok().and_then(char::from_u32).map(|c| c.to_string())
                        } else if let Some(dec) = ent.strip_prefix('#') {
                            dec.parse::<u32>().ok().and_then(char::from_u32).map(|c| c.to_string())
                        } else {
                            None
                        }
                    }
                };
                if let Some(d) = decoded {
                    out.push_str(&d);
                    rest = &tail[end + 1..];
                    continue;
                }
            }
        }
        out.push('&');
        rest = &tail[1..];
    }
    out.push_str(rest);
    out
}

pub fn parse_xml(xml: &str) -> XmlNode {
    let root = XmlNode { name: "#root".into(), attrs: vec![], children: vec![] };
    let mut stack: Vec<XmlNode> = vec![root];
    let bytes = xml.as_bytes();
    let mut i = 0usize;
    while i < bytes.len() {
        if bytes[i] == b'<' {
            if xml[i..].starts_with("<!--") {
                i = xml[i..].find("-->").map(|p| i + p + 3).unwrap_or(bytes.len());
                continue;
            }
            if xml[i..].starts_with("<![CDATA[") {
                let end = xml[i..].find("]]>").map(|p| i + p).unwrap_or(bytes.len());
                let text = &xml[i + 9..end];
                if let Some(top) = stack.last_mut() {
                    top.children.push(XmlChild::Text(text.to_string()));
                }
                i = (end + 3).min(bytes.len());
                continue;
            }
            if xml[i..].starts_with("<?") || xml[i..].starts_with("<!") {
                i = xml[i..].find('>').map(|p| i + p + 1).unwrap_or(bytes.len());
                continue;
            }
            // 找 tag 結尾（跳過引號內 >）
            let mut j = i + 1;
            let mut quote: Option<u8> = None;
            while j < bytes.len() {
                match quote {
                    Some(q) => {
                        if bytes[j] == q {
                            quote = None;
                        }
                    }
                    None => match bytes[j] {
                        b'"' | b'\'' => quote = Some(bytes[j]),
                        b'>' => break,
                        _ => {}
                    },
                }
                j += 1;
            }
            if j >= bytes.len() {
                break;
            }
            let tag_inner = &xml[i + 1..j];
            i = j + 1;
            if let Some(close_name) = tag_inner.strip_prefix('/') {
                let close_name = close_name.trim();
                // pop 到同名為止（容錯）
                let mut popped: Option<XmlNode> = None;
                while stack.len() > 1 {
                    let node = stack.pop().unwrap();
                    let matched = node.name == close_name;
                    match popped {
                        None => popped = Some(node),
                        Some(child) => {
                            let mut parent = node;
                            parent.children.push(XmlChild::Element(child));
                            popped = Some(parent);
                        }
                    }
                    if matched {
                        break;
                    }
                }
                if let Some(node) = popped {
                    if let Some(top) = stack.last_mut() {
                        top.children.push(XmlChild::Element(node));
                    }
                }
                continue;
            }
            let self_closing = tag_inner.ends_with('/');
            let tag_body = if self_closing { &tag_inner[..tag_inner.len() - 1] } else { tag_inner };
            let (name, attrs) = parse_tag(tag_body);
            if name.is_empty() {
                continue;
            }
            let node = XmlNode { name, attrs, children: vec![] };
            if self_closing {
                if let Some(top) = stack.last_mut() {
                    top.children.push(XmlChild::Element(node));
                }
            } else {
                stack.push(node);
            }
        } else {
            let next = xml[i..].find('<').map(|p| i + p).unwrap_or(bytes.len());
            let text = decode_entities(&xml[i..next]);
            if !text.is_empty() {
                if let Some(top) = stack.last_mut() {
                    top.children.push(XmlChild::Text(text));
                }
            }
            i = next;
        }
    }
    while stack.len() > 1 {
        let node = stack.pop().unwrap();
        if let Some(top) = stack.last_mut() {
            top.children.push(XmlChild::Element(node));
        }
    }
    stack.pop().unwrap()
}

fn parse_tag(body: &str) -> (String, Vec<(String, String)>) {
    let mut parts = body.splitn(2, |c: char| c.is_whitespace());
    let name = parts.next().unwrap_or("").trim().to_string();
    let rest = parts.next().unwrap_or("");
    let mut attrs = Vec::new();
    let bytes = rest.as_bytes();
    let mut i = 0usize;
    while i < bytes.len() {
        while i < bytes.len() && bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        if i >= bytes.len() {
            break;
        }
        let name_start = i;
        while i < bytes.len() && bytes[i] != b'=' && !bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        let attr_name = &rest[name_start..i];
        while i < bytes.len() && bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        let mut value = String::new();
        if i < bytes.len() && bytes[i] == b'=' {
            i += 1;
            while i < bytes.len() && bytes[i].is_ascii_whitespace() {
                i += 1;
            }
            if i < bytes.len() && (bytes[i] == b'"' || bytes[i] == b'\'') {
                let q = bytes[i];
                i += 1;
                let start = i;
                while i < bytes.len() && bytes[i] != q {
                    i += 1;
                }
                value = rest[start..i].to_string();
                i = (i + 1).min(bytes.len());
            } else {
                let start = i;
                while i < bytes.len() && !bytes[i].is_ascii_whitespace() {
                    i += 1;
                }
                value = rest[start..i].to_string();
            }
        }
        if !attr_name.is_empty() {
            attrs.push((attr_name.to_string(), decode_entities(&value)));
        }
    }
    (name, attrs)
}

/* ---------- blocks 組裝 ---------- */

struct BlockBuilder {
    blocks: Vec<Value>,
    image_bytes_total: usize,
}

impl BlockBuilder {
    fn new() -> Self {
        BlockBuilder { blocks: Vec::new(), image_bytes_total: 0 }
    }
    fn push(&mut self, block: Value) {
        if self.blocks.len() < MAX_BLOCKS {
            self.blocks.push(block);
        }
    }
    fn text(&mut self, kind: &str, text: &str) {
        let t = text.trim();
        if !t.is_empty() {
            self.push(json!({ "kind": kind, "text": t }));
        }
    }
    fn image(&mut self, zip: &ZipArchive, path: &str) {
        let ext = path.rsplit('.').next().unwrap_or("").to_lowercase();
        let image_type = match ext.as_str() {
            "png" => "png",
            "jpg" | "jpeg" => "jpg",
            _ => {
                self.text("p", &format!("（圖片 {} 格式無法內嵌顯示）", path.rsplit('/').next().unwrap_or(path)));
                return;
            }
        };
        if let Some(bytes) = zip.read(path) {
            if bytes.len() > MAX_IMAGE_BYTES
                || self.image_bytes_total + bytes.len() > MAX_TOTAL_IMAGE_BYTES
            {
                self.text("p", "（圖片過大，內建轉換已略過）");
                return;
            }
            self.image_bytes_total += bytes.len();
            self.push(json!({
                "kind": "image",
                "imageType": image_type,
                "imageBase64": util::base64_encode(&bytes),
            }));
        }
    }
    fn table(&mut self, rows: Vec<Vec<String>>) {
        let mut rows: Vec<Vec<String>> = rows
            .into_iter()
            .map(|r| r.into_iter().take(MAX_TABLE_COLS).collect())
            .collect();
        while rows.last().map(|r| r.iter().all(|c| c.trim().is_empty())).unwrap_or(false) {
            rows.pop();
        }
        if rows.is_empty() {
            return;
        }
        let truncated = rows.len() > MAX_TABLE_ROWS;
        rows.truncate(MAX_TABLE_ROWS);
        let cols = rows.iter().map(|r| r.len()).max().unwrap_or(0);
        for row in rows.iter_mut() {
            row.resize(cols, String::new());
        }
        self.push(json!({ "kind": "table", "rows": rows }));
        if truncated {
            self.text("p", "（表格列數過多，內建轉換只顯示前 2000 列）");
        }
    }
    fn finish(mut self) -> Vec<Value> {
        if self.blocks.is_empty() {
            self.text("p", "（文件沒有可讀取的內容）");
        }
        self.blocks
    }
}

/// rels 檔 -> Id -> Target（正規化為 zip 內路徑，base_dir 為來源檔所在目錄）
fn parse_rels(zip: &ZipArchive, rels_path: &str, base_dir: &str) -> HashMap<String, String> {
    let mut map = HashMap::new();
    if let Some(xml) = zip.read_text(rels_path) {
        let root = parse_xml(&xml);
        let mut rels = Vec::new();
        root.descendants("Relationship", &mut rels);
        for rel in rels {
            if let (Some(id), Some(target)) = (rel.attr("Id"), rel.attr("Target")) {
                map.insert(id.to_string(), resolve_target(base_dir, target));
            }
        }
    }
    map
}

fn resolve_target(base_dir: &str, target: &str) -> String {
    let joined = if let Some(abs) = target.strip_prefix('/') {
        abs.to_string()
    } else if base_dir.is_empty() {
        target.to_string()
    } else {
        format!("{}/{}", base_dir, target)
    };
    let mut parts: Vec<&str> = Vec::new();
    for part in joined.split('/') {
        match part {
            "" | "." => {}
            ".." => {
                parts.pop();
            }
            p => parts.push(p),
        }
    }
    parts.join("/")
}

/* ---------- docx ---------- */

fn docx_blocks(zip: &ZipArchive) -> Result<Vec<Value>, String> {
    let xml = zip
        .read_text("word/document.xml")
        .ok_or("無法讀取 Word 文件：找不到 word/document.xml")?;
    let rels = parse_rels(zip, "word/_rels/document.xml.rels", "word");
    let root = parse_xml(&xml);
    let mut bodies = Vec::new();
    root.descendants("body", &mut bodies);
    let body = bodies.first().copied().ok_or("無法讀取 Word 文件：找不到文件主體")?;
    let mut bb = BlockBuilder::new();
    for child in body.child_elements() {
        match child.local() {
            "p" => docx_paragraph(&mut bb, zip, &rels, child),
            "tbl" => {
                let rows = docx_table_rows(child);
                bb.table(rows);
            }
            "sectPr" => {}
            _ => {}
        }
    }
    Ok(bb.finish())
}

fn docx_paragraph(
    bb: &mut BlockBuilder,
    zip: &ZipArchive,
    rels: &HashMap<String, String>,
    p: &XmlNode,
) {
    let mut kind = "p";
    let mut is_list = false;
    if let Some(ppr) = p.find_child("pPr") {
        if let Some(style) = ppr.find_child("pStyle").and_then(|n| n.attr("val")) {
            let s = style.to_lowercase();
            if s.contains("heading1") || s.contains("title") || s == "1" {
                kind = "h1";
            } else if s.contains("heading2") || s == "2" {
                kind = "h2";
            } else if s.contains("heading3") || s.contains("heading") || s == "3" {
                kind = "h3";
            } else if s.contains("quote") {
                kind = "quote";
            } else if s.contains("list") {
                is_list = true;
            }
        }
        if ppr.find_child("numPr").is_some() {
            is_list = true;
        }
    }
    let text = p.text_of("t");
    if is_list && kind == "p" {
        kind = "li";
    }
    bb.text(kind, &text);
    // 段落內圖片（a:blip r:embed）
    let mut blips = Vec::new();
    p.descendants("blip", &mut blips);
    for blip in blips {
        if let Some(rid) = blip.attr("embed") {
            if let Some(path) = rels.get(rid) {
                bb.image(zip, path);
            }
        }
    }
}

fn docx_table_rows(tbl: &XmlNode) -> Vec<Vec<String>> {
    let mut rows = Vec::new();
    for tr in tbl.child_elements().filter(|n| n.local() == "tr") {
        let mut row = Vec::new();
        for tc in tr.child_elements().filter(|n| n.local() == "tc") {
            let mut paras = Vec::new();
            for p in tc.child_elements().filter(|n| n.local() == "p") {
                let t = p.text_of("t");
                if !t.trim().is_empty() {
                    paras.push(t.trim().to_string());
                }
            }
            // 巢狀表格文字併入儲存格
            let mut nested = Vec::new();
            tc.descendants("tbl", &mut nested);
            for nt in nested {
                for r in docx_table_rows(nt) {
                    paras.push(r.join(" | "));
                }
            }
            row.push(paras.join("\n"));
        }
        rows.push(row);
    }
    rows
}

/* ---------- xlsx ---------- */

fn xlsx_blocks(zip: &ZipArchive) -> Result<Vec<Value>, String> {
    let workbook = zip
        .read_text("xl/workbook.xml")
        .ok_or("無法讀取 Excel 檔案：找不到 xl/workbook.xml")?;
    let rels = parse_rels(zip, "xl/_rels/workbook.xml.rels", "xl");
    let shared: Vec<String> = match zip.read_text("xl/sharedStrings.xml") {
        Some(xml) => {
            let root = parse_xml(&xml);
            let mut sis = Vec::new();
            root.descendants("si", &mut sis);
            sis.iter().map(|si| si.text_of("t")).collect()
        }
        None => Vec::new(),
    };
    let date_styles = xlsx_date_styles(zip);
    let percent_styles = xlsx_percent_styles(zip);
    let root = parse_xml(&workbook);
    let mut sheets = Vec::new();
    root.descendants("sheet", &mut sheets);
    if sheets.is_empty() {
        return Err("Excel 檔案裡沒有工作表".into());
    }
    let mut bb = BlockBuilder::new();
    for (idx, sheet) in sheets.iter().enumerate() {
        let name = sheet.attr("name").unwrap_or("工作表").to_string();
        let path = sheet
            .attr("id")
            .and_then(|rid| rels.get(rid).cloned())
            .unwrap_or_else(|| format!("xl/worksheets/sheet{}.xml", idx + 1));
        if idx > 0 {
            bb.push(json!({ "kind": "pageBreak" }));
        }
        bb.text("h2", &name);
        match zip.read_text(&path) {
            Some(xml) => {
                let rows = xlsx_sheet_rows(&xml, &shared, &date_styles, &percent_styles);
                if rows.is_empty() {
                    bb.text("p", "（空白工作表）");
                } else {
                    bb.table(rows);
                }
            }
            None => bb.text("p", "（無法讀取此工作表）"),
        }
    }
    Ok(bb.finish())
}

fn xlsx_num_formats(zip: &ZipArchive) -> Vec<String> {
    // 回傳每個 cellXfs 索引對應的格式字串（內建格式以 id 表示）
    let mut formats = Vec::new();
    let xml = match zip.read_text("xl/styles.xml") {
        Some(x) => x,
        None => return formats,
    };
    let root = parse_xml(&xml);
    let mut custom: HashMap<String, String> = HashMap::new();
    let mut num_fmts = Vec::new();
    root.descendants("numFmt", &mut num_fmts);
    for nf in num_fmts {
        if let (Some(id), Some(code)) = (nf.attr("numFmtId"), nf.attr("formatCode")) {
            custom.insert(id.to_string(), code.to_string());
        }
    }
    let mut cell_xfs = Vec::new();
    root.descendants("cellXfs", &mut cell_xfs);
    if let Some(xfs) = cell_xfs.first() {
        for xf in xfs.child_elements().filter(|n| n.local() == "xf") {
            let id = xf.attr("numFmtId").unwrap_or("0").to_string();
            formats.push(custom.get(&id).cloned().unwrap_or(id));
        }
    }
    formats
}

fn xlsx_date_styles(zip: &ZipArchive) -> Vec<bool> {
    xlsx_num_formats(zip)
        .iter()
        .map(|f| {
            if let Ok(id) = f.parse::<u32>() {
                matches!(id, 14..=22 | 27..=36 | 45..=47 | 50 | 57)
            } else {
                let lower = f.to_lowercase();
                (lower.contains("yyyy") || lower.contains("yy") || lower.contains("dd"))
                    && !lower.contains('%')
            }
        })
        .collect()
}

fn xlsx_percent_styles(zip: &ZipArchive) -> Vec<bool> {
    xlsx_num_formats(zip)
        .iter()
        .map(|f| f == "9" || f == "10" || f.contains('%'))
        .collect()
}

fn excel_serial_to_date(serial: f64) -> String {
    // Excel 序號：1899-12-30 為 0（1900 閏年 bug 以此基準近似，1900-03-01 後正確）
    let days = serial.floor() as i64;
    let frac = serial - days as f64;
    let epoch_days = crate::der::civil_to_epoch(1899, 12, 30, 0, 0, 0) / 86400 + days;
    let iso = crate::der::epoch_to_iso(epoch_days * 86400);
    let date = &iso[..10];
    if frac > 0.00001 {
        let total_min = (frac * 1440.0).round() as i64;
        format!("{} {:02}:{:02}", date, total_min / 60, total_min % 60)
    } else {
        date.to_string()
    }
}

fn column_index(cell_ref: &str) -> usize {
    let mut idx = 0usize;
    for c in cell_ref.chars() {
        if c.is_ascii_alphabetic() {
            idx = idx * 26 + (c.to_ascii_uppercase() as usize - 'A' as usize + 1);
        } else {
            break;
        }
    }
    idx.saturating_sub(1)
}

fn xlsx_sheet_rows(
    xml: &str,
    shared: &[String],
    date_styles: &[bool],
    percent_styles: &[bool],
) -> Vec<Vec<String>> {
    let root = parse_xml(xml);
    let mut sheet_data = Vec::new();
    root.descendants("sheetData", &mut sheet_data);
    let mut rows = Vec::new();
    if let Some(data) = sheet_data.first() {
        for row_node in data.child_elements().filter(|n| n.local() == "row") {
            let mut row: Vec<String> = Vec::new();
            for cell in row_node.child_elements().filter(|n| n.local() == "c") {
                let col = cell.attr("r").map(column_index).unwrap_or(row.len());
                if col >= MAX_TABLE_COLS {
                    continue;
                }
                while row.len() <= col {
                    row.push(String::new());
                }
                let cell_type = cell.attr("t").unwrap_or("");
                let style_idx: Option<usize> =
                    cell.attr("s").and_then(|s| s.parse().ok());
                let value = match cell_type {
                    "s" => cell
                        .find_child("v")
                        .and_then(|v| v.text_of("v").parse::<usize>().ok()
                            .or_else(|| v.children.iter().find_map(|c| match c {
                                XmlChild::Text(t) => t.trim().parse().ok(),
                                _ => None,
                            })))
                        .and_then(|i| shared.get(i).cloned())
                        .unwrap_or_default(),
                    "inlineStr" => cell
                        .find_child("is")
                        .map(|is| is.text_of("t"))
                        .unwrap_or_default(),
                    "str" | "e" => cell_raw_value(cell),
                    "b" => {
                        if cell_raw_value(cell) == "1" { "TRUE".into() } else { "FALSE".into() }
                    }
                    _ => {
                        let raw = cell_raw_value(cell);
                        if let Ok(num) = raw.parse::<f64>() {
                            if style_idx.map(|i| date_styles.get(i).copied().unwrap_or(false)).unwrap_or(false) {
                                excel_serial_to_date(num)
                            } else if style_idx.map(|i| percent_styles.get(i).copied().unwrap_or(false)).unwrap_or(false) {
                                format!("{}%", trim_number(num * 100.0))
                            } else {
                                trim_number(num)
                            }
                        } else {
                            raw
                        }
                    }
                };
                row[col] = value;
            }
            rows.push(row);
        }
    }
    rows
}

fn cell_raw_value(cell: &XmlNode) -> String {
    match cell.find_child("v") {
        Some(v) => v
            .children
            .iter()
            .filter_map(|c| match c {
                XmlChild::Text(t) => Some(t.clone()),
                _ => None,
            })
            .collect::<String>()
            .trim()
            .to_string(),
        None => String::new(),
    }
}

fn trim_number(n: f64) -> String {
    if n == n.trunc() && n.abs() < 1e15 {
        format!("{}", n as i64)
    } else {
        let s = format!("{:.10}", n);
        s.trim_end_matches('0').trim_end_matches('.').to_string()
    }
}

/* ---------- pptx ---------- */

fn pptx_blocks(zip: &ZipArchive) -> Result<Vec<Value>, String> {
    // 投影片順序：presentation.xml 的 sldIdLst，找不到時依檔名編號
    let mut slide_paths: Vec<String> = Vec::new();
    if let Some(pres) = zip.read_text("ppt/presentation.xml") {
        let rels = parse_rels(zip, "ppt/_rels/presentation.xml.rels", "ppt");
        let root = parse_xml(&pres);
        let mut sld_ids = Vec::new();
        root.descendants("sldId", &mut sld_ids);
        for sld in sld_ids {
            if let Some(path) = sld.attr("id").and_then(|rid| rels.get(rid)) {
                slide_paths.push(path.clone());
            }
        }
    }
    if slide_paths.is_empty() {
        let mut numbered: Vec<(usize, String)> = zip
            .names()
            .iter()
            .filter_map(|name| {
                let rest = name.strip_prefix("ppt/slides/slide")?.strip_suffix(".xml")?;
                rest.parse::<usize>().ok().map(|n| (n, name.to_string()))
            })
            .collect();
        numbered.sort();
        slide_paths = numbered.into_iter().map(|(_, p)| p).collect();
    }
    if slide_paths.is_empty() {
        return Err("無法讀取 PowerPoint 檔案：找不到投影片".into());
    }
    let mut bb = BlockBuilder::new();
    for (idx, path) in slide_paths.iter().enumerate() {
        if idx > 0 {
            bb.push(json!({ "kind": "pageBreak" }));
        }
        bb.text("p", &format!("第 {} 張 / 共 {} 張", idx + 1, slide_paths.len()));
        let xml = match zip.read_text(path) {
            Some(x) => x,
            None => continue,
        };
        let slide_file = path.rsplit('/').next().unwrap_or(path);
        let rels = parse_rels(
            zip,
            &format!("ppt/slides/_rels/{}.rels", slide_file),
            "ppt/slides",
        );
        let root = parse_xml(&xml);
        let mut first_para = true;
        pptx_walk(&mut bb, zip, &rels, &root, &mut first_para);
        if first_para {
            bb.text("p", "（此張投影片沒有可擷取的文字）");
        }
    }
    Ok(bb.finish())
}

fn pptx_walk(
    bb: &mut BlockBuilder,
    zip: &ZipArchive,
    rels: &HashMap<String, String>,
    node: &XmlNode,
    first_para: &mut bool,
) {
    for child in node.child_elements() {
        match child.local() {
            "tbl" => {
                let mut rows = Vec::new();
                for tr in child.child_elements().filter(|n| n.local() == "tr") {
                    let mut row = Vec::new();
                    for tc in tr.child_elements().filter(|n| n.local() == "tc") {
                        let mut paras = Vec::new();
                        tc.descendants("p", &mut paras);
                        let texts: Vec<String> = paras
                            .iter()
                            .map(|p| p.text_of("t").trim().to_string())
                            .filter(|t| !t.is_empty())
                            .collect();
                        row.push(texts.join("\n"));
                    }
                    rows.push(row);
                }
                bb.table(rows);
                *first_para = false;
            }
            "p" if child.name.starts_with("a:") => {
                let text = child.text_of("t");
                if !text.trim().is_empty() {
                    if *first_para {
                        bb.text("slideTitle", &text);
                        *first_para = false;
                    } else {
                        bb.text("p", &text);
                    }
                }
                let mut blips = Vec::new();
                child.descendants("blip", &mut blips);
                for blip in blips {
                    if let Some(path) = blip.attr("embed").and_then(|rid| rels.get(rid)) {
                        bb.image(zip, path);
                    }
                }
            }
            "blip" => {
                if let Some(path) = child.attr("embed").and_then(|rid| rels.get(rid)) {
                    bb.image(zip, path);
                }
            }
            _ => pptx_walk(bb, zip, rels, child, first_para),
        }
    }
}

/* ---------- csv / md / txt ---------- */

pub fn parse_csv(text: &str) -> Vec<Vec<String>> {
    let src = text.strip_prefix('\u{feff}').unwrap_or(text);
    let first_line = src.lines().next().unwrap_or("");
    let delimiter = if first_line.matches('\t').count() > first_line.matches(',').count() {
        '\t'
    } else {
        ','
    };
    let mut rows = Vec::new();
    let mut row: Vec<String> = Vec::new();
    let mut field = String::new();
    let mut in_quotes = false;
    let mut chars = src.chars().peekable();
    while let Some(ch) = chars.next() {
        if in_quotes {
            if ch == '"' {
                if chars.peek() == Some(&'"') {
                    field.push('"');
                    chars.next();
                } else {
                    in_quotes = false;
                }
            } else {
                field.push(ch);
            }
        } else if ch == '"' && field.is_empty() {
            in_quotes = true;
        } else if ch == delimiter {
            row.push(std::mem::take(&mut field));
        } else if ch == '\n' || ch == '\r' {
            if ch == '\r' && chars.peek() == Some(&'\n') {
                chars.next();
            }
            row.push(std::mem::take(&mut field));
            rows.push(std::mem::take(&mut row));
        } else {
            field.push(ch);
        }
    }
    if !field.is_empty() || !row.is_empty() {
        row.push(field);
        rows.push(row);
    }
    rows
}

fn strip_md_inline(text: &str) -> String {
    let mut s = text.to_string();
    // 連結/圖片保留文字
    loop {
        let replaced = replace_md_link(&s);
        if replaced == s {
            break;
        }
        s = replaced;
    }
    s.replace("**", "")
        .replace("__", "")
        .replace("~~", "")
        .replace('`', "")
        .replace('*', "")
}

fn replace_md_link(s: &str) -> String {
    if let Some(open) = s.find("](") {
        if let Some(close_rel) = s[open..].find(')') {
            let close = open + close_rel;
            if let Some(bracket) = s[..open].rfind('[') {
                let label = &s[bracket + 1..open];
                let start = if bracket > 0 && s.as_bytes()[bracket - 1] == b'!' {
                    bracket - 1
                } else {
                    bracket
                };
                return format!("{}{}{}", &s[..start], label, &s[close + 1..]);
            }
        }
    }
    s.to_string()
}

pub fn markdown_blocks(text: &str) -> Vec<Value> {
    let src = text.strip_prefix('\u{feff}').unwrap_or(text).replace("\r\n", "\n");
    let lines: Vec<&str> = src.lines().collect();
    let mut bb = BlockBuilder::new();
    let mut i = 0usize;
    while i < lines.len() {
        let line = lines[i];
        let trimmed = line.trim();
        if trimmed.is_empty() {
            i += 1;
            continue;
        }
        if trimmed.starts_with("```") {
            let mut buf = Vec::new();
            i += 1;
            while i < lines.len() && !lines[i].trim().starts_with("```") {
                buf.push(lines[i]);
                i += 1;
            }
            i += 1;
            bb.push(json!({ "kind": "pre", "text": buf.join("\n") }));
            continue;
        }
        if let Some(rest) = trimmed.strip_prefix('#') {
            let level = 1 + rest.chars().take_while(|c| *c == '#').count();
            let heading = rest.trim_start_matches('#').trim().trim_end_matches('#').trim();
            let kind = match level {
                1 => "h1",
                2 => "h2",
                _ => "h3",
            };
            bb.text(kind, &strip_md_inline(heading));
            i += 1;
            continue;
        }
        if trimmed.len() >= 3
            && trimmed.chars().all(|c| c == '-' || c == '*' || c == '_')
        {
            bb.push(json!({ "kind": "hr" }));
            i += 1;
            continue;
        }
        // 表格
        if trimmed.contains('|')
            && i + 1 < lines.len()
            && lines[i + 1].contains('-')
            && lines[i + 1].trim().chars().all(|c| "|:- ".contains(c))
        {
            let mut rows = vec![split_md_row(trimmed)];
            i += 2;
            while i < lines.len() && lines[i].contains('|') && !lines[i].trim().is_empty() {
                rows.push(split_md_row(lines[i].trim()));
                i += 1;
            }
            bb.table(
                rows.into_iter()
                    .map(|r| r.into_iter().map(|c| strip_md_inline(&c)).collect())
                    .collect(),
            );
            continue;
        }
        if let Some(rest) = trimmed.strip_prefix('>') {
            let mut buf = vec![rest.trim().to_string()];
            i += 1;
            while i < lines.len() {
                if let Some(r) = lines[i].trim().strip_prefix('>') {
                    buf.push(r.trim().to_string());
                    i += 1;
                } else {
                    break;
                }
            }
            bb.text("quote", &strip_md_inline(&buf.join(" ")));
            continue;
        }
        if is_md_list_item(trimmed) {
            while i < lines.len() && is_md_list_item(lines[i].trim()) {
                let item = md_list_text(lines[i].trim());
                bb.text("li", &strip_md_inline(&item));
                i += 1;
            }
            continue;
        }
        let mut buf = vec![trimmed.to_string()];
        i += 1;
        while i < lines.len() && !lines[i].trim().is_empty() {
            buf.push(lines[i].trim().to_string());
            i += 1;
        }
        bb.text("p", &strip_md_inline(&buf.join(" ")));
    }
    bb.finish()
}

fn split_md_row(line: &str) -> Vec<String> {
    let s = line.trim().trim_start_matches('|').trim_end_matches('|');
    s.split('|').map(|c| c.trim().replace("\\|", "|")).collect()
}

fn is_md_list_item(trimmed: &str) -> bool {
    let t = trimmed;
    (t.starts_with("- ") || t.starts_with("* ") || t.starts_with("+ "))
        || {
            let digits: usize = t.chars().take_while(|c| c.is_ascii_digit()).count();
            digits > 0
                && t.len() > digits + 1
                && (t.as_bytes()[digits] == b'.' || t.as_bytes()[digits] == b')')
                && t.as_bytes()[digits + 1] == b' '
        }
}

fn md_list_text(trimmed: &str) -> String {
    if trimmed.len() > 2 && ["- ", "* ", "+ "].contains(&&trimmed[..2]) {
        return trimmed[2..].to_string();
    }
    let digits: usize = trimmed.chars().take_while(|c| c.is_ascii_digit()).count();
    trimmed[digits + 2..].to_string()
}

pub fn text_blocks(text: &str) -> Vec<Value> {
    let src = text.strip_prefix('\u{feff}').unwrap_or(text).replace("\r\n", "\n");
    let mut bb = BlockBuilder::new();
    for para in src.split("\n\n") {
        let t = para.trim();
        if !t.is_empty() {
            bb.push(json!({ "kind": "p", "text": t }));
        }
    }
    bb.finish()
}

/* ---------- HTML -> blocks（網頁轉 PDF 內建路徑） ---------- */

pub fn html_to_blocks(html: &str) -> (String, Vec<Value>) {
    let title = extract_html_title(html);
    // 移除 script/style/head
    let mut cleaned = html.to_string();
    for tag in ["script", "style", "head", "noscript", "svg"] {
        cleaned = strip_html_section(&cleaned, tag);
    }
    let mut bb = BlockBuilder::new();
    let mut current = String::new();
    let mut current_kind = "p";
    let mut table_rows: Vec<Vec<String>> = Vec::new();
    let mut current_row: Vec<String> = Vec::new();
    let mut in_table = 0usize;
    let bytes = cleaned.as_bytes();
    let mut i = 0usize;
    let flush = |bb: &mut BlockBuilder, current: &mut String, kind: &str| {
        let text = collapse_ws(&decode_entities(current));
        if !text.is_empty() {
            bb.text(kind, &text);
        }
        current.clear();
    };
    while i < bytes.len() {
        if bytes[i] == b'<' {
            let end = match cleaned[i..].find('>') {
                Some(p) => i + p,
                None => break,
            };
            let tag_inner = cleaned[i + 1..end].trim().to_lowercase();
            i = end + 1;
            let closing = tag_inner.starts_with('/');
            let name: String = tag_inner
                .trim_start_matches('/')
                .chars()
                .take_while(|c| c.is_ascii_alphanumeric())
                .collect();
            match name.as_str() {
                "h1" | "h2" | "h3" | "h4" | "h5" | "h6" => {
                    if closing {
                        flush(&mut bb, &mut current, current_kind);
                        current_kind = "p";
                    } else {
                        flush(&mut bb, &mut current, current_kind);
                        current_kind = match name.as_str() {
                            "h1" => "h1",
                            "h2" => "h2",
                            _ => "h3",
                        };
                    }
                }
                "p" | "div" | "section" | "article" | "header" | "footer" | "main"
                | "blockquote" | "pre" | "li" => {
                    flush(&mut bb, &mut current, current_kind);
                    current_kind = match name.as_str() {
                        "blockquote" => "quote",
                        "pre" => "pre",
                        "li" => "li",
                        _ => "p",
                    };
                    if closing {
                        current_kind = "p";
                    }
                }
                "br" => current.push('\n'),
                "table" => {
                    if closing {
                        if in_table > 0 {
                            in_table -= 1;
                        }
                        if in_table == 0 && !table_rows.is_empty() {
                            bb.table(std::mem::take(&mut table_rows));
                        }
                    } else {
                        flush(&mut bb, &mut current, current_kind);
                        in_table += 1;
                    }
                }
                "tr" => {
                    if closing && in_table > 0 {
                        if !current_row.is_empty() {
                            table_rows.push(std::mem::take(&mut current_row));
                        }
                    }
                }
                "td" | "th" => {
                    if closing && in_table > 0 {
                        current_row.push(collapse_ws(&decode_entities(&current)));
                        current.clear();
                    }
                }
                "img" => {
                    if let Some(alt) = html_attr(&tag_inner, "alt") {
                        if !alt.trim().is_empty() {
                            flush(&mut bb, &mut current, current_kind);
                            bb.text("p", &format!("（圖片：{}）", alt.trim()));
                        }
                    }
                }
                _ => {}
            }
        } else {
            let next = cleaned[i..].find('<').map(|p| i + p).unwrap_or(bytes.len());
            current.push_str(&cleaned[i..next]);
            current.push(' ');
            i = next;
        }
    }
    flush(&mut bb, &mut current, current_kind);
    if !table_rows.is_empty() {
        bb.table(table_rows);
    }
    (title, bb.finish())
}

fn extract_html_title(html: &str) -> String {
    let lower = html.to_lowercase();
    if let Some(start) = lower.find("<title") {
        if let Some(gt) = lower[start..].find('>') {
            let content_start = start + gt + 1;
            if let Some(end) = lower[content_start..].find("</title>") {
                return collapse_ws(&decode_entities(&html[content_start..content_start + end]));
            }
        }
    }
    String::new()
}

fn strip_html_section(html: &str, tag: &str) -> String {
    let lower = html.to_lowercase();
    let open = format!("<{}", tag);
    let close = format!("</{}>", tag);
    let mut out = String::new();
    let mut rest = html;
    let mut rest_lower = lower.as_str();
    loop {
        match rest_lower.find(&open) {
            Some(start) => {
                out.push_str(&rest[..start]);
                match rest_lower[start..].find(&close) {
                    Some(end_rel) => {
                        let after = start + end_rel + close.len();
                        rest = &rest[after..];
                        rest_lower = &rest_lower[after..];
                    }
                    None => break,
                }
            }
            None => {
                out.push_str(rest);
                break;
            }
        }
    }
    out
}

fn html_attr(tag_inner: &str, attr: &str) -> Option<String> {
    let needle = format!("{}=", attr);
    let pos = tag_inner.find(&needle)?;
    let rest = &tag_inner[pos + needle.len()..];
    let mut chars = rest.chars();
    match chars.next() {
        Some(q @ ('"' | '\'')) => {
            let end = rest[1..].find(q)?;
            Some(decode_entities(&rest[1..1 + end]))
        }
        _ => Some(rest.split_whitespace().next().unwrap_or("").to_string()),
    }
}

pub fn collapse_ws(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

/* ---------- LibreOffice 路徑 ---------- */

pub fn find_libreoffice() -> Option<PathBuf> {
    util::find_program(
        "PDF_EDITOR_SOFFICE",
        &["soffice", "soffice.exe", "libreoffice", "libreoffice.exe"],
        &[
            "%ProgramFiles%\\LibreOffice\\program\\soffice.exe",
            "%ProgramFiles(x86)%\\LibreOffice\\program\\soffice.exe",
            "/Applications/LibreOffice.app/Contents/MacOS/soffice",
            "/usr/bin/soffice",
            "/usr/lib/libreoffice/program/soffice",
        ],
    )
}

fn libreoffice_convert(
    soffice: &PathBuf,
    name: &str,
    bytes: &[u8],
) -> Result<Vec<u8>, String> {
    let dir = util::temp_dir("office")?;
    let result = (|| {
        let safe_name = util::sanitize_file_name(name);
        let input = dir.join(&safe_name);
        std::fs::write(&input, bytes).map_err(|e| format!("寫入暫存檔失敗：{}", e))?;
        let profile = dir.join("profile");
        let profile_url = format!(
            "file:///{}",
            profile.to_string_lossy().replace('\\', "/").trim_start_matches('/')
        );
        let args: Vec<String> = vec![
            "--headless".into(),
            "--norestore".into(),
            "--nologo".into(),
            format!("-env:UserInstallation={}", profile_url),
            "--convert-to".into(),
            "pdf".into(),
            "--outdir".into(),
            dir.to_string_lossy().into_owned(),
            input.to_string_lossy().into_owned(),
        ];
        let out = util::run_with_timeout(soffice, &args, Duration::from_secs(180))?;
        // 找產出的 PDF（stem.pdf 或目錄內任一 pdf）
        let stem = PathBuf::from(&safe_name)
            .file_stem()
            .map(|s| s.to_string_lossy().into_owned())
            .unwrap_or_default();
        let expected = dir.join(format!("{}.pdf", stem));
        let pdf_path = if expected.exists() {
            Some(expected)
        } else {
            std::fs::read_dir(&dir).ok().and_then(|rd| {
                rd.flatten()
                    .map(|e| e.path())
                    .find(|p| p.extension().map(|e| e == "pdf").unwrap_or(false))
            })
        };
        match pdf_path {
            Some(p) => {
                let data = std::fs::read(&p)
                    .map_err(|e| format!("讀取轉換結果失敗：{}", e))?;
                if data.starts_with(b"%PDF-") {
                    Ok(data)
                } else {
                    Err("LibreOffice 轉換結果不是 PDF".into())
                }
            }
            None => Err(format!(
                "LibreOffice 轉換失敗：{}",
                String::from_utf8_lossy(&out.stderr).trim().chars().take(300).collect::<String>()
            )),
        }
    })();
    let _ = std::fs::remove_dir_all(&dir);
    result
}

/* ---------- 入口 ---------- */

pub fn builtin_blocks(name: &str, bytes: &[u8]) -> Result<Vec<Value>, String> {
    let ext = name.rsplit('.').next().unwrap_or("").to_lowercase();
    match ext.as_str() {
        "docx" | "xlsx" | "pptx" => {
            let zip = ZipArchive::open(bytes)?;
            match ext.as_str() {
                "docx" => docx_blocks(&zip),
                "xlsx" => xlsx_blocks(&zip),
                _ => pptx_blocks(&zip),
            }
        }
        "csv" => {
            let text = String::from_utf8_lossy(bytes).into_owned();
            let mut bb = BlockBuilder::new();
            bb.table(parse_csv(&text));
            Ok(bb.finish())
        }
        "md" | "markdown" => Ok(markdown_blocks(&String::from_utf8_lossy(bytes))),
        "txt" => Ok(text_blocks(&String::from_utf8_lossy(bytes))),
        "html" | "htm" => Ok(html_to_blocks(&String::from_utf8_lossy(bytes)).1),
        _ => Err(format!(
            "不支援的檔案格式：{}。支援 docx、xlsx、csv、pptx、md、txt；舊格式（doc/xls/ppt）與 odt/ods/odp 需安裝 LibreOffice 後轉換。",
            if ext.is_empty() { "（無副檔名）".into() } else { format!(".{}", ext) }
        )),
    }
}

fn stem_of(name: &str) -> String {
    PathBuf::from(name)
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "文件".into())
}

/// Office 轉 PDF：優先 LibreOffice，失敗/未安裝改內建解析。
/// 回傳 {engine:"libreoffice", base64, title, note} 或
/// {engine:"builtin", blocks, title, note}（前端排版成 PDF）。
pub fn office_to_pdf(name: &str, bytes: &[u8]) -> Result<Value, String> {
    office_to_pdf_with(name, bytes, find_libreoffice())
}

pub fn office_to_pdf_with(
    name: &str,
    bytes: &[u8],
    soffice: Option<PathBuf>,
) -> Result<Value, String> {
    let title = stem_of(name);
    let mut lo_error: Option<String> = None;
    if let Some(soffice) = soffice {
        match libreoffice_convert(&soffice, name, bytes) {
            Ok(pdf) => {
                return Ok(json!({
                    "engine": "libreoffice",
                    "base64": util::base64_encode(&pdf),
                    "title": title,
                    "note": "已用系統 LibreOffice 轉換，版面接近原檔。",
                }));
            }
            Err(e) => lo_error = Some(e),
        }
    }
    match builtin_blocks(name, bytes) {
        Ok(blocks) => Ok(json!({
            "engine": "builtin",
            "blocks": blocks,
            "title": title,
            "note": match lo_error {
                Some(e) => format!("LibreOffice 轉換未成功（{}），已改用內建轉換：{}", e, BUILTIN_NOTE),
                None => BUILTIN_NOTE.to_string(),
            },
        })),
        Err(builtin_err) => Err(match lo_error {
            Some(e) => format!("{}；內建轉換亦無法處理：{}", e, builtin_err),
            None => builtin_err,
        }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn crc32(data: &[u8]) -> u32 {
        let mut crc = 0xffff_ffffu32;
        for b in data {
            crc ^= *b as u32;
            for _ in 0..8 {
                crc = if crc & 1 != 0 { (crc >> 1) ^ 0xedb8_8320 } else { crc >> 1 };
            }
        }
        !crc
    }

    /// 組最小 ZIP（stored 或 deflate）供測試。
    fn make_zip(files: &[(&str, &[u8])], deflate: bool) -> Vec<u8> {
        let mut out = Vec::new();
        let mut central = Vec::new();
        for (name, data) in files {
            let offset = out.len();
            let (method, stored): (u16, Vec<u8>) = if deflate {
                let mut enc =
                    flate2::write::DeflateEncoder::new(Vec::new(), flate2::Compression::fast());
                enc.write_all(data).unwrap();
                (8, enc.finish().unwrap())
            } else {
                (0, data.to_vec())
            };
            out.extend_from_slice(&[0x50, 0x4b, 0x03, 0x04]);
            out.extend_from_slice(&20u16.to_le_bytes());
            out.extend_from_slice(&0u16.to_le_bytes());
            out.extend_from_slice(&method.to_le_bytes());
            out.extend_from_slice(&[0; 4]);
            out.extend_from_slice(&crc32(data).to_le_bytes());
            out.extend_from_slice(&(stored.len() as u32).to_le_bytes());
            out.extend_from_slice(&(data.len() as u32).to_le_bytes());
            out.extend_from_slice(&(name.len() as u16).to_le_bytes());
            out.extend_from_slice(&0u16.to_le_bytes());
            out.extend_from_slice(name.as_bytes());
            out.extend_from_slice(&stored);

            central.extend_from_slice(&[0x50, 0x4b, 0x01, 0x02]);
            central.extend_from_slice(&[0; 4]);
            central.extend_from_slice(&0u16.to_le_bytes());
            central.extend_from_slice(&method.to_le_bytes());
            central.extend_from_slice(&[0; 4]);
            central.extend_from_slice(&crc32(data).to_le_bytes());
            central.extend_from_slice(&(stored.len() as u32).to_le_bytes());
            central.extend_from_slice(&(data.len() as u32).to_le_bytes());
            central.extend_from_slice(&(name.len() as u16).to_le_bytes());
            central.extend_from_slice(&[0; 12]);
            central.extend_from_slice(&(offset as u32).to_le_bytes());
            central.extend_from_slice(name.as_bytes());
        }
        let central_offset = out.len();
        out.extend_from_slice(&central);
        out.extend_from_slice(&[0x50, 0x4b, 0x05, 0x06]);
        out.extend_from_slice(&[0; 4]);
        out.extend_from_slice(&(files.len() as u16).to_le_bytes());
        out.extend_from_slice(&(files.len() as u16).to_le_bytes());
        out.extend_from_slice(&(central.len() as u32).to_le_bytes());
        out.extend_from_slice(&(central_offset as u32).to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes());
        out
    }

    fn sample_docx() -> Vec<u8> {
        let document = r#"<?xml version="1.0"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<w:body>
<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>測試標題</w:t></w:r></w:p>
<w:p><w:r><w:t>第一段 &amp; 內容</w:t></w:r></w:p>
<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/></w:numPr></w:pPr><w:r><w:t>清單項目</w:t></w:r></w:p>
<w:tbl><w:tr><w:tc><w:p><w:r><w:t>甲</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>乙</w:t></w:r></w:p></w:tc></w:tr>
<w:tr><w:tc><w:p><w:r><w:t>1</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>2</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
</w:body></w:document>"#;
        let content_types = r#"<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>"#;
        let rels = r#"<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>"#;
        make_zip(
            &[
                ("[Content_Types].xml", content_types.as_bytes()),
                ("_rels/.rels", rels.as_bytes()),
                ("word/document.xml", document.as_bytes()),
            ],
            true,
        )
    }

    #[test]
    fn docx_builtin_blocks() {
        let blocks = builtin_blocks("測試.docx", &sample_docx()).unwrap();
        assert_eq!(blocks[0]["kind"], "h1");
        assert_eq!(blocks[0]["text"], "測試標題");
        assert_eq!(blocks[1]["text"], "第一段 & 內容");
        assert_eq!(blocks[2]["kind"], "li");
        assert_eq!(blocks[3]["kind"], "table");
        assert_eq!(blocks[3]["rows"][0][1], "乙");
    }

    #[test]
    fn xlsx_builtin_blocks() {
        let workbook = r#"<workbook xmlns:r="x"><sheets><sheet name="資料" sheetId="1" r:id="rId1"/></sheets></workbook>"#;
        let rels = r#"<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>"#;
        let shared = r#"<sst><si><t>名稱</t></si><si><t>數量</t></si></sst>"#;
        let sheet = r#"<worksheet><sheetData>
<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>
<row r="2"><c r="A2" t="inlineStr"><is><t>蘋果</t></is></c><c r="B2"><v>42</v></c><c r="C2" s="1"><v>0.25</v></c><c r="D2" s="2"><v>45658</v></c></row>
</sheetData></worksheet>"#;
        let styles = r#"<styleSheet><cellXfs count="3"><xf numFmtId="0"/><xf numFmtId="10"/><xf numFmtId="14"/></cellXfs></styleSheet>"#;
        let zip = make_zip(
            &[
                ("xl/workbook.xml", workbook.as_bytes()),
                ("xl/_rels/workbook.xml.rels", rels.as_bytes()),
                ("xl/sharedStrings.xml", shared.as_bytes()),
                ("xl/styles.xml", styles.as_bytes()),
                ("xl/worksheets/sheet1.xml", sheet.as_bytes()),
            ],
            true,
        );
        let blocks = builtin_blocks("表.xlsx", &zip).unwrap();
        assert_eq!(blocks[0]["text"], "資料");
        let rows = &blocks[1]["rows"];
        assert_eq!(rows[0][0], "名稱");
        assert_eq!(rows[1][0], "蘋果");
        assert_eq!(rows[1][1], "42");
        assert_eq!(rows[1][2], "25%");
        assert_eq!(rows[1][3], "2025-01-01");
    }

    #[test]
    fn pptx_builtin_blocks() {
        let slide = r#"<p:sld xmlns:p="x" xmlns:a="y"><p:cSld><p:spTree>
<p:sp><p:txBody><a:p><a:r><a:t>簡報標題</a:t></a:r></a:p><a:p><a:r><a:t>內文一行</a:t></a:r></a:p></p:txBody></p:sp>
</p:spTree></p:cSld></p:sld>"#;
        let zip = make_zip(&[("ppt/slides/slide1.xml", slide.as_bytes())], false);
        let blocks = builtin_blocks("簡報.pptx", &zip).unwrap();
        assert!(blocks.iter().any(|b| b["kind"] == "slideTitle" && b["text"] == "簡報標題"));
        assert!(blocks.iter().any(|b| b["text"] == "內文一行"));
    }

    #[test]
    fn csv_md_txt_html_blocks() {
        let blocks = builtin_blocks("a.csv", "甲,乙\n1,\"2,3\"\n".as_bytes()).unwrap();
        assert_eq!(blocks[0]["rows"][1][1], "2,3");
        let blocks = builtin_blocks("a.md", "# 標題\n\n- 項目一\n\n| 甲 | 乙 |\n|---|---|\n| 1 | 2 |\n".as_bytes()).unwrap();
        assert_eq!(blocks[0]["kind"], "h1");
        assert!(blocks.iter().any(|b| b["kind"] == "li"));
        assert!(blocks.iter().any(|b| b["kind"] == "table"));
        let blocks = builtin_blocks("a.txt", "第一段\n\n第二段".as_bytes()).unwrap();
        assert_eq!(blocks.len(), 2);
        let (title, blocks) = html_to_blocks(
            "<html><head><title>網頁標題</title><style>x</style></head><body><h1>大標</h1><p>內文 &amp; 更多</p><script>evil()</script><table><tr><td>甲</td><td>乙</td></tr></table></body></html>",
        );
        assert_eq!(title, "網頁標題");
        assert!(blocks.iter().any(|b| b["kind"] == "h1" && b["text"] == "大標"));
        assert!(blocks.iter().any(|b| b["kind"] == "table"));
        assert!(!blocks.iter().any(|b| b["text"].as_str().map(|t| t.contains("evil")).unwrap_or(false)));
    }

    #[test]
    fn office_builtin_when_no_libreoffice() {
        let r = office_to_pdf_with("測試.docx", &sample_docx(), None).unwrap();
        assert_eq!(r["engine"], "builtin");
        assert!(r["note"].as_str().unwrap().contains("內建轉換"));
        assert_eq!(r["title"], "測試");
    }

    #[test]
    fn office_libreoffice_path_if_installed() {
        // 本機裝有 LibreOffice 時實測 headless 轉換；未安裝環境跳過。
        if let Some(soffice) = find_libreoffice() {
            let r = office_to_pdf_with("測試.docx", &sample_docx(), Some(soffice)).unwrap();
            assert_eq!(r["engine"], "libreoffice", "note: {}", r["note"]);
            let pdf = util::base64_decode(r["base64"].as_str().unwrap()).unwrap();
            assert!(pdf.starts_with(b"%PDF-"));
        }
    }

    #[test]
    fn office_unsupported_format_guidance() {
        let err = office_to_pdf_with("舊.doc", b"not office", None).unwrap_err();
        assert!(err.contains("LibreOffice"), "{}", err);
    }
}
