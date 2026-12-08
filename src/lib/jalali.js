'use strict';
// تبدیل و محاسبه تاریخ شمسی (جلالی). همه Dateها زمان محلی برنامه (process.env.TZ) هستند.
const j = require('jalaali-js');
const { toEnDigits, toFaDigits, str } = require('./normalize');

const MONTHS = Object.freeze(['فروردین', 'اردیبهشت', 'خرداد', 'تیر', 'مرداد', 'شهریور', 'مهر', 'آبان', 'آذر', 'دی', 'بهمن', 'اسفند']);

function toJalali(date) {
  return j.toJalaali(date.getFullYear(), date.getMonth() + 1, date.getDate());
}

/** ابتدای روز محلیِ تاریخ شمسی */
function fromJalali(jy, jm, jd) {
  const g = j.toGregorian(jy, jm, jd);
  return new Date(g.gy, g.gm - 1, g.gd);
}

/** بازه [start, end) یک ماه شمسی */
function monthRange(jy, jm) {
  return { start: fromJalali(jy, jm, 1), end: jm === 12 ? fromJalali(jy + 1, 1, 1) : fromJalali(jy, jm + 1, 1) };
}

/** بازه [start, end) یک سال شمسی */
function yearRange(jy) {
  return { start: fromJalali(jy, 1, 1), end: fromJalali(jy + 1, 1, 1) };
}

const monthName = jm => MONTHS[jm - 1] || '';

/** '۱۴۰۵/۰۸/۱۴' — قالب کوتاه تاریخ با ارقام فارسی */
function formatDate(date) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return '';
  const { jy, jm, jd } = toJalali(date);
  return toFaDigits(`${jy}/${String(jm).padStart(2, '0')}/${String(jd).padStart(2, '0')}`);
}

/**
 * تبدیل ورودی کاربر مثل «۱۴۰۵/۸/۱۴» یا «1405-08-14» به Date (ابتدای روز). نامعتبر => null
 */
function parseDate(value) {
  const m = toEnDigits(str(value)).trim().match(/^(\d{4})[/\-.](\d{1,2})[/\-.](\d{1,2})$/);
  if (!m) return null;
  const [jy, jm, jd] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (!j.isValidJalaaliDate(jy, jm, jd)) return null;
  return fromJalali(jy, jm, jd);
}

function currentYear() {
  return toJalali(new Date()).jy;
}

module.exports = { MONTHS, toJalali, fromJalali, monthRange, yearRange, monthName, formatDate, parseDate, currentYear, monthLength: j.jalaaliMonthLength };
