'use strict';
const { pool, uid } = require('./pool');
const { searchVariants, likeEscape, normalizePhone } = require('../lib/normalize');

const map = r => r && {
  id: r.id,
  name: r.name,
  phone: r.phone,
  nationalId: r.national_id || '',
  address: r.address || '',
  notes: r.notes || '',
  createdAt: r.created_at,
  ...(r.invoice_count !== undefined ? { invoiceCount: Number(r.invoice_count) } : {})
};

async function list({ q = '', page = 1, pageSize = 25 } = {}) {
  const where = [];
  const params = [];
  const variants = searchVariants(q);
  if (variants.length) {
    const parts = [];
    for (const v of variants) {
      const like = `%${likeEscape(v)}%`;
      parts.push('c.name LIKE ?', 'c.phone LIKE ?', 'c.national_id LIKE ?');
      params.push(like, like, like);
    }
    where.push(`(${parts.join(' OR ')})`);
  }
  const sql = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const [[{ total }]] = await pool.query(`SELECT COUNT(*) AS total FROM customers c ${sql}`, params);
  const [rows] = await pool.query(
    `SELECT c.*, (SELECT COUNT(*) FROM invoices i WHERE i.customer_id = c.id) AS invoice_count
     FROM customers c ${sql} ORDER BY c.created_at DESC, c.id LIMIT ? OFFSET ?`,
    [...params, pageSize, (page - 1) * pageSize]);
  return { rows: rows.map(map), total: Number(total) };
}

/** لیست سبک برای انتخاب مشتری در صفحه فاکتور */
async function listBrief() {
  const [rows] = await pool.query('SELECT id, name, phone, national_id, address FROM customers ORDER BY name');
  return rows.map(r => ({ id: r.id, name: r.name, phone: r.phone, nationalId: r.national_id || '', address: r.address || '' }));
}

async function get(id) {
  const [rows] = await pool.query('SELECT * FROM customers WHERE id = ?', [id]);
  return map(rows[0]) || null;
}

/** فقط تطابق دقیق — هرگز مشتری دیگری با شماره مشابه برگردانده نمی‌شود. */
async function findByPhone(phone, conn = pool) {
  const p = normalizePhone(phone);
  if (!p) return null;
  const [rows] = await conn.query('SELECT * FROM customers WHERE phone = ?', [p]);
  return map(rows[0]) || null;
}

/** جست‌وجوی جزئی شماره برای پیشنهاد (نه انتخاب خودکار) */
async function searchByPhone(partial, limit = 8) {
  const p = normalizePhone(partial);
  if (p.length < 3) return [];
  const [rows] = await pool.query('SELECT * FROM customers WHERE phone LIKE ? ORDER BY name LIMIT ?', [`%${likeEscape(p)}%`, limit]);
  return rows.map(map);
}

async function phoneTaken(phone, exceptId = '') {
  const [rows] = await pool.query('SELECT id, name FROM customers WHERE phone = ? AND id <> ?', [normalizePhone(phone), exceptId]);
  return rows[0] || null;
}

async function create({ name, phone, nationalId, address, notes }, conn = pool) {
  const id = uid('c');
  await conn.query(
    'INSERT INTO customers (id, name, phone, national_id, address, notes, created_at) VALUES (?,?,?,?,?,?,?)',
    [id, name, normalizePhone(phone), nationalId || '', address || '', notes || '', new Date()]);
  return { id, name, phone: normalizePhone(phone), nationalId: nationalId || '', address: address || '', notes: notes || '' };
}

async function update(id, { name, phone, nationalId, address, notes }) {
  const [res] = await pool.query(
    'UPDATE customers SET name=?, phone=?, national_id=?, address=?, notes=? WHERE id=?',
    [name, normalizePhone(phone), nationalId || '', address || '', notes || '', id]);
  return res.affectedRows > 0;
}

async function remove(id) {
  const [res] = await pool.query('DELETE FROM customers WHERE id = ?', [id]);
  return res.affectedRows > 0;
}

module.exports = { list, listBrief, get, findByPhone, searchByPhone, phoneTaken, create, update, remove };
