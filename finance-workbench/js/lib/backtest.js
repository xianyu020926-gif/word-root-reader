// 回测引擎、内置策略和条件表达式。
// 目标仓位 target 取 -1…1，用截至当根收盘的信息算出；默认在下一根开盘成交，因此不会用到未来数据。

import { barsPerYear } from './stats.js';
import {
  adx, atr, boll, cci, cross, donchian, ema, highest, hv, kdj, lowest, macd, obv, roc, rollSum, rsi, sma, stdev, supertrend, vwap, wma, wr,
} from './indicators.js';
import { perf } from './perf.js';

const isNum = Number.isFinite;
const closes = bars => bars.map(b => b.c);
const P = (key, label, def, min, max, step = 1) => ({ key, label, def, min, max, step });

// ───────────────────────── 内置策略 ─────────────────────────

/** 逐根推进的状态机：fn(i, 当前仓位) 返回新仓位，返回 undefined 表示不变。 */
function walk(n, fn) {
  const out = new Array(n);
  let pos = 0;
  for (let i = 0; i < n; i++) {
    const next = fn(i, pos);
    if (next !== undefined) pos = next;
    out[i] = pos;
  }
  return out;
}

/** 按差值的正负持多或持空；恰好为零时维持原仓位，预热期空仓。 */
const bySign = diff => walk(diff.length, i => (isNum(diff[i]) ? Math.sign(diff[i]) || undefined : 0));

const BUILTIN = [
  {
    key: 'smaCross', name: '双均线交叉', desc: '短期均线在长期均线上方时做多，跌到下方时离场或做空。趋势行情有效，横盘时会反复亏小钱。',
    params: [P('fast', '短均线', 10, 2, 120), P('slow', '长均线', 30, 5, 250)],
    valid: p => p.fast < p.slow,
    signal(bars, { fast, slow }) {
      const c = closes(bars), a = sma(c, fast), b = sma(c, slow);
      return bySign(a.map((v, i) => v - b[i]));
    },
  },
  {
    key: 'emaTriple', name: 'EMA 三线', desc: '三条指数均线由短到长依次排列（多头排列）时做多，反向排列时做空，排列被打乱就离场。',
    params: [P('n1', '短线', 8, 2, 60), P('n2', '中线', 21, 5, 120), P('n3', '长线', 55, 10, 250)],
    valid: p => p.n1 < p.n2 && p.n2 < p.n3,
    signal(bars, { n1, n2, n3 }) {
      const c = closes(bars), a = ema(c, n1), b = ema(c, n2), d = ema(c, n3);
      return c.map((_, i) => (a[i] > b[i] && b[i] > d[i] ? 1 : a[i] < b[i] && b[i] < d[i] ? -1 : 0));
    },
  },
  {
    key: 'macd', name: 'MACD 金叉死叉', desc: 'DIF 在 DEA 上方时做多，下方时离场或做空。比双均线更早反应，假信号也更多。',
    params: [P('fast', '快线', 12, 3, 60), P('slow', '慢线', 26, 10, 120), P('signal', '信号线', 9, 2, 50)],
    valid: p => p.fast < p.slow,
    signal(bars, p) { return bySign(macd(closes(bars), p.fast, p.slow, p.signal).hist); },
  },
  {
    key: 'rsi', name: 'RSI 超买超卖', desc: 'RSI 跌破下限时买入，升破上限时离场或做空。赌的是回调后反弹，单边下跌时会越套越深，宜配合止损。',
    params: [P('n', '周期', 14, 2, 60), P('low', '超卖线', 30, 5, 50), P('high', '超买线', 70, 50, 95)],
    valid: p => p.low < p.high,
    signal(bars, { n, low, high }) {
      const r = rsi(closes(bars), n);
      return walk(bars.length, i => (r[i] < low ? 1 : r[i] > high ? -1 : undefined));
    },
  },
  {
    key: 'bollRevert', name: '布林带回归', desc: '收盘跌破下轨时买入，回到中轨离场；突破上轨时做空，回到中轨平仓。适合区间震荡。',
    params: [P('n', '周期', 20, 5, 120), P('k', '标准差倍数', 2, 0.5, 4, 0.1)],
    signal(bars, { n, k }) {
      const c = closes(bars), b = boll(c, n, k);
      return walk(c.length, (i, pos) => (c[i] < b.low[i] ? 1 : c[i] > b.up[i] ? -1 : pos * (c[i] - b.mid[i]) >= 0 ? 0 : undefined));
    },
  },
  {
    key: 'bollBreak', name: '布林带突破', desc: '收盘站上上轨时顺势做多，跌回中轨离场；跌破下轨时做空。适合波动收窄之后的启动。',
    params: [P('n', '周期', 20, 5, 120), P('k', '标准差倍数', 2, 0.5, 4, 0.1)],
    signal(bars, { n, k }) {
      const c = closes(bars), b = boll(c, n, k);
      return walk(c.length, (i, pos) => (c[i] > b.up[i] ? 1 : c[i] < b.low[i] ? -1 : pos * (c[i] - b.mid[i]) < 0 ? 0 : undefined));
    },
  },
  {
    key: 'turtle', name: '唐奇安通道突破（海龟）', desc: '收盘创近 n 根新高时买入，跌破近 m 根新低时离场，做空相反。胜率低，靠少数大趋势赚钱。',
    params: [P('entry', '入场周期', 20, 5, 120), P('exit', '离场周期', 10, 3, 60)],
    valid: p => p.exit <= p.entry,
    signal(bars, p) {
      // 通道取截至上一根，否则当根收盘永远不可能突破自己的高点
      const a = donchian(bars, p.entry), b = donchian(bars, p.exit), c = closes(bars);
      return walk(c.length, (i, pos) => {
        if (c[i] > a.up[i - 1]) return 1;
        if (c[i] < a.low[i - 1]) return -1;
        if (pos > 0 && c[i] < b.low[i - 1]) return 0;
        if (pos < 0 && c[i] > b.up[i - 1]) return 0;
        return undefined;
      });
    },
  },
  {
    key: 'momentum', name: '动量（ROC）', desc: '近 n 根涨幅超过门槛时做多，跌幅超过门槛时做空，介于两者之间空仓。',
    params: [P('n', '回看周期', 60, 2, 250), P('th', '门槛 %', 0, 0, 30, 0.5)],
    signal(bars, { n, th }) { return roc(closes(bars), n).map(r => (r > th / 100 ? 1 : r < -th / 100 ? -1 : 0)); },
  },
  {
    key: 'supertrend', name: '超级趋势', desc: '收盘在 ATR 跟踪线上方时做多，跌破后离场或做空。波动越大，止损线离得越远。',
    params: [P('n', 'ATR 周期', 10, 3, 60), P('k', 'ATR 倍数', 3, 1, 8, 0.1)],
    signal(bars, { n, k }) { return supertrend(bars, n, k).dir.map(d => (isNum(d) ? d : 0)); },
  },
  {
    key: 'kdj', name: 'KDJ 低位金叉', desc: 'K 在低位上穿 D 时买入，在高位下穿 D 时离场或做空。反应很快，交易频繁，手续费影响大。',
    params: [P('n', '周期', 9, 3, 60), P('low', '低位线', 30, 10, 50), P('high', '高位线', 70, 50, 90)],
    valid: p => p.low < p.high,
    signal(bars, { n, low, high }) {
      const { k, d } = kdj(bars, n, 3, 3), x = cross(k, d);
      return walk(bars.length, i => (x[i] > 0 && k[i] < low ? 1 : x[i] < 0 && k[i] > high ? -1 : undefined));
    },
  },
  {
    key: 'zscore', name: '均值回归（Z 分数）', desc: '价格低于均值若干个标准差时买入，偏离收敛后离场，做空相反。假设价格会回到均值，趋势市中风险大。',
    params: [P('n', '周期', 20, 5, 250), P('enter', '入场倍数', 2, 0.5, 4, 0.1), P('exit', '离场倍数', 0.5, 0, 2, 0.1)],
    valid: p => p.exit < p.enter,
    signal(bars, p) {
      const c = closes(bars), m = sma(c, p.n), s = stdev(c, p.n);
      const z = c.map((v, i) => (s[i] > 0 ? (v - m[i]) / s[i] : isNum(s[i]) ? 0 : NaN));
      return walk(c.length, (i, pos) => (z[i] < -p.enter ? 1 : z[i] > p.enter ? -1 : pos * z[i] >= -p.exit ? 0 : undefined));
    },
  },
  {
    key: 'volTarget', name: '波动率目标仓位', desc: '一直做多，但按近期波动率调整仓位：越动荡仓位越低，让组合波动保持在目标附近。',
    params: [P('vol', '目标年化波动 %', 15, 2, 60), P('n', '波动率周期', 20, 5, 120), P('band', '调仓门槛 %', 10, 0, 50)],
    signal(bars, { vol, n, band }) {
      const s = hv(closes(bars), n, barsPerYear(bars));
      return walk(bars.length, (i, pos) => {
        if (!isNum(s[i])) return 0;
        const w = s[i] > 0 ? Math.min(1, vol / 100 / s[i]) : 1;
        return !pos || Math.abs(w - pos) > band / 100 ? w : undefined;
      });
    },
  },
  {
    key: 'dca', name: '定投', desc: '把资金等分成若干期，每隔固定根数买入一份，投完后一直持有。摊平买入成本，不判断涨跌。',
    params: [P('every', '间隔根数', 20, 1, 120), P('times', '期数', 24, 1, 240)],
    signal(bars, { every, times }) {
      // 目标仓位要跟着持仓市值走，才能保证每期只买入一份、从不因为上涨而卖出
      let units = 0, cash = 1, done = 0;
      return walk(bars.length, i => {
        if (i % every || done >= times) return undefined;
        done++;
        cash = 1 - done / times;
        units += 1 / times / bars[i].c;
        return done === times ? 1 : units * bars[i].c / (units * bars[i].c + cash);
      });
    },
  },
  {
    key: 'grid', name: '网格交易', desc: '以起始价为中心划出等比网格，半仓起步，每跌一格加仓、每涨一格减仓。震荡市有利，单边上涨会过早卖光。',
    params: [P('step', '每格间距 %', 5, 0.5, 30, 0.5), P('levels', '单边格数', 5, 1, 30)],
    signal(bars, { step, levels }) {
      const base = bars[0]?.c, at = k => base * Math.pow(1 + step / 100, k);
      let g = 0;
      return walk(bars.length, i => {
        while (g > -levels && bars[i].c <= at(g - 1)) g--;
        while (g < levels && bars[i].c >= at(g + 1)) g++;
        return 0.5 - g / (2 * levels);
      });
    },
  },
  {
    key: 'maAtr', name: '均线 + ATR 止损', desc: '收盘上穿均线时买入，之后止损线随最高收盘价上移，跌破“最高价 − k 倍 ATR”离场，做空相反。',
    params: [P('n', '均线周期', 50, 5, 250), P('m', 'ATR 周期', 14, 3, 60), P('k', 'ATR 倍数', 3, 0.5, 8, 0.1)],
    signal(bars, { n, m, k }) {
      const c = closes(bars), x = cross(c, sma(c, n)), a = atr(bars, m);
      let line = NaN;
      return walk(c.length, (i, pos) => {
        if (x[i] && isNum(a[i])) { line = c[i] - x[i] * k * a[i]; return x[i]; }
        if (!pos) return undefined;
        const next = c[i] - pos * k * a[i];
        if (pos * (next - line) > 0) line = next;
        return pos * (c[i] - line) < 0 ? 0 : undefined;
      });
    },
  },
  {
    key: 'buyHold', name: '买入持有', desc: '第一根之后买入并一直持有，用来做其他策略的对照。',
    params: [], signal: bars => bars.map(() => 1),
  },
];

export const defaultParams = s => Object.fromEntries((s?.params || []).map(p => [p.key, p.def]));

/** 内置策略。signal(bars, params) 会补齐缺省参数，返回与 bars 等长的目标仓位（-1…1）。 */
export const STRATEGIES = BUILTIN.map(s => ({
  ...s, signal: (bars, params) => s.signal(Array.isArray(bars) ? bars : [], { ...defaultParams(s), ...params }),
}));

export const findStrategy = key => STRATEGIES.find(s => s.key === key);

/** 把 target 数组、target 函数、策略对象或策略 key 统一成目标仓位数组。 */
function resolveTarget({ bars, target, strategy, params }) {
  if (typeof target === 'function') return target(bars);
  if (target) return target;
  const s = typeof strategy === 'string' ? findStrategy(strategy) : strategy;
  return s?.signal ? s.signal(bars, { ...defaultParams(s), ...params }) : [];
}

// ───────────────────────── 回测引擎 ─────────────────────────

/**
 * 单标的回测。
 * - 目标仓位变化时才调仓，之后任由市值漂移；仓位金额 = 目标 × size × 当时净值，已扣手续费和滑点，满仓不会透支。
 * - fee、slip 是单边费率（小数），买卖都收；做空不计融券成本。
 * - stop、takeProfit、trail 是相对持仓均价（trail 相对持仓以来最好价）的比例，盘中触发。
 *   同一根里止损止盈都碰到时按止损算；跳空越过按开盘价成交；移动止损只用截至上一根的最好价。
 * - 止损止盈离场后，要等策略信号归零或反向才会重新进场。
 * - 减仓按持仓均价结转盈亏，每次减仓记一笔；Σ成交盈亏 + 未平仓盈亏 = 期末净值 − 本金。
 * - lot>0 时按整手向下取整；closeOut=true 时在末根收盘平仓。
 */
export function run(options = {}) {
  const {
    capital = 100000, fee = 0, slip = 0, exec = 'nextOpen', stop = 0, takeProfit = 0, trail = 0,
    short = false, size = 1, lot = 0, closeOut = false, rf = 0, ppy,
  } = options;
  const bars = Array.isArray(options.bars) ? options.bars : [], n = bars.length;
  const raw = resolveTarget({ ...options, bars }) || [];
  const goal = Array.from({ length: n }, (_, i) => (isNum(raw[i]) ? Math.max(short ? -1 : 0, Math.min(1, raw[i])) : 0));

  const equity = new Array(n), cashAt = new Array(n), qtyAt = new Array(n), weights = new Array(n), trades = [];
  let cash = capital, qty = 0, avg = 0, openCost = 0, entryAt = 0, hi = 0, lo = 0;
  let held = 0, blocked = 0, fees = 0, slippage = 0, traded = 0, exposed = 0;

  const settle = (i, amount, price, cost, reason, open = false) => {
    const s = Math.sign(qty), share = openCost * amount / Math.abs(qty);
    const pnl = s * amount * (price - avg) - cost - share, top = Math.max(hi, price), bottom = Math.min(lo, price);
    trades.push({
      side: s > 0 ? 'long' : 'short', entryT: bars[entryAt].t, entryPrice: avg, exitT: bars[i].t, exitPrice: price, qty: amount,
      pnl, ret: pnl / (avg * amount), bars: i - entryAt,
      mae: Math.min(0, s > 0 ? bottom / avg - 1 : 1 - top / avg), mfe: Math.max(0, s > 0 ? top / avg - 1 : 1 - bottom / avg),
      cost: cost + share, reason, open, entryIndex: entryAt, exitIndex: i,
    });
    return share;
  };

  /** 成交 delta 股（正买负卖），不会越过零仓位；反手由调用方拆成先平后开。 */
  const fillOrder = (i, price, delta, reason) => {
    const fill = price * (1 + Math.sign(delta) * slip), amount = Math.abs(delta), cost = amount * fill * fee;
    cash -= delta * fill + cost;
    fees += cost; slippage += amount * price * slip; traded += amount * fill;
    if (qty * delta >= 0) {
      if (!qty) { entryAt = i; hi = lo = fill; }
      avg = (Math.abs(qty) * avg + amount * fill) / (Math.abs(qty) + amount);
      openCost += cost;
      qty += delta;
    } else {
      openCost -= settle(i, amount, fill, cost, reason);
      qty = amount === Math.abs(qty) ? 0 : qty + delta;
      if (!qty) openCost = avg = 0;
    }
  };

  const rebalance = (i, price, w) => {
    if (qty && Math.sign(w) !== Math.sign(qty)) fillOrder(i, price, -qty, w ? '反手' : '信号平仓');
    if (!w) return;
    const worth = cash + qty * price;
    let want = worth > 0 ? w * size * worth / (price * (1 + slip) * (1 + fee)) : 0;
    if (lot > 0) want = Math.sign(want) * Math.floor(Math.abs(want) / lot + 1e-9) * lot;
    const delta = want - qty;
    if (Math.abs(delta) * price > worth * 1e-9) fillOrder(i, price, delta, want ? '减仓' : '信号平仓');
  };

  /** 按信号调仓。被止损止盈打掉的方向，要等信号归零或反向才放行。 */
  const follow = (i, price, w) => {
    if (blocked) { if (Math.sign(w) === blocked) return; blocked = 0; }
    if (w === held || !(price > 0)) return;
    held = w;
    rebalance(i, price, w);
  };

  const exit = (i, price, reason) => { blocked = Math.sign(qty); held = 0; fillOrder(i, price, -qty, reason); };

  /** 当前生效的止损价（固定止损和移动止损取更近的一个）与止盈价。 */
  const levels = () => {
    const s = Math.sign(qty);
    let stopAt = stop > 0 ? avg * (1 - s * stop) : NaN, why = '止损';
    if (trail > 0) {
      const t = (s > 0 ? hi : lo) * (1 - s * trail);
      if (!(s * stopAt >= s * t)) { stopAt = t; why = '移动止损'; }
    }
    return { s, stopAt, why, goalAt: takeProfit > 0 ? avg * (1 + s * takeProfit) : NaN };
  };

  const exitAtOpen = i => {
    const { s, stopAt, why, goalAt } = levels(), o = bars[i].o;
    if (s * (o - stopAt) <= 0) exit(i, o, why);
    else if (s * (o - goalAt) >= 0) exit(i, o, '止盈');
    return !qty;
  };

  const exitIntrabar = i => {
    const { s, stopAt, why, goalAt } = levels(), b = bars[i];
    if (s * ((s > 0 ? b.l : b.h) - stopAt) <= 0) {
      // 开仓当根的止损价可能已在开盘价之外（止损比滑点还小），此时同样按开盘价成交
      exit(i, s > 0 ? Math.min(stopAt, b.o) : Math.max(stopAt, b.o), why);
    } else if (s * ((s > 0 ? b.h : b.l) - goalAt) >= 0) {
      if (s > 0) lo = Math.min(lo, b.l); else hi = Math.max(hi, b.h);
      exit(i, s > 0 ? Math.max(goalAt, b.o) : Math.min(goalAt, b.o), '止盈');
    }
  };

  const guarded = stop > 0 || takeProfit > 0 || trail > 0;
  for (let i = 0; i < n; i++) {
    const b = bars[i];
    if (exec === 'close') {
      if (qty && guarded && !exitAtOpen(i)) exitIntrabar(i);
      if (qty) { hi = Math.max(hi, b.h); lo = Math.min(lo, b.l); }
      if (!closeOut || i < n - 1) follow(i, b.c, goal[i]);
    } else {
      const w = i ? goal[i - 1] : 0;
      const stopped = qty && guarded && Math.sign(w) === Math.sign(qty) && exitAtOpen(i);
      if (i && !stopped) follow(i, b.o, w);
      if (qty && guarded) exitIntrabar(i);
      if (qty) { hi = Math.max(hi, b.h); lo = Math.min(lo, b.l); }
    }
    if (qty && cash + qty * b.c <= 0) exit(i, b.c, '爆仓');
    if (qty && closeOut && i === n - 1) exit(i, b.c, '期末平仓');
    cashAt[i] = cash; qtyAt[i] = qty;
    equity[i] = cash + qty * b.c;
    weights[i] = qty ? qty * b.c / equity[i] : 0;
    if (qty) exposed++;
  }
  if (qty) settle(n - 1, Math.abs(qty), bars[n - 1].c, 0, '持仓中', true);

  const times = bars.map(b => b.t), bench = bars.map(b => capital * b.c / bars[0].c);
  const exposure = n ? exposed / n : NaN;
  const base = perf(equity, times, { rf, bench, ppy });
  const metrics = {
    ...base, periodWinRate: base.winRate, ...tradeStats(trades),
    exposure, turnover: n ? traded / (equity.reduce((s, v) => s + v, 0) / n) : NaN, totalCost: fees + slippage, fees, slippage,
  };
  return { equity, times, bench, trades, exposure, metrics, cash: cashAt, qty: qtyAt, weights, target: goal };
}

/** 逐笔统计，只算已平仓的。avgLoss 是负数；expectancy 是每笔平均盈亏金额，avgRet 是每笔平均收益率。 */
export function tradeStats(trades) {
  const done = trades.filter(t => !t.open), win = done.filter(t => t.pnl > 0), lose = done.filter(t => t.pnl < 0);
  const total = list => list.reduce((s, t) => s + t.pnl, 0), avg = list => (list.length ? total(list) / list.length : NaN);
  let run = 0, maxConsecWins = 0, maxConsecLosses = 0;
  for (const t of done) {
    const s = Math.sign(t.pnl);
    run = s && s === Math.sign(run) ? run + s : s;
    maxConsecWins = Math.max(maxConsecWins, run);
    maxConsecLosses = Math.max(maxConsecLosses, -run);
  }
  return {
    trades: done.length, openTrades: trades.length - done.length,
    winRate: win.length / done.length,
    profitFactor: total(win) / Math.abs(total(lose)),
    avgWin: avg(win), avgLoss: avg(lose), payoff: avg(win) / Math.abs(avg(lose)),
    expectancy: avg(done), avgRet: done.reduce((s, t) => s + t.ret, 0) / done.length, avgBars: done.reduce((s, t) => s + t.bars, 0) / done.length,
    maxConsecWins, maxConsecLosses,
  };
}

// ───────────────────────── 参数寻优 ─────────────────────────

const LOWER_IS_BETTER = new Set(['vol', 'ddLength', 'ddDays', 'ulcer', 'te', 'var95', 'cvar95', 'downCapture', 'turnover', 'totalCost', 'fees', 'slippage', 'maxConsecLosses']);
const score = (metrics, metric) => { const v = metrics[metric]; return Number.isNaN(v) || v === undefined ? -Infinity : LOWER_IS_BETTER.has(metric) ? -v : v; };

/** 展开参数网格。每项可以是数组，或 {min,max,step}；策略声明了 valid 时剔除不合理的组合。 */
export function expandGrid(grid, strategy) {
  let out = [{}];
  for (const [key, spec] of Object.entries(grid || {})) {
    const values = Array.isArray(spec) ? spec : typeof spec === 'number' ? [spec] : [];
    if (!Array.isArray(spec) && spec?.step > 0) {
      const count = Math.floor((spec.max - spec.min) / spec.step + 1e-9);
      for (let i = 0; i <= count; i++) values.push(+(spec.min + i * spec.step).toFixed(10));
    }
    if (values.length) out = out.flatMap(p => values.map(v => ({ ...p, [key]: v })));
  }
  const base = defaultParams(strategy);
  return out.map(p => ({ ...base, ...p })).filter(p => !strategy?.valid || strategy.valid(p));
}

/** 时间片：连续计算超过 12ms 就让出一次事件循环，并检查是否已取消。取消时以 AbortError 拒绝。 */
function slicer(signal) {
  let last = performance.now();
  signal?.throwIfAborted();
  return async () => {
    if (performance.now() - last < 12) return;
    await new Promise(r => setTimeout(r, 0));
    signal?.throwIfAborted();
    last = performance.now();
  };
}

const asStrategy = s => (typeof s === 'string' ? findStrategy(s) : s);

/** 网格寻优，返回按 metric 从好到差排序的 [{params, metrics}]；无法计算的排在最后。其余参数原样传给 run。 */
export async function optimize({ bars = [], strategy, grid, metric = 'sharpe', onProgress, signal, ...rest }) {
  const s = asStrategy(strategy), combos = s ? expandGrid(grid, s) : [], out = [], pause = slicer(signal);
  const ppy = rest.ppy ?? barsPerYear(bars);
  for (const params of combos) {
    out.push({ params, metrics: run({ ...rest, ppy, bars, strategy: s, params }).metrics });
    onProgress?.(out.length, combos.length);
    await pause();
  }
  return out.sort((a, b) => score(b.metrics, metric) - score(a.metrics, metric) || 0);
}

/**
 * 滚动前推：用前 trainBars 根选参数，在随后 testBars 根上检验，窗口依次后移，把各段样本外净值首尾相接。
 * 信号只依赖过去，所以每组参数的信号在全样本上算一次再切片，等价于带预热逐段计算。
 * 每段从空仓开始、末根收盘平仓（计费用）；anchored=true 时训练窗口从头累积。
 * segments 里的 From/To 是时间，对应下标在 index 里（训练、检验各为闭区间）。
 */
export async function walkForward({ bars = [], strategy, grid, metric = 'sharpe', trainBars = 250, testBars = 60, anchored = false, capital = 100000, onProgress, signal, ...rest }) {
  const s = asStrategy(strategy), n = bars.length, combos = s ? expandGrid(grid, s) : [], pause = slicer(signal);
  const segments = [], equity = [], times = [], trades = [], ppy = rest.ppy ?? barsPerYear(bars);
  const empty = { segments, equity, times, bench: [], trades, metrics: perf([], []) };
  if (!combos.length || !(trainBars >= 2) || !(testBars >= 1) || n <= trainBars) return empty;

  const targets = [];
  for (const params of combos) { targets.push(s.signal(bars, params)); await pause(); }
  const total = Math.ceil((n - trainBars) / testBars) * combos.length;
  const slice = (k, from, to, extra) => run({ ...rest, ppy, ...extra, bars: bars.slice(from, to), target: targets[k].slice(from, to) });

  let worth = capital, done = 0;
  equity.push(worth); times.push(bars[trainBars - 1].t);
  for (let at = trainBars; at < n; at += testBars) {
    const from = anchored ? 0 : at - trainBars, end = Math.min(n, at + testBars);
    let best = 0, bestScore = -Infinity, trainMetric = NaN;
    for (let k = 0; k < combos.length; k++) {
      const { metrics } = slice(k, from, at, { capital }), v = score(metrics, metric);
      if (!k || v > bestScore) { best = k; bestScore = v; trainMetric = metrics[metric]; }
      onProgress?.(++done, total);
      await pause();
    }
    // 多带一根作为起点：训练末根收盘的信号，在检验首根开盘成交
    const r = slice(best, at - 1, end, { capital: worth, closeOut: true });
    segments.push({
      trainFrom: bars[from].t, trainTo: bars[at - 1].t, testFrom: bars[at].t, testTo: bars[end - 1].t,
      params: combos[best], trainMetric, testMetric: r.metrics[metric],
      testReturn: r.equity[r.equity.length - 1] / worth - 1, index: { train: [from, at - 1], test: [at, end - 1] },
    });
    for (let i = 1; i < r.equity.length; i++) { equity.push(r.equity[i]); times.push(r.times[i]); }
    trades.push(...r.trades);
    worth = r.equity[r.equity.length - 1];
  }
  const b0 = bars[trainBars - 1].c, bench = bars.slice(trainBars - 1).map(b => capital * b.c / b0);
  return { segments, equity, times, bench, trades, metrics: { ...perf(equity, times, { bench, ppy }), ...tradeStats(trades) } };
}

// ───────────────────────── 条件表达式 ─────────────────────────

export class RuleError extends Error {
  constructor(message, pos) {
    super(`第 ${pos + 1} 个字符：${message}`);
    this.name = 'RuleError';
    this.pos = pos;
  }
}

const FIELDS = {
  close: ['c', '收盘价'], open: ['o', '开盘价'], high: ['h', '最高价'], low: ['l', '最低价'], vol: ['v', '成交量'],
};
const ALIAS = { c: 'close', o: 'open', h: 'high', l: 'low', v: 'vol', volume: 'vol' };

// 参数种类：x 数值序列，n 正整数常数，k 数值常数，c 条件
const x = (name = 'x', def) => ({ kind: 'x', name, def });
const n = (def, name = 'n') => ({ kind: 'n', name, def });
const k = (def, name = 'k') => ({ kind: 'k', name, def });
const each = (len, fn) => Array.from({ length: len }, (_, i) => fn(i));
const macdArgs = [x('x', 'close'), n(12, 'fast'), n(26, 'slow'), n(9, 'signal')];
const bollArgs = [x('x', 'close'), n(20), k(2)];
const kdjArgs = [n(9), n(3, 'm1'), n(3, 'm2')];

const FUNCTIONS = {
  ma: { args: [x('x', 'close'), n()], run: sma, desc: 'x 的 n 根简单均线。省略 x 时用收盘价，ma(20) 等于 ma(close, 20)' },
  sma: { args: [x('x', 'close'), n()], run: sma, desc: '同 ma' },
  ema: { args: [x('x', 'close'), n()], run: ema, desc: '指数均线' },
  wma: { args: [x('x', 'close'), n()], run: wma, desc: '线性加权均线' },
  rsi: { args: [x('x', 'close'), n(14)], run: rsi, desc: '相对强弱，0–100' },
  atr: { args: [n(14)], run: (p, c) => atr(c.bars, p), desc: '平均真实波幅，单位与价格相同' },
  macd_dif: { args: macdArgs, run: (s, a, b, m) => macd(s, a, b, m).dif, desc: 'MACD 的 DIF 线' },
  macd_dea: { args: macdArgs, run: (s, a, b, m) => macd(s, a, b, m).dea, desc: 'MACD 的 DEA 线' },
  macd_hist: { args: macdArgs, run: (s, a, b, m) => macd(s, a, b, m).hist, desc: 'MACD 柱，等于 2×(DIF−DEA)' },
  boll_up: { args: bollArgs, run: (s, p, q) => boll(s, p, q).up, desc: '布林带上轨' },
  boll_mid: { args: bollArgs, run: (s, p, q) => boll(s, p, q).mid, desc: '布林带中轨' },
  boll_low: { args: bollArgs, run: (s, p, q) => boll(s, p, q).low, desc: '布林带下轨' },
  k: { args: kdjArgs, run: (p, a, b, c) => kdj(c.bars, p, a, b).k, desc: 'KDJ 的 K 值' },
  d: { args: kdjArgs, run: (p, a, b, c) => kdj(c.bars, p, a, b).d, desc: 'KDJ 的 D 值' },
  j: { args: kdjArgs, run: (p, a, b, c) => kdj(c.bars, p, a, b).j, desc: 'KDJ 的 J 值' },
  highest: { args: [x('x', 'high'), n()], run: highest, desc: '近 n 根最大值，含当根。省略 x 时用最高价。判断突破要用上一根的：close > highest(20)[1]' },
  lowest: { args: [x('x', 'low'), n()], run: lowest, desc: '近 n 根最小值，含当根。省略 x 时用最低价' },
  std: { args: [x('x', 'close'), n()], run: stdev, desc: '近 n 根标准差（除以 n）' },
  roc: { args: [x('x', 'close'), n()], run: roc, desc: 'n 根涨跌幅，小数口径：涨 5% 写成 roc(20) > 5% 或 > 0.05' },
  sum: { args: [x(), n()], run: (s, p) => rollSum(s, p), desc: '近 n 根求和' },
  count: { args: [{ kind: 'c', name: '条件' }, n()], run: (s, p) => rollSum(s, p), desc: '近 n 根里条件成立的次数，如 count(close > open, 5) >= 4' },
  ref: { args: [{ kind: 'any', name: 'x' }, { kind: 'lag', name: 'n' }], desc: 'n 根之前的值，ref(close, 1) 等于 close[1]' },
  abs: { args: [x()], run: s => s.map(Math.abs), desc: '绝对值' },
  max: { args: [x('a'), x('b')], rest: true, run: (...a) => { const c = a.pop(); return each(c.n, i => Math.max(...a.map(s => s[i]))); }, desc: '逐根取较大者，可以写多个' },
  min: { args: [x('a'), x('b')], rest: true, run: (...a) => { const c = a.pop(); return each(c.n, i => Math.min(...a.map(s => s[i]))); }, desc: '逐根取较小者，可以写多个' },
  cross: { args: [x('a'), x('b')], bool: true, run: (a, b) => cross(a, b).map(v => +(v > 0)), desc: 'a 在当根上穿 b，如 cross(ma(5), ma(20))、cross(rsi(14), 30)' },
  crossdown: { args: [x('a'), x('b')], bool: true, run: (a, b) => cross(a, b).map(v => +(v < 0)), desc: 'a 在当根下穿 b' },
  adx: { args: [n(14)], run: (p, c) => adx(c.bars, p).adx, desc: '趋势强度，高于 25 说明趋势明显' },
  pdi: { args: [n(14)], run: (p, c) => adx(c.bars, p).pdi, desc: 'DMI 的上升方向线' },
  mdi: { args: [n(14)], run: (p, c) => adx(c.bars, p).mdi, desc: 'DMI 的下降方向线' },
  cci: { args: [n(14)], run: (p, c) => cci(c.bars, p), desc: '顺势指标' },
  wr: { args: [n(14)], run: (p, c) => wr(c.bars, p), desc: '威廉指标，0–100，越大越接近近期低点' },
  supertrend: { args: [n(10), k(3)], run: (p, q, c) => supertrend(c.bars, p, q).line, desc: '超级趋势线，close > supertrend(10, 3) 即为多头' },
  obv: { args: [], run: c => obv(c.bars), desc: '能量潮' },
  vwap: { args: [n(null)], run: (p, c) => vwap(c.bars, p), desc: '成交量加权均价。日内每日重算，日线从首根累计；写 vwap(20) 则取最近 20 根' },
};

const signature = (name, f) => `${name}(${f.args.map(a => a.name + (a.def != null ? `=${a.def}` : a.def === null ? '?' : '')).join(', ')}${f.rest ? ', …' : ''})`;

/** 表达式帮助：[{name, sig, desc}]。 */
export const DSL_DOC = [
  ...Object.entries(FIELDS).map(([name, [, text]]) => ({ name, sig: name, desc: `${text}${name === 'vol' ? '' : '，可简写成 ' + name[0]}` })),
  { name: '[n]', sig: 'close[1]', desc: 'n 根之前的值，可用在任何式子后面，如 ma(20)[1]。不能是负数，以免用到未来数据' },
  { name: '+ - * /', sig: '(high + low) / 2', desc: '四则运算和括号' },
  { name: '> < >= <= == !=', sig: '30 < rsi(14) < 70', desc: '比较，可以连写。数据不足时整条判断按不成立处理' },
  { name: 'and or not', sig: 'close > open and not (vol < ma(vol, 5))', desc: '并且、或者、取反，也可写成 && || !' },
  { name: '%', sig: 'roc(20) > 5%', desc: '百分数，5% 等于 0.05' },
  ...Object.entries(FUNCTIONS).map(([name, f]) => ({ name, sig: signature(name, f), desc: f.desc })),
];

const SYMBOLS = { '≥': '>=', '≤': '<=', '≠': '!=', '×': '*', '÷': '/', '−': '-', '–': '-', '\u3000': ' ', '；': ';', '、': ',', '【': '[', '】': ']' };
const OPERATORS = ['>=', '<=', '==', '!=', '<>', '&&', '||', '>', '<', '=', '+', '-', '*', '/', '(', ')', '[', ']', ',', '!'];
const SYNONYM = { '&&': 'and', '||': 'or', '!': 'not', '=': '==', '<>': '!=' };

/** 分词。中文输入法打出的全角符号按半角处理，位置仍对应原文。 */
function tokenize(text) {
  const s = Array.from({ length: text.length }, (_, i) => {
    const code = text.charCodeAt(i);
    return SYMBOLS[text[i]] ?? (code >= 0xff01 && code <= 0xff5e ? String.fromCharCode(code - 0xfee0) : text[i]);
  });
  const out = [], isDigit = i => /^[0-9]$/.test(s[i] ?? ''), isWord = i => /^[A-Za-z0-9_\u4e00-\u9fff]$/.test(s[i] ?? '');
  let i = 0;
  while (i < s.length) {
    if (/^\s+$/.test(s[i])) { i++; continue; }
    const pos = i;
    if (isDigit(i) || (s[i] === '.' && isDigit(i + 1))) {
      while (isDigit(i)) i++;
      if (s[i] === '.') { i++; while (isDigit(i)) i++; }
      if (/^[eE]$/.test(s[i] ?? '') && (isDigit(i + 1) || (/^[+-]$/.test(s[i + 1] ?? '') && isDigit(i + 2)))) { i += 2; while (isDigit(i)) i++; }
      let value = +s.slice(pos, i).join('');
      if (isWord(i) || s[i] === '.') throw new RuleError(`数字“${text.slice(pos, i + 1)}”写法不对`, pos);
      if (s[i] === '%') { value /= 100; i++; }
      out.push({ type: 'num', value, pos });
    } else if (isWord(i)) {
      while (isWord(i)) i++;
      const word = s.slice(pos, i).join('').toLowerCase();
      out.push(word === 'and' || word === 'or' || word === 'not' ? { type: word, pos } : { type: 'id', value: ALIAS[word] ?? word, text: text.slice(pos, i), pos });
    } else {
      const two = s[i] + (s[i + 1] ?? ''), op = OPERATORS.find(o => (s[i].length > 1 ? s[i] === o : o.length > 1 ? two === o : s[i] === o));
      if (!op) {
        const hint = s[i] === '&' ? '，并且请写 and' : s[i] === '|' ? '，或者请写 or' : s[i] === '%' ? '，百分号只能跟在数字后面' : '';
        throw new RuleError(`不认识符号“${text[i]}”${hint}`, pos);
      }
      i += s[i].length > 1 ? 1 : op.length;
      out.push({ type: SYNONYM[op] ?? op, pos });
    }
  }
  out.push({ type: 'end', pos: text.length });
  return out;
}

const LABEL = { end: '表达式结尾', num: '数字', id: '名称' };
const show = t => (t.type === 'num' ? `“${t.value}”` : t.type === 'id' ? `“${t.text}”` : LABEL[t.type] ?? `“${t.type}”`);

/** 编辑距离，用来提示拼写错误。 */
function distance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let q = 1; q <= b.length; q++) next[q] = Math.min(row[q] + 1, next[q - 1] + 1, row[q - 1] + (a[i - 1] === b[q - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

function closest(word) {
  const names = [...Object.keys(FIELDS), ...Object.keys(FUNCTIONS)];
  const best = names.map(name => [distance(word, name), name]).sort((a, b) => a[0] - b[0])[0];
  return word.length > 2 && best[0] <= Math.ceil(word.length / 3) ? `，是不是想写 ${best[1]}？` : '';
}

// 语法树节点：{type:'num'|'bool', key, value?, eval(ctx)}。条件在内部用 1、0、NaN（数据不足）三值表示，
// 这样 not 不会把预热期变成“成立”。key 相同的子式在一次计算里只算一遍。
const at = (v, i) => (typeof v === 'number' ? v : v[i]);
const constant = (type, value) => ({ type, value, key: `${type}:${value}`, eval: () => value });

function compute(node, ctx) {
  if (node.value !== undefined) return node.value;
  if (!ctx.cache.has(node.key)) ctx.cache.set(node.key, node.eval(ctx));
  return ctx.cache.get(node.key);
}

function combine(type, op, a, b, fn) {
  if (a.value !== undefined && b.value !== undefined) return constant(type, fn(a.value, b.value));
  return { type, key: `(${a.key}${op}${b.key})`, eval: ctx => { const u = compute(a, ctx), v = compute(b, ctx); return each(ctx.n, i => fn(at(u, i), at(v, i))); } };
}

const shift = (node, lag) => (node.value !== undefined || !lag ? node
  : { type: node.type, key: `${node.key}[${lag}]`, eval: ctx => { const v = compute(node, ctx); return each(ctx.n, i => (i >= lag ? v[i - lag] : NaN)); } });

const compare = fn => (a, b) => (isNum(a) && isNum(b) ? +fn(a, b) : NaN);
const COMPARE = {
  '>': compare((a, b) => a > b), '<': compare((a, b) => a < b), '>=': compare((a, b) => a >= b),
  '<=': compare((a, b) => a <= b), '==': compare((a, b) => a === b), '!=': compare((a, b) => a !== b),
};
const MATH = { '+': (a, b) => a + b, '-': (a, b) => a - b, '*': (a, b) => a * b, '/': (a, b) => (b === 0 ? NaN : a / b) };
const both = (a, b) => (a === 0 || b === 0 ? 0 : a + b === 2 ? 1 : NaN);
const either = (a, b) => (a === 1 || b === 1 ? 1 : a + b === 0 ? 0 : NaN);

function parse(text) {
  const tokens = tokenize(text);
  let p = 0;
  const peek = () => tokens[p], next = () => tokens[p++];
  const accept = type => (peek().type === type ? next() : null);
  const expect = (type, message) => accept(type) || fail(message ?? `这里应该是“${type}”，却是${show(peek())}`);
  function fail(message, pos = peek().pos) { throw new RuleError(message, pos); }

  const needNumber = (node, pos, where) => (node.type === 'num' ? node : fail(`${where}要数值，却是条件；统计条件成立的次数请用 count(条件, n)`, pos));
  const needBool = (node, pos, where) => (node.type === 'bool' ? node : fail(`${where}要条件（如 close > open），却是数值`, pos));

  function logic(op, operand, fn) {
    const start = peek().pos;
    let left = operand();
    while (peek().type === op) {
      needBool(left, start, `“${op}”左边`);
      next();
      const pos = peek().pos, right = needBool(operand(), pos, `“${op}”右边`);
      left = combine('bool', op, left, right, fn);
    }
    return left;
  }
  const orExpr = () => logic('or', andExpr, either);
  const andExpr = () => logic('and', notExpr, both);

  function notExpr() {
    if (!accept('not')) return comparison();
    const pos = peek().pos, a = needBool(notExpr(), pos, '“not”后面');
    return combine('bool', 'not', a, constant('num', 0), v => 1 - v);
  }

  function comparison() {
    let pos = peek().pos, left = sum(), out = null;
    while (COMPARE[peek().type]) {
      const op = next().type;
      needNumber(left, pos, `“${op}”左边`);
      pos = peek().pos;
      const right = needNumber(sum(), pos, `“${op}”右边`), one = combine('bool', op, left, right, COMPARE[op]);
      out = out ? combine('bool', 'and', out, one, both) : one;
      left = right;
    }
    return out ?? left;
  }

  function arithmetic(ops, operand) {
    const start = peek().pos;
    let left = operand();
    while (ops.includes(peek().type)) {
      const op = next().type;
      needNumber(left, start, `“${op}”左边`);
      const pos = peek().pos;
      left = combine('num', op, left, needNumber(operand(), pos, `“${op}”右边`), MATH[op]);
    }
    return left;
  }
  const sum = () => arithmetic(['+', '-'], product);
  const product = () => arithmetic(['*', '/'], unary);

  function unary() {
    const sign = accept('-') || accept('+');
    if (!sign) return postfix();
    const pos = peek().pos, a = needNumber(unary(), pos, `“${sign.type}”后面`);
    return sign.type === '-' ? combine('num', '-', constant('num', 0), a, MATH['-']) : a;
  }

  function lagOf(node, pos) {
    const v = node.value;
    if (node.type !== 'num' || v === undefined) fail('往前取几根要写成固定的数字', pos);
    if (v < 0) fail('不能是负数：负数会用到未来的数据', pos);
    if (!Number.isInteger(v)) fail('往前取几根要写整数', pos);
    return v;
  }

  function postfix() {
    let node = primary();
    while (accept('[')) {
      const pos = peek().pos, lag = lagOf(orExpr(), pos);
      expect(']', `缺少“]”，这里却是${show(peek())}`);
      node = shift(node, lag);
    }
    return node;
  }

  function primary() {
    const t = next();
    if (t.type === 'num') return constant('num', t.value);
    if (t.type === '(') {
      const inner = orExpr();
      expect(')', `缺少右括号“)”，这里却是${show(peek())}`);
      return inner;
    }
    if (t.type !== 'id') return fail(t.type === 'end' ? '表达式没写完' : `这里应该是数值、名称或括号，却是${show(t)}`, t.pos);
    const field = Object.hasOwn(FIELDS, t.value) ? FIELDS[t.value][0] : null;
    if (field) {
      if (peek().type === '(') fail(`${t.value} 是数据，不是函数，后面不能加括号`);
      return { type: 'num', key: t.value, eval: ctx => ctx.bars.map(b => b[field]) };
    }
    if (!Object.hasOwn(FUNCTIONS, t.value)) return fail(`不认识“${t.text}”${closest(t.value)}`, t.pos);
    return call(t);
  }

  function call(t) {
    const f = FUNCTIONS[t.value], given = [], usage = `，写法是 ${signature(t.value, f)}`;
    if (accept('(')) {
      while (!accept(')')) {
        if (given.length) expect(',', `缺少“,”或右括号“)”，这里却是${show(peek())}`);
        const pos = peek().pos;
        if (peek().type === 'end') fail('缺少右括号“)”');
        given.push({ node: orExpr(), pos });
      }
    }
    const spec = [...f.args];
    while (f.rest && spec.length < given.length) spec.push(f.args[f.args.length - 1]);
    if (given.length > spec.length) fail(`${t.value} 最多 ${spec.length} 个参数${usage}`, given[spec.length].pos);
    let q = 0;
    const args = spec.map((a, index) => {
      const g = given[q];
      // 序列参数有默认值时可以省略：rsi(14) 等于 rsi(close, 14)
      const omitted = !g || (a.kind === 'x' && a.def && g.node.value !== undefined && given.length < spec.length);
      if (omitted) {
        if (a.def === undefined) fail(`${t.value} 缺少参数 ${a.name}${usage}`, g ? g.pos : t.pos);
        return a.kind === 'x' ? { type: 'num', key: a.def, eval: ctx => ctx.bars.map(b => b[FIELDS[a.def][0]]) } : constant('num', a.def ?? undefined);
      }
      q++;
      const where = `${t.value} 的第 ${index + 1} 个参数`;
      if (a.kind === 'x') return needNumber(g.node, g.pos, where);
      if (a.kind === 'c') return needBool(g.node, g.pos, where);
      if (a.kind === 'any') return g.node;
      if (a.kind === 'lag') return constant('num', lagOf(g.node, g.pos));
      const v = g.node.value;
      if (g.node.type !== 'num' || v === undefined || !isNum(v)) fail(`${where}（${a.name}）要写成固定的数字`, g.pos);
      if (a.kind === 'n' && !(Number.isInteger(v) && v >= 1 && v <= 5000)) fail(`${where}（${a.name}）要写 1 到 5000 的整数`, g.pos);
      return g.node;
    });
    if (q < given.length) fail(`${t.value} 的参数对不上${usage}`, given[q].pos);
    if (t.value === 'ref') return shift(args[0], args[1].value);
    return {
      type: f.bool ? 'bool' : 'num',
      key: `${t.value}(${args.map(a => a.key).join(',')})`,
      eval: ctx => f.run(...args.map((a, i) => {
        const v = compute(a, ctx);
        return spec[i].kind === 'x' || spec[i].kind === 'c' ? (typeof v === 'number' ? new Array(ctx.n).fill(v) : v) : v;
      }), ctx),
    };
  }

  if (peek().type === 'end') fail('表达式是空的', 0);
  const root = orExpr();
  if (peek().type !== 'end') fail(`多出了${show(peek())}，前面可能少了运算符`);
  return root;
}

/**
 * 编译条件表达式，返回 (bars) => 数组。数值式返回 number[]，条件式返回 boolean[]（数据不足的位置为 false）。
 * 返回的函数带 type：'num' 或 'bool'。写错时抛 RuleError，message 是中文说明，pos 是出错位置（从 0 起）。
 */
export function compile(expr) {
  const text = String(expr ?? '');
  if (text.length > 2000) throw new RuleError('表达式太长，请控制在 2000 个字符以内', 2000);
  const root = parse(text);
  const fn = bars => {
    const ctx = { bars: Array.isArray(bars) ? bars : [], cache: new Map() };
    ctx.n = ctx.bars.length;
    const v = compute(root, ctx);
    return each(ctx.n, i => (root.type === 'bool' ? at(v, i) === 1 : at(v, i)));
  };
  fn.type = root.type;
  fn.expr = text;
  return fn;
}

const RULE_NAMES = { entry: '买入条件', exit: '卖出条件', shortEntry: '做空条件', shortExit: '平空条件' };

/**
 * 把进出场条件变成目标仓位。每个条件可以是表达式字符串、compile 的结果或布尔数组，空的表示不用。
 * 先处理离场再处理进场；同一根里进场和离场条件都成立时不进场；多空进场条件互为反手。
 */
export function ruleTarget(rules, bars) {
  const list = Array.isArray(bars) ? bars : [], on = {};
  for (const [key, label] of Object.entries(RULE_NAMES)) {
    const rule = rules?.[key];
    if (rule == null || (typeof rule === 'string' && !rule.trim())) { on[key] = () => false; continue; }
    const fn = typeof rule === 'string' ? compile(rule) : rule;
    if (fn.type === 'num') throw new RuleError(`${label}要写成判断，如 close > ma(20)，现在只是一个数值`, 0);
    const values = typeof fn === 'function' ? fn(list) : fn;
    on[key] = i => values[i] === true;
  }
  return walk(list.length, (i, pos) => {
    let now = pos;
    if ((now > 0 && on.exit(i)) || (now < 0 && on.shortExit(i))) now = 0;
    if (now <= 0 && on.entry(i) && !on.exit(i)) return 1;
    if (now >= 0 && on.shortEntry(i) && !on.shortExit(i)) return -1;
    return now;
  });
}
