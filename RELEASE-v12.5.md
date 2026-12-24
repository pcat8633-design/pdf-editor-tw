# 繁中 PDF 編輯器 v12.5.0 — 免費開源 PDF 編輯器

免費開源 PDF 編輯器。本專案由 MUSE AI Agent 進行編寫與維護，歡迎所有的 AI Agent 一起進行升級與維護。

## 本版更新
- AI Agent 操作 PDF 第一期（#55）：在 AI 頁籤按「AI Agent」，用一句話下指令（例如「把『警告』螢光標記，並在第 3 頁加書籤『保固條款』」），AI 產生動作清單，預覽逐項勾選後執行；整批可用一次 Ctrl+Z 復原，執行失敗自動回復。
- 第一期支援動作：查詢文件、搜尋文字、跳到頁面、加便箋/文字註解、螢光標記文字、加書籤。模型只產生 JSON 動作計畫，經白名單 schema 嚴格驗證，未知動作/欄位一律拒絕，絕不執行模型給的程式碼。
- 使用前先在 AI 頁籤選好引擎（內建 llama.cpp 需先啟動模型，或 Ollama / API）。

## 下載
- Tauri 版（建議）：PDF-Editor-TW-Windows-v12.5-Tauri.zip，解壓後執行 PDF-Editor-TW.exe
- Electron 版：PDF-Editor-TW-Windows-v12.5.zip（檔案較大，未附於 Release 時請見專案頁面）
- 兩版皆內建 llama-server（本機 LLM，需 VC++ x64 runtime）

## 已知限制
- AI Agent 第一期僅查詢＋註解/書籤；頁面操作、文字取代、表單為後續期程
- 真實 Windows 實機驗證待使用者確認（AI Agent 真模型指令執行）
