'use strict';
const config = require('../config');
const db = require('../db');
const jalali = require('../lib/jalali');
const { resolvePeriod, yearOptions, previousRange, change } = require('../lib/period');

/** GET /?y=1405&m=8 — داشبورد با فیلتر ماه/سال شمسی (پیش‌فرض: ۳۰ روز اخیر) */
module.exports = async function dashboard(req, res) {
  const period = resolvePeriod(req.query);
  const prevRange = previousRange(period);
  const [stats, receivables, lowStock, recent, periodData, top, stock, oldest, prev] = await Promise.all([
    db.dashboard.globalStats(),
    db.installments.summary(),
    db.products.lowStock(config.lowStockThreshold, 8),
    db.invoices.recent(8),
    db.dashboard.periodSeries(period),
    db.dashboard.topProducts(period, 6),
    db.products.stockOverview(8),
    db.dashboard.oldestDate(),
    prevRange ? db.dashboard.rangeTotals(prevRange) : null
  ]);
  const { totals } = periodData;
  const trends = {
    vs: prevRange ? prevRange.label : '',
    sales: change(totals.sales, prev && prev.sales),
    netProfit: change(totals.netProfit, prev && prev.netProfit),
    count: change(totals.count, prev && prev.count)
  };
  res.render('dashboard', {
    title: 'داشبورد',
    period,
    years: yearOptions(oldest),
    months: jalali.MONTHS,
    stats, receivables, lowStock, recent, totals, trends,
    chartData: {
      granularity: period.granularity,
      series: periodData.series.map(b => ({ label: b.label, total: b.sales, count: b.count, expenses: b.expenses })),
      top, stock,
      lowStockThreshold: config.lowStockThreshold
    }
  });
};
