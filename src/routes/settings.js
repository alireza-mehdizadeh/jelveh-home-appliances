'use strict';
const express = require('express');
const config = require('../config');
const settings = require('../services/settings');
const sms = require('../services/sms');
const { validateSettings } = require('../lib/validate');
const { str, normalizePhone } = require('../lib/normalize');
const { formatCard, formatSheba } = require('../lib/banking');

const router = express.Router();
const origin = req => `${req.protocol}://${req.get('host')}`;

function render(res, req, { values, errors = {}, status = 200 }) {
  res.status(status).render('settings', {
    title: 'تنظیمات',
    values,
    errors,
    smsStatus: sms.status(),
    urlWarning: sms.publicUrlWarning(origin(req)),
    examplePayUrl: sms.payUrl('AbCdEf123456', origin(req))
  });
}

router.get('/', (req, res) => {
  const s = settings.get();
  render(res, req, { values: { ...s, cardNumber: formatCard(s.cardNumber), sheba: formatSheba(s.sheba) } });
});

router.post('/', async (req, res) => {
  const { values, errors } = validateSettings(req.body);
  if (Object.keys(errors).length) {
    const raw = Object.fromEntries(settings.KEYS.map(k => [k, str(req.body[k])]));
    return render(res, req, { values: raw, errors, status: 422 });
  }
  await settings.save(values);
  req.flash('success', 'تنظیمات ذخیره شد.');
  res.redirect('/settings');
});

/** پیامک آزمایشی برای بررسی تنظیمات SMS.ir */
router.post('/sms-test', async (req, res) => {
  const phone = normalizePhone(req.body.phone);
  if (!sms.toMobile(phone)) {
    req.flash('error', 'برای پیامک آزمایشی یک شماره موبایل معتبر (مثل ۰۹۱۲۱۲۳۴۵۶۷) وارد کنید.');
    return res.redirect('/settings#sms');
  }
  const s = settings.get();
  const result = await sms.send({
    phone, kind: 'test',
    text: `پیامک آزمایشی ${s.storeName} — تنظیمات پیامک درست است.`,
    templateId: config.sms.reminderTemplateId,
    params: { NAME: 'آزمایش', INVOICE: '۰', AMOUNT: '۰', REMAINING: '۰', STORE: s.storeName, TOKEN: 'test' }
  });
  if (result.status === 'sent') req.flash('success', 'پیامک آزمایشی ارسال شد.');
  else if (result.status === 'logged') req.flash('success', 'حالت آزمایشی (log) فعال است: پیامک فقط در لاگ سرور ثبت شد و ارسال نشد.');
  else req.flash('error', `ارسال ناموفق: ${result.error}`);
  res.redirect('/settings#sms');
});

module.exports = router;
