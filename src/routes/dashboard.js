'use strict';
const config = require('../config');
const db = require('../db');

/** GET / */
module.exports = async function dashboard(req, res) {
  const [stats, lowStock, recent, daily, top, stock] = await Promise.all([
    db.dashboard.stats(),
    db.products.lowStock(config.lowStockThreshold, 8),
    db.invoices.recent(8),
    db.dashboard.salesDaily(30),
    db.dashboard.topProducts(6, 30),
    db.products.stockOverview(8)
  ]);
  res.render('dashboard', {
    title: 'داشبورد',
    stats, lowStock, recent,
    chartData: { daily, top, stock, lowStockThreshold: config.lowStockThreshold }
  });
};
