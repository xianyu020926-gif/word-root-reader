// 模拟交易：看盘、下单、持仓、挂单、复盘。撮合在 core/paper.js。
import { html, useEffect, useMemo, useState } from '../vendor/preact.js';
import { Button, Change, Note, Page, Panel, Seg, Stats, SymbolPicker, Tabs, toast, useLocal } from '../ui/kit.js';
import { KLine } from '../charts/kline.js';
import { paper, usePaper } from '../core/paper.js';
import { market, useQuote, useTick } from '../core/market.js';
import { store } from '../core/store.js';
import { go } from '../core/router.js';
import { fmt } from '../core/format.js';
import { Ticket } from './paper/ticket.js';
import { Orders, Positions, Trades } from './paper/tables.js';
import { Review } from './paper/review.js';
import { openSettings } from './paper/settings.js';

const IVS = [{ id: '1m', label: '1 分' }, { id: '5m', label: '5 分' }, { id: '60m', label: '60 分' }, { id: '1d', label: '日' }];
const STEP = { '1m': 6e4, '5m': 3e5, '60m': 36e5, '1d': 864e5 };

export default function Paper({ params }) {
  const p = usePaper();
  const [symbol, setSymbol] = useLocal('paper.symbol', 'XLBD');
  const [tab, setTab] = useLocal('paper.tab', 'pos');
  const [pick, setPick] = useState(null); // 从盘口点价格 → 填进下单表单
  useEffect(() => { if (params.symbol && market.get(params.symbol)) setSymbol(params.symbol); }, [params]);
  const a = p.account;
  const cash = x => fmt.money(x, a?.currency ?? 'CNY', 0);
  const bench = a && a.ret !== undefined ? benchReturn(p.state.started) : NaN;
  return html`<${Page} title="模拟交易" desc="用虚拟资金练习，按模拟行情撮合，关掉页面后挂单照样生效。" actions=${html`<${Button} size="sm" icon="sliders" onClick=${() => openSettings(p)}>${a && !p.demo ? '账户设置' : '开立我的账户'}<//>`}>
    ${p.demo && html`<${Note}>现在看到的是示例账户。下第一笔单时会换成你自己的空账户（100 万元）。<//>`}
    ${a && html`<${Stats} items=${[
      { label: '总资产', value: cash(a.equity), delta: fmt.spct(a.ret, 2), dir: a.ret > 0 ? 'up' : a.ret < 0 ? 'down' : '', hint: Number.isFinite(bench) ? `同期沪深 300 模拟 ${fmt.spct(bench, 2)}` : '' },
      { label: '今日盈亏', value: fmt.smoney(a.dayPnl, a.currency, 0), delta: fmt.spct(a.dayPct, 2), dir: a.dayPnl > 0 ? 'up' : a.dayPnl < 0 ? 'down' : '' },
      { label: '还能买', value: cash(a.power), hint: a.reserved ? `挂单占用 ${cash(a.reserved)}` : `现金 ${cash(a.cash)}` },
      { label: '仓位', value: fmt.pct(a.gross / a.equity, 0), hint: p.state.leverage > 1 ? `最高 ${p.state.leverage} 倍，低于 ${cash(a.maintenance)} 会强平` : `${p.positions.length} 只` },
    ]} />`}
    <div class="pt-desk">
      <${Desk} p=${p} symbol=${symbol} onSymbol=${setSymbol} onPrice=${price => setPick({ price, n: Date.now() })} />
      <${Ticket} key=${symbol} symbol=${symbol} p=${p} pick=${pick} />
    </div>
    <${Tabs} value=${tab} onChange=${setTab} items=${[{ id: 'pos', label: '持仓', count: p.positions.length }, { id: 'orders', label: '挂单', count: p.orders.length }, { id: 'trades', label: '成交' }, { id: 'review', label: '复盘' }]} />
    ${tab === 'pos' ? html`<${Positions} p=${p} onPick=${setSymbol} />` : tab === 'orders' ? html`<${Orders} p=${p} onPick=${setSymbol} />` : tab === 'trades' ? html`<${Trades} p=${p} />` : html`<${Review} p=${p} />`}
  <//>`;
}
function benchReturn(from) {
  const { t, c } = market.closes('IDX300');
  const i = t.findIndex(x => x >= from - 864e5);
  return i >= 0 ? c[c.length - 1] / c[i] - 1 : NaN;
}

function Desk({ p, symbol, onSymbol, onPrice }) {
  const [iv, setIv] = useLocal('paper.iv', '5m');
  const q = useQuote(symbol);
  const inst = market.get(symbol);
  const tick = useTick(iv === '1d' ? 5000 : 2000);
  const view = inst?.source === 'sim' ? iv : '1d';
  const bars = useMemo(() => market.bars(symbol, view, { count: 400 }), [symbol, view, tick]);
  const first = bars[0]?.t ?? 0, step = STEP[view], shift = view === '1d' ? 8 * 36e5 : 0;
  const marks = useMemo(() => p.trades.filter(t => t.symbol === symbol && t.t >= first).map(t => ({ t: Math.floor((t.t + shift) / step) * step, price: t.price, kind: t.side, text: `${t.side === 'buy' ? '买' : '卖'} ${fmt.num(t.qty, t.qty % 1 ? 3 : 0)}` })), [p.trades, symbol, first, view]);
  const pos = p.positions.find(x => x.symbol === symbol);
  const drag = (o, key) => (price, done) => { if (done) { paper.modify(o.id, { [key]: +price.toFixed(inst?.dp ?? 2) }); toast('挂单价格已修改'); } };
  const lines = [
    ...(pos ? [{ id: 'cost', price: pos.cost, label: '成本', tone: 'note' }] : []),
    ...p.orders.filter(o => o.symbol === symbol && (o.price || o.stop)).map(o => ({ id: o.id, price: o.price ?? o.stop, label: `${o.tag ?? (o.type === 'stop' ? '触发' : '限价')}${o.side === 'buy' ? '买' : '卖'}`, tone: o.side === 'buy' ? 'buy' : 'sell', ...(p.demo ? {} : { onDrag: drag(o, o.price ? 'price' : 'stop') }) })),
  ];
  const d = market.depth(symbol);
  const top = Math.max(1, ...d.asks.map(x => x[1]), ...d.bids.map(x => x[1]));
  const row = ([price, n], i, side) => html`<button type="button" key=${side + i} class="pt-lv" onClick=${() => onPrice(price)} aria-label=${`${side === 'ask' ? '卖' : '买'}${i + 1}，价格 ${price}，填入下单`}><span class="muted">${side === 'ask' ? '卖' : '买'}${i + 1}</span><b class=${price > q.prevClose ? 'up' : price < q.prevClose ? 'down' : ''}>${fmt.price(symbol, price)}</b><i style=${`--w:${n / top}`}>${fmt.compact(n, 0)}</i></button>`;
  return html`<section class="pt-view">
    <div class="spread"><div class="row"><${SymbolPicker} value=${symbol} onChange=${onSymbol} /><strong class="pt-px">${fmt.price(symbol, q.price)}</strong><${Change} value=${q.change} pct=${q.pct} /></div>
      <div class="row">${inst?.source === 'sim' && html`<${Seg} label="周期" value=${iv} onChange=${setIv} items=${IVS} />`}<${Button} size="sm" icon="chart" onClick=${() => go('chart', { symbol })}>完整图表<//></div></div>
    <div class="pt-plot"><${KLine} key=${symbol + view} height=${360} bars=${bars} interval=${view} name=${inst?.name} dp=${inst?.dp} count=${90} marks=${marks} lines=${lines} overlays=${[{ key: 'ma', params: { n1: 20, n2: 0, n3: 0, n4: 0 } }]} />
      ${d.asks.length > 0 && html`<div class="pt-book" aria-label="五档盘口">${[...d.asks].map((x, i) => row(x, i, 'ask')).reverse()}<hr />${d.bids.map((x, i) => row(x, i, 'bid'))}</div>`}</div>
    <p class="small muted">${p.orders.some(o => o.symbol === symbol) && !p.demo ? '图上的挂单线可以直接拖动改价。' : ''}点盘口价格可填进下单表单。</p>
  </section>`;
}
