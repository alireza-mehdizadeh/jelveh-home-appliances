'use strict';
// کوئری‌های داشبورد. بازه‌های زمانی در جاوااسکریپت (TZ برنامه) محاسبه و به‌صورت پارامتر ارسال می‌شوند.
const { pool } = require('./pool');
const { dateKey, startOfDay, faShortDay } = require('../lib/format');

async function stats() {
  const today = startOfDay(0);
  const monthAgo = startOfDay(29);
  const [[p]] = await pool.query(
    'SELECT COUNT(*) c, COALESCE(SUM(stock),0) s, COALESCE(SUM(GREATEST(stock,0) * sale_price),0) v FROM products');
  const [[c]] = await pool.query('SELECT COUNT(*) c FROM customers');
  const [[i]] = await pool.query(
    `SELECT COUNT(*) c, COALESCE(SUM(total),0) s, COALESCE(SUM(discount),0) d,
            COALESCE(SUM(CASE WHEN created_at >= ? THEN total END),0) today_sum,
            COALESCE(SUM(CASE WHEN created_at >= ? THEN 1 END),0) today_count,
            COALESCE(SUM(CASE WHEN created_at >= ? THEN total END),0) month_sum
     FROM invoices`, [today, today, monthAgo]);
  return {
    products: Number(p.c), totalStock: Number(p.s), stockValue: Number(p.v),
    customers: Number(c.c),
    invoices: Number(i.c), totalSales: Number(i.s), totalDiscount: Number(i.d),
    todaySales: Number(i.today_sum), todayCount: Number(i.today_count), monthSales: Number(i.month_sum)
  };
}

/** فروش و تعداد فاکتور روزانه در N روز اخیر (شامل امروز) */
async function salesDaily(days = 30) {
  const from = startOfDay(days - 1);
  const [rows] = await pool.query(
    `SELECT DATE_FORMAT(created_at, '%Y-%m-%d') AS d, COALESCE(SUM(total),0) AS total, COUNT(*) AS cnt
     FROM invoices WHERE created_at >= ? GROUP BY d`, [from]);
  const byDay = new Map(rows.map(r => [r.d, { total: Number(r.total), count: Number(r.cnt) }]));
  const out = [];
  for (let i = days - 1; i >= 0; i--) {
    const day = startOfDay(i);
    const v = byDay.get(dateKey(day)) || { total: 0, count: 0 };
    out.push({ key: dateKey(day), label: faShortDay(day), total: v.total, count: v.count });
  }
  return out;
}

/** پرفروش‌ترین کالاها بر اساس تعداد در N روز اخیر */
async function topProducts(limit = 6, days = 30) {
  const [rows] = await pool.query(
    `SELECT MAX(ii.product_name) AS name, SUM(ii.qty) AS qty, SUM(ii.line_total) AS revenue
     FROM invoice_items ii JOIN invoices i ON i.id = ii.invoice_id
     WHERE i.created_at >= ?
     GROUP BY COALESCE(ii.product_id, ii.product_name)
     ORDER BY qty DESC, revenue DESC LIMIT ?`, [startOfDay(days - 1), limit]);
  return rows.map(r => ({ name: r.name, qty: Number(r.qty), revenue: Number(r.revenue) }));
}

module.exports = { stats, salesDaily, topProducts };
