// 训练页共用：题库、取数、常见问题的名字。
import { market } from '../../core/market.js';
import { cutRound, pickRound, WARMUP } from '../../lib/training.js';
import { uid } from '../../core/format.js';

export const DAY = 864e5, CAPITAL = 100000;
export const LENGTHS = [40, 80, 120, 200];
export const POOLS = [
  { id: 'real', label: '真实历史', hint: '标普 500、纳斯达克、苹果、微软、IBM、谷歌的真实日线，开始时不告诉你是哪一只、哪一年。' },
  { id: 'stock', label: '模拟股票', hint: '虚构公司的模拟行情，适合练纪律，看不出真实市场的规律。', types: ['stock'] },
  { id: 'other', label: '模拟指数、商品、外汇、加密', hint: '模拟行情，波动大小各不相同。', types: ['index', 'commodity', 'fx', 'crypto', 'etf'] },
  { id: 'own', label: '我导入的 K 线', hint: '在数据中心导入的日线，至少要有开始前的背景和一局的长度。' },
];
export const FAULTS = { hold: '亏损单拿得太久', stop: '没有设止损', giveback: '浮盈又还回去', chase: '急涨之后追高', knife: '在下跌途中抄底', averaged: '亏损时加仓', churn: '交易太频繁', idle: '大部分时间空仓', revenge: '亏了马上再进' };
export const WHY = { order: '自己平仓', stop: '止损', target: '止盈', margin: '强制平仓', end: '到期平仓' };

/** 模拟行情的最后一根还在变化，不拿来出题 */
export const barsOf = symbol => { const b = market.bars(symbol, '1d', { count: 1e5 }), i = market.get(symbol); return i?.source === 'history' ? b : b.slice(0, -1); };
export function symbolsOf(pool) {
  if (pool === 'real') return market.list({ source: 'history' }).filter(i => i.ohlc && i.symbol !== 'H.VIX').map(i => i.symbol);
  if (pool === 'own') return market.list().filter(i => i.source !== 'sim' && i.source !== 'history').map(i => i.symbol);
  return market.list({ type: POOLS.find(p => p.id === pool)?.types }).filter(i => i.source === 'sim').map(i => i.symbol);
}
export const playable = (pool, length) => symbolsOf(pool).filter(s => barsOf(s).length >= WARMUP + length);

export function deal(cfg) {
  const got = pickRound(symbolsOf(cfg.pool), barsOf, cfg.length);
  return got && { ...cfg, id: uid('tr'), symbol: got.symbol, t0: barsOf(got.symbol)[got.start].t, capital: CAPITAL, seed: Math.floor(Math.random() * 1e9), actions: [], cursor: 0 };
}
/** 取出这一局的 K 线。数据没了或变短时为 null */
export function loadRound(r) {
  const all = barsOf(r.symbol), i = all.findIndex(b => b.t === r.t0);
  if (i < 1 || i + r.length > all.length) return null;
  const cut = cutRound(all, i, r.length);
  cut.bars.forEach((b, k) => { b.t = (k - cut.k0 + 1) * DAY; });
  return { ...cut, ops: cut.bars.slice(cut.k0) };
}
