// 净资产页的几块：变化来源、构成变化、财务比率、推算与里程碑。
import { html, useMemo, useState } from '../../vendor/preact.js';
import { Badge, Field, KV, NumInput, Panel, Seg, useLocal } from '../../ui/kit.js';
import { BarChart, GroupedBars, LineChart } from '../../charts/basic.js';
import { addMonths, fmt } from '../../core/format.js';
import { balances, netWorth } from '../../lib/ledger.js';
import { changeParts, milestones, project, ratios } from '../../lib/networth.js';

const c0 = (x, ccy) => fmt.money(x, ccy, 0), short = x => fmt.compact(x, 1), mark = m => m.slice(2).replace('-', '/');
export const CASH = ['cash', 'bank', 'wallet'];

/** 储蓄贡献和市场涨跌。curve 是全部组合的逐日净值 */
export function Change({ L, series, curve, w }) {
  const spans = [['1', '本月', 1], ['3', '近 3 个月', 3], ['12', '近 12 个月', 12]].filter(s => series.length > s[2]), [pick, setPick] = useState('1'), n = +(spans.find(s => s[0] === pick) ?? spans[0])[0];
  const parts = (a, b, live) => changeParts({ from: a.date, to: b.date, start: a.net, end: b.net, entries: L.entries, curve, investEnd: live ? w.invested : undefined, convert: L.convert });
  const p = parts(series.at(-1 - n), series.at(-1), true), months = useMemo(() => series.slice(-13).slice(1).map((b, i, all) => ({ ym: b.ym, ...parts(series.slice(-13)[i], b, i === all.length - 1) })), [series, L.entries, curve]);
  const items = [{ label: '储蓄', value: p.saving, color: 'var(--c1)', hint: `收入 ${c0(p.income, L.base)}，支出 ${c0(p.expense, L.base)}` }, { label: '市场涨跌', value: p.market, color: p.market < 0 ? 'var(--down)' : 'var(--up)', hint: '组合市值变化，已扣掉转入转出的钱' }, { label: '更新估值', value: p.adjust, color: 'var(--c4)', hint: '手动改的资产估值和余额' }, { label: '其他', value: p.other, color: 'var(--c-rest)', hint: '新加的账户、没记账的入金等' }].filter((x, i) => i < 2 || Math.abs(x.value) >= 1);
  return html`<${Panel} title="变化从哪里来" actions=${spans.length > 1 && html`<${Seg} label="时间范围" items=${spans.map(([id, label]) => ({ id, label }))} value=${String(n)} onChange=${setPick} />`}>
    <p>净资产${p.total < 0 ? '减少' : '增加'} <strong class="num">${c0(Math.abs(p.total), L.base)}</strong>，其中储蓄 <span class="num">${fmt.smoney(p.saving, L.base, 0)}</span>，市场涨跌 <span class="num">${fmt.smoney(p.market, L.base, 0)}</span>。</p>
    <${BarChart} items=${items} horizontal signed fmt=${x => fmt.smoney(x, L.base, 0)} />
    ${months.length > 1 && html`<h3 class="nw-h">每个月</h3><${GroupedBars} labels=${months.map(m => mark(m.ym))} series=${[{ name: '储蓄', values: months.map(m => m.saving), color: 'var(--c1)' }, { name: '市场涨跌', values: months.map(m => m.market), color: 'var(--c2)' }]} fmt=${short} height=${230} />`}<//>`;
}

const STACK = [['现金与存款', CASH, 'var(--c1)'], ['投资', ['invest'], 'var(--c2)'], ['其他资产', ['asset'], 'var(--c4)']];
export function Mix({ L, series, curve, w }) {
  const data = useMemo(() => series.slice(-13).map((p, i, all) => (i === all.length - 1 ? w : netWorth({ accounts: L.accounts, entries: L.entries, convert: L.convert, asOf: p.date, investValue: curve.length ? curve.findLast(c => c.date <= p.date)?.value ?? 0 : undefined })).byKind), [series, L, curve]);
  const of = (kinds, k) => k.filter(x => kinds.includes(x.kind)).reduce((s, x) => s + Math.max(0, x.value), 0);
  return html`<${Panel} title="资产构成的变化" sub="每月底，不含负债"><${GroupedBars} stacked labels=${series.slice(-13).map(p => mark(p.ym))} series=${STACK.map(([name, kinds, color]) => ({ name, color, values: data.map(k => of(kinds, k)) })).filter(s => s.values.some(v => v > 0))} fmt=${short} height=${250} /><//>`;
}

export function Ratios({ L, w, habit, now }) {
  const bal = balances(L.accounts, L.entries, { asOf: now, convert: L.convert }), sum = kinds => L.accounts.filter(a => kinds.includes(a.kind)).reduce((s, a) => s + L.convert(bal[a.id], a.currency), 0);
  const repay = L.accounts.filter(a => a.kind === 'loan').reduce((s, a) => s + Math.min(-L.convert(bal[a.id], a.currency), 12 * L.recurring.filter(r => r.toAccountId === a.id && r.active !== false && r.freq === 'monthly').reduce((t, r) => t + L.convert(r.amount, r.currency), 0)), 0);
  const list = ratios({ liquid: sum(CASH), assets: w.assets, liabilities: w.liabilities, invested: w.byKind.filter(k => k.kind === 'invest').reduce((s, k) => s + k.value, 0), shortDebt: Math.max(0, -sum(['credit'])) + repay, habit });
  return html`<${Panel} title="财务比率" sub="参考范围是常见的经验值，不是标准答案"><ul class="lg-list">${list.map(r => html`<li class="nw-ratio" key=${r.key}><span><b>${r.name}</b><small>${r.hint}</small></span><span class="num"><b>${r.shown}</b><small>${r.level === 'watch' ? html`<${Badge} tone="warn">留意<//> ` : ''}参考 ${r.ref}</small></span></li>`)}</ul><//>`;
}

const span = m => (m < 12 ? `${m} 个月` : `${Math.floor(m / 12)} 年${m % 12 ? ` ${m % 12} 个月` : ''}`);
export function Future({ L, w, series, habit, now }) {
  const unit = { JPY: 10, KRW: 100, TWD: 1 }[L.base] ?? 1, [plan, setPlan] = useLocal('networth.plan', {}), set = p => setPlan({ ...plan, ...p }), rate = Number.isFinite(plan.rate) ? plan.rate : 0.04, monthly = Number.isFinite(plan.monthly) ? plan.monthly : Math.round((habit.saving || 0) / 100) * 100;
  const list = milestones({ series, net: w.net, now, monthly, rate, unit }), target = plan.target > w.net ? plan.target : list.find(m => !m.reached)?.value, p = useMemo(() => project({ net: w.net, monthly, rate, target }), [Math.round(w.net / 100), monthly, rate, target]);
  const every = Math.max(1, Math.ceil(p.series.length / 60)), pts = p.series.map((v, i) => ({ v, d: addMonths(now, i) })).filter((_, i, a) => i % every === 0 || i === a.length - 1), show = Number.isFinite(p.months);
  return html`<${Panel} title="什么时候到目标" sub="按固定的储蓄和收益率推算，收益率是你填的假设">
    <div class="lg-filter"><${Field} label="目标净资产"><${NumInput} value=${target} min=${0} step=${10000 * unit} onChange=${x => set({ target: x })} /><//><${Field} label="每月储蓄" hint=${Number.isFinite(plan.monthly) ? '' : habit.months ? `取自前 ${habit.months} 个月平均` : ''}><${NumInput} value=${monthly} step=${500 * unit} onChange=${x => set({ monthly: x })} /><//><${Field} label="年化收益"><${NumInput} pct value=${rate} min=${-0.2} max=${0.3} step=${0.005} onChange=${x => set({ rate: x })} /><//></div>
    <p class="nw-eta">${show ? (p.months ? html`大约 <strong>${span(p.months)}</strong>后（${fmt.month(addMonths(now, p.months))}）到 ${c0(target, L.base)}` : '已经达到了') : '按这个储蓄和收益，50 年内到不了'}</p>
    ${show && p.months > 1 && html`<${LineChart} series=${[{ name: '推算净资产', values: pts.map(q => q.v), color: 'var(--c1)', dash: true }]} x=${pts.map(q => q.d)} xType="date" yFmt=${short} height=${220} refs=${[{ y: target, label: '目标' }]} />`}
    <h3 class="nw-h">里程碑</h3><ol class="nw-steps">${list.map(m => html`<li key=${m.value} class=${m.reached ? 'done' : ''}><span class="num">${fmt.cmoney(m.value, L.base, 0)}</span><small>${m.reached ? (m.when ? `${fmt.month(m.when)}达到` : '开始记录前已达到') : m.when ? `约 ${fmt.month(m.when)}` : '50 年内到不了'}</small></li>`)}</ol><//>`;
}
export const Snapshots = ({ list, base }) => html`<${KV} cols=${1} items=${[...list].reverse().slice(0, 30).map(s => [s.date, fmt.money(s.net, s.currency ?? base, 0)])} />`;
