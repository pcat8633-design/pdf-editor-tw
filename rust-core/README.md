# Rust core sidecar（v6 工具鏈驗證原型）

> **v10 起已併入 Tauri 後端**：本目錄功能（條碼/向量解析/向量改寫/
> 運算子計數）已複製到 `../src-tauri/core-lib/src/ops.rs`，Tauri 版
> 不再需要 sidecar exe。本目錄保留不刪：Electron fallback 版仍以
> sidecar 方式呼叫 `dist/pdf-editor-rust-core.exe`，toolchain/ 也供
> 交叉編譯使用。新功能請改 core-lib，不要再改這裡的 main.rs。

隔離目錄，未整合進 app、未複製進 dist。協定依 `../src/engine.js` 檔頭：
stdin/stdout、一行一個 JSON。

## 已實作 op
- `ping` → `{"ok":true,"backend":"rust","version":"0.1.0"}`
- `encodeBarcode` format=`code128`（子集 B，含 codes/checksum 額外欄位）
  / `ean13`；`qr` 明確回 error（QR 維持 JS barcode.js，未假裝實作）
- `countOperators`：PDF content stream operator 計數（跳過字串/hex/註解/名稱/數字）
- 無外部 crate，離線可建。

## 工具鏈（全在 ./toolchain，無 sudo）
- rustup minimal profile → rustc/cargo 1.100.1 stable
  （RUSTUP_HOME/CARGO_HOME 指到 toolchain/ 底下）
- target `x86_64-pc-windows-gnu` 已安裝
- mingw linker：系統無 mingw、無 wine；apt 未用（無 sudo 前提）。
  改下載 llvm-mingw 20261215 ucrt ubuntu-22.04 x86_64 tarball（84 MB）
  解壓到 toolchain/。llvm-mingw 缺 libgcc/libgcc_eh，以
  toolchain/stub-libs/ 空 libgcc.a + libunwind.a 複本充 libgcc_eh.a 補齊
  （缺的符號只有 _Unwind_DeleteException）。
- 純 rust-lld 連結試過：缺 mingw import libs（kernel32/msvcrt/mingwex…），不可行。

## 建置
`./build.sh`（cargo test + Linux binary + Windows exe）

## 驗證狀態（2026-12-23）
- cargo test --release：5/5 通過
- Linux binary 實跑 JSON 三個 op 正常；EAN-13 modules 與 JS barcode.js 逐位相同
- Code128：與 JS 前綴逐位相同，但 JS 版尾端多出 "11"
  （barcode.js 的 Stop 圖樣 1100011101011 已含最後 bar，又再 append '11'，
  總長 48 vs 標準 46 modules，疑似 JS bug，待 parent 決定是否修 JS）
- Windows exe：PE32+ console x86-64，948,736 bytes；import 僅 Windows
  系統/UCRT DLL（KERNEL32、WS2_32、ntdll、USERENV、api-ms-win-crt-*、
  bcryptprimitives），無 libgcc/libwinpthread 執行期相依
- 未驗證：本機無 wine，exe 尚未實際執行；需 wang 的 Windows 電腦或 CI 實測
  啟動與 JSON 往返後才可整合進交付 ZIP
