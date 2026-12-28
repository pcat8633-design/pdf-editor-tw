// 列印 PowerShell 編碼回歸（wang 實機 2026-12-28：送印失敗整份亂碼）
// Windows PowerShell 5.1 讀無 BOM .ps1 用 ANSI 解讀，UTF-8 中文亂碼破壞引號。
const fs = require('fs'); const assert = require('assert');
const rs = fs.readFileSync('src-tauri/src/commands.rs', 'utf8');
let pass = 0; const ok = (c, m) => { assert(c, m); pass++; console.log('ok -', m); };
ok(/vec!\[0xEF, 0xBB, 0xBF\]/.test(rs), 'print .ps1 寫入 UTF-8 BOM');
ok(rs.includes('[Console]::OutputEncoding = [System.Text.Encoding]::UTF8'), 'print 腳本輸出 UTF-8');
ok((rs.match(/OutputEncoding/g) || []).length >= 4, '列印表機清單/PrintTo 也設 UTF-8 輸出');
ok(rs.includes('fn ps_error_detail'), '錯誤白話化 helper 存在');
ok(rs.includes('ps_error_detail(&detail)'), '送印失敗只顯示白話原因不倒整份腳本');
console.log(`print-ps1-encoding-test: ${pass} pass`);
