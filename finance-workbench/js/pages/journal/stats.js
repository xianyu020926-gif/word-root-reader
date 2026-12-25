// 统计：累计 R、差别最大的几组、结果分布、分组对比、止损执行。
import { html, useMemo } from '../../vendor/preact.js';
import { BarChart, Histogram, LineChart, Scatter } from '../../charts/basic.js';
import { dir, fmt } from '../../core/format.js';
import { breakdown, contrasts, DIMS, excursion, FEW, summarize } from '../../lib/journal.js';
import { KV, Panel, Seg, Table, useLocal } from '../../ui/kit.js';
import { openDetail } from './list.js';
import { nameOf, R, tradeBars } from './parts.js';

export function Statistics({ closed, base }) {
  const [dim, setDim] = useLocal('jn.dim', 'emotion'), M = x => fmt.smoney(x, base, 0);
  const s = useMemo(() => summarize(closed), [closed]), found = useMemo(() => contrasts(closed), [closed]), groups = useMemo(() => breakdown(closed, dim), [closed, dim]);
  const ex = useMemo(() => closed.filter(t => Number.isFinite(t.r)).map(t => ({ t, ...excursion(t, tradeBars(t)) })), [closed]);
  const late = ex.filter(e => e.maeR > 1.05 && e.t.r < 0), rs = closed.map(t => t.r).filter(Number.isFinite), label = DIMS.find(d => d.id === dim)?.label;
  return html`<div class="stack pf-sections">
    ${found.length > 0 && html`<${Panel} title="差别最大的地方" sub="把交易按不同因素分开，平均结果相差最明显的几组"><ul class="jn-found">${found.map(c => html`<li key=${c.dim}>
      <p><button type="button" class="link" onClick=${() => setDim(c.dim)}>${c.label}：${c.key}</button>${c.n} 笔平均 <b class=${dir(c.r)}>${R(c.r)}</b>，其余 ${c.restN} 笔平均 <b class=${dir(c.restR)}>${R(c.restR)}</b></p>${Math.min(c.n, c.restN) < FEW && html`<small class="muted">有一组少于 ${FEW} 笔，先当作线索。</small>`}</li>`)}</ul><//>`}
    <div class="grid g21">
      <${Panel} title="累计 R" sub="每笔按自己的计划风险折算，能看出方法本身的好坏"><${LineChart} height=${240} x=${[0, ...s.curve.map((_, i) => i + 1)]} xType="num" zero xLabel="第几笔" yFmt=${v => `${fmt.signed(v, 0)}R`} series=${[{ name: '累计 R', values: [0, ...s.curve.map(p => p.r)] }]} /><//>
      <${Panel} title="汇总"><${KV} cols=${1} items=${[
        ['平均每笔（期望值）', html`<b class=${dir(s.expectancy)}>${M(s.expectancy)}</b>`], ['平均 R', html`<b class=${dir(s.avgR)}>${R(s.avgR)}</b>`], ['盈亏比', fmt.num(s.payoff, 2)], ['利润因子', fmt.num(s.profitFactor, 2)],
        ['最多连续亏损', `${s.maxLoss} 笔`], ['最多连续盈利', `${s.maxWin} 笔`], ['盈利单平均持有', `${fmt.num(s.daysWin, 1)} 天`], ['亏损单平均持有', `${fmt.num(s.daysLoss, 1)} 天`],
      ]} />${closed.length < FEW && html`<p class="muted small">样本少于 ${FEW} 笔，这些数字还不稳定。</p>`}<//>
    </div>
    <${Panel} title="分组对比" actions=${html`<${Seg} label="分组方式" items=${DIMS} value=${dim} onChange=${setDim} />`}>
      <div class="grid g12"><${BarChart} horizontal signed height=${Math.max(150, groups.length * 38 + 30)} items=${groups.map(g => ({ label: g.key, value: g.avgR, hint: `${g.n} 笔` }))} fmt=${v => R(v, 1)} />
      <${Table} rows=${groups} rowKey=${g => g.key} columns=${[
        { key: 'key', label, render: g => g.key }, { key: 'n', label: '笔数', align: 'r', render: g => html`${g.n}${g.few && html`<small class="jn-few">样本少</small>`}` }, { key: 'win', label: '胜率', align: 'r', render: g => fmt.pct(g.winRate, 0) },
        { key: 'r', label: '平均 R', align: 'r', render: g => html`<b class=${dir(g.avgR)}>${R(g.avgR)}</b>` }, { key: 'pay', label: '盈亏比', align: 'r', hideSm: true, render: g => fmt.num(g.payoff, 2) }, { key: 'total', label: '合计盈亏', align: 'r', render: g => html`<span class=${dir(g.total)}>${M(g.total)}</span>` },
      ]} /></div><p class="muted small">「样本少」表示不到 ${FEW} 笔，差别可能只是运气。</p>
    <//>
    <div class="grid g2">
      <${Panel} title="结果分布" sub="每一格是有多少笔落在这个范围"><${Histogram} height=${240} values=${rs} bins=${12} fmt=${v => R(v, 1)} split=${0} splitNames=${['亏损', '盈利']} refs=${[{ x: s.avgR, label: '平均' }]} /><//>
      <${Panel} title="止损执行" sub=${late.length ? `${late.length} 笔亏损单的浮亏超过了计划的 1R，平均最后亏 ${fmt.num(-late.reduce((a, e) => a + e.t.r, 0) / late.length, 2)}R。` : '没有亏损单的浮亏明显超过计划。'}>
        <${Scatter} height=${240} xLabel="持仓期间最大浮亏（R）" yLabel="最终结果（R）" xFmt=${v => fmt.num(v, 1)} yFmt=${v => fmt.signed(v, 1)} onPoint=${p => openDetail(p.t)} points=${ex.filter(e => Number.isFinite(e.maeR)).map(e => ({ x: e.maeR, y: e.t.r, t: e.t, label: nameOf(e.t), hint: `${e.t.closeDate} ${e.t.setup}`, color: e.t.r > 0 ? 'var(--rise)' : 'var(--fall)' }))} /><//>
    </div>
  </div>`;
}
