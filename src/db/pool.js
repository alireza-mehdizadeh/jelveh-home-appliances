'use strict';
const crypto = require('crypto');
const mysql = require('mysql2/promise');
const config = require('../config');

const pool = mysql.createPool({
  host: config.db.host,
  port: config.db.port,
  user: config.db.user,
  password: config.db.password,
  database: config.db.database,
  waitForConnections: true,
  connectionLimit: config.db.connectionLimit,
  charset: 'utf8mb4_unicode_ci',
  decimalNumbers: true, // DECIMAL -> Number
  timezone: 'local' // DATETIME به‌صورت زمان محلی (process.env.TZ) خوانده/نوشته می‌شود
});

/** شناسه تصادفی امن و غیرقابل حدس، مثل p_3kF9xQ... */
function uid(prefix) {
  return prefix + '_' + crypto.randomBytes(12).toString('base64url');
}

/** اجرای تابع داخل تراکنش؛ در صورت خطا rollback و اتصال همیشه آزاد می‌شود. */
async function withTransaction(fn) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (err) {
    try { await conn.rollback(); } catch { /* اتصال قطع شده؛ خطای اصلی مهم‌تر است */ }
    throw err;
  } finally {
    conn.release();
  }
}

module.exports = { pool, uid, withTransaction };
