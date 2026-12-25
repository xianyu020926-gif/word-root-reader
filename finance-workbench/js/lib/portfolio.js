// 组合核算：从交易流水推出持仓、现金、平仓盈亏、每日净值和收益率。纯函数，非法输入返回空或 NaN。
//
// 口径
// · 按日期排序，同一天保持录入顺序；只有拆股提到当天最前，因为除权日开盘即生效。
// · 买入的费、税计入成本，卖出的费、税从所得里扣，所以 realized 已经是净额。
// · 卖出超过持仓视为做空：qty 和 cost 为负、avgCost 为正，浮动盈亏统一是 qty×现价 − cost，并在 warnings 里提示。
// · 一个组合从头到尾没有入金记录时，每天收盘后的现金缺口视为当天自动转入（totals.implicit）。
//   只记买卖的用户因此不会看到负现金，收益率也有了分母。只要有过一笔入金，就不再自动补，现金可以为负（融资）。
// · 流水里有多个 portfolioId 时逐个组合核算再合并，"全部"恒等于各组合之和。

const DAY = 86400000;
const TYPES = new Set(['buy', 'sell', 'dividend', 'split', 'deposit', 'withdraw', 'fee', 'interest']);
const TYPE_NAME = { buy: '买入', sell: '卖出', dividend: '分红', split: '拆股', deposit: '入金', withdraw: '出金', fee: '费用', interest: '利息' };
const isNum = Number.isFinite;

// Number(null) 和 Number('') 都是 0，缺失值要先挡掉
function toNum(v) {
  if (v === null || v === undefined || v === '') return NaN;
  const n = typeof v === 'string' ? Number(v.replace(/[,，\s]/g, '')) : Number(v);
  return isNum(n) ? n : NaN;
}
const orZero = v => { const n = toNum(v); return isNum(n) ? n : 0; };

const dayMs = d => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
const dayStr = ms => new Date(ms).toISOString().slice(0, 10);
const daysApart = (a, b) => Math.round((dayMs(b) - dayMs(a)) / DAY);
const isDate = d => typeof d === 'string' && /^(19|20|21)\d\d-\d\d-\d\d$/.test(d) && dayStr(dayMs(d)) === d;
const byDate = (a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0);

const bump = (map, key, x) => map.set(key, (map.get(key) || 0) + x);
const clean = x => (Math.abs(x) < 1e-8 ? 0 : x);
const toObject = map => Object.fromEntries([...map].map(([k, v]) => [k, clean(v)]));

/* ───────────── 流水规整 ───────────── */

function readOne(tx, i, currency) {
  const type = tx?.type;
  const date = typeof tx?.date === 'string' ? tx.date.slice(0, 10) : '';
  const symbol = String(tx?.symbol ?? '').trim();
  const bad = why => ({ error: { kind: 'invalid', id: tx?.id, date, symbol, text: `${[date, TYPE_NAME[type], symbol].filter(Boolean).join(' ') || `第 ${i + 1} 条记录`}：${why}，已忽略` } });
  if (!TYPES.has(type)) return bad('交易类型无法识别');
  if (!isDate(date)) return bad('日期无效');

  const it = {
    i, id: tx.id, type, date, symbol, pf: tx.portfolioId ?? '', order: type === 'split' ? 0 : 1,
    currency: String(tx.currency || currency).trim().toUpperCase(),
    qty: Math.abs(toNum(tx.qty)), price: toNum(tx.price), amount: toNum(tx.amount), ratio: toNum(tx.ratio),
    charge: orZero(tx.fee) + orZero(tx.tax),
  };
  if (type === 'split') return symbol && it.ratio > 0 ? it : bad('缺少代码或拆分比例');
  if (type === 'buy' || type === 'sell') {
    // 基金常只有金额和其中一项，缺的那项由金额倒推
    if (!isNum(it.price) && it.qty > 0) it.price = Math.abs(it.amount) / it.qty;
    if (!(it.qty > 0) && it.price > 0) it.qty = Math.abs(it.amount) / it.price;
    return symbol && it.qty > 0 && isNum(it.price) ? it : bad('缺少代码、数量或价格');
  }
  if (type === 'fee' && !isNum(it.amount) && it.charge) { it.amount = it.charge; it.charge = 0; }
  if (type === 'dividend' && !isNum(it.amount)) it.amount = it.qty * it.price;
  if (!isNum(it.amount)) return bad('缺少金额');
  // 分红和利息允许负数（做空方支付股息、融资利息）；其余三类方向由类型决定
  if (type !== 'dividend' && type !== 'interest') it.amount = Math.abs(it.amount);
  return it;
}

function normalize(transactions, currency) {
  const items = [], warnings = [];
  (Array.isArray(transactions) ? transactions : []).forEach((tx, i) => {
    const it = readOne(tx, i, currency);
    if (it.error) warnings.push(it.error);
    else items.push(it);
  });
  items.sort((a, b) => byDate(a, b) || a.order - b.order || a.i - b.i);
  return { items, warnings };
}

/* ───────────── 单个组合的账本，逐笔推进 ───────────── */

const TOTALS = ['deposits', 'withdrawals', 'implicit', 'dividends', 'interest', 'fees', 'tradeFees', 'realized'];

class Book {
  constructor({ method, implicit, convert }) {
    this.fifo = method === 'fifo';
    this.implicit = implicit;
    this.convert = convert;
    this.positions = new Map();
    this.open = new Set();
    this.cash = new Map();
    this.closed = [];
    this.warnings = [];
    this.totals = Object.fromEntries(TOTALS.map(k => [k, new Map()]));
    this.day = '';
    this.reset();
  }

  reset() {
    this.moneyIn = new Map();
    this.moneyOut = new Map();
    this.openingCash = new Map(this.cash);
  }

  apply(it) {
    if (it.date !== this.day) {
      this.settle();
      this.day = it.date;
    }
    const { type, currency: ccy, amount, charge } = it;
    const { totals, cash } = this;
    if (type === 'buy' || type === 'sell') {
      const dir = type === 'buy' ? 1 : -1;
      this.trade(this.find(it), dir * it.qty, it);
      bump(cash, ccy, -dir * it.qty * it.price - charge);
      bump(totals.tradeFees, ccy, charge);
    } else if (type === 'split') {
      const p = this.positions.get(it.symbol);
      if (!p) return;
      p.qty *= it.ratio;
      p.peak *= it.ratio;
      p.mark /= it.ratio;
      for (const lot of p.lots) { lot.qty *= it.ratio; lot.price /= it.ratio; }
    } else if (type === 'deposit') {
      bump(cash, ccy, amount - charge);
      bump(this.moneyIn, ccy, amount);
      bump(totals.deposits, ccy, amount);
      bump(totals.fees, ccy, charge);
    } else if (type === 'withdraw') {
      bump(cash, ccy, -amount - charge);
      bump(this.moneyOut, ccy, amount);
      bump(totals.withdrawals, ccy, amount);
      bump(totals.fees, ccy, charge);
    } else if (type === 'fee') {
      bump(cash, ccy, -amount - charge);
      bump(totals.fees, ccy, amount + charge);
      if (it.symbol) { const p = this.find(it); p.fees += this.inPositionCcy(amount + charge, it, p); }
    } else {
      const net = amount - charge;
      bump(cash, ccy, net);
      bump(type === 'dividend' ? totals.dividends : totals.interest, ccy, net);
      if (type === 'dividend' && it.symbol) { const p = this.find(it); p.dividends += this.inPositionCcy(net, it, p); }
    }
  }

  find(it) {
    let p = this.positions.get(it.symbol);
    if (!p) {
      p = { symbol: it.symbol, currency: it.currency, qty: 0, cost: 0, realized: 0, dividends: 0, fees: 0, first: '', last: '', trades: 0, lots: [], peak: 0, mark: NaN };
      this.positions.set(it.symbol, p);
    }
    return p;
  }

  /** 成交币种和持仓币种不一致时折算；没有汇率就按原数计并提示。 */
  inPositionCcy(x, it, p) {
    if (it.currency === p.currency || !x) return x;
    const y = this.convert ? this.convert(x, it.currency, p.currency, it.date) : NaN;
    if (isNum(y)) return y;
    this.warnings.push({ kind: 'currency', id: it.id, date: it.date, symbol: it.symbol, text: `${it.date} ${it.symbol}：成交币种 ${it.currency} 与持仓币种 ${p.currency} 不同且缺少汇率，按原数计入` });
    return x;
  }

  trade(p, dq, it) {
    const size = Math.abs(dq);
    const price = this.inPositionCcy(it.price, it, p), charge = this.inPositionCcy(it.charge, it, p);
    p.peak = Math.max(p.peak, Math.abs(p.qty), size);
    // 浮点残量按持仓规模判断：加密资产最小到 1e-8，几十亿股的残量又远大于它
    const eps = 1e-10 + 1e-12 * p.peak;
    const closing = p.qty * dq < 0 ? Math.min(size, Math.abs(p.qty)) : 0;
    const opening = size - closing > eps ? size - closing : 0;
    if (closing) this.reduce(p, closing, price, opening ? charge * closing / size : charge, it, eps);
    if (opening) this.extend(p, Math.sign(dq) * opening, price, closing ? charge * opening / size : charge, it);
    p.fees += charge;
    p.trades++;
    p.last = it.date;
    p.mark = price;
    if (p.qty) this.open.add(p); else this.open.delete(p);
  }

  extend(p, dq, price, charge, it) {
    if (!p.qty) p.first = it.date;
    if (dq < 0) {
      this.warnings.push({ kind: 'short', id: it.id, date: it.date, symbol: it.symbol, qty: -dq, text: `${it.date} ${it.symbol}：卖出比持仓多 ${+(-dq).toFixed(8)}，按做空处理，请确认是否漏记买入` });
    }
    const cost = dq * price + charge;
    p.qty += dq;
    p.cost += cost;
    if (this.fifo) p.lots.push({ date: it.date, qty: dq, price, cost });
  }

  reduce(p, q, price, charge, it, eps) {
    const long = p.qty > 0, held = Math.abs(p.qty);
    const settle = (openDate, part, basis, fee) => {
      const buyAmount = long ? basis : part * price + fee;
      const sellAmount = long ? part * price - fee : -basis;
      const pnl = sellAmount - buyAmount, put = long ? buyAmount : sellAmount;
      p.realized += pnl;
      p.cost -= basis;
      bump(this.totals.realized, p.currency, pnl);
      this.closed.push({
        symbol: p.symbol, currency: p.currency, side: long ? 'long' : 'short', openDate, closeDate: it.date, qty: part,
        buyAmount, sellAmount, pnl, ret: put > 0 ? pnl / put : NaN, days: daysApart(openDate, it.date),
      });
    };
    if (this.fifo) {
      let left = q, used = 0;
      while (left > eps && used < p.lots.length) {
        const lot = p.lots[used], have = Math.abs(lot.qty);
        const whole = have - left <= eps, part = whole ? have : left;
        const basis = whole ? lot.cost : lot.cost * part / have;
        settle(lot.date, part, basis, charge * part / q);
        lot.qty -= long ? part : -part;
        lot.cost -= basis;
        left -= part;
        if (whole) used++;
      }
      p.lots.splice(0, used);
    } else {
      settle(p.first, q, held - q <= eps ? p.cost : p.cost * q / held, charge);
    }
    p.qty -= long ? q : -q;
    if (Math.abs(p.qty) <= eps) { p.qty = 0; p.cost = 0; p.lots.length = 0; }
  }

  /**
   * 收盘结算：补自动转入，汇总当天外部资金。
   * late 是靠当天卖出款支付的转出——开盘时还没有这笔现金，算收益率时只能当作日末流出。
   */
  settle() {
    if (this.implicit) {
      for (const [ccy, x] of this.cash) {
        if (x >= -1e-9) continue;
        this.cash.set(ccy, 0);
        bump(this.totals.implicit, ccy, -x);
        bump(this.moneyIn, ccy, -x);
      }
    }
    const flows = [];
    for (const ccy of new Set([...this.moneyIn.keys(), ...this.moneyOut.keys()])) {
      const got = this.moneyIn.get(ccy) || 0, out = this.moneyOut.get(ccy) || 0;
      const ready = Math.max(0, this.openingCash.get(ccy) || 0) + got;
      flows.push({ ccy, flow: got - out, late: Math.max(0, out - ready) });
    }
    this.reset();
    return flows;
  }
}

/** 每个组合一本账。method 可以是 'avg' | 'fifo'，或 {组合 id: 口径}。 */
function openBooks(items, { method = 'avg', implicit = 'auto', convert }) {
  const books = new Map();
  for (const it of items) if (!books.has(it.pf)) books.set(it.pf, false);
  for (const it of items) if (it.type === 'deposit' && it.amount > 0) books.set(it.pf, true);
  for (const [pf, funded] of books) {
    books.set(pf, new Book({
      method: typeof method === 'object' && method ? method[pf] : method,
      implicit: implicit === 'auto' ? !funded : !!implicit,
      convert: typeof convert === 'function' ? convert : null,
    }));
  }
  return books;
}

/* ───────────── 持仓快照 ───────────── */

function exportPosition(parts) {
  const out = { symbol: parts[0].symbol, currency: parts[0].currency, qty: 0, cost: 0, avgCost: 0, realized: 0, dividends: 0, fees: 0, first: '', last: '', trades: 0, lots: [] };
  for (const p of parts) {
    for (const k of ['qty', 'cost', 'realized', 'dividends', 'fees', 'trades']) out[k] += p[k];
    if (p.qty && (!out.first || p.first < out.first)) out.first = p.first;
    if (p.last > out.last) out.last = p.last;
    out.lots.push(...p.lots.map(l => ({ ...l, avgCost: l.cost / l.qty })));
  }
  if (!out.first) out.first = parts.reduce((a, p) => (p.first && (!a || p.first < a) ? p.first : a), '');
  if (parts.length > 1) out.lots.sort(byDate);
  // 已清仓的均价记 0 而不是 NaN，下游按 qty×均价 估值时不会被污染
  out.avgCost = out.qty ? out.cost / out.qty : 0;
  return out;
}

/**
 * 持仓、现金与平仓记录。
 * @param {object[]} transactions 交易流水（见架构文档 transactions 集合）
 * @param {{method?: 'avg'|'fifo', asOf?: string, convert?: (x,from,to,date)=>number, implicit?: 'auto'|boolean, currency?: string}} [opts]
 * @returns {{list: object[], cash: Object<string,number>, closed: object[], warnings: object[], totals: Object<string,Object<string,number>>}}
 *   list 含已清仓的标的（qty = 0），以便汇总全部已实现盈亏；每项另有 last、trades，先进先出时还有 lots。
 *   totals 各项都是 {币种: 金额}：deposits withdrawals implicit dividends interest fees（独立费用） tradeFees（已进成本的费税） realized。
 *   恒等式（单币种）：现金 + 市值 − 净投入 = 浮动盈亏 + realized + dividends + interest − fees。
 */
export function positions(transactions, { method = 'avg', asOf, convert, implicit = 'auto', currency = 'CNY' } = {}) {
  const { items, warnings } = normalize(transactions, currency);
  const books = openBooks(items, { method, implicit, convert });
  for (const it of items) {
    if (asOf && it.date > asOf) break;
    books.get(it.pf).apply(it);
  }
  const all = [...books.values()];
  const grouped = new Map(), cash = new Map(), totals = Object.fromEntries(TOTALS.map(k => [k, new Map()]));
  for (const b of all) {
    b.settle();
    for (const p of b.positions.values()) {
      const key = `${p.symbol}\n${p.currency}`;
      if (grouped.has(key)) grouped.get(key).push(p); else grouped.set(key, [p]);
    }
    for (const [c, x] of b.cash) bump(cash, c, x);
    for (const k of TOTALS) for (const [c, x] of b.totals[k]) bump(totals[k], c, x);
  }
  const closed = all.flatMap(b => b.closed);
  if (all.length > 1) closed.sort((a, b) => (a.closeDate < b.closeDate ? -1 : a.closeDate > b.closeDate ? 1 : 0));
  return {
    list: [...grouped.values()].map(exportPosition),
    cash: toObject(cash),
    closed,
    warnings: [...warnings, ...all.flatMap(b => b.warnings)],
    totals: Object.fromEntries(TOTALS.map(k => [k, toObject(totals[k])])),
  };
}

/* ───────────── 每日净值 ───────────── */

/**
 * 从首笔交易到 to 的逐日净值（自然日，折成 base）。
 * priceAt 要返回当天的实际价格（未复权），取不到时沿用最近一次估值或成交价；convert 缺失且币种不同则为 NaN。
 * @returns {{date, value, flow, invested, open, late, cash, market}[]}
 *   flow：当天外部资金净流入（入金、自动转入为正，出金为负）。invested：累计净投入。
 *   open：前一日收盘总值，每个点自带，所以曲线切片后仍可直接交给 twr / mwr。late：靠当天卖出款支付的转出（正数）。
 */
export function equityCurve(transactions, { priceAt, convert, base, from, to, method = 'avg', implicit = 'auto' } = {}) {
  const { items } = normalize(transactions, base || 'CNY');
  if (!items.length) return [];
  const home = base || items[0].currency;
  const books = openBooks(items, { method, implicit, convert });
  const all = [...books.values()];
  const start = items[0].date;
  const begin = isDate(from) && from > start ? from : start;
  const end = isDate(to) ? to : items[items.length - 1].date;
  if (end < begin) return [];

  const rates = new Map();
  const rate = (ccy, date) => {
    if (ccy === home) return 1;
    const hit = rates.get(ccy);
    if (hit?.date === date) return hit.k;
    const now = typeof convert === 'function' ? convert(1, ccy, home, date) : NaN;
    const k = isNum(now) ? now : hit ? hit.k : NaN;
    rates.set(ccy, { date, k });
    return k;
  };
  const valueOn = date => {
    let market = 0, cash = 0;
    for (const b of all) {
      for (const p of b.open) {
        const px = typeof priceAt === 'function' ? priceAt(p.symbol, date) : NaN;
        if (isNum(px)) p.mark = px;
        market += p.qty * p.mark * rate(p.currency, date);
      }
      for (const [ccy, x] of b.cash) if (x) cash += x * rate(ccy, date);
    }
    return { market, cash, value: market + cash };
  };

  let k = 0;
  const play = date => {
    const touched = new Set();
    for (; k < items.length && items[k].date === date; k++) {
      const book = books.get(items[k].pf);
      book.apply(items[k]);
      touched.add(book);
    }
    let flow = 0, late = 0;
    for (const b of touched) for (const f of b.settle()) {
      flow += f.flow * rate(f.ccy, date);
      late += f.late * rate(f.ccy, date);
    }
    return { flow, late };
  };

  let invested = 0, open = 0;
  while (k < items.length && items[k].date < begin) invested += play(items[k].date).flow;
  if (begin > start) open = valueOn(dayStr(dayMs(begin) - DAY)).value;

  const out = [];
  for (let ms = dayMs(begin), last = dayMs(end); ms <= last; ms += DAY) {
    const date = dayStr(ms);
    const { flow, late } = k < items.length && items[k].date === date ? play(date) : { flow: 0, late: 0 };
    const { value, cash, market } = valueOn(date);
    invested += flow;
    out.push({ date, value, flow, invested, open, late, cash, market });
    open = value;
  }
  return out;
}

/* ───────────── 收益率 ───────────── */

/** 首个点之前的总值。没有 open 字段时：首日有流入且等于累计投入，说明从建仓开始；否则首点只作基数。 */
function openingValue(p) {
  if (isNum(p.open)) return p.open;
  return p.flow > 0 && (!isNum(p.invested) || Math.abs(p.invested - p.flow) <= 1e-6 * p.flow) ? 0 : NaN;
}

/**
 * 时间加权收益率，逐日连乘。外部资金按当日开盘前到账计：r = 当日收盘 ÷（前一日收盘 + 当日净流入）− 1；
 * 其中靠当天卖出款支付的转出（late）按日末流出计，否则清仓提现那天会算出 −100%。
 * 资产不到历史峰值万分之一的日子不计收益，免得提现后剩下的零钱把整条曲线带偏。
 * @returns {{total, annual, days, series: {date, r, day, nav}[]}} r 为累计收益率，day 为当日收益率，nav = 1 + r；不足一天时 annual 为 NaN
 */
export function twr(curve) {
  const points = Array.isArray(curve) ? curve.filter(p => p && isNum(p.value)) : [];
  if (!points.length) return { total: NaN, annual: NaN, days: 0, series: [] };
  let nav = 1, prev = openingValue(points[0]), peak = 0;
  const series = points.map((p, i) => {
    const flow = orZero(p.flow), late = orZero(p.late);
    const open = i && isNum(p.open) ? p.open : prev;
    const start = open + flow + late;
    let day = 0;
    if (start > 0 && start > peak * 1e-4) day = (p.value + late) / start - 1;
    else if (open > 0 && flow < 0) day = (p.value - flow) / open - 1;
    if (!isNum(day)) day = 0;
    day = Math.max(-1, day);
    peak = Math.max(peak, start || 0, p.value);
    nav *= 1 + day;
    prev = p.value;
    return { date: p.date, r: nav - 1, day, nav };
  });
  const days = isDate(points[0].date) ? daysApart(points[0].date, points[points.length - 1].date) : points.length - 1;
  return { total: nav - 1, annual: days > 0 ? Math.pow(nav, 365 / days) - 1 : NaN, days, series };
}

/** 解 Σ amount·(1+r)^(−days/365) = 0。令 x = ln(1+r)，从 0 向两侧找最近的变号区间再二分。 */
function solveRate(flows) {
  const f = x => {
    // 提出最大的指数项，只看符号，避免极端利率下溢出
    let top = -Infinity;
    for (const c of flows) top = Math.max(top, -x * c.years);
    let s = 0;
    for (const c of flows) s += c.amount * Math.exp(-x * c.years - top);
    return s;
  };
  const f0 = f(0);
  if (f0 === 0) return 0;
  let best = NaN;
  for (const side of [1, -1]) {
    let a = 0, fa = f0;
    for (let b = 0.05 * side; Math.abs(b) < 2000; b *= 1.35) {
      const fb = f(b);
      if (fa * fb <= 0) {
        let lo = a, hi = b, flo = fa;
        for (let i = 0; i < 200 && Math.abs(hi - lo) > 1e-15 * Math.max(1, Math.abs(lo)); i++) {
          const mid = (lo + hi) / 2, fm = f(mid);
          if (flo * fm <= 0) hi = mid; else { lo = mid; flo = fm; }
        }
        const x = (lo + hi) / 2;
        if (!(Math.abs(x) >= Math.abs(best))) best = x;
        break;
      }
      a = b; fa = fb;
    }
  }
  return Math.expm1(best);
}

function moneyFlows(curve) {
  const points = Array.isArray(curve) ? curve.filter(p => p && isNum(p.value) && isDate(p.date)) : [];
  if (points.length < 2) return null;
  const first = points[0], last = points[points.length - 1], open = openingValue(first);
  const flows = [{ date: first.date, amount: isNum(open) ? -(open + orZero(first.flow)) : -first.value }];
  for (const p of points.slice(1)) if (orZero(p.flow)) flows.push({ date: p.date, amount: -p.flow });
  flows.push({ date: last.date, amount: last.value });
  return { flows: flows.map(f => ({ ...f, years: daysApart(first.date, f.date) / 365 })), years: daysApart(first.date, last.date) / 365 };
}

/**
 * 资金加权年化收益率（XIRR，实际天数 / 365）：外部资金进出 + 期末总值。
 * 期末归零返回 −1；全程没有投入或同一天内开始并结束时返回 NaN。不足一年时年化值会很夸张，展示用 mwrPeriod 更合适。
 */
export function mwr(curve) {
  const m = moneyFlows(curve);
  if (!m || !(m.years > 0)) return NaN;
  const hasOut = m.flows.some(f => f.amount > 0), hasIn = m.flows.some(f => f.amount < 0);
  if (!hasIn) return NaN;
  if (!hasOut) return m.flows[m.flows.length - 1].amount === 0 ? -1 : NaN;
  return solveRate(m.flows);
}

/** 资金加权收益率，折回整个区间（未年化）。 */
export function mwrPeriod(curve) {
  const r = mwr(curve);
  return isNum(r) ? Math.pow(1 + r, moneyFlows(curve).years) - 1 : NaN;
}

/** 把同样的资金进出投到基准上。levelAt(date) 返回基准点位；取不到时沿用前值。返回 [{date, value}]。 */
export function mirror(curve, levelAt) {
  if (!Array.isArray(curve) || !curve.length || typeof levelAt !== 'function') return [];
  let units = NaN, level = NaN;
  return curve.map((p, i) => {
    const now = levelAt(p.date), before = level;
    if (isNum(now)) level = now;
    // 流入按前一日点位买入，与 twr 的"开盘前到账"一致
    const entry = isNum(before) ? before : level;
    const put = i ? orZero(p.flow) : (isNum(openingValue(p)) ? openingValue(p) + orZero(p.flow) : p.value);
    units = (i ? units : 0) + put / entry;
    return { date: p.date, value: units * level };
  });
}

/* ───────────── 归因、暴露、分红 ───────────── */

function sectorTable(x) {
  const rows = Array.isArray(x) ? x : Object.entries(x && typeof x === 'object' ? x : {}).map(([sector, v]) => ({ sector, ...v }));
  const out = new Map();
  for (const r of rows) {
    const key = String(r?.sector ?? r?.key ?? '') || '未分类';
    const w = orZero(r?.weight), ret = toNum(r?.ret);
    const cur = out.get(key) ?? { w: 0, sum: 0, plain: NaN };
    out.set(key, { w: cur.w + w, sum: cur.sum + (w ? w * ret : 0), plain: isNum(ret) ? ret : cur.plain });
  }
  return out;
}

const REST = '现金及其他';

/**
 * Brinson–Fachler 归因。port / bench 为 [{sector, weight, ret}] 或 {行业: {weight, ret}}，权重是占总资产的小数。
 * 配置 (wp−wb)(rb−Rb)，选股 wb(rp−rb)，交互 (wp−wb)(rp−rb)，各行之和恰为 组合收益 − 基准收益。
 * 权重不足 1 的部分补成「现金及其他」、收益 0，否则对不上总账。只有一侧持有的行业，缺失的收益取另一侧的值：
 * 组合买了基准没有的行业，全部算作配置效应。
 * @returns {{sector, wp, wb, rp, rb, allocation, selection, interaction, total}[]}
 */
export function brinson({ port, bench } = {}) {
  const P = sectorTable(port), B = sectorTable(bench);
  if (!P.size || !B.size) return [];
  for (const side of [P, B]) {
    const rest = 1 - [...side.values()].reduce((s, r) => s + r.w, 0);
    if (Math.abs(rest) > 1e-9) {
      const cur = side.get(REST) ?? { w: 0, sum: 0, plain: 0 };
      side.set(REST, { w: cur.w + rest, sum: cur.sum, plain: 0 });
    }
  }
  const retOf = r => (r?.w ? r.sum / r.w : r?.plain ?? NaN);
  const Rb = [...B.values()].reduce((s, r) => s + r.sum, 0);
  return [...new Set([...P.keys(), ...B.keys()])].map(sector => {
    const p = P.get(sector), b = B.get(sector), wp = p?.w ?? 0, wb = b?.w ?? 0;
    let rp = retOf(p), rb = retOf(b);
    if (!wp && !isNum(rp)) rp = wb ? rb : 0;
    if (!wb && !isNum(rb)) rb = rp;
    const allocation = (wp - wb) * (rb - Rb), selection = wb * (rp - rb), interaction = (wp - wb) * (rp - rb);
    return { sector, wp, wb, rp, rb, allocation, selection, interaction, total: allocation + selection + interaction };
  });
}

const valueOf = p => {
  const v = toNum(p?.marketValue ?? p?.value);
  return isNum(v) ? v : toNum(p?.qty) * toNum(p?.price);
};

/**
 * 按字段汇总敞口，从大到小。key 是字段名（sector / type / currency / symbol …）或取值函数。
 * weight 的分母默认是 Σ|市值|（只做多时就是总市值），也可以传 total（例如含现金的总资产）。
 */
export function exposures(list, key = 'sector', total) {
  const sums = new Map();
  let gross = 0;
  for (const p of Array.isArray(list) ? list : []) {
    const v = valueOf(p);
    if (!isNum(v)) continue;
    const k = (typeof key === 'function' ? key(p) : p[key]) || '未分类';
    bump(sums, k, v);
    gross += Math.abs(v);
  }
  const base = total > 0 ? total : gross;
  return [...sums].map(([k, value]) => ({ key: k, value, weight: base > 0 ? value / base : NaN })).sort((a, b) => b.value - a.value);
}

/** 赫芬达尔指数 Σw²，先归一化；1 为单一持仓，1/hhi 可理解为"等效持仓数"。 */
export function hhi(weights) {
  const w = (Array.isArray(weights) ? weights : []).map(x => Math.abs(toNum(typeof x === 'object' ? x?.weight : x))).filter(isNum);
  const sum = w.reduce((a, b) => a + b, 0);
  return sum > 0 ? w.reduce((a, x) => a + (x / sum) ** 2, 0) : NaN;
}

const shiftMonth = (ym, n) => dayStr(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7) - 1 + n, 1)).slice(0, 7);

function incomeRows(transactions, { convert, base, kinds }) {
  const { items } = normalize(transactions, base || 'CNY');
  const rows = items.filter(it => kinds.includes(it.type));
  const home = base || rows[0]?.currency;
  const to = (x, it) => (it.currency === home ? x : typeof convert === 'function' ? convert(x, it.currency, home, it.date) : NaN);
  return rows.map(it => ({ ...it, net: to(it.amount - it.charge, it), gross: to(it.amount, it) }));
}

/**
 * 按月汇总分红（税后净额），中间没有分红的月份补 0。
 * @returns {{ym, amount, gross, count}[]}
 */
export function dividendsByMonth(transactions, { convert, base, from, to } = {}) {
  const rows = incomeRows(transactions, { convert, base, kinds: ['dividend'] })
    .filter(r => (!from || r.date >= from) && (!to || r.date <= to));
  if (!rows.length && !(from && to)) return [];
  const first = (from || rows[0].date).slice(0, 7), last = (to || rows[rows.length - 1].date).slice(0, 7);
  const out = [], index = new Map();
  for (let m = first; m <= last && out.length < 2400; m = shiftMonth(m, 1)) {
    index.set(m, out.length);
    out.push({ ym: m, amount: 0, gross: 0, count: 0 });
  }
  for (const r of rows) {
    const o = out[index.get(r.date.slice(0, 7))];
    o.amount += r.net; o.gross += r.gross; o.count++;
  }
  return out;
}

const localToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/**
 * 截至 asOf 的近 12 个月被动收入（税后）。
 * @returns {{total, dividends, interest, bySymbol: {symbol, amount}[], from, to}} from 当天不含，to 当天含
 */
export function income12m(transactions, { asOf = localToday(), convert, base } = {}) {
  const none = { total: 0, dividends: 0, interest: 0, bySymbol: [], from: '', to: '' };
  if (!isDate(asOf)) return none;
  const y = +asOf.slice(0, 4) - 1;
  const from = asOf.endsWith('02-29') ? `${y}-02-28` : `${y}${asOf.slice(4)}`;
  const bySymbol = new Map(), sums = { dividend: 0, interest: 0 };
  for (const r of incomeRows(transactions, { convert, base, kinds: ['dividend', 'interest'] })) {
    if (r.date <= from || r.date > asOf) continue;
    sums[r.type] += r.net;
    if (r.type === 'dividend') bump(bySymbol, r.symbol || '未注明', r.net);
  }
  return {
    total: sums.dividend + sums.interest, dividends: sums.dividend, interest: sums.interest,
    bySymbol: [...bySymbol].map(([symbol, amount]) => ({ symbol, amount })).sort((a, b) => b.amount - a.amount), from, to: asOf,
  };
}
