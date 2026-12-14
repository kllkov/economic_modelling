// Модель реальных деловых циклов (RBC): настройки, решатель, формулы.
// Обозначения — как в лекции курса: C_t, N_t (доля времени, отданная работе), K_t, Y_t, I_t, w_t, r_t, A_t;
// u = ln C_t − θN_t^{1+χ}/(1+χ) или u = ln C_t + θ ln(1 − N_t) (логарифм досуга), Y_t = A_t K_t^α N_t^{1−α}, ln A_{t+1} = ρ ln A_t + ε_{t+1}.
// K_t — капитал, с которым производят в периоде t (выбран в t − 1).
// Тренды: L_t — население (темп n), E_t — трудосберегающий ТП (темп g). Без трендов — агрегаты (население 1),
// только с ростом населения — величины на душу (k_t = K_t/L_t), с ТП — тильда (на эффективного работника).
// Множитель (1+n)(1+g) записан точно (в лекции — приближение 1 + n + g).
// Лог-отклонения — со шляпкой: X̂_t = ln X_t − ln X^*; ставка — отклонение в уровнях Δr_t (п. п.).
// Два способа решения: лог-линейное (как в лекции) и нелинейное (точное, совершенное предвидение).
// Государство (кнопка): госрасходы G_t, паушальные и/или подоходные налоги, долг; только лог-линейный solver (rbc_gov.js).
// Центральный банк (кнопка, взаимоисключающая с государством): деньги в полезности, денежное правило или правило Тейлора;
// только лог-линейный solver, децентрализованная версия, без трендов (rbc_cb.js).
// В подписях интерфейса фрагменты между $…$ рендерятся KaTeX.

import { halfLife, tc } from '../charts.js';
import { newtonTridiagonal } from '../solver.js';
import { govSteady, govLinPath } from './rbc_gov.js';
import { cbSteady, cbLinPath } from './rbc_cb.js';

// ───────────────────────────── Настройки ─────────────────────────────

const SHOCK_TARGETS = {
  tfp:   { label: 'TFP $A_t$', kind: 'exo', unit: '%', def: 1, step: 0.5 },
  k:     { label: 'Капитал $K_t$', kind: 'exo', unit: '%', def: -10, step: 1 },
  E:     { label: 'Уровень технологии $E_t$', kind: 'exo', unit: '%', def: 10, step: 1, trend: 'hasG' },
  L:     { label: 'Уровень населения $L_t$', kind: 'exo', unit: '%', def: 10, step: 1, trend: 'hasN' },
  G:     { label: 'Госрасходы $G_t$', kind: 'gov', unit: '%', def: 1, step: 0.5 },
  tauK:  { label: 'Налог на капитал $\\tau^k_t$', kind: 'gov', sym: '\\tau^k', unit: 'Δ', def: 0.01, step: 0.005, distort: true },
  tauN:  { label: 'Налог на труд $\\tau^n_t$', kind: 'gov', sym: '\\tau^n', unit: 'Δ', def: 0.01, step: 0.005, distort: true },
  beta:  { label: 'Дисконт-фактор $\\beta$', kind: 'param', sym: '\\beta', unit: 'Δ', def: 0.002, step: 0.001 },
  theta: { label: 'Тягость труда $\\theta$', kind: 'param', sym: '\\theta', unit: 'Δ', def: 0.4, step: 0.1 },
  chi:   { label: 'Обратная эластичность Фриша $\\chi$', kind: 'param', sym: '\\chi', unit: 'Δ', def: 0.5, step: 0.1 },
  delta: { label: 'Выбытие капитала $\\delta$', kind: 'param', sym: '\\delta', unit: 'Δ', def: 0.005, step: 0.001 },
  n:     { label: 'Темп роста населения $n$', kind: 'param', sym: 'n', unit: 'Δ', def: 0.002, step: 0.001, trend: 'hasN' },
  g:     { label: 'Темп роста технологии $g$', kind: 'param', sym: 'g', unit: 'Δ', def: 0.002, step: 0.001, trend: 'hasG' },
  // центральный банк: денежный шок (временный — импульс ε_μ, перманентный — сдвиг μ*), шок правила Тейлора v, сдвиг цели π*
  mu:    { label: 'Темп роста денег $\\mu_t$', kind: 'cb', unit: 'Δ', def: 0.01, step: 0.0025, rule: 'money' },
  v:     { label: 'Шок правила Тейлора $v_t$', kind: 'cb', unit: 'Δ', def: 0.0025, step: 0.0025, rule: 'taylor' },
  piT:   { label: 'Цель по инфляции $\\pi^*$', kind: 'cb', unit: 'Δ', def: 0.0025, step: 0.0025, rule: 'taylor' },
};
const PAR_TITLE = { beta: 'Дисконт-фактор', chi: 'Обратная эластичность Фриша', delta: 'Выбытие капитала', n: 'Темп роста населения', g: 'Темп роста технологии' };
const isPar = (s) => SHOCK_TARGETS[s.shockTarget]?.kind === 'param';
// шок госрасходов или налогов: временный — импульс ε в процессе, перманентный — сдвиг цели (G*, ω, τ^k, τ^n)
const isGov = (s) => SHOCK_TARGETS[s.shockTarget]?.kind === 'gov';
const isCB = (s) => SHOCK_TARGETS[s.shockTarget]?.kind === 'cb';
// длительность выбирается у шоков параметров, государства и темпа роста денег; шок v — всегда временный, сдвиг π* — перманентный
const hasPersist = (s) => isPar(s) || isGov(s) || s.shockTarget === 'mu';
// шок сдвигает стационар
const isPerm = (s) => s.shockPersistence === 'permanent' && (hasPersist(s) || s.shockTarget === 'piT');
// задачи центрального планировщика нет при подоходных налогах, без паушальных налогов и с центральным банком
const noPlanner = (s) => (s.gov && (s.distort || !s.lump)) || s.cb;
// полезность с логарифмом досуга: θ — вес досуга, χ нет
const isLeis = (s) => s.utility === 'leis';
const thetaTitle = (s) => (isLeis(s) ? 'Вес досуга' : 'Тягость труда');

export const defaults = {
  time: 'discrete', version: 'decentralized', variant: 'base', method: 'linear',
  utility: 'log', production: 'cd',
  alpha: 1 / 3, beta: 0.99, delta: 0.025, theta: 4, chi: 1, rho: 0.95, n: 0.0025, g: 0.0055,
  k0: 7, shockTarget: 'tfp', shockSize: 1, tHat: 0, horizon: 40,
  shockPersistence: 'temporary', tempMode: 'ar', rhoS: 0.9, shockDur: 8,
  trendG: false, trendN: false,
  // государство (калибровка лекции «Правительство в модели RBC»); Gss — так, чтобы G*/Y* = 0.1424 без подоходных налогов
  gov: false, gProc: 'level', lump: true, distort: false,
  Gss: 0, omega: 0.1424, tauK: 0.1, tauN: 0.2, DY: 2.4, gamma: 0.025, rhoG: 0.95, rhoK: 0.9, rhoN: 0.9,
  // центральный банк (калибровка лекции «Моделирование центрального банка»); ставки и темпы — за квартал
  cb: false, rule: 'taylor', sigma: 1, b: 0.1, muS: 0.005, piS: 0.005, phiPi: 1.5, phiY: 0, rhoMu: 0.9, rhoV: 0.5,
};

// тренды: hasN — рост населения, hasG — трудосберегающий ТП
const trends = (s) => ({ hasN: s.variant === 'n' || s.variant === 'both', hasG: s.variant === 'tp' || s.variant === 'both' });
// госрасходы: в агрегатах G_t, на душу g_t, на эффективного работника G̃_t
const gSym = (s) => (trends(s).hasG ? '\\tilde G' : trends(s).hasN ? 'g' : 'G');

const shockTargetsFor = (s) => Object.entries(SHOCK_TARGETS).filter(([v, d]) => !(isLeis(s) && v === 'chi') && (!d.trend || trends(s)[d.trend])
  && (d.kind !== 'gov' || (s.gov && (!d.distort || s.distort))) && (d.kind !== 'cb' || (s.cb && d.rule === s.rule)))
  .map(([v, d]) => ({ v, l: v === 'theta' ? `${thetaTitle(s)} $\\theta$` : d.label }));

export const controls = [
  { section: 'Модель' },
  { id: 'version', type: 'segmented',
    options: (s) => [{ v: 'centralized', l: 'Централизованная', disabled: noPlanner(s) }, { v: 'decentralized', l: 'Децентрализованная' }] },
  // агенты-политики: правительство и центральный банк (пока взаимоисключающие)
  { id: 'agents', type: 'toggles', items: [{ id: 'gov', l: 'Правительство' }, { id: 'cb', l: 'Центральный банк' }] },
  // с центральным банком трендов нет: список неактивен
  { id: 'trends', label: 'Тренды', type: 'checks', dropdown: true, emptyLabel: 'Нет', disabled: (s) => s.cb,
    items: [{ id: 'trendG', l: 'Трудосберегающий ТП' }, { id: 'trendN', l: 'Рост населения' }] },
  { id: 'method', label: 'Solver', type: 'segmented',
    options: (s) => [{ v: 'linear', l: 'Лог-линейный' }, { v: 'nonlinear', l: 'Нелинейный', disabled: !!(s.gov || s.cb) }] },

  { section: 'Функции' },
  // с центральным банком — только деньги в полезности (как в лекции)
  { id: 'utility', label: 'Полезность домохозяйств', type: 'select', rich: true,
    options: (s) => (s.cb ? [{ v: 'money', l: '$\\frac{(C_tm_t^{b})^{1-\\sigma}}{1-\\sigma}-\\theta\\frac{N_t^{1+\\chi}}{1+\\chi}$' }]
      : [{ v: 'log', l: '$\\ln C_t-\\theta\\frac{N_t^{1+\\chi}}{1+\\chi}$' }, { v: 'leis', l: '$\\ln C_t+\\theta\\ln(1-N_t)$' }]) },
  { id: 'production', label: 'Производственная функция', type: 'select',
    options: [{ v: 'cd', l: 'Кобб-Дуглас' }] },
  { id: 'gProc', label: 'Процесс для госрасходов', type: 'select', rich: true, show: (s) => s.gov,
    options: [{ v: 'level', l: '$G^*$' }, { v: 'share', l: '$\\omega^*=G/Y$' }] },
  { id: 'budget', label: 'Бюджетное ограничение правительства', type: 'checks', dropdown: true, minOne: true, show: (s) => s.gov,
    items: [{ id: 'lump', l: 'Паушальные налоги' }, { id: 'distort', l: 'Подоходные налоги на труд и капитал' }] },
  { id: 'rule', label: 'Правило ЦБ', type: 'select', show: (s) => s.cb,
    options: [{ v: 'taylor', l: 'Правило Тейлора' }, { v: 'money', l: 'Денежное правило' }] },

  { section: 'Параметры' },
  { id: 'alpha', label: '$\\alpha$ — доля капитала', type: 'number', min: 0.01, max: 0.99, step: 0.01 },
  { id: 'beta', label: '$\\beta$ — дисконт-фактор', type: 'number', min: 0.5, max: 0.9999, step: 0.001 },
  { id: 'delta', label: '$\\delta$ — выбытие капитала', type: 'number', min: 0, max: 1, step: 0.005 },
  { id: 'theta', label: (s) => `$\\theta$ — ${thetaTitle(s).toLowerCase()}`, type: 'number', min: 0.01, max: 100, step: 0.5 },
  { id: 'chi', label: '$\\chi$ — обратная эластичность Фриша', type: 'number', min: 0.01, max: 20, step: 0.1, show: (s) => !isLeis(s) },
  { id: 'rho', label: '$\\rho_a$ — персистентность технологии', type: 'number', slider: true, min: 0, max: 0.999, step: 0.001 },
  { id: 'sigma', label: '$\\sigma$ — неприятие риска', type: 'number', min: 0.1, max: 10, step: 0.1, show: (s) => s.cb },
  { id: 'b', label: '$b$ — вес реальных остатков в полезности', type: 'number', min: 0.001, max: 10, step: 0.01, show: (s) => s.cb },
  { id: 'muS', label: '$\\mu^*$ — темп роста денежной массы', type: 'number', min: -0.009, max: 0.5, step: 0.001, show: (s) => s.cb && s.rule === 'money' },
  { id: 'piS', label: '$\\pi^*$ — цель по инфляции', type: 'number', min: -0.009, max: 0.5, step: 0.001, show: (s) => s.cb && s.rule === 'taylor' },
  { id: 'phiPi', label: '$\\phi_\\pi$ — реакция ставки на инфляцию', type: 'number', min: 0, max: 10, step: 0.05, show: (s) => s.cb && s.rule === 'taylor' },
  { id: 'phiY', label: '$\\phi_y$ — реакция ставки на выпуск', type: 'number', min: -5, max: 5, step: 0.05, show: (s) => s.cb && s.rule === 'taylor' },
  { id: 'rhoMu', label: '$\\rho_\\mu$ — персистентность темпа роста денег', type: 'number', slider: true, min: 0, max: 0.999, step: 0.001,
    show: (s) => s.cb && s.rule === 'money' },
  { id: 'rhoV', label: '$\\rho_v$ — персистентность шока правила', type: 'number', slider: true, min: 0, max: 0.999, step: 0.001,
    show: (s) => s.cb && s.rule === 'taylor' },
  { id: 'Gss', label: (s) => `$${gSym(s)}^*$ — госрасходы в стационаре`, type: 'number', min: 0.0001, max: 1000, step: 0.01,
    show: (s) => s.gov && s.lump && s.gProc === 'level' },
  { id: 'omega', label: '$\\omega$ — доля госрасходов в выпуске', type: 'number', min: 0.0001, max: 0.95, step: 0.01,
    show: (s) => s.gov && s.lump && s.gProc === 'share' },
  { id: 'DY', label: '$D^*/Y^*$ — долг к ВВП', type: 'number', min: -50, max: 50, step: 0.1, show: (s) => s.gov && !s.lump },
  { id: 'tauK', label: '$\\tau^k$ — налог на капитал', type: 'number', min: 0, max: 0.95, step: 0.01, show: (s) => s.gov && s.distort },
  { id: 'tauN', label: '$\\tau^n$ — налог на труд', type: 'number', min: 0, max: 0.95, step: 0.01, show: (s) => s.gov && s.distort },
  { id: 'gamma', label: '$\\gamma$ — реакция налогов на долг', type: 'number', min: 0, max: 1, step: 0.005, show: (s) => s.gov && !s.lump },
  { id: 'rhoG', label: '$\\rho_g$ — персистентность госрасходов', type: 'number', slider: true, min: 0, max: 0.999, step: 0.001, show: (s) => s.gov },
  { id: 'rhoK', label: '$\\rho_k$ — персистентность налога на капитал', type: 'number', slider: true, min: 0, max: 0.999, step: 0.001,
    show: (s) => s.gov && s.distort },
  { id: 'rhoN', label: '$\\rho_n$ — персистентность налога на труд', type: 'number', slider: true, min: 0, max: 0.999, step: 0.001,
    show: (s) => s.gov && s.distort },
  { id: 'n', label: '$n$ — темп роста $L_t$', type: 'number', min: -0.05, max: 0.2, step: 0.0005, show: (s) => trends(s).hasN },
  { id: 'g', label: '$g$ — темп роста $E_t$', type: 'number', min: -0.05, max: 0.2, step: 0.0005, show: (s) => trends(s).hasG },
  { id: 'k0', label: (s) => (trends(s).hasG ? '$\\tilde k_0$ — начальная капиталовооружённость'
    : trends(s).hasN ? '$k_0$ — начальная капиталовооружённость' : '$K_0$ — начальный капитал'),
    type: 'number', min: 0.01, max: 1000, step: 0.5 },

  { section: 'Шок' },
  { id: 'shockTarget', label: 'На что шок', type: 'select', rich: true, options: shockTargetsFor,
    groupLabel: (v) => ({ param: 'параметры', gov: 'государство', cb: 'центральный банк' }[SHOCK_TARGETS[v]?.kind] ?? 'state-переменные') },
  { id: 'shockSize', label: (s) => (SHOCK_TARGETS[s.shockTarget]?.unit === '%' ? 'Величина, $\\Delta_{\\%}$' : 'Величина, $\\Delta$'),
    type: 'number', step: (s) => SHOCK_TARGETS[s.shockTarget]?.step ?? 0.5 },
  { id: 'tHat', label: 'Момент шока $\\hat t$', type: 'number', min: 0, max: 100, step: 1 },
  { id: 'shockPersistence', label: 'Длительность', type: 'segmented',
    options: [{ v: 'permanent', l: 'Перманентный' }, { v: 'temporary', l: 'Временный' }], show: hasPersist },
  { id: 'tempMode', label: 'Временный шок', type: 'segmented',
    options: [{ v: 'ar', l: 'Персистентность' }, { v: 'fixed', l: 'Число периодов' }],
    show: (s) => isPar(s) && s.shockPersistence === 'temporary' },
  { id: 'rhoS', label: 'Персистентность $\\rho_s$', type: 'number', slider: true, min: 0, max: 0.99, step: 0.01,
    show: (s) => isPar(s) && s.shockPersistence === 'temporary' && s.tempMode !== 'fixed',
    hint: 'Отклонение затухает как $\\rho_s^{\\,t-\\hat t}$' },
  { id: 'shockDur', label: 'Число периодов $N$', type: 'number', min: 1, max: 200, step: 1,
    show: (s) => isPar(s) && s.shockPersistence === 'temporary' && s.tempMode === 'fixed',
    hint: 'Шок действует в $t=\\hat t,\\dots,\\hat t+N-1$, затем сразу исчезает' },

  { section: 'Отображение' },
  { id: 'horizon', label: 'Горизонт графиков (кварталы)', type: 'number', min: 10, max: 200, step: 5 },
];

export function normalize(s, changed) {
  for (const k of ['trendG', 'trendN', 'gov', 'lump', 'distort', 'cb']) s[k] = s[k] === true || s[k] === 'true';
  // правительство и центральный банк пока взаимоисключающие
  if (s.gov && s.cb) { if (changed === 'gov') s.cb = false; else s.gov = false; }
  if (!['taylor', 'money'].includes(s.rule)) s.rule = 'taylor';
  // с центральным банком — деньги в полезности и никаких трендов; без него — прежние функции полезности
  if (s.cb) { s.utility = 'money'; s.trendG = s.trendN = false; s.variant = 'base'; }
  else if (!['log', 'leis'].includes(s.utility)) s.utility = 'log';
  // у логарифма досуга θ — другой параметр (вес досуга): при θ = 1 часы в стационаре почти как при θ = 4, χ = 1
  if (changed === 'utility') s.theta = isLeis(s) ? 1 : defaults.theta;
  if (!['base', 'n', 'tp', 'both'].includes(s.variant)) s.variant = 'base';
  // тренды — две галочки; внутри модели — вариант base / n / tp / both
  if (changed === 'trendG' || changed === 'trendN') s.variant = s.trendG && s.trendN ? 'both' : s.trendG ? 'tp' : s.trendN ? 'n' : 'base';
  else ({ hasG: s.trendG, hasN: s.trendN } = trends(s));
  // хотя бы один источник доходов правительства
  if (!s.lump && !s.distort) { if (changed === 'distort') s.lump = true; else s.distort = true; }
  if (!['level', 'share'].includes(s.gProc)) s.gProc = 'level';
  if (s.gov || s.cb) s.method = 'linear';
  if (noPlanner(s)) s.version = 'decentralized';
  if (!shockTargetsFor(s).some((o) => o.v === s.shockTarget)) { s.shockTarget = 'tfp'; changed = 'shockTarget'; }
  if (changed === 'shockTarget') s.shockSize = SHOCK_TARGETS[s.shockTarget].def;
  if (s.shockTarget === 'v') s.shockPersistence = 'temporary';
  if (s.shockTarget === 'piT') s.shockPersistence = 'permanent';
  s.tHat = Math.max(0, Math.round(+s.tHat || 0));
  s.horizon = Math.max(10, Math.round(+s.horizon || 40));
  s.shockDur = Math.max(1, Math.round(+s.shockDur || 1));
  s.time = 'discrete';
  return s;
}

// ───────────────────────────── Параметры во времени ─────────────────────────────

// с государством: gm — множитель госрасходов (G* или ω), tk, tn — целевые ставки налогов;
// с центральным банком: pis — стационарная инфляция (μ* при денежном правиле, цель π* при правиле Тейлора)
const baseParams = (s) => {
  const { hasN, hasG } = trends(s);
  const p = { beta: s.beta, theta: s.theta, chi: s.chi, delta: s.delta, n: hasN ? s.n : 0, g: hasG ? s.g : 0 };
  if (s.cb) return { ...p, pis: s.rule === 'money' ? s.muS : s.piS };
  return s.gov ? { ...p, gm: 1, tk: s.distort ? s.tauK : 0, tn: s.distort ? s.tauN : 0 } : p;
};
// профиль шока параметра через q периодов после t̂ (q ≥ 0)
function prof(s, q) {
  if (!isPar(s) || q < 0) return 0;
  if (s.shockPersistence === 'permanent') return 1;
  if (s.tempMode === 'fixed') return q < s.shockDur ? 1 : 0;
  return Math.pow(s.rhoS, q);
}
const parAt = (s, q) => {
  const p = baseParams(s), tg = s.shockTarget;
  if (isPar(s)) p[tg] += s.shockSize * prof(s, q);
  // перманентный шок государства — сдвиг цели процесса с t̂
  else if (isGov(s) && s.shockPersistence === 'permanent' && q >= 0) {
    if (tg === 'G') p.gm *= 1 + s.shockSize / 100; else p[tg === 'tauK' ? 'tk' : 'tn'] += s.shockSize;
  }
  // перманентный сдвиг μ* или цели π* с t̂
  else if ((tg === 'mu' || tg === 'piT') && s.shockPersistence === 'permanent' && q >= 0) p.pis += s.shockSize;
  return p;
};

// ───────────────────────────── Стационар ─────────────────────────────

// Стационар при параметрах par (на ТСР — в единицах на эффективного работника или на душу)
export function steady(s, par = baseParams(s)) {
  if (s.gov) return govSteady(s, par, baseParams(s));
  if (s.cb) return cbSteady(s, par);
  const a = s.alpha;
  const G = (1 + par.n) * (1 + par.g);   // темп роста агрегатов на ТСР
  const dep = G - 1 + par.delta;                              // i* = dep·k*
  const r = G / par.beta - 1;
  const kap = Math.pow(a / (r + par.delta), 1 / (1 - a));   // k*/N*
  const w = (1 - a) * Math.pow(kap, a);
  const cN = Math.pow(kap, a) - dep * kap;                   // c*/N*
  const N = isLeis(s) ? w / (w + par.theta * cN) : Math.pow(w / (par.theta * cN), 1 / (1 + par.chi));
  const k = kap * N, y = Math.pow(kap, a) * N, c = cN * N, i = dep * k;
  return { A: 1, G, dep, r, kap, w, cN, N, k, y, c, i, KY: k / y };
}

function checkParams(s, p, e, tag = '') {
  if (!(p.n > -1 && p.g > -1)) e.push(`Темпы роста $n$ и $g$ должны быть больше $-1$${tag}.`);
  if (s.gov && !(p.tk >= 0 && p.tk < 1 && p.tn >= 0 && p.tn < 1)) e.push(`Ставки налогов $\\tau^k$ и $\\tau^n$ должны лежать в $[0,1)$${tag}.`);
  if (s.gov && !(p.gm > 0)) e.push(`Госрасходы должны оставаться положительными${tag}.`);
  if (!(p.beta > 0 && p.beta < 1)) e.push(`$\\beta$ должен лежать в $(0,1)$${tag}.`);
  // спрос на деньги определён только при положительной номинальной ставке: i* = (1+π*)/β − 1 > 0
  if (s.cb && p.beta > 0 && !((1 + p.pis) / p.beta - 1 > 1e-6)) e.push(`Номинальная ставка в стационаре должна быть положительной${tag}: нужно $${s.rule === 'money' ? '\\mu^*' : '\\pi^*'}>\\beta-1$.`);
  if (!(p.delta >= 0 && p.delta <= 1)) e.push(`$\\delta$ должна лежать в $[0,1]$${tag}.`);
  if (isLeis(s) ? !(p.theta > 0) : !(p.theta > 0) || !(p.chi > 0)) e.push(`${isLeis(s) ? '$\\theta$ должен быть положительным' : '$\\theta$ и $\\chi$ должны быть положительными'}${tag}.`);
}
function checkSteady(s, p, e, tag = '') {
  const ss = steady(s, p);
  if (!(ss.r + p.delta > 0)) e.push(`Нужно $r^*+\\delta>0$${tag}.`);
  else if (!(ss.cN > 0)) e.push(`Стационара нет${tag}: выпуска не хватает на восстановительные инвестиции.`);
  else if (s.gov && !(ss.gS > 0 && ss.c > 0 && ss.N > 0)) e.push(ss.gS > 0 ? `Стационара нет${tag}: госрасходы не оставляют места для потребления.`
    : `Стационара нет${tag}: при таких ставках налогов и долге госрасходы получаются неположительными ($\\omega^*=${fmtTex(ss.omega, 4)}$).`);
  else if (s.cb && !(ss.ex > 0)) e.push(`Стационара нет${tag}: нужно $\\chi+\\sigma-b(1-\\sigma)>0$.`);
  else if (!(ss.N < 1)) e.push(`В стационаре${tag} часы упираются в потолок: $N^*=${fmtTex(ss.N, 3)}\\ge 1$. Увеличьте $\\theta$.`);
}

function validate(s) {
  const e = [];
  if (!(s.alpha > 0 && s.alpha < 1)) e.push('$\\alpha$ должна лежать в $(0,1)$.');
  checkParams(s, baseParams(s), e);
  if (!(s.rho >= 0 && s.rho < 1)) e.push('Персистентность $\\rho$ должна лежать в $[0,1)$.');
  if (!(s.k0 > 0)) e.push('Начальный капитал должен быть положительным.');
  if (['k', 'E', 'L'].includes(s.shockTarget) && !(s.shockSize > -100)) e.push(`${{ k: 'Капитал', E: 'Уровень технологии', L: 'Население' }[s.shockTarget]} не может упасть больше чем на 100%.`);
  if (s.gov) {
    const in01 = (x) => x >= 0 && x < 1;
    if (!in01(s.rhoG) || (s.distort && !(in01(s.rhoK) && in01(s.rhoN)))) e.push('Персистентности $\\rho_g$, $\\rho_k$, $\\rho_n$ должны лежать в $[0,1)$.');
    if (s.lump && s.gProc === 'level' && !(s.Gss > 0)) e.push('Госрасходы $G^*$ должны быть положительными.');
    if (s.lump && s.gProc === 'share' && !(s.omega > 0 && s.omega < 1)) e.push('Доля госрасходов $\\omega$ должна лежать в $(0,1)$.');
    if (!s.lump) {
      // долг стабилен, если с каждой единицы лишнего долга налоги дают больше, чем проценты по нему: γ > G(1/β − 1)
      const Gv = (1 + baseParams(s).n) * (1 + baseParams(s).g), lim = Gv * (1 / s.beta - 1);
      if (!Number.isFinite(s.DY)) e.push('Задайте долг к ВВП $D^*/Y^*$.');
      if (!(s.gamma > lim)) e.push(`Фискальное правило не останавливает рост долга: нужно $\\gamma>${Gv === 1 ? '' : `${fmtTex(Gv, 4)}`}(1/\\beta-1)=${fmtTex(lim, 4)}$.`);
    }
  }
  if (s.cb) {
    const in01 = (x) => x >= 0 && x < 1;
    if (!(s.sigma > 0)) e.push('$\\sigma$ должна быть положительной.');
    if (!(s.b > 0)) e.push('Вес реальных остатков $b$ должен быть положительным.');
    if (!in01(s.rhoMu) || !in01(s.rhoV)) e.push('Персистентности $\\rho_\\mu$ и $\\rho_v$ должны лежать в $[0,1)$.');
    // принцип Тейлора: Δπ_{t+1} = βφ_πΔπ_t + …, единственное ограниченное решение — при βφ_π > 1
    if (s.rule === 'taylor' && !(s.beta * s.phiPi > 1)) e.push(`Нарушен принцип Тейлора: нужно $\\phi_\\pi>1/\\beta=${fmtTex(1 / s.beta, 4)}$, иначе равновесий бесконечно много.`);
    if (s.shockTarget === 'mu' && s.shockPersistence === 'temporary' && !(s.shockSize > -1)) e.push('Темп роста денег не может упасть ниже $-100\\%$.');
  }
  if (isPar(s) || isGov(s) || isCB(s)) checkParams(s, parAt(s, 0), e, ' (в том числе после шока)');
  if (e.length) return e;
  checkSteady(s, baseParams(s), e);
  if (!e.length && isPerm(s)) checkSteady(s, parAt(s, 0), e, ' после шока');
  return e;
}

// ───────────────────────────── Лог-линейное решение ─────────────────────────────

// Коэффициент при N̂ в лог-линейном «труд — досуг»: χ или, при логарифме досуга, N*/(1 − N*)
const chiE = (s, ss, par = baseParams(s)) => (isLeis(s) ? ss.N / (1 - ss.N) : par.chi);

// Сведение лог-линейной системы: N̂ = (Â + αk̂ − ĉ)/(χ + α), остальные — функции (k̂, Â, ĉ).
// Функции политики ищем методом неопределённых коэффициентов: ĉ = η_CK k̂ + η_CA Â.
export function policy(s, ss = steady(s), par = baseParams(s)) {
  const a = s.alpha, chi = chiE(s, ss, par), G = ss.G, d = par.delta;
  const nk = a / (chi + a), nA = 1 / (chi + a), nc = -1 / (chi + a);
  const yk = a + (1 - a) * nk, yA = 1 + (1 - a) * nA, yc = (1 - a) * nc;
  const ik = (ss.y * yk) / ss.i, iA = (ss.y * yA) / ss.i, ic = (ss.y * yc - ss.c) / ss.i;
  const mk = (ss.dep * ik + 1 - d) / G, mA = (ss.dep * iA) / G, mc = (ss.dep * ic) / G;
  const hk = yk - 1, hA = yA, hc = yc;              // ŷ − k̂
  const phi = (par.beta / G) * (ss.r + d);           // ĉ_{t+1} − ĉ_t = φ(ŷ_{t+1} − k̂_{t+1})
  const A2 = (1 - phi * hc) * mc, A1 = (1 - phi * hc) * mk - phi * hk * mc - 1, A0 = -phi * hk * mk;
  const disc = A1 * A1 - 4 * A2 * A0;
  if (!(disc >= 0)) return null;
  const roots = [(-A1 + Math.sqrt(disc)) / (2 * A2), (-A1 - Math.sqrt(disc)) / (2 * A2)];
  const cK = roots.find((x) => Math.abs(mk + mc * x) < 1);
  if (cK == null) return null;
  const q = cK * (1 - phi * hc) - phi * hk, rho = s.rho;
  const cA = (phi * hA * rho - q * mA) / (q * mc + rho * (1 - phi * hc) - 1);
  return { cK, cA, KK: mk + mc * cK, KA: mA + mc * cA, NK: nk + nc * cK, NA: nA + nc * cA };
}

function mkPath(T) {
  const f = () => new Float64Array(T + 1);
  return { k: f(), c: f(), N: f(), y: f(), i: f(), w: f(), r: f(), A: f() };
}

// отклонения параметров для лог-линейной системы: β̂ = ln β_t − ln β, θ̂ = ln θ_t − ln θ, Δχ, Δδ
// ĝ = ln G_t − ln G — отклонение темпа роста агрегатов ((1+n_t)(1+g_t))
const devOf = (b, p) => ({ bh: Math.log(p.beta / b.beta), th: Math.log(p.theta / b.theta), dchi: p.chi - b.chi, dd: p.delta - b.delta,
  gh: Math.log(((1 + p.n) * (1 + p.g)) / ((1 + b.n) * (1 + b.g))), dpis: (p.pis ?? 0) - (b.pis ?? 0) });

// Лог-линейная система с отклонениями параметров: один шаг по времени
function linStep(s, ss, kh, ah, ch, dv) {
  const a = s.alpha, chi = chiE(s, ss), lnN = Math.log(ss.N);
  const nh = (ah + a * kh - ch - dv.th - dv.dchi * lnN) / (chi + a);
  const yh = ah + a * kh + (1 - a) * nh;
  const ih = (ss.y * yh - ss.c * ch) / ss.i;
  const dr = (ss.r + s.delta) * (yh - kh) - dv.dd;
  const kh1 = (ss.dep * ih + (1 - s.delta) * kh - dv.dd) / ss.G - dv.gh;
  return { nh, yh, ih, dr, kh1 };
}

// Стационар лог-линейной системы при постоянных отклонениях параметров (k̂*, ĉ*)
function linSteady(s, ss, dv) {
  const a = s.alpha, chi = chiE(s, ss), lnN = Math.log(ss.N);
  const z = ((ss.G * (dv.gh - dv.bh)) / s.beta + dv.dd) / (ss.r + s.delta);       // ŷ − k̂
  const dDep = dv.dd + ss.G * dv.gh;                                              // отклонение dep = G − 1 + δ
  const kh = (-(chi + a) * z / (1 - a) - (ss.y * z - (ss.i * dDep) / ss.dep) / ss.c - dv.th - dv.dchi * lnN) / (chi + 1);
  const ch = (ss.y * (kh + z) - ss.i * (kh + dDep / ss.dep)) / ss.c;
  return { kh, ch };
}

function fillLin(s, ss, out, t, kh, ah, ch, st) {
  out.k[t] = ss.k * Math.exp(kh); out.c[t] = ss.c * Math.exp(ch); out.N[t] = ss.N * Math.exp(st.nh);
  out.y[t] = ss.y * Math.exp(st.yh); out.i[t] = ss.i * Math.exp(st.ih); out.w[t] = ss.w * Math.exp(st.yh - st.nh);
  out.r[t] = ss.r + st.dr; out.A[t] = Math.exp(ah);
}

// путь из (k̂_0, Â_0) по функциям политики (без шоков параметров); уровни на t = 0..T
function linPath(s, ss, pol, T, kh0, ah0) {
  const out = mkPath(T), z = { bh: 0, th: 0, dchi: 0, dd: 0, gh: 0 };
  let kh = kh0;
  for (let t = 0; t <= T; t++) {
    const ah = ah0 * Math.pow(s.rho, t), ch = pol.cK * kh + pol.cA * ah;
    const st = linStep(s, ss, kh, ah, ch, z);
    fillLin(s, ss, out, t, kh, ah, ch, st);
    kh = st.kh1;
  }
  return out;
}

// Лог-линейная система при известном пути параметров. Неизвестные — k̂_1..k̂_T; по (k̂_t, k̂_{t+1}) ĉ_t находится
// из накопления, ресурсов и «труд — досуг» (система линейна, якобиан трёхдиагональный); невязки — уравнения Эйлера.
// Хвост k̂_{T+1} — по функции политики около стационара лог-линейной системы при параметрах периода T.
function linPF(s, ss, pol, T, kh0, ah0, pars) {
  const a = s.alpha, chi = chiE(s, ss), lnN = Math.log(ss.N), b = baseParams(s), dv = pars.map((p) => devOf(b, p));
  const ah = Float64Array.from({ length: T + 1 }, (_, t) => ah0 * Math.pow(s.rho, t));
  const fin = linSteady(s, ss, dv[T]);
  const K = new Float64Array(T + 2), Cc = new Float64Array(T + 1), DR = new Float64Array(T + 1);
  const cOf = (t) => {
    const e = dv[t].th + dv[t].dchi * lnN;
    const B = ah[t] + a * K[t] + ((1 - a) * (ah[t] + a * K[t] - e)) / (chi + a);
    const Q = ss.G * (K[t + 1] + dv[t].gh) - (1 - s.delta) * K[t] + dv[t].dd;
    return (ss.y * B - ss.k * Q) / ((ss.y * (1 - a)) / (chi + a) + ss.c);
  };
  const run = (x) => {
    K[0] = kh0;
    for (let t = 0; t < T; t++) K[t + 1] = x[t];
    K[T + 1] = fin.kh + pol.KK * (K[T] - fin.kh) + pol.KA * ah[T];
    for (let t = 0; t <= T; t++) { Cc[t] = cOf(t); DR[t] = linStep(s, ss, K[t], ah[t], Cc[t], dv[t]).dr; }
  };
  const residual = (x) => {
    run(x);
    const R = new Float64Array(T);
    for (let t = 0; t < T; t++) R[t] = Cc[t + 1] - Cc[t] - (s.beta / ss.G) * DR[t + 1] - dv[t].bh + dv[t].gh;
    return R;
  };
  const guess = linPath(s, ss, pol, T, kh0, ah0);
  const sol = newtonTridiagonal(residual, Float64Array.from({ length: T }, (_, t) => Math.log(guess.k[t + 1] / ss.k)), { tol: 1e-13, maxIter: 5 });
  if (!(sol.err < 1e-10)) return null;
  run(sol.x);
  const out = mkPath(T);
  for (let t = 0; t <= T; t++) fillLin(s, ss, out, t, K[t], ah[t], Cc[t], linStep(s, ss, K[t], ah[t], Cc[t], dv[t]));
  return out;
}

// ───────────────────────────── Нелинейное решение ─────────────────────────────

// Неизвестные — x_t = ln k_{t+1} (t = 0..T−1), невязки — уравнения Эйлера: невязка t зависит от k_t, k_{t+1}, k_{t+2},
// поэтому якобиан трёхдиагональный и хорошо обусловлен на длинном горизонте. По (k_t, k_{t+1}) потребление и часы —
// из ресурсов и «труд — досуг» (θN^{χ}c или θc/(1−N) равно (1−α)A k^α N^{−α}), c = A k^α N^{1−α} + (1−δ)k − G k_{t+1}.
// Хвост: k_{T+1} — по лог-линейной функции политики около стационара при параметрах периода T.
// В уравнении Эйлера между t и t+1 — β_t и δ_{t+1}.
function nlPath(s, T, k0, a0, pars, guess) {
  const a = s.alpha, ssT = steady(s, pars[T]), polT = policy(s, ssT, pars[T]), leis = isLeis(s);
  const Gt = (t) => (1 + pars[t].n) * (1 + pars[t].g);   // рост агрегатов от t к t+1
  if (!polT) return null;
  const lnA = Float64Array.from({ length: T + 1 }, (_, t) => a0 * Math.pow(s.rho, t));
  const P = mkPath(T);
  // часы и потребление периода t по k_t и k_{t+1}
  const period = (t, k, k1) => {
    const p = pars[t], Aka = Math.exp(lnA[t]) * Math.pow(k, a), rest = (1 - p.delta) * k - Gt(t) * k1;
    // θN^χ c = (1−α)A k^α N^{−α} или, при логарифме досуга, θc/(1−N) = (1−α)A k^α N^{−α}
    const dis = leis ? (u) => -a * u + Math.log(-Math.expm1(u)) : (u) => -(p.chi + a) * u;
    const g = (u) => { const N = Math.exp(u), c = Aka * Math.pow(N, 1 - a) + rest; return c > 0 ? Math.log((1 - a) * Aka) - Math.log(p.theta) + dis(u) - Math.log(c) : Infinity; };
    let lo = rest >= 0 ? -40 : Math.log(Math.pow(-rest / Aka, 1 / (1 - a))) + 1e-12, hi = leis ? -1e-13 : 6;
    if (!(lo < hi) || !(g(hi) < 0)) return null;
    for (let it = 0; it < 200 && hi - lo > 1e-14; it++) { const m = 0.5 * (lo + hi); if (g(m) > 0) lo = m; else hi = m; }
    const N = Math.exp(0.5 * (lo + hi)), y = Aka * Math.pow(N, 1 - a);
    return { N, y, c: y + rest };
  };
  const run = (x) => {
    P.k[0] = k0;
    for (let t = 0; t < T; t++) P.k[t + 1] = Math.exp(x[t]);
    const kT1 = ssT.k * Math.exp(polT.KK * Math.log(P.k[T] / ssT.k) + polT.KA * lnA[T]);
    for (let t = 0; t <= T; t++) {
      const q = period(t, P.k[t], t < T ? P.k[t + 1] : kT1);
      if (!q) return false;
      P.N[t] = q.N; P.y[t] = q.y; P.c[t] = q.c;
    }
    return true;
  };
  const residual = (x) => {
    if (!run(x)) return null;
    const R = new Float64Array(T);
    for (let t = 0; t < T; t++) {
      const gross = 1 + (a * P.y[t + 1]) / P.k[t + 1] - pars[t + 1].delta;
      R[t] = Math.log((Gt(t) * P.c[t + 1]) / P.c[t]) - Math.log(pars[t].beta * gross);
      if (!Number.isFinite(R[t])) return null;
    }
    return R;
  };
  const sol = newtonTridiagonal(residual, Float64Array.from({ length: T }, (_, t) => Math.log(guess.k[t + 1])), { tol: 1e-12, maxIter: 60 });
  if (!sol.ok || sol.err > 1e-9) return null;
  run(sol.x);
  for (let t = 0; t <= T; t++) {
    P.A[t] = Math.exp(lnA[t]); P.i[t] = P.y[t] - P.c[t];
    P.w[t] = ((1 - a) * P.y[t]) / P.N[t]; P.r[t] = (a * P.y[t]) / P.k[t] - pars[t].delta;
  }
  return P;
}

// ───────────────────────────── Государство: лог-линейный путь ─────────────────────────────

// Путь в уровнях (как mkPath, плюс gS, R, tk, tn, d) из k̂_0, d̂_0 при пути параметров pars и импульсах imp в t̂.
// Горизонт стековой системы длиннее на 600 периодов: долг при фискальном правиле сходится медленно.
const GOV_TAIL = 600;
function govPath(s, ss, T, init, pars, imp) {
  const b = baseParams(s), Tg = T + GOV_TAIL;
  const ex = (q) => {
    const p = pars ? pars[Math.min(q, pars.length - 1)] : b, dv = devOf(b, p);
    return { A: init.a * Math.pow(s.rho, q), th: dv.th, dchi: dv.dchi, dd: dv.dd, bh: dv.bh, gh: dv.gh,
      gs: Math.log(p.gm / b.gm), tks: p.tk - b.tk, tns: p.tn - b.tn,
      eg: q === 0 ? imp.g : 0, ek: q === 0 ? imp.k : 0, en: q === 0 ? imp.n : 0 };
  };
  const X = govLinPath(s, ss, b, Tg, { k: init.k, d: init.d, g: 0, tk: 0, tn: 0 }, ex);
  if (!X) return null;
  const P = mkPath(Tg), f = () => new Float64Array(Tg + 1);
  Object.assign(P, { gS: f(), R: f(), tk: f(), tn: f(), d: f() });
  for (let q = 0; q <= Tg; q++) {
    const st = { nh: X.N[q], yh: X.y[q], ih: X.i[q], dr: X.r[q] };
    fillLin(s, ss, P, q, X.kq[q], ex(q).A, X.c[q], st);
    P.w[q] = ss.w * Math.exp(X.w[q]);
    P.gS[q] = ss.gS * Math.exp(X.g[q]); P.R[q] = ss.R + X.R[q];
    P.tk[q] = ss.tk + X.tk[q]; P.tn[q] = ss.tn + X.tn[q]; P.d[q] = s.lump ? 0 : ss.DY + X.dq[q];
  }
  P.hat = X;
  return P;
}

// ───────────────────────────── Центральный банк: лог-линейный путь ─────────────────────────────

// Путь в уровнях (как mkPath, плюс pi, iN, mu, m, P̂, M̂, v) из k̂_0 при пути параметров pars, импульсах ε_μ (в t̂) и v_{t̂}.
// Горизонт стековой системы длиннее на 300 периодов: номинальный блок смотрит вперёд.
const CB_TAIL = 300;
function cbPath(s, ss, T, init, pars, imp) {
  const b = baseParams(s), Tg = T + CB_TAIL, money = s.rule === 'money';
  const at = (q) => (pars ? pars[Math.min(q, pars.length - 1)] : b);
  const ex = (q) => {
    const dv = devOf(b, at(q));
    return { A: init.a * Math.pow(s.rho, q), th: dv.th, dchi: dv.dchi, dd: dv.dd, bh: dv.bh,
      dmu: money ? dv.dpis : 0, dmuPrev: money && q > 0 ? devOf(b, at(q - 1)).dpis : 0, dpi: money ? 0 : dv.dpis,
      emu: q === 0 ? imp.mu : 0, v: imp.v * Math.pow(s.rhoV, q) };
  };
  const X = cbLinPath(s, ss, b, Tg, { k: init.k }, ex, !money && init.tgt);
  if (!X) return null;
  const P = mkPath(Tg), f = () => new Float64Array(Tg + 1);
  Object.assign(P, { pi: f(), iN: f(), mu: f(), m: f(), Ph: f(), Mh: f(), v: f() });
  for (let q = 0; q <= Tg; q++) {
    fillLin(s, ss, P, q, X.kq[q], ex(q).A, X.c[q], { nh: X.N[q], yh: X.y[q], ih: X.inv[q], dr: X.r[q] });
    P.w[q] = ss.w * Math.exp(X.w[q]);
    P.pi[q] = ss.pi + X.pi[q]; P.iN[q] = ss.iN + X.i[q]; P.mu[q] = ss.mu + X.mu[q]; P.m[q] = ss.m * Math.exp(X.m[q]);
    P.Ph[q] = X.P[q]; P.Mh[q] = X.M[q]; P.v[q] = ex(q).v;
  }
  P.hat = X;
  return P;
}

// Путь из состояния (k_0, ln A_0) при пути параметров pars (null — параметры постоянны) выбранным методом.
// Для нелинейного при неудаче — продолжение по величине отклонения.
const memo = new Map();
function pathFrom(s, k0, a0, T, pars = null, gx = { d0: 0, imp: null }) {
  const key = JSON.stringify([s.variant, s.method, s.utility, s.alpha, s.beta, s.delta, s.theta, s.chi, s.rho, s.n, s.g, k0, a0, T,
    pars && [s.shockTarget, s.shockSize, s.shockPersistence, s.tempMode, s.rhoS, s.shockDur],
    s.gov && [s.gProc, s.lump, s.distort, s.Gss, s.omega, s.tauK, s.tauN, s.DY, s.gamma, s.rhoG, s.rhoK, s.rhoN, gx],
    s.cb && [s.rule, s.sigma, s.b, s.muS, s.piS, s.phiPi, s.phiY, s.rhoMu, s.rhoV, gx]]);
  if (memo.has(key)) return memo.get(key);
  if (s.cb) {
    const ss = steady(s), cx = gx.cb || { mu: 0, v: 0, tgt: false };
    const P = cbPath(s, ss, T, { k: Math.log(k0 / ss.k), a: a0, tgt: cx.tgt }, pars, cx);
    if (memo.size > 40) memo.clear();
    memo.set(key, P);
    return P;
  }
  if (s.gov) {
    const ss = steady(s);
    const P = govPath(s, ss, T, { k: Math.log(k0 / ss.k), d: gx.d0, a: a0 }, pars, gx.imp || { g: 0, k: 0, n: 0 });
    if (memo.size > 40) memo.clear();
    memo.set(key, P);
    return P;
  }
  const b = baseParams(s), ss = steady(s), pol = policy(s, ss);
  let P = null;
  if (pol) {
    const kh0 = Math.log(k0 / ss.k);
    const lin = pars ? linPF(s, ss, pol, T, kh0, a0, pars) : linPath(s, ss, pol, T, kh0, a0);
    if (s.method === 'linear') P = lin;
    else if (lin) {
      const pp = pars || Array.from({ length: T + 1 }, () => b);
      // начальное приближение: при перманентном шоке параметра — лог-линейный путь около нового стационара
      const pT = pp[T], ssT = steady(s, pT), polT = pars ? policy(s, ssT, pT) : null;
      const sT = { ...s, ...pT };
      const guess = pars && polT && s.shockPersistence === 'permanent' ? linPath(sT, ssT, polT, T, Math.log(k0 / ssT.k), a0) : lin;
      P = nlPath(s, T, k0, a0, pp, guess);
      if (!P) {
        // продолжение: доля f от отклонения состояния, шока технологии и шока параметра
        let guess = linPath(s, ss, pol, T, 0, 0);
        for (const f of [0.2, 0.4, 0.6, 0.8, 1]) {
          const pf = pp.map((p) => Object.fromEntries(Object.keys(b).map((q) => [q, b[q] + f * (p[q] - b[q])])));
          P = nlPath(s, T, ss.k * Math.exp(f * kh0), f * a0, pf, guess);
          if (!P) break;
          guess = P;
        }
      }
    }
  }
  if (memo.size > 40) memo.clear();
  memo.set(key, P);
  return P;
}

// ───────────────────────────── Решатель ─────────────────────────────

const VARS = ['c', 'k', 'y', 'i', 'w'];

export function solve(s) {
  const errors = validate(s);
  if (errors.length) return { ok: false, errors };
  const ss = steady(s), pol = s.gov || s.cb ? null : policy(s, ss);
  if (!s.gov && !s.cb && !pol) return { ok: false, errors: ['Не удалось найти седловую траекторию лог-линейной системы.'] };
  const { hasN, hasG } = trends(s), H = s.horizon, tH = s.tHat, par = isPar(s), tg = s.shockTarget, gv = isGov(s);
  const permGov = gv && s.shockPersistence === 'permanent';
  const T = Math.max(H - tH, 0) + 150;
  // шок состояния: K′ = (1+φ)K сдвигает k̃ на (1+φ), E′ = (1+φ)E и L′ = (1+φ)L — на 1/(1+φ); E и L дальше растут от нового уровня
  const phi = s.shockSize / 100, fl = tg === 'E' || tg === 'L' ? 1 + phi : 1;
  const k0 = tg === 'k' ? ss.k * (1 + phi) : ss.k / fl;
  const a0 = tg === 'tfp' ? s.shockSize / 100 : 0;
  const permCB = isCB(s) && s.shockPersistence === 'permanent';
  const pars = par || permGov || permCB ? Array.from({ length: T + 1 }, (_, q) => parAt(s, q)) : null;
  // с государством: шоки E и L меняют долг на эффективного работника, временные шоки G и налогов — импульсы ε в t̂
  const gx = !s.gov ? undefined : {
    d0: !s.lump && (tg === 'E' || tg === 'L') ? ss.DY * (1 / fl - 1) : 0,
    imp: { g: gv && !permGov && tg === 'G' ? s.shockSize / 100 : 0, k: gv && !permGov && tg === 'tauK' ? s.shockSize : 0,
      n: gv && !permGov && tg === 'tauN' ? s.shockSize : 0 } };
  // с центральным банком: временный денежный шок — импульс ε_μ, шок правила — v в t̂; при перманентном шоке правило
  // Тейлора отсчитывает отклонения от нового стационара
  const cx = s.cb ? { cb: { mu: tg === 'mu' && !permCB ? s.shockSize : 0, v: tg === 'v' ? s.shockSize : 0, tgt: isPerm(s) } } : gx;
  const P = pathFrom(s, k0, a0, T, pars, cx);
  if (!P) return { ok: false, errors: [s.gov ? 'Лог-линейная система с государством не решилась.' : s.cb ? 'Лог-линейная система с центральным банком не решилась.' : 'Нелинейная система не решилась: шок слишком велик. Попробуйте лог-линейный solver или шок меньше.'] };

  const gE = hasG ? 1 + s.g : 1, gL = hasN ? 1 + s.n : 1;
  const t = [], irf = {}, levels = {}, baseLevels = {}, eff = {}, baseEff = {}, agg = {}, baseAgg = {};
  const vars = s.gov ? [...VARS, 'gS'] : VARS, aggV = s.gov ? ['c', 'k', 'y', 'i', 'gS'] : ['c', 'k', 'y', 'i'];
  const nom = s.cb ? ['pi', 'iN', 'mu', 'v', 'm', 'P', 'M'] : [];
  for (const v of [...vars, 'N', 'r', 'A', 'E', 'L', 'par', ...(s.gov ? ['R', 'tk', 'tn', 'd'] : []), ...nom]) { irf[v] = []; levels[v] = []; baseLevels[v] = []; }
  for (const v of vars) { eff[v] = []; baseEff[v] = []; }
  for (const v of aggV) { agg[v] = []; baseAgg[v] = []; }
  let Nmax = 0, E = 1, L = 1;   // E_j, L_j: до t̂ — прежние тренды; шок темпа роста n или g меняет их приращения с t̂
  for (let j = 0; j <= H; j++) {
    const Eb = Math.pow(gE, j), Lb = Math.pow(gL, j);
    const q = j >= tH ? j - tH : -1;   // до шока экономика в стационаре
    if (j <= tH) { E = Eb; L = Lb; }
    if (j === tH) { if (tg === 'E') E *= fl; if (tg === 'L') L *= fl; }
    else if (j > tH) { const pp = parAt(s, q - 1); E *= 1 + pp.g; L *= 1 + pp.n; }
    const at = (v) => (q < 0 ? (v === 'r' ? ss.r : v === 'A' ? 1 : v === 'd' ? ss.DY : ss[v]) : P[v][q]);
    t.push(j);
    for (const v of vars) {
      const x = at(v);
      eff[v].push(x); baseEff[v].push(ss[v]);
      levels[v].push(x * E); baseLevels[v].push(ss[v] * Eb);
      irf[v].push(100 * Math.log(x / ss[v]));
    }
    for (const v of aggV) { agg[v].push(at(v) * E * L); baseAgg[v].push(ss[v] * Eb * Lb); }
    const N = at('N'); Nmax = Math.max(Nmax, N);
    levels.N.push(N); baseLevels.N.push(ss.N); irf.N.push(100 * Math.log(N / ss.N));
    levels.r.push(100 * at('r')); baseLevels.r.push(100 * ss.r); irf.r.push(100 * (at('r') - ss.r));
    levels.A.push(at('A')); baseLevels.A.push(1); irf.A.push(100 * Math.log(at('A')));
    levels.E.push(E); baseLevels.E.push(Eb); irf.E.push(100 * (E / Eb - 1));
    levels.L.push(L); baseLevels.L.push(Lb); irf.L.push(100 * (L / Lb - 1));
    if (par) { const p = parAt(s, q)[tg], p0 = s[tg]; levels.par.push(p); baseLevels.par.push(p0); irf.par.push(p - p0); }
    if (s.gov) {
      // ставки и налоги — в процентах (отклик в п. п.), долг — в процентах стационарного выпуска
      for (const v of ['R', 'tk', 'tn']) { levels[v].push(100 * at(v)); baseLevels[v].push(100 * ss[v]); irf[v].push(100 * (at(v) - ss[v])); }
      if (!s.lump) { levels.d.push(100 * at('d')); baseLevels.d.push(100 * ss.DY); irf.d.push(100 * (at('d') - ss.DY)); }
    }
    if (s.cb) {
      // инфляция, ставка, темп роста денег и шок правила — в процентах (отклик в п. п.); m̂, P̂, M̂ — в процентах;
      // уровни цен и денег — относительно исходной траектории (рост с темпом π*), P_0 = M_0/m* … — нормировка P = 1 в t = 0
      const nq = (v, base) => (q < 0 ? base : P[v][q]);
      for (const [v, key] of [['pi', 'pi'], ['iN', 'iN'], ['mu', 'mu']]) {
        const x = nq(v, ss[key]); levels[v].push(100 * x); baseLevels[v].push(100 * ss[key]); irf[v].push(100 * (x - ss[key]));
      }
      const vv = nq('v', 0); levels.v.push(100 * vv); baseLevels.v.push(0); irf.v.push(100 * vv);
      const m = nq('m', ss.m); levels.m.push(m); baseLevels.m.push(ss.m); irf.m.push(100 * Math.log(m / ss.m));
      const tr = Math.pow(1 + ss.pi, j), ph = nq('Ph', 0), mh = nq('Mh', 0);
      levels.P.push(tr * Math.exp(ph)); baseLevels.P.push(tr); irf.P.push(100 * ph);
      levels.M.push(ss.m * tr * Math.exp(mh)); baseLevels.M.push(ss.m * tr); irf.M.push(100 * mh);
      if (tg === 'piT') { const p = parAt(s, q).pis; levels.par.push(100 * p); baseLevels.par.push(100 * s.piS); irf.par.push(100 * (p - s.piS)); }
    }
  }
  if (Nmax >= 1) return { ok: false, errors: [`Часы упираются в потолок $N_t\\le 1$ (максимум $${fmtTex(Nmax, 3)}$): шок слишком велик для этой калибровки.`] };
  const permanent = isPerm(s);
  const ssF = permanent ? steady(s, parAt(s, 0)) : ss;
  return {
    ok: true, t, irf, levels, baseLevels, eff, baseEff, agg, baseAgg, logIrf: true,
    ss0: ss, ssF, permanentChange: permanent, pol, ...(s.cb ? { cbFin: P.hat.fin } : {}),
    marks: { tHat: tH, tEnd: par && s.shockPersistence === 'temporary' && s.tempMode === 'fixed' ? tH + s.shockDur : null, t0: null },
  };
}

// ───────────────────────────── Обозначения ─────────────────────────────

// без трендов — агрегаты (C_t), с ростом населения — на душу (c_t), с ТП — на эффективного работника (c̃_t)
function names(s, shocked = false) {
  const { hasN, hasG } = trends(s);
  // в динамике шокированный темп роста — n_t или g_t; в лог-линейной системе множитель постоянный
  const nS = shocked && s.shockTarget === 'n' ? 'n_t' : 'n', gS = shocked && s.shockTarget === 'g' ? 'g_t' : 'g';
  const mode = hasG ? 'eff' : hasN ? 'pc' : 'agg';
  const X = (L, lo) => (mode === 'eff' ? `\\tilde ${lo}` : mode === 'pc' ? lo : L);
  const G = hasN && hasG ? `(1+${nS})(1+${gS})` : hasN ? `(1+${nS})` : hasG ? `(1+${gS})` : '';
  return { hasN, hasG, mode, C: X('C', 'c'), K: X('K', 'k'), Y: X('Y', 'y'), I: X('I', 'i'),
    W: hasG ? '\\tilde w' : 'w', Pi: mode === 'eff' ? '\\tilde\\pi' : mode === 'pc' ? '\\pi' : '\\Pi',
    H: (L, lo) => (mode === 'eff' ? `\\hat{\\tilde ${lo}}` : mode === 'pc' ? `\\hat ${lo}` : `\\hat ${L}`),
    S: (L, lo) => (mode === 'eff' ? `\\tilde ${lo}^*` : mode === 'pc' ? `${lo}^*` : `${L}^*`),
    G, dep: G ? `\\big[${G}-1+\\delta\\big]` : '\\delta ',
    // государство: госрасходы, долг, облигации, паушальный налог (на эффективного работника — с тильдой)
    Gs: mode === 'eff' ? '\\tilde G' : mode === 'pc' ? 'g' : 'G', Ds: mode === 'eff' ? '\\tilde D' : mode === 'pc' ? 'd' : 'D',
    Bs: mode === 'eff' ? '\\tilde B' : mode === 'pc' ? 'b' : 'B', Ts: mode === 'eff' ? '\\tilde T' : 'T',
    GH: mode === 'eff' ? '\\hat{\\tilde G}' : mode === 'pc' ? '\\hat g' : '\\hat G' };
}

// ───────────────────────────── Графики ─────────────────────────────

export function chartSpecs(s) {
  const { hasN, hasG, mode } = names(s), cen = s.version === 'centralized';
  const u = mode === 'agg' ? '% от s.s.' : '% от ТСР', uR = 'п. п.';
  // символ отклика: лог-отклонение со шляпкой (у величин с тильдой — шляпка над тильдой)
  const hat = (L, lo) => (uu) => (uu === 'eff' ? `\\hat{\\tilde ${lo}}_t` : uu === 'agg' || mode === 'agg' ? `\\hat ${L}_t` : `\\hat ${lo}_t`);
  const v = (id, title, L, lo, extra = {}) => ({ id, title, sym: mode === 'agg' ? `${L}_t` : `${lo}_t`, ...(mode !== 'agg' ? { aggSym: `${L}_t` } : {}),
    irfUnit: u, irfLabel: '$\\Delta_{\\ln}\\times100$', irfSym: hat(L, lo), ...extra });
  const specs = [
    ...(hasG ? [{ id: 'E', title: 'Трудосберегающий ТП', sym: 'E_t', irfUnit: '% от тренда', noEff: true, levelOnly: true, noIrf: s.shockTarget !== 'E' && s.shockTarget !== 'g' }] : []),
    ...(hasN ? [{ id: 'L', title: 'Население', sym: 'L_t', irfUnit: '% от тренда', noEff: true, levelOnly: true, noIrf: s.shockTarget !== 'L' && s.shockTarget !== 'n' }] : []),
    { id: 'A', title: 'TFP', sym: 'A_t', irfUnit: '%', irfLabel: '$\\hat A_t\\times100$', irfSym: () => '\\hat A_t', noEff: true },
    v('y', 'Выпуск', 'Y', 'y'),
    v('c', 'Потребление', 'C', 'c'),
    v('i', 'Инвестиции', 'I', 'i'),
    { id: 'N', title: 'Часы', sym: 'N_t', irfUnit: u, irfLabel: '$\\hat N_t\\times100$', irfSym: () => '\\hat N_t', noEff: true },
    v('k', 'Капитал', 'K', 'k', mode !== 'agg' ? { wTitle: 'Капиталовооружённость' } : {}),
    cen ? { ...v('w', 'Предельный продукт труда', 'W', 'w'), sym: 'A_tF^{\\prime}_N', aggSym: undefined, irfSym: () => '\\hat w_t' }
      : { ...v('w', 'Зарплата', 'W', 'w'), sym: 'w_t', aggSym: undefined, irfSym: (uu) => (uu === 'eff' ? '\\hat{\\tilde w}_t' : '\\hat w_t') },
    { id: 'r', title: cen ? 'Отдача от капитала' : 'Ставка процента', sym: cen ? 'A_tF^{\\prime}_K-\\delta' : 'r_t',
      irfUnit: uR, irfLabel: '$\\Delta r_t$', irfSym: () => '\\Delta r_t', lvlUnit: '%', noEff: true },
  ];
  if (s.gov) {
    const tg = s.shockTarget, gL = mode === 'agg' ? 'G' : 'g';
    // госрасходы — сразу после TFP; на эффективного работника — G̃_t
    specs.splice(specs.findIndex((c) => c.id === 'A') + 1, 0, { id: 'gS', title: 'Госрасходы', sym: `${gL}_t`, ...(mode !== 'agg' ? { aggSym: 'G_t' } : {}),
      effSym: '\\tilde G_t', irfUnit: u, irfLabel: '$\\Delta_{\\ln}\\times100$',
      irfSym: (uu) => (uu === 'eff' ? '\\hat{\\tilde G}_t' : uu === 'agg' || mode === 'agg' ? '\\hat G_t' : '\\hat g_t') });
    const pp = (id, title, sym) => ({ id, title, sym, irfUnit: uR, irfLabel: `$\\Delta ${sym}$`, irfSym: () => `\\Delta ${sym}`, lvlUnit: '%', noEff: true });
    if (s.distort) specs.push(pp('R', 'Ставка по долгу', 'R_t'));
    if (s.distort && (!s.lump || tg === 'tauK')) specs.push(pp('tk', 'Налог на капитал', '\\tau^k_t'));
    if (s.distort && (!s.lump || tg === 'tauN')) specs.push(pp('tn', 'Налог на труд', '\\tau^n_t'));
    if (!s.lump) specs.push({ id: 'd', title: 'Долг', sym: `${mode === 'agg' ? 'D_t' : mode === 'pc' ? 'd_t' : '\\tilde D_t'}/${mode === 'agg' ? 'Y^*' : mode === 'pc' ? 'y^*' : '\\tilde Y^*'}`,
      irfUnit: '% ВВП', irfLabel: '$\\hat d_t\\times100$', irfSym: () => '\\hat d_t', lvlUnit: '% ВВП', noEff: true });
  }
  if (s.cb) {
    // номинальный блок: темпы и ставки — в п. п., реальные остатки — от стационара, цены и деньги — от исходной траектории
    const pp = (id, title, sym, d) => ({ id, title, sym, irfUnit: uR, irfLabel: `$${d}$`, irfSym: () => d, lvlUnit: '%', noEff: true, noLog: true });
    const lg = (id, title, sym, unit) => ({ id, title, sym, irfUnit: unit, irfLabel: `$\\hat ${sym}\\times100$`, irfSym: () => `\\hat ${sym}`, noEff: true });
    const money = s.rule === 'money', tg = s.shockTarget;
    specs.push(
      ...(money ? [pp('mu', 'Темп роста денег', '\\mu_t', '\\Delta\\mu_t')] : []),
      ...(!money && tg === 'v' ? [{ ...pp('v', 'Шок правила', 'v_t', 'v_t'), lvlUnit: 'п. п.' }] : []),
      pp('iN', 'Номинальная ставка', 'i_t', '\\Delta i_t'),
      pp('pi', 'Инфляция', '\\pi_t', '\\Delta\\pi_t'),
      lg('P', 'Уровень цен', 'P_t', '% от тренда'),
      lg('M', 'Деньги', 'M_t', '% от тренда'),
      lg('m', 'Реальные остатки', 'm_t', u));
    if (tg === 'piT') specs.unshift({ id: 'par', title: 'Цель по инфляции', sym: '\\pi^*_t', irfUnit: uR, irfLabel: '$\\Delta\\pi^*_t$',
      irfSym: () => '\\Delta\\pi^*_t', lvlUnit: '%', noEff: true, noLog: true });
  }
  if (isPar(s)) {
    const sym = SHOCK_TARGETS[s.shockTarget].sym;
    specs.unshift({ id: 'par', title: s.shockTarget === 'theta' ? thetaTitle(s) : PAR_TITLE[s.shockTarget], sym: `${sym}_t`, irfUnit: '$\\Delta$', irfLabel: '$\\Delta$',
      irfSym: () => `\\Delta ${sym}_t`, noEff: true, noLog: true });
  }
  return specs.map((c) => ({ ...c, effAvailable: hasG && !c.noEff }));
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
// множитель и показатель степени: единица не пишется
const co = (x) => (Math.abs(x - 1) < 5e-5 ? '' : n4(x));
const pw = (x) => (Math.abs(x - 1) < 5e-5 ? '' : `^{${n4(x)}}`);
// коэффициент перед переменной: «+0.5\hat K_t», без «1»
const term = (x, v, first = false) => (Math.abs(x) < 5e-5 ? '' : `${x < 0 ? '-' : first ? '' : '+'}${n4(Math.abs(x))}${v}`);

export function formulas(s) {
  const { hasN, hasG, mode, C, K, Y, I, W, Pi, G, Gs, Ds, Bs, Ts } = names(s, true);
  const cen = s.version === 'centralized', tg = s.shockTarget, gov = s.gov, dis = gov && s.distort;
  const a = s.alpha, d = s.delta, ssG = steady(s), Gv = ssG.G;
  const fs = { dec: [], cen: [], system: [], shock: [], problemTitle: 'Модель', systemTitle: 'Уравнения динамики' };
  const t = (v, i = 't') => `${v}_{${i}}`;

  // параметр, на который пришёлся шок, меняется во времени: β_t, θ_t, χ_t, δ_t
  const ps = (key, sym, i = 't') => (tg === key ? (i === 't' ? `${sym}_t` : `${sym}_{${i}}`) : `${sym} `);
  // ── оптимизационные задачи
  const cArg = mode === 'eff' ? '(\\tilde c_tE_t)' : `${C}_t`;
  const u = `\\ln${mode === 'eff' ? '' : ' '}${cArg}${isLeis(s) ? '+\\theta\\ln(1-N_t)' : '-\\theta\\dfrac{N_t^{1+\\chi}}{1+\\chi}'}${gov ? '+h(G_t)' : ''}`;
  const maxH = `\\max_{\\{${C}_t,\\,N_t,\\,${K}_{t+1}${gov && !cen ? `,\\,${Bs}_{t+1}` : ''}\\}_{t=0}^{\\infty}}\\; \\sum_{t=0}^{\\infty}\\beta^t\\left(${u}\\right)`;
  const tvc = `\\text{TVC:}\\quad \\lim_{t\\to\\infty}\\beta^t\\lambda_t${K}_{t+1}=0`;
  const bounds = `0\\le N_t\\le 1,\\qquad ${K}_0\\ \\text{задано}`;
  const lhsK = `${G}${K}_{t+1}`;
  // бюджет домохозяйства: с государством — облигации, подоходные и паушальный налоги
  const dl = ps('delta', '\\delta').trim();
  const hhBC = !gov ? `${C}_t+${lhsK}=${W}_tN_t+(1+r_t)${K}_t+${Pi}_t`
    : `${C}_t+${lhsK}+${G}${Bs}_{t+1}=${dis ? `(1-\\tau^n_t)${W}_tN_t+\\big[(1-\\tau^k_t)(r_t+${dl})+1-${dl}\\big]${K}_t` : `${W}_tN_t+(1+r_t)${K}_t`}`
      + `+(1+R_t)${Bs}_t+${Pi}_t${s.lump ? `-${Ts}_t` : ''}`;
  if (s.cb) {
    // деньги в полезности; облигации B_t — долг домохозяйств друг другу; новые деньги приходят трансфертом Tr_t
    const uM = isLog1(s) ? '\\ln C_t+b\\ln m_t-\\theta\\dfrac{N_t^{1+\\chi}}{1+\\chi}' : '\\dfrac{(C_tm_t^{b})^{1-\\sigma}}{1-\\sigma}-\\theta\\dfrac{N_t^{1+\\chi}}{1+\\chi}';
    fs.dec.push({ agent: 'Домохозяйства', system: true, items: [
      `\\max_{\\{C_t,\\,N_t,\\,K_{t+1},\\,m_t,\\,B_{t+1}\\}_{t=0}^{\\infty}}\\; \\sum_{t=0}^{\\infty}\\beta^t\\left(${uM}\\right)`,
      // бюджет длинный — в две строки, чтобы не вылезал за карточку
      '\\text{s.t.}\\quad \\begin{aligned}C_t+K_{t+1}+m_t+\\dfrac{B_{t+1}}{P_t}&=w_tN_t+(1+r_t)K_t+\\dfrac{m_{t-1}}{1+\\pi_t}\\\\&\\quad+(1+i_{t-1})\\dfrac{B_t}{P_t}+Tr_t+\\Pi_t\\end{aligned}',
      '0\\le N_t\\le 1,\\qquad K_0,\\ B_0,\\ M_{-1},\\ P_{-1}\\ \\text{заданы}', tvc] });
  } else fs.dec.push({ agent: 'Домохозяйства', system: true, items: [maxH, `\\text{s.t.}\\quad ${hhBC}`, bounds, tvc] });
  const lab = `${hasG ? 'E_t' : ''}${hasN ? 'L_t' : ''}N_t`;
  const labPow = hasN || hasG ? `(${lab})^{1-\\alpha}` : 'N_t^{1-\\alpha}';
  fs.dec.push({ agent: 'Фирмы', items: [`\\max_{K_t,\\,N_t}\\; \\Pi_t=A_tK_t^{\\alpha}${labPow}-w_t${hasN ? 'L_t' : ''}N_t-(r_t+${ps('delta', '\\delta')})K_t`] });
  // правительство: бюджет и (без паушальных налогов) фискальное правило
  const DYs = `\\dfrac{${Ds}_t}{${Y}_t}-\\dfrac{${Ds}^*}{${Y}^*}`;
  const taxRule = (x, rho) => `\\tau^${x}_t=(1-${rho})\\tau^${x}+${rho}\\tau^${x}_{t-1}${s.lump ? '' : `+(1-${rho})\\gamma\\left(${DYs}\\right)`}+\\varepsilon_{${x},t}`;
  if (gov) fs.dec.push({ agent: 'Правительство', items: [
    `${G}${Ds}_{t+1}=(1+R_t)${Ds}_t+${Gs}_t${dis ? `-\\tau^n_t${W}_tN_t-\\tau^k_t(r_t+${dl})${K}_t` : ''}${s.lump ? `-${Ts}_t` : ''}`,
    ...(dis && !s.lump ? [taxRule('k', '\\rho_k'), taxRule('n', '\\rho_n')] : [])] });
  if (s.cb) {
    fs.dec.push({ agent: 'Трансферты', items: ['Tr_t=\\dfrac{M_t-M_{t-1}}{P_t}'] });
    fs.dec.push({ agent: 'Центральный банк', items: s.rule === 'money'
      ? ['M_t=(1+\\mu_t)M_{t-1}', '\\mu_t=\\mu^*+\\Delta\\mu_t,\\qquad \\Delta\\mu_t=\\rho_\\mu\\Delta\\mu_{t-1}+\\varepsilon_{\\mu,t}']
      : ['i_t=i^*+\\phi_\\pi(\\pi_t-\\pi^*)+\\phi_y\\ln\\dfrac{Y_t}{Y^*}+v_t', 'v_t=\\rho_v v_{t-1}+\\varepsilon_{v,t}'] });
    fs.dec.push({ agent: 'Балансовые соотношения', items: ['Y_t=C_t+I_t', 'B_{t+1}=0', 'm_t=\\dfrac{M_t}{P_t}'] });
    fs.dec.push({ agent: 'Определения', items: ['1+\\pi_t=\\dfrac{P_t}{P_{t-1}}', '1+\\mu_t=\\dfrac{M_t}{M_{t-1}}'] });
  } else fs.dec.push({ agent: 'Балансовые соотношения', items: gov ? ['Y_t=C_t+I_t+G_t', `${Bs}_{t+1}=${Ds}_{t+1}`] : ['Y_t=C_t+I_t'] });
  const lawN = `L_{t+1}=(1+${tg === 'n' ? 'n_t' : 'n'})L_t`, lawG = `E_{t+1}=(1+${tg === 'g' ? 'g_t' : 'g'})E_t`;
  const trendLine = hasN && hasG ? `${lawN},\\qquad ${lawG},\\qquad L_0=E_0=1` : hasN ? `${lawN},\\qquad L_0=1`
    : hasG ? `${lawG},\\qquad E_0=1,\\qquad L_t=1` : 'L_t=1';
  // процесс для госрасходов: «G* fixed» (как в лекции) или «G/Y fixed»
  const gProc = s.gProc === 'share' ? `\\ln ${Gs}_t=(1-\\rho_g)\\ln(\\omega ${Y}_t)+\\rho_g\\ln ${Gs}_{t-1}+\\varepsilon_{g,t}`
    : `\\ln ${Gs}_{t+1}=(1-\\rho_g)\\ln ${Gs}^*+\\rho_g\\ln ${Gs}_t+\\varepsilon_{g,t+1}`;
  const exo = ['\\ln A_{t+1}=\\rho_a\\ln A_t+\\varepsilon_{a,t+1}', ...(gov ? [gProc] : []),
    ...(dis && s.lump ? ['\\tau^k_{t+1}=(1-\\rho_k)\\tau^k+\\rho_k\\tau^k_t+\\varepsilon_{k,t+1}', '\\tau^n_{t+1}=(1-\\rho_n)\\tau^n+\\rho_n\\tau^n_t+\\varepsilon_{n,t+1}'] : []),
    trendLine];
  fs.dec.push({ agent: 'Экзогенные процессы', items: exo });
  fs.cen.push({ agent: 'Центральный планировщик', system: true, items: [maxH,
    `\\text{s.t.}\\quad ${C}_t+${lhsK}=A_t${K}_t^{\\alpha}N_t^{1-\\alpha}+(1-${ps('delta', '\\delta')})${K}_t${gov ? `-${Gs}_t` : ''}`, bounds, tvc] });
  fs.cen.push({ agent: 'Экзогенные процессы', items: exo });

  // ── уравнения динамики (как в лекции) и они же в числах; у шокированного параметра — индекс времени
  const fN = hasN ? (tg === 'n' ? '(1+n_t)' : n4(1 + s.n)) : '', fG = hasG ? (tg === 'g' ? '(1+g_t)' : n4(1 + s.g)) : '';
  const Gn = !G ? '' : tg === 'n' || tg === 'g' ? (fN.startsWith('(') ? fG + fN : fN + fG) : n4(Gv);
  const bN = tg === 'beta' ? '\\beta_t' : n4(s.beta);
  const thN = tg === 'theta' ? '\\theta_t' : co(s.theta), thL = tg === 'theta' ? '\\theta_t' : n4(s.theta);
  const leis = isLeis(s), thT = ps('theta', '\\theta').trim();
  const chT = ps('chi', '\\chi'), chN = tg === 'chi' ? '^{\\chi_t}' : pw(s.chi);
  const row = (label, tex, num) => fs.system.push({ label, tex, num });
  if (cen) {
    const gross = tg === 'delta' ? `1+${n4(a)}A_{t+1}${t(K, 't+1')}^{${n4(a - 1)}}N_{t+1}^{${n4(1 - a)}}-\\delta_{t+1}`
      : `${n4(1 - d)}+${n4(a)}A_{t+1}${t(K, 't+1')}^{${n4(a - 1)}}N_{t+1}^{${n4(1 - a)}}`;
    row('Уравнение Эйлера', `${G}${t(C, 't+1')}=${ps('beta', '\\beta')}\\left(1+\\alpha A_{t+1}${t(K, 't+1')}^{\\alpha-1}N_{t+1}^{1-\\alpha}-${ps('delta', '\\delta', 't+1')}\\right)${C}_t`,
      `${Gn}${t(C, 't+1')}=${bN}\\left(${gross}\\right)${C}_t`);
    if (leis) row('«Труд — досуг»', `\\dfrac{${thT} ${C}_t}{1-N_t}=(1-\\alpha)A_t${K}_t^{\\alpha}N_t^{-\\alpha}`,
      `\\dfrac{${thN}${C}_t}{1-N_t}=${n4(1 - a)}A_t${K}_t^{${n4(a)}}N_t^{${n4(-a)}}`);
    else row('«Труд — досуг»', `${ps('theta', '\\theta')}N_t^{${chT}}${C}_t=(1-\\alpha)A_t${K}_t^{\\alpha}N_t^{-\\alpha}`,
      `${thN}N_t${chN}${C}_t=${n4(1 - a)}A_t${K}_t^{${n4(a)}}N_t^{${n4(-a)}}`);
  } else {
    const dl1 = ps('delta', '\\delta', 't+1').trim(), dN1 = tg === 'delta' ? '\\delta_{t+1}' : n4(d);
    if (dis) {
      row('Эйлер по капиталу', `${G}${t(C, 't+1')}=${ps('beta', '\\beta')}\\big[(1-\\tau^k_{t+1})(r_{t+1}+${dl1})+1-${dl1}\\big]${C}_t`,
        `${Gn}${t(C, 't+1')}=${bN}\\big[(1-\\tau^k_{t+1})(r_{t+1}+${dN1})+1-${dN1}\\big]${C}_t`);
      row('Отсутствие арбитража', `1+R_t=(1-\\tau^k_t)(r_t+${dl})+1-${dl}`,
        `1+R_t=(1-\\tau^k_t)(r_t+${tg === 'delta' ? '\\delta_t' : n4(d)})+${tg === 'delta' ? '1-\\delta_t' : n4(1 - d)}`);
    } else {
      if (s.cb && !isLog1(s)) {
        const sg = n4(s.sigma), bs = n4(s.b * (1 - s.sigma));
        row('Эйлер по капиталу', `C_t^{-\\sigma}m_t^{b(1-\\sigma)}=${ps('beta', '\\beta')}(1+r_{t+1})C_{t+1}^{-\\sigma}m_{t+1}^{b(1-\\sigma)}`,
          `C_t^{-${sg}}m_t^{${bs}}=${bN}(1+r_{t+1})C_{t+1}^{-${sg}}m_{t+1}^{${bs}}`);
      } else row(s.cb ? 'Эйлер по капиталу' : 'Уравнение Эйлера', `${G}${t(C, 't+1')}=${ps('beta', '\\beta')}(1+r_{t+1})${C}_t`, `${Gn}${t(C, 't+1')}=${bN}(1+r_{t+1})${C}_t`);
      if (gov) row('Отсутствие арбитража', 'R_t=r_t', 'R_t=r_t');
    }
    const tw = dis ? '(1-\\tau^n_t)' : '';
    if (leis) row('«Труд — досуг»', `\\dfrac{${thT}}{1-N_t}=${tw}${W}_t/${C}_t`, `\\dfrac{${thL}}{1-N_t}=${tw}${W}_t/${C}_t`);
    else if (s.cb && !isLog1(s)) row('«Труд — досуг»', `${ps('theta', '\\theta')}N_t^{${chT}}=w_tC_t^{-\\sigma}m_t^{b(1-\\sigma)}`,
      `${thN}N_t${chN}=w_tC_t^{-${n4(s.sigma)}}m_t^{${n4(s.b * (1 - s.sigma))}}`);
    else row('«Труд — досуг»', `${ps('theta', '\\theta')}N_t^{${chT}}=${tw}${W}_t/${C}_t`, `${thN}N_t${chN}=${tw}${W}_t/${C}_t`);
    row('Спрос на труд', `${W}_t=(1-\\alpha)${Y}_t/N_t`, `${W}_t=${n4(1 - a)}${Y}_t/N_t`);
    row('Спрос на капитал', `r_t+${ps('delta', '\\delta')}=\\alpha ${Y}_t/${K}_t`, `r_t${tg === 'delta' ? '+\\delta_t' : pm(d)}=${n4(a)}${Y}_t/${K}_t`);
  }
  row('Производство', `${Y}_t=A_t${K}_t^{\\alpha}N_t^{1-\\alpha}`, `${Y}_t=A_t${K}_t^{${n4(a)}}N_t^{${n4(1 - a)}}`);
  row('Ресурсы', `${Y}_t=${C}_t+${I}_t${gov ? `+${Gs}_t` : ''}`, `${Y}_t=${C}_t+${I}_t${gov ? `+${Gs}_t` : ''}`);
  row('Накопление капитала', `${lhsK}=${I}_t+(1-${ps('delta', '\\delta')})${K}_t`,
    `${Gn}${K}_{t+1}=${I}_t+${tg === 'delta' ? '(1-\\delta_t)' : n4(1 - d)}${K}_t`);
  row('Технология', '\\ln A_{t+1}=\\rho_a\\ln A_t', `\\ln A_{t+1}=${n4(s.rho)}\\ln A_t`);
  if (gov) {
    // госрасходы, налоги и бюджет (последний — только без паушальных налогов: иначе T_t замыкает бюджет)
    const rg = n4(s.rhoG), rg1 = n4(1 - s.rhoG);
    if (s.gProc === 'share') row('Госрасходы', `\\ln ${Gs}_t=(1-\\rho_g)\\ln(\\omega ${Y}_t)+\\rho_g\\ln ${Gs}_{t-1}`,
      `\\ln ${Gs}_t=${rg1}\\ln(${n4(ssG.omega)}${Y}_t)+${rg}\\ln ${Gs}_{t-1}`);
    else row('Госрасходы', `\\ln ${Gs}_{t+1}=(1-\\rho_g)\\ln ${Gs}^*+\\rho_g\\ln ${Gs}_t`,
      `\\ln ${Gs}_{t+1}=${rg1}\\ln ${n4(ssG.gS)}+${rg}\\ln ${Gs}_t`);
    if (dis) for (const [x, rho, tauB, lab] of [['k', s.rhoK, s.tauK, 'Налог на капитал'], ['n', s.rhoN, s.tauN, 'Налог на труд']]) {
      if (s.lump) row(lab, `\\tau^${x}_{t+1}=(1-\\rho_${x})\\tau^${x}+\\rho_${x}\\tau^${x}_t`, `\\tau^${x}_{t+1}=${n4((1 - rho) * tauB)}+${n4(rho)}\\tau^${x}_t`);
      else row(lab, `\\tau^${x}_t=(1-\\rho_${x})\\tau^${x}+\\rho_${x}\\tau^${x}_{t-1}+(1-\\rho_${x})\\gamma\\left(${DYs}\\right)`,
        `\\tau^${x}_t=${n4((1 - rho) * tauB)}+${n4(rho)}\\tau^${x}_{t-1}+${n4((1 - rho) * s.gamma)}\\left(\\dfrac{${Ds}_t}{${Y}_t}-${n4(s.DY)}\\right)`);
    }
    if (!s.lump) row('Бюджет правительства', `${G}${Ds}_{t+1}=(1+R_t)${Ds}_t+${Gs}_t-\\tau^n_t${W}_tN_t-\\tau^k_t(r_t+${dl})${K}_t`,
      `${Gn}${Ds}_{t+1}=(1+R_t)${Ds}_t+${Gs}_t-\\tau^n_t${W}_tN_t-\\tau^k_t(r_t${tg === 'delta' ? '+\\delta_t' : pm(d)})${K}_t`);
  }

  if (s.cb) cbFormulas(s, fs, row, ssG);

  // ── шок
  const hat = `\\hat t=${s.tHat}`;
  if (tg === 'mu') fs.shock.push(s.shockPersistence === 'temporary'
    ? { tex: '\\varepsilon_{\\mu,t}=0\\ \\text{при}\\ t\\ne\\hat t', num: `\\varepsilon_{\\mu,\\hat t}=${n4(s.shockSize)},\\qquad ${hat}` }
    : { tex: '\\mu^*\\ \\to\\ \\mu^*+\\Delta\\mu^*\\ \\ \\text{при}\\ t\\ge\\hat t', num: `\\Delta\\mu^*=${n4(s.shockSize)},\\qquad ${hat}` });
  else if (tg === 'v') fs.shock.push({ tex: 'v_t=\\rho_v v_{t-1}+\\varepsilon_{v,t},\\qquad \\varepsilon_{v,t}=0\\ \\text{при}\\ t\\ne\\hat t',
    num: `\\varepsilon_{v,\\hat t}=${n4(s.shockSize)},\\qquad ${hat}` });
  else if (tg === 'piT') fs.shock.push({ tex: '\\pi^*\\ \\to\\ \\pi^*+\\Delta\\pi^*\\ \\ \\text{при}\\ t\\ge\\hat t', num: `\\Delta\\pi^*=${n4(s.shockSize)},\\qquad ${hat}` });
  else if (tg === 'tfp') fs.shock.push({
    tex: '\\ln A_{t+1}=\\rho_a\\ln A_t+\\varepsilon_{a,t+1},\\qquad \\varepsilon_{a,t}=0\\ \\text{при}\\ t\\ne\\hat t',
    num: `\\varepsilon_{a,\\hat t}=${n4(s.shockSize / 100)},\\qquad ${hat}` });
  else if (tg === 'k' || tg === 'E' || tg === 'L') {
    const Q = tg === 'k' ? 'K' : tg;
    fs.shock.push({ tex: `${Q}^{\\prime}_{\\hat t}=(1+\\varphi_${Q})${Q}_{\\hat t}`, num: `\\varphi_${Q}=${n4(s.shockSize / 100)},\\qquad ${hat}` });
  }
  else if (isGov(s)) {
    // временный — импульс ε в процессе; перманентный — сдвиг цели процесса (G* или ω, τ^k, τ^n)
    const x = { G: 'g', tauK: 'k', tauN: 'n' }[tg];
    if (s.shockPersistence === 'temporary') fs.shock.push({
      tex: `\\varepsilon_{${x},t}=0\\ \\text{при}\\ t\\ne\\hat t`,
      num: `\\varepsilon_{${x},\\hat t}=${n4(tg === 'G' ? s.shockSize / 100 : s.shockSize)},\\qquad ${hat}` });
    else if (tg === 'G') {
      const Q = s.gProc === 'share' ? '\\omega' : `${Gs}^*`;
      fs.shock.push({ tex: `${Q}\\ \\to\\ (1+\\varphi_G)${Q}\\ \\ \\text{при}\\ t\\ge\\hat t`, num: `\\varphi_G=${n4(s.shockSize / 100)},\\qquad ${hat}` });
    } else fs.shock.push({ tex: `\\tau^${x}\\ \\to\\ \\tau^${x}+\\Delta\\tau^${x}\\ \\ \\text{при}\\ t\\ge\\hat t`,
      num: `\\Delta\\tau^${x}=${n4(s.shockSize)},\\qquad ${hat}` });
  }
  else {
    const sym = SHOCK_TARGETS[tg].sym, perm = s.shockPersistence === 'permanent', fixed = !perm && s.tempMode === 'fixed';
    const pr = perm ? '\\text{𝟙}\\{t\\ge\\hat t\\}' : fixed ? '\\text{𝟙}\\{\\hat t\\le t<\\hat t+N\\}' : '\\rho_s^{\\,t-\\hat t}\\,\\text{𝟙}\\{t\\ge\\hat t\\}';
    fs.shock.push({ tex: `${sym}_t=${sym}+\\Delta ${sym}\\cdot ${pr}`,
      num: `\\Delta ${sym}=${n4(s.shockSize)},\\qquad ${hat}${perm ? '' : fixed ? `,\\qquad N=${s.shockDur}` : `,\\qquad \\rho_s=${n4(s.rhoS)}`}` });
  }
  return fs;
}

// ЦБ: σ = 1 — логарифмическая полезность (деньги не входят в предельную полезность потребления)
const isLog1 = (s) => Math.abs(s.sigma - 1) < 1e-12;

// Уравнения динамики номинального блока: Фишер, спрос на деньги, рост денежной массы, правило ЦБ
function cbFormulas(s, fs, row, ss) {
  row('Уравнение Фишера', '1+i_t=(1+r_{t+1})(1+\\pi_{t+1})', '1+i_t=(1+r_{t+1})(1+\\pi_{t+1})');
  row('Спрос на деньги', '\\dfrac{bC_t}{m_t}=\\dfrac{i_t}{1+i_t}', `\\dfrac{${n4(s.b)}C_t}{m_t}=\\dfrac{i_t}{1+i_t}`);
  row('Рост денежной массы', 'm_t=\\dfrac{1+\\mu_t}{1+\\pi_t}m_{t-1}', 'm_t=\\dfrac{1+\\mu_t}{1+\\pi_t}m_{t-1}');
  if (s.rule === 'money') row('Денежное правило', '\\mu_t-\\mu^*=\\rho_\\mu(\\mu_{t-1}-\\mu^*)', `\\mu_t-${n4(ss.mu)}=${n4(s.rhoMu)}(\\mu_{t-1}-${n4(ss.mu)})`);
  else {
    const y = Math.abs(s.phiY) < 5e-5 ? '' : `${s.phiY < 0 ? '-' : '+'}${n4(Math.abs(s.phiY))}\\ln\\dfrac{Y_t}{${n4(ss.y)}}`;
    row('Правило Тейлора', 'i_t=i^*+\\phi_\\pi(\\pi_t-\\pi^*)+\\phi_y\\ln\\dfrac{Y_t}{Y^*}+v_t',
      `i_t=${n4(ss.iN)}+${n4(s.phiPi)}(\\pi_t-${n4(ss.pi)})${y}+v_t`);
    row('Шок правила', 'v_t=\\rho_v v_{t-1}', `v_t=${n4(s.rhoV)}v_{t-1}`);
  }
}

// Блоки сразу за уравнениями динамики (только у лог-линейного решателя): лог-линейная система и функции политики
export function systemBlocks(s) {
  if (s.method !== 'linear' || validate(s).length) return [];
  if (s.gov) return govSystemBlocks(s);
  if (s.cb) return cbSystemBlocks(s);
  const ss = steady(s), pol = policy(s, ss), tg = s.shockTarget;
  const { mode, hasG, H, S, G, dep } = names(s);
  const a = s.alpha, d = s.delta;
  const [c, k, y, i, w] = [H('C', 'c'), H('K', 'k'), H('Y', 'y'), H('I', 'i'), hasG ? '\\hat{\\tilde w}' : '\\hat w'];
  const bG = G ? `\\dfrac{\\beta}{${G}}` : '\\beta';
  // слагаемые шока параметра: β̂_t = ln β_t − ln β, θ̂_t = ln θ_t − ln θ, Δχ_t = χ_t − χ, Δδ_t = δ_t − δ
  const sB = tg === 'beta' ? '+\\hat\\beta_t' : '', sTh = tg === 'theta' ? '-\\hat\\theta_t' : '';
  const sCh = tg === 'chi' ? '+\\ln N^*\\,\\Delta\\chi_t' : '', sChN = tg === 'chi' ? `${pm(Math.log(ss.N))}\\Delta\\chi_t` : '';
  const sD = tg === 'delta' ? '-\\Delta\\delta_t' : '';
  const gHat = tg === 'n' ? '\\hat n_t' : tg === 'g' ? '\\hat g_t' : '';   // ĝ_t = ln G_t − ln G
  const sG = gHat ? `-${gHat}` : '', sGk = gHat ? `-${G}${gHat}` : '', sGkN = gHat ? `-${n4(ss.G)}${gHat}` : '';
  const rows = [
    { label: 'Уравнение Эйлера', tex: `${c}_{t+1}-${c}_t=${bG}\\Delta r_{t+1}${sB}${sG}`, num: `${c}_{t+1}-${c}_t=${n4(s.beta / ss.G)}\\Delta r_{t+1}${sB}${sG}` },
    isLeis(s) ? { label: '«Труд — досуг»', tex: `\\dfrac{N^*}{1-N^*}\\hat N_t=${w}_t-${c}_t${sTh}`, num: `${n4(chiE(s, ss))}\\hat N_t=${w}_t-${c}_t${sTh}` }
      : { label: '«Труд — досуг»', tex: `\\chi\\hat N_t${sCh}=${w}_t-${c}_t${sTh}`, num: `${co(s.chi)}\\hat N_t${sChN}=${w}_t-${c}_t${sTh}` },
    { label: 'Спрос на труд', tex: `${w}_t=${y}_t-\\hat N_t`, num: `${w}_t=${y}_t-\\hat N_t` },
    { label: 'Спрос на капитал', tex: `\\Delta r_t=(r^*+\\delta)(${y}_t-${k}_t)${sD}`, num: `\\Delta r_t=${n4(ss.r + d)}(${y}_t-${k}_t)${sD}` },
    { label: 'Производство', tex: `${y}_t=\\hat A_t+\\alpha${k}_t+(1-\\alpha)\\hat N_t`, num: `${y}_t=\\hat A_t+${n4(a)}${k}_t+${n4(1 - a)}\\hat N_t` },
    { label: 'Ресурсы', tex: `${S('Y', 'y')}${y}_t=${S('C', 'c')}${c}_t+${S('I', 'i')}${i}_t`,
      num: `${n4(ss.y)}${y}_t=${n4(ss.c)}${c}_t+${n4(ss.i)}${i}_t` },
    { label: 'Накопление капитала', tex: `${G}${k}_{t+1}=${dep}${i}_t+(1-\\delta)${k}_t${sD}${sGk}`,
      num: `${G ? n4(ss.G) : ''}${k}_{t+1}=${n4(ss.dep)}${i}_t+${n4(1 - d)}${k}_t${sD}${sGkN}` },
    { label: 'Технология', tex: '\\hat A_{t+1}=\\rho_a\\hat A_t', num: `\\hat A_{t+1}=${n4(s.rho)}\\hat A_t` },
  ];
  if (isPar(s)) {
    const def = { beta: '\\hat\\beta_t=\\ln\\beta_t-\\ln\\beta', theta: '\\hat\\theta_t=\\ln\\theta_t-\\ln\\theta',
      chi: '\\Delta\\chi_t=\\chi_t-\\chi', delta: '\\Delta\\delta_t=\\delta_t-\\delta',
      n: '\\hat n_t=\\ln\\dfrac{1+n_t}{1+n}', g: '\\hat g_t=\\ln\\dfrac{1+g_t}{1+g}' }[tg];
    rows.push({ label: 'Шок параметра', tex: def });
  }
  const note = mode === 'agg' ? 'лог-отклонения от стационара, ставка — в п. п.' : 'лог-отклонения от ТСР, ставка — в п. п.';
  const out = [{ title: 'Лог-линеаризованная система', note, groups: [{ rows }] }];
  if (pol) out.push({ title: 'Функции политики', groups: [{ rows: [
    { label: 'Потребление', tex: `${c}_t=\\eta_{CK}${k}_t+\\eta_{CA}\\hat A_t`, num: `${c}_t=${term(pol.cK, `${k}_t`, true)}${term(pol.cA, '\\hat A_t')}` },
    { label: 'Капитал', tex: `${k}_{t+1}=\\eta_{KK}${k}_t+\\eta_{KA}\\hat A_t`, num: `${k}_{t+1}=${term(pol.KK, `${k}_t`, true)}${term(pol.KA, '\\hat A_t')}` },
    { label: 'Часы', tex: `\\hat N_t=\\eta_{NK}${k}_t+\\eta_{NA}\\hat A_t`, num: `\\hat N_t=${term(pol.NK, `${k}_t`, true)}${term(pol.NA, '\\hat A_t')}` },
  ] }] });
  return out;
}

// Лог-линеаризованная система с центральным банком (как в лекции): реальный блок RBC с деньгами в «труд — досуг» и Эйлере
// (при σ ≠ 1), Фишер, спрос на деньги, рост денежной массы, правило ЦБ, уровни цен и денег
function cbSystemBlocks(s) {
  const ss = steady(s), tg = s.shockTarget, a = s.alpha, d = s.delta, one = isLog1(s), money = s.rule === 'money';
  const perm = isPerm(s);
  const sB = tg === 'beta' ? '+\\hat\\beta_t' : '', sTh = tg === 'theta' ? '-\\hat\\theta_t' : '';
  const sCh = tg === 'chi' ? '+\\ln N^*\\,\\Delta\\chi_t' : '', sChN = tg === 'chi' ? `${pm(Math.log(ss.N))}\\Delta\\chi_t` : '';
  const sD = tg === 'delta' ? '-\\Delta\\delta_t' : '';
  const bs = s.b * (1 - s.sigma), pi1 = n4(1 + ss.pi);
  const rows = [
    one ? { label: 'Эйлер по капиталу', tex: `\\hat C_{t+1}-\\hat C_t=\\beta\\Delta r_{t+1}${sB}`, num: `\\hat C_{t+1}-\\hat C_t=${n4(s.beta)}\\Delta r_{t+1}${sB}` }
      : { label: 'Эйлер по капиталу', tex: `\\sigma(\\hat C_{t+1}-\\hat C_t)-b(1-\\sigma)(\\hat m_{t+1}-\\hat m_t)=\\beta\\Delta r_{t+1}${sB}`,
        num: `${n4(s.sigma)}(\\hat C_{t+1}-\\hat C_t)${pm(-bs)}(\\hat m_{t+1}-\\hat m_t)=${n4(s.beta)}\\Delta r_{t+1}${sB}` },
    one ? { label: '«Труд — досуг»', tex: `\\chi\\hat N_t${sCh}=\\hat w_t-\\hat C_t${sTh}`, num: `${co(s.chi)}\\hat N_t${sChN}=\\hat w_t-\\hat C_t${sTh}` }
      : { label: '«Труд — досуг»', tex: `\\chi\\hat N_t${sCh}=\\hat w_t-\\sigma\\hat C_t+b(1-\\sigma)\\hat m_t${sTh}`,
        num: `${co(s.chi)}\\hat N_t${sChN}=\\hat w_t-${n4(s.sigma)}\\hat C_t${pm(bs)}\\hat m_t${sTh}` },
    { label: 'Спрос на труд', tex: '\\hat w_t=\\hat Y_t-\\hat N_t', num: '\\hat w_t=\\hat Y_t-\\hat N_t' },
    { label: 'Спрос на капитал', tex: `\\Delta r_t=(r^*+\\delta)(\\hat Y_t-\\hat K_t)${sD}`, num: `\\Delta r_t=${n4(ss.r + d)}(\\hat Y_t-\\hat K_t)${sD}` },
    { label: 'Производство', tex: '\\hat Y_t=\\hat A_t+\\alpha\\hat K_t+(1-\\alpha)\\hat N_t', num: `\\hat Y_t=\\hat A_t+${n4(a)}\\hat K_t+${n4(1 - a)}\\hat N_t` },
    { label: 'Ресурсы', tex: 'Y^*\\hat Y_t=C^*\\hat C_t+I^*\\hat I_t', num: `${n4(ss.y)}\\hat Y_t=${n4(ss.c)}\\hat C_t+${n4(ss.i)}\\hat I_t` },
    { label: 'Накопление капитала', tex: `\\hat K_{t+1}=\\delta\\hat I_t+(1-\\delta)\\hat K_t${sD}`, num: `\\hat K_{t+1}=${n4(d)}\\hat I_t+${n4(1 - d)}\\hat K_t${sD}` },
    { label: 'Технология', tex: '\\hat A_{t+1}=\\rho_a\\hat A_t', num: `\\hat A_{t+1}=${n4(s.rho)}\\hat A_t` },
    { label: 'Уравнение Фишера', tex: '\\Delta i_t=(1+\\pi^*)\\Delta r_{t+1}+\\dfrac{\\Delta\\pi_{t+1}}{\\beta}',
      num: `\\Delta i_t=${pi1}\\Delta r_{t+1}+${n4(1 / s.beta)}\\Delta\\pi_{t+1}` },
    { label: 'Спрос на деньги', tex: '\\Delta i_t=i^*(1+i^*)(\\hat C_t-\\hat m_t)', num: `\\Delta i_t=${n4(ss.iN * (1 + ss.iN))}(\\hat C_t-\\hat m_t)` },
    { label: 'Рост денежной массы', tex: '\\hat m_t=\\hat m_{t-1}+\\dfrac{\\Delta\\mu_t-\\Delta\\pi_t}{1+\\pi^*}',
      num: `\\hat m_t=\\hat m_{t-1}+\\dfrac{\\Delta\\mu_t-\\Delta\\pi_t}{${pi1}}` },
  ];
  // правило ЦБ; при перманентном шоке — отклонения от нового стационара (со штрихом)
  if (money) rows.push(tg === 'mu' && perm
    ? { label: 'Денежное правило', tex: '\\Delta\\mu_t-\\Delta\\mu^*_t=\\rho_\\mu(\\Delta\\mu_{t-1}-\\Delta\\mu^*_{t-1})', num: `\\Delta\\mu_t-\\Delta\\mu^*_t=${n4(s.rhoMu)}(\\Delta\\mu_{t-1}-\\Delta\\mu^*_{t-1})` }
    : { label: 'Денежное правило', tex: '\\Delta\\mu_t=\\rho_\\mu\\Delta\\mu_{t-1}', num: `\\Delta\\mu_t=${n4(s.rhoMu)}\\Delta\\mu_{t-1}` });
  else {
    const yN = Math.abs(s.phiY) < 5e-5 ? '' : `${s.phiY < 0 ? '-' : '+'}${n4(Math.abs(s.phiY))}`;
    rows.push(perm
      ? { label: 'Правило Тейлора', tex: '\\Delta i_t-\\Delta i^{*\\prime}=\\phi_\\pi(\\Delta\\pi_t-\\Delta\\pi^{*\\prime})+\\phi_y(\\hat Y_t-\\hat Y^{*\\prime})+v_t',
        num: `\\Delta i_t-\\Delta i^{*\\prime}=${n4(s.phiPi)}(\\Delta\\pi_t-\\Delta\\pi^{*\\prime})${yN ? `${yN}(\\hat Y_t-\\hat Y^{*\\prime})` : ''}+v_t` }
      : { label: 'Правило Тейлора', tex: '\\Delta i_t=\\phi_\\pi\\Delta\\pi_t+\\phi_y\\hat Y_t+v_t', num: `\\Delta i_t=${n4(s.phiPi)}\\Delta\\pi_t${yN ? `${yN}\\hat Y_t` : ''}+v_t` },
      { label: 'Шок правила', tex: 'v_t=\\rho_v v_{t-1}', num: `v_t=${n4(s.rhoV)}v_{t-1}` });
  }
  rows.push({ label: 'Уровень цен', tex: '\\hat P_t=\\hat P_{t-1}+\\dfrac{\\Delta\\pi_t}{1+\\pi^*}', num: `\\hat P_t=\\hat P_{t-1}+\\dfrac{\\Delta\\pi_t}{${pi1}}` },
    { label: 'Денежная масса', tex: '\\hat M_t=\\hat m_t+\\hat P_t', num: '\\hat M_t=\\hat m_t+\\hat P_t' });
  if (isPar(s)) rows.push({ label: 'Шок параметра', def: true, tex: { beta: '\\hat\\beta_t=\\ln\\beta_t-\\ln\\beta', theta: '\\hat\\theta_t=\\ln\\theta_t-\\ln\\theta',
    chi: '\\Delta\\chi_t=\\chi_t-\\chi', delta: '\\Delta\\delta_t=\\delta_t-\\delta' }[tg] });
  if (money && tg === 'mu' && perm) rows.push({ label: 'Шок', def: true, tex: '\\Delta\\mu^*_t=\\mu^*_t-\\mu^*' });
  if (!money && perm) rows.push({ label: 'Новый стационар', def: true,
    tex: '\\Delta i^{*\\prime}=i^{*\\prime}-i^*,\\qquad \\Delta\\pi^{*\\prime}=\\pi^{*\\prime}-\\pi^*,\\qquad \\hat Y^{*\\prime}=\\ln Y^{*\\prime}-\\ln Y^*' });
  return [{ title: 'Лог-линеаризованная система', note: 'лог-отклонения от стационара; ставки, инфляция и темп роста денег — в долях; $\\hat P_t$, $\\hat M_t$ — от исходной траектории',
    groups: [{ rows }] }];
}

// Функции политики с государством: коэффициенты — отклики периода 0 на единичное значение каждого состояния
// (система линейна). Состояния: k̂_t, Â_t; госрасходы — Ĝ_t («G* fixed») или Ĝ_{t−1} («G/Y fixed»);
// налоги при паушальных — Δτ_t, без паушальных — Δτ_{t−1} и долг d̂_t.
export function govPolicy(s) {
  const ss = steady(s), b = baseParams(s), T = GOV_TAIL;
  const z = () => ({ A: 0, th: 0, dchi: 0, dd: 0, bh: 0, gh: 0, gs: 0, tks: 0, tns: 0, eg: 0, ek: 0, en: 0 });
  const st = [['K', { k: 1 }], ['A', { a: 1 }], ['G', s.gProc === 'share' ? { g: 1 } : { eg: 1 }]];
  if (s.distort && s.lump) st.push(['\\tau^k', { ek: 1 }], ['\\tau^n', { en: 1 }]);
  if (!s.lump) st.push(['\\tau^k', { tk: 1 }], ['\\tau^n', { tn: 1 }], ['d', { d: 1 }]);
  const out = {};
  for (const [key, u] of st) {
    const X = govLinPath(s, ss, b, T, { k: u.k || 0, d: u.d || 0, g: u.g || 0, tk: u.tk || 0, tn: u.tn || 0 },
      (q) => ({ ...z(), A: (u.a || 0) * Math.pow(s.rho, q), eg: q === 0 ? u.eg || 0 : 0, ek: q === 0 ? u.ek || 0 : 0, en: q === 0 ? u.en || 0 : 0 }));
    if (!X) return null;
    out[key] = { C: X.c[0], K: X.k[0], N: X.N[0], G: X.g[0], tk: X.tk[0], tn: X.tn[0], d: X.d[0] };
  }
  return { states: st.map(([key]) => key), coef: out };
}

function govSystemBlocks(s) {
  const ss = steady(s), tg = s.shockTarget;
  const { mode, H, S, G, dep, Gs, Ds, Y, GH } = names(s);
  const a = s.alpha, d = s.delta, dis = s.distort, perm = s.shockPersistence === 'permanent';
  const [c, k, y, i, w] = [H('C', 'c'), H('K', 'k'), H('Y', 'y'), H('I', 'i'), mode === 'eff' ? '\\hat{\\tilde w}' : '\\hat w'];
  const bG = G ? `\\dfrac{\\beta}{${G}}` : '\\beta';
  const sB = tg === 'beta' ? '+\\hat\\beta_t' : '', sTh = tg === 'theta' ? '-\\hat\\theta_t' : '';
  const sCh = tg === 'chi' ? '+\\ln N^*\\,\\Delta\\chi_t' : '', sChN = tg === 'chi' ? `${pm(Math.log(ss.N))}\\Delta\\chi_t` : '';
  const sD = tg === 'delta' ? '-\\Delta\\delta_t' : '';
  const gHat = tg === 'n' ? '\\hat n_t' : tg === 'g' ? '\\hat g_t' : '';
  const sG = gHat ? `-${gHat}` : '', sGk = gHat ? `-${G}${gHat}` : '', sGkN = gHat ? `-${n4(ss.G)}${gHat}` : '';
  const tn = '\\Delta\\tau^n_t', tk = '\\Delta\\tau^k_t', DY = '\\dfrac{D^*}{Y^*}';
  const lab = dis ? `-\\dfrac{${tn}}{1-\\tau^n}` : '', labN = dis ? `-${n4(1 / (1 - ss.tn))}${tn}` : '';
  const rows = [
    { label: 'Эйлер по капиталу', tex: `${c}_{t+1}-${c}_t=${bG}\\Delta R_{t+1}${sB}${sG}`, num: `${c}_{t+1}-${c}_t=${n4(s.beta / ss.G)}\\Delta R_{t+1}${sB}${sG}` },
    dis ? { label: 'Отсутствие арбитража', tex: `\\Delta R_t=(1-\\tau^k)\\Delta r_t-(r^*+\\delta)${tk}${tg === 'delta' ? '-\\tau^k\\Delta\\delta_t' : ''}`,
      num: `\\Delta R_t=${n4(1 - ss.tk)}\\Delta r_t-${n4(ss.rk)}${tk}${tg === 'delta' ? `-${n4(ss.tk)}\\Delta\\delta_t` : ''}` }
      : { label: 'Отсутствие арбитража', tex: '\\Delta R_t=\\Delta r_t', num: '\\Delta R_t=\\Delta r_t' },
    isLeis(s) ? { label: '«Труд — досуг»', tex: `\\dfrac{N^*}{1-N^*}\\hat N_t=${w}_t-${c}_t${sTh}${lab}`, num: `${n4(ss.N / (1 - ss.N))}\\hat N_t=${w}_t-${c}_t${sTh}${labN}` }
      : { label: '«Труд — досуг»', tex: `\\chi\\hat N_t${sCh}=${w}_t-${c}_t${sTh}${lab}`, num: `${co(s.chi)}\\hat N_t${sChN}=${w}_t-${c}_t${sTh}${labN}` },
    { label: 'Спрос на труд', tex: `${w}_t=${y}_t-\\hat N_t`, num: `${w}_t=${y}_t-\\hat N_t` },
    { label: 'Спрос на капитал', tex: `\\Delta r_t=(r^*+\\delta)(${y}_t-${k}_t)${sD}`, num: `\\Delta r_t=${n4(ss.rk)}(${y}_t-${k}_t)${sD}` },
    { label: 'Производство', tex: `${y}_t=\\hat A_t+\\alpha${k}_t+(1-\\alpha)\\hat N_t`, num: `${y}_t=\\hat A_t+${n4(a)}${k}_t+${n4(1 - a)}\\hat N_t` },
    { label: 'Ресурсы', tex: `${S('Y', 'y')}${y}_t=${S('C', 'c')}${c}_t+${S('I', 'i')}${i}_t+${Gs}^*${GH}_t`,
      num: `${n4(ss.y)}${y}_t=${n4(ss.c)}${c}_t+${n4(ss.i)}${i}_t+${n4(ss.gS)}${GH}_t` },
    { label: 'Накопление капитала', tex: `${G}${k}_{t+1}=${dep}${i}_t+(1-\\delta)${k}_t${sD}${sGk}`,
      num: `${G ? n4(ss.G) : ''}${k}_{t+1}=${n4(ss.dep)}${i}_t+${n4(1 - d)}${k}_t${sD}${sGkN}` },
    { label: 'Технология', tex: '\\hat A_{t+1}=\\rho_a\\hat A_t', num: `\\hat A_{t+1}=${n4(s.rho)}\\hat A_t` },
  ];
  // госрасходы: перманентный шок — сдвиг цели Ĝ*_t = ln(G*_t/G*) или ω̂_t = ln(ω_t/ω)
  const share = s.gProc === 'share', gT = share ? '\\hat\\omega_t' : `\\hat{${Gs}}^*_t`;
  const pG = tg === 'G' && perm ? `+(1-\\rho_g)${gT}` : '', pGN = tg === 'G' && perm ? `+${n4(1 - s.rhoG)}${gT}` : '';
  rows.push({ label: 'Госрасходы', tex: `${GH}_t=\\rho_g${GH}_{t-1}${share ? `+(1-\\rho_g)${y}_t` : ''}${pG}`,
    num: `${GH}_t=${n4(s.rhoG)}${GH}_{t-1}${share ? `+${n4(1 - s.rhoG)}${y}_t` : ''}${pGN}` });
  if (dis) for (const [x, rho, key] of [['k', s.rhoK, 'tauK'], ['n', s.rhoN, 'tauN']]) {
    const pT = tg === key && perm ? `+(1-\\rho_${x})\\Delta\\tau^{${x}*}_t` : '', pTN = tg === key && perm ? `+${n4(1 - rho)}\\Delta\\tau^{${x}*}_t` : '';
    const rule = s.lump ? '' : `+(1-\\rho_${x})\\gamma\\left(\\hat d_t-${DY}${y}_t\\right)`;
    const ruleN = s.lump ? '' : `+${n4((1 - rho) * s.gamma)}\\left(\\hat d_t-${n4(ss.DY)}${y}_t\\right)`;
    rows.push({ label: x === 'k' ? 'Налог на капитал' : 'Налог на труд', tex: `\\Delta\\tau^${x}_t=\\rho_${x}\\Delta\\tau^${x}_{t-1}${rule}${pT}`,
      num: `\\Delta\\tau^${x}_t=${n4(rho)}\\Delta\\tau^${x}_{t-1}${ruleN}${pTN}` });
  }
  if (!s.lump) {
    const gd = gHat ? `-${G}${DY}${gHat}` : '', gdN = gHat ? `-${n4(ss.G * ss.DY)}${gHat}` : '';
    rows.push({ label: 'Бюджет правительства',
      tex: `${G}\\hat d_{t+1}=(1+R^*)\\hat d_t+${DY}\\Delta R_t+\\omega${GH}_t-\\alpha${tk}-(1-\\alpha)${tn}-\\bar\\tau${y}_t${gd}`,
      num: `${G ? n4(ss.G) : ''}\\hat d_{t+1}=${n4(1 + ss.R)}\\hat d_t+${n4(ss.DY)}\\Delta R_t+${n4(ss.omega)}${GH}_t-${n4(a)}${tk}-${n4(1 - a)}${tn}-${n4(a * ss.tk + (1 - a) * ss.tn)}${y}_t${gdN}` });
    rows.push({ label: 'Обозначения', def: true, tex: `\\hat d_t=\\dfrac{${Ds}_t-${Ds}^*}{${Y}^*},\\qquad \\omega=\\dfrac{${Gs}^*}{${Y}^*},\\qquad \\bar\\tau=\\alpha\\tau^k+(1-\\alpha)\\tau^n` });
  }
  if (isPar(s)) {
    const def = { beta: '\\hat\\beta_t=\\ln\\beta_t-\\ln\\beta', theta: '\\hat\\theta_t=\\ln\\theta_t-\\ln\\theta',
      chi: '\\Delta\\chi_t=\\chi_t-\\chi', delta: '\\Delta\\delta_t=\\delta_t-\\delta',
      n: '\\hat n_t=\\ln\\dfrac{1+n_t}{1+n}', g: '\\hat g_t=\\ln\\dfrac{1+g_t}{1+g}' }[tg];
    rows.push({ label: 'Шок параметра', def: true, tex: def });
  }
  if (isGov(s) && perm) rows.push({ label: 'Шок', def: true, tex: tg === 'G' ? (share ? '\\hat\\omega_t=\\ln\\dfrac{\\omega_t}{\\omega}' : `\\hat{${Gs}}^*_t=\\ln\\dfrac{${Gs}^*_t}{${Gs}^*}`)
    : `\\Delta\\tau^{${tg === 'tauK' ? 'k' : 'n'}*}_t=\\tau^{${tg === 'tauK' ? 'k' : 'n'}*}_t-\\tau^${tg === 'tauK' ? 'k' : 'n'}` });
  const note = mode === 'agg' ? 'лог-отклонения от стационара, ставки и налоги — в долях' : 'лог-отклонения от ТСР, ставки и налоги — в долях';
  const out = [{ title: 'Лог-линеаризованная система', note, groups: [{ rows }] }];
  // функции политики
  const pol = govPolicy(s);
  if (pol) {
    const stSym = { K: `${k}_t`, A: '\\hat A_t', G: share ? `${GH}_{t-1}` : `${GH}_t`,
      '\\tau^k': s.lump ? tk : '\\Delta\\tau^k_{t-1}', '\\tau^n': s.lump ? tn : '\\Delta\\tau^n_{t-1}', d: '\\hat d_t' };
    const line = (lhs, X, key) => ({
      tex: `${lhs}=${pol.states.map((st, j) => `${j ? '+' : ''}\\eta_{${X}${st}}${stSym[st]}`).join('')}`,
      num: `${lhs}=${pol.states.map((st, j) => term(pol.coef[st][key], stSym[st], j === 0)).join('') || '0'}` });
    const prow = [
      { label: 'Потребление', ...line(`${c}_t`, 'C', 'C') },
      { label: 'Капитал', ...line(`${k}_{t+1}`, 'K', 'K') },
      { label: 'Часы', ...line('\\hat N_t', 'N', 'N') },
      ...(share ? [{ label: 'Госрасходы', ...line(`${GH}_t`, 'G', 'G') }] : []),
      ...(!s.lump ? [{ label: 'Налог на капитал', ...line(tk, '\\tau^k', 'tk') }, { label: 'Налог на труд', ...line(tn, '\\tau^n', 'tn') },
        { label: 'Долг', ...line('\\hat d_{t+1}', 'd', 'd') }] : []),
    ];
    out.push({ title: 'Функции политики', groups: [{ rows: prow }] });
  }
  return out;
}

// ───────────────────────────── Стационар / ТСР ─────────────────────────────

export function steadyTable(s, res) {
  const { mode, hasG, S, G, dep } = names(s);
  const ss0 = res?.ss0 || steady(s), ssF = res?.ssF || ss0;
  const [kS, yS, cS, iS] = [S('K', 'k'), S('Y', 'y'), S('C', 'c'), S('I', 'i')];
  const wS = hasG ? '\\tilde w^*' : 'w^*';
  const kap = `\\dfrac{${kS}}{N^*}`, cN = `\\dfrac{${cS}}{N^*}`;
  const e = mode === 'eff' ? ' на эфф. работника' : mode === 'pc' ? ' на душу' : '';
  const rows = [
    { sym: 'A^*', name: 'технология', key: 'A', tex: '1' },
    { sym: 'r^*', name: 'ставка процента', key: 'r', pct: true, tex: G ? `\\dfrac{${G}}{\\beta}-1` : '\\dfrac{1}{\\beta}-1' },
    { sym: kap, name: 'капитал на единицу труда', key: 'kap', tex: '\\left(\\dfrac{\\alpha}{r^*+\\delta}\\right)^{\\frac{1}{1-\\alpha}}' },
    { sym: wS, name: `зарплата${hasG ? ' на эфф. единицу труда' : ''}`, key: 'w', tex: `(1-\\alpha)\\left(${kap}\\right)^{\\alpha}` },
    { sym: cN, name: 'потребление на единицу труда', key: 'cN', tex: `\\left(${kap}\\right)^{\\alpha}-${dep}${kap}` },
    { sym: 'N^*', name: 'часы', key: 'N', tex: isLeis(s) ? `\\dfrac{${wS}}{${wS}+\\theta ${cS}/N^*}` : `\\left(\\dfrac{${wS}}{\\theta ${cS}/N^*}\\right)^{\\frac{1}{1+\\chi}}` },
    { sym: kS, name: mode === 'eff' ? 'капиталовооружённость на эфф. работника' : mode === 'pc' ? 'капиталовооружённость' : 'капитал', key: 'k', tex: `${kap}N^*` },
    { sym: yS, name: `выпуск${e}`, key: 'y', tex: `\\left(${kap}\\right)^{\\alpha}N^*` },
    { sym: cS, name: `потребление${e}`, key: 'c', tex: `${cN}N^*` },
    { sym: iS, name: `инвестиции${e}`, key: 'i', tex: `${dep}${kS}` },
    { sym: `\\dfrac{${kS}}{${yS}}`, name: 'капиталоёмкость выпуска (кварталов)', key: 'KY', tex: `\\left(${kap}\\right)^{1-\\alpha}` },
  ];
  if (s.gov) govRows(s, rows, { G, dep, kap, wS, yS, cS });
  if (s.cb) cbRows(s, rows, { wS, cS });
  const v = (ss, r) => (r.pct ? `${(100 * ss[r.key]).toFixed(2)}%` : fmt(ss[r.key], 3));
  return rows.map((r) => ({ ...r, before: v(ss0, r), after: v(ssF, r), value: ss0[r.key] }));
}

// Строки таблицы стационара с центральным банком: часы с реальными остатками (при σ ≠ 1 — неявное уравнение), инфляция,
// номинальная ставка, реальные остатки
function cbRows(s, rows, { wS, cS }) {
  const money = s.rule === 'money', at = rows.findIndex((r) => r.key === 'r') + 1;
  if (!isLog1(s)) Object.assign(rows.find((r) => r.key === 'N'), { eq: true, tex: `\\theta (N^*)^{\\chi}=${wS}(${cS})^{-\\sigma}(m^*)^{b(1-\\sigma)}` });
  rows.splice(at, 0,
    { sym: '\\pi^*', name: money ? 'инфляция' : 'цель по инфляции', key: 'pi', pct: true, tex: money ? '\\mu^*' : '\\pi^*' },
    { sym: '\\mu^*', name: 'темп роста денежной массы', key: 'mu', pct: true, tex: money ? '\\mu^*' : '\\pi^*' },
    { sym: 'i^*', name: 'номинальная ставка', key: 'iN', pct: true, tex: '\\dfrac{1+\\pi^*}{\\beta}-1' });
  rows.push({ sym: 'm^*', name: 'реальные остатки', key: 'm', tex: `b${cS}\\dfrac{1+i^*}{i^*}` });
}

// Строки таблицы стационара с государством: ставки, часы и потребление с налогами и госрасходами, сами расходы, налоги, долг
function govRows(s, rows, { G, dep, kap, wS, yS, cS }) {
  const { Gs } = names(s), dis = s.distort, share = s.gProc === 'share' || !s.lump, one = G || '1';
  const set = (key, patch) => Object.assign(rows.find((r) => r.key === key), patch);
  const tw = dis ? '(1-\\tau^n)' : '';
  set('r', { tex: dis ? `\\dfrac{${one}/\\beta-1+\\delta}{1-\\tau^k}-\\delta` : `\\dfrac{${one}}{\\beta}-1` });
  set('cN', { tex: share ? `(1-\\omega)\\left(${kap}\\right)^{\\alpha}-${dep}${kap}` : `\\left(${kap}\\right)^{\\alpha}-${dep}${kap}-\\dfrac{${Gs}^*}{N^*}` });
  // при заданном уровне G* часы — корень уравнения «труд — досуг» в стационаре (с логарифмом досуга — явно)
  const cN0 = `\\left(${kap}\\right)^{\\alpha}-${dep}${kap}`;
  if (share) set('N', { tex: isLeis(s) ? `\\dfrac{${tw}${wS}}{${tw}${wS}+\\theta ${cS}/N^*}` : `\\left(\\dfrac{${tw}${wS}}{\\theta ${cS}/N^*}\\right)^{\\frac{1}{1+\\chi}}` });
  else set('N', isLeis(s) ? { tex: `\\dfrac{${tw}${wS}+\\theta ${Gs}^*}{${tw}${wS}+\\theta\\left(${cN0}\\right)}` }
    : { eq: true, tex: `\\theta (N^*)^{\\chi}\\left[\\left(${cN0}\\right)N^*-${Gs}^*\\right]=${tw}${wS}` });
  const at = rows.findIndex((r) => r.key === 'r');
  rows.splice(at, 0, { sym: 'R^*', name: 'ставка по долгу', key: 'R', pct: true, tex: `\\dfrac{${one}}{\\beta}-1` });
  rows.push({ sym: `${Gs}^*`, name: 'госрасходы', key: 'gS', tex: share ? `\\omega ${yS}` : `${Gs}^*` });
  rows.push({ sym: '\\omega', name: 'доля госрасходов в выпуске', key: 'omega',
    tex: s.lump ? (share ? '\\omega' : `\\dfrac{${Gs}^*}{${yS}}`)
      : `\\alpha\\tau^k+(1-\\alpha)\\tau^n-${G ? `${G}` : ''}\\left(\\dfrac{1}{\\beta}-1\\right)\\dfrac{D^*}{Y^*}` });
  // заданные величины: справа — та же величина
  if (dis) rows.push({ sym: '\\tau^k', name: 'налог на капитал', key: 'tk', pct: true, tex: '\\tau^k' }, { sym: '\\tau^n', name: 'налог на труд', key: 'tn', pct: true, tex: '\\tau^n' });
  if (!s.lump) rows.push({ sym: '\\dfrac{D^*}{Y^*}', name: 'долг к ВВП', key: 'DY', tex: '\\dfrac{D^*}{Y^*}' });
}

// ───────────────────────────── Сходимость и ТСР ─────────────────────────────

export function extraBlocks(s) {
  return [{ ...convergenceBlock(s), inSS: true }];
}

function convergenceBlock(s) {
  const { mode, C, K, Y, I } = names(s), ss = steady(s), H = s.horizon;
  const P = validate(s).length ? null : pathFrom(s, s.k0, 0, H + 150);
  const color = tc('#3d8acb'), HL = tc('#7c62d8');
  const pick = (v, f = (x) => x) => (P ? Array.from({ length: H + 1 }, (_, j) => [j, f(P[v][j])]) : []);
  const mk = (title, sym, data, hl, unit) => {
    const hh = data.length ? halfLife(data, hl, true) : null;
    return { title, sym, unit, series: [{ label: `$${sym}$`, data, color, width: 2.6 }],
      opts: { xLabel: 't', xmin: 0, xmax: H, discrete: true, hlines: [{ y: hl, color: tc('#7d7ca5') }], marksOnAxis: true,
        vlines: hh ? [{ x: hh.x, yTo: hh.y, color: HL, dots: true, label: `t_{1/2}=${fmtTex(hh.x, 0)}` }] : [] } };
  };
  const e = mode === 'eff' ? ' на эфф. работника' : mode === 'pc' ? ' на душу' : '';
  return {
    title: 'Сходимость к стационару',
    legend: [{ label: `траектория из $${K}_0 = ${fmtTex(s.k0, 3)}$`, color }, { label: 'стационарное значение', color: tc('#7d7ca5'), dash: true },
      { label: 'период полусходимости', color: HL, dots: true }],
    charts: [
      mk(mode === 'eff' ? 'Капиталовооружённость на эфф. работника' : mode === 'pc' ? 'Капиталовооружённость' : 'Капитал', `${K}_t`, pick('k'), ss.k, ''),
      mk(`Выпуск${e}`, `${Y}_t`, pick('y'), ss.y, ''),
      mk(`Потребление${e}`, `${C}_t`, pick('c'), ss.c, ''),
      mk(`Инвестиции${e}`, `${I}_t`, pick('i'), ss.i, ''),
      mk('Часы', 'N_t', pick('N'), ss.N, ''),
      mk(s.version === 'centralized' ? 'Отдача от капитала' : 'Ставка процента', 'r_t', pick('r', (x) => 100 * x), 100 * ss.r, '%'),
    ],
  };
}

// Блок ТСР: с ТП — величины на работника, только с ростом населения — агрегаты
export function ssCharts(s, res, scale = 'log') {
  const { mode, hasG, K } = names(s);
  if (mode === 'agg' || validate(s).length) return null;
  const ss = steady(s), H = s.horizon;
  const P = pathFrom(s, s.k0, 0, H + 150);
  const tr = (j) => (hasG ? Math.pow(1 + s.g, j) : Math.pow(1 + s.n, j));   // с ТП — тренд E_t, иначе — L_t
  const color = tc('#3d8acb'), BG = tc('#7d7ca5');
  const cen = s.version === 'centralized';
  const mk = (title, sym, key) => ({ title, sym, unit: '',
    series: [{ label: 'ТСР', data: Array.from({ length: H + 1 }, (_, j) => [j, ss[key] * tr(j)]), color: BG, width: 2, dash: [6, 4] },
      { label: `$${sym}$`, data: P ? Array.from({ length: H + 1 }, (_, j) => [j, P[key][j] * tr(j)]) : [], color, width: 2.6 }],
    opts: { xLabel: 't', xmin: 0, xmax: H, ymin: scale === 'log' ? undefined : 0, log: scale === 'log', discrete: true, marksOnAxis: true } });
  const charts = hasG
    ? [mk('Капиталовооружённость', 'k_t', 'k'), mk('Выпуск на работника', 'y_t', 'y'), mk('Потребление на работника', 'c_t', 'c'),
      mk(cen ? 'Предельный продукт труда' : 'Зарплата', cen ? 'A_tF^{\\prime}_N' : 'w_t', 'w')]
    : [mk('Капитал', 'K_t', 'k'), mk('Выпуск', 'Y_t', 'y'), mk('Потребление', 'C_t', 'c'), mk('Инвестиции', 'I_t', 'i')];
  return {
    scaleToggle: true,
    legend: [{ label: 'ТСР', color: BG, dash: true }, { label: `путь из $${K}_0$`, color }],
    charts,
  };
}

// G* по умолчанию: как G*/Y* = ω = 0.1424 в стационаре без подоходных налогов (калибровка лекции)
defaults.Gss = +(defaults.omega * steady({ ...defaults, gov: true, gProc: 'share', lump: true, distort: false }).y).toFixed(4);
