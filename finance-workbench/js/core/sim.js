// 模拟市场引擎。价格只由"代码 + 日期 + 时刻"决定：任何设备、任何时候打开，看到的都一样。
// 交易日界为北京时间 0 点，7×24 连续交易。
import { UNIVERSE, ANCHOR } from './universe.js';

export const DAY = 86400000;
export const TZ = 8 * 3600000; // 北京时间
const START = Date.UTC(2020, 0, 1) / DAY;
const ANCHOR_I = ANCHOR / DAY - START;
// 序列按种子逐日递推，前缀与总长无关；多生成一段，页面长开跨日也够用
const HORIZON = Math.max(2750, Math.ceil(((Date.now() + 8 * 3600000) / DAY - START + 60) / 250) * 250);
const MIN = 1440;
const YEAR = 365;

function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  return h >>> 0;
}
function mulberry(a) {
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function gauss(r) {
  const u = Math.max(r(), 1e-12);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r());
}

// 波动率状态：缓慢漂移，外加几段虚构的恐慌期（北京日序号, 天数, 强度, 日均漂移）
const SHOCKS = [
  [dayIndex(2020, 9, 7), 24, 0.95, -0.011],
  [dayIndex(2022, 3, 1), 190, 0.35, -0.0013],
  [dayIndex(2024, 6, 10), 18, 1.0, -0.009],
  [dayIndex(2025, 10, 20), 14, 0.9, -0.0085],
];
function dayIndex(y, m, d) {
  return Date.UTC(y, m - 1, d) / DAY - START;
}

let regime;
function regimes() {
  if (regime) return regime;
  const r = mulberry(hash('regime'));
  const level = new Float64Array(HORIZON);
  const drift = new Float64Array(HORIZON);
  let a = 0;
  for (let i = 0; i < HORIZON; i++) {
    a = 0.975 * a + 0.075 * gauss(r);
    let shock = 0;
    for (const [from, len, k, d] of SHOCKS) {
      if (i >= from && i < from + len) {
        shock = Math.max(shock, k * (1 - 0.5 * (i - from) / len));
        drift[i] += d;
      } else if (i >= from + len && i < from + len * 2.2) {
        drift[i] -= d * 0.42; // 恐慌后的修复
      }
    }
    level[i] = Math.exp(Math.max(-0.45, Math.min(0.7, a)) + shock);
  }
  regime = { level, drift };
  return regime;
}

const factorCache = new Map();
const FACTOR = {
  G: { vol: 0.115, mu: 0 },
  CN: { vol: 0.135, mu: 0.055, g: 0.75, panic: 0.8 },
  HK: { vol: 0.17, mu: 0.05, g: 0.9, panic: 0.95 },
  US: { vol: 0.09, mu: 0.1, g: 1.0, panic: 0.85 },
  JP: { vol: 0.12, mu: 0.11, g: 0.85, panic: 0.8 },
};
/** 市场因子或行业因子的日收益 */
function factor(name) {
  if (factorCache.has(name)) return factorCache.get(name);
  const out = new Float64Array(HORIZON);
  const { level, drift } = regimes();
  const r = mulberry(hash(`factor:${name}`));
  const f = FACTOR[name];
  if (f) {
    const g = f.g ? factor('G') : null;
    const s = f.vol / Math.sqrt(YEAR);
    for (let i = 0; i < HORIZON; i++) {
      out[i] = f.mu / YEAR + s * level[i] * gauss(r) + (g ? f.g * g[i] + (f.panic ?? 0) * drift[i] : 0);
    }
  } else {
    // 行业因子：带一点动量的轮动
    const s = 0.13 / Math.sqrt(YEAR);
    let m = 0;
    for (let i = 0; i < HORIZON; i++) {
      m = 0.985 * m + 0.02 * gauss(r);
      out[i] = s * (0.6 + 0.4 * level[i]) * gauss(r) + m * 0.004;
    }
  }
  factorCache.set(name, out);
  return out;
}

const insts = new Map(UNIVERSE.map(i => [i.symbol, i]));
const dailyCache = new Map();
const returnCache = new Map();

function returnsOf(symbol) {
  if (returnCache.has(symbol)) return returnCache.get(symbol);
  const inst = insts.get(symbol);
  const p = inst.sim;
  const r = mulberry(hash(`ret:${symbol}`));
  const { level } = regimes();
  const out = new Float64Array(HORIZON);
  const d = Math.sqrt(YEAR);

  if (inst.type === 'stock') {
    const mk = factor(inst.market);
    const sec = factor(inst.sector);
    const idio = (0.2 + 0.09 * Math.max(0, p.beta - 0.6)) / d;
    const load = 0.75 + 0.35 * r();
    const cap = inst.market === 'CN' ? 0.0953 : 0.22; // A 股口径 ±10% 涨跌停
    const reportOffset = Math.floor(r() * 25);
    for (let i = 0; i < HORIZON; i++) {
      let x = p.mu / YEAR + p.beta * mk[i] + load * sec[i] + idio * (0.7 + 0.3 * level[i]) * gauss(r);
      const jump = gauss(r);
      if (i % 91 === reportOffset) x += 0.042 * jump; // 财报日跳动
      out[i] = Math.max(-cap, Math.min(cap, x));
    }
  } else if (p.track) {
    const base = returnsOf(p.track);
    for (let i = 0; i < HORIZON; i++) out[i] = base[i] + 0.0004 * gauss(r);
  } else {
    const mk = p.factor ? factor(p.factor) : null;
    const tilt = (p.tilt ?? []).map(factor);
    const lead = p.follow ? returnsOf(p.follow) : null;
    const s = (p.vol ?? 0.15) / d;
    let x = 0;
    for (let i = 0; i < HORIZON; i++) {
      let step = (p.mu ?? 0) / YEAR + s * (mk || lead ? 1 : 0.65 + 0.35 * level[i]) * gauss(r);
      if (mk) step += (p.beta ?? 1) * mk[i];
      for (const t of tilt) step += (0.8 / tilt.length) * t[i];
      if (lead) step += 1.05 * lead[i];
      if (p.kappa) {
        step -= p.kappa * x;
        x += step;
      }
      out[i] = step;
    }
  }
  returnCache.set(symbol, out);
  return out;
}

const round = (x, dp) => {
  const k = 10 ** dp;
  return Math.round(x * k) / k;
};

/** 整条日线（含未来，调用方负责只揭示到当前时刻） */
function daily(symbol) {
  if (dailyCache.has(symbol)) return dailyCache.get(symbol);
  const inst = insts.get(symbol);
  const ret = returnsOf(symbol);
  const { level } = regimes();
  const n = HORIZON;
  const o = new Float64Array(n), h = new Float64Array(n), l = new Float64Array(n), c = new Float64Array(n), v = new Float64Array(n);

  let log = 0;
  const cum = new Float64Array(n);
  for (let i = 0; i < n; i++) cum[i] = log += ret[i];
  const base = Math.log(inst.sim.px) - cum[ANCHOR_I];

  let sq = 0;
  for (let i = 0; i < 1500; i++) sq += ret[i] * ret[i];
  const sd = Math.sqrt(sq / 1500);
  const r = mulberry(hash(`ohlc:${symbol}`));
  const dollar = volumeBase(inst);
  let mood = 0;
  let prev = Math.exp(base);
  for (let i = 0; i < n; i++) {
    const close = Math.exp(base + cum[i]);
    const day = sd * (0.6 + 0.4 * level[i]);
    const open = prev * Math.exp(0.12 * day * gauss(r));
    const hi = Math.max(open, close) * Math.exp(Math.abs(gauss(r)) * 0.42 * day);
    const lo = Math.min(open, close) * Math.exp(-Math.abs(gauss(r)) * 0.42 * day);
    mood = 0.93 * mood + 0.16 * gauss(r);
    o[i] = round(open, inst.dp);
    c[i] = round(close, inst.dp);
    h[i] = Math.max(round(hi, inst.dp), o[i], c[i]);
    l[i] = Math.min(round(lo, inst.dp), o[i], c[i]);
    v[i] = dollar ? Math.round((dollar / close) * Math.exp(mood + 0.2 * gauss(r) + 0.32 * Math.min(4, Math.abs(ret[i]) / sd) - 0.25)) : 0;
    prev = close;
  }
  const d = { o, h, l, c, v };
  dailyCache.set(symbol, d);
  return d;
}

function volumeBase(inst) {
  const px = inst.sim.px;
  if (inst.type === 'stock') return inst.sim.cap * 1e8 * (0.004 + 0.006 * (hash(inst.symbol) % 100) / 100);
  if (inst.type === 'index') return 0;
  if (inst.type === 'etf') return 9e8;
  if (inst.type === 'crypto') return 1.6e10;
  if (inst.type === 'commodity') return px * 2.4e5;
  return 0;
}

/**
 * 某日 1440 个分钟点的路径，严格满足当日 OHLC。
 * 先走一条随机路径定出高低点出现的时刻，再把它按 开盘→第一个极值→第二个极值→收盘 分段拉到位；
 * 越过高低价的部分向内折返，不截断，所以不会出现平线。
 */
const pathCache = new Map();
function dayPath(symbol, i) {
  const key = `${symbol}|${i}`;
  if (pathCache.has(key)) return pathCache.get(key);
  const d = daily(symbol);
  const O = d.o[i], H = d.h[i], L = d.l[i], C = d.c[i];
  const p = new Float64Array(MIN + 1);
  if (H > L) {
    const r = mulberry(hash(`path:${key}`));
    const sd = (H - L) / 1.7 / Math.sqrt(MIN); // 布朗运动的期望振幅约为标准差的 1.6 倍
    const w = new Float64Array(MIN + 1);
    let busy = 0;
    for (let k = 1; k <= MIN; k++) {
      busy = 0.98 * busy + 0.09 * gauss(r);
      w[k] = w[k - 1] + sd * Math.exp(busy - 0.1) * gauss(r);
    }
    const lean = (C - O - w[MIN]) / MIN;
    let hiK = 0, loK = 0;
    for (let k = 1; k <= MIN; k++) {
      const x = w[k] + lean * k;
      if (x > w[hiK] + lean * hiK) hiK = k;
      if (x < w[loK] + lean * loK) loK = k;
    }
    const near = () => 1 + Math.floor(90 * r());
    const place = (k, target) => (target === O && k < MIN / 2 ? 0 : target === C ? MIN : target === O ? 0 : k === 0 ? near() : k === MIN ? MIN - near() : k);
    hiK = place(hiK, H);
    loK = place(loK, L);
    if (hiK === loK) loK += loK > MIN / 2 ? -7 : 7;
    const knots = [[0, O], ...[[hiK, H], [loK, L]].filter(([k]) => k > 0 && k < MIN).sort((x, y) => x[0] - y[0]), [MIN, C]];
    for (let j = 1; j < knots.length; j++) {
      const [k0, a] = knots[j - 1], [k1, b] = knots[j];
      const fix = (b - a - (w[k1] - w[k0])) / (k1 - k0);
      for (let k = k0; k < k1; k++) {
        let x = a + w[k] - w[k0] + fix * (k - k0);
        for (let n = 0; (x > H || x < L) && n < 20; n++) x = x > H ? 2 * H - x : 2 * L - x;
        p[k] = Math.min(H, Math.max(L, x));
      }
    }
  } else p.fill(O);
  p[0] = O;
  p[MIN] = C;
  if (pathCache.size > 900) pathCache.delete(pathCache.keys().next().value);
  pathCache.set(key, p);
  return p;
}

/** 日内成交量累计比例（两端略高） */
const volShare = f => f + 0.06 * Math.sin(4 * Math.PI * f) / (4 * Math.PI) * 2;

export const sim = {
  has: s => insts.has(s),
  instruments: UNIVERSE,
  /** 毫秒 → [日序号, 当日分钟(小数)] */
  split(ms) {
    const x = (ms + TZ) / DAY - START;
    const i = Math.floor(x);
    return [i, (x - i) * MIN];
  },
  dayStart: i => (START + i) * DAY,

  /** 当前这一天已走出的部分 */
  live(symbol, ms) {
    const inst = insts.get(symbol);
    const [i, m] = this.split(ms);
    const p = dayPath(symbol, i);
    const d = daily(symbol);
    const k = Math.min(MIN - 1, Math.floor(m));
    const f = m - k;
    let price = p[k] + (p[k + 1] - p[k]) * f;
    // 秒级噪声：幅度约为一分钟波动的三分之一
    const n = mulberry(hash(symbol) ^ Math.floor(ms / 1500));
    price += (n() - 0.5) * Math.max(Math.abs(p[k + 1] - p[k]), (d.h[i] - d.l[i]) * 0.006) * 0.7;
    price = Math.min(d.h[i], Math.max(d.l[i], price));
    let hi = Math.max(p[0], price), lo = Math.min(p[0], price);
    for (let j = 1; j <= k; j++) {
      if (p[j] > hi) hi = p[j];
      if (p[j] < lo) lo = p[j];
    }
    return {
      i, price: round(price, inst.dp), open: d.o[i], high: round(hi, inst.dp), low: round(lo, inst.dp),
      prevClose: d.c[i - 1], volume: Math.round(d.v[i] * volShare(m / MIN)), minute: m,
    };
  },

  /** 日线，截止到 ms 所在日（末根为进行中） */
  dailyBars(symbol, ms, count = Infinity) {
    const d = daily(symbol);
    const now = this.live(symbol, ms);
    const from = Math.max(0, now.i - Math.min(count, now.i + 1) + 1);
    const out = new Array(now.i - from + 1);
    for (let j = from; j < now.i; j++) {
      out[j - from] = { t: (START + j) * DAY, o: d.o[j], h: d.h[j], l: d.l[j], c: d.c[j], v: d.v[j] };
    }
    out[out.length - 1] = { t: (START + now.i) * DAY, o: now.open, h: now.high, l: now.low, c: now.price, v: now.volume };
    return out;
  },

  /** 日内 K 线，step 为分钟数 */
  minuteBars(symbol, step, ms, count) {
    const inst = insts.get(symbol);
    const [today, m] = this.split(ms);
    const per = MIN / step;
    const lastK = Math.floor(m / step);
    const out = [];
    for (let day = today, k = lastK; out.length < count && day >= 0; k--) {
      if (k < 0) {
        day--;
        k = per;
        continue;
      }
      const p = dayPath(symbol, day);
      const d = daily(symbol);
      const a = k * step;
      const b = day === today && k === lastK ? Math.max(a, Math.floor(m)) : a + step;
      const r = mulberry(hash(`${symbol}|${day}|${k}|${step}`));
      let hi = Math.max(p[a], p[b]), lo = Math.min(p[a], p[b]);
      for (let j = a + 1; j < b; j++) {
        if (p[j] > hi) hi = p[j];
        if (p[j] < lo) lo = p[j];
      }
      const wick = (d.h[day] - d.l[day]) * 0.012 * Math.sqrt(step);
      let close = p[b];
      if (day === today && k === lastK) close = this.live(symbol, ms).price;
      hi = Math.min(d.h[day], Math.max(hi, close) + wick * r());
      lo = Math.max(d.l[day], Math.min(lo, close) - wick * r());
      const share = volShare(Math.min(b, day === today ? m : b) / MIN) - volShare(a / MIN);
      out.push({
        t: (START + day) * DAY - TZ + a * 60000,
        o: round(p[a], inst.dp), h: round(hi, inst.dp), l: round(lo, inst.dp), c: round(close, inst.dp),
        v: Math.round(d.v[day] * share * (0.45 + 1.1 * r())),
      });
    }
    return out.reverse();
  },

  /** 五档盘口与逐笔，只为演示 */
  depth(symbol, ms) {
    const inst = insts.get(symbol);
    const { price } = this.live(symbol, ms);
    const r = mulberry(hash(symbol) ^ Math.floor(ms / 2000) ^ 0x5bd1e995);
    const tick = 10 ** -inst.dp * Math.max(1, Math.round((price * 0.0002) / 10 ** -inst.dp));
    const unit = Math.max(inst.lot, Math.round((volumeBase(inst) || price * 1e6) / price / 86400 / inst.lot) * inst.lot);
    const lots = () => +(Math.ceil((unit * (0.3 + 3 * r())) / inst.lot) * inst.lot).toFixed(3);
    const side = s => Array.from({ length: 5 }, (_, k) => [round(price + s * tick * (k + (s > 0 ? 1 : 0)), inst.dp), lots()]);
    return { bids: side(-1), asks: side(1) };
  },
  tape(symbol, ms, n = 20) {
    const out = [];
    const inst = insts.get(symbol);
    let t = Math.floor(ms / 1500) * 1500;
    let last = this.live(symbol, t).price;
    while (out.length < n) {
      const r = mulberry(hash(symbol) ^ (t / 1500));
      const prev = this.live(symbol, t - 1500).price;
      const unit = Math.max(inst.lot, (volumeBase(inst) || last * 1e6) / last / 57600);
      out.push({ t, p: last, q: +(Math.max(1, Math.round((unit * (0.2 + 2.2 * r())) / inst.lot)) * inst.lot).toFixed(3), side: last > prev ? 'buy' : last < prev ? 'sell' : r() > 0.5 ? 'buy' : 'sell' });
      t -= 1500;
      last = prev;
    }
    return out;
  },
};
