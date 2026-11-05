'use strict';
// قالب‌بندی اعداد و تاریخ برای نمایش (تقویم شمسی، ارقام فارسی). فرمترها یک‌بار ساخته و کش می‌شوند.
const config = require('../config');
const { toFaDigits } = require('./normalize');

const tz = config.timeZone;
const numberFmt = new Intl.NumberFormat('fa-IR');
const pctFmt = new Intl.NumberFormat('fa-IR', { maximumFractionDigits: 1 });
const dateTimeFmt = new Intl.DateTimeFormat('fa-IR', { dateStyle: 'long', timeStyle: 'short', timeZone: tz });
const dateFmt = new Intl.DateTimeFormat('fa-IR', { dateStyle: 'long', timeZone: tz });
const timeFmt = new Intl.DateTimeFormat('fa-IR', { hour: '2-digit', minute: '2-digit', timeZone: tz });
const todayFmt = new Intl.DateTimeFormat('fa-IR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: tz });
const yearFmt = new Intl.DateTimeFormat('fa-IR', { year: 'numeric', timeZone: tz });
const shortDayFmt = new Intl.DateTimeFormat('fa-IR', { day: 'numeric', month: 'short', timeZone: tz });

const isBlank = v => v === null || v === undefined || v === '';

function faNum(n) {
  if (isBlank(n) || !Number.isFinite(Number(n))) return '—';
  return numberFmt.format(Number(n));
}

function faMoney(n) {
  const s = faNum(n);
  return s === '—' ? s : s + ' تومان';
}

function safeDate(value, fmt) {
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? '—' : fmt.format(d);
}

const faDate = v => safeDate(v, dateTimeFmt);
const faDateOnly = v => safeDate(v, dateFmt);
const faTime = v => safeDate(v, timeFmt);
const faShortDay = v => safeDate(v, shortDayFmt);
const faToday = () => todayFmt.format(new Date());
const faYear = () => yearFmt.format(new Date());

/** کلید تاریخ محلی YYYY-MM-DD (هم‌خوان با DATE_FORMAT در MySQL) */
function dateKey(d) {
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** شروع روز محلی، n روز قبل */
function startOfDay(daysAgo = 0) {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo);
}

/** درصد با ارقام فارسی؛ signed: علامت + برای مقادیر مثبت */
function faPct(n, { signed = false } = {}) {
  const v = Number(n) || 0;
  return (signed && v > 0 ? '+' : '') + pctFmt.format(v) + '٪';
}

/** شناسه عددی (مثل شماره فاکتور) با ارقام فارسی و بدون جداکننده هزارگان */
const faId = n => toFaDigits(String(n));

module.exports = { faNum, faPct, faId, faMoney, faDate, faDateOnly, faTime, faShortDay, faToday, faYear, faDigits: toFaDigits, dateKey, startOfDay };
