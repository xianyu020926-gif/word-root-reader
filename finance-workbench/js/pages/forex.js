// 外汇与保证金：换算、交叉汇率、点值与仓位、杠杆强平、远期与期货。
import { html, useEffect } from '../vendor/preact.js';
import { Page, Tabs, useLocal } from '../ui/kit.js';
import { Convert } from './forex/convert.js';
import { Position } from './forex/position.js';
import { Leverage } from './forex/leverage.js';
import { Futures } from './forex/futures.js';

const TABS = [{ id: 'convert', label: '汇率换算', view: Convert }, { id: 'position', label: '点值与仓位', view: Position }, { id: 'leverage', label: '杠杆与强平', view: Leverage }, { id: 'futures', label: '远期与期货', view: Futures }];
export default function Forex({ params }) {
  const [tab, setTab] = useLocal('forex.tab', 'convert');
  useEffect(() => { if (TABS.some(t => t.id === params.tab)) setTab(params.tab); }, [params]);
  const View = (TABS.find(t => t.id === tab) ?? TABS[0]).view;
  return html`<${Page} title="外汇与保证金" desc="换汇、外汇仓位、合约杠杆和远期价格。">
    <${Tabs} value=${tab} onChange=${setTab} items=${TABS} />
    <${View} />
  <//>`;
}
