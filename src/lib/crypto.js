'use strict';
// توابع رمزنگاری کمکی (بدون وابستگی خارجی).
const crypto = require('crypto');

/** مقایسه زمان-ثابت دو رشته (طول رشته‌ها هم نشت نمی‌کند). */
function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

/** HMAC-SHA256 به‌صورت hex */
function hmac(key, value) {
  return crypto.createHmac('sha256', key).update(String(value)).digest('hex');
}

/** کد عددی تصادفی امن با طول ثابت (صفرهای ابتدایی حفظ می‌شوند) */
function randomDigits(length) {
  return String(crypto.randomInt(0, 10 ** length)).padStart(length, '0');
}

module.exports = { safeEqual, hmac, randomDigits };
