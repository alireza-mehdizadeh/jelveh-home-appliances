/* جلوه — رفتارهای مشترک سمت کاربر.
 * بدون اسکریپت درون‌خطی (سازگار با CSP: script-src 'self'). */
(function () {
  'use strict';

  var FA = '۰۱۲۳۴۵۶۷۸۹';
  var AR = '٠١٢٣٤٥٦٧٨٩';
  var nf = new Intl.NumberFormat('fa-IR');

  var Jel = (window.Jel = {
    toEnDigits: function (s) {
      return String(s == null ? '' : s)
        .replace(/[۰-۹]/g, function (d) { return String(FA.indexOf(d)); })
        .replace(/[٠-٩]/g, function (d) { return String(AR.indexOf(d)); });
    },
    toFaDigits: function (s) {
      return String(s == null ? '' : s).replace(/[0-9]/g, function (d) { return FA[Number(d)]; });
    },
    digitsOnly: function (s) { return Jel.toEnDigits(s).replace(/\D/g, ''); },
    /** عدد صحیح از ورودی کاربر؛ خالی => null */
    parseInt: function (s) {
      var d = Jel.digitsOnly(s).slice(0, 15);
      return d === '' ? null : Number(d);
    },
    faNum: function (n) { return nf.format(Number(n) || 0); },
    faMoney: function (n) { return nf.format(Number(n) || 0) + ' تومان'; },
    /** متن قابل مقایسه برای جست‌وجو: ارقام انگلیسی، ی/ک فارسی، بدون نیم‌فاصله، حروف کوچک */
    normalize: function (s) {
      return Jel.toEnDigits(s)
        .replace(/ي/g, 'ی').replace(/ك/g, 'ک')
        .replace(/[‌‎‏]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
    },
    normalizePhone: function (s) {
      var p = Jel.toEnDigits(s).replace(/[\s\-().‌]/g, '');
      return p.indexOf('00') === 0 ? '+' + p.slice(2) : p;
    },
    esc: function (s) {
      return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
      });
    },
    /** نسخه‌ای از آیکون SVG که سرور در <template id="tpl-icon-NAME"> رندر کرده */
    icon: function (name) {
      var t = document.getElementById('tpl-icon-' + name);
      return t ? t.content.firstElementChild.cloneNode(true) : document.createElement('span');
    }
  });

  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };

  /* ---------------- ورودی‌های عددی ---------------- */
  // data-money: جداکننده هزارگان زنده | data-int: فقط رقم
  function reformat(el, money) {
    var old = el.value;
    var caret = typeof el.selectionStart === 'number' ? el.selectionStart : old.length;
    var digitsBefore = Jel.digitsOnly(old.slice(0, caret)).length;
    var digits = Jel.digitsOnly(old).replace(/^0+(?=\d)/, '').slice(0, 15);
    var next = digits === '' ? '' : money ? Jel.faNum(digits) : Jel.toFaDigits(digits);
    if (next === old) return;
    el.value = next;
    if (document.activeElement !== el) return;
    var pos = 0;
    var seen = 0;
    while (pos < next.length && seen < digitsBefore) {
      if (/[0-9۰-۹]/.test(next[pos])) seen++;
      pos++;
    }
    try { el.setSelectionRange(pos, pos); } catch (_) { /* نوع ورودی پشتیبانی نمی‌کند */ }
  }
  Jel.formatInput = function (el) {
    if (el.matches('input[data-money]')) reformat(el, true);
    else if (el.matches('input[data-int]')) reformat(el, false);
  };
  document.addEventListener('input', function (e) {
    var el = e.target;
    if (el && el.matches && el.matches('input[data-money], input[data-int]')) Jel.formatInput(el);
  });
  $$('input[data-money], input[data-int]').forEach(Jel.formatInput);

  // هنگام ارسال فرم، رقم خام انگلیسی ارسال می‌شود (مقدار نمایشی دست‌نخورده می‌ماند)
  document.addEventListener('formdata', function (e) {
    $$('input[data-money][name], input[data-int][name]', e.target).forEach(function (el) {
      if (!el.disabled) e.formData.set(el.name, Jel.digitsOnly(el.value));
    });
  }, true);

  /* ---------------- منوی کناری (موبایل) ---------------- */
  var sidebar = $('#sidebar');
  var overlay = $('#sideOverlay');
  var toggleBtn = $('[data-sidebar-toggle]');
  var desktop = window.matchMedia('(min-width: 768px)');

  function setSidebar(open) {
    if (!sidebar) return;
    sidebar.classList.toggle('is-open', open);
    if (overlay) overlay.hidden = !open;
    if (toggleBtn) toggleBtn.setAttribute('aria-expanded', String(open));
    document.body.classList.toggle('overflow-hidden', open && !desktop.matches);
    sidebar.inert = !open && !desktop.matches;
    if (open) { var first = $('a, button, input', sidebar); if (first) first.focus(); }
  }
  function syncSidebar() {
    if (!sidebar) return;
    if (desktop.matches) {
      sidebar.classList.remove('is-open');
      sidebar.inert = false;
      if (overlay) overlay.hidden = true;
      document.body.classList.remove('overflow-hidden');
    } else {
      sidebar.inert = !sidebar.classList.contains('is-open');
    }
  }
  if (sidebar) {
    syncSidebar();
    desktop.addEventListener('change', syncSidebar);
    if (toggleBtn) toggleBtn.addEventListener('click', function () { setSidebar(!sidebar.classList.contains('is-open')); });
    if (overlay) overlay.addEventListener('click', function () { setSidebar(false); });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && sidebar.classList.contains('is-open')) { setSidebar(false); if (toggleBtn) toggleBtn.focus(); }
    });
  }

  // جست‌وجو در منو
  var navSearch = $('#navSearch');
  if (navSearch) {
    navSearch.addEventListener('input', function () {
      var q = Jel.normalize(navSearch.value);
      var visible = 0;
      $$('#mainNav .nav-group').forEach(function (group) {
        var groupVisible = 0;
        $$('.navlink', group).forEach(function (a) {
          var hit = !q || Jel.normalize((a.dataset.nav || '') + ' ' + a.textContent).indexOf(q) !== -1;
          a.hidden = !hit;
          if (hit) groupVisible++;
        });
        group.hidden = groupVisible === 0;
        visible += groupVisible;
      });
      var empty = $('#navEmpty');
      if (empty) empty.hidden = visible > 0;
    });
    navSearch.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && navSearch.value) { e.stopPropagation(); navSearch.value = ''; navSearch.dispatchEvent(new Event('input')); }
    });
  }

  /* ---------------- پیام‌ها ---------------- */
  document.addEventListener('click', function (e) {
    var btn = e.target.closest && e.target.closest('[data-dismiss]');
    if (btn) { var box = btn.closest('[data-flash]'); if (box) box.remove(); }
  });

  /* ---------------- چاپ ---------------- */
  document.addEventListener('click', function (e) {
    if (e.target.closest && e.target.closest('[data-print]')) window.print();
  });
  if (document.body.hasAttribute('data-autoprint')) {
    var ready = document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve();
    ready.then(function () { setTimeout(function () { window.print(); }, 150); });
  }

  /* ---------------- دیالوگ تأیید (جایگزین confirm مرورگر) ---------------- */
  var dlg = $('#confirmDialog');
  function confirmAction(text, okLabel) {
    if (!dlg || typeof dlg.showModal !== 'function') return Promise.resolve(window.confirm(text));
    $('[data-confirm-text]', dlg).textContent = text;
    $('[data-confirm-ok]', dlg).textContent = okLabel || 'حذف';
    dlg.returnValue = '';
    dlg.showModal();
    return new Promise(function (resolve) {
      dlg.addEventListener('close', function () { resolve(dlg.returnValue === 'ok'); }, { once: true });
    });
  }
  if (dlg) {
    dlg.addEventListener('click', function (e) { if (e.target === dlg) dlg.close('cancel'); }); // کلیک بیرون کادر
  }
  Jel.confirm = confirmAction;

  document.addEventListener('submit', function (e) {
    var form = e.target;
    if (!form.dataset || !form.dataset.confirm) return;
    if (form.dataset.confirmed === '1') { delete form.dataset.confirmed; return; }
    e.preventDefault();
    e.stopImmediatePropagation();
    confirmAction(form.dataset.confirm, form.dataset.confirmOk).then(function (ok) {
      if (!ok) return;
      form.dataset.confirmed = '1';
      if (form.requestSubmit) form.requestSubmit(); else form.submit();
    });
  }, true);

  /* ---------------- جلوگیری از ارسال دوباره فرم ---------------- */
  document.addEventListener('submit', function (e) {
    var form = e.target;
    if (e.defaultPrevented || (form.method || '').toLowerCase() !== 'post') return;
    $$('button[type="submit"], button:not([type])', form).forEach(function (b) {
      b.disabled = true;
      b.setAttribute('data-was-enabled', '');
      b.setAttribute('aria-busy', 'true');
    });
  });
  // بازگشت با دکمه Back مرورگر (bfcache): دکمه‌ها دوباره فعال شوند
  window.addEventListener('pageshow', function (e) {
    if (!e.persisted) return;
    $$('[data-was-enabled]').forEach(function (b) {
      b.disabled = false;
      b.removeAttribute('data-was-enabled');
      b.removeAttribute('aria-busy');
    });
  });

  /* ---------------- حاشیه سود در فرم کالا ---------------- */
  var marginHint = $('[data-margin-hint]');
  if (marginHint) {
    var buy = $('#purchasePrice');
    var sell = $('#salePrice');
    var updateMargin = function () {
      var b = Jel.parseInt(buy.value);
      var s = Jel.parseInt(sell.value);
      if (!b || !s) { marginHint.hidden = true; return; }
      var diff = s - b;
      marginHint.hidden = false;
      marginHint.classList.toggle('text-warn', diff < 0);
      marginHint.textContent = diff < 0
        ? 'هشدار: قیمت فروش ' + Jel.faMoney(-diff) + ' کمتر از قیمت خرید است.'
        : 'سود هر واحد: ' + Jel.faMoney(diff) + ' (' + Jel.faNum(Math.round((diff / b) * 1000) / 10) + '٪)';
    };
    buy.addEventListener('input', updateMargin);
    sell.addEventListener('input', updateMargin);
    updateMargin();
  }

  /* ---------------- کمبوباکس جست‌وجوشونده (جایگزین select) ---------------- */
  var MAX_RENDER = 150;
  var uidCounter = 0;

  function optionData(o, i) {
    var name = (o.dataset.name || o.textContent || '').trim();
    var meta = (o.dataset.meta || '').trim();
    return { el: o, index: i, value: o.value, name: name, meta: meta, disabled: o.disabled, key: Jel.normalize(name + ' ' + meta) };
  }

  function enhanceSelect(sel) {
    if (sel._cs) return sel._cs;
    var id = sel.id || 'cs' + ++uidCounter;
    var wrap = document.createElement('div');
    wrap.className = 'cs';
    sel.parentNode.insertBefore(wrap, sel);
    wrap.appendChild(sel);
    sel.classList.add('cs-native');
    sel.tabIndex = -1;
    sel.setAttribute('aria-hidden', 'true');

    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'cs-btn input';
    btn.id = id + '-btn';
    btn.setAttribute('aria-haspopup', 'listbox');
    btn.setAttribute('aria-expanded', 'false');
    if (sel.getAttribute('aria-invalid')) btn.setAttribute('aria-invalid', sel.getAttribute('aria-invalid'));
    if (sel.getAttribute('aria-describedby')) btn.setAttribute('aria-describedby', sel.getAttribute('aria-describedby'));
    var valueEl = document.createElement('span');
    valueEl.className = 'cs-label';
    valueEl.id = id + '-value';
    btn.appendChild(valueEl);
    btn.appendChild(Jel.icon('chevron'));

    var label = sel.id ? document.querySelector('label[for="' + sel.id + '"]') : null;
    if (label) {
      label.id = label.id || id + '-lbl';
      label.htmlFor = btn.id;
      btn.setAttribute('aria-labelledby', label.id + ' ' + valueEl.id);
    }

    var panel = document.createElement('div');
    panel.className = 'cs-panel';
    panel.hidden = true;
    var searchWrap = document.createElement('div');
    searchWrap.className = 'cs-search';
    searchWrap.appendChild(Jel.icon('search'));
    var search = document.createElement('input');
    search.type = 'text';
    search.autocomplete = 'off';
    search.spellcheck = false;
    search.placeholder = 'تایپ کنید برای جست‌وجو...';
    search.setAttribute('role', 'combobox');
    search.setAttribute('aria-expanded', 'true');
    search.setAttribute('aria-autocomplete', 'list');
    search.setAttribute('aria-controls', id + '-list');
    search.setAttribute('aria-label', 'جست‌وجو در گزینه‌ها');
    searchWrap.appendChild(search);
    var list = document.createElement('div');
    list.className = 'cs-list';
    list.id = id + '-list';
    list.setAttribute('role', 'listbox');
    if (label) list.setAttribute('aria-labelledby', label.id);
    var empty = document.createElement('div');
    empty.className = 'cs-empty';
    empty.hidden = true;
    var more = document.createElement('div');
    more.className = 'cs-more';
    more.hidden = true;
    panel.appendChild(searchWrap);
    panel.appendChild(list);
    panel.appendChild(more);
    panel.appendChild(empty);
    wrap.appendChild(btn);
    wrap.appendChild(panel);

    var items = [];
    var hl = -1;

    function setHighlight(i, scroll) {
      var nodes = list.children;
      if (hl >= 0 && nodes[hl]) nodes[hl].classList.remove('hl');
      hl = i;
      if (hl >= 0 && nodes[hl]) {
        nodes[hl].classList.add('hl');
        search.setAttribute('aria-activedescendant', nodes[hl].id);
        if (scroll) nodes[hl].scrollIntoView({ block: 'nearest' });
      } else {
        search.removeAttribute('aria-activedescendant');
      }
    }

    function paint() {
      var q = Jel.normalize(search.value);
      var all = Array.prototype.map.call(sel.options, optionData);
      var matches = all.filter(function (o) { return !q || o.key.indexOf(q) !== -1; });
      items = matches.slice(0, MAX_RENDER);
      list.textContent = '';
      hl = -1;
      items.forEach(function (o, i) {
        var d = document.createElement('div');
        var isSel = sel.value === o.value && o.value !== '';
        d.id = id + '-opt-' + i;
        d.className = 'cs-opt' + (isSel ? ' sel' : '') + (o.value === '' ? ' cs-opt-clear' : '') + (o.disabled ? ' is-disabled' : '');
        d.setAttribute('role', 'option');
        d.setAttribute('aria-selected', String(isSel));
        if (o.disabled) d.setAttribute('aria-disabled', 'true');
        var txt = document.createElement('span');
        txt.className = 'cs-opt-text';
        var nm = document.createElement('span');
        nm.className = 'cs-opt-name';
        nm.textContent = o.name || '—';
        txt.appendChild(nm);
        if (o.meta) {
          var mt = document.createElement('span');
          mt.className = 'cs-opt-meta';
          mt.textContent = o.meta;
          txt.appendChild(mt);
        }
        d.appendChild(txt);
        if (isSel) d.appendChild(Jel.icon('check'));
        d.addEventListener('mousedown', function (e) { e.preventDefault(); }); // فوکوس روی جست‌وجو بماند
        d.addEventListener('click', function () { choose(o); });
        d.addEventListener('mousemove', function () { if (hl !== i) setHighlight(i, false); });
        list.appendChild(d);
      });
      more.hidden = matches.length <= MAX_RENDER;
      more.textContent = 'و ' + Jel.faNum(matches.length - MAX_RENDER) + ' مورد دیگر — برای محدود کردن، بیشتر تایپ کنید.';

      var hasReal = matches.some(function (o) { return o.value !== ''; });
      empty.hidden = hasReal;
      empty.textContent = '';
      if (!hasReal) {
        var msg = document.createElement('div');
        msg.textContent = q ? 'موردی با این مشخصات یافت نشد.' : 'گزینه‌ای وجود ندارد.';
        empty.appendChild(msg);
        if (sel.dataset.csCreate) {
          var create = document.createElement('button');
          create.type = 'button';
          create.className = 'btn-xs-primary mt-2';
          create.textContent = sel.dataset.csCreate;
          create.addEventListener('click', function () {
            var query = search.value.trim();
            close(false);
            sel.dispatchEvent(new CustomEvent('cs:create', { bubbles: true, detail: { query: query } }));
          });
          empty.appendChild(create);
        }
      }
      // اولین گزینه قابل انتخاب واقعی هایلایت شود
      var first = -1;
      for (var k = 0; k < items.length; k++) { if (!items[k].disabled && items[k].value !== '') { first = k; break; } }
      if (q && first >= 0) setHighlight(first, false);
    }

    function sync() {
      var o = sel.selectedIndex >= 0 ? sel.options[sel.selectedIndex] : null;
      if (o && o.value !== '') {
        valueEl.textContent = (o.dataset.name || o.textContent || '').trim();
        btn.classList.add('has-value');
      } else {
        valueEl.textContent = sel.dataset.placeholder || '— انتخاب کنید —';
        btn.classList.remove('has-value');
      }
      btn.disabled = sel.disabled;
    }

    function choose(o) {
      if (o.disabled) return;
      sel.value = o.value;
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      close(true);
    }

    function open() {
      if (sel.disabled) return;
      $$('.cs.open').forEach(function (w) { if (w !== wrap && w._close) w._close(false); });
      wrap.classList.add('open');
      panel.hidden = false;
      btn.setAttribute('aria-expanded', 'true');
      search.value = '';
      paint();
      var rect = btn.getBoundingClientRect();
      panel.classList.toggle('up', window.innerHeight - rect.bottom < 320 && rect.top > 320);
      search.focus();
    }

    function close(refocus) {
      if (!wrap.classList.contains('open')) return;
      wrap.classList.remove('open');
      panel.hidden = true;
      btn.setAttribute('aria-expanded', 'false');
      if (refocus) btn.focus();
    }
    wrap._close = close;

    btn.addEventListener('click', function () { if (wrap.classList.contains('open')) close(true); else open(); });
    btn.addEventListener('keydown', function (e) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].indexOf(e.key) !== -1) { e.preventDefault(); open(); }
      else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) { open(); search.value = e.key; paint(); e.preventDefault(); }
    });
    search.addEventListener('input', paint);
    search.addEventListener('keydown', function (e) {
      var step = function (dir) {
        if (!items.length) return;
        var i = hl;
        for (var n = 0; n < items.length; n++) {
          i = i + dir;
          if (i < 0) i = items.length - 1;
          if (i >= items.length) i = 0;
          if (!items[i].disabled) break;
        }
        setHighlight(i, true);
      };
      if (e.key === 'ArrowDown') { e.preventDefault(); step(1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); step(-1); }
      else if (e.key === 'Enter') {
        e.preventDefault();
        if (hl >= 0 && items[hl]) choose(items[hl]);
        else { var c = empty.querySelector('button'); if (c && !empty.hidden) c.click(); }
      } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); }
      else if (e.key === 'Tab') { close(false); }
    });
    sel.addEventListener('change', sync);
    sync();

    sel._cs = { sync: sync, open: open, close: close, button: btn };
    return sel._cs;
  }

  document.addEventListener('pointerdown', function (e) {
    $$('.cs.open').forEach(function (w) { if (!w.contains(e.target) && w._close) w._close(false); });
  });

  Jel.enhanceSelects = function (root) { $$('select[data-cs]', root).forEach(enhanceSelect); };
  Jel.enhanceSelects(document);

  /* ---------------- فرم‌های فیلتر با ارسال خودکار ---------------- */
  document.documentElement.classList.add('js');
  $$('form[data-autosubmit]').forEach(function (form) {
    var year = form.querySelector('select[name="y"]');
    var month = form.querySelector('select[name="m"]');
    form.addEventListener('change', function (e) {
      if (e.target === year && month) {
        month.disabled = !year.value;
        if (!year.value) month.value = '';
      }
      form.requestSubmit ? form.requestSubmit() : form.submit();
    });
  });

  /* ---------------- کپی در کلیپ‌بورد ---------------- */
  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
    // روی HTTP (شبکه داخلی) Clipboard API در دسترس نیست
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (_) { ok = false; }
    ta.remove();
    return ok ? Promise.resolve() : Promise.reject(new Error('copy failed'));
  }
  document.addEventListener('click', function (e) {
    var btn = e.target.closest && e.target.closest('[data-copy]');
    if (!btn) return;
    var src = $(btn.dataset.copy);
    var text = btn.dataset.copyValue || (src && src.value) || '';
    copyText(text).then(function () {
      btn.classList.add('is-copied');
      btn.setAttribute('aria-label', 'کپی شد');
      setTimeout(function () { btn.classList.remove('is-copied'); }, 1500);
    }, function () { if (src && src.select) src.select(); });
  });

  /* ---------------- پر کردن سریع یک فیلد (مثل «کل مانده») ---------------- */
  document.addEventListener('click', function (e) {
    var btn = e.target.closest && e.target.closest('[data-fill]');
    if (!btn) return;
    var target = $(btn.dataset.fill);
    if (!target) return;
    target.value = btn.dataset.value;
    Jel.formatInput(target);
    target.focus();
  });

  /* ---------------- انتخاب گروهی با چک‌باکس ---------------- */
  $$('[data-check-all]').forEach(function (master) {
    var name = master.dataset.checkAll;
    var form = master.form || document;
    var boxes = function () { return $$('input[type="checkbox"][name="' + name + '"]', form); };
    var update = function () {
      var all = boxes();
      var n = all.filter(function (b) { return b.checked; }).length;
      master.checked = n > 0 && n === all.length;
      master.indeterminate = n > 0 && n < all.length;
      $$('[data-requires-checked="' + name + '"]', form).forEach(function (b) { b.disabled = n === 0; });
      $$('[data-checked-count="' + name + '"]', form).forEach(function (el) { el.textContent = n ? Jel.faNum(n) + ' مورد انتخاب شده' : ''; });
    };
    master.addEventListener('change', function () { boxes().forEach(function (b) { b.checked = master.checked; }); update(); });
    form.addEventListener('change', function (e) { if (e.target.name === name) update(); });
    update();
  });

  /* ---------------- شمارش معکوس (اعتبار کد ورود / ارسال دوباره) ----------------
   * <span data-countdown="SEC" data-countdown-done="متن پایان">  |  <button disabled data-countdown="SEC"> … <span data-countdown-label>
   * زمان از ساعت سیستم محاسبه می‌شود تا در تب پس‌زمینه (که تایمرها کند می‌شوند) عقب نماند. */
  var timers = $$('[data-countdown]');
  if (timers.length) {
    var t0 = Date.now();
    var mmss = function (sec) {
      var m = Math.floor(sec / 60), s = sec % 60;
      return Jel.toFaDigits((m < 10 ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s);
    };
    var tick = function () {
      var elapsed = Math.floor((Date.now() - t0) / 1000);
      var running = false;
      timers.forEach(function (el) {
        if (el.hasAttribute('data-countdown-ended')) return;
        var left = Math.max(0, Number(el.dataset.countdown) - elapsed);
        var label = el.querySelector('[data-countdown-label]') || (el.tagName === 'BUTTON' ? null : el);
        if (left > 0) {
          running = true;
          if (label) label.textContent = mmss(left);
          return;
        }
        el.setAttribute('data-countdown-ended', '');
        if (el.tagName === 'BUTTON') {
          el.disabled = false;
          if (label) label.hidden = true;
        } else if (el.dataset.countdownDone) {
          el.textContent = el.dataset.countdownDone;
        }
      });
      if (running) setTimeout(tick, 1000 - ((Date.now() - t0) % 1000) + 20);
    };
    tick();
  }

  /* ---------------- ورودی کد یک‌بارمصرف ----------------
   * فقط رقم (فارسی/عربی به انگلیسی)، و با کامل شدن کد (تایپ، چسباندن یا پرکردن خودکار) فرم ارسال می‌شود. */
  var otpInput = $('input[data-otp]');
  if (otpInput) {
    var otpLen = Number(otpInput.dataset.otp) || 6;
    var lastSubmitted = '';
    otpInput.addEventListener('input', function () {
      var digits = Jel.digitsOnly(otpInput.value).slice(0, otpLen);
      if (otpInput.value !== digits) otpInput.value = digits;
      if (digits.length === otpLen && digits !== lastSubmitted) {
        lastSubmitted = digits;
        if (otpInput.form.requestSubmit) otpInput.form.requestSubmit(); else otpInput.form.submit();
      }
    });
    // WebOTP (Chrome اندروید): خواندن کد از پیامکی که خط آخرش «@دامنه #کد» است
    if ('OTPCredential' in window && navigator.credentials) {
      var ac = new AbortController();
      otpInput.form.addEventListener('submit', function () { ac.abort(); });
      navigator.credentials.get({ otp: { transport: ['sms'] }, signal: ac.signal }).then(function (cred) {
        if (!cred || !cred.code) return;
        otpInput.value = cred.code;
        otpInput.dispatchEvent(new Event('input', { bubbles: true }));
      }).catch(function () { /* کاربر اجازه نداد یا پشتیبانی نشد */ });
    }
  }
})();
