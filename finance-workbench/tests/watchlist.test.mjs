import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchSymbols, rowMetrics } from '../js/lib/watchlist.js';

const D = 86400000;
const bar = (t, c, v = 100) => ({ t, o: c, h: c + 1, l: c - 1, c, v });

test('涨幅、年初至今、52 周位置与量比', () => {
  const start = Date.UTC(2025, 11, 22);
  const bars = Array.from({ length: 30 }, (_, i) => bar(start + i * D, 100 + i, i === 29 ? 300 : 100));
  const m = rowMetrics(bars);
  assert.equal(m.r5, 129 / 124 - 1);
  assert.equal(m.r20, 129 / 109 - 1);
  assert.equal(m.ytd, 129 / 109 - 1); // 12 月 31 日收 109
  assert.equal(m.high52, 130);
  assert.equal(m.low52, 99);
  assert.ok(Math.abs(m.pos52 - 30 / 31) < 1e-12);
  assert.equal(m.volRatio, 3);
  assert.equal(rowMetrics(bars, 0.5).volRatio, 6);
  assert.equal(m.spark.length, 30);
});
test('数据不足时给出 NaN 而不是报错', () => {
  assert.ok(Number.isNaN(rowMetrics([]).r5));
  assert.ok(Number.isNaN(rowMetrics([bar(0, 10)]).ytd));
});
test('批量识别代码和名称', () => {
  const list = [{ symbol: 'XLBD', name: '星澜半导体' }, { symbol: 'IDX300', name: '沪深 300 模拟' }, { symbol: 'BTC', name: '比特币' }];
  assert.deepEqual(matchSymbols('xlbd, 比特币\n沪深 300 模拟\n不存在 btc', list), { found: ['XLBD', 'BTC', 'IDX300'], missing: [] });
  assert.deepEqual(matchSymbols('没有这个；ABCD', list), { found: [], missing: ['没有这个', 'ABCD'] });
});
