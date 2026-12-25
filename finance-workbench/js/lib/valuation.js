// 估值与财务报表分析（纯函数）。利率、比率一律小数，金额单位前后一致即可。
// 报表字段见 ratios；capex、dividendsPaid、buyback、interest 都记正数（取绝对值，兼容记负数的来源）。

import { brent } from './tvm.js';

const ok = (...xs) => xs.every(Number.isFinite);
const div = (a, b) => (ok(a, b) && b !== 0 ? a / b : NaN);

// ---------- 资本成本 ----------

/** 股权成本 = 无风险利率 + β × 风险溢价 + extra。erp 是市场风险溢价，也可改传市场收益率 rm */
export function capm(input) {
  const { rf, beta, erp, rm, extra = 0 } = input ?? {};
  const premium = erp ?? rm - rf;
  return ok(rf, beta, premium, extra) ? rf + beta * premium + extra : NaN;
}

/** 加权平均资本成本。equity、debt、preferred 用市值；kd 是税前债务成本 */
export function wacc(input) {
  const { equity, debt = 0, preferred = 0, ke, kd = 0, kp = 0, tax = 0 } = input ?? {};
  const total = equity + debt + preferred;
  return ok(total, ke, kd, kp, tax) && total > 0 ? (equity * ke + debt * kd * (1 - tax) + preferred * kp) / total : NaN;
}

// ---------- 现金流折现 ----------

/**
 * 多阶段 DCF。
 * 自由现金流两种给法：fcf0（最近一年，按 growth 增长），或 revenue0 + margins。
 *   margins：{ebit, tax, da, capex, nwc}，前四项占收入比例（tax 是所得税率），nwc 是营运资本占收入“增量”的比例；
 *   或只给 {fcf}（自由现金流占收入比例）。阶段内可用 margins 覆盖。
 * stages：[{years, growth, to?, margins?}]，给 to 时增速在该阶段内从 growth 线性过渡到 to。
 * terminal：{method:'gordon', g} 永续增长；{method:'multiple', multiple} 退出倍数（收入口径乘 EBITDA，fcf0 口径乘 FCF）。
 * midYear 为年中折现；此时永续增长的终值也按年中折现，倍数法的终值仍按年末。
 */
export function dcf(input) {
  const { fcf0, revenue0, margins, stages, wacc: k, terminal = {}, netDebt = 0, shares, midYear = false } = input ?? {};
  const { method = 'gordon', g = 0.02, multiple } = terminal ?? {};
  const byRevenue = ok(revenue0);
  const bad = { ev: NaN, equity: NaN, perShare: NaN, rows: [], tvShare: NaN, tv: NaN, pvTv: NaN, pvFcf: NaN, fcfNext: NaN, impliedG: NaN, impliedMultiple: NaN };
  if (!Array.isArray(stages) || !ok(k) || k <= -1 || !(byRevenue || ok(fcf0))) return bad;

  const project = (prev, growth, m) => {
    if (!byRevenue) return { revenue: NaN, ebit: NaN, nopat: NaN, da: NaN, capex: NaN, dNwc: NaN, fcf: prev.fcf * (1 + growth) };
    const revenue = prev.revenue * (1 + growth);
    if (ok(m.fcf)) return { revenue, ebit: NaN, nopat: NaN, da: NaN, capex: NaN, dNwc: NaN, fcf: revenue * m.fcf };
    const { ebit: em, tax = 0.25, da = 0, capex = 0, nwc = 0 } = m;
    const ebit = revenue * em, nopat = ebit * (1 - tax), dNwc = (revenue - prev.revenue) * nwc;
    return { revenue, ebit, nopat, da: revenue * da, capex: revenue * capex, dNwc, fcf: nopat + revenue * (da - capex) - dNwc };
  };

  const rows = [];
  let prev = { revenue: revenue0, fcf: fcf0 }, m = { ...margins };
  stages.forEach((s, stage) => {
    const n = clampYears(s?.years);
    m = { ...margins, ...s?.margins };
    for (let i = 0; i < n; i++) {
      const growth = ok(s.to) && n > 1 ? s.growth + (s.to - s.growth) * i / (n - 1) : s.growth;
      const year = rows.length + 1, t = midYear ? year - 0.5 : year;
      const flow = project(prev, growth, m), df = (1 + k) ** -t;
      rows.push({ year, stage, growth, ...flow, t, df, pv: flow.fcf * df });
      prev = flow;
    }
  });
  if (!rows.length || !ok(...rows.map(r => r.fcf))) return bad;

  const last = rows[rows.length - 1], end = rows.length;
  const base = byRevenue && ok(last.ebit) ? last.ebit + last.da : last.fcf;
  // 永续期第一年按增速 g 重新推算，营运资本投入会随增速回落，不能直接用末年 FCF × (1+g)
  const fcfNext = project(last, g, m).fcf;
  const gordon = method === 'gordon';
  const tv = gordon ? (k > g ? fcfNext / (k - g) : NaN) : multiple * base;
  const pvTv = tv * (1 + k) ** -(gordon && midYear ? end - 0.5 : end);
  const pvFcf = rows.reduce((s, r) => s + r.pv, 0);
  const ev = pvFcf + pvTv, equity = ev - netDebt;
  // 由倍数法终值反推永续增长率：TV = FCF(1+g)/(k−g)
  const flat = tv * (midYear ? (1 + k) ** -0.5 : 1);
  return {
    ev: ok(ev) ? ev : NaN,
    equity: ok(equity) ? equity : NaN,
    perShare: div(equity, shares),
    rows,
    tvShare: div(pvTv, ev),
    tv, pvTv, pvFcf, fcfNext,
    impliedG: gordon ? g : div(flat * k - last.fcf, flat + last.fcf),
    impliedMultiple: gordon ? div(tv, base) : multiple,
  };
}

/**
 * 反向 DCF：其余参数同 dcf，求让估值等于目标的隐含增速。
 * 目标用 price（每股，需 shares）、equity（股权价值）或 ev 之一；stage 指定改动第几阶段的 growth，默认第一阶段。
 * 无解返回 NaN。
 */
export function reverseDcf(input) {
  const { price, equity, ev, stage = 0, ...inputs } = input ?? {};
  const target = ok(ev) ? ev : (ok(equity) ? equity : price * inputs.shares) + (inputs.netDebt ?? 0);
  if (!ok(target) || !Array.isArray(inputs.stages) || !inputs.stages[stage]) return NaN;
  const gap = growth => dcf({ ...inputs, stages: inputs.stages.map((s, i) => (i === stage ? { ...s, growth } : s)) }).ev - target;
  return brent(gap, -0.95, 5, 1e-12);
}

// ---------- 股利与剩余收益 ----------

/** 戈登永续增长：D1 / (r − g)。给 d1，或给刚派发的 d0 */
export function ddmGordon(input) {
  const { d0, d1, r, g } = input ?? {};
  const next = d1 ?? d0 * (1 + g);
  return ok(next, r, g) && r > g ? next / (r - g) : NaN;
}

/** 两阶段股利折现：前 years 年按 g1 增长，之后按 g2 永续 */
export function ddmTwoStage(input) {
  const { d0, g1, years, g2, r } = input ?? {};
  const n = Math.round(years);
  if (!ok(d0, g1, years, g2, r) || n < 0 || n > 500 || r <= g2 || r <= -1) return { value: NaN, pvStage1: NaN, pvTerminal: NaN, tv: NaN, rows: [] };
  const rows = Array.from({ length: n }, (_, i) => {
    const dividend = d0 * (1 + g1) ** (i + 1), df = (1 + r) ** -(i + 1);
    return { year: i + 1, dividend, df, pv: dividend * df };
  });
  const tv = d0 * (1 + g1) ** n * (1 + g2) / (r - g2);
  const pvTerminal = tv * (1 + r) ** -n, pvStage1 = rows.reduce((s, x) => s + x.pv, 0);
  return { value: pvStage1 + pvTerminal, pvStage1, pvTerminal, tv, rows };
}

/** H 模型：增速在 2 × half 年内从 gs 线性降到 gl。结果是近似值，gs 与 gl 相差越大误差越大 */
export function ddmH(input) {
  const { d0, gs, gl, half, r } = input ?? {};
  return ok(d0, gs, gl, half, r) && r > gl && half >= 0 ? d0 * (1 + gl + half * (gs - gl)) / (r - gl) : NaN;
}

/**
 * 剩余收益模型：价值 = 期初净资产 + 超额收益（净利润 − r × 期初净资产）的现值。
 * roe 可以是数或逐年数组；payout 分红率；persistence 是预测期后超额收益每年保留的比例
 * （0 立即归零，1 永远不变；填 1+g 即按 g 永续增长，需小于 1+r）。
 */
export function residualIncome(input) {
  const { bps, roe, r, years, payout = 0, persistence = 0 } = input ?? {};
  const list = Array.isArray(roe) ? roe : new Array(clampYears(years)).fill(roe);
  if (!ok(bps, r, payout, persistence, ...list) || !list.length || bps <= 0 || r <= -1 || persistence >= 1 + r) {
    return { value: NaN, pvRi: NaN, pvTerminal: NaN, rows: [] };
  }
  let book = bps, pvRi = 0;
  const rows = list.map((x, i) => {
    const eps = book * x, ri = eps - r * book, df = (1 + r) ** -(i + 1);
    const row = { year: i + 1, bps: book, roe: x, eps, dividend: eps * payout, ri, df, pv: ri * df };
    book += eps * (1 - payout);
    pvRi += row.pv;
    return row;
  });
  const pvTerminal = rows[rows.length - 1].pv * persistence / (1 + r - persistence);
  return { value: bps + pvRi + pvTerminal, pvRi, pvTerminal, rows };
}

const clampYears = n => (n >= 1 && n <= 500 ? Math.round(n) : 0);

/** 二维敏感性：返回 values[行][列] = fn(xs[列], ys[行])，可直接给 Heatmap({rows: ys, cols: xs, values}) */
export function sensitivity(fn, xs, ys) {
  if (typeof fn !== 'function' || !Array.isArray(xs) || !Array.isArray(ys)) return [];
  return ys.map(y => xs.map(x => {
    try {
      const v = fn(x, y);
      return ok(v) ? v : NaN;
    } catch {
      return NaN;
    }
  }));
}

// ---------- 财务比率 ----------

/** 比率的中文名、分组和显示格式：pct 百分比、x 倍数、days 天数、money 金额 */
export const RATIOS = [
  ['盈利能力', [
    ['grossMargin', '毛利率', 'pct', '毛利 ÷ 收入'],
    ['ebitdaMargin', 'EBITDA 率', 'pct', 'EBITDA ÷ 收入'],
    ['ebitMargin', '营业利润率', 'pct', 'EBIT ÷ 收入'],
    ['netMargin', '净利率', 'pct', '净利润 ÷ 收入'],
    ['roe', '净资产收益率 ROE', 'pct', '净利润 ÷ 平均净资产'],
    ['roa', '总资产收益率 ROA', 'pct', '净利润 ÷ 平均总资产'],
    ['roic', '投入资本回报率 ROIC', 'pct', '税后 EBIT ÷ 平均（净资产 + 有息负债 − 现金）'],
  ]],
  ['营运效率', [
    ['assetTurnover', '总资产周转率', 'x', '收入 ÷ 平均总资产'],
    ['receivableDays', '应收账款天数', 'days', '平均应收 ÷ 收入 × 天数'],
    ['inventoryDays', '存货天数', 'days', '平均存货 ÷ 营业成本 × 天数'],
    ['payableDays', '应付账款天数', 'days', '平均应付 ÷ 营业成本 × 天数'],
    ['cashCycle', '现金转换周期', 'days', '应收天数 + 存货天数 − 应付天数'],
  ]],
  ['偿债能力', [
    ['currentRatio', '流动比率', 'x', '流动资产 ÷ 流动负债'],
    ['quickRatio', '速动比率', 'x', '（流动资产 − 存货）÷ 流动负债'],
    ['cashRatio', '现金比率', 'x', '现金 ÷ 流动负债'],
    ['debtRatio', '资产负债率', 'pct', '总负债 ÷ 总资产'],
    ['debtToEquity', '有息负债率', 'pct', '有息负债 ÷ 净资产'],
    ['netDebt', '净负债', 'money', '有息负债 − 现金，负数表示净现金'],
    ['netDebtToEbitda', '净负债 / EBITDA', 'x', '还清净负债需要几年 EBITDA'],
    ['interestCover', '利息保障倍数', 'x', 'EBIT ÷ 利息支出'],
  ]],
  ['现金流', [
    ['cashConversion', '净现比', 'x', '经营现金流 ÷ 净利润'],
    ['fcfMargin', '自由现金流率', 'pct', '自由现金流 ÷ 收入'],
    ['capexToRevenue', '资本开支占比', 'pct', '资本开支 ÷ 收入'],
    ['cfoToDebt', '经营现金流 / 有息负债', 'pct', '经营现金流 ÷ 有息负债'],
  ]],
  ['成长', [
    ['revenueGrowth', '收入增长', 'pct', '与上期相比'],
    ['grossProfitGrowth', '毛利增长', 'pct', '与上期相比'],
    ['netIncomeGrowth', '净利润增长', 'pct', '与上期相比，上期亏损时不计算'],
    ['epsGrowth', '每股收益增长', 'pct', '与上期相比，上期亏损时不计算'],
    ['fcfGrowth', '自由现金流增长', 'pct', '与上期相比，上期为负时不计算'],
    ['equityGrowth', '净资产增长', 'pct', '与上期末相比'],
  ]],
  ['股东回报', [
    ['eps', '每股收益', 'money', '净利润 ÷ 股本'],
    ['bps', '每股净资产', 'money', '净资产 ÷ 股本'],
    ['payout', '分红率', 'pct', '现金分红 ÷ 净利润'],
    ['dividendYield', '股息率', 'pct', '现金分红 ÷ 市值'],
    ['buybackYield', '回购收益率', 'pct', '回购金额 ÷ 市值'],
  ]],
  ['估值', [
    ['pe', '市盈率', 'x', '市值 ÷ 净利润，亏损时不计算'],
    ['pb', '市净率', 'x', '市值 ÷ 净资产'],
    ['ps', '市销率', 'x', '市值 ÷ 收入'],
    ['pfcf', '市值 / 自由现金流', 'x', '自由现金流为负时不计算'],
    ['evEbitda', 'EV / EBITDA', 'x', '（市值 + 净负债）÷ EBITDA'],
    ['evSales', 'EV / 收入', 'x', '（市值 + 净负债）÷ 收入'],
    ['fcfYield', '自由现金流收益率', 'pct', '自由现金流 ÷ 市值'],
  ]],
].flatMap(([group, list]) => list.map(([key, label, fmt, desc]) => ({ key, label, group, fmt, desc })));

const positive = (a, b) => (b > 0 ? div(a, b) : NaN);
const growthOf = (a, b) => (b > 0 ? div(a, b) - 1 : NaN);
const debtOf = s => (s.shortDebt ?? 0) + (s.longDebt ?? 0);
const capOf = s => s.marketCap ?? s.price * s.shares;

/**
 * 财务比率，键见 RATIOS。有上期报表 prev 时，周转和回报类用期初期末平均数，否则用期末数。
 * days 是报告期天数：年报 365，季报传 91。季报的收益率、周转率不做年化。
 */
export function ratios(s, prev, opt) {
  const { days = 365 } = opt ?? {};
  if (!s) return Object.fromEntries(RATIOS.map(r => [r.key, NaN]));
  const avg = key => (ok(prev?.[key]) ? (s[key] + prev[key]) / 2 : s[key]);
  const invested = x => x.equity + debtOf(x) - x.cash;
  const capital = prev && ok(invested(prev)) ? (invested(s) + invested(prev)) / 2 : invested(s);
  const taxRate = s.pretax > 0 && ok(s.tax) ? Math.min(1, Math.max(0, s.tax / s.pretax)) : 0;
  const debt = debtOf(s), netDebt = debt - s.cash, cap = capOf(s), ev = cap + netDebt;
  const ebitda = s.ebitda ?? s.ebit + s.da, fcf = s.fcf ?? s.cfo - Math.abs(s.capex);
  const receivableDays = div(avg('receivables'), s.revenue) * days;
  const inventoryDays = div(avg('inventory'), s.cogs) * days;
  const payableDays = div(avg('payables'), s.cogs) * days;
  const eps = s.eps ?? div(s.netIncome, s.shares);
  return {
    grossMargin: div(s.grossProfit, s.revenue),
    ebitdaMargin: div(ebitda, s.revenue),
    ebitMargin: div(s.ebit, s.revenue),
    netMargin: div(s.netIncome, s.revenue),
    roe: positive(s.netIncome, avg('equity')),
    roa: div(s.netIncome, avg('totalAssets')),
    roic: positive(s.ebit * (1 - taxRate), capital),
    assetTurnover: div(s.revenue, avg('totalAssets')),
    receivableDays, inventoryDays, payableDays,
    cashCycle: receivableDays + inventoryDays - payableDays,
    currentRatio: div(s.currentAssets, s.currentLiabilities),
    quickRatio: div(s.currentAssets - s.inventory, s.currentLiabilities),
    cashRatio: div(s.cash, s.currentLiabilities),
    debtRatio: div(s.totalLiabilities, s.totalAssets),
    debtToEquity: positive(debt, s.equity),
    netDebt,
    netDebtToEbitda: positive(netDebt, ebitda),
    interestCover: div(s.ebit, Math.abs(s.interest)),
    cashConversion: positive(s.cfo, s.netIncome),
    fcfMargin: div(fcf, s.revenue),
    capexToRevenue: div(Math.abs(s.capex), s.revenue),
    cfoToDebt: div(s.cfo, debt),
    revenueGrowth: growthOf(s.revenue, prev?.revenue),
    grossProfitGrowth: growthOf(s.grossProfit, prev?.grossProfit),
    netIncomeGrowth: growthOf(s.netIncome, prev?.netIncome),
    epsGrowth: growthOf(eps, prev?.eps ?? div(prev?.netIncome, prev?.shares)),
    fcfGrowth: growthOf(fcf, prev ? prev.fcf ?? prev.cfo - Math.abs(prev.capex) : NaN),
    equityGrowth: growthOf(s.equity, prev?.equity),
    eps,
    bps: div(s.equity, s.shares),
    payout: positive(Math.abs(s.dividendsPaid), s.netIncome),
    dividendYield: positive(Math.abs(s.dividendsPaid), cap),
    buybackYield: positive(Math.abs(s.buyback), cap),
    pe: positive(cap, s.netIncome),
    pb: positive(cap, s.equity),
    ps: positive(cap, s.revenue),
    pfcf: positive(cap, fcf),
    evEbitda: positive(ev, ebitda),
    evSales: positive(ev, s.revenue),
    fcfYield: positive(fcf, cap),
  };
}

/** 杜邦分析。three、five 是三步、五步拆解，各项相乘都等于 roe；有 prev 时资产和净资产用平均数 */
export function dupont(s, prev) {
  const avg = key => (ok(prev?.[key]) ? (s?.[key] + prev[key]) / 2 : s?.[key]);
  const assets = avg('totalAssets'), equity = avg('equity');
  const netMargin = div(s?.netIncome, s?.revenue), assetTurnover = div(s?.revenue, assets), equityMultiplier = div(assets, equity);
  const taxBurden = div(s?.netIncome, s?.pretax), interestBurden = div(s?.pretax, s?.ebit), ebitMargin = div(s?.ebit, s?.revenue);
  return {
    roe: netMargin * assetTurnover * equityMultiplier,
    netMargin, assetTurnover, equityMultiplier, taxBurden, interestBurden, ebitMargin,
    three: [
      { key: 'netMargin', label: '净利率', value: netMargin, fmt: 'pct' },
      { key: 'assetTurnover', label: '资产周转率', value: assetTurnover, fmt: 'x' },
      { key: 'equityMultiplier', label: '权益乘数', value: equityMultiplier, fmt: 'x' },
    ],
    five: [
      { key: 'taxBurden', label: '税负系数', value: taxBurden, fmt: 'pct' },
      { key: 'interestBurden', label: '利息负担', value: interestBurden, fmt: 'pct' },
      { key: 'ebitMargin', label: '营业利润率', value: ebitMargin, fmt: 'pct' },
      { key: 'assetTurnover', label: '资产周转率', value: assetTurnover, fmt: 'x' },
      { key: 'equityMultiplier', label: '权益乘数', value: equityMultiplier, fmt: 'x' },
    ],
  };
}

// ---------- 财务健康评分 ----------

const ZONES = { safe: '安全', grey: '灰色地带', distress: '危险', '': '数据不足' };
const zoneOf = (z, lo, hi) => (!ok(z) ? '' : z > hi ? 'safe' : z < lo ? 'distress' : 'grey');

/**
 * Altman 破产风险。z 是原始模型（上市制造业，>2.99 安全，<1.81 危险）；
 * z2 是 Z″ 模型（非制造业和新兴市场，>2.60 安全，<1.10 危险），用账面净资产代替市值、去掉周转率。
 * 两者都不适用于银行、保险等金融企业。
 */
export function altmanZ(s = {}) {
  const ta = s?.totalAssets;
  const working = div(s?.currentAssets - s?.currentLiabilities, ta), retained = div(s?.retainedEarnings, ta), ebit = div(s?.ebit, ta);
  const part = (key, name, value, coef) => ({ key, name, value, coef, contrib: value * coef });
  const parts = [
    part('x1', '营运资本 ÷ 总资产', working, 1.2),
    part('x2', '留存收益 ÷ 总资产', retained, 1.4),
    part('x3', 'EBIT ÷ 总资产', ebit, 3.3),
    part('x4', '市值 ÷ 总负债', div(s && capOf(s), s?.totalLiabilities), 0.6),
    part('x5', '收入 ÷ 总资产', div(s?.revenue, ta), 1),
  ];
  const parts2 = [
    part('x1', '营运资本 ÷ 总资产', working, 6.56),
    part('x2', '留存收益 ÷ 总资产', retained, 3.26),
    part('x3', 'EBIT ÷ 总资产', ebit, 6.72),
    part('x4', '净资产 ÷ 总负债', div(s?.equity, s?.totalLiabilities), 1.05),
  ];
  const sum = list => list.reduce((a, p) => a + p.contrib, 0);
  const z = sum(parts), z2 = sum(parts2), zone = zoneOf(z, 1.81, 2.99), zone2 = zoneOf(z2, 1.1, 2.6);
  return { z, zone, zoneName: ZONES[zone], parts, z2, zone2, zone2Name: ZONES[zone2], parts2 };
}

const pc = x => (ok(x) ? `${(x * 100).toFixed(1)}%` : '—');
const nx = x => (ok(x) ? x.toFixed(2) : '—');

/**
 * Piotroski F 分（0–9）。items 每项 {key, group, name, pass, known, desc}，desc 写明本期与上期数值；
 * known 为 false 表示缺数据，按未通过计。资产收益率用期末总资产。
 */
export function piotroski(cur, prev) {
  const c = cur ?? {}, p = prev ?? {};
  const roa = s => div(s.netIncome, s.totalAssets), leverage = s => div(s.longDebt, s.totalAssets);
  const current = s => div(s.currentAssets, s.currentLiabilities), gross = s => div(s.grossProfit, s.revenue), turn = s => div(s.revenue, s.totalAssets);
  const item = (key, group, name, a, b, test, desc) => {
    const known = ok(a, b);
    return { key, group, name, pass: known && test(a, b), known, desc: known ? desc : '缺少数据，按未通过计' };
  };
  const up = (a, b) => a > b, down = (a, b) => a < b;
  const accrual = div(c.cfo, c.totalAssets);
  const items = [
    item('roa', '盈利', '资产收益率为正', roa(c), 0, up, `净利润 ÷ 总资产 = ${pc(roa(c))}`),
    item('cfo', '盈利', '经营现金流为正', c.cfo, 0, up, `经营现金流 ÷ 总资产 = ${pc(accrual)}`),
    item('droa', '盈利', '资产收益率提高', roa(c), roa(p), up, `${pc(roa(p))} → ${pc(roa(c))}`),
    item('accrual', '盈利', '经营现金流高于净利润', accrual, roa(c), up, `占总资产比例：现金流 ${pc(accrual)}，净利润 ${pc(roa(c))}。利润有现金支撑，质量较高`),
    item('leverage', '杠杆与流动性', '长期负债率下降', leverage(c), leverage(p), (a, b) => a < b || (a === 0 && b === 0), `长期借款 ÷ 总资产 ${pc(leverage(p))} → ${pc(leverage(c))}`),
    item('liquidity', '杠杆与流动性', '流动比率提高', current(c), current(p), up, `${nx(current(p))} → ${nx(current(c))}`),
    item('shares', '杠杆与流动性', '没有增发股份', c.shares, p.shares * (1 + 1e-6), (a, b) => a <= b, `股本变动 ${pc(div(c.shares, p.shares) - 1)}`),
    item('margin', '经营效率', '毛利率提高', gross(c), gross(p), up, `${pc(gross(p))} → ${pc(gross(c))}`),
    item('turnover', '经营效率', '资产周转率提高', turn(c), turn(p), up, `${nx(turn(p))} → ${nx(turn(c))}`),
  ];
  return { score: items.filter(x => x.pass).length, max: 9, items };
}

/**
 * Beneish M 分：衡量报表被粉饰的可能。m > −1.78 提示需要警惕（不代表存在舞弊），不适用于金融企业。
 */
export function beneishM(cur, prev) {
  const c = cur ?? {}, p = prev ?? {};
  const soft = s => 1 - div(s.currentAssets + s.ppe, s.totalAssets);
  const wear = s => div(s.da, s.da + s.ppe);
  const lever = s => div(s.longDebt + s.currentLiabilities, s.totalAssets);
  const rows = [
    ['dsri', '应收账款指数', 0.92, div(div(c.receivables, c.revenue), div(p.receivables, p.revenue)), '应收增长快于收入，可能提前确认收入'],
    ['gmi', '毛利率指数', 0.528, div(div(p.grossProfit, p.revenue), div(c.grossProfit, c.revenue)), '大于 1 表示毛利率恶化'],
    ['aqi', '资产质量指数', 0.404, div(soft(c), soft(p)), '大于 1 表示商誉、待摊等软资产占比上升'],
    ['sgi', '收入增长指数', 0.892, div(c.revenue, p.revenue), '高增长公司维持增速的压力更大'],
    ['depi', '折旧率指数', 0.115, div(wear(p), wear(c)), '大于 1 表示折旧放慢'],
    ['sgai', '销售管理费用指数', -0.172, div(div(c.sga, c.revenue), div(p.sga, p.revenue)), '大于 1 表示费用率上升'],
    ['tata', '应计项占比', 4.679, div(c.netIncome - c.cfo, c.totalAssets), '（净利润 − 经营现金流）÷ 总资产，越高越缺乏现金支撑'],
    ['lvgi', '杠杆指数', -0.327, div(lever(c), lever(p)), '大于 1 表示负债率上升'],
  ];
  const items = rows.map(([key, name, coef, value, desc]) => ({ key, name, coef, value, contrib: coef * value, desc }));
  const m = items.reduce((s, x) => s + x.contrib, -4.84);
  return { m, flag: m > -1.78, items };
}

// ---------- 相对估值 ----------

const quantile = (list, p) => {
  if (!list.length) return NaN;
  const x = [...list].sort((a, b) => a - b), k = (x.length - 1) * p, i = Math.floor(k);
  return i + 1 < x.length ? x[i] + (x[i + 1] - x[i]) * (k - i) : x[i];
};

/**
 * 可比公司倍数法。company 是报表（同 ratios 的字段），peers 是 [{name, pe, pb, ps, pfcf, evEbitda, evSales}]。
 * 每行给出同行倍数的下四分位、中位数、上四分位和对应的每股价值；亏损等无意义的倍数自动剔除。
 */
export function multiples(input) {
  const { company, peers, netDebt, shares } = input ?? {};
  if (!company || !Array.isArray(peers)) return [];
  const n = shares ?? company.shares, debt = netDebt ?? debtOf(company) - (company.cash ?? 0);
  const fcf = company.fcf ?? company.cfo - Math.abs(company.capex);
  const own = ratios(company);
  return [
    ['pe', '市盈率', company.netIncome, 0], ['pb', '市净率', company.equity, 0], ['ps', '市销率', company.revenue, 0],
    ['pfcf', '市值 / 自由现金流', fcf, 0], ['evEbitda', 'EV / EBITDA', company.ebitda ?? company.ebit + company.da, debt], ['evSales', 'EV / 收入', company.revenue, debt],
  ].map(([key, label, base, less]) => {
    const list = peers.map(p => p?.[key]).filter(x => ok(x) && x > 0);
    const value = m => (base > 0 ? div(m * base - less, n) : NaN);
    const [low, median, high] = [0.25, 0.5, 0.75].map(p => quantile(list, p));
    return { key, label, own: own[key], count: list.length, low, median, high, lowValue: value(low), midValue: value(median), highValue: value(high) };
  });
}

/**
 * 估值区间汇总（足球场图）。items：[{label, lo, hi, mid?}]。
 * 返回剔除无效项后的 items、坐标范围 min/max、中点均值 center、各方法的共同区间 overlap（没有则为 null）、相对现价的空间 upside。
 */
export function football(items, opt) {
  const { price } = opt ?? {};
  const list = (Array.isArray(items) ? items : []).filter(x => ok(x?.lo, x?.hi)).map(x => {
    const lo = Math.min(x.lo, x.hi), hi = Math.max(x.lo, x.hi);
    return { ...x, lo, hi, mid: ok(x.mid) ? x.mid : (lo + hi) / 2 };
  });
  if (!list.length) return { items: [], min: NaN, max: NaN, center: NaN, overlap: null, upside: NaN };
  const known = ok(price) ? [price] : [];
  const lo = Math.max(...list.map(x => x.lo)), hi = Math.min(...list.map(x => x.hi));
  const center = list.reduce((s, x) => s + x.mid, 0) / list.length;
  return {
    items: list,
    min: Math.min(...list.map(x => x.lo), ...known),
    max: Math.max(...list.map(x => x.hi), ...known),
    center,
    overlap: lo <= hi ? [lo, hi] : null,
    upside: positive(center, price) - 1,
  };
}
