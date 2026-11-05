'use strict';
const crypto = require('crypto');
const express = require('express');
const config = require('../config');
const db = require('../db');
const { str, cleanText, cleanMultiline, parseAmount } = require('../lib/normalize');
const { validateCustomer, parseInvoiceItems, validatePayment, PAYMENT_METHODS, PAY_CHANNELS, LIMITS } = require('../lib/validate');
const sms = require('../services/sms');
const jalali = require('../lib/jalali');
const { pageParam, paginate } = require('../lib/paginate');
const { UserError } = require('../lib/http-error');
const { faNum, faId } = require('../lib/format');

const router = express.Router();
const newRequestId = () => crypto.randomBytes(16).toString('base64url');
const REQUEST_ID_RE = /^[A-Za-z0-9_-]{16,64}$/;
const origin = req => `${req.protocol}://${req.get('host')}`;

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
    prepayment: str(body.prepayment),
    prepaymentMethod: PAY_CHANNELS.includes(body.prepaymentMethod) ? body.prepaymentMethod : PAY_CHANNELS[0],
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
    formError,
    payChannels: PAY_CHANNELS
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
      prepayment: '',
      prepaymentMethod: PAY_CHANNELS[0],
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
  const prepaymentAmount = draft.payment === 'غیرنقدی' ? parseAmount(draft.prepayment) : null;
  if (Number.isNaN(prepaymentAmount)) errors.prepayment = 'مبلغ پیش‌پرداخت باید عدد باشد.';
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
      customer, lines, discount: discount ?? 0, payment: draft.payment, notes, requestId: draft.requestId,
      prepayment: prepaymentAmount ? { amount: prepaymentAmount, method: draft.prepaymentMethod } : null
    });
  } catch (err) {
    if (!(err instanceof UserError)) throw err;
    const fieldErrors = err.field ? { [err.field]: err.message } : {};
    return renderNew(res, { draft, errors: fieldErrors, formError: err.message, status: 422 });
  }

  if (result.duplicate) req.flash('success', `این فاکتور قبلاً با شماره ${faId(result.number)} ثبت شده بود و دوباره ثبت نشد.`);
  else req.flash('success', `فاکتور شماره ${faId(result.number)} ثبت شد و موجودی کالاها کسر گردید.`);
  res.redirect(`/invoices/${encodeURIComponent(result.id)}`);
});

async function show(req, res, printMode, { paymentErrors = {}, paymentInput = null, status = 200 } = {}) {
  const invoice = await db.invoices.get(req.params.id);
  if (!invoice) {
    req.flash('error', 'فاکتور یافت نشد؛ ممکن است حذف شده باشد.');
    return res.redirect('/invoices');
  }
  const credit = invoice.payment === 'غیرنقدی';
  const [balance, payments, smsHistory] = credit
    ? await Promise.all([db.payments.balance(invoice.id), db.payments.listForInvoice(invoice.id), sms.history(invoice.id, 8)])
    : [null, [], []];
  res.status(status).render('invoices/show', {
    title: `${printMode ? 'چاپ' : 'مشاهده'} فاکتور ${faId(invoice.number)}`,
    invoice,
    printMode,
    balance,
    payments,
    smsHistory,
    smsStatus: sms.status(),
    payLink: invoice.payToken ? sms.payUrl(invoice.payToken, origin(req)) : null,
    urlWarning: sms.publicUrlWarning(origin(req)),
    payChannels: PAY_CHANNELS,
    paymentErrors,
    paymentInput: paymentInput || { amount: balance ? String(balance.remaining) : '', method: PAY_CHANNELS[0], paidAt: jalali.formatDate(new Date()), reference: '', note: '', sendReceipt: '' }
  });
}

/** فقط فاکتورهای غیرنقدی حساب اقساطی دارند */
async function creditBalanceOr404(req, res) {
  const bal = await db.payments.balance(req.params.id);
  if (!bal) {
    req.flash('error', 'فاکتور یافت نشد.');
    res.redirect('/invoices');
    return null;
  }
  if (!bal.credit) {
    req.flash('error', 'این فاکتور نقدی است و حساب اقساطی ندارد.');
    res.redirect(`/invoices/${encodeURIComponent(bal.invoiceId)}`);
    return null;
  }
  return bal;
}
const paymentsAnchor = id => `/invoices/${encodeURIComponent(id)}#payments`;
const smsNote = r => (r.status === 'sent' ? ' پیامک رسید ارسال شد.'
  : r.status === 'logged' ? ' پیامک رسید در حالت آزمایشی فقط ثبت شد (ارسال نشد).'
    : ` ارسال پیامک ناموفق بود: ${r.error}`);

router.get('/:id', (req, res) => show(req, res, false));
router.get('/:id/print', (req, res) => show(req, res, true));

/** ثبت پرداخت قسط توسط مدیر */
router.post('/:id/payments', async (req, res) => {
  const bal = await creditBalanceOr404(req, res);
  if (!bal) return;
  const { values, errors } = validatePayment(req.body, { remaining: bal.remaining });
  const input = {
    amount: str(req.body.amount), method: str(req.body.method), paidAt: str(req.body.paidAt),
    reference: str(req.body.reference), note: str(req.body.note), sendReceipt: str(req.body.sendReceipt)
  };
  if (Object.keys(errors).length) return show(req, res, false, { paymentErrors: errors, paymentInput: input, status: 422 });
  try {
    await db.payments.create(bal.invoiceId, values);
  } catch (err) {
    if (!(err instanceof UserError)) throw err;
    return show(req, res, false, { paymentErrors: { amount: err.message }, paymentInput: input, status: 422 });
  }
  let msg = `پرداخت ${faNum(values.amount)} تومان ثبت شد.`;
  if (values.amount >= bal.remaining) msg += ' حساب این فاکتور تسویه شد.';
  if (input.sendReceipt) {
    const r = await sms.sendReceipt(bal, values.amount);
    msg += smsNote(r);
  }
  req.flash('success', msg);
  res.redirect(paymentsAnchor(bal.invoiceId));
});

/** تأیید یا رد واریز اعلام‌شده توسط مشتری */
router.post('/:id/payments/:pid/:decision', async (req, res, next) => {
  const decision = req.params.decision;
  if (decision !== 'confirm' && decision !== 'reject') return next();
  const bal = await creditBalanceOr404(req, res);
  if (!bal) return;
  try {
    const { payment } = await db.payments.review(bal.invoiceId, req.params.pid, decision);
    if (decision === 'confirm') {
      let msg = `واریز ${faNum(payment.amount)} تومان تأیید و در حساب ثبت شد.`;
      if (str(req.body.sendReceipt)) {
        const r = await sms.sendReceipt(bal, payment.amount);
        msg += smsNote(r);
      }
      req.flash('success', msg);
    } else {
      req.flash('success', `واریز اعلام‌شده (${faNum(payment.amount)} تومان) رد شد.`);
    }
  } catch (err) {
    if (!(err instanceof UserError)) throw err;
    req.flash('error', err.message);
  }
  res.redirect(paymentsAnchor(bal.invoiceId));
});

router.delete('/:id/payments/:pid', async (req, res) => {
  const ok = await db.payments.remove(req.params.id, req.params.pid);
  req.flash(ok ? 'success' : 'error', ok ? 'پرداخت حذف شد و مانده حساب به‌روز شد.' : 'پرداخت یافت نشد.');
  res.redirect(paymentsAnchor(req.params.id));
});

/** پیامک یادآوری مانده حساب */
router.post('/:id/remind', async (req, res) => {
  const bal = await creditBalanceOr404(req, res);
  if (!bal) return;
  if (bal.remaining <= 0) {
    req.flash('error', 'این حساب تسویه شده است؛ یادآوری لازم نیست.');
    return res.redirect(paymentsAnchor(bal.invoiceId));
  }
  const token = await db.invoices.ensurePayToken(bal.invoiceId);
  const r = await sms.sendReminder(bal, { token, origin: origin(req) });
  if (r.status === 'sent') req.flash('success', `پیامک یادآوری به ${bal.customerPhone} ارسال شد.`);
  else if (r.status === 'logged') req.flash('success', 'حالت آزمایشی پیامک فعال است: متن یادآوری فقط در لاگ ثبت شد (ارسال نشد).');
  else req.flash('error', `ارسال پیامک ناموفق بود: ${r.error}`);
  res.redirect(paymentsAnchor(bal.invoiceId));
});

/** ساخت یا تعویض لینک پرداخت (تعویض، لینک قبلی را باطل می‌کند) */
router.post('/:id/pay-link', async (req, res) => {
  const bal = await creditBalanceOr404(req, res);
  if (!bal) return;
  const regenerate = str(req.body.regenerate) === '1';
  await db.invoices.ensurePayToken(bal.invoiceId, { regenerate });
  req.flash('success', regenerate ? 'لینک پرداخت جدید ساخته شد و لینک قبلی دیگر کار نمی‌کند.' : 'لینک پرداخت ساخته شد.');
  res.redirect(paymentsAnchor(bal.invoiceId));
});

router.delete('/:id', async (req, res) => {
  const removed = await db.invoices.remove(req.params.id);
  if (removed) req.flash('success', `فاکتور شماره ${faId(removed.number)} حذف و موجودی کالاهایش به انبار برگشت.`);
  else req.flash('error', 'فاکتور یافت نشد یا قبلاً حذف شده است.');
  res.redirect('/invoices');
});

module.exports = router;
