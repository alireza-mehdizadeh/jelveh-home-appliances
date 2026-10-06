// سید دیتای نمایشی فروشگاه جلوه — کالاها، مشتریان و فاکتورهای ۶۰ روز اخیر
// اجرا: npm run seed            (افزودن به دیتای موجود)
//        npm run seed -- --fresh (پاک‌سازی کامل و سید از نو)
require('dotenv').config();
const mysql = require('mysql2/promise');

const FRESH = process.argv.includes('--fresh');
const rnd = (a, b) => Math.floor(Math.random() * (b - a + 1)) + a;
const pick = arr => arr[Math.floor(Math.random() * arr.length)];
const pad = n => String(n).padStart(2, '0');
const uid = p => p + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 9);
const dt = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:00`;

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
  ['سرخ‌کن بدون روغن فیلیپس', 'بازار جمهوری', 9800000, 11400000],
];

const FIRST = ['علی', 'رضا', 'محمد', 'حسین', 'مهدی', 'امیر', 'سارا', 'مریم', 'فاطمه', 'زهرا', 'نگار', 'الهام', 'حمید', 'جواد', 'اکبر', 'مجید', 'ناصر', 'بهروز', 'کامران', 'شهرام', 'لیلا', 'نرگس'];
const LAST = ['محمدی', 'احمدی', 'رضایی', 'کریمی', 'حسینی', 'موسوی', 'جعفری', 'صادقی', 'عزیزی', 'کاظمی', 'نعمتی', 'شریفی', 'قاسمی', 'رحیمی', 'فرهادی', 'نجفی', 'مرادی', 'حیدری'];
const HOOD = ['تهران، نارمک، خیابان فرجام', 'تهران، سعادت‌آباد، بلوار دریا', 'تهران، پیروزی، خیابان نبرد', 'تهران، صادقیه، بلوار فردوس', 'کرج، گوهردشت، خیابان اصلی', 'تهران، شهرری، خیابان فداییان اسلام', 'تهران، پونک، بلوار میرزابابایی', 'تهران، افسریه، خیابان ۱۵ متری اول', 'تهران، ولنجک، خیابان یمن', 'کرج، مهرشهر، بلوار ارم'];
const NOTES = ['', '', '', 'مشتری ثابت فروشگاه', 'خرید جهیزیه', 'پرداخت مرحله‌ای', 'معرفی از طرف آقای کریمی', 'ارسال با پیک'];

(async () => {
  const pool = mysql.createPool({
    host: process.env.DB_HOST || '127.0.0.1', port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'root', password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'jelveh', charset: 'utf8mb4_unicode_ci', decimalNumbers: true
  });
  const q = (sql, p) => pool.query(sql, p);

  // اطمینان از وجود ستون کارمزد (اگر سید قبل از اجرای سرور اجرا شود)
  const [cols] = await q(`SELECT 1 AS x FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'invoice_items' AND COLUMN_NAME = 'fee'`);
  if (!cols.length) await q(`ALTER TABLE invoice_items ADD COLUMN fee DECIMAL(18,0) NOT NULL DEFAULT 0`);

  if (FRESH) {
    console.log('پاک‌سازی جداول...');
    await q(`SET FOREIGN_KEY_CHECKS=0`);
    for (const t of ['invoice_items', 'invoices', 'products', 'customers']) await q(`TRUNCATE TABLE \`${t}\``);
    await q(`SET FOREIGN_KEY_CHECKS=1`);
    await q(`UPDATE settings SET v='1000' WHERE k='invoiceNo'`);
  } else {
    const [[c]] = await q(`SELECT (SELECT COUNT(*) FROM products)+(SELECT COUNT(*) FROM customers)+(SELECT COUNT(*) FROM invoices) AS c`);
    if (Number(c.c) > 0) { console.log('دیتابیس خالی نیست. برای شروع تازه از --fresh استفاده کنید. خروج.'); await pool.end(); return; }
  }

  // ---- مشتریان ----
  console.log('ثبت مشتریان...');
  const usedPhones = new Set();
  const customers = [];
  for (let i = 0; i < 22; i++) {
    let phone;
    do { phone = '09' + rnd(10, 39) + String(rnd(1000000, 9999999)); } while (usedPhones.has(phone));
    usedPhones.add(phone);
    const c = {
      id: uid('c'), name: pick(FIRST) + ' ' + pick(LAST), phone,
      nationalId: '0' + String(rnd(100000000, 799999999)),
      address: pick(HOOD) + '، پلاک ' + rnd(2, 180) + '، واحد ' + rnd(1, 20),
      notes: pick(NOTES)
    };
    customers.push(c);
    await q(`INSERT INTO customers (id,name,phone,national_id,address,notes) VALUES (?,?,?,?,?,?)`,
      [c.id, c.name, c.phone, c.nationalId, c.address, c.notes]);
  }

  // ---- کالاها ----
  console.log('ثبت کالاها...');
  const productIds = [];
  for (let i = 0; i < PRODUCTS.length; i++) {
    const [name, supplier, buy, sale] = PRODUCTS[i];
    const pid = uid('p');
    productIds.push(pid);
    await q(`INSERT INTO products (id,name,stock,supplier,purchase_price,sale_price) VALUES (?,?,?,?,?,?)`,
      [pid, name, rnd(0, 15), supplier, buy, sale]);
  }

  // ---- فاکتورها (۶۰ روز اخیر) ----
  console.log('ثبت فاکتورها...');
  const [[s]] = await q(`SELECT v FROM settings WHERE k='invoiceNo'`);
  let number = Number(s.v);
  const now = new Date();
  const N = 70;
  for (let n = 0; n < N; n++) {
    const daysAgo = Math.floor(Math.pow(Math.random(), 1.4) * 60); // تراکم بیشتر در روزهای اخیر
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo, rnd(9, 21), rnd(0, 59));
    const cust = pick(customers);
    const lineCount = rnd(1, 4);
    const chosen = new Set();
    const lines = [];
    for (let k = 0; k < lineCount; k++) {
      let idx; do { idx = rnd(0, PRODUCTS.length - 1); } while (chosen.has(idx));
      chosen.add(idx);
      const qty = rnd(1, 3);
      lines.push({ idx, qty });
    }
    const subtotal = lines.reduce((t, l) => t + l.qty * PRODUCTS[l.idx][3], 0);
    const payment = Math.random() < 0.7 ? 'نقدی' : 'غیرنقدی';
    // کارمزد برای بخشی از فروش‌های غیرنقدی
    const withFee = payment === 'غیرنقدی' && Math.random() < 0.45;
    const feeEach = withFee ? pick([50000, 100000, 150000, 200000, 300000]) : 0;
    lines.forEach(l => { l.fee = feeEach; });
    const feeTotal = lines.reduce((t, l) => t + l.qty * l.fee, 0);
    const hasDisc = Math.random() < 0.4;
    const pct = hasDisc ? pick([3, 5, 7, 10]) : 0;
    const discount = Math.round((subtotal + feeTotal) * pct / 100 / 1000) * 1000;
    const total = subtotal + feeTotal - discount;
    number++;
    const id = uid('inv');
    await q(`INSERT INTO invoices (id,number,customer_id,customer_name,customer_phone,customer_national_id,customer_address,customer_notes,discount,total,payment,notes,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [id, number, cust.id, cust.name, cust.phone, cust.nationalId, cust.address, cust.notes,
        discount, total, payment, Math.random() < 0.25 ? 'تسویه در دو مرحله' : '', dt(d)]);
    for (const l of lines) {
      const unit = PRODUCTS[l.idx][3];
      await q(`INSERT INTO invoice_items (invoice_id,product_id,product_name,qty,unit_price,fee,line_total) VALUES (?,?,?,?,?,?,?)`,
        [id, productIds[l.idx], PRODUCTS[l.idx][0], l.qty, unit, l.fee, l.qty * (unit + l.fee)]);
    }
  }
  await q(`UPDATE settings SET v=? WHERE k='invoiceNo'`, [String(number)]);

  const [[st]] = await q(`SELECT (SELECT COUNT(*) FROM products) p,(SELECT COUNT(*) FROM customers) c,(SELECT COUNT(*) FROM invoices) i,COALESCE((SELECT SUM(total) FROM invoices),0) s`);
  console.log(`تمام شد: ${st.p} کالا، ${st.c} مشتری، ${st.i} فاکتور — جمع فروش ${Number(st.s).toLocaleString('fa-IR')} تومان`);
  await pool.end();
})().catch(e => { console.error('خطا در سید:', e.message); process.exit(1); });
