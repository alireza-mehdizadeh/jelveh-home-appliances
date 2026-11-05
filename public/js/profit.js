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
  var rgb = (css.getPropertyValue('--accent-rgb') || '').trim() || '30, 230, 138';
  var accent = (css.getPropertyValue('--accent') || '').trim() || '#1ee68a';
  var a = function (alpha) { return 'rgba(' + rgb + ',' + alpha + ')'; };
  Chart.defaults.color = (css.getPropertyValue('--muted') || '').trim() || '#9fb5a9';
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) Chart.defaults.animation = false;

  new Chart(box, {
    data: {
      labels: d.labels,
      datasets: [
        { type: 'bar', label: 'فروش', data: d.sales, backgroundColor: a(0.4), hoverBackgroundColor: a(0.6), borderRadius: 4, order: 3 },
        { type: 'bar', label: 'هزینه‌ها', data: d.expenses, backgroundColor: 'rgba(255,92,100,.6)', borderRadius: 4, order: 2 },
        { type: 'line', label: 'سود خالص', data: d.netProfit, borderColor: '#fff', backgroundColor: '#fff', borderWidth: 2, pointRadius: 3, pointBackgroundColor: accent, pointBorderColor: '#fff', cubicInterpolationMode: 'monotone', order: 1 }
      ]
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { position: 'bottom', rtl: true, textDirection: 'rtl', labels: { boxWidth: 10, font: { size: 11 } } },
        tooltip: {
          rtl: true, textDirection: 'rtl', backgroundColor: '#0c1913', borderColor: a(0.35), borderWidth: 1, padding: 10,
          callbacks: { label: function (c) { return ' ' + c.dataset.label + ': ' + fa(c.raw) + ' تومان'; } }
        }
      },
      scales: {
        x: { grid: { display: false }, ticks: { font: { size: 10 } } },
        y: { grid: { color: a(0.07) }, ticks: { maxTicksLimit: 6, font: { size: 10 }, callback: fa } }
      }
    }
  });
})();
