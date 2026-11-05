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

  // یک‌بار: یکسان‌سازی شماره‌های قدیمی (ارقام فارسی/فاصله/خط تیره) تا جست‌وجوی دقیق شماره کار کند.
  // UPDATE IGNORE: اگر نسخه نرمال‌شده با مشتری دیگری تکراری شود، آن ردیف دست‌نخورده می‌ماند.
  const [[flag]] = await pool.query("SELECT COUNT(*) AS n FROM settings WHERE k = 'phonesNormalized'");
  if (!Number(flag.n)) {
    const [list] = await pool.query('SELECT id, phone FROM customers');
    for (const c of list) {
      const p = normalizePhone(c.phone);
      if (p && p !== c.phone) await pool.query('UPDATE IGNORE customers SET phone = ? WHERE id = ?', [p, c.id]);
    }
    await pool.query("INSERT IGNORE INTO settings (k, v) VALUES ('phonesNormalized', '1')");
  }
}

/** فقط یک‌بار اجرا می‌شود؛ فراخوانی‌های هم‌زمان منتظر همان اجرا می‌مانند. */
function init() {
  if (!initPromise) initPromise = migrate().catch(err => { initPromise = null; throw err; });
  return initPromise;
}

module.exports = { init };
