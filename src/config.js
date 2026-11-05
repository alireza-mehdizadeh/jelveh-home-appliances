'use strict';
// پیکربندی متمرکز برنامه — همه متغیرهای محیطی فقط در همین فایل خوانده و اعتبارسنجی می‌شوند.
const path = require('path');
const crypto = require('crypto');
const { toMobile, toEnDigits } = require('./lib/normalize');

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

// ===== ورود با رمز یک‌بارمصرف (OTP) =====
// ADMIN_PHONES: موبایل‌های مجاز برای ورود (با کاما جدا)
// LOGIN_STATIC_OTP: «موبایل:کد» برای ورود با کد ثابت بدون ارسال پیامک (این شماره‌ها خودبه‌خود مجازند)
const listOf = value => String(value || '').split(/[,\s]+/).filter(Boolean);
const adminPhones = new Set();
for (const raw of listOf(process.env.ADMIN_PHONES)) {
  const mobile = toMobile(raw);
  if (mobile) adminPhones.add(mobile);
  else errors.push(`شماره «${raw}» در ADMIN_PHONES موبایل معتبر ایران نیست.`);
}
const staticOtps = {};
for (const pair of listOf(process.env.LOGIN_STATIC_OTP)) {
  const [phone, code = ''] = pair.split(':');
  const mobile = toMobile(phone);
  const digits = toEnDigits(code);
  if (mobile && /^\d{6}$/.test(digits)) {
    staticOtps[mobile] = digits;
    adminPhones.add(mobile);
  } else {
    errors.push(`یکی از مقادیر LOGIN_STATIC_OTP (شماره «${phone}») باید به شکل 09121234567:123456 (کد ۶ رقمی) باشد.`);
  }
}
if (!adminPhones.size) errors.push('حداقل یک شماره موبایل مدیر در ADMIN_PHONES (یا LOGIN_STATIC_OTP) تنظیم کنید.');
if (isProd && Object.keys(staticOtps).length) {
  warnings.push('LOGIN_STATIC_OTP فعال است: شماره‌های آن همیشه با کد ثابت و بدون پیامک وارد می‌شوند. کد را محرمانه نگه دارید.');
}
if (process.env.ADMIN_USERNAME || process.env.ADMIN_PASSWORD || process.env.ADMIN_PASSWORD_HASH) {
  warnings.push('ورود با رمز عبور حذف شده است؛ ADMIN_USERNAME / ADMIN_PASSWORD(_HASH) دیگر استفاده نمی‌شوند و می‌توانید آن‌ها را از .env پاک کنید.');
}
const smsLive = process.env.SMS_DRIVER === 'smsir' || (!process.env.SMS_DRIVER && process.env.SMSIR_API_KEY);
if (smsLive && !process.env.SMSIR_OTP_TEMPLATE_ID && !process.env.SMSIR_LINE_NUMBER) {
  warnings.push('برای ارسال کد ورود، SMSIR_OTP_TEMPLATE_ID (قالب با پارامتر #CODE#) یا SMSIR_LINE_NUMBER را تنظیم کنید.');
}
if (isProd && !smsLive && [...adminPhones].some(m => !staticOtps[m])) {
  warnings.push('پیامک در حالت آزمایشی (log) است؛ کد ورود مدیران فقط در لاگ سرور چاپ می‌شود.');
}

if (process.env.SMS_DRIVER === 'smsir' && !process.env.SMSIR_API_KEY) {
  errors.push('SMS_DRIVER=smsir است ولی SMSIR_API_KEY تنظیم نشده است.');
}
if (process.env.SMSIR_API_KEY && !process.env.SMSIR_LINE_NUMBER && !(process.env.SMSIR_REMINDER_TEMPLATE_ID && process.env.SMSIR_RECEIPT_TEMPLATE_ID)) {
  warnings.push('برای ارسال پیامک SMS.ir یا SMSIR_LINE_NUMBER (متن آزاد) یا شناسه هر دو قالب (SMSIR_*_TEMPLATE_ID) را تنظیم کنید.');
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
  auth: Object.freeze({
    adminPhones: Object.freeze([...adminPhones]),
    staticOtps: Object.freeze(staticOtps),
    otpTtlSec: 180,       // اعتبار هر کد
    otpResendSec: 60,     // فاصله مجاز ارسال دوباره
    otpMaxAttempts: 5,    // تلاش ناموفق مجاز برای هر کد
    otpSmsPerHour: 5,     // سقف پیامک کد برای هر شماره در ساعت
    otpFailsPerHour: 10   // سقف تلاش ناموفق برای هر شماره در ساعت (حتی با کد ثابت)
  }),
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
    otpTemplateId: process.env.SMSIR_OTP_TEMPLATE_ID || '',
    baseUrl: 'https://api.sms.ir/v1'
  }),
  pageSize: 25,
  errors: Object.freeze(errors),
  warnings: Object.freeze(warnings)
});

module.exports = config;
