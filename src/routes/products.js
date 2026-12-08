'use strict';
const express = require('express');
const config = require('../config');
const db = require('../db');
const { str, cleanText } = require('../lib/normalize');
const { validateProduct } = require('../lib/validate');
const { pageParam, paginate } = require('../lib/paginate');

const router = express.Router();
const STOCK_FILTERS = new Set(['low', 'out']);

function renderForm(res, { product, errors = {}, status = 200 }) {
  const isEdit = Boolean(product.id);
  res.status(status).render('products/form', {
    title: isEdit ? 'ویرایش کالا' : 'افزودن کالای جدید',
    product,
    errors,
    formAction: isEdit ? `/products/${encodeURIComponent(product.id)}?_method=PUT` : '/products'
  });
}

/** مقادیر خام فرم برای نمایش دوباره پس از خطا */
const formInput = body => ({
  name: str(body.name), stock: str(body.stock), supplier: str(body.supplier),
  purchasePrice: str(body.purchasePrice), salePrice: str(body.salePrice)
});

router.get('/', async (req, res) => {
  const q = cleanText(req.query.q).slice(0, 100);
  const stock = STOCK_FILTERS.has(str(req.query.stock)) ? str(req.query.stock) : '';
  const page = pageParam(req.query.page);
  const { rows, total } = await db.products.list({
    q, stock, page, pageSize: config.pageSize, lowStockThreshold: config.lowStockThreshold
  });
  res.render('products/index', {
    title: 'مدیریت کالاها',
    products: rows,
    q,
    stock,
    lowStockThreshold: config.lowStockThreshold,
    pagination: paginate({ page, pageSize: config.pageSize, total, path: '/products', query: { q, stock } })
  });
});

router.get('/new', (req, res) => renderForm(res, { product: {} }));

router.post('/', async (req, res) => {
  const { values, errors } = validateProduct(req.body);
  if (Object.keys(errors).length) return renderForm(res, { product: formInput(req.body), errors, status: 422 });
  const product = await db.products.create(values);
  req.flash('success', `کالای «${product.name}» ثبت شد.`);
  res.redirect('/products');
});

router.get('/:id/edit', async (req, res) => {
  const product = await db.products.get(req.params.id);
  if (!product) {
    req.flash('error', 'کالا یافت نشد؛ ممکن است حذف شده باشد.');
    return res.redirect('/products');
  }
  renderForm(res, { product });
});

router.put('/:id', async (req, res) => {
  const product = await db.products.get(req.params.id);
  if (!product) {
    req.flash('error', 'کالا یافت نشد؛ ممکن است حذف شده باشد.');
    return res.redirect('/products');
  }
  const { values, errors } = validateProduct(req.body);
  if (Object.keys(errors).length) {
    return renderForm(res, { product: { id: product.id, ...formInput(req.body) }, errors, status: 422 });
  }
  await db.products.update(product.id, values);
  req.flash('success', `کالای «${values.name}» ویرایش شد.`);
  res.redirect('/products');
});

router.delete('/:id', async (req, res) => {
  const product = await db.products.get(req.params.id);
  if (product && await db.products.remove(product.id)) req.flash('success', `کالای «${product.name}» حذف شد.`);
  else req.flash('error', 'کالا یافت نشد یا قبلاً حذف شده است.');
  res.redirect('/products');
});

module.exports = router;
