// 单个图表画面：行情、指标、画线、成交标记和价位线。
import { html, useEffect, useMemo } from '../../vendor/preact.js';
import { Change, cx, Empty, toast } from '../../ui/kit.js';
import { KLine } from '../../charts/kline.js';
import { INTERVALS, market, useQuote, useTick } from '../../core/market.js';
import { store, useCollection } from '../../core/store.js';
import { useHoldings } from '../../core/holdings.js';
import * as paper from '../../core/paper.js';
import { fmt } from '../../core/format.js';
import { indicator } from '../../lib/indicators.js';
import { countSince, mergeTail, MINUTES, paperFills, pivots, rangeStart, studiesFor, swingLevels, tradeMarks, valueArea } from '../../lib/chart.js';
import { useBoard } from './draw.js';

const COUNT = { '1m': 1500, '5m': 1500, '15m': 1300, '30m': 1200, '60m': 1200 };
const COMPARE = ['c6', 'c7', 'c8', 'c3'];
const NONE = [];

export const usePaper = paper.usePaper ?? (() => null);
export const isSim = symbol => market.get(symbol)?.source === 'sim';
export const isMain = study => indicator(study.key).pane === 'main';
export const intervalLabel = id => INTERVALS.find(i => i.id === id)?.label ?? id;
export const intervalsOf = symbol => INTERVALS.filter(i => !MINUTES[i.id] || isSim(symbol)).map(i => ({ id: i.id, label: i.label }));
/** 没有分钟数据的标的改看日线，不改动记住的周期 */
export const effective = (symbol, interval) => (MINUTES[interval] && !isSim(symbol) ? '1d' : interval);
/** 只有收盘价的序列画不出蜡烛 */
export function closeOnly(symbol) {
  const inst = market.get(symbol);
  if (!inst || inst.source === 'sim') return false;
  if (inst.source === 'history') return !inst.ohlc;
  return market.bars(symbol, '1d', { count: 60 }).every(b => b.h === b.l);
}

/* 几个画面和侧栏共用同一份 K 线，模拟行情每秒只并入最新几根 */
const cache = new Map();
export const forgetBars = () => cache.clear();
function load(symbol, interval) {
  const key = `${symbol}|${interval}`, hit = cache.get(key), at = Math.floor(Date.now() / 1000);
  const old = hit?.bars.length ? hit.bars : null;
  if (old && (!isSim(symbol) || hit.at === at)) return old;
  const bars = (old && mergeTail(old, market.bars(symbol, interval, { count: 3 }))) || market.bars(symbol, interval, { count: COUNT[interval] });
  if (cache.size > 24) cache.delete(cache.keys().next().value);
  cache.set(key, { bars, at });
  return bars;
}
export function useBars(symbol, interval) {
  useTick(isSim(symbol) ? 1000 : 60000);
  return load(symbol, interval);
}

/* ---------- 价位线 ---------- */
export function levelsOf(symbol, base, daily) {
  const pair = market.bars(symbol, base, { count: 2 });
  const ref = pair[pair.length - (isSim(symbol) ? 2 : 1)];
  return { ref, pivots: ref ? pivots(ref) : null, swing: swingLevels(daily.slice(-250)), area: valueArea(daily.slice(-120)) };
}
const DRAWN = { classic: 'R2 R1 P S1 S2', fibonacci: 'R2 R1 P S1 S2', camarilla: 'R4 R3 S3 S4' };

function moveAlert(a, price) {
  const { quote, get } = market;
  const value = +price.toFixed(get(a.symbol)?.dp ?? 2);
  if (value === a.value) return;
  store.patch('alerts', a.id, { value, op: value >= quote(a.symbol).price ? '>=' : '<=', triggeredAt: null });
  toast(`预警价改为 ${fmt.price(a.symbol, value)}`, { action: '撤销', onAction: () => store.patch('alerts', a.id, { value: a.value, op: a.op, triggeredAt: a.triggeredAt ?? null }) });
}

function useLines(symbol, view, n) {
  const alerts = useCollection('alerts');
  const cost = useHoldings('all').positions.find(p => p.symbol === symbol)?.avgCost;
  const { on, kind, base } = view.levels;
  const levels = useMemo(() => {
    if (!on) return NONE;
    const { pivots: p, swing, area } = levelsOf(symbol, closeOnly(symbol) && base === '1d' ? '1w' : base, market.bars(symbol, '1d', { count: 260 }));
    const lines = p ? p[kind].filter(l => DRAWN[kind].split(' ').includes(l.name)).map(l => [l.name, l.price, 'mute']) : [];
    if (swing.above[0]) lines.push(['前高', swing.above[0].price, 'mute']);
    if (swing.below[0]) lines.push(['前低', swing.below[0].price, 'mute']);
    if (area) lines.push(['密集区', area.poc, 'teal']);
    return lines.map(([label, price, tone]) => ({ id: label, label, price, tone }));
  }, [on, kind, base, symbol, n]);
  return useMemo(() => [
    ...levels,
    ...(view.trades && cost > 0 ? [{ id: 'cost', price: cost, label: '持仓成本', tone: 'ink' }] : []),
    ...(view.alerts ? alerts.filter(a => a.symbol === symbol && a.kind === 'price' && a.active) : [])
      .map(a => ({ id: a.id, price: a.value, label: '预警', tone: 'warn', onDrag: (price, done) => { if (done) moveAlert(a, price); } })),
  ], [levels, view.trades, view.alerts, cost, alerts, symbol]);
}

function useMarks(symbol, interval, on) {
  const txs = useCollection('transactions'), books = useCollection('portfolios');
  const sim = usePaper();
  const orders = sim?.fills ?? sim?.trades ?? sim?.orders;
  return useMemo(() => {
    if (!on) return NONE;
    const daily = !MINUTES[interval];
    const real = daily ? tradeMarks(txs, symbol, id => (books.length > 1 ? books.find(b => b.id === id)?.name : '')) : [];
    const fake = paperFills(sim, symbol).map(f => ({ t: daily ? Date.parse(`${fmt.date(f.t)}T00:00:00Z`) : f.t, price: f.price, kind: f.side, text: `模拟盘 ${fmt.trim(f.qty)}` }));
    return [...real, ...fake].sort((a, b) => a.t - b.t);
  }, [on, symbol, interval, txs, books, orders]);
}

function Head({ symbol, interval, active }) {
  const q = useQuote(symbol);
  return html`<button type="button" class="kp-pane-h" aria-pressed=${active}><b>${q.name}</b><span>${intervalLabel(interval)}</span><span class="tnum">${fmt.price(symbol, q.price)}</span><${Change} pct=${q.pct} plain /></button>`;
}

export function Pane({ index, symbol, interval: wanted, view, range, active, draw, tool, onTool, onActivate, onHover, apiRef }) {
  const interval = effective(symbol, wanted);
  const inst = market.get(symbol);
  const bars = useBars(symbol, interval);
  const board = useBoard(symbol);
  const lines = useLines(symbol, view, bars.length);
  const marks = useMarks(symbol, interval, view.trades);
  const many = view.grid > 1;
  const studies = studiesFor(view, interval);
  const { overlays, panes } = useMemo(() => {
    const on = studies.filter(s => !s.hidden).map(s => ({ main: isMain(s), key: s.key, params: s.params, color: s.color }));
    return { overlays: on.filter(s => s.main), panes: on.filter(s => !s.main).slice(0, { 1: 9, 2: 3, 4: 1 }[view.grid]) };
  }, [studies, view.grid]);
  const compare = useMemo(() => view.compare.filter(s => s !== symbol && market.get(s)).map((s, i) => ({
    name: market.get(s).name, color: COMPARE[i], points: market.bars(s, effective(s, interval), { count: COUNT[interval] }).map(b => ({ t: b.t, v: b.c })),
  })).filter(c => c.points.length), [view.compare, symbol, interval, bars.length]);
  const count = useMemo(() => (range && bars.length ? Math.max(10, countSince(bars, rangeStart(range.id, bars[bars.length - 1].t))) : undefined), [range, symbol, interval, bars.length > 0]);
  useEffect(() => { if (range) apiRef.current?.reset(); }, [range]);
  const type = closeOnly(symbol) && view.type !== 'area' ? 'line' : view.type;

  const onDrawings = list => {
    if (draw.hide) return;
    if (draw.lock && list.length <= board.items.length) {
      board.revert();
      toast('画线已锁定，解锁后才能改动');
    } else if (list.length < board.items.length) board.removeTo(list);
    else board.set(list);
  };
  return html`<section class=${cx('kp-pane', many && active && 'on')} aria-label=${`${inst?.name ?? symbol} ${intervalLabel(interval)}`} onPointerDownCapture=${many && !active ? onActivate : undefined} onFocusCapture=${many && !active ? onActivate : undefined}>
    ${many && html`<${Head} symbol=${symbol} interval=${interval} active=${active} />`}
    <div class="kp-plot">${bars.length > 1 ? html`<${KLine} key=${symbol} height="100%" apiRef=${apiRef} bars=${bars} interval=${interval} name=${inst?.name} dp=${inst?.dp} type=${type} log=${view.log}
      overlays=${overlays} panes=${panes} volume=${false} compare=${compare} lines=${lines} marks=${marks} count=${count} compact=${many}
      drawings=${draw.hide ? NONE : board.items} onDrawings=${onDrawings} tool=${active ? tool : null} magnet=${draw.magnet}
      onToolDone=${d => { if (!(draw.keep && d)) onTool(null); }} onHover=${h => onHover(index, h)} />`
    : html`<${Empty} icon="candles" title="没有可以画的行情" desc=${inst ? '这个标的还没有价格记录，可以在「数据中心」导入或录入。' : '请在左上角换一个标的。'} />`}</div>
  </section>`;
}
