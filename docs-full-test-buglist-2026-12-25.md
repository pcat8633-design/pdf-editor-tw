# 全功能嚴肅測試 Bug 清單（2026-12-25，v12.10.0 + 未發版修復）

分工：Egg W 測編輯/註解/頁面/表單/檢視/AI/列印/偏好全套；PcatEgg 已同意獨立複驗 AI/模型/列印/偏好/打包開啟＋抽查四模式選字，結果貼 Discussions #85/#86 自己帳號，不重複跑已成功 CI。

## 已修復（本機，待同步 push、CI、PcatEgg 複驗、wang 實機）
1. 🔴 遮蔽未套用直接存檔外洩：saveAs 現在攔截警告「黑框下原文仍可擷取」，取消存檔先套用遮蔽。
2. 🟠 粗體/圖章文字雙重繪製（搜尋/複製重複兩次）：改單次繪製+描邊（borderWidth），export 20/20、text-bg-border 20/20。
3. 🟠 模型/llama 下載取消崩潰 ERR_STREAM_DESTROYED：寫入串流加 error 處理、取消先等落盤關閉；npm test 全過 exit 0。
4. 🟡 Ribbon 大圖示被自動收納壓回 24px：大圖示優先，fit 時 40/36/32px。
5. 🟡 縮圖大小滑桿非即時：change→input。
6. Cargo 版號 12.0.0→12.10.0 同步。
7. 守門測試失效修復：ui-fit-matrix（v3Scroll 已移除→狀態列連續）10/10；ui-tool-residue 分割+連續期望更新 34/34；ui-v10 模型面板標題 26/26；ui-v12.1 AI 對話先切頁籤 27/27；ui-v12 存檔 modal 卡死+回單頁按鈕 102/102（原 91 PASS/2 FAIL 後逾時）。

## 測試數字
- npm test（node 全套）exit 0。
- A 檢視：view-switch 115/115、bookmark 13/13、zoom-roundtrip 21/21、zoom-selection 47/47、close 7/7、button-audit 244 顆死按鈕 0。
- B 編輯：node 24 支 800 項、UI 14 支 498 項全 PASS。
- C AI/列印：node 582 PASS、UI 多數 PASS（FAIL 已修如上）。

## 待處理/待裁決
- 首頁 ribbon 群組少「頁面/傳送」（shell 測試依 wang 截圖預期）：若精簡非刻意應補回，wang 習慣即規格。
- ui-shell 列印後中斷（harness 缺 list-printers stub）：後段分頁測試未驗，補 stub 定位。
- 貼上剪貼簿無專門 UI 測試：補圖片/文字貼上、空剪貼簿、輸入框 Ctrl+V 不攔截。
- 跨頁連續選字複製未驗（只驗單頁內）。
- FEATURE_PARITY.md 過期（v10 統計）：隨版更新。
- dist-tauri 為舊前端：打包前重跑 prepare + 啟動 gate，核版號/llama.cpp。

## 誠實未測
真實 Windows/Tauri 打包開啟、真印表機、真 GPU/Vulkan/RTX VRAM、真 HF 下載與模型推論、掃描器、Acrobat 簽章驗證、AutoCAD DWG。模擬通過≠實機通過，Issue 不 close 待 wang。
