'use strict';
// ساخت/به‌روزرسانی idempotent جداول. روی دیتابیس‌های قدیمی هم بدون از دست رفتن داده اجرا می‌شود.
const mysql = require('mysql2/promise');
const config = require('../config');
const { pool } = require('./pool');
const { normalizePhone } = require('../lib/normalize');

const TABLE_OPTS = 'ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci';

/** اگر دیتابیس وجود ندارد (و کاربر دسترسی دارد) آن را می‌سازد. */
async function ensureDatabase() {
  const conn = await mysql.createConnection({
    host: config.db.host, port: config.db.port, user: config.db.user, password: config.db.password
  });
  try {
    const name = config.db.database.replace(/`/g, '');
    await conn.query(`CREATE DATABASE IF NOT EXISTS \`${name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  } catch (err) {
    if (err.code !== 'ER_DBACCESS_DENIED_ERROR' && err.code !== 'ER_ACCESS_DENIED_ERROR') throw err;
  } finally {
    await conn.end();
  }
}

async function columnExists(table, column) {
  const [rows] = await pool.query(
    'SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?',
    [table, column]);
  return rows.length > 0;
}

async function indexExists(table, index) {
  const [rows] = await pool.query(
    'SELECT 1 FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ?',
    [table, index]);
  return rows.length > 0;
}

async function ensureColumn(table, column, ddl) {
  if (!(await columnExists(table, column))) await pool.query(`ALTER TABLE \`${table}\` ADD COLUMN \`${column}\` ${ddl}`);
}

async function ensureIndex(table, index, ddl) {
  if (!(await indexExists(table, index))) await pool.query(`ALTER TABLE \`${table}\` ADD ${ddl}`);
}

let initPromise = null;

async function migrate() {
  await ensureDatabase();

  await pool.query(`CREATE TABLE IF NOT EXISTS products (
    id VARCHAR(64) PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    stock INT NOT NULL DEFAULT 0,
    supplier VARCHAR(255) DEFAULT '',
    purchase_price DECIMAL(18,0) NOT NULL DEFAULT 0,
    sale_price DECIMAL(18,0) NOT NULL DEFAULT 0,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_products_name (name)
  ) ${TABLE_OPTS}`);

  await pool.query(`CREATE TABLE IF NOT EXISTS customers (
    id VARCHAR(64) PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    phone VARCHAR(32) NOT NULL UNIQUE,
    national_id VARCHAR(32) DEFAULT '',
    address TEXT,
    notes TEXT,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_customers_name (name)
  ) ${TABLE_OPTS}`);

  await pool.query(`CREATE TABLE IF NOT EXISTS invoices (
    id VARCHAR(64) PRIMARY KEY,
    number INT NOT NULL UNIQUE,
    customer_id VARCHAR(64),
    customer_name VARCHAR(255) NOT NULL DEFAULT '',
    customer_phone VARCHAR(32) NOT NULL DEFAULT '',
    customer_national_id VARCHAR(32) DEFAULT '',
    customer_address TEXT,
    customer_notes TEXT,
    total DECIMAL(18,0) NOT NULL DEFAULT 0,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_invoices_created (created_at)
  ) ${TABLE_OPTS}`);

  await pool.query(`CREATE TABLE IF NOT EXISTS invoice_items (
    id INT AUTO_INCREMENT PRIMARY KEY,
    invoice_id VARCHAR(64) NOT NULL,
    product_id VARCHAR(64),
    product_name VARCHAR(255) NOT NULL DEFAULT '',
    qty INT NOT NULL,
    unit_price DECIMAL(18,0) NOT NULL DEFAULT 0,
    line_total DECIMAL(18,0) NOT NULL DEFAULT 0,
    INDEX idx_items_invoice (invoice_id),
    CONSTRAINT fk_items_invoice FOREIGN KEY (invoice_id) REFERENCES invoices(id) ON DELETE CASCADE
  ) ${TABLE_OPTS}`);

  await pool.query(`CREATE TABLE IF NOT EXISTS settings (
    k VARCHAR(64) PRIMARY KEY,
    v VARCHAR(255) NOT NULL DEFAULT ''
  ) ${TABLE_OPTS}`);
  await pool.query(`INSERT IGNORE INTO settings (k, v) VALUES ('invoiceNo', '1000')`);

  await pool.query(`CREATE TABLE IF NOT EXISTS sessions (
    sid VARCHAR(128) PRIMARY KEY,
    expires BIGINT UNSIGNED NOT NULL,
    data MEDIUMTEXT NOT NULL,
    INDEX idx_sessions_expires (expires)
  ) ${TABLE_OPTS}`);

  // مایگریشن‌های افزایشی (برای دیتابیس‌های ساخته‌شده با نسخه‌های قبلی)
  await ensureColumn('invoices', 'discount', 'DECIMAL(18,0) NOT NULL DEFAULT 0');
  await ensureColumn('invoices', 'payment', "VARCHAR(16) NOT NULL DEFAULT 'نقدی'");
  await ensureColumn('invoices', 'notes', 'TEXT');
  await ensureColumn('invoices', 'request_id', 'VARCHAR(64) NULL'); // جلوگیری از ثبت تکراری با دابل‌کلیک
  await ensureColumn('invoice_items', 'fee', 'DECIMAL(18,0) NOT NULL DEFAULT 0');
  await ensureIndex('invoices', 'uniq_invoices_request', 'UNIQUE INDEX uniq_invoices_request (request_id)');
  await ensureIndex('invoices', 'idx_invoices_customer', 'INDEX idx_invoices_customer (customer_id)');
  await ensureIndex('invoice_items', 'idx_items_product', 'INDEX idx_items_product (product_id)');

  // ---- نسخه ۲: اقساط، هزینه‌ها، پیامک، تنظیمات قابل ویرایش ----
  // مقدار تنظیمات (متن پایین فاکتور، قالب پیامک) ممکن است از ۲۵۵ کاراکتر بیشتر باشد
  const [[vcol]] = await pool.query(
    "SELECT DATA_TYPE AS t FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'settings' AND COLUMN_NAME = 'v'");
  if (vcol && vcol.t === 'varchar') await pool.query('ALTER TABLE settings MODIFY v TEXT NOT NULL');

  // قیمت خرید هر قلم در لحظه فروش (برای محاسبه سود)؛ NULL یعنی نامعلوم
  await ensureColumn('invoice_items', 'unit_cost', 'DECIMAL(18,0) NULL');
  // توکن غیرقابل حدس لینک پرداخت عمومی هر فاکتور
  await ensureColumn('invoices', 'pay_token', 'VARCHAR(32) NULL');
  await ensureIndex('invoices', 'uniq_invoices_pay_token', 'UNIQUE INDEX uniq_invoices_pay_token (pay_token)');
  await ensureIndex('invoices', 'idx_invoices_payment', 'INDEX idx_invoices_payment (payment)');

  await pool.query(`CREATE TABLE IF NOT EXISTS payments (
    id VARCHAR(64) PRIMARY KEY,
    invoice_id VARCHAR(64) NOT NULL,
    amount DECIMAL(18,0) NOT NULL,
    method VARCHAR(32) NOT NULL DEFAULT 'نقدی',
    reference VARCHAR(100) NOT NULL DEFAULT '',
    note VARCHAR(500) NOT NULL DEFAULT '',
    status VARCHAR(16) NOT NULL DEFAULT 'confirmed',
    source VARCHAR(16) NOT NULL DEFAULT 'admin',
    paid_at DATETIME NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_payments_invoice (invoice_id, status),
    INDEX idx_payments_status (status),
    INDEX idx_payments_paid (paid_at),
    CONSTRAINT fk_payments_invoice FOREIGN KEY (invoice_id) REFERENCES invoices(id) ON DELETE CASCADE
  ) ${TABLE_OPTS}`);

  await pool.query(`CREATE TABLE IF NOT EXISTS expenses (
    id VARCHAR(64) PRIMARY KEY,
    title VARCHAR(200) NOT NULL,
    category VARCHAR(100) NOT NULL DEFAULT '',
    amount DECIMAL(18,0) NOT NULL,
    spent_at DATE NOT NULL,
    notes TEXT,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_expenses_spent (spent_at)
  ) ${TABLE_OPTS}`);

  await pool.query(`CREATE TABLE IF NOT EXISTS sms_log (
    id INT AUTO_INCREMENT PRIMARY KEY,
    invoice_id VARCHAR(64) NULL,
    phone VARCHAR(32) NOT NULL,
    kind VARCHAR(16) NOT NULL,
    message TEXT NOT NULL,
    status VARCHAR(16) NOT NULL,
    provider_ref VARCHAR(100) NOT NULL DEFAULT '',
    error VARCHAR(500) NOT NULL DEFAULT '',
    created_at DATETIME NOT NULL,
    INDEX idx_sms_invoice (invoice_id, kind, created_at)
  ) ${TABLE_OPTS}`);

  // چالش‌های ورود با کد یک‌بارمصرف؛ فقط هش کد ذخیره می‌شود. phone = موبایل ۱۰ رقمی (9xxxxxxxxx)
  await pool.query(`CREATE TABLE IF NOT EXISTS login_otps (
    id VARCHAR(64) PRIMARY KEY,
    phone VARCHAR(16) NOT NULL,
    code_hash CHAR(64) NOT NULL,
    delivery VARCHAR(8) NOT NULL,
    failed TINYINT UNSIGNED NOT NULL DEFAULT 0,
    expires_at DATETIME NOT NULL,
    consumed_at DATETIME NULL,
    ip VARCHAR(64) NOT NULL DEFAULT '',
    created_at DATETIME NOT NULL,
    INDEX idx_otp_phone (phone, created_at),
    INDEX idx_otp_created (created_at)
  ) ${TABLE_OPTS}`);

  await runOnce('unitCostBackfilled', async () => {
    // فاکتورهای قدیمی قیمت خرید ذخیره‌شده ندارند؛ با قیمت خرید فعلی کالا تخمین زده می‌شود.
    await pool.query(`UPDATE invoice_items ii JOIN products p ON p.id = ii.product_id
                      SET ii.unit_cost = p.purchase_price WHERE ii.unit_cost IS NULL`);
  });

  // یک‌بار: یکسان‌سازی شماره‌های قدیمی (ارقام فارسی/فاصله/خط تیره) تا جست‌وجوی دقیق شماره کار کند.
  // UPDATE IGNORE: اگر نسخه نرمال‌شده با مشتری دیگری تکراری شود، آن ردیف دست‌نخورده می‌ماند.
  await runOnce('phonesNormalized', async () => {
    const [list] = await pool.query('SELECT id, phone FROM customers');
    for (const c of list) {
      const p = normalizePhone(c.phone);
      if (p && p !== c.phone) await pool.query('UPDATE IGNORE customers SET phone = ? WHERE id = ?', [p, c.id]);
    }
  });
}

/** مایگریشن داده‌ای که فقط یک‌بار اجرا می‌شود (پرچم در جدول settings) */
async function runOnce(flag, fn) {
  const [[row]] = await pool.query('SELECT COUNT(*) AS n FROM settings WHERE k = ?', [flag]);
  if (Number(row.n)) return;
  await fn();
  await pool.query("INSERT IGNORE INTO settings (k, v) VALUES (?, '1')", [flag]);
}

/** فقط یک‌بار اجرا می‌شود؛ فراخوانی‌های هم‌زمان منتظر همان اجرا می‌مانند. */
function init() {
  if (!initPromise) initPromise = migrate().catch(err => { initPromise = null; throw err; });
  return initPromise;
}

module.exports = { init };
