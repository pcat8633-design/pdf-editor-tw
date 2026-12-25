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
8. 首頁 ribbon 少「頁面/傳送」群組裁決：非遺失，是 v12.4 功能選單重新分類（#57，docs-menu-inventory.md 明載「頁面：組織頁籤為唯一入口（移除首頁頁面群組）」「首頁移除傳送群組（分享頁籤與快速存取已有）」）的刻意合併，#57 已於 2026-12-24 依 wang 要求關閉。ui-shell 期望更新為現行六群組，並新增斷言頁面操作（組織頁籤）與傳送（分享頁籤+快速存取）仍可達。若 wang 習慣上仍要首頁有這兩群組，屬推翻 #57 合併決策，需 wang 明示再補回。
9. ui-shell 列印後中斷修復：harness 補 list-printers（印表機清單）與 print-html stub 及其他缺漏 channel stub；列印段改用 #58 新版範圍按鈕（#pr-range-seg，舊 input[name=pr-range] 已不存在、是實際中斷點），斷言印表機下拉填入/預設選取與圖像路徑送印（1 頁 x 2 份 = 2 張）。ui-shell 79/79（連跑兩次），後段文件分頁/右鍵/Ctrl+Tab/Ctrl+W 已驗。另修 ui-print 拖曳拉伸斷言受 localStorage 殘留視窗大小影響（下限 720px clamp 為刻意），ui-print 16/16 連跑兩次。

## 測試數字
- npm test（node 全套）exit 0。
- A 檢視：view-switch 115/115、bookmark 13/13、zoom-roundtrip 21/21、zoom-selection 47/47、close 7/7、button-audit 244 顆死按鈕 0。
- B 編輯：node 24 支 800 項、UI 14 支 498 項全 PASS。
- C AI/列印：node 582 PASS、UI 多數 PASS（FAIL 已修如上）。

10. 貼上剪貼簿專門 UI 測試新增（test/ui-clipboard-paste-test.js 17/17）：真剪貼簿+真實按鍵/滑鼠，Ctrl+V/右鍵貼圖片與文字真的加入物件、空剪貼簿不崩潰有提示、輸入框 Ctrl+V 不攔截。實作無 bug。
11. 🟠 跨頁連續選字複製真 bug 修復：原選取模型單頁、拖曳事件只掛起始頁，單頁連續跨頁只選到殘字、雙頁連續跨頁選取為 null。新增跨頁選取模型（selectionAcrossPages，逐頁高亮/標記、Ctrl+C 含兩頁、AI 翻譯選取範圍涵蓋每頁）、拖曳改 document 追蹤+邊緣自動捲動。test/ui-crosspage-select-test.js 19/19；回歸 view-switch 115/115、select-tools 6/6、zoom-selection 47/47、core-edit 39/39。分割+連續與雙頁（非連續）跨頁拖曳仍單頁選取，未做。
12. FEATURE_PARITY.md 更新至 v12.10.2 逐列重數：總計 193｜已完成 129｜部分完成 55｜未完成 1（增量/線性化儲存 #5）｜不做 5｜無法等效 3；舊 v10 統計作廢。README/盤點文件同步。
13. dist-tauri 重產（prepare exit 0，產物 v12.10.2、無裸 import/node_modules 殘留、llama.cpp bundle 對照與 SHA 檢查通過）；prepare 守門補強：攔所有裸 import 形式（單/雙引號、動態 import()、頂層+lib/）、版號 gate、llama.cpp 對照檢查。

## 待處理/待裁決
- （本清單原待處理項已全數處理，見已修復 8–13；首頁「頁面/傳送」群組是否補回待 wang 明示，見第 8 項。）
- 分割+連續、雙頁（非連續）模式跨頁拖曳選字仍單頁選取（見第 11 項）。
- Tauri 版剪貼簿路徑（navigator.clipboard）未測，只測 Electron IPC。

## 誠實未測
真實 Windows/Tauri 打包開啟、真印表機、真 GPU/Vulkan/RTX VRAM、真 HF 下載與模型推論、掃描器、Acrobat 簽章驗證、AutoCAD DWG。模擬通過≠實機通過，Issue 不 close 待 wang。
