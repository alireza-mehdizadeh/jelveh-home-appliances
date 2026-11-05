'use strict';
// محاسبه مبالغ فاکتور — منبع واحد حقیقت برای سرور، سید و تست‌ها.

/**
 * @param {{qty:number, unitPrice:number, fee?:number}[]} lines
 * @param {number} discount تخفیف درخواستی (بین صفر و جمع ناخالص محدود می‌شود)
 */
function computeTotals(lines, discount = 0) {
  const priced = lines.map(l => {
    const fee = Math.max(0, Math.round(Number(l.fee) || 0));
    return { ...l, fee, lineTotal: l.qty * (l.unitPrice + fee) };
  });
  const subtotal = priced.reduce((s, l) => s + l.qty * l.unitPrice, 0);
  const feeTotal = priced.reduce((s, l) => s + l.qty * l.fee, 0);
  const gross = subtotal + feeTotal;
  const disc = Math.min(Math.max(Math.round(Number(discount) || 0), 0), gross);
  const total = gross - disc;
  const safe = [subtotal, feeTotal, total].every(Number.isSafeInteger);
  return { lines: priced, subtotal, feeTotal, discount: disc, total, safe };
}

module.exports = { computeTotals };
