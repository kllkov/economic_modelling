// RBC с центральным банком (деньги в функции полезности): стационар и лог-линейное решение (совершенное предвидение, стековая система).
// Обозначения — как в лекции курса «Моделирование центрального банка»: P_t — уровень цен, M_t — денежная масса,
// m_t = M_t/P_t — реальные остатки, 1+π_t = P_t/P_{t−1}, 1+μ_t = M_t/M_{t−1}, i_t — номинальная ставка, r_t — реальная.
// Полезность u = (C_t m_t^b)^{1−σ}/(1−σ) − θN_t^{1+χ}/(1+χ) (при σ = 1 — ln C_t + b ln m_t − …); новые деньги домохозяйства
// получают трансфертом Tr_t = (M_t − M_{t−1})/P_t; облигации B_t — долг домохозяйств друг другу, в равновесии B_t = 0. Трендов нет.
// Правило ЦБ: денежное — Δμ_t = ρ_μΔμ_{t−1} + ε_{μ,t}; Тейлора — Δi_t = φ_πΔπ_t + φ_yŶ_t + v_t, v_t = ρ_v v_{t−1} + ε_{v,t}.
// Лог-отклонения: X̂_t; ставки, инфляция и темп роста денег — Δ (в долях); P̂_t, M̂_t — от исходной траектории (рост с темпом π*).

import { solveBanded } from '../solver.js';

// ───────────────────────────── Стационар ─────────────────────────────

// par: β, θ, χ, δ и pis — стационарная инфляция (= μ* при денежном правиле, цель π* при правиле Тейлора)
export function cbSteady(s, par) {
  const a = s.alpha, sg = s.sigma, b = s.b;
  const r = 1 / par.beta - 1, pi = par.pis, iN = (1 + pi) / par.beta - 1;
  const rk = r + par.delta, kap = Math.pow(a / rk, 1 / (1 - a));
  const w = (1 - a) * Math.pow(kap, a), cN = Math.pow(kap, a) - par.delta * kap;
  // спрос на деньги: m = bC(1+i)/i; «труд — досуг»: θN^χ = w C^{−σ} m^{b(1−σ)} — степень N: χ + σ − b(1−σ)
  const mC = (b * (1 + iN)) / iN, ex = par.chi + sg - b * (1 - sg);
  const N = Math.pow((w / par.theta) * Math.pow(cN, -sg) * Math.pow(mC * cN, b * (1 - sg)), 1 / ex);
  const k = kap * N, y = Math.pow(kap, a) * N, c = cN * N, i = par.delta * k;
  return { A: 1, G: 1, dep: par.delta, r, kap, w, cN, N, k, y, c, i, KY: k / y, pi, mu: pi, iN, m: mC * c, mC, ex };
}

// ───────────────────────────── Лог-линейная стековая система ─────────────────────────────

// Порядок неизвестных периода q: ĉ, N̂, ŷ, ŵ, î, Δr, Δπ, Δi, m̂, Δμ, P̂, M̂, k̂_{q+1}
const V = { c: 0, N: 1, y: 2, w: 3, inv: 4, r: 5, pi: 6, i: 7, m: 8, mu: 9, P: 10, M: 11, k: 12 };
const NV = 13;
// предопределённые на q: k̂_q, m̂_{q−1}, Δμ_{q−1}, P̂_{q−1}
const LAG = { kq: 'k', mq: 'm', muq: 'mu', Pq: 'P' };

function coefs(s, ss, b) {
  return { a: s.alpha, chi: b.chi, lnN: Math.log(ss.N), sg: s.sigma, bm: s.b, rk: ss.r + b.delta, beta: b.beta, delta: b.delta,
    y: ss.y, c: ss.c, i: ss.i, pi: ss.pi, lam: ss.iN * (1 + ss.iN), money: s.rule === 'money',
    phiPi: s.phiPi, phiY: s.phiY, rhoMu: s.rhoMu };
}

// Уравнения периода q: add(строка, [[переменная, сдвиг, коэффициент]], правая часть); ex — экзогенные слагаемые периода
// (Â, θ̂, Δχ, Δδ, β̂, сдвиги μ*/π*, импульс ε_μ, v_t, правая часть правила Тейлора при новом стационаре).
function eqs(C, add, last, ex) {
  const { a, chi, sg, bm, rk, beta, delta, pi } = C, bs = bm * (1 - sg);
  // 1. «труд — досуг»: χN̂ + Δχ ln N* = ŵ − σĉ + b(1−σ)m̂ − θ̂
  add(0, [['N', 0, chi], ['w', 0, -1], ['c', 0, sg], ['m', 0, -bs]], -ex.th - ex.dchi * C.lnN);
  // 2. спрос на труд: ŵ = ŷ − N̂
  add(1, [['w', 0, 1], ['y', 0, -1], ['N', 0, 1]], 0);
  // 3. производство: ŷ = Â + αk̂ + (1−α)N̂
  add(2, [['y', 0, 1], ['N', 0, -(1 - a)], ['kq', 0, -a]], ex.A);
  // 4. спрос на капитал: Δr = (r*+δ)(ŷ − k̂) − Δδ
  add(3, [['r', 0, 1], ['y', 0, -rk], ['kq', 0, rk]], -ex.dd);
  // 5. ресурсы: Y*ŷ = C*ĉ + I*î
  add(4, [['y', 0, C.y], ['c', 0, -C.c], ['inv', 0, -C.i]], 0);
  // 6. накопление: k̂_{q+1} = δî + (1−δ)k̂_q − Δδ
  add(5, [['k', 0, 1], ['inv', 0, -delta], ['kq', 0, -(1 - delta)]], -ex.dd);
  // 7. Эйлер: σ(ĉ_{q+1} − ĉ_q) − b(1−σ)(m̂_{q+1} − m̂_q) = βΔr_{q+1} + β̂_q; в последнем периоде — ĉ_T = ĉ* (стационар линейной системы)
  if (last) add(6, [['c', 0, 1]], ex.cT);
  else add(6, [['c', 1, sg], ['c', 0, -sg], ['m', 1, -bs], ['m', 0, bs], ['r', 1, -beta]], ex.bh);
  // 8. Фишер: Δi_q = (1+π*)Δr_{q+1} + Δπ_{q+1}/β; в последнем периоде — со стационарными Δr, Δπ
  if (last) add(7, [['i', 0, 1]], ex.iT);
  else add(7, [['i', 0, 1], ['r', 1, -(1 + pi)], ['pi', 1, -1 / beta]], 0);
  // 9. спрос на деньги: Δi = i*(1+i*)(ĉ − m̂)
  add(8, [['i', 0, 1], ['c', 0, -C.lam], ['m', 0, C.lam]], 0);
  // 10. рост денежной массы: m̂_q = m̂_{q−1} + (Δμ_q − Δπ_q)/(1+π*)
  add(9, [['m', 0, 1], ['mq', 0, -1], ['mu', 0, -1 / (1 + pi)], ['pi', 0, 1 / (1 + pi)]], 0);
  // 11. правило ЦБ: денежное — Δμ_q − Δμ*_q = ρ_μ(Δμ_{q−1} − Δμ*_{q−1}) + ε_μ; Тейлора — Δi − φ_πΔπ − φ_yŷ = v_q (+ сдвиг на новый стационар)
  if (C.money) add(10, [['mu', 0, 1], ['muq', 0, -C.rhoMu]], ex.dmu - C.rhoMu * ex.dmuPrev + ex.emu);
  else add(10, [['i', 0, 1], ['pi', 0, -C.phiPi], ['y', 0, -C.phiY]], ex.tay);
  // 12. уровень цен: P̂_q = P̂_{q−1} + Δπ_q/(1+π*)
  add(11, [['P', 0, 1], ['Pq', 0, -1], ['pi', 0, -1 / (1 + pi)]], 0);
  // 13. денежная масса: M̂_q = m̂_q + P̂_q
  add(12, [['M', 0, 1], ['m', 0, -1], ['P', 0, -1]], 0);
}

// Стационар линейной системы при постоянных отклонениях параметров. Уровни P̂, M̂ стационара не имеют (растут вместе с ценами) — нули;
// m̂ постоянна: Δπ = Δμ; правило задаёт стационарную инфляцию: Δμ = Δμ* или Δπ = Δπ*.
function linSteadyCB(C, ex) {
  const rows = [], b = new Float64Array(NV);
  const add = (row, terms, rhs) => {
    const r = new Float64Array(NV);
    for (const [v, , coef] of terms) r[V[LAG[v] || v]] += coef;
    rows[row] = r; b[row] = rhs;
  };
  eqs(C, add, false, { ...ex, tay: 0 });
  const one = (row, terms, rhs) => { rows[row] = new Float64Array(NV); for (const [v, coef] of terms) rows[row][V[v]] = coef; b[row] = rhs; };
  one(6, [['r', -C.beta]], ex.bh);              // Эйлер: 0 = βΔr + β̂
  one(9, [['pi', 1], ['mu', -1]], 0);           // Δπ = Δμ
  one(10, C.money ? [['mu', 1]] : [['pi', 1]], C.money ? ex.dmu : ex.dpi);
  one(11, [['P', 1]], 0);
  one(12, [['M', 1]], 0);
  return gauss(rows, b);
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

// Путь лог-линейной системы на q = 0..T. init: k̂_0 (m̂_{−1} = Δμ_{−1} = P̂_{−1} = 0 — исходный стационар);
// ex(q) — экзогенные слагаемые периода q; tgt — правило Тейлора отсчитывает отклонения от нового стационара (перманентный шок).
export function cbLinPath(s, ss, b, T, init, ex, tgt = false) {
  const C = coefs(s, ss, b);
  const fin = linSteadyCB(C, ex(T));
  if (!fin) return null;
  const n = NV * (T + 1), E = [], rhs = new Float64Array(n);
  const col = (q, v) => q * NV + V[v];
  const shift = tgt ? fin[V.i] - C.phiPi * fin[V.pi] - C.phiY * fin[V.y] : 0;   // правило Тейлора около нового стационара
  for (let q = 0; q <= T; q++) {
    const e = { ...ex(q) }, last = q === T;
    e.tay = e.v + shift;
    if (last) { e.cT = fin[V.c]; e.iT = (1 + C.pi) * fin[V.r] + fin[V.pi] / C.beta; }
    const add = (row, terms, r0) => {
      const i = q * NV + row;
      let r = r0;
      for (const [v, sh, coef] of terms) {
        if (LAG[v]) { if (q === 0) r -= coef * (v === 'kq' ? init.k : 0); else E.push([i, col(q - 1, LAG[v]), coef]); }
        else E.push([i, col(q + sh, v), coef]);
      }
      rhs[i] = r;
    };
    eqs(C, add, last, e);
  }
  const x = solveBanded(n, E, rhs);
  if (!x || !x.every(Number.isFinite)) return null;
  const H = Object.fromEntries(Object.keys(V).map((v) => [v, Float64Array.from({ length: T + 1 }, (_, q) => x[col(q, v)])]));
  const kq = new Float64Array(T + 1);
  kq[0] = init.k;
  for (let q = 1; q <= T; q++) kq[q] = H.k[q - 1];
  // fin — стационар линейной системы в конце пути (отклонения нового стационара от исходного), по именам переменных
  return { ...H, kq, fin: Object.fromEntries(Object.keys(V).map((v) => [v, fin[V[v]]])), C };
}
