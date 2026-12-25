// 多标的：同一策略跑一组标的；多策略：同一数据上比较几个策略。
import { html, useMemo } from '../../vendor/preact.js';
import { Button, Empty, Field, Note, Panel, Select, Seg, Stats, Sym, Table, toast, useLocal } from '../../ui/kit.js';
import { Heatmap, LineChart, Scatter } from '../../charts/basic.js';
import { useCollection } from '../../core/store.js';
import { dir, fmt } from '../../core/format.js';
import { each } from '../../lib/backtest-page-stats.js';
import { segment } from '../../lib/backtest-page.js';
import { corr, median, returns } from '../../lib/stats.js';
import { ALL, day, fromSaved, prepare, symbolGroups } from './model.js';
import { TaskBar, saveCsv, useAuto } from './shared.js';

const p1 = v => fmt.pct(v, 1), s1 = v => fmt.spct(v, 1), n2 = v => fmt.num(v, 2), signed = v => html`<span class=${dir(v)}>${s1(v)}</span>`;

export function SymbolsTab({ ctx, change, open }) {
  const { set, strat } = ctx, groups = symbolGroups(), [id, setId] = useLocal('bt.group', 'h:stock'), group = groups.find(g => g.value === id) ?? groups[0];
  const task = useAuto(async opt => {
    const symbols = group.pick(), all = await each(symbols, symbol => {
      const c = prepare({ ...set, symbol }), m = c.result?.metrics;
      return m && { symbol, name: c.inst.name, cagr: m.cagr, hold: m.benchCagr, extra: m.cagr - m.benchCagr, sharpe: m.sharpe, maxDD: m.maxDD, trades: m.trades, winRate: m.winRate, from: day(c.bars[0].t), to: day(c.bars[c.n - 1].t) };
    }, opt);
    return { rows: all.filter(Boolean), skipped: all.length - all.filter(Boolean).length, group };
  }, [set, group.value]);
  const r = task.result, rows = r?.rows ?? [], ends = rows.flatMap(x => [x.cagr, x.hold]).filter(Number.isFinite), line = [Math.min(...ends), Math.max(...ends)].map(v => ({ x: v, y: v }));
  const mid = k => median(rows.map(x => x[k]).filter(Number.isFinite)), save = () => saveCsv(`多标的-${strat.name}`, rows.map(x => ({ 代码: x.symbol, 名称: x.name, 开始: x.from, 结束: x.to, 策略年化: x.cagr, 持有年化: x.hold, 夏普: x.sharpe, 最大回撤: x.maxDD, 交易次数: x.trades, 胜率: x.winRate })));
  return html`
    <${Panel} title="同一策略，换标的" sub=${`${strat.name}，参数和执行设置不变`} actions=${rows.length > 0 && html`<${Button} size="sm" icon="download" onClick=${save}>导出<//>`}>
      <div class="row"><${Field} label="标的范围"><${Select} value=${group.value} options=${groups.map(({ value, label }) => ({ value, label }))} onChange=${setId} /><//></div>
      <${TaskBar} task=${task} label="正在逐个回测" />
      ${r && !rows.length && html`<${Empty} icon="layers" title="这一组没有可用的数据" desc="自选列表是空的，或这段区间太短。换一组试试。" />`}
      ${rows.length > 0 && html`<${Stats} items=${[
        { label: '跑赢持有', value: `${rows.filter(x => x.extra > 0).length} / ${rows.length}` },
        { label: '年化中位数', value: s1(mid('cagr')), dir: dir(mid('cagr')), hint: `持有 ${s1(mid('hold'))}` },
        { label: '夏普中位数', value: n2(mid('sharpe')) }, { label: '最大回撤中位数', value: p1(mid('maxDD')) }, { label: '亏损的标的', value: `${rows.filter(x => x.cagr < 0).length} / ${rows.length}` },
      ]} />`}
      ${r?.group.survivor && rows.length > 0 && html`<${Note}>这些公司是按今天的规模选的，当年失败的公司不在里面，所以持有和策略的收益都偏高。<//>`}
      ${r?.skipped > 0 && html`<p class="small muted">${r.skipped} 个标的数据不足，已跳过。</p>`}
    <//>
    ${rows.length > 1 && html`<${Panel} title="策略年化与持有年化" sub="在线上方的标的，策略跑赢了持有">
      <${Scatter} height=${320} points=${rows.map(x => ({ x: x.hold, y: x.cagr, label: x.name }))} line=${line} lineName="与持有相同" xLabel="持有年化" yLabel="策略年化" xFmt=${s1} yFmt=${s1} onPoint=${p => { const x = rows.find(q => q.name === p.label); if (x) { change({ symbol: x.symbol }); open('result'); } }} /><//>`}
    ${rows.length > 0 && html`<${Panel} title="逐个标的" sub="点一行，看它的完整回测"><${Table} rows=${rows} rowKey=${x => x.symbol} max=${20} sort=${{ key: 'extra', dir: 'desc' }} onRow=${x => { change({ symbol: x.symbol }); open('result'); toast(`已切换到 ${x.name}`); }} columns=${[
      { key: 'name', label: '标的', sort: true, render: x => html`<span class="bt-nw">${x.name}<small class="muted hide-sm"><br />${x.from.slice(0, 7)} 至 ${x.to.slice(0, 7)}</small></span>` },
      { key: 'cagr', label: '策略年化', align: 'r', sort: true, render: x => signed(x.cagr) }, { key: 'hold', label: '持有年化', align: 'r', sort: true, render: x => signed(x.hold) }, { key: 'extra', label: '相差', align: 'r', sort: true, render: x => signed(x.extra) },
      { key: 'sharpe', label: '夏普', align: 'r', sort: true, render: x => n2(x.sharpe) }, { key: 'maxDD', label: '最大回撤', align: 'r', sort: true, hideSm: true, render: x => p1(x.maxDD) },
      { key: 'trades', label: '交易', align: 'r', sort: true, hideSm: true }, { key: 'winRate', label: '胜率', align: 'r', sort: true, hideSm: true, render: x => fmt.pct(x.winRate, 0) },
    ]} /><//>`}`;
}

const MAX = 8;
export function StrategiesTab({ ctx, change, open }) {
  const { set, options } = ctx, saved = useCollection('strategies'), [picked, setPicked] = useLocal('bt.cmp', ['now', 'macd', 'rsi', 'turtle', 'trendDip']), [log, setLog] = useLocal('bt.log', 'lin');
  const choices = [{ id: 'now', name: `当前设置：${ctx.strat.name}` }, ...ALL.map(s => ({ id: s.key, name: s.name })), ...saved.map(x => ({ id: `s:${x.id}`, name: x.name, item: x }))];
  const list = picked.map(id => choices.find(c => c.id === id)).filter(Boolean), setOf = c => (c.id === 'now' ? set : c.item ? { ...set, ...fromSaved(c.item, set) } : { ...set, mode: 'builtin', key: c.id });
  const flip = id => (picked.includes(id) ? setPicked(picked.filter(x => x !== id)) : list.length >= MAX ? toast(`一次最多比较 ${MAX} 个策略`) : setPicked([...list.map(c => c.id), id]));
  const task = useAuto(async opt => (await each(list, c => { const x = c.id === 'now' ? ctx : prepare(setOf(c)); return x.result && { ...c, name: c.id === 'now' ? `当前：${x.strat.name}` : c.name, equity: x.result.equity, m: x.result.metrics, out: x.split < x.n ? segment(x.result, x.split, x.n - 1, options).sharpe : NaN }; }, opt)).filter(Boolean), [ctx, picked.join(), saved]);
  const rows = (task.result ?? []).map((x, i) => ({ ...x, color: `var(--c${i + 1})` }));
  const matrix = useMemo(() => { const rets = (task.result ?? []).map(x => returns(x.equity)); return rets.map(a => rets.map(b => corr(a, b))); }, [task.result]);
  const base = { name: '买入持有', m: { ...ctx.result.metrics, cagr: ctx.result.metrics.benchCagr }, equity: ctx.result.bench };
  return html`
    <${Panel} title="比较哪些策略" sub=${`数据和执行设置相同，最多 ${MAX} 个`}><div class="bt-chips">${choices.map(c => html`<button key=${c.id} type="button" aria-pressed=${picked.includes(c.id)} onClick=${() => flip(c.id)}>${c.name}</button>`)}</div><${TaskBar} task=${task} label="正在回测" /><//>
    ${rows.length > 0 && html`
    <${Panel} title="净值" actions=${html`<${Seg} label="坐标" value=${log} onChange=${setLog} items=${[{ id: 'lin', label: '普通' }, { id: 'log', label: '对数' }]} />`}>
      <${LineChart} height=${340} log=${log === 'log'} x=${ctx.result.times} xType="date" yFmt=${v => fmt.compact(v, 1)} series=${[...rows.map(x => ({ name: x.name, values: x.equity, color: x.color })), { name: base.name, values: base.equity, color: 'var(--ink-3)', dash: '5 4' }]} /><//>
    <${Panel} title="指标" sub="点一行载入这个策略"><${Table} rows=${rows} rowKey=${x => x.id} sort=${{ key: 'sharpe', dir: 'desc' }} onRow=${x => { if (x.id !== 'now') { change(setOf(x)); open('result'); toast(`已载入${x.name}`); } }} columns=${[
      { key: 'name', label: '策略', render: x => html`<i class="bt-dot" style=${`background:${x.color}`}></i>${x.name}` },
      ...[['cagr', '年化', s1], ['vol', '波动', p1, true], ['sharpe', '夏普', n2], ['maxDD', '最大回撤', p1], ['trades', '交易', fmt.int, true], ['winRate', '胜率', v => fmt.pct(v, 0), true], ['exposure', '持仓时间', v => fmt.pct(v, 0), true]].map(([key, label, f, hideSm]) => ({ key, label, align: 'r', hideSm, sort: x => x.m[key], render: x => f(x.m[key]) })),
      { key: 'out', label: '样本外夏普', align: 'r', sort: true, render: x => n2(x.out) },
    ]} /><p class="small muted">买入持有：年化 ${s1(base.m.cagr)}。比较得越多，最好的那个越可能只是运气好。</p><//>
    ${rows.length > 1 && html`<${Panel} title="收益相关性" sub="相关越低，放在一起越能互相分散"><${Heatmap} rows=${rows.map(x => x.name)} cols=${rows.map((_, i) => `${i + 1}`)} values=${matrix} scale="div" min=${-1} max=${1} fmt=${n2} cellH=${30} /><//>`}`}`;
}
