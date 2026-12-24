# 全面功能/屬性稽核逐項清單

> 產生方式：人工逐項核對 + `node scripts/property-audit.js`（唯讀盤點）+ 本輪實跑兩支 node 測試。
> 本文件只記錄狀態與證據，不改 `src/` 功能碼。日期：2026-12-24，版本基準 v12.6.1。

## 1. 方法與狀態定義（先讀，避免誤讀「通過」）

- **通過**：該層級證據成立。A/B 類是「入口有 handler / 工具被處理」的接線層通過，不等於每個功能效果都在真 Windows 實機驗過；效果驗證靠各 UI 測試（test/ui-*.js）與 wang 實機確認，未在本輪重跑的 UI 測試只列檔名為證據來源，不宣稱本輪通過。
- **已修復**：已知修復項，程式位置可指認；仍建議實機回歸確認。
- **移除**：假選項已移除，有測試斷言。
- **待實機**：需真 Windows / 硬體 / 網路 / 真模型才能驗，本輪無法驗。
- **待驗**：證據不足或測試失敗，疑似未接線，**不可當通過**。
- 偏好消費點用嚴格檢查（`scripts/property-audit.js`）：排除定義檔 `src/v8-core.js`，因為 `test/full-audit-test.js` 的消費來源含定義檔本身，每個 key 都會命中自己的定義，該斷言抓不到未接線偏好。同名誤判（函式名/其他物件欄位）逐項人工核對後列入待驗。

## 2. 本輪實跑結果

| 測試 | 結果 | 重點 |
|---|---|---|
| `node test/full-audit-test.js` | **20 pass, 0 fail** | 186 data-act 全有 handler、41 工具全被處理、87 偏好（嚴格檢查：排除定義檔、只認 prefs 讀取，盲點已修）、showGrid/units 已接線、書籤層級與巢狀大綱 |
| `node test/prefs-wiring-test.js` | **112 pass, 0 fail**（2026-12-24 修復後重跑） | 87 項偏好逐項嚴格消費點全通過（含原 FAIL 的 notePopup 與同名誤判 6 項）、假選項移除、AES-128/256、docLanguage/organization/optimize/embedFonts 匯出效果、舊 layout 值遷移 |
| `node scripts/property-audit.js` | 盤點完成 | 245 按鈕/186 功能、81 入口/41 工具、87 偏好嚴格檢查疑似未接線 0 項（2026-12-24 修復後）、opt-* 12、fmt-* 10、prop-* 44（含文件屬性 4） |

既有文件依據：`docs-function-inventory.md`（245 按鈕/186 功能/81 入口/41 工具/52 分割下拉）、`docs-menu-inventory.md`（選單重新分類 273→234 按鈕）、`FEATURE_PARITY.md`（188 項：92 完成/81 部分/6 未完成/6 不做/3 不等效）。本清單與 FEATURE_PARITY 口徑不同：本清單數的是「入口/控制項/屬性」逐項接線，FEATURE_PARITY 數的是手冊功能完成度，兩者不可互相替代。

## 3. 總計

**總項數 506**（A–G 七類；H 已修復回歸清單為跨類重列，不重複計入總數）。

| 類別 | 項數 | 通過 | 已修復 | 移除 | 待實機 | 待驗 |
|---|---:|---:|---:|---:|---:|---:|
| A 功能（data-act） | 186 | 175 | 0 | 0 | 11 | 0 |
| B 工具（data-tool） | 41 | 41 | 0 | 0 | 0 | 0 |
| C 標註屬性（屬性面板） | 52 | 46 | 6 | 0 | 0 | 0 |
| D 格式/ribbon 控制 | 28 | 28 | 0 | 0 | 0 | 0 |
| E 圖片編輯器 | 59 | 59 | 0 | 0 | 0 | 0 |
| F AI/模型設定（非偏好項） | 50 | 25 | 0 | 0 | 25 | 0 |
| G 偏好設定 | 90 | 80 | 7 | 3 | 0 | 0 |
| **合計** | **506** | **454** | **13** | **3** | **36** | **0** |

## 4. 最重要發現（先處理這幾項）

1. ~~7 項偏好疑似未接線~~ **已修復（2026-12-24）**：`notePopup`、`email`、`layout`、`restoreSession`、`autosaveRecovery`、`signerName`、`tsaUrl` 全部接線到真實消費點（無移除）；偏好 UI 改隨選即時套用+持久化。嚴格檢查已併入 `test/prefs-wiring-test.js` 與 `test/full-audit-test.js`。
2. ~~兩套儲存未同步~~ **已修復（2026-12-24）**：版面/TSA/更新網址以 prefs 為單一來源，v3store 同名字段只作鏡像同步寫入；舊 v3 值載入時一次性遷移進 prefs（prefs 非預設值優先）。
3. ~~`test/full-audit-test.js` 偏好斷言盲點~~ **已修復（2026-12-24）**：兩支測試皆改嚴格來源（排除定義檔 v8-core.js、剝註解、只認 prefs 物件讀取/key 字面參照，同名函式與 v3store/entry 欄位不算接線）。
4. **A 類「通過」只是接線層**：186 功能效果仍需 UI 測試套件 + wang 真 Windows 驗收；歷史紀錄 button-audit 243 按鈕 UNEXPECTED-DEAD 0（docs-function-inventory.md），本輪未重跑 Electron UI 測試。

## 5. A 功能入口（data-act，186 不重複功能 / 245 按鈕）

| 項目 | 狀態 | 證據 |
|---|---|---|
| `about` 關於/功能對照〔幫助〕（共 2 處入口） | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `actualSize` 實際大小（Ctrl+1）〔首頁〕（共 3 處入口） | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `addBookmark` 新增書籤〔書籤〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `aiAgent` AI Agent〔AI〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `alignBottom` 靠下〔格式〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `alignCenter` 置中〔格式〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `alignLeft` 靠左〔格式〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `alignRight` 靠右〔格式〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `alignTop` 靠上〔格式〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `annotExport` 匯出註解〔註解〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `annotImport` 匯入註解〔註解〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `applyRedact` 套用遮蔽〔保護〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `autoForm` 自動辨識表單〔表單〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `autoLinks` 自動偵測連結〔註解〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `background` 頁面背景〔組織〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `barcode` 條碼/QR〔註解〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `batch` 批次處理〔分享〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `batchFill` 批次填入〔表單〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `blank` 插入空白頁〔組織〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `cadToPdf` CAD 轉 PDF〔轉換〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `calculator` 計算機〔重新檢視〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `calibrate` 校準比例〔註解〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `calloutStyles` 標註樣式〔首頁〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `closeDoc` 關閉文件〔格式〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `combine` 合併多檔建立〔轉換〕（共 3 處入口） | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `compare` 文件比對〔重新檢視〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `copySel` 複製選取文字〔首頁〕（共 2 處入口） | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `copyStyle` 複製樣式〔格式〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `createImages` 從圖片建立〔轉換〕（共 4 處入口） | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `createText` 從文字建立〔轉換〕（共 3 處入口） | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `createWeb` 從網頁建立〔轉換〕（共 2 處入口） | 待實機 | handler 存在（test/full-audit-test.js）；需網路抓取網頁，本輪未實機驗 |
| `cropRange` 裁切套用範圍〔組織〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `customStamp` 自訂圖章〔首頁〕（共 2 處入口） | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `dark` 深色模式〔視圖〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `delann` 刪除〔手工具〕（共 2 處入口） | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `deleteBookmark` 刪除書籤〔書籤〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `deleteRange` 刪除範圍〔組織〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `delpage` 刪除本頁〔組織〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `distH` 水平均分〔格式〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `distV` 垂直均分〔格式〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `duplicate` 複製〔手工具〕（共 2 處入口） | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `encrypt` 密碼加密〔保護〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `exportCsv` CSV〔轉換〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `exportDocx` Word〔轉換〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `exportHtml` HTML〔轉換〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `exportImages` 匯出圖片〔轉換〕（共 2 處入口） | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `exportPptx` PowerPoint〔轉換〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `exportText` 文字 TXT〔轉換〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `exportXlsx` Excel〔轉換〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `extract` 擷取範圍〔組織〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `extractImages` 擷取頁面圖片〔首頁〕（共 3 處入口） | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `fieldRename` 批次改名〔表單〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `fitP` 符合頁面（Ctrl+0）〔首頁〕（共 3 處入口） | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `fitW` 符合寬度〔首頁〕（共 3 處入口） | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `flattenAll` 扁平化〔保護〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `flipAnn` 翻轉〔格式〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `fonts` 字型清單〔重新檢視〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `formExport` 匯出資料〔表單〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `formImport` 匯入資料〔表單〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `fullscreen` 全螢幕〔視圖〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `gotoform` 填寫表單〔表單〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `headerFooter` 頁首頁尾/頁碼〔組織〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `hlSel` 標記選取文字〔註解〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `image` 圖像〔首頁〕（共 3 處入口） | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `imageEditor` 圖片編輯器〔格式〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `imagesToPdf` 圖片轉 PDF〔轉換〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `insertFrom` 插入其他檔案頁面〔組織〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `jsConsole` JavaScript 主控台〔重新檢視〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `loupe` 放大鏡〔視圖〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `merge` 合併 PDF〔組織〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `movedown` 下移〔組織〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `moveup` 上移〔組織〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `next` 下一頁〔快速存取〕（共 2 處入口） | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `noteSel` 對選取文字加註解〔註解〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `ocr` OCR 本頁〔轉換〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `ocrRange` OCR 範圍/全部〔轉換〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `open` 開啟〔快速存取〕（共 3 處入口） | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `openTab` 新分頁〔首頁〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `optimizeInfo` 最佳化資訊〔轉換〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `pasteStyle` 套用樣式〔格式〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `pdfToCad` PDF 轉 CAD〔轉換〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `portfolio` 作品集（附件包）〔轉換〕（共 2 處入口） | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `prefs` 偏好設定〔快速存取〕（共 3 處入口） | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `prev` 上一頁〔快速存取〕（共 2 處入口） | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `print` 列印〔快速存取〕（共 2 處入口） | 待實機 | handler 存在（test/full-audit-test.js）；需實體印表機，本輪未實機驗 |
| `printBooklet` 小冊子拼版〔分享〕 | 待實機 | handler 存在（test/full-audit-test.js）；需實體印表機拼版輸出，本輪未實機驗 |
| `printNup` 多頁合一 N-up〔分享〕 | 待實機 | handler 存在（test/full-audit-test.js）；需實體印表機，本輪未實機驗 |
| `printPoster` 海報分割〔分享〕 | 待實機 | handler 存在（test/full-audit-test.js）；需實體印表機，本輪未實機驗 |
| `props` 文件屬性〔檔案後台〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `readAloud` 朗讀本頁〔輔助功能〕 | 待實機 | handler 存在（test/full-audit-test.js）；需系統 TTS 語音，本輪未實機驗 |
| `readStop` 停止朗讀〔輔助功能〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `redo` 重做〔快速存取〕（共 2 處入口） | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `renameBookmark` 書籤改名〔書籤〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `replaceImage` 替換圖片（先選取）〔首頁〕（共 3 處入口） | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `replacePage` 取代本頁〔組織〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `resetForm` 重設表單〔表單〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `resizePages` 調整頁面大小〔組織〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `rotate` 旋轉本頁〔首頁〕（共 2 處入口） | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `rotateAnn` 旋轉 15°〔格式〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `rotateRange` 旋轉範圍〔組織〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `rulers` 尺規/格線〔視圖〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `sanitize` 文件清理〔保護〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `save` 另存新檔〔快速存取〕（共 2 處入口） | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `saveOptimized` 最佳化另存〔快速存取〕（共 3 處入口） | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `searchReplace` 搜尋（O）...〔其他〕（共 2 處入口） | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `sign` 手寫簽名〔首頁〕（共 2 處入口） | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `signDigital` 數位簽章〔保護〕 | 待實機 | handler 存在（test/full-audit-test.js）；需簽章憑證實機，本輪未實機驗 |
| `singlePage` 單頁檢視〔視圖〕（共 2 處入口） | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `spell` 拼字檢查〔重新檢視〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `splitBookmarks` 依書籤分割〔組織〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `splitOrient` 分割方向〔視圖〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `splitRange` 依範圍分割〔組織〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `splitView` 分割檢視〔視圖〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `stSel` 選取文字加刪除線〔註解〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `transition` 頁面轉場〔組織〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `twoPage` 雙頁檢視〔首頁〕（共 3 處入口） | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `twoPageCover` 封面單獨〔視圖〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `ulSel` 選取文字加底線〔註解〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `undo` 復原〔快速存取〕（共 2 處入口） | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `v10AiPanel` AI 結果面板〔AI〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `v10AiSettings` AI 設定〔AI〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `v10AiTest` 測試連線〔AI〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `v10SummarizeDoc` 總結文件〔AI〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `v10SummarizeRange` 總結頁面範圍〔AI〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `v10TranslateDoc` 翻譯整份〔AI〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `v10TranslatePage` 翻譯本頁〔AI〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `v10TranslateSelection` 翻譯選取文字〔AI〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `v3A11y` 無障礙檢查〔輔助功能〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `v3CliHelp` 命令列說明〔幫助〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `v3Clipboard` 從剪貼簿建立〔首頁〕（共 3 處入口） | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `v3FdfExport` FDF 匯出〔表單〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `v3FdfImport` FDF 匯入〔表單〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `v3Grayscale` 灰階轉換〔轉換〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `v3Labels` 頁面標籤〔組織〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `v3Layout` 版面配置〔快速存取〕（共 2 處入口） | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `v3Macro` 巨集〔重新檢視〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `v3Markdown` Markdown 轉 PDF〔轉換〕（共 2 處入口） | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `v3Media` 多媒體附件〔註解〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `v3Office` 從 Office 建立〔轉換〕（共 3 處入口） | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `v3Overlay` 重疊頁面〔組織〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `v3PanZoom` 平移縮放〔視圖〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `v3PdfA` 轉 PDF/A〔轉換〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `v3PdfX` 轉 PDF/X〔轉換〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `v3Preflight` 印刷預檢〔轉換〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `v3Present` 簡報模式〔視圖〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `v3Scanner` 從掃描器建立〔轉換〕（共 2 處入口） | 待實機 | handler 存在（test/full-audit-test.js）；需掃描器硬體（WIA），本輪未實機驗 |
| `v3Scroll` 連續捲動〔首頁〕（共 3 處入口） | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `v3SendTo` 傳送〔快速存取〕（共 2 處入口） | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `v3Submit` 表單送出〔表單〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `v3TabOrder` Tab 順序〔表單〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `v3Threads` 回覆串/狀態〔註解〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `v3Toc` 建立目錄頁〔書籤〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `v3Tsa` 時間戳記〔保護〕 | 待實機 | handler 存在（test/full-audit-test.js）；需 TSA 服務連線，本輪未實機驗 |
| `v3Update` 檢查更新〔幫助〕 | 待實機 | handler 存在（test/full-audit-test.js）；需更新伺服器連線，本輪未實機驗 |
| `v3VerifySig` 簽章驗證〔保護〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `v3Voice` 語音註解〔註解〕 | 待實機 | handler 存在（test/full-audit-test.js）；需麥克風/錄音裝置，本輪未實機驗 |
| `v3Watch` 監看資料夾〔分享〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `v3XfdfImport` 匯入 XFDF〔註解〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `v6AnnotSummary` 註解摘要〔註解〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `v6BmCase` 大小寫〔書籤〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `v6BmCleanup` 清理書籤〔書籤〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `v6BmEveryN` 每 N 頁〔書籤〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `v6BmExpand` 展開/收合〔書籤〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `v6BmExport` 匯出書籤〔書籤〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `v6BmFindReplace` 尋找取代〔書籤〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `v6BmFromHeadings` 由標題產生〔書籤〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `v6BmImport` 匯入書籤〔書籤〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `v6BmPageNums` 加頁碼〔書籤〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `v6BmPrefixSuffix` 加前後綴〔書籤〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `v6BmSort` 排序〔書籤〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `v6BmValidate` 驗證書籤〔書籤〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `v6BmZoomAction` 縮放/動作〔書籤〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `v6DupPage` 複製頁面〔組織〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `v6Enhance` 掃描增強〔組織〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `v6FindDup` 找重複頁〔組織〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `v6Margins` 設定邊距〔組織〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `v6Normalize` 正規化尺寸〔組織〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `v6Rasterize` 光柵化頁面〔組織〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `v6ReversePages` 反轉頁序〔組織〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `v6SessionManage` 管理工作階段〔視圖〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `v6SessionRestore` 還原工作階段〔視圖〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `v6SessionSave` 儲存工作階段〔視圖〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `v6SwapPages` 交換頁面〔組織〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `watermark` 浮水印〔組織〕 | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `zoomIn` 放大〔首頁〕（共 3 處入口） | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |
| `zoomOut` 縮小〔首頁〕（共 3 處入口） | 通過 | handler 存在（test/full-audit-test.js 本輪 20/20）；效果層級見 §1 說明 |

## 6. B 工具（data-tool，41 不重複工具 / 81 入口）

| 項目 | 狀態 | 證據 |
|---|---|---|
| `arrow` 箭頭〔首頁〕（共 3 處入口） | 通過 | 工具被處理（test/full-audit-test.js）；處理邏輯在 src/renderer/app.js 等 |
| `attachann` 附件註解〔註解〕 | 通過 | 工具被處理（test/full-audit-test.js）；處理邏輯在 src/renderer/app.js 等 |
| `callout` 標註〔註解〕 | 通過 | 工具被處理（test/full-audit-test.js）；處理邏輯在 src/renderer/app.js 等 |
| `cloud` 雲朵〔首頁〕（共 2 處入口） | 通過 | 工具被處理（test/full-audit-test.js）；處理邏輯在 src/renderer/app.js 等 |
| `cover` 覆蓋改字〔首頁〕（共 2 處入口） | 通過 | 工具被處理（test/full-audit-test.js）；處理邏輯在 src/renderer/app.js 等 |
| `crop` 裁切框選〔組織〕 | 通過 | 工具被處理（test/full-audit-test.js）；處理邏輯在 src/renderer/app.js 等 |
| `editannot` 編輯註解工具〔首頁〕 | 通過 | 工具被處理（test/full-audit-test.js）；處理邏輯在 src/renderer/app.js 等 |
| `editimage` 編輯既有圖片〔首頁〕 | 通過 | 工具被處理（test/full-audit-test.js）；處理邏輯在 src/renderer/app.js 等 |
| `editobjects` 所有內容〔首頁〕（共 2 處入口） | 通過 | 工具被處理（test/full-audit-test.js）；處理邏輯在 src/renderer/app.js 等 |
| `edittext` 編輯文字〔首頁〕（共 3 處入口） | 通過 | 工具被處理（test/full-audit-test.js）；處理邏輯在 src/renderer/app.js 等 |
| `ellipse` 橢圓形〔首頁〕（共 3 處入口） | 通過 | 工具被處理（test/full-audit-test.js）；處理邏輯在 src/renderer/app.js 等 |
| `fieldButton` 按鈕〔表單〕 | 通過 | 工具被處理（test/full-audit-test.js）；處理邏輯在 src/renderer/app.js 等 |
| `fieldCheck` 勾選框〔表單〕 | 通過 | 工具被處理（test/full-audit-test.js）；處理邏輯在 src/renderer/app.js 等 |
| `fieldDropdown` 下拉選單〔表單〕 | 通過 | 工具被處理（test/full-audit-test.js）；處理邏輯在 src/renderer/app.js 等 |
| `fieldList` 清單方塊〔表單〕 | 通過 | 工具被處理（test/full-audit-test.js）；處理邏輯在 src/renderer/app.js 等 |
| `fieldRadio` 單選鈕〔表單〕 | 通過 | 工具被處理（test/full-audit-test.js）；處理邏輯在 src/renderer/app.js 等 |
| `fieldSignature` 簽名欄位〔表單〕 | 通過 | 工具被處理（test/full-audit-test.js）；處理邏輯在 src/renderer/app.js 等 |
| `fieldText` 文字欄位〔表單〕 | 通過 | 工具被處理（test/full-audit-test.js）；處理邏輯在 src/renderer/app.js 等 |
| `freehand` 手繪〔首頁〕（共 2 處入口） | 通過 | 工具被處理（test/full-audit-test.js）；處理邏輯在 src/renderer/app.js 等 |
| `hand` 手形〔首頁〕（共 3 處入口） | 通過 | 工具被處理（test/full-audit-test.js）；處理邏輯在 src/renderer/app.js 等 |
| `highlight` 用螢光筆突顯文字〔首頁〕（共 2 處入口） | 通過 | 工具被處理（test/full-audit-test.js）；處理邏輯在 src/renderer/app.js 等 |
| `line` 直線〔首頁〕（共 2 處入口） | 通過 | 工具被處理（test/full-audit-test.js）；處理邏輯在 src/renderer/app.js 等 |
| `link` 連結〔註解〕 | 通過 | 工具被處理（test/full-audit-test.js）；處理邏輯在 src/renderer/app.js 等 |
| `measureArea` 面積〔註解〕 | 通過 | 工具被處理（test/full-audit-test.js）；處理邏輯在 src/renderer/app.js 等 |
| `measureDist` 距離〔註解〕 | 通過 | 工具被處理（test/full-audit-test.js）；處理邏輯在 src/renderer/app.js 等 |
| `measurePerim` 周長〔註解〕 | 通過 | 工具被處理（test/full-audit-test.js）；處理邏輯在 src/renderer/app.js 等 |
| `note` 便箋〔首頁〕（共 2 處入口） | 通過 | 工具被處理（test/full-audit-test.js）；處理邏輯在 src/renderer/app.js 等 |
| `placeholder` 簽名提示框〔首頁〕（共 2 處入口） | 通過 | 工具被處理（test/full-audit-test.js）；處理邏輯在 src/renderer/app.js 等 |
| `polygon` 多邊形〔首頁〕（共 2 處入口） | 通過 | 工具被處理（test/full-audit-test.js）；處理邏輯在 src/renderer/app.js 等 |
| `polyline` 折線〔首頁〕（共 2 處入口） | 通過 | 工具被處理（test/full-audit-test.js）；處理邏輯在 src/renderer/app.js 等 |
| `rect` 形狀〔首頁〕（共 4 處入口） | 通過 | 工具被處理（test/full-audit-test.js）；處理邏輯在 src/renderer/app.js 等 |
| `redact` 標記遮蔽〔保護〕 | 通過 | 工具被處理（test/full-audit-test.js）；處理邏輯在 src/renderer/app.js 等 |
| `select` 選取工具〔首頁〕（共 6 處入口） | 通過 | 工具被處理（test/full-audit-test.js）；處理邏輯在 src/renderer/app.js 等 |
| `snapshot` 快照〔首頁〕（共 3 處入口） | 通過 | 工具被處理（test/full-audit-test.js）；處理邏輯在 src/renderer/app.js 等 |
| `stamp` 圖章〔首頁〕（共 3 處入口） | 通過 | 工具被處理（test/full-audit-test.js）；處理邏輯在 src/renderer/app.js 等 |
| `strikethrough` 刪除線〔首頁〕（共 2 處入口） | 通過 | 工具被處理（test/full-audit-test.js）；處理邏輯在 src/renderer/app.js 等 |
| `text` 文字框〔首頁〕（共 4 處入口） | 通過 | 工具被處理（test/full-audit-test.js）；處理邏輯在 src/renderer/app.js 等 |
| `textsel` 選取文字〔首頁〕（共 2 處入口） | 通過 | 工具被處理（test/full-audit-test.js）；處理邏輯在 src/renderer/app.js 等 |
| `typewriter` 打字機〔首頁〕（共 4 處入口） | 通過 | 工具被處理（test/full-audit-test.js）；處理邏輯在 src/renderer/app.js 等 |
| `underline` 下底線〔首頁〕（共 2 處入口） | 通過 | 工具被處理（test/full-audit-test.js）；處理邏輯在 src/renderer/app.js 等 |
| `zoomtool` 縮放工具〔首頁〕（共 2 處入口） | 通過 | 工具被處理（test/full-audit-test.js）；處理邏輯在 src/renderer/app.js 等 |

## 7. C 標註屬性（屬性面板 prop-* + 原地編輯工具列 te-*）

屬性依物件類型顯示（gating）：文字類才有背景色/行距/邊框，形狀類才有填滿，箭頭才有箭頭形式，表單欄位才有欄位屬性；不相關屬性不出現，避免「出現卻沒作用」的空包。全部隨選即時生效，無套用按鈕。

| 項目 | 狀態 | 證據 |
|---|---|---|
| prop-text 文字內容 | 通過 | src/renderer/app.js updateProps()/applyPropsNow()，input/change 隨選即時生效 |
| prop-url 連結網址 | 通過 | src/renderer/app.js updateProps()/applyPropsNow()，input/change 隨選即時生效 |
| prop-fname 表單欄位名稱 | 通過 | src/renderer/app.js updateProps()/applyPropsNow()，input/change 隨選即時生效 |
| prop-fdef 欄位預設值 | 通過 | src/renderer/app.js updateProps()/applyPropsNow()，input/change 隨選即時生效 |
| prop-fopts 下拉選項 | 通過 | src/renderer/app.js updateProps()/applyPropsNow()，input/change 隨選即時生效 |
| prop-foption 單選選項值 | 通過 | src/renderer/app.js updateProps()/applyPropsNow()，input/change 隨選即時生效 |
| prop-freq 必填 | 通過 | src/renderer/app.js updateProps()/applyPropsNow()，input/change 隨選即時生效 |
| prop-fro 唯讀 | 通過 | src/renderer/app.js updateProps()/applyPropsNow()，input/change 隨選即時生效 |
| prop-fcalc 計算公式 | 通過 | src/renderer/app.js updateProps()/applyPropsNow()，input/change 隨選即時生效 |
| prop-fval 驗證範圍 | 通過 | src/renderer/app.js updateProps()/applyPropsNow()，input/change 隨選即時生效 |
| prop-fformat 欄位格式 | 通過 | src/renderer/app.js updateProps()/applyPropsNow()，input/change 隨選即時生效 |
| prop-ftooltip 提示文字 | 通過 | src/renderer/app.js updateProps()/applyPropsNow()，input/change 隨選即時生效 |
| prop-fborder 欄位邊框色 | 通過 | src/renderer/app.js updateProps()/applyPropsNow()，input/change 隨選即時生效 |
| prop-fbg 欄位底色 | 通過 | src/renderer/app.js updateProps()/applyPropsNow()，input/change 隨選即時生效 |
| prop-fpassword 密碼欄位 | 通過 | src/renderer/app.js updateProps()/applyPropsNow()，input/change 隨選即時生效 |
| prop-fcomb 梳狀欄位 | 通過 | src/renderer/app.js updateProps()/applyPropsNow()，input/change 隨選即時生效 |
| prop-fmaxlen 最大字數 | 通過 | src/renderer/app.js updateProps()/applyPropsNow()，input/change 隨選即時生效 |
| prop-color 顏色 | 通過 | src/renderer/app.js updateProps()/applyPropsNow()，input/change 隨選即時生效 |
| prop-opacity 不透明度 | 通過 | src/renderer/app.js updateProps()/applyPropsNow()，input/change 隨選即時生效 |
| prop-blend 混色模式 | 通過 | src/renderer/app.js updateProps()/applyPropsNow()，input/change 隨選即時生效 |
| prop-lw-range 線寬/邊框線寬滑桿 | 已修復 | src/renderer/app.js updateProps()/applyPropsNow()，input/change 隨選即時生效；文字類標籤為「邊框線寬」，滑桿與數值互相同步 |
| prop-lw 線寬數值（可自訂） | 已修復 | src/renderer/app.js updateProps()/applyPropsNow()，input/change 隨選即時生效；文字類標籤為「邊框線寬」，滑桿與數值互相同步 |
| prop-fill-on 填滿開關 | 通過 | src/renderer/app.js updateProps()/applyPropsNow()，input/change 隨選即時生效 |
| prop-fill-color 填滿色 | 通過 | src/renderer/app.js updateProps()/applyPropsNow()，input/change 隨選即時生效 |
| prop-fill-opacity 填滿透明滑桿 | 通過 | src/renderer/app.js updateProps()/applyPropsNow()，input/change 隨選即時生效 |
| prop-fill-opacity-num 填滿透明數值 | 通過 | src/renderer/app.js updateProps()/applyPropsNow()，input/change 隨選即時生效 |
| prop-arrow-style 箭頭形式 | 通過 | src/renderer/app.js updateProps()/applyPropsNow()，input/change 隨選即時生效 |
| prop-callout-style 標註樣式 | 通過 | src/renderer/app.js updateProps()/applyPropsNow()，input/change 隨選即時生效 |
| prop-font 字型（標註） | 通過 | src/renderer/app.js updateProps()/applyPropsNow()，input/change 隨選即時生效 |
| prop-italic 斜體 | 通過 | src/renderer/app.js updateProps()/applyPropsNow()，input/change 隨選即時生效 |
| prop-underline 底線 | 通過 | src/renderer/app.js updateProps()/applyPropsNow()，input/change 隨選即時生效 |
| prop-border-on 邊框開關 | 通過 | src/renderer/app.js updateProps()/applyPropsNow()，input/change 隨選即時生效 |
| prop-border-color 邊框色 | 通過 | src/renderer/app.js updateProps()/applyPropsNow()，input/change 隨選即時生效 |
| prop-size 字級 | 通過 | src/renderer/app.js updateProps()/applyPropsNow()，input/change 隨選即時生效 |
| prop-bold 粗體 | 通過 | src/renderer/app.js updateProps()/applyPropsNow()，input/change 隨選即時生效 |
| prop-align 對齊 | 通過 | src/renderer/app.js updateProps()/applyPropsNow()，input/change 隨選即時生效 |
| prop-ls 行距 | 已修復 | src/renderer/app.js updateProps()/applyPropsNow()，input/change 隨選即時生效；lineSpacing 與 lineHeight 同步寫入（舊版只寫前者=行距空包） |
| prop-bg 背景色 | 已修復 | src/renderer/app.js updateProps()/applyPropsNow()，input/change 隨選即時生效；_bgTouched 才寫入 bg，避免未碰就被預設色覆蓋 |
| prop-bg-clear 無背景 | 已修復 | src/renderer/app.js updateProps()/applyPropsNow()，input/change 隨選即時生效；_bgTouched 才寫入 bg，避免未碰就被預設色覆蓋 |
| prop-delete 刪除物件 | 通過 | src/renderer/app.js updateProps()/applyPropsNow()，input/change 隨選即時生效 |
| 原地編輯工具列 te-font 字型 | 通過 | src/renderer/textedit.js applyStyle() 即時預覽 |
| 原地編輯工具列 te-size 字級 | 通過 | src/renderer/textedit.js applyStyle() 即時預覽 |
| 原地編輯工具列 te-b 粗體 | 通過 | src/renderer/textedit.js applyStyle() 即時預覽 |
| 原地編輯工具列 te-i 斜體 | 通過 | src/renderer/textedit.js applyStyle() 即時預覽 |
| 原地編輯工具列 te-u 底線 | 通過 | src/renderer/textedit.js applyStyle() 即時預覽 |
| 原地編輯工具列 te-color 顏色 | 通過 | src/renderer/textedit.js applyStyle() 即時預覽 |
| 原地編輯工具列 te-al 靠左 | 通過 | src/renderer/textedit.js applyStyle() 即時預覽 |
| 原地編輯工具列 te-ac 置中 | 通過 | src/renderer/textedit.js applyStyle() 即時預覽 |
| 原地編輯工具列 te-ar 靠右 | 通過 | src/renderer/textedit.js applyStyle() 即時預覽 |
| 原地編輯工具列 te-lh 行距 | 已修復 | src/renderer/textedit.js applyStyle() 即時預覽 |
| 原地編輯工具列 te-del 刪除區塊 | 通過 | src/renderer/textedit.js applyStyle() 即時預覽 |
| 原地編輯工具列 te-done 完成（Esc） | 通過 | src/renderer/textedit.js applyStyle() 即時預覽 |

## 8. D 格式/ribbon 控制（opt-* / fmt-* / 縮放與狀態列）

| 項目 | 狀態 | 證據 |
|---|---|---|
| opt-stamp 圖章選擇（註解頁籤） | 通過 | src/renderer/index.html 控制項 + app.js opts()/同步邏輯；opt-* 與 fmt-* 為同一組屬性的兩處入口，需保持同步 |
| opt-color 顏色 | 通過 | src/renderer/index.html 控制項 + app.js opts()/同步邏輯；opt-* 與 fmt-* 為同一組屬性的兩處入口，需保持同步 |
| opt-size 字級 | 通過 | src/renderer/index.html 控制項 + app.js opts()/同步邏輯；opt-* 與 fmt-* 為同一組屬性的兩處入口，需保持同步 |
| opt-linewidth-range 線寬滑桿 | 通過 | src/renderer/index.html 控制項 + app.js opts()/同步邏輯；opt-* 與 fmt-* 為同一組屬性的兩處入口，需保持同步 |
| opt-linewidth 線寬數值 | 通過 | src/renderer/index.html 控制項 + app.js opts()/同步邏輯；opt-* 與 fmt-* 為同一組屬性的兩處入口，需保持同步 |
| opt-opacity 不透明度 | 通過 | src/renderer/index.html 控制項 + app.js opts()/同步邏輯；opt-* 與 fmt-* 為同一組屬性的兩處入口，需保持同步 |
| opt-fill-on 填滿開關 | 通過 | src/renderer/index.html 控制項 + app.js opts()/同步邏輯；opt-* 與 fmt-* 為同一組屬性的兩處入口，需保持同步 |
| opt-fill-color 填滿色 | 通過 | src/renderer/index.html 控制項 + app.js opts()/同步邏輯；opt-* 與 fmt-* 為同一組屬性的兩處入口，需保持同步 |
| opt-fill-opacity 填滿透明滑桿 | 通過 | src/renderer/index.html 控制項 + app.js opts()/同步邏輯；opt-* 與 fmt-* 為同一組屬性的兩處入口，需保持同步 |
| opt-fill-opacity-num 填滿透明數值 | 通過 | src/renderer/index.html 控制項 + app.js opts()/同步邏輯；opt-* 與 fmt-* 為同一組屬性的兩處入口，需保持同步 |
| opt-arrow-style 箭頭形式 | 通過 | src/renderer/index.html 控制項 + app.js opts()/同步邏輯；opt-* 與 fmt-* 為同一組屬性的兩處入口，需保持同步 |
| opt-flatten 另存時壓平表單 | 通過 | src/renderer/index.html 控制項 + app.js opts()/同步邏輯；opt-* 與 fmt-* 為同一組屬性的兩處入口，需保持同步 |
| fmt-color 顏色（格式頁籤） | 通過 | src/renderer/index.html 控制項 + app.js opts()/同步邏輯；opt-* 與 fmt-* 為同一組屬性的兩處入口，需保持同步 |
| fmt-size 字級（格式） | 通過 | src/renderer/index.html 控制項 + app.js opts()/同步邏輯；opt-* 與 fmt-* 為同一組屬性的兩處入口，需保持同步 |
| fmt-linewidth-range 線寬滑桿（格式） | 通過 | src/renderer/index.html 控制項 + app.js opts()/同步邏輯；opt-* 與 fmt-* 為同一組屬性的兩處入口，需保持同步 |
| fmt-linewidth 線寬數值（格式） | 通過 | src/renderer/index.html 控制項 + app.js opts()/同步邏輯；opt-* 與 fmt-* 為同一組屬性的兩處入口，需保持同步 |
| fmt-opacity 不透明度（格式） | 通過 | src/renderer/index.html 控制項 + app.js opts()/同步邏輯；opt-* 與 fmt-* 為同一組屬性的兩處入口，需保持同步 |
| fmt-fill-on 填滿開關（格式） | 通過 | src/renderer/index.html 控制項 + app.js opts()/同步邏輯；opt-* 與 fmt-* 為同一組屬性的兩處入口，需保持同步 |
| fmt-fill-color 填滿色（格式） | 通過 | src/renderer/index.html 控制項 + app.js opts()/同步邏輯；opt-* 與 fmt-* 為同一組屬性的兩處入口，需保持同步 |
| fmt-fill-opacity 填滿透明滑桿（格式） | 通過 | src/renderer/index.html 控制項 + app.js opts()/同步邏輯；opt-* 與 fmt-* 為同一組屬性的兩處入口，需保持同步 |
| fmt-fill-opacity-num 填滿透明數值（格式） | 通過 | src/renderer/index.html 控制項 + app.js opts()/同步邏輯；opt-* 與 fmt-* 為同一組屬性的兩處入口，需保持同步 |
| fmt-arrow-style 箭頭形式（格式） | 通過 | src/renderer/index.html 控制項 + app.js opts()/同步邏輯；opt-* 與 fmt-* 為同一組屬性的兩處入口，需保持同步 |
| home-zoom 首頁縮放比例選單 | 通過 | src/renderer/index.html 控制項 + app.js opts()/同步邏輯；opt-* 與 fmt-* 為同一組屬性的兩處入口，需保持同步 |
| zoom-slider 狀態列縮放滑桿 | 通過 | src/renderer/index.html 控制項 + app.js opts()/同步邏輯；opt-* 與 fmt-* 為同一組屬性的兩處入口，需保持同步 |
| page-input 狀態列頁碼輸入 | 通過 | src/renderer/index.html 控制項 + app.js opts()/同步邏輯；opt-* 與 fmt-* 為同一組屬性的兩處入口，需保持同步 |
| sb-single 狀態列單頁按鈕 | 通過 | src/renderer/index.html 控制項 + app.js opts()/同步邏輯；opt-* 與 fmt-* 為同一組屬性的兩處入口，需保持同步 |
| sb-two 狀態列雙頁按鈕 | 通過 | src/renderer/index.html 控制項 + app.js opts()/同步邏輯；opt-* 與 fmt-* 為同一組屬性的兩處入口，需保持同步 |
| sb-scroll 狀態列連續捲動按鈕 | 通過 | src/renderer/index.html 控制項 + app.js opts()/同步邏輯；opt-* 與 fmt-* 為同一組屬性的兩處入口，需保持同步 |

## 9. E 圖片編輯器（工具 + 面板控制）

| 項目 | 狀態 | 證據 |
|---|---|---|
| 工具 crop 裁切 | 通過 | src/renderer/image-editor.js TOOLS + setTool() 面板依工具顯示（data-tools） |
| 工具 bg 點選去背 | 通過 | src/renderer/image-editor.js TOOLS + setTool() 面板依工具顯示（data-tools） |
| 工具 magic 魔術棒 | 通過 | src/renderer/image-editor.js TOOLS + setTool() 面板依工具顯示（data-tools） |
| 工具 brush 畫筆 | 通過 | src/renderer/image-editor.js TOOLS + setTool() 面板依工具顯示（data-tools） |
| 工具 arrow 箭頭 | 通過 | src/renderer/image-editor.js TOOLS + setTool() 面板依工具顯示（data-tools） |
| 工具 rect 矩形 | 通過 | src/renderer/image-editor.js TOOLS + setTool() 面板依工具顯示（data-tools） |
| 工具 ellipse 橢圓 | 通過 | src/renderer/image-editor.js TOOLS + setTool() 面板依工具顯示（data-tools） |
| 工具 highlight 螢光標示 | 通過 | src/renderer/image-editor.js TOOLS + setTool() 面板依工具顯示（data-tools） |
| 工具 text 標註文字 | 通過 | src/renderer/image-editor.js TOOLS + setTool() 面板依工具顯示（data-tools） |
| 工具 callout 標註 | 通過 | src/renderer/image-editor.js TOOLS + setTool() 面板依工具顯示（data-tools） |
| 工具 image 圖片調整 | 通過 | src/renderer/image-editor.js TOOLS + setTool() 面板依工具顯示（data-tools） |
| ie-crop-apply 套用裁切 | 通過 | src/renderer/image-editor.js 面板控制項；test/ui-callout-test.js 驗面板切換 |
| ie-crop-clear 清除框選 | 通過 | src/renderer/image-editor.js 面板控制項；test/ui-callout-test.js 驗面板切換 |
| ie-rw 寬（像素） | 通過 | src/renderer/image-editor.js 面板控制項；test/ui-callout-test.js 驗面板切換 |
| ie-rh 高（像素） | 通過 | src/renderer/image-editor.js 面板控制項；test/ui-callout-test.js 驗面板切換 |
| ie-rpct 百分比 | 通過 | src/renderer/image-editor.js 面板控制項；test/ui-callout-test.js 驗面板切換 |
| ie-rlock 鎖定比例 | 通過 | src/renderer/image-editor.js 面板控制項；test/ui-callout-test.js 驗面板切換 |
| ie-resize-apply 套用縮放 | 通過 | src/renderer/image-editor.js 面板控制項；test/ui-callout-test.js 驗面板切換 |
| ie-tol 去背容差 | 通過 | src/renderer/image-editor.js 面板控制項；test/ui-callout-test.js 驗面板切換 |
| ie-opacity 整體不透明度 | 通過 | src/renderer/image-editor.js 面板控制項；test/ui-callout-test.js 驗面板切換 |
| ie-color 標示顏色 | 通過 | src/renderer/image-editor.js 面板控制項；test/ui-callout-test.js 驗面板切換 |
| ie-brush-size 粗細滑桿 | 通過 | src/renderer/image-editor.js 面板控制項；test/ui-callout-test.js 驗面板切換 |
| ie-brush-size-num 粗細數值 | 通過 | src/renderer/image-editor.js 面板控制項；test/ui-callout-test.js 驗面板切換 |
| ie-brush-opacity 標示不透明度 | 通過 | src/renderer/image-editor.js 面板控制項；test/ui-callout-test.js 驗面板切換 |
| ie-arrow-style 箭頭形式 | 通過 | src/renderer/image-editor.js 面板控制項；test/ui-callout-test.js 驗面板切換 |
| ie-fill-on 填滿開關 | 通過 | src/renderer/image-editor.js 面板控制項；test/ui-callout-test.js 驗面板切換 |
| ie-fill-color 填滿色 | 通過 | src/renderer/image-editor.js 面板控制項；test/ui-callout-test.js 驗面板切換 |
| ie-fill-opacity 填滿透明滑桿 | 通過 | src/renderer/image-editor.js 面板控制項；test/ui-callout-test.js 驗面板切換 |
| ie-fill-opacity-num 填滿透明數值 | 通過 | src/renderer/image-editor.js 面板控制項；test/ui-callout-test.js 驗面板切換 |
| ie-text 標註文字輸入 | 通過 | src/renderer/image-editor.js 面板控制項；test/ui-callout-test.js 驗面板切換 |
| ie-text-font 字型 | 通過 | src/renderer/image-editor.js 面板控制項；test/ui-callout-test.js 驗面板切換 |
| ie-text-size 字級 | 通過 | src/renderer/image-editor.js 面板控制項；test/ui-callout-test.js 驗面板切換 |
| ie-text-bold 粗體 | 通過 | src/renderer/image-editor.js 面板控制項；test/ui-callout-test.js 驗面板切換 |
| ie-text-italic 斜體 | 通過 | src/renderer/image-editor.js 面板控制項；test/ui-callout-test.js 驗面板切換 |
| ie-callout-styles 標註樣式格 | 通過 | src/renderer/image-editor.js 面板控制項；test/ui-callout-test.js 驗面板切換 |
| ie-rot-left 左轉 90° | 通過 | src/renderer/image-editor.js 面板控制項；test/ui-callout-test.js 驗面板切換 |
| ie-rot-right 右轉 90° | 通過 | src/renderer/image-editor.js 面板控制項；test/ui-callout-test.js 驗面板切換 |
| ie-angle 任意角度 | 通過 | src/renderer/image-editor.js 面板控制項；test/ui-callout-test.js 驗面板切換 |
| ie-rot-apply 旋轉 | 通過 | src/renderer/image-editor.js 面板控制項；test/ui-callout-test.js 驗面板切換 |
| ie-flip-h 水平翻轉 | 通過 | src/renderer/image-editor.js 面板控制項；test/ui-callout-test.js 驗面板切換 |
| ie-flip-v 垂直翻轉 | 通過 | src/renderer/image-editor.js 面板控制項；test/ui-callout-test.js 驗面板切換 |
| ie-bright 亮度 | 通過 | src/renderer/image-editor.js 面板控制項；test/ui-callout-test.js 驗面板切換 |
| ie-contrast 對比 | 通過 | src/renderer/image-editor.js 面板控制項；test/ui-callout-test.js 驗面板切換 |
| ie-sat 飽和度 | 通過 | src/renderer/image-editor.js 面板控制項；test/ui-callout-test.js 驗面板切換 |
| ie-adjust-apply 套用調整 | 通過 | src/renderer/image-editor.js 面板控制項；test/ui-callout-test.js 驗面板切換 |
| ie-adjust-reset 重設調整 | 通過 | src/renderer/image-editor.js 面板控制項；test/ui-callout-test.js 驗面板切換 |
| ie-f-gray 灰階 | 通過 | src/renderer/image-editor.js 面板控制項；test/ui-callout-test.js 驗面板切換 |
| ie-f-invert 反相 | 通過 | src/renderer/image-editor.js 面板控制項；test/ui-callout-test.js 驗面板切換 |
| ie-f-blur 模糊 | 通過 | src/renderer/image-editor.js 面板控制項；test/ui-callout-test.js 驗面板切換 |
| ie-f-sharpen 銳化 | 通過 | src/renderer/image-editor.js 面板控制項；test/ui-callout-test.js 驗面板切換 |
| ie-undo 復原 | 通過 | src/renderer/image-editor.js 面板控制項；test/ui-callout-test.js 驗面板切換 |
| ie-redo 重做 | 通過 | src/renderer/image-editor.js 面板控制項；test/ui-callout-test.js 驗面板切換 |
| ie-zoom-out 縮小檢視 | 通過 | src/renderer/image-editor.js 面板控制項；test/ui-callout-test.js 驗面板切換 |
| ie-zoom-in 放大檢視 | 通過 | src/renderer/image-editor.js 面板控制項；test/ui-callout-test.js 驗面板切換 |
| ie-zoom-fit 適合視窗 | 通過 | src/renderer/image-editor.js 面板控制項；test/ui-callout-test.js 驗面板切換 |
| ie-zoom-actual 實際大小 | 通過 | src/renderer/image-editor.js 面板控制項；test/ui-callout-test.js 驗面板切換 |
| ie-save 另存圖片 | 通過 | src/renderer/image-editor.js 面板控制項；test/ui-callout-test.js 驗面板切換 |
| ie-cancel 取消 | 通過 | src/renderer/image-editor.js 面板控制項；test/ui-callout-test.js 驗面板切換 |
| ie-apply 套用寫回 | 通過 | src/renderer/image-editor.js 面板控制項；test/ui-callout-test.js 驗面板切換 |

## 10. F AI/模型設定（模型管理 + AI 面板；AI 偏好 13 項在 G 類）

| 項目 | 狀態 | 證據 |
|---|---|---|
| mm-device-mode 執行裝置（自動/GPU/CPU） | 待實機 | src/renderer/model-manager.js；test/ui-gpu-test.js 驗顯示/保存，真 GPU 執行待實機 |
| mm-gpu-select GPU 選擇（多 GPU） | 待實機 | 同上；需多 GPU 實機 |
| mm-gpu-layers GPU layers | 待實機 | 同上；VRAM 行為待實機 |
| mm-runtime-vulkan 下載 GPU 版 llama-server | 待實機 | 需網路下載 + GPU 實機 |
| mm-refresh 重新整理狀態 | 通過 | model-manager.js 狀態讀取 |
| mm-stop 停止推論 | 待實機 | 需真模型執行中驗證 |
| 已下載模型 啟動（llama-server） | 待實機 | 需真模型 + 本機推論 |
| 已下載模型 切換啟動（先停舊） | 待實機 | 需真模型 |
| 已下載模型 停止 | 待實機 | 需真模型 |
| 刪除模型（含 mmproj） | 待實機 | model-manager.js data-delete-model，含確認框；真檔案刪除待實機 |
| 續傳下載 | 待實機 | 需網路中斷續傳情境 |
| 補下載視覺 mmproj | 待實機 | test/ui-mmproj-test.js 驗配對邏輯；真下載待實機 |
| 推薦模型一鍵下載 | 待實機 | 需網路 + 大檔案 |
| mm-search HuggingFace 搜尋 | 待實機 | 需網路 |
| mm-sort 搜尋排序 | 通過 | model-manager.js 搜尋參數 |
| mm-file-select 選擇 GGUF 檔案 | 待實機 | 需搜尋結果 |
| mm-file-download 下載所選檔案 | 待實機 | 需網路 + 大檔案 |
| 下載進度/速度/取消（mm-cancel） | 待實機 | 需真下載情境 |
| mm-ollama-model Ollama 模型名 | 待實機 | 需 Ollama 實機 |
| mm-ollama-start pull/啟動 | 待實機 | 需 Ollama 實機 |
| mm-dir 模型資料夾顯示 | 通過 | model-manager.js |
| mm-dir-change 更改模型資料夾 | 通過 | model-manager.js chooseFolder |
| mm-dir-default 用預設資料夾 | 通過 | model-manager.js |
| mm-token HF token | 通過 | 只存本機設定；gated 模型真下載待實機 |
| mm-token-save 儲存 token | 通過 | model-manager.js |
| mm-server-path llama-server 路徑 | 通過 | model-manager.js |
| mm-server-pick 選擇 llama-server | 通過 | model-manager.js |
| mm-server-save 儲存路徑 | 通過 | model-manager.js |
| mm-port llama port | 通過 | model-manager.js，下次啟動生效有提示 |
| mm-port-save 儲存 port | 通過 | model-manager.js |
| mm-runtime-install 一鍵下載 llama-server | 待實機 | 需網路下載約 27 MB + SHA-256 驗證 |
| ai-engine AI 引擎狀態顯示 | 通過 | src/renderer/v10.js；test/ui-v10-test.js |
| ai-lang 總結/翻譯語言 | 通過 | v10.js（與 llmTargetLang 連動） |
| ai-chat-lang 對話回覆語言 | 通過 | v10.js（與翻譯目標語言分開） |
| ai-chat-scope 對話上下文範圍 | 通過 | v10.js |
| ai-web-search 上網搜尋開關 | 待實機 | 需搜尋服務連線；來源顯示邏輯在 v10.js |
| ai-vision 視覺/OCR 上下文 | 待實機 | test/ui-ai-context-test.js 驗掃描件 OCR 帶入；真視覺模型待實機 |
| ai-chat-input 對話輸入 | 通過 | v10.js；test/ui-v10-test.js mock LLM |
| ai-chat-send 送出對話 | 待實機 | mock 通過；真模型回覆待實機 |
| ai-chat-stop 停止產生 | 待實機 | 需真串流情境 |
| ai-chat-clear 清除對話 | 通過 | v10.js |
| ai-chat-copy 複製回覆 | 通過 | v10.js |
| ai-copy 複製總結/翻譯結果 | 通過 | v10.js |
| ai-to-note 結果存為註解 | 通過 | v10.js |
| ai-to-txt 結果存為文字檔 | 通過 | v10.js |
| ai-agent-input Agent 指令輸入 | 通過 | src/renderer/agent.js |
| ai-agent-run Agent 執行（預覽勾選） | 待實機 | test/ui-agent-test.js / ui-agent-translate-test.js 驗流程；真模型待實機 |
| ai-tr-lang 翻譯取代目標語言 | 通過 | agent.js |
| ai-tr-scope 翻譯取代範圍 | 通過 | agent.js |
| ai-tr-run 翻譯取代執行 | 待實機 | ui-agent-translate-test.js 驗取代流程；真模型待實機 |

## 11. G 偏好設定（87 項 / 37 類 + 已移除假選項 3）

37 類中 3 類無設定項但有誠實 note：色彩管理（無 ICC 管線）、檔案關聯（腳本註冊）、雲端儲存（離線定位不做）。AI/LLM 類 13 項含引擎/API/Ollama/llama.cpp/目標語言/串流/上網搜尋。

| 項目 | 狀態 | 證據 |
|---|---|---|
| 〔一般〕`author` 您的姓名（圖章 {姓名}、註解作者） | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔） |
| 〔一般〕`confirmDelete` 刪除註解/頁面前先確認 | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔） |
| 〔一般〕`recentCount` 最近檔案顯示數量 | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔） |
| 〔一般〕`restoreSession` 啟動時還原上次工作階段提示 | 已修復 | v6.js checkRecovery() 讀 prefs.restoreSession，關閉時不跳還原提示並清復原指標（2026-12-24） |
| 〔文件〕`openInNewTab` 開啟檔案時用新分頁 | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔） |
| 〔文件〕`autosaveRecovery` 自動保存復原狀態（秒，0=關閉） | 已修復 | v6.js scheduleRecovery() 依 prefs.autosaveRecovery 秒數排程（0=關閉），改偏好即重排（2026-12-24） |
| 〔文件〕`backupOnOverwrite` 原地覆寫儲存前自動備份 .bak | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔） |
| 〔頁面顯示〕`defaultZoom` 開啟文件預設縮放（%，0=符合寬度） | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔） |
| 〔頁面顯示〕`defaultView` 預設檢視模式 | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔） |
| 〔頁面顯示〕`smoothZoom` Ctrl+滾輪平滑縮放 | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔）；test/prefs-wiring-test.js 本輪通過此項 |
| 〔檢視〕`showRulers` 顯示尺規 | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔） |
| 〔檢視〕`showGrid` 顯示格線 | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔）；test/full-audit-test.js 明確斷言已接線 |
| 〔檢視〕`snapGuides` 物件吸附參考線 | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔） |
| 〔檢視〕`units` 量測單位 | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔）；test/full-audit-test.js 明確斷言已接線 |
| 〔編輯〕`defaultFontSize` 新增文字預設字級 | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔） |
| 〔編輯〕`defaultColor` 工具預設顏色 | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔） |
| 〔編輯〕`defaultLineWidth` 形狀/線條預設線寬 | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔） |
| 〔編輯〕`defaultOpacity` 註解預設不透明度（%） | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔） |
| 〔註解〕`annotAuthor` 註解作者（空白=用姓名） | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔） |
| 〔註解〕`highlightColor` 螢光筆預設顏色 | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔） |
| 〔註解〕`notePopup` 新增便利貼後自動開啟內容 | 已修復 | app.js 兩處便利貼建立讀 prefs.notePopup，關閉時不自動開編輯器（2026-12-24） |
| 〔表單〕`fieldFontSize` 新欄位預設字級 | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔） |
| 〔表單〕`flattenOnSave` 另存時壓平表單（預設勾選） | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔） |
| 〔表單〕`highlightFields` 醒目標示表單欄位 | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔）；test/prefs-wiring-test.js 本輪通過此項 |
| 〔搜尋〕`searchCase` 搜尋預設區分大小寫 | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔） |
| 〔搜尋〕`searchWord` 搜尋預設全字比對 | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔） |
| 〔搜尋〕`searchRegex` 搜尋預設使用正則 | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔） |
| 〔OCR〕`ocrLang` OCR 語言 | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔）；test/prefs-wiring-test.js 本輪通過此項 |
| 〔OCR〕`ocrDpi` OCR 渲染 DPI | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔）；test/prefs-wiring-test.js 本輪通過此項 |
| 〔OCR〕`ocrPreprocess` OCR 前處理（對比/二值化） | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔）；test/prefs-wiring-test.js 本輪通過此項 |
| 〔匯出/轉換〕`exportDpi` 匯出圖片預設 DPI | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔） |
| 〔匯出/轉換〕`exportFormat` 匯出圖片預設格式 | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔） |
| 〔匯出/轉換〕`optimizeOnSave` 另存時使用物件串流最佳化 | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔）；test/prefs-wiring-test.js 本輪通過此項 |
| 〔列印〕`printCopies` 列印預設份數 | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔） |
| 〔列印〕`printGrayscale` 列印預設灰階 | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔） |
| 〔列印〕`printFit` 列印預設縮放 | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔）；test/prefs-wiring-test.js 本輪通過此項 |
| 〔安全〕`encryptMethod` 加密演算法 | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔）；test/prefs-wiring-test.js 本輪通過此項 |
| 〔安全〕`warnCoverText` 存檔時警告遮蓋文字殘留 | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔）；test/prefs-wiring-test.js 本輪通過此項 |
| 〔簽章〕`signerName` 簽署人姓名（空白=用姓名） | 已修復 | app.js 數位簽章對話框預填 prefs.signerName（空白用 author），簽署後回存（2026-12-24） |
| 〔簽章〕`tsaUrl` 時間戳記 TSA 網址 | 已修復 | app3.js TSA 對話框讀寫 prefs.tsaUrl，v3store 只作同步鏡像（2026-12-24） |
| 〔身分〕`email` 電子郵件（表單送出預設） | 已修復 | app3.js 表單送出對話框預填 mailto:prefs.email（2026-12-24） |
| 〔身分〕`organization` 組織/單位 | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔）；test/prefs-wiring-test.js 本輪通過此項 |
| 〔語言〕`docLanguage` 文件語言標記（另存時寫入 Lang） | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔）；test/prefs-wiring-test.js 本輪通過此項 |
| 〔外觀〕`dark` 深色模式 | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔） |
| 〔外觀〕`accentColor` 強調色 | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔） |
| 〔工具列/版面〕`layout` 版面配置預設 | 已修復 | prefs.layout 為單一來源、選項改對齊實際版面預設（standard/reading/editing/forms/minimal，舊 compact/wide 自動遷移），偏好改版面即時套用、版面對話框同步回寫（2026-12-24） |
| 〔工具列/版面〕`ribbonCollapsed` 啟動時收合功能區 | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔） |
| 〔工具列/版面〕`ribbonIconSize` 功能區圖示大小 | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔） |
| 〔工具列/版面〕`ribbonLabelMode` 功能區文字顯示 | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔） |
| 〔快捷鍵〕`altAccessKeys` Alt+字母切換分頁 | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔）；test/prefs-wiring-test.js 本輪通過此項 |
| 〔效能〕`thumbBatch` 縮圖批次渲染數量 | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔）；test/prefs-wiring-test.js 本輪通過此項 |
| 〔效能〕`renderScaleCap` 頁面渲染倍率上限 | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔）；test/prefs-wiring-test.js 本輪通過此項 |
| 〔快取/記憶體〕`textCachePages` 文字快取頁數上限 | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔）；test/prefs-wiring-test.js 本輪通過此項 |
| 〔無障礙〕`a11yLang` 無障礙修正文件語言 | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔）；test/prefs-wiring-test.js 本輪通過此項 |
| 〔無障礙〕`a11yTitleFromFile` 以檔名作文件標題顯示 | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔）；test/prefs-wiring-test.js 本輪通過此項 |
| 〔朗讀〕`readRate` 朗讀速度（0.5–2） | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔）；test/prefs-wiring-test.js 本輪通過此項 |
| 〔朗讀〕`readPitch` 朗讀音調（0.5–2） | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔）；test/prefs-wiring-test.js 本輪通過此項 |
| 〔字型〕`embedFonts` 另存時嵌入字型子集（關閉=完整嵌入，檔案較大） | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔）；test/prefs-wiring-test.js 本輪通過此項 |
| 〔測量〕`measureUnit` 測量顯示單位 | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔）；test/prefs-wiring-test.js 本輪通過此項 |
| 〔測量〕`measureDecimals` 測量小數位數 | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔）；test/prefs-wiring-test.js 本輪通過此項 |
| 〔圖章〕`stampDefault` 預設圖章 | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔）；test/prefs-wiring-test.js 本輪通過此項 |
| 〔圖章〕`stampDateFormat` 圖章日期格式 | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔）；test/prefs-wiring-test.js 本輪通過此項 |
| 〔書籤〕`bookmarkZoom` 新增書籤目的地縮放 | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔）；test/prefs-wiring-test.js 本輪通過此項 |
| 〔頁面〕`newPageSize` 新增空白頁尺寸 | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔）；test/prefs-wiring-test.js 本輪通過此項 |
| 〔附件〕`attachWarnSize` 附件大小警告（MB） | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔）；test/prefs-wiring-test.js 本輪通過此項 |
| 〔圖層〕`layerDefaultVisible` 圖層預設顯示 | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔）；test/prefs-wiring-test.js 本輪通過此項 |
| 〔JavaScript〕`jsEnabled` 啟用文件 JavaScript（受限子集） | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔）；test/prefs-wiring-test.js 本輪通過此項 |
| 〔JavaScript〕`jsConsoleLimit` 主控台輸出上限（行） | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔）；test/prefs-wiring-test.js 本輪通過此項 |
| 〔更新〕`updateUrl` 檢查更新 JSON 網址（手動） | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔）；注意：自動檢查讀 prefs.updateUrl，手動檢查對話框讀 v3store.updateUrl，兩處未同步 |
| 〔更新〕`updateAutoCheck` 啟動時自動檢查更新 | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔）；test/prefs-wiring-test.js 本輪通過此項 |
| 〔備份/復原〕`recoveryEnabled` 異常關閉復原 | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔）；test/prefs-wiring-test.js 本輪通過此項 |
| 〔備份/復原〕`backupSuffix` 備份副檔名 | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔） |
| 〔AI / LLM〕`llmEngine` LLM 引擎 | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔） |
| 〔AI / LLM〕`llmApiBaseUrl` API base URL | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔） |
| 〔AI / LLM〕`llmApiKey` API 金鑰（只存本機設定檔） | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔） |
| 〔AI / LLM〕`llmApiModel` API 模型名 | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔） |
| 〔AI / LLM〕`llmOllamaUrl` Ollama 端點網址 | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔） |
| 〔AI / LLM〕`llmOllamaModel` Ollama 模型名（先 ollama pull 下載） | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔） |
| 〔AI / LLM〕`llmLlamaUrl` llama.cpp 端點網址（啟動後自動填） | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔） |
| 〔AI / LLM〕`llmLlamaModel` llama.cpp 模型名（啟動後自動填） | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔） |
| 〔AI / LLM〕`llmTargetLang` 總結/翻譯目標語言 | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔） |
| 〔AI / LLM〕`llmChunkChars` 長文件每段字數上限 | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔） |
| 〔AI / LLM〕`llmStream` 串流輸出（邊產生邊顯示） | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔） |
| 〔AI / LLM〕`searchApiUrl` 上網搜尋 API URL（空白=免金鑰公開搜尋，可含 {q}） | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔） |
| 〔AI / LLM〕`searchApiKey` 搜尋 API 金鑰（只存本機） | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔） |
| 〔進階〕`enginePreferRust` 優先使用 Rust 核心（失敗自動 fallback JS） | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔） |
| 〔進階〕`contentStreamLimitMB` 內容串流解析上限（MB） | 通過 | 消費點存在（scripts/property-audit.js 嚴格檢查，排除定義檔） |
| `uiLanguage` 介面語言假選項 | 移除 | test/prefs-wiring-test.js 本輪斷言已移除；分類 note 誠實說明原因（src/v8-core.js） |
| `colorIntent` 色彩意圖假選項 | 移除 | test/prefs-wiring-test.js 本輪斷言已移除；分類 note 誠實說明原因（src/v8-core.js） |
| `fallbackFont` 備援字型假選項 | 移除 | test/prefs-wiring-test.js 本輪斷言已移除；分類 note 誠實說明原因（src/v8-core.js） |

## 12. H 已修復回歸清單（跨類重列，不計入總數）

| 項目 | 狀態 | 證據 |
|---|---|---|
| textblock 背景色（prop-bg） | 已修復 | src/renderer/app.js _bgTouched 寫入 bg，繪製讀 a.bg |
| textblock 行距（prop-ls / te-lh） | 已修復 | lineSpacing 與 lineHeight 同步寫入 |
| textblock 框線寬（prop-lw，文字類標「邊框線寬」） | 已修復 | app.js hasLw 含文字類，滑桿+數值同步 |
| 覆蓋改字原地編輯 | 已修復 | src/renderer/textedit.js openInlineCover()，原文預填、commit 成 textblock，不跳對話框 |
| 右鍵「編輯文字」/雙擊再編輯 | 已修復 | src/renderer/ux.js annMenuItems() + dblclick inlineEditAnn()，保留原類型與樣式 |
| ribbon 標籤裁切 | 已修復 | src/renderer/styles.css panel 依內容高度；test/ui-ribbon-label-test.js 全分頁×圖示大小×文字設定×視窗寬 |
| 目錄文字消失 | 已修復 | test/ui-edit-paths-test.js edittext TOC 段落編輯；test/v3-test.js 目錄頁文字斷言 |
| 屬性面板依類型 gating | 已修復 | app.js updateProps() TEXT_TYPES/hasColor/hasOpacity/hasLw/hasSize，不相關屬性不出現 |

## 13. 建議後續（只建議，本文件未改碼）

1. ~~7 項待驗偏好~~ 已全數接線（2026-12-24），嚴格檢查已併入兩支測試。
2. ~~版面/TSA/更新網址雙儲存~~ 已合併為 prefs 單一來源＋v3 鏡像同步，舊值一次性遷移（2026-12-24）。
3. A 類效果層驗證：重跑 button-audit 與各 ui-*.js，並以 wang 真 Windows 驗收清單為準；本清單狀態欄未來可加「實機確認日期」欄。
4. 新增控制項時同步更新本清單與 `scripts/property-audit.js` 盤點，避免清單與程式脫節。
