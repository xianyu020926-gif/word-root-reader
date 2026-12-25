import { html, useState } from '../../vendor/preact.js';
import { Button, Field, Note, Select, Switch, confirmBox, openModal, toast } from '../../ui/kit.js';
import { Num } from '../../ui/num.js';
import { paper } from '../../core/paper.js';

export function openSettings(p) {
  const mine = p.state && !p.demo ? p.state : null;
  openModal(function Form({ close }) {
    const [v, set] = useState({ initial: mine?.initial ?? 1000000, leverage: mine?.leverage ?? 1, short: mine?.short ?? false, cn: mine?.cn ?? false, slip: mine?.slip ?? 0.0002 });
    const put = x => set(s => ({ ...s, ...x }));
    const save = () => { const { initial: _i, ...rest } = v; paper.settings(rest); toast('设置已保存'); close(); };
    const reset = async () => {
      if (mine?.trades.length && !(await confirmBox({ title: '重新开始？', desc: '现在的持仓和挂单会清空，成绩会留在「复盘 · 以前的账户」里。', ok: '重新开始', danger: true }))) return;
      paper.open(v);
      toast('新的模拟账户已开好');
      close();
    };
    return html`<div class="stack">
      <div class="form"><${Num} label="初始资金" min=${1000} suffix="元" value=${v.initial} onChange=${initial => put({ initial })} hint=${mine ? '重新开始后生效' : ''} /><${Num} label="滑点" pct dp=${3} max=${0.02} value=${v.slip} onChange=${slip => put({ slip })} hint="市价单比现价差多少成交" />
        <${Field} label="最高杠杆"><${Select} value=${String(v.leverage)} onChange=${x => put({ leverage: +x })} options=${[{ value: '1', label: '不用杠杆' }, { value: '2', label: '2 倍' }, { value: '3', label: '3 倍' }, { value: '5', label: '5 倍' }, { value: '10', label: '10 倍' }]} /><//></div>
      <${Switch} checked=${v.short} onChange=${short => put({ short })} label="允许做空" />
      <${Switch} checked=${v.cn} onChange=${cn => put({ cn })} label="人民币股票按 A 股规则（100 股一手，当天买入次日才能卖）" />
      ${v.leverage > 1 && html`<${Note} tone="warn">净资产低于维持保证金（仓位市值的 ${Math.round(50 / v.leverage)}%）时会全部强制平仓。模拟里没有计算融资利息。<//>`}
      <div class="dlg-f"><${Button} onClick=${() => close()}>取消<//>${mine && html`<${Button} kind="danger" onClick=${reset}>清空重新开始<//>`}<${Button} kind="primary" onClick=${mine ? save : reset}>${mine ? '保存设置' : '开立账户'}<//></div>
    </div>`;
  }, { title: mine ? '模拟账户设置' : '开立模拟账户', width: 560 });
}
