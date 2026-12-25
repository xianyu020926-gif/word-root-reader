import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as S from '../js/lib/stats.js';

const g = JSON.parse(fs.readFileSync(new URL('./fixtures/stats-golden.json', import.meta.url)));
const { x, y, z } = g, DAY = 86400000;

/** 递归比较数值；相对误差，接近零时看绝对误差。 */
function close(a, b, tol = 1e-10, path = '') {
  if (Array.isArray(b)) { assert.equal(a.length, b.length, `${path} 长度`); b.forEach((v, i) => close(a[i], v, tol, `${path}[${i}]`)); return; }
  if (b && typeof b === 'object') { for (const k of Object.keys(b)) close(a[k], b[k], tol, `${path}.${k}`); return; }
  assert.ok(Math.abs(a - b) <= tol * Math.max(Math.abs(b), 1e-3), `${path}: ${a} ≠ ${b}`);
}

test('描述统计与 numpy、scipy 一致', () => {
  close([S.mean(x), S.median(x), S.variance(x), S.std(x), S.std(x, 0)], [g.mean, g.median, g.var, g.std, g.std0]);
  close([S.skew(x), S.skew(x, true), S.kurt(x), S.kurt(x, true)], [g.skew, g.skew_pop, g.kurt, g.kurt_pop]);
  for (const [p, v] of g.quantile) close(S.quantile(x, p), v);
  close(S.quantile(x, g.quantile.map(q => q[0])), g.quantile.map(q => q[1]));
});

test('协方差、相关、回归', () => {
  close(S.covMatrix([x, y, z]), g.cov);
  close(S.corrMatrix([x, y, z]), g.corr);
  close([S.cov(x, y), S.corr(x, y)], [g.cov[0][1], g.corr[0][1]]);
  close(S.linreg(x, y), g.linreg);
  close(S.rollingCorr(x, y, 20).slice(19), g.rolling_corr, 1e-9);
  assert.ok(S.rollingCorr(x, y, 20).slice(0, 19).every(Number.isNaN));
});

test('正态分布：累计、密度、分位数，尾部也准确', () => {
  // scipy 的 cdf 在 −37 处自身有约 2e-13 的相对误差
  for (const [a, v] of g.cdf) assert.ok(Math.abs(S.normCdf(a) / v - 1) < 1e-12, `cdf(${a})`);
  for (const [a, v] of g.pdf) close(S.normPdf(a), v, 1e-12);
  for (const [p, v] of g.inv) assert.ok(Math.abs(S.normInv(p) - v) <= 1e-11 * Math.max(1, Math.abs(v)), `inv(${p}) ${S.normInv(p)} ${v}`);
  for (const p of [1e-12, 0.02, 0.4, 0.77, 0.9999]) close(S.normCdf(S.normInv(p)), p, 1e-12);
  assert.deepEqual([S.normInv(0), S.normInv(1), S.normInv(-1), S.normCdf(NaN)], [-Infinity, Infinity, NaN, NaN]);
});

test('正态性与自相关检验', () => {
  close(S.jarqueBera(x), g.jb);
  close(S.acf(x, 5), g.acf);
  assert.equal(S.autocorr(x, 3), S.acf(x, 5)[2]);
});

test('ADF 与 statsmodels 一致，含 AIC 自动选阶', () => {
  for (const [key, series, lags] of [['walk', g.walk], ['ar', g.ar], ['ar_lag2', g.ar, 2], ['ret_lag0', x, 0]]) close(S.adf(series, lags), g.adf[key], 1e-8, key);
  assert.ok(g.adf.walk.lags > 0);
  assert.equal(S.adf(g.walk).stationary, false);
  assert.equal(S.adf(g.ar).stationary, true);
  assert.ok(Number.isNaN(S.adf([1, 2]).t) && Number.isNaN(S.adf(new Array(50).fill(3)).t));
});

test('半衰期与赫斯特指数', () => {
  close(S.halfLife(g.ar), g.half_life, 1e-9);
  close(S.hurst(g.walk), g.hurst, 1e-9);
  assert.equal(S.halfLife([1, 2, 4, 8, 16, 32]), Infinity);
  const r = S.rng(5), noise = Array.from({ length: 2000 }, () => S.randn(r)), walk = S.cumulate(noise.map(() => 0));
  noise.forEach((e, i) => { walk[i + 1] = walk[i] + e; });
  assert.ok(Math.abs(S.hurst(walk) - 0.5) < 0.06, `随机游走 ${S.hurst(walk)}`);
  assert.ok(S.hurst(noise) < 0.1, `白噪声 ${S.hurst(noise)}`);
});

test('收益、净值、回撤', () => {
  const c = [100, 110, 99, 99, 121];
  close(S.returns(c), [0.1, -0.1, 0, 22 / 99]);
  close(S.logReturns(c)[0], Math.log(1.1));
  close(S.cumulate(S.returns(c), 100), c);
  assert.deepEqual(S.returns([0, 5]), [NaN]);
  const d = S.drawdown([1, 2, 1.5, 1.8, 2, 3, 2.7]);
  close(d.series, [0, 0, -0.25, -0.1, 0, 0, -0.1]);
  close(d.max, -0.25);
  assert.deepEqual([d.peak, d.trough, d.recovery, d.length], [1, 2, 4, 3]);
  const open = S.drawdown([5, 4, 3, 4]);
  assert.deepEqual([open.peak, open.trough, open.recovery, open.length], [0, 2, NaN, 3]);
  assert.deepEqual([S.drawdown([1, 2, 3]).max, S.drawdown([1, 2, 3]).length], [0, 0]);
  close(S.ewmaVol(x), g.ewma);
});

test('滚动计算与直方图', () => {
  assert.deepEqual(S.rolling([1, 2, 3, 4], 2, w => w[0] + w[1]), [NaN, 3, 5, 7]);
  assert.deepEqual(S.rolling([1, NaN, 3, 4, 5], 2, S.mean), [NaN, NaN, NaN, 3.5, 4.5]);
  const h = S.histogram(x, 12);
  assert.deepEqual(h.map(b => b.n), g.hist.n);
  close(h.map(b => b.lo).concat(h.at(-1).hi), g.hist.edges);
  assert.deepEqual(S.histogram([2, 2, 2], 1), [{ lo: 1.5, hi: 2.5, n: 3 }]);
});

test('矩阵运算', () => {
  const { a, inv, chol, b, solve, square } = g.matrix;
  close(S.matInv(a), inv);
  close(S.cholesky(a), chol);
  close(S.solve(a, b), solve);
  close(S.matMul(a, a), square);
  close(S.matMul(a, solve), b);
  close(S.matMul(b, a), a[0].map((_, j) => b.reduce((s, v, i) => s + v * a[i][j], 0)));
  assert.deepEqual(S.transpose([[1, 2, 3], [4, 5, 6]]), [[1, 4], [2, 5], [3, 6]]);
  assert.ok(S.matInv([[1, 2], [2, 4]]).flat().every(Number.isNaN));
  assert.ok(S.cholesky([[1, 2], [2, 1]]).flat().every(Number.isNaN));
  // 资产多于样本时协方差只是半正定，分解仍要还原原矩阵
  const cov = S.covMatrix([x.slice(0, 3), y.slice(0, 3), z.slice(0, 3), x.slice(3, 6), y.slice(3, 6)]), L = S.cholesky(cov);
  S.matMul(L, S.transpose(L)).forEach((row, i) => row.forEach((v, j) => assert.ok(Math.abs(v - cov[i][j]) < 1e-12)));
});

test('随机数可复现，分布正确', () => {
  assert.equal(S.rng(42)(), S.rng(42)());
  assert.notEqual(S.rng(42)(), S.rng(43)());
  assert.equal(S.rng('组合A')(), S.rng('组合A')());
  const r = S.rng(1), u = Array.from({ length: 50000 }, r), e = S.rng(2), n = Array.from({ length: 50000 }, () => S.randn(e));
  assert.ok(u.every(v => v >= 0 && v < 1) && Math.abs(S.mean(u) - 0.5) < 0.005 && Math.abs(S.variance(u) - 1 / 12) < 0.001);
  assert.ok(Math.abs(S.mean(n)) < 0.02 && Math.abs(S.std(n) - 1) < 0.02 && S.jarqueBera(n).p > 0.001 && Math.abs(S.autocorr(n)) < 0.02);
});

test('缺失值剔除，退化输入返回 NaN 或空数组', () => {
  assert.equal(S.mean([1, NaN, 3]), 2);
  close(S.corr([1, 2, NaN, 4], [2, 4, 100, 8]), 1);
  close(S.covMatrix([[1, 2, NaN, 4], [2, 4, 9, 8]])[0][1], S.cov([1, 2, 4], [2, 4, 8]));
  assert.ok(Number.isNaN(S.corr([1, 1, 1], [1, 2, 3])));
  assert.equal(S.std([0.1, 0.1, 0.1]), 0);
  assert.ok(Number.isNaN(S.corrMatrix([[1, 1, 1], [1, 2, 3]])[0][1]));
  for (const f of [S.mean, S.median, S.variance, S.std, S.skew, S.kurt, S.halfLife, S.hurst, S.autocorr, S.barsPerYear]) {
    for (const input of [[], undefined, null, [NaN]]) assert.ok(Number.isNaN(f(input)), f.name);
  }
  for (const f of [S.returns, S.logReturns, S.ewmaVol, S.histogram, S.covMatrix, S.corrMatrix, S.matInv, S.cholesky, S.transpose, S.acf]) assert.deepEqual(f([]), [], f.name);
  assert.ok(Number.isNaN(S.linreg([1, 1], [2, 3]).b) && Number.isNaN(S.jarqueBera([]).p));
});

test('年化频率由时间戳推断', () => {
  const from = Date.UTC(2023, 0, 2), every = (n, ms) => Array.from({ length: n }, (_, i) => from + i * ms);
  const weekdays = every(700, DAY).filter(t => ![0, 6].includes(new Date(t).getUTCDay()));
  const months = Array.from({ length: 40 }, (_, i) => Date.UTC(2020, i, 1));
  assert.equal(S.barsPerYear(every(400, DAY)), 365);
  assert.equal(S.barsPerYear(weekdays), 252);
  assert.equal(S.barsPerYear(weekdays.filter((_, i) => i % 23)), 252, '含节假日');
  assert.equal(S.barsPerYear(every(100, 7 * DAY)), 52);
  assert.equal(S.barsPerYear(months), 12);
  assert.equal(S.barsPerYear(months.filter((_, i) => i % 3 === 0)), 4);
  assert.equal(S.barsPerYear(months.filter((_, i) => i % 12 === 0)), 1);
  assert.equal(S.barsPerYear(every(500, 3600000)), 24 * 365);
  assert.equal(S.barsPerYear(every(500, 900000)), 96 * 365);
  const session = weekdays.slice(0, 30).flatMap(d => [1.5, 2.5, 5, 6].map(h => d + h * 3600000));
  assert.equal(S.barsPerYear(session), 4 * 252);
  assert.equal(S.barsPerYear(every(400, DAY).map(t => ({ t }))), 365);
  assert.equal(S.barsPerYear(weekdays.map(t => new Date(t).toISOString().slice(0, 10))), 252);
});
