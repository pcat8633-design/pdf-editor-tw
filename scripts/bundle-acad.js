/* 把 @node-projects/acad-ts（MIT，DWG/DXF 讀寫）打包成 renderer 可載入的單檔。
   用法：node scripts/bundle-acad.js
   產出：src/renderer/acad-ts.min.js（window.AcadTs） */
'use strict';
const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');
const root = path.join(__dirname, '..');
const entry = path.join(root, 'scripts', '.acad-entry.js');
fs.writeFileSync(entry,
  "import * as AcadTs from '@node-projects/acad-ts';\nwindow.AcadTs = AcadTs;\n");
esbuild.buildSync({
  entryPoints: [entry],
  bundle: true,
  minify: true,
  format: 'iife',
  platform: 'browser',
  outfile: path.join(root, 'src', 'renderer', 'acad-ts.min.js'),
  banner: { js: '/* @node-projects/acad-ts (MIT License) - DWG/DXF reader/writer, bundled. See NOTICE.md */' }
});
fs.unlinkSync(entry);
console.log('acad-ts.min.js 已產生');
