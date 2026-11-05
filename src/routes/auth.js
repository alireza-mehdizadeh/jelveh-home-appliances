'use strict';
const express = require('express');
const config = require('../config');
const { str } = require('../lib/normalize');
const { safeEqual, verifyPassword } = require('../lib/password');
const { createLimiter } = require('../middleware/rate-limit');
const { safeReturnTo } = require('../middleware/auth');
const { faNum } = require('../lib/format');

const router = express.Router();
const limiter = createLimiter({ windowMs: 15 * 60 * 1000, max: 10 });

async function checkCredentials(username, password) {
  const { admin } = config;
  const userOk = safeEqual(username, admin.username);
  const passOk = admin.passwordHash
    ? await verifyPassword(password, admin.passwordHash)
    : safeEqual(password, admin.password);
  return userOk && passOk;
}

function regenerate(req) {
  return new Promise((resolve, reject) => req.session.regenerate(err => (err ? reject(err) : resolve())));
}

function save(req) {
  return new Promise((resolve, reject) => req.session.save(err => (err ? reject(err) : resolve())));
}

router.get('/login', (req, res) => {
  if (req.session.user) return res.redirect('/');
  res.render('login', { title: 'ورود به سیستم', username: '', error: null });
});

router.post('/login', async (req, res) => {
  const key = req.ip;
  const username = str(req.body.username).trim().slice(0, 100);
  const password = str(req.body.password).slice(0, 200);

  const wait = limiter.retryAfter(key);
  if (wait) {
    res.set('Retry-After', String(wait));
    return res.status(429).render('login', {
      title: 'ورود به سیستم', username,
      error: `تلاش‌های ناموفق زیادی انجام شد. لطفاً ${faNum(Math.ceil(wait / 60))} دقیقه دیگر دوباره امتحان کنید.`
    });
  }

  if (!username || !password || !(await checkCredentials(username, password))) {
    limiter.fail(key);
    return res.status(401).render('login', { title: 'ورود به سیستم', username, error: 'نام کاربری یا رمز عبور اشتباه است.' });
  }

  limiter.reset(key);
  const returnTo = safeReturnTo(req.session.returnTo);
  await regenerate(req); // جلوگیری از session fixation
  req.session.user = { username: config.admin.username };
  req.flash('success', 'خوش آمدید! با موفقیت وارد شدید.');
  await save(req);
  res.redirect(returnTo);
});

router.post('/logout', (req, res, next) => {
  req.session.destroy(err => {
    if (err) return next(err);
    res.clearCookie(config.session.name);
    res.redirect('/login');
  });
});

module.exports = router;
