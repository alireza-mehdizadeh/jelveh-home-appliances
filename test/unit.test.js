'use strict';
// تست‌های واحد منطق خالص (بدون نیاز به دیتابیس)
process.env.ADMIN_PHONES = process.env.ADMIN_PHONES || '09120000001';

const test = require('node:test');
const assert = require('node:assert/strict');
const n = require('../src/lib/normalize');
const v = require('../src/lib/validate');
const { computeTotals } = require('../src/lib/invoice-calc');
const { paginate, pageParam } = require('../src/lib/paginate');
const { safeEqual, hmac, randomDigits } = require('../src/lib/crypto');
const { icon } = require('../src/lib/icons');

test('normalize: ارقام فارسی/عربی و جداکننده‌ها', () => {
  assert.equal(n.toEnDigits('۰۹۱۲-٣٤٥'), '0912-345');
  assert.equal(n.toFaDigits('Tel 021'), 'Tel ۰۲۱');
  assert.equal(n.parseAmount('۲۸٬۵۰۰٬۰۰۰'), 28500000);
  assert.equal(n.parseAmount('1,200'), 1200);
  assert.equal(n.parseAmount(''), null);
  assert.ok(Number.isNaN(n.parseAmount('12a')));
  assert.ok(Number.isNaN(n.parseAmount('-5')));
  assert.ok(Number.isNaN(n.parseAmount('99999999999999999999')));
});

test('normalize: ورودی دست‌کاری‌شده (آرایه/شیء) به رشته خالی تبدیل می‌شود', () => {
  assert.equal(n.str(['a']), '');
  assert.equal(n.str({ a: 1 }), '');
  assert.equal(n.cleanText(['x']), '');
});

test('normalize: متن و تلفن', () => {
  assert.equal(n.cleanText('  علي   كريمي  '), 'علی کریمی');
  assert.equal(n.cleanMultiline('a  b\r\n\n\n\nc'), 'a b\n\nc');
  assert.equal(n.normalizePhone('۰۹۱۲ ۱۲۳-۴۵ ۶۷'), '09121234567');
  assert.equal(n.normalizePhone('0098 912 123 4567'), '+989121234567');
  assert.deepEqual(n.searchVariants('یخچال 22'), ['یخچال 22', 'یخچال ۲۲']);
  assert.equal(n.likeEscape('50%_off\\'), '50\\%\\_off\\\\');
});

test('validate: کد ملی', () => {
  assert.equal(v.isValidNationalCode('0499370899'), true);
  assert.equal(v.isValidNationalCode('0499370898'), false);
  assert.equal(v.isValidNationalCode('1111111111'), false);
  assert.equal(v.isValidNationalCode('12345'), false);
});

test('validate: کالا', () => {
  const ok = v.validateProduct({ name: ' یخچال ', stock: '۱۲', salePrice: '۲۸٬۵۰۰٬۰۰۰', purchasePrice: '' });
  assert.deepEqual(ok.errors, {});
  assert.deepEqual(ok.values, { name: 'یخچال', supplier: '', stock: 12, purchasePrice: 0, salePrice: 28500000 });

  const bad = v.validateProduct({ name: '', stock: '-1', salePrice: '0', purchasePrice: 'abc' });
  assert.deepEqual(Object.keys(bad.errors).sort(), ['name', 'purchasePrice', 'salePrice', 'stock']);
});

test('validate: مشتری', () => {
  const ok = v.validateCustomer({ name: 'رضا', phone: '۰۹۱۲۱۲۳۴۵۶۷', nationalId: '0499370899' });
  assert.deepEqual(ok.errors, {});
  assert.equal(ok.values.phone, '09121234567');

  const bad = v.validateCustomer({ name: '', phone: '12', nationalId: '0499370898' });
  assert.deepEqual(Object.keys(bad.errors).sort(), ['name', 'nationalId', 'phone']);
  assert.deepEqual(v.validateCustomer({ name: 'شرکت', phone: '02112345678', nationalId: '10100000000' }).errors, {}, 'شناسه ملی ۱۱ رقمی حقوقی مجاز است');
});

test('validate: اقلام فاکتور — ادغام تکراری‌ها و رد ورودی نامعتبر', () => {
  const merged = v.parseInvoiceItems(JSON.stringify([{ productId: 'p1', qty: 3, fee: '1000' }, { productId: 'p1', qty: '۲' }, { productId: 'p2', qty: 1 }]));
  assert.equal(merged.error, null);
  assert.deepEqual(merged.lines, [{ productId: 'p1', qty: 5, fee: 1000 }, { productId: 'p2', qty: 1, fee: 0 }]);
  assert.ok(v.parseInvoiceItems('[{"productId":"p1","qty":0}]').error);
  assert.ok(v.parseInvoiceItems('{"not":"array"}').error);
  assert.deepEqual(v.parseInvoiceItems('not json').lines, []);
});

test('invoice-calc: جمع، کارمزد و سقف تخفیف', () => {
  const lines = [{ qty: 2, unitPrice: 1000, fee: 100 }, { qty: 1, unitPrice: 500 }];
  const t = computeTotals(lines, 300);
  assert.equal(t.subtotal, 2500);
  assert.equal(t.feeTotal, 200);
  assert.equal(t.discount, 300);
  assert.equal(t.total, 2400);
  assert.deepEqual(t.lines.map(l => l.lineTotal), [2200, 500]);
  assert.equal(computeTotals(lines, 999999).total, 0, 'تخفیف بیش از جمع، سقف می‌خورد');
  assert.equal(computeTotals(lines, -50).discount, 0);
  assert.equal(computeTotals([{ qty: 1e6, unitPrice: 1e12 }]).safe, false);
});

test('paginate', () => {
  const p = paginate({ page: 5, pageSize: 10, total: 95, path: '/x', query: { q: 'a b' } });
  assert.equal(p.pages, 10);
  assert.equal(p.from, 41);
  assert.equal(p.to, 50);
  assert.equal(p.prev, '/x?q=a+b&page=4');
  assert.deepEqual(p.items.map(i => (i.gap ? '…' : i.n)), [1, '…', 4, 5, 6, '…', 10]);
  assert.equal(paginate({ page: 99, pageSize: 10, total: 5, path: '/x' }).page, 1);
  assert.equal(pageParam('۳'), 3);
  assert.equal(pageParam('-1'), 1);
  assert.equal(pageParam(['2']), 1);
});

test('crypto: مقایسه امن، HMAC و کد تصادفی', () => {
  assert.equal(safeEqual('abc', 'abc'), true);
  assert.equal(safeEqual('abc', 'abcd'), false);
  assert.match(hmac('k', 'v'), /^[0-9a-f]{64}$/);
  assert.notEqual(hmac('k', 'v'), hmac('k2', 'v'));
  for (let i = 0; i < 50; i++) assert.match(randomDigits(6), /^\d{6}$/);
});

test('normalize: موبایل ایران', () => {
  assert.equal(n.toMobile('۰۹۱۲۱۱۱۲۲۳۳'), '9121112233');
  assert.equal(n.toMobile('+98 912 111 2233'), '9121112233');
  assert.equal(n.toMobile('00989121112233'), '9121112233');
  assert.equal(n.toMobile('9121112233'), '9121112233');
  assert.equal(n.toMobile('02112345678'), null);
  assert.equal(n.toMobile('0992509723'), null);
  assert.equal(n.toMobile(''), null);
});

test('icons: SVG سمت سرور و خطا برای نام ناشناخته', () => {
  assert.match(icon('search', 'ico-sm'), /^<svg [^>]*class="ico-sm"[^>]*aria-hidden="true"/);
  assert.throws(() => icon('no-such-icon'));
});

// ---------------- v2: تاریخ شمسی، بانک، پیامک، بازه گزارش ----------------
const jalali = require('../src/lib/jalali');
const banking = require('../src/lib/banking');
const sms = require('../src/services/sms');
const { resolvePeriod, buckets, previousRange, change } = require('../src/lib/period');
const { faPct, faId } = require('../src/lib/format');

test('jalali: تبدیل، قالب و بازه ماه', () => {
  const d = jalali.parseDate('۱۴۰۵/۸/۱۴');
  assert.equal(d.getFullYear(), 2026);
  assert.equal(d.getMonth(), 10);
  assert.equal(d.getDate(), 5);
  assert.equal(jalali.formatDate(d), '۱۴۰۵/۰۸/۱۴');
  assert.equal(jalali.parseDate('1405-12-30'), null, 'اسفند ۱۴۰۵ کبیسه نیست');
  assert.equal(jalali.parseDate('abc'), null);
  const { start, end } = jalali.monthRange(1405, 12);
  assert.equal(jalali.formatDate(start), '۱۴۰۵/۱۲/۰۱');
  assert.equal(jalali.formatDate(end), '۱۴۰۶/۰۱/۰۱');
});

test('period: ماه، سال، پیش‌فرض و ورودی نامعتبر', () => {
  assert.equal(resolvePeriod({}).kind, 'recent');
  assert.equal(resolvePeriod({ y: '۱۴۰۴', m: '7' }).label, 'مهر ۱۴۰۴');
  assert.equal(resolvePeriod({ y: '1404' }).kind, 'year');
  assert.equal(buckets(resolvePeriod({ y: '1404' })).length, 12);
  assert.equal(buckets(resolvePeriod({ y: '1404', m: '1' })).length, 31);
  assert.equal(resolvePeriod({ y: '99999' }).kind, 'recent');
  assert.equal(resolvePeriod({}, { defaultKind: 'month' }).kind, 'month');
});

test('banking: کارت (Luhn) و شبا (mod-97)', () => {
  assert.equal(banking.isValidCard('6037990000000006'), true);
  assert.equal(banking.isValidCard('6037990000000007'), false);
  assert.equal(banking.normalizeCard('۶۰۳۷-۹۹۰۰ ۰۰۰۰ ۰۰۰۶'), '6037990000000006');
  assert.equal(banking.isValidSheba(banking.normalizeSheba('ir82 0540 1026 8002 0817 9090 02')), true);
  assert.equal(banking.isValidSheba('IR820540102680020817909003'), false);
  assert.equal(banking.formatCard('6037990000000006'), '6037 9900 0000 0006');
});

test('sms: شماره موبایل و جایگزینی متغیرها', () => {
  assert.equal(sms.toMobile('۰۹۱۲۱۲۳۴۵۶۷'), '9121234567');
  assert.equal(sms.toMobile('+98 912 123 4567'), '9121234567');
  assert.equal(sms.toMobile('02112345678'), null, 'تلفن ثابت پیامک نمی‌گیرد');
  assert.equal(sms.render('{name} عزیز، {amount} — {unknown}', { name: 'علی', amount: '۱۰' }), 'علی عزیز، ۱۰ — {unknown}');
});

test('validate: پرداخت و اعلام واریز', () => {
  const { validatePayment, validateClaim, validateExpense, validateSettings } = v;
  assert.ok(validatePayment({ amount: '۲۰۰' }, { remaining: 100 }).errors.amount, 'بیش از مانده');
  assert.deepEqual(validatePayment({ amount: '100', method: 'چک' }, { remaining: 100 }).errors, {});
  assert.ok(validatePayment({ amount: '10', paidAt: '1499/01/01' }, { remaining: 100 }).errors.paidAt, 'تاریخ آینده');
  assert.ok(validateClaim({ amount: '10' }, { remaining: 100 }).errors.reference);
  assert.ok(validateExpense({ title: 'x', amount: '1' }).errors.spentAt, 'تاریخ هزینه الزامی');
  assert.ok(validateSettings({ storeName: 'x', cardNumber: '123', smsReminderText: 'a', smsReceiptText: 'b' }).errors.cardNumber);
});

test('period: بازه قبل و درصد تغییر', () => {
  const recent = previousRange(resolvePeriod({}));
  assert.equal(recent.label, '۳۰ روز قبل');
  assert.equal(Math.round((recent.end - recent.start) / 86400000), 30);

  const esfand = previousRange(resolvePeriod({ y: '1404', m: '1' }));
  assert.equal(esfand.label, 'ماه قبل');
  assert.equal(require('../src/lib/jalali').toJalali(esfand.start).jm, 12, 'ماه قبلِ فروردین، اسفند سال قبل است');

  const lastYear = previousRange(resolvePeriod({ y: '1403' }));
  assert.equal(require('../src/lib/jalali').toJalali(lastYear.start).jy, 1402);

  assert.deepEqual(change(150, 100), { dir: 'up', pct: 50 });
  assert.equal(change(50, 100).dir, 'down');
  assert.equal(change(-50, -100).dir, 'up', 'زیان کمتر یعنی بهبود');
  assert.equal(change(10, 0), null, 'بدون مبنا درصد ساخته نمی‌شود');
  assert.deepEqual(change(0, 0), { dir: 'flat', pct: 0 });
  assert.equal(change(10, null), null);
});

test('format: درصد و شناسه', () => {
  assert.equal(faPct(12.345, { signed: true }), '+۱۲٫۳٪');
  assert.equal(faPct(0), '۰٪');
  assert.equal(faId(1002), '۱۰۰۲');
});
