require('dotenv').config();
const express = require('express');
const session = require('express-session');
const methodOverride = require('method-override');
const path = require('path');
const db = require('./db');

const app = express();
const PORT = process.env.PORT || 3000;

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.use(express.static(path.join(__dirname, 'public')));
app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(methodOverride('_method'));

app.use(session({
  secret: process.env.SESSION_SECRET || 'jelveh-secret',
  resave: false,
  saveUninitialized: false,
  cookie: { maxAge: 1000 * 60 * 60 * 12 }
}));

// ---------- helpers ----------
function faNum(n) {
  if (n === null || n === undefined || n === '') return '—';
  return Number(n).toLocaleString('fa-IR');
}
function faMoney(n) {
  if (n === null || n === undefined || n === '') return '—';
  return Number(n).toLocaleString('fa-IR') + ' تومان';
}
function faDate(iso) {
  try {
    return new Intl.DateTimeFormat('fa-IR', { dateStyle: 'long', timeStyle: 'short' }).format(new Date(iso));
  } catch { return iso; }
}
function faDateOnly(iso) {
  try {
    return new Intl.DateTimeFormat('fa-IR', { dateStyle: 'long' }).format(new Date(iso));
  } catch { return iso; }
}
app.locals.faNum = faNum;
app.locals.faMoney = faMoney;
app.locals.faDate = faDate;
app.locals.faDateOnly = faDateOnly;
// JSON امن برای تزریق در <script>: بستن تگ اسکریپت با </script> داخل دیتا خنثی می‌شود
app.locals.safeJson = o => JSON.stringify(o == null ? null : o).replace(/</g, '\\u003c');
app.locals.store = {
  name: process.env.STORE_NAME || 'فروشگاه لوازم خانگی جلوه',
  phone: process.env.STORE_PHONE || '',
  address: process.env.STORE_ADDRESS || ''
};

app.use((req, res, next) => {
  res.locals.user = req.session.user || null;
  res.locals.flash = req.session.flash || null;
  delete req.session.flash;
  res.locals.currentPath = req.path;
  next();
});

function setFlash(req, type, text) { req.session.flash = { type, text }; }
// عددخوان امن: ارقام فارسی/عربی و جداکننده هزارگان را هم می‌فهمد
function numFa(v) {
  const s = String(v == null ? '' : v)
    .replace(/[۰-۹]/g, d => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d))
    .replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d))
    .replace(/[٬,﹐\s]/g, '');
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}
function requireAuth(req, res, next) {
  if (req.session.user) return next();
  return res.redirect('/login');
}
// wrapper برای روت‌های async
const ah = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// ---------- Auth ----------
app.get('/login', (req, res) => {
  if (req.session.user) return res.redirect('/');
  res.render('login', { title: 'ورود به سیستم' });
});

app.post('/login', (req, res) => {
  const { username, password } = req.body;
  const U = process.env.ADMIN_USERNAME, P = process.env.ADMIN_PASSWORD;
  if (U && P && username === U && password === P) {
    req.session.user = { username };
    setFlash(req, 'success', 'خوش آمدید! با موفقیت وارد شدید.');
    return res.redirect('/');
  }
  res.render('login', { title: 'ورود به سیستم', error: 'نام کاربری یا رمز عبور اشتباه است.' });
});

app.post('/logout', (req, res) => {
  req.session.destroy(() => res.redirect('/login'));
});

// ---------- Dashboard ----------
app.get('/', requireAuth, ah(async (req, res) => {
  const [stats, lowStock, recent, daily, top, stock] = await Promise.all([
    db.getStats(), db.getLowStock(), db.getRecentInvoices(8),
    db.salesDaily(30), db.topProducts(6, 30), db.stockOverview(8)
  ]);
  res.render('dashboard', { title: 'داشبورد', stats, lowStock, recent, daily, top, stock });
}));

// ---------- Products ----------
app.get('/products', requireAuth, ah(async (req, res) => {
  const products = await db.listProducts(req.query.q || '');
  res.render('products/index', { title: 'مدیریت کالاها', products, q: req.query.q || '' });
}));

app.get('/products/new', requireAuth, (req, res) => {
  res.render('products/form', { title: 'افزودن کالای جدید', product: {}, formAction: '/products', method: 'POST' });
});

app.post('/products', requireAuth, ah(async (req, res) => {
  const { name, stock, supplier, purchasePrice, salePrice } = req.body;
  if (!name || !name.trim()) { setFlash(req, 'error', 'نام کالا الزامی است.'); return res.redirect('/products/new'); }
  await db.createProduct({
    name: name.trim(),
    stock: Math.max(0, Math.floor(numFa(stock))),
    supplier: (supplier || '').trim(),
    purchasePrice: Math.max(0, numFa(purchasePrice)),
    salePrice: Math.max(0, numFa(salePrice))
  });
  setFlash(req, 'success', 'کالا با موفقیت ثبت شد.');
  res.redirect('/products');
}));

app.get('/products/:id/edit', requireAuth, ah(async (req, res) => {
  const product = await db.getProduct(req.params.id);
  if (!product) { setFlash(req, 'error', 'کالا یافت نشد.'); return res.redirect('/products'); }
  res.render('products/form', { title: 'ویرایش کالا', product, formAction: '/products/' + product.id + '?_method=PUT', method: 'POST' });
}));

app.put('/products/:id', requireAuth, ah(async (req, res) => {
  const product = await db.getProduct(req.params.id);
  if (!product) { setFlash(req, 'error', 'کالا یافت نشد.'); return res.redirect('/products'); }
  const { name, stock, supplier, purchasePrice, salePrice } = req.body;
  await db.updateProduct(req.params.id, {
    name: (name || '').trim() || product.name,
    stock: Math.max(0, Math.floor(numFa(stock))),
    supplier: (supplier || '').trim(),
    purchasePrice: Math.max(0, numFa(purchasePrice)),
    salePrice: Math.max(0, numFa(salePrice))
  });
  setFlash(req, 'success', 'کالا با موفقیت ویرایش شد.');
  res.redirect('/products');
}));

app.delete('/products/:id', requireAuth, ah(async (req, res) => {
  await db.deleteProduct(req.params.id);
  setFlash(req, 'success', 'کالا حذف شد.');
  res.redirect('/products');
}));

// ---------- Customers ----------
app.get('/customers', requireAuth, ah(async (req, res) => {
  const [customers, counts] = await Promise.all([
    db.listCustomers(req.query.q || ''), db.getInvoiceCounts()
  ]);
  res.render('customers/index', { title: 'مدیریت مشتریان', customers, q: req.query.q || '', counts });
}));

app.get('/customers/new', requireAuth, (req, res) => {
  res.render('customers/form', { title: 'افزودن مشتری جدید', customer: {}, formAction: '/customers', method: 'POST' });
});

app.post('/customers', requireAuth, ah(async (req, res) => {
  const { name, phone, nationalId, address, notes } = req.body;
  if (!name || !name.trim() || !phone || !phone.trim()) {
    setFlash(req, 'error', 'نام و شماره تماس مشتری الزامی است.');
    return res.redirect('/customers/new');
  }
  if (await db.phoneTaken(phone.trim())) {
    setFlash(req, 'error', 'مشتری با این شماره تماس قبلاً ثبت شده است.');
    return res.redirect('/customers');
  }
  const customer = await db.createCustomer({
    name: name.trim(), phone: phone.trim(),
    nationalId: (nationalId || '').trim(), address: (address || '').trim(), notes: (notes || '').trim()
  });
  setFlash(req, 'success', 'مشتری با موفقیت ثبت شد.');
  if (req.body.redirect === 'invoice') return res.redirect('/invoices/new?customerId=' + customer.id);
  res.redirect('/customers');
}));

app.get('/customers/:id/edit', requireAuth, ah(async (req, res) => {
  const customer = await db.getCustomer(req.params.id);
  if (!customer) { setFlash(req, 'error', 'مشتری یافت نشد.'); return res.redirect('/customers'); }
  res.render('customers/form', { title: 'ویرایش مشتری', customer, formAction: '/customers/' + customer.id + '?_method=PUT', method: 'POST' });
}));

app.put('/customers/:id', requireAuth, ah(async (req, res) => {
  const customer = await db.getCustomer(req.params.id);
  if (!customer) { setFlash(req, 'error', 'مشتری یافت نشد.'); return res.redirect('/customers'); }
  const { name, phone, nationalId, address, notes } = req.body;
  if (phone && phone.trim() !== customer.phone && await db.phoneTaken(phone.trim(), req.params.id)) {
    setFlash(req, 'error', 'این شماره تماس متعلق به مشتری دیگری است.');
    return res.redirect('/customers');
  }
  await db.updateCustomer(req.params.id, {
    name: (name || '').trim() || customer.name,
    phone: (phone || '').trim() || customer.phone,
    nationalId: (nationalId || '').trim(), address: (address || '').trim(), notes: (notes || '').trim()
  });
  setFlash(req, 'success', 'مشتری با موفقیت ویرایش شد.');
  res.redirect('/customers');
}));

app.delete('/customers/:id', requireAuth, ah(async (req, res) => {
  await db.deleteCustomer(req.params.id);
  setFlash(req, 'success', 'مشتری حذف شد.');
  res.redirect('/customers');
}));

// API: find customer by phone
app.get('/api/customers/search', requireAuth, ah(async (req, res) => {
  const phone = (req.query.phone || '').trim();
  if (!phone) return res.json({ found: false });
  const customer = await db.findCustomerByPhone(phone);
  if (!customer) return res.json({ found: false });
  res.json({ found: true, customer });
}));

// API: products list (for invoice page)
app.get('/api/products', requireAuth, ah(async (req, res) => {
  res.json(await db.listProductsBrief());
}));

// ---------- Invoices ----------
app.get('/invoices', requireAuth, ah(async (req, res) => {
  const invoices = await db.listInvoices();
  res.render('invoices/index', { title: 'فاکتورها', invoices });
}));

app.get('/invoices/new', requireAuth, ah(async (req, res) => {
  const [products, customers] = await Promise.all([db.listProductsBrief(), db.listCustomers('')]);
  res.render('invoices/new', {
    title: 'صدور فاکتور جدید',
    products, customers,
    preselected: req.query.customerId || ''
  });
}));

app.post('/invoices', requireAuth, ah(async (req, res) => {
  const { customerId, newCustomer } = req.body;
  let { items } = req.body;
  try {
    if (typeof items === 'string') items = JSON.parse(items);
  } catch { items = []; }
  if (!Array.isArray(items)) items = items ? [items] : [];

  // تعیین مشتری (موجود یا ثبت جدید در همان صفحه)
  let customer = customerId ? await db.getCustomer(customerId) : null;
  if (!customer && newCustomer && (newCustomer.name || newCustomer.phone)) {
    if (!newCustomer.name || !newCustomer.phone) {
      setFlash(req, 'error', 'برای مشتری جدید، نام و شماره تماس الزامی است.');
      return res.redirect('/invoices/new');
    }
    customer = await db.findCustomerByPhone(String(newCustomer.phone).trim());
    if (!customer) {
      try {
        customer = await db.createCustomer({
          name: String(newCustomer.name).trim(),
          phone: String(newCustomer.phone).trim(),
          nationalId: String(newCustomer.nationalId || '').trim(),
          address: String(newCustomer.address || '').trim(),
          notes: String(newCustomer.notes || '').trim()
        });
      } catch (e) {
        if (e.code === 'ER_DUP_ENTRY') customer = await db.findCustomerByPhone(String(newCustomer.phone).trim());
        else throw e;
      }
    }
  }
  if (!customer) {
    setFlash(req, 'error', 'لطفاً مشتری را انتخاب کنید یا مشتری جدید ثبت کنید.');
    return res.redirect('/invoices/new');
  }

  const lines = items
    .map(it => ({ productId: it.productId, qty: Math.max(0, Math.floor(numFa(it.qty))), fee: Math.max(0, numFa(it.fee)) }))
    .filter(l => l.productId && l.qty > 0);
  if (lines.length === 0) {
    setFlash(req, 'error', 'حداقل یک کالا با تعداد معتبر انتخاب کنید.');
    return res.redirect('/invoices/new?customerId=' + customer.id);
  }
  const payment = req.body.payment === 'غیرنقدی' ? 'غیرنقدی' : 'نقدی';
  if (payment === 'نقدی') lines.forEach(l => { l.fee = 0; }); // کارمزد فقط برای فروش غیرنقدی

  try {
    const invoice = await db.createInvoice(customer, lines, {
      discount: Math.max(0, numFa(req.body.discount)),
      payment,
      notes: String(req.body.invoiceNotes || '').trim().slice(0, 1000)
    });
    setFlash(req, 'success', `فاکتور شماره ${invoice.number} با موفقیت ثبت شد و موجودی کسر گردید.`);
    res.redirect('/invoices/' + invoice.id);
  } catch (e) {
    setFlash(req, 'error', e.message || 'خطا در ثبت فاکتور.');
    res.redirect('/invoices/new?customerId=' + customer.id);
  }
}));

app.get('/invoices/:id', requireAuth, ah(async (req, res) => {
  const invoice = await db.getInvoice(req.params.id);
  if (!invoice) { setFlash(req, 'error', 'فاکتور یافت نشد.'); return res.redirect('/invoices'); }
  res.render('invoices/show', { title: 'مشاهده فاکتور ' + invoice.number, invoice, printMode: false });
}));

app.get('/invoices/:id/print', requireAuth, ah(async (req, res) => {
  const invoice = await db.getInvoice(req.params.id);
  if (!invoice) { setFlash(req, 'error', 'فاکتور یافت نشد.'); return res.redirect('/invoices'); }
  res.render('invoices/show', { title: 'چاپ فاکتور ' + invoice.number, invoice, printMode: true });
}));

app.delete('/invoices/:id', requireAuth, ah(async (req, res) => {
  const invoice = await db.getInvoice(req.params.id);
  if (invoice) {
    await db.deleteInvoice(req.params.id);
    setFlash(req, 'success', 'فاکتور حذف و موجودی کالاها بازگردانده شد.');
  }
  res.redirect('/invoices');
}));

// ---------- error handler ----------
app.use((err, req, res, next) => {
  console.error('خطای سرور:', err);
  try {
    setFlash(req, 'error', 'خطای غیرمنتظره: ' + (err.message || 'نامشخص'));
    if (req.path.startsWith('/api')) return res.status(500).json({ error: err.message });
    return res.redirect('back');
  } catch (e) { next(err); }
});

db.init()
  .then(() => app.listen(PORT, () => console.log(`🚀 جلوه (MySQL) | http://localhost:${PORT}`)))
  .catch(e => { console.error('❌ اتصال به MySQL ناموفق بود:', e.message); process.exit(1); });
