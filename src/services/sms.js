'use strict';
// ارسال پیامک اقساط از طریق SMS.ir (https://api.sms.ir/v1) یا درایور «log» برای توسعه/تست.
// هر ارسال (موفق، ناموفق یا فقط-لاگ) در جدول sms_log ثبت می‌شود.
//
// دو حالت ارسال SMS.ir:
//   - قالب (verify): اگر SMSIR_*_TEMPLATE_ID تنظیم شده باشد. پارامترهای قالب: NAME, INVOICE, AMOUNT, REMAINING, STORE, TOKEN
//     (مقدار هر پارامتر حداکثر ۲۵ کاراکتر؛ لینک کامل جا نمی‌شود، پس در متن قالب بنویسید: https://دامنه-شما/p/#TOKEN#)
//   - متن آزاد (bulk): با SMSIR_LINE_NUMBER و متن قابل ویرایش در صفحه تنظیمات
const config = require('../config');
const { pool } = require('../db/pool');
const settings = require('./settings');
const { faNum, faId } = require('../lib/format');
const { toMobile } = require('../lib/normalize');

const PARAM_MAX = 25;
const STATUS_MESSAGES = {
  0: 'خطای سیستمی SMS.ir',
  10: 'کلید API نامعتبر است',
  11: 'کلید API غیرفعال است',
  12: 'کلید API به IPهای مشخصی محدود است',
  13: 'حساب SMS.ir غیرفعال است',
  14: 'حساب SMS.ir معلق است',
  20: 'تعداد درخواست بیش از حد مجاز',
  101: 'شماره خط نامعتبر است',
  102: 'اعتبار حساب کافی نیست',
  104: 'شماره موبایل نامعتبر است',
  113: 'قالب پیامک یافت نشد',
  114: 'مقدار یکی از پارامترهای قالب بیش از ۲۵ کاراکتر است',
  115: 'شماره در لیست سیاه است',
  117: 'متن پیامک تأیید نشده است',
  123: 'خط ارسال نیاز به فعال‌سازی دارد'
};

/** جایگزینی {name} و ... در متن */
function render(text, vars) {
  return String(text).replace(/\{(\w+)\}/g, (all, k) => (vars[k] !== undefined ? String(vars[k]) : all));
}

const clip = v => String(v).slice(0, PARAM_MAX);

/** آدرس عمومی لینک پرداخت */
function payUrl(token, origin) {
  const base = config.publicUrl || origin || '';
  return `${base}/p/${token}`;
}

/** آیا لینک‌ها برای مشتری قابل باز شدن هستند؟ (localhost/IP داخلی برای مشتری بی‌فایده است) */
function publicUrlWarning(origin) {
  const base = config.publicUrl || origin || '';
  if (!config.publicUrl) return 'PUBLIC_URL در فایل .env تنظیم نشده؛ لینک‌ها با آدرس فعلی مرورگر ساخته می‌شوند.';
  if (/\/\/(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(base)) return 'PUBLIC_URL یک آدرس داخلی است و مشتری نمی‌تواند آن را باز کند.';
  return null;
}

async function smsirRequest(path, body) {
  const res = await fetch(config.sms.baseUrl + path, {
    method: 'POST',
    headers: { 'X-API-KEY': config.sms.apiKey, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000)
  });
  let data = null;
  try { data = await res.json(); } catch { /* پاسخ غیر JSON */ }
  if (res.status === 401) return { ok: false, error: STATUS_MESSAGES[10] };
  if (!data) return { ok: false, error: `پاسخ نامعتبر از SMS.ir (HTTP ${res.status})` };
  if (data.status !== 1) return { ok: false, error: STATUS_MESSAGES[data.status] || data.message || `خطای SMS.ir (کد ${data.status})` };
  const ref = data.data && (data.data.messageId || data.data.packId);
  if (data.data && Array.isArray(data.data.messageIds) && !data.data.messageIds[0]) {
    return { ok: false, error: data.data.messageIds[0] === 0 ? STATUS_MESSAGES[115] : 'شماره یا متن نامعتبر بود و پیامک ارسال نشد' };
  }
  return { ok: true, ref: ref ? String(ref) : '' };
}

async function log({ invoiceId, phone, kind, message, status, ref = '', error = '' }) {
  await pool.query(
    'INSERT INTO sms_log (invoice_id, phone, kind, message, status, provider_ref, error, created_at) VALUES (?,?,?,?,?,?,?,?)',
    [invoiceId || null, phone, kind, message, status, ref, String(error).slice(0, 500), new Date()]);
}

/**
 * @param {{phone:string, kind:'reminder'|'receipt'|'test'|'otp', invoiceId?:string, text:string, logText?:string,
 *          templateId?:string, params?:Record<string,string>}} msg
 *   logText: متنی که به‌جای text در sms_log ذخیره می‌شود (برای پیامک‌های محرمانه مثل کد ورود)
 * @returns {Promise<{ok:boolean, status:'sent'|'logged'|'failed', error?:string}>}
 */
async function send({ phone, kind, invoiceId, text, logText = text, templateId, params = {} }) {
  const mobile = toMobile(phone);
  if (!mobile) {
    await log({ invoiceId, phone: String(phone || ''), kind, message: logText, status: 'failed', error: 'شماره موبایل ایران نیست' });
    return { ok: false, status: 'failed', error: `شماره ${phone} موبایل معتبر ایران نیست.` };
  }
  const shown = '0' + mobile;

  if (config.sms.driver !== 'smsir') {
    if (!config.isTest) console.log(`[sms:log] ${kind} → ${shown}\n${text}`);
    await log({ invoiceId, phone: shown, kind, message: logText, status: 'logged' });
    return { ok: true, status: 'logged' };
  }

  let result;
  try {
    if (templateId) {
      result = await smsirRequest('/send/verify', {
        mobile,
        templateId: Number(templateId),
        parameters: Object.entries(params).map(([name, value]) => ({ name, value: clip(value) }))
      });
    } else if (config.sms.lineNumber) {
      result = await smsirRequest('/send/bulk', { lineNumber: Number(config.sms.lineNumber), messageText: text, mobiles: [mobile] });
    } else {
      result = { ok: false, error: 'نه شماره خط (SMSIR_LINE_NUMBER) و نه شناسه قالب تنظیم شده است.' };
    }
  } catch (err) {
    result = { ok: false, error: err.name === 'TimeoutError' ? 'پاسخی از SMS.ir دریافت نشد (timeout)' : `خطای ارتباط با SMS.ir: ${err.message}` };
  }
  await log({ invoiceId, phone: shown, kind, message: logText, status: result.ok ? 'sent' : 'failed', ref: result.ref, error: result.error });
  return result.ok ? { ok: true, status: 'sent' } : { ok: false, status: 'failed', error: result.error };
}

/** پیامک یادآوری مانده حساب */
function sendReminder(bal, { token, origin }) {
  const s = settings.get();
  const vars = {
    name: bal.customerName, invoice: faId(bal.number), amount: faNum(bal.remaining),
    remaining: faNum(bal.remaining), store: s.storeName, link: payUrl(token, origin)
  };
  return send({
    phone: bal.customerPhone, kind: 'reminder', invoiceId: bal.invoiceId,
    text: render(s.smsReminderText, vars),
    templateId: config.sms.reminderTemplateId,
    params: { NAME: vars.name, INVOICE: vars.invoice, AMOUNT: vars.amount, REMAINING: vars.remaining, STORE: vars.store, TOKEN: token }
  });
}

/** پیامک رسید پرداخت */
function sendReceipt(bal, amount) {
  const s = settings.get();
  const remaining = Math.max(0, bal.remaining - amount);
  const vars = { name: bal.customerName, invoice: faId(bal.number), amount: faNum(amount), remaining: faNum(remaining), store: s.storeName, link: '' };
  return send({
    phone: bal.customerPhone, kind: 'receipt', invoiceId: bal.invoiceId,
    text: render(s.smsReceiptText, vars),
    templateId: config.sms.receiptTemplateId,
    params: { NAME: vars.name, INVOICE: vars.invoice, AMOUNT: vars.amount, REMAINING: vars.remaining, STORE: vars.store, TOKEN: '' }
  });
}

/**
 * پیامک کد ورود. کد هرگز در sms_log ذخیره نمی‌شود.
 * حالت قالب: SMSIR_OTP_TEMPLATE_ID با پارامتر #CODE#. حالت متن آزاد: با خط آخر «@دامنه #کد» برای پرکردن خودکار (WebOTP).
 */
function sendOtp(mobile, code) {
  const s = settings.get();
  let text = `کد ورود به پنل ${s.storeName}: ${code}\nاین کد را در اختیار هیچ‌کس قرار ندهید.`;
  const host = config.publicUrl ? new URL(config.publicUrl).host : '';
  if (host) text += `\n\n@${host} #${code}`;
  return send({
    phone: mobile, kind: 'otp', text,
    logText: 'کد ورود به پنل (محرمانه)',
    templateId: config.sms.otpTemplateId,
    params: { CODE: code }
  });
}

/** آخرین پیامک‌های یک فاکتور */
async function history(invoiceId, limit = 10) {
  const [rows] = await pool.query(
    'SELECT kind, status, error, phone, created_at FROM sms_log WHERE invoice_id = ? ORDER BY created_at DESC, id DESC LIMIT ?', [invoiceId, limit]);
  return rows.map(r => ({ kind: r.kind, status: r.status, error: r.error, phone: r.phone, createdAt: r.created_at }));
}

/** آیا در ۲۴ ساعت گذشته یادآوری موفق برای این فاکتور ارسال شده است؟ */
async function remindedRecently(invoiceId, hours = 24) {
  const [[r]] = await pool.query(
    "SELECT COUNT(*) AS n FROM sms_log WHERE invoice_id = ? AND kind = 'reminder' AND status <> 'failed' AND created_at >= ?",
    [invoiceId, new Date(Date.now() - hours * 3600_000)]);
  return Number(r.n) > 0;
}

function status() {
  const s = config.sms;
  return {
    driver: s.driver,
    live: s.driver === 'smsir',
    mode: s.reminderTemplateId ? 'template' : s.lineNumber ? 'text' : 'none',
    lineNumber: s.lineNumber,
    reminderTemplateId: s.reminderTemplateId,
    receiptTemplateId: s.receiptTemplateId,
    otpTemplateId: s.otpTemplateId
  };
}

module.exports = { toMobile, render, payUrl, publicUrlWarning, send, sendReminder, sendReceipt, sendOtp, history, remindedRecently, status };
