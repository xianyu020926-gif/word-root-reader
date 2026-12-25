// 个税与社保：年度汇算、年终奖、每月预扣、劳务报酬、税率表。
import { html, useEffect } from '../vendor/preact.js';
import { Page, Tabs, useLocal } from '../ui/kit.js';
import { POLICY } from '../lib/tax.js';
import { Annual } from './tax/annual.js';
import { Bonus } from './tax/bonus.js';
import { Monthly } from './tax/monthly.js';
import { Labor } from './tax/labor.js';
import { Rules } from './tax/rules.js';

const TABS = [{ id: 'annual', label: '年度汇算', view: Annual }, { id: 'bonus', label: '年终奖', view: Bonus }, { id: 'monthly', label: '每月预扣', view: Monthly }, { id: 'labor', label: '劳务报酬', view: Labor }, { id: 'rules', label: '税率表与依据', view: Rules }];
export default function Tax({ params }) {
  const [tab, setTab] = useLocal('tax.tab', 'annual');
  useEffect(() => { if (TABS.some(t => t.id === params.tab)) setTab(params.tab); }, [params]);
  const View = (TABS.find(t => t.id === tab) ?? TABS[0]).view;
  return html`<${Page} title="个人所得税" desc=${`中国居民综合所得，按 ${POLICY.taxYear} 年度规则计算。`}>
    <${Tabs} value=${tab} onChange=${setTab} items=${TABS} />
    <${View} goto=${setTab} />
    <p class="small muted">规则核对日期 ${POLICY.asOf}。实际税额以个人所得税 App 为准。</p>
  <//>`;
}
