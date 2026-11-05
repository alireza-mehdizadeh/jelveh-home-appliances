'use strict';
// محافظت CSRF با توکن همگام (synchronizer token) ذخیره‌شده در سشن.
const crypto = require('crypto');
const { safeEqual } = require('../lib/password');
const { HttpError } = require('../lib/http-error');

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function ensureToken(req) {
  if (!req.session.csrfToken) req.session.csrfToken = crypto.randomBytes(32).toString('base64url');
  return req.session.csrfToken;
}

function csrf() {
  return (req, res, next) => {
    res.locals.csrfToken = ensureToken(req);
    if (SAFE_METHODS.has(req.method)) return next();
    const sent = (req.body && req.body._csrf) || req.get('x-csrf-token');
    if (typeof sent === 'string' && safeEqual(sent, req.session.csrfToken)) return next();
    return next(new HttpError(403, 'اعتبار فرم به پایان رسیده است. صفحه را تازه کنید و دوباره تلاش کنید.', { code: 'EBADCSRFTOKEN' }));
  };
}

module.exports = { csrf, ensureToken };
