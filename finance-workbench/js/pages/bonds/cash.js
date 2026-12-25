import { html, useMemo } from '../../vendor/preact.js';
import { DateInput, Field, NumInput, Panel, Select, Stats, Table, useLocal } from '../../ui/kit.js';
import { bill } from '../../lib/bonds.js';
import { addDays, daysBetween, fmt, parseDate, today } from '../../core/format.js';

const FEES = { 1: 0.00001, 2: 0.00002, 3: 0.00003, 4: 0.00004, 7: 0.00005, 14: 0.0001, 28: 0.0002, 91: 0.0003, 182: 0.0003 };
const weekday = d => parseDate(d).getDay();
const nextOpen = d => { while ([0, 6].includes(weekday(d))) d = addDays(d, 1); return d; };
/** 逆回购：到期日顺延到交易日，按首次交收日到到期交收日的实际天数计息（交收日为次一交易日） */
function repo({ date, term, amount, rate, feeRate }) {
  const start = nextOpen(date);
  const end = nextOpen(addDays(start, term));
  const from = nextOpen(addDays(start, 1)), to = nextOpen(addDays(end, 1));
  const days = daysBetween(from, to);
  const interest = amount * rate * days / 365;
  const fee = amount * feeRate;
  return { start, end, days, interest, fee, net: interest - fee, usable: end, annual: (interest - fee) / amount / Math.max(1, daysBetween(start, end)) * 365 };
}
export function Cash() {
  const [q, set] = useLocal('bonds.repo', { date: today(), term: 1, amount: 100000, rate: 0.018 });
  const [t, setT] = useLocal('bonds.bill', { days: 91, discount: 0.045 });
  const r = useMemo(() => repo({ ...q, feeRate: FEES[q.term] }), [q]);
  const rows = Object.keys(FEES).map(k => ({ term: +k, ...repo({ ...q, term: +k, feeRate: FEES[k] }) }));
  const b = bill({ days: t.days, discount: t.discount });
  return html`
    <${Panel} title="国债逆回购" sub="按实际占用天数计息，周四、节前的 1 天期会多得几天利息">
      <div class="form">
        <${Field} label="成交日" hint="自动跳过周末，法定节假日请自行调整"><${DateInput} value=${q.date} onChange=${date => set({ ...q, date })} /><//>
        <${Field} label="品种"><${Select} value=${q.term} onChange=${term => set({ ...q, term })} options=${Object.keys(FEES).map(k => ({ value: +k, label: `${k} 天期` }))} /><//>
        <${Field} label="借出金额"><${NumInput} value=${q.amount} min=${0} step=${1000} onChange=${amount => amount >= 0 && set({ ...q, amount })} suffix="元" /><//>
        <${Field} label="成交利率"><${NumInput} pct value=${q.rate} min=${0} max=${1} step=${0.0005} onChange=${rate => rate >= 0 && set({ ...q, rate })} /><//>
      </div>
      <${Stats} items=${[{ label: '净收益', value: fmt.money(r.net, 'CNY'), hint: `利息 ${fmt.num(r.interest)}，手续费 ${fmt.num(r.fee)}` }, { label: '计息天数', value: `${r.days} 天` }, { label: '资金可用日', value: fmt.date(r.usable), hint: '次一交易日可取' }, { label: '折合年化', value: fmt.pct(r.annual, 2), hint: '按成交到可用的自然日' }]} />
      <${Table} rows=${rows} rowKey=${x => x.term} columns=${[{ key: 'term', label: '品种', render: x => `${x.term} 天` }, { key: 'days', label: '计息天数', align: 'r' }, { key: 'net', label: '净收益', align: 'r', render: x => fmt.num(x.net) }, { key: 'usable', label: '可用日', align: 'r', render: x => fmt.date(x.usable) }, { key: 'annual', label: '折合年化', align: 'r', render: x => fmt.pct(x.annual, 2) }]} />
      <p class="small muted">表中各品种用同一个利率比较。手续费按常见上限估算，以券商为准。</p>
    <//>
    <${Panel} title="贴现国库券" sub="美元短期国债按贴现率报价，换算成能和存款比较的收益率">
      <div class="form"><${Field} label="剩余天数"><${NumInput} value=${t.days} min=${1} max=${364} dp=${0} onChange=${days => days >= 1 && setT({ ...t, days })} suffix="天" /><//><${Field} label="贴现率"><${NumInput} pct value=${t.discount} min=${0} max=${0.5} step=${0.0005} onChange=${discount => discount >= 0 && setT({ ...t, discount })} /><//></div>
      <${Stats} items=${[{ label: '每 100 面值价格', value: fmt.num(b.price, 4) }, { label: '货币市场收益率', value: fmt.pct(b.mmy, 3), hint: '实际天数 / 360' }, { label: '债券等价收益率', value: fmt.pct(b.bey, 3), hint: '和付息债券比较时用这个' }]} />
    <//>`;
}
