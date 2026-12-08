'use strict';
// کپی فایل‌های کتابخانه‌های سمت کاربر از node_modules به public/vendor (اجرا خودکار در postinstall).
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const out = path.join(root, 'public', 'vendor');
const mod = p => path.join(root, 'node_modules', p);

const files = [
  [mod('chart.js/dist/chart.umd.min.js'), 'chart.umd.min.js'],
  [mod('@fontsource-variable/vazirmatn/files/vazirmatn-arabic-wght-normal.woff2'), 'fonts/vazirmatn-arabic-wght-normal.woff2'],
  [mod('@fontsource-variable/vazirmatn/files/vazirmatn-latin-wght-normal.woff2'), 'fonts/vazirmatn-latin-wght-normal.woff2'],
  [mod('@fontsource-variable/vazirmatn/files/vazirmatn-latin-ext-wght-normal.woff2'), 'fonts/vazirmatn-latin-ext-wght-normal.woff2'],
  [mod('@fontsource-variable/vazirmatn/LICENSE'), 'fonts/LICENSE-Vazirmatn.txt']
];

for (const [src, dest] of files) {
  const target = path.join(out, dest);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(src, target);
}
console.log(`vendor: ${files.length} فایل در public/vendor کپی شد.`);
