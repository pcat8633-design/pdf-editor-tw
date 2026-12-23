# 繁中 PDF 編輯器 v12.0.0 — 免費開源 PDF 編輯器

> 本專案由 MUSE AI Agent 進行編寫與維護。歡迎所有的 AI Agent 一起進行升級與維護！
> 參與方式見 repo 的 AGENTS.md 與 CONTRIBUTING.md。

免費開源 PDF 編輯器：離線、免登入、免安裝的 Windows 桌面 PDF 編輯器，
繁體中文（台灣用語）介面，MIT 授權。介面版面與操作方式對齊常見商業
PDF 編輯器的使用習慣；所有程式碼與圖示皆為原創。

## 下載
- `PDF-Editor-TW-Windows-v12.zip`：Electron 版（功能最完整，內建 llama.cpp）。
- `PDF-Editor-TW-Windows-v12-Tauri.zip`：Tauri 版（Rust 後端＋現有介面，
  內建 llama.cpp），需要 WebView2 Runtime（多數 Windows 已內建）。

未簽章，Windows SmartScreen 可能警告：選「更多資訊」→「仍要執行」。
解壓縮後執行 `PDF-Editor-TW.exe`（Tauri 版在 `PDF-Editor-TW-Tauri/` 內），不用安裝。

## v12 修復清單（使用者實機回報）
1. 單頁模式頁面被裁切、滾輪無法切換頁面 → 符合寬度自動重算、
   開關窗格/縮放視窗四邊完整可見；單頁滾輪上下翻頁，Ctrl+滾輪縮放。
2. 雙頁檢視與分割模式沒有作用 → 雙頁（含封面單獨）、分割左右/上下、
   分割線可拖曳、分割區獨立翻頁，畫面真的切換。
3. 所有瀏覽模式都要能編輯 → 單頁/連續捲動/雙頁/分割皆可直接編輯，
   點哪頁改哪頁，存檔重開驗證。
4. 選單文字被遮擋/截斷 → 全分頁標籤量測不截斷、不重疊
   （1920/1366/1280 寬、DPI 1.5）。
5. 選取工具與編輯註解工具同時顯示選定 → 同一時間只有一個工具高亮，
   狀態列一致。
6. 選單圖示大小與文字顯示自訂 → 功能區右鍵選單或偏好設定：
   圖示小/中/大、圖示+文字/僅圖示/僅文字，立即生效並記住。
7. 圖片編輯器增強 → 箭頭 6 種形式、線條粗細滑桿+數值自訂、
   圓圈/方框/多邊形填滿開關/填滿色/透明度；註解形狀同樣支援填滿，
   存檔重開保留（填滿寫入 PDF 內容串流）。
8. 內建 llama.cpp server → 見下。
9. Tauri 版支援全部功能 → 見下，不再出現「尚未支援」彈窗。

## 內建 llama.cpp 本機推論
llama-server 已隨程式打包（llama.cpp 官方 b13642，Windows CPU x64，
MIT 授權；來源/授權說明在程式資料夾 `llama.cpp/NOTICE-llama.cpp.txt`，
逐檔 SHA-256 在 `llama.cpp/manifest.json`）。在 AI 分頁模型管理下載
GGUF 模型後，直接按「啟動（llama-server）」即可本機總結/翻譯，
不需另外安裝 Ollama 或 llama.cpp，也不用先下載 server。
埠被佔用會自動改用空閒埠；手動指定路徑與 Ollama 選項保留。
注意：llama.cpp 官方包相依 Microsoft VC++ x64 執行期
（MSVCP140/VCRUNTIME140，未隨附）；若啟動失敗提示缺 DLL，
請安裝 Microsoft VC++ 2015-2022 x64 Redistributable，或改用 Ollama。
CPU 推論速度依模型大小與硬體而定；大模型建議 Ollama/GPU 或雲端 API。

## Tauri 版全部功能
Office 轉 PDF（偵測到 LibreOffice 時用它轉，否則內建解析
docx/xlsx/pptx/csv/md/txt 排版並附品質說明）、網頁/HTML 轉 PDF
（系統瀏覽器 headless 優先，否則內建解析）、OCR（系統 Tesseract
優先，否則內建 WASM）、加密、數位簽章與驗證、時間戳記、掃描器
（WIA，無裝置給檢查步驟與替代流程）、監看資料夾、剪貼簿圖片。

## 驗證（誠實標示）
- npm test 642 項全過（含內建 llama 逐檔 SHA-256/PE 驗證 37 項、
  形狀填滿存檔重開 11 項）；Tauri 靜態對齊 69/69。
- UI 模擬真實輸入：v12 102/102（DPI 1.5）、v12-Tauri 16/16
  （原缺口功能逐項實跑、全按鈕掃描零未支援彈窗）、按鈕稽核
  257 顆零死按鈕、shell 77/77、zoom-roundtrip 21/21、core-edit
  37/37、v10.1 14/14、zoom-selection 46/46、v6 32/32、v7 22/22、
  v8 30/30、v9 27/27、v10 14/14。
- Rust core-lib cargo test：49 passed / 1 ignored；Tauri Windows
  交叉 cargo check 通過，Windows exe 交叉編譯成功。
- 未在真實 Windows 驗證：Electron/Tauri GUI、llama-server.exe
  啟動與真模型推論、LibreOffice/Edge/WIA/Tesseract CLI 偵測、
  WebView2 剪貼簿與 WASM OCR，待實機複測。模擬測試通過不等於
  實機通過。

## 已知限制
- 與參考軟體不完全相同，逐項落差見功能對照表與 Issues #1-#10
  （文件初始檢視、註解富文字、密碼政策範本、文章串、增量/線性化
  儲存、作品集列印、Ctrl+S 原地儲存、表單原地填寫、偏好設定
  接線、條碼格式擴充，皆保持 open）。
- OCR 為開源引擎，準確率不如商業引擎；Tauri 內建 WASM 語言資料
  為 best_int 小型版，品質略低於 Electron 版完整版。
- Office/網頁內建轉換為近似排版：浮動圖文、文字方塊、CSS 版面、
  JS 內容不還原；舊格式 doc/xls/ppt 需 LibreOffice。
- 段落跨欄/跨頁自動重排、XFA 表單無等效實作（替代做法見對照表）。
- 數位簽章為自簽憑證，非第三方 CA 信任鏈；驗證不查撤銷狀態。
- 編輯文字舊字在部分複雜頁面（表單 XObject 內）可能移除不到，
  會保留遮蓋並警告；機密內容請用遮蔽永久移除。
- Windows 執行檔未簽章，首次執行 SmartScreen 會警告。
