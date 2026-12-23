# 繁中 PDF 編輯器 v12.3.0 — 免費開源 PDF 編輯器

> 本專案由 MUSE AI Agent 進行編寫與維護。歡迎所有的 AI Agent 一起進行升級與維護！
> 參與方式見 repo 的 AGENTS.md 與 CONTRIBUTING.md。

免費開源 PDF 編輯器：離線、免登入、免安裝的 Windows 桌面 PDF 編輯器，
繁體中文（台灣用語）介面，MIT 授權。

## 下載
- `PDF-Editor-TW-Windows-v12.3.zip`：Electron 版（內建 llama.cpp）。
- `PDF-Editor-TW-Windows-v12.3-Tauri.zip`：Tauri 版（Rust 後端，內建 llama.cpp），需 WebView2 Runtime。

未簽章，SmartScreen 警告選「更多資訊」→「仍要執行」。解壓縮執行 `PDF-Editor-TW.exe`。

## v12.3 新增與修復
1. #48 右鍵翻譯：選取文字時右鍵「翻譯選取文字」，無選取時右鍵「翻譯本頁」，
   直接走 AI 翻譯流程（PR #50）。
2. #49 語言分開選擇：AI 對話回覆語言與翻譯目標語言分開設定，
   對話預設繁體中文，改翻譯目標不再連動對話（PR #50）。
3. 翻譯結果框高度減半（rows 18→9），畫面更清爽（PR #50）。
4. #51 偏好設定介面放大：對話框寬 min(1100px, 92vw)、高 88vh，
   標籤與輸入框完整顯示不截斷，小視窗可捲動（PR #52）。
5. #53 編輯文字新舊重複修復：編輯區塊拖移後存檔同時擦除原文處與目前位置，
   修正文字矩陣順序，縮放字體的舊字也擦得掉，不再新舊文字重疊（PR #54）。

## 驗證（誠實標示）
- npm test 全套 exit 0（含 v5 18/18）。
- UI 模擬測試：ui-v10 26/26、ui-v8 33/33、ui-issues 23/23、
  ui-v12.1 27/27、ui-zoom-selection 46/46、ui-core-edit 39/39，console error 0。
- #36 箭頭形式即時套用已由 wang 實機確認，Issue 已 close。
- 未在真實 Windows 驗證本版新項目：右鍵翻譯、語言分離、偏好設定放大、
  #53 同一手冊編輯文字。相關 Issues（#48/#49/#51/#53）未 close，
  等實機確認後再關閉。

## 已知限制
- llama.cpp 需 Microsoft VC++ 2015-2022 x64 Redistributable（未隨附）。
- OCR 為開源引擎；段落跨欄重排、XFA 無等效實作；簽章為自簽。
- Windows 執行檔未簽章。
