// Модель RBC: числа из лекции (стационар, отклики при разных ρ), точность нелинейного решения,
// тренды (слайд «Отклики с трендами и без») и блоки страницы.
import assert from 'node:assert/strict';
import { defaults, controls, normalize, solve, steady, policy, steadyTable, systemBlocks, extraBlocks, ssCharts, chartSpecs, formulas } from '../site/assets/js/models/rbc.js';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`);
const run = (o = {}) => { const r = solve({ ...defaults, ...o }); assert.ok(r.ok, JSON.stringify(o) + r.errors); return r; };
const argmax = (a) => a.indexOf(Math.max(...a));

// 1. Стационарное состояние в числах (α = 1/3, β = 0.99, δ = 0.025, θ = 4, χ = 1)
{
  const ss = steady(defaults);
  near(ss.r, 0.0101, 5e-5, 'r*'); near(ss.r + defaults.delta, 0.0351, 5e-5, 'r* + δ');
  near(ss.kap, 29.26, 5e-3, 'K*/N*'); near(ss.w, 2.05, 5e-3, 'w*'); near(ss.cN, 2.35, 5e-3, 'C*/N*'); near(ss.N, 0.47, 5e-3, 'N*');
  near(ss.y, 1.44, 5e-3, 'Y*'); near(ss.c, 1.10, 5e-3, 'C*'); near(ss.i, 0.34, 5e-3, 'I*'); near(ss.KY, 9.5, 5e-2, 'K*/Y*');
}

// 2. Отклики на шок технологии 1% при ρ = 0.95 (лог-линейная модель, как в лекции)
{
  const r = run();
  const I = r.irf;
  near(I.A[0], 1, 1e-12, 'Â_0'); near(I.k[0], 0, 1e-12, 'K̂_0 задан');
  near(I.y[0], 1.31, 5e-3, 'Ŷ_0'); near(I.N[0], 0.46, 5e-3, 'N̂_0'); near(I.w[0], 0.85, 5e-3, 'ŵ_0'); near(I.i[0], 4.3, 5e-2, 'Î_0');
  near(I.y[0], I.A[0] + (2 / 3) * I.N[0], 1e-9, 'Ŷ_0 = Â_0 + (1−α)N̂_0');
  assert.equal(argmax(I.k), 20, 'пик капитала — около 20-го квартала');
  assert.equal(argmax(I.c), 14, 'пик горба потребления — 14-й квартал');
  assert.equal(I.r.findIndex((v) => v < 0), 15, 'Δr < 0 с 15-го квартала');
  near(I.r[0], 0.046, 1e-3, 'Δr_0 (п. п.)');
}

// 3. Временный и почти постоянный шок; смена знака Δr_1
{
  const r0 = run({ rho: 0 }).irf;
  near(r0.N[0], 0.69, 5e-3, 'ρ = 0: N̂_0'); near(r0.i[0], 5.9, 5e-2, 'ρ = 0: Î_0'); near(r0.c[0], 0.09, 5e-3, 'ρ = 0: Ĉ_0');
  assert.ok(r0.N[1] < 0, 'ρ = 0: уже в t = 1 часы ниже нормы');
  const r1 = run({ rho: 0.999 }).irf;
  near(r1.c[0], 0.66, 6e-3, 'ρ = 0.999: Ĉ_0'); near(r1.N[0], 0.26, 5e-3, 'ρ = 0.999: N̂_0'); near(r1.i[0], 2.8, 5e-2, 'ρ = 0.999: Î_0');
  const flip = [...Array(30).keys()].map((j) => j / 100).find((rho) => run({ rho }).irf.r[1] > 0);
  near(flip, 0.08, 1e-9, 'Δr_1 меняет знак при ρ ≈ 0.08');
  for (const rho of [0, 0.5, 0.95, 0.999]) assert.ok(run({ rho }).irf.N[0] > 0, `часы в момент шока растут при ρ = ${rho}`);
}

// 4. Функции политики: устойчивость и связь с часами
{
  const p = policy(defaults);
  assert.ok(Math.abs(p.KK) < 1, 'η_KK — устойчивый корень');
  near(p.NK, (defaults.alpha - p.cK) / (defaults.chi + defaults.alpha), 1e-12, 'η_NK');
  near(p.NA, (1 - p.cA) / (defaults.chi + defaults.alpha), 1e-12, 'η_NA');
}

// 5. Нелинейное решение: точные уравнения выполняются, при шоке 1% близко к лог-линейному
for (const variant of ['base', 'tp']) for (const shockTarget of ['tfp', 'k']) {
  const o = { variant, shockTarget, shockSize: shockTarget === 'tfp' ? 1 : -10, tHat: 2 };
  const nl = run({ ...o, method: 'nonlinear' }), li = run({ ...o, method: 'linear' });
  const E = nl.eff, ss = nl.ss0, s = { ...defaults, ...o }, G = ss.G;
  for (let j = 2; j < 38; j++) {
    const A = nl.levels.A[j], N = nl.levels.N[j];
    near(E.y[j], A * E.k[j] ** s.alpha * N ** (1 - s.alpha), 1e-10, 'производство');
    near(G * E.k[j + 1], E.i[j] + (1 - s.delta) * E.k[j], 1e-10, 'накопление капитала');
    near(s.theta * N ** s.chi, E.w[j] / E.c[j], 1e-9, '«труд — досуг»');
    near(G * E.c[j + 1], s.beta * (1 + nl.levels.r[j + 1] / 100) * E.c[j], 1e-9, 'уравнение Эйлера');
  }
  const tol = shockTarget === 'tfp' ? 0.07 : 0.6;
  for (const v of ['c', 'k', 'y', 'N']) for (let j = 0; j <= 40; j++) near(nl.irf[v][j], li.irf[v][j], tol, `${variant} ${shockTarget}: нелинейное ≈ лог-линейное (${v}, t=${j})`);
}

// 6. С трендами и без: при β под ту же r* отклонения от ТСР почти совпадают (≤ 0.013 п. п. в лекции)
{
  const n = 0.0025, g = 0.0055;
  const b = run().irf;
  const t = run({ variant: 'both', n, g, beta: 0.99 * (1 + n) * (1 + g) }).irf;
  let dmax = 0;
  for (const v of ['c', 'N', 'y']) for (let j = 0; j <= 40; j++) dmax = Math.max(dmax, Math.abs(t[v][j] - b[v][j]));
  assert.ok(dmax < 0.02, `тренды почти не меняют отклики: ${dmax}`);
}

// 7. Блоки страницы: лог-линейная система, сходимость, ТСР
{
  const [lin, pf] = systemBlocks(defaults);
  assert.equal(pf.title, 'Функции политики', 'функции политики — отдельный блок');
  assert.equal(pf.groups[0].rows.length, 3, 'функции политики: потребление, капитал, часы');
  assert.deepEqual(systemBlocks({ ...defaults, method: 'nonlinear' }), [], 'у нелинейного решателя лог-линейной системы нет');
  assert.equal(lin.groups[0].rows.length, 8, 'лог-линейная система — 8 уравнений');
  assert.equal(formulas(defaults).system.length, 8, 'уравнения динамики — 8 уравнений');
  assert.equal(formulas({ ...defaults, version: 'centralized' }).system.length, 6, 'у планировщика — 6 уравнений');
  const [cv] = extraBlocks(defaults);
  assert.ok(cv.inSS && cv.charts.length === 6, 'сходимость к стационару: 6 графиков');
  const k = cv.charts[0].series[0].data;
  near(k[0][1], defaults.k0, 1e-12, 'путь начинается в K_0');
  assert.ok(k[40][1] > k[0][1] && k[40][1] < steady(defaults).k, 'капитал растёт к K*');
  assert.equal(ssCharts(defaults), null, 'без трендов ТСР — стационар, графиков сходимости к ТСР нет');
  const sc = ssCharts({ ...defaults, variant: 'both' });
  assert.equal(sc.charts.length, 4, 'сходимость к ТСР: k, y, c, w');
  const ssT = steady({ ...defaults, variant: 'both' });
  near(sc.charts[0].series[0].data[10][1], ssT.k * 1.0055 ** 10, 1e-9, 'ТСР: k̃* E_t');
  const rows = steadyTable({ ...defaults, variant: 'both' });
  near(rows.find((r) => r.key === 'r').value, (1.0025 * 1.0055) / 0.99 - 1, 1e-12, 'r* с трендами — точный множитель (1+n)(1+g)');
  const specs = chartSpecs(defaults).map((x) => x.id);
  assert.deepEqual(specs, ['A', 'y', 'c', 'i', 'N', 'k', 'w', 'r'], 'порядок графиков как в лекции');
}

// 8. Ограничение по часам
{
  const r = solve({ ...defaults, shockTarget: 'tfp', shockSize: 300, method: 'linear' });
  assert.ok(!r.ok && /N_t/.test(r.errors[0]), 'часы выше 1 — понятная ошибка');
}

// 9. Тренды по отдельности: рост населения, трудосберегающий ТП, оба
{
  near(steady({ ...defaults, variant: 'n' }).r, 1.0025 / 0.99 - 1, 1e-12, 'r* с ростом населения');
  near(steady({ ...defaults, variant: 'tp' }).r, 1.0055 / 0.99 - 1, 1e-12, 'r* с ТП');
  const scN = ssCharts({ ...defaults, variant: 'n' });
  assert.deepEqual(scN.charts.map((c) => c.sym), ['K_t', 'Y_t', 'C_t', 'I_t'], 'только рост населения: ТСР агрегатов');
  near(scN.charts[0].series[0].data[10][1], steady({ ...defaults, variant: 'n' }).k * 1.0025 ** 10, 1e-9, 'ТСР: k* L_t');
  const scG = ssCharts({ ...defaults, variant: 'tp' });
  near(scG.charts[0].series[0].data[10][1], steady({ ...defaults, variant: 'tp' }).k * 1.0055 ** 10, 1e-9, 'ТСР: k̃* E_t');
  const F = formulas({ ...defaults, variant: 'n' });
  assert.ok(F.system[0].tex.startsWith('(1+n)c_{t+1}'), 'на душу: Эйлер с (1+n) и строчными буквами');
  assert.ok(/\(1\+g\)\\tilde c_\{t\+1\}/.test(formulas({ ...defaults, variant: 'tp' }).system[0].tex), 'с ТП: (1+g) и тильда');
  const ag = formulas(defaults).dec.map((g) => g.agent);
  assert.ok(!ag.includes('Рынки'), 'блока «Рынки» нет');
  assert.deepEqual(ag.slice(-2), ['Балансовые соотношения', 'Экзогенные процессы'], 'балансовые соотношения перед экзогенными процессами');
  for (const variant of ['n', 'tp', 'both']) run({ variant, method: 'nonlinear' });
}

// 10. Шоки параметров: точные уравнения с параметрами во времени, новый стационар при перманентном шоке
for (const tg of ['beta', 'theta', 'chi', 'delta']) for (const per of ['permanent', 'temporary']) for (const tempMode of ['ar', 'fixed']) {
  if (per === 'permanent' && tempMode === 'fixed') continue;
  const size = { beta: 0.002, theta: 0.4, chi: 0.5, delta: 0.005 }[tg];
  const o = { shockTarget: tg, shockSize: size, shockPersistence: per, tempMode, tHat: 2, horizon: 200 };
  const nl = run({ ...o, method: 'nonlinear' }), li = run({ ...o, method: 'linear' });
  const s = { ...defaults, ...o }, E = nl.eff, Lv = nl.levels;
  const pAt = (j) => Lv.par[j];
  const par = (j, key) => (key === tg ? pAt(j) : s[key]);
  for (let j = 2; j < 60; j++) {
    near(s.theta === par(j, 'theta') ? s.theta * Lv.N[j] ** par(j, 'chi') : par(j, 'theta') * Lv.N[j] ** par(j, 'chi'), E.w[j] / E.c[j], 1e-9, `${tg}: «труд — досуг»`);
    near(E.k[j + 1], E.i[j] + (1 - par(j, 'delta')) * E.k[j], 1e-10, `${tg}: накопление`);
    near(E.c[j + 1], par(j, 'beta') * (1 + Lv.r[j + 1] / 100) * E.c[j], 1e-9, `${tg}: Эйлер с β_t и δ_{t+1}`);
    near(Lv.r[j] / 100 + par(j, 'delta'), (s.alpha * E.y[j]) / E.k[j], 1e-10, `${tg}: спрос на капитал`);
  }
  if (per === 'permanent') {
    near(E.k[200] / nl.ssF.k, 1, 2e-3, `${tg}: нелинейное решение приходит в новый стационар`);
    // лог-линейное решение — в стационар лог-линейной системы ≈ ln(k*_new/k*)
    near(li.irf.k[200] / 100, Math.log(nl.ssF.k / nl.ss0.k), 0.3 * Math.abs(Math.log(nl.ssF.k / nl.ss0.k)) + 1e-4, `${tg}: лог-линейное → новый стационар`);
  } else {
    // при малом шоке нелинейное и лог-линейное решения совпадают с точностью до второго порядка
    const sm = { ...o, shockSize: size / 100 }, a1 = run({ ...sm, method: 'nonlinear' }).irf, b1 = run({ ...sm, method: 'linear' }).irf;
    const m = Math.max(...b1.c.map(Math.abs), ...b1.N.map(Math.abs));
    for (const v of ['c', 'N', 'k']) for (let j = 0; j <= 60; j++) near(a1[v][j], b1[v][j], 0.01 * m, `${tg} ${tempMode}: нелинейное ≈ лог-линейное (${v}, t=${j})`);
  }
  assert.ok(chartSpecs(s)[0].id === 'par', `${tg}: график пути параметра`);
}
// малый перманентный шок: стационар лог-линейной системы совпадает с производной точного стационара
for (const tg of ['beta', 'theta', 'chi', 'delta']) {
  const h = { beta: 1e-6, theta: 1e-5, chi: 1e-5, delta: 1e-6 }[tg];
  const r = run({ shockTarget: tg, shockSize: h, shockPersistence: 'permanent', horizon: 200 });
  for (const v of ['k', 'c']) near(r.irf[v][200] / 100, Math.log(r.ssF[v] / r.ss0[v]), 2e-3 * Math.abs(Math.log(r.ssF[v] / r.ss0[v])) + 1e-12, `${tg}: стационар лог-линейной системы (${v})`);
}

// 9. Полезность с логарифмом досуга: ln C + θ ln(1 − N)
{
  const L = { utility: 'leis', theta: 1 }, ss = steady({ ...defaults, ...L });
  near(L.theta * ss.c / (1 - ss.N), ss.w, 1e-12, 'стационар: θC/(1−N) = w');
  const p = policy({ ...defaults, ...L }, ss), e = ss.N / (1 - ss.N);
  near(p.NK, (defaults.alpha - p.cK) / (e + defaults.alpha), 1e-12, 'η_NK с N*/(1−N*) вместо χ');
  for (const shockTarget of ['tfp', 'k', 'theta', 'beta']) {
    const o = { ...L, shockTarget, shockSize: { tfp: 1, k: -10, theta: 0.05, beta: 0.002 }[shockTarget], tHat: 2 };
    const nl = run({ ...o, method: 'nonlinear' }), E = nl.eff, Lv = nl.levels;
    for (let j = 2; j < 38; j++) near((shockTarget === 'theta' ? Lv.par[j] : 1) * E.c[j] / (1 - Lv.N[j]), E.w[j], 1e-9, `логарифм досуга, ${shockTarget}: «труд — досуг»`);
    const sm = { ...o, shockSize: o.shockSize / 100 }, a1 = run({ ...sm, method: 'nonlinear' }).irf, b1 = run({ ...sm, method: 'linear' }).irf;
    const m = Math.max(...b1.c.map(Math.abs), ...b1.N.map(Math.abs));
    for (const v of ['c', 'N', 'k']) for (let j = 0; j <= 40; j++) near(a1[v][j], b1[v][j], 0.01 * m, `логарифм досуга, ${shockTarget}: нелинейное ≈ лог-линейное (${v}, t=${j})`);
  }
  // эластичность Фриша (1 − N*)/N* > 1/χ = 1 при близких N*: часы реагируют сильнее
  assert.ok(run({ ...L }).irf.N[0] > run().irf.N[0], 'логарифм досуга: часы реагируют сильнее');
}
// 10. Шоки состояния E и L: детрендированный k̃ сдвигается на 1/(1+φ), агрегатный K не скачет, уровень E (L) остаётся сдвинутым
for (const [tg, variant] of [['E', 'tp'], ['L', 'n'], ['E', 'both'], ['L', 'both']]) for (const method of ['linear', 'nonlinear']) {
  const r = run({ variant, method, shockTarget: tg, shockSize: 20, tHat: 3, horizon: 200 });
  near(r.irf.k[3], -100 * Math.log(1.2), 1e-6, `k̃ в t̂ после шока на ${tg} (${variant}, ${method})`);
  near(r.irf[tg][3], 20, 1e-9, `${tg}′ = 1.2 ${tg}`); near(r.irf[tg][2], 0, 1e-12, 'до шока на тренде'); near(r.irf[tg].at(-1), 20, 1e-9, 'уровень остаётся сдвинутым');
  near(r.agg.k[3] / r.baseAgg.k[3], 1, 1e-9, 'агрегатный K в t̂ не скачет');
  near(r.irf.k.at(-1), 0, 1e-2, 'k̃ возвращается к стационару');
  assert.ok(chartSpecs({ ...defaults, variant, shockTarget: tg }).find((c) => c.id === tg).noIrf === false, 'отклик тренда показывается при шоке на него');
}
{
  // недоступные шоки: без соответствующего тренда выбор сбрасывается на TFP
  assert.equal(solve({ ...defaults, variant: 'base', shockTarget: 'E' }).ok, true);
  const ids = (variant) => controls.find((c) => c.id === 'shockTarget').options({ ...defaults, variant }).map((o) => o.v);
  assert.ok(!ids('base').includes('E') && !ids('base').includes('L'), 'без трендов нет шоков E и L');
  assert.ok(ids('tp').includes('E') && !ids('tp').includes('L') && ids('n').includes('L') && !ids('n').includes('E'), 'E — при ТП, L — при росте населения');
  const st = normalize({ ...defaults, variant: 'base', shockTarget: 'E' }, 'variant');
  assert.equal(st.shockTarget, 'tfp');
}
// 11. Шоки темпов роста n и g (при трендах): лог-линейное решение совпадает с нелинейным до второго порядка,
//     а шок в t̂ = 0 даёт тот же путь, что модель с новым темпом роста, стартующая из старого стационара
for (const [variant, tg] of [['n', 'n'], ['tp', 'g'], ['both', 'n'], ['both', 'g']]) {
  const out = {};
  for (const method of ['linear', 'nonlinear']) out[method] = run({ method, variant, shockTarget: tg, shockSize: 0.0005, shockPersistence: 'permanent', tHat: 3 });
  let md = 0, mx = 0;
  for (const v of ['c', 'k', 'y', 'i', 'N']) for (let j = 0; j < 40; j++) { md = Math.max(md, Math.abs(out.linear.irf[v][j] - out.nonlinear.irf[v][j])); mx = Math.max(mx, Math.abs(out.nonlinear.irf[v][j])); }
  assert.ok(md / mx < 1e-2, `лин. и нелин. решения при шоке ${tg} (${variant}): ${md / mx}`);
  const d = 0.003, base = { method: 'nonlinear', variant };
  const a = run({ ...base, shockTarget: tg, shockSize: d, shockPersistence: 'permanent', tHat: 0 });
  const sso = steady({ ...defaults, ...base }), ssn = steady({ ...defaults, ...base, [tg]: defaults[tg] + d });
  const b = run({ ...base, [tg]: defaults[tg] + d, shockTarget: 'k', shockSize: 100 * (sso.k / ssn.k - 1), tHat: 0 });
  for (const v of ['c', 'k', 'y', 'i']) for (let j = 0; j < 40; j++) assert.ok(Math.abs(a.eff[v][j] - b.eff[v][j]) < 1e-9, `шок ${tg} в t̂=0 = модель с новым темпом (${variant}, ${v}, ${j})`);
  const e = run({ ...base, shockTarget: tg, shockSize: d, shockPersistence: 'permanent', tHat: 5 });
  assert.ok(Math.abs(e.irf[tg === 'g' ? 'E' : 'L'][5]) < 1e-9 && e.irf[tg === 'g' ? 'E' : 'L'].at(-1) > 0, 'уровень тренда расходится только после t̂');
}
// 12. Государство (лог-линейный solver)
{
  const { govSteady, govLinPath } = await import('../site/assets/js/models/rbc_gov.js');
  // а) без государства — прежний путь кода; с государством и почти нулевыми расходами (ω → 0) отклики совпадают со старым решением
  let worst = 0;
  for (const tg of ['tfp', 'k', 'beta', 'theta', 'delta', 'n', 'g', 'E', 'L']) for (const variant of ['base', 'both']) for (const per of ['permanent', 'temporary']) {
    if ((tg === 'n' || tg === 'g' || tg === 'E' || tg === 'L') && variant === 'base') continue;
    const sz = { tfp: 1, k: -10, beta: 0.002, theta: 0.4, delta: 0.005, n: 0.002, g: 0.002, E: 10, L: 10 }[tg];
    const o = { shockTarget: tg, shockSize: sz, variant, shockPersistence: per, tHat: 3, horizon: 60 };
    const A = run(o), B = run({ ...o, gov: true, gProc: 'share', omega: 1e-9 });
    for (const v of ['c', 'k', 'y', 'i', 'N', 'r', 'E', 'L']) for (let j = 0; j <= 60; j++) worst = Math.max(worst, Math.abs(A.irf[v][j] - B.irf[v][j]));
  }
  assert.ok(worst < 1e-6, `с государством при ω → 0 отклики как без него: ${worst}`);

  // б) числа лекции «Правительство в модели RBC»: α = 1/3, β = 0.99, δ = 0.025, θ = 4, χ = 1, G*/Y* = 0.1424 («G* fixed»)
  const G = { gov: true, gProc: 'level', horizon: 60 };
  const g1 = run({ ...G, shockTarget: 'G', shockSize: 1, shockPersistence: 'temporary' });
  near(g1.irf.y[0], 0.0437, 6e-4, 'выпуск на старте при росте G на 1%');
  near(g1.irf.c[0], -0.09, 5e-3, 'потребление'); near(g1.irf.i[0], -0.19, 6e-3, 'инвестиции'); near(g1.irf.N[0], 0.07, 5e-3, 'часы');
  near(steady({ ...defaults, ...G }).omega, 0.1424, 5e-5, 'G*/Y* по умолчанию');
  // мультипликаторы (импульсный, интегральный с дисконтом β^j) при разной персистентности
  const mult = (o) => {
    const s = { ...defaults, ...G, ...o }, b = { beta: s.beta, theta: s.theta, chi: s.chi, delta: s.delta, n: 0, g: 0, gm: 1, tk: s.distort ? s.tauK : 0, tn: s.distort ? s.tauN : 0 };
    const ss = govSteady(s, b, b), z = { A: 0, th: 0, dchi: 0, dd: 0, bh: 0, gh: 0, gs: 0, tks: 0, tns: 0, ek: 0, en: 0 };
    const X = govLinPath(s, ss, b, 1500, { k: 0, d: 0, g: 0, tk: 0, tn: 0 }, (q) => ({ ...z, eg: q === 0 ? 0.01 : 0 }));
    let ny = 0, ng = 0;
    for (let q = 0; q <= 1500; q++) { const f = Math.pow(1 + ss.R, -q); ny += f * X.y[q] * ss.y; ng += f * X.g[q] * ss.gS; }
    return [X.y[0] * ss.y / (X.g[0] * ss.gS), ny / ng];
  };
  for (const [rhoG, imp, int] of [[0.7, 0.09, -0.21], [0.95, 0.31, 0.19], [0.99, 0.49, 0.53]]) {
    const [m1, m2] = mult({ rhoG });
    near(m1, imp, 0.01, `импульсный мультипликатор при ρ_g = ${rhoG}`); near(m2, int, 0.01, `интегральный при ρ_g = ${rhoG}`);
  }
  // подоходные налоги при паушальных: шок налога на 1 п. п.
  const tk = run({ ...G, distort: true, shockTarget: 'tauK', shockSize: 0.01, shockPersistence: 'temporary' });
  near(tk.irf.i[0], -1.1, 0.03, 'инвестиции при шоке налога на капитал'); near(tk.irf.c[0], 0.2, 0.02, 'потребление');
  const tn = run({ ...G, distort: true, shockTarget: 'tauN', shockSize: 0.01, shockPersistence: 'temporary' });
  near(tn.irf.N[0], -0.8, 0.03, 'часы при шоке налога на труд'); near(tn.irf.y[0], -0.5, 0.05, 'выпуск'); near(tn.irf.i[0], -2.1, 0.03, 'инвестиции');
  // без паушальных налогов: D*/Y* = 2.4, γ = 0.025, ρ_k = ρ_n = 0.9 ⇒ ω = 0.1424
  const NL = { ...G, lump: false, distort: true, horizon: 200 };
  near(steady({ ...defaults, ...NL }).omega, 0.1424, 5e-5, 'ω из бюджета при D*/Y* = 2.4');
  const ng = run({ ...NL, shockTarget: 'G', shockSize: 1, shockPersistence: 'temporary' });
  const dmax = Math.max(...ng.irf.d);
  near(dmax / 2.4, 0.9, 0.01, 'максимум долга, % от D*'); assert.equal(ng.irf.d.indexOf(dmax), 38, 'максимум долга — на 38-й квартал');
  near(Math.max(...ng.irf.tn), 0.055, 0.001, 'рост налогов, п. п.');
  assert.ok(ng.irf.y[11] > 0 && ng.irf.y[12] < 0, 'выпуск ниже базового с 12-го квартала');
  const [m1, m2] = mult({ lump: false, distort: true });
  near(m1, 0.29, 0.01, 'импульсный мультипликатор без паушальных налогов'); near(m2, -1.26, 0.01, 'интегральный без паушальных налогов');
  near(Math.min(...run({ ...NL, shockTarget: 'tauK', shockSize: 0.01, shockPersistence: 'temporary' }).irf.d) / 2.4, -1.4, 0.03, 'долг при шоке налога на капитал');
  near(Math.min(...run({ ...NL, shockTarget: 'tauN', shockSize: 0.01, shockPersistence: 'temporary' }).irf.d) / 2.4, -2.1, 0.04, 'долг при шоке налога на труд');

  // в) перманентный шок: путь сходится к новому стационару
  for (const o of [{ shockTarget: 'G', shockSize: 5 }, { distort: true, shockTarget: 'tauK', shockSize: 0.02 }, { gProc: 'share', shockTarget: 'G', shockSize: 5 }]) {
    const r = run({ ...G, ...o, shockPersistence: 'permanent', horizon: 200, tHat: 0 });
    for (const v of ['k', 'c', 'y', 'N']) near(r.irf[v].at(-1) / 100, Math.log(r.ssF[v] / r.ss0[v]), 2e-3 + 0.03 * Math.abs(Math.log(r.ssF[v] / r.ss0[v])), `сходимость ${JSON.stringify(o)} ${v}`);
  }
  // без паушальных налогов долг подстраивается медленно: сходимость к новому стационару — на длинном горизонте
  {
    const s = { ...defaults, gov: true, lump: false, distort: true }, b = { beta: s.beta, theta: s.theta, chi: s.chi, delta: s.delta, n: 0, g: 0, gm: 1, tk: s.tauK, tn: s.tauN };
    const ss = govSteady(s, b, b), ssF = govSteady(s, { ...b, gm: 1.02 }, b);
    const X = govLinPath(s, ss, b, 2000, { k: 0, d: 0, g: 0, tk: 0, tn: 0 }, () => ({ A: 0, th: 0, dchi: 0, dd: 0, bh: 0, gh: 0, gs: Math.log(1.02), tks: 0, tns: 0, eg: 0, ek: 0, en: 0 }));
    near(X.kq[1500], Math.log(ssF.k / ss.k), 0.05 * Math.abs(Math.log(ssF.k / ss.k)), 'без паушальных: капитал → новый стационар');
    near(X.dq[1500], ssF.DY - ss.DY, 0.1 * (ssF.DY - ss.DY), 'без паушальных: долг → новый стационар');
  }

  // г) ограничения и настройки
  const bad = solve({ ...defaults, gov: true, lump: false, distort: true, gamma: 0.005 });
  assert.ok(!bad.ok && bad.errors.some((e) => e.includes('\\gamma')), 'правило с малым γ не стабилизирует долг');
  const s1 = { ...defaults, gov: true, lump: false, distort: false }; normalize(s1, 'distort');
  assert.ok(s1.lump && !s1.distort, 'хотя бы один источник доходов');
  const s2 = { ...defaults, gov: true, method: 'nonlinear', version: 'centralized', distort: true }; normalize(s2);
  assert.ok(s2.method === 'linear' && s2.version === 'decentralized', 'с государством — лог-линейный solver; при подоходных налогах — без планировщика');
  const s3 = { ...defaults, trendG: true }; normalize(s3, 'trendG'); assert.equal(s3.variant, 'tp');
  const s4 = { ...defaults, trendG: true, trendN: true }; normalize(s4, 'trendN'); assert.equal(s4.variant, 'both');
  const s5 = { ...defaults, variant: 'n' }; normalize(s5); assert.ok(s5.trendN && !s5.trendG, 'галочки из варианта');
  const s6 = { ...defaults, shockTarget: 'G' }; normalize(s6); assert.equal(s6.shockTarget, 'tfp', 'без государства шока госрасходов нет');
}

// 13. Центральный банк (лекция «Моделирование центрального банка»): аналитические решения слайдов, дихотомия, принцип Тейлора
{
  const CB = { cb: true, utility: 'money', horizon: 60 };
  const cbRun = (o) => { const st = { ...defaults, ...CB, ...o }; normalize(st); return run(st); };
  const ss = steady({ ...defaults, ...CB });
  const pi = ss.pi, iS = ss.iN, beta = defaults.beta;
  near(iS, (1 + pi) / beta - 1, 1e-14, 'i* = (1+π*)/β − 1');
  near(ss.m, defaults.b * ss.c * (1 + iS) / iS, 1e-12, 'm* = bC*(1+i*)/i*');
  // при σ = 1 реальный стационар — как в RBC
  for (const k of ['k', 'c', 'y', 'N', 'w', 'r']) near(ss[k], steady(defaults)[k], 1e-12, `стационар ${k} как в RBC`);
  // слайд 27: денежный шок 1 п. п. при ρ_μ = 0.9 — точные формулы для M̂, P̂, m̂, Δi и Δπ_0
  for (const rho of [0.9, 0.5, 0]) {
    const r = cbRun({ rule: 'money', rhoMu: rho, shockTarget: 'mu', shockPersistence: 'temporary', shockSize: 0.01 }), I = r.irf, d0 = 0.01;
    for (let t = 0; t <= 30; t++) {
      const dmu = d0 * Math.pow(rho, t);
      const M = (d0 / (1 + pi)) * (1 - Math.pow(rho, t + 1)) / (1 - rho || 1) * (rho ? 1 : 1);
      const P = (d0 / ((1 + pi) * (1 - rho))) * (1 - (iS * Math.pow(rho, t + 1)) / (1 + iS - rho));
      near(I.M[t] / 100, rho ? M : d0 / (1 + pi), 1e-10, `M̂_${t}, ρ_μ=${rho}`);
      near(I.P[t] / 100, P, 1e-10, `P̂_${t}, ρ_μ=${rho}`);
      near(I.m[t] / 100, (-rho * dmu) / ((1 + pi) * (1 + iS - rho)), 1e-10, `m̂_${t}, ρ_μ=${rho}`);
      near(I.iN[t] / 100, (iS * rho * dmu) / (beta * (1 + iS - rho)), 1e-10, `Δi_${t}, ρ_μ=${rho}`);
      near(I.mu[t] / 100, dmu, 1e-12, `Δμ_${t}`);
      for (const v of ['y', 'c', 'N', 'k', 'r']) near(I[v][t], 0, 1e-10, `супернейтральность: ${v}_${t}`);
    }
    near(I.pi[0] / 100, ((1 + iS) / (1 + iS - rho)) * d0, 1e-10, `Δπ_0, ρ_μ=${rho}`);
  }
  // слайд 46: шок правила Тейлора v_0 = 0.25 п. п., ρ_v = 0.5, φ_π = 1.5
  {
    const r = cbRun({ rule: 'taylor', shockTarget: 'v', shockSize: 0.0025, rhoV: 0.5, phiPi: 1.5, phiY: 0 }), I = r.irf;
    for (let t = 0; t <= 30; t++) {
      const v = 0.0025 * Math.pow(0.5, t), den = beta * 1.5 - 0.5;
      near(I.pi[t] / 100, (-beta * v) / den, 1e-10, `Δπ_${t}`);
      near(I.iN[t] / 100, (-0.5 * v) / den, 1e-10, `Δi_${t}`);
      near(I.iN[t] / 100, -iS * (1 + iS) * I.m[t] / 100, 1e-10, `спрос на деньги, t=${t}`);
      for (const k of ['y', 'c', 'N', 'r']) near(I[k][t], 0, 1e-10, `реальные не меняются: ${k}_${t}`);
    }
    near(I.pi[0], -0.2513, 1e-3, 'Δπ_0 ≈ −0.25 п. п.'); near(I.iN[0], -0.127, 1e-3, 'Δi_0 ≈ −0.13 п. п.'); near(I.m[0], 8.25, 1e-2, 'm̂_0 ≈ 8.3%');
  }
  // слайд 44: итерация вперёд при шоке TFP, φ_y = 0.5 — Δπ_t = β Σ (βφ_π)^{−j−1}((1+π*)Δr_{t+j+1} − φ_yŶ_{t+j})
  {
    const r = cbRun({ rule: 'taylor', shockTarget: 'tfp', shockSize: 1, phiPi: 1.5, phiY: 0.5, horizon: 200 }), I = r.irf;
    for (const t of [0, 5, 20]) {
      let sum = 0;
      for (let j = 0; t + j + 1 < I.r.length; j++) sum += Math.pow(beta * 1.5, -j - 1) * ((1 + pi) * I.r[t + j + 1] - 0.5 * I.y[t + j]);
      near(I.pi[t], beta * sum, 1e-8, `итерация вперёд для Δπ_${t}`);
    }
    // реальные отклики — как в RBC при любом φ_y; при φ_y > 0 инфляция падает
    const base = run({ shockTarget: 'tfp', shockSize: 1, horizon: 200 });
    for (const k of ['y', 'c', 'k', 'N', 'r']) I[k].forEach((x, t) => near(x, base.irf[k][t], 1e-9, `реальный блок как в RBC: ${k}_${t}`));
    assert.ok(I.pi[0] < -1 && I.iN[0] < -1, 'при φ_y = 0.5 ставка и инфляция падают');
  }
  // σ = 1: реальный блок совпадает с RBC и при шоках параметров (перманентный β, временный θ) и капитала
  for (const o of [{ shockTarget: 'beta', shockPersistence: 'permanent', shockSize: 0.002 }, { shockTarget: 'theta', shockPersistence: 'temporary', shockSize: 0.4 },
    { shockTarget: 'k', shockSize: -10 }, { shockTarget: 'delta', shockPersistence: 'permanent', shockSize: 0.005 }])
    for (const rule of ['money', 'taylor']) {
      const a = cbRun({ ...o, rule }), b = run({ ...o, horizon: 60 });
      for (const k of ['y', 'c', 'k', 'N', 'r', 'w']) a.levels[k].forEach((x, t) => near(x, b.levels[k][t], 1e-9, `${rule} ${o.shockTarget}: ${k}_${t} как в RBC`));
    }
  // перманентные сдвиги: цель π* (правило Тейлора), μ* (денежное правило); перманентный β — правило отсчитывает от нового стационара
  {
    const a = cbRun({ rule: 'taylor', shockTarget: 'piT', shockSize: 0.0025 });
    near(a.irf.pi.at(-1), 0.25, 1e-8, 'инфляция → новая цель'); near(a.irf.iN.at(-1), 0.25 / beta, 1e-8, 'Δi → Δπ*/β');
    near(a.ssF.iN - a.ss0.iN, 0.0025 / beta, 1e-12, 'i*′ − i* = Δπ*/β');
    assert.ok(Math.max(...a.irf.y.map(Math.abs)) < 1e-10, 'σ = 1: сдвиг цели не меняет реальных величин');
    const b = cbRun({ rule: 'money', shockTarget: 'mu', shockPersistence: 'permanent', shockSize: 0.01 });
    near(b.irf.mu[0], 1, 1e-12, 'Δμ сразу на новом уровне'); near(b.irf.pi.at(-1), 1, 1e-8, 'π* = μ*′');
    const c = cbRun({ rule: 'taylor', shockTarget: 'beta', shockPersistence: 'permanent', shockSize: 0.002, horizon: 400 });
    near(c.irf.pi.at(-1), 0, 1e-6, 'перманентный β: инфляция возвращается к цели');
    near(c.levels.iN.at(-1) / 100, c.ssF.iN, 1e-5, 'ставка → новая i*′ (с точностью линеаризации)');
  }
  // слайд 35: при σ ≠ 1 малые реальные эффекты денег, знак зависит от σ
  {
    const yh = (sigma) => cbRun({ rule: 'money', sigma, rhoMu: 0.5, shockTarget: 'mu', shockPersistence: 'temporary', shockSize: 0.01 }).irf.y[0];
    assert.ok(yh(0.5) < 0 && yh(2) > 0, `σ = 0.5: Ŷ_0 < 0, σ = 2: Ŷ_0 > 0 (${yh(0.5)}, ${yh(2)})`);
    assert.ok(Math.abs(yh(0.5)) < 0.01 && Math.abs(yh(2)) < 0.01, 'эффекты — тысячные доли процента');
    // стационар при σ ≠ 1: «труд — досуг» θN^χ = wC^{−σ}m^{b(1−σ)} выполняется
    const p = { ...defaults, ...CB, sigma: 2 }, q = steady(p);
    near(p.theta * Math.pow(q.N, p.chi), q.w * Math.pow(q.c, -2) * Math.pow(q.m, p.b * (1 - 2)), 1e-12, 'стационар при σ = 2');
  }
  // ограничения и настройки
  {
    assert.ok(!solve({ ...defaults, ...CB, rule: 'taylor', phiPi: 1 }).ok, 'φ_π ≤ 1/β — нарушен принцип Тейлора');
    assert.ok(!solve({ ...defaults, ...CB, rule: 'money', muS: -0.02 }).ok, 'μ* ≤ β − 1 — номинальная ставка неположительна');
    const g = { ...defaults, gov: true, cb: true }; normalize(g, 'cb'); assert.ok(g.cb && !g.gov, 'кнопка ЦБ выключает правительство');
    const h = { ...defaults, gov: true, cb: true }; normalize(h, 'gov'); assert.ok(h.gov && !h.cb, 'кнопка правительства выключает ЦБ');
    const t = { ...defaults, variant: 'both', trendG: true, trendN: true, utility: 'leis', method: 'nonlinear', version: 'centralized', cb: true }; normalize(t, 'cb');
    assert.ok(t.variant === 'base' && !t.trendG && !t.trendN && t.utility === 'money' && t.method === 'linear' && t.version === 'decentralized', 'ЦБ: без трендов, деньги в полезности');
    const u = { ...t, cb: false }; normalize(u, 'cb'); assert.equal(u.utility, 'log', 'без ЦБ — прежняя полезность');
    const w = { ...defaults, ...CB, rule: 'money', shockTarget: 'v' }; normalize(w); assert.equal(w.shockTarget, 'tfp', 'шок v — только при правиле Тейлора');
    const r = cbRun({ rule: 'money' });
    formulas({ ...defaults, ...CB, rule: 'money' }); systemBlocks({ ...defaults, ...CB }); steadyTable({ ...defaults, ...CB }, r); extraBlocks({ ...defaults, ...CB });
    assert.ok(chartSpecs({ ...defaults, ...CB, rule: 'money' }).some((c) => c.id === 'mu'), 'график темпа роста денег');
  }
}

console.log('Модель RBC: все проверки пройдены');
