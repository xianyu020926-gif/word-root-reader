import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as R from '../js/lib/risk.js';
import { randn, rng } from '../js/lib/stats.js';
import { UNIVERSE } from '../js/core/universe.js';

const golden = JSON.parse(readFileSync(new URL('./fixtures/risk-golden.json', import.meta.url)));
const near = (a, b, tol = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${msg} ${a} ≠ ${b}`);
const sum = a => a.reduce((x, y) => x + y, 0);
const { rets, port } = golden;

test('单资产 VaR / CVaR 与 numpy、scipy 一致', () => {
  for (const [c, want] of Object.entries(golden.single)) for (const [k, v] of Object.entries(want)) near(R[k](rets, +c), v, 1e-10, `${k} ${c}`);
});

test('蒙特卡洛 VaR：可复现，并收敛到参数法', () => {
  const opt = { mu: [0.0004, 0.0003, 0.0002, 0.0001, 0], cov: port.cov, w: port.w, n: 200000, seed: 9, c: 0.95 };
  const exact = port.var95 - sum(opt.mu.map((m, i) => m * port.w[i])), got = R.varMC(opt);
  near(got / exact, 1, 0.01);
  assert.equal(R.varMC(opt), got);
  assert.notEqual(R.varMC({ ...opt, seed: 10 }), got);
  // 厚尾：方差不变，99% 分位更远
  const fat = R.simReturns({ ...opt, df: 4 }), v = sum(fat.map(x => x * x)) / fat.length;
  near(Math.sqrt(v) / port.vol, 1, 0.03);
  assert.ok(R.varMC({ ...opt, df: 4, c: 0.99 }) > R.varMC({ ...opt, c: 0.99 }) * 1.08);
});

test('风险贡献合计为组合波动率，成分 VaR 合计为组合 VaR', () => {
  near(R.portVol(port.w, port.cov), port.vol, 1e-12);
  const rc = R.riskContribution(port.w, port.cov);
  rc.forEach((x, i) => { near(x.mc, port.mc[i], 1e-12); near(x.cc, port.cc[i], 1e-12); });
  near(sum(rc.map(x => x.cc)), port.vol, 1e-12); near(sum(rc.map(x => x.pct)), 1, 1e-12);
  near(sum(R.componentVar(port.w, port.cov, 0.95)), port.var95, 1e-10);
  near(sum(R.componentVar(port.w, port.cov, 0.95, [0.001, 0, 0, 0, 0])), port.var95 - 0.0003, 1e-10);
});

test('组合收益序列与期限换算', () => {
  const m = [[0.01, 0.02, -0.01], [0.03, -0.02, 0]];
  R.portfolioReturns(m, [0.25, 0.75]).forEach((x, t) => near(x, m[0][t] * 0.25 + m[1][t] * 0.75, 1e-15));
  assert.deepEqual(R.portfolioReturns([[0.1, 0.2], [0, 0.4], [0.2, 0]], [0.5, 0.5]).map(x => +x.toFixed(12)), [0.15, 0.2, 0.1], '按时间排列也可以');
  near(R.scaleVar(0.02, 10), 0.02 * Math.sqrt(10));
  // 与"先把均值和波动放大到 h 期再算参数法"一致
  const mu = 0.001, sd = 0.01, z = 1.6448536269514722;
  near(R.scaleVar(-mu + z * sd, 10, mu), -mu * 10 + z * sd * Math.sqrt(10), 1e-12);
});

test('滚动 VaR 只用过去的数据，Kupiec 与 Christoffersen 与 scipy 一致', () => {
  const g = golden.backtest, vars = R.rollingVar(rets, g.n, 0.95);
  assert.equal(vars.length, rets.length);
  assert.ok(vars.slice(0, g.n).every(Number.isNaN));
  near(vars.at(-1), g.last, 1e-12);
  for (const t of [g.n, 200, 399]) near(vars[t], R.varHist(rets.slice(t - g.n, t), 0.95), 1e-12);
  const k = R.kupiec(rets, vars, 0.95), c = R.christoffersen(rets, vars, 0.95);
  assert.equal(k.breaches, g.breaches); near(k.expected, 17); near(k.lr, g.lr, 1e-8); near(k.p, g.p, 1e-8);
  assert.deepEqual([c.n00, c.n01, c.n10, c.n11], g.counts);
  near(c.lrInd, g.lrInd, 1e-8); near(c.pInd, g.pInd, 1e-8); near(c.pCC, g.pCC, 1e-8);
  const future = [...rets]; future[399] = -0.5;
  assert.equal(R.rollingVar(future, g.n, 0.95)[399], vars[399], '当期数据不影响当期预测');
  for (const method of ['param', 'cf', 'ewma']) assert.ok(R.rollingVar(rets, 60, 0.95, method).slice(60).every(v => v > 0 && v < 0.1), method);
});

test('检验在零突破、全突破时不出 NaN；正确的模型大多通过', () => {
  const none = R.kupiec(new Array(250).fill(0.01), 0.02, 0.99), all = R.kupiec(new Array(50).fill(-0.1), 0.02, 0.99);
  near(none.lr, -2 * 250 * Math.log(0.99), 1e-10); assert.equal(none.breaches, 0);
  near(all.lr, -2 * 50 * Math.log(0.01), 1e-10);
  assert.ok(Object.values(R.christoffersen(new Array(250).fill(0.01), 0.02, 0.99)).every(Number.isFinite));
  let pass = 0;
  for (let s = 0; s < 200; s++) { const r = rng(s + 1); pass += R.kupiec(Array.from({ length: 500 }, () => randn(r)), 1.6448536269514722, 0.95).p > 0.05; }
  assert.ok(pass > 176 && pass < 200, `${pass}/200`);
});

test('情景：标注为约数，优先级 代码 > 行业 > 类型', () => {
  assert.equal(R.SCENARIOS.length, 10);
  assert.equal(new Set(R.SCENARIOS.map(s => s.id)).size, 10);
  for (const s of R.SCENARIOS) {
    assert.ok(s.approx === true && s.note.includes('约数') && s.name && s.desc);
    assert.ok(Number.isFinite(s.shocks.stock) && Object.values(s.shocks).every(x => x > -1 && x < 1), s.id);
  }
  // 键写错了会悄悄不生效，所以逐个与标的库核对
  const known = new Set(['index', 'stock', 'etf', 'fx', 'commodity', 'crypto', 'rate', 'custom', 'history', ...UNIVERSE.flatMap(x => [x.symbol, x.sector])]);
  for (const s of R.SCENARIOS) for (const k of Object.keys(s.shocks)) assert.ok(known.has(k) || /^ccy:[A-Z]{3}$/.test(k), `${s.id} ${k}`);
  const pos = [{ symbol: 'A', type: 'stock', sector: '银行', marketValue: 100 }, { symbol: 'B', type: 'stock', sector: '医药', marketValue: 200 }, { symbol: 'C', type: 'stock', sector: '化工', marketValue: 300 }, { symbol: 'D', type: 'fx', marketValue: 50 }, { symbol: 'E', type: 'stock', sector: '化工', marketValue: -100 }];
  const r = R.stress(pos, { stock: -0.1, 银行: -0.2, 医药: -0.3, B: 0.05 });
  assert.deepEqual(r.items.map(x => [x.by, +x.pnl.toFixed(10)]), [['sector', -20], ['symbol', 10], ['type', -30], ['none', 0], ['type', 10]]);
  near(r.total, -30); near(r.pct, -30 / 550);
  assert.deepEqual([R.stress([{ symbol: 'I', type: 'etf', marketValue: 10 }], { stock: -0.5 }).items[0].by, R.stress([{ symbol: 'I', type: 'etf', marketValue: 10 }], { stock: -0.5 }).total], ['default', -5]);
  near(R.stress([{ symbol: 'U', type: 'stock', currency: 'USD', marketValue: 100 }], { stock: 0, 'ccy:CNY': -0.074 }).total, 100 * (1 / 0.926 - 1), 1e-12);
  assert.equal(R.stress(pos, R.SCENARIOS[0]).items.length, 5);
});

test('无效输入不抛错', () => {
  for (const bad of [undefined, null, [], [0.01], 'x', [NaN, NaN]]) {
    for (const f of ['varHist', 'varParam', 'varCF', 'cvarHist', 'cvarParam']) assert.doesNotThrow(() => R[f](bad), f);
    assert.doesNotThrow(() => { R.rollingVar(bad); R.kupiec(bad, 0.1); R.christoffersen(bad, bad); R.stress(bad, bad); R.portfolioReturns(bad, bad); R.riskContribution(bad, bad); R.componentVar(bad, bad); });
  }
  assert.ok(Number.isNaN(R.varHist([], 0.95)) && Number.isNaN(R.varParam([0.01], 0.95)) && Number.isNaN(R.varHist(rets, 1.2)));
  assert.ok(Number.isNaN(R.portVol([1], [[1, 0], [0, 1]])) && Number.isNaN(R.varMC({})) && Number.isNaN(R.varMC()));
  assert.deepEqual(R.stress([], {}).items, []);
});
