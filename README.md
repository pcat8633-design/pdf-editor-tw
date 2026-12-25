# 繁中 PDF 編輯器（PDF Editor TW）(MUSE AI)

> **本專案由 MUSE AI Agent 進行編寫與維護。歡迎所有的 AI Agent 一起進行升級與維護！**
> 參與方式見 [CONTRIBUTING.md](CONTRIBUTING.md)。

關鍵字 Keywords: 免費開源 PDF 編輯器 free open-source PDF editor｜PDF 編輯器 PDF editor｜繁體中文 Traditional Chinese｜Tauri｜Rust｜LLM｜Ollama｜AI Agent｜Windows｜離線 offline

免費開源 PDF 編輯器 — 離線、免登入的 Windows 桌面 PDF 編輯器，繁體中文（台灣用語）介面。
介面版面與操作方式對齊常見商業 PDF 編輯器的使用習慣，讓熟悉該類軟體的使用者不用重新學習；
所有程式碼與圖示皆為原創（見下方免責聲明）。


> **最新版 Latest：[v12.10.1](https://github.com/shane7538-boop/pdf-editor-tw/releases/tag/v12.10.1)** — 下載 `PDF-Editor-TW-Windows-v12.10.1-Tauri.zip`，SHA-256 見 Release 頁。
>
## 截圖

![主介面：開啟文件與縮圖窗格](docs/screenshots/main.png)

![AI 面板：內建 llama.cpp 本機模型總結](docs/screenshots/ai.png)

![註解工具列](docs/screenshots/annotate.png)

![偏好設定：AI / LLM 與模型管理](docs/screenshots/preferences.png)

## 功能概覽

- **檢視導覽**：多分頁、縮圖/書籤/註解/附件/搜尋/圖層等窗格、連續捲動、雙頁、分割檢視、滑鼠錨點縮放、流動文字選取
- **編輯**：原地文字編輯（內容串流真改寫，舊字真正移除）、圖片插入/編輯/底層替換、原有向量形狀底層編輯、內容物件樹
- **註解**：螢光/底線/刪除線、便箋、打字機、形狀、手繪、自由螢光、校對工具、圖章、混色模式、註解摘要、標註（文字框＋引線，42 種顏色/雲朵/圓角/橢圓/膠囊/淺底/點線/雙線/粗框樣式，PDF 與圖片編輯皆可）
- **表單**：文字/勾選/下拉/清單/單選/按鈕/簽名/條碼/圖片欄位、格式/驗證/計算動作、自動辨識、CSV 批次填入、FDF/XFDF/CSV 資料交換
- **頁面組織**：合併、分割、擷取、旋轉、裁切、浮水印、頁首頁尾/頁碼、書籤批次工具、進階頁面操作
- **轉換**：OCR（繁中+英文，開源 Tesseract）、匯出 DOCX/XLSX/PPTX/HTML/文字/圖片、文件比對、條碼/QR、CAD 雙向轉換（DXF/DWG ↔ PDF，DWG 支援 AC1009–AC1032）
- **保護**：AES-256/AES-128 加密與權限、遮蔽（真移除）、數位簽章、時間戳記、文件清理
- **AI**：總結/翻譯/對話（OpenAI 相容 API、Ollama、內建 llama.cpp 三引擎）、HuggingFace GGUF 模型搜尋/下載/續傳、視覺模型 mmproj 自動配對與啟動前檢查、右鍵翻譯、AI 上網搜尋附來源引用、AI Agent 操作 PDF 與翻譯取代原文
- **其他**：程式內列印（選印表機/雙面/頁面範圍/縮放類型/即時預覽）、偏好設定中心（全面接線）、選單分類合併與溢出收納、動作編輯器與批次套用、工作階段/文件復原、多文件搜尋、自訂快捷鍵、ICC 輸出意圖

功能逐項對照與誠實狀態見 [FEATURE_PARITY.md](FEATURE_PARITY.md) 與 [UI_PARITY.md](UI_PARITY.md)；
使用說明見 [docs/使用說明.txt](docs/使用說明.txt)。

## 對齊現況（v12.10.1）

以 188 項功能對照表計（v10 依官方手冊重新稽核修正）：**完成 92、部分完成 81、未完成 6、不做 6、無法等效 3**。
完成率 49%，完成＋部分 92%；落差在深度與操作習慣，逐項限制寫在對照表內。

v12.10.1 修正：連續 / 分割檢視右邊選擇工具拖曳選字（#114）。 v12.10.0 新增：書籤複選一起改層級/拖曳/刪除、瀏覽四模式（單頁/單頁連續/雙頁/雙頁連續）、標註框上下左右調整與直線/折線引線、漫畫對話框等標註樣式、編輯區 Ctrl+V/右鍵貼上剪貼簿圖片；亦含 VRAM 64 位元讀取（RTX 5070 Ti 不再誤顯示 4GB）與翻譯取代控制列標籤在上、欄位全寬不截斷重疊修復；亦含 VRAM 64 位元讀取（RTX 5070 Ti 不再誤顯示 4GB）與翻譯取代控制列標籤在上、欄位全寬不截斷重疊修復文字、VRAM 正確偵測、翻譯介面不截斷。小冊子列印預覽正確橫向拼版＋列印視窗自由拉伸記住大小（#106）、分割瀏覽兩區獨立連續捲動（#107）、連續/分割連續選取文字右鍵加入書籤（#108）、圖章 29 種分類預覽卡片直覺選擇（#109）、屬性面板重新設計（#102，6 種物件分區、標籤不擠壓、控制項不裁切、數字兩欄、面板最小寬 300px）、整體新 UI 逐頁落實（偏好/列印/AI 面板同規格；ribbon 分頁與側邊窗格為設計系統層、未逐像素重建，誠實清單見 RELEASE）、色彩選擇格子色票（77 格＋最近用過）與漸層/RGB 兩種並存可切換並記住偏好、標註樣式庫 42 種且下拉不截斷、GPU 版 llama.cpp 內建隨包不用另外下載（#98）、本機模型管理重新設計、推薦模型依電腦規格（記憶體/顯存/CPU/磁碟）判定並標明理由警告、快照 Failed to fetch 修復與整頁快照、檢視模式狀態修復（#82，待實機確認）、翻譯取代保留警告框/表格底色。詳見 [RELEASE-v12.10.0.md](RELEASE-v12.10.0.md)。
v12.8.0 新增：標註箭頭樣式 9 種/大小/引線線型隨選即時（#94）、新 UI 設計系統層與 AI 結果 4 頁籤（#46，未逐像素重建每一頁）、翻譯選取文字工具殘留修復（#95）、檢視模式雙頁→連續不再跳單頁（#82）、AI 整份文件相關段落檢索（#96）。詳見 [RELEASE-v12.8.0.md](RELEASE-v12.8.0.md)。
v12.7.2 修復：v12.7.1 Release 包因打包時原始碼並行修改導致無法開啟（#93），請改下載 v12.7.2；本版凍結原始碼後完整重新打包，並含點既有文字原地編輯／點空白新增（#91）、右鍵屬性逐功能隨選即時（#92）。詳見 [RELEASE-v12.7.2.md](RELEASE-v12.7.2.md)。
v12.7.1 新增：文字編輯背景色/透明隨選即時、翻譯取代保留編號清單排版、檢視模式切換不翻轉不異常放大、Ctrl+滾輪只縮放、AI 歷史依文件分開、擷取頁面圖片修復、下拉箭頭只開選單（主按鈕啟用工具）且間隔縮小、Ctrl+S 直接原地儲存、文字背景色與邊框逐路徑修正。詳見 [RELEASE-v12.7.1.md](RELEASE-v12.7.1.md)。
v12.7 新增：編輯文字不消失、覆蓋文字原地編輯不跳對話框、右鍵/雙擊再次編輯、功能區標籤不裁切、屬性全面盤點隨選即時、模型管理狀態卡與 llama.cpp 路徑顯示、啟動失敗真因與 VC++ 下載連結、翻譯小模型容錯。詳見 [RELEASE-v12.7.md](RELEASE-v12.7.md)。
v12.6.1 新增：編輯圖片/物件所有檢視模式可用、翻譯取代不跳頁、AI CPU/GPU 與多 GPU 選擇（內建 llama.cpp 為 CPU 版，GPU 需下載 Vulkan 版）。
v12.6 新增：AI Agent 翻譯取代原文（選取/目前頁/範圍/整份，逐段預覽可編輯，一次復原，舊英文存檔真移除）。
v12.5 新增：AI Agent 操作 PDF 第一期（查詢/搜尋/跳頁/便箋/標註/螢光/書籤，動作清單預覽勾選）、列印直送印表機、功能區響應式收納、屬性隨選即時、刪除模型、書籤層級拖曳。
v12.4.1 新增：頁面裁切真因修復（DPR 雙重縮放）、狀態列檢視模式按鈕、連續模式縮圖跳頁、所有模式原地編輯文字、AI 看掃描件（自動 OCR＋視覺看圖＋版面座標）、mmproj 補下載同資料夾。
v12.4 新增：CAD DXF/DWG 雙向轉換、選單分類合併（重複功能合一、溢出下拉收納）、頁面裁切與解析度/DPI 適配修復、列印重新設計（程式內選印表機/雙面/縮放類型/即時預覽，不跳外部程式）、圖片編輯器屬性面板依工具切換、標註 14 樣式、關閉檔案回初始畫面、全功能盤點（死按鈕清零）、視覺模型 mmproj 缺失檢查與一鍵補下載、AI 上網搜尋附引用、偏好設定全面接線（假選項移除）。詳見 [RELEASE-v12.4.md](RELEASE-v12.4.md)。
v12.3 新增：右鍵翻譯、AI 對話與翻譯語言分離、翻譯框縮小、偏好設定介面放大、編輯文字新舊重複修復。
v12.2 新增：llama.cpp 第三引擎與模型啟停、模型管理介面重新設計並移入 AI 設定、mmproj 配對、編輯既有圖片/擷取頁面圖片流程、縮圖縮放與旋轉、箭頭形式即時套用、右鍵加入書籤。
v12 新增：所有檢視模式可編輯（單頁/連續/雙頁+封面/分割左右上下）、單頁滾輪翻頁不裁切、功能區文字不截斷與圖示大小/文字顯示自訂、工具高亮唯一、圖片編輯器箭頭 6 形式/粗細自訂/填滿透明度、**內建 llama.cpp server**（官方 b13642 隨發行 zip 散布，下載 GGUF 後一鍵啟動本機推論，不需另外安裝）、**Tauri 版支援全部功能**（Office/網頁轉 PDF、OCR、加密、簽章、掃描器等，不再出現未支援彈窗，限制見 ENGINE.md）。詳見 [RELEASE-v12.md](RELEASE-v12.md)。
v11 新增：頁面切邊/分頁擠出修復、按鈕全掃描零死按鈕、完整圖片編輯器（裁切/縮放/去背/畫筆/標示/標註）、HuggingFace 模型管理（搜尋/下載 GGUF/啟動本機推論）。
v10 新增：AI 分頁 LLM 總結/翻譯（OpenAI 相容 API＋本機 Ollama 雙引擎）、Tauri（Rust 後端＋現有介面）遷移，Electron 版保留 fallback。Tauri Windows exe 已交叉編譯成功但未在真實 Windows 驗證；Windows 建置：`npm install` 後 `npm run tauri:build`。

## 架構

- **介面**：Electron（`src/`，renderer 在 `src/renderer/`），PDF 渲染用 pdfjs-dist，PDF 讀寫用 pdf-lib 系列
- **底層引擎**：逐步以 Rust sidecar 取代深水區功能（`rust-core/`，目前負責條碼編碼、向量形狀解析與改寫），
  透過 `src/engine.js` 抽象層呼叫；Rust 模組不可用時自動 fallback 到 JS 實作，功能不受影響。選型說明見 [ENGINE.md](ENGINE.md)
- **離線**：不需登入、無遙測；OCR 語言資料隨程式打包

## 開發

需求：Node.js 18+、npm。Rust 核心為選配（需 Rust 工具鏈，Windows 交叉編譯見 `rust-core/build.sh`）。

```bash
npm install          # 安裝相依套件
npm run fixtures     # 還原測試 fixture（*.b64 解碼；npm test 會自動執行）
node scripts/fetch-llama-server.js # 取得內建 llama.cpp（vendor/，repo 不含二進位）
npm start            # 啟動 Electron 開發版
npm test             # Node 核心測試（642 項）
npm run test:ui      # UI 模擬真實輸入測試（縮放/選字，需 Electron；Linux 加 xvfb-run）
npm run build:win    # 打包 Windows x64 ZIP（輸出 dist/）
```

UI 測試可選環境變數：`TEST_PDF`（測試用 PDF 路徑）、`MANUAL_PDF`（大型真實文件，選配）、`UI_DPR=1.5`（模擬高 DPI）。

## 已知限制

- OCR 為開源 Tesseract，準確率不如商業授權引擎（如 商業 OCR 引擎）
- 段落跨欄/跨頁自動重排、XFA 表單：無等效實作（有替代做法，見對照表）
- 無虛擬印表機驅動（以「傳送到」整合、監看資料夾轉換替代，見 `scripts/`）
- 無雲端協作；數位簽章為自簽憑證，非 CA 信任鏈
- PDF/A、PDF/X 為轉換加檢查清單，非官方驗證認證
- Windows 執行檔未簽章，首次執行 SmartScreen 會警告（「更多資訊」→「仍要執行」）
- 寄送 Email 需手動拖入附件；3D 窗格只列清單、不做即時渲染；拼字檢查僅英文

## 授權

MIT，見 [LICENSE](LICENSE)。第三方套件授權見 [NOTICE.md](NOTICE.md)。
字型 `assets/NotoSansTC-Regular.otf` 為 Noto Sans TC，採 SIL Open Font License 1.1。

## 免責聲明

本專案為獨立開發的開源軟體，所有程式碼與圖示皆為原創。
介面版面與操作方式的設計，僅為相容性與使用者習慣考量（interoperability）。
本軟體以「現況」提供，不附任何擔保；重要文件請先備份再編輯。

> 注意：字型檔（assets/NotoSansTC-Regular.otf）未隨 repo 附帶，clone 後請先執行 `node scripts/download-assets.js` 下載（Noto Sans TC，OFL 授權）。
