import test from 'node:test';
import assert from 'node:assert/strict';
import { FIELDS, metricsOf } from '../js/lib/screener-fields.js';
import { SCHEMES } from '../js/lib/screener-schemes.js';
import { FACTOR_SETS, complete, describe, describeScreen, fieldGuide, newRule, passes, percentiles, readScreen, runScreen, scoreRows, show, test as hit } from '../js/lib/screener.js';

const near = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) <= e, `${a} ≈ ${b}`);
const R = (field, op, value) => ({ field, op, value });
const rows = [
  { symbol: 'A', sector: '银行', pe: 6, roe: 0.12, maBull: true, r20: 0.05 },
  { symbol: 'B', sector: '银行', pe: 8, roe: 0.08, maBull: false, r20: -0.02 },
  { symbol: 'C', sector: '医药', pe: 30, roe: 0.2, maBull: true, r20: 0.01 },
  { symbol: 'D', sector: '医药', pe: NaN, roe: 0.3, maBull: null, r20: 0 },
];

test('条件判断：区间不分先后，等于按显示位数，缺数据一律不满足', () => {
  assert.equal(hit(R('pe', '<=', 6), rows[0]), true);
  assert.equal(hit(R('pe', '<', 6), rows[0]), false);
  assert.equal(hit(R('pe', 'between', [10, 5]), rows[1]), true);
  assert.equal(hit(R('roe', '=', 0.12), { roe: 0.12004 }), true);
  assert.equal(hit(R('roe', '=', 0.12), { roe: 0.121 }), false);
  assert.equal(hit(R('pe', '<=', 100), rows[3]), false);
  assert.equal(hit(R('maBull', '=', false), rows[3]), false);
  assert.equal(hit(R('sector', 'in', ['医药']), rows[2]), true);
  assert.equal(hit(R('sector', 'notin', ['医药']), rows[2]), false);
});

test('没填完的条件不参与；漏斗按书写顺序累计', () => {
  assert.equal(complete(R('pe', '<=', NaN)), false);
  assert.equal(complete(R('sector', 'in', [])), false);
  assert.equal(complete(R('pe', 'in', ['x'])), false);
  const s = { join: 'and', groups: [{ join: 'and', rules: [R('pe', '<=', 40), R('roe', '>=', 0.1), R('pb', '<=', NaN)] }, { join: 'or', rules: [R('sector', 'in', ['医药']), R('r20', '>', 0.04)] }] };
  const { rows: out, steps } = runScreen(rows, s);
  assert.deepEqual(out.map(r => r.symbol), ['A', 'C']);
  assert.deepEqual(steps.map(x => [x.alone, x.left]), [[3, 3], [3, 2], [NaN, NaN], [2, 1], [1, 2]]);
  assert.equal(passes({ join: 'and', groups: [{ join: 'and', rules: [] }] }, rows[0]), true);
  assert.equal(runScreen(rows, { join: 'or', groups: [{ join: 'and', rules: [R('pe', '>', 20)] }, { join: 'and', rules: [R('roe', '<', 0.1)] }] }).rows.length, 2);
});

test('文字说明', () => {
  assert.equal(describe(R('roe', '>=', 0.15)), 'ROE ≥ 15%');
  assert.equal(describe(R('pe', 'between', [20, 5])), '市盈率在 5 到 20 之间');
  assert.equal(describe(R('cap', '<=', 500)), '总市值 ≤ 500 亿元');
  assert.equal(describeScreen({ join: 'or', groups: [{ join: 'and', rules: [R('pe', '<=', 10), R('pb', '<=', 1)] }, { join: 'and', rules: [R('roe', '>', 0.2)] }] }), '（市盈率 ≤ 10 且 市净率 ≤ 1） 或 ROE > 20%');
  assert.equal(show(FIELDS.find(f => f.key === 'r20'), 0.0123), '+1.23%');
  assert.equal(show(FIELDS.find(f => f.key === 'pe'), NaN), '—');
});

test('外来方案严格校验', () => {
  const { screen, errors } = readScreen({
    join: 'xor',
    rules: [R('roe', '>=', 15), R('evil', '>', 1), R('pe', 'in', [1]), R('pb', '<=', '2'), R('sector', 'in', ['银行', '火星']), R('region', 'in', ['A 股', 'X']), R('pe', 'between', [10, 5, 1]), { field: { a: 1 }, op: '>' }, null],
  }, { percent: true, options: { sector: ['银行', '医药'] } });
  assert.deepEqual(screen, { join: 'and', groups: [{ join: 'and', rules: [R('roe', '>=', 0.15), R('sector', 'in', ['银行']), R('region', 'in', ['A 股']), R('pe', 'between', [10, 5])] }] });
  assert.equal(errors.length, 7);
  assert.deepEqual(readScreen('随便一段话').screen.groups, [{ join: 'and', rules: [] }]);
});

test('内置方案和默认条件都有效，字段不少于 40 个且键不重复', () => {
  for (const s of SCHEMES) assert.deepEqual(readScreen(s.screen), { screen: s.screen, errors: [] }, s.name);
  for (const f of FIELDS) assert.ok(f.type === 'set' || complete(newRule(f.key)), f.key);
  assert.ok(FIELDS.length >= 40 && new Set(FIELDS.map(f => f.key)).size === FIELDS.length);
  assert.ok(FACTOR_SETS.every(s => s.factors.every(x => FIELDS.some(f => f.key === x.key))));
  assert.equal(fieldGuide(['银行']).split('\n').length, FIELDS.length);
});

test('字段计算：均线偏离、连涨、量比、成交额、新高距离', () => {
  const t0 = Date.UTC(2025, 0, 1), n = 400;
  const bars = Array.from({ length: n }, (_, i) => ({ t: t0 + i * 864e5, o: 100 + i, h: 100 + i, l: 100 + i, c: 100 + i, v: i === n - 1 ? 50 : 100 }));
  const m = metricsOf({ inst: { symbol: 'X', name: '甲', sector: '银行', currency: 'HKD', lot: 100 }, bars, elapsed: 0.25, toCny: x => x * 0.9, fund: { shares: 0.001, marketCap: 10, netDebt: -2, pe: 9 } });
  near(m.r5, 499 / 494 - 1);
  near(m.gap20, 499 / 489.5 - 1);
  near(m.gap250, 499 / 374.5 - 1);
  assert.equal(m.maBull, true);
  assert.equal(m.streak, 399);
  near(m.volRatio, 2);
  near(m.amount20, (488.5 * 100 * 0.9) / 1e8); // 前 20 个完整交易日，收盘 479…498
  near(m.turn20, 100 / 1e5);
  near(m.fromHigh, 0);
  near(m.fromLow, 499 / 135 - 1); // 最近 365 天，最低是第 36 根
  near(m.maxDD, 0);
  near(m.netDebtCap, -0.2);
  near(m.lotCost, 499 * 100 * 0.9);
  assert.deepEqual([m.region, m.cap, m.pe], ['港股', 9, 9]);
  assert.ok(Number.isNaN(metricsOf({ inst: { symbol: 'Y', name: '乙', currency: 'CNY' }, bars: bars.slice(0, 30) }).pb));
});

test('多因子：并列取平均名次，缺失重新分配权重，行业中性', () => {
  assert.deepEqual(percentiles([1, 2, 2, 3]), [0, 50, 50, 100]);
  assert.deepEqual(percentiles([5, NaN]), [50, NaN]);
  const f = [{ key: 'pe', dir: 'low', weight: 1 }, { key: 'roe', dir: 'high', weight: 1 }];
  const out = scoreRows(rows, f), by = Object.fromEntries(out.map(r => [r.symbol, r]));
  near(by.A.score, (100 + 100 / 3) / 2);
  near(by.B.score, (50 + 0) / 2);
  near(by.D.score, 100); // 只有 ROE，权重一半，仍给分
  near(by.A.parts.reduce((a, p) => a + p.add, 0), by.A.score);
  assert.equal(out[0].symbol, 'D');
  assert.ok(Number.isNaN(scoreRows(rows, [{ key: 'pe', dir: 'low', weight: 3 }, { key: 'roe', dir: 'high', weight: 1 }]).find(r => r.symbol === 'D').score));
  const neutral = Object.fromEntries(scoreRows(rows, [{ key: 'roe', dir: 'high', weight: 1 }], { neutral: true }).map(r => [r.symbol, r.score]));
  near(neutral.D, 100); // 减去行业平均：A +0.02，B −0.02，C −0.05，D +0.05
  near(neutral.A, 200 / 3);
  near(neutral.C, 0);
});

test('没有结果时提示去掉哪一条最有用', async () => {
  const { relax } = await import('../js/lib/screener.js');
  const s = { join: 'and', groups: [{ join: 'and', rules: [R('pe', '<', 1), R('roe', '>', 0.1), R('pb', '<', NaN)] }] };
  assert.equal(runScreen(rows, s).rows.length, 0);
  const ways = relax(rows, s);
  assert.deepEqual(ways.map(w => [w.rule.field, w.left]), [['pe', 3]]);
  assert.equal(runScreen(rows, ways[0].next).rows.length, 3);
});
