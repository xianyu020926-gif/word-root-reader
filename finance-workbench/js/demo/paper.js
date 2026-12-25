// 示例：模拟交易账户。用撮合引擎按当天的模拟收盘价推演一遍，所以现金、持仓、盈亏前后对得上。
// 这里不能读 store（示例数据本身就是 store 的一部分），行情直接取自 sim。
import { advance, openAccount, place } from '../lib/paper.js';
import { sim } from '../core/sim.js';
import { FEE_PRESETS, estimateFees, marketOf } from '../core/fees.js';
import { CURRENCIES } from '../core/currencies.js';

const DAY = 86400000, TZ = 8 * 3600000;
const usd = Object.fromEntries(CURRENCIES.map(c => [c.code, c.perUSD]));
const inst = s => sim.instruments.find(i => i.symbol === s);

export function paperDemo() {
  const now = Date.now();
  const daily = new Map();
  const closeAt = (s, t) => {
    if (!daily.has(s)) daily.set(s, sim.dailyBars(s, now, 80));
    return daily.get(s).findLast(b => b.t - TZ <= t)?.c ?? NaN;
  };
  let at = now - 42 * DAY;
  const env = {
    get: inst, price: s => (at >= now ? sim.live(s, now).price : closeAt(s, at)), bars: () => [], closeOn: (s, d) => closeAt(s, Date.parse(`${d}T00:00:00Z`) - TZ),
    rate: (a, b) => usd[b] / usd[a], fees: (i, side, qty, price) => estimateFees(i, side, qty, price, FEE_PRESETS[marketOf(i)]),
    day: t => new Date(t + TZ).toISOString().slice(0, 10), dayEnd: t => Math.floor((t + TZ) / DAY + 1) * DAY - TZ,
  };
  // 两笔赚的、一笔亏的：在候选里按区间涨跌挑，任何一天打开都像一个正常的账户
  const rank = (a, b) => ['XLBD', 'DLJY', 'LCDC', 'HQYH', 'ETFTEC', 'BTC', 'XAU'].filter(inst).map(s => ({ s, r: closeAt(s, now - b * DAY) / closeAt(s, now - a * DAY) - 1 })).sort((x, y) => y.r - x.r).map(x => x.s);
  const w1 = rank(41, 33)[0], w2 = rank(30, 12).find(s => s !== w1), l1 = rank(36, 25).findLast(s => s !== w1 && s !== w2);
  const rest = ['ETFDIV', 'HQYH', 'XAU', 'LCDC', 'XLBD'].filter(s => inst(s) && ![w1, w2, l1].includes(s));
  const plan = [[41, w1, 'buy', 0.16, '突破前高，量能放大'], [36, l1, 'buy', 0.12, '抄底试一试'], [33, w1, 'sell', 1, '到了目标位'], [30, w2, 'buy', 0.14, '回调到 60 日线企稳'], [25, l1, 'sell', 1, '跌破止损位，认错'], [18, rest[0], 'buy', 0.15, '防守仓位'], [12, w2, 'sell', 0.5, '先收回一半'], [7, rest[1], 'buy', 0.1, '估值回到低位']];
  let s = openAccount({ now: at });
  for (const [ago, symbol, side, part, note] of plan) {
    const i = inst(symbol);
    if (!i) continue;
    at = now - ago * DAY;
    s = advance(s, at, env).state;
    const lot = i.lot || 1, have = Math.abs(s.positions[symbol]?.qty ?? 0);
    const qty = side === 'buy' ? Math.floor(1000000 * part / (env.price(symbol) * env.rate(i.currency, 'CNY')) / lot) * lot : part === 1 ? have : Math.floor(have * part / lot) * lot;
    const r = place(s, { symbol, side, qty: +qty.toFixed(4), note }, at, env);
    if (!r.error) s = r.state;
  }
  at = now;
  s = advance(s, now, env).state;
  const last = rest[1], q = s.positions[last]?.qty, p = env.price(last), dp = inst(last)?.dp ?? 2;
  if (q) {
    s = place(s, { symbol: last, side: 'sell', type: 'stop', qty: q, stop: +(p * 0.94).toFixed(dp), reduce: true, tag: '止损', note: '跌破就走' }, now, env).state;
    s = place(s, { symbol: rest[0], side: 'buy', type: 'limit', qty: (inst(rest[0]).lot || 1) * 20, price: +(env.price(rest[0]) * 0.97).toFixed(inst(rest[0]).dp), note: '再跌一点加仓' }, now, env).state;
  }
  return { $docs: { paper: { ...s, demo: true } } };
}
