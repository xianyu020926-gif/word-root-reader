import test from 'node:test';
import assert from 'node:assert/strict';
import { CATEGORIES, balances, budgetStatus, categoryInfo, classify, guessCategory, monthSummary, monthlySeries, netWorth, netWorthSeries, nextDue, parseBill, recurringDue } from '../js/lib/ledger.js';

const near = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);
const RATE = { CNY: 1, JPY: 0.05, USD: 7 }, convert = (x, c) => x * RATE[c];
const accounts = [
  { id: 'bank', name: '工资卡', kind: 'bank', currency: 'CNY', opening: 1000, openingDate: '2026-01-01' },
  { id: 'jp', name: '日元户', kind: 'bank', currency: 'JPY', opening: 0 },
  { id: 'card', name: '信用卡', kind: 'credit', currency: 'CNY', opening: 200, openingDate: '2026-01-01' },
  { id: 'loan', name: '助学贷款', kind: 'loan', currency: 'CNY', opening: -5000, openingDate: '2026-01-01' },
  { id: 'inv', name: '券商', kind: 'invest', currency: 'CNY', opening: 0, portfolioId: 'pf1' },
];
const e = (date, type, amount, accountId, category = '', extra = {}) => ({ date, type, amount, currency: 'CNY', accountId, category, ...extra });
const entries = [
  e('2026-01-05', 'income', 8000, 'bank', '工资'), e('2026-01-06', 'expense', 60, 'card', '餐饮/外卖'), e('2026-01-07', 'expense', 40, 'bank', '餐饮'),
  e('2026-01-08', 'transfer', 1000, 'bank', '', { toAccountId: 'jp', toAmount: 20000 }), e('2026-01-09', 'transfer', 260, 'bank', '', { toAccountId: 'card' }),
  e('2026-01-20', 'transfer', 500, 'bank', '', { toAccountId: 'loan' }), e('2026-01-21', 'transfer', 2000, 'bank', '', { toAccountId: 'inv' }),
  e('2026-02-03', 'expense', 1000, 'jp', '交通', { currency: 'JPY' }), e('2026-02-10', 'expense', 7, 'bank', '购物', { currency: 'USD' }), e('2026-02-11', 'expense', -10, 'bank', '购物'),
];

test('余额：转账换汇、信用卡和贷款为负、截止日期', () => {
  assert.deepEqual(balances(accounts, entries, { asOf: '2026-01-31' }), { bank: 5200, jp: 20000, card: 0, loan: -4500, inv: 2000 });
  const all = balances(accounts, entries, { convert });
  assert.deepEqual([all.jp, all.bank], [19000, 5200 - 49 + 10]);
  assert.deepEqual(balances(accounts, [], { asOf: '2025-12-31' }), { bank: 0, jp: 0, card: 0, loan: 0, inv: 0 });
  assert.equal(balances(accounts, [], {}).card, -200, '期初欠款填正数也按欠款');
  const cross = balances(accounts, [e('2026-03-01', 'transfer', 100, 'bank', '', { toAccountId: 'jp' })], { convert });
  near(cross.jp, 2000);
  assert.deepEqual(balances(null, null), {});
});

test('月度收支、分类合并、退款冲减、月度序列', () => {
  const jan = monthSummary(entries, '2026-01', convert), feb = monthSummary(entries, '2026-02', convert);
  assert.deepEqual([jan.income, jan.expense, jan.net], [8000, 100, 7900]);
  assert.deepEqual(jan.byCategory.map(c => [c.category, c.amount, c.ratio, c.icon, c.subs.length]), [['餐饮', 100, 1, 'food', 2]]);
  near(feb.expense, 50 + 49 - 10);
  assert.deepEqual(feb.byCategory.map(c => c.category), ['交通', '购物']);
  const s = monthlySeries(entries, 4, convert, '2026-03');
  assert.deepEqual(s.map(m => m.ym), ['2025-12', '2026-01', '2026-02', '2026-03']);
  assert.deepEqual([s[1].net, s[3].net], [7900, 0]);
  assert.deepEqual(monthlySeries([], 0), []);
});

test('净资产：正负归类、投资市值三种传法、逐月序列与快照一致', () => {
  const a = netWorth({ accounts, entries, convert, asOf: '2026-01-31', investValue: 3000 });
  near(a.assets, 5200 + 1000 + 3000); near(a.liabilities, 4500); near(a.net, 4700);
  assert.deepEqual(a.byKind.map(k => [k.kind, k.value]), [['bank', 6200], ['invest', 3000], ['credit', 0], ['loan', -4500]]);
  near(netWorth({ accounts, entries, convert, asOf: '2026-01-31', investValue: { pf1: 3000 } }).net, 4700);
  near(netWorth({ accounts, entries, convert, asOf: '2026-01-31' }).net, 3700);
  const worth = d => (d > '2026-02-01' ? 2500 : 2100);
  const s = netWorthSeries({ accounts, entries, convert, investValue: worth, asOf: '2026-02-15', months: 3 });
  assert.deepEqual(s.map(x => x.date), ['2025-12-31', '2026-01-31', '2026-02-15']);
  for (const p of s) near(p.net, netWorth({ accounts, entries, convert, investValue: worth, asOf: p.date }).net);
  assert.equal(netWorth({ accounts, entries, convert, investValue: 1, asOf: '2026-02-15', months: 2 }).series[0].approx, true);
});

test('预算：二级分类、总预算、进度', () => {
  const b = [{ id: 1, category: '餐饮', amount: 200, currency: 'CNY' }, { id: 2, category: '餐饮/外卖', amount: 50, currency: 'CNY' }, { id: 3, category: '总预算', amount: 1000, currency: 'CNY' }, { id: 4, category: '宠物', amount: 0, currency: 'CNY' }];
  const r = budgetStatus(b, entries, '2026-01', convert, { asOf: '2026-01-15' });
  assert.deepEqual(r.map(x => [x.spent, x.left]), [[100, 100], [60, -10], [100, 900], [0, 0]]);
  near(r[0].ratio, 0.5); near(r[0].pace, 0.5 / (15 / 31)); near(r[0].projected, 100 * 31 / 15);
  assert.ok(Number.isNaN(r[3].ratio));
  near(budgetStatus(b, entries, '2026-01', convert, { asOf: '2026-02-15' })[0].pace, 0.5);
  assert.ok(Number.isNaN(budgetStatus(b, entries, '2026-03', convert, { asOf: '2026-02-15' })[0].pace));
});

test('周期账单：月末、星期、闰年、停用、逾期', () => {
  const r = [{ id: 'm', freq: 'monthly', day: 31, next: '2026-01-31', active: true }, { id: 'w', freq: 'weekly', day: 7, next: '2026-02-01' }, { id: 'y', freq: 'yearly', next: '2024-02-29' }, { id: 'x', freq: 'monthly', day: 1, next: '2026-01-01', active: false }];
  const due = (list, a, b) => recurringDue(list, a, b).map(x => x.key);
  assert.deepEqual(due(r.slice(0, 1), '2026-02-01', '2026-04-30'), ['m@2026-02-28', 'm@2026-03-31', 'm@2026-04-30']);
  assert.deepEqual(due(r.slice(1, 2), '2026-02-02', '2026-02-20'), ['w@2026-02-08', 'w@2026-02-15']);
  assert.deepEqual(due(r.slice(2, 3), undefined, '2028-12-31'), ['y@2024-02-29', 'y@2025-02-28', 'y@2026-02-28', 'y@2027-02-28', 'y@2028-02-29']);
  assert.deepEqual(due(r.slice(3), '2026-01-01', '2026-12-31'), []);
  assert.deepEqual(due(r.slice(0, 1), '2025-01-01', '2026-02-28'), ['m@2026-01-31', 'm@2026-02-28'], '早于 next 的不列');
  assert.equal(nextDue(r[0], '2026-02-28'), '2026-03-31');
  assert.equal(nextDue({ freq: 'monthly' }, ''), '');
  assert.deepEqual(recurringDue(r, '2026-01-01', undefined), []);
});

test('分类树与猜测规则', () => {
  const icons = new Set('food car bag home heart book game phone gift plane shirt baby pet tool card briefcase chart coins'.split(' '));
  for (const c of [...CATEGORIES.expense, ...CATEGORIES.income]) assert.ok(icons.has(c.icon), c.name);
  const want = {
    美团外卖: '餐饮', '瑞幸咖啡(中关村店)': '餐饮', 滴滴出行: '交通', 中国移动: '通讯', 国家电网: '居住', 京东商城: '购物', 携程旅行网: '旅行', 协和医院: '医疗', 新华书店: '教育', 宠物医院: '宠物', 微信红包: '人情',
    'Uber Eats': '餐饮', UBER: '交通', 'Amazon Prime Video': '娱乐', 'AMAZON.CO.JP': '购物', Netflix: '娱乐', UNIQLO: '服饰', Starbucks: '餐饮', 'ANTHROPIC CLAUDE': '通讯',
    'セブン-イレブン 新宿店': '餐饮', 'ｽﾀｰﾊﾞｯｸｽ': '餐饮', JR東日本: '交通', モバイルSuica: '交通', マツモトキヨシ: '医疗', 東京ガス: '居住', 楽天モバイル: '通讯', 楽天市場: '购物', 動物病院: '宠物', ニトリ: '购物', 住民税: '金融',
    工资: '工资', 余额宝收益: '投资收益', 商品退款: '退款报销', banana: '', '': '',
  };
  for (const [s, c] of Object.entries(want)) assert.equal(guessCategory(s), c, s);
  assert.equal(guessCategory('红包', 'income'), '红包礼金');
  assert.deepEqual(classify('ANA 航空'), { type: 'expense', category: '旅行', sub: '机票' });
  assert.deepEqual(categoryInfo('外卖'), { type: 'expense', name: '餐饮', sub: '外卖', icon: 'food' });
  assert.deepEqual(categoryInfo('自定义'), { type: 'expense', name: '自定义', sub: '', icon: 'coins' });
  for (const t of ['expense', 'income']) for (const r of Object.values(want)) if (r && CATEGORIES[t].some(c => c.name === r)) assert.ok(true);
});

const WECHAT = `微信支付账单明细,,,,,,,,
微信昵称：[测试],,,,,,,,
起始时间：[2026-03-01 00:00:00] 终止时间：[2026-03-31 23:59:59],,,,,,,,
共8笔记录,,,,,,,,
----------------------微信支付账单明细列表--------------------,,,,,,,,
交易时间,交易类型,交易对方,商品,收/支,金额(元),支付方式,当前状态,交易单号,商户单号,备注
2026-03-31 12:34:56,商户消费,美团,"美团订单-2603",支出,¥23.50,零钱,支付成功,"4200002200202603311234567890	","26033111100400001	","/"
2026-03-30 09:00:00,零钱提现,招商银行,"/",/,¥500.00,招商银行(1234),提现已到账,"2070000000001	","/","服务费¥0.50"
2026-03-29 20:10:00,小店-退款,小店,"衣服",收入,¥99.00,零钱,已全额退款,"50300000000001	","T1001	","/"
2026-03-29 18:10:00,商户消费,小店,"衣服",支出,¥99.00,零钱,已全额退款,"4200002200202603290000000001	","T1001	","/"
2026-03-28 19:10:01,星巴克-退款,星巴克,"咖啡",收入,¥48.00,信用卡(1234),已退款(￥48.00),"50300000000002	","T1002	","/"
2026-03-28 18:10:00,商户消费,星巴克,"咖啡",支出,"¥1,048.00",信用卡(1234),已退款(￥48.00),"4200002200202603280000000002	","T1002	","/"
2026-03-27 10:00:00,转账,李四,"转账备注:微信转账",收入,¥200.00,/,已存入零钱,"1000050001260327000000000001	","1000050001	","/"
2026-03-26 10:00:00,老店-退款,老店,"鞋",收入,¥60.00,零钱,已全额退款,"50300000000003	","T0999	","/"
`;

test('微信账单：跳过说明行和中性交易，退款从原消费扣除', () => {
  const r = parseBill(WECHAT);
  assert.equal(r.format, '微信支付');
  assert.deepEqual(r.entries.map(x => [x.date, x.time, x.type, x.amount, x.category, x.payee]), [
    ['2026-03-26', '10:00', 'income', 60, '退款报销', '老店'], ['2026-03-27', '10:00', 'income', 200, '其他收入', '李四'],
    ['2026-03-28', '18:10', 'expense', 1000, '餐饮', '星巴克'], ['2026-03-31', '12:34', 'expense', 23.5, '餐饮', '美团'],
  ]);
  assert.deepEqual([r.skipped, r.skippedRows.length, r.entries[3].id, r.entries[3].currency], [4, 4, 'wx-4200002200202603311234567890', 'CNY']);
  assert.deepEqual(parseBill(WECHAT).entries.map(x => x.id), r.entries.map(x => x.id), '重复导入 id 不变');
});

test('支付宝账单：新旧两种导出', () => {
  const now = parseBill(`------------------------------------------------------------------------------------
导出信息：
姓名：测试
共5笔记录
特别提示：
1. 本回单内容可表明支付宝受理了相应支付交易申请，仅供参考；
------------------------支付宝（中国）网络技术有限公司  电子客户回单------------------------
交易时间,交易分类,交易对方,对方账号,商品说明,收/支,金额,收/付款方式,交易状态,交易订单号,商家订单号,备注,
2026-03-31 12:34:56,餐饮美食,某面馆,abc***@x.com,午饭,支出,23.50,花呗,交易成功,2026033122001234567890	,1311060072403	,,
2026-03-30 09:00:00,退款,某旗舰店,abc***@x.com,退款-羽绒服,不计收支,300.00,花呗,退款成功,2026032822001111111111_T200P9	,T200P9	,,
2026-03-28 09:00:00,服饰装扮,某旗舰店,abc***@x.com,羽绒服,支出,300.00,花呗,交易成功,2026032822001111111111	,T200P9	,,
2026-03-27 09:00:00,投资理财,余额宝,/,余额宝-自动转入,不计收支,100.00,,交易成功,2026032700000000000001	,	,,
2026-03-26 09:00:00,充值缴费,国网某电力公司,/,电费缴纳,支出,88.00,余额,交易成功,2026032600000000000002	,	,,
2026-03-25 09:00:00,日用百货,某店,/,杯子,支出,18.00,余额,交易关闭,2026032500000000000003	,	,,
`);
  assert.equal(now.format, '支付宝');
  assert.deepEqual(now.entries.map(x => [x.date, x.amount, x.category]), [['2026-03-26', 88, '居住'], ['2026-03-31', 23.5, '餐饮']]);
  assert.equal(now.skipped, 4);
  const old = parseBill(`支付宝交易记录明细查询
账号:[x@x.com]
---------------------------------交易记录明细列表------------------------------------
交易号                  ,商家订单号               ,交易创建时间              ,付款时间                ,最近修改时间              ,交易来源地     ,类型              ,交易对方            ,商品名称                ,金额（元）   ,收/支     ,交易状态    ,服务费（元）   ,成功退款（元）  ,备注                  ,资金状态     ,
2019123022001100000001	,T200P100	,2019-12-30 10:00:00 ,2019-12-30 10:00:05 ,2019-12-30 10:00:05 ,其他 ,即时到账交易 ,某数码店 ,耳机 ,120.00 ,支出 ,交易成功 ,0.00 ,20.00 , ,已支出 ,
------------------------------------------------------------------------------------
共1笔记录
`);
  assert.deepEqual(old.entries.map(x => [x.date, x.amount, x.payee, x.category]), [['2019-12-30', 100, '某数码店', '购物']]);
});

test('银行和日本信用卡流水按通用格式读取', () => {
  const jp = parseBill('ご利用日,ご利用店名,ご利用金額\n2026/12/01,ｾﾌﾞﾝｲﾚﾌﾞﾝ ｼﾝｼﾞﾕｸ,540\n2026/12/03,ﾕﾆｸﾛ,"3,990"\n');
  assert.deepEqual(jp.entries.map(x => [x.type, x.amount, x.currency, x.category]), [['expense', 540, 'JPY', '餐饮'], ['expense', 3990, 'JPY', '服饰']]);
  const cn = parseBill('交易日期,摘要,支出金额,收入金额,对方户名\n2026-03-01,工资,,8000.00,某公司\n2026-03-02,消费,35.00,,某超市\n');
  assert.deepEqual([cn.format, ...cn.entries.map(x => [x.type, x.amount, x.category])], ['通用账单', ['income', 8000, '工资'], ['expense', 35, '购物']]);
  const us = parseBill('Date,Description,Amount\n03/14/2026,UBER TRIP,-12.5\n03/15/2026,PAYROLL,2500\n', { currency: 'USD' });
  assert.deepEqual(us.entries.map(x => [x.type, x.amount, x.currency]), [['expense', 12.5, 'USD'], ['income', 2500, 'USD']]);
  for (const bad of ['', null, 'hello', 'a,b\n1,2']) assert.deepEqual(parseBill(bad).entries, []);
});
