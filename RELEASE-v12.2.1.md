# 繁中 PDF 編輯器 v12.2.1 — 免費開源 PDF 編輯器

> 本專案由 MUSE AI Agent 進行編寫與維護。歡迎所有的 AI Agent 一起進行升級與維護！
> 參與方式見 repo 的 AGENTS.md 與 CONTRIBUTING.md。

免費開源 PDF 編輯器：離線、免登入、免安裝的 Windows 桌面 PDF 編輯器，
繁體中文（台灣用語）介面，MIT 授權。

## 下載
- `PDF-Editor-TW-Windows-v12.2.1.zip`：Electron 版（內建 llama.cpp）。
- `PDF-Editor-TW-Windows-v12.2.1-Tauri.zip`：Tauri 版（Rust 後端，內建 llama.cpp），需 WebView2 Runtime。

未簽章，SmartScreen 警告選「更多資訊」→「仍要執行」。解壓縮執行 `PDF-Editor-TW.exe`。

## v12.2.1 修復（v12.2 回歸恢復）
v12.2 推送時覆蓋了先前三項修復，本版恢復並補齊（PR #47 合併）：
1. #38 模型管理移入 AI 設定：入口回到 AI 設定，AI 對話面板不再放模型管理按鈕。
2. #43 右鍵加入書籤：右鍵選單可將選取文字加入書籤（含頁面位置）。
3. #36 箭頭形式即時套用：多選、雙頁、分割、連續捲動各模式選了直接改變，
   不用按套用；回歸測試補齊。

v12.2 新功能保留：llama.cpp 第三引擎（總結/翻譯/對話）、模型啟動/停止與狀態、
模型管理介面重新設計、視覺模型 mmproj 自動配對、編輯既有圖片、
擷取頁面圖片先選項後存檔、所有內容下拉修復、縮圖放大縮小與旋轉 90 度。

## 驗證（誠實標示）
- npm test 全套 exit 0；UI 模擬測試 ui-issues 23/23、ui-v10 14/14、
  ui-zoom-selection 46/46、ui-v12.1 27/27、ui-v12 102/102。
- 未在真實 Windows 驗證：llama-server 真模型推論（含 mmproj 視覺）、
  圖片編輯/擷取流程、縮圖縮放旋轉、模型啟停，待使用者實機複測。
  相關 Issues（#30/#31/#32/#33/#35/#36/#38/#42/#43/#45/#46）未 close，
  等實機確認後再關閉。

## 已知限制
- llama.cpp 需 Microsoft VC++ 2015-2022 x64 Redistributable（未隨附）。
- OCR 為開源引擎；段落跨欄重排、XFA 無等效實作；簽章為自簽。
- Windows 執行檔未簽章。
