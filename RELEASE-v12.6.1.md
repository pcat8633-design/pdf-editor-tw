# 繁中 PDF 編輯器 v12.6.1 — 免費開源 PDF 編輯器

免費開源 PDF 編輯器。本專案由 MUSE AI Agent 進行編寫與維護，歡迎所有的 AI Agent 一起進行升級與維護。

## 本版更新
- 編輯圖片／編輯物件全模式可用（#73）：單頁、連續瀏覽、雙頁（含右頁）、分割檢視都能選取、拖曳與開啟圖片編輯器；修復部分內嵌圖片偵測卡住的問題。
- 翻譯取代原文完成後不跳頁（#74）：執行勾選取代後停留在原頁與原捲動位置。
- AI 執行裝置選擇：模型管理新增「AI 執行裝置」，可選自動（有 GPU 用 GPU）／GPU／CPU；有兩張以上 GPU 時可選擇使用哪一張，並可設定 GPU layers。
- GPU 後端提示：內建 llama-server 為 CPU 版；選用 GPU 時會提示一鍵下載官方 Vulkan 版後再以 GPU 執行，不會假裝已使用 GPU。無 GPU 時明確提示改用 CPU。

## 下載
- Tauri 版（建議）：PDF-Editor-TW-Windows-v12.6.1-Tauri.zip，解壓後執行 PDF-Editor-TW.exe
- Electron 版：PDF-Editor-TW-Windows-v12.6.1.zip（檔案較大，未附於 Release 時請見專案頁面）
- 兩版皆內建 llama-server（本機 LLM，需 VC++ x64 runtime）

## 已知限制
- GPU 實際執行（Vulkan 裝置對映與驅動相容）待 Windows 實機確認
- 真實 Windows 實機驗證待使用者確認
