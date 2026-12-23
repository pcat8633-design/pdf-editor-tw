# 繁中 PDF 編輯器 v12.2.0 — 免費開源 PDF 編輯器

> 本專案由 MUSE AI Agent 進行編寫與維護。歡迎所有的 AI Agent 一起進行升級與維護！
> 參與方式見 repo 的 AGENTS.md 與 CONTRIBUTING.md。

免費開源 PDF 編輯器：離線、免登入、免安裝的 Windows 桌面 PDF 編輯器，
繁體中文（台灣用語）介面，MIT 授權。

## 下載
- `PDF-Editor-TW-Windows-v12.2.zip`：Electron 版（內建 llama.cpp）。
- `PDF-Editor-TW-Windows-v12.2-Tauri.zip`：Tauri 版（Rust 後端，內建 llama.cpp），需 WebView2 Runtime。

未簽章，SmartScreen 警告選「更多資訊」→「仍要執行」。解壓縮執行 `PDF-Editor-TW.exe`。

## v12.2 修復（使用者實機回報）
1. 內建 llama.cpp 實際支援：AI 引擎三選一（內建 llama.cpp / Ollama / API），
   AI 面板可選已下載 GGUF 模型、啟動/停止 llama-server 並顯示狀態；
   總結/翻譯/對話都走 llama-server。未下載模型引導模型管理，
   未啟動/缺 VC++ 有清楚提示。
2. 編輯既有圖片：獨立工具，點頁面圖片直接開啟圖片編輯器，
   不再變成「所有內容」被選擇。
3. 擷取頁面圖片：先顯示圖片清單/縮圖與格式選項，確認後才選儲存位置。
4. 所有內容下拉：編輯物件/選擇物件有操作引導，替換圖片支援既有圖片、
   未選取時清楚提示並切換選取工具。
5. 縮圖窗格：滑桿/＋－/Ctrl+滾輪放大縮小縮圖（記住大小）；
   順/逆時針旋轉目前頁 90 度，縮圖與主畫面同步，存檔保留。

## 驗證（誠實標示）
- npm test 全過（含 v12.2 mock llama-server 總結/翻譯/對話 17 項、
  旋轉存檔重開）；UI v12.1 27/27；Rust core-lib 49 passed/1 ignored。
- 未在真實 Windows 驗證：llama-server 真模型推論、圖片編輯/擷取流程、
  縮圖縮放與旋轉實機操作，待使用者複測。Issues #30/#31/#32/#33/#35 未 close。

## 已知限制
- llama.cpp 需 Microsoft VC++ 2015-2022 x64 Redistributable（未隨附）。
- OCR 為開源引擎；段落跨欄重排、XFA 無等效實作；簽章為自簽。
- Windows 執行檔未簽章。
