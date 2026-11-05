/* نمودار سود و زیان ماهانه */
(function () {
  'use strict';
  var box = document.getElementById('chProfit');
  if (!box) return;
  if (typeof window.Chart === 'undefined') {
    box.parentNode.innerHTML = '<div class="empty h-full flex items-center justify-center">نمودار بارگذاری نشد؛ صفحه را تازه‌سازی کنید.</div>';
    return;
  }
  var d = JSON.parse(document.getElementById('profit-data').textContent);
  var fa = function (n) { return Number(n || 0).toLocaleString('fa-IR'); };
  var Chart = window.Chart;
  Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
  var css = getComputedStyle(document.documentElement);
  var accent = (css.getPropertyValue('--accent') || '').trim() || '#22c55e';
  Chart.defaults.color = (css.getPropertyValue('--muted') || '').trim() || '#a1a1aa';
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) Chart.defaults.animation = false;

  new Chart(box, {
    data: {
      labels: d.labels,
      datasets: [
        { type: 'bar', label: 'فروش', data: d.sales, backgroundColor: 'rgba(255,255,255,.2)', hoverBackgroundColor: 'rgba(255,255,255,.35)', borderRadius: 4, order: 3 },
        { type: 'bar', label: 'هزینه‌ها', data: d.expenses, backgroundColor: 'rgba(248,113,113,.55)', borderRadius: 4, order: 2 },
        { type: 'line', label: 'سود خالص', data: d.netProfit, borderColor: accent, backgroundColor: accent, borderWidth: 2, pointRadius: 3, cubicInterpolationMode: 'monotone', order: 1 }
      ]
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { position: 'bottom', rtl: true, textDirection: 'rtl', labels: { boxWidth: 10, font: { size: 11 } } },
        tooltip: {
          rtl: true, textDirection: 'rtl', backgroundColor: '#18181b', borderColor: 'rgba(255,255,255,.12)', borderWidth: 1, padding: 10,
          callbacks: { label: function (c) { return ' ' + c.dataset.label + ': ' + fa(c.raw) + ' تومان'; } }
        }
      },
      scales: {
        x: { grid: { display: false }, ticks: { font: { size: 10 } } },
        y: { grid: { color: 'rgba(255,255,255,.05)' }, ticks: { maxTicksLimit: 6, font: { size: 10 }, callback: fa } }
      }
    }
  });
})();
