'use strict';

const wantsJson = req => req.path.startsWith('/api/') || req.originalUrl.startsWith('/api/') || req.xhr;

/** فقط مسیرهای داخلی امن (جلوگیری از open redirect) */
function safeReturnTo(url) {
  return typeof url === 'string' && url.startsWith('/') && !url.startsWith('//') && !url.startsWith('/\\') ? url : '/';
}

function requireAuth(req, res, next) {
  if (req.session && req.session.user) return next();
  if (wantsJson(req)) return res.status(401).json({ error: 'نشست شما به پایان رسیده است؛ دوباره وارد شوید.' });
  // فقط ناوبری صفحه (نه درخواست تصویر/فایل) به‌عنوان مقصد بعد از ورود ذخیره می‌شود
  const dest = req.get('sec-fetch-dest');
  if (req.method === 'GET' && (!dest || dest === 'document')) req.session.returnTo = req.originalUrl;
  return res.redirect('/login');
}

module.exports = { requireAuth, safeReturnTo, wantsJson };
