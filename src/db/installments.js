'use strict';
// فهرست حساب‌های اقساطی (فاکتورهای غیرنقدی) با پرداختی، مانده و آخرین یادآوری
const { pool } = require('./pool');
const { searchVariants, likeEscape, toEnDigits } = require('../lib/normalize');

const BASE = `
  FROM invoices i
  LEFT JOIN (
    SELECT invoice_id,
           SUM(CASE WHEN status = 'confirmed' THEN amount ELSE 0 END) AS paid,
           SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending_count,
           MAX(CASE WHEN status = 'confirmed' THEN paid_at END) AS last_paid_at
    FROM payments GROUP BY invoice_id
  ) p ON p.invoice_id = i.id
  WHERE i.payment = 'غیرنقدی'`;

const STATUS_SQL = {
  open: 'AND i.total > COALESCE(p.paid, 0)',
  pending: 'AND COALESCE(p.pending_count, 0) > 0',
  settled: 'AND i.total <= COALESCE(p.paid, 0)',
  all: ''
};

function searchSql(q) {
  const variants = searchVariants(q);
  if (!variants.length) return { sql: '', params: [] };
  const parts = [];
  const params = [];
  const asNumber = toEnDigits(q).replace(/[#\s]/g, '');
  if (/^\d{1,9}$/.test(asNumber)) { parts.push('i.number = ?'); params.push(Number(asNumber)); }
  for (const v of variants) {
    const like = `%${likeEscape(v)}%`;
    parts.push('i.customer_name LIKE ?', 'i.customer_phone LIKE ?');
    params.push(like, like);
  }
  return { sql: `AND (${parts.join(' OR ')})`, params };
}

async function list({ status = 'open', q = '', page = 1, pageSize = 25 } = {}) {
  const st = STATUS_SQL[status] ?? STATUS_SQL.open;
  const s = searchSql(q);
  const [[{ total }]] = await pool.query(`SELECT COUNT(*) AS total ${BASE} ${st} ${s.sql}`, s.params);
  const [rows] = await pool.query(
    `SELECT i.id, i.number, i.customer_id, i.customer_name, i.customer_phone, i.total, i.created_at,
            COALESCE(p.paid, 0) AS paid, COALESCE(p.pending_count, 0) AS pending_count, p.last_paid_at,
            (SELECT MAX(created_at) FROM sms_log s WHERE s.invoice_id = i.id AND s.kind = 'reminder' AND s.status <> 'failed') AS last_reminded_at
     ${BASE} ${st} ${s.sql}
     ORDER BY COALESCE(p.pending_count, 0) DESC, i.created_at ASC
     LIMIT ? OFFSET ?`,
    [...s.params, pageSize, (page - 1) * pageSize]);
  return {
    total: Number(total),
    rows: rows.map(r => ({
      id: r.id,
      number: Number(r.number),
      customerId: r.customer_id,
      customerName: r.customer_name,
      customerPhone: r.customer_phone,
      total: Number(r.total),
      paid: Number(r.paid),
      remaining: Math.max(0, Number(r.total) - Number(r.paid)),
      pendingCount: Number(r.pending_count),
      lastPaidAt: r.last_paid_at,
      lastRemindedAt: r.last_reminded_at,
      createdAt: r.created_at
    }))
  };
}

/** خلاصه مطالبات: مجموع مانده، تعداد حساب باز، تعداد ادعای در انتظار */
async function summary() {
  const [[r]] = await pool.query(
    `SELECT COUNT(CASE WHEN i.total > COALESCE(p.paid, 0) THEN 1 END) AS open_count,
            COALESCE(SUM(GREATEST(i.total - COALESCE(p.paid, 0), 0)), 0) AS outstanding,
            COALESCE(SUM(p.pending_count), 0) AS pending_count,
            COALESCE(SUM(i.total), 0) AS credit_total,
            COALESCE(SUM(LEAST(COALESCE(p.paid, 0), i.total)), 0) AS collected
     ${BASE}`);
  const creditTotal = Number(r.credit_total);
  const collected = Number(r.collected);
  return {
    openCount: Number(r.open_count), outstanding: Number(r.outstanding), pendingCount: Number(r.pending_count),
    creditTotal, collected,
    // نرخ وصول: سهم پرداخت‌های تأییدشده از کل فروش اقساطی (null وقتی فروش اقساطی نیست)
    collectionRate: creditTotal > 0 ? (collected / creditTotal) * 100 : null
  };
}

module.exports = { list, summary };
