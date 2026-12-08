'use strict';
// پرداخت‌های فاکتورهای غیرنقدی (اقساط بدون سررسید). مانده = جمع فاکتور − پرداخت‌های تأییدشده.
const { pool, uid, withTransaction } = require('./pool');
const { UserError } = require('../lib/http-error');

const map = r => r && {
  id: r.id,
  invoiceId: r.invoice_id,
  amount: Number(r.amount),
  method: r.method,
  reference: r.reference,
  note: r.note,
  status: r.status,
  source: r.source,
  paidAt: r.paid_at,
  createdAt: r.created_at
};

async function listForInvoice(invoiceId) {
  const [rows] = await pool.query(
    'SELECT * FROM payments WHERE invoice_id = ? ORDER BY paid_at DESC, created_at DESC', [invoiceId]);
  return rows.map(map);
}

/** مانده یک فاکتور (با قفل اختیاری روی ردیف فاکتور داخل تراکنش) */
async function balance(invoiceId, conn = pool, { lock = false } = {}) {
  const [[inv]] = await conn.query(
    `SELECT id, number, total, payment, customer_name, customer_phone, pay_token FROM invoices WHERE id = ?${lock ? ' FOR UPDATE' : ''}`, [invoiceId]);
  if (!inv) return null;
  const [[p]] = await conn.query(
    `SELECT COALESCE(SUM(CASE WHEN status = 'confirmed' THEN amount END), 0) AS paid,
            COALESCE(SUM(CASE WHEN status = 'pending' THEN amount END), 0) AS pending_amount,
            COUNT(CASE WHEN status = 'pending' THEN 1 END) AS pending_count
     FROM payments WHERE invoice_id = ?`, [invoiceId]);
  const total = Number(inv.total);
  const credit = inv.payment === 'غیرنقدی';
  const paid = credit ? Number(p.paid) : total;
  return {
    invoiceId: inv.id,
    number: Number(inv.number),
    customerName: inv.customer_name,
    customerPhone: inv.customer_phone,
    payToken: inv.pay_token,
    credit,
    total,
    paid,
    remaining: Math.max(0, total - paid),
    pendingAmount: Number(p.pending_amount),
    pendingCount: Number(p.pending_count)
  };
}

/**
 * ثبت پرداخت. برای وضعیت confirmed، مانده در همان تراکنش (با قفل فاکتور) کنترل می‌شود تا بیش‌پرداخت رخ ندهد.
 */
async function create(invoiceId, { amount, method, reference = '', note = '', paidAt = new Date(), status = 'confirmed', source = 'admin' }, conn) {
  const run = async c => {
    const bal = await balance(invoiceId, c, { lock: true });
    if (!bal) throw new UserError('فاکتور یافت نشد.', { status: 404 });
    if (!bal.credit) throw new UserError('ثبت قسط فقط برای فاکتورهای غیرنقدی امکان‌پذیر است.');
    if (amount > bal.remaining) throw new UserError('مبلغ پرداخت از مانده حساب بیشتر است.', { field: 'amount' });
    const id = uid('pay');
    await c.query(
      `INSERT INTO payments (id, invoice_id, amount, method, reference, note, status, source, paid_at, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
      [id, invoiceId, amount, method, reference, note, status, source, paidAt, new Date()]);
    return { id, balanceBefore: bal };
  };
  return conn ? run(conn) : withTransaction(run);
}

async function get(id) {
  const [rows] = await pool.query('SELECT * FROM payments WHERE id = ?', [id]);
  return map(rows[0]) || null;
}

/** تأیید یا رد ادعای پرداخت مشتری (فقط وضعیت pending) */
async function review(invoiceId, paymentId, decision) {
  return withTransaction(async conn => {
    const bal = await balance(invoiceId, conn, { lock: true });
    if (!bal) throw new UserError('فاکتور یافت نشد.', { status: 404 });
    const [[row]] = await conn.query('SELECT * FROM payments WHERE id = ? AND invoice_id = ? FOR UPDATE', [paymentId, invoiceId]);
    if (!row || row.status !== 'pending') throw new UserError('این پرداخت در انتظار بررسی نیست.');
    if (decision === 'confirm' && Number(row.amount) > bal.remaining) {
      throw new UserError(`مبلغ این واریز (${Number(row.amount).toLocaleString('fa-IR')}) از مانده حساب بیشتر است؛ آن را رد کنید و پرداخت درست را دستی ثبت کنید.`);
    }
    await conn.query('UPDATE payments SET status = ? WHERE id = ?', [decision === 'confirm' ? 'confirmed' : 'rejected', paymentId]);
    return { payment: map(row), balanceBefore: bal };
  });
}

async function remove(invoiceId, paymentId) {
  const [res] = await pool.query('DELETE FROM payments WHERE id = ? AND invoice_id = ?', [paymentId, invoiceId]);
  return res.affectedRows > 0;
}

async function pendingCount() {
  const [[r]] = await pool.query("SELECT COUNT(*) AS n FROM payments WHERE status = 'pending'");
  return Number(r.n);
}

module.exports = { listForInvoice, balance, create, get, review, remove, pendingCount };
