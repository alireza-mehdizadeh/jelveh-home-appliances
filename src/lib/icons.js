'use strict';
// رندر آیکون‌های Lucide به‌صورت SVG درون‌خطی در سمت سرور.
// مزیت: بدون اسکریپت ۴۰۰ کیلوبایتی سمت کاربر و بدون پرش/تأخیر در نمایش آیکون‌ها.
const { icons } = require('lucide');

const cache = new Map();
const escAttr = v => String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

function pascal(name) {
  return String(name).replace(/(^|-)([a-z0-9])/g, (_, __, c) => c.toUpperCase());
}

function renderNode([tag, attrs]) {
  const a = Object.entries(attrs).map(([k, v]) => `${k}="${escAttr(v)}"`).join(' ');
  return `<${tag} ${a}/>`;
}

/**
 * @param {string} name نام kebab-case آیکون (مثل "receipt-text")
 * @param {string} [cls] کلاس CSS (پیش‌فرض ico)
 */
function icon(name, cls = 'ico') {
  const key = name + '|' + cls;
  if (cache.has(key)) return cache.get(key);
  const node = icons[pascal(name)];
  if (!node) throw new Error(`Unknown lucide icon: ${name}`);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" class="${escAttr(cls)}" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${node.map(renderNode).join('')}</svg>`;
  cache.set(key, svg);
  return svg;
}

module.exports = { icon };
