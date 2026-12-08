'use strict';
const helmet = require('helmet');

/**
 * هدرهای امنیتی + CSP سخت‌گیرانه: هیچ اسکریپت درون‌خطی یا خارجی مجاز نیست.
 * upgrade-insecure-requests خاموش است تا اجرای برنامه روی شبکه داخلی با HTTP (مثل http://192.168.1.10:3000) خراب نشود.
 */
function security() {
  return helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        scriptSrcAttr: ["'none'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:'],
        fontSrc: ["'self'"],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"]
      }
    },
    crossOriginEmbedderPolicy: false,
    referrerPolicy: { policy: 'same-origin' }
  });
}

/** پاسخ صفحات داینامیک (که اطلاعات مالی دارند) نباید در کش مرورگر/پراکسی بماند. */
function noStore(req, res, next) {
  res.set('Cache-Control', 'no-store');
  next();
}

module.exports = { security, noStore };
