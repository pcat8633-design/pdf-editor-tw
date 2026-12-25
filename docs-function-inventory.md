# 全功能盤點（#62）

產生：node scripts/function-inventory.js；效果斷言由 UI 測試套件負責
（button-audit 全按鈕掃描 + 各功能 UI 測試），本表核對入口與 handler 對應。

- ribbon data-act 按鈕：250（不重複功能 189）
- 工具 data-tool 入口：81（不重複工具 41）
- 分割下拉項目：53
- 右鍵/選單 label 項目（原始碼掃描）：44
- 無 handler 的 data-act：無

## 重複入口（同一功能多處，保留常用位置）

- open×3
- save×2
- saveOptimized×3
- print×2
- v3SendTo×2
- undo×2
- redo×2
- prev×2
- next×2
- prefs×3
- v3Layout×2
- searchReplace×2
- copySel×2
- v3Clipboard×3
- zoomOut×3
- zoomIn×3
- actualSize×3
- fitP×3
- fitW×3
- rotate×2
- twoPage×3
- scrollPage×3
- extractImages×3
- replaceImage×3
- image×3
- customStamp×2
- sign×2
- singlePage×2
- splitView×2
- twoScrollPage×2
- createImages×4
- createText×3
- createWeb×2
- v3Office×3
- v3Scanner×2
- v3Markdown×2
- combine×3
- portfolio×2
- exportImages×2
- about×2
- duplicate×2
- delann×2

## 誠實限制（非死按鈕，屬已知不做/不等效）

- 見 FEATURE_PARITY.md：193 項中 5 不做、3 無法等效（雲端協作、商業 OCR 等），算法見該表文首。
- 掃描器/印表機/簽章憑證等需實機硬體，模擬測試只能驗邏輯與參數。

## 2026-12-25 再盤點（v12.10.2）
- 入口重數：250 data-act 按鈕（不重複 189）、81 工具入口（不重複 41）、53 分割下拉、無 handler 的 data-act：無。
- 本次以 scripts/function-inventory.js 相同掃描邏輯重算（未直接執行該腳本，以免覆寫下方 #64 紀錄）。

## #64 再盤點（2026-12-24）
- test/full-audit-test.js 20/20：186 data-act 全有 handler、41 工具全被處理、87 偏好全有消費點。
- 修復未接線偏好：showGrid（格線繪製）、units（量測單位，與 measureUnit 同步）。
- button-audit 243 按鈕 UNEXPECTED-DEAD 0；NO-CHANGE 32 項皆需前置條件（選取文字/選檔/先有書籤等），非空包。
- #66 書籤層級：拖曳改順序/成子書籤、Tab/Shift+Tab 縮排、工具列升/降層、展開收合；匯出真巢狀大綱驗證。
