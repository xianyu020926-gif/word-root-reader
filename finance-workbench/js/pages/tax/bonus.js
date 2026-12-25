import { html, useMemo } from '../../vendor/preact.js';
import { Note, Panel, Stats, Table } from '../../ui/kit.js';
import { Num } from '../../ui/num.js';
import { LineChart } from '../../charts/basic.js';
import { BONUS_CLIFFS, POLICY, bonusTax, compareBonus } from '../../lib/tax.js';
import { fmt } from '../../core/format.js';
import { SalaryForm, derive, useTax, yuan } from './shared.js';

export function Bonus() {
  const [v, set] = useTax();
  const d = derive(v);
  const args = { income: d.income, bonus: v.bonus, social: d.social, special: d.special.total, other: v.other };
  const r = compareBonus(args);
  const total = d.income + v.bonus;
  const curve = useMemo(() => { const x = Array.from({ length: 81 }, (_, i) => (total * i) / 80); return { x, y: x.map(b => compareBonus({ ...args, income: total - b, bonus: b }).separate?.total) }; }, [total, d.social, d.special.total, v.other]);
  if (!r.separate) return html`<${Note}>请填写有效的金额。<//>`;
  return html`
    <${SalaryForm} v=${v} set=${set}><${Num} label="年终奖" suffix="元" value=${v.bonus} onChange=${bonus => set({ ...v, bonus })} /><//>
    <${Stats} items=${[
      { label: '更省税的方式', value: r.save === 0 ? '两种一样' : r.best === 'separate' ? '单独计税' : '并入工资', hint: r.save ? `少缴 ${yuan(r.save, 2)}` : '' }, { label: '单独计税', value: yuan(r.separate.total, 2), hint: `工资 ${yuan(r.separate.wageTax)}，奖金 ${yuan(r.separate.bonusTax)}` },
      { label: '并入工资', value: yuan(r.merged.total, 2) }, { label: '奖金到手', value: yuan(v.bonus - (r.best === 'separate' ? r.separate.bonusTax : r.merged.total - r.separate.wageTax), 2) },
    ]} />
    ${r.cliff && html`<${Note} tone="warn">奖金落在「多发反而少拿」的区间：单独计税时，发 ${yuan(r.cliff.from)} 比现在到手还多 ${yuan(r.cliff.loss, 2)}。可以请公司调到 ${yuan(r.cliff.from)}，或加到 ${yuan(r.cliff.to)} 以上。<//>`}
    <div class="grid g2">
      <${Panel} title="工资和奖金怎么分最省" sub=${`全年共 ${yuan(total)}，其中多少作为奖金单独计税`}>
        <${LineChart} height=${260} x=${curve.x} xType="num" xFmt=${x => fmt.compact(x)} yFmt=${x => fmt.cmoney(x, 'CNY')} series=${[{ name: '全年个税', values: curve.y }]} refs=${[{ x: v.bonus, label: '现在' }, { x: r.split.bonus, label: '最省' }]} />
        <p>${r.split.save > 0.5 ? `把奖金定为 ${yuan(r.split.bonus)}、工资 ${yuan(r.split.wage)}，全年共缴 ${yuan(r.split.tax, 2)}，还能再省 ${yuan(r.split.save, 2)}。` : '现在的分法已经是最省的。'}</p>
      <//>
      <${Panel} title="奖金的几个坑" sub="多发 1 元，到手少很多">
        <${Table} rows=${BONUS_CLIFFS} rowKey=${c => c.from} columns=${[{ key: 'from', label: '奖金刚过', render: c => yuan(c.from) }, { key: 'a', label: '临界点到手', align: 'r', render: c => yuan(bonusTax(c.from).net) }, { key: 'b', label: '多发 1 元到手', align: 'r', render: c => yuan(bonusTax(c.from + 1).net) }, { key: 'to', label: '涨到多少才划算', align: 'r', render: c => yuan(c.to) }]} />
      <//>
    </div>
    <p class="small muted">单独计税的政策执行到 ${POLICY.bonusUntil}，每人每年只能用一次；在个税 App 汇算时可以改选。</p>`;
}
