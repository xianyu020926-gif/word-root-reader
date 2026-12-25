// K 线训练的规则：抽题、撮合、统计、随机对照、复盘。纯函数。
import { drawdown, mean, rng } from './stats.js';
import { sma } from './indicators.js';
import { fmt } from '../core/format.js';

export const WARMUP = 120; // 起点之前至少要有多少根背景
const LEAD = 250; // 最多带多少根背景，长均线才画得全
const MARGIN = 0.25; // 空头权益低于持仓市值的这个比例就强制平仓
const DAY = 86400000;
const EPOCH = Date.UTC(2000, 0, 1);
const ok = Number.isFinite;

/* ---------- 抽题 ---------- */

/** 随机抽一段：先抽标的，再抽起点。返回 {symbol, start}，没有够长的数据时为 null */
export function pickRound(symbols, barsOf, length, rnd = Math.random) {
  const pool = [...symbols];
  while (pool.length) {
    const [symbol] = pool.splice(Math.floor(rnd() * pool.length), 1);
    const room = barsOf(symbol).length - WARMUP - length;
    if (room >= 0) return { symbol, start: WARMUP + Math.floor(rnd() * (room + 1)) };
  }
  return null;
}

/** 截出一局。价格换算成起点前一天收盘 = 100，成交量换算成背景均量 = 100 万，时间换成编号，免得露出年代和身份 */
export function cutRound(bars, start, length) {
  const from = Math.max(0, start - LEAD), k0 = start - from;
  const real = bars.slice(from, start + length);
  const scale = 100 / bars[start - 1].c;
  const usual = mean(real.slice(0, k0).map(b => b.v));
  const vk = usual > 0 ? 1e6 / usual : 0;
  return {
    k0, scale, real,
    bars: real.map((b, i) => ({ t: EPOCH + i * DAY, o: b.o * scale, h: b.h * scale, l: b.l * scale, c: b.c * scale, v: Math.round(b.v * vk) })),
  };
}

/* ---------- 撮合 ---------- */

/**
 * 按动作重放前 cursor 根。bars 只含可操作的那一段。
 * actions：[{at, type, size, stop, target, price}]，at 是下单时已走完的根数，也就是成交那根的下标，按它的开盘价成交。
 * - buy 按权益的 size 买入，持空单时改为平掉空单的 size；sell 卖出多单的 size；short 按权益的 size 做空；close 全部平仓
 * - 空仓开仓时 stop、target 是相对成交价的比例；持仓后用 type 'stop' / 'target' 加 price 改价，price 为 null 表示撤掉
 * - 止损止盈盘中触发，跳空越过按开盘价成交，同一根都碰到时按止损算；走到最后一根按收盘价平仓
 */
export function play({ bars, actions = [], cursor = bars.length, capital = 100000, fee = 0 }) {
  const equity = [], fills = [], trades = [];
  let cash = capital, qty = 0, avg = NaN, stop = NaN, target = NaN, fees = 0, busy = 0, cur = null;
  const worth = p => cash + qty * p;

  const settle = (i, why) => {
    const { side, from, base, inQty, inSum, outQty, outSum, hi, lo, ...rest } = cur;
    const entry = inSum / inQty, pnl = side * (outSum - inSum) - rest.fees;
    trades.push({
      ...rest, side: side > 0 ? 'long' : 'short', from, to: i, days: i - from + (why === 'order' ? 0 : 1), why, entry, exit: outSum / outQty, pnl, ret: pnl / inSum,
      size: Math.min(1, inSum / base), best: side > 0 ? hi / entry - 1 : 1 - lo / entry, worst: side > 0 ? lo / entry - 1 : 1 - hi / entry,
    });
    cur = null;
    avg = stop = target = NaN;
  };
  /** delta > 0 买，< 0 卖；不会越过零仓位 */
  const fill = (i, price, delta, why) => {
    const size = Math.abs(delta), gross = size * price, cost = gross * fee, adding = qty * delta >= 0;
    cur ??= { side: Math.sign(delta), from: i, base: worth(price), inQty: 0, inSum: 0, outQty: 0, outSum: 0, hi: price, lo: price, fees: 0, averaged: 0, guarded: false };
    if (adding) {
      if (qty && cur.side * (price - avg) < 0) cur.averaged++;
      avg = ((qty ? Math.abs(qty) * avg : 0) + gross) / (Math.abs(qty) + size);
      cur.inQty += size;
      cur.inSum += gross;
    } else {
      cur.outQty += size;
      cur.outSum += gross;
    }
    cash -= delta * price + cost;
    fees += cost;
    cur.fees += cost;
    cur.hi = Math.max(cur.hi, price);
    cur.lo = Math.min(cur.lo, price);
    qty = delta === -qty ? 0 : qty + delta;
    fills.push({ i, price, qty: size, side: delta > 0 ? 'buy' : 'sell', why });
    if (!qty) settle(i, why);
  };
  const order = (a, i, p) => {
    if (a.type === 'stop') { stop = a.price ?? NaN; return; }
    if (a.type === 'target') { target = a.price ?? NaN; return; }
    const size = Math.min(1, a.size ?? 1), side = a.type === 'buy' ? 1 : a.type === 'short' ? -1 : 0;
    if (side && qty * side >= 0) {
      const total = worth(p), room = side > 0 ? cash : total - Math.abs(qty) * p, fresh = !qty;
      const amount = Math.min(size * total, room / (1 + fee));
      if (!(amount > total * 1e-6)) return;
      fill(i, p, (side * amount) / p, 'order');
      if (!fresh) return;
      stop = a.stop > 0 ? p * (1 - side * a.stop) : NaN;
      target = a.target > 0 ? p * (1 + side * a.target) : NaN;
    } else if (qty && (a.type === 'close' || (a.type === 'sell' && qty > 0) || (a.type === 'buy' && qty < 0))) {
      fill(i, p, a.type === 'close' || size === 1 ? -qty : -qty * size, 'order');
    }
  };

  for (let i = 0; i < Math.min(cursor, bars.length); i++) {
    const b = bars[i];
    for (const a of actions) if (a.at === i) order(a, i, b.o);
    if (qty) {
      busy++;
      cur.guarded ||= ok(stop);
      const s = Math.sign(qty);
      if (s > 0 ? b.l <= stop : b.h >= stop) fill(i, s > 0 ? Math.min(stop, b.o) : Math.max(stop, b.o), -qty, 'stop');
      else if (s > 0 ? b.h >= target : b.l <= target) fill(i, s > 0 ? Math.max(target, b.o) : Math.min(target, b.o), -qty, 'target');
    }
    if (qty) {
      cur.hi = Math.max(cur.hi, b.h);
      cur.lo = Math.min(cur.lo, b.l);
      if (qty < 0 && worth(b.c) < -qty * b.c * MARGIN) fill(i, b.c, -qty, 'margin');
      else if (i === bars.length - 1) fill(i, b.c, -qty, 'end');
    }
    equity.push(worth(b.c));
  }
  return { cash, qty, avg, stop, target, fees, busy, equity, fills, trades };
}

/** 第一根开盘全仓买入并一直持有。closed 表示末根收盘卖出并扣费 */
export function buyHold(bars, capital, fee = 0, closed = true) {
  const q = bars.length ? capital / (bars[0].o * (1 + fee)) : 0;
  return bars.map((b, i) => q * b.c * (closed && i === bars.length - 1 ? 1 - fee : 1));
}

/* ---------- 随机对照 ---------- */

/** 从 0..n-1 里不重复地抽 k 个，升序 */
function sample(n, k, rnd) {
  const got = new Set();
  for (let j = n - k; j < n; j++) {
    const x = Math.floor(rnd() * (j + 1));
    got.add(got.has(x) ? j : x);
  }
  return [...got].sort((a, b) => a - b);
}

/** n 个随机交易者的收益率：同一段行情，交易次数、多空和仓位都和本局相同，只有进出时间随机 */
export function randomTraders({ bars, trades, fee = 0, n = 500, seed = 1 }) {
  const m = Math.min(trades.length, Math.floor((bars.length + 1) / 2));
  if (!m) return [];
  const price = [...bars.map(b => b.o), bars[bars.length - 1].c];
  const rnd = rng(seed);
  return Array.from({ length: n }, () => {
    const at = sample(price.length, 2 * m, rnd);
    const plan = [...trades];
    let e = 1;
    for (let j = 0; j < m; j++) {
      const [t] = plan.splice(Math.floor(rnd() * plan.length), 1);
      const g = price[at[2 * j + 1]] / price[at[2 * j]];
      e *= Math.max(0, 1 + t.size * ((t.side === 'long' ? 1 : -1) * (g - 1) - fee * (1 + g)));
    }
    return e - 1;
  });
}
/** 比多大比例的人好，并列各算一半 */
export function rankOf(x, list) {
  return list.length ? list.reduce((s, v) => s + (v < x ? 1 : v === x ? 0.5 : 0), 0) / list.length : NaN;
}

/* ---------- 结算 ---------- */
export function score({ bars, actions, capital, fee, seed, rivals = 500 }) {
  const r = play({ bars, actions, capital, fee });
  const hold = buyHold(bars, capital, fee);
  const total = list => list[list.length - 1] / capital - 1;
  const win = r.trades.filter(t => t.pnl > 0), lose = r.trades.filter(t => t.pnl < 0);
  const random = randomTraders({ bars, trades: r.trades, fee, n: rivals, seed });
  const ret = total(r.equity);
  return {
    ...r, hold, ret, holdRet: total(hold), maxDD: drawdown([capital, ...r.equity]).max, holdDD: drawdown([capital, ...hold]).max,
    winRate: win.length / r.trades.length, payoff: mean(win.map(t => t.pnl)) / -mean(lose.map(t => t.pnl)), exposure: r.busy / bars.length,
    random, percentile: rankOf(ret, random),
  };
}

const TIPS = {
  hold: '进场时就把止损挂上，到价就走，盈利单多给几天。', stop: '每次进场先定好最多亏多少，再决定买多少。', giveback: '浮盈超过 4% 之后，把止损移到成本价。',
  chase: '急涨之后先等回落，或者只用 25% 仓位试探。', knife: '等价格重新站上 20 日均线再买。', averaged: '只在浮盈时加仓。',
  churn: '给自己限定次数，20 天内最多进场一次。', idle: '均线向上时，至少留四分之一仓位在场内。', revenge: '止损之后先看三天，再决定要不要进场。',
};

/**
 * 复盘：按固定规则找出最突出的几个问题。r 是 score 的结果，bars 是背景加可操作段，k0 是可操作段的起点。
 * 返回 {text, tip, points:[{key,weight,text}]}
 */
export function review(r, { bars, k0, capital }) {
  const T = r.trades, gap = r.ret - r.holdRet;
  const head = `收益 ${fmt.spct(r.ret)}，${gap >= 0 ? '跑赢' : '落后'}买入持有 ${fmt.num(Math.abs(gap) * 100, 1)} 个百分点`;
  if (!T.length) return { text: `这一局没有交易，同期买入持有 ${fmt.spct(r.holdRet)}。`, tip: '先用 25% 仓位进场一次，有了结果才知道该改什么。', points: [] };
  const win = T.filter(t => t.pnl > 0), lose = T.filter(t => t.pnl < 0);
  const days = list => mean(list.map(t => t.days)), avg = list => mean(list.map(t => t.ret));
  const c = bars.map(b => b.c), ma = sma(c, 20);
  const points = [];
  const add = (key, weight, text) => points.push({ key, weight, text });

  const ratio = days(lose) / Math.max(days(win), 0.5);
  if (ratio >= 1.5) add('hold', 2 + ratio, `亏损单平均拿了 ${fmt.num(days(lose), 1)} 天，盈利单只拿 ${fmt.num(days(win), 1)} 天，前者是后者的 ${fmt.num(ratio, 1)} 倍`);
  const worst = T.reduce((a, t) => (t.ret < a.ret ? t : a));
  if (worst.ret <= -0.08 && !worst.guarded) add('stop', 3 - worst.ret * 20, `最大一笔亏了 ${fmt.pct(-worst.ret, 1)}，整段持仓都没有设止损`);
  const lost = T.filter(t => t.best >= 0.04 && t.ret < t.best * 0.3).sort((a, b) => b.best - b.ret - a.best + a.ret);
  if (lost.length) add('giveback', 1 + 1.2 * lost.length, `有 ${lost.length} 笔浮盈超过 4% 后又还了回去，最明显的一笔从 ${fmt.spct(lost[0].best, 1)} 变成 ${fmt.spct(lost[0].ret, 1)}`);

  // 做多进场时的环境，按下单那天的收盘看
  const longs = T.filter(t => t.side === 'long');
  const entries = (key, test, text) => {
    const hit = longs.filter(t => test(k0 + t.from - 1));
    if (hit.length && hit.length >= longs.length / 2 && avg(hit) < 0) add(key, 1 + hit.length, `${longs.length} 笔买入里有 ${hit.length} 笔${text}，平均结果 ${fmt.spct(avg(hit), 1)}`);
  };
  entries('chase', i => c[i] / c[i - 5] - 1 >= 0.06, '是在 5 天已经涨了 6% 以上之后追进去的');
  entries('knife', i => c[i] < ma[i] && ma[i] < ma[i - 5], '买在向下的 20 日均线下方');

  const averaged = lose.reduce((s, t) => s + t.averaged, 0);
  if (averaged) add('averaged', 2.5 + averaged, `有 ${averaged} 次在浮亏时加仓，最后还是亏损离场`);
  if (r.fees / capital >= 0.01) add('churn', 1 + (r.fees / capital) * 100, `手续费吃掉了本金的 ${fmt.pct(r.fees / capital, 1)}，平均每笔只拿 ${fmt.num(days(T), 1)} 天`);
  if (r.exposure < 0.3 && r.holdRet > 0.05 && gap < 0) add('idle', 2 + r.holdRet * 10, `只有 ${fmt.pct(r.exposure, 0)} 的时间持仓，而同期上涨了 ${fmt.pct(r.holdRet, 1)}，差距主要来自不在场`);
  const again = T.filter((t, i) => i && T[i - 1].pnl < 0 && t.from - T[i - 1].to <= 1 && t.pnl < 0).length;
  if (again >= 2) add('revenge', 1.5 + again, `有 ${again} 次刚亏损离场就马上再进场，接着又亏`);

  points.sort((a, b) => b.weight - a.weight).splice(3);
  const body = points.length ? points.map(p => p.text).join('；')
    : `没有明显的纪律问题${lose.length ? `，亏损单平均 ${fmt.num(days(lose), 1)} 天就离场，最大一笔亏 ${fmt.pct(-worst.ret, 1)}` : ''}`;
  return { text: `${head}，${T.length} 笔交易赢了 ${win.length} 笔。${body}。`, tip: points.length ? TIPS[points[0].key] : '换一段更长的行情，看看同样的做法是否还有效。', points };
}

/** 历次成绩：总体平均，以及最近 10 局的滑动平均百分位 */
export function progress(list) {
  const rows = [...list].sort((a, b) => a.at - b.at);
  const avg = f => mean(rows.map(f).filter(ok));
  return {
    rows, n: rows.length, beat: rows.length ? rows.filter(r => r.ret > r.hold).length / rows.length : NaN,
    excess: avg(r => r.ret - r.hold), percentile: avg(r => r.percentile), winRate: avg(r => r.winRate), maxDD: avg(r => r.maxDD),
    smooth: rows.map((_, i) => mean(rows.slice(Math.max(0, i - 9), i + 1).map(r => r.percentile).filter(ok))),
  };
}
