'use strict';
const fs = require('fs');
const path = require('path');
const express = require('express');
const session = require('express-session');
const methodOverride = require('method-override');

const config = require('./config');
const db = require('./db');
const format = require('./lib/format');
const { icon } = require('./lib/icons');
const { MySQLSessionStore } = require('./db/session-store');
const { security, noStore } = require('./middleware/security');
const { csrf } = require('./middleware/csrf');
const { locals } = require('./middleware/locals');
const { requireAuth, currentUser } = require('./middleware/auth');
const { notFound, errorHandler } = require('./middleware/errors');
const settings = require('./services/settings');

const ROOT = path.join(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT, 'public');

/** آدرس فایل استاتیک + نسخه برای cache-busting (بر اساس زمان تغییر فایل) */
function assetUrl() {
  const cache = new Map();
  return p => {
    if (config.isProd && cache.has(p)) return cache.get(p);
    let url = p;
    try {
      const st = fs.statSync(path.join(PUBLIC_DIR, p));
      url = `${p}?v=${Math.round(st.mtimeMs).toString(36)}${st.size.toString(36)}`;
    } catch { /* فایل وجود ندارد؛ آدرس بدون نسخه */ }
    cache.set(p, url);
    return url;
  };
}

/** JSON امن برای <script type="application/json"> */
function jsonScript(value) {
  return JSON.stringify(value ?? null)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function createApp({ sessionStore } = {}) {
  const app = express();

  app.set('trust proxy', config.trustProxy);
  app.set('view engine', 'ejs');
  app.set('views', path.join(ROOT, 'views'));

  Object.assign(app.locals, format, {
    icon,
    asset: assetUrl(),
    jsonScript,
    store: config.store,
    lowStockThreshold: config.lowStockThreshold
  });

  app.use(security());

  // سلامت سرویس (برای مانیتورینگ/لود بالانسر) — بدون سشن
  app.get('/healthz', async (req, res) => {
    try {
      await db.ping();
      res.json({ ok: true });
    } catch {
      res.status(503).json({ ok: false });
    }
  });

  app.use(express.static(PUBLIC_DIR, { maxAge: config.isProd ? '30d' : 0, index: false }));

  app.use(express.urlencoded({ extended: true, limit: '200kb', parameterLimit: 500 }));
  app.use(methodOverride('_method')); // فقط روی POST: ?_method=PUT|DELETE

  app.use(session({
    name: config.session.name,
    secret: config.session.secret,
    store: sessionStore || new MySQLSessionStore(db.pool, { ttlMs: config.session.maxAgeMs }),
    resave: false,
    saveUninitialized: false,
    rolling: true,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      secure: config.session.secure,
      maxAge: config.session.maxAgeMs
    }
  }));

  app.use(csrf());
  app.use(locals());
  app.use(noStore);

  // اطلاعات فروشگاه از تنظیمات قابل ویرایش + شمارنده واریزهای در انتظار تأیید برای منو
  app.use(async (req, res, next) => {
    res.locals.store = settings.store();
    res.locals.settings = settings.get();
    res.locals.navBadges = { pendingClaims: 0 };
    if (currentUser(req) && req.method === 'GET' && !req.path.startsWith('/api/')) {
      try { res.locals.navBadges.pendingClaims = await db.payments.pendingCount(); } catch { /* نمایش منو مهم‌تر است */ }
    }
    next();
  });

  // لینک عمومی پرداخت اقساط (بدون ورود)
  app.use('/p', require('./routes/pay'));

  app.use(require('./routes/auth'));
  app.use('/api', requireAuth, require('./routes/api'));
  app.use('/products', requireAuth, require('./routes/products'));
  app.use('/customers', requireAuth, require('./routes/customers'));
  app.use('/invoices', requireAuth, require('./routes/invoices'));
  app.use('/installments', requireAuth, require('./routes/installments'));
  app.use('/expenses', requireAuth, require('./routes/expenses'));
  app.use('/reports', requireAuth, require('./routes/reports'));
  app.use('/settings', requireAuth, require('./routes/settings'));
  app.get('/', requireAuth, require('./routes/dashboard'));

  app.use(notFound);
  app.use(errorHandler);
  return app;
}

module.exports = { createApp, PUBLIC_DIR };
