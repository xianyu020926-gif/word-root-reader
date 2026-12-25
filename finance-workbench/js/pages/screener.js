// 选股器：按条件筛选，或按多因子打分。
import { html, useEffect, useMemo } from '../vendor/preact.js';
import { Loading, Page, Tabs, useLocal } from '../ui/kit.js';
import { market, useTick } from '../core/market.js';
import { useCollection } from '../core/store.js';
import { fx } from '../core/fx.js';
import { fieldOf, metricsOf } from '../lib/screener-fields.js';
import { SCHEMES } from '../lib/screener-schemes.js';
import { emptyScreen, newRule, runScreen } from '../lib/screener.js';
import { Builder, Schemes } from './screener/rules.js';
import { Results } from './screener/results.js';
import { Factors } from './screener/factors.js';
import { simStocks } from './markets/data.js';
import { useWarm } from './markets/shared.js';

const usable = s => Array.isArray(s?.groups) && s.groups.length > 0 && s.groups.every(g => Array.isArray(g?.rules) && g.rules.every(r => fieldOf(r?.field)));

export default function Screener({ params }) {
  const [tab, setTab] = useLocal('screener.tab', 'rules');
  const symbols = useMemo(() => simStocks().map(i => i.symbol), []);
  const [ready, progress] = useWarm(symbols, true);
  return html`<${Page} title="选股器" class="sc" desc="在模拟市场的股票里筛选和打分。公司和数据都是虚构的，适合用来练习方法。">
    <${Tabs} value=${tab} onChange=${setTab} items=${[{ id: 'rules', label: '条件筛选' }, { id: 'score', label: '多因子打分' }]} />
    ${ready ? html`<${Body} tab=${tab} params=${params} />` : html`<${Loading} label="正在计算各项指标" progress=${progress} />`}
  <//>`;
}

function Body({ tab, params }) {
  const tick = useTick(30000), mine = useCollection('instruments');
  const [saved, setScreen] = useLocal('screener.screen', SCHEMES[0].screen);
  const [active, setActive] = useLocal('screener.active', SCHEMES[0].id);
  const screen = usable(saved) ? saved : emptyScreen();
  useEffect(() => {
    const scheme = SCHEMES.find(s => s.id === params?.scheme);
    if (scheme) { setScreen(scheme.screen); setActive(scheme.id); }
    if (params?.sector) { setScreen({ join: 'and', groups: [{ join: 'and', rules: [{ ...newRule('sector'), value: [params.sector] }] }] }); setActive(''); }
  }, [params]);
  const rows = useMemo(() => market.list({ type: 'stock' }).filter(i => i.source !== 'history').map(inst => {
    const bars = market.bars(inst.symbol, '1d', { count: 400 });
    return bars.length > 30 ? metricsOf({ inst, bars, fund: market.fundamentals(inst.symbol), elapsed: market.elapsed(inst.symbol), toCny: x => fx.convert(x, inst.currency, 'CNY') }) : null;
  }).filter(Boolean), [tick, mine]);
  const result = useMemo(() => runScreen(rows, screen), [rows, saved]);
  if (tab === 'score') return html`<${Factors} rows=${rows} picked=${result.rows} />`;
  const apply = (next, id = active) => { setScreen(next); setActive(id); };
  return html`
    <${Schemes} screen=${screen} active=${active} onApply=${apply} />
    <${Builder} screen=${screen} steps=${result.steps} total=${rows.length} onChange=${setScreen} />
    <${Results} key=${active} rows=${rows} result=${result} screen=${screen} onChange=${setScreen} />`;
}
