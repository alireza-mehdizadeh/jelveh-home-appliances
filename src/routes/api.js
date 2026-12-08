'use strict';
const express = require('express');
const db = require('../db');
const { normalizePhone } = require('../lib/normalize');

const router = express.Router();

/** بررسی شماره تماس: تطابق دقیق + پیشنهادهای مشابه (بدون انتخاب خودکار) */
router.get('/customers/search', async (req, res) => {
  const phone = normalizePhone(req.query.phone);
  if (!phone) return res.json({ exact: null, matches: [] });
  const [exact, matches] = await Promise.all([db.customers.findByPhone(phone), db.customers.searchByPhone(phone, 8)]);
  const brief = c => ({ id: c.id, name: c.name, phone: c.phone });
  res.json({ exact: exact ? brief(exact) : null, matches: matches.map(brief) });
});

module.exports = router;
