'use strict';
// صفحه عمومی لینک پرداخت اقساط (بدون ورود): نمایش مانده + اطلاعات کارت + فرم «اعلام واریز».
// واریز اعلام‌شده تا تأیید مدیر در وضعیت «در انتظار» می‌ماند و مانده را تغییر نمی‌دهد.
const express = require('express');
const db = require('../db');
const settings = require('../services/settings');
const jalali = require('../lib/jalali');
const { str } = require('../lib/normalize');
const { validateClaim } = require('../lib/validate');
const { createLimiter } = require('../middleware/rate-limit');
const { formatCard, formatSheba } = require('../lib/banking');
const { UserError } = require('../lib/http-error');
const { faNum } = require('../lib/format');

const router = express.Router();
const limiter = createLimiter({ windowMs: 60 * 60 * 1000, max: 6 }); // حداکثر ۶ اعلام واریز در ساعت برای هر IP
const MAX_PENDING_PER_INVOICE = 3;

/** حداقل اطلاعات لازم؛ تلفن و آدرس مشتری هرگز در صفحه عمومی نمایش داده نمی‌شود */
async function load(token) {
  const id = await db.invoices.findByPayToken(token);
  if (!id) return null;
  const bal = await db.payments.balance(id);
  if (!bal || !bal.credit) return null;
  return bal;
}

function render(res, bal, { errors = {}, input = null, submitted = false, status = 200 } = {}) {
  const s = settings.get();
  res.status(status).render('pay', {
    title: `پرداخت فاکتور ${faNum(bal.number)}`,
    bal,
    card: { number: formatCard(s.cardNumber), raw: s.cardNumber, holder: s.cardHolder, bank: s.bankName, sheba: formatSheba(s.sheba), shebaRaw: s.sheba },
    errors,
    submitted,
    input: input || { amount: String(bal.remaining), reference: '', paidAt: jalali.formatDate(new Date()), cardLast4: '', payer: '' }
  });
}

function notFound(res) {
  res.status(404).render('error', { title: 'لینک نامعتبر', status: 404, message: 'این لینک پرداخت معتبر نیست یا منقضی شده است. لطفاً با فروشگاه تماس بگیرید.' });
}

router.get('/:token', async (req, res) => {
  const bal = await load(req.params.token);
  if (!bal) return notFound(res);
  render(res, bal, { submitted: req.query.sent === '1' });
});

router.post('/:token', async (req, res) => {
  const bal = await load(req.params.token);
  if (!bal) return notFound(res);
  const input = {
    amount: str(req.body.amount), reference: str(req.body.reference), paidAt: str(req.body.paidAt),
    cardLast4: str(req.body.cardLast4), payer: str(req.body.payer)
  };

  if (limiter.retryAfter(req.ip)) {
    return render(res, bal, { input, status: 429, errors: { form: 'تعداد درخواست‌ها زیاد است؛ کمی بعد دوباره تلاش کنید یا با فروشگاه تماس بگیرید.' } });
  }
  if (bal.remaining <= 0) return render(res, bal, { input, status: 422, errors: { form: 'حساب این فاکتور تسویه شده است.' } });
  if (bal.pendingCount >= MAX_PENDING_PER_INVOICE) {
    return render(res, bal, { input, status: 422, errors: { form: 'چند واریز قبلی شما هنوز در حال بررسی است؛ پس از تأیید آن‌ها دوباره اعلام کنید.' } });
  }

  const { values, errors } = validateClaim(req.body, { remaining: bal.remaining });
  if (Object.keys(errors).length) return render(res, bal, { input, errors, status: 422 });

  limiter.fail(req.ip); // شمارش هر اعلام واریز
  try {
    await db.payments.create(bal.invoiceId, {
      amount: values.amount, method: 'کارت به کارت', reference: values.reference, note: values.note,
      paidAt: values.paidAt, status: 'pending', source: 'link'
    });
  } catch (err) {
    if (!(err instanceof UserError)) throw err;
    return render(res, bal, { input, status: 422, errors: { form: err.message } });
  }
  res.redirect(303, `/p/${encodeURIComponent(req.params.token)}?sent=1`);
});

module.exports = router;
