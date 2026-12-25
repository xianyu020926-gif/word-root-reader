// 目标与退休：储蓄目标、财务自由、养老缺口、定投回放。
import { html, useEffect } from '../vendor/preact.js';
import { Page, Tabs, useLocal } from '../ui/kit.js';
import { Goals } from './goals/list.js';
import { Fire } from './goals/fire.js';
import { Pension } from './goals/pension.js';
import { Dca } from './goals/dca.js';

const TABS = [{ id: 'goals', label: '储蓄目标', view: Goals }, { id: 'fire', label: '财务自由', view: Fire }, { id: 'pension', label: '养老缺口', view: Pension }, { id: 'dca', label: '定投回放', view: Dca }];
export default function GoalsPage({ params }) {
  const [tab, setTab] = useLocal('goals.tab', 'goals');
  useEffect(() => { if (TABS.some(t => t.id === params.tab)) setTab(params.tab); if (params.action === 'new') setTab('goals'); }, [params]);
  const View = (TABS.find(t => t.id === tab) ?? TABS[0]).view;
  return html`<${Page} title="目标与退休" desc="还差多少、每月要存多少、什么时候能到。">
    <${Tabs} value=${tab} onChange=${setTab} items=${TABS} />
    <${View} params=${params} />
  <//>`;
}
