'use strict';
const crypto = require('crypto');
const express = require('express');
const config = require('../config');
const db = require('../db');
const { str, cleanText, cleanMultiline, parseAmount } = require('../lib/normalize');
const { validateCustomer, parseInvoiceItems, PAYMENT_METHODS, LIMITS } = require('../lib/validate');
const { pageParam, paginate } = require('../lib/paginate');
const { UserError } = require('../lib/http-error');
const { faNum } = require('../lib/format');

const router = express.Router();
const newRequestId = () => crypto.randomBytes(16).toString('base64url');
const REQUEST_ID_RE = /^[A-Za-z0-9_-]{16,64}$/;

/** ورودی خام فرم برای بازسازی صفحه پس از خطا (هیچ داده‌ای از دست نمی‌رود) */
function draftFromBody(body) {
  const nc = body.newCustomer && typeof body.newCustomer === 'object' ? body.newCustomer : {};
  const { lines } = parseInvoiceItems(body.items);
  return {
    customerMode: body.customerMode === 'new' ? 'new' : 'existing',
    customerId: str(body.customerId),
    newCustomer: {
      name: str(nc.name), phone: str(nc.phone), nationalId: str(nc.nationalId),
      address: str(nc.address), notes: str(nc.notes)
    },
    items: lines,
    discount: str(body.discount),
    discountPercent: str(body.discountPercent),
    payment: PAYMENT_METHODS.includes(body.payment) ? body.payment : 'نقدی',
    notes: str(body.invoiceNotes),
    requestId: REQUEST_ID_RE.test(str(body.requestId)) ? str(body.requestId) : newRequestId()
  };
}

async function renderNew(res, { draft, errors = {}, formError = null, status = 200 }) {
  const [products, customers] = await Promise.all([db.products.listBrief(), db.customers.listBrief()]);
  res.status(status).render('invoices/new', {
    title: 'صدور فاکتور جدید',
    products,
    customers,
    draft,
    errors,
    formError
  });
}

router.get('/', async (req, res) => {
  const q = cleanText(req.query.q).slice(0, 100);
  const page = pageParam(req.query.page);
  const { rows, total } = await db.invoices.list({ q, page, pageSize: config.pageSize });
  res.render('invoices/index', {
    title: 'فاکتورها',
    invoices: rows,
    q,
    pagination: paginate({ page, pageSize: config.pageSize, total, path: '/invoices', query: { q } })
  });
});

router.get('/new', async (req, res) => {
  await renderNew(res, {
    draft: {
      customerMode: 'existing',
      customerId: str(req.query.customerId),
      newCustomer: {},
      items: [],
      discount: '',
      discountPercent: '',
      payment: 'نقدی',
      notes: '',
      requestId: newRequestId()
    }
  });
});

router.post('/', async (req, res) => {
  const draft = draftFromBody(req.body);
  const errors = {};

  // مشتری
  let customer = null;
  if (draft.customerMode === 'new') {
    const v = validateCustomer(draft.newCustomer);
    for (const [k, msg] of Object.entries(v.errors)) errors[`newCustomer.${k}`] = msg;
    customer = { create: v.values };
  } else if (!draft.customerId) {
    errors.customerId = 'مشتری را از لیست انتخاب کنید یا «مشتری جدید» را بزنید.';
  } else {
    customer = { id: draft.customerId };
  }

  // اقلام
  const parsed = parseInvoiceItems(req.body.items);
  if (parsed.error) errors.items = parsed.error;
  else if (!parsed.lines.length) errors.items = 'حداقل یک کالا به فاکتور اضافه کنید.';

  // شرایط فروش
  const discount = parseAmount(draft.discount);
  if (Number.isNaN(discount)) errors.discount = 'مبلغ تخفیف باید عدد باشد.';
  const notes = cleanMultiline(draft.notes);
  if (notes.length > LIMITS.notes) errors.invoiceNotes = `توضیحات حداکثر ${faNum(LIMITS.notes)} کاراکتر است.`;

  if (Object.keys(errors).length) {
    return renderNew(res, { draft, errors, formError: 'لطفاً موارد مشخص‌شده را اصلاح کنید.', status: 422 });
  }

  // کارمزد فقط در فروش غیرنقدی معتبر است
  const lines = parsed.lines.map(l => ({ ...l, fee: draft.payment === 'غیرنقدی' ? l.fee : 0 }));

  let result;
  try {
    result = await db.invoices.create({
      customer, lines, discount: discount ?? 0, payment: draft.payment, notes, requestId: draft.requestId
    });
  } catch (err) {
    if (!(err instanceof UserError)) throw err;
    const fieldErrors = err.field ? { [err.field]: err.message } : {};
    return renderNew(res, { draft, errors: fieldErrors, formError: err.message, status: 422 });
  }

  if (result.duplicate) req.flash('success', `این فاکتور قبلاً با شماره ${faNum(result.number)} ثبت شده بود و دوباره ثبت نشد.`);
  else req.flash('success', `فاکتور شماره ${faNum(result.number)} ثبت شد و موجودی کالاها کسر گردید.`);
  res.redirect(`/invoices/${encodeURIComponent(result.id)}`);
});

async function show(req, res, printMode) {
  const invoice = await db.invoices.get(req.params.id);
  if (!invoice) {
    req.flash('error', 'فاکتور یافت نشد؛ ممکن است حذف شده باشد.');
    return res.redirect('/invoices');
  }
  res.render('invoices/show', {
    title: `${printMode ? 'چاپ' : 'مشاهده'} فاکتور ${faNum(invoice.number)}`,
    invoice,
    printMode
  });
}

router.get('/:id', (req, res) => show(req, res, false));
router.get('/:id/print', (req, res) => show(req, res, true));

router.delete('/:id', async (req, res) => {
  const removed = await db.invoices.remove(req.params.id);
  if (removed) req.flash('success', `فاکتور شماره ${faNum(removed.number)} حذف و موجودی کالاهایش به انبار برگشت.`);
  else req.flash('error', 'فاکتور یافت نشد یا قبلاً حذف شده است.');
  res.redirect('/invoices');
});

module.exports = router;
