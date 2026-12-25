// 虚构公司的财务报表：逐季递推，资产负债表恒等、现金流与现金余额勾稽，估值随模拟股价变化。
import { sim, DAY } from './sim.js';

// 行业画像：毛利率、销售管理费率、研发费率、资本开支/收入、折旧/收入、营收年增速、有息负债/年收入、分红率、应收天数、存货天数、应付天数
const PROFILE = {
  半导体: [0.46, 0.09, 0.14, 0.14, 0.07, 0.2, 0.25, 0.18, 62, 135, 70],
  软件与云: [0.68, 0.27, 0.2, 0.05, 0.04, 0.17, 0.1, 0.15, 75, 12, 45],
  互联网: [0.48, 0.17, 0.1, 0.07, 0.05, 0.11, 0.3, 0.2, 28, 14, 70],
  新能源: [0.21, 0.06, 0.05, 0.11, 0.05, 0.16, 0.35, 0.2, 68, 82, 105],
  汽车: [0.19, 0.08, 0.05, 0.07, 0.045, 0.15, 0.25, 0.18, 32, 48, 95],
  医药: [0.71, 0.32, 0.16, 0.07, 0.04, 0.11, 0.15, 0.3, 66, 120, 48],
  食品饮料: [0.58, 0.22, 0.015, 0.04, 0.03, 0.07, 0.06, 0.55, 12, 95, 42],
  零售消费: [0.27, 0.2, 0.01, 0.03, 0.025, 0.06, 0.2, 0.35, 9, 42, 52],
  银行: [0.72, 0.33, 0.01, 0.01, 0.01, 0.045, 0, 0.31, 0, 0, 0],
  非银金融: [0.38, 0.16, 0.01, 0.01, 0.01, 0.07, 0, 0.32, 0, 0, 0],
  高端制造: [0.31, 0.12, 0.06, 0.06, 0.035, 0.1, 0.22, 0.28, 92, 105, 78],
  有色矿业: [0.24, 0.05, 0.01, 0.1, 0.055, 0.12, 0.4, 0.3, 14, 52, 38],
  化工: [0.25, 0.06, 0.035, 0.12, 0.07, 0.09, 0.42, 0.32, 34, 58, 52],
  地产建材: [0.2, 0.08, 0.01, 0.03, 0.025, -0.05, 0.6, 0.2, 24, 260, 120],
  传媒游戏: [0.62, 0.28, 0.14, 0.04, 0.03, 0.09, 0.08, 0.35, 48, 20, 52],
  交通物流: [0.17, 0.05, 0.015, 0.08, 0.055, 0.09, 0.32, 0.3, 40, 8, 44],
  公用事业: [0.45, 0.06, 0.005, 0.26, 0.15, 0.06, 2.1, 0.5, 42, 8, 60],
  通信: [0.42, 0.2, 0.04, 0.17, 0.14, 0.06, 0.3, 0.6, 24, 8, 72],
  农业: [0.18, 0.07, 0.02, 0.07, 0.04, 0.07, 0.35, 0.25, 9, 98, 36],
};
const FINANCIAL = new Set(['银行', '非银金融']);
const FIRST = 2018 * 4; // 第一季：2018Q1
const ANCHOR_Q = 2026 * 4 + 2; // 锚定季：2026Q3
const LAST = 2031 * 4 + 3;

const seed = s => {
  let h = 5381;
  for (const ch of s) h = Math.imul(h, 33) ^ ch.charCodeAt(0);
  return h >>> 0;
};
const rngOf = a => () => {
  a = (a + 0x6d2b79f5) | 0;
  let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const gauss = r => Math.sqrt(-2 * Math.log(Math.max(r(), 1e-12))) * Math.cos(2 * Math.PI * r());

const quarterEnd = q => Date.UTC(Math.floor(q / 4), (q % 4) * 3 + 3, 0);
export const quarterName = q => `${Math.floor(q / 4)}Q${(q % 4) + 1}`;

const FLOW = ['revenue', 'cogs', 'grossProfit', 'sga', 'rnd', 'da', 'ebitda', 'ebit', 'interest', 'pretax', 'tax', 'netIncome', 'cfo', 'capex', 'fcf', 'dividendsPaid', 'buyback'];

const cache = new Map();
function build(symbol) {
  if (cache.has(symbol)) return cache.get(symbol);
  const inst = sim.instruments.find(i => i.symbol === symbol);
  if (!inst || inst.type !== 'stock') return null;
  const r = rngOf(seed(`fin:${symbol}`));
  const [gm0, sga0, rnd0, capex0, da0, g0, debt0, pay0, dso, dio, dpo] = PROFILE[inst.sector];
  const fin = FINANCIAL.has(inst.sector);
  const shares = inst.sim.cap / inst.sim.px; // 亿股
  const taxRate = 0.17 + 0.07 * r();
  const quality = (r() - 0.5) * 2; // 公司个体差异
  const gm = gm0 * (1 + 0.12 * quality);
  const payout = Math.max(0, pay0 * (0.8 + 0.4 * r()));
  const growth = g0 + (inst.sim.mu - 0.08) * 0.45 + 0.03 * quality;

  // 先生成相对规模的收入路径，再按"锚定季 TTM 净利 = 市值 / 目标市盈率"定标
  const n = LAST - FIRST + 1;
  const rev = new Float64Array(n), mg = new Float64Array(n);
  const season = [0.94, 1.0, 0.99, 1.07].map(x => x + 0.03 * gauss(r));
  let level = 1, cyc = 0;
  for (let i = 0; i < n; i++) {
    const fade = Math.max(0.35, 1 - i / 70);
    level *= Math.exp((growth * fade) / 4 + 0.018 * gauss(r));
    cyc = 0.86 * cyc + 0.012 * gauss(r);
    rev[i] = level * season[(FIRST + i) % 4];
    mg[i] = Math.max(gm * 0.45, gm * (1 + cyc * 1.6) + 0.0004 * i * Math.sign(quality));
  }
  const opex = i => sga0 * (1 + 0.05 * Math.sin(i / 3)) + rnd0;
  const a = ANCHOR_Q - FIRST;
  const debtRate = 0.034 / 4;
  const annual0 = rev.slice(a - 3, a + 1).reduce((x, y) => x + y, 0);
  const unitNI = q => (rev[q] * (mg[q] - opex(q)) - (fin ? 0 : (debt0 * annual0 * debtRate))) * (1 - taxRate);
  let ttm = 0;
  for (let i = a - 3; i <= a; i++) ttm += unitNI(i);
  const target = inst.sim.cap / inst.sim.pe; // 亿
  // 单位盈利过低（周期底部）时给一个下限，避免收入被放大到离谱
  const k = target / Math.max(ttm, annual0 * 0.025);
  const lift = ttm >= annual0 * 0.025 ? 0 : (target / k - ttm) / (annual0 * (1 - taxRate));

  const R0 = rev[0] * k * 4;
  const debtStart = debt0 * annual0 * k;
  const s = {
    ar: (rev[0] * k * dso) / 90, inv: (rev[0] * k * (1 - mg[0]) * dio) / 90, ap: (rev[0] * k * (1 - mg[0]) * dpo) / 90,
    oca: R0 * 0.05, ocl: R0 * 0.09, ppe: (R0 * da0) / 0.11 + R0 * 0.03, goodwill: R0 * 0.06 * r(), onca: R0 * 0.08,
    debt: debtStart * 0.7, oncl: R0 * 0.02, cash: R0 * (0.16 + 0.12 * r()),
  };
  const finLev = inst.sector === '银行' ? 12.5 : 6;
  if (fin) {
    // 金融业用"生息资产 / 负债"代替营运资本，仅保留可比的大项
    const eq = (target / (0.095 + 0.03 * r())) * 0.62;
    s.onca = eq * finLev * 0.86;
    s.oncl = eq * (finLev - 1);
    s.cash = eq * finLev * 0.1;
    s.debt = 0;
  }
  s.equity = s.cash + s.ar + s.inv + s.oca + s.ppe + s.goodwill + s.onca - s.ap - s.ocl - s.debt - s.oncl;
  if (!fin && s.equity < R0 * 0.25) {
    s.cash += R0 * 0.25 - s.equity;
    s.equity = R0 * 0.25;
  }
  let retained = s.equity * 0.45;
  const beginDebt = s.debt;

  const quarters = [];
  let lastYearNI = 0, yearNI = 0;
  for (let i = 0; i < n; i++) {
    const q = FIRST + i;
    const revenue = rev[i] * k;
    const cogs = revenue * (1 - mg[i] - lift);
    const grossProfit = revenue - cogs;
    const sga = revenue * opex(i) * (sga0 / (sga0 + rnd0));
    const rnd = revenue * opex(i) * (rnd0 / (sga0 + rnd0));
    const da = revenue * da0;
    const ebit = grossProfit - sga - rnd;
    const interest = s.debt * debtRate;
    const pretax = ebit - interest;
    const tax = Math.max(0, pretax * taxRate);
    const netIncome = pretax - tax;
    yearNI += netIncome;

    const ar = (revenue * dso) / 90, inv = (cogs * dio) / 90, ap = (cogs * dpo) / 90;
    const oca = fin ? s.oca : revenue * 0.2, ocl = fin ? s.ocl : revenue * 0.36;
    const dNwc = ar - s.ar + (inv - s.inv) + (oca - s.oca) - (ap - s.ap) - (ocl - s.ocl);
    const cfo = netIncome + da - dNwc;
    const capex = revenue * capex0 * (0.85 + 0.3 * r());
    const dividendsPaid = q % 4 === 2 ? Math.max(0, lastYearNI * payout) : 0; // 三季度派发上年分红
    let dDebt = 0;
    // 金融业扩表：负债与生息资产同步增长
    if (fin) {
      const g = growth / 4 + 0.004;
      s.onca += s.oncl * g;
      s.oncl *= 1 + g;
    } else {
      const goal = beginDebt + (debt0 * annual0 * k - beginDebt) * Math.min(1, i / a);
      dDebt = (goal - s.debt) * 0.35;
      const after = s.cash + cfo - capex - dividendsPaid + dDebt;
      const floor = revenue * 0.35;
      if (after < floor) dDebt += floor - after;
    }
    let buyback = 0;
    let cash = s.cash + cfo - capex - dividendsPaid + dDebt;
    if (!fin && cash > revenue * 4.2) {
      buyback = (cash - revenue * 4.2) * 0.5;
      cash -= buyback;
    }
    s.ppe += capex - da;
    s.debt += dDebt;
    s.equity += netIncome - dividendsPaid - buyback;
    retained += netIncome - dividendsPaid;
    Object.assign(s, { ar, inv, ap, oca, ocl, cash });

    const currentAssets = cash + ar + inv + oca;
    const totalAssets = currentAssets + s.ppe + s.goodwill + s.onca;
    const shortDebt = s.debt * 0.38, longDebt = s.debt - shortDebt;
    const currentLiabilities = ap + shortDebt + ocl;
    const totalLiabilities = currentLiabilities + longDebt + s.oncl;
    quarters.push({
      q, period: quarterName(q), end: quarterEnd(q),
      revenue, cogs, grossProfit, sga, rnd, da, ebitda: ebit + da, ebit, interest, pretax, tax, netIncome,
      cash, receivables: ar, inventory: inv, otherCurrentAssets: oca, currentAssets, ppe: s.ppe, goodwill: s.goodwill, otherNonCurrentAssets: s.onca, totalAssets,
      payables: ap, shortDebt, otherCurrentLiabilities: ocl, currentLiabilities, longDebt, otherNonCurrentLiabilities: s.oncl, totalLiabilities,
      equity: s.equity, retainedEarnings: retained,
      cfo, capex, fcf: cfo - capex, dividendsPaid, buyback, shares, eps: netIncome / shares,
    });
    if (q % 4 === 3) {
      lastYearNI = yearNI;
      yearNI = 0;
    }
  }
  const out = { inst, shares, quarters, fin, payout };
  cache.set(symbol, out);
  return out;
}

function sum(quarters, period) {
  const last = quarters[quarters.length - 1];
  const out = { ...last, period };
  for (const f of FLOW) out[f] = quarters.reduce((a, x) => a + x[f], 0);
  out.eps = out.netIncome / out.shares;
  return out;
}

/** 已披露的最近一季：季末后 45 天 */
const reported = (d, now) => d.quarters.filter(x => x.end + 45 * DAY <= now);

const withPrice = (row, symbol) => {
  const i = Math.round(row.end / DAY) - sim.dayStart(0) / DAY;
  const price = i >= 0 ? sim.dailyBars(symbol, row.end + DAY - 9 * 3600000, 1)[0].c : NaN;
  return { ...row, price, marketCap: price * row.shares };
};

/** 金额单位：亿（本币）；每股数据单位：元 */
export function statements(symbol, now) {
  const d = build(symbol);
  if (!d) return null;
  const rows = reported(d, now);
  const byYear = new Map();
  for (const x of rows) {
    const y = Math.floor(x.q / 4);
    if (!byYear.has(y)) byYear.set(y, []);
    byYear.get(y).push(x);
  }
  const annual = [...byYear].filter(([, v]) => v.length === 4).map(([y, v]) => withPrice(sum(v, String(y)), symbol)).slice(-6);
  return {
    currency: d.inst.currency, unit: '亿', financial: d.fin,
    annual,
    quarterly: rows.slice(-12).map(x => withPrice(x, symbol)),
    ttm: withPrice(sum(rows.slice(-4), 'TTM'), symbol),
    prevTtm: withPrice(sum(rows.slice(-8, -4), '上年同期 TTM'), symbol),
  };
}

export function fundamentals(symbol, price, now) {
  const st = statements(symbol, now);
  if (!st) return null;
  const { ttm: t, prevTtm: p } = st;
  const d = build(symbol);
  const marketCap = price * d.shares;
  const netDebt = t.shortDebt + t.longDebt - t.cash;
  const per = x => x / d.shares;
  const three = st.annual.length >= 4 ? st.annual[st.annual.length - 4] : null;
  const lastFy = st.annual[st.annual.length - 1];
  return {
    currency: st.currency, asOf: t.period, reportEnd: t.end, financial: st.financial,
    price, shares: d.shares, marketCap,
    eps: per(t.netIncome), bps: per(t.equity), sps: per(t.revenue), dps: per(t.dividendsPaid),
    pe: t.netIncome > 0 ? marketCap / t.netIncome : NaN,
    pb: marketCap / t.equity, ps: marketCap / t.revenue, pcf: t.cfo > 0 ? marketCap / t.cfo : NaN,
    ev: marketCap + netDebt, evEbitda: st.financial ? NaN : (marketCap + netDebt) / t.ebitda, evSales: (marketCap + netDebt) / t.revenue,
    dividendYield: t.dividendsPaid / marketCap, fcfYield: t.fcf / marketCap, payout: t.dividendsPaid / Math.max(1e-9, lastFy?.netIncome ?? t.netIncome),
    roe: t.netIncome / ((t.equity + p.equity) / 2), roa: t.netIncome / ((t.totalAssets + p.totalAssets) / 2),
    roic: st.financial ? NaN : (t.ebit * (1 - t.tax / Math.max(1e-9, t.pretax))) / (t.equity + t.shortDebt + t.longDebt),
    grossMargin: t.grossProfit / t.revenue, opMargin: t.ebit / t.revenue, netMargin: t.netIncome / t.revenue,
    debtRatio: t.totalLiabilities / t.totalAssets, currentRatio: st.financial ? NaN : t.currentAssets / t.currentLiabilities,
    netDebt, interestCover: t.interest > 0 ? t.ebit / t.interest : NaN,
    revGrowth: t.revenue / p.revenue - 1, profitGrowth: p.netIncome > 0 ? t.netIncome / p.netIncome - 1 : NaN,
    revCagr3: three ? (lastFy.revenue / three.revenue) ** (1 / 3) - 1 : NaN,
    peg: p.netIncome > 0 && t.netIncome > p.netIncome ? marketCap / t.netIncome / ((t.netIncome / p.netIncome - 1) * 100) : NaN,
    revenue: t.revenue, netIncome: t.netIncome, beta: d.inst.sim.beta,
  };
}
