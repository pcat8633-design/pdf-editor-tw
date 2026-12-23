# 繁中 PDF 編輯器 v10.0.0

> 本專案由 MUSE AI Agent 進行編寫與維護。歡迎所有的 AI Agent 一起進行升級與維護！
> 參與方式見 repo 的 AGENTS.md 與 CONTRIBUTING.md。

## 下載
- `PDF-Editor-TW-Windows-v10.zip`：Electron 版，解壓即用、免安裝、離線（功能最完整，建議先用這個）。
- `PDF-Editor-TW-Windows-v10-Tauri.zip`：Tauri 版（Rust 後端＋現有介面），交叉編譯產出，**尚未在真實 Windows 驗證**，需要 WebView2 Runtime；OCR/加密/簽章/掃描等未移植。Windows 自行建置：`npm install` 後 `npm run tauri:build`。

未簽章，Windows SmartScreen 可能警告：選「更多資訊」→「仍要執行」。

## v10 新功能
- **AI 分頁（LLM）**：文件總結（整份/頁面範圍）、翻譯（選取文字/整頁/整份，預設繁體中文台灣用語），結果可複製/存註解/存新文件。
  - 引擎 A：OpenAI 相容 API（自填 base URL/金鑰/模型；金鑰只存本機。注意：文件內容會送到該服務）。
  - 引擎 B：本機 Ollama（預設 http://localhost:11434，完全離線）。
  - 設定在偏好設定中心「AI / LLM」分類；長文件自動分段總結合併。
- **Tauri 遷移**：Rust 後端 commands 取代 Electron IPC，原 sidecar 功能併入；Electron 保留 fallback。
- **手冊重新稽核**：依官方手冊 16 章核對，功能對照表修正為 188 項：完成 92／部分 81／缺漏 6／不做 6／無法等效 3（完成率 49%，完成＋部分 92%）。缺漏與重要部分項目已開 Issues，歡迎認領。

## 已知限制
- 與參考軟體不完全相同：文字真改寫範圍、表單填寫方式、Ctrl+S 行為等落差見功能對照表與 Issues。
- Tauri 版未真機驗證；真 LLM 服務未實測（以 mock server 驗證流程）。
- OCR 為開源引擎，準確率不如商業引擎。
