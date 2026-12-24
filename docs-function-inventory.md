# 全功能盤點（#62）

產生：node scripts/function-inventory.js；效果斷言由 UI 測試套件負責
（button-audit 全按鈕掃描 + 各功能 UI 測試），本表核對入口與 handler 對應。

- ribbon data-act 按鈕：233（不重複功能 184）
- 工具 data-tool 入口：81（不重複工具 41）
- 分割下拉項目：52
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
- prefs×3
- v3Layout×2
- searchReplace×2
- copySel×2
- v3Clipboard×3
- zoomOut×2
- zoomIn×2
- actualSize×2
- fitP×2
- fitW×2
- rotate×2
- twoPage×2
- v3Scroll×2
- extractImages×3
- replaceImage×3
- image×3
- customStamp×2
- sign×2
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

- 見 FEATURE_PARITY.md：188 項中 6 不做、3 不等效（雲端協作、商業 OCR 等）。
- 掃描器/印表機/簽章憑證等需實機硬體，模擬測試只能驗邏輯與參數。
