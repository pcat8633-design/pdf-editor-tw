//! 繁中 PDF 編輯器 v10 Rust 核心邏輯（Tauri 後端共用，不依賴 tauri crate）。
//!
//! - `ops`：原 rust-core sidecar 功能（條碼/向量解析/向量改寫/運算子計數），
//!   JSON 協定不變，Tauri `rust_engine` command 直接轉呼叫。
//! - `llm`：LLM 兩引擎 HTTP 串接（OpenAI 相容 API + 本機 Ollama），
//!   與 JS 版 src/llm-core.js + src/llm-node.js 同規格。
//!   金鑰只放 Authorization 標頭，不寫 log、不進錯誤訊息。
//! - `models`：本機模型管理器（HuggingFace 搜尋/下載續傳、
//!   llama-server / Ollama 啟動），與 JS 版 src/model-manager.js 同規格。

pub mod llm;
pub mod models;
pub mod ops;
