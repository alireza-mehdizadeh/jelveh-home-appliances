'use strict';
// بازه زمانی گزارش‌ها از روی پارامترهای y (سال شمسی) و m (ماه شمسی) در آدرس.
const { str, toEnDigits, toFaDigits } = require('./normalize');
const { faShortDay, dateKey, startOfDay } = require('./format');
const jalali = require('./jalali');

const intParam = v => {
  const n = Number.parseInt(toEnDigits(str(v)), 10);
  return Number.isInteger(n) ? n : null;
};

/**
 * @param {{y?:string, m?:string}} query
 * @param {{defaultKind?: 'recent'|'month'}} opts پیش‌فرض وقتی سال انتخاب نشده
 * @returns {{kind:'recent'|'month'|'year', jy:number|null, jm:number|null, start:Date, end:Date, label:string, granularity:'day'|'month'}}
 */
function resolvePeriod(query = {}, { defaultKind = 'recent' } = {}) {
  let jy = intParam(query.y);
  let jm = intParam(query.m);
  if (jy !== null && (jy < 1300 || jy > 1500)) jy = null;
  if (jm !== null && (jm < 1 || jm > 12)) jm = null;

  if (jy === null && defaultKind === 'month') {
    const now = jalali.toJalali(new Date());
    jy = now.jy;
    jm = now.jm;
  }

  if (jy === null) {
    return { kind: 'recent', jy: null, jm: null, start: startOfDay(29), end: startOfDay(-1), label: '۳۰ روز اخیر', granularity: 'day' };
  }
  if (jm !== null) {
    const { start, end } = jalali.monthRange(jy, jm);
    return { kind: 'month', jy, jm, start, end, label: `${jalali.monthName(jm)} ${toFaDigits(String(jy))}`, granularity: 'day' };
  }
  const { start, end } = jalali.yearRange(jy);
  return { kind: 'year', jy, jm: null, start, end, label: `سال ${toFaDigits(String(jy))}`, granularity: 'month' };
}

/** سطل‌های خالی نمودار برای بازه: روزانه یا ماهانه */
function buckets(period) {
  if (period.granularity === 'month') {
    return jalali.MONTHS.map((name, i) => ({ key: `m${i + 1}`, label: name }));
  }
  const out = [];
  const stop = Math.min(period.end.getTime(), startOfDay(-1).getTime()); // روزهای آینده ماه جاری نمایش داده نمی‌شوند
  for (let d = new Date(period.start); d.getTime() < stop; d.setDate(d.getDate() + 1)) {
    out.push({ key: dateKey(d), label: faShortDay(d) });
  }
  return out;
}

/** کلید سطل برای یک روز (YYYY-MM-DD) */
function bucketKey(period, dayKey) {
  if (period.granularity !== 'month') return dayKey;
  const [y, m, d] = dayKey.split('-').map(Number);
  return `m${jalali.toJalali(new Date(y, m - 1, d)).jm}`;
}

/** فهرست سال‌ها برای انتخابگر (از قدیمی‌ترین داده تا سال جاری) */
function yearOptions(oldestDate) {
  const current = jalali.currentYear();
  const first = oldestDate ? Math.min(jalali.toJalali(oldestDate).jy, current) : current;
  const years = [];
  for (let y = current; y >= Math.max(first, current - 20); y--) years.push(y);
  return years;
}

/**
 * بازه قبلی برای مقایسه («نسبت به ماه/سال/۳۰ روز قبل»).
 * اگر بازه فعلی هنوز تمام نشده (مثل ماه جاری)، بازه قبلی هم به همان تعداد روز محدود می‌شود تا مقایسه منصفانه باشد.
 * @returns {{start:Date, end:Date, label:string}|null}
 */
function previousRange(period) {
  let prev;
  if (period.kind === 'recent') {
    prev = { start: startOfDay(59), end: startOfDay(29), label: '۳۰ روز قبل' };
  } else if (period.kind === 'month') {
    const jy = period.jm === 1 ? period.jy - 1 : period.jy;
    const jm = period.jm === 1 ? 12 : period.jm - 1;
    prev = { ...jalali.monthRange(jy, jm), label: 'ماه قبل' };
  } else {
    prev = { ...jalali.yearRange(period.jy - 1), label: 'سال قبل' };
  }
  const elapsed = Math.min(period.end.getTime(), startOfDay(-1).getTime()) - period.start.getTime();
  if (elapsed <= 0) return null; // بازه آینده
  return { start: prev.start, end: new Date(Math.min(prev.end.getTime(), prev.start.getTime() + elapsed)), label: prev.label };
}

/** درصد تغییر نسبت به مقدار قبلی؛ null یعنی مبنایی برای مقایسه نیست */
function change(current, previous) {
  if (previous === null || previous === undefined) return null;
  if (previous === 0) return current === 0 ? { dir: 'flat', pct: 0 } : null;
  const pct = ((current - previous) / Math.abs(previous)) * 100;
  return { dir: pct >= 0.05 ? 'up' : pct <= -0.05 ? 'down' : 'flat', pct };
}

module.exports = { resolvePeriod, buckets, bucketKey, yearOptions, previousRange, change };
