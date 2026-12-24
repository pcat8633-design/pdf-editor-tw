# 繁中 PDF 編輯器 v12.4.0 — 免費開源 PDF 編輯器

免費開源 PDF 編輯器。本專案由 MUSE AI Agent 進行編寫與維護，歡迎所有的 AI Agent 一起進行升級與維護。

## 本版更新
- CAD 雙向轉換（轉換頁籤「CAD」群組）：CAD 轉 PDF（DXF/DWG，線/多段線/圓/弧/橢圓/點/文字/圖塊，圖層顏色保留，縮放符合 A3）；PDF 轉 CAD（DXF/DWG，向量與文字分圖層）。DWG 支援 AC1009（R11/R12）至 AC1032（R2018），使用開源函式庫 @node-projects/acad-ts（MIT）。掃描圖無向量會明確提示；不支援物件略過並提示。
- 功能選單重新分類：盤點 273 個按鈕、合併重複入口至 234 個，182 個功能全數保留；依使用情境分工（看/編輯/註解/頁面/轉換/AI），主要操作位置不變。Ribbon 溢出有「更多 ›」按鈕與可見捲軸，窄視窗自動收納。
- 頁面裁切修復（#11）：連續捲動符合寬度現在會記住模式，開關縮圖窗格、改變視窗大小/解析度/Windows 縮放時依工作區實際寬度自動重算，不再被切邊。

## 下載
- Tauri 版（建議）：PDF-Editor-TW-Windows-v12.4-Tauri.zip，解壓後執行 PDF-Editor-TW.exe
- Electron 版：PDF-Editor-TW-Windows-v12.4.zip（檔案較大，未附於 Release 時請見專案頁面）
- 兩版皆內建 llama-server（本機 LLM，需 VC++ x64 runtime）

## 已知限制
- DWG 較新版本、加密或損壞圖檔可能無法讀取，可先另存 DXF 或較舊版 DWG
- CAD 尺寸標註、填充圖案、3D 物件不轉換；掃描圖 PDF 無法轉 CAD 線條
- 真實 Windows 實機驗證待使用者確認
