/* 安全剩餘項迴歸（#425 後續）：舊框架、API 金鑰儲存、更新驗證、
   指令權限、trim-paths。 */
const fs = require('fs');
const SecretStore = require('../src/secret-store.js');
const Core3 = require('../src/core3.js');
let n = 0;
const ok = (c, m) => { if (!c) throw new Error(m); n++; console.log('ok -', m); };
const read = p => fs.readFileSync(p, 'utf8');

(async () => {
  /* API 金鑰儲存：加密往返、舊明文遷移、解密失敗不送密文 */
  const fakeEnc = v => Buffer.from(v.split('').reverse().join(''), 'utf8').toString('base64');
  const fakeDec = b64 => Buffer.from(b64, 'base64').toString('utf8').split('').reverse().join('');
  const store = { prefs: { llmApiKey: 'sk-test', hfToken: 'hf_x', theme: 'dark' }, searchApiKey: 's-key', recent: [] };
  const disk = SecretStore.encryptStoreForDisk(store, fakeEnc);
  ok(!JSON.stringify(disk).includes('sk-test') && !JSON.stringify(disk).includes('hf_x'),
    '金鑰寫入磁碟前加密（prefs 內）');
  ok(disk.prefs.theme === 'dark', '非金鑰設定不動');
  const back = SecretStore.decryptStoreFromDisk(disk, fakeDec);
  ok(back.prefs.llmApiKey === 'sk-test' && back.searchApiKey === 's-key', '解密往返還原');
  ok(SecretStore.decryptStoreFromDisk(store, fakeDec).prefs.llmApiKey === 'sk-test',
    '舊明文讀出原樣（下次寫入遷移）');
  ok(SecretStore.decryptStoreFromDisk(disk, () => { throw new Error('x'); }).prefs.llmApiKey === '',
    '解密失敗回空字串，不把密文當金鑰');
  ok(SecretStore.encryptStoreForDisk(store, null).prefs.llmApiKey === 'sk-test',
    '加密不可用時維持原值不遺失');
  const main = read('src/main.js');
  ok(main.includes('safeStorage') && main.includes('encryptStoreForDisk'),
    'Electron store 走 safeStorage 加密');
  const cmds = read('src-tauri/src/commands.rs');
  ok(cmds.includes('encrypt_store_for_disk') && cmds.includes('decrypt_store_from_disk'),
    'Tauri store 走 DPAPI 加密模組');
  ok(read('src-tauri/core-lib/src/secrets.rs').includes('CryptProtectData'),
    'Rust DPAPI FFI 存在');

  /* 更新驗證：https 限定、downloadUrl 驗證、sha256 顯示 */
  ok(Core3.validateUpdateUrl('https://example.com/update.json'), 'https 更新網址可');
  ok(Core3.validateUpdateUrl('http://localhost:8080/update.json'), 'http loopback 更新網址可（本機測試）');
  ok(!Core3.validateUpdateUrl('http://example.com/update.json'), 'http 外站更新網址拒絕');
  ok(!Core3.validateUpdateUrl('http://localhost.evil.com/update.json'), 'localhost.evil.com 不是本機');
  ok(!Core3.validateUpdateUrl('file:///etc/passwd'), 'file: 更新網址拒絕');
  const evil = Core3.evaluateUpdate('12.10.44',
    { version: '99.0.0', downloadUrl: 'http://evil.example/x.zip' });
  ok(evil.hasUpdate && evil.downloadUrl === '', '非 https 下載連結不開啟');
  const good = Core3.evaluateUpdate('12.10.44',
    { version: '12.10.45', downloadUrl: 'https://github.com/a/b.zip', sha256: 'A'.repeat(64) });
  ok(good.downloadHost === 'github.com' && good.sha256 === 'a'.repeat(64),
    'https 下載連結保留並顯示主機與 sha256');
  ok(!Core3.evaluateUpdate('12.10.44', { version: 'not-a-version' }).ok, '假版號拒絕');
  ok(main.includes('validateUpdateUrl'), 'Electron check-update 驗證 https');
  ok(read('src-tauri/core-lib/src/llm.rs').includes('validate_update_url'),
    'Rust http_get_json 驗證 https');

  /* 指令權限其餘 */
  const bridge = read('src/renderer/bridge.js');
  ok(bridge.includes("不允許開啟此連結類型"), 'Tauri openExternal 限 http/https/mailto');
  const caps = JSON.parse(read('src-tauri/capabilities/default.json'));
  const capText = JSON.stringify(caps.permissions);
  ok(!capText.includes('opener:default') && !capText.includes('dialog:default'),
    'capabilities 不再用 opener/dialog default 全開');
  ok(capText.includes('opener:allow-open-url') && capText.includes('https://*'),
    'opener 只允許開啟 https/http/mailto 連結');
  ok(cmds.includes('guard_renderer_write_path') && cmds.includes('guard_renderer_read_path'),
    'Tauri 讀寫檔案 command 有路徑守衛');
  ok(read('src-tauri/core-lib/src/util.rs').includes('pdf-editor-tw-store.json'),
    '守衛拒絕設定檔與可執行副檔名');
  ok(cmds.includes('starts_with("mailto:")'), 'email_document 只允許 mailto');
  ok(read('src-tauri/core-lib/src/models.rs').includes('檔名不是 llama-server'),
    'Rust llama-server 自訂路徑檔名白名單（對齊 JS）');
  ok(read('src/web-search.js').includes('明文 HTTP 時不送出金鑰'),
    '搜尋 API 金鑰不走明文 http（JS）');

  /* 舊框架：xlsx 移除、Electron 未對外發版標示 */
  const pkg = JSON.parse(read('package.json'));
  ok(!pkg.dependencies.xlsx, 'xlsx 套件已移除（npm 版含已知漏洞且無修復版）');
  ok(!read('src/office.js').includes("require('xlsx')"), 'office.js 不再 require xlsx');
  ok(!JSON.stringify(pkg.build.files).includes('node_modules/xlsx'), 'Electron 打包清單無 xlsx');
  ok(pkg.description.includes('未對外發版'), 'package 描述標示 Electron 未對外發版');
  ok(!pkg.scripts['build:win'] && pkg.scripts['build:win:electron-dev'],
    'Electron 打包指令改名標示 dev');
  ok(read('SECURITY.md').includes('未對外發版'), 'SECURITY.md 明說 Electron 未對外發版');
  ok(read('src/renderer/app.js').includes('Electron 開發/測試備援版'),
    'About 對話框在 Electron 執行時明示備援版');
  const ci = read('.github/workflows/windows-ci.yml');
  ok(!ci.includes('electron-builder'), 'CI/Release 不打包 Electron（證據：只建 Tauri）');

  /* trim-paths */
  ok(read('src-tauri/Cargo.toml').includes('trim-paths = "all"'),
    'release profile trim-paths=all（不留建置機路徑）');

  console.log('security-remaining', n, 'passed');
})().catch(e => { console.error(e); process.exit(1); });
