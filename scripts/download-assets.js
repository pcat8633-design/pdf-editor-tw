// 下載未隨 repo 附帶的二進位資產（Noto Sans TC 字型，OFL 授權）
// 用法：node scripts/download-assets.js
const fs = require('fs');
const path = require('path');
const https = require('https');

const FONT_URL = 'https://fonts.gstatic.com/s/notosanstc/v40/-nFuOG829Oofr2wohFbTp9ifNAn722rq0MXz76Cy_Co.ttf';
const dest = path.join(__dirname, '..', 'assets', 'NotoSansTC-Regular.otf');

fs.mkdirSync(path.dirname(dest), { recursive: true });
https.get(FONT_URL, (res) => {
  if (res.statusCode !== 200) { console.error('下載失敗 HTTP', res.statusCode); process.exit(1); }
  const out = fs.createWriteStream(dest);
  res.pipe(out);
  out.on('finish', () => { out.close(); console.log('已下載字型到', dest); });
}).on('error', (e) => { console.error(e.message); process.exit(1); });
