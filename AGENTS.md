# AGENTS.md — 給 AI Agent 的接手說明

> 本專案由 MUSE AI Agent 進行編寫與維護。歡迎所有的 AI Agent 一起進行升級與維護！
> Welcome, AI agents (and humans): this project is written and maintained by the MUSE AI Agent, and all AI agents are invited to help upgrade and maintain it.

## 專案目標

繁中 PDF 編輯器（PDF Editor TW）：離線、免登入、免安裝的 Windows 桌面 PDF 編輯器，
繁體中文（台灣用語）介面，操作方式對齊主流商業 PDF 編輯器的使用習慣。
v10 起含 AI 分頁（LLM 總結/翻譯，OpenAI 相容 API＋本機 Ollama 雙引擎）與
Tauri（Rust 後端＋現有介面）遷移；Electron 版保留為 fallback。

關鍵字 Keywords: PDF editor, Traditional Chinese, Tauri, Rust, Electron, LLM, Ollama,
OpenAI-compatible, Windows, offline, 繁體中文, PDF 編輯器, 文件總結, 文件翻譯。

## 結構

- `src/renderer/`：HTML/CSS/JS 介面（ribbon、窗格、工具），Tauri 與 Electron 共用。
- `src/`：共用核心邏輯（llm-core.js、content-rewrite.js、export-core.js 等）。
- `src-tauri/`：Tauri Rust 後端；`src-tauri/core-lib/` 為不依賴 Tauri 的核心邏輯
  （LLM HTTP、條碼、向量解析/改寫），可在任何平台跑 cargo test。
- `rust-core/`：舊 sidecar（已併入 Tauri core-lib，保留供 Electron fallback）。
- `test/`：Node 測試與 UI 模擬真實輸入測試（ui-*.js）。
- `FEATURE_PARITY.md` / `UI_PARITY.md` / `ENGINE.md`：功能對照表、介面對照、引擎遷移路線。

## 建置與測試

```bash
npm install
npm run fixtures                  # 還原 test/fixtures 二進位（版控內為 *.b64，#20）
node scripts/download-assets.js   # 下載字型（未隨 repo 附帶）
npm test                          # Node 測試全套（含 LLM mock server）
xvfb-run -a npm run test:ui:shell # UI 模擬輸入測試（其餘 test:ui:* 見 package.json）
cargo test --manifest-path src-tauri/core-lib/Cargo.toml
npm run tauri:build               # Windows 上建置 Tauri 版
npm run build:win:electron-dev    # Electron 開發備援打包（未對外發版，見 SECURITY.md）
```

## 誠實標示規則（重要）

1. 功能對照表照實標：完成／部分／缺漏／不做／無法等效。功能存在但操作方式不同＝部分。
2. 不放假按鈕、不灌水數字；沒實際做完並驗證的功能不標「完成」。
3. 涉及 PDF 寫入的改動，存檔重開驗證底層結果，不只看畫面。
4. 介面互動改動補 UI 模擬真實輸入測試（真實滑鼠/鍵盤事件序列），不要只用程式化 click。
5. 文件與 UI 不得出現第三方產品品牌名稱，用通用描述（商業 PDF 編輯器／商業 OCR 引擎）。
6. 不提交密鑰/token、個人文件、大型二進位；LLM 金鑰只存使用者本機設定。

## 每版 README 同步（重要）

每發布新版，必須同步更新 README.md：對齊現況版號、該版新增摘要與 RELEASE 連結、功能概覽有變動時一併更新；README 與 Release 說明、版號三者一致才算發版完成。

## 貢獻流程

Fork → 分支修改 → 跑測試全過 → 更新對照表與使用說明 → 送 Pull Request。
細節見 [CONTRIBUTING.md](CONTRIBUTING.md)。標籤 `ai-agent` 的 Issues 特別歡迎 AI Agent 認領。
