'use strict';
const fs = require('fs');
const path = require('path');
const config = require('./src/config');
const db = require('./src/db');
const settings = require('./src/services/settings');
const { createApp, PUBLIC_DIR } = require('./src/app');

function preflight() {
  for (const w of config.warnings) console.warn('⚠️ ', w);
  if (config.errors.length) {
    for (const e of config.errors) console.error('❌', e);
    process.exit(1);
  }
  const missing = ['css/app.css', 'vendor/chart.umd.min.js'].filter(f => !fs.existsSync(path.join(PUBLIC_DIR, f)));
  if (missing.length) {
    console.error(`❌ فایل‌های ساخته‌شده یافت نشدند: ${missing.join(', ')}\n   ابتدا اجرا کنید: npm install && npm run build`);
    process.exit(1);
  }
}

async function main() {
  preflight();
  try {
    await db.init();
    await settings.load();
  } catch (err) {
    console.error(`❌ اتصال به MySQL (${config.db.user}@${config.db.host}:${config.db.port}/${config.db.database}) ناموفق بود: ${err.message}`);
    process.exit(1);
  }

  const app = createApp();
  const server = app.listen(config.port, config.host, () => {
    console.log(`🚀 جلوه | ${config.env} | http://${config.host || 'localhost'}:${config.port}`);
  });
  server.on('error', err => {
    console.error(err.code === 'EADDRINUSE' ? `❌ پورت ${config.port} در حال استفاده است.` : err);
    process.exit(1);
  });

  let closing = false;
  const shutdown = signal => {
    if (closing) return;
    closing = true;
    console.log(`\n${signal} دریافت شد؛ در حال بستن سرور...`);
    setTimeout(() => process.exit(1), 10_000).unref();
    server.close(async () => {
      await db.close().catch(() => {});
      process.exit(0);
    });
    server.closeIdleConnections?.();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

process.on('unhandledRejection', err => console.error('[unhandledRejection]', err));

main();
