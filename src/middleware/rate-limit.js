'use strict';

/**
 * محدودکننده ساده تلاش‌های ناموفق ورود (در حافظه، برای یک نمونه سرور).
 * پس از max تلاش ناموفق در windowMs، کلید تا پایان پنجره قفل می‌شود.
 */
function createLimiter({ windowMs = 15 * 60 * 1000, max = 10 } = {}) {
  const hits = new Map();

  const timer = setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (v.reset <= now) hits.delete(k);
  }, windowMs);
  timer.unref();

  return {
    /** ثانیه‌های باقی‌مانده تا رفع قفل؛ صفر یعنی آزاد */
    retryAfter(key) {
      const h = hits.get(key);
      if (!h) return 0;
      if (h.reset <= Date.now()) { hits.delete(key); return 0; }
      return h.count >= max ? Math.ceil((h.reset - Date.now()) / 1000) : 0;
    },
    fail(key) {
      const now = Date.now();
      const h = hits.get(key);
      if (!h || h.reset <= now) hits.set(key, { count: 1, reset: now + windowMs });
      else h.count += 1;
    },
    reset(key) { hits.delete(key); }
  };
}

module.exports = { createLimiter };
