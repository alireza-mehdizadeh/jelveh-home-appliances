'use strict';
// حالت توسعه: بیلد زنده CSS + ری‌استارت خودکار سرور. با Ctrl+C هر دو بسته می‌شوند.
const { spawn } = require('child_process');
const path = require('path');

const root = path.join(__dirname, '..');
const bin = name => path.join(root, 'node_modules', '.bin', process.platform === 'win32' ? name + '.cmd' : name);

const children = [
  spawn(bin('tailwindcss'), ['-i', './assets/tailwind.css', '-o', './public/css/app.css', '--watch=always'], { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' }),
  spawn(process.execPath, ['--watch', 'server.js'], { cwd: root, stdio: 'inherit' })
];

let exiting = false;
function stop(code) {
  if (exiting) return;
  exiting = true;
  for (const c of children) if (c.exitCode === null) c.kill('SIGTERM');
  process.exit(code);
}
for (const c of children) c.on('exit', code => stop(code ?? 0));
process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));
