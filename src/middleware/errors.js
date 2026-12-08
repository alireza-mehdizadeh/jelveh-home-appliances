'use strict';
const { wantsJson } = require('./auth');

const GENERIC = 'خطای غیرمنتظره‌ای رخ داد. لطفاً دوباره تلاش کنید؛ اگر تکرار شد با پشتیبانی تماس بگیرید.';

function notFound(req, res) {
  if (wantsJson(req)) return res.status(404).json({ error: 'یافت نشد.' });
  res.status(404).render('error', { title: 'صفحه یافت نشد', status: 404, message: 'صفحه‌ای که دنبالش هستید وجود ندارد یا جابه‌جا شده است.' });
}

function messageFor(err, status) {
  if (status === 413) return 'حجم اطلاعات ارسالی بیش از حد مجاز است.';
  if (status === 400 && err.type === 'entity.parse.failed') return 'اطلاعات ارسالی نامعتبر است.';
  if (status < 500 && err.expose !== false && err.message) return err.message;
  return GENERIC;
}

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  const status = Number(err.status || err.statusCode) || 500;
  if (status >= 500) console.error(`[error] ${req.method} ${req.originalUrl}`, err);
  if (res.headersSent) return req.socket.destroy();

  const message = messageFor(err, status);
  if (wantsJson(req)) return res.status(status).json({ error: message });

  res.status(status).render('error', {
    title: status === 403 ? 'درخواست نامعتبر' : 'خطا',
    status,
    message
  }, (renderErr, html) => {
    if (renderErr) {
      console.error('[error] failed to render error page', renderErr);
      return res.type('text/plain; charset=utf-8').send(message);
    }
    res.send(html);
  });
}

module.exports = { notFound, errorHandler };
