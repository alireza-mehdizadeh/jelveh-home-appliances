'use strict';

/** خطای HTTP با پیام قابل نمایش به کاربر (expose=true برای خطاهای 4xx). */
class HttpError extends Error {
  constructor(status, message, { expose = status < 500, code } = {}) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.expose = expose;
    if (code) this.code = code;
  }
}

/** خطای اعتبارسنجی/منطق کسب‌وکار که پیامش مستقیماً به کاربر نمایش داده می‌شود. */
class UserError extends HttpError {
  constructor(message, { status = 422, field } = {}) {
    super(status, message, { expose: true });
    this.name = 'UserError';
    this.field = field;
  }
}

module.exports = { HttpError, UserError };
