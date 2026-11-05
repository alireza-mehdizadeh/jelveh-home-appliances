'use strict';
const { pool, uid } = require('./pool');

const map = r => r && {
  id: r.id,
  title: r.title,
  category: r.category || '',
  amount: Number(r.amount),
  spentAt: r.spent_at,
  notes: r.notes || '',
  createdAt: r.created_at
};

/** هزینه‌های بازه [start, end) */
async function list({ start, end }) {
  const [rows] = await pool.query(
    'SELECT * FROM expenses WHERE spent_at >= ? AND spent_at < ? ORDER BY spent_at DESC, created_at DESC', [start, end]);
  const items = rows.map(map);
  const byCategory = new Map();
  for (const e of items) {
    const k = e.category || 'بدون دسته';
    byCategory.set(k, (byCategory.get(k) || 0) + e.amount);
  }
  return {
    rows: items,
    total: items.reduce((s, e) => s + e.amount, 0),
    byCategory: [...byCategory.entries()].map(([name, amount]) => ({ name, amount })).sort((a, b) => b.amount - a.amount)
  };
}

async function categories() {
  const [rows] = await pool.query("SELECT DISTINCT category FROM expenses WHERE category <> '' ORDER BY category LIMIT 50");
  return rows.map(r => r.category);
}

async function get(id) {
  const [rows] = await pool.query('SELECT * FROM expenses WHERE id = ?', [id]);
  return map(rows[0]) || null;
}

async function create({ title, category, amount, spentAt, notes }) {
  const id = uid('exp');
  await pool.query(
    'INSERT INTO expenses (id, title, category, amount, spent_at, notes, created_at) VALUES (?,?,?,?,?,?,?)',
    [id, title, category, amount, spentAt, notes, new Date()]);
  return get(id);
}

async function update(id, { title, category, amount, spentAt, notes }) {
  const [res] = await pool.query(
    'UPDATE expenses SET title=?, category=?, amount=?, spent_at=?, notes=? WHERE id=?',
    [title, category, amount, spentAt, notes, id]);
  return res.affectedRows > 0;
}

async function remove(id) {
  const [res] = await pool.query('DELETE FROM expenses WHERE id = ?', [id]);
  return res.affectedRows > 0;
}

module.exports = { list, categories, get, create, update, remove };
