// 对照值由 numpy / scipy / pandas 算出，两边用同一个 Park–Miller 随机序列
import test from 'node:test';
import assert from 'node:assert/strict';
import { align, backtestPair, clip, corrTable, egP, fitPair, matrixSummary, qq, rangeFrom, ranks, regress, seasonality, tails, weekly, zscore } from '../js/lib/compare.js';
import { returns } from '../js/lib/stats.js';

const near = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) <= e, `${a} ≈ ${b}`);
const DAY = 86400000, N = 400;
function normals(seed, n) {
  let x = seed;
  const u = () => (x = (x * 16807) % 2147483647) / 2147483647;
  return Array.from({ length: n }, () => { let s = 0; for (let i = 0; i < 12; i++) s += u(); return s - 6; });
}
const e1 = normals(11, N), e2 = normals(97, N);
let sum = 0;
const b = e1.map(e => 100 * Math.exp((sum += 0.01 * e)));
let s = 0;
const a = b.map((x, i) => 50 * Math.exp(0.8 * Math.log(x / 100) + (s = i ? 0.9 * s + 0.01 * e2[i] : 0)));
const t = b.map((_, i) => Date.UTC(2024, 0, 3) + i * DAY);

test('按日期取交集，截取从基准日算起', () => {
  const x = align([{ t: [1, 2, 3, 5, 6], c: [1, 2, 3, 5, 6] }, { t: [2, 3, 4, 5], c: [20, NaN, 40, 50] }]);
  assert.deepEqual(x, { t: [2, 5], c: [[2, 5], [20, 50]] });
  assert.deepEqual(align([{ t: [1], c: [1] }, { t: [2], c: [2] }]).t, []);
  assert.deepEqual(align([]), { t: [], c: [] });
  assert.equal(rangeFrom('1m', Date.UTC(2026, 2, 31)), Date.UTC(2026, 1, 28));
  assert.equal(rangeFrom('ytd', Date.UTC(2026, 5, 1)), Date.UTC(2025, 11, 31));
  assert.equal(rangeFrom('all', 0), -Infinity);
  assert.deepEqual(clip({ t: [1, 3, 5, 7], c: [[1, 3, 5, 7]] }, 4, 6), { t: [3, 5], c: [[3, 5]] });
  assert.deepEqual(clip({ t: [1, 3], c: [[1, 3]] }, -Infinity).t, [1, 3]);
});

test('周线取每周最后一根', () => {
  const w = weekly({ t, c: [b] });
  assert.equal(w.t.length, 58);
  near(w.c[0][5], 105.69344609430722);
});

test('皮尔逊、斯皮尔曼、回归和涨跌两侧 Beta', () => {
  const ra = returns(a), rb = returns(b);
  near(corrTable([ra, rb])[0][1], 0.6415220934746505);
  near(corrTable([ra, rb], 'spearman')[0][1], 0.6357428118033778);
  assert.deepEqual(ranks([3, 1, 3, 2]), [3.5, 1, 3.5, 2]);
  const f = regress(rb, ra, 365);
  near(f.b, 0.8863384380745112);
  near(f.alphaYear, -1.136837393292468e-5 * 365, 1e-10);
  near(f.betaUp, 0.8759241629947583);
  near(f.betaDown, 0.9563816312446979);
  const m = matrixSummary([[1, 0.5, -0.2], [0.5, 1, 0.3], [-0.2, 0.3, 1]]);
  near(m.avg, 0.2);
  assert.deepEqual([m.top.i, m.top.j, m.low.i, m.low.j], [0, 1, 0, 2]);
  near(m.each[0], 0.15);
});

test('季节性：首月不计入平均，星期效应', () => {
  const r = seasonality({ t, c: b });
  assert.deepEqual(r.years, [2024, 2025]);
  near(r.grid[0][2], -0.08593815473371769);
  assert.equal(r.months[0].n, 1); // 2024 年 1 月是首月，只剩 2025 年
  near(r.months[0].avg, 0.014925724713599653);
  assert.equal(r.done, false); // 末根 2025-02-05，二月没走完
  assert.equal(r.weekdays.length, 7);
  near(r.weekdays[0].avg, 0.001915590978343342);
  const work = t.filter(x => new Date(x).getUTCDay() % 6);
  assert.equal(seasonality({ t: work, c: work.map((_, i) => 100 + i) }).weekdays.length, 5);
});

test('配对：对冲比例、Engle–Granger 检验、z 值', () => {
  const p = fitPair(a, b, { lags: 1 });
  near(p.beta, 0.7524279511620013);
  near(p.t, -4.610723193411681, 1e-6);
  near(p.p, 0.0008008315616414186, 1e-8);
  assert.equal(p.linked, true);
  near(egP(-3.33613), 0.05, 1e-4);
  near(egP(-3.04445), 0.1, 1e-4);
  near(zscore(p.spread, 60).at(-1), -0.32864271997458755, 1e-8);
  near(zscore(p.spread).at(-1), -0.7219943779377526, 1e-8);
  assert.equal(fitPair(a, b, { ratio: true }).beta, 1);
});

test('配对回测：次日生效、平仓、止损后等待', () => {
  const pa = [100, 100, 102, 104, 104, 104], pb = Array(6).fill(100);
  const r = backtestPair({ a: pa, b: pb, beta: 1, z: [0, -2.5, -1, -0.2, 0, 0], cost: 0 });
  assert.equal(r.trades.length, 1);
  assert.deepEqual([r.trades[0].from, r.trades[0].to, r.trades[0].side], [1, 3, 1]);
  near(r.trades[0].r, (1 + 0.02 / 2) * (1 + (104 / 102 - 1) / 2) - 1);
  near(r.equity.at(-1), 1 + r.trades[0].r);
  const c = backtestPair({ a: pa, b: pb, beta: 1, z: [0, -2.5, -1, -0.2, 0, 0], cost: 0.01 });
  near(c.equity.at(-1), 0.99 * 0.99 * (1 + r.trades[0].r), 1e-12);
  const stop = backtestPair({ a: Array(8).fill(1), b: Array(8).fill(1), beta: 1, z: [-3, -5, -3, -3, -1, -3, -3, -3], cost: 0 });
  assert.deepEqual(stop.trades.map(x => [x.from, x.to, !!x.open]), [[0, 1, false], [5, 7, true]]);
});

test('QQ 与尾部', () => {
  const x = returns(a), q = qq(x);
  near(q.points[0].x, -3.0225839367682736, 1e-6);
  assert.ok(q.points.length >= 80 && q.points.length < x.length);
  assert.ok(q.points.every((p, i) => !i || p.y >= q.points[i - 1].y));
  const tail = tails([...Array(98).fill(0), 10, -10]);
  assert.equal(tail[0].days, 2);
  near(tail[0].normal, 4.550026, 1e-5);
});
