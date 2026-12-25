// 模拟交易：把撮合引擎（lib/paper.js）接到行情、汇率和存储。页面关着的时候发生的成交，下次打开时用分钟线补上。
import { useMemo } from '../vendor/preact.js';
import { advance, openAccount, place, stats, valuation } from '../lib/paper.js';
import { market, useTick } from './market.js';
import { store, useDoc } from './store.js';
import { priceAt } from './curve.js';
import { fx } from './fx.js';
import { estimateFees } from './fees.js';
import { fmt } from './format.js';

const DAY = 86400000, TZ = 8 * 3600000, MIN = 60000;
export const paperEnv = {
  get: s => market.get(s),
  price: s => market.quote(s).price,
  rate: fx.rate,
  fees: (inst, side, qty, price) => estimateFees(inst, side, qty, price),
  day: t => new Date(t + TZ).toISOString().slice(0, 10),
  dayEnd: t => Math.floor((t + TZ) / DAY + 1) * DAY - TZ,
  closeOn: (s, d) => priceAt(s, d),
  bars(symbol, from, to) {
    const now = Date.now(), age = (now - from) / MIN;
    const [iv, step] = age < 1500 ? ['1m', 1] : age < 10000 ? ['5m', 5] : age < 60000 ? ['30m', 30] : ['60m', 60];
    const list = market.bars(symbol, iv, { count: Math.min(3000, Math.ceil(age / step) + 2) });
    if (list.length) return list.filter(b => b.t >= from - step * MIN / 2 && b.t < to);
    return market.bars(symbol, '1d').map(b => ({ ...b, t: b.t - TZ })).filter(b => b.t >= from && b.t < to); // 导入的标的只有日线
  },
};

let live = null; // 每秒推进的内存状态；只有成交、下单、跨日才写回存储
let base = null;
const saved = () => store.getDoc('paper');
function current() {
  const doc = saved();
  if (doc !== base) { base = doc; live = doc?.v ? doc : null; }
  return live;
}
function commit(next) {
  live = next;
  store.setDoc('paper', next);
  base = saved();
  live = base?.v ? base : next;
}
const isDemo = () => !!saved()?.demo;

export const paper = {
  env: paperEnv,
  get state() { return current(); },
  open(opts = {}) {
    const old = current();
    const history = old && !isDemo() && old.trades.length ? [...(old.history ?? []), { from: old.started, to: Date.now(), initial: old.initial, final: valuation(old, paperEnv).equity, currency: old.currency, trades: old.trades.length, winRate: stats(old).winRate }].slice(-20) : old && !isDemo() ? old.history ?? [] : [];
    commit({ ...openAccount({ ...opts, history }), demo: undefined });
  },
  place(order) {
    if (!current() || isDemo()) paper.open(isDemo() ? {} : undefined);
    const r = place(current(), order, Date.now(), paperEnv);
    if (!r.error) commit(r.state);
    return r;
  },
  cancel(id) {
    const s = current();
    if (s) commit({ ...s, orders: s.orders.filter(o => o.id !== id) });
  },
  modify(id, patch) {
    const s = current();
    if (s) commit({ ...s, orders: s.orders.map(o => (o.id === id ? { ...o, ...patch } : o)) });
  },
  close(symbol, qty) {
    const p = current()?.positions[symbol];
    if (!p) return { error: '没有持仓' };
    return paper.place({ symbol, side: p.qty > 0 ? 'sell' : 'buy', qty: qty ?? Math.abs(p.qty), type: 'market', reduce: true });
  },
  settings(patch) { const s = current(); if (s) commit({ ...s, ...patch }); },
  tick(now = Date.now()) {
    const s = current();
    if (!s || isDemo()) return [];
    const r = advance(s, now, paperEnv);
    if (r.changed) commit(r.state); else live = r.state;
    return r.events;
  },
};

let started = false;
export function startPaper(notify) {
  if (started) return;
  started = true;
  const say = e => {
    const name = market.get(e.order.symbol)?.name ?? e.order.symbol;
    if (e.kind === 'reject') return notify?.(`${name} 的挂单已取消：${e.reason}`);
    notify?.(`模拟盘${e.trade.reason ? `（${e.trade.reason}）` : ''}${e.trade.side === 'buy' ? '买入' : '卖出'} ${name} ${fmt.num(e.trade.qty, e.trade.qty % 1 ? 4 : 0)}，成交价 ${fmt.price(e.order.symbol, e.trade.price)}`);
  };
  const run = () => {
    try {
      const events = paper.tick();
      if (events.length > 3) notify?.(`模拟盘在你离开期间成交了 ${events.filter(e => e.kind !== 'reject').length} 笔`);
      else events.forEach(say);
    } catch (e) { console.error('模拟交易推进失败', e); }
  };
  setTimeout(run, 1500);
  setInterval(() => { const s = current(); if (!document.hidden && s && (s.orders.length || Object.keys(s.positions).length)) run(); }, 2000);
}

export function usePaper() {
  const tick = useTick(1000);
  const [doc] = useDoc('paper');
  return useMemo(() => {
    const s = current();
    if (!s) return { account: null, positions: [], orders: [], trades: [], equity: 0, state: null, demo: false };
    const v = valuation(s, paperEnv);
    const today = paperEnv.day(Date.now()), prev = [...s.curve].reverse().find(([d]) => d < today)?.[1] ?? s.initial;
    return { state: s, account: { ...v, initial: s.initial, currency: s.currency, dayPnl: v.equity - prev, dayPct: v.equity / prev - 1, pnl: v.equity - s.initial, ret: v.equity / s.initial - 1 }, equity: v.equity, positions: v.rows, orders: s.orders, trades: s.trades, demo: !!s.demo };
  }, [tick, doc]);
}
