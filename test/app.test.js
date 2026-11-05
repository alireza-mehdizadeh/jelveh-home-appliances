'use strict';
// تست‌های یکپارچه (HTTP + MySQL) روی یک دیتابیس جداگانه که در ابتدای تست پاک می‌شود.
// پیش‌فرض: دیتابیس jelveh_autotest با مشخصات اتصال .env.test (یا .env). اگر MySQL در دسترس نباشد، تست‌ها رد (skip) می‌شوند.
const path = require('path');
const fs = require('fs');

const envTest = path.join(__dirname, '..', '.env.test');
if (!process.env.ENV_FILE && fs.existsSync(envTest)) process.env.ENV_FILE = envTest;
process.env.NODE_ENV = 'test';
process.env.DB_NAME = process.env.TEST_DB_NAME || 'jelveh_autotest';
// شماره مدیر با کد ثابت (همیشه وارد می‌شود) + یک شماره مدیر با کد پیامکی
const STATIC_PHONE = '09121112233';
const STATIC_CODE = '246810';
const SMS_PHONE = '09120000001';
process.env.ADMIN_PHONES = SMS_PHONE;
process.env.LOGIN_STATIC_OTP = `${STATIC_PHONE}:${STATIC_CODE}`;
process.env.SESSION_SECRET = 'x'.repeat(48);
process.env.SMS_DRIVER = 'log';
process.env.PUBLIC_URL = 'https://shop.example.ir';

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
  /** مرحله ۱ ورود: درخواست کد برای شماره */
  async requestCode(phone) {
    this.loginCsrf = await this.csrf('/login');
    return this.req('POST', '/login', { form: { _csrf: this.loginCsrf, phone } });
  }
  /** مرحله ۲ ورود: ارسال کد */
  verifyCode(code) {
    return this.req('POST', '/login/verify', { form: { _csrf: this.loginCsrf, code } });
  }
  async login(phone = STATIC_PHONE, code = STATIC_CODE) {
    assert.equal((await this.requestCode(phone)).status, 303);
    const res = await this.verifyCode(code);
    assert.equal(res.status, 303, 'ورود ناموفق بود');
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
  for (const t of ['payments', 'invoice_items', 'invoices', 'products', 'customers', 'expenses', 'sms_log', 'login_otps', 'sessions']) await db.pool.query(`DELETE FROM ${t}`);
  await db.pool.query("UPDATE settings SET v = '1000' WHERE k = 'invoiceNo'");
  await db.pool.query("DELETE FROM settings WHERE k LIKE 's.%'");
  await require('../src/services/settings').load();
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

it('ورود با کد ثابت: CSRF الزامی، شماره نامعتبر، کد اشتباه، بازگشت به صفحه درخواستی', async () => {
  const c = new Client();
  const noToken = await c.req('POST', '/login', { form: { phone: STATIC_PHONE } });
  assert.equal(noToken.status, 403);

  const form = await c.req('GET', '/login');
  assert.match(form.text_, /name="phone"/);
  assert.doesNotMatch(form.text_, /type="password"/);

  await c.req('GET', '/customers'); // مقصد بعد از ورود ذخیره می‌شود
  const bad = await c.requestCode('021-1234');
  assert.equal(bad.status, 422);
  assert.match(bad.text_, /شماره موبایل معتبر نیست/);
  assert.match(bad.text_, /value="021-1234"/, 'ورودی پس از خطا حفظ می‌شود');

  const start = await c.requestCode('۰۹۱۲ ۱۱۱ ۲۲۳۳'); // ارقام فارسی و فاصله پذیرفته می‌شود
  assert.equal(start.status, 303);
  assert.equal(start.headers.get('location'), '/login');
  const step2 = await c.req('GET', '/login');
  assert.match(step2.text_, /name="code"/);
  assert.match(step2.text_, /autocomplete="one-time-code"/);
  assert.match(step2.text_, /۰۹۱۲۱۱۱۲۲۳۳/);

  const short = await c.verifyCode('85');
  assert.equal(short.status, 422);
  const wrong = await c.verifyCode('111111');
  assert.equal(wrong.status, 401);
  assert.match(wrong.text_, /۴ تلاش دیگر/);
  const direct = await c.req('GET', '/login/verify');
  assert.equal(direct.status, 302);
  assert.equal(direct.headers.get('location'), '/login');

  const ok = await c.verifyCode('۲۴۶۸۱۰');
  assert.equal(ok.status, 303);
  assert.equal(ok.headers.get('location'), '/customers');
  const page = await c.req('GET', '/customers');
  assert.equal(page.status, 200);
  assert.match(page.text_, /۰۹۱۲۱۱۱۲۲۳۳/, 'شماره مدیر در منو نمایش داده می‌شود');

  // کد ثابت همیشه (و پشت‌سرهم، از چند دستگاه) کار می‌کند و پیامکی ارسال نمی‌کند
  await new Client().login();
  await new Client().login();
  const [[{ n }]] = await db.pool.query("SELECT COUNT(*) AS n FROM sms_log WHERE kind = 'otp'");
  assert.equal(Number(n), 0);

  // خروج
  const out = await c.req('POST', '/logout', { form: { _csrf: await c.csrf('/customers') } });
  assert.equal(out.status, 303);
  assert.equal((await c.req('GET', '/customers')).status, 302);
});

it('ورود با پیامک: کد تصادفی هش‌شده، یک‌بارمصرف، ارسال دوباره و انقضا', async t => {
  const sms = require('../src/services/sms');
  const sent = [];
  const original = sms.sendOtp;
  sms.sendOtp = async (mobile, code) => { sent.push({ mobile, code }); return { ok: true, status: 'sent' }; };
  t.after(() => { sms.sendOtp = original; });

  const c = new Client();
  assert.equal((await c.requestCode(SMS_PHONE)).status, 303);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].mobile, '9120000001');
  assert.match(sent[0].code, /^\d{6}$/);
  const [[row]] = await db.pool.query("SELECT code_hash, delivery FROM login_otps WHERE phone = '9120000001' ORDER BY created_at DESC LIMIT 1");
  assert.equal(row.delivery, 'sms');
  assert.notEqual(row.code_hash, sent[0].code, 'کد به‌صورت خام ذخیره نمی‌شود');

  // ارسال دوباره پیش از ۶۰ ثانیه پیامک جدیدی نمی‌فرستد
  const resend = await c.req('POST', '/login/resend', { form: { _csrf: c.loginCsrf } });
  assert.equal(resend.status, 303);
  assert.equal(sent.length, 1);
  assert.match((await c.req('GET', '/login')).text_, /data-countdown="\d+"/);

  const ok = await c.verifyCode(sent[0].code);
  assert.equal(ok.status, 303);
  assert.equal(ok.headers.get('location'), '/');

  // همان کد دوباره پذیرفته نمی‌شود
  const c2 = new Client();
  await c2.requestCode(SMS_PHONE);
  assert.equal(sent.length, 2, 'کد قبلی مصرف شده بود؛ کد جدید ارسال شد');
  const reused = await c2.verifyCode(sent[0].code === sent[1].code ? '000000' : sent[0].code);
  assert.equal(reused.status, 401);

  // کد منقضی‌شده
  await db.pool.query("UPDATE login_otps SET expires_at = ? WHERE phone = '9120000001' AND consumed_at IS NULL", [new Date(Date.now() - 1000)]);
  const expired = await c2.verifyCode(sent[1].code);
  assert.equal(expired.status, 401);
  assert.match(expired.text_, /منقضی/);
  assert.doesNotMatch(expired.text_, /disabled data-countdown/, 'دکمه ارسال دوباره بلافاصله فعال است');
  await c2.req('POST', '/login/resend', { form: { _csrf: c2.loginCsrf } });
  assert.equal(sent.length, 3);
  assert.equal((await c2.verifyCode(sent[2].code)).status, 303);
});

it('ورود: سقف تلاش هر کد، شماره غیرمدیر و قفل شماره', async t => {
  const sms = require('../src/services/sms');
  const sent = [];
  const original = sms.sendOtp;
  sms.sendOtp = async (mobile, code) => { sent.push(code); return { ok: true, status: 'sent' }; };
  t.after(() => { sms.sendOtp = original; });

  const c = new Client();
  await c.requestCode(SMS_PHONE);
  const code = sent.at(-1);
  const wrongCode = code === '123456' ? '654321' : '123456';
  for (let i = 0; i < 4; i++) assert.equal((await c.verifyCode(wrongCode)).status, 401);
  const fifth = await c.verifyCode(wrongCode);
  assert.match(fifth.text_, /این کد باطل شد/);
  const late = await c.verifyCode(code);
  assert.equal(late.status, 401, 'پس از ۵ تلاش اشتباه، حتی کد درست هم پذیرفته نمی‌شود');

  // شماره غیرمدیر: همان پاسخ مرحله اول (بدون افشای مدیر بودن)، ولی پیامکی نمی‌رود و ورود ممکن نیست
  const stranger = new Client();
  const before = sent.length;
  const start = await stranger.requestCode('09350000000');
  assert.equal(start.status, 303);
  assert.match((await stranger.req('GET', '/login')).text_, /name="code"/);
  assert.equal(sent.length, before);
  assert.equal((await stranger.verifyCode('000000')).status, 401);

  // قفل شماره پس از تلاش‌های ناموفق زیاد در یک ساعت، و سقف درخواست کد
  const now = new Date();
  await db.pool.query(
    "INSERT INTO login_otps (id, phone, code_hash, delivery, failed, expires_at, consumed_at, created_at) VALUES ('t-lock', '9350000001', ?, 'none', 10, ?, ?, ?)",
    ['0'.repeat(64), now, now, now]);
  const locked = await new Client().requestCode('09350000001');
  assert.equal(locked.status, 429);
  assert.ok(Number(locked.headers.get('retry-after')) > 0);
  assert.match(locked.text_, /تلاش‌های ناموفق زیادی برای این شماره/);

  for (let i = 0; i < 5; i++) {
    await db.pool.query(
      "INSERT INTO login_otps (id, phone, code_hash, delivery, expires_at, consumed_at, created_at) VALUES (?, '9350000002', ?, 'none', ?, ?, ?)",
      [`t-cap-${i}`, '0'.repeat(64), now, now, now]);
  }
  const capped = await new Client().requestCode('09350000002');
  assert.equal(capped.status, 429);
  assert.match(capped.text_, /کدهای زیادی برای این شماره/);

  // کد ثابت تحت تأثیر این محدودیت‌ها نیست
  await new Client().login();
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


// ---------------- v2: اقساط، لینک پرداخت، پیامک، هزینه، سود و زیان، تنظیمات ----------------
const jalali = require('../src/lib/jalali');

async function creditInvoice(c, { stock = 10, qty = 1, prepayment = '' } = {}) {
  const product = await db.products.create({ name: 'کالای اقساطی ' + Math.random(), stock, supplier: '', purchasePrice: 600, salePrice: 1000 });
  const customer = await db.customers.create({ name: 'مشتری اقساطی', phone: '0912' + String(Math.floor(Math.random() * 1e7)).padStart(7, '0') });
  const requestId = 'credit-' + Math.random().toString(36).slice(2) + 'xxxxxxxx';
  const res = await c.post('/invoices', {
    customerMode: 'existing', customerId: customer.id, payment: 'غیرنقدی', prepayment, prepaymentMethod: 'نقدی',
    requestId, items: JSON.stringify([{ productId: product.id, qty }])
  });
  assert.equal(res.status, 302, res.text_.slice(0, 300));
  const [[inv]] = await db.pool.query('SELECT id FROM invoices WHERE request_id = ?', [requestId]);
  return { id: inv.id, product, customer };
}

it('اقساط: پیش‌پرداخت هنگام صدور، ثبت قسط و جلوگیری از بیش‌پرداخت', async () => {
  const c = await new Client().login();
  const { id } = await creditInvoice(c, { qty: 3, prepayment: '۱٬۰۰۰' });
  let bal = await db.payments.balance(id);
  assert.deepEqual([bal.total, bal.paid, bal.remaining], [3000, 1000, 2000]);

  const over = await c.post(`/invoices/${id}/payments`, { amount: '2500', method: 'نقدی' });
  assert.equal(over.status, 422);
  assert.match(over.text_, /بیشتر است/);

  const ok = await c.post(`/invoices/${id}/payments`, { amount: '۲٬۰۰۰', method: 'کارت به کارت', paidAt: jalali.formatDate(new Date()), sendReceipt: '1' });
  assert.equal(ok.status, 302);
  bal = await db.payments.balance(id);
  assert.equal(bal.remaining, 0);
  const [[log]] = await db.pool.query("SELECT status, message FROM sms_log WHERE invoice_id = ? AND kind = 'receipt'", [id]);
  assert.equal(log.status, 'logged');
  assert.match(log.message, /۲٬۰۰۰/);
});

it('اقساط: پیش‌پرداخت بیشتر از جمع فاکتور رد می‌شود', async () => {
  const c = await new Client().login();
  const product = await db.products.create({ name: 'کالا پیش‌پرداخت', stock: 5, supplier: '', purchasePrice: 0, salePrice: 1000 });
  const customer = await db.customers.create({ name: 'م', phone: '09390000001' });
  const res = await c.post('/invoices', {
    customerMode: 'existing', customerId: customer.id, payment: 'غیرنقدی', prepayment: '5000', requestId: 'prepay-too-much-000001',
    items: JSON.stringify([{ productId: product.id, qty: 1 }])
  });
  assert.equal(res.status, 422);
  assert.equal(await stockOf(product.id), 5);
});

it('اقساط: فاکتور نقدی حساب اقساطی ندارد', async () => {
  const c = await new Client().login();
  const { product, customer } = await fixtures(5);
  const inv = await db.invoices.create({ customer: { id: customer.id }, lines: [{ productId: product.id, qty: 1, fee: 0 }] });
  const res = await c.post(`/invoices/${inv.id}/payments`, { amount: '100' });
  assert.equal(res.status, 302);
  const [rows] = await db.pool.query('SELECT * FROM payments WHERE invoice_id = ?', [inv.id]);
  assert.equal(rows.length, 0);
});

it('لینک پرداخت: صفحه عمومی، اعلام واریز مشتری، تأیید مدیر', async () => {
  const admin = await new Client().login();
  const { id, customer } = await creditInvoice(admin, { qty: 2 });
  assert.equal((await admin.post(`/invoices/${id}/pay-link`, {})).status, 302);
  const token = (await db.payments.balance(id)).payToken;
  assert.match(token, /^[A-Za-z0-9_-]{12}$/);

  const guest = new Client();
  // بدون شماره کارت، فرم اعلام واریز نمایش داده نمی‌شود
  const noCard = await guest.req('GET', `/p/${token}`);
  assert.match(noCard.text_, /اطلاعات پرداخت در دسترس نیست/);
  await require('../src/services/settings').save({ cardNumber: '6037990000000006', cardHolder: 'تست' });

  const page = await guest.req('GET', `/p/${token}`);
  assert.equal(page.status, 200);
  assert.match(page.text_, /6037 9900 0000 0006/);
  assert.ok(!page.text_.includes(customer.phone), 'شماره مشتری در صفحه عمومی نمایش داده نمی‌شود');
  assert.equal((await guest.req('GET', '/p/not-a-real-token')).status, 404);

  const csrfTok = page.text_.match(/name="_csrf" value="([^"]+)"/)[1];
  const bad = await guest.req('POST', `/p/${token}`, { form: { _csrf: csrfTok, amount: '9999999', reference: '1' } });
  assert.equal(bad.status, 422);
  const claim = await guest.req('POST', `/p/${token}`, { form: { _csrf: csrfTok, amount: '۱٬۵۰۰', reference: '۸۸۸۸', cardLast4: '1234' } });
  assert.equal(claim.status, 303);
  let bal = await db.payments.balance(id);
  assert.deepEqual([bal.paid, bal.pendingCount, bal.pendingAmount], [0, 1, 1500], 'تا تأیید، مانده تغییر نمی‌کند');

  const [[p]] = await db.pool.query("SELECT id FROM payments WHERE invoice_id = ? AND status = 'pending'", [id]);
  assert.equal((await admin.post(`/invoices/${id}/payments/${p.id}/confirm`, {})).status, 302);
  bal = await db.payments.balance(id);
  assert.deepEqual([bal.paid, bal.remaining, bal.pendingCount], [1500, 500, 0]);
  // تأیید دوباره همان واریز ممکن نیست
  await admin.post(`/invoices/${id}/payments/${p.id}/confirm`, {});
  assert.equal((await db.payments.balance(id)).paid, 1500);

  // لینک جدید، لینک قبلی را باطل می‌کند
  await admin.post(`/invoices/${id}/pay-link`, { regenerate: '1' });
  assert.equal((await guest.req('GET', `/p/${token}`)).status, 404);
});

it('پیامک یادآوری: لینک با PUBLIC_URL، و یادآوری گروهی تکراری در ۲۴ ساعت رد می‌شود', async () => {
  const c = await new Client().login();
  const { id } = await creditInvoice(c, { qty: 1 });
  assert.equal((await c.post(`/invoices/${id}/remind`, {})).status, 302);
  const [[log]] = await db.pool.query("SELECT status, message FROM sms_log WHERE invoice_id = ? AND kind = 'reminder'", [id]);
  assert.equal(log.status, 'logged');
  assert.match(log.message, /https:\/\/shop\.example\.ir\/p\/[A-Za-z0-9_-]{12}/);

  await c.post('/installments/remind', { ids: id });
  const [[{ n }]] = await db.pool.query("SELECT COUNT(*) AS n FROM sms_log WHERE invoice_id = ? AND kind = 'reminder'", [id]);
  assert.equal(n, 1, 'یادآوری دوم در ۲۴ ساعت ارسال نمی‌شود');
  const list = await c.req('GET', '/installments?status=all');
  assert.equal(list.status, 200);
});

it('هزینه‌ها و سود و زیان: محاسبه با قیمت خرید لحظه فروش', async () => {
  const c = await new Client().login();
  const now = jalali.toJalali(new Date());
  const bad = await c.post('/expenses', { title: 'اجاره', amount: '۱۰۰' });
  assert.equal(bad.status, 422);
  const ok = await c.post('/expenses', { title: 'اجاره تست', category: 'اجاره', amount: '۷۰', spentAt: jalali.formatDate(new Date()) });
  assert.equal(ok.status, 302);

  const before = await db.dashboard.periodSeries(require('../src/lib/period').resolvePeriod({ y: now.jy, m: now.jm }));
  const product = await db.products.create({ name: 'کالای سود', stock: 5, supplier: '', purchasePrice: 400, salePrice: 1000 });
  const customer = await db.customers.create({ name: 'خریدار سود', phone: '09391112233' });
  await db.invoices.create({ customer: { id: customer.id }, lines: [{ productId: product.id, qty: 2, fee: 0 }], discount: 100 });
  // تغییر بعدی قیمت خرید روی فاکتور قبلی اثری ندارد
  await db.products.update(product.id, { name: product.name, stock: 3, supplier: '', purchasePrice: 999, salePrice: 1000 });
  const after = await db.dashboard.periodSeries(require('../src/lib/period').resolvePeriod({ y: now.jy, m: now.jm }));
  assert.equal(after.totals.sales - before.totals.sales, 1900);
  assert.equal(after.totals.cogs - before.totals.cogs, 800);
  assert.equal(after.totals.grossProfit - before.totals.grossProfit, 1100);
  assert.ok(after.totals.expenses >= 70);

  for (const url of [`/reports/profit?y=${now.jy}`, `/expenses?y=${now.jy}&m=${now.jm}`, `/?y=${now.jy}&m=${now.jm}`, `/?y=${now.jy}`, '/settings']) {
    assert.equal((await c.req('GET', url)).status, 200, url);
  }
});

it('تنظیمات: اعتبارسنجی کارت و نمایش متن پایین فاکتور', async () => {
  const c = await new Client().login();
  const base = { storeName: 'فروشگاه تست', smsReminderText: 'یادآوری {amount}', smsReceiptText: 'رسید {amount}' };
  const bad = await c.post('/settings', { ...base, cardNumber: '6037990000000007' });
  assert.equal(bad.status, 422);
  const ok = await c.post('/settings', { ...base, cardNumber: '6037-9900-0000-0006', invoiceFooter: 'گارانتی ویژه تست' });
  assert.equal(ok.status, 302);
  const { id } = await creditInvoice(c, { qty: 1 });
  const page = await c.req('GET', `/invoices/${id}`);
  assert.match(page.text_, /گارانتی ویژه تست/);
  assert.match(page.text_, /فروشگاه تست/);
});
