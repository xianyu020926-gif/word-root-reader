// 公司研究：概览、报表、比率、质量、同行。
import { html, useEffect, useMemo } from '../vendor/preact.js';
import { Button, Change, Empty, Page, SymbolPicker, Tabs, toast, useLocal } from '../ui/kit.js';
import { AskAI } from '../ui/ai.js';
import { market, useQuote } from '../core/market.js';
import { store, useCollection } from '../core/store.js';
import { go } from '../core/router.js';
import { fmt, uid } from '../core/format.js';
import { Overview } from './company/overview.js';
import { RatioTable, Statements } from './company/tables.js';
import { Quality } from './company/quality.js';
import { Peers } from './company/peers.js';
import { peersOf } from './company/shared.js';
import { symbolData } from './assistant/context.js';

const TABS = [{ id: 'overview', label: '概览' }, { id: 'statements', label: '报表' }, { id: 'ratios', label: '比率' }, { id: 'quality', label: '质量' }, { id: 'peers', label: '同行' }];
const PROMPT = '根据这家公司的数据写一份简短的基本面点评：1. 它靠什么赚钱、赚钱能力怎么变化；2. 现金流和资产负债有没有问题；3. 估值相对增速和同行贵不贵；4. 列出 3 个最该继续核实的问题。每条都引用具体数字，300 字以内。这是虚构公司，不要联系真实世界的新闻。';

function Price({ symbol }) {
  const q = useQuote(symbol);
  return html`<span class="co-px"><b class="num">${fmt.price(symbol, q?.price)}</b> <${Change} value=${q?.change} pct=${q?.pct} /></span>`;
}
export default function Company({ params }) {
  const [saved, setSymbol] = useLocal('co-symbol', 'XLBD'), [tab, setTab] = useLocal('co-tab', 'overview'), [extra, setExtra] = useLocal('co-extra', {});
  const lists = useCollection('watchlists');
  useEffect(() => { if (params?.symbol) setSymbol(params.symbol); if (TABS.some(t => t.id === params?.tab)) setTab(params.tab); }, [params]);
  const inst = market.get(saved), symbol = saved, st = useMemo(() => market.statements(symbol), [symbol]), more = extra[symbol] ?? [];
  const f = st && market.fundamentals(symbol), peers = useMemo(() => (st ? peersOf(symbol, more) : []), [symbol, st, more.join()]);
  const watched = lists.some(l => l.symbols.includes(symbol));
  const watch = () => { const l = lists[0]; if (l) store.put('watchlists', { ...l, demo: undefined, symbols: [...l.symbols, symbol] }); else store.put('watchlists', { id: uid('w'), name: '自选', symbols: [symbol], order: 0 }); toast(`已加入「${l?.name ?? '自选'}」`); };
  return html`<${Page} title="公司研究">
    <div class="co-head"><div class="co-pick"><${SymbolPicker} types=${['stock']} value=${symbol} onChange=${s => s && setSymbol(s)} label="选择公司" /></div>
      ${inst && html`<div class="co-id"><${Price} symbol=${symbol} /><span class="muted">${[inst.sector, inst.desc].filter(Boolean).join('，')}</span></div>`}
      <div class="row co-act"><${Button} size="sm" icon="candles" onClick=${() => go('chart', { symbol })}>K 线<//>${st && html`<${Button} size="sm" icon="scale" onClick=${() => go('valuation', { symbol })}>估值<//>`}<${Button} size="sm" icon="note" onClick=${() => go('notes', { action: 'new', symbol })}>写笔记<//>${!watched && html`<${Button} size="sm" icon="star" onClick=${watch}>加自选<//>`}${st && html`<${AskAI} title="AI 点评" prompt=${PROMPT} data=${() => ({ ...symbolData(symbol), 我的持仓: undefined, 同行: peers.map(p => ({ 名称: p.name, 市盈率: p.pe, 市净率: p.pb, ROE: p.roe, 收入增速: p.revGrowth, 净利率: p.netMargin })) })} />`}</div></div>
    ${!st ? html`<${Empty} icon="building" title=${`${inst?.name ?? symbol} 没有财报数据`} desc="内置财报只覆盖模拟市场里的公司。真实公司可以在「估值模型」里手动填数据。" action=${html`<${Button} onClick=${() => go('valuation')}>去估值模型<//>`} />` : html`
      <${Tabs} items=${TABS} value=${tab} onChange=${setTab} />
      ${tab === 'overview' ? html`<${Overview} symbol=${symbol} st=${st} f=${f} peers=${peers} />` : tab === 'statements' ? html`<${Statements} st=${st} inst=${inst} />` : tab === 'ratios' ? html`<${RatioTable} st=${st} peers=${peers} />` : tab === 'quality' ? html`<${Quality} st=${st} />`
        : html`<${Peers} symbol=${symbol} f=${f} inst=${inst} peers=${peers} extra=${more} setExtra=${list => setExtra({ ...extra, [symbol]: list })} />`}`}
  <//>`;
}
