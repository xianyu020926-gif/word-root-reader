// 行情中心：总览、板块、各类标的列表、利率曲线、真实历史样本。
import { html, useEffect, useMemo } from '../vendor/preact.js';
import { Loading, Page, Tabs, useLocal } from '../ui/kit.js';
import { Overview } from './markets/overview.js';
import { Sectors } from './markets/sectors.js';
import { HistoryTable, Instruments } from './markets/tables.js';
import { Rates } from './markets/rates.js';
import { simStocks } from './markets/data.js';
import { useWarm } from './markets/shared.js';

const TABS = [
  { id: 'overview', label: '总览' }, { id: 'sectors', label: '板块' }, { id: 'stock', label: '股票' }, { id: 'etf', label: 'ETF' }, { id: 'fx', label: '外汇' },
  { id: 'commodity', label: '商品' }, { id: 'crypto', label: '加密资产' }, { id: 'rate', label: '利率' }, { id: 'history', label: '真实历史' },
];
const ALIAS = { index: 'overview', sector: 'sectors', rates: 'rate', stocks: 'stock' };

export default function Markets({ params }) {
  const [saved, setTab] = useLocal('markets.tab', 'overview');
  const tab = TABS.some(t => t.id === saved) ? saved : 'overview';
  useEffect(() => {
    const want = ALIAS[params?.tab] ?? params?.tab;
    if (TABS.some(t => t.id === want)) setTab(want);
  }, [params]);
  const heavy = ['overview', 'sectors', 'stock'].includes(tab);
  const symbols = useMemo(() => simStocks().map(i => i.symbol), []);
  const [ready, progress] = useWarm(heavy ? symbols : [], true);
  return html`<${Page} title="行情中心" class="mk" desc=${tab === 'history' ? '真实市场的历史价格样本，不再更新。' : '模拟行情：公司和价格都是虚构的，全天连续交易。'}>
    <${Tabs} items=${TABS} value=${tab} onChange=${setTab} />
    ${!ready ? html`<${Loading} label="正在准备行情" progress=${progress} />`
      : tab === 'overview' ? html`<${Overview} />` : tab === 'sectors' ? html`<${Sectors} />`
      : tab === 'rate' ? html`<${Rates} />` : tab === 'history' ? html`<${HistoryTable} />` : html`<${Instruments} key=${tab} type=${tab} />`}
  <//>`;
}
