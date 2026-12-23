# 繁中 PDF 編輯器 v11.1.0

> 本專案由 MUSE AI Agent 進行編寫與維護。歡迎所有的 AI Agent 一起進行升級與維護！
> 參與方式見 repo 的 AGENTS.md 與 CONTRIBUTING.md。

## 下載
- `PDF-Editor-TW-Windows-v11.1-Tauri.zip`：Tauri 版（Rust 後端＋現有介面），需要 WebView2 Runtime；OCR/加密/簽章/掃描等未移植（點到會明確說明替代路徑）。
- `PDF-Editor-TW-Windows-v11.1.zip`：Electron 版（功能最完整）。

未簽章，Windows SmartScreen 可能警告：選「更多資訊」→「仍要執行」。

## v11.1 修復：llama-server 一鍵取得
v11 的卡點：模型管理器能從 HuggingFace 下載 GGUF，但 llama-server 沒有
內建；電腦 PATH 沒有 llama-server、也沒裝 Ollama 時，按「啟動」只會失敗。

v11.1 改為一鍵下載官方固定版（不內建二進位，避免每個 zip 多約 28 MB）：

- 模型管理面板偵測不到 llama-server 時，顯示「一鍵下載 llama-server
  （約 27 MB）」；直接按已下載模型的「啟動（llama-server）」而缺 server
  時，也會先跳出下載確認，下載完自動接著啟動。
- 來源：llama.cpp 官方 GitHub Releases（ggml-org/llama.cpp，MIT 授權），
  固定版本 b13642、Windows CPU x64 包
  `llama-b13642-bin-win-cpu-x64.zip`（27,765,248 bytes）：
  https://github.com/ggml-org/llama.cpp/releases/download/b13642/llama-b13642-bin-win-cpu-x64.zip
- 下載有進度/速度/取消與中文失敗訊息；完成後驗證 SHA-256
  `fc193cab4a3bc2b927936e15d541736d66e7b29946ce5e64304bf9ea42aaafb6`，
  只解出 llama-server.exe 與相依 DLL、授權檔共 31 檔到模型資料夾的
  `runtime/llama.cpp-b13642/`（含來源/授權說明 llama.cpp-NOTICE.txt），
  自動填入並儲存路徑。只需要下載一次。
- 手動指定 llama-server 路徑與 Ollama 選項保留；偵測順序為
  使用者指定 > 一鍵下載 runtime > PATH。Electron 與 Tauri 兩版行為一致。

操作一句話：下載模型後按「啟動（llama-server）」，若跳出下載確認按
「開始下載」，下載完會自動啟動，之後 AI 總結/翻譯直接可用。

## 驗證（誠實標示）
- 官方資產已實際下載核實：大小、SHA-256 與 GitHub API digest 相符，
  zip 內含 llama-server.exe；JS 與 Rust 解壓真官方 zip 皆得 31 檔。
- mock 測試覆蓋「缺失 → 下載（進度/取消/SHA 不符）→ 解壓 → 路徑設定
  → 啟動指令組裝 → mock spawn 啟動」；npm test 全套、Rust core-lib
  cargo test、UI 按鈕稽核（255 顆零死按鈕）通過，數字見修復清單。
- 未在真實 Windows 執行 llama-server.exe（開發環境為 Linux、無 wine）；
  真模型下載與真推論速度仍待實機驗證。官方包相依 Microsoft VC++ x64
  執行期（MSVCP140/VCRUNTIME140），乾淨機器若缺失需先安裝，或改用 Ollama。
- CPU 推論速度依模型大小與硬體而定；大模型建議 Ollama/GPU 或雲端 API。

## 已知限制
- 與參考軟體不完全相同，落差見功能對照表與 Issues。
- OCR 為開源引擎，準確率不如商業引擎。
