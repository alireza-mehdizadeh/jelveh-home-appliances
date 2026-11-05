'use strict';
// پیکربندی متمرکز برنامه — همه متغیرهای محیطی فقط در همین فایل خوانده و اعتبارسنجی می‌شوند.
const path = require('path');
const crypto = require('crypto');

require('dotenv').config({
  path: process.env.ENV_FILE ? path.resolve(process.env.ENV_FILE) : path.join(__dirname, '..', '.env'),
  quiet: true
});

// منطقه زمانی باید پیش از هرگونه استفاده از Date تنظیم شود تا تاریخ‌ها در سرور و دیتابیس یکسان باشند.
process.env.TZ = process.env.TZ || 'Asia/Tehran';

const env = process.env.NODE_ENV || 'development';
const isProd = env === 'production';
const isTest = env === 'test';

function int(value, fallback) {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) ? n : fallback;
}

function parseTrustProxy(value) {
  if (value === undefined || value === '') return false;
  if (value === 'true') return true;
  if (value === 'false') return false;
  const n = Number(value);
  return Number.isInteger(n) ? n : value; // عدد = تعداد پراکسی؛ رشته = لیست IP/subnet
}

function parseSecure(value) {
  if (value === 'true') return true;
  if (value === 'false') return false;
  return 'auto'; // فقط روی اتصال HTTPS کوکی secure می‌شود (نیازمند TRUST_PROXY پشت nginx)
}

const errors = [];
const warnings = [];

let sessionSecret = process.env.SESSION_SECRET || '';
if (!sessionSecret || sessionSecret.startsWith('change-me')) {
  if (isProd) errors.push('SESSION_SECRET تنظیم نشده است (حداقل ۳۲ کاراکتر تصادفی).');
  else warnings.push('SESSION_SECRET تنظیم نشده؛ یک کلید موقت ساخته شد (با هر ری‌استارت، کاربران خارج می‌شوند).');
  sessionSecret = crypto.randomBytes(32).toString('hex');
} else if (sessionSecret.length < 32) {
  (isProd ? errors : warnings).push('SESSION_SECRET باید حداقل ۳۲ کاراکتر باشد.');
}

const admin = {
  username: process.env.ADMIN_USERNAME || '',
  password: process.env.ADMIN_PASSWORD || '',
  passwordHash: process.env.ADMIN_PASSWORD_HASH || ''
};
if (!admin.username || (!admin.password && !admin.passwordHash)) {
  errors.push('ADMIN_USERNAME و ADMIN_PASSWORD (یا ADMIN_PASSWORD_HASH) باید در فایل .env تنظیم شوند.');
} else if (!admin.passwordHash && admin.password === 'change-me') {
  (isProd ? errors : warnings).push('رمز پیش‌فرض change-me را عوض کنید.');
}
if (process.env.SMS_DRIVER === 'smsir' && !process.env.SMSIR_API_KEY) {
  errors.push('SMS_DRIVER=smsir است ولی SMSIR_API_KEY تنظیم نشده است.');
}
if (process.env.SMSIR_API_KEY && !process.env.SMSIR_LINE_NUMBER && !(process.env.SMSIR_REMINDER_TEMPLATE_ID && process.env.SMSIR_RECEIPT_TEMPLATE_ID)) {
  warnings.push('برای ارسال پیامک SMS.ir یا SMSIR_LINE_NUMBER (متن آزاد) یا شناسه هر دو قالب (SMSIR_*_TEMPLATE_ID) را تنظیم کنید.');
}
if (isProd && admin.password && !admin.passwordHash) {
  warnings.push('برای امنیت بیشتر به‌جای ADMIN_PASSWORD از ADMIN_PASSWORD_HASH استفاده کنید (npm run hash-password).');
}

const config = Object.freeze({
  env,
  isProd,
  isTest,
  timeZone: process.env.TZ,
  port: int(process.env.PORT, 3000),
  host: process.env.HOST || undefined,
  trustProxy: parseTrustProxy(process.env.TRUST_PROXY),
  session: Object.freeze({
    secret: sessionSecret,
    name: 'jelveh.sid',
    maxAgeMs: int(process.env.SESSION_MAX_AGE_HOURS, 12) * 60 * 60 * 1000,
    secure: parseSecure(process.env.COOKIE_SECURE)
  }),
  admin: Object.freeze(admin),
  store: Object.freeze({
    name: process.env.STORE_NAME || 'فروشگاه لوازم خانگی جلوه',
    phone: process.env.STORE_PHONE || '',
    address: process.env.STORE_ADDRESS || ''
  }),
  db: Object.freeze({
    host: process.env.DB_HOST || '127.0.0.1',
    port: int(process.env.DB_PORT, 3306),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'jelveh',
    connectionLimit: int(process.env.DB_POOL_SIZE, 10)
  }),
  lowStockThreshold: int(process.env.LOW_STOCK_THRESHOLD, 5),
  // آدرس عمومی برنامه برای ساخت لینک پرداخت در پیامک (مثل https://shop.example.ir)
  publicUrl: (process.env.PUBLIC_URL || '').trim().replace(/\/+$/, ''),
  sms: Object.freeze({
    // smsir = ارسال واقعی | log = فقط ثبت در لاگ (پیش‌فرض تا وقتی کلید API تنظیم نشده)
    driver: process.env.SMS_DRIVER || (process.env.SMSIR_API_KEY ? 'smsir' : 'log'),
    apiKey: process.env.SMSIR_API_KEY || '',
    lineNumber: process.env.SMSIR_LINE_NUMBER || '',
    reminderTemplateId: process.env.SMSIR_REMINDER_TEMPLATE_ID || '',
    receiptTemplateId: process.env.SMSIR_RECEIPT_TEMPLATE_ID || '',
    baseUrl: 'https://api.sms.ir/v1'
  }),
  pageSize: 25,
  errors: Object.freeze(errors),
  warnings: Object.freeze(warnings)
});

module.exports = config;
