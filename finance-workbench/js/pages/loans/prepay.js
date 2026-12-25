import { html, useMemo } from '../../vendor/preact.js';
import { Field, IconButton, Button, Note, Panel, Seg, Stats, Table, useLocal } from '../../ui/kit.js';
import { Num } from '../../ui/num.js';
import { LineChart } from '../../charts/basic.js';
import { loan } from '../../lib/tvm.js';
import { fmt } from '../../core/format.js';
import { LoanForm, YearBars, months, useLoan, wan, yuan } from './shared.js';

export function Prepay() {
  const [v, set] = useLoan();
  const [list, setList] = useLocal('loans.prepay', [{ month: 36, amount: 200000, mode: 'shorten' }]);
  const [invest, setInvest] = useLocal('loans.invest', 0.03);
  const base = { principal: v.amount, rate: v.rate, months: v.years * 12, method: v.method, startDate: v.start };
  const r = useMemo(() => ({ before: loan(base), after: loan({ ...base, prepay: list }), shorten: loan({ ...base, prepay: list.map(p => ({ ...p, mode: 'shorten' })) }), reduce: loan({ ...base, prepay: list.map(p => ({ ...p, mode: 'reduce' })) }) }), [v, list]);
  const { before, after } = r;
  const put = (i, x) => setList(list.map((p, k) => (k === i ? { ...p, ...x } : p)));
  const last = list[list.length - 1];
  const next = last ? after.rows[Math.min(last.month, after.rows.length - 1)] : null;
  return html`
    <${LoanForm} v=${{ ...v, kind: 'commercial' }} set=${x => set({ ...x, kind: v.kind })} simple />
    <${Panel} title="提前还款安排" actions=${html`<${Button} size="sm" icon="plus" onClick=${() => setList([...list, { month: Math.min(v.years * 12 - 1, (last?.month ?? 24) + 12), amount: 50000, mode: 'shorten' }])}>再加一次<//>`}>
      ${list.map((p, i) => html`<div class="form ln-pre" key=${i}>
        <${Num} label="还到第几期后" min=${1} max=${v.years * 12} dp=${0} suffix="期" hint=${after.rows[p.month - 1]?.date?.slice(0, 7)} value=${p.month} onChange=${month => put(i, { month: Math.round(month) })} />
        <${Num} label="提前还多少" suffix="元" value=${p.amount} onChange=${amount => put(i, { amount })} />
        <${Field} label="之后怎么还"><${Seg} value=${p.mode} onChange=${mode => put(i, { mode })} items=${[{ id: 'shorten', label: '缩短年限' }, { id: 'reduce', label: '减少月供' }]} /><//>
        <${IconButton} icon="trash" label="去掉这次" onClick=${() => setList(list.filter((_, k) => k !== i))} />
      </div>`)}
      ${!list.length && html`<p class="muted">还没有安排，点「再加一次」。</p>`}
    <//>
    <${Stats} items=${[
      { label: '少付利息', value: wan(after.savedInterest ?? 0), hint: `原利息 ${wan(before.totalInterest)}` }, { label: '提前还清', value: after.savedMonths ? months(after.savedMonths) : '期限不变', hint: `${after.rows[after.rows.length - 1]?.date ? fmt.month(after.rows[after.rows.length - 1].date.slice(0, 7)) : ''} 还清` },
      { label: '之后的月供', value: next ? yuan(next.payment, 2) : '—', hint: `原来 ${yuan(before.firstPayment, 2)}` }, { label: '提前还款合计', value: wan(after.prepaid) },
    ]} />
    <div class="grid g2">
      <${Panel} title="剩余本金"><${LineChart} height=${250} x=${before.rows.map(x => Date.parse(`${x.date}T00:00:00Z`))} xType="date" yFmt=${wan} zero series=${[{ name: '提前还', values: before.rows.map((_, i) => after.rows[i]?.balance ?? 0) }, { name: '不提前还', values: before.rows.map(x => x.balance), dash: true, color: 'var(--c-rest)' }]} /><//>
      <${Panel} title="每年还款"><${YearBars} rows=${after.rows} height=${250} /><//>
    </div>
    <${Panel} title="两种方式比较"><${Table} rows=${[['不提前还', before], ['缩短年限', r.shorten], ['减少月供', r.reduce]]} rowKey=${x => x[0]} columns=${[{ key: 'a', label: '方式', render: x => x[0] }, { key: 'i', label: '利息合计', align: 'r', render: x => wan(x[1].totalInterest) }, { key: 's', label: '少付', align: 'r', render: x => (x[1] === before ? '—' : wan(before.totalInterest - x[1].totalInterest)) }, { key: 'm', label: '还清用时', align: 'r', render: x => months(x[1].months) }, { key: 'p', label: '调整后月供', align: 'r', render: x => yuan(x[1].rows[Math.min((last?.month ?? 0), x[1].rows.length - 1)]?.payment, 0) }]} /><//>
    <${Panel} title="提前还，还是拿去投资">
      <div class="form"><${Num} label="投资税后年化" pct min=${-0.2} max=${0.5} value=${invest} onChange=${setInvest} /></div>
      <${Note}>提前还款相当于一笔年化 ${fmt.pct(v.rate, 2)}、没有风险的投资。${invest > v.rate ? `你预期的 ${fmt.pct(invest, 2)} 更高，但要承担亏损和不能及时取出的风险；确定能长期做到时才划算。` : `你预期的 ${fmt.pct(invest, 2)} 更低，提前还更划算。`}无论怎么选，先留够 3 到 6 个月的应急金，并问清银行是否收违约金。<//>
    <//>`;
}
