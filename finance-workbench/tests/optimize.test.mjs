import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as O from '../js/lib/optimize.js';
import { covMatrix, randn, rng } from '../js/lib/stats.js';

const golden = JSON.parse(readFileSync(new URL('./fixtures/opt2-golden.json', import.meta.url)));
const near = (a, b, tol = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${msg} ${a} ≠ ${b}`);
const sum = a => a.reduce((x, y) => x + y, 0);
const dot = (a, b) => sum(a.map((x, i) => x * b[i]));
const variance = (w, cov) => dot(w, cov.map(r => dot(r, w)));
const box = (v, n, d) => Array.from({ length: n }, (_, i) => (Array.isArray(v) ? v[i] : v ?? d));
function feasible(w, ctx, name = '') {
  const n = w.length, lo = box(ctx.lo, n, 0), hi = box(ctx.hi, n, 1);
  assert.ok(Math.abs(sum(w) - 1) < 1e-9, `${name} 合计 ${sum(w)}`);
  w.forEach((x, i) => assert.ok(x >= lo[i] - 1e-9 && x <= hi[i] + 1e-9, `${name} 第 ${i} 项越界 ${x}`));
}
const ALL = ['minVar', 'maxSharpe', 'riskParity', 'invVol', 'maxDiv', 'hrp', 'equal', 'maxKelly'];

test('最小方差、最大夏普、最大分散、凯利、目标收益与 SLSQP 一致', () => {
  const goal = {
    minVar: (w, c) => -variance(w, c.cov), maxSharpe: (w, c) => (dot(w, c.mu) - c.rf) / Math.sqrt(variance(w, c.cov)),
    maxDiv: (w, c) => dot(w, c.cov.map((r, i) => Math.sqrt(r[i]))) / Math.sqrt(variance(w, c.cov)), maxKelly: (w, c) => dot(w, c.mu) - variance(w, c.cov) / 2,
  };
  golden.cases.forEach((c, k) => {
    for (const [name, f] of Object.entries(goal)) {
      const w = O[name](c);
      feasible(w, c, `${k} ${name}`);
      const got = f(w, c), ref = f(c[name], c);
      assert.ok(got >= ref - 1e-9 * Math.max(1, Math.abs(ref)), `${k} ${name} 目标值不如 SLSQP：${got} < ${ref}`);
      w.forEach((x, i) => near(x, c[name][i], 2e-4, `${k} ${name}`));
    }
    for (const t of c.target) {
      const w = O.target(c, t.ret);
      feasible(w, c, `${k} target`);
      near(dot(w, c.mu), t.ret, 1e-9, `${k} 目标收益`);
      assert.ok(variance(w, c.cov) <= t.var * (1 + 1e-7), `${k} target 方差`);
    }
    // 可行收益范围与线性规划一致，出界即拒绝
    c.range.forEach((edge, j) => { const out = j ? 1e-4 : -1e-4; assert.ok(O.target(c, edge + out).every(Number.isNaN), `${k} 出界`); near(dot(O.target(c, edge - out / 100), c.mu), edge - out / 100, 1e-9); });
  });
});

test('风险平价：贡献相等，与 SLSQP 一致；有上下限时未触界的资产仍相等', () => {
  for (const c of golden.cases) {
    const w = O.riskParity(c);
    feasible(w, c);
    if (c.riskParity) {
      const rc = w.map((x, i) => x * dot(c.cov[i], w)), t = sum(rc);
      rc.forEach(x => near(x / t, 1 / w.length, 1e-9));
      w.forEach((x, i) => near(x, c.riskParity[i], 2e-3));
    }
  }
  const c = { ...golden.cases[2], lo: 0.02, hi: 0.16 }, w = O.riskParity(c), rc = w.map((x, i) => x * dot(c.cov[i], w));
  feasible(w, c);
  const inside = rc.filter((_, i) => w[i] > 0.02 + 1e-7 && w[i] < 0.16 - 1e-7);
  assert.ok(inside.length > 1 && inside.length < 8);
  inside.forEach(x => near(x / inside[0], 1, 1e-6));
  const half = O.riskParity({ cov: [[0.04, 0], [0, 0.09]], budget: [3, 1] }), r2 = half.map((x, i) => x * x * [0.04, 0.09][i]);
  near(r2[0] / r2[1], 3, 1e-9);
});

test('HRP 与 scipy 聚类版一致；波动率倒数、等权', () => {
  for (const c of golden.cases.filter(x => x.hrp)) {
    O.hrp(c).forEach((x, i) => near(x, c.hrp[i], 1e-8, 'hrp'));
    const iv = c.cov.map((r, i) => 1 / Math.sqrt(r[i]));
    O.invVol(c).forEach((x, i) => near(x, iv[i] / sum(iv), 1e-12));
    O.equal(c).forEach(x => near(x, 1 / c.mu.length, 1e-12));
  }
  assert.deepEqual(O.equal({ cov: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], hi: [0.2, 1, 1] }).map(x => +x.toFixed(12)), [0.2, 0.4, 0.4]);
});

test('有效前沿：收益等距递增、波动不减、两端是最小方差与最高收益', () => {
  for (const c of golden.cases) {
    const f = O.frontier(c, 25);
    assert.equal(f.length, 25);
    f.forEach(p => feasible(p.w, c));
    near(f[0].vol, Math.sqrt(variance(c.minVar, c.cov)), 1e-7);
    for (let i = 1; i < f.length; i++) { assert.ok(f[i].ret > f[i - 1].ret && f[i].vol >= f[i - 1].vol - 1e-10); near(f[i].ret - f[i - 1].ret, f[1].ret - f[0].ret, 1e-9); }
    if (c.lo[0] === 0) near(f.at(-1).ret, Math.max(...c.mu), 1e-12);
    const best = O.evaluate(O.maxSharpe(c), c).sharpe;
    for (const p of [...f, ...O.randomPorts(c, 300, 4)]) assert.ok(p.sharpe <= best + 1e-9);
  }
  assert.equal(O.frontier({ mu: [0.1, 0.1], cov: [[0.04, 0], [0, 0.09]] }).length, 1);
});

test('随机组合：满足约束、可复现', () => {
  const c = golden.cases[3], a = O.randomPorts(c, 200, 7);
  a.forEach(p => feasible(p.w, c));
  assert.deepEqual(a, O.randomPorts(c, 200, 7));
  assert.notDeepEqual(a[0].w, O.randomPorts(c, 1, 8)[0].w);
  near(a[0].vol, Math.sqrt(variance(a[0].w, c.cov)), 1e-12);
});

test('Ledoit–Wolf 收缩与 numpy 版一致，且对角线不变', () => {
  const { list, corr, identity } = golden.lw, a = O.ledoitWolf(list), b = O.ledoitWolf(list, { target: 'identity' });
  near(a.intensity, corr.intensity, 1e-10); near(b.intensity, identity.intensity, 1e-10);
  for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) { near(a.cov[i][j] * 1e4, corr.cov[i][j] * 1e4, 1e-8); near(b.cov[i][j] * 1e4, identity.cov[i][j] * 1e4, 1e-8); }
  const S = covMatrix(list);
  O.shrink(list).forEach((r, i) => near(r[i], S[i][i], 1e-12));
});

test('Black–Litterman：与逆矩阵公式一致，置信度两端成立', () => {
  const { bl } = golden, cov = golden.cases[bl.case].cov, base = { cov, wMkt: bl.wMkt, delta: 2.5, tau: 0.05 };
  const r = O.blackLitterman({ ...base, P: bl.P, Q: bl.Q, conf: bl.conf });
  r.mu.forEach((x, i) => near(x, bl.mu[i], 1e-9));
  r.cov.forEach((row, i) => row.forEach((x, j) => near(x, bl.cov[i][j], 1e-9)));
  const off = O.blackLitterman({ ...base, P: bl.P, Q: bl.Q, conf: 0 }), sure = O.blackLitterman({ ...base, P: bl.P, Q: bl.Q, conf: 1 });
  off.mu.forEach((x, i) => near(x, off.pi[i], 1e-15));
  bl.P.forEach((p, k) => near(dot(p, sure.mu), bl.Q[k], 1e-12, '完全相信'));
  // 没有观点时按均衡收益优化应得回市场组合
  O.maxSharpe({ mu: off.pi, cov, rf: 0 }).forEach((x, i) => near(x, bl.wMkt[i], 1e-9));
});

test('Black–Litterman：复现 He–Litterman (1999) 的德国观点', () => {
  // 论文表 1、2：澳、加、法、德、日、英、美
  const corr = [[1], [0.488, 1], [0.478, 0.664, 1], [0.515, 0.655, 0.861, 1], [0.439, 0.310, 0.355, 0.354, 1], [0.512, 0.608, 0.783, 0.777, 0.405, 1], [0.491, 0.779, 0.668, 0.653, 0.306, 0.652, 1]];
  const sd = [0.16, 0.203, 0.248, 0.271, 0.21, 0.2, 0.187], wMkt = [0.016, 0.022, 0.052, 0.055, 0.116, 0.124, 0.615];
  const cov = sd.map((a, i) => sd.map((b, j) => a * b * (corr[Math.max(i, j)][Math.min(i, j)])));
  const P = [[0, 0, -0.295, 1, 0, -0.705, 0]], r = O.blackLitterman({ cov, wMkt, delta: 2.5, tau: 0.05, P, Q: [0.05] });
  [3.9, 6.9, 8.4, 9.0, 4.3, 6.8, 7.6].forEach((x, i) => assert.ok(Math.abs(r.pi[i] * 100 - x) < 0.06, `π ${i} ${r.pi[i] * 100}`));
  [4.3, 7.6, 9.3, 11.0, 4.5, 7.0, 8.1].forEach((x, i) => assert.ok(Math.abs(r.mu[i] * 100 - x) < 0.06, `μ ${i} ${r.mu[i] * 100}`));
});

test('矛盾的上下限、奇异协方差、单资产、无效输入', () => {
  const c = golden.cases[1];
  for (const f of ALL) {
    for (const [extra, word] of [[{ hi: 0.1 }, '上限'], [{ lo: 0.3 }, '下限'], [{ lo: 0.5, hi: 0.2 }, '下限']]) {
      const w = O[f]({ ...c, ...extra });
      assert.ok(w.length === 5 && w.every(Number.isNaN) && w.reason.includes(word), `${f} ${w.reason}`);
    }
    assert.deepEqual([...O[f]({ mu: [0.1], cov: [[0.04]] })], [1], `${f} 单资产`);
    for (const bad of [undefined, null, {}, { mu: [], cov: [] }, { mu: [1, 2], cov: [[1, NaN], [NaN, 1]] }]) assert.ok([...O[f](bad)].every(x => Number.isNaN(x)), f);
    // 完全相关的重复资产、零方差资产
    const twin = { mu: [0.1, 0.1, 0.05], cov: [[0.04, 0.04, 0.01], [0.04, 0.04, 0.01], [0.01, 0.01, 0.02]] };
    feasible(O[f](twin), twin, `${f} 重复资产`);
    const cash = { mu: [0.02, 0.1], cov: [[0, 0], [0, 0.04]], rf: 0.01 };
    feasible(O[f](cash), cash, `${f} 零方差`);
    // 恰好只有一个可行解
    O[f]({ ...c, hi: 0.2 }).forEach(x => near(x, 0.2, 1e-9));
  }
  const tight = O.target(c, 9);
  assert.ok(tight.every(Number.isNaN) && tight.reason.includes('可行范围'));
  const poor = O.maxSharpe({ ...c, rf: 0.5 });
  feasible(poor, c); assert.ok(poor.note.includes('最小方差'));
  // 只有一个资产跑赢 rf，又被上限压住：同样无解
  assert.ok(O.maxSharpe({ mu: [0.06, 0.01, 0.01], cov: [[0.04, 0, 0], [0, 0.04, 0], [0, 0, 0.04]], rf: 0.05, hi: 0.4 }).note.includes('跑不赢'));
  assert.deepEqual(O.frontier(null), []); assert.deepEqual(O.randomPorts(null), []); assert.deepEqual(O.blackLitterman().mu, []);
});

test('回归：两资产角点、完全对冲、奇异协方差加上下限', () => {
  // 最优解在 100% 单一资产：只剩一个可动资产时的舍入误差曾被当成碰到边界
  const corner = { mu: [0.1335, -0.014], cov: [[0.051953253529980585, 0.018872216115299954], [0.018872216115299954, 0.08710558264236005]], rf: 0.01 };
  assert.deepEqual([...O.maxSharpe(corner)], [1, 0]);
  // 完全负相关：风险贡献无法相等，必须带说明；普通情形不带
  const hedge = O.riskParity({ cov: [[0.04, -0.04, 0], [-0.04, 0.04, 0], [0, 0, 0.09]] });
  feasible(hedge, {}); assert.ok(hedge.note.includes('对冲'));
  assert.equal(O.riskParity(golden.cases[1]).note, undefined);
  // 3 期样本、9 个资产、带上下限：合计曾经不为 1
  const r = rng(5);
  for (let k = 0; k < 40; k++) {
    const cov = covMatrix(Array.from({ length: 9 }, () => { const s = 0.02 + r() * 0.6; return Array.from({ length: 3 + (k % 3) }, () => randn(r) * s); }));
    const ctx = { cov, mu: cov.map(() => r() * 0.2 - 0.04), lo: cov.map(() => r() * 0.1), hi: cov.map(() => 0.15 + r() * 0.3) };
    for (const f of ALL) feasible(O[f](ctx), ctx, `${k} ${f}`);
    O.frontier(ctx, 6).forEach(p => feasible(p.w, ctx, `${k} frontier`));
  }
});

test('随机问题：最优解满足 KKT（可行方向上不能再改进）', () => {
  const r = rng(42);
  for (let k = 0; k < 60; k++) {
    const n = 2 + Math.floor(r() * 14), T = k % 3 ? n + 20 : Math.max(3, n - 2);
    const cov = covMatrix(Array.from({ length: n }, () => { const s = 0.005 + r() * 0.03; return Array.from({ length: T }, () => randn(r) * s); }));
    const mu = Array.from({ length: n }, () => r() * 0.002 - 0.0003), hi = r() < 0.5 ? 1 : Math.min(1, 1.6 / n + r() * 0.3), lo = r() < 0.3 ? -0.1 : 0, ctx = { mu, cov, rf: 0, lo, hi };
    const grads = { minVar: w => cov.map(row => -dot(row, w)), maxKelly: w => mu.map((m, i) => m - dot(cov[i], w)) };
    for (const [name, g] of Object.entries(grads)) {
      const w = O[name](ctx), d = g(w), scale = Math.max(...cov.map((row, i) => row[i]), ...mu.map(Math.abs));
      feasible(w, ctx, `${k} ${name}`);
      // 能增持的资产梯度不应明显高于能减持的资产
      const up = Math.max(...d.filter((_, i) => w[i] < hi - 1e-7)), down = Math.min(...d.filter((_, i) => w[i] > lo + 1e-7));
      assert.ok(!(up - down > 1e-5 * scale), `${k} ${name} KKT ${(up - down) / scale}`);
    }
    if (Math.max(...mu) > 0) {
      const w = O.maxSharpe(ctx), { ret, vol, sharpe } = O.evaluate(w, ctx);
      feasible(w, ctx, `${k} maxSharpe`);
      // 样本少于资产时可能配出样本内零波动的组合：夏普为无穷大（evaluate 给 NaN），不可能再有更好的
      if (vol === 0) assert.ok(ret > 0 && Number.isNaN(sharpe), `${k} 零波动`);
      else for (const p of O.randomPorts(ctx, 60, k)) assert.ok(p.sharpe <= sharpe * (1 + 1e-7) + 1e-9, `${k} maxSharpe`);
    }
  }
});

test('调仓：先卖后买、按手取整、含费不透支', () => {
  const positions = [{ symbol: 'A', qty: 1000, marketValue: 10000 }, { symbol: 'B', qty: 350, marketValue: 7000 }, { symbol: 'C', qty: 55, marketValue: 550 }];
  const r = O.rebalance({ positions, targets: { A: 0.2, D: 0.5 }, cash: 2450, prices: { D: 7 }, lot: 100, feeRate: 0.001 });
  assert.deepEqual(r.map(x => [x.symbol, x.side, x.qty]), [['A', 'sell', 600], ['B', 'sell', 350], ['C', 'sell', 55], ['D', 'buy', 1400]]);
  near(r[0].amount, 6000); near(r[0].fee, 6); near(r[0].from, 0.5); near(r[0].to, 0.2); near(r[3].to, 0.49);
  assert.deepEqual(O.rebalance({ positions, targets: { A: 0.5, B: 0.35, C: 0.0275 }, cash: 2450, lot: 1 }), []);
  assert.deepEqual(O.rebalance({ positions, targets: { A: 0.49, B: 0.35, C: 0.0275 }, cash: 2450, lot: 1, minTrade: 500 }), []);
  near(O.rebalance({ positions, targets: { A: 1 }, cash: 2450, lot: 0 }).at(-1).to, 1, 1e-9);
  assert.deepEqual(O.rebalance({ positions: [{ symbol: 'S', qty: -55, marketValue: -550 }], targets: {}, cash: 5000, lot: 100 }).map(x => [x.side, x.qty, x.toQty]), [['buy', 55, 0]], '买回空头不受手数限制');
  const coin = O.rebalance({ targets: { BTC: 1 }, cash: 1000, prices: { BTC: 612345.67 }, lot: 0, feeRate: 0.001 })[0];
  assert.ok(coin.amount + coin.fee <= 1000 && coin.amount + coin.fee > 999.9, '零碎份额一分钱也不超支');
  const r1 = rng(3);
  for (let k = 0; k < 300; k++) {
    const n = 1 + Math.floor(r1() * 6), lot = [0, 1, 100, 0.001][k % 4], feeRate = r1() * 0.003, cash = r1() * 5000;
    const pos = Array.from({ length: n }, (_, i) => { const qty = Math.floor(r1() * 9) * (lot || 1), price = 1 + r1() * 90; return { symbol: `S${i}`, qty, price, marketValue: qty * price }; });
    const raw = pos.map(() => r1()), targets = Object.fromEntries(pos.map((p, i) => [p.symbol, raw[i] / sum(raw)]));
    const orders = O.rebalance({ positions: pos, targets, cash, lot, feeRate });
    let left = cash;
    for (const o of orders) {
      left += o.side === 'sell' ? o.amount - o.fee : -o.amount - o.fee;
      assert.ok(left >= -1e-6, `${k} 现金透支 ${left}`);
      assert.ok(o.toQty >= -1e-9 && o.qty > 0);
      if (lot) assert.ok(Math.abs(o.qty / lot - Math.round(o.qty / lot)) < 1e-6, `${k} 不是整手 ${o.qty}`);
    }
  }
  for (const bad of [undefined, {}, { positions: null, targets: null }, { positions: [{ symbol: 'A', qty: 0, marketValue: 0 }], targets: { A: 1 }, cash: 100 }]) assert.deepEqual(O.rebalance(bad), []);
});

test('30 个资产的整条前沿足够快', () => {
  const r = rng(1), n = 30, cov = covMatrix(Array.from({ length: n }, () => Array.from({ length: 250 }, () => randn(r) * 0.01))), mu = Array.from({ length: n }, () => r() * 0.001);
  const t0 = performance.now();
  assert.equal(O.frontier({ mu, cov }, 40).length, 40);
  for (const f of ALL) O[f]({ mu, cov, hi: 0.2 });
  assert.ok(performance.now() - t0 < 3000, `${performance.now() - t0} ms`);
});
