'use strict';
const { pool, uid, withTransaction } = require('./pool');
const { init } = require('./schema');

module.exports = {
  pool,
  uid,
  withTransaction,
  init,
  close: () => pool.end(),
  ping: () => pool.query('SELECT 1'),
  products: require('./products'),
  customers: require('./customers'),
  invoices: require('./invoices'),
  dashboard: require('./dashboard'),
  payments: require('./payments'),
  installments: require('./installments'),
  expenses: require('./expenses')
};
