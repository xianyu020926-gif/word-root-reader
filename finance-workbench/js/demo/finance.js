// 示例：个人账本。一位租房上班族最近一年多的收支；按月份取种子，过去的月份不随打开日期变化。
import { addDays, addMonths, today } from '../core/format.js';
import { CURRENCIES } from '../core/currencies.js';

const BANK = 'demo-acc-bank', WALLET = 'demo-acc-wallet', CARD = 'demo-acc-credit', CASH = 'demo-acc-cash', LOAN = 'demo-acc-loan';
const BROKER = 'demo-acc-invest', ABROAD = 'demo-acc-global', DEPOSIT = 'demo-acc-deposit', CAR = 'demo-acc-car';
const STATEMENT = 8, DUE = 26, THURSDAY = 4;
const PER_USD = Object.fromEntries(CURRENCIES.map(c => [c.code, c.perUSD]));
const toCNY = (x, ccy) => (ccy === 'CNY' ? x : (x * PER_USD.CNY) / PER_USD[ccy]);
const cents = x => Math.round(x * 100) / 100;

function random(seed) {
  let a = Math.imul(seed, 2654435761);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 只在某个月出现的开支与收入：[日, 金额, 账户, 分类, 对方, 备注, 其他字段]
const trip = tag => ({ tags: [tag] });
const income = { type: 'income' };
const SPECIAL = {
  1: [[22, 82000, BANK, '工资/奖金', '公司', '年终奖', income], [25, 486, CARD, '购物/日用百货', '年货集市', '年货']],
  2: [[4, 553, CARD, '交通/火车', '铁路 12306', '回家车票'], [8, 2000, WALLET, '人情/孝敬长辈', '', '给爸妈过年'], [9, 800, WALLET, '人情/红包礼金', '', '给孩子们的红包'], [9, 600, WALLET, '红包礼金', '', '长辈给的红包', income], [18, 553, CARD, '交通/火车', '铁路 12306', '返程车票']],
  3: [[14, 1280, CARD, '医疗/牙科', '安和口腔', '补牙']],
  4: [[11, 459, CARD, '服饰/衣服', '素木', '春季外套'], [19, 320, CARD, '教育/课程', '言川日语', '网课续费']],
  5: [[1, 1160, CARD, '旅行/酒店', '湖畔民宿', '住两晚', trip('杭州')], [2, 180, WALLET, '旅行/门票', '', '游船', trip('杭州')], [2, 326, CARD, '餐饮/聚餐', '楼外小馆', '', trip('杭州')], [3, 146, WALLET, '交通/火车', '铁路 12306', '', trip('杭州')]],
  6: [[18, 2399, CARD, '购物/数码家电', '年中大促', '显示器']],
  7: [[9, 3680, BANK, '金融/保险', '车险', '一年'], [16, 860, CARD, '交通/车辆保养', '通达汽修', '小保养']],
  8: [[15, 1260, CARD, '旅行/当地消费', '', '海边两天', trip('海边')], [23, 380, CARD, '娱乐/演出展览', '夏末音乐节', '']],
  9: [[12, 1000, WALLET, '人情/红包礼金', '', '同事婚礼'], [20, 560, CARD, '医疗/体检', '康宁体检', '']],
  10: [[1, 2860, CARD, '旅行/机票', '往返大阪', '', trip('大阪')], [2, 48600, CARD, '旅行/酒店', '难波旅馆', '住三晚', { currency: 'JPY', ...trip('大阪') }], [3, 12800, CARD, '餐饮/聚餐', '居酒屋', '', { currency: 'JPY', ...trip('大阪') }], [4, 9650, CARD, '购物/美妆个护', '药妆店', '', { currency: 'JPY', ...trip('大阪') }]],
  11: [[11, 1460, CARD, '购物/网购', '双 11', '换季囤货'], [12, 899, CARD, '服饰/衣服', '素木', '羽绒服']],
  12: [[18, 520, CARD, '人情/礼物', '', '给爸妈的围巾'], [24, 368, CARD, '餐饮/聚餐', '小满火锅', '平安夜聚餐', trip('聚会')]],
};

/** 某个月按计划会发生的收支，顺序固定，编号才稳定 */
function plan(month) {
  const [y, m] = month.split('-').map(Number), r = random(y * 12 + m), days = new Date(y, m, 0).getDate(), out = [];
  const pick = list => list[Math.floor(r() * list.length)];
  const cost = (a, b, dp = 1) => +(a + r() * r() * (b - a) * 1.4).toFixed(dp);
  const add = (day, amount, accountId, category, payee = '', note = '', extra) => out.push({ day, type: 'expense', amount, currency: 'CNY', accountId, category, payee, note, tags: [], ...extra });

  add(1, 5200, BANK, '居住/房租', '房东', '房租');
  add(8, 25, CARD, '娱乐/会员订阅', '视频会员');
  add(10, 21400, BANK, '工资/月薪', '公司', '工资', income);
  add(12, cost(150, m > 5 && m < 10 || m < 3 || m === 12 ? 420 : 240), WALLET, '居住/水电燃气', '水电燃气');
  add(16, 129, WALLET, '通讯/宽带', '宽带和话费');
  add(20, 21, CARD, '通讯/软件服务', '云存储');
  add(3, 100, WALLET, '交通/公共交通', '交通卡', '充值');
  add(Math.ceil(r() * 12) + 6, cost(280, 390, 0), CARD, '交通/加油充电', '城南加油站');
  add(Math.ceil(r() * 20) + 4, 68, WALLET, '购物/美妆个护', '理发');
  for (const day of [Math.ceil(r() * 13), Math.ceil(r() * 13) + 14]) add(day, cost(49, 360), CARD, '购物/网购', pick(['网购', '网购', '好物集']), pick(['收纳箱', '猫抓板', '数据线', '床品', '台灯', '跑步袜']));
  if (r() < 0.35) add(Math.ceil(r() * 27), cost(28, 130), WALLET, '医疗/药品', '同仁药房', pick(['感冒药', '眼药水', '维生素']));
  if (r() < 0.45) add(Math.ceil(r() * 24) + 3, cost(180, 760, 0), BANK, '退款报销/报销', '公司', '打车和差旅报销', { ...income, tags: ['报销'] });
  if (r() < 0.25) add(27, 1500, BANK, '兼职/稿费', '科普专栏', '', income);
  if (m % 3 === 0) add(21, cost(62, 108, 2), BANK, '投资收益/利息', '活期结息', '', income);
  for (const [day, amount, account, category, payee, note, extra] of SPECIAL[m]) add(day, amount, account, category, payee, note, extra);

  for (let d = 1; d <= days; d++) {
    const w = new Date(y, m - 1, d).getDay();
    if (w === THURSDAY) add(d, 45, WALLET, '娱乐/运动健身', '羽毛球场地', '');
    if (w % 6) {
      if (r() < 0.55) add(d, cost(19, 42), WALLET, '餐饮/三餐', pick(['公司食堂', '公司食堂', '老张牛肉面', '禾下便当', '湘里小炒']), '午饭');
      if (r() < 0.12) add(d, cost(6, 15), WALLET, '餐饮/三餐', '巷口包子铺', '早餐');
      if (r() < 0.2) add(d, cost(28, 82), WALLET, '餐饮/三餐', pick(['巷口砂锅', '川味小馆', '禾下便当']), '晚饭');
      else if (r() < 0.18) add(d, cost(28, 58), WALLET, '餐饮/外卖', '外卖', pick(['晚饭', '夜宵']));
      if (r() < 0.16) add(d, cost(15, 34), WALLET, '餐饮/咖啡饮品', pick(['拾光咖啡', '拾光咖啡', '山前茶铺']));
      if (r() < 0.07) add(d, cost(8, 36), CASH, '餐饮/便利店', '楼下便利店');
      if (r() < 0.09) add(d, cost(16, 62), WALLET, '交通/打车', '打车', pick(['加班回家', '赶早会', '']));
    } else {
      if (r() < 0.45) add(d, cost(52, 170), WALLET, '餐饮/食材', pick(['社区生鲜', '社区生鲜', '城东菜市场']), '买菜', { tags: ['家里'] });
      if (r() < 0.26) add(d, cost(48, 150), WALLET, '餐饮/三餐', pick(['川味小馆', '面馆', '小满火锅']), '周末吃饭');
      if (r() < 0.15) add(d, cost(150, 430, 0), CARD, '餐饮/聚餐', pick(['小满火锅', '炭火烤肉', '云栖小馆']), '和朋友', trip('聚会'));
      if (r() < 0.13) add(d, cost(22, 80), CASH, '餐饮/零食水果', '水果店');
      if (r() < 0.1) add(d, cost(8, 36, 0), WALLET, '交通/停车过路', '停车');
      if (r() < 0.1) add(d, cost(30, 160), WALLET, '购物/日用百货', '便民超市', '日用品', { tags: ['家里'] });
      if (r() < 0.08) add(d, cost(39, 98), WALLET, '娱乐/影视音乐', '星河影城', '电影');
    }
  }
  return out;
}

export function financeDemo(now = today()) {
  const start = `${addMonths(now, -12).slice(0, 7)}-01`;
  const accounts = [
    { id: BANK, name: '工资卡', kind: 'bank', currency: 'CNY', opening: 150000 },
    { id: WALLET, name: '电子钱包', kind: 'wallet', currency: 'CNY', opening: 1860, alias: '微信 支付宝 零钱' },
    { id: CARD, name: '信用卡', kind: 'credit', currency: 'CNY', opening: 1840, limit: 30000, statementDay: STATEMENT, dueDay: DUE },
    { id: CASH, name: '现金', kind: 'cash', currency: 'CNY', opening: 420 },
    { id: BROKER, name: '券商账户', kind: 'invest', currency: 'CNY', opening: 0, portfolioId: 'demo-core' },
    { id: ABROAD, name: '海外券商', kind: 'invest', currency: 'USD', opening: 0, portfolioId: 'demo-global' },
    { id: DEPOSIT, name: '定期存款', kind: 'asset', currency: 'CNY', opening: 60000 },
    { id: CAR, name: '代步车', kind: 'asset', currency: 'CNY', opening: 118000 },
    { id: LOAN, name: '车贷', kind: 'loan', currency: 'CNY', opening: 57500 },
  ].map((a, order) => ({ ...a, openingDate: start, order, archived: false, note: '' }));

  let ball = now;
  while (new Date(`${ball}T00:00:00`).getDay() !== THURSDAY) ball = addDays(ball, -1);
  const byDate = new Map();
  for (let m = start; m <= now; m = addMonths(m, 1)) {
    plan(m.slice(0, 7)).forEach(({ day, ...e }, i) => {
      const date = `${m.slice(0, 7)}-${String(day).padStart(2, '0')}`;
      // 最近一次打球留给「到期待确认」
      if (date > now || (date === ball && e.payee === '羽毛球场地')) return;
      byDate.set(date, [...(byDate.get(date) ?? []), { id: `demo-e${m.slice(0, 7)}-${i}`, date, ...e }]);
    });
  }

  const bal = Object.fromEntries(accounts.map(a => [a.id, a.kind === 'credit' || a.kind === 'loan' ? -a.opening : a.opening]));
  const entries = [];
  const post = e => {
    entries.push(e);
    bal[e.accountId] += (e.type === 'income' ? 1 : -1) * toCNY(e.amount, e.currency);
  };
  const move = (date, key, from, to, amount, note, extra) => {
    entries.push({ id: `demo-e${date}-${key}`, date, type: 'transfer', amount, currency: 'CNY', accountId: from, toAccountId: to, category: '', payee: '', note, tags: [], ...extra });
    if (from) bal[from] -= amount;
    if (to) bal[to] += amount;
  };
  let due = 0;
  for (let d = start; d <= now; d = addDays(d, 1)) {
    const day = +d.slice(8), list = byDate.get(d) ?? [], spend = id => list.reduce((a, e) => a + (e.type === 'expense' && e.accountId === id ? e.amount : 0), 0);
    list.filter(e => e.type === 'income').forEach(post);
    if (day === 18 && bal[LOAN] < 0) move(d, 'loan', BANK, LOAN, 2500, '车贷还款');
    if (day === DUE && due > 0) { move(d, 'card', BANK, CARD, due, '信用卡还款'); due = 0; }
    // 与 demo/portfolio.js 的入金日期和金额对应：250 万日元、6 万元
    if (d === addDays(now, -330)) move(d, 'abroad', BANK, ABROAD, cents(toCNY(2500000, 'JPY')), '换汇入金', { toAmount: cents(2500000 / PER_USD.JPY) });
    if (d === addDays(now, -180)) move(d, 'broker', BANK, BROKER, 60000, '定投入金');
    const spare = Math.min(40000, Math.floor((bal[BANK] - 30000) / 10000) * 10000);
    if (spare > 0 && (d === addDays(now, -140) || d === addDays(now, -48))) move(d, 'deposit', BANK, DEPOSIT, spare, '存定期');
    if (bal[WALLET] - spend(WALLET) < 150) move(d, 'top', BANK, WALLET, Math.max(1500, Math.ceil((spend(WALLET) + 500 - bal[WALLET]) / 500) * 500), '充值零钱');
    if (bal[CASH] - spend(CASH) < 20) move(d, 'atm', BANK, CASH, 300, '取现');
    list.filter(e => e.type === 'expense').forEach(post);
    if (day === STATEMENT) due = cents(-bal[CARD]);
    if (addDays(d, 1).slice(8) === '01' && +d.slice(5, 7) % 3 === 0) move(d, 'car', CAR, '', 3600, '按二手车行情估价', { adjust: 'value' });
  }

  const nextOn = day => { const d = `${now.slice(0, 7)}-${String(day).padStart(2, '0')}`; return d > now ? d : addMonths(d, 1); };
  const insure = `${now.slice(0, 4)}-07-09`;
  const rule = (id, name, type, amount, accountId, category, freq, day, next, extra) => ({ id: `demo-r${id}`, name, type, amount, currency: 'CNY', accountId, category, freq, day, next, active: true, ...extra });
  return {
    accounts, entries,
    budgets: [['餐饮', 1800], ['居住', 5500], ['交通', 600], ['购物', 800], ['娱乐', 320], ['通讯', 160], ['旅行', 600], ['总预算', 10500]].map(([category, amount], i) => ({ id: `demo-b${i + 1}`, category, amount, currency: 'CNY' })),
    recurring: [
      rule(1, '房租', 'expense', 5200, BANK, '居住/房租', 'monthly', 1, nextOn(1)),
      rule(2, '工资', 'income', 21400, BANK, '工资/月薪', 'monthly', 10, nextOn(10)),
      rule(3, '车贷', 'transfer', 2500, BANK, '', 'monthly', 18, nextOn(18), { toAccountId: LOAN }),
      rule(4, '视频会员', 'expense', 25, CARD, '娱乐/会员订阅', 'monthly', 8, nextOn(8)),
      rule(5, '宽带和话费', 'expense', 129, WALLET, '通讯/宽带', 'monthly', 16, nextOn(16)),
      rule(6, '云存储', 'expense', 21, CARD, '通讯/软件服务', 'monthly', 20, nextOn(20)),
      rule(7, '羽毛球场地', 'expense', 45, WALLET, '娱乐/运动健身', 'weekly', THURSDAY, ball),
      rule(8, '车险', 'expense', 3680, BANK, '金融/保险', 'yearly', 9, insure > now ? insure : addMonths(insure, 12)),
    ],
  };
}
