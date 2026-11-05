'use strict';
// ورود دو مرحله‌ای با کد یک‌بارمصرف: ۱) شماره موبایل  ۲) کد پیامک‌شده.
// وضعیت مرحله دوم (شناسه چالش، شماره، زمان انقضا/ارسال دوباره) در سشن نگه داشته می‌شود؛ خود کد هرگز.
const express = require('express');
const config = require('../config');
const otp = require('../services/otp');
const { str } = require('../lib/normalize');
const { faNum } = require('../lib/format');
const { createLimiter } = require('../middleware/rate-limit');
const { currentUser, safeReturnTo } = require('../middleware/auth');

const router = express.Router();
const TITLE = 'ورود به سیستم';

// سقف درخواست کد و کد اشتباه از هر IP (کنار سقف‌های هر شماره در سرویس otp)
const ipSends = createLimiter({ windowMs: 60 * 60 * 1000, max: 20 });
const ipFails = createLimiter({ windowMs: 15 * 60 * 1000, max: 15 });

const minutes = sec => `${faNum(Math.max(1, Math.ceil(sec / 60)))} دقیقه`;
const remaining = at => Math.max(0, Math.ceil((at - Date.now()) / 1000));

function regenerate(req) {
  return new Promise((resolve, reject) => req.session.regenerate(err => (err ? reject(err) : resolve())));
}

function save(req) {
  return new Promise((resolve, reject) => req.session.save(err => (err ? reject(err) : resolve())));
}

/** چالش در انتظار کد (مرحله دوم) یا null */
function pending(req) {
  const o = req.session.otp;
  return o && typeof o.id === 'string' && typeof o.phone === 'string' ? o : null;
}

function renderLogin(req, res, { status = 200, error = null, phone } = {}) {
  const o = pending(req);
  res.status(status).render('login', {
    title: TITLE,
    step: o ? 'code' : 'phone',
    phone: o ? o.phone : (phone ?? req.session.loginPhone ?? ''),
    codeLength: otp.CODE_LENGTH,
    expiresIn: o ? remaining(o.expiresAt) : 0,
    resendIn: o ? remaining(o.resendAt) : 0,
    smsTestMode: !config.isProd && config.sms.driver !== 'smsir',
    error
  });
}

function tooMany(res, wait) {
  res.set('Retry-After', String(wait));
  return 429;
}

/** ساخت/ارسال کد و رفتن به مرحله دوم */
async function requestCode(req, res, phone) {
  const wait = ipSends.retryAfter(req.ip);
  if (wait) {
    return renderLogin(req, res, { status: tooMany(res, wait), phone, error: `درخواست‌های زیادی از این دستگاه ارسال شد. لطفاً ${minutes(wait)} دیگر دوباره امتحان کنید.` });
  }

  const r = await otp.start(phone, { ip: req.ip });
  if (!r.ok) {
    if (r.reason === 'invalid') return renderLogin(req, res, { status: 422, phone, error: 'شماره موبایل معتبر نیست. مثال: ۰۹۱۲۱۲۳۴۵۶۷' });
    if (r.reason === 'sms-failed') return renderLogin(req, res, { status: 502, phone, error: 'ارسال پیامک کد ناموفق بود. چند دقیقه دیگر دوباره تلاش کنید.' });
    const error = r.reason === 'locked'
      ? `تلاش‌های ناموفق زیادی برای این شماره ثبت شد. لطفاً ${minutes(r.retryAfter)} دیگر دوباره امتحان کنید.`
      : `کدهای زیادی برای این شماره درخواست شد. لطفاً ${minutes(r.retryAfter)} دیگر دوباره امتحان کنید.`;
    return renderLogin(req, res, { status: tooMany(res, r.retryAfter), phone, error });
  }

  if (!r.reused) ipSends.fail(req.ip);
  req.session.otp = r.challenge;
  req.session.loginPhone = r.challenge.phone;
  await save(req);
  res.redirect(303, '/login');
}

router.get('/login', (req, res) => {
  if (currentUser(req)) return res.redirect('/');
  renderLogin(req, res);
});

// خطاهای مرحله دوم روی همان آدرس POST رندر می‌شوند؛ باز کردن مستقیم آن آدرس‌ها به صفحه ورود برمی‌گردد
router.get(['/login/verify', '/login/resend', '/login/change'], (req, res) => res.redirect('/login'));

// مرحله ۱: شماره موبایل (شماره جدید، چالش قبلی را کنار می‌گذارد)
router.post('/login', async (req, res) => {
  delete req.session.otp;
  await requestCode(req, res, str(req.body.phone).trim().slice(0, 32));
});

router.post('/login/resend', async (req, res) => {
  const o = pending(req);
  if (!o) return res.redirect(303, '/login');
  await requestCode(req, res, o.phone);
});

router.post('/login/change', (req, res) => {
  delete req.session.otp;
  res.redirect(303, '/login');
});

// مرحله ۲: بررسی کد
router.post('/login/verify', async (req, res) => {
  const o = pending(req);
  if (!o) return res.redirect(303, '/login');

  const wait = ipFails.retryAfter(req.ip);
  if (wait) {
    return renderLogin(req, res, { status: tooMany(res, wait), error: `تلاش‌های ناموفق زیادی از این دستگاه انجام شد. لطفاً ${minutes(wait)} دیگر دوباره امتحان کنید.` });
  }

  const code = otp.cleanCode(req.body.code);
  if (code.length !== otp.CODE_LENGTH) {
    return renderLogin(req, res, { status: 422, error: `کد ${faNum(otp.CODE_LENGTH)} رقمی پیامک‌شده را کامل وارد کنید.` });
  }

  const r = await otp.verify(o.id, o.phone, code);
  if (!r.ok) {
    if (r.reason === 'locked') {
      return renderLogin(req, res, { status: tooMany(res, r.retryAfter), error: `تلاش‌های ناموفق زیادی برای این شماره ثبت شد. لطفاً ${minutes(r.retryAfter)} دیگر دوباره امتحان کنید.` });
    }
    if (r.reason === 'wrong' || r.reason === 'used-up') ipFails.fail(req.ip);
    if (r.reason === 'wrong') {
      return renderLogin(req, res, { status: 401, error: `کد واردشده درست نیست. ${faNum(r.attemptsLeft)} تلاش دیگر باقی مانده است.` });
    }
    o.resendAt = Date.now(); // کد قابل استفاده نیست؛ دکمه ارسال دوباره همین حالا فعال شود
    const error = r.reason === 'used-up'
      ? 'به‌خاطر تلاش‌های ناموفق، این کد باطل شد. کد جدید درخواست کنید.'
      : 'کد منقضی شده یا قبلاً استفاده شده است. کد جدید درخواست کنید.';
    return renderLogin(req, res, { status: 401, error });
  }

  ipFails.reset(req.ip);
  ipSends.reset(req.ip);
  const returnTo = safeReturnTo(req.session.returnTo);
  await regenerate(req); // جلوگیری از session fixation
  req.session.user = { phone: r.phone, loginAt: Date.now() };
  req.flash('success', 'خوش آمدید! با موفقیت وارد شدید.');
  await save(req);
  res.redirect(303, returnTo);
});

router.post('/logout', (req, res, next) => {
  req.session.destroy(err => {
    if (err) return next(err);
    res.clearCookie(config.session.name);
    res.redirect(303, '/login');
  });
});

module.exports = router;
