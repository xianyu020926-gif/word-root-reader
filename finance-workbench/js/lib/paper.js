// 模拟交易撮合引擎（纯函数式：入参状态 → 新状态）。行情、汇率、费用都由 env 注入，便于测试。
// env: {get(symbol), price(symbol, t), bars(symbol, from, to) → 升序分钟线, closeOn(symbol, date), rate(from, to), fees(inst, side, qty, price) → {fee, tax}, day(t) → 'YYYY-MM-DD', dayEnd(t) → ms}
const EPS = 1e-9;
const MAX_TRADES = 400, MAX_CURVE = 1500;
let seq = 0;
const id = (p, t) => `${p}${t.toString(36)}${(seq = (seq + 1) % 46656).toString(36).padStart(3, '0')}`;

export const ORDER_TYPES = [
  { id: 'market', label: '市价', desc: '立刻按现价成交' }, { id: 'limit', label: '限价', desc: '到指定价或更好才成交' },
  { id: 'stop', label: '止损触发', desc: '价格突破触发价后按市价成交' }, { id: 'trail', label: '追踪止损', desc: '离最高点回落设定比例后成交' },
];

export function openAccount({ initial = 1000000, currency = 'CNY', leverage = 1, short = false, cn = false, slip = 0.0002, now = Date.now(), history = [] } = {}) {
  return { v: 1, started: now, checked: now, initial, currency, leverage, short, cn, slip, cash: initial, positions: {}, orders: [], trades: [], curve: [], history };
}

/** 账户估值。priceOf 省略时用 env.price */
export function valuation(s, env, priceOf = sym => env.price(sym)) {
  let long = 0, shorts = 0;
  const rows = Object.entries(s.positions).map(([symbol, p]) => {
    const inst = env.get(symbol), k = env.rate(p.currency, s.currency);
    const now = priceOf(symbol), price = Number.isFinite(now) ? now : p.cost;
    const value = p.qty * price * k;
    if (value > 0) long += value; else shorts -= value;
    const pnl = p.qty * (price - p.cost) * k;
    return { symbol, name: inst?.name ?? symbol, currency: p.currency, qty: p.qty, cost: p.cost, price, value, pnl, pnlPct: p.cost ? (price / p.cost - 1) * Math.sign(p.qty) : NaN, opened: p.opened, sellable: sellable(s, symbol, env) };
  });
  const equity = s.cash + long - shorts, gross = long + shorts;
  const reserved = s.orders.reduce((sum, o) => sum + need(s, o, env), 0);
  return { rows, equity, gross, long, shorts, cash: s.cash, reserved, power: Math.max(0, equity * s.leverage - gross - reserved), maintenance: gross * 0.5 / s.leverage };
}
/** 可平数量；A 股规则下当天买入的不能卖 */
export function sellable(s, symbol, env, t = Date.now()) {
  const p = s.positions[symbol];
  if (!p) return 0;
  const locked = s.cn && isCn(env.get(symbol)) && p.today?.d === env.day(t) ? p.today.q : 0;
  return Math.max(0, Math.abs(p.qty) - locked);
}
const isCn = inst => inst?.currency === 'CNY' && (inst.type === 'stock' || inst.type === 'etf');
/** 挂单占用的购买力：只算会新开仓的部分，联动的止盈止损不占用 */
function need(s, o, env) {
  if (o.type === 'market' || o.reduce) return 0;
  const p = s.positions[o.symbol]?.qty ?? 0, sign = o.side === 'buy' ? 1 : -1;
  const open = p * sign < 0 ? Math.max(0, o.qty - Math.abs(p)) : o.qty;
  const inst = env.get(o.symbol);
  return open * (o.price ?? o.stop ?? env.price(o.symbol) ?? 0) * env.rate(inst?.currency ?? s.currency, s.currency);
}

/** 下单前检查，返回错误文字或空串 */
export function check(s, o, env, t = Date.now()) {
  const inst = env.get(o.symbol), price = env.price(o.symbol);
  if (!inst || !Number.isFinite(price)) return '这个标的没有可用的价格';
  if (!(o.qty > 0)) return '请填写数量';
  if (o.type === 'limit' && !(o.price > 0)) return '请填写限价';
  if (o.type === 'stop' && !(o.stop > 0)) return '请填写触发价';
  if (o.type === 'stop' && (o.side === 'buy' ? o.stop <= price : o.stop >= price)) return o.side === 'buy' ? '买入触发价要高于现价' : '卖出触发价要低于现价';
  if (o.type === 'trail' && !(o.trail > 0 && o.trail < 1)) return '回落比例要在 0 到 100% 之间';
  const ref = o.type === 'limit' ? o.price : price, up = o.side === 'buy';
  if (o.tp && (up ? o.tp <= ref : o.tp >= ref)) return up ? '止盈价要高于买入价' : '止盈价要低于卖空价';
  if (o.sl && (up ? o.sl >= ref : o.sl <= ref)) return up ? '止损价要低于买入价' : '止损价要高于卖空价';
  const have = s.positions[o.symbol]?.qty ?? 0;
  if (s.cn && isCn(inst) && up && o.qty % 100 > EPS) return 'A 股买入数量要是 100 的整数倍';
  if (!up && have > 0 && o.qty > sellable(s, o.symbol, env, t) + EPS && !(s.short && !s.cn)) return s.cn && isCn(inst) && o.qty <= have + EPS ? '今天买入的要明天才能卖（T+1）' : `最多可卖 ${+sellable(s, o.symbol, env, t).toFixed(6)}`;
  if (!up && have <= 0 && !s.short) return '没有持仓可卖。想做空请先在账户设置里打开';
  if (!up && s.cn && isCn(inst) && o.qty > have + EPS) return 'A 股规则下不能卖空';
  const open = have * (up ? 1 : -1) < 0 ? Math.max(0, o.qty - Math.abs(have)) : o.qty;
  if (open > EPS) {
    const cost = open * (o.type === 'limit' ? o.price : o.type === 'stop' ? o.stop : price) * env.rate(inst.currency, s.currency);
    const { power } = valuation(s, env);
    if (cost * (1 + s.slip) > power + 0.01) return '购买力不足';
  }
  return '';
}

/** 成交一笔，直接修改传入的状态 */
function fill(s, o, price, t, env, reason = '') {
  const inst = env.get(o.symbol), k = env.rate(inst.currency, s.currency), sign = o.side === 'buy' ? 1 : -1;
  const p = s.positions[o.symbol] ?? { qty: 0, cost: 0, opened: t, currency: inst.currency };
  const qty = o.reduce ? Math.min(o.qty, p.qty * sign < 0 ? Math.abs(p.qty) : 0) : o.qty;
  if (qty <= EPS) return null;
  const { fee, tax } = env.fees(inst, o.side, qty, price), cost = fee + tax;
  const close = p.qty * sign < 0 ? Math.min(Math.abs(p.qty), qty) : 0, open = qty - close;
  const trade = { id: id('t', t), t, symbol: o.symbol, side: o.side, qty, price, fee: +(cost * k).toFixed(4), note: o.note || '', ...(reason ? { reason } : {}) };
  s.cash -= sign * qty * price * k + cost * k;
  if (close > EPS) {
    const dir = Math.sign(p.qty);
    trade.pnl = (close * (price - p.cost) * dir - cost * close / qty) * k;
    trade.ret = p.cost ? (price / p.cost - 1) * dir : 0;
    trade.entry = p.cost; trade.opened = p.opened; trade.closed = close; trade.dir = dir;
    p.qty += sign * close;
  }
  if (Math.abs(p.qty) < EPS) { p.qty = 0; p.opened = t; p.today = undefined; }
  if (open > EPS) {
    const unit = price + sign * (cost * open / qty) / open;
    p.cost = (Math.abs(p.qty) * p.cost + open * unit) / (Math.abs(p.qty) + open);
    p.qty += sign * open;
    const d = env.day(t);
    p.today = { d, q: (p.today?.d === d ? p.today.q : 0) + open };
  }
  if (p.qty === 0) delete s.positions[o.symbol]; else s.positions[o.symbol] = p;
  s.trades.push(trade);
  if (s.trades.length > MAX_TRADES) s.trades.splice(0, s.trades.length - MAX_TRADES);
  if (o.group) s.orders = s.orders.filter(x => x.group !== o.group || x.id === o.id);
  if ((o.tp || o.sl) && open > EPS) {
    const group = id('g', t), side = o.side === 'buy' ? 'sell' : 'buy';
    const child = extra => s.orders.push({ id: id('o', t), symbol: o.symbol, side, qty: open, t, group, reduce: true, note: o.note || '', ...extra });
    if (o.tp) child({ type: 'limit', price: o.tp, tag: '止盈' });
    if (o.sl) child({ type: 'stop', stop: o.sl, tag: '止损' });
  }
  // 持仓没了，只减仓的挂单也就没有意义
  if (!s.positions[o.symbol]) s.orders = s.orders.filter(x => x.symbol !== o.symbol || !x.reduce);
  return trade;
}

/** 一根 K 线（或一个报价）是否触发挂单 → 成交价或 null。追踪止损会更新 o.peak */
export function trigger(o, bar, slip = 0) {
  const buy = o.side === 'buy';
  if (o.type === 'limit') return buy ? (bar.l <= o.price ? Math.min(o.price, bar.o) : null) : bar.h >= o.price ? Math.max(o.price, bar.o) : null;
  if (o.type === 'stop') return buy ? (bar.h >= o.stop ? Math.max(o.stop, bar.o) * (1 + slip) : null) : bar.l <= o.stop ? Math.min(o.stop, bar.o) * (1 - slip) : null;
  if (o.type === 'trail') {
    o.peak ??= bar.o;
    const line = o.peak * (buy ? 1 + o.trail : 1 - o.trail);
    if (buy ? bar.h >= line : bar.l <= line) return buy ? Math.max(line, bar.o) * (1 + slip) : Math.min(line, bar.o) * (1 - slip);
    o.peak = buy ? Math.min(o.peak, bar.l) : Math.max(o.peak, bar.h);
  }
  return null;
}
const settleOrder = (s, o, price, t, env, events) => {
  s.orders = s.orders.filter(x => x.id !== o.id);
  const have = s.positions[o.symbol]?.qty ?? 0, sign = o.side === 'buy' ? 1 : -1;
  const open = have * sign < 0 ? Math.max(0, o.qty - Math.abs(have)) : o.reduce ? 0 : o.qty;
  if (open > EPS) {
    const cost = open * price * env.rate(env.get(o.symbol).currency, s.currency), v = valuation(s, env, sym => (sym === o.symbol ? price : env.price(sym, t)));
    if (cost > v.power + 1 || (sign < 0 && !s.short)) { events.push({ kind: 'reject', order: o, reason: sign < 0 && !s.short ? '持仓不足' : '购买力不足' }); return; }
  }
  const trade = fill(s, o, price, t, env, o.tag);
  if (trade) events.push({ kind: 'fill', order: o, trade });
};

/** 用分钟线补上 from 到 to 之间的撮合 */
function replay(s, from, to, env, events) {
  const cache = new Map();
  const barsOf = sym => { if (!cache.has(sym)) cache.set(sym, env.bars(sym, from, to)); return cache.get(sym); };
  const at = new Map(s.orders.map(o => [o.id, from]));
  for (let guard = 0; guard < 500; guard++) {
    let best = null;
    for (const o of s.orders) {
      const start = Math.max(at.get(o.id) ?? from, o.t);
      const probe = { ...o };
      for (const b of barsOf(o.symbol)) {
        if (b.t < start) continue;
        if (best && b.t > best.t) break;
        const price = trigger(probe, b, s.slip);
        if (price != null) { if (!best || b.t < best.t || (b.t === best.t && o.type === 'stop')) best = { t: b.t, o, price, peak: probe.peak }; break; }
      }
      if (probe.peak !== undefined && best?.o !== o) o.peakNext = probe.peak;
    }
    if (!best) break;
    settleOrder(s, best.o, best.price, best.t, env, events);
    // 新生成的止盈止损从下一根 K 线开始生效，避免同一根里先后顺序不明
    for (const o of s.orders) if (!at.has(o.id)) at.set(o.id, best.t + 1);
    for (const o of s.orders) delete o.peakNext;
  }
  for (const o of s.orders) if (o.peakNext !== undefined) { o.peak = o.peakNext; delete o.peakNext; }
}
function snapshot(s, date, value) {
  const last = s.curve[s.curve.length - 1], v = Math.round(value * 100) / 100;
  if (last?.[0] === date) last[1] = v; else if (!last || last[0] < date) s.curve.push([date, v]);
  if (s.curve.length > MAX_CURVE) s.curve.splice(0, s.curve.length - MAX_CURVE);
}
/** 维持保证金不足时按现价全部平掉 */
function liquidate(s, now, env, events) {
  if (!Object.keys(s.positions).length || (s.leverage === 1 && !s.short)) return;
  const v = valuation(s, env);
  if (v.equity >= v.maintenance) return;
  s.orders = [];
  for (const r of v.rows) {
    const o = { id: '', symbol: r.symbol, side: r.qty > 0 ? 'sell' : 'buy', qty: Math.abs(r.qty), reduce: true };
    const trade = fill(s, o, r.price, now, env, '强制平仓');
    if (trade) events.push({ kind: 'liquidation', order: o, trade });
  }
}

const clone = s => JSON.parse(JSON.stringify(s));
/** 推进到 now：补历史撮合、逐日记净值、检查强平 → {state, events, changed} */
export function advance(state, now, env) {
  const s = clone(state), events = [];
  const from = Math.min(s.checked ?? now, now);
  if (now - from <= 5000) {
    for (const o of [...s.orders]) {
      if (!s.orders.some(x => x.id === o.id)) continue;
      const p = env.price(o.symbol);
      if (!Number.isFinite(p)) continue;
      const price = trigger(s.orders.find(x => x.id === o.id), { o: p, h: p, l: p, c: p }, s.slip);
      if (price != null) settleOrder(s, o, price, now, env, events);
    }
  } else {
    let t = from;
    for (let guard = 0; t < now && guard < 1500; guard++) {
      const end = Math.min(env.dayEnd(t), now);
      if (s.orders.length) replay(s, t, end, env, events);
      if (end < now) { const d = env.day(t); snapshot(s, d, valuation(s, env, sym => env.closeOn(sym, d)).equity); }
      t = end;
    }
  }
  liquidate(s, now, env, events);
  s.checked = now;
  snapshot(s, env.day(now), valuation(s, env).equity);
  return { state: s, events, changed: events.length > 0 || env.day(from) !== env.day(now) };
}
/** 下单 → {state, error, trade, order} */
export function place(state, order, now, env) {
  const s = clone(state), o = { type: 'market', ...order, id: id('o', now), t: now };
  const error = check(s, o, env, now);
  if (error) return { state, error };
  if (o.type === 'market') {
    const p = env.price(o.symbol), trade = fill(s, o, p * (1 + (o.side === 'buy' ? 1 : -1) * s.slip), now, env);
    snapshot(s, env.day(now), valuation(s, env).equity);
    return { state: s, trade, error: '' };
  }
  if (o.type === 'trail') o.peak = env.price(o.symbol);
  s.orders.push(o);
  return { state: s, order: o, error: '' };
}

/** 成绩统计 */
export function stats(s) {
  const closed = s.trades.filter(t => Number.isFinite(t.pnl)), win = closed.filter(t => t.pnl > 0), loss = closed.filter(t => t.pnl <= 0);
  const sum = a => a.reduce((x, t) => x + t.pnl, 0), gain = sum(win), lost = -sum(loss);
  let peak = s.initial, mdd = 0;
  for (const [, v] of s.curve) { peak = Math.max(peak, v); mdd = Math.min(mdd, v / peak - 1); }
  let run = 0, worst = 0;
  for (const t of closed) { run = t.pnl <= 0 ? run + 1 : 0; worst = Math.max(worst, run); }
  const hold = closed.map(t => t.t - t.opened).filter(Number.isFinite);
  return {
    count: closed.length, wins: win.length, winRate: closed.length ? win.length / closed.length : NaN, realized: gain - lost, factor: lost ? gain / lost : gain ? Infinity : NaN,
    avgWin: win.length ? gain / win.length : NaN, avgLoss: loss.length ? lost / loss.length : NaN, expectancy: closed.length ? (gain - lost) / closed.length : NaN,
    mdd, streak: worst, fees: s.trades.reduce((x, t) => x + t.fee, 0), avgHold: hold.length ? hold.reduce((a, b) => a + b, 0) / hold.length : NaN,
    best: closed.reduce((a, t) => (!a || t.pnl > a.pnl ? t : a), null), worst: closed.reduce((a, t) => (!a || t.pnl < a.pnl ? t : a), null),
  };
}
