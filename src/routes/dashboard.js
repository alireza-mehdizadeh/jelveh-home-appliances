'use strict';
const config = require('../config');
const db = require('../db');
const jalali = require('../lib/jalali');
const { resolvePeriod, yearOptions } = require('../lib/period');

/** GET /?y=1405&m=8 — داشبورد با فیلتر ماه/سال شمسی (پیش‌فرض: ۳۰ روز اخیر) */
module.exports = async function dashboard(req, res) {
  const period = resolvePeriod(req.query);
  const [stats, receivables, lowStock, recent, periodData, top, stock, oldest] = await Promise.all([
    db.dashboard.globalStats(),
    db.installments.summary(),
    db.products.lowStock(config.lowStockThreshold, 8),
    db.invoices.recent(8),
    db.dashboard.periodSeries(period),
    db.dashboard.topProducts(period, 6),
    db.products.stockOverview(8),
    db.dashboard.oldestDate()
  ]);
  res.render('dashboard', {
    title: 'داشبورد',
    period,
    years: yearOptions(oldest),
    months: jalali.MONTHS,
    stats, receivables, lowStock, recent,
    totals: periodData.totals,
    chartData: {
      granularity: period.granularity,
      series: periodData.series.map(b => ({ label: b.label, total: b.sales, count: b.count })),
      top, stock,
      lowStockThreshold: config.lowStockThreshold
    }
  });
};
