// 期权实验室：定价与希腊值、策略损益、期权链、波动率。标的参数在四个标签页之间共用。
import { html, useEffect, useMemo } from '../vendor/preact.js';
import { Button, Field, NumInput, Page, SymbolPicker, Tabs, useLocal } from '../ui/kit.js';
import { market } from '../core/market.js';
import { useSymbol } from '../core/router.js';
import { fmt } from '../core/format.js';
import { hv } from './options/vol.js';
import { Pricing } from './options/pricing.js';
import { Strategy } from './options/strategy.js';
import { Chain } from './options/chain.js';
import { Volatility } from './options/vol.js';

const TYPES = ['stock', 'etf', 'index', 'commodity', 'crypto', 'custom'];
const fresh = symbol => {
  const bars = market.bars(symbol, '1d', { count: 200 });
  const S = market.quote(symbol).price;
  return { symbol, S: Number.isFinite(S) ? S : 100, v: +(hv(bars, 60) || 0.25).toFixed(3) };
};

export default function Options({ params }) {
  const [, setSymbol] = useSymbol();
  const [tab, setTab] = useLocal('options.tab', 'strategy');
  const [base, setBase] = useLocal('options.base', null);
  const b = useMemo(() => ({ r: 0.02, q: 0, days: 30, ...fresh('ETF300'), ...base }), [base]);
  const put = patch => setBase({ ...b, ...patch });
  const change = symbol => { put(fresh(symbol)); setSymbol(symbol); };
  useEffect(() => { if (params.symbol && params.symbol !== b.symbol) change(params.symbol); }, [params]);
  const inst = market.get(b.symbol);
  // 图表范围和情景步长随波动率、期限伸缩：约正负 4 个和 2.2 个标准差
  const sd = b.v * Math.sqrt(Math.max(b.days, 5) / 365);
  const span = Math.min(0.85, Math.max(0.04, sd * 4));
  const step = [0.005, 0.01, 0.02, 0.03, 0.05, 0.1, 0.15, 0.2].find(x => x >= sd * 0.5) ?? 0.2;
  const ctx = { ...b, span, step, T: Math.max(0, b.days) / 365, dp: inst?.dp ?? 2, ccy: inst?.currency || 'CNY', name: inst?.name ?? b.symbol, price: x => fmt.price(inst ?? b.symbol, x), put };
  return html`<${Page} title="期权实验室" desc="理论定价与策略推演。标的为模拟行情，期权价格由模型算出，不是市场报价。">
    <div class="form op-base">
      <${Field} label="标的"><${SymbolPicker} value=${b.symbol} types=${TYPES} onChange=${change} /><//>
      <${Field} label="标的价格"><${NumInput} value=${b.S} min=${1e-6} dp=${6} onChange=${S => S > 0 && put({ S })} /><//>
      <${Field} label="剩余天数"><${NumInput} value=${b.days} min=${0} max=${3650} suffix="天" onChange=${days => days >= 0 && put({ days })} /><//>
      <${Field} label="波动率"><${NumInput} pct value=${b.v} min=${0.001} max=${5} step=${0.01} onChange=${v => v > 0 && put({ v })} /><//>
      <${Field} label="无风险利率"><${NumInput} pct value=${b.r} min=${-0.05} max=${0.5} onChange=${r => Number.isFinite(r) && put({ r })} /><//>
      <${Field} label="股息率"><${NumInput} pct value=${b.q} min=${0} max=${0.5} onChange=${q => Number.isFinite(q) && put({ q })} /><//>
      <${Button} icon="refresh" onClick=${() => put(fresh(b.symbol))}>用现价和历史波动率<//>
    </div>
    <${Tabs} value=${tab} onChange=${setTab} items=${[{ id: 'strategy', label: '策略损益' }, { id: 'pricing', label: '定价与希腊值' }, { id: 'chain', label: '期权链' }, { id: 'vol', label: '波动率' }]} />
    ${tab === 'pricing' ? html`<${Pricing} b=${ctx} />` : tab === 'chain' ? html`<${Chain} b=${ctx} onAdd=${() => setTab('strategy')} />` : tab === 'vol' ? html`<${Volatility} b=${ctx} />` : html`<${Strategy} b=${ctx} />`}
  <//>`;
}
