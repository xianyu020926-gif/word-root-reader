import { test } from 'node:test';
import assert from 'node:assert/strict';
import { amountIn, budgetRows, clock, fixedIn, roundUp, splitIncome, suggestBudgets, whatIf, withAmount } from '../js/lib/budget.js';
import { changeParts, habits, milestones, project, ratios } from '../js/lib/networth.js';
import { monthSummary } from '../js/lib/ledger.js';

const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);
const x = (date, amount, category, type = 'expense') => ({ date, amount, category, type, currency: 'CNY' });
const rent = { id: 'r', type: 'expense', amount: 5000, currency: 'CNY', category: '居住/房租', freq: 'monthly', day: 1, next: '2026-07-01', active: true };

test('额度逐月沿用，改动不影响过去', () => {
  const b = withAmount({ id: 1, category: '餐饮', amount: 1000 }, 1500, '2026-06');
  assert.deepEqual([amountIn(b, '2026-05'), amountIn(b, '2026-06'), amountIn(b, '2027-01'), b.amount], [1000, 1500, 1500, 1500]);
  assert.equal(amountIn(withAmount(b, 1800, '2026-06'), '2026-05'), 1000);
  const fresh = withAmount({ category: '交通', currency: 'CNY' }, 300, '2026-06');
  assert.equal(amountIn(fresh, '2026-01'), 300);
});

test('进度：固定支出按到期日，其余按天；剩余每天可用要扣掉待付的', () => {
  assert.deepEqual(clock('2026-06', '2026-06-15'), { days: 30, passed: 15, elapsed: 0.5, left: 16 });
  assert.deepEqual([clock('2026-05', '2026-06-15').left, clock('2026-05', '2026-06-15').elapsed], [0, 1]);
  const gym = { ...rent, id: 'g', amount: 300, category: '娱乐', day: 20 }, car = { ...rent, id: 'c', freq: 'yearly', next: '2027-06-09', amount: 1200, category: '金融/保险' };
  assert.deepEqual(fixedIn([rent, gym, car], '2026-06').map(f => [f.id, f.date]), [['r', '2026-06-01'], ['c', '2026-06-09'], ['g', '2026-06-20']]);
  assert.equal(fixedIn([car], '2026-08').length, 0);
  const entries = [x('2026-06-01', 5000, '居住/房租'), x('2026-06-05', 200, '居住/水电燃气'), x('2026-06-10', 700, '餐饮'), x('2026-06-12', 100, '娱乐')];
  const budgets = [{ id: 'h', category: '居住', amount: 5600, currency: 'CNY' }, { id: 'f', category: '餐饮', amount: 600, currency: 'CNY' }, { id: 'e', category: '娱乐', amount: 500, currency: 'CNY' }];
  const rows = budgetRows({ budgets, entries, recurring: [rent, gym], month: '2026-06', now: '2026-06-15' }), by = Object.fromEntries(rows.map(r => [r.id, r]));
  assert.equal(rows[0].id, 'f');
  assert.deepEqual([by.h.expected, by.h.state, by.h.projected], [5300, 'ok', 5400]);   // 5000 + 600×50%；5000 + 200÷50%
  assert.deepEqual([by.f.state, by.f.over, by.f.perDay, by.f.projected], ['over', 100, 0, 1400]);
  assert.deepEqual([by.e.expected, by.e.free, by.e.perDay, by.e.projected], [100, 100, 100 / 16, 500]); // 300 待付
});

test('建议额度、三分法、少花的效果', () => {
  assert.deepEqual([101, 200, 640, 1010, 1100].map(roundUp), [110, 200, 650, 1100, 1100]);
  const e = ['2026-03', '2026-04', '2026-05'].flatMap((m, i) => [x(`${m}-03`, 900 + i * 100, '餐饮/三餐'), x(`${m}-04`, 300, '交通'), x(`${m}-10`, 10000, '工资', 'income')]);
  const s = suggestBudgets({ budgets: [{ id: 'b', category: '餐饮', amount: 1000, currency: 'CNY' }], entries: e, month: '2026-06' });
  assert.deepEqual(s.map(r => [r.category, r.avg, r.suggest, r.off]), [['餐饮', 1000, 1000, false], ['交通', 300, 300, true]]);
  const t = splitIncome([monthSummary([x('2026-05-01', 10000, '工资', 'income'), x('2026-05-02', 4000, '居住'), x('2026-05-02', 2500, '购物'), x('2026-05-02', 500, '金融')], '2026-05')], { 金融: 'save' });
  assert.deepEqual([t.need, t.want, t.save, t.ratio.save], [4000, 2500, 3500, 0.35]);
  const w = whatIf(300, 0.03); // 五年：300 × ((1.03^5 − 1) ÷ (1.03^(1/12) − 1))
  near(w.grown, 300 * ((1.03 ** 5 - 1) / (1.03 ** (1 / 12) - 1)));
  assert.deepEqual([w.year, w.five], [3600, 18000]);
});

test('净资产：变化拆分加总等于总变化', () => {
  const entries = [x('2026-05-31', 999, '餐饮'), x('2026-06-01', 8000, '工资', 'income'), x('2026-06-10', 3000, '居住'), { ...x('2026-06-20', 2000, ''), type: 'transfer', accountId: 'car', adjust: 'value' }];
  const curve = [{ date: '2026-05-31', value: 100000, flow: 0 }, { date: '2026-06-15', value: 121000, flow: 20000 }, { date: '2026-06-30', value: 123000, flow: 0 }];
  const r = changeParts({ from: '2026-05-31', to: '2026-06-30', start: 200000, end: 206500, entries, curve });
  assert.deepEqual([r.total, r.saving, r.market, r.adjust, r.other], [6500, 5000, 3000, -2000, 500]);
  assert.equal(changeParts({ from: '2026-05-31', to: '2026-06-30', start: 0, end: 0, entries, curve, investEnd: 125000 }).market, 5000);
});

test('净资产：习惯、比率、推算与里程碑', () => {
  const e = ['2026-04', '2026-05', '2026-06'].flatMap(m => [x(`${m}-01`, 10000, '工资', 'income'), x(`${m}-02`, m === '2026-06' ? 1 : 6000, '居住')]);
  const h = habits(e, 6, undefined, '2026-06-10');
  assert.deepEqual([h.months, h.expense, h.saving, h.saveRate], [2, 6000, 4000, 0.4]);
  const r = Object.fromEntries(ratios({ liquid: 12000, assets: 100000, liabilities: 60000, invested: 10000, shortDebt: 24000, habit: h }).map(k => [k.key, k]));
  assert.deepEqual([r.reserve.value, r.reserve.level, r.debt.value, r.debt.level, r.liquidity.value, r.save.level, r.invest.value], [2, 'watch', 0.6, 'watch', 0.5, 'ok', 0.25]);
  assert.equal(project({ net: 100, monthly: 10, target: 145 }).months, 5);
  assert.equal(project({ net: 100, monthly: 0, rate: 0.05, target: 200 }).months, 171); // ln2 ÷ ln1.05 × 12 = 170.48
  assert.equal(project({ net: 100, monthly: -1, target: 200 }).months, Infinity);
  assert.equal(project({ net: 300, monthly: 1, target: 200 }).months, 0);
  const m = milestones({ series: [{ ym: '2026-01', net: 90000 }, { ym: '2026-02', net: 130000 }, { ym: '2026-03', net: 210000 }], net: 210000, now: '2026-03-15', monthly: 45000, rate: 0 });
  assert.deepEqual(m.map(k => [k.value, k.reached, k.when]), [[50000, true, ''], [100000, true, '2026-02'], [200000, true, '2026-03'], [300000, false, '2026-05'], [500000, false, '2026-10'], [1000000, false, '2027-09']]);
});
