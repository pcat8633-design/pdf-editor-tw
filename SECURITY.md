# 安全性說明

## 正式版與備援版

- **對外發版只有 Tauri 版**（GitHub Releases 的 `PWD-Editor-Windows-v*-Tauri.zip`，
  由 `.github/workflows/windows-ci.yml` 建置）。
- **Electron 版僅供開發與 UI 自動化測試，未對外發版**，也不應對外散布：
  目前釘在 Electron 31（已結束支援，Chromium/Node 皆舊版）。
  `npm start` 與 `npm run build:win:electron-dev` 只供本機開發；
  程式「關於」對話框在 Electron 執行時會明示此事。
  若將來要對外發 Electron 版，必須先升級 Electron 與 electron-builder
  並完整重測，不能直接把開發備援版打包發布。

## 金鑰保存

- LLM API 金鑰、搜尋 API 金鑰、HuggingFace token 寫入設定檔前以
  作業系統機制加密（Tauri 版：Windows DPAPI；Electron 開發版：
  safeStorage），舊版明文在下一次儲存設定時自動遷移。
- 加密綁目前 Windows 使用者帳號：設定檔複製到其他電腦/帳號後
  金鑰無法解密，需重新填寫（這是刻意行為）。
- 這是「保存時」保護。程式執行期間 renderer 仍持有明文金鑰
  （要填入密碼欄、送往使用者指定的 API），不宣稱防禦已攻陷
  renderer 或已取得使用者帳號權限的攻擊者。
- 匯出設定 JSON 會排除金鑰與本機路徑/端點欄位；匯入他人設定
  不會覆蓋本機金鑰、CAD 程式路徑或 AI 端點。

## 更新檢查

- 程式不自動連網檢查更新；使用者啟用後，更新資訊網址與下載
  連結都必須是 https（本機測試可用 `http://localhost`）。
- 程式不會自動下載或安裝更新，只在使用者確認後以瀏覽器開啟
  下載連結，並顯示下載主機；更新 JSON 若附 `sha256` 會顯示
  供下載後核對。未附雜湊時請自行核對來源。

## 已知殘餘風險（誠實標示）

- Tauri 自訂 command 不受 capabilities 限制，renderer 的 JS
  理論上可呼叫全部 command。已對高風險入口加守衛（寫入拒絕
  可執行/腳本副檔名與設定檔、讀取拒絕設定檔、開啟連結限
  http/https/mailto、llama-server/CAD 自訂路徑檔名白名單、
  模型下載驗 SHA-256），但「renderer 被攻陷」仍等同使用者
  權限下執行，無法靠 command 守衛完全防禦；主要防線是
  CSP、不載入遠端內容、PDF 內容不執行腳本。
- 網頁轉 PDF 與 Office 轉 PDF 會把使用者指定的網址/檔案交給
  系統瀏覽器/LibreOffice 處理，該外部程式的漏洞不在本程式
  控制範圍。
- Windows 執行檔目前未簽章（見 README），下載後請核對
  Release 附的 `.sha256`。
