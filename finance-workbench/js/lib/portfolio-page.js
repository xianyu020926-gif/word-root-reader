// 投资组合页的计算：区间收益、逐笔持仓、收益贡献、行业归因、汇率影响、导入列对应与去重。纯函数。
import { addDays, parseDate } from '../core/format.js';
import { brinson } from './portfolio.js';
import { locateTable, matchHeader, parse, stringify } from './csv.js';

const isNum = Number.isFinite;
const num = v => (v === null || v === undefined || v === '' ? NaN : Number(v));
const sum = (list, f = x => x) => list.reduce((a, x) => a + f(x), 0);

/* ───────────── 区间 ───────────── */

export const PERIODS = [
  { id: 'day', label: '今日' }, { id: 'week', label: '本周' }, { id: 'month', label: '本月' },
  { id: 'ytd', label: '今年' }, { id: '1y', label: '近一年' }, { id: 'all', label: '成立以来' },
];
/** 区间的第一天；'' 表示从首笔交易起 */
export function periodStart(id, now) {
  return {
    day: now, week: addDays(now, -((parseDate(now).getDay() + 6) % 7)), month: `${now.slice(0, 7)}-01`,
    '1m': addDays(now, -30), '3m': addDays(now, -91), ytd: `${now.slice(0, 4)}-01-01`, '1y': addDays(now, -365),
  }[id] ?? '';
}

/** 截取 from 起的一段净值，以前一天收盘为基数；从首笔交易起算时基数为 1。口径与总览的组合走势相同 */
export function windowOf(series, from) {
  const at = from ? series.findIndex(p => p.date >= from) : 0;
  if (at < 0 || !series.length) return null;
  const i = Math.max(0, at - 1);
  return { i, whole: at === 0, nav0: at === 0 ? 1 : series[i].nav, points: series.slice(i) };
}

/** 各区间的组合收益、基准收益、超额和盈亏金额 */
export function periodTable(curve, series, { now, benchAt }) {
  const last = curve[curve.length - 1];
  return PERIODS.map(({ id, label }) => {
    const want = periodStart(id, now), w = windowOf(series, want);
    // 不满一年就不给"近一年"，其余区间从首笔交易算起
    if (!w || (id === '1y' && w.whole)) return { id, label, from: want, ret: NaN, bench: NaN, excess: NaN, pnl: NaN };
    const ret = series[series.length - 1].nav / w.nav0 - 1;
    const bench = benchAt(last.date) / benchAt(w.points[0].date) - 1;
    const flows = sum(curve.slice(w.whole ? 0 : w.i + 1), p => p.flow);
    return { id, label, from: w.whole ? series[0].date : want, ret, bench, excess: ret - bench, pnl: last.value - (w.whole ? curve[0].open || 0 : curve[w.i].value) - flows };
  });
}

/* ───────────── 逐笔回放 ───────────── */

const inOrder = list => list.map((t, i) => ({ t, i })).filter(x => x.t?.date)
  .sort((a, b) => (a.t.date < b.t.date ? -1 : a.t.date > b.t.date ? 1 : 0) || (b.t.type === 'split') - (a.t.type === 'split') || a.i - b.i).map(x => x.t);
/** 只有金额和其中一项时，另一项由金额倒推 */
function sizeOf(t) {
  const amount = Math.abs(num(t.amount));
  let qty = Math.abs(num(t.qty)), price = num(t.price);
  if (!isNum(price)) price = amount / qty;
  if (!(qty > 0)) qty = amount / price;
  return { qty, price };
}
export const chargeOf = t => (num(t.fee) || 0) + (num(t.tax) || 0);

/** 每笔成交之后还持有多少：Map(交易 id → 数量) */
export function runningQty(transactions) {
  const held = new Map(), out = new Map();
  for (const t of inOrder(transactions)) {
    if (!t.symbol || !['buy', 'sell', 'split'].includes(t.type)) continue;
    const key = `${t.portfolioId}|${t.symbol}`, have = held.get(key) ?? 0;
    const next = +(t.type === 'split' ? have * num(t.ratio) : have + (t.type === 'buy' ? 1 : -1) * sizeOf(t).qty).toFixed(8);
    held.set(key, next);
    out.set(t.id, next);
  }
  return out;
}

/** 一笔交易让现金变动多少（原币） */
export function cashEffect(t) {
  const { qty, price } = sizeOf(t), amount = num(t.amount), charge = chargeOf(t);
  if (t.type === 'buy') return -qty * price - charge;
  if (t.type === 'sell') return qty * price - charge;
  if (t.type === 'split') return 0;
  if (t.type === 'withdraw') return -Math.abs(amount) - charge;
  if (t.type === 'fee') return -(isNum(amount) ? Math.abs(amount) + charge : charge);
  return amount - charge;
}

/**
 * 每个标的对区间收益的贡献。逐日用当天盈亏除以当天本金，再乘上之前累计的净值，
 * 所以各标的加上现金部分，恰好等于同期的时间加权收益率。
 * curve 来自 equityCurve（从首笔交易开始），series 是 twr(curve).series。
 * @returns {{rows: {symbol,currency,pnl,contrib,weight,qty}[], cash: {pnl,contrib,weight}, total, pnl}} weight 是日均占比
 */
export function contributions(transactions, curve, series, { from = '', priceAt, convert, base }) {
  const w = windowOf(series, from), cash = { pnl: 0, contrib: 0, weight: 0 };
  if (!w) return { rows: [], cash, total: NaN, pnl: NaN };
  const rate = (ccy, date) => (!ccy || ccy === base ? 1 : convert(1, ccy, base, date));
  const items = inOrder(transactions), book = new Map(), rows = new Map();
  const start = w.whole ? 0 : w.i + 1;
  let k = 0, peak = 0, days = 0;
  curve.forEach((p, d) => {
    const net = new Map(), bought = new Map();
    const add = (map, s, x) => map.set(s, (map.get(s) ?? 0) + x);
    for (; k < items.length && items[k].date <= p.date; k++) {
      const t = items[k], fx = rate(t.currency, p.date);
      if (!t.symbol) continue;
      const b = book.get(t.symbol) ?? { qty: 0, mark: NaN, mv: 0, currency: t.currency || base };
      book.set(t.symbol, b);
      if (t.type === 'buy' || t.type === 'sell') {
        const { qty, price } = sizeOf(t), dir = t.type === 'buy' ? 1 : -1;
        b.qty = +(b.qty + dir * qty).toFixed(8);
        b.mark = price;
        add(net, t.symbol, (dir * qty * price + chargeOf(t)) * fx);
        if (dir > 0) add(bought, t.symbol, qty * price * fx);
      } else if (t.type === 'split') {
        b.qty *= num(t.ratio);
        b.mark /= num(t.ratio);
      } else if (t.type === 'dividend' || t.type === 'fee') add(net, t.symbol, -cashEffect(t) * fx);
    }
    // 本金口径与 twr 一致：前一日总值 + 当天流入
    const open = p.open || 0, flow = p.flow || 0, ready = open + flow + (p.late || 0);
    const capital = ready > 0 && ready > peak * 1e-4 ? ready : open > 0 && flow < 0 ? open : NaN;
    peak = Math.max(peak, ready, p.value);
    const on = d >= start, grow = on && isNum(capital) ? (d ? series[d - 1].nav : 1) / w.nav0 / capital : 0;
    let known = 0;
    for (const [symbol, b] of book) {
      if (!b.qty && !b.mv && !net.has(symbol)) continue;
      const px = priceAt(symbol, p.date);
      if (isNum(px)) b.mark = px;
      const mv = b.qty ? b.qty * b.mark * rate(b.currency, p.date) : 0;
      const pnl = mv - b.mv - (net.get(symbol) ?? 0), held = b.mv + (bought.get(symbol) ?? 0);
      b.mv = mv;
      known += pnl;
      if (!on) continue;
      const r = rows.get(symbol) ?? { symbol, currency: b.currency, pnl: 0, contrib: 0, weight: 0 };
      r.pnl += pnl;
      r.contrib += pnl * grow;
      r.weight += isNum(capital) ? held / capital : 0;
      rows.set(symbol, r);
    }
    if (!on) return;
    const rest = p.value - open - flow - known;
    cash.pnl += rest;
    cash.contrib += rest * grow;
    days++;
  });
  const list = [...rows.values()].map(r => ({ ...r, weight: r.weight / days, qty: book.get(r.symbol).qty })).sort((a, b) => b.pnl - a.pnl);
  cash.weight = 1 - sum(list, r => r.weight);
  return { rows: list, cash, total: sum(list, r => r.contrib) + cash.contrib, pnl: sum(list, r => r.pnl) + cash.pnl };
}

/* ───────────── 行业归因与汇率 ───────────── */

/** 一篮子成分股按市值加权、期初买入持有。members:[{symbol, sector, shares}]，at(symbol, date) 取价 */
export function basket(members, at, from, to) {
  const by = new Map();
  let v0 = 0, v1 = 0, n = 0;
  for (const m of members) {
    const a = m.shares * at(m.symbol, from), b = m.shares * at(m.symbol, to);
    if (!(a > 0) || !(b > 0)) continue;
    const s = by.get(m.sector) ?? { a: 0, b: 0 };
    s.a += a; s.b += b; v0 += a; v1 += b; n++;
    by.set(m.sector, s);
  }
  return { n, ret: v1 / v0 - 1, sectors: [...by].map(([sector, s]) => ({ sector, weight: s.a / v0, ret: s.b / s.a - 1 })) };
}

export const CASH_KEY = '现金及其他';
/**
 * Brinson 归因。sectorOf(symbol) 返回行业名，或 {ret, sectors}（指数 ETF 按成分行业拆开，跟踪差均摊到各行业）。
 * 组合占比用日均值、收益用 贡献 ÷ 占比，所以各行合计恰好是 组合收益 − 基准收益。
 */
export function attribute({ rows, cash }, sectorOf, bench) {
  const tiny = x => (Math.abs(x) > 1e-9 ? x : 1e-9);
  const port = rows.flatMap(r => {
    const weight = tiny(r.weight), ret = r.contrib / weight, s = sectorOf(r.symbol);
    return typeof s === 'string' ? [{ sector: s, weight, ret }] : s.sectors.map(x => ({ sector: x.sector, weight: weight * x.weight, ret: x.ret + ret - s.ret }));
  });
  const left = tiny(1 - sum(port, r => r.weight));
  return brinson({ port: [...port, { sector: CASH_KEY, weight: left, ret: cash.contrib / left }], bench: bench.sectors }).sort((a, b) => b.total - a.total);
}

/** 按币种拆成本币收益和汇率影响；fxMove(ccy) 是该币种对本位币的同期变化 */
export function currencySplit(rows, base, fxMove) {
  const by = new Map();
  for (const r of rows) {
    const c = by.get(r.currency) ?? { currency: r.currency, weight: 0, contrib: 0, pnl: 0 };
    for (const k of ['weight', 'contrib', 'pnl']) c[k] += r[k];
    by.set(r.currency, c);
  }
  return [...by.values()].map(c => {
    const move = c.currency === base ? 0 : fxMove(c.currency);
    return { ...c, move, fx: (c.weight + c.contrib) * move };
  }).sort((a, b) => b.weight - a.weight);
}

/* ───────────── 导入 ───────────── */

const field = (key, label, names) => ({ key, label, names: [label, ...names] });
export const TX_FIELDS = [
  field('date', '日期', ['成交日期', '交易日期', '发生日期', '成交时间', '交易时间', '約定日', '取引日', 'date', 'trade date', 'transaction date', 'time']),
  field('type', '类型', ['操作', '买卖', '买卖标志', '买卖方向', '交易类型', '业务名称', '业务类型', '方向', '売買', '売買区分', '取引区分', '取引', 'type', 'action', 'side', 'transaction type']),
  field('symbol', '代码', ['证券代码', '股票代码', '基金代码', '标的', '銘柄コード', 'コード', 'symbol', 'ticker', 'code', '銘柄']),
  field('name', '名称', ['证券名称', '股票名称', '基金名称', '銘柄名', 'name', 'security']),
  field('qty', '数量', ['成交数量', '股数', '份额', '成交份额', '确认份额', '发生数量', '約定数量', '株数', '口数', 'qty', 'quantity', 'shares', 'units']),
  field('price', '价格', ['成交价格', '成交均价', '成交价', '单价', '确认净值', '净值', '約定単価', '単価', '約定価格', 'price', 'trade price', 'unit price']),
  field('fee', '费用', ['手续费', '佣金', '交易费用', '手数料', 'fee', 'fees', 'commission']),
  field('tax', '税费', ['印花税', '税', '税金', 'tax', 'taxes', 'stamp duty', 'withholding tax']),
  field('other', '过户费', ['其他费', '其他费用', '其他杂费', '规费', 'other fees']),
  field('amount', '金额', ['发生金额', '成交金额', '清算金额', '确认金额', '金額', '約定金額', '受渡金額', 'amount', 'total', 'net amount', 'value']),
  field('currency', '币种', ['货币', '通貨', 'currency', 'ccy']),
  field('ratio', '拆分比例', ['拆股比例', '比例', '分割比率', 'ratio', 'split ratio']),
  field('note', '备注', ['说明', '摘要', 'メモ', 'note', 'notes', 'memo', 'comment', 'description']),
];
const ALIASES = Object.fromEntries(TX_FIELDS.map(f => [f.key, f.names]));
const enough = c => c.date >= 0 && (c.type >= 0 || c.qty >= 0) && (c.symbol >= 0 || c.amount >= 0);

/** 找表头并猜出每一列是什么；认不出来时把首行当表头，留给用户手动对应 */
export function readColumns(text) {
  const hit = locateTable(text, ALIASES, enough);
  if (hit) return { header: hit.header, rows: hit.rows, cols: hit.cols, known: true };
  const { header, rows } = parse(text);
  return { header, rows, cols: matchHeader(header, ALIASES), known: false };
}
export const columnsReady = enough;
/** 按列对应关系改写成标准表头的 CSV，再交给 parseTransactions 解析 */
export const canonical = (rows, cols) => stringify(rows.map(r => TX_FIELDS.map(f => (cols[f.key] >= 0 ? r[cols[f.key]] ?? '' : ''))), TX_FIELDS.map(f => f.label));

const r6 = x => +(num(x) || 0).toFixed(6);
const sign = t => [t.date, t.type, t.symbol ?? '', ...(t.type === 'buy' || t.type === 'sell' ? [r6(sizeOf(t).qty), r6(sizeOf(t).price)] : t.type === 'split' ? [r6(t.ratio)] : [r6(t.amount), t.currency])].join('|');
/** 标出已经录入过的记录。库里有几笔就抵掉几笔，文件里真正的两笔相同成交不会被误判 */
export function markDuplicates(list, existing) {
  const left = new Map();
  for (const t of existing) left.set(sign(t), (left.get(sign(t)) ?? 0) + 1);
  return list.map(t => {
    const n = left.get(sign(t)) ?? 0;
    if (n) left.set(sign(t), n - 1);
    return { ...t, dup: n > 0 };
  });
}
