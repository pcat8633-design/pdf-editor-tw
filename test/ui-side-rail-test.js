/* 左側選單自訂（wang 2026-12-26）：點一個只亮一個、更多、勾選顯示、
   拖曳排序、推到最上/最下、設定保存（真實滑鼠點擊）。
   執行：xvfb-run -a npx electron --no-sandbox test/ui-side-rail-test.js */
const { app, BrowserWindow } = require('electron');
const path = require('path');
app.commandLine.appendSwitch('no-sandbox'); app.disableHardwareAcceleration();
let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log('  ok', n); } else { fail++; console.log('  FAIL', n); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1280, height: 900, show: false, webPreferences: { nodeIntegration: false, contextIsolation: true } });
  await win.loadFile(path.join(__dirname, '..', 'src/renderer/index.html'));
  await sleep(1800);
  const ev = s => win.webContents.executeJavaScript(s);
  await ev(`localStorage.removeItem('sideRailCustom'); localStorage.removeItem('panePinned'); location.reload(); true`);
  await sleep(1800);
  const click = async sel => {
    const r = await ev(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});if(!e)return null;e.scrollIntoView({block:'center'});const b=e.getBoundingClientRect();return{x:b.left+b.width/2,y:b.top+b.height/2}})()`);
    if (!r) { ok(false, '找不到 ' + sel); return; }
    await sleep(120);
    const r2 = await ev(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});const b=e.getBoundingClientRect();return{x:b.left+b.width/2,y:b.top+b.height/2}})()`);
    win.webContents.sendInputEvent({ type: 'mouseDown', x: r2.x, y: r2.y, button: 'left', clickCount: 1 });
    win.webContents.sendInputEvent({ type: 'mouseUp', x: r2.x, y: r2.y, button: 'left', clickCount: 1 });
    await sleep(300);
  };
  // 點附件只亮附件、只開附件面板
  await click('#side-tabs button[data-side="attach"]');
  ok(await ev(`document.querySelectorAll('#side-tabs button.active').length===1 &&
    document.querySelector('#side-tabs button.active').dataset.side==='attach'`), '點附件只亮一個');
  ok(await ev(`document.getElementById('side-attach').classList.contains('active') &&
    !document.getElementById('side-layers').classList.contains('active') &&
    document.querySelectorAll('.side-pane.active').length===1`), '面板只顯示附件');
  ok(await ev(`document.getElementById('pane-title').textContent===document.querySelector('#side-tabs button[data-side="attach"] span').textContent.trim()`), '標題為附件');
  // 點圖層只亮圖層
  await click('#side-tabs button[data-side="layers"]');
  ok(await ev(`document.querySelectorAll('#side-tabs button.active').length===1 &&
    document.querySelector('#side-tabs button.active').dataset.side==='layers' &&
    document.getElementById('side-layers').classList.contains('active')`), '點圖層只亮圖層、只開圖層面板');
  // wang 2026-12-27：左側欄點一下開、再點同一個關、再點重開
  await click('#side-tabs button[data-side="layers"]');
  ok(await ev(`document.getElementById('sidebar').classList.contains('pane-collapsed') &&
    !document.querySelector('#side-tabs button[data-side="layers"]').classList.contains('active') &&
    document.querySelector('#side-tabs button[data-side="layers"]').getAttribute('aria-expanded')==='false'`),
    '再點圖層關閉左窗格');
  await click('#side-tabs button[data-side="layers"]');
  ok(await ev(`!document.getElementById('sidebar').classList.contains('pane-collapsed') &&
    document.querySelector('#side-tabs button[data-side="layers"]').classList.contains('active') &&
    document.getElementById('side-layers').classList.contains('active') &&
    document.querySelector('#side-tabs button[data-side="layers"]').getAttribute('aria-expanded')==='true'`),
    '再點圖層重新開啟');
  // 窗格 X 關閉後，點同一個是重開不是又關
  await click('#pane-close');
  ok(await ev(`document.getElementById('sidebar').classList.contains('pane-collapsed')`), '窗格 X 收合');
  await click('#side-tabs button[data-side="layers"]');
  ok(await ev(`!document.getElementById('sidebar').classList.contains('pane-collapsed') &&
    document.getElementById('side-layers').classList.contains('active')`), 'X 關閉後點同一個重開');
  // AI 在右側停靠：點 AI 開、再點 AI 關、再點重開；左窗格不受影響
  await click('#side-tabs button[data-side="ai"]');
  ok(await ev(`!document.getElementById('ai-dock').hidden &&
    document.querySelector('#side-tabs button[data-side="ai"]').classList.contains('active') &&
    document.querySelector('#side-tabs button[data-side="ai"]').getAttribute('aria-expanded')==='true'`),
    '點 AI 開右側面板');
  await click('#side-tabs button[data-side="ai"]');
  ok(await ev(`document.getElementById('ai-dock').hidden &&
    !document.querySelector('#side-tabs button[data-side="ai"]').classList.contains('active') &&
    document.querySelector('#side-tabs button[data-side="ai"]').getAttribute('aria-expanded')==='false' &&
    !document.getElementById('sidebar').classList.contains('pane-collapsed')`),
    '再點 AI 關右側面板、左窗格保持');
  await click('#side-tabs button[data-side="ai"]');
  ok(await ev(`!document.getElementById('ai-dock').hidden`), '再點 AI 重新開啟');
  await click('#ai-dock-close');
  ok(await ev(`document.getElementById('ai-dock').hidden &&
    document.querySelector('#side-tabs button[data-side="ai"]').getAttribute('aria-expanded')==='false'`),
    'AI 面板 X 關閉且狀態同步');
  // 屬性窗格開著再點左欄屬性就關
  await ev(`document.getElementById('props').hidden=false; true`);
  await click('#rail-props');
  ok(await ev(`document.getElementById('props').hidden &&
    document.getElementById('rail-props').getAttribute('aria-expanded')==='false'`), '再點屬性關閉屬性窗格');
  // 選單變短：不常用收進更多
  ok(await ev(`document.getElementById('rail-more').style.display!=='none' &&
    document.querySelector('#side-tabs button[data-side="ocr"]').style.display==='none'`), '不常用收進更多');
  await click('#rail-more');
  ok(await ev(`!document.getElementById('rail-more-menu').hidden &&
    !!document.querySelector('[data-rail-more="ocr"]')`), '點更多彈出全部隱藏功能');
  await click('[data-rail-more="ocr"]');
  ok(await ev(`document.getElementById('side-ocr').classList.contains('active')`), '更多裡點 OCR 開 OCR 面板');
  // 設定：勾選顯示、置頂、置底
  await click('#rail-settings');
  ok(await ev(`!!document.getElementById('rail-settings-box') &&
    document.querySelectorAll('.rail-set-row').length>=16`), '開啟左側選單設定');
  await click('[data-rail-row="ocr"] .rail-set-label');
  ok(await ev(`document.querySelector('#side-tabs button[data-side="ocr"]').style.display!=='none'`), '勾選 OCR 後左邊顯示');
  await click('[data-rail-row="search"]');
  await click('#rail-set-top');
  ok(await ev(`window.__sideRail.getState().order[0]==='search' &&
    document.querySelector('#side-tabs button[data-side]').dataset.side==='search'`), '推到最上面');
  await click('#rail-set-bottom');
  ok(await ev(`window.__sideRail.getState().order.slice(-1)[0]==='search'`), '推到最下面');
  // 拖曳排序（HTML5 drag 事件序列）
  ok(await ev(`(()=>{const list=document.getElementById('rail-set-list');
    const rows=[...list.querySelectorAll('.rail-set-row')];
    const first=rows[0], third=rows[2];
    first.dispatchEvent(new DragEvent('dragstart',{bubbles:true}));
    const r=third.getBoundingClientRect();
    third.dispatchEvent(new DragEvent('dragover',{bubbles:true,clientY:r.bottom-1}));
    first.dispatchEvent(new DragEvent('dragend',{bubbles:true}));
    return list.querySelector('.rail-set-row').dataset.railRow!==first.dataset.railRow;})()`), '拖曳排序改變順序');
  // 往上/往下移一格
  await click('[data-rail-row="search"]');
  const idx0 = await ev(`window.__sideRail.getState().order.indexOf('search')`);
  await click('#rail-set-up');
  ok(await ev(`window.__sideRail.getState().order.indexOf('search')`) === idx0 - 1, '往上移一格');
  await click('#rail-set-down');
  ok(await ev(`window.__sideRail.getState().order.indexOf('search')`) === idx0, '往下移一格');
  // 指標拖曳 ≡ 把手
  ok(await ev(`(()=>{const list=document.getElementById('rail-set-list');
    const rows=[...list.querySelectorAll('.rail-set-row')];
    const first=rows[0], third=rows[2];
    const h=first.querySelector('.rail-set-drag');
    h.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));
    const r=third.getBoundingClientRect();
    document.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,clientY:r.bottom-1}));
    document.dispatchEvent(new PointerEvent('pointerup',{bubbles:true}));
    return list.querySelector('.rail-set-row').dataset.railRow!==first.dataset.railRow;})()`), '指標拖曳把手排序');
  await click('#rail-set-done');
  ok(await ev(`!document.getElementById('rail-settings-box') &&
    !!localStorage.getItem('sideRailCustom')`), '完成關閉且設定已保存');
  // 重開保存
  const before = await ev(`window.__sideRail.getState().order.join(',')`);
  await ev(`location.reload(); true`);
  await sleep(1800);
  ok(await ev(`window.__sideRail.getState().order.join(',')`) === before, '重開順序還在');
  ok(await ev(`document.querySelector('#side-tabs button[data-side="ocr"]').style.display!=='none'`), '重開顯示勾選還在');
  // 恢復預設
  await click('#rail-settings');
  await click('#rail-set-reset');
  ok(await ev(`document.querySelector('#side-tabs button[data-side="ocr"]').style.display==='none'`), '恢復預設收回更多');
  await click('#rail-set-done');
  // 固定針（wang 2026-12-27 恢復應有功能）：釘選固定停靠；取消釘選浮動覆蓋
  // 不擠壓文件、滑鼠移開自動收合、滑過左欄圖示再浮出；選擇重開保留。
  let mouseAt = { x: 640, y: 450 };
  const move = async (x, y) => {
    for (let i = 1; i <= 10; i++) {
      win.webContents.sendInputEvent({ type: 'mouseMove',
        x: Math.round(mouseAt.x + (x - mouseAt.x) * i / 10),
        y: Math.round(mouseAt.y + (y - mouseAt.y) * i / 10) });
      await sleep(30);
    }
    mouseAt = { x, y };
    await sleep(250);
  };
  const center = async sel => ev(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});
    const b=e.getBoundingClientRect();return{x:b.left+b.width/2,y:b.top+b.height/2}})()`);
  const waitFor = async expr => {
    for (let i = 0; i < 30; i++) { if (await ev(expr)) return true; await sleep(100); }
    return false;
  };
  if (await ev(`document.getElementById('sidebar').classList.contains('pane-collapsed') ||
      !document.querySelector('#side-tabs button[data-side="thumbs"]').classList.contains('active')`)) {
    await click('#side-tabs button[data-side="thumbs"]');
  }
  ok(await ev(`!document.getElementById('sidebar').classList.contains('pane-unpinned') &&
    document.getElementById('pane-pin').getAttribute('aria-pressed')==='true' &&
    getComputedStyle(document.getElementById('side-body')).position!=='absolute'`),
    '預設釘選：固定停靠佔版面');
  const viewerW0 = await ev(`document.getElementById('viewer-wrap').getBoundingClientRect().width`);
  await click('#pane-pin');
  ok(await ev(`document.getElementById('sidebar').classList.contains('pane-unpinned') &&
    document.getElementById('pane-pin').getAttribute('aria-pressed')==='false' &&
    getComputedStyle(document.getElementById('side-body')).position==='absolute' &&
    !document.getElementById('sidebar').classList.contains('pane-collapsed')`),
    '取消釘選：窗格改浮動覆蓋');
  ok(await ev(`document.getElementById('viewer-wrap').getBoundingClientRect().width`) > viewerW0 + 100,
    '浮動窗格不擠壓文件（文件區變寬）');
  await move(900, 450); await sleep(600);
  ok(await ev(`document.getElementById('sidebar').classList.contains('pane-collapsed')`),
    '未釘選滑鼠移開自動收合');
  const tc = await center('#side-tabs button[data-side="thumbs"]');
  await move(tc.x, tc.y);
  ok(await waitFor(`!document.getElementById('sidebar').classList.contains('pane-collapsed') &&
    document.getElementById('side-thumbs').classList.contains('active')`),
    '滑過左欄圖示浮動窗格再浮出');
  await move(1150, 780);
  win.webContents.sendInputEvent({ type: 'mouseDown', x: 1150, y: 780, button: 'left', clickCount: 1 });
  win.webContents.sendInputEvent({ type: 'mouseUp', x: 1150, y: 780, button: 'left', clickCount: 1 });
  await sleep(400);
  ok(await ev(`document.getElementById('sidebar').classList.contains('pane-collapsed')`),
    '未釘選點文件區自動收合');
  await move(tc.x, tc.y);
  await waitFor(`!document.getElementById('sidebar').classList.contains('pane-collapsed')`);
  await click('#pane-pin');
  ok(await ev(`!document.getElementById('sidebar').classList.contains('pane-unpinned') &&
    document.getElementById('pane-pin').getAttribute('aria-pressed')==='true'`),
    '再點固定針釘回固定停靠');
  await move(1150, 780);
  win.webContents.sendInputEvent({ type: 'mouseDown', x: 1150, y: 780, button: 'left', clickCount: 1 });
  win.webContents.sendInputEvent({ type: 'mouseUp', x: 1150, y: 780, button: 'left', clickCount: 1 });
  await sleep(600);
  ok(await ev(`!document.getElementById('sidebar').classList.contains('pane-collapsed')`),
    '釘選時點文件區不收合');
  await click('#pane-pin');
  await waitFor(`document.getElementById('sidebar').classList.contains('pane-unpinned')`);
  await ev(`location.reload(); true`);
  await sleep(1800);
  ok(await waitFor(`document.getElementById('sidebar').classList.contains('pane-unpinned') &&
    document.getElementById('pane-pin').getAttribute('aria-pressed')==='false'`),
    '重開記住未釘選');
  await click('#pane-pin');
  ok(await ev(`!document.getElementById('sidebar').classList.contains('pane-unpinned')`),
    '還原釘選');
  console.log(`side-rail ${pass} pass ${fail} fail`);
  app.exit(fail ? 1 : 0);
});
