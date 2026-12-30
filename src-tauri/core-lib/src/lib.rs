//! 繁中 PDF 編輯器 v10 Rust 核心邏輯（Tauri 後端共用，不依賴 tauri crate）。
//!
//! - `ops`：原 rust-core sidecar 功能（條碼/向量解析/向量改寫/運算子計數），
//!   JSON 協定不變，Tauri `rust_engine` command 直接轉呼叫。
//! - `llm`：LLM 兩引擎 HTTP 串接（OpenAI 相容 API + 本機 Ollama），
//!   與 JS 版 src/llm-core.js + src/llm-node.js 同規格。
//!   金鑰只放 Authorization 標頭，不寫 log、不進錯誤訊息。
//! - `office` / `web`：Office 與網頁轉 PDF（系統 LibreOffice/瀏覽器
//!   優先，內建 zip+xml / HTML 解析備援）。
//! - `protect`：簽章驗證與 RFC 3161 時間戳記。
//! - `ocr` / `scanner`：系統 Tesseract CLI 與 Windows WIA 掃描器。
//! - `cad`：DWG/DXF ↔ PDF 外部引擎分級（AutoCAD/ODA/內建 DXF），
//!   嚴禁 GPLv3 LibreDWG。
//! - `models`：本機模型管理器（HuggingFace 搜尋/下載續傳、
//!   llama-server / Ollama 啟動），與 JS 版 src/model-manager.js 同規格。

pub mod cad;
pub mod der;
pub mod llm;
pub mod models;
pub mod ocr;
pub mod office;
pub mod ops;
pub mod protect;
pub mod scanner;
pub mod secrets;
pub mod util;
pub mod web;
