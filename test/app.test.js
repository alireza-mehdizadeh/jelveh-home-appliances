'use strict';
// تست‌های یکپارچه (HTTP + MySQL) روی یک دیتابیس جداگانه که در ابتدای تست پاک می‌شود.
// پیش‌فرض: دیتابیس jelveh_autotest با مشخصات اتصال .env.test (یا .env). اگر MySQL در دسترس نباشد، تست‌ها رد (skip) می‌شوند.
const path = require('path');
const fs = require('fs');

const envTest = path.join(__dirname, '..', '.env.test');
if (!process.env.ENV_FILE && fs.existsSync(envTest)) process.env.ENV_FILE = envTest;
process.env.NODE_ENV = 'test';
process.env.DB_NAME = process.env.TEST_DB_NAME || 'jelveh_autotest';
process.env.ADMIN_USERNAME = 'tester';
process.env.ADMIN_PASSWORD = 'test-pass-123';
process.env.SESSION_SECRET = 'x'.repeat(48);

const test = require('node:test');
const assert = require('node:assert/strict');
const config = require('../src/config');
const db = require('../src/db');
const { createApp } = require('../src/app');

if (!/_(auto)?test$/.test(config.db.database)) throw new Error('تست‌ها فقط روی دیتابیسی با پسوند _test یا _autotest اجرا می‌شوند.');

let server;
let base;
let dbReady = false;

/** کلاینت HTTP ساده با نگه‌داری کوکی */
class Client {
  constructor() { this.jar = new Map(); }
  async req(method, url, { form, headers = {} } = {}) {
    const h = { ...headers };
    if (this.jar.size) h.cookie = [...this.jar].map(([k, v]) => `${k}=${v}`).join('; ');
    let body;
    if (form) { h['content-type'] = 'application/x-www-form-urlencoded'; body = new URLSearchParams(form).toString(); }
    const res = await fetch(base + url, { method, headers: h, body, redirect: 'manual' });
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(';');
      const i = pair.indexOf('=');
      this.jar.set(pair.slice(0, i), pair.slice(i + 1));
    }
    res.text_ = await res.text();
    return res;
  }
  async csrf(url = '/login') {
    const res = await this.req('GET', url);
    const m = res.text_.match(/name="_csrf" value="([^"]+)"/);
    assert.ok(m, 'توکن CSRF در صفحه یافت نشد');
    return m[1];
  }
  async login() {
    const _csrf = await this.csrf('/login');
    const res = await this.req('POST', '/login', { form: { _csrf, username: 'tester', password: 'test-pass-123' } });
    assert.equal(res.status, 302);
    this.token = await this.csrf('/products/new');
    return this;
  }
  post(url, form) { return this.req('POST', url, { form: { _csrf: this.token, ...form } }); }
}

async function stockOf(id) {
  const [[r]] = await db.pool.query('SELECT stock FROM products WHERE id = ?', [id]);
  return r.stock;
}

test.before(async () => {
  try {
    await db.init();
    dbReady = true;
  } catch (err) {
    console.warn(`⚠️  MySQL در دسترس نیست؛ تست‌های یکپارچه رد شدند (${err.message})`);
    return;
  }
  for (const t of ['invoice_items', 'invoices', 'products', 'customers', 'sessions']) await db.pool.query(`DELETE FROM ${t}`);
  await db.pool.query("UPDATE settings SET v = '1000' WHERE k = 'invoiceNo'");
  server = createApp().listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  if (server) await new Promise(r => server.close(r));
  await db.close().catch(() => {});
});

const it = (name, fn) => test(name, async t => { if (!dbReady) return t.skip('MySQL unavailable'); await fn(t); });

it('سلامت سرویس و هدرهای امنیتی', async () => {
  const c = new Client();
  const res = await c.req('GET', '/healthz');
  assert.equal(res.status, 200);
  assert.deepEqual(JSON.parse(res.text_), { ok: true });
  const login = await c.req('GET', '/login');
  assert.match(login.headers.get('content-security-policy'), /script-src 'self'/);
  assert.equal(login.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(login.headers.get('x-powered-by'), null);
  assert.equal(login.headers.get('cache-control'), 'no-store');
});

it('دسترسی بدون ورود: صفحه به login و API به 401', async () => {
  const c = new Client();
  const page = await c.req('GET', '/invoices');
  assert.equal(page.status, 302);
  assert.equal(page.headers.get('location'), '/login');
  const api = await c.req('GET', '/api/customers/search?phone=0912');
  assert.equal(api.status, 401);
  assert.ok(JSON.parse(api.text_).error);
});

it('ورود: CSRF الزامی، رمز اشتباه 401، بازگشت به صفحه درخواستی', async () => {
  const c = new Client();
  const noToken = await c.req('POST', '/login', { form: { username: 'tester', password: 'test-pass-123' } });
  assert.equal(noToken.status, 403);

  await c.req('GET', '/customers'); // مقصد بعد از ورود ذخیره می‌شود
  const _csrf = await c.csrf('/login');
  const wrong = await c.req('POST', '/login', { form: { _csrf, username: 'tester', password: 'nope' } });
  assert.equal(wrong.status, 401);
  assert.match(wrong.text_, /value="tester"/, 'نام کاربری پس از خطا حفظ می‌شود');

  const ok = await c.req('POST', '/login', { form: { _csrf, username: 'tester', password: 'test-pass-123' } });
  assert.equal(ok.status, 302);
  assert.equal(ok.headers.get('location'), '/customers');
});

it('کالا: خطای اعتبارسنجی 422 با حفظ ورودی؛ ثبت موفق', async () => {
  const c = await new Client().login();
  const bad = await c.post('/products', { name: '', stock: '۳', salePrice: '' });
  assert.equal(bad.status, 422);
  assert.match(bad.text_, /نام کالا را وارد کنید/);
  assert.match(bad.text_, /value="۳"/);

  const ok = await c.post('/products', { name: 'یخچال تست', stock: '۵', salePrice: '۱۰٬۰۰۰٬۰۰۰', purchasePrice: '9000000' });
  assert.equal(ok.status, 302);
  const [[p]] = await db.pool.query("SELECT * FROM products WHERE name = 'یخچال تست'");
  assert.equal(p.stock, 5);
  assert.equal(Number(p.sale_price), 10000000);
});

it('مشتری: شماره تکراری (حتی با ارقام فارسی) رد می‌شود', async () => {
  const c = await new Client().login();
  assert.equal((await c.post('/customers', { name: 'مشتری الف', phone: '09120000001' })).status, 302);
  const dup = await c.post('/customers', { name: 'مشتری ب', phone: '۰۹۱۲ ۰۰۰ ۰۰۰۱' });
  assert.equal(dup.status, 422);
  assert.match(dup.text_, /مشتری الف/);
});

async function fixtures(stock = 5) {
  const product = await db.products.create({ name: 'کالای فاکتور ' + Math.random(), stock, supplier: '', purchasePrice: 0, salePrice: 1000 });
  const customer = await db.customers.create({ name: 'خریدار', phone: '0935' + String(Math.floor(Math.random() * 1e7)).padStart(7, '0') });
  return { product, customer };
}

it('فاکتور: ارسال یک کالا در چند ردیف، کنترل موجودی را دور نمی‌زند', async () => {
  const c = await new Client().login();
  const { product, customer } = await fixtures(5);
  const res = await c.post('/invoices', {
    customerMode: 'existing', customerId: customer.id, payment: 'نقدی', requestId: 'r'.repeat(20),
    items: JSON.stringify([{ productId: product.id, qty: 3 }, { productId: product.id, qty: 3 }])
  });
  assert.equal(res.status, 422);
  assert.match(res.text_, /موجودی .* کافی نیست/);
  assert.equal(await stockOf(product.id), 5);
});

it('فاکتور: دابل‌کلیک (درخواست هم‌زمان با requestId یکسان) فقط یک فاکتور می‌سازد', async () => {
  const c = await new Client().login();
  const { product, customer } = await fixtures(5);
  const form = {
    customerMode: 'existing', customerId: customer.id, payment: 'غیرنقدی', discount: '۵۰۰', requestId: 'dbl-click-request-0001',
    items: JSON.stringify([{ productId: product.id, qty: 2, fee: 100 }])
  };
  const [a, b] = await Promise.all([c.post('/invoices', form), c.post('/invoices', form)]);
  assert.equal(a.status, 302);
  assert.equal(b.status, 302);
  assert.equal(a.headers.get('location'), b.headers.get('location'));
  assert.equal(await stockOf(product.id), 3);
  const [rows] = await db.pool.query('SELECT total, discount FROM invoices WHERE request_id = ?', [form.requestId]);
  assert.equal(rows.length, 1);
  assert.equal(Number(rows[0].total), 2 * (1000 + 100) - 500);
});

it('فاکتور: کارمزد در فروش نقدی صفر می‌شود و تخفیف سقف می‌خورد', async () => {
  const c = await new Client().login();
  const { product, customer } = await fixtures(5);
  const res = await c.post('/invoices', {
    customerMode: 'existing', customerId: customer.id, payment: 'نقدی', discount: '999999', requestId: 'cash-fee-request-0001',
    items: JSON.stringify([{ productId: product.id, qty: 1, fee: 5000 }])
  });
  assert.equal(res.status, 302);
  const [[inv]] = await db.pool.query('SELECT id, total, discount FROM invoices WHERE request_id = ?', ['cash-fee-request-0001']);
  assert.equal(Number(inv.total), 0);
  assert.equal(Number(inv.discount), 1000);
  const [[item]] = await db.pool.query('SELECT fee FROM invoice_items WHERE invoice_id = ?', [inv.id]);
  assert.equal(Number(item.fee), 0);
});

it('فاکتور: مشتری جدید با شماره موجود رد می‌شود و فاکتوری ثبت نمی‌شود', async () => {
  const c = await new Client().login();
  const { product, customer } = await fixtures(5);
  const res = await c.post('/invoices', {
    customerMode: 'new', 'newCustomer[name]': 'شخص دیگر', 'newCustomer[phone]': customer.phone, payment: 'نقدی',
    requestId: 'new-cust-dup-request-01', items: JSON.stringify([{ productId: product.id, qty: 1 }])
  });
  assert.equal(res.status, 422);
  assert.match(res.text_, /قبلاً برای مشتری/);
  assert.equal(await stockOf(product.id), 5);
});

it('فاکتور: مشتری جدید و فاکتور در یک تراکنش ساخته می‌شوند', async () => {
  const c = await new Client().login();
  const { product } = await fixtures(5);
  const res = await c.post('/invoices', {
    customerMode: 'new', 'newCustomer[name]': 'مشتری تازه', 'newCustomer[phone]': '۰۹۳۹۹۹۹۹۹۹۹', payment: 'نقدی',
    requestId: 'new-cust-ok-request-01', items: JSON.stringify([{ productId: product.id, qty: 2 }])
  });
  assert.equal(res.status, 302);
  const cust = await db.customers.findByPhone('09399999999');
  assert.equal(cust.name, 'مشتری تازه');
  assert.equal(await stockOf(product.id), 3);
});

it('فاکتور: حذف هم‌زمان دوباره، موجودی را فقط یک‌بار برمی‌گرداند', async () => {
  const c = await new Client().login();
  const { product, customer } = await fixtures(5);
  const created = await db.invoices.create({ customer: { id: customer.id }, lines: [{ productId: product.id, qty: 4, fee: 0 }] });
  assert.equal(await stockOf(product.id), 1);
  await Promise.all([
    c.post(`/invoices/${created.id}?_method=DELETE`, {}),
    c.post(`/invoices/${created.id}?_method=DELETE`, {})
  ]);
  assert.equal(await stockOf(product.id), 5);
});

it('صفحات اصلی بدون خطا رندر می‌شوند و 404 درست است', async () => {
  const c = await new Client().login();
  for (const url of ['/', '/products', '/products?stock=low', '/customers', '/invoices', '/invoices?q=1001', '/invoices/new', '/products/new', '/customers/new']) {
    const res = await c.req('GET', url);
    assert.equal(res.status, 200, url);
  }
  const [[inv]] = await db.pool.query('SELECT id FROM invoices LIMIT 1');
  assert.equal((await c.req('GET', `/invoices/${inv.id}`)).status, 200);
  assert.equal((await c.req('GET', `/invoices/${inv.id}/print`)).status, 200);
  assert.equal((await c.req('GET', '/no-such-page')).status, 404);
  const api = await c.req('GET', '/api/customers/search?phone=0912');
  assert.equal(api.status, 200);
  assert.ok(Array.isArray(JSON.parse(api.text_).matches));
});
