import { html, useMemo } from '../../vendor/preact.js';
import { Button, Check, Field, Panel, Select, Stats, Table, useLocal } from '../../ui/kit.js';
import { Num } from '../../ui/num.js';
import { GroupedBars } from '../../charts/basic.js';
import { withholding } from '../../lib/tax.js';
import { stringify } from '../../lib/csv.js';
import { platform } from '../../core/platform.js';
import { fmt } from '../../core/format.js';
import { SalaryForm, derive, useTax, yuan } from './shared.js';

export function Monthly() {
  const [v, set] = useTax();
  const [o, setO] = useLocal('tax.monthly', { start: 1, firstJob: false, lowIncome: false, mode: 'separate', bonusMonth: 1 });
  const d = derive(v);
  const r = useMemo(() => withholding({ income: v.salary, social: d.socialMonth, special: d.specialMonth, other: v.other / 12, startMonth: o.start, firstJob: o.firstJob, lowIncome: o.lowIncome, bonus: v.bonus, bonusMonth: Math.max(o.start, o.bonusMonth), bonusMode: o.mode }), [v, o, d.socialMonth, d.specialMonth]);
  const first = r.rows[0], last = r.rows[r.rows.length - 1];
  const jump = r.rows.filter((x, i) => i && x.rate > r.rows[i - 1].rate).map(x => `${x.month} 月起按 ${fmt.pct(x.rate, 0)}`);
  const save = () => platform.saveFile('每月到手工资.csv', stringify(r.rows, [{ key: 'month', label: '月份' }, { key: 'income', label: '工资' }, { key: 'bonus', label: '年终奖' }, { key: 'social', label: '社保公积金' }, { key: 'tax', label: '工资个税' }, { key: 'bonusTax', label: '奖金个税' }, { key: 'net', label: '到手' }, { key: 'taxable', label: '累计应纳税所得额' }, { key: 'rate', label: '税率' }], { bom: true }), 'text/csv');
  return html`
    <${SalaryForm} v=${v} set=${set}>
      <${Num} label="年终奖" suffix="元" value=${v.bonus} onChange=${bonus => set({ ...v, bonus })} />
      <${Field} label="奖金在几月发"><${Select} value=${String(o.bonusMonth)} onChange=${m => setO({ ...o, bonusMonth: +m })} options=${Array.from({ length: 12 }, (_, i) => ({ value: String(i + 1), label: `${i + 1} 月` }))} /><//>
      <${Field} label="奖金计税"><${Select} value=${o.mode} onChange=${mode => setO({ ...o, mode })} options=${[{ value: 'separate', label: '单独计税' }, { value: 'merged', label: '并入工资' }]} /><//>
      <${Field} label="几月入职"><${Select} value=${String(o.start)} onChange=${m => setO({ ...o, start: +m })} options=${Array.from({ length: 12 }, (_, i) => ({ value: String(i + 1), label: i ? `${i + 1} 月` : '全年在职' }))} /><//>
      ${o.start > 1 && html`<${Check} checked=${o.firstJob} onChange=${firstJob => setO({ ...o, firstJob })} label="今年首次就业" />`}
      <${Check} checked=${o.lowIncome} onChange=${lowIncome => setO({ ...o, lowIncome })} label="上年工资不足 6 万" />
    <//>
    <${Stats} items=${[{ label: '第一个月到手', value: yuan(first?.net, 2) }, { label: '最后一个月到手', value: yuan(last?.net, 2), hint: jump.length ? jump.join('，') : '全年税率不变' }, { label: '全年个税', value: yuan(r.tax, 2) }, { label: '全年到手', value: yuan(r.net), hint: `平均每月 ${yuan(r.net / Math.max(1, r.rows.length))}` }]} />
    <${Panel} title="每个月怎么扣" sub="累计预扣：收入累计越高，后面几个月扣得越多" actions=${html`<${Button} size="sm" icon="download" onClick=${save}>导出表格<//>`}>
      <${GroupedBars} stacked height=${230} fmt=${x => fmt.cmoney(x, 'CNY')} labels=${r.rows.map(x => `${x.month} 月`)} series=${[{ name: '到手', values: r.rows.map(x => x.net) }, { name: '个税', values: r.rows.map(x => x.tax + x.bonusTax), color: 'var(--c2)' }, { name: '社保公积金', values: r.rows.map(x => x.social), color: 'var(--c-rest)' }]} />
      <${Table} rows=${r.rows} rowKey=${x => x.month} columns=${[{ key: 'month', label: '月份', render: x => `${x.month} 月` }, { key: 'income', label: '应发', align: 'r', render: x => fmt.num(x.income + x.bonus) }, { key: 'social', label: '社保公积金', align: 'r', hideSm: true, render: x => fmt.num(x.social) }, { key: 'rate', label: '税率', align: 'r', render: x => fmt.pct(x.rate, 0) }, { key: 'tax', label: '个税', align: 'r', render: x => fmt.num(x.tax + x.bonusTax) }, { key: 'net', label: '到手', align: 'r', render: x => html`<strong>${fmt.num(x.net)}</strong>` }, { key: 'taxable', label: '累计应税', align: 'r', hideSm: true, render: x => fmt.num(x.taxable) }]} />
    <//>`;
}
