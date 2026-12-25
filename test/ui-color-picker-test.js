/* 色彩選擇：格子色票 + 漸層/RGB 並存切換、記住偏好、即時套用（真實滑鼠點擊）。
   執行：xvfb-run -a npx electron --no-sandbox test/ui-color-picker-test.js */
const { app, BrowserWindow } = require('electron');
const path = require('path');
app.commandLine.appendSwitch('no-sandbox'); app.disableHardwareAcceleration();
let pass = 0, fail = 0;
const ok = (c, n) => { if (c) { pass++; console.log('  ok', n); } else { fail++; console.log('  FAIL', n); } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1100, height: 800, show: false, webPreferences: { nodeIntegration: false, contextIsolation: true } });
  await win.loadFile(path.join(__dirname, '..', 'src/renderer/index.html'));
  await sleep(1500);
  const ev = s => win.webContents.executeJavaScript(s);
  await ev(`localStorage.removeItem('pdfEditorColorPickerMode');localStorage.removeItem('pdfEditorRecentColors');
    const d=document.createElement('div');d.id='cp-test';d.style.cssText='position:fixed;left:40px;top:40px;z-index:9998;background:#fff;padding:8px';
    d.innerHTML='<input id="cp-a" type="color" value="#d32f2f"><input id="cp-b" type="color" value="#ffee58">';
    document.body.appendChild(d);window.__events=[];['cp-a','cp-b'].forEach(id=>{const el=document.getElementById(id);['input','change'].forEach(t=>el.addEventListener(t,()=>window.__events.push(id+':'+t+':'+el.value)));});true`);
  const click = async sel => {
    const r = await ev(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});const b=e.getBoundingClientRect();return{x:b.left+b.width/2,y:b.top+b.height/2}})()`);
    win.webContents.sendInputEvent({ type: 'mouseDown', x: r.x, y: r.y, button: 'left', clickCount: 1 });
    win.webContents.sendInputEvent({ type: 'mouseUp', x: r.x, y: r.y, button: 'left', clickCount: 1 });
    await sleep(250);
  };
  await click('#cp-a');
  ok(await ev(`!!document.querySelector('.color-picker-pop')`), '點顏色欄位開自訂選色（非原生）');
  ok(await ev(`document.querySelector('.cp-pane-swatch').style.display!== 'none' && document.querySelectorAll('.cp-cell').length>=77`), '預設格子色票 77 格');
  const cellColor = await ev(`document.querySelectorAll('.cp-row')[3].children[7].dataset.color`);
  await click('.cp-pane-swatch .cp-row:nth-child(4) .cp-cell:nth-child(8)');
  ok(await ev(`document.getElementById('cp-a').value`) === cellColor, '點色票即時套用 ' + cellColor);
  ok(await ev(`window.__events.includes('cp-a:input:${cellColor}')&&window.__events.includes('cp-a:change:${cellColor}')`), 'input+change 事件都發出');
  ok(await ev(`!document.querySelector('.color-picker-pop')`), '選完關閉');
  // 切到漸層並記住
  await click('#cp-b');
  ok(await ev(`document.querySelector('.cp-pane-swatch').style.display!=='none'`), '第二處顏色欄位同樣格子色票');
  await click('.cp-tab[data-mode="gradient"]');
  ok(await ev(`document.querySelector('.cp-pane-gradient').style.display!=='none'&&localStorage.getItem('pdfEditorColorPickerMode')==='gradient'`), '切漸層/RGB 並記住偏好');
  await ev(`(()=>{const el=document.querySelector('.cp-r');el.value=238;el.dispatchEvent(new Event('input',{bubbles:true}));const g=document.querySelector('.cp-g');g.value=216;g.dispatchEvent(new Event('input',{bubbles:true}));const b=document.querySelector('.cp-b');b.value=17;b.dispatchEvent(new Event('input',{bubbles:true}));return true})()`);
  await sleep(200);
  ok(await ev(`document.getElementById('cp-b').value`) === '#eed811', 'RGB 238/216/17 即時套用 #eed811（截圖同色）');
  // 漸層區拖曳
  const sv = await ev(`(()=>{const b=document.querySelector('.cp-sv').getBoundingClientRect();return{x:b.left+b.width*0.2,y:b.top+b.height*0.3}})()`);
  win.webContents.sendInputEvent({ type: 'mouseDown', x: sv.x, y: sv.y, button: 'left', clickCount: 1 });
  win.webContents.sendInputEvent({ type: 'mouseMove', x: sv.x + 40, y: sv.y + 20 });
  win.webContents.sendInputEvent({ type: 'mouseUp', x: sv.x + 40, y: sv.y + 20, button: 'left', clickCount: 1 });
  await sleep(200);
  ok(await ev(`document.getElementById('cp-b').value`) !== '#eed811', '漸層拖曳改色');
  await click('.cp-done');
  // 重開記住漸層 + 最近用過
  await click('#cp-a');
  ok(await ev(`document.querySelector('.cp-pane-gradient').style.display!=='none'`), '重開記住上次漸層模式');
  await click('.cp-tab[data-mode="swatch"]');
  ok(await ev(`document.querySelectorAll('.cp-recent-label').length===1`), '最近用過顏色列出現');
  ok(await ev(`localStorage.getItem('pdfEditorColorPickerMode')==='swatch'`), '切回格子也記住');
  win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
  await sleep(150);
  ok(await ev(`!document.querySelector('.color-picker-pop')`), 'Esc 關閉');
  console.log(`color-picker ${pass} pass ${fail} fail`);
  app.exit(fail ? 1 : 0);
});
