// RBC с государством: стационар и лог-линейное решение (совершенное предвидение, стековая система).
// Обозначения — как в лекции курса «Правительство в модели RBC»: r_t — доходность капитала (r_t + δ = A_tF'_K),
// R_t — ставка по долгу правительства, τ^k_t — налог на валовую ренту (r_t + δ)K_t, τ^n_t — налог на зарплату,
// T_t — паушальный налог, D_t — долг, B_t = D_t — облигации домохозяйства.
// Процесс для госрасходов: «G* fixed» — ln G_t = (1−ρ_g) ln G* + ρ_g ln G_{t−1} + ε_{g,t};
// «G/Y fixed» — ln G_t = (1−ρ_g) ln(ωY_t) + ρ_g ln G_{t−1} + ε_{g,t}.
// Без паушальных налогов ставки следуют фискальному правилу
// τ_t = (1−ρ)τ + ρτ_{t−1} + (1−ρ)γ(D_t/Y_t − D*/Y*) + ε_t, а расходы G* (или ω) выводятся из стационарного бюджета при заданном D*/Y*.
// С трендами все величины — на эффективного работника (или на душу), рост агрегатов — (1+n)(1+g).
// Лог-отклонения: X̂_t; ставки и налоги — Δ (в долях); долг — d̂_t = (D_t − D*)/Y*.

import { solveBanded } from '../solver.js';

const isLeis = (s) => s.utility === 'leis';

// ───────────────────────────── Стационар ─────────────────────────────

// Часы при заданных κ = K/N, ставке налога на труд и госрасходах: доля ω выпуска или уровень gS
function hours(s, par, w, cN, tn, spend) {
  const th = par.theta, wn = (1 - tn) * w;
  if (spend.share != null) {
    const cn = spend.cNshare;   // κ^α(1−ω) − dep·κ: потребление на единицу труда
    if (!(cn > 0)) return NaN;
    return isLeis(s) ? wn / (wn + th * cn) : Math.pow(wn / (th * cn), 1 / (1 + par.chi));
  }
  // уровень: θN^χ(cN·N − gS) = (1−τ^n)w или θ(cN·N − gS)/(1−N) = (1−τ^n)w
  const gS = spend.level;
  if (!(cN > 0)) return NaN;
  if (isLeis(s)) return (wn + th * gS) / (wn + th * cN);
  const f = (N) => th * Math.pow(N, par.chi) * (cN * N - gS) - wn;
  let lo = Math.max(gS / cN, 0), hi = Math.max(1, 2 * lo + 1);
  while (f(hi) < 0 && hi < 1e6) hi *= 2;
  for (let it = 0; it < 200; it++) { const m = 0.5 * (lo + hi); if (f(m) > 0) hi = m; else lo = m; }
  return 0.5 * (lo + hi);
}

// Стационар при заданных ставках налогов и расходах (доля ω или уровень gS)
function core(s, par, tk, tn, spend) {
  const a = s.alpha;
  const G = (1 + par.n) * (1 + par.g), dep = G - 1 + par.delta;
  const R = G / par.beta - 1;                                  // ставка по долгу
  const rk = (G / par.beta - 1 + par.delta) / (1 - tk);       // r* + δ (до налога)
  const r = rk - par.delta;
  const kap = Math.pow(a / rk, 1 / (1 - a));
  const w = (1 - a) * Math.pow(kap, a), yN = Math.pow(kap, a), cN = yN - dep * kap;
  const N = hours(s, par, w, cN, tn, spend.share != null ? { share: spend.share, cNshare: (1 - spend.share) * yN - dep * kap } : spend);
  const k = kap * N, y = yN * N, i = dep * k;
  const gS = spend.share != null ? spend.share * y : spend.level;
  const c = y - i - gS;
  return { A: 1, G, dep, r, R, rk, kap, w, cN: c / N, N, k, y, c, i, gS, omega: gS / y, tk, tn, KY: k / y };
}

// Расходы при базовых параметрах: с паушальными налогами — заданы (G* или ω), без них — из бюджета при D*/Y*
function baseSpend(s, b) {
  const tk = s.distort ? s.tauK : 0, tn = s.distort ? s.tauN : 0;
  if (s.lump) return s.gProc === 'share' ? { share: s.omega } : { level: s.Gss };
  const G = (1 + b.n) * (1 + b.g), om = s.alpha * tk + (1 - s.alpha) * tn - G * (1 / b.beta - 1) * s.DY;
  if (s.gProc === 'share') return { share: om };
  return { level: core(s, b, tk, tn, { share: om }).gS };
}

// Стационар с государством при параметрах par (gm — множитель расходов, tk/tn — целевые ставки налогов).
// Без паушальных налогов: τ = τ_цель + γx, где x = D/Y − D*/Y*, бюджет G + (1+R−G)D = доходы задаёт x.
export function govSteady(s, par, b) {
  const sp0 = baseSpend(s, b), spend = sp0.share != null ? { share: sp0.share * par.gm } : { level: sp0.level * par.gm };
  if (s.lump) return { ...core(s, par, par.tk, par.tn, spend), DY: null, x: 0 };
  const G = (1 + par.n) * (1 + par.g), cR = G / par.beta - G;   // 1 + R* − G
  const at = (x) => core(s, par, par.tk + s.gamma * x, par.tn + s.gamma * x, spend);
  const resid = (x) => { const q = at(x); return q.omega + cR * (s.DY + x) - (s.alpha * q.tk + (1 - s.alpha) * q.tn); };
  let x = 0;
  for (let it = 0; it < 60; it++) {
    const f = resid(x);
    if (!Number.isFinite(f)) return { ...at(0), DY: NaN, x: NaN };
    if (Math.abs(f) < 1e-14) break;
    const h = 1e-7, d = (resid(x + h) - f) / h;
    if (!(Math.abs(d) > 1e-14)) break;
    x -= f / d;
  }
  return { ...at(x), DY: s.DY + x, x };
}

// ───────────────────────────── Лог-линейная стековая система ─────────────────────────────

// Порядок неизвестных периода q: ĉ, N̂, ŷ, ŵ, î, Δr, ΔR, Ĝ, Δτ^k, Δτ^n, k̂_{q+1}, d̂_{q+1}
const V = { c: 0, N: 1, y: 2, w: 3, i: 4, r: 5, R: 6, g: 7, tk: 8, tn: 9, k: 10, d: 11 };
const NV = 12;

// Коэффициенты лог-линейной системы около стационара ss (стационар с государством при базовых параметрах)
function coefs(s, ss, b) {
  const chi = isLeis(s) ? ss.N / (1 - ss.N) : b.chi;
  return { a: s.alpha, chi, lnN: Math.log(ss.N), rk: ss.rk, tk: ss.tk, tn: ss.tn, G: ss.G, beta: b.beta, delta: b.delta, dep: ss.dep,
    y: ss.y, c: ss.c, i: ss.i, gS: ss.gS, om: ss.omega, DY: s.lump ? 0 : ss.DY, R: ss.R,
    tbar: s.alpha * ss.tk + (1 - s.alpha) * ss.tn,
    rhoG: s.rhoG, rhoK: s.rhoK, rhoN: s.rhoN, gamma: s.gamma, share: s.gProc === 'share', lump: s.lump, distort: s.distort };
}

// Уравнения периода q. Аргументы: e(строка, переменная, сдвиг периода, коэффициент), правые части — через rhs.
// pre — значения предопределённых величин на q (k̂_q, d̂_q, лаги Ĝ, Δτ), когда q = 0; ex — экзогенные слагаемые периода q.
function eqs(C, add, q, last, ex) {
  const { a, chi, rk, tk, tn, G, beta, delta, dep } = C;
  // 1. «труд — досуг»: χN̂ + Δχ ln N* = ŵ − ĉ − θ̂ − Δτ^n/(1−τ^n)
  add(0, [['N', 0, chi], ['w', 0, -1], ['c', 0, 1], ['tn', 0, 1 / (1 - tn)]], -ex.th - ex.dchi * C.lnN);
  // 2. спрос на труд: ŵ = ŷ − N̂
  add(1, [['w', 0, 1], ['y', 0, -1], ['N', 0, 1]], 0);
  // 3. производство: ŷ = Â + αk̂ + (1−α)N̂
  add(2, [['y', 0, 1], ['N', 0, -(1 - a)], ['kq', 0, -a]], ex.A);
  // 4. спрос на капитал: Δr = (r*+δ)(ŷ − k̂) − Δδ
  add(3, [['r', 0, 1], ['y', 0, -rk], ['kq', 0, rk]], -ex.dd);
  // 5. ресурсы: Y*ŷ = C*ĉ + I*î + G*Ĝ
  add(4, [['y', 0, C.y], ['c', 0, -C.c], ['i', 0, -C.i], ['g', 0, -C.gS]], 0);
  // 6. накопление: G k̂_{q+1} = dep·î + (1−δ)k̂_q − Δδ − G ĝ (ĝ — отклонение темпа роста агрегатов)
  add(5, [['k', 0, G], ['i', 0, -dep], ['kq', 0, -(1 - delta)]], -ex.dd - G * ex.gh);
  // 7. Эйлер: ĉ_{q+1} − ĉ_q = (β/G)ΔR_{q+1} + β̂_q − ĝ_q; в последнем периоде — ĉ_T = ĉ* (стационар линейной системы)
  if (last) add(6, [['c', 0, 1]], ex.cT);
  else add(6, [['c', 1, 1], ['c', 0, -1], ['R', 1, -beta / G]], ex.bh - ex.gh);
  // 8. отсутствие арбитража: ΔR_q = (1−τ^k)Δr_q − (r*+δ)Δτ^k_q − τ^kΔδ_q
  add(7, [['R', 0, 1], ['r', 0, -(1 - tk)], ['tk', 0, rk]], -tk * ex.dd);
  // 9. госрасходы: Ĝ_q = ρ_gĜ_{q−1} [+ (1−ρ_g)Ŷ_q] + (1−ρ_g)Ĝ*_q + ε_g
  add(8, [['g', 0, 1], ['gq', 0, -C.rhoG], ...(C.share ? [['y', 0, -(1 - C.rhoG)]] : [])], (1 - C.rhoG) * ex.gs + ex.eg);
  // 10–11. налоги: Δτ_q = ρΔτ_{q−1} [+ (1−ρ)γ(d̂_q − (D*/Y*)ŷ_q)] + (1−ρ)Δτ*_q + ε
  for (const [row, v, vq, rho, sh, ep] of [[9, 'tk', 'tkq', C.rhoK, ex.tks, ex.ek], [10, 'tn', 'tnq', C.rhoN, ex.tns, ex.en]]) {
    if (!C.distort) { add(row, [[v, 0, 1]], 0); continue; }
    const rule = C.lump ? [] : [['dq', 0, -(1 - rho) * C.gamma], ['y', 0, (1 - rho) * C.gamma * C.DY]];
    add(row, [[v, 0, 1], [vq, 0, -rho], ...rule], (1 - rho) * sh + ep);
  }
  // 12. бюджет (без паушальных налогов): G d̂_{q+1} = (1+R*)d̂_q + (D*/Y*)ΔR_q + ωĜ_q − αΔτ^k_q − (1−α)Δτ^n_q − τ̄ŷ_q − G(D*/Y*)ĝ_q
  if (C.lump) add(11, [['d', 0, 1]], 0);
  else add(11, [['d', 0, G], ['dq', 0, -(1 + C.R)], ['R', 0, -C.DY], ['g', 0, -C.om], ['tk', 0, a], ['tn', 0, 1 - a], ['y', 0, C.tbar]],
    -G * C.DY * ex.gh);
}

// Стационар линейной системы при постоянных отклонениях (последний период пути)
function linSteadyGov(C, ex) {
  const n = NV, rows = [], b = new Float64Array(n);
  const add = (row, terms, rhs) => {
    const r = new Float64Array(n);
    for (const [v, , coef] of terms) {
      const j = v === 'kq' ? V.k : v === 'dq' ? V.d : v === 'gq' ? V.g : v === 'tkq' ? V.tk : v === 'tnq' ? V.tn : V[v];
      r[j] += coef;
    }
    rows[row] = r; b[row] = rhs;
  };
  eqs(C, add, 0, false, ex);
  // Эйлер в стационаре: 0 = (β/G)ΔR + β̂ − ĝ (слагаемые ĉ сократились — заменяем строку целиком)
  rows[6] = new Float64Array(n); rows[6][V.R] = -C.beta / C.G; b[6] = ex.bh - ex.gh;
  const x = gauss(rows, b);
  return x;
}

function gauss(M, b) {
  const n = b.length, A = M.map((r) => Float64Array.from(r)), x = Float64Array.from(b);
  for (let k = 0; k < n; k++) {
    let p = k;
    for (let i = k + 1; i < n; i++) if (Math.abs(A[i][k]) > Math.abs(A[p][k])) p = i;
    if (!(Math.abs(A[p][k]) > 1e-14)) return null;
    [A[k], A[p]] = [A[p], A[k]]; [x[k], x[p]] = [x[p], x[k]];
    for (let i = k + 1; i < n; i++) { const f = A[i][k] / A[k][k]; for (let j = k; j < n; j++) A[i][j] -= f * A[k][j]; x[i] -= f * x[k]; }
  }
  for (let i = n - 1; i >= 0; i--) { let t = x[i]; for (let j = i + 1; j < n; j++) t -= A[i][j] * x[j]; x[i] = t / A[i][i]; }
  return x;
}

// Путь лог-линейной системы на q = 0..T.
// init: k̂_0, d̂_0, лаги Ĝ_{−1}, Δτ^k_{−1}, Δτ^n_{−1}; ex(q) — экзогенные слагаемые периода q
// (Â, θ̂, Δχ, Δδ, β̂, ĝ темпа роста, Ĝ* и Δτ* сдвиги целей, импульсы ε_g, ε_k, ε_n).
export function govLinPath(s, ss, b, T, init, ex) {
  const C = coefs(s, ss, b);
  const n = NV * (T + 1), E = [], rhs = new Float64Array(n);
  const fin = linSteadyGov(C, ex(T));
  if (!fin) return null;
  const col = (q, v) => q * NV + V[v];
  for (let q = 0; q <= T; q++) {
    const e = ex(q), last = q === T;
    if (last) e.cT = fin[V.c];
    const add = (row, terms, r0) => {
      const i = q * NV + row;
      let r = r0;
      for (const [v, sh, coef] of terms) {
        // предопределённые на q: k̂_q, d̂_q и лаги — из прошлого периода либо начальные условия
        const lag = { kq: ['k', init.k], dq: ['d', init.d], gq: ['g', init.g], tkq: ['tk', init.tk], tnq: ['tn', init.tn] }[v];
        if (lag) { if (q === 0) r -= coef * lag[1]; else E.push([i, col(q - 1, lag[0]), coef]); }
        else E.push([i, col(q + sh, v), coef]);
      }
      rhs[i] = r;
    };
    eqs(C, add, q, last, e);
  }
  const x = solveBanded(n, E, rhs);
  if (!x || !x.every(Number.isFinite)) return null;
  const get = (v) => Float64Array.from({ length: T + 1 }, (_, q) => x[col(q, v)]);
  const H = Object.fromEntries(Object.keys(V).map((v) => [v, get(v)]));
  // k̂ и d̂ периода q (предопределённые): сдвиг на один период
  const kq = new Float64Array(T + 1), dq = new Float64Array(T + 1);
  kq[0] = init.k; dq[0] = init.d;
  for (let q = 1; q <= T; q++) { kq[q] = H.k[q - 1]; dq[q] = H.d[q - 1]; }
  return { ...H, kq, dq, fin, C };
}
