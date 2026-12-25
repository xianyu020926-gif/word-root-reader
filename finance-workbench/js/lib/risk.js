// 风险度量：VaR / CVaR、风险贡献、回测检验、情景压力。纯函数，样本不足或输入无效时返回 NaN 或空数组。
//
// 口径
// · VaR、CVaR 都是损失占比，正数表示亏损；负数表示在该置信水平下仍然盈利，不截断。
// · rets 是每期简单收益率，结果也是同一期限；换算期限用 scaleVar。
// · 序列矩阵按资产排列：retMatrix[i] 是第 i 个资产的收益序列，与 covMatrix 的输入一致。
import { ewmaVol, kurt, mean, normCdf, normInv, normPdf, quantile, quantileSorted, randn, rng, skew, std } from './stats.js';

const isNum = Number.isFinite;
const valid = c => c > 0 && c < 1;
const nums = x => Array.from(x && typeof x.length === 'number' && typeof x !== 'string' ? x : []).filter(isNum);

/* ───────────── VaR 与 CVaR ───────────── */

/** 历史模拟法：收益率的 1−c 分位数（线性插值，同 numpy）取负。 */
export function varHist(rets, c = 0.95) {
  return valid(c) ? -quantile(nums(rets), 1 - c) : NaN;
}

/** 历史法 CVaR：不高于该分位数的收益率的平均值取负。 */
export function cvarHist(rets, c = 0.95) {
  const r = nums(rets), cut = -varHist(r, c);
  return isNum(cut) ? -mean(r.filter(x => x <= cut)) : NaN;
}

/** 参数法（正态）：−(μ + z·σ)，z 为 1−c 分位数。 */
export function varParam(rets, c = 0.95) {
  const r = nums(rets);
  return valid(c) ? -(mean(r) + normInv(1 - c) * std(r)) : NaN;
}

/** 正态假设下的 CVaR：−μ + σ·φ(z)/(1−c)。 */
export function cvarParam(rets, c = 0.95) {
  const r = nums(rets);
  return valid(c) ? -mean(r) + std(r) * normPdf(normInv(1 - c)) / (1 - c) : NaN;
}

/** Cornish–Fisher 修正 VaR：用总体矩口径的偏度、超额峰度修正分位数。偏离正态太远（峰度很大）时该展开不可靠。 */
export function varCF(rets, c = 0.95) {
  const r = nums(rets);
  if (!valid(c)) return NaN;
  const z = normInv(1 - c), s = skew(r, true), k = kurt(r, true);
  const adj = z + (z * z - 1) * s / 6 + (z ** 3 - 3 * z) * k / 24 - (2 * z ** 3 - 5 * z) * s * s / 36;
  return -(mean(r) + adj * std(r));
}

/**
 * 模拟组合的单期收益率。联合正态的加权和仍是正态，所以直接在组合层面抽样；
 * 给 df（> 2）时改用同方差的多元 t 分布，尾部更厚。
 * @returns {number[]}
 */
export function simReturns({ mu, cov, w, n = 20000, seed = 1, df } = {}) {
  const vol = portVol(w, cov);
  if (!isNum(vol) || !(n >= 1)) return [];
  const m = Array.isArray(mu) ? mu.reduce((a, x, i) => a + x * w[i], 0) : orZero(mu), r = rng(seed);
  const heavy = df > 2;
  return Array.from({ length: Math.floor(n) }, () => {
    const z = randn(r);
    return m + vol * (heavy ? z * Math.sqrt((df - 2) / chiSquare(df, r)) : z);
  });
}

const orZero = x => (isNum(x) ? x : 0);

/** χ²(df) 随机数：Gamma(df/2, 2)，Marsaglia–Tsang 拒绝法（df > 2 时形状参数大于 1，可直接用）。 */
function chiSquare(df, r) {
  const d = df / 2 - 1 / 3, c = 1 / Math.sqrt(9 * d);
  for (;;) {
    const x = randn(r), v = (1 + c * x) ** 3;
    if (v > 0 && Math.log(r() || 1e-300) < 0.5 * x * x + d - d * v + d * Math.log(v)) return 2 * d * v;
  }
}

/** 蒙特卡洛 VaR。mu 可省略（按 0）；同一 seed 结果可复现。 */
export function varMC({ c = 0.95, ...opt } = {}) {
  return varHist(simReturns(opt), c);
}

/** 把单期 VaR 换算到 h 期：均值按 h、波动按 √h 放大。mu 是单期平均收益，短期限常取 0。 */
export function scaleVar(v, h = 1, mu = 0) {
  return h >= 0 ? (v + mu) * Math.sqrt(h) - mu * h : NaN;
}

/* ───────────── 组合风险与分解 ───────────── */

const square = (w, cov) => Array.isArray(w) && Array.isArray(cov) && w.length > 0 && w.length === cov.length && cov.every(r => r?.length === w.length);
const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };

/** 固定权重（每期再平衡）的组合收益序列。也接受按时间排列的矩阵，只要行长等于资产数。 */
export function portfolioReturns(retMatrix, w) {
  if (!Array.isArray(retMatrix) || !Array.isArray(w) || !retMatrix.length || !w.length) return [];
  if (retMatrix.length !== w.length) return retMatrix[0]?.length === w.length ? retMatrix.map(row => dot(w, row)) : [];
  const len = Math.min(...retMatrix.map(r => r.length));
  return Array.from({ length: len }, (_, t) => { let s = 0; for (let i = 0; i < w.length; i++) s += w[i] * retMatrix[i][t]; return s; });
}

/** 组合波动率 √(wᵀΣw)，期限与 Σ 相同。 */
export function portVol(w, cov) {
  if (!square(w, cov)) return NaN;
  return Math.sqrt(Math.max(0, dot(w, cov.map(r => dot(r, w)))));
}

/** 风险贡献：mc 边际贡献 (Σw)ᵢ/σ，cc 成分贡献 wᵢ·mcᵢ（合计等于组合波动率），pct 占比（合计为 1）。 */
export function riskContribution(w, cov) {
  if (!square(w, cov)) return [];
  const vol = portVol(w, cov);
  return w.map((x, i) => {
    const mc = vol > 0 ? dot(cov[i], w) / vol : 0;
    return { mc, cc: x * mc, pct: vol > 0 ? x * mc / vol : NaN };
  });
}

/** 成分 VaR（数字数组），合计等于组合的参数法 VaR。给 mu（各资产单期均值）时计入 −wᵢμᵢ。 */
export function componentVar(w, cov, c = 0.95, mu) {
  if (!valid(c)) return [];
  const z = -normInv(1 - c);
  return riskContribution(w, cov).map((r, i) => z * r.cc - (mu ? w[i] * orZero(mu[i]) : 0));
}

/* ───────────── VaR 回测 ───────────── */

/**
 * 滚动 VaR 预测，与 rets 等长：第 t 项只用 t 之前的 n 期数据，前 n 项为 NaN，可直接交给 kupiec。
 * method：'hist' | 'param' | 'cf' | 'ewma'（λ=0.94，均值按 0）。
 */
export function rollingVar(rets, n = 250, c = 0.95, method = 'hist') {
  const r = Array.from(rets ?? []), out = new Array(r.length).fill(NaN);
  if (!valid(c) || !(n >= 2)) return out;
  if (method === 'ewma') {
    const vol = ewmaVol(r), z = -normInv(1 - c);
    for (let t = n; t < r.length; t++) out[t] = z * vol[t - 1];
    return out;
  }
  if (method !== 'hist') {
    const fn = method === 'cf' ? varCF : varParam;
    for (let t = n; t < r.length; t++) out[t] = fn(r.slice(t - n, t), c);
    return out;
  }
  // 历史法维护一个有序窗口，每步只插入、删除各一次
  const win = [];
  const place = x => { let lo = 0, hi = win.length; while (lo < hi) { const m = (lo + hi) >> 1; if (win[m] < x) lo = m + 1; else hi = m; } return lo; };
  for (let t = 0; t < r.length; t++) {
    if (t >= n && win.length) out[t] = -quantileSorted(win, 1 - c);
    if (isNum(r[t])) win.splice(place(r[t]), 0, r[t]);
    if (t >= n && isNum(r[t - n])) win.splice(place(r[t - n]), 1);
  }
  return out;
}

const xlogy = (x, y) => (x ? x * Math.log(y) : 0);
const chi1 = lr => 2 * normCdf(-Math.sqrt(Math.max(0, lr)));

function hits(rets, vars) {
  const out = [];
  for (let i = 0; i < (rets?.length ?? 0); i++) {
    const v = typeof vars === 'number' ? vars : vars?.[i];
    if (isNum(rets[i]) && isNum(v)) out.push(rets[i] < -v ? 1 : 0);
  }
  return out;
}

/**
 * Kupiec 失败频率检验：突破次数是否与 1−c 相符。vars 是与 rets 对齐的 VaR 预测，或一个固定值。
 * p 小于 0.05 说明突破次数明显偏多或偏少，模型不合适。
 * @returns {{breaches, expected, lr, p, n, rate}}
 */
export function kupiec(rets, vars, c = 0.95) {
  const h = hits(rets, vars), n = h.length, x = h.reduce((a, b) => a + b, 0), q = 1 - c;
  if (!n || !valid(c)) return { breaches: 0, expected: NaN, lr: NaN, p: NaN, n, rate: NaN };
  const lr = Math.max(0, -2 * (xlogy(n - x, 1 - q) + xlogy(x, q) - xlogy(n - x, 1 - x / n) - xlogy(x, x / n)));
  return { breaches: x, expected: n * q, lr, p: chi1(lr), n, rate: x / n };
}

/**
 * Christoffersen 检验：突破是否扎堆（独立性，ind），以及频率与独立性的联合检验（cc = Kupiec + ind，自由度 2）。
 * n01 表示"昨天没突破、今天突破"的次数，其余类推。
 * @returns {{breaches, n00, n01, n10, n11, lrInd, pInd, lrCC, pCC}}
 */
export function christoffersen(rets, vars, c = 0.95) {
  const h = hits(rets, vars), m = [[0, 0], [0, 0]];
  for (let i = 1; i < h.length; i++) m[h[i - 1]][h[i]]++;
  const [[n00, n01], [n10, n11]] = m, base = kupiec(rets, vars, c);
  const like = (stay, hit) => (stay + hit ? xlogy(stay, stay / (stay + hit)) + xlogy(hit, hit / (stay + hit)) : 0);
  const lrInd = h.length > 1 ? Math.max(0, -2 * (like(n00 + n10, n01 + n11) - like(n00, n01) - like(n10, n11))) : NaN;
  const lrCC = lrInd + base.lr;
  return { breaches: base.breaches, n00, n01, n10, n11, lrInd, pInd: chi1(lrInd), lrCC, pCC: Math.exp(-lrCC / 2) };
}

/* ───────────── 情景压力 ───────────── */

const NOTE = '幅度为便于演示的约数，可自行修改';
const scenario = (id, name, desc, shocks) => ({ id, name, desc, approx: true, note: NOTE, shocks });

/**
 * 内置情景。shocks 的键可以是类型（stock、commodity…）、行业、具体代码，或 'ccy:CNY'（该货币对美元的涨跌）。
 * 不区分市场：同一行业在各地套用同一幅度。
 */
export const SCENARIOS = [
  scenario('gfc2008', '2008 金融危机', '次贷引爆的全球去杠杆，参考 2007 年高点到 2009 年低点。金融、地产、资源跌得最深，国债和黄金抗跌。加密资产当时尚不存在，按高风险资产类推。', {
    stock: -0.5, 银行: -0.6, 非银金融: -0.65, 地产建材: -0.6, 有色矿业: -0.6, 汽车: -0.6, 食品饮料: -0.3, 医药: -0.32, 公用事业: -0.35, 通信: -0.38,
    commodity: -0.4, WTIC: -0.7, COPPR: -0.6, XAU: 0.05, ETFGLD: 0.05, ETFBND: 0.08, crypto: -0.65, 'ccy:EUR': -0.15, 'ccy:GBP': -0.28, 'ccy:JPY': 0.18,
  }),
  scenario('asia1997', '1997 亚洲金融危机', '亚洲货币接连贬值、资本外流，参考 1997 年夏到 1998 年秋的亚洲市场。', {
    stock: -0.4, 银行: -0.5, 非银金融: -0.55, 地产建材: -0.6, 公用事业: -0.25, 食品饮料: -0.25, 医药: -0.2,
    commodity: -0.25, WTIC: -0.35, XAU: -0.12, ETFGLD: -0.12, ETFBND: 0.05, crypto: -0.5, 'ccy:JPY': -0.18, 'ccy:KRW': -0.45, 'ccy:TWD': -0.18, 'ccy:SGD': -0.16,
  }),
  scenario('dotcom2000', '2000 科技泡沫', '高估值科技股崩塌，参考 2000 年春到 2002 年秋。传统行业跌幅小得多。', {
    stock: -0.25, 互联网: -0.8, 软件与云: -0.7, 半导体: -0.75, 通信: -0.65, 传媒游戏: -0.55, 高端制造: -0.35, 银行: -0.12, 食品饮料: 0, 医药: -0.15, 公用事业: -0.25,
    etf: -0.45, index: -0.45, ETFTEC: -0.7, TECH50: -0.7, commodity: -0.05, XAU: 0.12, ETFGLD: 0.12, ETFBND: 0.12, crypto: -0.75,
  }),
  scenario('ashare2015', '2015 A 股异常波动', '杠杆资金踩踏，参考 2015 年 6 月到 8 月的 A 股。海外市场实际跌幅小得多。', {
    stock: -0.45, 互联网: -0.55, 软件与云: -0.6, 半导体: -0.55, 传媒游戏: -0.58, 高端制造: -0.52, 银行: -0.25, 非银金融: -0.48, 食品饮料: -0.32, 医药: -0.4, 公用事业: -0.42,
    commodity: -0.15, WTIC: -0.3, XAU: -0.04, ETFGLD: -0.04, ETFBND: 0.02, crypto: -0.05, 'ccy:CNY': -0.03,
  }),
  scenario('covid2020', '2020 疫情冲击', '全球停摆与流动性紧张，参考 2020 年 2 月到 3 月。出行、金融、能源受创最重。', {
    stock: -0.32, 交通物流: -0.4, 零售消费: -0.35, 银行: -0.4, 非银金融: -0.38, 汽车: -0.42, 有色矿业: -0.4, 医药: -0.2, 食品饮料: -0.22, 互联网: -0.22, 软件与云: -0.26, 公用事业: -0.3,
    commodity: -0.22, WTIC: -0.6, XAU: -0.03, ETFGLD: -0.03, ETFBND: 0.03, crypto: -0.45,
  }),
  scenario('hike2022', '2022 加息', '通胀高企、央行快速加息，股债双杀，参考 2022 年全年。成长股和加密资产估值回落最多。', {
    stock: -0.2, 互联网: -0.42, 软件与云: -0.38, 半导体: -0.38, 传媒游戏: -0.38, 汽车: -0.35, 新能源: -0.3, 地产建材: -0.28, 银行: -0.15, 公用事业: -0.04, 食品饮料: -0.08, 医药: -0.1, 有色矿业: -0.05,
    commodity: 0.08, WTIC: 0.08, COPPR: -0.14, XAU: 0, ETFGLD: 0, ETFBND: -0.13, crypto: -0.65, 'ccy:JPY': -0.13, 'ccy:EUR': -0.06, 'ccy:GBP': -0.11, 'ccy:CNY': -0.08,
  }),
  scenario('oil', '油价冲击', '供给中断，原油上涨六成，通胀预期抬升。运输、化工、汽车承压，资源品受益。', {
    stock: -0.08, 交通物流: -0.16, 化工: -0.12, 汽车: -0.12, 零售消费: -0.1, 公用事业: -0.08, 有色矿业: 0.08, 新能源: 0.03,
    commodity: 0.15, WTIC: 0.6, NATGS: 0.4, XAU: 0.06, ETFGLD: 0.06, ETFBND: -0.03, crypto: -0.08,
  }),
  scenario('rates100', '利率 +100bp', '收益率曲线整体上移 1 个百分点。长久期资产受损，银行息差受益；债券按约 7 年久期估算。', {
    stock: -0.07, 地产建材: -0.15, 软件与云: -0.12, 互联网: -0.11, 半导体: -0.11, 公用事业: -0.09, 银行: 0.03, 非银金融: 0.01,
    commodity: -0.03, XAU: -0.06, ETFGLD: -0.06, ETFBND: -0.07, crypto: -0.12,
  }),
  scenario('cny', '人民币贬值', '人民币对美元贬值约 8%。外币资产折回人民币受益；负债多为美元的地产、航运相关行业承压。', {
    stock: -0.05, 地产建材: -0.1, 交通物流: -0.08, 银行: -0.06, 有色矿业: 0.02, etf: -0.05,
    commodity: 0, ETFGLD: 0.08, ETFBND: -0.01, crypto: 0, USDCNY: 0.08, EURCNY: 0.08, CNYJPY: -0.074, 'ccy:CNY': -0.074,
  }),
  scenario('riskon', '全面风险偏好回升', '增长预期改善、资金回流风险资产。高弹性行业领涨，避险资产小幅回落。', {
    stock: 0.14, 半导体: 0.25, 软件与云: 0.22, 互联网: 0.22, 新能源: 0.2, 非银金融: 0.22, 汽车: 0.18, 有色矿业: 0.18, 银行: 0.07, 公用事业: 0.03, 食品饮料: 0.09,
    commodity: 0.08, WTIC: 0.12, XAU: -0.04, ETFGLD: -0.04, ETFBND: -0.02, crypto: 0.35,
  }),
];

const EQUITY_LIKE = new Set(['index', 'etf', 'custom', 'history']);

function shockOf(p, shocks) {
  const pick = (key, by) => (key && isNum(shocks[key]) ? { x: shocks[key], by } : null);
  return pick(p.symbol, 'symbol') ?? pick(p.sector, 'sector') ?? pick(p.type, 'type')
    ?? (EQUITY_LIKE.has(p.type) || !p.type ? pick('stock', 'default') : null) ?? { x: 0, by: 'none' };
}

/**
 * 情景压力：优先级 代码 > 行业 > 类型。指数、ETF、自定义标的没有单独设定时按 stock 处理（by 为 'default'），保守一些。
 * shocks 也可以直接传 SCENARIOS 的一项。持仓金额取 marketValue（其次 value、weight），空头为负，亏损自动反号。
 * 有 'ccy:XXX' 时再乘上该币种相对 base 的变动。
 * @returns {{total, pct, items: {symbol, name, type, sector, currency, value, shock, pnl, after, by}[]}} total 是盈亏金额（亏损为负），pct 是占持仓市值的比例
 */
export function stress(positions, shocks, { base = 'CNY' } = {}) {
  const map = shocks?.shocks ?? shocks ?? {}, fxOf = ccy => 1 + orZero(map[`ccy:${ccy}`]);
  const items = (Array.isArray(positions) ? positions : []).map(p => {
    const value = Number(p.marketValue ?? p.value ?? p.weight), hit = shockOf(p, map);
    const shock = (1 + hit.x) * (p.currency ? fxOf(p.currency) / fxOf(base) : 1) - 1;
    return { symbol: p.symbol, name: p.name, type: p.type, sector: p.sector, currency: p.currency, value, shock, pnl: value * shock, after: value * (1 + shock), by: hit.by };
  }).filter(x => isNum(x.value));
  const total = items.reduce((a, x) => a + x.pnl, 0), size = items.reduce((a, x) => a + x.value, 0);
  return { total, pct: size > 0 ? total / size : NaN, items };
}
