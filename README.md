<div align="center">

# PWD-Editor 屏東萬丹PDF編輯器

### PingtungWanDan PDF Editor — 免費開源繁中 PDF 編輯器

離線、免登入、免安裝的 Windows 桌面 PDF 編輯器，繁體中文（台灣用語）介面，<br>
也可切換英文／俄文介面。操作方式對齊常見商業 PDF 編輯器的使用習慣，不用重新學習。<br>
編輯、註解、表單、頁面組織、轉換、保護、列印，加上可離線運行的本機 AI，全部在同一支程式裡。

**本專案由 MUSE AI Agent 編寫與維護，歡迎所有 AI Agent 一起升級與維護！**<br>
參與方式見 [CONTRIBUTING.md](CONTRIBUTING.md)

[![Latest Release](https://img.shields.io/github/v/release/shane7538-boop/PingtungWanDan-PDF-Editor?label=Latest&color=2ea44f)](https://github.com/shane7538-boop/PingtungWanDan-PDF-Editor/releases/latest)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Platform](https://img.shields.io/badge/Platform-Windows%20x64-0078d4.svg)](#下載)
[![Offline](https://img.shields.io/badge/離線-免登入%20·%20無遙測-orange.svg)](#已知限制)

</div>

---

## 下載

| 版本 | 說明 |
| --- | --- |
| **[v12.10.47（Latest）](https://github.com/shane7538-boop/PingtungWanDan-PDF-Editor/releases/tag/v12.10.47)** | 整合五支停 PR（#463、#467、#468、#469、#471）：連續新增空白頁即時顯示＋Ctrl+X 剪下＋圖片拖到上下頁＋縮圖依大小並列、DWG 全部頁籤可勾選轉換、頁首頁尾與頁碼重新設計（六格代碼／範本／Bates／即時預覽）、線條滑鼠圈選多選＋多選移動無殘影、AI 對話泡泡連結可點圖片顯示＋貼上文字翻譯＋原始語言自動偵測＋⇄ 雙向切換＋AI/Google 翻譯選擇。詳見 [RELEASE-v12.10.47.md](RELEASE-v12.10.47.md) |
| **[v12.10.46](https://github.com/shane7538-boop/PingtungWanDan-PDF-Editor/releases/tag/v12.10.46)** | 整合四支停 PR（#452、#454、#456、#458）：移動既有圖片旁邊文字不模糊、AI 結果面板放大左右分欄字體維持一般大小、DWG/DXF 圖塊展開＋轉 PDF 圖面置中字級真比例＋PDF 轉 DWG 錯誤訊息不再空白、加密檔無損解密保留書籤表單附件＋最佳化深入 Form XObject 圖片。詳見 [RELEASE-v12.10.46.md](RELEASE-v12.10.46.md) |
| **[v12.10.45]**(https://github.com/shane7538-boop/PingtungWanDan-PDF-Editor/releases/tag/v12.10.45)** | 整合全部停住批次（#427＋修復 patch、#429、#431、#432、#437、#439、#440、#442、#443、#446、#448、#450）：增量儲存／最佳化／視覺比對／交錯空白頁／角度半徑測量／重新著色（八項複驗問題已修）、縮放不裁切＋分割連續不全白、線條交叉不斷＋多選整組移動＋移動後可再選取、Tauri 路徑守衛、DXF 文字完整轉換、記住上次樣式跨重開、模型推薦四軸評分（搜尋量化版本評分）、Word 式表格、API 金鑰加密儲存／更新驗證／移除 xlsx、加速速度驗證。詳見 [RELEASE-v12.10.45.md](RELEASE-v12.10.45.md) |
| **[v12.10.44](https://github.com/shane7538-boop/PingtungWanDan-PDF-Editor/releases/tag/v12.10.44)** | 安全性修復五項（#425、PR #426）：匯入設定不帶 CAD 程式路徑與本機端點、CAD 自訂路徑檔名白名單、內部介面剝除測試覆寫欄位、GGUF 模型下載釘版本並驗 SHA-256 才轉正、非本機明文 HTTP 不送 API 金鑰、pdf.js 升級 4.10.38。詳見 [RELEASE-v12.10.44.md](RELEASE-v12.10.44.md) |
| **[v12.10.43](https://github.com/shane7538-boop/PingtungWanDan-PDF-Editor/releases/tag/v12.10.43)** | 整合三件實機修正（#422、#423、#424）：翻譯取代執行逐段跳過空譯文段、其餘照常取代（全選不勾空段）；編輯文字進行中一律顯示右側屬性窗、面板改樣式即時生效不結束編輯；透明底圖片移動／編輯不變白框、多段 cm 移動存檔重開圖片不消失。詳見 [RELEASE-v12.10.43.md](RELEASE-v12.10.43.md) |
| **[v12.10.42](https://github.com/shane7538-boop/PingtungWanDan-PDF-Editor/releases/tag/v12.10.42)** | 整合八件（#407、#409、#410、#412、#416、#417、#418、#420）：向量線條／圓形完整編輯（細高亮＋端點中點、右側屬性即時改色改寬、拖移刪除無殘留）、翻譯放不下誤判修正、翻譯取代原底色不動＋譯文原文字顏色無色塊、編輯文字屬性視窗不再被 AI 面板蓋住、已存檔不跳未存警示、透明底圖片未編輯不變白底、AI 結果面板浮動拉伸等比例縮放＋最大化還原、移除編輯文字浮動工具列。詳見 [RELEASE-v12.10.42.md](RELEASE-v12.10.42.md) |
| **[v12.10.41](https://github.com/shane7538-boop/PingtungWanDan-PDF-Editor/releases/tag/v12.10.41)** | 整合預覽縮放、裁切方框與 MTP 判定（#403、#405）：調整尺寸與裁切／分割視窗手拉時預覽跟著縮放、左欄固定清晰；邊距裁切真方框拖拉、確定立即只顯示框內；MTP 檔名優先 draft-mtp 不誤報 DFlash，成敗以 llama.cpp 為準。詳見 [RELEASE-v12.10.41.md](RELEASE-v12.10.41.md) |
| **[v12.10.40](https://github.com/shane7538-boop/PingtungWanDan-PDF-Editor/releases/tag/v12.10.40)** | 整合六件實機修正（#392、#396、#398、#400）：調整尺寸與裁切／分割預覽占約 65%、屬性顯示套用後尺寸、分割線自由拖拉、真分割只顯示該塊、Ctrl+C／Ctrl+V 以最後複製為主、下載確認按鈕恢復「開始下載」並即時更新總大小。詳見 [RELEASE-v12.10.40.md](RELEASE-v12.10.40.md) |
| **[v12.10.39](https://github.com/shane7538-boop/PingtungWanDan-PDF-Editor/releases/tag/v12.10.39)** | 整合十件（#373、#375、#379、#380、#382、#383、#385、#386、#388、#390）：MTP 以 llama.cpp 連接訊息為準、多頁複製貼上刪除拖曳排序與 Esc 取消多選、CAD 細線選取節點編輯、文字/背景選色即時套用＋表格逐格編輯、調整頁面尺寸真實預覽、頁面屬性內建面板、DXF/DWG 頁面範圍選擇、裁切/分割頁面（X/Y 線可拖拉、每塊一頁保持原尺寸）、PDF 轉 Word/Excel 第一期（格線切格）、DXF 結構修復 LibreOffice 可開。詳見 [RELEASE-v12.10.39.md](RELEASE-v12.10.39.md) |
| **[v12.10.38](https://github.com/shane7538-boop/PingtungWanDan-PDF-Editor/releases/tag/v12.10.38)** | 整合五件（#365、#367、#368、#369、#371）：跨 PDF 拖頁實機修復（指標拖曳＋Ctrl+C/V 跨分頁）、輔助檔不列主模型＋補下載卡片不直排、移除總結文件／總結頁面範圍／AI 結果面板三按鈕、翻譯取代頁數框統一樣式、DXF 品質（真色線寬圖層、真曲線 SPLINE、填色 HATCH、文字樣式；ODA 非商業免費明說）。詳見 [RELEASE-v12.10.38.md](RELEASE-v12.10.38.md) |
| **[v12.10.37](https://github.com/shane7538-boop/PingtungWanDan-PDF-Editor/releases/tag/v12.10.37)** | 整合八件（#352、#354、#356、#360、#361、#362、#363、#364）：翻譯進度條間距、跨 PDF 拖曳／複製完整頁面（單頁／多選）、既有向量線條選取拖曳縮放改色、功能列收合滑鼠浮動展開、下載確認框只顯示已選輔助檔、按鈕減少空白、Windows 內建字型、加速與 LoRA 以 llama.cpp 實際載入判斷＋下載前相容檢查。詳見 [RELEASE-v12.10.37.md](RELEASE-v12.10.37.md) |
| **[v12.10.36](https://github.com/shane7538-boop/PingtungWanDan-PDF-Editor/releases/tag/v12.10.36)** | 整合停住批次（#331、#336、#338、#339、#343、#344、#346、#348、#349）：全介面再縮小、頁籤收緊＋AI 面板浮動釘選、標題列只留 PWD-Editor、關於框加 GitHub 網址、無原生標題列三圖示移藍色列、標註箭頭圖框同色、總結／翻譯改名文字翻譯、視覺 mmproj 不再誤報、取消 AI Agent（翻譯取代保留）。詳見 [RELEASE-v12.10.36.md](RELEASE-v12.10.36.md) |
| **[v12.10.35](https://github.com/shane7538-boop/PingtungWanDan-PDF-Editor/releases/tag/v12.10.35)** | 本批完整版：v12.10.34 七件＋標題列與歡迎頁品牌圖示改與程式圖示一致（台灣形狀＋萬丹亮黃，#327）。詳見 [RELEASE-v12.10.35.md](RELEASE-v12.10.35.md) |
| **[v12.10.34](https://github.com/shane7538-boop/PingtungWanDan-PDF-Editor/releases/tag/v12.10.34)** | 整合停住批次（#312、#314、#316、#318、#322、#323、#324）：CAD 轉換遺失清單＋儲存 log 多語言、貼上剪貼簿原生讀取、首頁選單分類整理、下拉箭頭回主按鈕正下方、其他頁籤 3 問題修正、列印亂碼修正、上方空間緊湊化。詳見 [RELEASE-v12.10.34.md](RELEASE-v12.10.34.md) |
| **[v12.10.33](https://github.com/shane7538-boop/PingtungWanDan-PDF-Editor/releases/tag/v12.10.33)** | 整合停住批次（#299、#301、#303、#305、#307、#309）：翻譯後快照含譯文＋斜字遮蔽沿角度、自訂功能區浮動視窗＋拖拉增刪、編輯文字表格逐格切分、ai.md 剩餘問題修正（藍底標題白字、Excel 順序、英俄字典去重）、前端體檢 5 項、CAD POINT 輸出與橢圓軸比修正。詳見 [RELEASE-v12.10.33.md](RELEASE-v12.10.33.md) |
| **[v12.10.32](https://github.com/shane7538-boop/PingtungWanDan-PDF-Editor/releases/tag/v12.10.32)** | 整合停住批次（#286–#291、#294、#297）：註解頁籤瘦身＋Ribbon 群組收合、左側欄點開點關＋固定針浮動自動收合、屬性窗格浮動不擠壓不跳頁、DXF 幽靈圖塊/旋轉橢圓/比對標籤/XLSX 樣式修正、export 與表單公式/敏感設定修正、簽章回傳型別/檔名 $ 展開/分塊列印邊距修正。詳見 [RELEASE-v12.10.32.md](RELEASE-v12.10.32.md) |
| **[v12.10.31](https://github.com/shane7538-boop/PingtungWanDan-PDF-Editor/releases/tag/v12.10.31)** | 整合停住批次（#281–#284）：照核准預覽圖的新 UI（深藍漸層標題列、右側 AI 大面板）、翻譯俄文斜向標籤不重疊、Ribbon 高 DPI／窄視窗／大圖示跑版修正、CAD 雙向轉換（外部引擎分級）＋圖片轉 DXF/DWG 升級。詳見 [RELEASE-v12.10.31.md](RELEASE-v12.10.31.md) |
| **[v12.10.30](https://github.com/shane7538-boop/PingtungWanDan-PDF-Editor/releases/tag/v12.10.30)** | 整合停住批次：GPU 選擇記錄、表格逐格編輯、翻譯取代表格逐格、表格還原固定規格＋比對修正、取消舊 PDF/CAD 雙向轉換、移除 AI 簡報、新增圖片轉 CAD 圖塊（本地 AI＋AutoCAD script、不要簡化、script 圖樣式基本形狀，輸出 DXF＋script）。詳見 [RELEASE-v12.10.30.md](RELEASE-v12.10.30.md) |
| **[v12.10.28](https://github.com/shane7538-boop/PingtungWanDan-PDF-Editor/releases/tag/v12.10.28)** | 整合修正：PDF 轉 CAD 失敗修復、存檔路徑明示、施工圖方向轉正與分層比例 1:1 加強；Word/Excel 照版面表格樣式、視覺模型表格重建、Office 轉換群組大按鈕；AI 簡報大綱捲動、語言選擇、來源頁圖片；壓平不強制存檔可復原。詳見 [RELEASE-v12.10.28.md](RELEASE-v12.10.28.md) |
| **[v12.10.27](https://github.com/shane7538-boop/PingtungWanDan-PDF-Editor/releases/tag/v12.10.27)** | AI 轉 Word/Excel、建築圖與流程圖轉 CAD、設備圖示成圖塊；AI 製作簡報（提示詞＋36 種分類範本）；AI Agent 模糊關鍵字；壓平定版另存；翻譯排版防遮擋；啟動/停止按鈕依狀態灰掉。詳見 [RELEASE-v12.10.27.md](RELEASE-v12.10.27.md) |
| **[v12.10.26](https://github.com/shane7538-boop/PingtungWanDan-PDF-Editor/releases/tag/v12.10.26)** | 補下載輔助檔分組卡片新排版、左側選單設定拖曳修復＋往上／往下按鈕。詳見 [RELEASE-v12.10.26.md](RELEASE-v12.10.26.md) |
| **[v12.10.25](https://github.com/shane7538-boop/PingtungWanDan-PDF-Editor/releases/tag/v12.10.25)** | 整合版：我的模型卡片新排版、快照/縮放排版重排、偏好左欄鍵盤上下選取、偏好設定改齒輪圖示、逐介面英俄翻譯零中文殘留＋長字不疊字、左側選單自訂（顯示勾選/拖曳排序/置頂置底）、語言切換改內建國旗 SVG。詳見 [RELEASE-v12.10.25.md](RELEASE-v12.10.25.md) |
| **[v12.10.24](https://github.com/shane7538-boop/PingtungWanDan-PDF-Editor/releases/tag/v12.10.24)** | 圖片尺寸保留（#99）：快照貼上維持框選原尺寸不再變小、整頁快照維持整頁尺寸；Windows 擷取圖以 96dpi 換算不再變大；調整大小後 Ctrl+C／右鍵複製圖片保留調整後尺寸。詳見 [RELEASE-v12.10.24.md](RELEASE-v12.10.24.md) |
| **[v12.10.23](https://github.com/shane7538-boop/PingtungWanDan-PDF-Editor/releases/tag/v12.10.23)** | 上方 AI 功能列「AI 面板」群組新增「模型管理」入口，點擊直接開啟本機模型下載／啟動，不必先進偏好設定；英文／俄文字典同步。詳見 [RELEASE-v12.10.23.md](RELEASE-v12.10.23.md) |
| **[v12.10.22](https://github.com/shane7538-boop/PingtungWanDan-PDF-Editor/releases/tag/v12.10.22)** | 隱藏命令視窗：點 AI 設定／模型管理／啟動模型時不再跳出黑色命令視窗。全部外部程序統一安靜運行，電腦資訊只偵測一次快取存檔，並加守門測試防止以後漏掉。詳見 [RELEASE-v12.10.22.md](RELEASE-v12.10.22.md) |
| **[v12.10.21](https://github.com/shane7538-boop/PingtungWanDan-PDF-Editor/releases/tag/v12.10.21)** | 空白頁快照裁切修復（#99）：空白頁貼電腦截圖、加註解後再框選／整頁快照，註解與貼上圖片不再被雙重放大裁切；快照合成前先載入圖片註解，剛貼上就快照也不缺圖；大框／整頁快照與電腦截圖貼回不再任意縮到 320pt，依頁面與可見區等比例完整放入。詳見 [RELEASE-v12.10.21.md](RELEASE-v12.10.21.md) |
| **[v12.10.20](https://github.com/shane7538-boop/PingtungWanDan-PDF-Editor/releases/tag/v12.10.20)** | 貼上截圖後左側縮圖同步修復：縮圖改畫底頁＋註解層，貼上圖片／文字等改頁操作後自動刷新該頁縮圖，不再主畫面有圖、縮圖空白。詳見 [RELEASE-v12.10.20.md](RELEASE-v12.10.20.md) |
| **[v12.10.19](https://github.com/shane7538-boop/PingtungWanDan-PDF-Editor/releases/tag/v12.10.19)** | 「我的模型」LoRA 列比照視覺／加速模型介面：標籤「LoRA 模型」、下拉自行挑選（含不使用）、旁邊刪除只刪選到的 LoRA 檔、同家族 LoRA 標 ★ 建議並有 ★ 說明列；尚無已下載 LoRA 時整列仍顯示（刪除停用），不再看起來像沒做。下載後仍不會自動套用。英文／俄文字典同步。詳見 [RELEASE-v12.10.19.md](RELEASE-v12.10.19.md) |
| **[v12.10.18](https://github.com/shane7538-boop/PingtungWanDan-PDF-Editor/releases/tag/v12.10.18)** | 上方 AI 功能列新增「AI 面板」群組：模型狀態／總結／翻譯／AI 對話／AI Agent／翻譯取代 5 個入口，點擊開啟 AI 結果面板並切到該頁籤，內容保留；英文／俄文字典同步。詳見 [RELEASE-v12.10.18.md](RELEASE-v12.10.18.md) |
| **[v12.10.17](https://github.com/shane7538-boop/PingtungWanDan-PDF-Editor/releases/tag/v12.10.17)** | 翻譯取代譯成俄文遺漏中文字修復（#193）：單一「快」殘留不再算成功計入已取代，含任一漢字即嚴格重送、仍失敗未勾選標記；單字與半譯混排段落納入翻譯；短標題譯文擴寬不截斷。詳見 [RELEASE-v12.10.17.md](RELEASE-v12.10.17.md) |
| **[v12.10.16](https://github.com/shane7538-boop/PingtungWanDan-PDF-Editor/releases/tag/v12.10.16)** | 全面補齊英文／俄文介面翻譯（#154）：功能列（寄送／作品集／動作編輯器等）、左側窗格、AI 面板五頁籤、偏好設定、模型管理、檔案後台與狀態列不再殘留中文；括號後綴與動態計數字串一併翻譯，新增全介面掃描守門測試。詳見 [RELEASE-v12.10.16.md](RELEASE-v12.10.16.md) |
| **[v12.10.15](https://github.com/shane7538-boop/PingtungWanDan-PDF-Editor/releases/tag/v12.10.15)** | LoRA 輔助檔補齊自選套用：下載後不會自動套用，要到「我的模型」LoRA 選單自行挑選才會帶入，選「不使用」就不套用；LoRA 載入失敗會自動改為不用 LoRA 啟動並明說。視覺／加速／LoRA 選單後面都加「刪除」按鈕，只刪選到的那個輔助檔，不刪主模型和其他輔助檔。詳見 [RELEASE-v12.10.15.md](RELEASE-v12.10.15.md) |
| **[v12.10.14](https://github.com/shane7538-boop/PingtungWanDan-PDF-Editor/releases/tag/v12.10.14)** | 文件頁籤旁加「+」：開啟新空白檔或開啟舊檔，都開新頁籤不關目前文件；文字編輯選透明背景時，編輯期間遮住底下原文／既有文字框，不再新舊文字重疊雙影（存檔仍照選的透明背景）。詳見 [RELEASE-v12.10.14.md](RELEASE-v12.10.14.md) |
| **[v12.10.13](https://github.com/shane7538-boop/PingtungWanDan-PDF-Editor/releases/tag/v12.10.13)** | 修復介面語言切換在 Windows Tauri 版沒作用（#154）：打包漏複製語言字典檔，選 English 介面仍全中文；補齊打包並加缺檔檢查與打包後語言切換回歸測試，選 English／俄文整個介面（含偏好設定）立即切換、切回繁中還原；右上設定旁新增國旗語言切換鈕。詳見 [RELEASE-v12.10.13.md](RELEASE-v12.10.13.md) |
| **[v12.10.12](https://github.com/shane7538-boop/PingtungWanDan-PDF-Editor/releases/tag/v12.10.12)** | 本機模型設定改頁籤分類（目前狀態／AI 跑在哪裡／我的模型／推薦下載／搜尋下載／進階設定，推薦與搜尋分開）；推薦模型改 **gemma-4-E2B 優先**（移除舊 Qwen/Phi 推薦）；搜尋下載的輔助檔案改使用者自行勾選，系統只備註作用與建議（mmproj 視覺建議、MTP 優先加速、DFlash 備選，MTP 與 DFlash 二選一）；我的模型視覺與加速都顯示建議。詳見 [RELEASE-v12.10.12.md](RELEASE-v12.10.12.md) |
| **[v12.10.11](https://github.com/shane7538-boop/PingtungWanDan-PDF-Editor/releases/tag/v12.10.11)** | 翻譯俄文殘留修復：小模型照抄中文不再計入已取代，自動嚴格重送（站名音譯、不留中文），仍失敗未勾選標記；圖示 □ 亂碼清除不壓原圖示；時刻表單行列不擴寬、俄文寬度估算修正減少重疊。書籤原地左右拖曳變更層級（上下改順序、中間成子書籤）。詳見 [RELEASE-v12.10.11.md](RELEASE-v12.10.11.md) |
| [v12.10.22](https://github.com/shane7538-boop/PingtungWanDan-PDF-Editor/releases/tag/v12.10.22) | 隱藏命令視窗：點 AI 設定／模型管理／啟動模型時不再跳出黑色命令視窗。全部外部程序統一安靜運行，電腦資訊只偵測一次快取存檔，並加守門測試防止以後漏掉。詳見 [RELEASE-v12.10.22.md](RELEASE-v12.10.22.md) |
| [v12.10.21](https://github.com/shane7538-boop/PingtungWanDan-PDF-Editor/releases/tag/v12.10.21)** | 空白頁快照裁切修復（#99）：空白頁貼電腦截圖、加註解後再框選／整頁快照，註解與貼上圖片不再被雙重放大裁切；快照合成前先載入圖片註解，剛貼上就快照也不缺圖；大框／整頁快照與電腦截圖貼回不再任意縮到 320pt，依頁面與可見區等比例完整放入。詳見 [RELEASE-v12.10.21.md](RELEASE-v12.10.21.md) |
| [v12.10.10](https://github.com/shane7538-boop/PingtungWanDan-PDF-Editor/releases/tag/v12.10.10) | 軟體名稱改為 **屏東萬丹PDF編輯器（PWD-Editor）**：視窗標題、執行檔 `PWD-Editor.exe`、下載 ZIP 檔名同步更新；程式識別碼與使用者設定／已下載模型存放路徑不變，舊設定與模型不會消失；介面語言切換完整套用（繁中／英文／俄文立即生效）、預設檢視模式隨選即時套用、翻譯依目標語言篩選段落（選俄文也翻得動）。詳見 [RELEASE-v12.10.10.md](RELEASE-v12.10.10.md) |
| [v12.10.9](https://github.com/shane7538-boop/PingtungWanDan-PDF-Editor/releases/tag/v12.10.9)** | 本機模型翻譯修復（#138）：雲端 API 不再被本機參數弄壞、無輸出時取消真停、傳輸錯誤保留已翻段落；視覺/加速檔使用者自行挑選，載入失敗（含無輸出結束/逾時）自動退回不用加速/純文字啟動並明說；書籤一鍵全選/取消全選、AI 智能書籤深度改大綱/+1/+2/+3 子層。詳見 [RELEASE-v12.10.9.md](RELEASE-v12.10.9.md) |
| [v12.10.8](https://github.com/shane7538-boop/PingtungWanDan-PDF-Editor/releases/tag/v12.10.8) | 圖示/文字大小滑桿、介面多國語言（繁中/英文/俄文）；視覺/加速模型使用者自行挑選＋系統標註建議下載、電腦資訊只偵測一次、模型安靜運行不彈視窗；框選快照貼上不裁切、整頁快照修復、翻譯整份直接取代、圖片編輯器右側選單不遮蔽＋Ctrl+滾輪縮放。詳見 [RELEASE-v12.10.8.md](RELEASE-v12.10.8.md) |
| [v12.10.7](https://github.com/shane7538-boop/PingtungWanDan-PDF-Editor/releases/tag/v12.10.7) | 列印預覽滾輪換頁、縮小視窗不截斷、橫向不被自動旋轉蓋掉；翻譯取代存檔重開修復；AI 語言選單加入俄文；AI 智能書籤預覽可縮放；模型進度與狀態同步、淺色模式與格狀預覽。詳見 [RELEASE-v12.10.7.md](RELEASE-v12.10.7.md) |
| v12.10.6 | AI 智能書籤：讓 AI 讀整份文件自動製作書籤，先預覽勾選改名調層級再套用，預設附加、深度可選；AI 對話按停止真正中止請求＋對話歷史上限。詳見 [RELEASE-v12.10.6.md](RELEASE-v12.10.6.md) |
| v12.10.5 | 列印修正：視窗拉大預覽紙張跟著放大置中、左欄維持初始寬度不佔一半（縮小於初始才依比例縮）、列印成 PDF 不再 undefined 改直接存檔、「多頁」僅每張多頁模式啟用、「自定義」範圍僅自定義啟用、灰階預覽即時＋新增黑白列印。詳見 [RELEASE-v12.10.5.md](RELEASE-v12.10.5.md) |
| v12.10.4 | AI 模型狀態改頁籤（兩行）、偏好 AI 分組整理不裁切、書籤拖曳升降整棵移動、縮圖右鍵新增空白頁／插入圖片／PDF、建立空白檔、快照雲朵平滑。詳見 [RELEASE-v12.10.4.md](RELEASE-v12.10.4.md) |
| v12.10.3 | 貼上圖片現地調整大小、跨頁連續選字複製、AI 模型 mmproj＋dflash／MTP 輔助檔自動配對下載與加速啟動 |
| v12.10.2 | 全功能嚴肅測試修復：遮蔽存檔外洩攔截、粗體／圖章文字雙重繪製、模型下載取消崩潰 |
| v12.10.1 | 連續／分割檢視右邊選擇工具拖曳選字修正 |
| v12.10.0 | 書籤複選改層級、瀏覽四模式、標註框四邊調整與直線／折線引線、漫畫對話框樣式、編輯區貼上剪貼簿圖片文字、VRAM 正確偵測 |

> 下載 Tauri ZIP 後解壓即可使用，免安裝。執行檔未簽章，首次執行若出現 SmartScreen 警告，請點「更多資訊」→「仍要執行」。
> ⚠️ 請勿使用已撤回的 v12.9.0（無法開啟檔案）。

## 截圖

| 主介面 | 註解工具 |
| --- | --- |
| ![主介面：首頁工具列、縮圖窗格與文件](docs/screenshots/main.png) | ![註解分頁：螢光、便箋、圖章、標註](docs/screenshots/annotate.png) |
| **書籤與 AI 智能書籤** | **AI 面板** |
| ![書籤窗格：複選、全選、升降層與 AI 智能書籤](docs/screenshots/bookmarks.png) | ![AI 分頁：總結、翻譯、AI Agent 與本機模型](docs/screenshots/ai.png) |
| **偏好設定** | **列印預覽** |
| ![偏好設定：37 類設定隨選即時生效](docs/screenshots/preferences.png) | ![列印：印表機、頁面範圍、排布縮放與即時預覽](docs/screenshots/print.png) |
| **介面語言** | **英文介面** |
| ![偏好設定語言頁：繁體中文／英文／俄文](docs/screenshots/language.png) | ![切換英文後全介面立即變英文](docs/screenshots/english.png) |

## 功能概覽

| 分類 | 功能 |
| --- | --- |
| **檢視導覽** | 多分頁；單頁／單頁連續／雙頁／雙頁連續／分割檢視；縮圖、書籤（複選／一鍵全選、拖曳改順序與層級、AI 智能書籤）、註解、附件、搜尋、圖層窗格；滑鼠錨點縮放；所有模式皆可選字與編輯 |
| **編輯** | 原地文字編輯（舊字真正移除）、圖片插入／編輯／底層替換、向量形狀底層編輯、內容物件樹、編輯區直接貼上剪貼簿圖片與文字、貼上圖片現地拖曳調整大小、跨頁連續選字、框選／整頁快照貼上不裁切 |
| **註解** | 螢光／底線／刪除線、便箋、打字機、形狀、手繪、校對工具、圖章（29 種分類預覽）、標註（文字框＋引線，42 種樣式含漫畫對話框，直線／折線可選）、測量（距離／周長／面積／角度／半徑與直徑／比例校準） |
| **表單** | 文字／勾選／下拉／清單／單選／按鈕／簽名／條碼／圖片欄位；格式、驗證、計算動作；自動辨識；CSV 批次填入；FDF／XFDF／CSV 資料交換 |
| **頁面組織** | 合併、分割、擷取、旋轉、裁切、雙面掃描交錯合併、空白頁自動偵測／刪除／分割、頁面重新著色（省墨／護眼／反色／自訂）、浮水印、頁首頁尾／頁碼、書籤批次工具 |
| **轉換** | OCR（繁中＋英文，開源 Tesseract）、匯出 DOCX／XLSX／PPTX／HTML／文字／圖片、文件比對（文字 diff＋視覺並排／差異疊圖／捲簾對照）、條碼／QR、進階最佳化另存（圖片降取樣／JPEG 重壓縮／灰階） |
| **保護** | AES-256／AES-128 加密與權限、遮蔽（真移除，未套用存檔會警告攔截）、數位簽章、增量儲存（保留原始位元組與既有數位簽章）、時間戳記、文件清理 |
| **AI** | 總結／翻譯／對話（OpenAI 相容 API、Ollama、內建 llama.cpp CPU＋GPU）；HuggingFace GGUF 模型搜尋／下載／續傳，依電腦規格推薦；視覺／加速輔助檔由使用者自行挑選、系統標註建議下載，電腦資訊只偵測一次；AI 智能書籤（大綱／+1／+2／+3 子層深度，先預覽再套用）；AI 上網搜尋附來源；翻譯取代原文 |
| **列印與其他** | 程式內列印（選印表機／雙面／頁面範圍／縮放／小冊子／即時預覽）、偏好設定中心（介面語言繁中／英文／俄文、圖示與文字大小滑桿、預設檢視模式即時套用）、動作編輯器與批次套用、工作階段復原、多文件搜尋、自訂快捷鍵 |

所有屬性隨選即時生效，不用按套用。功能逐項對照與誠實狀態見 [FEATURE_PARITY.md](FEATURE_PARITY.md) 與 [UI_PARITY.md](UI_PARITY.md)，使用說明見 [docs/使用說明.txt](docs/使用說明.txt)。

## 對齊現況

以 193 項功能對照表逐列重數計（v12.10.5）：**完成 129 · 部分完成 55 · 未完成 1 · 不做 5 · 無法等效 3**（完成率 67%，完成＋部分 95%）。
落差在深度與操作習慣，逐項限制都寫在對照表內，不放假按鈕、不灌水數字。

近期版本重點（完整紀錄見各版 `RELEASE-v*.md`）：

- **v12.10.7–v12.10.10** — 列印預覽修正、圖示大小與多國語言、模型自行挑選＋建議標註、書籤全選、AI 智能書籤大綱子層、語言／顯示模式／翻譯語種修復、改名屏東萬丹PDF編輯器（PWD-Editor）
- **v12.10.x** — 書籤複選、瀏覽四模式、標註漫畫樣式、貼上剪貼簿、全功能嚴肅測試修復
- **v12.9.x** — GPU 版 llama.cpp 內建、模型管理重新設計、快照整頁模式、圖章預覽卡片、屬性面板重新設計
- **v12.8.0** — 新 UI 設計系統層、AI 結果 4 頁籤、AI 整份文件相關段落檢索
- **v12.7.x** — 右鍵屬性逐功能隨選即時、文字背景色／邊框、AI 歷史依文件分開
- **v12.4–v12.6** — CAD DXF／DWG 雙向轉換、列印重新設計、AI Agent 操作 PDF 與翻譯取代原文
- **v12.0–v12.3** — 所有檢視模式可編輯、內建 llama.cpp server、Tauri 版支援全部功能、右鍵翻譯
- **v10–v11** — AI 分頁（LLM 總結／翻譯）、Tauri 遷移、完整圖片編輯器、HuggingFace 模型管理

## 架構

- **介面**：Tauri（Rust 後端）為正式版、唯一對外發版；Electron 僅開發/測試備援、未對外發版（見 [SECURITY.md](SECURITY.md)），共用 `src/renderer/` 前端；PDF 渲染用 pdfjs-dist，讀寫用 pdf-lib 系列
- **底層引擎**：Rust 核心（`src-tauri/core-lib/`）負責條碼、向量解析改寫、LLM 等深水區功能，選型說明見 [ENGINE.md](ENGINE.md)
- **離線**：不需登入、無遙測；只有使用者主動啟用的 LLM API 與 AI 上網搜尋會連網

## 開發

需求：Node.js 18+、npm。Rust 核心為選配（需 Rust 工具鏈）。

```bash
npm install                            # 安裝相依套件
npm run fixtures                       # 還原測試 fixture（npm test 會自動執行）
node scripts/download-assets.js        # 下載字型（未隨 repo 附帶）
node scripts/fetch-llama-server.js     # 取得內建 llama.cpp（repo 不含二進位）
npm start                              # 啟動 Electron 開發版
npm test                               # Node 核心測試
npm run test:ui                        # UI 模擬真實輸入測試（Linux 加 xvfb-run）
npm run build:win:electron-dev         # Electron 開發備援打包（未對外發版，勿散布）
```

## 已知限制

- OCR 為開源 Tesseract，準確率不如商業授權引擎
- 段落跨欄／跨頁自動重排、XFA 表單：無等效實作（替代做法見對照表）
- 無虛擬印表機驅動（以「傳送到」整合、監看資料夾轉換替代）
- 無雲端協作；數位簽章為自簽憑證，非 CA 信任鏈
- PDF/A、PDF/X 為轉換加檢查清單，非官方驗證認證
- Windows 執行檔未簽章（SmartScreen 警告見上方下載說明）
- 寄送 Email 需手動拖入附件；3D 窗格只列清單、不即時渲染；拼字檢查僅英文

## 授權

MIT，見 [LICENSE](LICENSE)。第三方套件授權見 [NOTICE.md](NOTICE.md)。
字型 Noto Sans TC 採 SIL Open Font License 1.1，未隨 repo 附帶，clone 後請執行 `node scripts/download-assets.js`。

## 免責聲明

本專案為獨立開發的開源軟體，所有程式碼與圖示皆為原創。
介面版面與操作方式的設計，僅為相容性與使用者習慣考量（interoperability）。
本軟體以「現況」提供，不附任何擔保；重要文件請先備份再編輯。

---

<div align="center">

關鍵字：屏東萬丹PDF編輯器 · PWD-Editor · PingtungWanDan PDF Editor · 免費開源 PDF 編輯器 · free open-source PDF editor · 繁體中文 Traditional Chinese · Tauri · Rust · LLM · Windows · 離線 offline

</div>
