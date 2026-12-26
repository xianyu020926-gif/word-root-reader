import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evalAmount, learnCategories, parseQuick, suggestCategory } from '../js/lib/quickadd.js';
import { applyRules, exportCsv, fromColumns, guessColumns, markDuplicates, parseOwn } from '../js/lib/quickadd-bill.js';

const accounts = [
  { id: 'bank', name: '工资卡', kind: 'bank', currency: 'CNY' }, { id: 'wx', name: '电子钱包', kind: 'wallet', currency: 'CNY', alias: '微信 支付宝' },
  { id: 'card', name: '信用卡', kind: 'credit', currency: 'CNY' }, { id: 'cash', name: '现金', kind: 'cash', currency: 'CNY' },
  { id: 'cmb', name: '招商银行储蓄', kind: 'bank', currency: 'CNY' }, { id: 'jp', name: '三井住友', kind: 'bank', currency: 'JPY' },
];
// 2026-12-25 是星期五
const q = (s, extra) => parseQuick(s, { today: '2026-12-25', accounts, lastAccountId: 'wx', ...extra });
const is = (s, want) => { const r = q(s); for (const [k, v] of Object.entries(want)) assert.deepEqual(r[k], v, `${s} 的 ${k}：${JSON.stringify(r[k])}`); assert.ok(r.ok, `${s} 缺 ${r.missing}`); };

test('算式', () => {
  for (const [s, v] of [['35', 35], ['35+12.5', 47.5], ['30+18.6', 48.6], ['(20+30)*2', 100], ['100/4-5', 20], ['１２＋３', 15], ['1,200', 1200], ['1.2万', 12000], ['1万2', 12000], ['3千', 3000], ['2k', 2000], ['35块5', 35.5], ['35块50', 35.5], ['5毛', 0.5], ['¥35元', 35], ['35+', 35], ['3×4', 12], ['12÷5', 2.4], ['0.1+0.2', 0.3], ['-20', -20]]) assert.equal(evalAmount(s), v, s);
  for (const s of ['', '午饭', '3+*4', '1/0', '1.2.3']) assert.ok(Number.isNaN(evalAmount(s)), s);
});

test('整句：任务里的例子', () => {
  is('午饭 35 微信', { type: 'expense', amount: 35, accountId: 'wx', category: '餐饮/三餐', note: '午饭', date: '2026-12-25' });
  is('昨天 打车 28.5', { type: 'expense', amount: 28.5, category: '交通/打车', note: '打车', date: '2026-12-24', accountId: 'wx' });
  is('工资 12000 入工资卡', { type: 'income', amount: 12000, accountId: 'bank', category: '工资/月薪', note: '工资' });
  is('转 500 到现金', { type: 'transfer', amount: 500, accountId: 'wx', toAccountId: 'cash', note: '' });
  is('买菜 30+18.6 #家里', { type: 'expense', amount: 48.6, category: '餐饮/食材', tags: ['家里'], note: '买菜' });
});

test('整句：日期', () => {
  for (const [s, date] of [['12-03 午饭 35', '2026-12-03'], ['12/3 午饭 35', '2026-12-03'], ['12月3日午饭35', '2026-12-03'], ['上周五 理发 68', '2026-12-18'], ['周五 理发 68', '2026-12-25'], ['周三 理发 68', '2026-12-23'], ['上周日 理发 68', '2026-12-20'], ['本周一 理发 68', '2026-12-21'], ['上上周三 理发 68', '2026-12-09'],
    ['前天晚上 烧烤 120', '2026-12-23'], ['大前天 烧烤 120', '2026-12-22'], ['3号 理发 68', '2026-12-03'], ['28号 理发 68', '2026-11-28'], ['上个月5号 理发 68', '2026-11-05'], ['2025-12-31 理发 68', '2025-12-31'], ['3天前 理发 68', '2026-12-22'], ['12-31 房租 5200', '2026-12-31'], ['02-30 理发 68', '2026-12-25']]) assert.equal(q(s).date, date, s);
  assert.equal(parseQuick('12-28 理发 68', { today: '2026-01-05', accounts }).date, '2025-12-28');
  is('7-11 早餐 12.5', { amount: 12.5, category: '餐饮/便利店', date: '2026-12-25', note: '7-11 早餐' });
  is('午饭 35-5', { amount: 30 });
  is('地铁10号线 4', { amount: 4, category: '交通/公共交通', date: '2026-12-25' });
});

test('整句：金额写法、数量词、币种', () => {
  is('午饭35微信', { amount: 35, accountId: 'wx', note: '午饭' });
  is('2杯咖啡 36', { amount: 36, category: '餐饮/咖啡饮品', note: '2杯咖啡' });
  is('咖啡 36 2杯', { amount: 36 });
  is('房租5200元 工资卡', { amount: 5200, accountId: 'bank', category: '居住/房租' });
  is('iPhone15 5999', { amount: 5999 });
  is('奖金 1.5万', { type: 'income', amount: 15000, category: '工资/奖金' });
  is('便当 680日元', { amount: 680, currency: 'JPY', note: '便当' });
  is('订阅 $12', { amount: 12, currency: 'USD', category: '其他' });
  is('ラーメン 980 三井住友', { amount: 980, currency: 'JPY', accountId: 'jp', category: '餐饮/三餐' });
  is('电脑 1,299', { amount: 1299 });
  assert.deepEqual(q('午饭').missing, ['amount']);
  assert.deepEqual(q('咖啡 2杯').missing, ['amount']);
  assert.equal(q('').ok, false);
});

test('整句：收入与转账', () => {
  is('收到红包 200', { type: 'income', category: '红包礼金', note: '红包' });
  is('红包 200', { type: 'expense', category: '人情/红包礼金' });
  is('红包 +200', { type: 'income', amount: 200 });
  is('利息 12.3 招行', { type: 'income', accountId: 'cmb', category: '投资收益/利息' });
  is('还信用卡 2000', { type: 'transfer', accountId: 'bank', toAccountId: 'card' });
  is('信用卡还款 2000 招行', { type: 'transfer', accountId: 'cmb', toAccountId: 'card' });
  is('取现 500', { type: 'transfer', accountId: 'bank', toAccountId: 'cash' });
  is('微信提现 800 到招行', { type: 'transfer', accountId: 'wx', toAccountId: 'cmb' });
  is('从工资卡转 2000 到微信', { type: 'transfer', accountId: 'bank', toAccountId: 'wx', amount: 2000 });
  is('充值微信 200', { type: 'transfer', accountId: 'bank', toAccountId: 'wx' });
  is('话费充值 50 微信', { type: 'expense', category: '通讯/话费', accountId: 'wx' });
  is('转账 500 给小明', { type: 'expense', category: '人情/转账' });
  is('转角咖啡 32 微信', { type: 'expense', category: '餐饮/咖啡饮品' });
  assert.deepEqual(parseQuick('取现 500', { today: '2026-12-25', accounts: accounts.slice(0, 2) }).missing, ['toAccount']);
  for (const s of ['转 500 到平安银行', '存 1000 进理财', '从工资卡转 300 到平安证券']) {
    const r = q(s);
    assert.deepEqual([r.type, r.missing], ['transfer', ['toAccount']], `${s}：认不出转入账户时要提示，不能记成支出`);
  }
  assert.equal(q('从工资卡转 300 到平安证券').accountId, 'bank');
});

test('钱包按牌子认', () => {
  const list = [{ id: 'ali', name: '支付宝', kind: 'wallet' }, { id: 'new:微信', name: '微信', kind: 'wallet' }];
  const at = (s, accounts) => parseQuick(s, { today: '2026-12-25', accounts, lastAccountId: 'ali' }).accountId;
  assert.equal(at('午饭 35 微信', list), 'new:微信');
  assert.equal(at('午饭 35 零钱', list), 'new:微信');
  assert.equal(at('午饭 35 余额宝', list), 'ali');
  assert.equal(at('午饭 35 微信', accounts), 'wx', '写在别名里的也算');
});

test('分类建议：规则 → 以往记录 → 词表', () => {
  const learned = learnCategories([{ date: '2026-01-02', type: 'expense', payee: '老张', category: '购物' }, { date: '2026-02-02', type: 'expense', payee: '老张', note: '午饭', category: '餐饮/三餐' }]);
  assert.deepEqual(suggestCategory('老张', 'expense', { learned }), { category: '餐饮/三餐', from: 'history' });
  assert.deepEqual(suggestCategory('老张 午饭', 'expense', { learned, rules: [{ text: '老张', category: '人情/转账' }] }), { category: '人情/转账', from: 'rule' });
  assert.deepEqual(suggestCategory('滴滴出行', 'expense', { learned }), { category: '交通/打车', from: 'guess' });
  assert.equal(suggestCategory('老张', 'income', { learned }), null);
});

test('账单：查重一对一、规则、列映射、导出后读回', () => {
  const e = (id, date, amount, payee, type = 'expense') => ({ id, date, amount, payee, note: '', type, currency: 'CNY', category: '其他', tags: ['a'], accountId: 'wx' });
  const old = [e('a', '2026-01-01', 18, '拾光咖啡'), e('b', '2026-01-02', 50, '')];
  assert.deepEqual(markDuplicates([e('x', '2026-01-01', 18, '拾光咖啡（人民路店）'), e('y', '2026-01-01', 18, '拾光咖啡'), e('b', '2026-09-01', 1, ''), e('z', '2026-01-02', 50, '超市'), e('w', '2026-01-02', 50, '超市', 'income')], old).map(x => !!x.dup), [true, false, true, true, false]);
  assert.deepEqual(applyRules([e('1', '', 1, '社区生鲜'), e('2', '', 1, '社区生鲜', 'income')], [{ text: '生鲜', category: '餐饮/食材' }]).map(x => x.category), ['餐饮/食材', '其他']);
  assert.deepEqual(guessColumns(['记账日期', '摘要', '支出', '收入', '备注']), { date: 0, payee: 1, out: 2, in: 3, amount: -1, note: 4, category: -1 });
  const r = fromColumns([['2026/1/5', '超市', '-35.5'], ['2026/1/6', '工资', '9,000.00'], ['合计', '', '1']], { date: 0, payee: 1, amount: 2 });
  assert.deepEqual([r.skipped, r.entries.map(x => [x.date, x.type, x.amount, x.category])], [1, [['2026-01-05', 'expense', 35.5, '购物'], ['2026-01-06', 'income', 9000, '工资']]]);
  const list = [{ ...e('t', '2026-03-01', 100, 'A,"B'), type: 'transfer', category: '', toAccountId: 'jp', toAmount: 2214, tags: ['x', 'y'] }], back = parseOwn(exportCsv(list, accounts), accounts).entries[0];
  for (const k of ['id', 'date', 'type', 'amount', 'accountId', 'toAccountId', 'toAmount', 'payee', 'tags']) assert.deepEqual(back[k], list[0][k], k);
  assert.equal(parseOwn('日期,金额\n2026-01-01,3', accounts), null);
});
