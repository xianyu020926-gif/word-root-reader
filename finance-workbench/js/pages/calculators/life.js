// 储蓄利率、生活与生意类计算器
import * as T from '../../lib/tvm.js';
import { fx } from '../../core/fx.js';
import { addDays, addMonths, daysBetween, fmt, today } from '../../core/format.js';
import { date, lines, money, n0, num, sel, text } from './fields.js';

const FREQ = [['1', '每年'], ['2', '每半年'], ['4', '每季'], ['12', '每月'], ['365', '每天']];
const OZ = 31.1034768;

/** 人民币大写。规则按《支付结算办法》附件：到元、角为止写「整」，到分不写 */
export function rmbCapital(x) {
  if (!Number.isFinite(x) || Math.abs(x) >= 1e13) return '';
  const D = '零壹贰叁肆伍陆柒捌玖', U = ['', '拾', '佰', '仟'], G = ['', '万', '亿', '万亿'];
  const cents = Math.round(Math.abs(x) * 100), int = Math.floor(cents / 100), jiao = Math.floor(cents / 10) % 10, fen = cents % 10;
  let out = '', zero = false;
  for (let g = 3; g >= 0; g--) {
    const part = Math.floor(int / 10000 ** g) % 10000;
    if (!part) { if (out) zero = true; continue; }
    if (out && part < 1000) zero = true;
    let s = '';
    for (let i = 3; i >= 0; i--) {
      const d = Math.floor(part / 10 ** i) % 10;
      if (d) { if (zero && (out || s)) s += '零'; zero = false; s += D[d] + U[i]; } else if (s) zero = true;
    }
    out += s + (g === 3 ? '万亿' : G[g]);
    zero = false;
    if (part % 10 === 0 && g > 0) zero = Math.floor(int / 10000 ** (g - 1)) % 10000 > 0;
  }
  out = out.replace(/万亿(.*)亿/, '万$1亿');
  let s = int ? `${out}元` : '';
  if (!cents) return '零元整';
  if (jiao) s += `${D[jiao]}角`; else if (fen && int) s += '零';
  s += fen ? `${D[fen]}分` : '整';
  return (x < 0 ? '负' : '') + s;
}
/** 最少转账次数的分账：每次让欠得最多的人付给应收最多的人 */
export function settle(items) {
  const avg = items.reduce((s, x) => s + x.paid, 0) / items.length;
  const bal = items.map(x => ({ name: x.name, v: Math.round((x.paid - avg) * 100) }));
  const drift = bal.reduce((s, x) => s + x.v, 0);
  if (bal.length) bal[0].v -= drift;
  const out = [];
  for (;;) {
    bal.sort((a, b) => a.v - b.v);
    const from = bal[0], to = bal[bal.length - 1];
    if (!from || from.v >= 0 || to.v <= 0) return { avg, moves: out };
    const amt = Math.min(-from.v, to.v);
    out.push({ from: from.name, to: to.name, amount: amt / 100 });
    from.v += amt; to.v -= amt;
  }
}
/** 逐月推演租房与买房的净资产 */
export function rentOrBuy(v) {
  const down = v.price * v.down, fee = v.price * v.fee, loan = T.loan({ principal: v.price - down, rate: v.rate, months: v.years * 12 });
  const i = (1 + v.invest) ** (1 / 12) - 1;
  let renter = down + fee, buyer = 0;
  const path = [{ y: 0, rent: down + fee, buy: v.price * (1 - v.sell) - (v.price - down) }];
  for (let m = 1; m <= v.horizon * 12; m++) {
    const y = Math.floor((m - 1) / 12), row = loan.rows[m - 1];
    const cost = (row?.payment ?? 0) + v.price * (1 + v.growth) ** y * v.hold / 12, rent = v.rent * (1 + v.rentUp) ** y;
    renter = renter * (1 + i) + Math.max(0, cost - rent);
    buyer = buyer * (1 + i) + Math.max(0, rent - cost);
    if (m % 12 === 0) path.push({ y: m / 12, rent: renter, buy: v.price * (1 + v.growth) ** (m / 12) * (1 - v.sell) - (row?.balance ?? 0) + buyer });
  }
  return { path, even: path.find(p => p.y > 0 && p.buy >= p.rent)?.y ?? NaN, firstCost: (loan.rows[0]?.payment ?? 0) + v.price * v.hold / 12 };
}

export const LIFE = [
  { id: 'compound', group: '储蓄与利率', name: '复利与定投', desc: '一笔本金加每月投入，多年后变成多少。', fields: [num('initial', '现有本金', 10000), num('monthly', '每月投入', 1000), num('annual', '年化收益', 0.05, { pct: true, min: -0.5, max: 1 }), num('years', '年数', 20, { min: 1, max: 80, suffix: '年' }), num('step', '每年多投', 0, { pct: true, max: 1, hint: '每月投入逐年增加' }), num('inflation', '通胀', 0.02, { pct: true, min: -0.1, max: 0.5 })],
    run: v => { const r = T.grow(v); return { stats: [['最后有', fmt.compact(r.final)], ['其中投入', fmt.compact(r.contributed)], ['其中收益', fmt.compact(r.interest), `是投入的 ${fmt.pct(r.interest / r.contributed, 0)}`], ['相当于今天的', fmt.compact(r.real), '扣除通胀']], chart: { x: r.series.map(p => p.m / 12), xType: 'num', xFmt: x => `${fmt.num(x, 0)} 年`, yFmt: x => fmt.compact(x), zero: true, series: [{ name: '总额', values: r.series.map(p => p.value), area: true }, { name: '投入', values: r.series.map(p => p.contributed), dash: true, color: 'var(--c-rest)' }, { name: '今天的购买力', values: r.series.map(p => p.real), color: 'var(--c2)' }] } }; } },
  { id: 'target', group: '储蓄与利率', name: '攒够一笔钱', desc: '想在几年后有多少，现在每月要存多少。', fields: [num('goal', '目标金额', 1000000, { min: 1 }), num('have', '已经有', 50000), num('years', '几年后', 15, { min: 0.5, max: 60, suffix: '年' }), num('rate', '年化收益', 0.04, { pct: true, min: 0, max: 0.5 })],
    run: v => { const need = (y, r) => { const i = (1 + r) ** (1 / 12) - 1; return Math.max(0, -T.pmt(i, y * 12, -v.have, v.goal)); }, m = need(v.years, v.rate), rs = [0, 0.02, 0.04, 0.06, 0.08]; return { stats: [['每月存', money(m)], ['一共存入', fmt.compact(m * v.years * 12)], ['一次性放入也行', fmt.compact(Math.max(0, v.goal / (1 + v.rate) ** v.years - v.have))]], table: { cols: ['用时', ...rs.map(r => `年化 ${fmt.pct(r, 0)}`)], rows: [3, 5, 10, 15, 20, 30].map(y => [`${y} 年`, ...rs.map(r => n0(need(y, r)))]) } }; } },
  { id: 'double', group: '储蓄与利率', name: '翻倍要多久', desc: '精确结果和 72 法则对照。', fields: [num('r', '年化收益', 0.06, { pct: true, min: 0.001, max: 5 }), num('times', '变成几倍', 2, { min: 1.01, suffix: '倍' })],
    run: v => ({ stats: [['需要', `${fmt.num(T.doubling(v.r, v.times), 1)} 年`], ['72 法则估算', v.times === 2 ? `${fmt.num(T.rule72(v.r), 1)} 年` : '只适用于翻倍']], table: { cols: ['年化', '翻倍', '翻三倍', '翻十倍'], rows: [0.02, 0.03, 0.05, 0.08, 0.1, 0.12, 0.15, 0.2].map(r => [fmt.pct(r, 0), ...[2, 3, 10].map(k => `${fmt.num(T.doubling(r, k), 1)} 年`)]) } }) },
  { id: 'deposit', group: '储蓄与利率', name: '存款利息', desc: '定期到期取和到期自动转存的差别。', fields: [num('p', '本金', 100000, { min: 1 }), num('r', '年利率', 0.013, { pct: true, max: 0.5, dp: 3 }), num('term', '存期', 1, { min: 0.08, suffix: '年' }), num('n', '转存几次', 3, { min: 1, max: 50, dp: 0, suffix: '期' }), num('cur', '活期利率', 0.0005, { pct: true, dp: 3 })],
    run: v => { const once = v.p * v.r * v.term, roll = v.p * ((1 + v.r * v.term) ** v.n - 1); return { stats: [['一期利息', money(once)], [`转存 ${n0(v.n)} 期共得`, money(roll), `合计 ${fmt.num(v.term * v.n, 1)} 年`], ['中途取出只有', money(v.p * v.cur * v.term), '提前支取按活期算'], ['折合年化', fmt.pct((1 + roll / v.p) ** (1 / (v.term * v.n)) - 1, 3)]], table: { cols: ['本金', '一期利息', '活期同期'], rows: [10000, 50000, 100000, 200000, 500000].map(p => [n0(p), money(p * v.r * v.term), money(p * v.cur * v.term)]) }, note: '默认利率只是示例，请填银行现在的挂牌利率。每家银行 50 万元以内的存款受存款保险保障。' }; } },
  { id: 'ear', group: '储蓄与利率', name: '名义利率与实际利率', desc: '同样的年利率，计息越频繁实际越高。', fields: [num('r', '名义年利率', 0.048, { pct: true, max: 5 }), sel('m', '多久计息一次', '12', FREQ)],
    run: v => ({ stats: [['实际年利率', fmt.pct(T.ear(v.r, +v.m), 3)], ['每期利率', fmt.pct(v.r / +v.m, 4)]], table: { cols: ['计息频率', '实际年利率'], rows: [...FREQ.map(([m, l]) => [l, fmt.pct(T.ear(v.r, +m), 4)]), ['连续', fmt.pct(T.ear(v.r, Infinity), 4)]] } }) },
  { id: 'convert', group: '储蓄与利率', name: '日周月收益折年化', desc: '一天赚 0.1%，一年是多少。', fields: [num('r', '每期收益', 0.001, { pct: true, dp: 3, min: -0.9, max: 10 }), sel('per', '每期是', '250', [['250', '一个交易日'], ['365', '一天'], ['52', '一周'], ['12', '一个月'], ['4', '一季度'], ['1', '一年']])],
    run: v => { const a = (1 + v.r) ** +v.per - 1; return { stats: [['复利年化', fmt.pct(a, 2)], ['简单年化', fmt.pct(v.r * v.per, 2), '不计利滚利']], table: { cols: ['折合', '收益率'], rows: [['每交易日', 250], ['每周', 52], ['每月', 12], ['每季', 4], ['每年', 1]].map(([l, n]) => [l, fmt.pct((1 + a) ** (1 / n) - 1, 3)]) }, note: a > 1 ? '短期的高收益很难维持一整年，年化数字容易误导。' : '' }; } },
  { id: 'inflation', group: '储蓄与利率', name: '通胀与购买力', desc: '同样的钱，若干年后还能买多少。', fields: [num('a', '金额', 10000), num('i', '年通胀', 0.02, { pct: true, min: -0.1, max: 1 }), num('y', '年数', 20, { min: 1, max: 80, suffix: '年' }), num('r', '存款利率', 0.015, { pct: true, max: 1 })],
    run: v => { const x = Array.from({ length: Math.round(v.y) + 1 }, (_, i) => i); return { stats: [['那时只相当于今天的', money(T.realValue(v.a, v.i, v.y)), `缩水 ${fmt.pct(1 - T.realValue(v.a, v.i, v.y) / v.a, 0)}`], ['今天的东西那时要', money(T.futureCost(v.a, v.i, v.y))], ['存银行的实际利率', fmt.spct(T.realRate(v.r, v.i), 2), T.realRate(v.r, v.i) < 0 ? '跑不赢通胀' : '跑赢通胀']], chart: { x, xType: 'num', xFmt: k => `${n0(k)} 年`, yFmt: k => fmt.compact(k), zero: true, series: [{ name: '放着不动', values: x.map(k => T.realValue(v.a, v.i, k)) }, { name: '存银行', values: x.map(k => T.realValue(v.a * (1 + v.r) ** k, v.i, k)), color: 'var(--c2)' }] } }; } },
  { id: 'days', group: '储蓄与利率', name: '计息天数', desc: '两天之间隔多久，利息按哪种规则算。', fields: [date('a', '开始', () => today()), date('b', '结束', () => addMonths(today(), 6)), num('p', '本金', 100000), num('r', '年利率', 0.03, { pct: true })],
    run: v => { const d = daysBetween(v.a, v.b); if (!Number.isFinite(d) || d < 0) return { error: '结束日要晚于开始日。' }; const [y1, m1, d1] = v.a.split('-').map(Number), [y2, m2, d2] = v.b.split('-').map(Number), t30 = (y2 - y1) * 360 + (m2 - m1) * 30 + Math.min(d2, 30) - Math.min(d1, 30); let wd = 0; for (let i = 0, k = v.a; i < d && i < 40000; i++) { const g = new Date(`${k}T00:00:00Z`).getUTCDay(); if (g % 6) wd++; k = addDays(k, 1); } return { stats: [['实际天数', `${n0(d)} 天`, `${fmt.num(d / 7, 1)} 周`], ['工作日', `${n0(wd)} 天`, '周一至周五，未扣节假日']], table: { cols: ['规则', '天数', '利息'], rows: [['实际/365', d, d / 365], ['实际/360', d, d / 360], ['30/360', t30, t30 / 360]].map(([l, n, f]) => [l, n0(n), money(v.p * v.r * f)]) } }; } },
  { id: 'rentbuy', group: '生活与生意', name: '租房还是买房', desc: '把首付和月供的差额拿去投资，比较几年后的净资产。', fields: [num('price', '房价', 2000000, { min: 1 }), num('down', '首付', 0.3, { pct: true, min: 0.05, max: 1 }), num('rate', '贷款利率', 0.031, { pct: true, max: 0.3 }), num('years', '贷款年限', 30, { min: 1, max: 40, dp: 0, suffix: '年' }), num('fee', '买入税费', 0.03, { pct: true, max: 0.3 }), num('hold', '每年养房', 0.005, { pct: true, max: 0.1, hint: '物业、维修，占房价' }), num('growth', '房价每年', 0.01, { pct: true, min: -0.2, max: 0.3 }), num('sell', '卖出费用', 0.02, { pct: true, max: 0.3 }), num('rent', '同样房子月租', 4000, { min: 0 }), num('rentUp', '房租每年涨', 0.02, { pct: true, min: -0.2, max: 0.3 }), num('invest', '投资年化', 0.035, { pct: true, min: -0.1, max: 0.3 }), num('horizon', '打算住', 10, { min: 1, max: 40, dp: 0, suffix: '年' })],
    run: v => { const r = rentOrBuy(v), e = r.path[r.path.length - 1], long = rentOrBuy({ ...v, horizon: 40 }); return { stats: [[`住 ${n0(v.horizon)} 年`, e.buy > e.rent ? '买房更划算' : '租房更划算', `相差 ${fmt.compact(Math.abs(e.buy - e.rent))}`], ['买房后净资产', fmt.compact(e.buy)], ['租房后净资产', fmt.compact(e.rent)], ['买房开始划算', Number.isFinite(long.even) ? `住满 ${long.even} 年` : '40 年内都不'], ['租售比', fmt.pct(v.rent * 12 / v.price, 2), '年租金除以房价'], ['第一个月买房支出', money(r.firstCost), `比租金多 ${money(r.firstCost - v.rent)}`]], chart: { x: r.path.map(p => p.y), xType: 'num', xFmt: x => `${n0(x)} 年`, yFmt: x => fmt.compact(x), series: [{ name: '买房', values: r.path.map(p => p.buy) }, { name: '租房并投资差额', values: r.path.map(p => p.rent), color: 'var(--c2)' }] }, note: '没有计入户口、学区、装修和稳定感这些算不出的因素；房价涨幅对结果影响最大，多试几个数。' }; } },
  { id: 'hour', group: '生活与生意', name: '时薪与消费', desc: '算上通勤，一小时到底挣多少；一件东西要工作多久。', fields: [num('pay', '月到手', 15000, { min: 1 }), num('days', '每周上班', 5, { min: 1, max: 7, suffix: '天' }), num('hours', '每天工作', 9, { min: 0.5, max: 24, suffix: '小时' }), num('trip', '每天通勤', 1.5, { max: 12, suffix: '小时' }), num('cost', '上班额外开销', 800, { hint: '每月交通、午餐等' }), num('buy', '想买的东西', 3000)],
    run: v => { const h = v.days * 52 / 12, real = (v.pay - v.cost) / (h * (v.hours + v.trip)); return { stats: [['名义时薪', money(v.pay / (h * v.hours))], ['真实时薪', money(real), '扣除通勤时间和开销'], ['这件东西要工作', `${fmt.num(v.buy / real, 0)} 小时`, `约 ${fmt.num(v.buy / real / (v.hours + v.trip), 1)} 个工作日`]] }; } },
  { id: 'split', group: '生活与生意', name: '多人分账', desc: '一起花的钱平摊，谁该给谁多少。', fields: [text('rows', '每人付了多少', '小林 360\n小周 120\n阿哲 0\n小雨 48', { hint: '每行一人：名字、空格、金额；没付的写 0' })],
    run: v => { const items = lines(v.rows).map(l => { const m = l.match(/^(.+?)[\s,，:：]+(-?[\d,.]+)$/); return m ? { name: m[1].trim(), paid: Number(m[2].replace(/,/g, '')) } : { name: l, paid: 0 }; }).filter(x => Number.isFinite(x.paid)); if (items.length < 2) return { error: '至少写两个人。' }; const r = settle(items); return { stats: [['总共', money(items.reduce((s, x) => s + x.paid, 0))], ['每人', money(r.avg)], ['转账次数', `${r.moves.length} 次`]], table: { cols: ['付款', '收款', '金额'], rows: r.moves.map(m => [m.from, m.to, money(m.amount)]) } }; } },
  { id: 'unit', group: '生活与生意', name: '哪个更划算', desc: '按单价给不同包装排序。', fields: [text('rows', '商品', '小瓶 12.9 250\n大瓶 29.9 750\n两瓶装 55 1500', { hint: '每行：名称 价格 数量' })],
    run: v => { const items = lines(v.rows).map(l => l.split(/\s+/)).filter(a => a.length >= 3).map(a => ({ name: a.slice(0, -2).join(' '), price: +a.at(-2), qty: +a.at(-1) })).filter(x => x.price > 0 && x.qty > 0).map(x => ({ ...x, u: x.price / x.qty })).sort((a, b) => a.u - b.u); if (!items.length) return { error: '每行写「名称 价格 数量」。' }; return { stats: [['最划算', items[0].name], ['比最贵的省', fmt.pct(1 - items[0].u / items.at(-1).u, 0)]], table: { cols: ['商品', '价格', '数量', '每 100 单位'], rows: items.map(x => [x.name, money(x.price), n0(x.qty), money(x.u * 100)]) } }; } },
  { id: 'margin', group: '生活与生意', name: '毛利与定价', desc: '成本、售价、毛利率互相换算。', fields: [num('cost', '成本', 60, { min: 0.01 }), num('price', '售价', 100, { min: 0.01 }), num('want', '想要毛利率', 0.5, { pct: true, max: 0.99 }), num('off', '打折', 0.8, { pct: true, min: 0.01, max: 1, hint: '80% 即八折' })],
    run: v => ({ stats: [['毛利率', fmt.pct(1 - v.cost / v.price, 1), '毛利除以售价'], ['加价率', fmt.pct(v.price / v.cost - 1, 1), '毛利除以成本'], ['达到想要毛利率定价', money(v.cost / (1 - v.want))], ['打折后毛利率', fmt.pct(1 - v.cost / (v.price * v.off), 1), `售价 ${money(v.price * v.off)}`]] }) },
  { id: 'bep', group: '生活与生意', name: '盈亏平衡点', desc: '每月卖多少才不亏。', fields: [num('fixed', '每月固定成本', 20000), num('price', '单价', 38, { min: 0.01 }), num('cost', '每件变动成本', 15), num('goal', '想每月赚', 10000)],
    run: v => { const u = v.price - v.cost; if (u <= 0) return { error: '单价要高于变动成本，否则卖得越多亏得越多。' }; const q = Math.ceil(v.fixed / u), x = Array.from({ length: 31 }, (_, i) => Math.round(q * 2 * i / 30)); return { stats: [['保本销量', `${n0(q)} 件`, `每天约 ${n0(Math.ceil(q / 30))} 件`], ['保本营业额', money(q * v.price)], ['赚到目标要卖', `${n0(Math.ceil((v.fixed + v.goal) / u))} 件`]], chart: { x, xType: 'num', xFmt: k => `${n0(k)} 件`, yFmt: k => fmt.compact(k), zero: true, refs: [{ x: q, label: '保本' }], series: [{ name: '营业额', values: x.map(k => k * v.price) }, { name: '总成本', values: x.map(k => v.fixed + k * v.cost), color: 'var(--c2)' }] } }; } },
  { id: 'capital', group: '生活与生意', name: '人民币大写', desc: '填发票、合同和支票用。', fields: [num('x', '金额', 10809.5, { min: -1e12, max: 1e12, dp: 2, suffix: '元' })], run: v => ({ stats: [['大写', rmbCapital(v.x), '支票上紧接「人民币」书写，中间不留空']], copy: `人民币${rmbCapital(v.x)}` }) },
  { id: 'units', group: '生活与生意', name: '金额单位', desc: '万、亿和 million、billion 互换。', fields: [num('x', '数值', 1.5), sel('u', '单位', '1e8', [['1', '元'], ['1e4', '万'], ['1e8', '亿'], ['1e12', '万亿（兆）'], ['1e3', 'thousand'], ['1e6', 'million'], ['1e9', 'billion'], ['1e12b', 'trillion']])],
    run: v => { const x = v.x * parseFloat(v.u); return { stats: [['完整数字', fmt.num(x, 0)]], table: { cols: ['单位', '数值'], rows: [['万', 1e4], ['亿', 1e8], ['兆（日语）/ 万亿', 1e12], ['thousand', 1e3], ['million', 1e6], ['billion', 1e9], ['trillion', 1e12]].map(([l, k]) => [l, (x / k).toLocaleString('en-US', { maximumSignificantDigits: 8 })]) } }; } },
  { id: 'gold', group: '生活与生意', name: '黄金与白银换算', desc: '国际价换成每克多少，首饰贵了多少。', fields: [num('p', '国际价', 4000, { min: 0.01, suffix: '美元/盎司', hint: '请填当前报价' }), num('g', '重量', 10, { min: 0.001, suffix: '克' }), num('shop', '店里每克', 1000, { suffix: '元' }), num('work', '工费', 300, { suffix: '元' })],
    run: v => { const r = fx.rate('USD', 'CNY'), g = v.p / OZ * r, pay = v.shop * v.g + v.work; return { stats: [['折合每克', `¥${fmt.num(g)}`, `按 1 美元 = ${fmt.num(r, 4)} 元`], ['这些金子值', `¥${fmt.num(g * v.g)}`], ['店里要付', `¥${fmt.num(pay)}`, `贵 ${fmt.pct(pay / (g * v.g) - 1, 1)}`]], table: { cols: ['单位', '合多少克', '价值（元）'], rows: [['1 金衡盎司', OZ], ['1 钱', 5], ['1 两', 50], ['1 司马两（香港）', 37.429], ['1 公斤', 1000]].map(([l, k]) => [l, fmt.num(k, 3), fmt.num(k * g)]) } }; } },
];
