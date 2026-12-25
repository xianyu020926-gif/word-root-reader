// 统计：分类、趋势、商家、去年同期、收支流向。
import { html, useMemo } from '../../vendor/preact.js';
import { Empty, Icon, Panel, Seg, Stats, Table, useLocal } from '../../ui/kit.js';
import { AskAI } from '../../ui/ai.js';
import { GroupedBars, ShareBar, colorAt } from '../../charts/basic.js';
import { fmt, today, ym } from '../../core/format.js';
import { monthlySeries } from '../../lib/ledger.js';
import { comparePeriods, daysPassed, flowOf, topPayees } from './calc.js';
import { MonthNav, plain } from './shared.js';

/** 收入 → 支出流向。色带高度就是金额；小额留出一行文字的高度 */
function Flow({ s, show }) {
  const { left, right, total } = flowOf(s), H = 220, place = list => { let y = 0; return list.map((n, i) => { const h = (n.value / total) * H, slot = Math.max(h, 24), at = y + (slot - h) / 2; y += slot + 6; return { ...n, h, y: at, end: y - 6, color: n.own ? 'var(--c-rest)' : n.name === '其余' ? 'var(--c-rest)' : colorAt(i) }; }); };
  const a = place(left), b = place(right), height = Math.max(a.at(-1).end, b.at(-1).end), top = (height - H) / 2;
  const band = (list, x0, x1, mid) => { let c = top; return list.map(n => { const [y, z] = mid === x1 ? [n.y, c] : [c, n.y], m = (x0 + x1) / 2; c += n.h; return html`<path key=${n.name + x0} d=${`M${x0},${y}C${m},${y} ${m},${z} ${x1},${z}V${z + n.h}C${m},${z + n.h} ${m},${y + n.h} ${x0},${y + n.h}Z`} fill=${mid === x1 ? 'var(--c-rest)' : n.color} />`; }); };
  const label = (n, side) => html`<div key=${n.name} class=${`lg-node ${side}`} style=${`top:${n.y + n.h / 2}px`}>${side === 'to' && !n.own && n.name !== '其余' ? html`<button type="button" class="link" onClick=${() => show({ category: n.name })}>${n.name}</button>` : html`<span>${n.name}</span>`}<span class="num">${fmt.num(n.value, 0)}</span></div>`;
  return html`<div class="lg-flow" style=${`height:${height}px`} role="img" aria-label=${`收入 ${left.map(n => n.name).join('、')} 流向 ${right.map(n => n.name).join('、')}`}>
    <svg viewBox=${`0 0 100 ${height}`} preserveAspectRatio="none" aria-hidden="true">${band(a, 0, 44, 44)}${band(b, 45.5, 100, 45.5)}<rect x="44" y=${top} width="1.5" height=${H} fill="var(--ink-2)" /></svg>
    ${a.map(n => label(n, 'from'))}${b.map(n => label(n, 'to'))}</div>`;
}

export function StatsTab({ L, month, setMonth, show }) {
  const now = today(), [unit, setUnit] = useLocal('ledger.unit', 'month'), year = unit === 'year', period = year ? month.slice(0, 4) : month, word = year ? '去年' : '上月';
  const { cur, prev, last, running } = useMemo(() => comparePeriods(L.entries, period, now, L.convert), [L, period, now]);
  const end = year && period < now.slice(0, 4) ? `${period}-12` : year ? ym(now) : month, series = useMemo(() => monthlySeries(L.entries, 12, L.convert, end), [L, end]);
  const payees = useMemo(() => topPayees(L.entries, period, L.convert), [L, period]), passed = daysPassed(period, now), same = running ? '同期' : '';
  const old = (list, name) => list.byCategory.find(c => c.category === name)?.amount ?? 0, change = (a, b) => (b > 0 ? fmt.spct(a / b - 1, 0) : a > 0 ? '新增' : '—'), money = x => fmt.money(x, L.base), scope = year ? 'year' : 'month';
  const vs = k => (prev[k] > 0 ? `比${word}${same} ${fmt.spct(cur[k] / prev[k] - 1, 0)}` : `${word}${same}没有`);
  const head = html`<div class="spread"><${MonthNav} value=${period} onChange=${v => setMonth(year ? `${v}${month.slice(4)}` : v)} /><div class="row"><${Seg} label="统计周期" items=${[{ id: 'month', label: '按月' }, { id: 'year', label: '按年' }]} value=${unit} onChange=${setUnit} />
    ${cur.count > 0 && html`<${AskAI} title="AI 看这段时间的收支" prompt="根据这段时间的收支数据，用中文说明钱主要花在哪里、和之前比有什么明显变化、有哪两三处可以留意。只用给出的数字，不要编造。" data=${{ 周期: period, 币种: L.base, 本期: cur, 上期: prev, 去年同期: last, 近12个月: series, 常去商家: payees }} />`}</div></div>`;
  if (!cur.count) return html`${head}<${Empty} icon="chart" title="这段时间没有收支" desc="换一个月份，或先记几笔流水" />`;
  return html`${head}
    <${Stats} items=${[{ label: '支出', value: money(cur.expense), hint: vs('expense') }, { label: '收入', value: money(cur.income), hint: vs('income') }, { label: '结余', value: money(cur.net), hint: cur.income > 0 ? `占收入 ${fmt.pct(cur.saveRate, 0)}` : '' }, { label: '日均支出', value: money(cur.expense / passed), hint: `${passed} 天` },
      { label: `去年${same || '同月'}支出`, value: last.count ? money(last.expense) : '—', hint: last.count ? (year ? '' : `今年 ${change(cur.expense, last.expense)}`) : '没有记录' }].filter(x => !year || !x.label.startsWith('去年'))} />
    ${cur.byCategory.length > 0 && html`<${Panel} title="支出分类" sub="点一行看明细"><${ShareBar} items=${cur.byCategory.slice(0, 7).map((c, i) => ({ label: c.category, value: Math.max(0, c.amount), color: colorAt(i) })).concat(cur.byCategory.length > 7 ? { label: '其余', value: cur.byCategory.slice(7).reduce((s, c) => s + Math.max(0, c.amount), 0), color: 'var(--c-rest)' } : [])} fmt=${x => plain(x, L.base)} />
      <${Table} rows=${cur.byCategory} rowKey=${c => c.category} onRow=${c => show({ category: c.category, scope })} columns=${[
        { key: 'category', label: '分类', render: c => html`<span class="lg-cell"><${Icon} name=${c.icon} size=${18} /><span>${c.category}<small class="hide-sm">${c.subs.filter(x => x.name !== '未细分').slice(0, 3).map(x => `${x.name} ${fmt.num(x.amount, 0)}`).join('，')}</small></span></span>` },
        { key: 'amount', label: '金额', align: 'r', sort: true, render: c => plain(c.amount, L.base) }, { key: 'ratio', label: '占比', align: 'r', sort: true, render: c => fmt.pct(c.ratio, 0) },
        { key: 'prev', label: `比${word}${same}`, align: 'r', render: c => change(c.amount, old(prev, c.category)) }, ...(year ? [] : [{ key: 'last', label: `去年${same || '同月'}`, align: 'r', hideSm: true, render: c => (last.count ? plain(old(last, c.category), L.base) : '—') }]),
        { key: 'count', label: '笔数', align: 'r', hideSm: true, sort: true }]} /><//>`}
    <${Panel} title="近 12 个月"><${GroupedBars} labels=${series.map(m => m.ym.slice(2).replace('-', '/'))} series=${[{ name: '收入', values: series.map(m => m.income), color: 'var(--c-rest)' }, { name: '支出', values: series.map(m => m.expense), color: 'var(--c1)' }]} fmt=${x => fmt.compact(x, 1)} height=${240} /><//>
    <div class="grid g2">
      <${Panel} title="收支流向" sub=${year ? `${period} 年` : fmt.month(period)}><${Flow} s=${cur} show=${x => show({ ...x, scope })} /><//>
      <${Panel} title="花得最多的对象"><${Table} rows=${payees} rowKey=${p => p.name} onRow=${p => show({ q: p.name, scope })} columns=${[{ key: 'name', label: '对方' }, { key: 'count', label: '次数', align: 'r', sort: true }, { key: 'avg', label: '每次', align: 'r', hideSm: true, render: p => plain(p.avg, L.base) }, { key: 'total', label: '合计', align: 'r', sort: true, render: p => plain(p.total, L.base) }]} /><//>
    </div>`;
}
