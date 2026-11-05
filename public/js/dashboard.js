/* نمودارهای داشبورد (Chart.js) */
(function () {
  'use strict';
  var data = JSON.parse(document.getElementById('dashboard-data').textContent);
  var fa = function (n) { return Number(n || 0).toLocaleString('fa-IR'); };

  function showEmpty(canvasId, text) {
    var box = document.getElementById(canvasId).parentNode;
    box.innerHTML = '<div class="empty h-full flex items-center justify-center">' + (text || box.dataset.emptyText || 'داده‌ای برای نمایش وجود ندارد.') + '</div>';
  }

  if (typeof window.Chart === 'undefined') {
    ['chSales', 'chCounts', 'chTop', 'chShare', 'chStock'].forEach(function (id) { showEmpty(id, 'نمودار بارگذاری نشد؛ صفحه را تازه‌سازی کنید.'); });
    return;
  }

  var Chart = window.Chart;
  var css = getComputedStyle(document.documentElement);
  var color = function (name, fallback) { return (css.getPropertyValue(name) || '').trim() || fallback; };
  var muted = color('--muted', '#a1a1aa');
  var accent = '#6ea8ff';
  var red = color('--red', '#f87171');

  Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
  Chart.defaults.color = muted;
  Chart.defaults.borderColor = 'rgba(255,255,255,.06)';
  Chart.defaults.animation = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? false : Chart.defaults.animation;

  var grid = { color: 'rgba(255,255,255,.05)' };
  var truncate = function (n) { return function (v) { var l = this.getLabelForValue(v); return l.length > n ? l.slice(0, n) + '…' : l; }; };
  var tooltip = function (unit) {
    return {
      rtl: true, textDirection: 'rtl',
      backgroundColor: '#1c1c21', borderColor: 'rgba(255,255,255,.12)', borderWidth: 1,
      titleColor: '#fff', bodyColor: '#e4e4e7', padding: 10, cornerRadius: 10,
      callbacks: {
        // c.raw مقدار واقعی داده است (در نمودار افقی c.parsed.y اندیس است، نه مقدار)
        label: function (c) { return ' ' + (c.dataset.label || c.label || '') + ': ' + fa(c.raw) + (unit ? ' ' + unit : ''); }
      }
    };
  };

  var daily = data.series || [];
  var monthly = data.granularity === 'month';
  var top = data.top || [];
  var stock = data.stock || [];

  new Chart(document.getElementById('chSales'), {
    type: 'line',
    data: {
      labels: daily.map(function (d) { return d.label; }),
      datasets: [{
        label: 'فروش', data: daily.map(function (d) { return d.total; }),
        borderColor: accent, borderWidth: 2, pointRadius: 0, pointHoverRadius: 4,
        cubicInterpolationMode: 'monotone', // منحنی نرم بدون ساختن قله/دره ساختگی
        fill: true,
        backgroundColor: function (c) {
          var area = c.chart.chartArea;
          if (!area) return 'rgba(53,120,246,.15)';
          var g = c.chart.ctx.createLinearGradient(0, area.top, 0, area.bottom);
          g.addColorStop(0, 'rgba(53,120,246,.35)');
          g.addColorStop(1, 'rgba(53,120,246,0)');
          return g;
        }
      }]
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: { legend: { display: false }, tooltip: tooltip('تومان') },
      scales: {
        x: { grid: { display: false }, ticks: { maxTicksLimit: monthly ? 12 : 8, font: { size: 10 } } },
        y: { grid: grid, beginAtZero: true, ticks: { maxTicksLimit: 5, font: { size: 10 }, callback: fa } }
      }
    }
  });

  new Chart(document.getElementById('chCounts'), {
    type: 'bar',
    data: {
      labels: daily.map(function (d) { return d.label; }),
      datasets: [{ label: 'تعداد فاکتور', data: daily.map(function (d) { return d.count; }), backgroundColor: 'rgba(255,255,255,.22)', hoverBackgroundColor: 'rgba(255,255,255,.4)', borderRadius: 4 }]
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: { legend: { display: false }, tooltip: tooltip('') },
      scales: {
        x: { grid: { display: false }, ticks: { maxTicksLimit: monthly ? 12 : 6, font: { size: 10 } } },
        y: { grid: grid, beginAtZero: true, ticks: { precision: 0, font: { size: 10 }, callback: fa } }
      }
    }
  });

  if (!top.length) {
    showEmpty('chTop');
    showEmpty('chShare');
  } else {
    new Chart(document.getElementById('chTop'), {
      type: 'bar',
      data: {
        labels: top.map(function (t) { return t.name; }),
        datasets: [{ label: 'تعداد فروش', data: top.map(function (t) { return t.qty; }), backgroundColor: 'rgba(255,255,255,.22)', hoverBackgroundColor: 'rgba(255,255,255,.4)', borderRadius: 6 }]
      },
      options: {
        indexAxis: 'y', responsive: true, maintainAspectRatio: false,
        plugins: { legend: { display: false }, tooltip: tooltip('عدد') },
        scales: {
          x: { grid: grid, beginAtZero: true, ticks: { precision: 0, font: { size: 10 }, callback: fa } },
          y: { grid: { display: false }, ticks: { font: { size: 10 }, callback: truncate(16) } }
        }
      }
    });

    new Chart(document.getElementById('chShare'), {
      type: 'doughnut',
      data: {
        labels: top.map(function (t) { return t.name; }),
        datasets: [{ data: top.map(function (t) { return t.revenue; }), backgroundColor: ['#5b93ff', '#3578F6', '#9dc0ff', '#71717a', '#52525b', '#a1a1aa'], borderColor: '#101014', borderWidth: 3 }]
      },
      options: {
        responsive: true, maintainAspectRatio: false, cutout: '62%',
        plugins: {
          legend: { position: 'bottom', rtl: true, textDirection: 'rtl', labels: { boxWidth: 10, font: { size: 10 }, padding: 10, generateLabels: function (chart) {
            var items = Chart.overrides.doughnut.plugins.legend.labels.generateLabels(chart);
            items.forEach(function (it) { if (it.text.length > 18) it.text = it.text.slice(0, 18) + '…'; });
            return items;
          } } },
          tooltip: tooltip('تومان')
        }
      }
    });
  }

  if (!stock.length) {
    showEmpty('chStock');
  } else {
    new Chart(document.getElementById('chStock'), {
      type: 'bar',
      data: {
        labels: stock.map(function (s) { return s.name; }),
        datasets: [{
          label: 'موجودی', data: stock.map(function (s) { return s.stock; }),
          backgroundColor: stock.map(function (s) { return s.stock <= data.lowStockThreshold ? red : 'rgba(255,255,255,.22)'; }),
          borderRadius: 6
        }]
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        plugins: { legend: { display: false }, tooltip: tooltip('عدد') },
        scales: {
          x: { grid: { display: false }, ticks: { font: { size: 9 }, maxRotation: 45, minRotation: 45, callback: truncate(12) } },
          y: { grid: grid, beginAtZero: true, ticks: { precision: 0, font: { size: 10 }, callback: fa } }
        }
      }
    });
  }
})();
