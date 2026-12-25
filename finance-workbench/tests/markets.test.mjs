import test from 'node:test';
import assert from 'node:assert/strict';
import { baseline, breadth, distribution, quadrant, rankIn, rotation, sectorStats, snapshot, temperature } from '../js/lib/markets.js';

const DAY = 86400000;
const near = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) <= e, `${a} ≈ ${b}`);
const line = (n, f, start = Date.UTC(2025, 0, 1)) => Array.from({ length: n }, (_, i) => ({ t: start + i * DAY, o: f(i), h: f(i) + 1, l: f(i) - 1, c: f(i), v: 100 }));

test('区间涨幅从各自的基准收盘算起', () => {
  const bars = line(400, i => 100 + i); // 2025-01-01 起，末根是 2026-02-04
  const s = snapshot(baseline(bars), { price: 499, high: 500, low: 498 });
  near(s.chg.day, 499 / 498 - 1);
  near(s.chg.d5, 499 / 494 - 1);
  near(s.chg.d20, 499 / 479 - 1);
  near(s.chg.d60, 499 / 439 - 1);
  near(s.chg.ytd, 499 / 464 - 1); // 2025-12-31 是第 365 根，收盘 100 + 364
  assert.equal(s.above20 && s.above60, true);
  assert.equal(s.newHigh, true); // 前 364 根最高 499
  assert.equal(s.newLow, false);
  assert.equal(baseline(line(1, () => 1)), null);
});

test('宽度按显示的两位小数数涨跌，分布两端开口', () => {
  const rows = [0.02, 0.00004, -0.01, -0.08].map(day => ({ chg: { day }, above20: day > 0, above60: false, newHigh: day === 0.02, newLow: false }));
  const b = breadth(rows);
  assert.deepEqual([b.up, b.flat, b.down, b.highs.length], [1, 1, 2, 1]);
  near(b.above20, 0.5);
  const d = distribution([0.02, 0.00004, -0.01, -0.08, 0.3, NaN]);
  assert.equal(d.length, 12);
  assert.equal(d.reduce((a, x) => a + x.n, 0), 5);
  assert.deepEqual([d[0].n, d[0].openLo, d[11].n, d[11].openHi], [1, true, 1, true]);
  assert.equal(d.find(x => x.lo === 0.02).n, 1);
  assert.equal(d.find(x => x.lo === -0.01).n, 1);
});

test('板块：市值加权按期初市值，平均市盈率是总市值除总利润', () => {
  const rows = [
    { symbol: 'A', sector: '银行', cap: 110, earn: 10, chg: { day: 0.1 } },
    { symbol: 'B', sector: '银行', cap: 270, earn: 28, chg: { day: -0.1 } },
    { symbol: 'C', sector: '医药', cap: 50, earn: -1, chg: { day: 0.02 } },
  ];
  const [first, bank] = sectorStats(rows);
  assert.equal(first.sector, '医药');
  assert.ok(Number.isNaN(first.pe));
  near(bank.avg, 0);
  near(bank.capAvg, 380 / 400 - 1);
  near(bank.pe, 10);
  near(bank.up, 0.5);
  assert.equal(bank.leader.symbol, 'A');
});

test('轮动：跑赢大盘为正，象限按两轴正负', () => {
  const up = Array.from({ length: 80 }, (_, i) => 100 * 1.01 ** i), flat = Array(80).fill(100);
  const [a, b] = rotation([{ name: '甲', closes: [up] }, { name: '乙', closes: [flat] }]);
  near(a.x, (1.01 ** 20 - 1) / 2);
  near(a.x + b.x, 0);
  near(a.y, 0);
  assert.equal(a.trail.length, 6);
  assert.deepEqual([quadrant(1, 1), quadrant(1, -1), quadrant(-1, -1), quadrant(-1, 1)], ['领先', '转弱', '落后', '改善']);
});

test('百分位和市场温度', () => {
  near(rankIn([1, 2, 3, 4], 3), 2.5 / 4);
  assert.ok(Number.isNaN(rankIn([], 1)));
  const wave = k => Array.from({ length: 520 }, (_, i) => 100 * Math.exp(0.001 * i + 0.02 * Math.sin((i + k) / 9)));
  const hot = temperature([wave(0), wave(3), wave(7)]);
  assert.equal(hot.parts.length, 4);
  assert.equal(hot.history.length, 120);
  near(hot.score, hot.parts.reduce((a, p) => a + p.score, 0) / 4);
  assert.ok(hot.parts.every(p => p.score >= 0 && p.score <= 100));
  const fall = temperature([Array.from({ length: 520 }, (_, i) => 100 * 0.995 ** i)]);
  assert.equal(fall.parts[0].score, 0); // 一路下跌：没有股票在均线上方
  assert.equal(fall.parts[3].score, 0); // 离高点超过三成
  assert.equal(temperature([]), null);
});
