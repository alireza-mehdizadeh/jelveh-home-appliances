'use strict';
const crypto = require('crypto');
const { pool, uid, withTransaction } = require('./pool');
const customers = require('./customers');
const { computeTotals } = require('../lib/invoice-calc');
const { searchVariants, likeEscape, toEnDigits } = require('../lib/normalize');
const { faNum } = require('../lib/format');
const { UserError } = require('../lib/http-error');

function mapItem(it) {
  return {
    productId: it.product_id,
    productName: it.product_name,
    qty: Number(it.qty),
    unitPrice: Number(it.unit_price),
    fee: Number(it.fee || 0), // کارمزد هر واحد (فقط فروش غیرنقدی)
    lineTotal: Number(it.line_total),
    unitCost: it.unit_cost === null || it.unit_cost === undefined ? null : Number(it.unit_cost)
  };
}

function mapInvoice(r, items = []) {
  if (!r) return null;
  const lines = items.map(mapItem);
  const subtotal = lines.reduce((s, l) => s + l.qty * l.unitPrice, 0);
  const feeTotal = lines.reduce((s, l) => s + l.qty * l.fee, 0);
  return {
    id: r.id,
    number: Number(r.number),
    customerId: r.customer_id,
    customer: {
      id: r.customer_id,
      name: r.customer_name,
      phone: r.customer_phone,
      nationalId: r.customer_national_id || '',
      address: r.customer_address || '',
      notes: r.customer_notes || ''
    },
    items: lines,
    itemCount: r.item_count !== undefined ? Number(r.item_count) : lines.length,
    subtotal,
    feeTotal,
    discount: Number(r.discount || 0),
    total: Number(r.total),
    payment: r.payment || 'نقدی',
    notes: r.notes || '',
    payToken: r.pay_token || null,
    paid: r.paid !== undefined ? Number(r.paid) : null,
    createdAt: r.created_at
  };
}

/** لیست فاکتورها با تعداد اقلام — یک کوئری (بدون N+1) */
async function list({ q = '', page = 1, pageSize = 25 } = {}) {
  const where = [];
  const params = [];
  const variants = searchVariants(q);
  if (variants.length) {
    const parts = [];
    const asNumber = toEnDigits(q).replace(/[#\s]/g, '');
    if (/^\d{1,9}$/.test(asNumber)) { parts.push('i.number = ?'); params.push(Number(asNumber)); }
    for (const v of variants) {
      const like = `%${likeEscape(v)}%`;
      parts.push('i.customer_name LIKE ?', 'i.customer_phone LIKE ?');
      params.push(like, like);
    }
    where.push(`(${parts.join(' OR ')})`);
  }
  const sql = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const [[{ total }]] = await pool.query(`SELECT COUNT(*) AS total FROM invoices i ${sql}`, params);
  const [rows] = await pool.query(
    `SELECT i.*, (SELECT COUNT(*) FROM invoice_items ii WHERE ii.invoice_id = i.id) AS item_count,
            (SELECT COALESCE(SUM(amount), 0) FROM payments p WHERE p.invoice_id = i.id AND p.status = 'confirmed') AS paid
     FROM invoices i ${sql} ORDER BY i.created_at DESC, i.number DESC LIMIT ? OFFSET ?`,
    [...params, pageSize, (page - 1) * pageSize]);
  return { rows: rows.map(r => mapInvoice(r)), total: Number(total) };
}

async function recent(limit = 8) {
  const { rows } = await list({ page: 1, pageSize: limit });
  return rows;
}

async function get(id) {
  const [rows] = await pool.query('SELECT * FROM invoices WHERE id = ?', [id]);
  if (!rows[0]) return null;
  const [items] = await pool.query('SELECT * FROM invoice_items WHERE invoice_id = ? ORDER BY id', [id]);
  return mapInvoice(rows[0], items);
}

async function findByRequestId(requestId) {
  if (!requestId) return null;
  const [rows] = await pool.query('SELECT id, number FROM invoices WHERE request_id = ?', [requestId]);
  return rows[0] || null;
}

/**
 * ثبت فاکتور + (در صورت نیاز) ثبت مشتری جدید + کسر موجودی — همه در یک تراکنش اتمیک.
 * @param {object} p
 * @param {{id:string}|{create:object}} p.customer مشتری موجود یا مشخصات مشتری جدید
 * @param {{productId:string, qty:number, fee:number}[]} p.lines اقلام ادغام‌شده (بدون تکرار)
 */
async function create({ customer, lines, discount = 0, payment = 'نقدی', notes = '', requestId = null, prepayment = null }) {
  if (!lines.length) throw new UserError('حداقل یک کالا به فاکتور اضافه کنید.');

  try {
    return await withTransaction(async conn => {
      // ۱) مشتری
      let cust;
      if (customer.create) {
        const existing = await customers.findByPhone(customer.create.phone, conn);
        if (existing) {
          throw new UserError(`شماره ${customer.create.phone} قبلاً برای مشتری «${existing.name}» ثبت شده است؛ او را از لیست مشتریان انتخاب کنید.`, { field: 'newCustomer.phone' });
        }
        cust = await customers.create(customer.create, conn);
      } else {
        const [rows] = await conn.query('SELECT * FROM customers WHERE id = ?', [customer.id]);
        if (!rows[0]) throw new UserError('مشتری انتخاب‌شده یافت نشد؛ ممکن است حذف شده باشد.', { field: 'customerId' });
        const r = rows[0];
        cust = { id: r.id, name: r.name, phone: r.phone, nationalId: r.national_id || '', address: r.address || '', notes: r.notes || '' };
      }

      // ۲) قفل کالاها به ترتیب ثابت (جلوگیری از deadlock بین تراکنش‌های هم‌زمان)
      const sorted = [...lines].sort((a, b) => (a.productId < b.productId ? -1 : 1));
      const priced = [];
      for (const l of sorted) {
        const [rows] = await conn.query('SELECT id, name, stock, sale_price, purchase_price FROM products WHERE id = ? FOR UPDATE', [l.productId]);
        const p = rows[0];
        if (!p) throw new UserError('یکی از کالاهای فاکتور دیگر وجود ندارد؛ صفحه را تازه کنید.');
        if (l.qty > Number(p.stock)) {
          throw new UserError(`موجودی «${p.name}» کافی نیست (موجودی فعلی: ${faNum(p.stock)} عدد، درخواستی: ${faNum(l.qty)}).`);
        }
        priced.push({ productId: p.id, productName: p.name, qty: l.qty, unitPrice: Number(p.sale_price), unitCost: Number(p.purchase_price), fee: l.fee });
      }
      // ترتیب اقلام همان ترتیب انتخاب کاربر بماند
      const order = new Map(lines.map((l, i) => [l.productId, i]));
      priced.sort((a, b) => order.get(a.productId) - order.get(b.productId));

      const totals = computeTotals(priced, discount);
      if (!totals.safe) throw new UserError('مبلغ فاکتور بیش از حد مجاز است.');
      if (prepayment && prepayment.amount > totals.total) {
        throw new UserError(`پیش‌پرداخت (${faNum(prepayment.amount)}) از جمع فاکتور (${faNum(totals.total)} تومان) بیشتر است.`, { field: 'prepayment' });
      }

      for (const l of priced) {
        const [res] = await conn.query('UPDATE products SET stock = stock - ? WHERE id = ? AND stock >= ?', [l.qty, l.productId, l.qty]);
        if (res.affectedRows !== 1) throw new UserError(`موجودی «${l.productName}» کافی نیست.`);
      }

      // ۳) شماره فاکتور ترتیبی
      const [[counter]] = await conn.query("SELECT v FROM settings WHERE k = 'invoiceNo' FOR UPDATE");
      const number = Number(counter.v) + 1;
      await conn.query("UPDATE settings SET v = ? WHERE k = 'invoiceNo'", [String(number)]);

      // ۴) درج فاکتور (اطلاعات مشتری به‌صورت snapshot نگه داشته می‌شود)
      const id = uid('inv');
      await conn.query(
        `INSERT INTO invoices (id, number, customer_id, customer_name, customer_phone, customer_national_id, customer_address,
           customer_notes, discount, total, payment, notes, request_id, created_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [id, number, cust.id, cust.name, cust.phone, cust.nationalId, cust.address, cust.notes,
          totals.discount, totals.total, payment, notes, requestId, new Date()]);
      for (const l of totals.lines) {
        await conn.query(
          'INSERT INTO invoice_items (invoice_id, product_id, product_name, qty, unit_price, unit_cost, fee, line_total) VALUES (?,?,?,?,?,?,?,?)',
          [id, l.productId, l.productName, l.qty, l.unitPrice, l.unitCost, l.fee, l.lineTotal]);
      }
      // پیش‌پرداخت فروش غیرنقدی به‌عنوان اولین پرداخت تأییدشده
      if (payment === 'غیرنقدی' && prepayment && prepayment.amount > 0) {
        await conn.query(
          `INSERT INTO payments (id, invoice_id, amount, method, reference, note, status, source, paid_at, created_at)
           VALUES (?,?,?,?,?,?,?,?,?,?)`,
          [uid('pay'), id, prepayment.amount, prepayment.method, '', 'پیش‌پرداخت هنگام صدور فاکتور', 'confirmed', 'invoice', new Date(), new Date()]);
      }
      return { id, number, duplicate: false };
    });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      if (/request/.test(err.sqlMessage || '')) {
        const existing = await findByRequestId(requestId);
        if (existing) return { id: existing.id, number: Number(existing.number), duplicate: true };
      }
      if (/phone/.test(err.sqlMessage || '')) {
        throw new UserError('این شماره تماس هم‌زمان برای مشتری دیگری ثبت شد؛ مشتری را از لیست انتخاب کنید.', { field: 'newCustomer.phone' });
      }
    }
    throw err;
  }
}

/** حذف فاکتور و برگرداندن موجودی — با قفل ردیف فاکتور تا حذف هم‌زمان، موجودی را دوبار برنگرداند. */
async function remove(id) {
  return withTransaction(async conn => {
    const [rows] = await conn.query('SELECT id, number FROM invoices WHERE id = ? FOR UPDATE', [id]);
    if (!rows[0]) return null;
    const [items] = await conn.query('SELECT product_id, qty FROM invoice_items WHERE invoice_id = ?', [id]);
    for (const it of items) {
      if (it.product_id) await conn.query('UPDATE products SET stock = stock + ? WHERE id = ?', [it.qty, it.product_id]);
    }
    await conn.query('DELETE FROM invoices WHERE id = ?', [id]);
    return { number: Number(rows[0].number) };
  });
}

/** توکن لینک پرداخت فاکتور (در صورت نبود ساخته می‌شود؛ regenerate لینک قبلی را باطل می‌کند) */
async function ensurePayToken(id, { regenerate = false } = {}) {
  const [[row]] = await pool.query('SELECT pay_token FROM invoices WHERE id = ?', [id]);
  if (!row) return null;
  if (row.pay_token && !regenerate) return row.pay_token;
  const token = crypto.randomBytes(9).toString('base64url'); // ۱۲ کاراکتر — کوتاه برای پیامک
  await pool.query('UPDATE invoices SET pay_token = ? WHERE id = ?', [token, id]);
  return token;
}

async function findByPayToken(token) {
  if (!/^[A-Za-z0-9_-]{8,32}$/.test(String(token || ''))) return null;
  const [[row]] = await pool.query('SELECT id FROM invoices WHERE pay_token = ?', [token]);
  return row ? row.id : null;
}

module.exports = { list, recent, get, create, remove, mapInvoice, ensurePayToken, findByPayToken };
