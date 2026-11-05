'use strict';
const express = require('express');
const db = require('../db');
const jalali = require('../lib/jalali');
const { resolvePeriod, yearOptions } = require('../lib/period');

const router = express.Router();

/** GET /reports/profit?y=1405 — سود و زیان ماهانه یک سال شمسی */
router.get('/profit', async (req, res) => {
  const jy = resolvePeriod({ y: req.query.y }).jy || jalali.currentYear();
  const period = resolvePeriod({ y: jy });
  const [{ series, totals }, oldest] = await Promise.all([db.dashboard.periodSeries(period), db.dashboard.oldestDate()]);
  const current = jalali.toJalali(new Date());
  res.render('reports/profit', {
    title: 'سود و زیان',
    jy,
    years: yearOptions(oldest),
    months: series.map((m, i) => ({ ...m, jm: i + 1, future: jy > current.jy || (jy === current.jy && i + 1 > current.jm) })),
    totals,
    chartData: {
      labels: series.map(m => m.label),
      sales: series.map(m => m.sales),
      grossProfit: series.map(m => m.grossProfit),
      expenses: series.map(m => m.expenses),
      netProfit: series.map(m => m.netProfit)
    }
  });
});

module.exports = router;
