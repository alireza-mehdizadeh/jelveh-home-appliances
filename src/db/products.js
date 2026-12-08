'use strict';
const { pool, uid } = require('./pool');
const { searchVariants, likeEscape } = require('../lib/normalize');

const map = r => r && {
  id: r.id,
  name: r.name,
  stock: Number(r.stock),
  supplier: r.supplier || '',
  purchasePrice: Number(r.purchase_price),
  salePrice: Number(r.sale_price),
  createdAt: r.created_at
};

function buildWhere({ q, stock, lowStockThreshold }) {
  const where = [];
  const params = [];
  const variants = searchVariants(q);
  if (variants.length) {
    const parts = [];
    for (const v of variants) {
      const like = `%${likeEscape(v)}%`;
      parts.push('name LIKE ?', 'supplier LIKE ?');
      params.push(like, like);
    }
    where.push(`(${parts.join(' OR ')})`);
  }
  if (stock === 'out') where.push('stock <= 0');
  else if (stock === 'low') { where.push('stock <= ?'); params.push(lowStockThreshold); }
  return { sql: where.length ? 'WHERE ' + where.join(' AND ') : '', params };
}

async function list({ q = '', stock = '', lowStockThreshold = 5, page = 1, pageSize = 25 } = {}) {
  const { sql, params } = buildWhere({ q, stock, lowStockThreshold });
  const [[{ total }]] = await pool.query(`SELECT COUNT(*) AS total FROM products ${sql}`, params);
  const [rows] = await pool.query(
    `SELECT * FROM products ${sql} ORDER BY created_at DESC, id LIMIT ? OFFSET ?`,
    [...params, pageSize, (page - 1) * pageSize]);
  return { rows: rows.map(map), total: Number(total) };
}

async function get(id) {
  const [rows] = await pool.query('SELECT * FROM products WHERE id = ?', [id]);
  return map(rows[0]) || null;
}

async function create({ name, stock, supplier, purchasePrice, salePrice }) {
  const id = uid('p');
  await pool.query(
    'INSERT INTO products (id, name, stock, supplier, purchase_price, sale_price, created_at) VALUES (?,?,?,?,?,?,?)',
    [id, name, stock, supplier, purchasePrice, salePrice, new Date()]);
  return get(id);
}

async function update(id, { name, stock, supplier, purchasePrice, salePrice }) {
  const [res] = await pool.query(
    'UPDATE products SET name=?, stock=?, supplier=?, purchase_price=?, sale_price=? WHERE id=?',
    [name, stock, supplier, purchasePrice, salePrice, id]);
  return res.affectedRows > 0;
}

async function remove(id) {
  const [res] = await pool.query('DELETE FROM products WHERE id = ?', [id]);
  return res.affectedRows > 0;
}

/** لیست سبک برای صفحه صدور فاکتور */
async function listBrief() {
  const [rows] = await pool.query('SELECT id, name, stock, sale_price FROM products ORDER BY name');
  return rows.map(r => ({ id: r.id, name: r.name, stock: Number(r.stock), salePrice: Number(r.sale_price) }));
}

async function lowStock(threshold, limit = 10) {
  const [rows] = await pool.query('SELECT * FROM products WHERE stock <= ? ORDER BY stock ASC, name LIMIT ?', [threshold, limit]);
  return rows.map(map);
}

async function stockOverview(limit = 8) {
  const [rows] = await pool.query('SELECT name, stock FROM products ORDER BY stock DESC, name LIMIT ?', [limit]);
  return rows.map(r => ({ name: r.name, stock: Number(r.stock) }));
}

module.exports = { list, get, create, update, remove, listBrief, lowStock, stockOverview };
