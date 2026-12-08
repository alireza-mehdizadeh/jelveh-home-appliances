'use strict';
// نرمال‌سازی ورودی‌ها: ارقام فارسی/عربی، حروف عربی، فاصله‌ها و شماره تلفن.

const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';

/** هر مقدار ورودی (حتی آرایه/شیء دست‌کاری‌شده) را به رشته امن تبدیل می‌کند. */
function str(value) {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

function toEnDigits(value) {
  return str(value)
    .replace(/[۰-۹]/g, d => String(FA_DIGITS.indexOf(d)))
    .replace(/[٠-٩]/g, d => String(AR_DIGITS.indexOf(d)));
}

function toFaDigits(value) {
  return str(value).replace(/[0-9]/g, d => FA_DIGITS[Number(d)]);
}

/** متن یک‌خطی: یکسان‌سازی ی/ک عربی، حذف کاراکترهای کنترلی و فاصله‌های اضافه. */
function cleanText(value) {
  return str(value)
    .normalize('NFC')
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** متن چندخطی (آدرس/توضیحات): خطوط حفظ می‌شوند. */
function cleanMultiline(value) {
  return str(value)
    .normalize('NFC')
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ')
    .split('\n')
    .map(line => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * عدد صحیح نامنفی از ورودی کاربر (با پشتیبانی ارقام فارسی و جداکننده هزارگان).
 * رشته خالی => null ، ورودی نامعتبر => NaN
 */
function parseAmount(value) {
  const s = toEnDigits(value).replace(/[\s,٬،'_]/g, '');
  if (s === '') return null;
  if (!/^\d+$/.test(s)) return Number.NaN;
  const n = Number(s);
  return Number.isSafeInteger(n) ? n : Number.NaN;
}

/** شماره تلفن: ارقام انگلیسی، بدون فاصله/خط تیره/پرانتز؛ «+» ابتدایی حفظ می‌شود. */
function normalizePhone(value) {
  const s = toEnDigits(value).replace(/[\s\-()‌.]/g, '');
  return s.startsWith('00') ? '+' + s.slice(2) : s;
}

/** فقط موبایل ایران: خروجی ۱۰ رقمی 9xxxxxxxxx (بدون صفر/۹۸ ابتدایی) یا null */
function toMobile(value) {
  const d = toEnDigits(value).replace(/\D/g, '');
  const m = d.match(/^(?:0098|98|0)?(9\d{9})$/);
  return m ? m[1] : null;
}

function normalizeDigits(value) {
  return toEnDigits(value).replace(/[\s\-‌]/g, '');
}

/** چند صورت از عبارت جست‌وجو (ارقام فارسی/انگلیسی) تا هر دو حالت ذخیره‌شده پیدا شوند. */
function searchVariants(query) {
  const base = cleanText(query);
  if (!base) return [];
  return [...new Set([base, toEnDigits(base), toFaDigits(base)])];
}

/** فرار کاراکترهای ویژه LIKE */
function likeEscape(value) {
  return str(value).replace(/[\\%_]/g, c => '\\' + c);
}

module.exports = {
  str,
  toEnDigits,
  toFaDigits,
  cleanText,
  cleanMultiline,
  parseAmount,
  normalizePhone,
  toMobile,
  normalizeDigits,
  searchVariants,
  likeEscape
};
