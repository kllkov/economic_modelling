import { solve, defaults, extraBlocks, ssCharts, steadyTable, formulas, chartSpecs, normalize } from '../site/assets/js/models/ramsey.js';
import assert from 'node:assert/strict';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`);
const run = (o) => { const t0 = Date.now(); const r = solve({ ...defaults, variant: 'base', n: 0, ...o }); r.ms = Date.now() - t0; return r; };

// 1. Стационар без ТП совпадает с презентацией (α=.3, β=.96, δ=.1)
let r = run({ shockSize: 0 });
assert.ok(r.ok, JSON.stringify(r.errors));
near(r.ss0.k, 2.921, 1e-3, 'k*'); near(r.ss0.y, 1.379, 1e-3, 'y*'); near(r.ss0.c, 1.087, 1e-3, 'c*');
near(r.ss0.w, 0.966, 1e-3, 'w*'); near(r.ss0.r, 0.0417, 1e-4, 'r*'); near(r.ss0.i, 0.292, 1e-3, 'i*');

// 2. С ТП: g=2%, σ=2 → k̃*=2.014, c̃*=0.992, r*=8.37%
r = run({ variant: 'tp', shockSize: 0 });
near(r.ss0.k, 2.014, 1e-3, 'k~*'); near(r.ss0.c, 0.992, 1e-3, 'c~*'); near(r.ss0.r, 0.0837, 1e-4, 'r* TP');
near(r.ss0.w, 0.864, 1e-3, 'w~*'); near(r.ss0.i, 0.242, 1e-3, 'i~*');

// 3. Сходимость из k0 = 0.5 k*: капитал −50% неожиданно в t=0 → c0 ≈ 0.833 (слайд «Сходимость»)
r = run({ shockTarget: 'k', shockSize: -50, tHat: 0, horizon: 40 });
assert.ok(r.ok);
near(r.levels.c[0], 0.833, 2e-3, 'c0 из k0=0.5k*');
near(r.levels.k[1], 1.60, 1e-2, 'k1'); near(r.levels.c[1], 0.862, 2e-3, 'c1');
near(r.levels.k[5], 2.05, 1e-2, 'k5'); near(r.levels.c[5], 0.947, 2e-3, 'c5');
near(r.levels.r[0], 13.0, 0.1, 'r0 %');

// 4. Все комбинации решаются
const combos = [];
for (const time of ['discrete', 'continuous'])
  for (const variant of ['base', 'tp']) for (const trendN of [true, false])
    for (const utility of ['crra', 'log', 'cara'])
      for (const shockTarget of ['tfp', 'k', 'n', time === 'discrete' ? 'beta' : 'rho', 'sigma', 'theta', 'delta'])
        for (const shockTiming of ['unexpected', 'expected'])
          for (const shockPersistence of ['permanent', 'temporary']) {
            if (utility === 'cara' && variant === 'tp') continue;
            if (shockTarget === 'sigma' && utility !== 'crra') continue;
            if (shockTarget === 'tfp' && variant !== 'tp') continue;
            if ((shockTarget === 'sigma' || shockTarget === 'theta') && (shockTiming === 'expected' || shockPersistence === 'temporary')) continue;
            if (shockTarget === 'theta' && utility !== 'cara') continue;
            if (shockTarget === 'n' && !trendN) continue;
            const sizes = { tfp: 10, k: -20, n: 0.01, beta: 0.01, rho: -0.01, sigma: 1, theta: 0.5, delta: 0.02 };
            const o = { time, variant, trendN, utility, shockTarget, shockTiming, shockPersistence, shockSize: sizes[shockTarget],
                        rho: 0.04, beta: 0.96, n: 0.01, objective: combos.length % 2 ? 'mill' : 'bentham' };
            const res = run(o);
            combos.push([JSON.stringify(o), res.ok, res.ms, res.ok ? '' : res.errors.join(';')]);
          }
const bad = combos.filter((c) => !c[1]);
console.log(`комбинаций: ${combos.length}, неудачных: ${bad.length}, макс. время: ${Math.max(...combos.map((c) => c[2]))} мс`);
bad.forEach((b) => console.log('FAIL', b[0], b[3]));
assert.equal(bad.length, 0);

// 5. Неожиданный перманентный TFP: k не прыгает в t̂, c прыгает; до t̂ всё в стационаре
r = run({ variant: 'tp', shockTarget: 'tfp', shockSize: 10 });
const jh = 15;
near(r.irf.k[jh], 0, 1e-9, 'k фиксирован в t̂'); assert.ok(Math.abs(r.irf.c[jh]) > 0.1);
near(r.irf.c[jh - 1], 0, 1e-9, 'до шока стационар');
// долгосрочно: k, c, y растут на φ=10%
near(r.irf.k[60], 10, 0.3, 'k → +10%'); near(r.irf.c[60], 10, 0.3, 'c → +10%');

// 6. Ожидаемый: реакция начинается в t0=5
r = run({ variant: 'tp', shockTarget: 'tfp', shockSize: 10, shockTiming: 'expected' });
near(r.irf.c[4], 0, 1e-9, 'до t0 нет реакции'); assert.ok(Math.abs(r.irf.c[5]) > 0.1, 'c прыгает в t0');

// 6a. σ-шок только неожиданный перманентный
assert.equal(run({ utility: 'crra', shockTarget: 'sigma', shockSize: 1, shockTiming: 'expected' }).ok, false);

// 6b. TFP-шок без ТП запрещён
assert.equal(run({ shockTarget: 'tfp' }).ok, false);

// 7. Непрерывное время сходится к дискретному стационару с ρ
r = run({ time: 'continuous', rho: 0.04, variant: 'tp' });
near(r.ss0.r, 0.04 + 2 * 0.02, 1e-12, 'r*=ρ+σg');
// 8. Рост населения: стационарная ставка — Милль 1+r* = (1+n)(1+g)^σ/β, Бентам 1+r* = (1+g)^σ/β
r = run({ n: 0.01, objective: 'mill', shockSize: 0 });
near(1 + r.ss0.r, 1.01 / 0.96, 1e-12, 'r* Милль');
r = run({ n: 0.01, objective: 'bentham', shockSize: 0 });
near(1 + r.ss0.r, 1 / 0.96, 1e-12, 'r* Бентам');
r = run({ n: 0.01, objective: 'mill', variant: 'tp', shockSize: 0, shockTarget: 'tfp' });
near(1 + r.ss0.r, 1.01 * 1.02 ** 2 / 0.96, 1e-12, 'r* Милль с ТП');
r = run({ time: 'continuous', n: 0.01, objective: 'mill', variant: 'tp', rho: 0.04, shockSize: 0, shockTarget: 'tfp' });
near(r.ss0.r, 0.04 + 0.01 + 2 * 0.02, 1e-12, 'r*=ρ+n+σg');
// 9. Уровни = на работника × L_t
r = run({ n: 0.02, shockTarget: 'n', shockSize: 0.01, tHat: 10 });
near(r.agg.k[30] / r.levels.k[30], r.levels.L[30], 1e-12, 'K = k·L');
near(r.levels.L[10], 1.02 ** 10, 1e-12, 'L до шока растёт темпом n');
near(r.levels.L[11] / r.levels.L[10], 1.03, 1e-12, 'L после шока растёт темпом n+Δn');
// 10. Пример сходимости из материалов курса (ТП, n = 1%): k̃0 = 0.928 = 0.5k̃* → c̃0 = 0.740, k̃1 = 1.042, c̃1 = 0.772, k̃5 = 1.384, c̃5 = 0.859, r0 = 21.6%
{
  const st = { ...defaults };
  const [cvb, dg] = extraBlocks(st, solve(st));
  const [k, y, c] = cvb.sections[0].charts.map((ch) => ch.series[0].data);
  near(k[0][1], 0.928, 1e-12, 'k̃0'); near(c[0][1], 0.740, 5e-4, 'c̃0'); near(k[1][1], 1.042, 5e-4, 'k̃1'); near(c[1][1], 0.772, 5e-4, 'c̃1');
  near(k[5][1], 1.384, 1e-3, 'k̃5'); near(c[5][1], 0.859, 1e-3, 'c̃5'); near(y[0][1], 0.928 ** 0.3, 1e-12, 'ỹ0');
  // фазовая диаграмма: путь начинается в k̃0 и лежит на седловой траектории, вертикальный локус — в k̃*
  const ph = cvb.sections[1].charts[0];
  const path = ph.series.find((x) => x.points).data, saddle = ph.series.find((x) => x.label === 'седловая траектория').data;
  near(path[0][0], 0.928, 1e-12, 'путь из k̃0');
  const onSaddle = (p) => { const j = saddle.findIndex((q) => q[0] >= p[0]); const [a, b] = [saddle[j - 1], saddle[j]]; return a[1] + (b[1] - a[1]) * (p[0] - a[0]) / (b[0] - a[0]); };
  for (const p of path.slice(0, 15)) near(onSaddle(p), p[1], 2e-3, 'точка пути на седловой траектории');
  const kStar = steadyTable(st, solve(st)).find((r) => r.key === 'k').value;
  near(ph.opts.vlines[1].x, kStar, 1e-12, 'k̃* на оси');
  // дискретное время: Δc̃_{t+1} = 0 ⇔ k̃_{t+1} = k̃*, локус — возрастающая кривая через (k̃*, c̃*), а не вертикаль
  const lc = ph.series[1].data, G = (1 + 0.01) * (1 + 0.02), a = st.alpha;
  assert.ok(lc[0][0] < lc[lc.length - 1][0] && lc[0][1] >= -1e-9, 'локус Δc̃ = 0 возрастает и начинается на оси');
  for (const [x, y] of lc.filter((_, i) => i % 100 === 0)) near(((1 - st.delta) * x + x ** a - y) / G, kStar, 1e-9, 'на локусе k̃_{t+1} = k̃*');
  near(lc.reduce((m, p) => (Math.abs(p[0] - kStar) < Math.abs(m[0] - kStar) ? p : m))[1], steadyTable(st, solve(st)).find((r) => r.key === 'c').value, 2e-3, 'локус проходит через c̃*');
  const sc0 = { ...st, time: 'continuous' }, lcc = extraBlocks(sc0, solve(sc0))[0].sections[1].charts[0].series[1].data;
  near(lcc[0][0], lcc[1][0], 1e-12, 'непрерывное время: Δc̃ = 0 — вертикаль k̃ = k̃*');
  // графики ТСР: k_t = k̃_t E_t, ТСР = k̃* E_t
  const sc = ssCharts(st);
  const [bgp, pk] = sc.charts[0].series;
  near(pk.data[0][1], 0.928, 1e-12, 'k_0 = k̃_0 (E_0 = 1)');
  near(bgp.data[10][1], kStar * 1.02 ** 10, 1e-9, 'ТСР: k̃* E_t');
  // основная диаграмма с шоком: путь начинается в момент шока, седловая траектория — нового стационара
  assert.ok(dg.charts[0].series.some((x) => x.points), 'путь экономики на диаграмме');
  const sd = { ...defaults, shockTarget: 'delta', shockSize: 0.03, tHat: 5 };
  const dd = extraBlocks(sd, solve(sd))[1].charts[0];
  const ssNew = solve(sd).ssF.k;
  const cross = dd.series.filter((x) => x.fn && x.data.length > 2 && /=0/.test(x.label)).some((x) => x.data.some(([k0, c0]) => Math.abs(k0 - ssNew) < 0.02 && Math.abs(c0 - solve(sd).ssF.c) < 0.02));
  assert.ok(cross, 'новый локус Δc̃ = 0 проходит через новый стационар после перманентного шока δ');
}
// 11. Децентрализованная версия — без активов b: домохозяйства владеют капиталом
{
  const F = formulas({ ...defaults, version: 'decentralized' });
  const all = [...F.dec.flatMap((g) => g.items), ...F.system.map((r) => r.tex)].join(' ');
  assert.ok(!/b_/.test(all), 'в децентрализованной версии нет b');
  assert.ok(/\\tilde\\pi_t/.test(all) && /\(r_t\+\\delta\)\\tilde k_t/.test(all), 'доход: аренда капитала и прибыль фирм');
}
// 12. Шок состояния на население: L′ = (1+φ)L, k̃ сдвигается на 1/(1+φ), агрегатный K не скачет, дальше k̃ возвращается к стационару
for (const time of ['discrete', 'continuous']) for (const shockTiming of ['unexpected', 'expected']) {
  const x = run({ time, variant: 'tp', n: 0.01, shockTarget: 'L', shockSize: 25, tHat: 10, t0: 4, shockTiming, horizon: 120 });
  assert.ok(x.ok, JSON.stringify(x.errors));
  const j = x.t.findIndex((v) => Math.abs(v - 10) < 1e-9);
  near(x.irf.L[j], 25, 1e-9, 'L′ = 1.25 L'); near(x.irf.L.at(-1), 25, 1e-9, 'L остаётся сдвинутым');
  if (shockTiming === 'unexpected') {
    near(x.eff.k[j], x.ss0.k / 1.25, 2e-3, `k̃ в t̂ после шока на L (${time})`);
    near(x.agg.k[j] / x.baseAgg.k[j], 1, 2e-3, 'агрегатный K в t̂ не скачет');
  }
  near(x.irf.k.at(-1), 0, 1e-4, 'k̃ возвращается к стационару');
}
// 13. Уравнение Эйлера через скачок при ожидаемом шоке (вывод из задачи домохозяйства с весами ω_t в целевой функции):
//     u'(c_{t̂−1}) = β(1+r_t̂)·Θ·u'(c_t̂), Θ = (ω_{t̂}/ω_{t̂−1})(L_{t̂−1}/L_{t̂}) для шока на L (Милль: 1/((1+n)(1+φ)), Бентам: 1),
//     для шока на K дополнительно множитель (1+φ_K) при любой целевой функции
for (const objective of ['mill', 'bentham']) for (const [shockTarget, size] of [['L', 25], ['L', -20], ['k', -20], ['k', 30]]) {
  const n = 0.01, o = { n, objective, shockTarget, shockSize: size, shockTiming: 'expected', tHat: 15, t0: 5, horizon: 40 };
  const x = run(o); assert.ok(x.ok, JSON.stringify(x.errors));
  const phi = size / 100, beta = defaults.beta, sg = defaults.sigma;
  const theta = shockTarget === 'L' ? (objective === 'mill' ? 1 / ((1 + n) * (1 + phi)) : 1) : (1 + phi) * (objective === 'mill' ? 1 / (1 + n) : 1);
  const lhs = Math.pow(x.levels.c[14], -sg), rhs = beta * (1 + x.levels.r[15] / 100) * theta * Math.pow(x.levels.c[15], -sg);
  near(lhs / rhs, 1, 1e-9, `Эйлер через скачок (${objective}, ${shockTarget}, ${size}%)`);
  // вне скачка — обычный Эйлер: Милль с множителем 1/(1+n), Бентам без него
  const th0 = objective === 'mill' ? 1 / (1 + n) : 1;
  near(Math.pow(x.levels.c[9], -sg) / (beta * (1 + x.levels.r[10] / 100) * th0 * Math.pow(x.levels.c[10], -sg)), 1, 1e-9, `обычный Эйлер (${objective}, ${shockTarget})`);
}
// 14. Шок на темп роста технологии g: в t̂ = 0 путь совпадает с моделью с новым g, стартующей из старого стационара;
//     в общем случае экономика сходится к новому стационару, а накопленный тренд E_t меняется только с t̂
for (const objective of ['mill', 'bentham']) for (const utility of ['crra', 'log']) for (const time of ['discrete', 'continuous']) {
  const base = { variant: 'tp', n: 0.01, objective, utility, time, horizon: 60 };
  const a = run({ ...base, shockTarget: 'g', shockSize: 0.01, tHat: 0, shockPersistence: 'permanent' });
  assert.ok(a.ok, JSON.stringify(a.errors));
  const ref = run({ ...base, g: defaults.g + 0.01, shockTarget: 'k', shockSize: 0, tHat: 0 });
  const k0 = a.ss0.k, kn = ref.ss0.k;
  const b = run({ ...base, g: defaults.g + 0.01, shockTarget: 'k', shockSize: 100 * (k0 / kn - 1), tHat: 0 });
  assert.ok(b.ok, JSON.stringify(b.errors));
  const m = time === 'discrete' ? 1 : 10;
  for (const j of [0, 5, 30].map((v) => v * m)) { near(a.eff.c[j], b.eff.c[j], 2e-3, `c̃ при шоке g = модель с новым g (${objective}, ${utility}, ${time})`); near(a.eff.k[j], b.eff.k[j], 2e-3, 'k̃'); }
  near(a.irf.k.at(-1) / 100 + 1, a.ssF.k / a.ss0.k, 2e-3, 'сходимость к новому стационару');
  const x = run({ ...base, shockTarget: 'g', shockSize: 0.01, tHat: 10, shockPersistence: 'permanent' });
  near(x.irf.E[9 * m], 0, 1e-9, 'E_t до t̂ без изменений');
  assert.ok(x.irf.E.at(-1) > 20 && x.irf.E.at(-1) < 70, 'E_t уходит от старого тренда вверх');
}
// 15. Без роста населения (trendN = false): то же, что n = 0 (Милль = Бентам); без трендов K* = (α/(1/β − 1 + δ))^{1/(1−α)};
//     шоки n и L недоступны; галочка ТП синхронизирована с variant
for (const time of ['discrete', 'continuous']) for (const variant of ['base', 'tp']) for (const objective of ['mill', 'bentham']) {
  const o = { time, variant, objective, rho: 0.04, shockTarget: 'k', shockSize: -20, tHat: 5, horizon: 60 };
  const a = run({ ...o, trendN: false, n: 0.03 }), b = run({ ...o, trendN: true, n: 0, objective: 'mill' });
  assert.ok(a.ok && b.ok);
  for (const v of ['k', 'c', 'y', 'r']) a.levels[v].forEach((x, i) => near(x, b.levels[v][i], 1e-10, `trendN=false ≡ n=0 (${v}, ${time}, ${variant}, ${objective})`));
  near(a.levels.L.at(-1), 1, 1e-12, 'L_t = 1');
  if (variant === 'base' && time === 'discrete') near(a.ss0.k, Math.pow(0.3 / (1 / 0.96 - 1 + 0.1), 1 / 0.7), 1e-10, 'K* без трендов');
  for (const shockTarget of ['n', 'L']) assert.ok(!solve({ ...defaults, time, variant, trendN: false, shockTarget }).ok, `шок ${shockTarget} без роста населения запрещён`);
}
{
  const st = { ...defaults, shockTarget: 'L', trendN: false };
  normalize(st, 'trendN');
  assert.equal(st.shockTarget, 'k', 'при выключении роста населения шок L заменяется');
  const u = { ...defaults, trendG: false }; normalize(u, 'trendG'); assert.equal(u.variant, 'base', 'галочка ТП выключает variant');
  const w = { ...defaults, variant: 'base' }; normalize(w); assert.equal(w.trendG, false, 'старая ссылка variant=base: галочка ТП снята');
  const agg = { ...defaults, variant: 'base', trendN: false };
  assert.ok(chartSpecs(agg).every((sp) => !sp.aggSym), 'без трендов переключатель единиц не нужен');
  assert.equal(chartSpecs(agg).find((sp) => sp.id === 'k').sym, 'K_t', 'без трендов — агрегаты');
  const ra = solve(agg); extraBlocks(agg, ra); ssCharts(agg, ra);
  assert.equal(steadyTable(agg, ra)[0].sym, 'K^*');
}
console.log('Все проверки пройдены');
