// Обёртка над Chart.js: малые графики IRF и уровней переменных, диаграммы моделей.
// Всё, что является формулой (подписи осей и кривых, отметки, всплывающие подсказки), рисуется
// не на холсте, а HTML-слоем поверх него через KaTeX.
/* global Chart, ChartZoom */
import { texInline, rich } from './tex.js';
import { isDark } from './theme.js';

const LIGHT = { path: '#3d8acb', base: '#aaa3dd', shock: '#7c62d8', announce: '#b09cf5', zero: '#cdd1f0', grid: '#eef0fa', tick: '#7d7ca5', surface: '#ffffff' };
const DARK = { path: '#a9abd6', base: '#7e7fa8', shock: '#f4acc4', announce: '#f29fbb', zero: '#3a3d62', grid: '#141a44', tick: '#8d8cab', surface: '#060a30' };
// цвета холста зависят от темы; читаются в момент отрисовки
export const COLORS = new Proxy({}, { get: (_, k) => (isDark() ? DARK : LIGHT)[k] });
// светлые цвета моделей (кривые, подписи) → их аналоги в тёмной теме
const DARK_MAP = { '#3d8acb': '#a9abd6', '#2a6aa3': '#a9abd6', '#3f8fd6': '#a9abd6', '#86c2f0': '#cfd0ea', '#86cdf5': '#cfd0ea', '#5aa9e6': '#9a9cc9',
  '#7c62d8': '#f4acc4', '#c2b2f7': '#f9d2e0', '#b09cf5': '#f29fbb', '#463687': '#f6c77d', '#7d7ca5': '#8d8cab', '#23214a': '#f0edf5', '#e4e6f7': '#212337', '#d9638f': '#f6c77d' };
export const tc = (c) => (isDark() ? DARK_MAP[c] || c : c);
export const tcMap = (o) => new Proxy(o, { get: (t, k) => (typeof t[k] === 'string' ? tc(t[k]) : t[k]) });

// ───────────── HTML-слой с формулами поверх холста ─────────────
// Элементы создаются один раз и переиспользуются при перерисовке (например, при изменении размера окна).
function layer(chart) {
  if (!chart.$tex) {
    const el = document.createElement('div');
    el.className = 'chart-tex';
    chart.canvas.parentNode.append(el);
    chart.$tex = { el, items: new Map() };
  }
  return chart.$tex;
}
function texItem(chart, key, src, cls = '') {
  const L = layer(chart);
  let it = L.items.get(key);
  if (!it || it.src !== src) {
    it?.node.remove();
    const node = texInline(src);
    node.className = `chart-tex-item ${cls}`;
    L.el.append(node);
    it = { node, src };
    L.items.set(key, it);
  }
  it.used = true;
  return it.node;
}
// холст растровый, а формулы — HTML (векторные): рисуем с запасом по плотности, чтобы текст на осях не был мутнее формул
const DPR = Math.max(globalThis.devicePixelRatio || 1, 3);
const place = (node, x, y, color) => {
  node.style.left = `${x}px`; node.style.top = `${y}px`;
  if (color) node.style.color = color;
};

// подпись оси x: формула под осью (место под неё резервирует пустой заголовок Chart.js) — по центру,
// а на основных диаграммах моделей (ends) — у правого конца оси
function axisLabel(chart, src, ends) {
  const sx = chart.scales.x, n = texItem(chart, 'x-axis', src, 'axis');
  place(n, ends ? sx.right - n.offsetWidth : (sx.left + sx.right) / 2 - n.offsetWidth / 2, sx.bottom - n.offsetHeight + 2);
}

const texLayer = {
  id: 'texLayer',
  beforeDraw(chart, _args, opts) {
    if (chart.$tex) for (const it of chart.$tex.items.values()) it.used = false;
    opts.prepare?.(chart);
  },
  afterDraw(chart, _args, opts) {
    if (opts.xLabel) axisLabel(chart, opts.xLabel, opts.ends);
    if (opts.yLabel) {
      // подпись оси y: внутри области графика у верхнего края, а на основных диаграммах (ends) — слева от оси над её верхним концом
      const n = texItem(chart, 'y-axis', opts.yLabel, 'axis'), A = chart.chartArea;
      if (opts.ends) place(n, A.left - n.offsetWidth - 4, A.top - n.offsetHeight - 2);
      else place(n, A.left + 6, A.top + 2);
    }
    opts.draw?.(chart);
    if (!chart.$tex) return;
    for (const [k, it] of chart.$tex.items) if (!it.used) { it.node.remove(); chart.$tex.items.delete(k); }
  },
  afterDestroy(chart) { chart.$tex?.el.remove(); chart.$tip?.remove(); },
};

// Всплывающая подсказка — HTML с формулами (заголовок и подписи серий могут содержать $…$)
function tooltip(ctx) {
  const { chart, tooltip: tt } = ctx;
  if (!chart.$tip) {
    chart.$tip = document.createElement('div');
    chart.$tip.className = 'chart-tip';
    chart.canvas.parentNode.append(chart.$tip);
  }
  const tip = chart.$tip;
  if (tt.opacity === 0) { tip.style.opacity = 0; return; }
  tip.replaceChildren(
    ...(tt.title || []).map((t) => rich(t, 'div', { class: 'tt' })),
    ...tt.body.flatMap((b) => b.lines).map((t) => rich(t, 'div')));
  tip.style.opacity = 1;
  const box = chart.canvas.parentNode.clientWidth;
  const x = Math.min(Math.max(tt.caretX + 10, 0), box - tip.offsetWidth);
  tip.style.left = `${x}px`;
  tip.style.top = `${Math.max(0, tt.caretY - tip.offsetHeight - 8)}px`;
}

// Вертикальные отметки (t₀, t̂) и нулевая линия — без подписей на холсте,
// подписи вынесены в легенду над графиками, чтобы не перекрывать кривые.
const markers = {
  id: 'markers',
  afterDatasetsDraw(chart, _args, opts) {
    const { ctx, chartArea: a, scales } = chart;
    ctx.save();
    if (opts.zero && scales.y.min < 0 && scales.y.max > 0) {
      const y = scales.y.getPixelForValue(0);
      ctx.strokeStyle = COLORS.zero; ctx.lineWidth = 1.2; ctx.setLineDash([]);
      ctx.beginPath(); ctx.moveTo(a.left, y); ctx.lineTo(a.right, y); ctx.stroke();
    }
    for (const m of opts.lines || []) {
      if (m.x == null || m.x < scales.x.min || m.x > scales.x.max) continue;
      const x = scales.x.getPixelForValue(m.x);
      ctx.strokeStyle = m.color; ctx.lineWidth = 1.3; ctx.setLineDash(m.dash || [5, 4]);
      ctx.beginPath(); ctx.moveTo(x, a.top); ctx.lineTo(x, a.bottom); ctx.stroke();
    }
    ctx.restore();
  },
};

// Разрыв непрерывной траектории в момент события: выколотая точка слева, закрашенная справа
const jumpDots = {
  id: 'jumpDots',
  afterDatasetsDraw(chart, _args, opts) {
    const { ctx, chartArea: a, scales } = chart, r = 3;
    ctx.save(); ctx.setLineDash([]); ctx.lineWidth = 1.6;
    for (const j of opts.jumps || []) {
      if (j.x < scales.x.min || j.x > scales.x.max) continue;
      const px = scales.x.getPixelForValue(j.x);
      ctx.strokeStyle = j.color; ctx.lineWidth = 2; ctx.lineCap = 'butt'; ctx.beginPath();
      ctx.moveTo(scales.x.getPixelForValue(j.xPrev), scales.y.getPixelForValue(j.yPrev)); ctx.lineTo(px, scales.y.getPixelForValue(j.yL)); ctx.stroke();
      ctx.lineWidth = 1.6;
      for (const [y, open] of [[j.yL, true], [j.yR, false]]) {
        const py = scales.y.getPixelForValue(y);
        if (py < a.top - r || py > a.bottom + r) continue;
        ctx.beginPath(); ctx.arc(px, py, r, 0, 2 * Math.PI);
        ctx.fillStyle = open ? COLORS.surface : j.color; ctx.strokeStyle = j.color; ctx.fill(); ctx.stroke();
      }
    }
    ctx.restore();
  },
};

// Разбивает траекторию на куски в моментах событий (шок, объявление), где значение скачет:
// слева кривая доходит до предела слева (базовый путь, если он есть), справа начинается с нового значения
function splitJumps(data, events, base, step = 0, lag = false) {
  const ys = data.map((d) => d[1]), span = (a) => Math.max(...a) - Math.min(...a), R = span(ys);
  // порог скачка — от размаха ряда рядом с событием (у растущих уровней общий размах слишком велик)
  const tolAt = (i) => Math.max(0.015 * span(ys.slice(Math.max(0, i - 20), i + 21)), 1e-4 * R, 1e-12);
  const pts = [], jumps = [];
  data.forEach(([x, y], i) => {
    const d0 = i ? y - data[i - 1][1] : 0, d1 = i < data.length - 1 ? data[i + 1][1] - y : 0;
    // темп роста в дискретном времени отражает скачок уровня шагом позже (g_y в t̂+1)
    const late = lag && step && events.some((e) => Math.abs(x - e - step) < 1e-6) && !events.some((e) => Math.abs(x - e) < 1e-6);
    // база: базовый путь (уровни) или ноль (отклонения); «на базе» — до события траектория с ней совпадала
    const bAt = (j) => base?.[j]?.[1] ?? 0, near = (j) => Math.abs(data[j][1] - bAt(j)) <= 1e-9 * Math.max(1, Math.abs(bAt(j)));
    const onBase = i > 0 && near(i - 1) && (i < 2 || near(i - 2));
    const atEvent = events.some((e) => Math.abs(x - e) < 1e-6);
    let hit;
    if (lag) hit = (atEvent || late) && Math.abs(d0) > tolAt(i) && Math.abs(d0) > 2.5 * Math.abs(d1);
    // до события траектория совпадала с базой: всё, что отличается от базы уже в момент события, — скачок
    // (состояние, которое не прыгает, в момент события ещё равно базовому значению)
    else if (onBase) hit = atEvent && Math.abs(y - bAt(i)) > tolAt(i);
    else {
      // траектория уже ушла от базы (объявленный шок, конец шока): скачок — шаг d0 выбивается из соседних,
      // J = d0 − d₋₁ и K = d₁ − d0 противоположны по знаку и сравнимы (у излома K ≈ 0 или J ≈ 0)
      const dPrev = i > 1 ? data[i - 1][1] - data[i - 2][1] : d1, J = d0 - dPrev, K = d1 - d0;
      hit = atEvent && Math.abs(J) > tolAt(i) && J * K < 0 && Math.abs(K) >= 0.7 * Math.abs(J) && Math.abs(J) > 0.5 * Math.abs(K) && Math.abs(J) > 0.5 * Math.abs(d0);
    }
    if (i && !jumps.some((j) => j.i === i - 1) && hit) {
      // предел слева: базовый путь, пока траектория с ним совпадает (до шока); иначе — продолжение траектории
      // у запаздывающего скачка темпа роста — базовое значение, если шок начался шагом раньше (иначе — предыдущее значение)
      const yL = onBase ? bAt(i) : late ? (i > 1 && near(i - 2) ? base?.[i]?.[1] ?? data[i - 1][1] : data[i - 1][1])
        : step && i > 1 ? 2 * data[i - 1][1] - data[i - 2][1] : data[i - 1][1];
      jumps.push({ i, x, yL, yR: y, xPrev: data[i - 1][0], yPrev: data[i - 1][1] });
    }
    pts.push({ x, y });
  });
  return { pts, jumps };
}

// Путь экономики: вместо точек — стрелки-шевроны «>» на самой траектории, по направлению движения (к следующему состоянию)
const chevrons = {
  id: 'chevrons',
  afterDatasetsDraw(chart) {
    const { ctx, chartArea: a } = chart, S = 5.5;
    chart.data.datasets.forEach((ds, di) => {
      if (!ds.chev || !chart.isDatasetVisible(di)) return;
      const P = chart.getDatasetMeta(di).data.map((e) => [e.x, e.y]);
      let last = null;
      ctx.save(); ctx.strokeStyle = ds.borderColor; ctx.lineWidth = 2.2; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.setLineDash([]);
      P.forEach(([x, y], j) => {
        if (x < a.left - 1 || x > a.right + 1 || y < a.top - 1 || y > a.bottom + 1) return;
        if (last && Math.hypot(x - last[0], y - last[1]) < 13) return;
        let q = P.slice(j + 1).find(([u, v]) => Math.hypot(u - x, v - y) >= 6), ang;
        if (q) ang = Math.atan2(q[1] - y, q[0] - x);
        else { const r = [...P.slice(0, j)].reverse().find(([u, v]) => Math.hypot(u - x, v - y) >= 6); if (!r) return; ang = Math.atan2(y - r[1], x - r[0]); }
        ctx.save(); ctx.translate(x, y); ctx.rotate(ang);
        ctx.beginPath(); ctx.moveTo(-S * 0.7, -S); ctx.lineTo(S * 0.7, 0); ctx.lineTo(-S * 0.7, S); ctx.stroke(); ctx.restore();
        last = [x, y];
      });
      ctx.restore();
    });
  },
};

let registered = false;
function ensure() {
  if (registered || typeof Chart === 'undefined') return;
  Chart.register(markers, texLayer, curveLines, jumpDots, chevrons);
  if (typeof ChartZoom !== 'undefined') Chart.register(ChartZoom);
  Chart.defaults.font.family = "'Manrope', system-ui, sans-serif";
  Chart.defaults.font.size = 11;
  Chart.defaults.color = COLORS.tick;
  registered = true;
}

const fmtNum = (v) => {
  const a = Math.abs(v);
  const d = a >= 100 ? 1 : a >= 10 ? 2 : a >= 1 ? 3 : 4;
  return v.toFixed(d).replace('-', '−');
};

function tickFmt(value, _i, ticks) {
  // шаг — наименьший зазор между соседними метками (крайние интервалы при приближении бывают короче)
  let step = Math.abs(value);
  if (ticks.length > 1) step = Math.min(...ticks.slice(1).map((t, i) => Math.abs(t.value - ticks[i].value)).filter((d) => d > 0));
  if (!(step > 0)) step = 1;
  const d = Math.min(6, Math.max(0, -Math.floor(Math.log10(step) + 1e-9)));
  return (+value).toFixed(d).replace('-', '−');
}

// общие настройки осей и подсказки; xTitleSize — высота места под подпись оси x
function axes(xTitleSize) {
  return {
    x: {
      type: 'linear',
      grid: { color: COLORS.grid, drawTicks: false },
      border: { display: false },
      // пустой заголовок только резервирует место: сама подпись — формула в HTML-слое
      title: { display: true, text: ' ', padding: 0, font: { size: xTitleSize } },
    },
    y: { grid: { color: COLORS.grid, drawTicks: false }, border: { display: false } },
  };
}
const tooltipOpts = (title) => ({
  enabled: false, external: tooltip,
  callbacks: { title, label: (it) => { const l = it.dataset.label, v = fmtNum(it.parsed.y); if (/=0(\\ \\text\{[^}]*\})?\$$/.test(l)) return l; return l.startsWith('$') && l.endsWith('$') ? `${l.slice(0, -1)} = ${v}$` : `${l}: ${v}`; } },
});

// Период полусходимости: момент, когда отклонение от стационарного значения ss впервые вдвое меньше начального.
// В непрерывном времени момент уточняется линейной интерполяцией, в дискретном — первый такт. Возвращает { x, y } или null.
export function halfLife(data, ss, discrete) {
  const d0 = data[0][1] - ss;
  if (!(Math.abs(d0) > 1e-9)) return null;
  const i = data.findIndex(([, v]) => Math.abs(v - ss) <= Math.abs(d0) / 2);
  if (i < 1) return null;
  const y = ss + d0 / 2;
  if (discrete) return { x: data[i][0], y: data[i][1] };
  const [x0, v0] = data[i - 1], [x1, v1] = data[i], w = (y - v0) / (v1 - v0);
  return { x: x0 + w * (x1 - x0), y };
}

/**
 * series: [{ data: [[x,y]...], label, kind: 'path' | 'base' }] — label может содержать формулы $…$
 * opts: { discrete, zero, lines, log, xmax, xLabel }
 */
export function drawChart(canvas, series, opts) {
  ensure();
  const xLabel = opts.xLabel || 't';
  const events = (opts.lines || []).map((l) => l.x).filter((v) => v != null), jumps = [];
  const datasets = series.map((s) => {
    const isBase = s.kind === 'base';
    let data = s.data.map(([x, y]) => ({ x, y })), cut = null;
    if (!isBase) { const sp = splitJumps(s.data, events, series.find((q) => q.kind === 'base')?.data, opts.discrete ? s.data[1][0] - s.data[0][0] : 0, opts.lagJump); data = sp.pts; jumps.push(...sp.jumps); cut = new Set(sp.jumps.map((j) => j.i)); }
    return {
      label: s.label,
      data,
      borderColor: isBase ? COLORS.base : COLORS.path,
      backgroundColor: isBase ? COLORS.base : COLORS.path,
      borderWidth: isBase ? 1.6 : 2,
      borderDash: isBase ? [2, 4] : [],
      pointRadius: 0,
      pointHoverRadius: 4,
      segment: cut?.size ? { borderColor: (c) => (cut.has(c.p1DataIndex) ? 'transparent' : undefined) } : undefined,
      tension: 0,
      fill: false,
      order: isBase ? 2 : 1,
    };
  });
  const sc = axes(15);
  Object.assign(sc.x, { min: 0, max: opts.xmax, ticks: { maxTicksLimit: 7, padding: 6 } });
  Object.assign(sc.y, {
    type: opts.log ? 'logarithmic' : 'linear',
    ticks: { maxTicksLimit: 6, padding: 6, callback: opts.log ? (v) => fmtNum(+v) : tickFmt },
    grace: '6%',
  });
  return new Chart(canvas, {
    type: 'line',
    data: { datasets },
    options: {
      animation: false,
      responsive: true, devicePixelRatio: DPR,
      maintainAspectRatio: false,
      parsing: false,
      normalized: true,
      interaction: { mode: 'nearest', axis: 'x', intersect: false },
      layout: { padding: { top: 6, right: 6 } },
      scales: sc,
      plugins: {
        legend: { display: false },
        tooltip: tooltipOpts((items) => `$${xLabel} = ${(+items[0].parsed.x).toFixed(opts.discrete ? 0 : 1)}$`),
        markers: { zero: !!opts.zero, lines: opts.lines || [] },
        jumpDots: { jumps: jumps.map((j) => ({ ...j, color: COLORS.path })) },
        texLayer: { xLabel },
      },
    },
  });
}

// ───────────── диаграммы с подписями кривых (основная диаграмма, сходимость) ─────────────
// Линии отметок рисуются на холсте; их подписи и подписи кривых — формулы в HTML-слое,
// цветом кривой, над правым концом её видимой части, раздвинутые по вертикали, без выносок.
const curveLines = {
  id: 'curveLines',
  afterDatasetsDraw(chart, _args, opts) {
    const { ctx, chartArea: a, scales } = chart;
    ctx.save();
    for (const m of opts.vlines || []) {
      if (m.x == null || m.x < scales.x.min || m.x > scales.x.max) continue;
      const x = scales.x.getPixelForValue(m.x);
      ctx.strokeStyle = m.color; ctx.lineWidth = m.dots ? 2.4 : 1.2; ctx.setLineDash(m.dots ? [0.1, 5] : m.dash || [3, 4]); ctx.lineCap = m.dots ? 'round' : 'butt';
      const yTop = m.yTo != null ? scales.y.getPixelForValue(m.yTo) : a.top;
      ctx.beginPath(); ctx.moveTo(x, a.bottom); ctx.lineTo(x, yTop); ctx.stroke();
    }
    for (const m of opts.hlines || []) {
      if (m.y == null || m.y < scales.y.min || m.y > scales.y.max) continue;
      const y = scales.y.getPixelForValue(m.y);
      ctx.strokeStyle = m.color; ctx.lineWidth = 1.2; ctx.setLineDash(m.dash || [3, 4]);
      ctx.beginPath(); ctx.moveTo(a.left, y); ctx.lineTo(a.right, y); ctx.stroke();
    }
    ctx.restore();
  },
};

// Подписи вертикальных отметок. Если в кадре есть ось k (нижняя граница — ноль), подписи стоят под осью,
// в ряду меток оси x, а мешающие им числовые метки скрываются; если после приближения ноль ушёл
// из кадра — подписи прижимаются к нижнему краю области графика, друг над другом.
// Считается до отрисовки холста (prepare), чтобы успеть скрыть числовые метки.
function prepareMarks(chart, vlines, onAxis) {
  const { chartArea: a, scales } = chart, sx = scales.x;
  const axis = onAxis && scales.y.min <= 1e-12;
  const marks = [];
  vlines.forEach((m, i) => {
    if (!m.label || m.x == null || m.x < sx.min || m.x > sx.max) return;
    const n = texItem(chart, `v${i}`, m.label, 'mark');
    n.classList.toggle('on-axis', axis);
    const w = n.offsetWidth, h = n.offsetHeight, px = sx.getPixelForValue(m.x);
    if (axis) {
      marks.push({ n, px, x: px - w / 2, y: sx.top + 3, w, h, color: m.color });
    } else {
      marks.push({ n, x: Math.min(px + 4, a.right - w - 2), y: a.bottom - 4 - h - marks.length * (h + 1), w, h, color: m.color });
    }
  });
  chart.$marks = { marks, axis };
  if (!axis || !marks.length) return;
  // по центру под своей отметкой; соседние подписи раздвигаются слева направо, затем прижимаются к правому краю
  marks.sort((p, q) => p.px - q.px);
  marks.forEach((r, i) => { r.x = Math.max(r.x, a.left, i ? marks[i - 1].x + marks[i - 1].w + 4 : -Infinity); });
  for (let i = marks.length - 1; i >= 0; i--) marks[i].x = Math.min(marks[i].x, i < marks.length - 1 ? marks[i + 1].x - marks[i].w - 4 : a.right - marks[i].w);
  // числовые метки оси x, на которые налезает подпись отметки, не выводятся
  const { ctx } = chart;
  ctx.save();
  ctx.font = `${Chart.defaults.font.size}px ${Chart.defaults.font.family}`;
  let hidden = false;
  sx.ticks.forEach((t, i) => {
    if (!t.label) return;
    const px = sx.getPixelForTick(i), hw = ctx.measureText(String(t.label)).width / 2 + 4;
    if (marks.some((r) => px + hw > r.x && px - hw < r.x + r.w)) { t.label = ''; hidden = true; }
  });
  ctx.restore();
  if (hidden) sx._labelItems = null; // метки оси пересчитываются из ticks при отрисовке
}

function curveLabels(chart) {
  const { chartArea: a, scales } = chart;
  const { marks = [], axis = false } = chart.$marks || {};
  for (const r of marks) place(r.n, r.x, r.y, r.color);
  // подписи кривых обходят подписи отметок внутри области графика
  const taken = axis ? [] : marks.map(({ x, y, w, h }) => ({ x, y, w, h }));
  // подписи кривых у правого конца видимой части
  const items = [];
  chart.data.datasets.forEach((ds, i) => {
    if (!ds.curveLabel || !chart.isDatasetVisible(i)) return;
    const pts = ds.data.filter((p) => p.x >= scales.x.min && p.x <= scales.x.max && p.y >= scales.y.min && p.y <= scales.y.max);
    if (!pts.length) return;
    const end = pts[pts.length - 1];
    const n = texItem(chart, `c${i}`, ds.curveLabel, 'curve');
    const w = n.offsetWidth, h = n.offsetHeight;
    const px = scales.x.getPixelForValue(end.x), x = Math.min(px - w - 6, a.right - w - 4);
    // над своей кривой: нижний край подписи выше кривой на всём отрезке под подписью
    let top = scales.y.getPixelForValue(end.y);
    for (const p of pts) {
      const qx = scales.x.getPixelForValue(p.x);
      if (qx >= x - 2 && qx <= x + w + 2) top = Math.min(top, scales.y.getPixelForValue(p.y));
    }
    items.push({ n, color: ds.borderColor, x, y: top - h - 3, w, h });
  });
  // снизу вверх: если подпись налезает на уже поставленную (или на подпись отметки), поднимаем её выше
  const placed = [...taken];
  items.sort((p, q) => q.y - p.y);
  for (const it of items) {
    let y = Math.min(a.bottom - it.h, it.y);
    for (let k = 0; k < placed.length + 1; k++) {
      const r = placed.find((q) => it.x < q.x + q.w && q.x < it.x + it.w && y < q.y + q.h && q.y < y + it.h);
      if (!r) break;
      y = r.y - it.h - 1;
    }
    y = Math.max(a.top, y);
    place(it.n, it.x, y, it.color);
    placed.push({ x: it.x, y, w: it.w, h: it.h });
  }
}

// Точки кривой fn на [lo, hi]: у левого края 0 сетка сгущена кубом (кривые вроде k^α там почти вертикальны)
export function sample(fn, lo, hi, n = 1200) {
  const p = lo <= 0 ? 3 : 1, pts = [];
  for (let i = 0; i <= n; i++) { const x = lo + (hi - lo) * (i / n) ** p; pts.push([x, fn(x)]); }
  return pts;
}

// при приближении кривые пересчитываются на видимом отрезке, чтобы они оставались гладкими
function resample(chart) {
  const { min, max } = chart.scales.x;
  for (const ds of chart.data.datasets) if (ds.fn) ds.data = sample(ds.fn, min, max).map(([x, y]) => ({ x, y }));
  chart.update('none');
}
export function zoomBy(chart, factor) { chart.zoom(factor); resample(chart); }
export function zoomReset(chart) { chart.resetZoom(); resample(chart); }

/**
 * series: [{ data: [[x,y]...], label, color, width, dash, points, pointRadius, curveLabel, fn }]
 *   fn — функция кривой: при приближении (opts.zoom) кривая пересчитывается на видимом отрезке
 *   label — текст с формулами $…$ (для подсказки), curveLabel — формула TeX у кривой
 * opts: { xLabel, yLabel, xmin, xmax, ymin, ymax, vlines: [{x, color, dash, label, yTo}], hlines: [{y, color, dash}], discrete, zoom, marksOnAxis, ends }
 *   ends — подписи осей у концов осей (основные диаграммы моделей): x — справа под осью, y — слева над осью
 *   xLabel и label отметок — формулы TeX
 */
export function drawDiagram(canvas, series, opts) {
  ensure();
  const xLabel = opts.xLabel || 't';
  const datasets = series.map((s) => ({
    label: s.label,
    data: s.data.map(([x, y]) => ({ x, y })),
    borderColor: s.color, backgroundColor: s.color,
    borderWidth: s.points ? 0 : (s.width ?? 2),
    borderDash: s.dash || [],
    showLine: !s.points,
    pointRadius: 0,
    pointHoverRadius: 4,
    chev: !!s.points,
    tension: 0, fill: false, borderJoin: 'round',
    // у сплошной линии без сглаживания Chart.js сводит точки одного пикселя по x в вертикальный отрезок,
    // и почти вертикальная кривая у нуля выходит ступенькой; монотонная интерполяция отключает этот режим
    cubicInterpolationMode: s.fn ? 'monotone' : 'default',
    curveLabel: s.curveLabel, fn: s.fn,
    order: s.points ? 0 : 1,
  }));
  const sc = axes(16);
  Object.assign(sc.x, { min: opts.xmin ?? 0, max: opts.xmax, ticks: { maxTicksLimit: 8, padding: 6, includeBounds: false, callback: tickFmt } });
  Object.assign(sc.y, {
    type: opts.log ? 'logarithmic' : 'linear', min: opts.ymin, max: opts.ymax,
    // на логарифмической оси подписываются только 1, 2, 5 × 10^n — без хвостов вида 70.00
    ticks: { maxTicksLimit: opts.log ? 12 : 7, padding: 6, includeBounds: false, callback: opts.log ? (v) => (/^[125]$/.test(String(+v).replace(/[.0e+-]/g, '').slice(0, 1)) && +v.toPrecision(1) === +v ? String(+v.toPrecision(2)) : '') : tickFmt },
    grace: opts.ymax == null ? '6%' : 0,
  });
  const vlines = opts.vlines || [];
  const onDone = ({ chart }) => resample(chart);
  const chart = new Chart(canvas, {
    type: 'line',
    data: { datasets },
    options: {
      animation: false, responsive: true, devicePixelRatio: DPR, maintainAspectRatio: false, parsing: false, normalized: true,
      interaction: { mode: 'nearest', intersect: false },
      layout: { padding: { top: opts.ends && opts.yLabel ? 26 : 8, right: 8 } },
      scales: sc,
      plugins: {
        legend: { display: false },
        tooltip: tooltipOpts((items) => `$${xLabel} = ${(+items[0].parsed.x).toFixed(opts.discrete ? 0 : 2)}$`),
        curveLines: { vlines, hlines: opts.hlines || [] },
        texLayer: { xLabel, yLabel: opts.yLabel, ends: !!opts.ends, prepare: (chart) => prepareMarks(chart, vlines, !!opts.marksOnAxis), draw: curveLabels },
        zoom: opts.zoom ? {
          limits: { x: { min: opts.xmin ?? 0, max: opts.xmax, minRange: (opts.xmax - (opts.xmin ?? 0)) * 1e-3 }, y: { min: opts.ymin ?? 'original', max: 'original' } },
          // увеличение только рамкой, выделенной мышью; колесо и щипок не масштабируют (иначе мешают листать страницу), Shift + перетаскивание сдвигает
          zoom: {
            mode: 'xy', onZoomComplete: onDone,
            drag: { enabled: true, backgroundColor: 'rgba(124, 98, 216, .12)', borderColor: tc('#7c62d8'), borderWidth: 1 },
          },
          pan: { enabled: true, mode: 'xy', modifierKey: 'shift', onPanComplete: onDone },
        } : undefined,
      },
    },
  });
  if (opts.zoom) {
    chart.canvas.classList.add('zoomable');
    chart.canvas.addEventListener('dblclick', () => zoomReset(chart));
  }
  return chart;
}
