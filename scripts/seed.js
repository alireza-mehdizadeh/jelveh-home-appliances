'use strict';
// سید دیتای نمایشی — کالاها، مشتریان و فاکتورهای ۶۰ روز اخیر
// اجرا: npm run seed            (فقط روی دیتابیس خالی)
//        npm run seed:fresh      (پاک‌سازی کامل جداول و سید از نو)
const config = require('../src/config');
const db = require('../src/db');
const { computeTotals } = require('../src/lib/invoice-calc');
const { toFaDigits } = require('../src/lib/normalize');

const FRESH = process.argv.includes('--fresh');
const FORCE = process.argv.includes('--force');

const rnd = (a, b) => Math.floor(Math.random() * (b - a + 1)) + a;
const pick = arr => arr[Math.floor(Math.random() * arr.length)];

/** کد ملی ۱۰ رقمی معتبر (با رقم کنترل درست) */
function nationalCode() {
  const d = Array.from({ length: 9 }, () => rnd(0, 9));
  const sum = d.reduce((s, x, i) => s + x * (10 - i), 0) % 11;
  return d.join('') + String(sum < 2 ? sum : 11 - sum);
}

const PRODUCTS = [
  ['یخچال فریزر امرسان ۲۲ فوت', 'نمایندگی امرسان', 24500000, 27900000],
  ['یخچال ساید ال‌جی ۳۰ فوت', 'بازار امین‌حضور', 58000000, 64500000],
  ['ماشین لباسشویی سامسونگ ۹ کیلویی', 'نمایندگی سامسونگ', 26800000, 29900000],
  ['ماشین لباسشویی پاکشوما ۸ کیلویی', 'کارخانه پاکشوما', 15200000, 17800000],
  ['ماشین ظرفشویی بوش ۱۴ نفره', 'بازار امین‌حضور', 39000000, 43500000],
  ['اجاق گاز فردار اخوان ۵ شعله', 'نمایندگی اخوان', 12800000, 14900000],
  ['اجاق گاز صفحه‌ای داتیس ۵ شعله', 'بازار شوش', 8400000, 9900000],
  ['هود آشپزخانه اخوان مورب', 'نمایندگی اخوان', 6200000, 7400000],
  ['فر توکار بوش سری ۸', 'بازار امین‌حضور', 31000000, 34900000],
  ['مایکروویو پاناسونیک ۳۲ لیتری', 'بازار جمهوری', 11500000, 13200000],
  ['جاروبرقی بوش ۲۲۰۰ وات', 'نمایندگی بوش', 5900000, 6900000],
  ['جاروبرقی پارس‌خزر سطلی', 'کارخانه پارس‌خزر', 3400000, 4200000],
  ['تلویزیون ال‌ای‌دی سام ۵۵ اینچ', 'نمایندگی سام', 18900000, 21500000],
  ['تلویزیون ال‌ای‌دی ایکس‌ویژن ۵۰ اینچ', 'کارخانه ایکس‌ویژن', 16400000, 18900000],
  ['کولر گازی ایران‌رادیاتور ۲۴ هزار', 'نمایندگی ایران‌رادیاتور', 32500000, 36900000],
  ['کولر آبی آبسال ۷۰۰۰', 'کارخانه آبسال', 9800000, 11500000],
  ['پنکه ایستاده پارس‌خزر', 'بازار شوش', 2100000, 2600000],
  ['بخاری گازی نیک‌کالا', 'بازار شوش', 4600000, 5400000],
  ['آبگرمکن دیواری بوتان', 'نمایندگی بوتان', 7800000, 9100000],
  ['غذاساز فیلیپس چندکاره', 'بازار جمهوری', 8900000, 10400000],
  ['چرخ گوشت پارس‌خزر', 'کارخانه پارس‌خزر', 4300000, 5100000],
  ['اتو بخار تفال', 'بازار جمهوری', 3600000, 4300000],
  ['قهوه‌ساز نسپرسو', 'بازار امین‌حضور', 13500000, 15600000],
  ['سرخ‌کن بدون روغن فیلیپس', 'بازار جمهوری', 9800000, 11400000]
];

const FIRST = ['علی', 'رضا', 'محمد', 'حسین', 'مهدی', 'امیر', 'سارا', 'مریم', 'فاطمه', 'زهرا', 'نگار', 'الهام', 'حمید', 'جواد', 'اکبر', 'مجید', 'ناصر', 'بهروز', 'کامران', 'شهرام', 'لیلا', 'نرگس'];
const LAST = ['محمدی', 'احمدی', 'رضایی', 'کریمی', 'حسینی', 'موسوی', 'جعفری', 'صادقی', 'عزیزی', 'کاظمی', 'نعمتی', 'شریفی', 'قاسمی', 'رحیمی', 'فرهادی', 'نجفی', 'مرادی', 'حیدری'];
const HOOD = ['تهران، نارمک، خیابان فرجام', 'تهران، سعادت‌آباد، بلوار دریا', 'تهران، پیروزی، خیابان نبرد', 'تهران، صادقیه، بلوار فردوس', 'کرج، گوهردشت، خیابان اصلی', 'تهران، شهرری، خیابان فداییان اسلام', 'تهران، پونک، بلوار میرزابابایی', 'تهران، افسریه، خیابان ۱۵ متری اول', 'تهران، ولنجک، خیابان یمن', 'کرج، مهرشهر، بلوار ارم'];
const NOTES = ['', '', '', 'مشتری ثابت فروشگاه', 'خرید جهیزیه', 'پرداخت مرحله‌ای', 'معرفی از طرف آقای کریمی', 'ارسال با پیک'];

/** پیش‌پرداخت و چند قسط تصادفی برای فاکتور غیرنقدی (بعضی تسویه، بعضی باز، یکی در انتظار تأیید) */
let pendingSeeded = false;
async function seedPayments(q, invoiceId, total, createdAt, now) {
  const ins = (amount, method, paidAt, status = 'confirmed', source = 'admin', reference = '', note = '') => q(
    `INSERT INTO payments (id, invoice_id, amount, method, reference, note, status, source, paid_at, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?)`, [db.uid('pay'), invoiceId, amount, method, reference, note, status, source, paidAt, paidAt]);
  let paid = 0;
  if (Math.random() < 0.7) {
    paid = Math.round((total * pick([0.2, 0.3, 0.5])) / 100000) * 100000;
    if (paid > 0) await ins(paid, 'نقدی', createdAt, 'confirmed', 'invoice', '', 'پیش‌پرداخت هنگام صدور فاکتور');
  }
  const settle = Math.random() < 0.3;
  for (let k = rnd(0, 3); k > 0 && paid < total; k--) {
    const at = new Date(createdAt.getTime() + rnd(3, 25) * 86400000 * (4 - k));
    if (at > now) break;
    const amount = settle && k === 1 ? total - paid : Math.min(total - paid, Math.round((total * pick([0.1, 0.15, 0.2])) / 100000) * 100000);
    if (amount <= 0) break;
    await ins(amount, pick(['کارت به کارت', 'نقدی', 'کارتخوان']), at, 'confirmed', 'admin', String(rnd(100000, 999999)));
    paid += amount;
  }
  if (!pendingSeeded && paid < total) {
    pendingSeeded = true;
    await ins(Math.min(total - paid, 5000000), 'کارت به کارت', new Date(now.getTime() - 3600000), 'pending', 'link', String(rnd(10000000, 99999999)), 'واریزکننده: نمونه — ۴ رقم آخر کارت: ۱۲۳۴');
  }
}

async function main() {
  if (config.isProd && !FORCE) {
    console.error('❌ اجرای سید در production مجاز نیست (برای اجرای عمدی: --force).');
    process.exitCode = 1;
    return;
  }
  await db.init();
  const q = (sql, p) => db.pool.query(sql, p);

  if (FRESH) {
    console.log(`پاک‌سازی جداول دیتابیس «${config.db.database}»...`);
    await db.withTransaction(async conn => {
      await conn.query('DELETE FROM payments');
      await conn.query('DELETE FROM sms_log');
      await conn.query('DELETE FROM expenses');
      await conn.query('DELETE FROM invoice_items');
      await conn.query('DELETE FROM invoices');
      await conn.query('DELETE FROM products');
      await conn.query('DELETE FROM customers');
      await conn.query("UPDATE settings SET v = '1000' WHERE k = 'invoiceNo'");
    });
  } else {
    const [[c]] = await q('SELECT (SELECT COUNT(*) FROM products) + (SELECT COUNT(*) FROM customers) + (SELECT COUNT(*) FROM invoices) AS c');
    if (Number(c.c) > 0) {
      console.log('دیتابیس خالی نیست؛ برای شروع تازه: npm run seed:fresh');
      return;
    }
  }

  console.log('ثبت مشتریان...');
  const usedPhones = new Set();
  const customers = [];
  for (let i = 0; i < 22; i++) {
    let phone;
    do { phone = '09' + rnd(10, 39) + String(rnd(1000000, 9999999)); } while (usedPhones.has(phone));
    usedPhones.add(phone);
    const c = await db.customers.create({
      name: pick(FIRST) + ' ' + pick(LAST),
      phone,
      nationalId: nationalCode(),
      address: `${pick(HOOD)}، پلاک ${toFaDigits(rnd(2, 180))}، واحد ${toFaDigits(rnd(1, 20))}`,
      notes: pick(NOTES)
    });
    customers.push(c);
  }

  console.log('ثبت کالاها...');
  const products = [];
  for (const [name, supplier, purchasePrice, salePrice] of PRODUCTS) {
    products.push(await db.products.create({ name, supplier, purchasePrice, salePrice, stock: rnd(0, 15) }));
  }

  console.log('ثبت فاکتورها...');
  const [[s]] = await q("SELECT v FROM settings WHERE k = 'invoiceNo'");
  let number = Number(s.v);
  const now = new Date();
  for (let n = 0; n < 70; n++) {
    const daysAgo = Math.floor(Math.pow(Math.random(), 1.4) * 60); // تراکم بیشتر در روزهای اخیر
    const createdAt = new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo, rnd(9, 21), rnd(0, 59));
    if (createdAt > now) createdAt.setTime(now.getTime() - rnd(1, 120) * 60000);
    const cust = pick(customers);
    const payment = Math.random() < 0.7 ? 'نقدی' : 'غیرنقدی';
    const feeEach = payment === 'غیرنقدی' && Math.random() < 0.45 ? pick([50000, 100000, 150000, 200000, 300000]) : 0;

    const chosen = new Set();
    const lines = [];
    for (let k = rnd(1, 4); k > 0; k--) {
      let p;
      do { p = pick(products); } while (chosen.has(p.id));
      chosen.add(p.id);
      lines.push({ productId: p.id, productName: p.name, qty: rnd(1, 3), unitPrice: p.salePrice, unitCost: p.purchasePrice, fee: feeEach });
    }
    const gross = computeTotals(lines, 0).total;
    const pct = Math.random() < 0.4 ? pick([3, 5, 7, 10]) : 0;
    const totals = computeTotals(lines, Math.round((gross * pct) / 100 / 1000) * 1000);

    number++;
    const id = db.uid('inv');
    await q(`INSERT INTO invoices (id, number, customer_id, customer_name, customer_phone, customer_national_id, customer_address,
               customer_notes, discount, total, payment, notes, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [id, number, cust.id, cust.name, cust.phone, cust.nationalId, cust.address, cust.notes,
        totals.discount, totals.total, payment, Math.random() < 0.25 ? 'تسویه در دو مرحله' : '', createdAt]);
    for (const l of totals.lines) {
      await q('INSERT INTO invoice_items (invoice_id, product_id, product_name, qty, unit_price, unit_cost, fee, line_total) VALUES (?,?,?,?,?,?,?,?)',
        [id, l.productId, l.productName, l.qty, l.unitPrice, l.unitCost, l.fee, l.lineTotal]);
    }
    if (payment === 'غیرنقدی') await seedPayments(q, id, totals.total, createdAt, now);
  }
  await q("UPDATE settings SET v = ? WHERE k = 'invoiceNo'", [String(number)]);

  console.log('ثبت هزینه‌ها...');
  for (let back = 0; back < 3; back++) {
    const base = new Date(now.getFullYear(), now.getMonth() - back, 1);
    const day = d => new Date(base.getFullYear(), base.getMonth(), d);
    const items = [
      ['اجاره مغازه', 'اجاره', 45000000, day(1)],
      ['حقوق فروشنده', 'حقوق و دستمزد', 28000000, day(2)],
      ['قبض برق و گاز', 'قبوض (آب، برق، گاز، تلفن)', rnd(15, 40) * 100000, day(rnd(5, 20))],
      ['کرایه حمل بار', 'حمل و نقل', rnd(20, 80) * 100000, day(rnd(3, 25))]
    ];
    if (Math.random() < 0.6) items.push(['تبلیغات اینستاگرام', 'تبلیغات', rnd(30, 90) * 100000, day(rnd(1, 25))]);
    for (const [title, category, amount, spentAt] of items) {
      if (spentAt > now) continue;
      await db.expenses.create({ title, category, amount, spentAt, notes: '' });
    }
  }

  const [[st]] = await q('SELECT (SELECT COUNT(*) FROM products) p, (SELECT COUNT(*) FROM customers) c, (SELECT COUNT(*) FROM invoices) i, COALESCE((SELECT SUM(total) FROM invoices),0) s');
  console.log(`تمام شد: ${st.p} کالا، ${st.c} مشتری، ${st.i} فاکتور — جمع فروش ${Number(st.s).toLocaleString('fa-IR')} تومان`);
}

main()
  .catch(err => { console.error('خطا در سید:', err.message); process.exitCode = 1; })
  .finally(() => db.close());
