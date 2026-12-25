// 对比与相关性：最多 8 个标的，放在同一段时间、同一种货币里比较。
import { html, useEffect } from '../vendor/preact.js';
import { Button, DateInput, Empty, Loading, Menu, Note, Page, Seg, Select, SymbolPicker, Tabs, toast, useLocal } from '../ui/kit.js';
import { market } from '../core/market.js';
import { useCollection } from '../core/store.js';
import { RANGES } from '../lib/compare.js';
import { MAX, day, isLevel, usePair, useSeries } from './compare/data.js';
import { Trend } from './compare/trend.js';
import { Corr } from './compare/corr.js';
import { Regression } from './compare/scatter.js';
import { Season } from './compare/season.js';
import { Pairs } from './compare/pairs.js';
import { Dist } from './compare/dist.js';
import { addToList } from './markets/shared.js';

const TABS = [{ id: 'trend', label: '走势', el: Trend }, { id: 'corr', label: '相关性', el: Corr, two: true }, { id: 'scatter', label: '散点回归', el: Regression, two: true }, { id: 'season', label: '季节性', el: Season }, { id: 'pair', label: '配对', el: Pairs, two: true }, { id: 'dist', label: '分布', el: Dist }];
const BASES = [{ id: 'local', label: '本币' }, { id: 'CNY', label: '折成人民币' }, { id: 'USD', label: '折成美元' }];
const START = ['IDX300', 'HKIDX', 'USX500', 'XAU', 'ETFBND'];
const SETS = [
  ['大类资产', ['IDX300', 'USX500', 'ETFBND', 'XAU', 'WTIC', 'BTC']], ['四地指数', ['IDX300', 'HKIDX', 'USX500', 'JPX225']], ['股票、债券、黄金 ETF', ['ETF300', 'ETFBND', 'ETFGLD']],
  ['真实历史：标普 500 和科技股', ['H.SPX.C', 'H.AAPL', 'H.MSFT', 'H.AMD']], ['真实历史：油价和石油股', ['H.WTI', 'H.XOM', 'H.CVX']], ['真实历史：风格因子 ETF', ['H.MTUM', 'H.QUAL', 'H.SIZE', 'H.USMV', 'H.VLUE']],
];

export default function Compare({ params }) {
  const [saved, setSymbols] = useLocal('compare.symbols', START);
  const [tab, setTab] = useLocal('compare.tab', 'trend');
  const [range, setRange] = useLocal('compare.range', '1y');
  const [from, setFrom] = useLocal('compare.from', '');
  const [to, setTo] = useLocal('compare.to', '');
  const [base, setBase] = useLocal('compare.base', 'local');
  const lists = useCollection('watchlists');
  const symbols = (Array.isArray(saved) ? saved : START).filter(s => typeof s === 'string').slice(0, MAX);
  const put = next => { if (next.length > MAX) toast(`最多同时比较 ${MAX} 个标的`, { tone: 'warn' }); setSymbols([...new Set(next)].slice(0, MAX)); };
  useEffect(() => {
    const want = [].concat(params?.symbols ?? []).filter(s => typeof s === 'string');
    if (want.length) put(want);
    else if (params?.symbol) setSymbols([params.symbol, ...symbols.filter(s => s !== params.symbol)].slice(0, MAX));
    if (TABS.some(t => t.id === params?.tab)) setTab(params.tab);
  }, [params]);

  const opts = { base, range, from, to };
  const data = useSeries(symbols, opts), pair = usePair(data.items);
  const cur = TABS.find(t => t.id === tab) ?? TABS[0], { t, items } = data;
  const banks = market.list({ type: 'stock', source: 'sim' }).filter(i => i.sector === '银行').map(i => i.symbol);
  const presets = [...SETS.slice(0, 3), ['银行股', banks], ...SETS.slice(3), ...lists.filter(l => l.symbols?.length > 1).map(l => [`自选：${l.name}`, l.symbols.slice(0, MAX)])];
  return html`<${Page} title="对比与相关性" class="cp" desc="模拟标的的价格是虚构的，代码以 H. 开头的是真实历史样本。">
    <div class="cp-head">
      <div class="cp-line"><div class="cp-pick"><${SymbolPicker} multi history label="比较的标的" value=${symbols} onChange=${put} placeholder=${symbols.length ? '再加一个' : '输入代码或名称'} /></div>
        <${Menu} label="常用组合" kind="default" icon="down" items=${presets.map(([label, list]) => ({ label, onClick: () => put(list) }))} />
        <${Button} icon="star" disabled=${!items.length} onClick=${() => addToList(items.map(i => i.symbol))}>加入自选<//></div>
      <div class="cp-line"><div class="cp-scroll"><${Seg} label="区间" value=${range} onChange=${setRange} items=${RANGES} /></div>
        ${range === 'custom' && html`<span class="cp-two"><${DateInput} label="开始日期" value=${from} onChange=${setFrom} /><span>到</span><${DateInput} label="结束日期" value=${to} onChange=${setTo} /></span>`}
        <${Seg} label="货币" value=${base} onChange=${setBase} items=${BASES} />
        ${items.length > 1 && html`<label class="cp-base">基准<${Select} label="基准" value=${items[0].symbol} onChange=${s => setSymbols([s, ...symbols.filter(x => x !== s)])} options=${items.map(i => ({ value: i.symbol, label: i.name }))} /></label>`}</div>
      ${t.length > 2 && html`<p class="small muted">${day(t[0])} 到 ${day(t[t.length - 1])}，${t.length} 个共同交易日。${items.some(i => isLevel(i.inst)) ? '利率和 VIX 的涨跌幅是数值本身的变化，不是投资收益。' : ''}${data.earlyFx ? `${data.earlyFx} 以前没有人民币汇率数据，按最早的汇率折算。` : ''}${data.cut}${data.mixed ? '模拟和真实历史之间的相关性没有意义。' : ''}</p>`}
    </div>
    ${data.missing.length > 0 && !data.wait && html`<${Note} tone="warn">没有找到这些标的的行情：${data.missing.join('、')}<//>`}
    <${Tabs} items=${TABS} value=${cur.id} onChange=${setTab} />
    ${data.wait ? html`<${Loading} label="正在载入真实历史样本" />`
      : !items.length ? html`<${Empty} icon="compare" title="先选要比较的标的" desc="输入代码或名称，或者从常用组合里挑一组。" action=${html`<${Button} kind="primary" onClick=${() => setSymbols(START)}>用默认组合<//>`} />`
      : t.length < 3 ? html`<${Empty} icon="calendar" title="这段时间里没有足够的共同交易日" desc="换个区间，或者去掉时间对不上的标的。" action=${html`<ul class="cp-spans">${data.spans.map(s => html`<li key=${s.name}><span>${s.name}</span><span class="tnum">${s.from} 到 ${s.to}</span></li>`)}</ul>`} />`
      : cur.two && items.length < 2 ? html`<${Empty} icon="compare" title="这里至少要两个标的" desc="在上面再加一个。" />`
      : html`<${cur.el} key=${cur.id} data=${data} pair=${pair} opts=${opts} symbols=${symbols} onSymbols=${put} />`}
  <//>`;
}
