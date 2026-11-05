'use strict';
const { str, toEnDigits } = require('./normalize');

function pageParam(value) {
  const n = Number.parseInt(toEnDigits(str(value)), 10);
  return Number.isInteger(n) && n > 0 && n < 1_000_000 ? n : 1;
}

/**
 * مدل صفحه‌بندی برای قالب partials/pagination
 * @param {{page:number, pageSize:number, total:number, path:string, query?:Record<string,string>}} p
 */
function paginate({ page, pageSize, total, path, query = {} }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const current = Math.min(page, pages);
  const url = n => {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) if (v) params.set(k, v);
    if (n > 1) params.set('page', String(n));
    const qs = params.toString();
    return qs ? `${path}?${qs}` : path;
  };
  const items = [];
  for (let n = 1; n <= pages; n++) {
    if (n === 1 || n === pages || Math.abs(n - current) <= 1) items.push({ n, url: url(n), current: n === current });
    else if (items.length && !items[items.length - 1].gap) items.push({ gap: true });
  }
  return {
    page: current,
    pages,
    total,
    from: total === 0 ? 0 : (current - 1) * pageSize + 1,
    to: Math.min(current * pageSize, total),
    prev: current > 1 ? url(current - 1) : null,
    next: current < pages ? url(current + 1) : null,
    items
  };
}

module.exports = { pageParam, paginate };
