import test from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../js/lib/montecarlo-page.js';
import { gbm, multiPaths, planSim } from '../js/lib/montecarlo.js';
import { kurt, mean, normCdf, quantile, std } from '../js/lib/stats.js';

const near = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} ≠ ${b}（容差 ${tol}）`);
const run = M.runNow;

test('厚尾与跳跃：均值为 s0·e^{μT}，方差与公式相符', () => {
  const base = { s0: 100, mu: 0.1, sigma: 0.2, steps: 50, dt: 1 / 50, n: 20000, seed: 3 };
  const t = run(M.tTask({ ...base, df: 5 })), se = std(t.final) / Math.sqrt(20000);
  near(mean(t.final), 100 * Math.exp(0.1), 4 * se, 't 均值');
  const step = t.paths.map(p => p[1] / p[0] - 1);
  near(std(step), 0.2 / Math.sqrt(50), 0.0012); assert.ok(kurt(step) > 1.5);
  const opt = { ...base, lambda: 2, jumpMean: -0.1, jumpVol: 0.08 }, j = run(M.jumpTask(opt)), logs = j.final.map(x => Math.log(x / 100));
  near(mean(j.final), 100 * Math.exp(0.1), 4 * std(j.final) / Math.sqrt(20000), '跳跃均值');
  near(std(logs), M.jumpVolTotal(opt), 0.006);
  assert.deepEqual(run(M.tTask({ ...base, n: 50, df: 5 })).final, run(M.tTask({ ...base, n: 50, df: 5 })).final);
  assert.equal(j.quantiles.mid.length, 51); near(j.quantiles.mid[50], quantile(j.final, 0.5), 1e-9);
});

test('路径统计', () => {
  const s = M.pathStats([[100, 120, 90], [100, 80, 110], [100, 101, 102], [100, 99, 60]], { up: 115, down: 82 });
  assert.deepEqual([s.hitUp, s.hitDown, s.endUp, s.endDown, s.loss], [0.25, 0.5, 0, 0.25, 0.5]);
  near(s.maxDD, (-0.25 - 0.2 + 0 - 0.4) / 4, 1e-12);
  // 途中触及概率用反射原理核对：P(max ≥ B)，GBM 无漂移的对数过程
  const g = gbm({ s0: 1, mu: 0.02, sigma: 0.2, steps: 250, dt: 1 / 250, n: 20000, seed: 9 }), hit = M.pathStats(g.paths, { up: 1.2 }).hitUp;
  const exact = 2 * (1 - normCdf(Math.log(1.2) / 0.2)); // μ = σ²/2，对数漂移为 0
  assert.ok(hit < exact && hit > exact * 0.9, `${hit} 应略低于连续观察的 ${exact}`);
  assert.deepEqual(M.compound([0.1, 0.1, -0.5], 2).map(x => +x.toFixed(6)), [0.21, -0.45]);
});

test('组合模拟：无现金流时与 multiPaths 的分布一致，现金流守恒', () => {
  const cov = [[0.04, 0.01], [0.01, 0.09]], opt = { mu: [0.05, 0.1], cov, w: [0.6, 0.4], v0: 100, years: 5, n: 20000, seed: 4 };
  const a = run(M.portfolioTask({ ...opt, rebalance: 'never' })), b = multiPaths({ ...opt, v0: 100, steps: 60, dt: 1 / 12, seed: 11 });
  near(a.mean, 100 * (0.6 * Math.exp(0.25) + 0.4 * Math.exp(0.5)), 1.5);
  near(a.median, quantile(b.final, 0.5), 2.5); near(a.p5, quantile(b.final, 0.05), 2);
  const flat = run(M.portfolioTask({ mu: [0], cov: [[0]], w: [1], v0: 100, monthly: 10, years: 2, n: 4, seed: 1, goal: 340 }));
  near(flat.median, 340, 1e-9); assert.equal(flat.paid, 340); assert.equal(flat.goalRate, 1);
  const out = run(M.portfolioTask({ mu: [0], cov: [[0]], w: [0.5], v0: 100, monthly: -10, years: 1, n: 4, seed: 1 }));
  assert.equal(out.ruin, 1); assert.equal(out.median, 0); near(out.fan.mid[9], 10, 1e-9);
  const cash = run(M.portfolioTask({ mu: [0.1], cov: [[0.04]], w: [0], rf: 0.03, v0: 100, years: 1, n: 4, seed: 1 }));
  near(cash.median, 100 * Math.exp(0.03), 1e-9);
});

test('提取额上限与 planSim 逐条一致', () => {
  const base = { start: 500000, monthly: 3000, raise: 0.02, mu: 0.06, sigma: 0.14, inflation: 0.025, n: 800, seed: 21 };
  const t = run(M.withdrawTask({ ...base, save: 5, years: [20, 30] }));
  for (const w of [2000, 3500, 5000]) near(M.successAt(t.limit[1], w), planSim({ ...base, years: 35, withdrawAfter: 5, withdraw: w }).successRate, 1e-12, `提取 ${w}`);
  const safe = M.safeWithdraw(t.limit[1], 0.9);
  assert.ok(M.successAt(t.limit[1], safe) >= 0.9 && M.successAt(t.limit[1], safe * 1.001) <= 0.9);
  assert.ok(M.safeWithdraw(t.limit[0], 0.9) > safe);
  const sure = run(M.withdrawTask({ start: 1200, mu: 0, sigma: 0, years: [1], n: 2 }));
  near(sure.limit[0][0], 100, 1e-9);
});

test('收益顺序：平均收益相同，结果不同', () => {
  const s = M.sequence({ start: 1e6, withdraw: 55000, years: 30, mu: 0.06, sigma: 0.15, inflation: 0.02 });
  near(mean(s.bad.order), mean(s.good.order), 1e-12);
  assert.ok(s.bad.final <= s.mid.final && s.mid.final < s.good.final);
  const none = M.sequence({ start: 100, withdraw: 0, years: 10, mu: 0.05, sigma: 0.2 });
  near(none.bad.final, none.good.final, 1e-6);
});

test('仓位：增长率、凯利、破产概率', () => {
  near(M.kellyShare(0.5, 2), 0.25, 1e-12);
  const f = M.kellyShare(0.55, 1.2);
  assert.ok(M.betGrowth(f, 0.55, 1.2) > M.betGrowth(f * 1.1, 0.55, 1.2) && M.betGrowth(f, 0.55, 1.2) > M.betGrowth(f * 0.9, 0.55, 1.2));
  const s = run(M.betTask({ p: 0.55, b: 1.2, f: 0.05, trades: 100, ruin: 0, n: 20000, seed: 2 }));
  near(s.mean, (1 + 0.05 * (0.55 * 1.2 - 0.45)) ** 100, 0.06); near(Math.log(s.median), 100 * M.betGrowth(0.05, 0.55, 1.2), 0.06);
  // 等额对赌近似：押 1%，到 −50% 或翻倍的概率之比
  assert.equal(run(M.betTask({ p: 1, b: 1, f: 0.1, trades: 10, n: 10 })).ruin, 0);
  assert.equal(run(M.betTask({ p: 0, b: 1, f: 0.1, trades: 10, n: 10 })).ruin, 1);
});

test('收敛与中心极限', () => {
  const c = M.converge({ mu: 0.05, sigma: 0.2, seed: 5 });
  near(c.exact, normCdf(0.15), 1e-12);
  for (const e of c.est) near(e.at(-1), c.exact, 0.01);
  assert.equal(c.sizes.at(-1), 50000);
  const one = M.meansOf({ kind: 'exp', k: 1, n: 20000 }), many = M.meansOf({ kind: 'exp', k: 100, n: 20000 });
  assert.ok(kurt(one) > 3 && Math.abs(kurt(many)) < 0.3); near(std(many), 1, 0.03);
});

test('分片执行可以取消', async () => {
  const ctl = new AbortController(), task = M.betTask({ n: 200000, trades: 500 });
  setTimeout(() => ctl.abort(), 30);
  assert.equal(await M.runTask(task, { signal: ctl.signal }), null);
  assert.ok((await M.runTask(M.betTask({ n: 100 }))).x.length > 10);
});
