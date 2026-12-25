import test from 'node:test';
import assert from 'node:assert/strict';
import {
  countSince, mergeTail, normalizeView, paperFills, patternStats, periodReturns, pivots, rangeInterval, rangeStart, riskStats, studiesFor, studyTitle, swingLevels, templateStudies, TEMPLATES, tradeMarks, valueArea,
} from '../js/lib/chart.js';

const DAY = 86400000;
const near = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) < e, `${a} ≈ ${b}`);
const bar = (i, c, o = c, h = Math.max(o, c), l = Math.min(o, c), v = 1) => ({ t: Date.UTC(2024, 0, 1) + i * DAY, o, h, l, c, v });

test('枢轴点：高 110 低 90 收 105 手算', () => {
  const p = pivots({ h: 110, l: 90, c: 105 });
  const get = (k, name) => p[k].find(x => x.name === name).price;
  near(get('classic', 'P'), 305 / 3);
  near(get('classic', 'R1'), 610 / 3 - 90);
  near(get('classic', 'S2'), 305 / 3 - 20);
  near(get('classic', 'R3'), 110 + 2 * (305 / 3 - 90));
  near(get('classic', 'S3'), 90 - 2 * (110 - 305 / 3));
  near(get('fibonacci', 'R1'), 305 / 3 + 7.64);
  near(get('fibonacci', 'S2'), 305 / 3 - 12.36);
  near(get('camarilla', 'R3'), 110.5);
  near(get('camarilla', 'R4'), 116);
  near(get('camarilla', 'S1'), 105 - 22 / 12);
  for (const list of Object.values(p)) assert.deepEqual(list.map(x => x.price), list.map(x => x.price).sort((a, b) => b - a));
});

test('前高前低：相近的并成一档，由近到远', () => {
  // 两个高点 120、120.2，一个低点 80，现价 100
  const path = [100, 105, 112, 120, 112, 105, 98, 90, 80, 90, 98, 105, 112, 120.2, 112, 105, 100, 100, 100, 100];
  const { above, below } = swingLevels(path.map((c, i) => bar(i, c)), { k: 3 });
  assert.equal(above.length, 1);
  assert.equal(above[0].touches, 2);
  near(above[0].price, 120.1);
  near(below[0].price, 80);
  assert.deepEqual(swingLevels([bar(0, 1)]), { above: [], below: [] });
});

test('成交密集区', () => {
  const at = (p, v) => ({ t: 0, o: p, h: p, l: p, c: p, v });
  const a = valueArea([at(0, 5), at(5, 100), at(6, 30), at(4, 20), at(10, 5)], 10);
  near(a.poc, 5.5);
  assert.deepEqual([a.low, a.high], [5, 7]); // 100 + 30 = 130 > 160 × 0.7
  assert.equal(valueArea([at(1, 0), at(2, 0)], 5), null);
});

test('区间、周期选择与合并', () => {
  const bars = Array.from({ length: 400 }, (_, i) => bar(i, 100 + i));
  const last = bars[399].t; // 2025-02-03
  assert.equal(countSince(bars, rangeStart('1m', last)), 31);
  assert.equal(countSince(bars, rangeStart('ytd', last)), 34);
  assert.equal(countSince(bars, -Infinity), 400);
  assert.deepEqual([rangeInterval(30, '60m'), rangeInterval(91, '60m'), rangeInterval(30, '1w'), rangeInterval(365, '1mo'), rangeInterval(2551, '1d'), rangeInterval(8321, '1d')], ['60m', '1d', '1d', '1d', '1w', '1mo']);
  const r = Object.fromEntries(periodReturns(bars));
  near(r['1 日'], 499 / 498 - 1);
  near(r['今年'], 499 / 465 - 1); // 2024 年有 366 天，年末收盘 465
  near(r['1 年'], 499 / 134 - 1);
  assert.ok(Number.isNaN(r['3 年']));

  const tail = [bars[398], { ...bars[399], c: 1 }, bar(400, 2)];
  assert.equal(mergeTail(bars, [bars[398], { ...bars[399] }]), bars);
  const next = mergeTail(bars, tail);
  assert.deepEqual([next.length, next[399].c, next[400].c], [401, 1, 2]);
  assert.equal(mergeTail(bars, [bar(405, 1)]), null);
});

test('统计：Beta、52 周位置、形态表现', () => {
  let x = 100, y = 50;
  const a = [], b = [];
  for (let i = 0; i < 200; i++) {
    const r = Math.sin(i * 1.7) * 0.01;
    x *= 1 + 2 * r;
    y *= 1 + r;
    a.push(bar(i, x));
    b.push(bar(i, y));
  }
  const s = riskStats(a, b);
  near(s.beta, 2, 1e-9);
  near(s.corr, 1, 1e-9);
  near(s.pos, (a[199].c - Math.min(...a.map(q => q.c))) / (Math.max(...a.map(q => q.c)) - Math.min(...a.map(q => q.c))));
  assert.deepEqual(riskStats([]), {});
  const bars = [100, 110, 120, 130, 90].map((c, i) => bar(i, c));
  const [g] = patternStats(bars, [{ key: 'k', name: '甲', dir: 1, i: 0 }, { key: 'k', name: '甲', dir: 1, i: 3 }, { key: 'k', name: '甲', dir: 1, i: 4 }], 1);
  assert.equal(g.n, 3);
  near(g.avg, (0.1 + 90 / 130 - 1) / 2);
  assert.equal(g.up, 0.5);
});

test('成交标记', () => {
  const m = tradeMarks([{ symbol: 'A', type: 'sell', date: '2024-02-01', price: 3, qty: 50, portfolioId: 'p' }, { symbol: 'A', type: 'buy', date: '2024-01-02', price: 2, qty: 100 }, { symbol: 'A', type: 'dividend', date: '2024-01-03' }, { symbol: 'B', type: 'buy', date: '2024-01-02' }], 'A', id => (id ? '长期' : ''));
  assert.deepEqual(m.map(x => [x.kind, x.t, x.text]), [['buy', Date.UTC(2024, 0, 2), '100'], ['sell', Date.UTC(2024, 1, 1), '50 · 长期']]);
  const f = paperFills({ orders: [{ id: 1, symbol: 'A', side: 'buy', qty: 1, price: 9, status: 'filled', filledAt: 5 }, { id: 2, symbol: 'A', side: 'sell', qty: 1, price: 9, status: 'open', t: 6 }] }, 'A');
  assert.deepEqual(f, [{ id: 1, t: 5, side: 'buy', qty: 1, price: 9 }]);
  assert.deepEqual(paperFills(undefined, 'A'), []);
});

test('页面设置清洗与模板', () => {
  const v = normalizeView({ type: 'pie', grid: 3, compare: ['A', 'A', 5, 'B', 'C', 'D', 'E'], studies: [{ key: 'rsi', params: { n1: 9999, n2: 'x' }, color: 'red' }, { key: 'nope' }, null], panes: [{ interval: '7d' }, { symbol: 'X', interval: '5m' }] });
  assert.deepEqual([v.type, v.grid, v.compare.join('')], ['candle', 1, 'ABCD']);
  assert.equal(v.studies.length, 1);
  assert.deepEqual(v.studies[0].params, { n1: 250, n2: 12, n3: 24 });
  assert.equal(v.studies[0].color, undefined);
  assert.deepEqual(v.panes.slice(0, 2), [{ symbol: null, interval: '1d' }, { symbol: 'X', interval: '5m' }]);
  assert.deepEqual(normalizeView(null).studies.map(s => s.key), ['ma', 'vol', 'macd']);
  assert.deepEqual(normalizeView({ studies: [] }).studies, []);
  const split = normalizeView({ split: true, byInterval: { '5m': [{ key: 'vwap' }] } });
  assert.deepEqual([studiesFor(split, '5m')[0].key, studiesFor(split, '1d')[0].key], ['vwap', 'ma']);
  assert.equal(studyTitle(v.studies[0]), 'RSI 250/12/24');
  assert.equal(studyTitle(templateStudies(TEMPLATES[2])[1]), 'MA 20/60');
});
