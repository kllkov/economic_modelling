// Модель Солоу (Solow–Swan): экзогенная норма сбережения s, производство Кобба–Дугласа
// Y = K^α (E L)^{1−α}, трудосберегающий ТП (E растёт темпом g), население растёт темпом n.
// Обозначения: k̃ = K/(EL), y = f(k).
//
// Динамика — прямое (вперёд) решение: оптимизации во времени нет, поэтому ожидания не влияют
// на траекторию. Дискретное время — точная рекурсия, непрерывное — RK4 с шагом 0.02.
// Внутри счёт ведётся в x = K/(L·(1+g)^t) — капитал на работника, очищенный от базового тренда;
// фактический уровень технологии относительно базового тренда — Ar(t) = E(t)/(1+g)^t.

import { sample, halfLife, tc, tcMap } from '../charts.js';

const SHOCK_TARGETS = {
  k:     { label: 'Капитал $K_t$', kind: 'state', unit: '%', def: -30, step: 1 },
  tfp:   { label: 'Уровень технологии $E_t$', kind: 'param', group: 'state', unit: '%', def: 10, step: 1, variant: 'tp' },
  L:     { label: 'Уровень населения $L_t$', kind: 'state', unit: '%', def: 10, step: 1, trendN: true },
  s:     { label: 'Норма сбережения $s$', kind: 'param', unit: 'Δ', def: 0.05, step: 0.01 },
  n:     { label: 'Темп роста населения $n$', kind: 'param', unit: 'Δ', def: 0.01, step: 0.005, trendN: true },
  g:     { label: 'Темп роста технологии $g$', kind: 'param', unit: 'Δ', def: 0.01, step: 0.005, variant: 'tp' },
  delta: { label: 'Норма выбытия капитала $\\delta$', kind: 'param', unit: 'Δ', def: 0.02, step: 0.005 },
};

export const defaults = {
  time: 'discrete', version: 'centralized', variant: 'tp', trendG: true, trendN: true, production: 'cd',
  alpha: 0.3, s: 0.6, delta: 0.05, n: 0.01, g: 0.02,
  shockTarget: 's', shockSize: 0.05, tHat: 10,
  shockPersistence: 'permanent', rhoS: 0.8, tempMode: 'ar', shockDur: 5,
  horizon: 100, k0: 1.5,
};

function shockTargetsFor(st) {
  return Object.entries(SHOCK_TARGETS)
    .filter(([, d]) => (!d.variant || d.variant === st.variant) && (!d.trendN || st.trendN !== false))
    .sort(([, a], [, b]) => ((a.group ?? a.kind) === 'state' ? 0 : 1) - ((b.group ?? b.kind) === 'state' ? 0 : 1))
    .map(([v, d]) => ({ v, l: d.label }));
}

export const controls = [
  { section: 'Модель' },
  { id: 'version', type: 'segmented',
    options: [{ v: 'centralized', l: 'Централизованная' }, { v: 'decentralized', l: 'Децентрализованная' }] },
  { id: 'time', label: 'Время', type: 'segmented',
    options: [{ v: 'discrete', l: 'Дискретное' }, { v: 'continuous', l: 'Непрерывное' }] },
  { id: 'trends', label: 'Тренды', type: 'checks', dropdown: true, emptyLabel: 'Нет', items: [{ id: 'trendG', l: 'Трудосберегающий ТП' }, { id: 'trendN', l: 'Рост населения' }] },

  { section: 'Функции' },
  { id: 'production', label: 'Производственная функция', type: 'select',
    options: [{ v: 'cd', l: 'Кобб-Дуглас' }] },

  { section: 'Параметры' },
  { id: 'alpha', label: '$\\alpha$ — доля капитала', type: 'number', min: 0.01, max: 0.99, step: 0.01 },
  { id: 's', label: '$s$ — норма сбережения', type: 'number', min: 0.01, max: 0.99, step: 0.01 },
  { id: 'delta', label: '$\\delta$ — выбытие капитала', type: 'number', min: 0, max: 0.99, step: 0.01 },
  { id: 'n', label: '$n$ — темп роста $L_t$', type: 'number', min: -0.05, max: 1, step: 0.005, show: (st) => st.trendN !== false },
  { id: 'g', label: '$g$ — темп роста $E_t$', type: 'number', min: 0, max: 1, step: 0.005,
    show: (st) => st.variant === 'tp' },

  { id: 'k0', label: (st) => (nm(st).mode === 'agg' ? '$K_0$ — начальный капитал' : `$${nm(st).v('k')}_0$ — начальная капиталовооружённость`), type: 'number', min: 0.01, max: 100, step: 0.1 },

  { section: 'Шок' },
  { id: 'shockTarget', label: 'На что шок', type: 'select', rich: true, options: shockTargetsFor,
    groupLabel: (v) => ((SHOCK_TARGETS[v]?.group ?? SHOCK_TARGETS[v]?.kind) === 'state' ? 'state-переменные' : 'параметры') },
  { id: 'shockSize', label: (st) => (SHOCK_TARGETS[st.shockTarget]?.unit === '%' ? 'Величина, $\\Delta_{\\%}$' : 'Величина, $\\Delta$'),
    type: 'number', step: (st) => SHOCK_TARGETS[st.shockTarget]?.step ?? 0.01 },
  { id: 'tHat', label: 'Момент шока $\\hat t$', type: 'number', min: 0, max: 100, step: 1 },
  { id: 'shockPersistence', label: 'Длительность', type: 'segmented',
    options: [{ v: 'permanent', l: 'Перманентный' }, { v: 'temporary', l: 'Временный' }],
    show: (st) => SHOCK_TARGETS[st.shockTarget]?.kind !== 'state' },
  { id: 'tempMode', label: 'Временный шок', type: 'segmented',
    options: [{ v: 'ar', l: 'Персистентность' }, { v: 'fixed', l: 'Число периодов' }],
    show: (st) => SHOCK_TARGETS[st.shockTarget]?.kind !== 'state' && st.shockPersistence === 'temporary' },
  { id: 'rhoS', label: 'Персистентность $\\rho_s$', type: 'number', slider: true, min: 0, max: 0.99, step: 0.01,
    show: (st) => SHOCK_TARGETS[st.shockTarget]?.kind !== 'state' && st.shockPersistence === 'temporary' && st.tempMode !== 'fixed',
    hint: 'Отклонение затухает как $\\rho_s^{\\,t-\\hat t}$' },
  { id: 'shockDur', label: 'Число периодов $N$', type: 'number', min: 1, max: 200, step: 1,
    show: (st) => SHOCK_TARGETS[st.shockTarget]?.kind !== 'state' && st.shockPersistence === 'temporary' && st.tempMode === 'fixed',
    hint: (st) => (st.time === 'continuous' ? 'Шок действует на $[\\hat t,\\,\\hat t+N)$, затем сразу исчезает' : 'Шок действует в $t=\\hat t,\\dots,\\hat t+N-1$, затем сразу исчезает') },

  { section: 'Отображение' },
  { id: 'horizon', label: 'Горизонт графиков', type: 'number', min: 20, max: 200, step: 5 },
];

export function normalize(st, changed) {
  // тренды — две галочки: trendG синхронизирован с variant ('tp' / 'base'), trendN — рост населения
  for (const k of ['trendG', 'trendN']) st[k] = st[k] === true || st[k] === 'true';
  if (changed === 'trendG') st.variant = st.trendG ? 'tp' : 'base';
  else st.trendG = st.variant === 'tp';
  st.shockDur = Math.max(1, Math.round(+st.shockDur || 1));
  const allowed = shockTargetsFor(st).map((o) => o.v);
  if (!allowed.includes(st.shockTarget)) { st.shockTarget = 'k'; changed = 'shockTarget'; }
  if (changed === 'shockTarget') st.shockSize = SHOCK_TARGETS[st.shockTarget].def;
  return st;
}

// Обозначения по трендам: с ТП — на эффективного работника (тильда), только с ростом населения — на работника,
// без трендов — агрегаты (L_t = 1). Строки для множителя роста, эффективной нормы выбытия и темпа роста экономики.
function nm(st) {
  const hasG = st.variant === 'tp', hasN = st.trendN !== false, D = st.time === 'discrete';
  const mode = hasG ? 'eff' : hasN ? 'pc' : 'agg';
  const v = (lo) => (mode === 'eff' ? `\\tilde ${lo}` : mode === 'pc' ? lo : lo.toUpperCase());
  const gs = [hasN && 'n', hasG && 'g'].filter(Boolean);
  const GD = hasN && hasG ? '(1+n)(1+g)' : gs.length ? `(1+${gs[0]})` : '';   // множитель в дискретном накоплении
  const dep = D && hasN && hasG ? '(1+n)(1+g)-1+\\delta' : [...gs, '\\delta'].join('+');
  const grow = D && hasN && hasG ? '(1+n)(1+g)-1' : gs.join('+') || '0';
  const popLaw = D ? 'L_{t+1}=(1+n)L_t' : '\\dot L_t/L_t=n', tpLaw = D ? 'E_{t+1}=(1+g)E_t' : '\\dot E_t/E_t=g';
  const law = hasN && hasG ? `${popLaw},\\qquad ${tpLaw},\\qquad L_0=E_0=1` : hasN ? `${popLaw},\\qquad L_0=1`
    : hasG ? `${tpLaw},\\qquad E_0=1,\\qquad L_t=1` : 'L_t=1';
  return { hasG, hasN, mode, v, GD, dep, grow, law, w: hasG ? '\\tilde w' : 'w',
    e: mode === 'eff' ? ' на эфф. работника' : mode === 'pc' ? ' на работника' : '',
    kName: mode === 'agg' ? 'капитал' : `капиталовооружённость${hasG ? ' на эфф. работника' : ''}` };
}
// без роста населения n = 0 во всех расчётах
const noN = (st) => (st.trendN === false ? { ...st, n: 0 } : st);

// момент, когда временный шок на N периодов исчезает (для разметки графиков)
const shockEnd = (x) => (x.shockPersistence === 'temporary' && x.tempMode === 'fixed' && SHOCK_TARGETS[x.shockTarget]?.kind !== 'state' ? x.tHat + x.shockDur : null);

// ───────────────────────────── Решатель ─────────────────────────────

const isState = (st) => SHOCK_TARGETS[st.shockTarget]?.kind === 'state';

// профиль шока параметра: 0 до t̂, затем 1 (перманентный) или ρ_s^{t−t̂} (временный)
function prof(st, t) {
  if (isState(st) || t < st.tHat - 1e-9) return 0;
  if (st.shockPersistence === 'permanent') return 1;
  if (st.tempMode === 'fixed') return t < st.tHat + st.shockDur - 1e-9 ? 1 : 0;
  return Math.pow(st.rhoS, t - st.tHat);
}
// ∫_0^t prof(τ) dτ — нужен для уровня технологии при шоке g в непрерывном времени
function profInt(st, t) {
  if (isState(st) || t <= st.tHat) return 0;
  const u = t - st.tHat;
  if (st.shockPersistence === 'permanent') return u;
  if (st.tempMode === 'fixed') return Math.min(u, st.shockDur);
  const r = st.rhoS;
  if (!(r > 0)) return 0;
  return (1 - Math.pow(r, u)) / -Math.log(r);
}

// параметры в момент t (с шоком, умноженным на scale; scale = 0 — базовый путь)
function params(st, t, scale = 1) {
  const p = prof(st, t) * scale, tg = st.shockTarget, d = st.shockSize;
  return {
    s: st.s + (tg === 's' ? d * p : 0),
    n: st.n + (tg === 'n' ? d * p : 0),
    delta: st.delta + (tg === 'delta' ? d * p : 0),
    g: (st.variant === 'tp' ? st.g : 0) + (tg === 'g' ? d * p : 0),
    Z: 1 + (tg === 'tfp' ? (d / 100) * p : 0),
  };
}

// Стационар в эффективных единицах (k̃ = K/(EL)) при постоянных параметрах P
function steady(st, P) {
  const a = st.alpha;
  const dep = st.time === 'discrete' ? (1 + P.n) * (1 + P.g) - 1 + P.delta : P.n + P.g + P.delta;
  const k = Math.pow(P.s / dep, 1 / (1 - a));
  const y = Math.pow(k, a);
  const kGR = Math.pow(a / dep, 1 / (1 - a));
  const yGR = Math.pow(kGR, a);
  const growth = st.time === 'discrete' ? (1 + P.n) * (1 + P.g) - 1 : P.n + P.g; // темп роста экономики
  return {
    k, y, c: (1 - P.s) * y, i: P.s * y, w: (1 - a) * y, r: a * Math.pow(k, a - 1) - P.delta,
    dep, kGR, cGR: yGR - dep * kGR, growth,
  };
}

function validate(st) {
  const errors = [];
  const tg = st.shockTarget, d = st.shockSize;
  const sh = (key) => (tg === key ? d : 0);
  if (!(st.alpha > 0 && st.alpha < 1)) errors.push('$\\alpha$ должна лежать в $(0,1)$.');
  if (!(st.s > 0 && st.s < 1)) errors.push('$s$ должна лежать в $(0,1)$.');
  if (!(st.s + sh('s') > 0 && st.s + sh('s') < 1)) errors.push('После шока норма сбережения должна остаться в $(0,1)$.');
  if (!(st.delta >= 0) || !(st.delta + sh('delta') >= 0)) errors.push('$\\delta$ не может быть отрицательной (в том числе после шока).');
  if (!(st.n > -0.5) || !(st.n + sh('n') > -0.5)) errors.push('$n$ должен быть больше $-0.5$ (в том числе после шока).');
  const g = st.variant === 'tp' ? st.g : 0;
  if (st.variant === 'tp' && (!(g > -0.5) || !(g + sh('g') > -0.5))) errors.push('$g$ должен быть больше $-0.5$.');
  const dep = (n, gg, dl) => (st.time === 'discrete' ? (1 + n) * (1 + gg) - 1 + dl : n + gg + dl);
  if (!(dep(st.n, g, st.delta) > 0))
    errors.push(`Нужно $${nm(st).dep} > 0$, иначе стационара нет.`);
  else if (st.shockPersistence === 'permanent' && !isState(st) && !(dep(st.n + sh('n'), g + sh('g'), st.delta + sh('delta')) > 0))
    errors.push('После перманентного шока стационар не существует: нужно, чтобы эффективная норма выбытия оставалась положительной.');
  if (tg === 'tfp' && st.variant !== 'tp') errors.push('Шок технологии доступен только в вариации с технологическим прогрессом.');
  if (tg === 'g' && st.variant !== 'tp') errors.push('Шок темпа роста технологии доступен только в вариации с технологическим прогрессом.');
  if ((tg === 'n' || tg === 'L') && st.trendN === false) errors.push('Шоки населения доступны только с ростом населения.');
  if (!(st.k0 > 0)) errors.push('Начальный капитал должен быть положительным.');
  if (tg === 'k' && d <= -100) errors.push('Капитал не может упасть больше чем на 100%.');
  if (tg === 'L' && d <= -100) errors.push('Население не может упасть больше чем на 100%.');
  if (tg === 'tfp' && d <= -100) errors.push('Уровень $E_t$ не может упасть больше чем на 100%.');
  return errors;
}

// Траектория x_j = K/(L·(1+g₀)^t) на сетке с шагом h, j = 0..N.
// scale = 0 даёт базовый путь (экономика всё время на ТСР).
function simulate(st, h, N, scale, x0 = null) {
  const a = st.alpha;
  const g0 = st.variant === 'tp' ? st.g : 0;
  const ss0 = steady(st, params(st, 0, 0));
  const jHat = Math.round(st.tHat / h);
  // шок состояния в t̂: K′ = (1+φ)K сдвигает x = K/(L·(1+g)^t) на (1+φ); L′ = (1+φ)L сдвигает его на 1/(1+φ), а население дальше растёт от нового уровня
  const phi = scale ? st.shockSize / 100 : 0;
  const D = st.shockTarget === 'k' ? 1 + phi : st.shockTarget === 'L' ? 1 / (1 + phi) : 1;
  const x = new Float64Array(N + 1), Ar = new Float64Array(N + 1), L = new Float64Array(N + 1);
  const disc = st.time === 'discrete';

  // уровень технологии относительно базового тренда (в непрерывном времени — в любой момент t)
  const dg = st.shockTarget === 'g' ? st.shockSize * scale : 0;
  const ArAt = (t) => Math.exp(dg * profInt(st, t)) * params(st, t, scale).Z;
  // население в непрерывном времени: ln L = ∫ n
  const nInt = (t) => st.n * t + (st.shockTarget === 'n' ? st.shockSize * scale * profInt(st, t) : 0);
  if (disc) {
    let G = 1;
    for (let j = 0; j <= N; j++) {
      const P = params(st, j, scale);
      Ar[j] = G * P.Z;
      G *= (1 + P.g) / (1 + g0);
    }
  } else for (let j = 0; j <= N; j++) Ar[j] = ArAt(j * h);

  L[0] = 1;
  x[0] = x0 ?? ss0.k * (jHat === 0 ? D : 1);
  for (let j = 0; j < N; j++) {
    if (disc) {
      const P = params(st, j, scale);
      const yhat = Math.pow(x[j], a) * Math.pow(Ar[j], 1 - a);
      x[j + 1] = ((1 - P.delta) * x[j] + P.s * yhat) / ((1 + P.n) * (1 + g0));
      L[j + 1] = L[j] * (1 + P.n);
    } else {
      // ẋ = s·x^α·Ar^{1−α} − (n + g₀ + δ)·x ; правый конец шага берём слева от t_{j+1}
      const t = j * h;
      const f = (tt, xx) => {
        const P = params(st, tt, scale);
        return P.s * Math.pow(xx, a) * Math.pow(ArAt(tt), 1 - a) - (P.n + g0 + P.delta) * xx;
      };
      const tEnd = t + h - 1e-7;
      const k1 = f(t, x[j]);
      const k2 = f(t + h / 2, x[j] + (h / 2) * k1);
      const k3 = f(t + h / 2, x[j] + (h / 2) * k2);
      const k4 = f(tEnd, x[j] + h * k3);
      x[j + 1] = x[j] + (h / 6) * (k1 + 2 * k2 + 2 * k3 + k4);
      L[j + 1] = Math.exp(nInt(t + h));
    }
    if (j + 1 === jHat) x[j + 1] *= D;
    if (!(x[j + 1] > 0) || !Number.isFinite(x[j + 1])) return null;
  }
  if (st.shockTarget === 'L') for (let j = jHat; j <= N; j++) L[j] *= 1 + phi;
  return { x, Ar, L, ss0, g0 };
}

export function solve(st) {
  st = noN(st);
  const errors = validate(st);
  if (errors.length) return { ok: false, errors };
  const disc = st.time === 'discrete';
  const h = disc ? 1 : (st.dt || 0.02);
  const N = Math.round(Math.max(st.horizon, st.tHat + 1) / h) + 1;
  const sim = simulate(st, h, N, 1);
  const base = simulate(st, h, N, 0);
  if (!sim || !base) return { ok: false, errors: ['Траектория капитала вышла за допустимую область (капитал стал неположительным).'] };
  const { x, Ar, L, ss0, g0 } = sim;
  const a = st.alpha;

  const Np = Math.round(st.horizon / h);
  const stride = Math.max(1, Math.round(0.1 / h));
  const t = [];
  const irf = { E: [], L: [], c: [], k: [], y: [], i: [], r: [], w: [], gy: [] };
  const lvl = { E: [], L: [], c: [], k: [], y: [], i: [], r: [], w: [], gy: [] };
  const baseLvl = { E: [], L: [], c: [], k: [], y: [], i: [], r: [], w: [], gy: [] };
  const eff = { c: [], k: [], y: [], i: [], w: [] }, baseEff = { c: [], k: [], y: [], i: [], w: [] };
  const agg = { c: [], k: [], y: [], i: [] }, baseAgg = { c: [], k: [], y: [], i: [] };
  const ssGrowth = 100 * g0; // темп роста выпуска на работника на ТСР, %

  // темп роста выпуска на работника
  const growthAt = (j) => {
    const P = params(st, j * h, 1);
    const yhat = (jj) => Math.pow(x[jj], a) * Math.pow(Ar[jj], 1 - a);
    if (disc) return j === 0 ? 100 * g0 : 100 * ((yhat(j) / yhat(j - 1)) * (1 + g0) - 1);
    // непрерывное: g_{y/L} = α·ẋ/x + (1−α)·[(g(t) − g₀) + Ż/Z] + g₀ (правый предел)
    const xdot = P.s * Math.pow(x[j], a) * Math.pow(Ar[j], 1 - a) - (P.n + g0 + P.delta) * x[j];
    let zdot = 0;
    if (st.shockTarget === 'tfp' && st.shockPersistence === 'temporary' && st.tempMode !== 'fixed' && j * h >= st.tHat - 1e-9 && st.rhoS > 0)
      zdot = ((st.shockSize / 100) * Math.log(st.rhoS) * Math.pow(st.rhoS, j * h - st.tHat)) / P.Z;
    return 100 * (a * (xdot / x[j]) + (1 - a) * (P.g - g0 + zdot) + g0);
  };

  for (let j = 0; j <= Np; j += stride) {
    const tt = j * h;
    const P = params(st, tt, 1);
    const G = disc ? Math.pow(1 + g0, tt) : Math.exp(g0 * tt);
    const Lb = base.L[j];
    const yhat = Math.pow(x[j], a) * Math.pow(Ar[j], 1 - a);
    const hat = { k: x[j], y: yhat, c: (1 - P.s) * yhat, i: P.s * yhat, w: (1 - a) * yhat };
    const r = a * Math.pow(x[j] / Ar[j], a - 1) - P.delta;
    t.push(+tt.toFixed(6));
    for (const v of ['c', 'k', 'y', 'i', 'w']) {
      irf[v].push(100 * (hat[v] / ss0[v] - 1));
      lvl[v].push(hat[v] * G);
      baseLvl[v].push(ss0[v] * G);
      eff[v].push(hat[v] / Ar[j]);
      baseEff[v].push(ss0[v]);
    }
    for (const v of ['c', 'k', 'y', 'i']) { agg[v].push(hat[v] * G * L[j]); baseAgg[v].push(ss0[v] * G * Lb); }
    irf.r.push(100 * (r - ss0.r)); lvl.r.push(100 * r); baseLvl.r.push(100 * ss0.r);
    irf.E.push(100 * (Ar[j] - 1)); lvl.E.push(G * Ar[j]); baseLvl.E.push(G);
    irf.L.push(100 * (L[j] / Lb - 1)); lvl.L.push(L[j]); baseLvl.L.push(Lb);
    const gy = growthAt(j);
    irf.gy.push(gy - ssGrowth); lvl.gy.push(gy); baseLvl.gy.push(ssGrowth);
  }

  const permanent = st.shockPersistence === 'permanent' && !isState(st);
  const ssF = steady(st, permanent ? params(st, Infinity, 1) : params(st, 0, 0));
  return {
    ok: true, t, irf, levels: lvl, baseLevels: baseLvl, eff, baseEff, agg, baseAgg,
    ss0, ssF, x, Ar, L, hGrid: h,
    permanentChange: Math.abs(ssF.k - ss0.k) / ss0.k > 1e-12 || st.shockTarget === 'tfp' || st.shockTarget === 'g',
    marks: { tHat: st.tHat, tEnd: shockEnd(st), t0: null },
  };
}

// ───────────────────────────── Графики ─────────────────────────────

export function chartSpecs(st) {
  st = noN(st);
  const cen = st.version === 'centralized';
  const tp = st.variant === 'tp', agg = nm(st).mode === 'agg';
  const x = (v) => `${v}_t`;
  // без трендов переменные — агрегаты: K_t, Y_t, …, переключатель единиц не нужен
  const q = (lo, title, extra = {}) => ({ id: lo, title, sym: x(agg ? lo.toUpperCase() : lo), ...(agg ? {} : { aggSym: x(lo.toUpperCase()) }), irfUnit: '$\\Delta_{\\%}$ от s.s.', ...extra });
  const showL = Math.abs(st.n) > 0 || st.shockTarget === 'n' || st.shockTarget === 'L';
  const specs = [
    ...(tp ? [{ id: 'E', title: 'Технология', sym: x('E'), irfUnit: '$\\Delta_{\\%}$ от тренда', noEff: true, levelOnly: true }] : []),
    ...(showL ? [{ id: 'L', title: 'Население', sym: x('L'), irfUnit: '$\\Delta_{\\%}$ от тренда', noEff: true, levelOnly: true }] : []),
    q('k', 'Капитал', agg ? {} : { wTitle: 'Капиталовооружённость' }),
    q('y', 'Выпуск'),
    q('c', 'Потребление'),
    q('i', 'Инвестиции'),
    { id: 'gy', title: 'Темп роста выпуска', sym: agg ? 'g_{Y,t}' : 'g_{y,t}', irfUnit: '$\\Delta$ от s.s.', lvlUnit: '%', noEff: true, lagJump: true },
    cen ? { id: 'r', title: 'Отдача от капитала', sym: 'F^{\\prime}_K-\\delta', irfUnit: '$\\Delta$ от s.s.', lvlUnit: '%', noEff: true }
        : { id: 'r', title: 'Ставка процента', sym: x('r'), irfUnit: '$\\Delta$ от s.s.', lvlUnit: '%', noEff: true },
    cen ? { id: 'w', title: 'Предельный продукт труда', sym: 'F^{\\prime}_L', irfUnit: '$\\Delta_{\\%}$ от s.s.' }
        : { id: 'w', title: 'Зарплата', sym: x('w'), irfUnit: '$\\Delta_{\\%}$ от s.s.' },
  ];
  return specs.map((c) => ({ ...c, effAvailable: tp && !c.noEff }));
}

// ───────────────────────────── Формулы ─────────────────────────────

function fmtTex(x, d = 4) {
  if (!Number.isFinite(x)) return '?';
  let t = x.toFixed(d);
  if (t.includes('.')) t = t.replace(/0+$/, '').replace(/\.$/, '');
  return t === '-0' ? '0' : t;
}
const fmt = (x, d = 3) => (Number.isFinite(x) ? fmtTex(x, d).replace('-', '−') : '—');
const n4 = (x) => fmtTex(x, 4);
const pm = (x) => (x < 0 ? `-${n4(-x)}` : `+${n4(x)}`);

export function formulas(st) {
  st = noN(st);
  const D = st.time === 'discrete';
  const tp = st.variant === 'tp';
  const cen = st.version === 'centralized';
  const g = tp ? st.g : 0;
  const a = st.alpha, d = st.delta, nn = st.n, sv = st.s;
  const N = nm(st), tl = N.v;
  // множитель при эффективной норме выбытия: (n+g+δ)k — в скобках, если в сумме больше одного слагаемого
  const depP = N.dep.includes('+') ? (N.dep.includes('(') ? `\\big[${N.dep}\\big]` : `(${N.dep})`) : `${N.dep} `;
  const fs = { dec: [], cen: [], system: [], shock: [], ss: [] };
  fs.problemTitle = 'Модель';
  fs.systemTitle = 'Уравнения динамики';

  const lawLine = N.law;

  // ── децентрализованная
  const [kk0, cc0, yy0, bb0, ww0] = [tl('k'), tl('c'), tl('y'), tl('b'), N.w];
  const rg = ['r_t', N.hasN && 'n', N.hasG && 'g'].filter(Boolean).join('-');
  const budget = D
    ? `${N.GD}${bb0}_{t+1}=(1+r_t)${bb0}_t+${ww0}_t-${cc0}_t`
    : `\\dot{${bb0}}_t=${rg.includes('-') ? `(${rg})` : rg}${bb0}_t+${ww0}_t-${cc0}_t`;
  fs.dec.push({ agent: 'Фирмы', items: [
    tp ? '\\max_{K_t,L_t}\\; \\pi_t=K_t^{\\alpha}(E_tL_t)^{1-\\alpha}-w_tL_t-(r_t+\\delta)K_t'
       : '\\max_{K_t,L_t}\\; \\pi_t=K_t^{\\alpha}L_t^{1-\\alpha}-w_tL_t-(r_t+\\delta)K_t',
  ] });
  fs.dec.push({ agent: 'Домохозяйства', system: true, items: [
    `${cc0}_t=(1-s)${yy0}_t,\\qquad 0<s<1\\ \\text{задана экзогенно}`,
    `${budget},\\qquad ${bb0}_0\\ \\text{задано}`,
  ] });
  fs.dec.push({ agent: 'Рынки', items: [`${bb0}_t=${kk0}_t\\quad\\text{(рынок капитала)}`] });
  fs.dec.push({ agent: 'Экзогенные процессы', items: [lawLine] });
  // порядок блоков: домохозяйства, фирмы, рынки, экзогенные процессы
  const order = ['Домохозяйства', 'Фирмы', 'Рынки', 'Экзогенные процессы'];
  fs.dec.sort((p, q) => order.indexOf(p.agent) - order.indexOf(q.agent));

  // ── централизованная: балансовые условия в нормированных переменных
  // (на эффективного работника с ТП, на работника с ростом населения, агрегаты без трендов); индекс t — зависимость от времени и в непрерывном времени
  {
    const [kk, yy, cc, ii] = [tl('k'), tl('y'), tl('c'), tl('i')];
    const growth = depP;
    fs.cen.push({ agent: 'Балансовые условия', items: [
      `${yy}_t=${kk}_t^{\\alpha}`,
      `${yy}_t=${cc}_t+${ii}_t,\\qquad ${ii}_t=s\\cdot ${yy}_t`,
      D ? `${N.GD}${kk}_{t+1}=(1-\\delta)${kk}_t+${ii}_t,\\qquad ${kk}_0\\ \\text{задано}`
        : `\\dot{${kk}}_t=${ii}_t-${growth}${kk}_t,\\qquad ${kk}_0\\ \\text{задано}`,
    ] });
    fs.cen.push({ agent: 'Экзогенные процессы', items: [lawLine] });
  }

  // ── основное уравнение динамики
  const k = tl('k'), c = tl('c'), ii = tl('i');
  if (D) {
    fs.system.push({ label: 'Основное уравнение динамики',
      tex: `${N.GD}${k}_{t+1}=(1-\\delta)${k}_t+s\\cdot ${k}_t^{\\alpha}`,
      num: `${N.GD ? n4((1 + nn) * (1 + g)) : ''}${k}_{t+1}=${n4(1 - d)}${k}_t+${n4(sv)}${k}_t^{${n4(a)}}` });
  } else {
    fs.system.push({ label: 'Основное уравнение динамики',
      tex: `\\dot{${k}}_t=s\\cdot ${k}_t^{\\alpha}-${depP}${k}_t`,
      num: `\\dot{${k}}_t=${n4(sv)}${k}_t^{${n4(a)}}-${n4(nn + g + d)}${k}_t` });
  }
  if (!cen) {
    const kk = `${k}_t`, r = 'r_t', w = 'w_t', Et = tp ? 'E_t' : '';
    fs.system.push({ label: 'Цены факторов (FOC фирмы)',
      tex: `${r}=\\alpha\\cdot ${kk}^{\\alpha-1}-\\delta,\\qquad ${w}=(1-\\alpha)${Et}${kk}^{\\alpha}`,
      num: `${r}=${n4(a)}${kk}^{${n4(a - 1)}}${pm(-d)},\\qquad ${w}=${n4(1 - a)}${Et}${kk}^{${n4(a)}}` });
  }
  {
    const kk = `${k}_t`, cc = `${c}_t`, iv = `${ii}_t`;
    fs.system.push({ label: 'Потребление и инвестиции',
      tex: `${cc}=(1-s)${kk}^{\\alpha},\\qquad ${iv}=s\\cdot ${kk}^{\\alpha}`,
      num: `${cc}=${n4(1 - sv)}${kk}^{${n4(a)}},\\qquad ${iv}=${n4(sv)}${kk}^{${n4(a)}}` });
  }

  // ── шок
  const tg = st.shockTarget;
  const persistent = st.shockPersistence === 'temporary' && SHOCK_TARGETS[tg].kind !== 'state';
  const prf = persistent && st.tempMode === 'fixed' ? '\\text{𝟙}\\{\\hat t\\le t<\\hat t+N\\}' : persistent ? '\\rho_s^{\\,t-\\hat t}\\,\\text{𝟙}\\{t\\ge\\hat t\\}' : '\\text{𝟙}\\{t\\ge\\hat t\\}';
  let shockTex, shockNum;
  if (tg === 'tfp') {
    shockTex = `${D ? 'E_t=(1+g)^t' : 'E_t=e^{gt}'}\\big(1+\\varphi\\cdot ${prf}\\big)`;
    shockNum = `\\varphi=${n4(st.shockSize / 100)}`;
  } else if (tg === 'k' || tg === 'L') {
    const Q = tg === 'k' ? 'K' : 'L';
    shockTex = `${Q}^{\\prime}_{\\hat t}=(1+\\varphi_${Q})${Q}_{\\hat t}`;
    shockNum = `\\varphi_${Q}=${n4(st.shockSize / 100)}`;
  } else {
    const sym = { s: 's', n: 'n', g: 'g', delta: '\\delta' }[tg];
    shockTex = `${sym}_t=${sym}+\\Delta ${sym}\\cdot ${prf}`;
    shockNum = `\\Delta ${sym}=${n4(st.shockSize)}`;
  }
  shockNum += `,\\qquad \\hat t=${st.tHat}`;
  if (persistent) shockNum += st.tempMode === 'fixed' ? `,\\qquad N=${st.shockDur}` : `,\\qquad \\rho_s=${n4(st.rhoS)}`;
  fs.shock.push({ tex: shockTex, num: shockNum });
  fs.flatNote = 'Шок не выводит экономику с траектории сбалансированного роста при текущих параметрах.';

  // ── стационар (ТСР)
  const depTex = N.dep;
  const dep = D ? (1 + nn) * (1 + g) - 1 + d : nn + g + d;
  const kv = Math.pow(sv / dep, 1 / (1 - a));
  const yv = Math.pow(kv, a);
  const rv = a * Math.pow(kv, a - 1) - d;
  const kGR = Math.pow(a / dep, 1 / (1 - a));
  const growthTex = N.grow;
  const growthV = D ? (1 + nn) * (1 + g) - 1 : nn + g;
  const eff = rv > growthV + 1e-12, gr = Math.abs(rv - growthV) <= 1e-12;
  const WS = cen ? (tp ? '\\tilde F^{\\prime}_L' : 'F^{\\prime}_L') : `${N.w}^*`;
  fs.ss = [
    { tex: `${k}^*=\\left(\\dfrac{s}{${depTex}}\\right)^{\\frac{1}{1-\\alpha}}`, num: `${k}^*=${n4(kv)}` },
    { tex: `${tl('y')}^*=\\left(${k}^*\\right)^{\\alpha},\\qquad ${c}^*=(1-s)\\left(${k}^*\\right)^{\\alpha}`,
      num: `${tl('y')}^*=${n4(yv)},\\qquad ${c}^*=${n4((1 - sv) * yv)}` },
    { tex: `${cen ? 'F^{\\prime}_K-\\delta' : 'r^*'}=\\alpha\\left(${k}^*\\right)^{\\alpha-1}-\\delta`, num: `${cen ? 'F^{\\prime}_K-\\delta' : 'r^*'}=${n4(rv)}` },
    { tex: `${WS}=(1-\\alpha)\\left(${k}^*\\right)^{\\alpha}`, num: `${WS}=${n4((1 - a) * yv)}` },
    { tex: `${k}_{GR}=\\left(\\dfrac{\\alpha}{${depTex}}\\right)^{\\frac{1}{1-\\alpha}}`,
      num: `${k}_{GR}=${n4(kGR)}` },
    { tex: 's_{GR}=\\alpha', num: `s_{GR}=${n4(a)}` },
    { tex: `r^*\\ ${eff ? '>' : gr ? '=' : '<'}\\ ${growthTex}`,
      num: `${n4(rv)}\\ ${eff ? '>' : gr ? '=' : '<'}\\ ${n4(growthV)}` },
  ];
  fs.ssNote = (changed) => (changed ? 'Перманентный шок сдвигает стационар'
    : tg === 'tfp' && st.shockPersistence === 'permanent'
      ? 'В единицах на эффективного работника стационар не меняется, выпуск на работника сдвигается вверх' : 'Шок не меняет стационар');
  return fs;
}

export function steadyTable(st, res) {
  st = noN(st);
  const tp = st.variant === 'tp';
  const cen = st.version === 'centralized';
  const N = nm(st), e = N.e, k = N.v('k'), v = N.v;
  const depTex = N.dep, growthTex = N.grow;
  const K = `\\left(${k}^*\\right)`, KG = `\\left(${k}_{GR}\\right)`, rs = cen ? 'F^{\\prime}_K-\\delta' : 'r^*';
  const depP = depTex.includes('+') ? (depTex.includes('(') ? `\\big[${depTex}\\big]` : `(${depTex})`) : `${depTex} `;
  const rows = [
    { sym: `${k}^*`, name: N.kName, key: 'k',
      tex: `\\left(\\dfrac{s}{${depTex}}\\right)^{\\frac{1}{1-\\alpha}}` },
    { sym: `${v('y')}^*`, name: `выпуск${e}`, key: 'y', tex: `${K}^{\\alpha}` },
    { sym: `${v('i')}^*`, name: `инвестиции${e}`, key: 'i', tex: `s${K}^{\\alpha}` },
    { sym: `${v('c')}^*`, name: `потребление${e}`, key: 'c', tex: `(1-s)${K}^{\\alpha}` },
    { sym: cen ? (tp ? '\\tilde F^{\\prime}_L' : 'F^{\\prime}_L') : `${N.w}^*`, name: cen ? 'предельный продукт труда' : 'зарплата', key: 'w',
      tex: `(1-\\alpha)${K}^{\\alpha}` },
    { sym: rs, name: cen ? 'отдача от капитала' : 'ставка процента', key: 'r', pct: true, tex: `\\alpha${K}^{\\alpha-1}-\\delta` },
    { sym: `${k}_{GR}`, name: `${N.kName} по золотому правилу`, key: 'kGR',
      tex: `\\left(\\dfrac{\\alpha}{${depTex}}\\right)^{\\frac{1}{1-\\alpha}}` },
    { sym: 's_{GR}', name: 'норма сбережения по золотому правилу', key: 'sGR', tex: '\\alpha' },
    { sym: `${v('c')}_{GR}`, name: `потребление${e} по золотому правилу`, key: 'cGR', tex: `${KG}^{\\alpha}-${depP}${k}_{GR}` },
  ];
  const val = (ss, key) => (key === 'sGR' ? st.alpha : ss[key]);
  const fv = (ss, r) => (r.pct ? `${(100 * ss[r.key]).toFixed(2)}%` : fmt(val(ss, r.key), 3));
  const out = rows.map((r) => ({ ...r, before: fv(res.ss0, r), after: fv(res.ssF, r), value: val(res.ss0, r.key) }));
  const verdict = (ss) => (Math.abs(ss.r - ss.growth) <= 1e-12 ? 'золотое правило' : ss.r > ss.growth ? 'эффективна' : 'неэффективна');
  out.push({ sym: 's\\ \\text{vs}\\ s_{GR}', name: 'динамическая эффективность', tex: `${rs}\\ \\text{vs}\\ ${growthTex}`,
    before: verdict(res.ss0), after: verdict(res.ssF) });
  return out;
}

// ───────────── Дополнительные блоки: основная диаграмма и сходимость ─────────────

const DC = tcMap({
  f: '#463687', sf0: '#3d8acb', sf1: '#86c2f0', dep0: '#7c62d8', dep1: '#c2b2f7',
  ss0: '#7d7ca5', ss1: '#3d8acb', path: '#23214a',
});

export function extraBlocks(st, res) {
  st = noN(st);
  return [{ ...convergenceBlock(st), inSS: true }, diagramBlock(st, res)];
}

function diagramBlock(st, res) {
  const a = st.alpha, tp = st.variant === 'tp', D = st.time === 'discrete';
  const tg = st.shockTarget;
  const permanent = st.shockPersistence === 'permanent' && !isState(st);
  const P0 = params(st, 0, 0);
  const P1 = isState(st) ? P0 : permanent ? params(st, Infinity, 1) : params(st, st.tHat, 1);
  const ss0 = steady(st, P0), ss1 = steady(st, P1);
  const kS = nm(st).v('k');
  const f = (k) => Math.pow(k, a);

  // путь экономики после шока: точки (k̃_t, s_t·f(k̃_t)) раз в период
  const h = res.hGrid, stepJ = Math.max(1, Math.round(1 / h));
  const jHat = Math.round(st.tHat / h);
  const jEnd = Math.min(res.x.length - 1, Math.round(st.horizon / h));
  const path = [];
  let kMax = Math.max(ss0.k, ss1.k);
  for (let j = jHat; j <= jEnd; j += stepJ) {
    const k = res.x[j] / res.Ar[j], sj = params(st, j * h, 1).s;
    path.push([k, sj * f(k)]); kMax = Math.max(kMax, k);
  }
  const xmax = 1.35 * kMax;

  // подпись линии восстановительных инвестиций; штрихом отмечен параметр, изменённый шоком
  const depLabel = (prime) => {
    const p = (sym, key) => sym + (prime === key ? '^{\\prime}' : '');
    const n = p('n', 'n'), g = p('g', 'g'), d = p('\\delta', 'delta'), hasN = st.trendN !== false;
    if (D && tp && hasN) return `\\big[(1+${n})(1+${g})-1+${d}\\big]${kS}`;
    const parts = [hasN && n, tp && g, d].filter(Boolean);
    return parts.length > 1 ? `(${parts.join('+')})${kS}` : `${d} ${kS}`;
  };
  const sChanged = Math.abs(P1.s - P0.s) > 1e-12;
  const depChanged = Math.abs(ss1.dep - ss0.dep) > 1e-12;
  // кривая хранит свою функцию fn: при приближении диаграмма пересчитывает её на видимом отрезке;
  // кривые подписаны только в легенде (формулой), на самом графике подписей нет
  const curve = (fn, tex, props) => ({ label: `$${tex}$`, ...props, fn, data: sample(fn, 0, xmax) });
  const sf = `s\\cdot f(${kS})`, sf1 = `s^{\\prime}\\cdot f(${kS})`;
  const series = [
    curve(f, `f(${kS})`, { color: DC.f, width: 2 }),
    curve((k) => P0.s * f(k), sf, { color: DC.sf0, width: 2.4 }),
    ...(sChanged ? [curve((k) => P1.s * f(k), sf1, { color: DC.sf1, width: 2.4, dash: [7, 4] })] : []),
    curve((k) => ss0.dep * k, depLabel(null), { color: DC.dep0, width: 2.2 }),
    ...(depChanged ? [curve((k) => ss1.dep * k, depLabel(tg), { color: DC.dep1, width: 2.2, dash: [7, 4] })] : []),
    { label: `путь экономики $(${kS}_t,\\ s\\cdot f(${kS}_t))$`, data: path, color: DC.path, points: true, pointRadius: 2.6 },
  ];
  const moved = Math.abs(ss1.k - ss0.k) / ss0.k > 1e-9;
  const vlines = [{ x: ss0.k, color: DC.ss0, label: `${kS}^*`, yTo: P0.s * f(ss0.k) }];
  if (moved) vlines.push({ x: ss1.k, color: DC.ss1, label: `${kS}^{*\\prime}${permanent ? '' : '\\ \\text{(в момент шока)}'}`, yTo: P1.s * f(ss1.k) });

  return {
    title: 'Шок на основной диаграмме модели', diagram: true,
    legend: series.map((s) => ({ label: s.label, color: s.color, dash: s.dash, point: s.points })),
    charts: [
      { series, opts: { xLabel: kS, xmin: 0, xmax, ymin: 0, vlines, zoom: true, marksOnAxis: true } },
    ],
  };
}

// траектория без шока из введённого k̃0 (общая для блока сходимости и графиков ТСР)
function convPath(st) {
  const tp = st.variant === 'tp', disc = st.time === 'discrete';
  const h = disc ? 1 : 0.02, N = Math.round(st.horizon / h) + 1;
  const P = params(st, 0, 0);
  return { tp, disc, h, N, P, ss: steady(st, P), g0: tp ? st.g : 0,
    sim: simulate({ ...st, shockSize: 0 }, h, N, 0, st.k0), stride: Math.max(1, Math.round(0.1 / h)) };
}

function convergenceBlock(st) {
  const a = st.alpha;
  const { disc, h, N, P, ss, g0, sim, stride } = convPath(st);
  const out = { k: [], y: [], c: [], gy: [] };
  for (let j = 0; j <= N - 1; j += stride) {
    const t = +(j * h).toFixed(6), kj = sim.x[j], yj = Math.pow(kj, a);
    out.k.push([t, kj]); out.y.push([t, yj]); out.c.push([t, (1 - P.s) * yj]);
    if (disc) { if (j >= 1) out.gy.push([t, 100 * ((yj / Math.pow(sim.x[j - 1], a)) * (1 + g0) - 1)]); }
    else out.gy.push([t, 100 * (a * (P.s * Math.pow(kj, a - 1) - (P.n + g0 + P.delta)) + g0)]);
  }
  const M = nm(st), kt = M.v('k'), yt = M.v('y'), ct = M.v('c'), x = (v) => `${v}_t`;
  const label = `$${kt}_0 = ${fmtTex(st.k0, 3)}$`, color = tc('#3d8acb');
  const e = M.e;
  const HL = tc('#7c62d8');
  const mk = (title, sym, key, hl, unit) => {
    const hh = halfLife(out[key], hl, disc);
    return { title, sym, unit, series: [{ label: `$${sym}$`, data: out[key], color, width: 2.6 }],
      opts: { xLabel: 't', xmin: 0, xmax: st.horizon, discrete: disc, hlines: [{ y: hl, color: tc('#7d7ca5') }], marksOnAxis: true,
        vlines: hh ? [{ x: hh.x, yTo: hh.y, color: HL, dots: true, label: `t_{1/2}=${fmtTex(hh.x, disc ? 0 : 1)}` }] : [] } };
  };

  // основная диаграмма: путь экономики из k̃0 в стационар, точки (k̃_t, s·f(k̃_t)) раз в период
  const f = (k) => Math.pow(k, a), stepJ = Math.max(1, Math.round(1 / h));
  const path = [];
  let kMax = Math.max(ss.k, st.k0);
  for (let j = 0; j <= N - 1; j += stepJ) { const k = sim.x[j]; path.push([k, P.s * f(k)]); kMax = Math.max(kMax, k); }
  const xmax = 1.35 * kMax;
  const dep = depLine(st, kt);
  const curve = (fn, tex, props) => ({ label: `$${tex}$`, ...props, fn, data: sample(fn, 0, xmax) });
  const dser = [
    curve(f, `f(${kt})`, { color: DC.f, width: 2 }),
    curve((k) => P.s * f(k), `s\\cdot f(${kt})`, { color: DC.sf0, width: 2.4 }),
    curve((k) => ss.dep * k, dep, { color: DC.dep0, width: 2.2 }),
    { label: `путь экономики из $${kt}_0$`, data: path, color: DC.path, points: true, pointRadius: 2.6 },
  ];
  return {
    title: 'Сходимость к стационару',
    sections: [
      { legend: [{ label: `траектория из ${label}`, color }, { label: 'стационарное значение', color: '#7d7ca5', dash: true }, { label: 'период полусходимости', color: HL, dots: true }],
        charts: [
          mk(M.kName[0].toUpperCase() + M.kName.slice(1), x(kt), 'k', ss.k, ''),
          mk(`Выпуск${e}`, x(yt), 'y', ss.y, ''),
          mk(`Потребление${e}`, x(ct), 'c', ss.c, ''),
          M.mode === 'agg' ? mk('Темп роста выпуска', 'g_{Y,t}', 'gy', 100 * g0, '%') : mk('Темп роста выпуска на работника', 'g_{y,t}', 'gy', 100 * g0, '%'),
        ] },
      { subtitle: 'Основная диаграмма модели', diagram: true,
        legend: dser.map((s) => ({ label: s.label, color: s.color, point: s.points })),
        charts: [{ series: dser, opts: { xLabel: kt, xmin: 0, xmax, ymin: 0, zoom: true, marksOnAxis: true,
          vlines: [{ x: st.k0, color: color, label: `${kt}_0`, yTo: P.s * f(st.k0) }, { x: ss.k, color: DC.ss0, label: `${kt}^*`, yTo: P.s * f(ss.k) }] } }] },
    ],
  };
}

// подпись линии восстановительных инвестиций без шока
function depLine(st, kS) {
  const dep = nm(st).dep;
  return `${dep.includes('+') ? (dep.includes('(') ? `\\big[${dep}\\big]` : `(${dep})`) : `${dep} `}${kS}`;
}

// Блок ТСР: величины на работника — теоретическая ТСР и путь из k̃0 к ней
export function ssCharts(st, res, scale = 'log') {
  st = noN(st);
  const a = st.alpha;
  const { disc, h, N, P, ss, g0, sim, stride } = convPath(st);
  const G = (t) => (disc ? Math.pow(1 + g0, t) : Math.exp(g0 * t));
  const out = { k: [], y: [], c: [], w: [] }, bgp = { k: [], y: [], c: [], w: [] };
  for (let j = 0; j <= N - 1; j += stride) {
    const t = +(j * h).toFixed(6), kj = sim.x[j], yj = Math.pow(kj, a), Gt = G(t);
    out.k.push([t, kj * Gt]); out.y.push([t, yj * Gt]); out.c.push([t, (1 - P.s) * yj * Gt]); out.w.push([t, (1 - a) * yj * Gt]);
    bgp.k.push([t, ss.k * Gt]); bgp.y.push([t, ss.y * Gt]); bgp.c.push([t, ss.c * Gt]); bgp.w.push([t, (1 - a) * ss.y * Gt]);
  }
  const color = tc('#3d8acb'), BG = tc('#7d7ca5');
  const M = nm(st), agg = M.mode === 'agg', k0 = `${M.v('k')}_0`, cen = st.version === 'centralized';
  const mk = (title, sym, key) => ({ title, sym, unit: '',
    series: [{ label: 'ТСР', data: bgp[key], color: BG, width: 2, dash: [6, 4] }, { label: `$${sym}$`, data: out[key], color, width: 2.6 }],
    opts: { xLabel: 't', xmin: 0, xmax: st.horizon, ymin: scale === 'log' ? undefined : 0, log: scale === 'log', discrete: disc, marksOnAxis: true } });
  return {
    scaleToggle: true,
    legend: [{ label: 'ТСР', color: BG, dash: true }, { label: `путь из $${k0}$`, color }],
    charts: agg ? [mk('Капитал', 'K_t', 'k'), mk('Выпуск', 'Y_t', 'y'), mk('Потребление', 'C_t', 'c'), mk(cen ? 'Предельный продукт труда' : 'Зарплата', cen ? 'F^{\\prime}_L' : 'w_t', 'w')]
      : [mk('Капиталовооружённость', 'k_t', 'k'), mk('Выпуск на работника', 'y_t', 'y'), mk('Потребление на работника', 'c_t', 'c'), mk(cen ? 'Предельный продукт труда' : 'Зарплата', cen ? 'F^{\\prime}_L' : 'w_t', 'w')],
  };
}
