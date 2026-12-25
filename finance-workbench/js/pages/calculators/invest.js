// 投资回报与交易类计算器
import * as T from '../../lib/tvm.js';
import { estimateFees, feePreset, FEE_PRESETS } from '../../core/fees.js';
import { fmt } from '../../core/format.js';
import { lines, money, n0, num, numbers, sel, text } from './fields.js';

const MARKETS = Object.entries(FEE_PRESETS).map(([value, p]) => ({ value, label: p.name }));
const years = x => (Number.isFinite(x) ? `${fmt.num(x, 1)} 年` : '收不回');

/** 多久收回投入；按期内均匀到账插值 */
function payback(flows, r = 0) {
  let s = 0;
  for (let i = 0; i < flows.length; i++) {
    const x = flows[i] / (1 + r) ** i;
    if (s < 0 && s + x >= 0) return i - 1 + -s / x;
    s += x;
  }
  return NaN;
}

export const INVEST = [
  { id: 'cagr', group: '投资回报', name: '年化收益率', desc: '把一段时间的总涨幅折成每年多少。', fields: [num('a', '开始金额', 10000), num('b', '结束金额', 18000), num('y', '经过年数', 5, { min: 0.01, suffix: '年' })],
    run: v => { const c = T.cagr(v.a, v.b, v.y); return { stats: [['年化收益', fmt.pct(c, 2)], ['总收益率', fmt.spct(v.b / v.a - 1, 2)], ['赚了', money(v.b - v.a)]], table: { cols: ['若用时', '年化'], rows: [1, 2, 3, 5, 8, 10, 15, 20].map(y => [`${y} 年`, fmt.pct(T.cagr(v.a, v.b, y), 2)]) } }; } },
  { id: 'irr', group: '投资回报', name: '内部收益率 IRR', desc: '每期间隔相同的一串收支，真实收益率是多少。', fields: [text('flows', '现金流', '-10000\n2000\n2500\n3000\n4000', { hint: '第一笔是现在，付出写负数；每行一笔或用逗号分开' }), sel('per', '每期', '1', [['1', '一年'], ['4', '一季'], ['12', '一个月']]), num('re', '收回后再投资的年化', 0.03, { pct: true })],
    run: v => {
      const f = numbers(v.flows), m = +v.per, all = T.irrAll(f), r = T.irr(f);
      if (f.length < 2 || !f.some(x => x > 0) || !f.some(x => x < 0)) return { error: '至少要有一笔付出（负数）和一笔收回（正数）。' };
      const step = (1 + v.re) ** (1 / m) - 1, mi = T.mirr(f, step);
      return { stats: [['内部收益率（年化）', fmt.pct((1 + r) ** m - 1, 2), m > 1 ? `每期 ${fmt.pct(r, 3)}` : ''], ['修正后 MIRR（年化）', fmt.pct((1 + mi) ** m - 1, 2), '收回的钱按上面的年化再投资'], ['净赚', money(f.reduce((s, x) => s + x, 0))], ['回本用时', Number.isFinite(payback(f)) ? `${fmt.num(payback(f), 1)} 期` : '收不回']],
        note: all.length > 1 ? `正负多次变化，数学上有 ${all.length} 个解：${all.map(x => fmt.pct((1 + x) ** m - 1, 2)).join('、')}。请改看净现值。` : '',
        chart: { x: f.map((_, i) => i), xType: 'num', xFmt: x => `第 ${n0(x)} 期`, yFmt: x => fmt.compact(x), series: [{ name: '累计收支', values: f.map((_, i) => f.slice(0, i + 1).reduce((s, x) => s + x, 0)), area: true }] } };
    } },
  { id: 'xirr', group: '投资回报', name: '不定期投资的年化 XIRR', desc: '买入卖出日期不规律时的真实年化。', fields: [text('rows', '日期和金额', '2024-01-15 -10000\n2024-06-01 -5000\n2025-03-20 2000\n2026-12-01 17500', { rows: 6, hint: '每行一笔：日期、空格、金额；投入写负数，最后一行写现在的市值' })],
    run: v => {
      const items = lines(v.rows).map(l => { const m = l.match(/^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?[\s,，]+(.+)$/); return m ? { date: `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`, amount: Number(m[4].replace(/[,，\s]/g, '')) } : null; });
      const bad = items.findIndex(x => !x || !Number.isFinite(x.amount));
      if (bad >= 0) return { error: `第 ${bad + 1} 行看不懂，写成「2024-01-15 -10000」这样。` };
      if (!items.some(x => x.amount > 0) || !items.some(x => x.amount < 0)) return { error: '至少要有一笔投入（负数）和一笔收回（正数）。' };
      const r = T.xirr(items), put = -items.filter(x => x.amount < 0).reduce((s, x) => s + x.amount, 0), got = items.filter(x => x.amount > 0).reduce((s, x) => s + x.amount, 0);
      return { stats: [['年化收益', fmt.pct(r, 2), '和 Excel 的 XIRR 同口径'], ['总投入', money(put)], ['总收回', money(got)], ['赚了', money(got - put), fmt.spct(got / put - 1, 2)]] };
    } },
  { id: 'npv', group: '投资回报', name: '净现值 NPV', desc: '把未来的钱折回今天，判断值不值得投。', fields: [num('r', '每期折现率', 0.08, { pct: true }), text('flows', '现金流', '-50000\n15000\n15000\n15000\n15000', { hint: '第一笔是现在' })],
    run: v => {
      const f = numbers(v.flows); if (f.length < 2) return { error: '至少填两笔。' };
      const p = T.npv(v.r, f), x = Array.from({ length: 41 }, (_, i) => i * 0.01);
      return { stats: [['净现值', money(p), p > 0 ? '大于零，值得投' : '小于零，不划算'], ['每投 1 元换回', fmt.num((p - f[0]) / -f[0], 3)], ['回本', years(payback(f)).replace('年', '期')], ['折现后回本', years(payback(f, v.r)).replace('年', '期')]],
        chart: { x, xType: 'num', xFmt: k => fmt.pct(k, 0), yFmt: k => fmt.compact(k), zero: true, refs: [{ x: v.r, label: '现在' }], series: [{ name: '不同折现率下的净现值', values: x.map(k => T.npv(k, f)) }] } };
    } },
  { id: 'pe', group: '投资回报', name: '估值变化与预期回报', desc: '利润增长、市盈率变化和股息加起来，每年大约能赚多少。', fields: [num('pe', '现在市盈率', 20, { min: 0.1, suffix: '倍' }), num('exit', '卖出时市盈率', 16, { min: 0.1, suffix: '倍' }), num('g', '每年利润增长', 0.1, { pct: true, min: -0.5 }), num('dy', '股息率', 0.02, { pct: true }), num('y', '持有年数', 5, { min: 0.5, suffix: '年' })],
    run: v => {
      const re = (v.exit / v.pe) ** (1 / v.y) - 1, total = (1 + v.g) * (1 + re) - 1 + v.dy, gs = [0, 0.05, 0.1, 0.15, 0.2], ps = [0.5, 0.75, 1, 1.25].map(k => +(v.pe * k).toFixed(1));
      return { stats: [['预期年化', fmt.pct(total, 1)], ['来自利润增长', fmt.spct(v.g, 1)], ['来自估值变化', fmt.spct(re, 1), v.exit < v.pe ? '估值下降会拖累收益' : ''], ['来自股息', fmt.spct(v.dy, 1)]], table: { cols: ['卖出市盈率', ...gs.map(g => `增长 ${fmt.pct(g, 0)}`)], rows: ps.map(p => [`${p} 倍`, ...gs.map(g => fmt.pct((1 + g) * (p / v.pe) ** (1 / v.y) - 1 + v.dy, 1))]) } };
    } },
  { id: 'dividend', group: '投资回报', name: '分红收入', desc: '靠分红每月领多少，需要多少本金。', fields: [num('price', '股价', 12.5, { min: 0.01 }), num('dps', '每股年分红', 0.6), num('shares', '持股数', 5000), sel('tax', '红利税', '0', [['0', '持有超过一年 免'], ['0.1', '一个月到一年 10%'], ['0.2', '不到一个月 20%']]), num('want', '想每月领', 3000)],
    run: v => { const net = v.dps * (1 - +v.tax), need = Math.ceil(v.want * 12 / net / 100) * 100; return { stats: [['股息率', fmt.pct(v.dps / v.price, 2), `税后 ${fmt.pct(net / v.price, 2)}`], ['每年税后', money(net * v.shares), `每月 ${money(net * v.shares / 12)}`], ['每月领到目标需持有', `${n0(need)} 股`], ['需要本金', money(need * v.price)]], note: '红利税档位是 A 股个人投资者的规则。分红不保证每年都有，除息后股价会相应下调。' }; } },
  { id: 'position', group: '交易', name: '仓位计算', desc: '先定亏得起多少，再算买多少。', fields: [num('equity', '总资金', 100000, { min: 1 }), num('riskPct', '单笔最多亏', 0.01, { pct: true, max: 1 }), num('entry', '买入价', 20, { min: 1e-6 }), num('stop', '止损价', 18.5), num('target', '目标价', 24), num('lot', '最小单位', 100, { min: 0.0001, hint: 'A 股 100 股' }), num('maxPct', '单只上限', 0.3, { pct: true, max: 1 })],
    run: v => { const r = T.positionSize({ ...v, mult: 1 }); if (!Number.isFinite(r.qty) || v.entry === v.stop) return { error: '止损价不能等于买入价。' }; return { stats: [[r.side === 'short' ? '卖空数量' : '买入数量', fmt.num(r.qty, r.qty % 1 ? 4 : 0), `金额 ${money(r.notional)}，占 ${fmt.pct(r.weight, 0)}`], ['止损时亏', money(r.actualRisk), fmt.pct(r.actualRiskPct, 2)], ['到目标价赚', money(Math.abs(v.target - v.entry) * r.qty)], ['盈亏比', fmt.num(r.rr, 2), r.rr < 1.5 ? '偏低，胜率要更高才划算' : `胜率超过 ${fmt.pct(1 / (1 + r.rr), 0)} 就能赚`]], note: r.qty === 0 ? '按这个风险连一个最小单位都买不了，请放宽止损或增加资金。' : r.qty * r.perUnit < r.riskAmount * 0.6 ? '数量受「单只上限」限制，实际风险比设定的小。' : '' }; } },
  { id: 'kelly', group: '交易', name: '凯利公式', desc: '已知胜率和盈亏比，每次押多少长期增长最快。', fields: [num('p', '胜率', 0.55, { pct: true, max: 1 }), num('b', '赢时赚', 1.2, { min: 0.01, suffix: '倍' }), num('a', '输时亏', 1, { min: 0.01, suffix: '倍' })],
    run: v => { const k = T.kelly(v), top = Math.max(0.2, Math.min(0.99 / v.a, k.f * 2.6)), x = Array.from({ length: 41 }, (_, i) => (top * i) / 40), g = f => v.p * Math.log1p(v.b * f) + (1 - v.p) * Math.log1p(-v.a * f); return { stats: [['最优比例', k.f > 0 ? fmt.pct(k.f, 1) : '不该下注', k.f > 0 ? '理论值，波动很大' : '期望是亏的'], ['半凯利', k.f > 0 ? fmt.pct(k.half, 1) : '—', '实际常用，回撤小很多'], ['四分之一', k.f > 0 ? fmt.pct(k.quarter, 1) : '—'], ['每次期望', fmt.spct(k.edge, 1)]], chart: k.f > 0 ? { x, xType: 'num', xFmt: f => fmt.pct(f, 0), yFmt: y => fmt.pct(y, 1), zero: true, refs: [{ x: k.f, label: '最优' }, { x: k.half, label: '一半' }], series: [{ name: '每次的长期增长率', values: x.map(g) }] } : null, note: '胜率和盈亏比都是估计值，估高一点就会押得太重，所以通常只用一半或更少。' }; } },
  { id: 'breakeven', group: '交易', name: '保本卖出价', desc: '算上佣金和税，涨到多少才不亏。', fields: [sel('m', '市场', 'cn', MARKETS), num('entry', '买入价', 10, { min: 1e-6 }), num('qty', '数量', 1000, { min: 1e-6 })],
    run: v => { const p = feePreset(v.m), calc = q => T.breakeven({ entry: v.entry, qty: q, side: 'long', feeRate: p.rate, minFee: p.min, otherRate: p.other + p.stampBuy, taxRate: p.stampSell - p.stampBuy }), r = calc(v.qty); return { stats: [['保本价', fmt.num(r.price, 4)], ['要涨', fmt.pct(r.pct, 3)], ['来回费用', fmt.money(r.fees, p.currency)]], table: { cols: ['数量', '保本价', '要涨'], rows: [100, 500, 1000, 5000, 10000, 50000].map(q => { const x = calc(q); return [n0(q), fmt.num(x.price, 4), fmt.pct(x.pct, 3)]; }) }, note: `按「偏好设置」里的${p.name}费率：佣金 ${fmt.pct(p.rate, 3)}，最低 ${p.min}。金额小时最低佣金影响很大。` }; } },
  { id: 'average', group: '交易', name: '补仓摊低成本', desc: '再买多少，成本能降到哪里。', fields: [num('q', '已持有', 1000, { min: 0 }), num('c', '持仓成本', 20, { min: 1e-6 }), num('p', '现价', 15, { min: 1e-6 }), num('add', '再买', 1000), num('goal', '想把成本降到', 17)],
    run: v => { const cost = (v.q * v.c + v.add * v.p) / (v.q + v.add), need = v.goal > v.p && v.goal < v.c ? Math.ceil(v.q * (v.c - v.goal) / (v.goal - v.p) / 100) * 100 : NaN; return { stats: [['补仓后成本', fmt.num(cost, 3), `降低 ${fmt.pct(1 - cost / v.c, 1)}`], ['回本需要涨', fmt.pct(cost / v.p - 1, 1), `不补仓要涨 ${fmt.pct(v.c / v.p - 1, 1)}`], ['要再投入', money(v.add * v.p), `总投入变为 ${money(v.q * v.c + v.add * v.p)}`], ['降到目标成本需买', Number.isFinite(need) ? `${n0(need)} 股` : '做不到', Number.isFinite(need) ? money(need * v.p) : '目标要在现价和成本之间']], table: { cols: ['再跌', '现在的浮亏', '补仓后的浮亏'], rows: [0, 0.05, 0.1, 0.2, 0.3].map(d => { const p = v.p * (1 - d); return [d ? fmt.pct(d, 0) : '不变', money(v.q * (p - v.c)), money((v.q + v.add) * (p - cost))]; }) }, note: '补仓降低的是成本价，不是风险。继续下跌时，亏损金额会更快扩大。' }; } },
  { id: 'recover', group: '交易', name: '亏了要涨多少', desc: '跌 50% 需要涨 100% 才能回本。', fields: [num('loss', '已经亏了', 0.3, { pct: true, max: 0.99 }), num('r', '假设年化', 0.08, { pct: true, min: 0.001 })],
    run: v => { const y = l => Math.log1p(T.recoveryGain(l)) / Math.log1p(v.r); return { stats: [['需要涨', fmt.pct(T.recoveryGain(v.loss), 1)], ['按假设年化要', years(y(v.loss))]], table: { cols: ['亏损', '回本要涨', `年化 ${fmt.pct(v.r, 0)} 要多久`], rows: [0.05, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9].map(l => [fmt.pct(l, 0), fmt.pct(T.recoveryGain(l), 0), years(y(l))]) } }; } },
  { id: 'grid', group: '交易', name: '网格交易', desc: '在区间里低买高卖，每格能赚多少。', fields: [num('lo', '下限', 0.9, { min: 1e-6 }), num('hi', '上限', 1.2, { min: 1e-6 }), num('n', '格数', 10, { min: 2, max: 200, dp: 0 }), num('p', '现价', 1.05, { min: 1e-6 }), num('money', '每格金额', 2000, { min: 1 }), num('fee', '单边费率', 0.0001, { pct: true, dp: 3 }), sel('mode', '间距', 'geo', [['geo', '等比'], ['arith', '等差']])],
    run: v => {
      if (v.hi <= v.lo) return { error: '上限要高于下限。' };
      const n = Math.round(v.n), lv = Array.from({ length: n + 1 }, (_, i) => (v.mode === 'geo' ? v.lo * (v.hi / v.lo) ** (i / n) : v.lo + (v.hi - v.lo) * i / n));
      const gain = i => (lv[i + 1] / lv[i] - 1) - v.fee * (1 + lv[i + 1] / lv[i]), all = lv.slice(0, -1).map((_, i) => gain(i)), below = lv.filter(x => x < v.p).length;
      const sell = lv.slice(0, -1).filter(x => x >= v.p).length;
      return { stats: [['每格净赚', Math.abs(all[0] - all[n - 1]) < 1e-9 ? fmt.pct(all[0], 2) : `${fmt.pct(Math.min(...all), 2)} 到 ${fmt.pct(Math.max(...all), 2)}`, `约 ${money(v.money * all[Math.floor(n / 2)])}`], ['跌到下限需要', money(v.money * below), `${below} 格买单`], ['现在要先买', money(v.money * sell), `对应上方 ${sell} 格卖单`], ['跌破下限 10% 时浮亏', money(lv.slice(0, -1).reduce((s, x) => s + v.money * (Math.min(x, v.p) === x ? v.lo * 0.9 / x - 1 : v.lo * 0.9 / v.p - 1), 0))]], table: { cols: ['格', '买入价', '卖出价', '净赚'], rows: all.map((g, i) => [i + 1, fmt.num(lv[i], 4), fmt.num(lv[i + 1], 4), fmt.pct(g, 2)]) }, note: '网格在来回震荡时赚钱；单边上涨会过早卖光，单边下跌会全部套住。' };
    } },
  { id: 'fees', group: '交易', name: '交易费用', desc: '一笔买卖实际要付多少费用。', fields: [sel('m', '市场', 'cn', MARKETS), sel('etf', '品种', 'stock', [['stock', '股票'], ['etf', 'ETF']]), num('price', '价格', 25, { min: 1e-6 }), num('qty', '数量', 1000, { min: 1e-6 })],
    run: v => { const p = feePreset(v.m), inst = { type: v.etf, currency: p.currency }, f = s => estimateFees(inst, s, v.qty, v.price, p), b = f('buy'), s = f('sell'), g = v.qty * v.price, all = b.fee + b.tax + s.fee + s.tax; return { stats: [['买入费用', fmt.money(b.fee + b.tax, p.currency)], ['卖出费用', fmt.money(s.fee + s.tax, p.currency), s.tax ? `含税 ${fmt.money(s.tax, p.currency)}` : ''], ['来回合计', fmt.money(all, p.currency), `占成交额 ${fmt.pct(all / g, 3)}`]], table: { cols: ['成交额', '来回费用', '占比'], rows: [5000, 10000, 20000, 50000, 100000, 500000].map(x => { const q = x / v.price, bb = estimateFees(inst, 'buy', q, v.price, p), ss = estimateFees(inst, 'sell', q, v.price, p), t = bb.fee + bb.tax + ss.fee + ss.tax; return [fmt.cmoney(x, p.currency), fmt.money(t, p.currency), fmt.pct(t / x, 3)]; }) }, note: '费率可在「偏好设置」里按自己的券商修改。' }; } },
];

