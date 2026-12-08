'use strict';
// اعتبارسنجی و قالب‌بندی شماره کارت و شبا
const { toEnDigits, str } = require('./normalize');

/** فقط ارقام شماره کارت (۱۶ رقم) */
const normalizeCard = v => toEnDigits(str(v)).replace(/\D/g, '');

/** الگوریتم Luhn (رقم کنترل کارت‌های بانکی) */
function isValidCard(card) {
  if (!/^\d{16}$/.test(card)) return false;
  let sum = 0;
  for (let i = 0; i < 16; i++) {
    let d = Number(card[i]);
    if (i % 2 === 0) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return sum % 10 === 0;
}

/** شبا: IR + ۲۴ رقم، با فاصله یا بدون آن */
function normalizeSheba(v) {
  const s = toEnDigits(str(v)).toUpperCase().replace(/[\s-]/g, '');
  if (!s) return '';
  return s.startsWith('IR') ? s : 'IR' + s;
}

/** کنترل mod-97 استاندارد IBAN */
function isValidSheba(sheba) {
  if (!/^IR\d{24}$/.test(sheba)) return false;
  const rearranged = sheba.slice(4) + '1827' + sheba.slice(2, 4); // I=18, R=27
  let rem = 0;
  for (const ch of rearranged) rem = (rem * 10 + Number(ch)) % 97;
  return rem === 1;
}

const formatCard = card => (card ? card.replace(/(\d{4})(?=\d)/g, '$1 ') : '');
const formatSheba = sheba => (sheba ? sheba.replace(/(.{4})(?=.)/g, '$1 ') : '');

module.exports = { normalizeCard, isValidCard, normalizeSheba, isValidSheba, formatCard, formatSheba };
