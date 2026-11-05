'use strict';
// هش و مقایسه امن رمز عبور با scrypt (بدون وابستگی خارجی).
const crypto = require('crypto');

const KEY_LEN = 64;
const PARAMS = { N: 16384, r: 8, p: 1 };

function scrypt(password, salt, params = PARAMS) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, KEY_LEN, { ...params, maxmem: 64 * 1024 * 1024 }, (err, key) => (err ? reject(err) : resolve(key)));
  });
}

/** خروجی: scrypt:N:r:p:saltBase64url:hashBase64url (بدون $ تا در shell/docker تفسیر نشود) */
async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(String(password), salt);
  return ['scrypt', PARAMS.N, PARAMS.r, PARAMS.p, salt.toString('base64url'), key.toString('base64url')].join(':');
}

async function verifyPassword(password, stored) {
  const parts = String(stored || '').split(':');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, N, r, p, saltB64, hashB64] = parts;
  const expected = Buffer.from(hashB64, 'base64url');
  if (expected.length !== KEY_LEN) return false;
  const key = await scrypt(String(password), Buffer.from(saltB64, 'base64url'), { N: Number(N), r: Number(r), p: Number(p) });
  return crypto.timingSafeEqual(key, expected);
}

/** مقایسه زمان-ثابت دو رشته (طول رشته‌ها هم نشت نمی‌کند). */
function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

module.exports = { hashPassword, verifyPassword, safeEqual };
