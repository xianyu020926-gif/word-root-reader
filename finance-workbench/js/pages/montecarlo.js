// 蒙特卡洛：资产价格、组合、养老计划、仓位的随机模拟。
import { html, useEffect } from '../vendor/preact.js';
import { Page, Tabs, useLocal } from '../ui/kit.js';
import { market } from '../core/market.js';
import { Asset } from './montecarlo/asset.js';
import { Portfolio } from './montecarlo/portfolio.js';
import { Plan } from './montecarlo/plan.js';
import { Bet } from './montecarlo/bet.js';
import { Converge } from './montecarlo/clt.js';

const TABS = [
  { id: 'asset', label: '资产路径', view: Asset }, { id: 'portfolio', label: '组合路径', view: Portfolio }, { id: 'plan', label: '财务计划', view: Plan },
  { id: 'bet', label: '仓位与破产', view: Bet }, { id: 'clt', label: '收敛演示', view: Converge },
];

export default function MonteCarlo({ params }) {
  const [tab, setTab] = useLocal('mc.tab', 'asset'), [, setAsset] = useLocal('mc.asset', {});
  useEffect(() => {
    if (TABS.some(t => t.id === params.tab)) setTab(params.tab);
    if (params.symbol && market.get(params.symbol)) { setTab('asset'); setAsset(x => ({ ...x, src: 'symbol', symbol: params.symbol, mu: null, sigma: null, up: null, down: null })); }
  }, [params]);
  const { view: View } = TABS.find(t => t.id === tab) ?? TABS[0];
  return html`<${Page} title="蒙特卡洛模拟"><${Tabs} value=${tab} onChange=${setTab} items=${TABS} /><${View} key=${`${tab}-${params.symbol ?? ''}`} /><//>`;
}
