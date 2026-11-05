'use strict';
// کوئری‌های داشبورد و گزارش سود و زیان. بازه‌ها در جاوااسکریپت (TZ برنامه) محاسبه و به‌صورت پارامتر ارسال می‌شوند؛
// تجمیع ماهانه شمسی هم در جاوااسکریپت انجام می‌شود (MySQL تقویم شمسی ندارد).
const { pool } = require('./pool');
const { startOfDay } = require('../lib/format');
const { buckets, bucketKey } = require('../lib/period');

async function globalStats() {
  const today = startOfDay(0);
  const [[p]] = await pool.query(
    'SELECT COUNT(*) c, COALESCE(SUM(stock),0) s, COALESCE(SUM(GREATEST(stock,0) * sale_price),0) v FROM products');
  const [[c]] = await pool.query('SELECT COUNT(*) c FROM customers');
  const [[t]] = await pool.query(
    'SELECT COALESCE(SUM(total),0) s, COUNT(*) c FROM invoices WHERE created_at >= ?', [today]);
  return {
    products: Number(p.c), totalStock: Number(p.s), stockValue: Number(p.v),
    customers: Number(c.c), todaySales: Number(t.s), todayCount: Number(t.c)
  };
}

/**
 * سری زمانی فروش/بهای تمام‌شده/هزینه برای یک بازه (period از lib/period)
 * @returns {{series: object[], totals: object}}
 */
async function periodSeries(period) {
  const { start, end } = period;
  const [sales] = await pool.query(
    `SELECT DATE_FORMAT(created_at, '%Y-%m-%d') AS d, SUM(total) AS total, COUNT(*) AS cnt, SUM(discount) AS disc
     FROM invoices WHERE created_at >= ? AND created_at < ? GROUP BY d`, [start, end]);
  const [items] = await pool.query(
    `SELECT DATE_FORMAT(i.created_at, '%Y-%m-%d') AS d,
            SUM(ii.qty * COALESCE(ii.unit_cost, 0)) AS cogs,
            SUM(ii.qty * ii.fee) AS fees,
            SUM(CASE WHEN ii.unit_cost IS NULL THEN 1 ELSE 0 END) AS unknown_cost
     FROM invoice_items ii JOIN invoices i ON i.id = ii.invoice_id
     WHERE i.created_at >= ? AND i.created_at < ? GROUP BY d`, [start, end]);
  const [exp] = await pool.query(
    `SELECT DATE_FORMAT(spent_at, '%Y-%m-%d') AS d, SUM(amount) AS amount
     FROM expenses WHERE spent_at >= ? AND spent_at < ? GROUP BY d`, [start, end]);

  const list = buckets(period).map(b => ({ ...b, sales: 0, count: 0, discount: 0, cogs: 0, fees: 0, expenses: 0 }));
  const byKey = new Map(list.map(b => [b.key, b]));
  const add = (dayKey, fields) => {
    const b = byKey.get(bucketKey(period, dayKey));
    if (b) for (const [k, v] of Object.entries(fields)) b[k] += Number(v) || 0;
  };
  for (const r of sales) add(r.d, { sales: r.total, count: r.cnt, discount: r.disc });
  for (const r of items) add(r.d, { cogs: r.cogs, fees: r.fees });
  for (const r of exp) add(r.d, { expenses: r.amount });

  let unknownCost = 0;
  for (const r of items) unknownCost += Number(r.unknown_cost) || 0;

  for (const b of list) {
    b.grossProfit = b.sales - b.cogs;
    b.netProfit = b.grossProfit - b.expenses;
  }
  const sum = k => list.reduce((s, b) => s + b[k], 0);
  const totals = {
    sales: sum('sales'), count: sum('count'), discount: sum('discount'), cogs: sum('cogs'),
    fees: sum('fees'), expenses: sum('expenses'), unknownCost
  };
  totals.grossProfit = totals.sales - totals.cogs;
  totals.netProfit = totals.grossProfit - totals.expenses;
  return { series: list, totals };
}

/** جمع فروش/تعداد/بهای تمام‌شده/هزینه یک بازه دلخواه (بدون سری زمانی؛ برای مقایسه با بازه قبل) */
async function rangeTotals({ start, end }) {
  const [[s]] = await pool.query(
    'SELECT COALESCE(SUM(total), 0) AS sales, COUNT(*) AS cnt FROM invoices WHERE created_at >= ? AND created_at < ?', [start, end]);
  const [[c]] = await pool.query(
    `SELECT COALESCE(SUM(ii.qty * COALESCE(ii.unit_cost, 0)), 0) AS cogs
     FROM invoice_items ii JOIN invoices i ON i.id = ii.invoice_id WHERE i.created_at >= ? AND i.created_at < ?`, [start, end]);
  const [[e]] = await pool.query(
    'SELECT COALESCE(SUM(amount), 0) AS amount FROM expenses WHERE spent_at >= ? AND spent_at < ?', [start, end]);
  const sales = Number(s.sales);
  const cogs = Number(c.cogs);
  const expenses = Number(e.amount);
  return { sales, count: Number(s.cnt), cogs, expenses, grossProfit: sales - cogs, netProfit: sales - cogs - expenses };
}

/** پرفروش‌ترین کالاها بر اساس تعداد در بازه */
async function topProducts(period, limit = 6) {
  const [rows] = await pool.query(
    `SELECT MAX(ii.product_name) AS name, SUM(ii.qty) AS qty, SUM(ii.line_total) AS revenue
     FROM invoice_items ii JOIN invoices i ON i.id = ii.invoice_id
     WHERE i.created_at >= ? AND i.created_at < ?
     GROUP BY COALESCE(ii.product_id, ii.product_name)
     ORDER BY qty DESC, revenue DESC LIMIT ?`, [period.start, period.end, limit]);
  return rows.map(r => ({ name: r.name, qty: Number(r.qty), revenue: Number(r.revenue) }));
}

/** قدیمی‌ترین تاریخ ثبت‌شده (فاکتور یا هزینه) برای فهرست سال‌ها */
async function oldestDate() {
  const [[r]] = await pool.query(
    'SELECT LEAST(COALESCE((SELECT MIN(created_at) FROM invoices), NOW()), COALESCE((SELECT MIN(spent_at) FROM expenses), NOW())) AS d');
  return r.d ? new Date(r.d) : null;
}

module.exports = { rangeTotals, globalStats, periodSeries, topProducts, oldestDate };
