'use strict';
// اعتبارسنجی فرم‌ها. خروجی هر تابع: { values, errors } — errors یک شیء {field: پیام} است.
const { str, cleanText, cleanMultiline, parseAmount, normalizePhone, normalizeDigits } = require('./normalize');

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

module.exports = { LIMITS, PAYMENT_METHODS, isValidNationalCode, validateProduct, validateCustomer, parseInvoiceItems };
