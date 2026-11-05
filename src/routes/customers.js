'use strict';
const express = require('express');
const config = require('../config');
const db = require('../db');
const { str, cleanText } = require('../lib/normalize');
const { validateCustomer } = require('../lib/validate');
const { pageParam, paginate } = require('../lib/paginate');

const router = express.Router();

function renderForm(res, { customer, errors = {}, status = 200 }) {
  const isEdit = Boolean(customer.id);
  res.status(status).render('customers/form', {
    title: isEdit ? 'ویرایش مشتری' : 'افزودن مشتری جدید',
    customer,
    errors,
    formAction: isEdit ? `/customers/${encodeURIComponent(customer.id)}?_method=PUT` : '/customers'
  });
}

const formInput = body => ({
  name: str(body.name), phone: str(body.phone), nationalId: str(body.nationalId),
  address: str(body.address), notes: str(body.notes)
});

const duplicatePhoneMsg = other => `این شماره قبلاً برای مشتری «${other.name}» ثبت شده است.`;

router.get('/', async (req, res) => {
  const q = cleanText(req.query.q).slice(0, 100);
  const page = pageParam(req.query.page);
  const { rows, total } = await db.customers.list({ q, page, pageSize: config.pageSize });
  res.render('customers/index', {
    title: 'مدیریت مشتریان',
    customers: rows,
    q,
    pagination: paginate({ page, pageSize: config.pageSize, total, path: '/customers', query: { q } })
  });
});

router.get('/new', (req, res) => renderForm(res, { customer: {} }));

router.post('/', async (req, res) => {
  const { values, errors } = validateCustomer(req.body);
  if (!errors.phone) {
    const other = await db.customers.phoneTaken(values.phone);
    if (other) errors.phone = duplicatePhoneMsg(other);
  }
  if (Object.keys(errors).length) return renderForm(res, { customer: formInput(req.body), errors, status: 422 });
  try {
    const customer = await db.customers.create(values);
    req.flash('success', `مشتری «${customer.name}» ثبت شد.`);
    res.redirect('/customers');
  } catch (err) {
    if (err.code !== 'ER_DUP_ENTRY') throw err;
    renderForm(res, { customer: formInput(req.body), errors: { phone: 'این شماره تماس قبلاً ثبت شده است.' }, status: 422 });
  }
});

router.get('/:id/edit', async (req, res) => {
  const customer = await db.customers.get(req.params.id);
  if (!customer) {
    req.flash('error', 'مشتری یافت نشد؛ ممکن است حذف شده باشد.');
    return res.redirect('/customers');
  }
  renderForm(res, { customer });
});

router.put('/:id', async (req, res) => {
  const customer = await db.customers.get(req.params.id);
  if (!customer) {
    req.flash('error', 'مشتری یافت نشد؛ ممکن است حذف شده باشد.');
    return res.redirect('/customers');
  }
  const { values, errors } = validateCustomer(req.body);
  if (!errors.phone) {
    const other = await db.customers.phoneTaken(values.phone, customer.id);
    if (other) errors.phone = duplicatePhoneMsg(other);
  }
  const input = { id: customer.id, ...formInput(req.body) };
  if (Object.keys(errors).length) return renderForm(res, { customer: input, errors, status: 422 });
  try {
    await db.customers.update(customer.id, values);
  } catch (err) {
    if (err.code !== 'ER_DUP_ENTRY') throw err;
    return renderForm(res, { customer: input, errors: { phone: 'این شماره تماس متعلق به مشتری دیگری است.' }, status: 422 });
  }
  req.flash('success', `مشتری «${values.name}» ویرایش شد.`);
  res.redirect('/customers');
});

router.delete('/:id', async (req, res) => {
  const customer = await db.customers.get(req.params.id);
  if (customer && await db.customers.remove(customer.id)) {
    req.flash('success', `مشتری «${customer.name}» حذف شد. فاکتورهای قبلی او حفظ می‌شوند.`);
  } else {
    req.flash('error', 'مشتری یافت نشد یا قبلاً حذف شده است.');
  }
  res.redirect('/customers');
});

module.exports = router;
