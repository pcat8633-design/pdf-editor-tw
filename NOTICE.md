# 第三方授權（NOTICE）

本專案（MIT，見 LICENSE）使用下列第三方套件，各依其原授權條款：

## 相依套件（dependencies）

| 套件 | 版本 | 授權 |
|---|---|---|
| @cantoo/fontkit | ^2.0.12 | MIT |
| @cantoo/pdf-lib | ^2.11.1 | MIT |
| @pdf-lib/fontkit | ^1.1.1 | MIT |
| @signpdf/placeholder-pdf-lib | ^4.1.0 | MIT |
| @signpdf/signer-p12 | ^4.1.0 | MIT |
| @signpdf/signpdf | ^4.1.0 | MIT |
| @tesseract.js-data/chi_tra | ^1.0.0 | MIT |
| @tesseract.js-data/eng | ^1.0.0 | MIT |
| jszip | ^3.10.1 | MIT OR GPL-3.0-or-later |
| mammoth | ^1.8.0 | BSD-2-Clause |
| node-forge | ^1.4.0 | BSD-3-Clause OR GPL-2.0 |
| pdf-lib | ^1.17.1 | MIT |
| pdfjs-dist | 4.2.67 | Apache-2.0 |
| qrcode-generator | ^2.0.4 | MIT |
| tesseract.js | ^7.0.0 | Apache-2.0 |
| xlsx | ^0.18.5 | Apache-2.0 |

## 開發相依套件（devDependencies）

| 套件 | 版本 | 授權 |
|---|---|---|
| electron | ^31.7.0 | MIT |
| electron-builder | ^24.13.3 | MIT |

## 內建 llama.cpp（v12 起，僅發行 zip 隨附，repo 不含二進位）

- llama.cpp llama-server b13642（Windows CPU x64）：MIT License，
  Copyright (c) 2023-2026 The ggml authors。來源
  https://github.com/ggml-org/llama.cpp ，官方 zip SHA-256
  fc193cab4a3bc2b927936e15d541736d66e7b29946ce5e64304bf9ea42aaafb6。
  repo 內以 `node scripts/fetch-llama-server.js` 取得並驗證到
  `vendor/llama.cpp/`（已 gitignore）；發行 zip 內附
  `llama.cpp/NOTICE-llama.cpp.txt`（MIT 全文）與
  `LICENSE-LLVM-OpenMP`（Apache-2.0 WITH LLVM-exception）。

## 隨附資產

- `assets/NotoSansTC-Regular.otf`：Noto Sans TC 字型，SIL Open Font License 1.1
- `assets/sRGB.icc`：sRGB ICC 色彩描述檔，依其原始散布條款

各套件的完整授權文字見其官方散布內容（`node_modules/<套件>/LICENSE` 等）。
本專案所有程式碼與圖示皆為原創；介面版面對齊僅為相容性考量，圖示皆為原創重繪。
