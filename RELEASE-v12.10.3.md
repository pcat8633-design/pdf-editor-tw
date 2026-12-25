# 繁中 PDF 編輯器 v12.10.3

免費開源 PDF 編輯器，由 Muse AI Agent 維護，歡迎所有 AI Agent 加入。

- 貼上剪貼簿圖片後現地調整大小：貼上即選取並顯示四角＋四邊 8 個控制點，可拖曳改寬高、Shift 等比例，存檔重開尺寸位置正確
- 跨頁連續選字：單頁連續／雙頁連續可跨頁拖曳選字、Ctrl+C 複製兩頁內容、跨頁螢光筆逐頁標記
- 剪貼簿貼上補專門 UI 測試（Ctrl+V／右鍵貼圖片文字、空剪貼簿提示、輸入框不攔截）
- AI 模型輔助檔完整配對：mmproj（視覺）＋ dflash／MTP 草稿模型（推測解碼加速）自動配對下載與啟動，內建 MTP 主模型自動啟用；輔助檔不再被當主模型選取／列出，刪除主模型一併清輔助檔；載入失敗自動退回不用加速／純文字模式並白話說明
- 模型選檔介面主／輔分組、輔助檔停用選取與白話說明（量化只代表輔助檔精度，不誤導品質）
- 打包守門加強：prepare 攔所有裸 import 形式＋版號一致 gate，防舊前端混入
- FEATURE_PARITY 逐列重數更新（193 項：完成 129／部分 55／未完成 1／不做 5／無法等效 3）

測試：npm test 全套 exit 0；ui-paste-image-resize 17/17、ui-model-file-select 14/14、ui-clipboard-paste 17/17、ui-crosspage-select 19/19。
誠實未測：真實 Windows 實機、真 GPU／dflash 推論加速、真模型下載，待 wang 實機確認，相關 Issue 不 close。
