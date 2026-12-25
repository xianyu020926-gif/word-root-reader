import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NO_FILTER, calendarMonth, cardStatement, comparePeriods, daysPassed, filterCount, filterEntries, findRepeats, flowOf, groupDays, newestFirst, perMonth, periodSummary, ruleText, topPayees } from '../js/pages/ledger/calc.js';

const same = x => x;
const e = (date, amount, category = '餐饮/三餐', extra) => ({ id: `${date}${amount}`, date, amount, category, type: 'expense', currency: 'CNY', accountId: 'a', payee: '', note: '', tags: [], ...extra });
const list = [e('2026-05-03', 100), e('2026-05-20', 50, '交通/打车', { payee: '打车' }), e('2026-06-02', 80, '餐饮/外卖', { payee: '老张', tags: ['家里'] }), e('2026-06-02', 20, '交通', { payee: '打车', createdAt: 5 }), e('2026-06-08', 9000, '工资', { type: 'income' }), e('2026-06-09', 300, '', { type: 'transfer', toAccountId: 'b' }), e('2025-06-05', 40), e('2025-06-28', 7)];

test('筛选、排序、按日分组', () => {
  const f = x => filterEntries(list, { ...NO_FILTER, ...x }, id => ({ a: '钱包', b: '现金' })[id] ?? '').length;
  assert.deepEqual([f({}), f({ category: '餐饮' }), f({ category: '餐饮/外卖' }), f({ account: 'b' }), f({ tag: '家里' }), f({ min: 80, max: 300 }), f({ q: '老张' }), f({ q: '打车 05-20' }), f({ q: '现金' }), f({ type: 'income' })], [8, 4, 1, 1, 1, 3, 1, 1, 1, 1]);
  assert.equal(filterCount({ ...NO_FILTER, q: 'a', min: 0 }), 2);
  const d = groupDays(newestFirst(list), same);
  assert.deepEqual(d.slice(0, 3).map(x => [x.date, x.items.length, x.expense, x.income]), [['2026-06-09', 1, 0, 0], ['2026-06-08', 1, 0, 9000], ['2026-06-02', 2, 100, 0]]);
  assert.equal(d[2].items[0].amount, 20, '后记的在上面');
});

test('同期对比只算到同一天；年度合并等于各月之和', () => {
  const c = comparePeriods(list, '2026-06', '2026-06-10', same);
  assert.deepEqual([c.cur.expense, c.prev.expense, c.last.expense, c.running], [100, 100, 40, true]);
  assert.equal(comparePeriods(list, '2026-06', '2026-07-10', same).prev.expense, 150);
  const y = periodSummary(list, '2026', same);
  assert.deepEqual([y.expense, y.income, y.byCategory.map(x => [x.category, x.amount, x.count]), y.byCategory[0].subs.length], [250, 9000, [['餐饮', 180, 2], ['交通', 70, 2]], 2]);
  assert.equal(comparePeriods(list, '2026', '2026-06-10', same).prev.expense, 40);
  assert.deepEqual([daysPassed('2026-06', '2026-06-10'), daysPassed('2026-05', '2026-06-10'), daysPassed('2026', '2026-03-01'), daysPassed('2027', '2026-03-01')], [10, 31, 60, 0]);
  assert.deepEqual(topPayees(list, '2026', same).map(p => [p.name, p.count, p.total, p.last]), [['老张', 1, 80, '2026-06-02'], ['打车', 2, 70, '2026-06-02']]);
});

test('日历与流向', () => {
  const c = calendarMonth(list, '2026-06', same);
  assert.deepEqual([c.lead, c.days.length, c.days[1].level, c.days[1].expense, c.days[7].income, c.days[8].count, c.days[8].level], [0, 30, 5, 100, 9000, 1, 0]);
  const f = flowOf(periodSummary(list, '2026-06', same));
  assert.deepEqual([f.total, f.left, f.right.at(-1)], [9000, [{ name: '工资', value: 9000 }], { name: '结余', value: 8900, own: true }]);
  assert.deepEqual(flowOf(periodSummary(list, '2026-05', same)).left, [{ name: '动用积蓄', value: 150, own: true }]);
});

test('信用卡账单：账单日、还款日、已还和新增', () => {
  const card = { id: 'c', kind: 'credit', currency: 'CNY', opening: 500, openingDate: '2026-01-01', statementDay: 8, dueDay: 26 };
  const pay = (date, amount) => ({ id: date, date, type: 'transfer', amount, currency: 'CNY', accountId: 'a', toAccountId: 'c' });
  const x = [e('2026-06-08', 100, '购物', { accountId: 'c' }), e('2026-06-09', 40, '购物', { accountId: 'c' }), pay('2026-06-12', 250), e('2026-06-13', 30, '退款报销', { type: 'income', accountId: 'c' })];
  assert.deepEqual(cardStatement(card, x, '2026-06-20', same), { closed: '2026-06-08', due: '2026-06-26', owed: 600, paid: 280, left: 320, fresh: 40, days: 6 });
  const r = cardStatement({ ...card, statementDay: 31, dueDay: 18 }, x, '2026-06-20', same);
  assert.deepEqual([r.closed, r.due], ['2026-05-31', '2026-06-18']);
  assert.equal(cardStatement({ ...card, statementDay: undefined }, x, '2026-06-20', same), null);
});

test('周期规则：文字、折月、从流水里找', () => {
  const r = { amount: 120, day: 4, next: '2026-07-09' };
  assert.deepEqual(['monthly', 'weekly', 'yearly'].map(freq => [ruleText({ ...r, freq }), perMonth({ ...r, freq })]), [['每月 4 日', 120], ['每周四', 520], ['每年 7 月 9 日', 10]]);
  const sub = ['2026-03-05', '2026-04-05', '2026-05-05', '2026-06-04'].map(d => e(d, 25, '娱乐/会员订阅', { payee: '视频会员' })), all = [...sub, ...list, ...['2026-06-01', '2026-06-08', '2026-06-15'].map(d => e(d, 9, '', { payee: '周报' }))];
  assert.deepEqual(findRepeats(all, [], '2026-06-20').map(x => [x.name, x.amount, x.day, x.next]), [['视频会员', 25, 4, '2026-07-04']]);
  assert.equal(findRepeats(all, [{ name: '视频会员' }], '2026-06-20').length, 0);
});

test('常记的支出；校准余额不影响后来的估值', async () => {
  const { adjustTo, frequent } = await import('../js/pages/ledger/calc.js'), { balances } = await import('../js/lib/ledger.js');
  const days = ['2026-06-01', '2026-06-03', '2026-06-05'];
  assert.deepEqual(frequent([...days.map((d, i) => e(d, 18 + i, '餐饮/咖啡饮品', { payee: '咖啡' })), e('2026-06-05', 9)], '2026-06-10').map(x => [x.name, x.amount]), [['咖啡', 20]]);
  const car = { id: 'car', kind: 'asset', currency: 'CNY', opening: 100, openingDate: '2026-01-01' };
  let all = [], n = 0;
  const run = (date, real) => { const r = adjustTo(car, all, date, real); all = [...all.filter(x => !r.drop.includes(x.id) && !r.put.some(p => p.id === x.id)), ...r.put.map(p => ({ id: `n${n++}`, ...p }))]; return r.diff; };
  const at = asOf => balances([car], all, { asOf }).car;
  assert.deepEqual([run('2026-06-01', 80), run('2026-03-01', 95), run('2026-06-01', 85), run('2026-06-01', 85)], [-20, -5, 5, 0]);
  assert.deepEqual([at('2026-02-01'), at('2026-03-01'), at('2026-07-01'), all.length], [100, 95, 85, 2]);
  assert.equal(all.every(x => x.type === 'transfer' && !!x.accountId !== !!x.toAccountId), true);
});
