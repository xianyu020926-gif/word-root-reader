// 货币时间价值、贷款、理财规划与交易小工具（纯函数）。
// 利率一律小数。现金流正 = 流入、负 = 流出，fv/pv/pmt/nper/rate 的参数顺序和符号与 Excel 同名函数一致。
// type 是付款时点：0 或 'end' = 期末，1 或 'begin' = 期初。

const DAY = 86400000;
const ok = (...xs) => xs.every(Number.isFinite);
const dueFlag = type => (type === 1 || type === 'begin' ? 1 : type === 0 || type === 'end' ? 0 : NaN);

// ---------- 日期（以 1970-01-01 起的天数运算，避开时区和夏令时） ----------

/** 'YYYY-MM-DD'（也接受毫秒、Date）→ 天数；无效日期返回 NaN */
export function dayNumber(d) {
  if (d instanceof Date) return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY);
  if (typeof d === 'number') return Number.isFinite(d) ? Math.floor(d / DAY) : NaN;
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?!\d)/.exec(String(d ?? '').trim());
  if (!m) return NaN;
  const t = Date.UTC(+m[1], m[2] - 1, +m[3]);
  const back = new Date(t);
  return back.getUTCMonth() === m[2] - 1 && back.getUTCDate() === +m[3] ? t / DAY : NaN;
}

/** 天数 → 'YYYY-MM-DD' */
export function dayString(n) {
  const d = new Date(Number.isFinite(n) ? n * DAY : NaN);
  return Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10);
}

export function isMonthEnd(n) {
  return new Date((n + 1) * DAY).getUTCDate() === 1;
}

/** 平移 k 个月；目标月没有这一天时取月末。eom=true 且原日期是月末时，结果也落在月末 */
export function shiftMonths(n, k, eom = false) {
  if (!ok(n, k)) return NaN;
  const d = new Date(n * DAY);
  const y = d.getUTCFullYear(), m = d.getUTCMonth() + k;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const dom = eom && isMonthEnd(n) ? last : Math.min(d.getUTCDate(), last);
  return Date.UTC(y, m, dom) / DAY;
}

// ---------- 求根 ----------

/** Brent 求根。f(a) 与 f(b) 必须异号，否则返回 NaN */
export function brent(f, a, b, tol = 1e-14, maxIter = 200) {
  if (typeof f !== 'function') return NaN;
  let fa = f(a), fb = f(b);
  if (fa === 0) return a;
  if (fb === 0) return b;
  if (!ok(fa, fb) || fa > 0 === fb > 0) return NaN;
  let c = a, fc = fa, d = b - a, e = d;
  for (let i = 0; i < maxIter; i++) {
    if (fb > 0 === fc > 0) { c = a; fc = fa; d = e = b - a; }
    if (Math.abs(fc) < Math.abs(fb)) { a = b; b = c; c = a; fa = fb; fb = fc; fc = fa; }
    const tol1 = 2 * Number.EPSILON * Math.abs(b) + 0.5 * tol;
    const m = 0.5 * (c - b);
    if (Math.abs(m) <= tol1 || fb === 0) return b;
    if (Math.abs(e) >= tol1 && Math.abs(fa) > Math.abs(fb)) {
      const s = fb / fa;
      let p, q;
      if (a === c) {
        p = 2 * m * s;
        q = 1 - s;
      } else {
        const u = fa / fc, w = fb / fc;
        p = s * (2 * m * u * (u - w) - (b - a) * (w - 1));
        q = (u - 1) * (w - 1) * (s - 1);
      }
      if (p > 0) q = -q; else p = -p;
      if (2 * p < Math.min(3 * m * q - Math.abs(tol1 * q), Math.abs(e * q))) { e = d; d = p / q; }
      else d = e = m;
    } else d = e = m;
    a = b;
    fa = fb;
    b += Math.abs(d) > tol1 ? d : Math.sign(m) * tol1;
    fb = f(b);
  }
  return b;
}

// 找出 f(u) 在 [-umax, umax] 内的全部根，u = ln(1+r)。
// 网格按 sinh 分布：零附近密（月利率、日利率都很小），两端疏。相切的重根没有变号，另用黄金分割检查。
function scanRoots(f, umax, scale, n = 900) {
  const k = 6, denom = Math.sinh(k);
  const us = [], fs = [];
  for (let i = 0; i <= n; i++) {
    const u = umax * Math.sinh(k * (2 * i / n - 1)) / denom;
    us.push(u);
    fs.push(f(u));
  }
  const roots = [];
  for (let i = 0; i < n; i++) {
    if (fs[i] === 0) roots.push(us[i]);
    else if (fs[i + 1] !== 0 && fs[i] > 0 !== fs[i + 1] > 0) roots.push(brent(f, us[i], us[i + 1], 1e-15));
    else if (i > 0 && fs[i - 1] > 0 === fs[i] > 0) {
      const m = Math.abs(fs[i]);
      if (m <= Math.abs(fs[i - 1]) && m <= Math.abs(fs[i + 1])) {
        const u = goldenMin(x => Math.abs(f(x)), us[i - 1], us[i + 1]);
        if (Math.abs(f(u)) <= 1e-12 * scale) roots.push(u);
      }
    }
  }
  return roots.filter(Number.isFinite);
}

function goldenMin(f, a, b, iter = 90) {
  const g = (Math.sqrt(5) - 1) / 2;
  let c = b - g * (b - a), d = a + g * (b - a), fc = f(c), fd = f(d);
  for (let i = 0; i < iter; i++) {
    if (fc < fd) { b = d; d = c; fd = fc; c = b - g * (b - a); fc = f(c); }
    else { a = c; c = d; fc = fd; d = a + g * (b - a); fd = f(d); }
  }
  return (a + b) / 2;
}

// 多个根时取最接近 guess 的那个，和 Excel 从 10% 出发的习惯一致
function nearest(rates, guess) {
  return rates.length ? rates.reduce((p, r) => (Math.abs(r - guess) < Math.abs(p - guess) ? r : p)) : NaN;
}

// ---------- 年金 ----------

// ((1+r)^n − 1) / r，r 很小时仍精确
function accum(r, n) {
  return r === 0 ? n : Math.expm1(n * Math.log1p(r)) / r;
}

/** 终值 =FV(rate, nper, pmt, pv, type) */
export function fv(rate, nper, pmt = 0, pv = 0, type = 0) {
  const due = dueFlag(type);
  if (!ok(rate, nper, pmt, pv, due) || rate <= -1) return NaN;
  return -(pv * (1 + rate) ** nper + pmt * (1 + rate * due) * accum(rate, nper));
}

/** 现值 =PV(rate, nper, pmt, fv, type) */
export function pv(rate, nper, pmt = 0, fv = 0, type = 0) {
  const due = dueFlag(type);
  if (!ok(rate, nper, pmt, fv, due) || rate <= -1) return NaN;
  return -(fv + pmt * (1 + rate * due) * accum(rate, nper)) / (1 + rate) ** nper;
}

/** 每期付款 =PMT(rate, nper, pv, fv, type) */
export function pmt(rate, nper, pv, fv = 0, type = 0) {
  const due = dueFlag(type);
  if (!ok(rate, nper, pv, fv, due) || rate <= -1 || nper === 0) return NaN;
  return -(fv + pv * (1 + rate) ** nper) / ((1 + rate * due) * accum(rate, nper));
}

/** 期数 =NPER(rate, pmt, pv, fv, type) */
export function nper(rate, pmt, pv, fv = 0, type = 0) {
  const due = dueFlag(type);
  if (!ok(rate, pmt, pv, fv, due) || rate <= -1) return NaN;
  if (rate === 0) return pmt === 0 ? NaN : -(pv + fv) / pmt;
  const z = pmt * (1 + rate * due) / rate;
  const n = Math.log((z - fv) / (z + pv)) / Math.log1p(rate);
  return Number.isFinite(n) ? n : NaN;
}

/** 每期利率 =RATE(nper, pmt, pv, fv, type)；无解返回 NaN */
export function rate(nper, pmt, pv, fv = 0, type = 0, guess = 0.1) {
  const due = dueFlag(type);
  if (!ok(nper, pmt, pv, fv, due) || nper <= 0) return NaN;
  // u<0 时改用终值口径，指数项始终不超过 1，不会溢出
  const f = u => {
    const r = Math.expm1(u);
    const ann = pmt * (1 + r * due);
    if (u === 0) return pv + pmt * nper + fv;
    return u > 0
      ? pv + ann * -Math.expm1(-u * nper) / r + fv * Math.exp(-u * nper)
      : pv * Math.exp(u * nper) + ann * Math.expm1(u * nper) / r + fv;
  };
  const scale = Math.abs(pv) + Math.abs(pmt) * nper + Math.abs(fv);
  return scale > 0 ? nearest(scanRoots(f, 20, scale).map(Math.expm1), guess) : NaN;
}

// ---------- 现金流 ----------

/** 净现值。flows[0] 发生在第 0 期，不折现（Excel 的 NPV 把第一笔放在第 1 期末） */
export function npv(rate, flows) {
  if (!Array.isArray(flows) || !flows.length || !ok(rate, ...flows) || rate <= -1) return NaN;
  let sum = 0;
  for (let i = flows.length - 1; i >= 0; i--) sum = sum / (1 + rate) + flows[i];
  return sum;
}

// 在给定时点（期数或年）上的全部内部收益率
function allRates(times, amounts) {
  const items = times.map((t, i) => ({ t, a: amounts[i] })).filter(x => x.a !== 0).sort((x, y) => x.t - y.t);
  if (!items.some(x => x.a > 0) || !items.some(x => x.a < 0)) return [];
  const t0 = items[0].t, t1 = items[items.length - 1].t;
  if (!(t1 > t0)) return [];
  const f = u => {
    const ref = u >= 0 ? t0 : t1;
    let s = 0;
    for (const x of items) s += x.a * Math.exp(-u * (x.t - ref));
    return s;
  };
  const umax = Math.min(700, Math.max(20, 50 / (t1 - t0)));
  // 只变号一次的常规现金流有且只有一个根（笛卡尔符号法则），不必整段扫描
  const signs = items.map(x => x.a > 0);
  if (signs.filter((s, i) => i && s !== signs[i - 1]).length === 1) {
    const u = brent(f, -umax, umax, 1e-15);
    return Number.isFinite(u) ? [Math.expm1(u)] : [];
  }
  return scanRoots(f, umax, items.reduce((s, x) => s + Math.abs(x.a), 0)).map(Math.expm1);
}

/** 所有内部收益率（现金流多次变号时可能不止一个），升序 */
export function irrAll(flows) {
  if (!Array.isArray(flows) || !ok(...flows)) return [];
  return allRates(flows.map((_, i) => i), flows);
}

/** 内部收益率（每期）；无解返回 NaN，多解时取最接近 guess 的 */
export function irr(flows, guess = 0.1) {
  return nearest(irrAll(flows), guess);
}

/** 不定期现金流的年化内部收益率，按实际天数 / 365，与 Excel XIRR 同口径 */
export function xirr(items, guess = 0.1) {
  if (!Array.isArray(items) || items.length < 2) return NaN;
  const days = items.map(x => dayNumber(x?.date));
  const amounts = items.map(x => x?.amount);
  if (!ok(...days, ...amounts)) return NaN;
  const base = Math.min(...days);
  return nearest(allRates(days.map(d => (d - base) / 365), amounts), guess);
}

/** 按 rate 折现不定期现金流到最早一天，与 Excel XNPV 同口径（Excel 以第一行为基准日） */
export function xnpv(rate, items) {
  if (!Array.isArray(items) || !items.length || !(rate > -1)) return NaN;
  const days = items.map(x => dayNumber(x?.date));
  if (!ok(...days, ...items.map(x => x?.amount))) return NaN;
  const base = Math.min(...days);
  return items.reduce((s, x, i) => s + x.amount * (1 + rate) ** (-(days[i] - base) / 365), 0);
}

/** 修正内部收益率：流出按 financeRate 融资，流入按 reinvestRate 再投资 */
export function mirr(flows, financeRate, reinvestRate = financeRate) {
  if (!Array.isArray(flows) || flows.length < 2 || !ok(financeRate, reinvestRate, ...flows)) return NaN;
  const n = flows.length - 1;
  const out = npv(financeRate, flows.map(x => Math.min(x, 0)));
  const back = npv(reinvestRate, flows.map(x => Math.max(x, 0))) * (1 + reinvestRate) ** n;
  return out < 0 && back > 0 ? (back / -out) ** (1 / n) - 1 : NaN;
}

// ---------- 利率换算 ----------

/** 名义年利率 → 实际年利率；m 是每年计息次数，Infinity 为连续复利 */
export function ear(nominalRate, m = 12) {
  if (!ok(nominalRate) || !(m > 0)) return NaN;
  return m === Infinity ? Math.expm1(nominalRate) : Math.expm1(m * Math.log1p(nominalRate / m));
}

/** 实际年利率 → 名义年利率 */
export function nominal(effective, m = 12) {
  if (!ok(effective) || !(m > 0) || effective <= -1) return NaN;
  return m === Infinity ? Math.log1p(effective) : m * Math.expm1(Math.log1p(effective) / m);
}

/** 名义年利率在两种计息频率之间互换；频率取 Infinity 表示连续复利 */
export function convertRate(value, from, to) {
  return nominal(ear(value, from), to);
}

/** 剔除通胀后的实际收益率 */
export function realRate(nominalRate, inflation) {
  return ok(nominalRate, inflation) && inflation > -1 ? (1 + nominalRate) / (1 + inflation) - 1 : NaN;
}

/** 年复合增长率 */
export function cagr(begin, end, years) {
  return ok(begin, end, years) && begin > 0 && end >= 0 && years > 0 ? (end / begin) ** (1 / years) - 1 : NaN;
}

/** 按年利率 r 复利，变成 times 倍需要的年数（精确值） */
export function doubling(r, times = 2) {
  return ok(r, times) && r > 0 && times > 0 ? Math.log(times) / Math.log1p(r) : NaN;
}

/** 72 法则估算的翻倍年数 */
export function rule72(r) {
  return ok(r) && r > 0 ? 0.72 / r : NaN;
}

/** 未来一笔钱折成今天的购买力 */
export function realValue(amount, inflation, years) {
  return ok(amount, inflation, years) && inflation > -1 ? amount / (1 + inflation) ** years : NaN;
}

/** 今天的开销在 years 年后要花多少钱 */
export function futureCost(amount, inflation, years) {
  return ok(amount, inflation, years) && inflation > -1 ? amount * (1 + inflation) ** years : NaN;
}

// ---------- 储蓄与定投 ----------

/**
 * 本金 + 每月投入的复利增长。
 * annual 是年化收益率（实际年利率），月利率 = (1+annual)^(1/12) − 1；compounding:'nominal' 时改用 annual/12。
 * step 是每月投入额逐年递增的比例。
 */
export function grow(input) {
  const { initial = 0, monthly = 0, annual, years, timing = 'end', inflation = 0, step = 0, compounding = 'effective' } = input ?? {};
  const due = dueFlag(timing);
  const n = Math.round(years * 12);
  if (!ok(initial, monthly, annual, years, inflation, step, due) || annual <= -1 || inflation <= -1 || n < 0 || n > 2400) {
    return { final: NaN, contributed: NaN, interest: NaN, real: NaN, series: [] };
  }
  const i = compounding === 'nominal' ? annual / 12 : (1 + annual) ** (1 / 12) - 1;
  let value = initial, contributed = initial;
  const row = m => ({ m, year: m / 12, value, contributed, interest: value - contributed, real: value / (1 + inflation) ** (m / 12) });
  const series = [row(0)];
  for (let m = 1; m <= n; m++) {
    const add = monthly * (1 + step) ** Math.floor((m - 1) / 12);
    value = due ? (value + add) * (1 + i) : value * (1 + i) + add;
    contributed += add;
    series.push(row(m));
  }
  const last = series[n];
  return { final: last.value, contributed, interest: last.interest, real: last.real, series };
}

/**
 * 用一段价格做定额定投，并与“第一天一次性买入同样总额”比较。
 * every 是间隔期数；fee 是费率（从投入额里扣）；给出 dates 时计算年化（XIRR）。
 */
export function dca(input) {
  const { prices, amount, every = 1, fee = 0, dates } = input ?? {};
  const bad = { invested: NaN, shares: NaN, value: NaN, profit: NaN, ret: NaN, avgCost: NaN, avgPrice: NaN, annual: NaN, times: 0, series: [], lump: { shares: NaN, value: NaN, ret: NaN } };
  if (!Array.isArray(prices) || !ok(amount, every, fee) || amount <= 0 || every < 1 || fee < 0 || fee >= 1) return bad;
  const usable = prices.map(p => Number.isFinite(p) && p > 0);
  if (!usable.includes(true)) return bad;
  const gap = Math.round(every);
  let shares = 0, invested = 0, times = 0, priceSum = 0, last = NaN, wait = 0;
  const series = [], flows = [];
  prices.forEach((p, i) => {
    if (usable[i]) {
      last = p;
      // 价格缺失的那期顺延到下一个有价格的日子
      if (wait <= 0) {
        shares += amount * (1 - fee) / p;
        invested += amount;
        priceSum += p;
        times++;
        wait = gap;
        if (dates) flows.push({ date: dates[i], amount: -amount });
      }
    }
    wait--;
    if (shares > 0) series.push({ i, date: dates?.[i], price: last, shares, invested, value: shares * last, avgCost: invested / shares });
  });
  const value = shares * last;
  const first = prices[usable.indexOf(true)];
  const lumpShares = invested * (1 - fee) / first;
  return {
    invested, shares, value, times,
    profit: value - invested,
    ret: value / invested - 1,
    avgCost: invested / shares,
    avgPrice: priceSum / times,
    annual: dates ? xirr([...flows, { date: dates[prices.length - 1], amount: value }]) : NaN,
    series,
    lump: { shares: lumpShares, value: lumpShares * last, ret: lumpShares * last / invested - 1 },
  };
}

/**
 * 财务自由测算，全部按今天的购买力计。
 * expense 年支出；saving 年储蓄（也可给 income，用收入减支出）；swr 是安全提取率。
 */
export function fire(input) {
  const { expense, assets = 0, saving, income, rate: annual, inflation = 0, swr = 0.04, age, maxYears = 100 } = input ?? {};
  const save = saving ?? (Number.isFinite(income) ? income - expense : NaN);
  if (!ok(expense, assets, save, annual, inflation, swr) || expense < 0 || swr <= 0 || annual <= -1 || inflation <= -1) {
    return { target: NaN, years: NaN, age: NaN, realRate: NaN, gap: NaN, savingsRate: NaN, passive: NaN, series: [] };
  }
  const r = realRate(annual, inflation);
  const target = expense / swr;
  let years = assets >= target ? 0 : nper(r, save, assets, -target);
  if (!(years >= 0)) years = NaN;
  const series = [];
  const end = Math.min(maxYears, 200, Number.isFinite(years) ? Math.ceil(years) + 10 : Infinity);
  for (let y = 0, a = assets; y <= end; y++, a = a * (1 + r) + save) {
    series.push({ year: y, age: Number.isFinite(age) ? age + y : NaN, assets: a, target, passive: a * swr });
  }
  return {
    target, years, series,
    age: Number.isFinite(age) ? age + years : NaN,
    realRate: r,
    gap: Math.max(0, target - assets),
    savingsRate: save + expense > 0 ? save / (save + expense) : NaN,
    passive: assets * swr,
  };
}

// ---------- 贷款 ----------

// 加极小量是为了让 1.005 这类二进制存不准的“半分”按四舍五入进位
const roundTo = dp => {
  const k = 10 ** dp;
  return x => Math.round(x * k + 1e-7) / k;
};

/**
 * 还款计划。
 * method：'annuity' 等额本息、'principal' 等额本金、'interest' 先息后本。
 * startDate 是放款日，第 n 期在其后 n 个月；若已知首个还款日，传 firstDate。
 * prepay：[{month, amount, mode}]，month 是第几期（或 'YYYY-MM'），在当期正常还款之后归还 amount 本金；
 *   mode 'shorten' 缩短年限、月供不变，'reduce' 减少月供、期限不变。
 * 每行 payment = principal + interest，不含提前还款，提前还款单列在 prepay。金额逐期四舍五入到分，尾差并入最后一期。
 */
export function loan(input) {
  const { principal, rate: annual, months, method = 'annuity', startDate, firstDate, prepay = [], dp = 2 } = input ?? {};
  const n = Math.round(months), round = roundTo(dp);
  if (!ok(principal, annual, months) || !(round(principal) > 0) || annual < 0 || n < 1 || n > 1200 || !['annuity', 'principal', 'interest'].includes(method)) {
    return { rows: [], totalInterest: NaN, totalPaid: NaN, months: 0, firstPayment: NaN, lastPayment: NaN, prepaid: NaN, savedInterest: NaN, savedMonths: NaN };
  }
  const i = annual / 12;
  const first = dayNumber(firstDate), start = dayNumber(startDate);
  const dateOf = k => dayString(Number.isFinite(first) ? shiftMonths(first, k - 1) : shiftMonths(start, k));
  const extra = new Map();
  for (const p of Array.isArray(prepay) ? prepay : []) {
    if (!(p?.amount > 0)) continue;
    const k = periodOf(p.month, dateOf, n);
    if (k) extra.set(k, [...(extra.get(k) ?? []), p]);
  }

  const level = (balance, left) => round(-pmt(i, left, balance));
  let balance = round(principal), payment = level(balance, n), share = round(balance / n);
  let totalInterest = 0, prepaid = 0;
  const rows = [];
  for (let k = 1; k <= n && balance > 0; k++) {
    const interest = round(balance * i);
    let part = method === 'annuity' ? round(payment - interest) : method === 'principal' ? share : 0;
    if (k === n || part > balance) part = balance;
    balance = round(balance - part);
    totalInterest = round(totalInterest + interest);
    let early = 0;
    for (const p of extra.get(k) ?? []) {
      const pay = Math.min(round(p.amount), balance);
      if (!(pay > 0)) continue;
      balance = round(balance - pay);
      early = round(early + pay);
      if (p.mode === 'reduce' && k < n) {
        payment = level(balance, n - k);
        share = round(balance / (n - k));
      }
    }
    prepaid = round(prepaid + early);
    rows.push({ n: k, date: dateOf(k), payment: round(part + interest), principal: part, interest, balance, prepay: early, cumInterest: totalInterest });
  }
  const base = prepaid > 0 ? loan({ principal, rate: annual, months, method, dp }) : null;
  return {
    rows,
    totalInterest,
    totalPaid: round(round(principal) + totalInterest),
    months: rows.length,
    firstPayment: rows[0].payment,
    lastPayment: rows[rows.length - 1].payment,
    prepaid,
    savedInterest: base ? round(base.totalInterest - totalInterest) : 0,
    savedMonths: base ? base.months - rows.length : 0,
  };
}

function periodOf(month, dateOf, n) {
  if (typeof month === 'number' || /^\d{1,4}$/.test(month)) {
    const k = Math.round(+month);
    return k >= 1 && k <= n ? k : 0;
  }
  const ym = /^(\d{4})-(\d{1,2})/.exec(String(month ?? ''));
  if (!ym) return 0;
  const key = `${ym[1]}-${ym[2].padStart(2, '0')}`;
  for (let k = 1; k <= n; k++) if (dateOf(k).slice(0, 7) === key) return k;
  return 0;
}

/** 两个贷款方案对比；差额都是 a − b */
export function compareLoans(a, b) {
  const x = loan(a), y = loan(b);
  let crossover = NaN, cumCrossover = NaN, cum = 0;
  if (x.rows.length && y.rows.length) {
    const total = r => (r ? r.payment + r.prepay : 0);
    const lead = Math.sign(total(x.rows[0]) - total(y.rows[0]));
    for (let i = 0; i < Math.max(x.rows.length, y.rows.length); i++) {
      const gap = total(x.rows[i]) - total(y.rows[i]);
      cum += gap;
      if (Number.isNaN(crossover) && lead && Math.sign(gap) === -lead) crossover = i + 1;
      if (Number.isNaN(cumCrossover) && lead && Math.sign(Math.round(cum * 100)) === -lead) cumCrossover = i + 1;
    }
  }
  return {
    a: x, b: y,
    interestDiff: x.totalInterest - y.totalInterest,
    paidDiff: x.totalPaid - y.totalPaid,
    monthsDiff: x.months - y.months,
    firstPaymentDiff: x.firstPayment - y.firstPayment,
    crossover, cumCrossover,
  };
}

/** 组合贷：公积金 fund 与商贷 commercial 分别按 loan() 的参数给出，逐期合并 */
export function mixedLoan(input) {
  const { fund, commercial, startDate, firstDate } = input ?? {};
  const f = loan({ startDate, firstDate, ...fund }), c = loan({ startDate, firstDate, ...commercial });
  const parts = [f, c].filter(x => x.rows.length);
  const round = roundTo(2);
  const sum = (list, key) => round(list.reduce((s, r) => s + (r?.[key] ?? 0), 0));
  const rows = [];
  const count = Math.max(0, ...parts.map(p => p.rows.length));
  for (let k = 0; k < count; k++) {
    const list = parts.map(p => p.rows[k]);
    rows.push({
      n: k + 1,
      date: list.find(Boolean).date,
      payment: sum(list, 'payment'), principal: sum(list, 'principal'), interest: sum(list, 'interest'),
      balance: sum(list, 'balance'), prepay: sum(list, 'prepay'),
      fundPayment: f.rows[k]?.payment ?? 0, commercialPayment: c.rows[k]?.payment ?? 0,
    });
  }
  return {
    fund: f, commercial: c, rows, months: count,
    totalInterest: parts.length ? sum(parts, 'totalInterest') : NaN,
    totalPaid: parts.length ? sum(parts, 'totalPaid') : NaN,
    firstPayment: rows[0]?.payment ?? NaN,
  };
}

/**
 * 分期手续费折算真实年利率。feeRate 是每期手续费率（按最初本金收），upfrontRate 是一次性收取的费率。
 * 本金逐期归还而手续费不减，所以真实利率接近名义费率的两倍。
 */
export function flatRateApr(input) {
  const { principal = 1, months, feeRate = 0, upfrontRate = 0 } = input ?? {};
  if (!ok(principal, months, feeRate, upfrontRate) || principal <= 0 || months < 1 || feeRate < 0 || upfrontRate < 0 || upfrontRate >= 1) {
    return { apr: NaN, ear: NaN, monthly: NaN, flat: NaN, payment: NaN, totalFee: NaN, totalPaid: NaN };
  }
  const payment = principal / months + principal * feeRate;
  const totalFee = principal * (feeRate * months + upfrontRate);
  const monthly = totalFee === 0 ? 0 : rate(months, -payment, principal * (1 - upfrontRate), 0, 0, 0.01);
  return { apr: monthly * 12, ear: ear(monthly * 12, 12), monthly, flat: totalFee / principal / months * 12, payment, totalFee, totalPaid: principal + totalFee };
}

// ---------- 交易 ----------

/** 凯利公式：胜率 p，赢时赚 b、输时亏 a（都以下注额为 1）。f<0 表示不该下注 */
export function kelly(input) {
  const { p, b, a = 1 } = input ?? {};
  if (!ok(p, b, a) || p < 0 || p > 1 || b <= 0 || a <= 0) return { f: NaN, half: NaN, quarter: NaN, edge: NaN, growth: NaN };
  const f = p / a - (1 - p) / b;
  const bet = Math.max(0, f);
  const growth = (p ? p * Math.log1p(b * bet) : 0) + (p < 1 ? (1 - p) * Math.log1p(-a * bet) : 0);
  return { f, half: f / 2, quarter: f / 4, edge: p * b - (1 - p) * a, growth };
}

/** 按单笔风险定仓位。lot 是最小交易单位（A 股 100），mult 是合约乘数，maxPct 是单一持仓占比上限 */
export function positionSize(input) {
  const { equity, riskPct, entry, stop, lot = 1, mult = 1, target, maxPct = Infinity } = input ?? {};
  const perUnit = Math.abs(entry - stop) * mult;
  if (!ok(equity, riskPct, entry, stop, lot, mult) || equity <= 0 || riskPct < 0 || entry <= 0 || lot <= 0 || !(perUnit > 0)) {
    return { qty: NaN, riskAmount: NaN, perUnit: NaN, notional: NaN, weight: NaN, actualRisk: NaN, actualRiskPct: NaN, side: '', rr: NaN };
  }
  const riskAmount = equity * riskPct;
  const raw = Math.min(riskAmount / perUnit, equity * maxPct / (entry * mult));
  const qty = Math.floor(raw / lot + 1e-9) * lot;
  const side = entry > stop ? 'long' : 'short';
  return {
    qty, riskAmount, perUnit, side,
    notional: qty * entry * mult,
    weight: qty * entry * mult / equity,
    actualRisk: qty * perUnit,
    actualRiskPct: qty * perUnit / equity,
    rr: Number.isFinite(target) ? (side === 'long' ? target - entry : entry - target) * mult / perUnit : NaN,
  };
}

/**
 * 计入费用后的保本价。feeRate 双边佣金率，minFee 每笔最低佣金，otherRate 双边其他费率（过户费等），
 * taxRate 只在卖出时收（印花税）。side 为 'short' 时先卖后买。
 */
export function breakeven(input) {
  const { entry, qty = 1, side = 'long', feeRate = 0, minFee = 0, otherRate = 0, taxRate = 0 } = input ?? {};
  if (!ok(entry, qty, feeRate, minFee, otherRate, taxRate) || entry <= 0 || qty <= 0 || !['long', 'short'].includes(side)) {
    return { price: NaN, pct: NaN, fees: NaN };
  }
  const fee = (amt, selling) => Math.max(feeRate * amt, minFee) + otherRate * amt + (selling ? taxRate * amt : 0);
  const open = entry * qty;
  // 平仓金额 x 满足 盈亏 = 0；佣金有最低收费，两种情形各解一次，取自洽的那个
  const s = side === 'long' ? 1 : -1;
  const other = otherRate + (s > 0 ? taxRate : 0);
  const need = open + s * fee(open, s < 0);
  let x = need / (1 - s * (feeRate + other));
  if (feeRate * x < minFee) x = (need + s * minFee) / (1 - s * other);
  if (!(x > 0)) return { price: NaN, pct: NaN, fees: NaN };
  return { price: x / qty, pct: x / open - 1, fees: fee(open, s < 0) + fee(x, s > 0) };
}

/** 亏损 loss（0.2 = 亏 20%）之后，涨多少才能回本 */
export function recoveryGain(loss) {
  return ok(loss) && loss >= 0 && loss < 1 ? 1 / (1 - loss) - 1 : NaN;
}

/**
 * 逐仓强平价。维持保证金按标记价计：保证金 + 浮动盈亏 = mmr × 标记价 × 数量。
 * extra 是每单位持仓追加的保证金。忽略手续费和资金费率，实际强平价以交易所为准。
 */
export function liquidation(input) {
  const { side = 'long', entry, leverage, mmr = 0.005, extra = 0 } = input ?? {};
  if (!ok(entry, leverage, mmr, extra) || entry <= 0 || leverage <= 0 || mmr < 0 || mmr >= 1 || extra < 0 || !['long', 'short'].includes(side)) {
    return { price: NaN, movePct: NaN, margin: NaN, bankruptcy: NaN };
  }
  const margin = entry / leverage + extra;
  const s = side === 'long' ? 1 : -1;
  const bankruptcy = Math.max(0, entry - s * margin);
  const price = Math.max(0, (entry - s * margin) / (1 - s * mmr));
  return { price, movePct: price / entry - 1, margin, bankruptcy };
}

// ---------- 期货与外汇 ----------

const yearsOf = (T, days, basis) => (Number.isFinite(T) ? T : days / basis);

/** 持有成本定价：F = S·e^((r+storage−q)T)，连续复利；T 为年，或给 days（按 365 天） */
export function carryCost(input) {
  const { spot, futures, T, days, r = 0, q = 0, storage = 0 } = input ?? {};
  const t = yearsOf(T, days, 365);
  if (!ok(spot, t, r, q, storage) || spot <= 0 || t < 0) {
    return { fair: NaN, basis: NaN, basisPct: NaN, annualBasis: NaN, impliedRepo: NaN, mispricing: NaN };
  }
  const fair = spot * Math.exp((r + storage - q) * t);
  const known = futures > 0;
  const basis = known ? futures - spot : NaN;
  return {
    fair, basis,
    basisPct: basis / spot,
    annualBasis: t > 0 ? basis / spot / t : NaN,
    impliedRepo: known && t > 0 ? Math.log(futures / spot) / t + q - storage : NaN,
    mispricing: known ? futures - fair : NaN,
  };
}

/**
 * 抛补利率平价的远期汇率。spot 是 1 单位外币折多少本币，rd 本币利率，rf 外币利率。
 * 默认单利、按 360 天；comp:'cont' 为连续复利。
 */
export function forwardFx(input) {
  const { spot, rd, rf, T, days, basis = 360, comp = 'simple' } = input ?? {};
  const t = yearsOf(T, days, basis);
  if (!ok(spot, rd, rf, t) || spot <= 0 || t < 0) return { forward: NaN, points: NaN, premium: NaN };
  const forward = comp === 'cont' ? spot * Math.exp((rd - rf) * t) : spot * (1 + rd * t) / (1 + rf * t);
  return { forward, points: forward - spot, premium: t > 0 ? (forward / spot - 1) / t : NaN };
}

/** 点值。units 默认一标准手；toAccount 是 1 单位报价货币折多少账户货币 */
export function pip(input) {
  const { lots = 1, size = 100000, pipSize = 0.0001, toAccount = 1, pips = 1, price } = input ?? {};
  if (!ok(lots, size, pipSize, toAccount, pips)) return { value: NaN, quote: NaN, total: NaN, notional: NaN };
  const quote = lots * size * pipSize;
  return { value: quote * toAccount, quote, total: quote * toAccount * pips, notional: ok(price) ? lots * size * price * toAccount : NaN };
}
