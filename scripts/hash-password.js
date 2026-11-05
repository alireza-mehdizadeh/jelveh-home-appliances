'use strict';
// ساخت هش رمز عبور مدیر برای ADMIN_PASSWORD_HASH در فایل .env
// اجرا: npm run hash-password   (رمز بدون نمایش روی صفحه پرسیده می‌شود)
const readline = require('readline');
const { hashPassword } = require('../src/lib/password');

function ask(question) {
  return new Promise(resolve => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = s => { if (s.includes(question)) rl.output.write(s); }; // رمز تایپ‌شده نمایش داده نشود
    rl.question(question, answer => { rl.close(); process.stdout.write('\n'); resolve(answer); });
  });
}

(async () => {
  const pw = process.env.PASSWORD || (await ask('رمز عبور جدید: '));
  if (!pw || pw.length < 8) {
    console.error('رمز باید حداقل ۸ کاراکتر باشد.');
    process.exit(1);
  }
  const hash = await hashPassword(pw);
  console.log('\nاین خط را در فایل .env قرار دهید و ADMIN_PASSWORD را حذف کنید:\n');
  console.log(`ADMIN_PASSWORD_HASH=${hash}`);
})();
