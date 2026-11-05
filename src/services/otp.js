'use strict';
// ورود مدیران با کد یک‌بارمصرف (OTP).
//
// - برای هر موبایل معتبر (حتی غیرمدیر) یک چالش ساخته می‌شود تا پاسخ صفحه یکسان باشد و نتوان فهمید
//   کدام شماره مدیر است؛ پیامک فقط برای مدیران ارسال می‌شود و ورود فقط برای آن‌ها موفق است.
// - شماره‌های LOGIN_STATIC_OTP کد ثابت دارند و پیامکی برایشان ارسال نمی‌شود.
// - فقط HMAC کد (با کلید SESSION_SECRET) ذخیره می‌شود؛ هر کد یک‌بار مصرف است و فقط آخرین کد هر شماره معتبر است.
// - محدودیت‌ها: تعداد تلاش هر کد، سقف پیامک هر شماره در ساعت، و سقف تلاش ناموفق هر شماره در ساعت
//   (این آخری جلوی حدس زدن کد ثابت را هم می‌گیرد).
const config = require('../config');
const { pool, uid } = require('../db/pool');
const sms = require('./sms');
const { toMobile, toEnDigits } = require('../lib/normalize');
const { safeEqual, hmac, randomDigits } = require('../lib/crypto');

const A = config.auth;
const ADMINS = new Set(A.adminPhones);
const HOUR = 3600_000;
const CODE_LENGTH = 6;

const isAdminMobile = mobile => ADMINS.has(mobile);
const codeHash = (id, code) => hmac(config.session.secret, `${id}:${code}`);
const secondsUntil = ms => Math.max(1, Math.ceil((ms - Date.now()) / 1000));

/** آیا این شماره (با هر قالبی) اجازه ورود دارد؟ */
function isAdminPhone(phone) {
  const mobile = toMobile(phone);
  return Boolean(mobile && isAdminMobile(mobile));
}

/** کد واردشده کاربر: ارقام انگلیسی بدون فاصله */
function cleanCode(value) {
  return toEnDigits(value).replace(/\D/g, '').slice(0, 12);
}

/** ثانیه‌های باقی‌مانده از قفل شماره به‌خاطر تلاش‌های ناموفق زیاد (صفر = آزاد) */
async function lockedFor(mobile) {
  const [[r]] = await pool.query(
    `SELECT COALESCE(SUM(failed), 0) AS fails, MIN(CASE WHEN failed > 0 THEN created_at END) AS first
       FROM login_otps WHERE phone = ? AND created_at >= ?`,
    [mobile, new Date(Date.now() - HOUR)]);
  if (Number(r.fails) < A.otpFailsPerHour) return 0;
  return secondsUntil(new Date(r.first).getTime() + HOUR);
}

function toChallenge(row, mobile) {
  return {
    id: row.id,
    phone: '0' + mobile,
    expiresAt: new Date(row.expires_at).getTime(),
    resendAt: new Date(row.created_at).getTime() + A.otpResendSec * 1000
  };
}

/**
 * درخواست کد ورود برای یک شماره.
 * @returns {Promise<
 *   {ok:true, reused:boolean, challenge:{id:string, phone:string, expiresAt:number, resendAt:number}} |
 *   {ok:false, reason:'invalid'|'locked'|'limit'|'sms-failed', retryAfter?:number}>}
 *   reused: کد قبلی هنوز معتبر بود و چون زمان ارسال دوباره نرسیده، پیامک جدیدی نرفت.
 */
async function start(phone, { ip = '' } = {}) {
  const mobile = toMobile(phone);
  if (!mobile) return { ok: false, reason: 'invalid' };

  const lock = await lockedFor(mobile);
  if (lock) return { ok: false, reason: 'locked', retryAfter: lock };

  const now = Date.now();
  const [[last]] = await pool.query(
    `SELECT id, expires_at, created_at FROM login_otps
      WHERE phone = ? AND consumed_at IS NULL AND failed < ? AND expires_at > ?
      ORDER BY created_at DESC LIMIT 1`,
    [mobile, A.otpMaxAttempts, new Date(now)]);
  if (last && now - new Date(last.created_at).getTime() < A.otpResendSec * 1000) {
    return { ok: true, reused: true, challenge: toChallenge(last, mobile) };
  }

  const staticCode = A.staticOtps[mobile];
  const delivery = !isAdminMobile(mobile) ? 'none' : staticCode ? 'static' : 'sms';

  if (delivery !== 'static') {
    const [[c]] = await pool.query(
      "SELECT COUNT(*) AS n, MIN(created_at) AS first FROM login_otps WHERE phone = ? AND delivery IN ('sms', 'none') AND created_at >= ?",
      [mobile, new Date(now - HOUR)]);
    if (Number(c.n) >= A.otpSmsPerHour) {
      return { ok: false, reason: 'limit', retryAfter: secondsUntil(new Date(c.first).getTime() + HOUR) };
    }
  }

  const id = uid('otp');
  const code = staticCode || randomDigits(CODE_LENGTH);
  const created = new Date(now);
  const expires = new Date(now + A.otpTtlSec * 1000);

  // فقط آخرین کد هر شماره معتبر است؛ رکوردهای قدیمی‌تر از یک روز پاک می‌شوند
  await pool.query('UPDATE login_otps SET consumed_at = ? WHERE phone = ? AND consumed_at IS NULL', [created, mobile]);
  await pool.query('DELETE FROM login_otps WHERE created_at < ?', [new Date(now - 24 * HOUR)]);
  await pool.query(
    'INSERT INTO login_otps (id, phone, code_hash, delivery, expires_at, ip, created_at) VALUES (?,?,?,?,?,?,?)',
    [id, mobile, codeHash(id, code), delivery, expires, String(ip).slice(0, 64), created]);

  if (delivery === 'sms') {
    const sent = await sms.sendOtp(mobile, code);
    if (!sent.ok) {
      await pool.query('UPDATE login_otps SET consumed_at = ? WHERE id = ?', [new Date(), id]);
      if (!config.isTest) console.error(`[auth] ارسال کد ورود به 0${mobile} ناموفق بود: ${sent.error}`);
      return { ok: false, reason: 'sms-failed' };
    }
  } else if (delivery === 'none' && !config.isTest) {
    console.warn(`[auth] درخواست کد ورود برای شماره‌ای که مدیر نیست: 0${mobile}`);
  }

  return { ok: true, reused: false, challenge: toChallenge({ id, expires_at: expires, created_at: created }, mobile) };
}

/**
 * بررسی کد واردشده برای چالش.
 * @returns {Promise<{ok:true, phone:string} |
 *   {ok:false, reason:'expired'|'wrong'|'used-up'|'locked', attemptsLeft?:number, retryAfter?:number}>}
 *   used-up: تلاش‌های این کد تمام شد و باید کد جدید گرفت.
 */
async function verify(challengeId, phone, input) {
  const mobile = toMobile(phone);
  if (!mobile || typeof challengeId !== 'string') return { ok: false, reason: 'expired' };

  const lock = await lockedFor(mobile);
  if (lock) return { ok: false, reason: 'locked', retryAfter: lock };

  const now = new Date();
  // یک تلاش به‌صورت اتمیک رزرو می‌شود تا درخواست‌های هم‌زمان نتوانند از سقف تلاش عبور کنند
  const [reserved] = await pool.query(
    'UPDATE login_otps SET failed = failed + 1 WHERE id = ? AND phone = ? AND consumed_at IS NULL AND expires_at > ? AND failed < ?',
    [challengeId, mobile, now, A.otpMaxAttempts]);
  if (reserved.affectedRows !== 1) {
    const [[row]] = await pool.query('SELECT failed, consumed_at, expires_at FROM login_otps WHERE id = ? AND phone = ?', [challengeId, mobile]);
    const usedUp = row && !row.consumed_at && row.expires_at > now && row.failed >= A.otpMaxAttempts;
    return { ok: false, reason: usedUp ? 'used-up' : 'expired' };
  }

  const [[row]] = await pool.query('SELECT code_hash, failed FROM login_otps WHERE id = ?', [challengeId]);
  const code = cleanCode(input);
  const valid = code.length === CODE_LENGTH && safeEqual(codeHash(challengeId, code), row.code_hash) && isAdminMobile(mobile);
  if (!valid) {
    const attemptsLeft = Math.max(0, A.otpMaxAttempts - row.failed);
    return attemptsLeft > 0 ? { ok: false, reason: 'wrong', attemptsLeft } : { ok: false, reason: 'used-up' };
  }

  const [done] = await pool.query(
    'UPDATE login_otps SET failed = failed - 1, consumed_at = ? WHERE id = ? AND consumed_at IS NULL', [now, challengeId]);
  if (done.affectedRows !== 1) return { ok: false, reason: 'expired' };
  return { ok: true, phone: '0' + mobile };
}

module.exports = { CODE_LENGTH, isAdminPhone, cleanCode, start, verify };
