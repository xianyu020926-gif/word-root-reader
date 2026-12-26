// 估值页面的纯逻辑：公司底数、默认假设、情景、隐含增速、各方法汇总。金额单位亿，每股单位元。
import { capm, dcf, ddmTwoStage, football, multiples, residualIncome, wacc } from './valuation.js';
import { brent } from './tvm.js';

const ok = (...x) => x.every(Number.isFinite);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const avg = (...x) => { const v = x.filter(Number.isFinite); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : NaN; };
const r4 = x => +x.toFixed(4);

/** 模拟公司：从财报和行情取底数 */
export function factsFrom({ inst, f, st, closes }) {
  const t = st.ttm, a = st.annual, last = a.at(-1), old = a[Math.max(0, a.length - 4)], work = s => s.receivables + s.inventory - s.payables, d = last.revenue - old.revenue, year = closes.slice(-365);
  return { symbol: inst.symbol, name: inst.name, currency: inst.currency, financial: !!st.financial, price: f.price, shares: t.shares, revenue: t.revenue, ebit: t.ebit, tax: clamp(t.tax / t.pretax || 0.25, 0, 0.4), da: t.da / t.revenue, capex: t.capex / t.revenue, nwc: d > 0 ? clamp((work(last) - work(old)) / d, 0, 0.4) : 0.05,
    netIncome: t.netIncome, equity: t.equity, debt: t.shortDebt + t.longDebt, cash: t.cash, dps: f.dps, beta: f.beta, growth: f.revCagr3, growth1: f.revGrowth, fcf: t.fcf, high52: Math.max(...year), low52: Math.min(...year) };
}
/** 手填或 AI 查到的数字转成同样的结构；比率字段可缺，按常见值补 */
export function factsFromForm(x) {
  const rev = x.revenue, part = (v, d) => (ok(v, rev) && rev > 0 ? Math.abs(v) / rev : d);
  return { symbol: '', name: x.name?.trim() || '自定义公司', currency: x.currency || 'CNY', financial: !!x.financial, price: x.price, shares: x.shares, revenue: rev, ebit: ok(x.ebit) ? x.ebit : NaN, tax: ok(x.tax) ? x.tax : 0.25, da: part(x.da, 0.04), capex: part(x.capex, 0.05), nwc: ok(x.nwc) ? x.nwc : 0.1, netIncome: x.netIncome, equity: x.equity, debt: ok(x.debt) ? x.debt : 0, cash: ok(x.cash) ? x.cash : 0, dps: ok(x.dps) ? x.dps : 0, beta: ok(x.beta) ? x.beta : 1, growth: x.growth, growth1: x.growth, high52: x.high52, low52: x.low52, manual: true };
}
export const REQUIRED = [['price', '股价'], ['shares', '总股本'], ['revenue', '收入'], ['netIncome', '净利润'], ['equity', '净资产']];
export const missing = x => REQUIRED.filter(([k]) => !ok(x[k])).map(r => r[1]);

export const perShare = f => ({ eps: f.netIncome / f.shares, bps: f.equity / f.shares, roe: f.netIncome / f.equity, payout: f.netIncome > 0 ? clamp((f.dps * f.shares) / f.netIncome, 0, 1) : 0, netDebt: f.debt - f.cash });
/** 各币种的起始参数，rf 由页面传入当时的十年期国债收益率 */
export const ERP = { CNY: 0.06, HKD: 0.06, USD: 0.05, JPY: 0.055 };
const LONG = { JPY: 0.01, CNY: 0.025, HKD: 0.025, USD: 0.025 };

export function defaults(f, { rf = 0.025 } = {}) {
  const s = perShare(f), g1 = r4(clamp(avg(f.growth, f.growth1) || 0.05, -0.05, 0.25)), margin = r4(ok(f.ebit) ? f.ebit / f.revenue : (f.netIncome / 0.75 / f.revenue)), erp = ERP[f.currency] ?? 0.055, beta = ok(f.beta) ? f.beta : 1, ke = capm({ rf, beta, erp }), da = r4(f.da), capex = r4(f.capex), roe = r4(clamp(s.roe, -0.2, 0.5));
  return { g1, n1: 5, n2: 5, gT: LONG[f.currency] ?? 0.02, margin, tax: r4(f.tax), da, capex, capexT: r4(Math.min(capex, da * 1.2) || capex), nwc: r4(f.nwc), rf, erp, beta, kd: r4(rf + 0.015), wacc: NaN, method: 'gordon', multiple: 12, mid: true,
    roe, roeEnd: r4(avg(roe, ke)), riYears: 10, persist: 0.6, dg: r4(clamp(s.roe * (1 - s.payout), 0, 0.12)), dYears: 8, payout: r4(s.payout), mos: 0.25, mult: {}, use: f.financial ? ['pe', 'pb', 'ri', 'ddm'] : ['dcf', 'pe', 'evEbitda'] };
}
export function assume(f, over, env) {
  const a = { ...defaults(f, env), ...over }, ke = capm({ rf: a.rf, beta: a.beta, erp: a.erp }), calc = wacc({ equity: f.price * f.shares, debt: f.debt, ke, kd: a.kd, tax: a.tax });
  const k = ok(a.wacc) ? a.wacc : calc;
  const scene = (x, d) => ({ g1: r4(a.g1 * d.g + d.gAdd), margin: r4(a.margin * d.m), wacc: r4(k + d.k), p: 0.25, ...x });
  const bad = scene(over.bad, { g: a.g1 > 0 ? 0.5 : 1.5, gAdd: 0, m: 0.85, k: 0.01 }), good = scene(over.good, { g: a.g1 > 0 ? 1.3 : 0.5, gAdd: a.g1 < 0.02 ? 0.02 : 0, m: 1.1, k: -0.005 });
  return { ...a, ke, calc, k, bad, good };
}
export function runDcf(f, a, d = {}) {
  const g = d.g1 ?? a.g1, m = { ebit: d.margin ?? a.margin, tax: a.tax, da: a.da, capex: a.capex, nwc: a.nwc };
  return dcf({ revenue0: f.revenue, margins: m, stages: [{ years: a.n1, growth: g }, ...(a.n2 > 0 ? [{ years: a.n2, growth: g, to: d.gT ?? a.gT, margins: { capex: a.capexT } }] : [])], wacc: d.wacc ?? a.k, terminal: a.method === 'multiple' ? { method: 'multiple', multiple: a.multiple } : { method: 'gordon', g: d.gT ?? a.gT }, netDebt: f.debt - f.cash, shares: f.shares, midYear: a.mid });
}
/** 三种情景和概率加权值，基准概率是剩余部分 */
export function scenes(f, a) {
  const v = [a.bad, {}, a.good].map(d => runDcf(f, a, d).perShare), p = [a.bad.p, Math.max(0, 1 - a.bad.p - a.good.p), a.good.p];
  return { bad: v[0], base: v[1], good: v[2], p, expected: v.reduce((s, x, i) => s + x * p[i], 0) / p.reduce((s, x) => s + x, 0) };
}
const solve = (fn, lo, hi) => { let a = lo, fa = fn(a); for (let i = 1; i <= 60; i++) { const b = lo + ((hi - lo) * i) / 60, fb = fn(b); if (ok(fa, fb) && fa * fb <= 0) return brent(fn, a, b, 1e-10); a = b; fa = fb; } return NaN; };
/** 现价隐含的前期增速 / 营业利润率 / 折现率（按基准假设买入的长期年化回报） */
export const implied = (f, a, over = {}) => ({
  growth: solve(x => runDcf(f, a, { ...over, g1: x }).perShare - f.price, -0.5, 1.5),
  margin: solve(x => runDcf(f, a, { ...over, margin: x }).perShare - f.price, 0.001, 0.95),
  yield: solve(x => runDcf(f, a, { ...over, wacc: x }).perShare - f.price, Math.max(a.gT, 0) + 0.002, 0.6),
});

const row = f => ({ revenue: f.revenue, netIncome: f.netIncome, equity: f.equity, ebitda: f.ebit + f.da * f.revenue, fcf: f.fcf, shares: f.shares, price: f.price, marketCap: f.price * f.shares, shortDebt: f.debt, longDebt: 0, cash: f.cash });
export function relative(f, peers, own = {}) {
  const c = row(f), bank = new Set(['pe', 'pb']);
  return multiples({ company: c, peers, netDebt: f.debt - f.cash, shares: f.shares }).filter(m => !f.financial || bank.has(m.key)).map(m => {
    const mine = own[m.key];
    if (!mine) return m;
    const base = { pe: c.netIncome, pb: c.equity, ps: c.revenue, pfcf: c.fcf, evEbitda: c.ebitda, evSales: c.revenue }[m.key], less = m.key.startsWith('ev') ? f.debt - f.cash : 0, v = x => (base > 0 ? (x * base - less) / f.shares : NaN);
    return { ...m, own2: true, low: mine[0], median: mine[1], high: mine[2], lowValue: v(Math.min(...mine)), midValue: v(mine[1]), highValue: v(Math.max(...mine)) };
  });
}
export const residual = (f, a, r = a.ke) => { const n = a.riYears, s = perShare(f); return residualIncome({ bps: s.bps, roe: Array.from({ length: n }, (_, i) => a.roe + ((a.roeEnd - a.roe) * i) / Math.max(1, n - 1)), r, payout: a.payout, persistence: a.persist }); };
export const dividend = (f, a, r = a.ke) => ddmTwoStage({ d0: f.dps, g1: a.dg, years: a.dYears, g2: a.gT, r });

/** 汇总所有方法；on 表示计入中点平均 */
export function summary(f, a, peers) {
  const s = f.financial ? null : scenes(f, a), list = [];
  const add = (id, label, lo, mid, hi, note) => { if (ok(lo, mid, hi) && hi > 0) list.push({ id, label, lo: Math.max(0, lo), mid: Math.max(0, mid), hi, note, on: a.use.includes(id) }); };
  if (s) add('dcf', '现金流折现', s.bad, s.base, s.good, '悲观、基准、乐观三种情景');
  for (const m of relative(f, peers, a.mult)) add(m.key, `${m.label}法`, m.lowValue, m.midValue, m.highValue, m.own2 ? '自己填的倍数' : `同行 ${m.count} 家的 25%–75% 分位`);
  add('ri', '剩余收益', residual(f, a, a.ke + 0.01).value, residual(f, a).value, residual(f, a, a.ke - 0.01).value, '股权成本上下各 1 个百分点');
  if (f.dps > 0) add('ddm', '股利折现', dividend(f, a, a.ke + 0.01).value, dividend(f, a).value, dividend(f, a, a.ke - 0.01).value, '股权成本上下各 1 个百分点');
  const used = list.filter(x => x.on), fb = football(used, { price: f.price });
  return { list, center: fb.center, overlap: fb.overlap, upside: fb.upside, buy: fb.center * (1 - a.mos), min: Math.min(...list.map(x => x.lo), f.price), max: Math.max(...list.map(x => x.hi), f.price) };
}
