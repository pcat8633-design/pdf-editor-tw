# 引擎架構（v5）：Electron 介面 + 逐步 Rust 核心

wang 決策（2026-12-23）：介面不動（Electron UI 保留），底層引擎逐步換
Rust 核心模組，不整支重寫 C++/Rust。

## 現況（誠實標記）

- **目前 v5 深水區功能由 JS 實作，尚未換 Rust**：文字內容真改寫
  （`src/content-rewrite.js`）、圖片底層替換（`src/export-core.js`
  trueRewritePage）、條碼/QR（`src/barcode.js`，QR 用 MIT 授權
  qrcode-generator）。行為已由 `test/v5-test.js` 存檔重開驗證。
- **卡點**：目前開發環境沒有 Rust 工具鏈（無 rustc/cargo/rustup，
  無 mingw 交叉編譯器），無法在此編譯並驗證 Windows sidecar exe；
  即使交叉編譯出 PE 檔，也無法在 Linux 環境實測 Windows 執行行為。
  硬塞未驗證的原生模組進交付 ZIP 風險高於收益，故 v5 先 JS 實作、
  預留介面，不假裝已換。
- **介面已預留**：`src/engine.js` 為引擎抽象層，export-core 與
  renderer 只呼叫 `Engine.rewriteContent / encodeBarcode /
  parseVectorShapes`。Rust sidecar 協定（stdin/stdout JSON）定義在
  engine.js 檔頭註解。

## Rust 選型評估（下一期施工依據）

| 選項 | 做法 | 打包 | 授權 | 風險 |
|---|---|---|---|---|
| sidecar exe（建議） | Rust + lopdf 編成單一 exe，Electron 以 child_process 呼叫，JSON 傳輸 | 放進 portable ZIP，離線可用，約 +2–5 MB | lopdf MIT | 需 Windows 實機驗證；大文件傳輸用暫存檔路徑而非 stdin 塞整份 PDF |
| 原生模組 napi-rs | .node 模組載入 Electron | 需對 Electron ABI 編譯，版本綁定 | MIT | Electron 升級即重編，交叉編譯複雜 |
| WASM | Rust 編 wasm 在 renderer 跑 | 免原生檔，跨平台 | MIT | 效能與記憶體上限，大手冊（200MB 級）吃力 |

建議路線：sidecar exe（lopdf 做內容串流解析/改寫、圖片 XObject 替換、
向量路徑解析），JS 保留介面、列印對話框、表單、註解等。
施工前置：安裝 Rust 工具鏈 + x86_64-pc-windows-gnu/msvc target，
並在 wang 的 Windows 電腦或 CI 上實測 sidecar 啟動與大檔處理。

## 功能分工表

| 功能 | 目前 | 目標 |
|---|---|---|
| 文字真改寫/搜尋真取代 | JS（content-rewrite） | Rust sidecar（lopdf） |
| 圖片底層替換 | JS（export-core） | Rust sidecar |
| 向量形狀解析 | 未實作（v8） | Rust sidecar 優先 |
| 條碼/QR | JS（barcode.js） | 維持 JS（已夠快）或併入 Rust |
| 列印對話框/介面/表單/註解/OCR 串接 | JS | 維持 JS |

## 效能/正確性實測（JS 現況）

見修復清單 v5 段：233 頁 X10 手冊全頁匯出計時與編輯頁舊字消失驗證
（test/perf-manual-test.js，手動執行，不進 CI 套件以免拖慢）。

## v6 Rust 工具鏈實測（2026-12-23）

- 工具鏈裝在 `rust-core/toolchain/`（無 sudo）：rustup minimal →
  rustc/cargo 1.100.1 stable；target `x86_64-pc-windows-gnu`。
- 系統無 mingw/wine；改下載 llvm-mingw 20261215 ucrt tarball 解壓到
  toolchain/，缺 libgcc/libgcc_eh 以空 libgcc.a + libunwind.a 複本補齊。
- sidecar `rust-core/`（無外部 crate，離線可建）：op = ping /
  encodeBarcode（code128、ean13；qr 明確回 error 維持 JS）/
  countOperators。協定 stdin/stdout 一行一 JSON。
- 驗證：cargo test --release 5/5；Linux binary 實跑三個 op 正常，
  EAN-13 與 JS 逐位相同；Code128 對照發現 JS 版 Stop 尾端多 '11'
  （已修 JS，現逐位一致）。Windows exe：PE32+ console x86-64，
  948,736 bytes，import 僅 KERNEL32/WS2_32/ntdll/USERENV/
  api-ms-win-crt-*/bcryptprimitives，無 libgcc/libwinpthread 相依。
- 未驗證：本機無 wine，exe 未實際執行。整合方式因此設計為
  「優先 Rust、失敗自動 fallback JS」：main.js 以 IPC `rust-engine`
  spawn `resources/rust-core.exe`（extraResources 打包），
  Engine.encodeBarcodeAsync 用於條碼加入流程，狀態列顯示引擎；
  sidecar 啟動失敗/逾時（3 秒）/回傳異常一律回 null 走 JS。
  待 wang 的 Windows 電腦確認狀態列顯示「Rust 核心」後，
  再把 rewriteContent 等深水區逐步搬入（lopdf）。

## v7 Rust 第二步（2026-12-23）

- sidecar 新增 op `parseVectorShapes`：內容串流路徑解析
  （m/l/c/v/y/h/re、繪製 S/f/B 等、CTM q/Q/cm、描邊/填色/線寬），
  回傳 shapes[{bbox,points,closed,stroke,fill,lineWidth,paint}]。
- JS fallback 同規格實作於 `src/engine.js` parseVectorShapesJs；
  `Engine.parseVectorShapesAsync` 優先 Rust、失敗 fallback JS。
  內容窗格以此列出原有向量形狀並可轉形狀註解編輯；
  底層向量改寫仍未做（v8）。
- 驗證：cargo test --release 6/6（含向量解析新測試）；Linux binary
  實跑 parseVectorShapes 輸出正確；Windows PE32+ x86-64 建置成功
  （963,584 bytes）並複製到 rust-core/dist/ 打包。
- 未驗證：exe 未在真實 Windows 執行（本機無 wine）；整合維持
  「優先 Rust、失敗自動 fallback JS」。

## v8 Rust 第三步（2026-12-23）

- sidecar 新增 op `rewriteVectorShapes`：內容串流向量路徑改寫
  （刪除/改色/填色/線寬/移動，曲線控制點保留），與 JS
  `src/v8-core.js` rewriteVectorShapes 同規格（JS 另支援改端點）。
- `Engine.rewriteVectorShapesAsync` 優先 Rust、失敗 fallback JS；
  偏好「進階」可關閉優先 Rust。匯出同步路徑（buildPdf）仍用 JS
  改寫（已存檔重開驗證），Rust 路徑供非同步呼叫。
- 驗證：cargo test --release 7/7（含改寫新測試）；Linux binary
  實跑 rewriteVectorShapes 輸出正確；Windows PE32+ x86-64 建置成功
  （1,006,080 bytes）並複製到 rust-core/dist/ 打包。
- 未驗證：exe 未在真實 Windows 執行（本機無 wine）；整合維持
  「優先 Rust、失敗自動 fallback JS」，sidecar 失敗不影響功能。

## v10 Tauri 遷移 + LLM 雙引擎（2026-12-23）

wang 決策：介面換成 Tauri（Rust 後端 + 現有 HTML/CSS/JS 介面與操作
方式），取代 sidecar 方案；Electron 版保留為 fallback，不刪除。

### 架構

- `src/renderer/` 介面不變。`scripts/prepare-tauri-frontend.js` 把
  renderer + 共用核心 + 必要 node_modules 檔案組裝到 `dist-tauri/`
  （只改寫相對路徑），`tauri.conf.json` 的 frontendDist 指向它，
  beforeDev/BuildCommand 自動組裝。
- `src/renderer/bridge.js`：偵測 `window.__TAURI__` 時把
  `window.api`（原 Electron preload 介面）對映到 Tauri invoke /
  dialog plugin / opener plugin；Electron 環境不介入。
- `src-tauri/`（Tauri 2.x）：`src/main.rs` + `src/lib.rs` +
  `src/commands.rs`（commands 綁定）、`tauri.conf.json`、
  `capabilities/default.json`（core/dialog/opener 權限）、icons。
- `src-tauri/core-lib/`：不依賴 tauri crate 的核心邏輯，可獨立
  `cargo test`（Linux 無 webkit2gtk 也能真跑）：
  - `ops.rs`：原 rust-core sidecar 全部功能併入（條碼 code128/ean13、
    向量解析、向量改寫、運算子計數），JSON 協定不變，
    `rust_engine` command 直接轉呼叫，不再需要 sidecar exe。
    v10 擴充：向量改寫支援 `points` 改端點（原 JS 專有，現同規格）。
  - `llm.rs`：LLM 兩引擎 HTTP 串接（ureq + rustls，http/https 皆可）。

### LLM 雙引擎

- AI 分頁：總結文件 / 總結頁面範圍 / 翻譯選取文字 / 翻譯本頁 /
  翻譯整份；結果面板可複製 / 存成註解 / 存成新文件（.txt）。
  長文件分段送出再合併總結；翻譯保留段落結構；串流逐段顯示。
- 引擎 A：OpenAI 相容 API（自填 base URL / 金鑰 / 模型名）。
  引擎 B：本機 Ollama（預設 http://localhost:11434）。
  設定在偏好設定「AI / LLM」分類（37 類 / 84 項）；金鑰只存本機
  設定檔、只放 Authorization 標頭、不進 log、匯出設定自動排除。
  UI 明示隱私提示（API 模式內容送往該服務；Ollama 不出本機）。
- 傳輸：Tauri 版走 Rust `llm_chat` command（Channel 串流）；
  Electron fallback 走主程序 IPC（src/llm-node.js）。
  共用規格（分段/提示/合併/錯誤文案）在 src/llm-core.js，
  Rust 版同規格實作。狀態列顯示目前引擎。

### 已搬 / 未搬（Tauri commands）

已搬：rust_engine（條碼/向量）、llm_chat、llm_test、
read/write_file_base64、save_overwrite（.bak+原子取代）、
store_get/set、app_version、read_asset_base64、http_get_json
（檢查更新）、pending_open（--open/--page/.pdf 關聯）、
print_pdf（暫存 PDF 以系統程式開啟列印）、email_document、
open_app_folder；檔案對話框走 dialog plugin、開啟連結/檔案走
opener plugin、剪貼簿文字走 webview navigator.clipboard。

未搬（bridge.js 明確回中文錯誤，請用 Electron fallback 版）：
OCR（Node worker）、PDF 加密、數位簽章、簽章驗證、TSA 時間戳記
（command 已留、回誠實錯誤）、Office 轉 PDF、網頁/HTML 轉 PDF
（原隱藏視窗 printToPDF）、掃描器、監看資料夾、圖片剪貼簿。
另：檔案內容以 base64 經 invoke 傳輸，大檔（數百 MB）會比
Electron IPC 慢且吃記憶體，屬已知限制。

### 建置驗證（2026-12-23，本機 Linux）

- core-lib `cargo test`：13/13（含 mock HTTP server 驗證 Ollama
  NDJSON 串流、API SSE 串流+Authorization 標頭、401 金鑰遮罩、
  連不上 Ollama 指引、向量改端點）。
- core-lib Windows 交叉編譯（x86_64-pc-windows-gnu + llvm-mingw）：
  release rlib 成功（含 ring/rustls）。
- Tauri 主 crate Linux `cargo check`：卡在系統缺 gdk-3.0
  （gdk-sys build script，pkg-config 找不到 gdk-3.0.pc），
  本機無 gtk/webkit2gtk dev 函式庫，無法在 Linux 驗證 GUI。
- Tauri 主 crate Windows 交叉 `cargo check --target
  x86_64-pc-windows-gnu`：通過（commands/plugin 綁定編譯正確）。
- Windows 交叉 `cargo build --release`：成功產出 PE32+ x86-64 exe
  （31 MB，已 strip；相依 WebView2Loader.dll，需由 tauri bundler
  一併打包或放在 exe 旁）。未在真實 Windows 執行驗證（本機無 wine）；
  bundle（NSIS/MSI）仍需在 Windows 上建置確認。

### 在 Windows 上建置 Tauri 版

前置：安裝 Rust（rustup，MSVC 工具鏈）、Node.js、WebView2 Runtime
（Win10/11 多半已內建）。在專案根目錄：

    npm install
    npm run tauri:build

產物在 `src-tauri/target/release/bundle/`（NSIS/MSI 安裝檔）與
`src-tauri/target/release/pdf-editor-tw.exe`。開發模式：

    npm run tauri:dev

只驗證核心邏輯（不需 GUI 函式庫）：

    npm run test:rust

### 純 Rust UI 未做的原因

介面是既有 HTML/CSS/JS（ribbon/窗格/拖曳操作已逐項對齊使用者
習慣並有 UI 模擬測試覆蓋）。純 Rust UI（egui/iced/Slint 等）等於
整套介面與操作方式重寫、重測，代價以月計且風險高，收益只是
「單一語言」；Tauri 已把後端（檔案、LLM、深層引擎）搬到 Rust，
保留介面資產。故不做純 Rust UI，誠實標示：前端仍是 JS。

### 下一階段

1. 在 wang 的 Windows 電腦 `npm run tauri:build` 實機驗證
   （開檔/存檔對話框、AI 兩引擎、WebView2）。
2. 依使用頻率把未搬功能逐項搬到 Rust（優先 OCR 串接、加密/簽章）。
3. 深層功能續搬 core-lib：內容串流文字真改寫、圖片底層替換
   （目前仍 JS，匯出同步路徑已驗證）。

## v11 本機模型管理器與 llama.cpp 打包評估（2026-12-23）

v11 新增本機模型管理器：HuggingFace GGUF 搜尋/下載（Range 續傳、
gated token）、已下載模型以 llama-server（llama.cpp）啟動
（OpenAI 相容 /v1，預設 port 8080）或 Ollama pull/run，啟動後
LLM 偏好設定自動切到本機端點。Electron 版邏輯在
`src/model-manager.js`，Tauri 版在 core-lib `models` 模組
（ureq），前端 `src/renderer/model-manager.js` 注入 AI 面板，
兩版介面相同。模型資料夾預設 app data/models（偏好設定
modelDir 可改），HF token 只存本機偏好設定。

### llama.cpp 是否內建打包：目前結論「不打包、偵測外部」

目前實作只偵測 PATH 或使用者指定路徑的 llama-server，不內建
二進位檔；找不到時回清楚指引並可改用 Ollama。評估如下
（體積為約略量級，實際以 llama.cpp release 實測為準）：

- 授權：llama.cpp 為 MIT 授權，可合法打包散布，須保留授權
  聲明；模型本身授權各異（下載前面板即時顯示），與引擎分開。
- 體積：Windows CPU 版 release zip 約十餘 MB 量級
  （llama-server.exe + ggml/llama DLL）；Vulkan 版再大一些；
  CUDA 版含 cudart 等相依可達數百 MB，對目前約 21MB 的
  Tauri 安裝包是數量級膨脹，且多數使用者無 NVIDIA 顯卡。
  CPU 版又分 AVX2 / AVX512 等變體，選錯在舊 CPU 上直接
  無法執行（illegal instruction），需做 CPU 特性偵測分流。
- 交叉編譯：本專案在 Linux 以 llvm-mingw 交叉編譯 Rust；
  llama.cpp 以 CMake + mingw 交叉編譯 CPU 版原則可行，但
  ggml 後端（BLAS/CUDA/Vulkan）與 Windows 相依 DLL 的組合
  需逐一驗證，CUDA 後端在 Linux 交叉編譯 Windows 版實務上
  不可行（需 Windows + MSVC + CUDA Toolkit 建置機）。
  改抓官方 release 二進位則需驗證來源簽章/雜湊並固定版本，
  且 release 更新頻繁（每日多次），跟版成本高。
- 執行期相依：llama-server 需同目錄 DLL 一併散布；Tauri
  bundler 需把整包放 resources 並在啟動時解析路徑，Electron
  版亦同。未簽章的第三方 exe/DLL 在 Windows 上較易觸發
  SmartScreen/防毒誤報，本程式目前亦未簽章，疊加後更明顯。
- 替代路徑已可用：Ollama 本身即打包好的 llama.cpp 衍生
  執行環境（使用者自行安裝、自動更新、含 GPU 後端），
  模型管理器已支援 pull/run；進階使用者自備 llama-server
  也能指定路徑。內建打包的邊際收益主要是「零安裝」。

### 若未來要打包的建議作法（分階段）

1. 先只包官方 Windows CPU（AVX2）release 的 llama-server
   與必要 DLL，固定版本 + SHA256 驗證，MIT 授權聲明隨附；
   啟動前偵測 CPU 是否支援 AVX2，不支援時提示改用 Ollama。
2. Tauri/Electron 兩版共用同一份 resources 目錄結構，
   偵測順序：使用者指定路徑 > 內建 > PATH。
3. GPU 後端（CUDA/Vulkan）維持外部（Ollama 或使用者自備），
   不進安裝包；待有 Windows 建置機與簽章後再評估自建。
4. 打包前須在真實 Windows 驗證：乾淨機器（無 VC++ runtime
   等）啟動、模型載入、串流總結、結束時子程序確實回收。
