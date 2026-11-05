'use strict';
const express = require('express');
const db = require('../db');
const jalali = require('../lib/jalali');
const { str } = require('../lib/normalize');
const { validateExpense } = require('../lib/validate');
const { resolvePeriod, yearOptions } = require('../lib/period');

const router = express.Router();
const SUGGESTED = ['اجاره', 'حقوق و دستمزد', 'قبوض (آب، برق، گاز، تلفن)', 'حمل و نقل', 'تعمیرات', 'تبلیغات', 'مالیات و عوارض', 'ملزومات', 'سایر'];

async function renderForm(res, { expense, errors = {}, status = 200 }) {
  const isEdit = Boolean(expense.id);
  const used = await db.expenses.categories();
  res.status(status).render('expenses/form', {
    title: isEdit ? 'ویرایش هزینه' : 'ثبت هزینه جدید',
    expense,
    errors,
    categories: [...new Set([...SUGGESTED, ...used])],
    formAction: isEdit ? `/expenses/${encodeURIComponent(expense.id)}?_method=PUT` : '/expenses'
  });
}

const formInput = body => ({
  title: str(body.title), category: str(body.category), amount: str(body.amount),
  spentAt: str(body.spentAt), notes: str(body.notes)
});

/** بازگشت به ماهِ همان هزینه */
const listUrl = date => {
  const { jy, jm } = jalali.toJalali(date);
  return `/expenses?y=${jy}&m=${jm}`;
};

router.get('/', async (req, res) => {
  const period = resolvePeriod(req.query, { defaultKind: 'month' });
  const [data, oldest] = await Promise.all([db.expenses.list(period), db.dashboard.oldestDate()]);
  res.render('expenses/index', {
    title: 'هزینه‌ها',
    period,
    years: yearOptions(oldest),
    months: jalali.MONTHS,
    ...data
  });
});

router.get('/new', (req, res) => renderForm(res, { expense: { spentAt: jalali.formatDate(new Date()) } }));

router.post('/', async (req, res) => {
  const { values, errors } = validateExpense(req.body);
  if (Object.keys(errors).length) return renderForm(res, { expense: formInput(req.body), errors, status: 422 });
  await db.expenses.create(values);
  req.flash('success', `هزینه «${values.title}» ثبت شد.`);
  res.redirect(listUrl(values.spentAt));
});

router.get('/:id/edit', async (req, res) => {
  const e = await db.expenses.get(req.params.id);
  if (!e) {
    req.flash('error', 'هزینه یافت نشد.');
    return res.redirect('/expenses');
  }
  renderForm(res, { expense: { ...e, spentAt: jalali.formatDate(e.spentAt) } });
});

router.put('/:id', async (req, res) => {
  const e = await db.expenses.get(req.params.id);
  if (!e) {
    req.flash('error', 'هزینه یافت نشد.');
    return res.redirect('/expenses');
  }
  const { values, errors } = validateExpense(req.body);
  if (Object.keys(errors).length) return renderForm(res, { expense: { id: e.id, ...formInput(req.body) }, errors, status: 422 });
  await db.expenses.update(e.id, values);
  req.flash('success', `هزینه «${values.title}» ویرایش شد.`);
  res.redirect(listUrl(values.spentAt));
});

router.delete('/:id', async (req, res) => {
  const e = await db.expenses.get(req.params.id);
  if (e && await db.expenses.remove(e.id)) {
    req.flash('success', `هزینه «${e.title}» حذف شد.`);
    return res.redirect(listUrl(e.spentAt));
  }
  req.flash('error', 'هزینه یافت نشد یا قبلاً حذف شده است.');
  res.redirect('/expenses');
});

module.exports = router;
