import { html, useMemo } from '../../vendor/preact.js';
import { Button, Panel, Seg, useLocal } from '../../ui/kit.js';
import { Sparkline } from '../../charts/basic.js';
import { cell, linesFor, median } from '../../lib/company.js';
import { RATIOS, ratios } from '../../lib/valuation.js';
import { stringify } from '../../lib/csv.js';
import { market } from '../../core/market.js';
import { platform } from '../../core/platform.js';
import { fmt } from '../../core/format.js';
import { show } from './shared.js';

const KIND = [{ id: 'income', label: '利润表' }, { id: 'balance', label: '资产负债表' }, { id: 'cash', label: '现金流量表' }];
const amount = (v, key) => (Number.isFinite(v) ? (key === 'eps' ? fmt.num(v, 2) : fmt.num(v, Math.abs(v) >= 1000 ? 0 : Math.abs(v) >= 100 ? 1 : 2)) : '—');
export function Statements({ st, inst }) {
  const [kind, setKind] = useLocal('co-kind', 'income'), [span, setSpan] = useLocal('co-span', 'annual'), [mode, setMode] = useLocal('co-mode', 'amount');
  const all = span === 'annual' ? st.annual : st.quarterly, gap = span === 'annual' ? 1 : 4, rows = [...(span === 'annual' ? all : all.slice(-8))].reverse(), lines = linesFor(kind, st.financial);
  const prior = r => all[all.indexOf(r) - gap], text = (r, l) => { const v = cell(r, l.key, mode, kind, prior(r)); return mode === 'amount' ? amount(v, l.key) : Number.isFinite(v) ? (mode === 'growth' ? fmt.spct(v, 1) : fmt.pct(v, 1)) : '—'; };
  const save = () => platform.saveFile(`${inst.name} ${KIND.find(k => k.id === kind).label}.csv`, stringify(lines.map(l => ({ label: l.label, ...Object.fromEntries(rows.map(r => [r.period, r[l.key]])) })), [{ key: 'label', label: `亿 ${inst.currency}` }, ...rows.map(r => ({ key: r.period, label: r.period }))]));
  return html`<div class="co-bar"><${Seg} label="报表" items=${KIND} value=${kind} onChange=${setKind} /><${Seg} label="周期" value=${span} onChange=${setSpan} items=${[{ id: 'annual', label: '年度' }, { id: 'quarterly', label: '季度' }]} /><${Seg} label="显示" value=${mode} onChange=${setMode} items=${[{ id: 'amount', label: '金额' }, { id: 'growth', label: '同比' }, { id: 'share', label: kind === 'balance' ? '占总资产' : '占收入' }]} /><${Button} size="sm" icon="download" onClick=${save}>导出 CSV<//></div>
    <div class="tbl tbl-pin co-st"><table><thead><tr><th>${mode === 'amount' ? `亿 ${inst.currency}` : mode === 'growth' ? '与上年同期比' : '占比'}</th>${rows.map(r => html`<th class="num" key=${r.period}>${r.period}</th>`)}<th class="hide-sm">走势</th></tr></thead>
      <tbody>${lines.map(l => html`<tr key=${l.key} class=${l.level === 1 ? 'sum' : ''}><td>${l.label}</td>${rows.map(r => html`<td class="num" key=${r.period}>${text(r, l)}</td>`)}<td class="hide-sm"><${Sparkline} values=${rows.map(r => r[l.key]).reverse()} /></td></tr>`)}</tbody></table></div>`;
}

const HIDE_BANK = new Set(['grossMargin', 'ebitdaMargin', 'ebitMargin', 'roic', 'receivableDays', 'inventoryDays', 'payableDays', 'cashCycle', 'currentRatio', 'quickRatio', 'cashRatio', 'debtToEquity', 'netDebt', 'netDebtToEbitda', 'interestCover', 'capexToRevenue', 'cfoToDebt', 'evEbitda', 'evSales', 'fcfMargin', 'fcfGrowth', 'fcfYield', 'pfcf', 'cashConversion', 'grossProfitGrowth']);
export function RatioTable({ st, peers }) {
  const years = useMemo(() => st.annual.map((s, i) => ({ period: s.period, ...ratios(s, st.annual[i - 1]) })).reverse(), [st]);
  const theirs = useMemo(() => peers.map(p => { const a = market.statements(p.symbol).annual; return ratios(a.at(-1), a.at(-2)); }), [peers]);
  const list = RATIOS.filter(r => !(st.financial && HIDE_BANK.has(r.key))), groups = [...new Set(list.map(r => r.group))];
  const f = r => (r.group === '估值' && r.fmt === 'x' ? 'mult' : r.fmt);
  return html`<div class="tbl tbl-pin co-st"><table><thead><tr><th>指标</th>${years.map(y => html`<th class="num" key=${y.period}>${y.period}</th>`)}<th class="hide-sm">走势</th><th class="num">同行中位数</th></tr></thead>
    ${groups.map(g => html`<tbody key=${g}><tr class="grp"><th colspan=${st.annual.length + 3} scope="colgroup">${g}</th></tr>${list.filter(r => r.group === g).map(r => html`<tr key=${r.key}><td title=${r.desc}>${r.label}<small class="hide-sm">${r.desc}</small></td>${years.map(y => html`<td class="num" key=${y.period}>${show(y[r.key], f(r))}</td>`)}<td class="hide-sm"><${Sparkline} values=${years.map(y => y[r.key]).reverse()} /></td><td class="num">${r.fmt === 'money' ? '—' : show(median(theirs.map(t => t[r.key])), f(r))}</td></tr>`)}</tbody>`)}</table></div>
    <p class="small muted">估值按每年年末股价计算，现在的估值见「概览」和「同行」。收益率和周转率用期初期末平均数，第一年用期末数。</p>`;
}
