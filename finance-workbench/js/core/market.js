// 行情门面：模拟市场 + 真实历史样本 + 自定义/导入标的 + 本机实时行情，对页面表现一致，全部同步返回。
import { useEffect, useReducer, useRef, useState } from '../vendor/preact.js';
import { sim, DAY, TZ } from './sim.js';
import { fundamentals, statements } from './fundamentals.js';
import { store, useCollection } from './store.js';
import { setPriceDp } from './format.js';
export { SECTORS } from './universe.js';

export const TYPE_NAME = {
  index: '指数', stock: '股票', etf: 'ETF', fund: '基金', bond: '债券', fx: '外汇', commodity: '商品', crypto: '加密资产', rate: '利率', custom: '自定义', history: '真实历史',
};

const history = new Map(); // symbol → {inst, bars}
const live = new Map(); // symbol → 最近一次实时报价
let historyState = null;

/* ---------- 标的 ---------- */
const customs = () => store.all('instruments');
function toInst(x) {
  return {
    symbol: x.symbol, name: x.name || x.symbol, en: x.en || '', type: x.type && x.type !== 'history' ? x.type : 'custom', currency: x.currency || 'CNY',
    sector: x.sector || '', dp: x.dp ?? 2, lot: x.lot ?? 1, desc: x.desc || '', source: 'custom', priceSource: x.source,
  };
}
const get = symbol => {
  const c = customs().find(x => x.symbol === symbol);
  if (c) return toInst(c);
  return bySymbol.get(symbol) ?? history.get(symbol)?.inst;
};
const bySymbol = new Map(sim.instruments.map(({ sim: _s, ...i }) => [i.symbol, i]));

// 中文名按拼音首字母也能搜：代码本身就是首字母，这里只做包含匹配
const match = (i, q) => {
  const s = q.trim().toLowerCase();
  return !s || i.symbol.toLowerCase().includes(s) || i.name.toLowerCase().includes(s) || (i.en || '').toLowerCase().includes(s) || (i.sector || '').includes(s);
};

function list({ type, q = '', source } = {}) {
  const types = type ? new Set([].concat(type)) : null;
  const mine = customs().map(toInst);
  const own = new Set(mine.map(i => i.symbol));
  const all = [...mine, ...[...bySymbol.values()].filter(i => !own.has(i.symbol)), ...[...history.values()].map(h => h.inst)];
  return all.filter(i => (!types || types.has(i.type) || (types.has('custom') && i.source === 'custom')) && (!source || i.source === source) && match(i, q));
}

/* ---------- K 线 ---------- */
const barCache = new Map(); // symbol → 导入数据解码结果
function imported(symbol) {
  const raw = store.get('bars', symbol);
  if (!raw) return null;
  const hit = barCache.get(symbol);
  if (hit?.raw === raw) return hit.bars;
  const bars = raw.t.map((t, i) => ({ t, o: raw.o?.[i] ?? raw.c[i], h: raw.h?.[i] ?? raw.c[i], l: raw.l?.[i] ?? raw.c[i], c: raw.c[i], v: raw.v?.[i] ?? 0 }));
  barCache.set(symbol, { raw, bars });
  return bars;
}

function dailyAll(symbol) {
  const inst = get(symbol);
  if (!inst) return [];
  if (inst.source === 'custom') {
    const base = imported(symbol) ?? (sim.has(symbol) ? sim.dailyBars(symbol, Date.now()) : []);
    const c = customs().find(x => x.symbol === symbol);
    if (Number.isFinite(c?.price)) {
      const day = c.priceDate ? Date.parse(`${c.priceDate}T00:00:00Z`) : Math.floor((Date.now() + TZ) / DAY) * DAY;
      const last = base[base.length - 1];
      if (!last) return [{ t: day, o: c.price, h: c.price, l: c.price, c: c.price, v: 0 }];
      if (day > last.t) return [...base, { t: day, o: last.c, h: Math.max(last.c, c.price), l: Math.min(last.c, c.price), c: c.price, v: 0 }];
    }
    return base;
  }
  if (inst.source === 'history') return history.get(symbol).bars;
  return sim.dailyBars(symbol, Date.now());
}

const weekStart = t => t - ((new Date(t).getUTCDay() + 6) % 7) * DAY;
const monthStart = t => {
  const d = new Date(t);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
};
export function resample(bars, interval) {
  const key = interval === '1w' ? weekStart : interval === '1mo' ? monthStart : null;
  if (!key) return bars;
  const out = [];
  for (const b of bars) {
    const t = key(b.t);
    const last = out[out.length - 1];
    if (last?.t === t) {
      last.h = Math.max(last.h, b.h);
      last.l = Math.min(last.l, b.l);
      last.c = b.c;
      last.v += b.v;
    } else out.push({ ...b, t });
  }
  return out;
}

const STEP = { '1m': 1, '5m': 5, '15m': 15, '30m': 30, '60m': 60, '240m': 240 };
export const INTERVALS = [
  { id: '1m', label: '1 分' }, { id: '5m', label: '5 分' }, { id: '15m', label: '15 分' }, { id: '30m', label: '30 分' }, { id: '60m', label: '60 分' },
  { id: '1d', label: '日' }, { id: '1w', label: '周' }, { id: '1mo', label: '月' },
];

function bars(symbol, interval = '1d', { count, from, to } = {}) {
  const inst = get(symbol);
  if (!inst) return [];
  let out;
  if (STEP[interval]) {
    if (!sim.has(symbol) || inst.source !== 'sim') return []; // 导入和历史样本只有日线
    out = sim.minuteBars(symbol, STEP[interval], Date.now(), count ?? 500);
  } else if (interval === '1d' && count && inst.source === 'sim' && !from && !to) {
    return sim.dailyBars(symbol, Date.now(), count);
  } else out = resample(dailyAll(symbol), interval);
  const ms = d => (typeof d === 'number' ? d : Date.parse(`${d}T00:00:00Z`));
  if (from) out = out.filter(b => b.t >= ms(from));
  if (to) out = out.filter(b => b.t <= ms(to));
  return count && out.length > count ? out.slice(-count) : out;
}

/* ---------- 报价 ---------- */
function quote(symbol) {
  const inst = get(symbol);
  if (!inst) return { symbol, name: symbol, price: NaN, prevClose: NaN, open: NaN, high: NaN, low: NaN, change: NaN, pct: NaN, volume: 0, turnover: 0, time: NaN, source: 'none' };
  const out = (q, source, time) => ({
    symbol, name: inst.name, price: q.price, prevClose: q.prevClose, open: q.open, high: q.high, low: q.low,
    change: q.price - q.prevClose, pct: q.price / q.prevClose - 1, volume: q.volume, turnover: q.volume * q.price, time, source,
  });
  if (live.has(symbol)) {
    const q = live.get(symbol);
    return out(q, 'live', q.time);
  }
  if (inst.source === 'sim') {
    const now = Date.now();
    return out(sim.live(symbol, now), 'sim', now);
  }
  const all = dailyAll(symbol);
  const b = all[all.length - 1];
  const p = all[all.length - 2] ?? b;
  if (!b) return out({ price: NaN, prevClose: NaN, open: NaN, high: NaN, low: NaN, volume: 0 }, inst.source, NaN);
  return out({ price: b.c, prevClose: p.c, open: b.o, high: b.h, low: b.l, volume: b.v }, inst.source === 'history' ? 'history' : inst.priceSource || 'custom', b.t);
}

function closes(symbol, count) {
  const b = bars(symbol, '1d', { count });
  return { t: b.map(x => x.t), c: b.map(x => x.c) };
}

/** 多标的按日期取交集；ret[i] 对应 t[i+1] */
function aligned(symbols, { count = 500, interval = '1d' } = {}) {
  const series = symbols.map(s => new Map(bars(s, interval).map(b => [b.t, b.c])));
  if (!series.length) return { t: [], close: {}, ret: {} };
  const small = series.reduce((a, b) => (b.size < a.size ? b : a));
  let t = [...small.keys()].filter(x => series.every(m => m.has(x))).sort((a, b) => a - b);
  if (count && t.length > count) t = t.slice(-count);
  const close = {}, ret = {};
  symbols.forEach((s, i) => {
    const c = t.map(x => series[i].get(x));
    close[s] = c;
    ret[s] = c.slice(1).map((x, k) => x / c[k] - 1);
  });
  return { t, close, ret };
}

/* ---------- 刷新节拍 ---------- */
const tickers = new Set();
let timer = null;
function beat() {
  if (typeof document !== 'undefined' && document.hidden) return;
  tickers.forEach(fn => fn());
}
function onTick(fn) {
  tickers.add(fn);
  timer ??= setInterval(beat, 1000);
  return () => {
    tickers.delete(fn);
    if (!tickers.size) {
      clearInterval(timer);
      timer = null;
    }
  };
}

export const market = {
  list, get, quote, bars, closes, aligned, onTick,
  now: () => Date.now(),
  /** 当天日线走完的比例，算量比时用；非模拟标的的日线都视为已走完 */
  elapsed: s => (get(s)?.source === 'sim' ? Math.max(1 / 288, ((Date.now() + TZ) % DAY) / DAY) : 1),
  fundamentals: s => (get(s)?.source === 'sim' ? fundamentals(s, sim.has(s) ? sim.live(s, Date.now()).price : NaN, Date.now()) : null),
  statements: s => (get(s)?.source === 'sim' ? statements(s, Date.now()) : null),
  depth: s => (sim.has(s) ? sim.depth(s, Date.now()) : { bids: [], asks: [] }),
  tape: (s, n) => (sim.has(s) ? sim.tape(s, Date.now(), n) : []),

  setManualPrice(symbol, price, { date, source = 'manual' } = {}) {
    const cur = customs().find(x => x.symbol === symbol);
    const base = cur ?? { id: symbol, symbol, ...pick(get(symbol) ?? { name: symbol, type: 'custom', currency: 'CNY', sector: '', dp: 2 }) };
    return store.put('instruments', { ...base, id: base.id ?? symbol, price, priceDate: date, source });
  },
  addCustom(inst, rows) {
    const symbol = String(inst.symbol).trim().toUpperCase();
    const item = store.put('instruments', { ...inst, id: symbol, symbol });
    if (rows?.length) {
      const last = rows.slice(-5000);
      const flat = last.every(b => b.o === b.c && b.h === b.c && b.l === b.c);
      store.put('bars', {
        id: symbol, interval: '1d', t: last.map(b => b.t), c: last.map(b => b.c),
        ...(flat ? {} : { o: last.map(b => b.o), h: last.map(b => b.h), l: last.map(b => b.l) }), v: last.map(b => b.v || 0),
      });
    }
    return item;
  },
  removeCustom(symbol) {
    const undo = [store.remove('instruments', symbol), store.remove('bars', symbol)];
    return () => undo.forEach(f => f());
  },
  setLive(symbol, q) {
    if (q) live.set(symbol, q);
    else live.delete(symbol);
  },

  /** 真实历史样本按需加载 */
  loadHistory() {
    historyState ??= import('./history.js')
      .then(m => m.loadHistory())
      .then(map => {
        for (const [s, h] of map) history.set(s, h);
        beat();
        return true;
      })
      .catch(e => {
        historyState = null;
        throw e;
      });
    return historyState;
  },
};
const pick = ({ name, en, type, currency, sector, dp, lot, desc }) => ({ name, en, type, currency, sector, dp, lot, desc });
setPriceDp(s => get(s)?.dp ?? 2);

/* ---------- 显示 ---------- */
const p2 = n => String(n).padStart(2, '0');
export function barLabel(t, interval = '1d') {
  if (!Number.isFinite(t)) return '—';
  const intraday = !!STEP[interval];
  const d = new Date(intraday ? t + TZ : t);
  const date = `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}`;
  if (interval === '1mo') return date.slice(0, 7);
  return intraday ? `${date.slice(5)} ${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}` : date;
}

/* ---------- Hooks ---------- */
export function useTick(ms = 1000) {
  const [n, force] = useReducer(x => x + 1, 0);
  const last = useRef(0);
  useEffect(() => onTick(() => {
    const now = Date.now();
    if (now - last.current >= ms - 50) {
      last.current = now;
      force();
    }
  }), [ms]);
  return n;
}
export function useQuote(symbol) {
  useTick();
  useCollection('instruments');
  return quote(symbol);
}
export function useQuotes(symbols) {
  useTick();
  useCollection('instruments');
  return symbols.map(quote);
}
export function useHistory() {
  const [ready, set] = useState(history.size > 0);
  useEffect(() => {
    let on = true;
    market.loadHistory().then(() => on && set(true), () => {});
    return () => { on = false; };
  }, []);
  return ready;
}
