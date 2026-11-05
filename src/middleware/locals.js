'use strict';
const { currentUser } = require('./auth');

/**
 * متغیرهای مشترک قالب‌ها + پیام فلش.
 * پیام فلش فقط هنگام رندر واقعی یک صفحه مصرف می‌شود (نه در ریدایرکت‌ها یا درخواست‌های API).
 */
function locals() {
  return (req, res, next) => {
    res.locals.user = currentUser(req);
    res.locals.currentPath = req.path;
    res.locals.flash = null;

    req.flash = (type, text) => { req.session.flash = { type, text }; };

    const render = res.render.bind(res);
    res.render = (view, opts, cb) => {
      if (req.session && req.session.flash) {
        res.locals.flash = req.session.flash;
        delete req.session.flash;
      }
      return render(view, opts, cb);
    };
    next();
  };
}

module.exports = { locals };
