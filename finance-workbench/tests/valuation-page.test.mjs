import test from 'node:test';
import assert from 'node:assert/strict';
import { assume, defaults, dividend, factsFrom, factsFromForm, implied, missing, perShare, relative, residual, runDcf, scenes, summary } from '../js/lib/valuation-page.js';
import { market } from '../js/core/market.js';

const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) <= e * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);
const facts = s => factsFrom({ inst: market.get(s), f: market.fundamentals(s), st: market.statements(s), closes: market.closes(s).c });
const F = factsFromForm({ name: '甲', price: 20, shares: 10, revenue: 100, ebit: 20, netIncome: 15, equity: 90, debt: 10, cash: 30, dps: 0.6, da: 5, capex: 8, growth: 0.1, tax: 0.25 });

test('手填数据：缺项检查和每股数', () => {
  assert.deepEqual(missing({ price: 1, revenue: 2 }), ['总股本', '净利润', '净资产']); assert.deepEqual(missing(F), []);
  const s = perShare(F); near(s.eps, 1.5); near(s.bps, 9); near(s.payout, 0.4); near(s.netDebt, -20);
});
test('手算核对：一阶段加永续，年末折现', () => {
  const a = { ...assume(F, { n1: 1, n2: 0, g1: 0.1, margin: 0.2, tax: 0.25, da: 0.05, capex: 0.08, nwc: 0.1, wacc: 0.1, gT: 0.02, mid: false }, {}) };
  const rev = 110, fcf = rev * 0.2 * 0.75 + rev * (0.05 - 0.08) - 10 * 0.1, next = 112.2, fcf2 = next * 0.2 * 0.75 + next * -0.03 - 2.2 * 0.1;
  near(runDcf(F, a).perShare, (fcf / 1.1 + fcf2 / 0.08 / 1.1 + 20) / 10);
});
test('自动折现率介于债务成本和股权成本之间，手填优先', () => {
  const a = assume(F, {}, { rf: 0.02 }); near(a.ke, 0.02 + 0.06); assert.ok(a.k > a.kd * 0.75 && a.k < a.ke); near(assume(F, { wacc: 0.12 }, {}).k, 0.12);
});
test('情景有序，概率加权在两端之间', () => {
  for (const s of ['XLBD', 'YJDC', 'SAKUK', 'DLJY', 'MAPLR']) { const f = facts(s), a = assume(f, {}, { rf: 0.02 }), v = scenes(f, a); assert.ok(v.bad < v.base && v.base < v.good, `${s} ${JSON.stringify(v)}`); assert.ok(v.expected > v.bad && v.expected < v.good); }
});
test('隐含增速、利润率、回报率代回去等于现价', () => {
  for (const s of ['XLBD', 'BHXN', 'WWTW']) { const f = facts(s), a = assume(f, {}, { rf: 0.02 }), x = implied(f, a); near(runDcf(f, a, { g1: x.growth }).perShare, f.price, 1e-5); near(runDcf(f, a, { wacc: x.yield }).perShare, f.price, 1e-5); if (Number.isFinite(x.margin)) near(runDcf(f, a, { margin: x.margin }).perShare, f.price, 1e-5); }
});
test('自己填的倍数会替换同行倍数', () => {
  const m = relative(F, [{ pe: 10 }, { pe: 20 }, { pe: 30 }], { pb: [1, 2, 3] }), pe = m.find(x => x.key === 'pe'), pb = m.find(x => x.key === 'pb');
  near(pe.midValue, 30); near(pb.midValue, 18); near(m.find(x => x.key === 'pe').own, 200 / 15);
  const odd = relative(F, [], { pe: [36, 30, 50] }).find(x => x.key === 'pe'); near(odd.lowValue, 45); near(odd.midValue, 45); near(odd.highValue, 75);
});
test('全部模拟公司都能得到有限的汇总值，银行不用现金流折现', () => {
  for (const i of market.list({ type: 'stock' })) {
    const f = facts(i.symbol), a = assume(f, {}, { rf: 0.03 }), peers = market.list({ type: 'stock' }).filter(p => p.sector === i.sector && p.symbol !== i.symbol).map(p => market.fundamentals(p.symbol)), s = summary(f, a, peers);
    assert.ok(Number.isFinite(s.center) && s.center > 0, `${i.symbol} ${s.center}`); assert.equal(s.list.some(x => x.id === 'dcf'), !f.financial);
    for (const x of s.list) assert.ok(x.lo <= x.mid && x.mid <= x.hi, `${i.symbol} ${x.id} ${x.lo} ${x.mid} ${x.hi}`);
  }
});
test('剩余收益：ROE 等于股权成本时价值就是净资产', () => {
  const a = assume(F, { roe: 0.08, roeEnd: 0.08 }, { rf: 0.02 }); near(residual(F, a).value, 9); assert.ok(dividend(F, a).value > 0); assert.ok(defaults(F).use.includes('dcf'));
});
