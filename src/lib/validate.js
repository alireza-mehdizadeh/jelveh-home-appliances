'use strict';
// اعتبارسنجی فرم‌ها. خروجی هر تابع: { values, errors } — errors یک شیء {field: پیام} است.
const { str, cleanText, cleanMultiline, parseAmount, normalizePhone, normalizeDigits } = require('./normalize');
const jalali = require('./jalali');
const banking = require('./banking');

const LIMITS = Object.freeze({
  name: 200,
  supplier: 200,
  address: 500,
  notes: 1000,
  maxStock: 1_000_000,
  maxQty: 100_000,
  maxMoney: 1_000_000_000_000 // یک هزار میلیارد تومان
});

const PAYMENT_METHODS = Object.freeze(['نقدی', 'غیرنقدی']);
/** روش‌های دریافت وجه (پیش‌پرداخت و اقساط) */
const PAY_CHANNELS = Object.freeze(['نقدی', 'کارت به کارت', 'کارتخوان', 'واریز بانکی', 'چک', 'سایر']);

/** اعتبارسنجی کد ملی ۱۰ رقمی ایران (الگوریتم رقم کنترل). */
function isValidNationalCode(code) {
  if (!/^\d{10}$/.test(code) || /^(\d)\1{9}$/.test(code)) return false;
  const digits = code.split('').map(Number);
  const check = digits[9];
  const sum = digits.slice(0, 9).reduce((s, d, i) => s + d * (10 - i), 0) % 11;
  return sum < 2 ? check === sum : check === 11 - sum;
}

function moneyField(raw, { required, min = 0, label }, errors, key) {
  const n = parseAmount(raw);
  if (n === null) {
    if (required) errors[key] = `${label} را وارد کنید.`;
    return 0;
  }
  if (Number.isNaN(n)) errors[key] = `${label} باید فقط عدد باشد.`;
  else if (n < min) errors[key] = `${label} باید بیشتر از صفر باشد.`;
  else if (n > LIMITS.maxMoney) errors[key] = `${label} بیش از حد مجاز است.`;
  return Number.isNaN(n) ? 0 : n;
}

function validateProduct(body = {}) {
  const errors = {};
  const name = cleanText(body.name);
  if (!name) errors.name = 'نام کالا را وارد کنید.';
  else if (name.length > LIMITS.name) errors.name = `نام کالا حداکثر ${LIMITS.name} کاراکتر است.`;

  const supplier = cleanText(body.supplier);
  if (supplier.length > LIMITS.supplier) errors.supplier = `حداکثر ${LIMITS.supplier} کاراکتر.`;

  let stock = parseAmount(body.stock);
  if (stock === null) errors.stock = 'موجودی را وارد کنید (صفر هم مجاز است).';
  else if (Number.isNaN(stock)) errors.stock = 'موجودی باید عدد صحیح و نامنفی باشد.';
  else if (stock > LIMITS.maxStock) errors.stock = 'موجودی بیش از حد مجاز است.';
  if (!Number.isInteger(stock)) stock = 0;

  const purchasePrice = moneyField(body.purchasePrice, { required: false, label: 'قیمت خرید' }, errors, 'purchasePrice');
  const salePrice = moneyField(body.salePrice, { required: true, min: 1, label: 'قیمت فروش' }, errors, 'salePrice');

  return { values: { name, supplier, stock, purchasePrice, salePrice }, errors };
}

function validateCustomer(body = {}) {
  const errors = {};
  const name = cleanText(body.name);
  if (!name) errors.name = 'نام مشتری را وارد کنید.';
  else if (name.length > LIMITS.name) errors.name = `نام حداکثر ${LIMITS.name} کاراکتر است.`;

  const phone = normalizePhone(body.phone);
  if (!phone) errors.phone = 'شماره تماس را وارد کنید.';
  else if (!/^\+?\d{7,15}$/.test(phone)) errors.phone = 'شماره تماس معتبر نیست (۷ تا ۱۵ رقم، مثلاً ۰۹۱۲۱۲۳۴۵۶۷).';

  const nationalId = normalizeDigits(body.nationalId);
  if (nationalId) {
    if (!/^\d{10,12}$/.test(nationalId)) errors.nationalId = 'کد/شناسه ملی باید ۱۰ رقم (حقیقی)، ۱۱ رقم (حقوقی) یا ۱۲ رقم (اتباع) باشد.';
    else if (nationalId.length === 10 && !isValidNationalCode(nationalId)) errors.nationalId = 'کد ملی معتبر نیست؛ ارقام را دوباره بررسی کنید.';
  }

  const address = cleanMultiline(body.address);
  if (address.length > LIMITS.address) errors.address = `آدرس حداکثر ${LIMITS.address} کاراکتر است.`;
  const notes = cleanMultiline(body.notes);
  if (notes.length > LIMITS.notes) errors.notes = `توضیحات حداکثر ${LIMITS.notes} کاراکتر است.`;

  return { values: { name, phone, nationalId, address, notes }, errors };
}

/**
 * اقلام فاکتور از JSON فرم. خروجی: [{productId, qty, fee}] ادغام‌شده بر اساس productId.
 */
function parseInvoiceItems(raw) {
  let items = raw;
  if (typeof raw === 'string') {
    try { items = JSON.parse(raw); } catch { items = []; }
  }
  if (!Array.isArray(items)) return { lines: [], error: 'اقلام فاکتور نامعتبر است.' };
  if (items.length > 200) return { lines: [], error: 'تعداد اقلام فاکتور بیش از حد مجاز است.' };

  const byId = new Map();
  for (const it of items) {
    if (!it || typeof it !== 'object') continue;
    const productId = str(it.productId).trim();
    const qty = parseAmount(it.qty);
    const fee = parseAmount(it.fee);
    if (!productId || productId.length > 64) continue;
    if (!Number.isInteger(qty) || qty < 1) return { lines: [], error: 'تعداد هر قلم باید حداقل ۱ باشد.' };
    if (qty > LIMITS.maxQty) return { lines: [], error: 'تعداد یکی از اقلام بیش از حد مجاز است.' };
    if (Number.isNaN(fee) || (fee ?? 0) > LIMITS.maxMoney) return { lines: [], error: 'کارمزد یکی از اقلام نامعتبر است.' };
    const prev = byId.get(productId);
    if (prev) prev.qty += qty; // یک کالا دوبار ارسال شده: تعدادها جمع می‌شوند تا کنترل موجودی دور زده نشود
    else byId.set(productId, { productId, qty, fee: fee ?? 0 });
  }
  return { lines: [...byId.values()], error: null };
}

/** تاریخ شمسی اختیاری؛ خالی = امروز. تاریخ آینده مجاز نیست. */
function dateField(raw, errors, key, { allowEmpty = true } = {}) {
  const text = cleanText(raw);
  if (!text) {
    if (!allowEmpty) errors[key] = 'تاریخ را وارد کنید.';
    return startOfToday();
  }
  const d = jalali.parseDate(text);
  if (!d) { errors[key] = 'تاریخ معتبر نیست؛ مثل ۱۴۰۵/۰۸/۱۴ وارد کنید.'; return startOfToday(); }
  if (d > new Date()) { errors[key] = 'تاریخ نمی‌تواند در آینده باشد.'; return startOfToday(); }
  return d;
}
const startOfToday = () => { const n = new Date(); return new Date(n.getFullYear(), n.getMonth(), n.getDate()); };

/** ثبت پرداخت قسط توسط مدیر. remaining = سقف مجاز */
function validatePayment(body = {}, { remaining }) {
  const errors = {};
  const amount = moneyField(body.amount, { required: true, min: 1, label: 'مبلغ پرداخت' }, errors, 'amount');
  if (!errors.amount && amount > remaining) errors.amount = `مبلغ از مانده حساب (${remaining.toLocaleString('fa-IR')} تومان) بیشتر است.`;
  const method = PAY_CHANNELS.includes(body.method) ? body.method : PAY_CHANNELS[0];
  const reference = cleanText(body.reference).slice(0, 100);
  const note = cleanText(body.note).slice(0, 500);
  let paidAt = dateField(body.paidAt, errors, 'paidAt');
  // اگر تاریخ امروز است، ساعت فعلی ثبت شود تا ترتیب پرداخت‌ها درست بماند
  if (paidAt.getTime() === startOfToday().getTime()) paidAt = new Date();
  return { values: { amount, method, reference, note, paidAt }, errors };
}

/** اعلام واریز توسط مشتری از صفحه لینک پرداخت */
function validateClaim(body = {}, { remaining }) {
  const errors = {};
  const amount = moneyField(body.amount, { required: true, min: 1, label: 'مبلغ واریزی' }, errors, 'amount');
  if (!errors.amount && amount > remaining) errors.amount = 'مبلغ از مانده حساب بیشتر است.';
  const reference = normalizeDigits(body.reference).slice(0, 50);
  if (!reference) errors.reference = 'شماره پیگیری یا کد مرجع واریز را وارد کنید.';
  const cardLast4 = normalizeDigits(body.cardLast4);
  if (cardLast4 && !/^\d{4}$/.test(cardLast4)) errors.cardLast4 = '۴ رقم آخر کارت را وارد کنید.';
  const payer = cleanText(body.payer).slice(0, 100);
  const paidAt = dateField(body.paidAt, errors, 'paidAt');
  const noteParts = [payer && `واریزکننده: ${payer}`, cardLast4 && `۴ رقم آخر کارت: ${cardLast4}`].filter(Boolean);
  return { values: { amount, reference, paidAt, note: noteParts.join(' — ') }, errors };
}

function validateExpense(body = {}) {
  const errors = {};
  const title = cleanText(body.title);
  if (!title) errors.title = 'عنوان هزینه را وارد کنید.';
  else if (title.length > 200) errors.title = 'عنوان حداکثر ۲۰۰ کاراکتر است.';
  const category = cleanText(body.category).slice(0, 100);
  const amount = moneyField(body.amount, { required: true, min: 1, label: 'مبلغ' }, errors, 'amount');
  const spentAt = dateField(body.spentAt, errors, 'spentAt', { allowEmpty: false });
  const notes = cleanMultiline(body.notes);
  if (notes.length > LIMITS.notes) errors.notes = `توضیحات حداکثر ${LIMITS.notes} کاراکتر است.`;
  return { values: { title, category, amount, spentAt, notes }, errors };
}

function validateSettings(body = {}) {
  const errors = {};
  const v = {
    storeName: cleanText(body.storeName),
    storePhone: cleanText(body.storePhone),
    storeAddress: cleanMultiline(body.storeAddress),
    invoiceFooter: cleanMultiline(body.invoiceFooter),
    cardNumber: banking.normalizeCard(body.cardNumber),
    cardHolder: cleanText(body.cardHolder),
    bankName: cleanText(body.bankName),
    sheba: banking.normalizeSheba(body.sheba),
    smsReminderText: cleanMultiline(body.smsReminderText),
    smsReceiptText: cleanMultiline(body.smsReceiptText)
  };
  if (!v.storeName) errors.storeName = 'نام فروشگاه را وارد کنید.';
  else if (v.storeName.length > 120) errors.storeName = 'حداکثر ۱۲۰ کاراکتر.';
  if (v.storePhone.length > 60) errors.storePhone = 'حداکثر ۶۰ کاراکتر.';
  if (v.storeAddress.length > 300) errors.storeAddress = 'حداکثر ۳۰۰ کاراکتر.';
  if (v.invoiceFooter.length > 500) errors.invoiceFooter = 'حداکثر ۵۰۰ کاراکتر.';
  if (v.cardNumber && !banking.isValidCard(v.cardNumber)) errors.cardNumber = 'شماره کارت ۱۶ رقمی معتبر نیست؛ ارقام را بررسی کنید.';
  if (v.cardHolder.length > 100) errors.cardHolder = 'حداکثر ۱۰۰ کاراکتر.';
  if (v.bankName.length > 60) errors.bankName = 'حداکثر ۶۰ کاراکتر.';
  if (v.sheba && !banking.isValidSheba(v.sheba)) errors.sheba = 'شماره شبا معتبر نیست (IR و ۲۴ رقم).';
  for (const k of ['smsReminderText', 'smsReceiptText']) {
    if (!v[k]) errors[k] = 'متن پیامک نمی‌تواند خالی باشد.';
    else if (v[k].length > 500) errors[k] = 'حداکثر ۵۰۰ کاراکتر.';
  }
  return { values: v, errors };
}

module.exports = {
  LIMITS, PAYMENT_METHODS, PAY_CHANNELS, isValidNationalCode,
  validateProduct, validateCustomer, parseInvoiceItems,
  validatePayment, validateClaim, validateExpense, validateSettings
};
