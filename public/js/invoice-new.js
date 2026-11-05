/* صفحه صدور فاکتور جدید */
(function () {
  'use strict';
  var Jel = window.Jel;
  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };

  var data = JSON.parse($('#invoice-data').textContent);
  var productsById = new Map(data.products.map(function (p) { return [p.id, p]; }));
  var customersById = new Map(data.customers.map(function (c) { return [c.id, c]; }));

  var form = $('#invoiceForm');
  var body = $('#linesBody');
  var table = $('#linesTable');
  var productSelect = $('#productSelect');
  var customerSelect = $('#customerId');
  var discountInput = $('#discountInput');
  var discountPercent = $('#discountPercent');
  var discountNote = $('#discountNote');
  var formErrors = $('#formErrors');
  var prepaymentInput = $('#prepayment');

  /** @type {{productId:string, name:string, price:number, max:number, qty:number, fee:number, row?:HTMLTableRowElement}[]} */
  var lines = [];
  var discount = { mode: 'amount', percent: 0 };

  /* ---------------- محاسبات ---------------- */
  function isCredit() {
    var r = $('input[name="payment"]:checked');
    return !!r && r.value === 'غیرنقدی';
  }
  function feeOf(l) { return isCredit() ? l.fee : 0; }
  function lineTotal(l) { return l.qty * (l.price + feeOf(l)); }
  function totals() {
    var sub = 0;
    var fee = 0;
    lines.forEach(function (l) { sub += l.qty * l.price; fee += l.qty * feeOf(l); });
    var gross = sub + fee;
    var requested;
    if (discount.mode === 'percent') requested = Math.round((gross * discount.percent) / 100);
    else requested = Jel.parseInt(discountInput.value) || 0;
    var disc = Math.min(Math.max(requested, 0), gross);
    return { sub: sub, fee: fee, gross: gross, requested: requested, disc: disc, total: gross - disc };
  }

  function updateTotals() {
    var t = totals();
    $('#subTotal').textContent = Jel.faMoney(t.sub);
    $('#feeRow').hidden = t.fee === 0;
    $('#feeView').textContent = Jel.faMoney(t.fee);
    $('#discView').textContent = t.disc > 0 ? '− ' + Jel.faMoney(t.disc) : Jel.faMoney(0);
    $('#grandTotal').textContent = Jel.faMoney(t.total);
    // پیش‌پرداخت و مانده اقساط (فقط غیرنقدی)
    var pre = Jel.parseInt(prepaymentInput.value) || 0;
    var preNote = $('#prepaymentNote');
    if (pre > t.total) {
      preNote.textContent = 'پیش‌پرداخت از جمع فاکتور بیشتر است و به ' + Jel.faMoney(t.total) + ' محدود می‌شود.';
      preNote.classList.add('text-warn');
      pre = t.total;
    } else {
      preNote.textContent = '';
      preNote.classList.remove('text-warn');
    }
    $('#prepayView').textContent = Jel.faMoney(pre);
    $('#remainView').textContent = Jel.faMoney(t.total - pre);

    if (discount.mode === 'percent') {
      if (document.activeElement !== discountInput) discountInput.value = t.disc ? Jel.faNum(t.disc) : '';
      discountNote.textContent = discount.percent ? Jel.faNum(discount.percent) + '٪ از جمع فاکتور — با تغییر اقلام خودکار به‌روز می‌شود.' : '';
      discountNote.classList.remove('text-warn');
    } else if (t.requested > t.gross) {
      discountNote.textContent = 'تخفیف از جمع فاکتور بیشتر است و به ' + Jel.faMoney(t.gross) + ' محدود می‌شود.';
      discountNote.classList.add('text-warn');
    } else {
      discountNote.textContent = '';
      discountNote.classList.remove('text-warn');
    }

    lines.forEach(function (l) {
      if (l.row) $('[data-role="lineTotal"]', l.row).textContent = Jel.faNum(lineTotal(l)) + ' ت';
    });
    syncItemsField();
  }

  function syncItemsField() {
    $('#itemsJson').value = JSON.stringify(lines.map(function (l) {
      return { productId: l.productId, qty: l.qty, fee: isCredit() ? l.fee : 0 };
    }));
  }

  /* ---------------- ردیف‌های اقلام ---------------- */
  function buildRow(l) {
    var tr = document.createElement('tr');
    tr.dataset.id = l.productId;
    var name = Jel.esc(l.name);
    tr.innerHTML =
      '<td><div class="font-semibold">' + name + '</div><div class="text-[11px] faint">موجودی انبار: ' + Jel.faNum(l.max) + '</div></td>' +
      '<td class="whitespace-nowrap mono text-xs">' + Jel.faNum(l.price) + ' ت</td>' +
      '<td class="fee-col"><input type="text" inputmode="numeric" data-money data-role="fee" dir="ltr" class="input mono !w-28 !py-1.5 text-sm" placeholder="۰" aria-label="کارمزد هر واحد ' + name + '" /></td>' +
      '<td><div class="qty">' +
        '<button type="button" class="qty-btn" data-role="dec" aria-label="کاهش تعداد ' + name + '">−</button>' +
        '<input type="text" inputmode="numeric" data-int data-role="qty" dir="ltr" class="input mono qty-input" aria-label="تعداد ' + name + '" />' +
        '<button type="button" class="qty-btn" data-role="inc" aria-label="افزایش تعداد ' + name + '">+</button>' +
      '</div><div class="qty-note" data-role="qtyNote" aria-live="polite"></div></td>' +
      '<td class="font-bold whitespace-nowrap mono" data-role="lineTotal"></td>' +
      '<td><button type="button" class="btn-xs-danger" data-role="remove" aria-label="حذف ' + name + ' از فاکتور"></button></td>';
    $('[data-role="remove"]', tr).appendChild(Jel.icon('trash'));
    $('[data-role="qty"]', tr).value = Jel.toFaDigits(l.qty);
    $('[data-role="fee"]', tr).value = l.fee ? Jel.faNum(l.fee) : '';
    l.row = tr;
    return tr;
  }

  function renderEmptyState() {
    var empty = $('.empty-row', body);
    if (lines.length === 0 && !empty) {
      body.innerHTML = '<tr class="empty-row"><td colspan="6"><div class="empty">کالایی انتخاب نشده است.</div></td></tr>';
    } else if (lines.length > 0 && empty) {
      empty.remove();
    }
  }

  function findLine(id) {
    for (var i = 0; i < lines.length; i++) if (lines[i].productId === id) return lines[i];
    return null;
  }

  function setQty(l, qty, note) {
    l.qty = Math.min(Math.max(qty, 1), l.max);
    var input = $('[data-role="qty"]', l.row);
    if (document.activeElement !== input || note !== undefined) input.value = Jel.toFaDigits(l.qty);
    $('[data-role="qtyNote"]', l.row).textContent = note || '';
    $('[data-role="dec"]', l.row).disabled = l.qty <= 1;
    $('[data-role="inc"]', l.row).disabled = l.qty >= l.max;
  }

  function addProduct(id, qty) {
    var p = productsById.get(id);
    if (!p) return;
    var existing = findLine(id);
    if (existing) {
      setQty(existing, existing.qty + (qty || 1), existing.qty + (qty || 1) > existing.max ? 'حداکثر موجودی: ' + Jel.faNum(existing.max) : '');
      flash(existing.row);
    } else {
      if (p.stock <= 0) return;
      var l = { productId: id, name: p.name, price: p.salePrice, max: p.stock, qty: 1, fee: 0 };
      lines.push(l);
      renderEmptyState();
      body.appendChild(buildRow(l));
      var want = qty || 1;
      setQty(l, want, want > l.max ? 'موجودی فعلی ' + Jel.faNum(l.max) + ' عدد است؛ تعداد اصلاح شد.' : '');
    }
    clearFieldError(productSelect);
    updateTotals();
  }

  function flash(row) {
    row.classList.remove('row-flash');
    void row.offsetWidth; // ری‌استارت انیمیشن
    row.classList.add('row-flash');
  }

  function removeLine(l) {
    lines.splice(lines.indexOf(l), 1);
    l.row.remove();
    renderEmptyState();
    updateTotals();
    if (productSelect._cs) productSelect._cs.button.focus();
  }

  body.addEventListener('click', function (e) {
    var btn = e.target.closest('button[data-role]');
    if (!btn) return;
    var l = findLine(btn.closest('tr').dataset.id);
    if (!l) return;
    if (btn.dataset.role === 'remove') removeLine(l);
    else if (btn.dataset.role === 'inc') { setQty(l, l.qty + 1, l.qty + 1 > l.max ? 'حداکثر موجودی: ' + Jel.faNum(l.max) : ''); updateTotals(); }
    else if (btn.dataset.role === 'dec') { setQty(l, l.qty - 1, ''); updateTotals(); }
  });

  // تایپ در تعداد/کارمزد: فقط مدل و جمع‌ها به‌روز می‌شود (ردیف بازسازی نمی‌شود؛ مکان‌نما نمی‌پرد)
  body.addEventListener('input', function (e) {
    var el = e.target;
    var tr = el.closest('tr');
    var l = tr && findLine(tr.dataset.id);
    if (!l) return;
    if (el.dataset.role === 'qty') {
      var v = Jel.parseInt(el.value);
      var note = $('[data-role="qtyNote"]', tr);
      if (v === null || v < 1) { note.textContent = 'حداقل ۱'; return; }
      if (v > l.max) { l.qty = l.max; note.textContent = 'حداکثر موجودی: ' + Jel.faNum(l.max); }
      else { l.qty = v; note.textContent = ''; }
      $('[data-role="dec"]', tr).disabled = l.qty <= 1;
      $('[data-role="inc"]', tr).disabled = l.qty >= l.max;
      updateTotals();
    } else if (el.dataset.role === 'fee') {
      l.fee = Jel.parseInt(el.value) || 0;
      updateTotals();
    }
  });
  // خروج از فیلد تعداد: مقدار نهایی معتبر نمایش داده می‌شود
  body.addEventListener('focusout', function (e) {
    var el = e.target;
    if (el.dataset.role !== 'qty') return;
    var l = findLine(el.closest('tr').dataset.id);
    if (!l) return;
    el.value = Jel.toFaDigits(l.qty);
    var note = $('[data-role="qtyNote"]', l.row);
    if (note.textContent === 'حداقل ۱') note.textContent = '';
  });

  /* ---------------- انتخاب کالا ---------------- */
  productSelect.addEventListener('change', function () {
    var id = productSelect.value;
    if (!id) return;
    addProduct(id, 1);
    productSelect.value = '';
    productSelect.dispatchEvent(new Event('change')); // برچسب کمبوباکس ریست شود
  });

  /* ---------------- کارمزد و نحوه فروش ---------------- */
  function applyPaymentUI() {
    var credit = isCredit();
    table.classList.toggle('show-fee', credit);
    $('#feeBar').hidden = !credit;
    $('#prepaymentBox').hidden = !credit;
    $('#creditRows').hidden = !credit;
    prepaymentInput.disabled = !credit;
    $('#prepaymentMethod').disabled = !credit;
    updateTotals();
  }
  $$('input[name="payment"]').forEach(function (r) { r.addEventListener('change', applyPaymentUI); });
  $('#applyFeeAll').addEventListener('click', function () {
    var v = Jel.parseInt($('#globalFee').value) || 0;
    lines.forEach(function (l) {
      l.fee = v;
      $('[data-role="fee"]', l.row).value = v ? Jel.faNum(v) : '';
    });
    updateTotals();
  });

  /* ---------------- تخفیف ---------------- */
  function setPercent(p) {
    discount.mode = p > 0 ? 'percent' : 'amount';
    discount.percent = p;
    discountPercent.value = p > 0 ? String(p) : '';
    if (p === 0) discountInput.value = '';
    $$('[data-percent]').forEach(function (b) { b.setAttribute('aria-pressed', String(Number(b.dataset.percent) === p && p > 0)); });
    updateTotals();
  }
  $$('[data-percent]').forEach(function (b) {
    b.addEventListener('click', function () { setPercent(Number(b.dataset.percent)); });
  });
  discountInput.addEventListener('input', function () {
    if (discount.mode === 'percent') {
      discount.mode = 'amount';
      discountPercent.value = '';
      $$('[data-percent]').forEach(function (b) { b.setAttribute('aria-pressed', 'false'); });
    }
    clearFieldError(discountInput);
    updateTotals();
  });
  prepaymentInput.addEventListener('input', updateTotals);
  prepaymentInput.addEventListener('blur', function () {
    var t = totals();
    var pre = Jel.parseInt(prepaymentInput.value) || 0;
    if (pre > t.total) { prepaymentInput.value = t.total ? Jel.faNum(t.total) : ''; updateTotals(); }
  });
  discountInput.addEventListener('blur', function () {
    var t = totals();
    if (discount.mode === 'amount' && t.requested > t.gross) {
      discountInput.value = t.gross ? Jel.faNum(t.gross) : '';
      updateTotals();
    }
  });

  /* ---------------- مشتری ---------------- */
  var existingPanel = $('#existingPanel');
  var newPanel = $('#newPanel');

  function setCustomerMode(mode, focus) {
    var isNew = mode === 'new';
    $$('input[name="customerMode"]').forEach(function (r) { r.checked = r.value === mode; });
    existingPanel.hidden = isNew;
    newPanel.hidden = !isNew;
    newPanel.disabled = !isNew;
    if (focus) {
      if (isNew) $('#nc-name').focus();
      else if (customerSelect._cs) customerSelect._cs.button.focus();
    }
  }
  $$('input[name="customerMode"]').forEach(function (r) {
    r.addEventListener('change', function () { if (r.checked) setCustomerMode(r.value, false); });
  });

  function renderCustomerCard() {
    var box = $('#customerCard');
    var c = customersById.get(customerSelect.value);
    if (!c) { box.hidden = true; box.textContent = ''; return; }
    box.hidden = false;
    box.innerHTML =
      '<div class="flex items-center justify-between gap-2"><b>' + Jel.esc(c.name) + '</b><span dir="ltr" class="mono">' + Jel.esc(c.phone) + '</span></div>' +
      '<div class="muted mt-1">' + (c.address ? Jel.esc(c.address) : 'آدرس ثبت نشده') + (c.nationalId ? ' · کد ملی: <span class="mono">' + Jel.esc(c.nationalId) + '</span>' : '') + '</div>';
  }
  customerSelect.addEventListener('change', function () {
    renderCustomerCard();
    if (customerSelect.value) clearFieldError(customerSelect);
  });
  renderCustomerCard();

  // «ثبت به‌عنوان مشتری جدید» از داخل لیست جست‌وجو
  customerSelect.addEventListener('cs:create', function (e) {
    var q = (e.detail && e.detail.query) || '';
    setCustomerMode('new', false);
    var digits = Jel.normalizePhone(q);
    if (/^\+?\d{4,15}$/.test(digits)) { $('#nc-phone').value = digits; $('#nc-name').focus(); checkPhone(); }
    else { if (q) $('#nc-name').value = q; (q ? $('#nc-phone') : $('#nc-name')).focus(); }
  });

  // بررسی تکراری‌بودن شماره مشتری جدید
  var phoneHint = $('#ncPhoneHint');
  function checkPhone() {
    var p = Jel.normalizePhone($('#nc-phone').value);
    var match = null;
    if (p.length >= 7) {
      customersById.forEach(function (c) { if (!match && Jel.normalizePhone(c.phone) === p) match = c; });
    }
    if (!match) { phoneHint.hidden = true; phoneHint.textContent = ''; return; }
    phoneHint.hidden = false;
    phoneHint.textContent = '';
    var msg = document.createElement('span');
    msg.textContent = 'این شماره متعلق به «' + match.name + '» است. ';
    var useBtn = document.createElement('button');
    useBtn.type = 'button';
    useBtn.className = 'btn-xs-primary';
    useBtn.textContent = 'انتخاب همین مشتری';
    useBtn.addEventListener('click', function () {
      customerSelect.value = match.id;
      customerSelect.dispatchEvent(new Event('change'));
      setCustomerMode('existing', true);
      phoneHint.hidden = true;
    });
    phoneHint.appendChild(msg);
    phoneHint.appendChild(useBtn);
  }
  $('#nc-phone').addEventListener('input', checkPhone);

  /* ---------------- اعتبارسنجی و ارسال ---------------- */
  function fieldTarget(el) { return el._cs ? el._cs.button : el; }
  function markInvalid(el) { fieldTarget(el).setAttribute('aria-invalid', 'true'); }
  function clearFieldError(el) {
    fieldTarget(el).removeAttribute('aria-invalid');
    el.removeAttribute('aria-invalid');
  }

  form.addEventListener('submit', function (e) {
    var problems = [];
    var firstInvalid = null;
    var add = function (msg, el) {
      problems.push(msg);
      if (el) { markInvalid(el); if (!firstInvalid) firstInvalid = fieldTarget(el); }
    };

    if (newPanel.disabled) {
      if (!customerSelect.value) add('مشتری را انتخاب کنید یا «مشتری جدید» را بزنید.', customerSelect);
    } else {
      var nameEl = $('#nc-name');
      var phoneEl = $('#nc-phone');
      if (!nameEl.value.trim()) add('نام مشتری جدید را وارد کنید.', nameEl);
      if (!/^\+?\d{7,15}$/.test(Jel.normalizePhone(phoneEl.value))) add('شماره تماس مشتری جدید معتبر نیست (۷ تا ۱۵ رقم).', phoneEl);
    }
    if (lines.length === 0) add('حداقل یک کالا به فاکتور اضافه کنید.', productSelect);
    lines.forEach(function (l) {
      var v = Jel.parseInt($('[data-role="qty"]', l.row).value);
      if (v === null || v < 1) add('تعداد «' + l.name + '» را وارد کنید.', $('[data-role="qty"]', l.row));
    });

    if (problems.length) {
      e.preventDefault();
      formErrors.hidden = false;
      formErrors.innerHTML = '<ul class="list-disc pr-4 space-y-0.5">' + problems.map(function (p) { return '<li>' + Jel.esc(p) + '</li>'; }).join('') + '</ul>';
      if (firstInvalid) firstInvalid.focus();
      return;
    }
    formErrors.hidden = true;
    // تخفیف نهایی (پس از سقف) ارسال شود
    var t = totals();
    discountInput.value = t.disc ? Jel.faNum(t.disc) : '';
    var pre = Math.min(Jel.parseInt(prepaymentInput.value) || 0, t.total);
    prepaymentInput.value = pre ? Jel.faNum(pre) : '';
    syncItemsField();
  });

  ['#nc-name', '#nc-phone'].forEach(function (s) { $(s).addEventListener('input', function () { clearFieldError($(s)); }); });

  /* ---------------- بازیابی پیش‌نویس (بعد از خطای سرور) ---------------- */
  (data.items || []).forEach(function (it) {
    var p = productsById.get(it.productId);
    if (!p || p.stock <= 0) return;
    addProduct(it.productId, it.qty);
    var l = findLine(it.productId);
    if (l && it.fee) { l.fee = it.fee; $('[data-role="fee"]', l.row).value = Jel.faNum(it.fee); }
  });
  var initialPercent = Number(Jel.digitsOnly(discountPercent.value));
  if (initialPercent > 0) setPercent(initialPercent);
  if (!newPanel.disabled) checkPhone();
  applyPaymentUI();
})();
