// 债券与利率：单券定价、收益率曲线、利率情景、可转债、现金管理。
import { html, useEffect } from '../vendor/preact.js';
import { Page, Tabs, useLocal } from '../ui/kit.js';
import { Pricing } from './bonds/pricing.js';
import { Curve } from './bonds/curve.js';
import { Scenario } from './bonds/scenario.js';
import { Convertible } from './bonds/convertible.js';
import { Cash } from './bonds/cash.js';

const TABS = [{ id: 'price', label: '债券定价', view: Pricing }, { id: 'curve', label: '收益率曲线', view: Curve }, { id: 'scenario', label: '利率情景', view: Scenario }, { id: 'cb', label: '可转债', view: Convertible }, { id: 'cash', label: '逆回购与票据', view: Cash }];

export default function Bonds({ params }) {
  const [tab, setTab] = useLocal('bonds.tab', 'price');
  useEffect(() => { if (TABS.some(t => t.id === params.tab)) setTab(params.tab); }, [params]);
  const View = (TABS.find(t => t.id === tab) ?? TABS[0]).view;
  return html`<${Page} title="债券与利率" desc="价格、收益率、久期互相换算，看利率变动会让债券涨跌多少。">
    <${Tabs} value=${tab} onChange=${setTab} items=${TABS} />
    <${View} />
  <//>`;
}
