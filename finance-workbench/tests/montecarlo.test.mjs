import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as M from '../js/lib/montecarlo.js';
import { corr, mean, normInv, quantile, std } from '../js/lib/stats.js';

const { plans } = JSON.parse(readFileSync(new URL('./fixtures/risk-golden.json', import.meta.url)));
const near = (a, b, tol = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${msg} ${a} ≠ ${b}`);

test('GBM：可复现，均值、波动、分位数符合对数正态', () => {
  const opt = { s0: 100, mu: 0.08, sigma: 0.25, steps: 12, dt: 1 / 12, n: 40000, seed: 5 }, a = M.gbm(opt);
  assert.equal(a.paths.length, 40000); assert.equal(a.paths[0].length, 13); assert.equal(a.paths[0][0], 100);
  assert.deepEqual(M.gbm({ ...opt, n: 50 }).paths, a.paths.slice(0, 50), '同一 seed，路径数不同时前面的路径相同');
  assert.notDeepEqual(M.gbm({ ...opt, n: 1, seed: 6 }).paths[0], a.paths[0]);
  const logs = a.final.map(x => Math.log(x / 100)), m = 0.08 - 0.25 ** 2 / 2;
  assert.ok(Math.abs(mean(logs) - m) < 4 * 0.25 / 200); near(std(logs), 0.25, 0.01); near(mean(a.final), 100 * Math.exp(0.08), 0.01);
  a.quantiles.qs.forEach((q, k) => near(a.quantiles.lines[k][12] / (100 * Math.exp(m + 0.25 * normInv(q))), 1, 0.015, `q${q}`));
  near(a.quantiles.mid[12], quantile(a.final, 0.5));
  // 步长不影响分布
  near(mean(M.gbm({ ...opt, steps: 1, dt: 1, seed: 9 }).final), 100 * Math.exp(0.08), 0.01);
  M.gbm({ s0: 10, mu: 0.05, sigma: 0, steps: 4, dt: 0.25, n: 1 }).paths[0].forEach((x, t) => near(x, 10 * Math.exp(0.05 * t / 4), 1e-12));
});

test('重抽样：只用历史收益，块内保持先后顺序', () => {
  const rets = Array.from({ length: 50 }, (_, i) => (i - 20) / 1000), r = M.bootstrap({ rets, s0: 10, steps: 20, n: 200, block: 5, seed: 2 });
  for (const p of r.paths.slice(0, 40)) {
    const idx = Array.from({ length: 20 }, (_, t) => Math.round((p[t + 1] / p[t] - 1) * 1000) + 20);
    idx.forEach((v, t) => { assert.ok(v >= 0 && v < 50); if (t % 5) assert.equal(v, (idx[t - 1] + 1) % 50); });
  }
  const big = M.bootstrap({ rets, steps: 10, n: 20000, block: 1, seed: 3 });
  near(mean(big.final), (1 + mean(rets)) ** 10, 0.003);
  assert.deepEqual(M.bootstrap({ rets, steps: 5, n: 3, seed: 1 }).paths, M.bootstrap({ rets, steps: 5, n: 3, seed: 1 }).paths);
});

test('分位扇形与 numpy 口径一致，带形由内到外成对', () => {
  const f = M.fan([[1, 5], [2, 4], [3, 3], [4, 2]], [0.25, 0.5, 0.75]);
  assert.deepEqual(f.lines, [[1.75, 2.75], [2.5, 3.5], [3.25, 4.25]]);
  assert.deepEqual([f.mid, f.mean], [[2.5, 3.5], [2.5, 3.5]]);
  assert.deepEqual(f.bands, [{ name: '25%–75%', lo: f.lines[0], hi: f.lines[2] }]);
  assert.deepEqual(M.fan([]).lines, []); assert.deepEqual(M.fan(null).bands, []);
});

test('多资产：相关系数、波动率、再平衡', () => {
  const cov = [[0.04, 0.03], [0.03, 0.0625]], opt = { s0: [10, 20], mu: [0.05, 0.1], cov, steps: 4, dt: 0.25, n: 20000, seed: 8, w: [0.6, 0.4], v0: 100 }, r = M.multiPaths(opt);
  const logs = r.assets.map((a, k) => a.map(p => Math.log(p[4] / opt.s0[k])));
  near(std(logs[0]), 0.2, 0.01); near(std(logs[1]), 0.25, 0.01); assert.ok(Math.abs(corr(logs[0], logs[1]) - 0.6) < 0.02);
  for (const i of [0, 7, 99]) near(r.paths[i][4], 100 * (0.6 * r.assets[0][i][4] / 10 + 0.4 * r.assets[1][i][4] / 20), 1e-12);
  const b = M.multiPaths({ ...opt, n: 5, rebalance: true });
  let v = 100;
  for (let t = 1; t <= 4; t++) v *= 0.6 * b.assets[0][2][t] / b.assets[0][2][t - 1] + 0.4 * b.assets[1][2][t] / b.assets[1][2][t - 1];
  near(b.paths[2][4], v, 1e-12);
  assert.deepEqual(M.multiPaths({ cov: [[1, 2], [2, 1]] }).paths, [], '非正定时为空');
});

test('计划：σ=0 时与手算一致（年金终值、按通胀上调的取款）', () => {
  const g = 1.06 ** (1 / 12), save = M.planSim({ start: 1000, monthly: 100, years: 10, mu: 0.06, sigma: 0, n: 1 });
  near(save.final.median, 1000 * 1.06 ** 10 + 100 * (g ** 120 - 1) / (g - 1), 1e-10);
  assert.deepEqual([save.successRate, save.x.length, save.x.at(-1), save.contributed, save.withdrawn], [1, 11, 10, 13000, 0]);
  let v = 50000, taken = 0;
  for (let m = 1; m <= 360; m++) {
    if (m > 120) { const need = 900 * 1.02 ** ((m - 1) / 12); v = Math.max(0, v - need); taken += need; }
    v = v * 1.05 ** (1 / 12) + (m <= 120 ? 800 * 1.03 ** Math.floor((m - 1) / 12) : 0);
  }
  const r = M.planSim({ start: 50000, monthly: 800, raise: 0.03, years: 30, mu: 0.05, sigma: 0, inflation: 0.02, withdrawAfter: 10, withdraw: 900, n: 2 });
  assert.ok(v > 0); near(r.final.median, v, 1e-10); near(r.withdrawn, taken, 1e-10);
  near(r.final.realMedian, v / 1.02 ** 30, 1e-10); near(r.real.mid.at(-1), v / 1.02 ** 30, 1e-10);
});

test('计划：耗尽时间、成功率、随机时的均值', () => {
  const r = M.planSim({ start: 12000, years: 3, mu: 0, sigma: 0, withdrawAfter: 0, withdraw: 1000, n: 4, age: 60 });
  assert.deepEqual([r.successRate, r.final.median, r.x[0], r.x.length], [0, 0, 60, 37]);
  near(r.ruinAge, 60 + 13 / 12); assert.deepEqual([r.ruinRate[12], r.ruinRate[13]], [0, 1]);
  const s = M.planSim({ start: 100000, monthly: 1000, years: 20, mu: 0.06, sigma: 0.15, n: 20000, seed: 4, goal: 500000, inflation: 0.02 }), g = 1.06 ** (1 / 12);
  near(s.final.mean, 100000 * 1.06 ** 20 + 1000 * (g ** 240 - 1) / (g - 1), 0.02);
  assert.ok(s.goalRate > 0.1 && s.goalRate < 0.6 && s.successRate === 1 && Number.isNaN(s.ruinAge));
  // 与 numpy 的 20 万条独立模拟比较；这里 2 万条，成功率的标准误约 0.0035
  for (const p of plans) {
    const w = M.planSim({ ...p.opt, n: 20000, seed: 4 });
    assert.ok(Math.abs(w.successRate - p.successRate) < 0.015, `成功率 ${w.successRate} / ${p.successRate}`);
    assert.ok(Math.abs(w.ruinAge - p.ruinAge) < 0.35, `耗尽时间 ${w.ruinAge} / ${p.ruinAge}`);
    near(w.final.p75 / p.p75, 1, 0.05, 'p75'); near(w.final.p95 / p.p95, 1, 0.05, 'p95');
    near(w.ruinRate.at(-1), 1 - w.successRate, 1e-12);
    w.ruinRate.forEach((x, i) => i && assert.ok(x >= w.ruinRate[i - 1]));
  }
  assert.deepEqual(M.planSim({ start: 1e6, years: 30, n: 50, seed: 4 }), M.planSim({ start: 1e6, years: 30, n: 50, seed: 4 }));
});

test('异步版结果与同步版相同，有进度，可取消', async () => {
  const opt = { s0: 1, mu: 0.05, sigma: 0.2, steps: 60, dt: 1 / 60, n: 4000, seed: 3 }, seen = [];
  assert.deepEqual(await M.gbmAsync(opt, { onProgress: p => seen.push(p) }), M.gbm(opt));
  assert.ok(seen.at(-1) === 1 && seen.every((p, i) => p >= 0 && p <= 1 && (!i || p >= seen[i - 1])), String(seen));
  const plan = { start: 1000, monthly: 10, years: 20, n: 1000, seed: 2 };
  assert.deepEqual(await M.planSimAsync(plan), M.planSim(plan));
  assert.deepEqual(await M.bootstrapAsync({ rets: [0.01, -0.01, 0.02], n: 20, steps: 5 }), M.bootstrap({ rets: [0.01, -0.01, 0.02], n: 20, steps: 5 }));
  const stop = new AbortController();
  const job = M.planSimAsync({ ...plan, years: 60, n: 200000 }, { signal: stop.signal, onProgress: () => stop.abort() });
  assert.equal(await job, null);
  assert.equal(await M.gbmAsync(opt, { signal: AbortSignal.abort() }), null);
});

test('无效输入返回空结构', () => {
  for (const bad of [undefined, {}, { n: 0 }, { steps: -1 }, { sigma: -1 }, { s0: NaN }]) assert.doesNotThrow(() => { M.gbm({ steps: 2, n: 2, ...bad }); M.bootstrap(bad); M.multiPaths(bad); M.planSim({ n: 2, ...bad }); });
  assert.deepEqual(M.gbm({ sigma: -1 }).paths, []); assert.deepEqual(M.bootstrap({ rets: [] }).final, []);
  assert.ok(Number.isNaN(M.planSim({ mu: NaN }).successRate));
});
