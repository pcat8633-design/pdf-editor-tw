# PWD-Editor v12.10.44

安全性修復五項（Issue #425、PR #426），wang 指示現在整合發版。修復照實做、不便宜行事：

- 匯入設定：敏感清單補 `cadAutoCadPath`／`cadOdaPath`／`llmLlamaUrl`，匯入他人設定不會植入 CAD 程式路徑或把本機 AI 端點導向外站，匯出亦不含；Rust CAD 自訂路徑加檔名白名單（accoreconsole／ODAFileConverter），其他 exe 拒絕執行
- 內部介面：Tauri 七個模型 IPC 入口統一剝除 `apiBase`／`url`／`sha256` 等測試覆寫欄位，Electron 同步，畫面層被攻陷也不能把權杖送任意主機或裝假的 llama-server
- 模型下載：GGUF 下載前查 Hugging Face LFS SHA-256 與 commit 版本並釘住，查不到就取消；續傳驗 Content-Range；完成驗 SHA-256 相符才轉正，不符刪除未驗證檔案
- 金鑰傳輸：Rust 本機判斷改精確 host（`localhost.evil.com` 不算本機），非本機明文 HTTP 不送 API 金鑰，與 JS 一致
- pdf.js 升級：pdfjs-dist 4.2.67 → 4.10.38。5.x 在 Electron 31 無法開檔、6.x 需較新 Node，故升 4.x 最新

整合前真實路徑複驗：security-425 13 項、獨立探針實際呼叫匯入設定函式（惡意 CAD 路徑／端點／金鑰全被擋、一般設定照常匯入）、download-confirm 38、v11-model 95、model-resume 21、UI 真實輸入 ui-crop-split 16/16（pdf.js 4.10.38 渲染正常、無主控台錯誤）。未測：Windows/Tauri 實機、真實大模型下載驗證、Rust 本機無 cargo 以 Windows CI 為準。wang Windows 實機確認前 #425 不關單；不能保證沒有其他 bug。
