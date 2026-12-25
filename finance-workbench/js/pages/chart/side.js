// 侧栏：盘口、指标、形态、价位、统计、我的。
import { html, useMemo, useState } from '../../vendor/preact.js';
import { Button, Change, cx, DemoNote, Empty, IconButton, KV, Seg, Switch, Tabs, Textarea, toast } from '../../ui/kit.js';
import { barLabel, market, useTick } from '../../core/market.js';
import { store, useCollection } from '../../core/store.js';
import { useHoldings } from '../../core/holdings.js';
import { describe } from '../../core/alerts.js';
import { go } from '../../core/router.js';
import { dir, fmt, today, uid } from '../../core/format.js';
import { patterns } from '../../lib/indicators.js';
import { paperFills, patternStats, periodReturns, PIVOT_KINDS, riskStats } from '../../lib/chart.js';
import { editAlert } from '../alerts.js';
import { closeOnly, isSim, levelsOf, useBars, usePaper } from './pane.js';
import { Studies } from './studies.js';

/** 窄表：第一列左对齐，其余右对齐。rows: [{key, cells, class}] */
const T = ({ head, rows, onRow }) => html`<table class="kp-t">
  ${head && html`<thead><tr>${head.map((h, i) => html`<th key=${h} class=${i ? 'num' : ''}>${h}</th>`)}</tr></thead>`}
  <tbody>${rows.map((r, k) => html`<tr key=${r.key ?? k} class=${cx(r.class, onRow && 'hit')} tabindex=${onRow ? 0 : undefined} onClick=${onRow && (() => onRow(r))} onKeyDown=${onRow && (e => { if (e.key === 'Enter') onRow(r); })}>
    ${r.cells.map((c, i) => html`<td key=${i} class=${i ? 'num' : ''}>${c}</td>`)}</tr>`)}</tbody></table>`;
const Pct = ({ x }) => html`<${Change} pct=${x} plain />`;

function Book({ symbol }) {
  useTick(1000);
  if (!isSim(symbol)) return html`<${Empty} icon="table" title="没有盘口" desc="真实历史和自己录入的标的只有成交价，没有挂单。" />`;
  const { bids, asks } = market.depth(symbol), prev = market.quote(symbol).prevClose;
  const sum = list => list.reduce((s, x) => s + x[1], 0);
  const buy = sum(bids) / (sum(bids) + sum(asks)), top = Math.max(...[...bids, ...asks].map(x => x[1]));
  const side = (list, name, cls) => list.map(([p, q], i) => html`<li key=${i} class=${cls} style=${`--w:${((q / top) * 100).toFixed(1)}%`}><span>${name} ${i + 1}</span><b class=${dir(p - prev)}>${fmt.price(symbol, p)}</b><i>${fmt.compact(q)}</i></li>`);
  return html`<ul class="kp-book">${side(asks, '卖', 'ask').reverse()}</ul>
    <div class="kp-ratio" style=${`--b:${(buy * 100).toFixed(1)}%`}><span>买盘 ${fmt.pct(buy, 0)}</span><i></i><span>卖盘 ${fmt.pct(1 - buy, 0)}</span></div>
    <ul class="kp-book">${side(bids, '买', 'bid')}</ul>
    <h3>逐笔成交</h3>
    <${T} head=${['时间', '价格', '数量']} rows=${market.tape(symbol, 30).map((x, i) => ({ key: `${x.t}-${i}`, cells: [fmt.time(x.t), html`<span class=${dir(x.p - prev)}>${fmt.price(symbol, x.p)}</span>`, html`${fmt.compact(x.q)} <span class=${x.side === 'buy' ? 'up' : 'down'}>${x.side === 'buy' ? '买' : '卖'}</span>`] }))} />
    <p class="muted">挂单和逐笔都由模拟市场生成。</p>`;
}

const arrow = d => html`<i class=${dir(d)} aria-label=${d > 0 ? '看涨' : d < 0 ? '看跌' : '中性'}>${d > 0 ? '▲' : d < 0 ? '▼' : '◆'}</i>`;

function Shapes({ symbol, interval, api }) {
  const bars = useBars(symbol, interval);
  const flat = closeOnly(symbol);
  const list = useMemo(() => (flat ? [] : patterns(bars)), [symbol, interval, bars.length]);
  const stats = useMemo(() => patternStats(bars, list), [list]);
  if (flat) return html`<${Empty} icon="candles" title="认不出形态" desc="这个标的只有收盘价，没有开高低。" />`;
  const jump = r => {
    api.current?.scrollTo(r.t);
    api.current?.hover(r.t);
  };
  return html`<h3>最近出现</h3>
    <${T} head=${['时间', '形态', '5 根后']} onRow=${jump} rows=${list.slice(-15).reverse().map(p => ({ key: `${p.t}${p.key}`, t: p.t, cells: [barLabel(p.t, interval), html`${p.name} ${arrow(p.dir)}`, html`<${Pct} x=${bars[p.i + 5]?.c / bars[p.i].c - 1} />`] }))} />
    <h3>这段行情里的表现</h3>
    <${T} head=${['形态', '次数', '5 根后平均', '上涨']} rows=${stats.map(s => ({ key: s.key, cells: [html`${s.name} ${arrow(s.dir)}`, s.n, html`<${Pct} x=${s.avg} />`, fmt.pct(s.up, 0)] }))} />
    <p class="muted">数的是已载入的 ${fmt.int(bars.length)} 根 K 线。次数少于 20 的，平均值不可靠。</p>`;
}

const BASES = [{ id: '1d', label: '上一日' }, { id: '1w', label: '上一周' }, { id: '1mo', label: '上一月' }];

function Levels({ symbol, view, set }) {
  const daily = useBars(symbol, '1d');
  const bases = closeOnly(symbol) ? BASES.slice(1) : BASES;
  const { kind } = view.levels;
  const base = bases.some(b => b.id === view.levels.base) ? view.levels.base : '1w';
  const lv = useMemo(() => levelsOf(symbol, base, daily), [symbol, base, daily]);
  const price = daily[daily.length - 1]?.c;
  const put = part => set({ levels: { ...view.levels, ...part } });
  const row = l => ({ key: l.name, class: l.now ? 'now' : '', cells: [l.name, fmt.price(symbol, l.price), l.now ? '' : html`<${Pct} x=${l.price / price - 1} />`] });
  const swings = [...[...lv.swing.above].reverse().map(l => ['前高', l]), ...lv.swing.below.map(l => ['前低', l])];
  return html`<${Switch} checked=${view.levels.on} onChange=${on => put({ on })} label="在图上画出这些价位" />
    <h3>枢轴点</h3>
    <div class="kp-segs"><${Seg} label="算法" items=${PIVOT_KINDS} value=${kind} onChange=${k => put({ kind: k })} /><${Seg} label="取哪个周期的高低收" items=${bases} value=${base} onChange=${b => put({ base: b })} /></div>
    ${lv.pivots && html`<${T} head=${['', '价位', '距现价']} rows=${[...lv.pivots[kind], { name: '现价', price, now: true }].sort((a, b) => b.price - a.price).map(row)} />`}
    <h3>近一年的前高前低</h3>
    ${swings.length ? html`<${T} head=${['', '价位', '距现价', '触及']} rows=${swings.map(([name, l]) => ({ key: l.price, cells: [html`${name} <small>${barLabel(l.t, '1d')}</small>`, fmt.price(symbol, l.price), html`<${Pct} x=${l.price / price - 1} />`, `${l.touches} 次`] }))} />` : html`<p class="muted">还没有明显的转折点。</p>`}
    <h3>近 120 日成交最密集的价位</h3>
    ${lv.area ? html`<${KV} cols=${1} items=${[['成交最多', fmt.price(symbol, lv.area.poc)], ['七成成交落在', `${fmt.price(symbol, lv.area.low)} – ${fmt.price(symbol, lv.area.high)}`]]} />` : html`<p class="muted">没有成交量数据，算不出来。</p>`}`;
}

const BENCH = { CNY: 'IDX300', HKD: 'HKIDX', USD: 'USX500', JPY: 'JPX225' };

function Numbers({ symbol }) {
  const daily = useBars(symbol, '1d');
  const inst = market.get(symbol);
  const id = inst?.source === 'history' ? 'H.SPX.C' : BENCH[inst?.currency];
  const bench = market.get(id !== symbol ? id : null);
  const peer = useBars(bench?.symbol ?? symbol, '1d');
  const r = useMemo(() => riskStats(daily, bench ? peer : []), [daily, peer, bench]);
  const p = x => fmt.price(symbol, x);
  return html`<h3>涨跌幅</h3>
    <dl class="kp-rets">${periodReturns(daily).map(([k, v]) => html`<div key=${k}><dt>${k}</dt><dd><${Pct} x=${v} /></dd></div>`)}</dl>
    <h3>52 周位置</h3>
    <div class="kp-year" style=${`--p:${((r.pos || 0) * 100).toFixed(1)}%`}><i></i></div>
    <div class="spread"><span>${p(r.low)}</span><b>${fmt.pct(r.pos, 0)}</b><span>${p(r.high)}</span></div>
    <p class="muted">现价比 52 周最高低 ${fmt.pct(Math.abs(r.fromHigh), 1)}，一年内最大回撤 ${fmt.pct(Math.abs(r.maxDD), 1)}。</p>
    <h3>波动</h3>
    <${KV} cols=${1} items=${[['年化波动率，近 20 日', fmt.pct(r.vol20, 1)], ['近 60 日', fmt.pct(r.vol60, 1)], ['近一年', fmt.pct(r.vol1y, 1)], ['ATR(14) 平均日波幅', `${p(r.atr)}（${fmt.pct(r.atrPct, 1)}）`]]} />
    ${bench && html`<h3>与${bench.name}比</h3><${KV} cols=${1} items=${[['Beta', fmt.num(r.beta)], ['相关系数', fmt.num(r.corr)]]} />
      <p class="muted">${Number.isFinite(r.beta) ? `过去一年里，它涨跌 1% 时，这个标的平均同向变动 ${fmt.num(r.beta)}%。` : '重合的交易日不到 60 天，算不出来。'}</p>`}`;
}

const TYPE = { buy: '买入', sell: '卖出', dividend: '分红', split: '拆股', fee: '费用' };

function Mine({ symbol }) {
  const inst = market.get(symbol);
  const txs = useCollection('transactions').filter(t => t.symbol === symbol).sort((a, b) => (a.date < b.date ? 1 : -1));
  const held = useHoldings('all').positions.find(p => p.symbol === symbol);
  const fills = paperFills(usePaper(), symbol).reverse();
  const alerts = useCollection('alerts').filter(a => a.symbol === symbol);
  const notes = useCollection('notes').filter(n => n.symbols?.includes(symbol)).sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
  const [text, setText] = useState('');
  const p = x => fmt.price(symbol, x);
  const deal = (when, type, qty, price) => ({ cells: [when, html`<span class=${{ buy: 'up', sell: 'down' }[type]}>${TYPE[type] ?? type}</span>`, fmt.trim(qty), p(price)] });
  const note = () => {
    const now = Date.now();
    store.put('notes', { id: uid('n'), title: `${inst?.name ?? symbol} ${today()}`, body: text.trim(), symbols: [symbol], tags: [], pinned: false, createdAt: now, updatedAt: now });
    setText('');
    toast('已记到研究笔记');
  };
  return html`<${DemoNote} names=${['transactions', 'alerts', 'notes']} />
    <h3>持仓</h3>
    ${held?.qty ? html`<${KV} cols=${1} items=${[['数量', fmt.trim(held.qty)], ['成本价', p(held.avgCost)], ['市值', fmt.money(held.marketValue, held.currency)],
      ['浮动盈亏', html`<${Change} value=${held.unrealized} currency=${held.currency} pct=${held.unrealizedPct} plain />`]]} />` : html`<p class="muted">投资组合里没有这个标的。</p>`}
    ${txs.length > 0 && html`<h3>买卖记录</h3><${T} head=${['日期', '类型', '数量', '价格']} rows=${txs.slice(0, 8).map(t => deal(t.date, t.type, t.qty, t.price))} />`}
    ${fills.length > 0 && html`<h3>模拟盘成交</h3><${T} head=${['日期', '类型', '数量', '价格']} rows=${fills.slice(0, 8).map(f => deal(fmt.date(f.t), f.side, f.qty, f.price))} />`}
    <h3>预警</h3>
    ${alerts.map(a => html`<div class="kp-line" key=${a.id}><span class=${a.active ? '' : 'muted'}>${describe(a)}${a.active ? '' : '（已停用）'}</span>
      <${IconButton} size=${16} icon="edit" label="修改预警" onClick=${() => editAlert(a)} />
      <${IconButton} size=${16} icon="trash" label="删除预警" onClick=${() => { const undo = store.remove('alerts', a.id); toast('已删除预警', { action: '撤销', onAction: undo }); }} /></div>`)}
    <${Button} size="sm" icon="plus" onClick=${() => editAlert({ symbol })}>建预警<//>
    <h3>笔记</h3>
    <${Textarea} value=${text} onInput=${setText} rows=${3} label="写一条笔记" placeholder="现在怎么看，什么情况说明看错了" />
    <div class="spread"><${Button} size="sm" disabled=${!text.trim()} onClick=${note}>记下来<//>${notes.length > 0 && html`<${Button} size="sm" kind="ghost" onClick=${() => go('notes', { symbol })}>全部 ${notes.length} 条<//>`}</div>
    ${notes.slice(0, 5).map(n => html`<article class="kp-note" key=${n.id}><b>${n.title}</b><p>${String(n.body ?? '').slice(0, 160)}</p></article>`)}`;
}

const TABS = [['book', '盘口', Book], ['study', '指标', Studies], ['shape', '形态', Shapes], ['level', '价位', Levels], ['stats', '统计', Numbers], ['mine', '我的', Mine]];

export function Side({ tab, onTab, ...props }) {
  const [id, , View] = TABS.find(t => t[0] === tab) ?? TABS[0];
  return html`<aside class="kp-side" aria-label="行情细节"><${Tabs} items=${TABS.map(t => ({ id: t[0], label: t[1] }))} value=${id} onChange=${onTab} />
    <div class="kp-side-b" key=${`${id}${props.symbol}`}><${View} ...${props} /></div></aside>`;
}
