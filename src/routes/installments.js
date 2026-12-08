'use strict';
const express = require('express');
const config = require('../config');
const db = require('../db');
const sms = require('../services/sms');
const { str, cleanText } = require('../lib/normalize');
const { pageParam, paginate } = require('../lib/paginate');
const { faNum, faId } = require('../lib/format');

const router = express.Router();
const STATUSES = new Set(['open', 'pending', 'settled', 'all']);
const origin = req => `${req.protocol}://${req.get('host')}`;

/** GET /installments — حساب‌های اقساطی (فاکتورهای غیرنقدی) */
router.get('/', async (req, res) => {
  const q = cleanText(req.query.q).slice(0, 100);
  const status = STATUSES.has(str(req.query.status)) ? str(req.query.status) : 'open';
  const page = pageParam(req.query.page);
  const [{ rows, total }, summary] = await Promise.all([
    db.installments.list({ status, q, page, pageSize: config.pageSize }),
    db.installments.summary()
  ]);
  res.render('installments/index', {
    title: 'اقساط و مطالبات',
    rows, summary, q, status,
    smsStatus: sms.status(),
    pagination: paginate({ page, pageSize: config.pageSize, total, path: '/installments', query: { q, status } })
  });
});

/** POST /installments/remind — یادآوری گروهی برای فاکتورهای انتخاب‌شده */
router.post('/remind', async (req, res) => {
  const raw = req.body.ids;
  const ids = [...new Set((Array.isArray(raw) ? raw : [raw]).map(str).filter(Boolean))].slice(0, 100);
  const back = str(req.body.back).startsWith('/installments') ? str(req.body.back) : '/installments';
  if (!ids.length) {
    req.flash('error', 'هیچ فاکتوری برای ارسال یادآوری انتخاب نشده است.');
    return res.redirect(back);
  }
  const result = { sent: 0, skippedRecent: 0, skippedSettled: 0, failed: [] };
  for (const id of ids) {
    const bal = await db.payments.balance(id);
    if (!bal || !bal.credit || bal.remaining <= 0) { result.skippedSettled++; continue; }
    if (await sms.remindedRecently(id)) { result.skippedRecent++; continue; }
    const token = await db.invoices.ensurePayToken(id);
    const r = await sms.sendReminder(bal, { token, origin: origin(req) });
    if (r.ok) result.sent++;
    else result.failed.push(`#${faId(bal.number)}: ${r.error}`);
  }
  const parts = [`${faNum(result.sent)} یادآوری ${sms.status().live ? 'ارسال شد' : 'در حالت آزمایشی ثبت شد'}`];
  if (result.skippedRecent) parts.push(`${faNum(result.skippedRecent)} مورد به‌دلیل یادآوری در ۲۴ ساعت گذشته رد شد`);
  if (result.skippedSettled) parts.push(`${faNum(result.skippedSettled)} مورد تسویه شده بود`);
  if (result.failed.length) parts.push(`ناموفق: ${result.failed.slice(0, 3).join('، ')}`);
  req.flash(result.failed.length && !result.sent ? 'error' : 'success', parts.join(' — ') + '.');
  res.redirect(back);
});

module.exports = router;
