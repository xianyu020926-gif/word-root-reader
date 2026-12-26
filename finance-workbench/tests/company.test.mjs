import test from 'node:test';
import assert from 'node:assert/strict';
import { cell, insights, linesFor, median, moneyFlow, peHistory, rank } from '../js/lib/company.js';
import { market } from '../js/core/market.js';

const near = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) <= e, `${a} ≠ ${b}`);
test('中位数与分位', () => {
  assert.equal(median([3, NaN, 1, 2]), 2); assert.equal(median([4, 1, 2, 3]), 2.5); assert.ok(Number.isNaN(median([])));
  assert.equal(rank([1, 2, 3, 4], 5), 1); assert.equal(rank([1, 2, 3, 4], 2), 0.375); assert.ok(Number.isNaN(rank([], 1)));
});
test('报表格子：金额、同比、占比', () => {
  const a = { revenue: 100, cogs: 40, totalAssets: 200, cash: 20, eps: 1 }, b = { revenue: 80, cogs: 50, totalAssets: 100, cash: -5, eps: 0.5 };
  near(cell(a, 'revenue', 'growth', 'income', b), 0.25); near(cell(a, 'cogs', 'share', 'income'), 0.4); near(cell(a, 'cash', 'share', 'balance'), 0.1);
  assert.ok(Number.isNaN(cell(a, 'cash', 'growth', 'balance', b))); assert.ok(Number.isNaN(cell(a, 'revenue', 'growth', 'income')));
});
test('银行隐藏不适用的行，所有公司的收入去向都能加到净利润', () => {
  assert.ok(!linesFor('balance', true).some(l => l.key === 'inventory')); assert.ok(linesFor('balance', false).some(l => l.key === 'inventory'));
  for (const i of market.list({ type: 'stock' })) {
    const st = market.statements(i.symbol), s = st.annual.at(-1), f = moneyFlow(s, st.financial);
    near(f.filter(x => !x.total).reduce((v, x) => v + x.value, f[0].value), s.netIncome, 1e-6 * s.revenue);
  }
});
test('滚动市盈率只用当时已披露的数据', () => {
  const day = 86400000, q = Array.from({ length: 6 }, (_, i) => ({ end: i * 90 * day, netIncome: i + 1, shares: 10 })), t = Array.from({ length: 600 }, (_, i) => i * day);
  const h = peHistory({ t, c: t.map(() => 10) }, q, { lag: 45 });
  assert.equal(h.t[0], (3 * 90 + 45) * day); near(h.pe[0], 10 / 1); near(h.now, 10 / ((3 + 4 + 5 + 6) / 10)); near(h.high, 10);
});
test('看点：每条都有数字，不会出现 NaN；坏消息排在前面', () => {
  let n = 0;
  for (const i of market.list({ type: 'stock' })) {
    const st = market.statements(i.symbol), list = insights({ annual: st.annual, bank: st.financial, f: market.fundamentals(i.symbol), pe: peHistory(market.closes(i.symbol), st.quarterly), peers: { pe: 20, revGrowth: 0.1 } });
    n += list.length;
    for (const p of list) assert.doesNotMatch(p.text, /NaN|undefined|Infinity/);
    const order = list.map(p => 'bad good note'.split(' ').indexOf(p.tone)); assert.deepEqual(order, [...order].sort((a, b) => a - b));
  }
  assert.ok(n > 120, `只有 ${n} 条`);
});
