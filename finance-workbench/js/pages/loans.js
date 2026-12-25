// 贷款：房贷试算、提前还款、方案对比、分期真实利率、我的贷款。
import { html, useEffect } from '../vendor/preact.js';
import { Page, Tabs, useLocal } from '../ui/kit.js';
import { Trial } from './loans/trial.js';
import { Prepay } from './loans/prepay.js';
import { Compare } from './loans/compare.js';
import { Installment } from './loans/installment.js';
import { MyLoans } from './loans/mine.js';

const TABS = [{ id: 'trial', label: '房贷试算', view: Trial }, { id: 'prepay', label: '提前还款', view: Prepay }, { id: 'compare', label: '方案对比', view: Compare }, { id: 'rate', label: '分期真实利率', view: Installment }, { id: 'mine', label: '我的贷款', view: MyLoans }];
export default function Loans({ params }) {
  const [tab, setTab] = useLocal('loans.tab', 'trial');
  useEffect(() => { if (TABS.some(t => t.id === params.tab)) setTab(params.tab); }, [params]);
  const View = (TABS.find(t => t.id === tab) ?? TABS[0]).view;
  return html`<${Page} title="贷款" desc="月供、利息、提前还款和分期的真实成本。">
    <${Tabs} value=${tab} onChange=${setTab} items=${TABS} />
    <${View} goto=${setTab} />
  <//>`;
}
