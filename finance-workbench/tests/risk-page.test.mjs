import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as R from '../js/lib/risk-page.js';
import * as O from '../js/lib/optimizer-page.js';
import { evaluate, frontier, maxDiv, maxSharpe, minVar } from '../js/lib/optimize.js';
import { stress } from '../js/lib/risk.js';
import { runNow } from '../js/lib/montecarlo-page.js';

const ref = JSON.parse(readFileSync(new URL('./fixtures/risk-page.json', import.meta.url)));
const near = (a, b, tol = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} ≠ ${b}`);
const all = (a, b, tol, msg) => { assert.equal(a.length, b.length); a.forEach((x, i) => near(x, b[i], tol, `${msg}[${i}]`)); };
const sum = a => a.reduce((x, y) => x + y, 0);

test('对齐行情：取交集，剔除天数不足和拖短样本的', () => {
  const days = (a, b, k = 1) => ({ t: Array.from({ length: b - a }, (_, i) => a + i), c: Array.from({ length: b - a }, (_, i) => k * (i + 1)) });
  const a = R.alignSeries([days(0, 100), days(40, 100), days(98, 100)], { min: 10 });
  assert.deepEqual([a.used, a.dropped, a.t.length, a.t[0]], [[0, 1], [2], 60, 40]);
  assert.equal(a.close[0][0], 41);
  const b = R.alignSeries([days(0, 50), days(45, 100), days(0, 52)], { min: 20 });
  assert.deepEqual([b.used, b.t.length], [[0, 2], 50]);
  assert.deepEqual(R.alignSeries([days(0, 5)], { min: 10 }).used, []);
  const s = { t: [0, 864e5, 5 * 864e5], c: [1, 2, 3] };
  assert.deepEqual(R.asof([-1, 0, 2 * 864e5, 5 * 864e5, 30 * 864e5], s), [NaN, 1, 2, 3, NaN]);
});

test('一组权重的风险数字', () => {
  const rets = [[0.01, -0.02, 0.03, 0], [0, 0.01, -0.01, 0.02]], m = R.measure([0.5, 0.25], { rets, bench: rets[0], ppy: 4 });
  all(m.r, [0.005, -0.0075, 0.0125, 0.005], 1e-15, 'r');
  assert.equal(m.worst, 1);
  near(m.maxDD, -0.0075);
  near(m.ret, 1.005 * 0.9925 * 1.0125 * 1.005 - 1, 1e-12);
  near(m.beta, 0.5 + 0.25 * (-0.0006 / 0.0013), 1e-12);
  assert.ok(m.div > 1);
  near(R.tDf(6), 5); assert.equal(R.tDf(-1), 30);
});

test('多元回归与 numpy 一致，方差份额合计等于 R²', () => {
  const { y, xs, coef, t, r2 } = ref.ols, f = R.ols(y, xs);
  near(f.a, coef[0], 1e-12); near(f.tA, t[0], 1e-8);
  all(f.b, coef.slice(1), 1e-10, 'b'); all(f.t, t.slice(1), 1e-7, 't');
  near(f.r2, r2, 1e-12); near(sum(f.share), r2, 1e-12);
  assert.equal(R.ols([...y, NaN], xs.map(x => [...x, 1])).n, 60);
});

test('聚类顺序与 scipy 平均链接一致', () => assert.deepEqual(R.clusterOrder(ref.cluster.corr), ref.cluster.order));

test('相关性：平均、分涨跌、滚动', () => {
  near(R.avgCorr([[1, 0.2, 0.4], [0.2, 1, 0.6], [0.4, 0.6, 1]]), 0.4);
  const a = [1, 2, -1, -2, 3, -3], b = [1, 2, 1, 2, 3, 3], c = R.splitCorr([a, b], a);
  near(c.up, 1, 1e-12); near(c.down, -1, 1e-12);
  const roll = R.rollingAvgCorr([a, b], 3, 2);
  assert.deepEqual(roll.at, [3, 5]);
});

test('变现天数、情景叠加、历史重放', () => {
  const rows = [{ qty: 1000, adv: 2000, value: 60 }, { qty: 10, adv: 1e6, value: 40 }].map(r => ({ ...r, days: R.daysToSell(r, 0.1) }));
  near(rows[0].days, 5); near(R.soldWithin(rows, 1), (60 / 5 + 40) / 100, 1e-9);
  const pos = [{ symbol: 'A', type: 'stock', sector: '银行', currency: 'CNY', marketValue: 100 }, { symbol: 'ETFBND', type: 'etf', sector: '', currency: 'CNY', marketValue: 50 }, { symbol: 'U', type: 'stock', sector: '医药', currency: 'USD', marketValue: 50 }];
  const s = R.stressWith(pos, { stock: -0.1, 'ccy:USD': 0.05 }, { base: 'CNY', bp: 200 });
  near(s.items[0].shock, 0.9 * 1.06 - 1, 1e-12); // 银行在 +100bp 情景里是 +3%
  near(s.items[1].shock, 0.9 * 0.86 - 1, 1e-12);
  near(s.total, sum(s.items.map(x => x.pnl)), 1e-12);
  assert.deepEqual(R.stressWith(pos, { stock: -0.1 }, { base: 'CNY' }), stress(pos, { stock: -0.1 }, { base: 'CNY' }));
  assert.deepEqual([...R.activeShocks(pos, { stock: -0.1, 银行: -0.2, 化工: -0.3, 'ccy:USD': 0.05 })], [['银行', 1], ['stock', 2], ['ccy:USD', 1]]);
  const p = R.replay([0.5, 0.3], [[0.1, -0.1], [-0.5, 0]]);
  all(p.nav, [1, 0.2 + 0.55 + 0.15, 0.2 + 0.495 + 0.15], 1e-12, 'nav'); all(p.gain, [-0.005, -0.15], 1e-12, 'gain');
});

const q = ref.qp, ctx = { cov: q.cov, mu: q.mu, rf: q.rf, lo: q.lo, hi: q.hi, groups: q.groups };
test('分组上限：与 scipy SLSQP 一致', () => {
  for (const id of ['minVar', 'maxSharpe', 'maxDiv', 'equal']) all(O.runMethod(id, ctx), q[id], 2e-4, id);
  all(O.runMethod('target', { ...ctx, ret: q.ret }), q.target, 2e-4, 'target');
  // 目标函数不比参考解差
  const s = w => evaluate(w, ctx).sharpe;
  assert.ok(s(O.runMethod('maxSharpe', ctx)) >= s(q.maxSharpe) - 1e-9);
  assert.ok(evaluate(O.runMethod('minVar', ctx), ctx).vol <= evaluate(q.minVar, ctx).vol + 1e-9);
  const f = O.efficient(ctx, 12);
  assert.equal(f.length, 12);
  near(f[11].ret, q.top, 1e-6);
  for (const p of f) { near(sum(p.w), 1, 1e-8); assert.ok(O.withinCaps(p.w, q.groups)); assert.ok(p.w.every((x, i) => x >= q.lo[i] - 1e-8 && x <= q.hi[i] + 1e-8)); }
  for (const id of ['riskParity', 'invVol', 'hrp']) { const w = O.runMethod(id, ctx); near(sum(w), 1, 1e-9); assert.ok(O.withinCaps(w, q.groups), id); }
  assert.match(O.runMethod('minVar', { ...ctx, groups: [{ ids: [0, 1, 2, 3, 4], cap: 0.3 }] }).reason, /100%/);
});
test('没有起作用的分组上限时，自写的求解器与 optimize.js 一致', () => {
  const loose = { ...ctx, groups: [{ ids: [0], cap: 0.999 }] };
  all(O.runMethod('minVar', loose), minVar(ctx), 1e-6, 'minVar');
  all(O.runMethod('maxSharpe', loose), maxSharpe(ctx), 1e-6, 'maxSharpe');
  all(O.runMethod('maxDiv', loose), maxDiv(ctx), 1e-6, 'maxDiv');
  all(O.efficient(loose, 9).map(p => p.vol), frontier(ctx, 9).map(p => p.vol), 1e-7, 'frontier');
});

test('样本外检验：等权的手算结果、成本与换手', () => {
  const rets = [[0, 0.01, 0.1, 0, 0.1, 0], [0.01, 0, 0, 0.1, 0, 0]], times = [0, 1, 2, 3, 4, 5, 6].map(i => i * 864e5);
  const out = runNow(O.walkTask({ rets, times, methods: ['equal'], look: 2, step: 2, cost: 0.01, ppy: 365 }));
  const v1 = 0.99 * (0.5 * 1.1 + 0.5 * 1.1), moved = 0; // 两个资产各涨 10%，权重没有漂移
  near(out.runs[0].nav[2], v1, 1e-12);
  near(out.runs[0].nav[4], v1 * (1 - moved) * 1.05, 1e-12);
  assert.equal(out.count, 2); assert.equal(out.times.length, out.runs[0].nav.length);
  assert.equal(runNow(O.walkTask({ rets, times, methods: ['equal'], look: 6, step: 2 })), null);
});

test('漂移带：带内不动，其余补齐', () => {
  const t = O.bandTargets({ A: 0.32, B: 0.5, C: 0.18 }, { A: 0.3, B: 0.3, D: 0.4 }, 0.03);
  near(t.A, 0.32); near(t.C, 0); near(t.B, 0.68 * 0.3 / 0.7, 1e-12); near(t.D, 0.68 * 0.4 / 0.7, 1e-12);
  assert.deepEqual(O.bandTargets({ A: 1 }, { A: 0.4, B: 0.6 }), { A: 0.4, B: 0.6 });
});
