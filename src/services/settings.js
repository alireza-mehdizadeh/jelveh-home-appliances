'use strict';
// تنظیمات قابل ویرایش از پنل (در جدول settings با پیشوند «s.»). مقادیر .env فقط پیش‌فرض اولیه هستند.
// یک نسخه در حافظه کش می‌شود و با هر ذخیره به‌روز می‌شود (برنامه تک‌نمونه‌ای است).
const config = require('../config');
const { pool } = require('../db/pool');

const PREFIX = 's.';

const DEFAULTS = Object.freeze({
  storeName: config.store.name,
  storePhone: config.store.phone,
  storeAddress: config.store.address,
  invoiceFooter: 'از اعتماد شما سپاسگزاریم — لطفاً این صورتحساب را جهت استفاده از ضمانت نزد خود نگه دارید.',
  cardNumber: '',
  cardHolder: '',
  bankName: '',
  sheba: '',
  smsReminderText: '{name} عزیز، مانده حساب فاکتور {invoice} در {store}: {amount} تومان.\nپرداخت و ثبت واریز: {link}',
  smsReceiptText: '{name} عزیز، پرداخت {amount} تومان برای فاکتور {invoice} ثبت شد. مانده حساب: {remaining} تومان.\n{store}'
});

const KEYS = Object.keys(DEFAULTS);
let cache = null;

async function load() {
  const [rows] = await pool.query('SELECT k, v FROM settings WHERE k LIKE ?', [PREFIX + '%']);
  const stored = Object.fromEntries(rows.map(r => [r.k.slice(PREFIX.length), r.v]));
  cache = { ...DEFAULTS };
  for (const k of KEYS) if (stored[k] !== undefined) cache[k] = stored[k];
  return cache;
}

/** تنظیمات فعلی (همگام). اگر هنوز load نشده، پیش‌فرض‌ها برگردانده می‌شود. */
function get() {
  return cache || DEFAULTS;
}

async function save(values) {
  const entries = Object.entries(values).filter(([k]) => KEYS.includes(k));
  for (const [k, v] of entries) {
    await pool.query('INSERT INTO settings (k, v) VALUES (?, ?) ON DUPLICATE KEY UPDATE v = ?', [PREFIX + k, String(v), String(v)]);
  }
  return load();
}

/** مشخصات فروشگاه برای قالب‌ها */
function store() {
  const s = get();
  return { name: s.storeName || DEFAULTS.storeName, phone: s.storePhone, address: s.storeAddress };
}

module.exports = { DEFAULTS, KEYS, load, get, save, store };
