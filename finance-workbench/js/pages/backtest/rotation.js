// 组合轮动：按动量定期换仓，与等权再平衡、买入后不动比较。
import { html, useMemo } from '../../vendor/preact.js';
import { Button, Disclosure, Empty, Field, Note, NumInput, Panel, Seg, Select, Slider, SourceTag, Stats, Switch, SymbolPicker, Table, useDebounced, useLocal } from '../../ui/kit.js';
import { BarChart, GroupedBars, Heatmap, LineChart } from '../../charts/basic.js';
import { market } from '../../core/market.js';
import { dir, fmt } from '../../core/format.js';
import { equalPlan, momentumPlan, pickRange, simulate } from '../../lib/backtest-page.js';
import { each } from '../../lib/backtest-page-stats.js';
import { perf, yearlyReturns } from '../../lib/perf.js';
import { barsPerYear, drawdown } from '../../lib/stats.js';
import { day, symbolGroups } from './model.js';
import { Split, TaskBar, saveCsv, useAuto } from './shared.js';

const INIT = { group: 'h:stock', custom: [], lookback: 12, skip: 1, top: 5, every: 'month', absolute: true, cash: '', cashRate: 0.02, cost: 0.001, range: 'all' };
const EVERY = [{ id: 'week', label: '每周' }, { id: 'month', label: '每月' }, { id: 'quarter', label: '每季' }], LOOKS = [1, 3, 6, 9, 12];
const p1 = v => fmt.pct(v, 1), s1 = v => fmt.spct(v, 1), n2 = v => fmt.num(v, 2);

function load({ group, custom, cash }) {
  const picked = group === 'custom' ? custom : symbolGroups().find(g => g.value === group)?.pick() ?? [], symbols = picked.filter(s => s !== cash && market.get(s));
  if (symbols.length < 2) return { symbols, problem: '至少要两个标的才能轮动。' };
  const all = cash && market.get(cash) ? [...symbols, cash] : symbols, live = all.some(s => market.get(s).source === 'sim'), { t, close } = market.aligned(all, { count: 0 });
  const times = live ? t.slice(0, -1) : t;
  return times.length < 120 ? { symbols, problem: '这些标的没有足够长的共同时段。真实历史和模拟行情的日期不重合，不能放在一起。' } : { symbols, all, times, close, ppy: barsPerYear(times), source: market.get(symbols[0]).source };
}
const months = (m, ppy) => Math.round(m * ppy / 12);
function compute(d, r, { lookback = r.lookback, top = r.top, start } = {}) {
  const base = { times: d.times, close: d.close, symbols: d.symbols, ppy: d.ppy, every: r.every }, look = months(lookback, d.ppy), skip = months(r.skip, d.ppy);
  const from = start ?? Math.max(pickRange(d.times, r)[0], look + skip), cash = d.all.length > d.symbols.length ? r.cash : null;
  const plan = momentumPlan({ ...base, lookback: look, skip, top: Math.min(top, d.symbols.length), absolute: r.absolute, cash, cashRate: r.cashRate, start: from });
  return { from, plan, run: simulate({ ...base, plan, start: from, cost: r.cost, cashRate: r.cashRate }), base };
}

export function RotationTab() {
  const [saved, setR] = useLocal('bt.rot', {}), r = { ...INIT, ...saved }, put = p => setR({ ...r, ...p }), [log, setLog] = useLocal('bt.log', 'lin');
  const v = useDebounced(r, 180), d = useMemo(() => load(v), [v.group, v.custom.join(), v.cash]);
  const x = useMemo(() => {
    if (d.problem) return null;
    const { from, plan, run, base } = compute(d, v), o = { rf: v.cashRate, ppy: d.ppy }, extra = { start: from, cost: v.cost, cashRate: v.cashRate };
    if (d.times.length - from < 60) return { short: true };
    const even = simulate({ ...base, ...extra, plan: equalPlan({ ...base, start: from }) }), hold = simulate({ ...base, ...extra, plan: equalPlan({ ...base, start: from, every: undefined }) });
    const lines = [{ name: '动量轮动', color: 'var(--c1)', ...run }, { name: '等权再平衡', color: 'var(--c2)', ...even }, { name: '买入后不动', color: 'var(--ink-3)', ...hold }].map(l => ({ ...l, m: perf(l.equity, l.times, o) }));
    const log = run.fills.map((f, i) => ({ ...f, ...plan[i], t: d.times[f.signal], ret: (run.fills[i + 1]?.before ?? run.equity.at(-1)) / f.after - 1 }));
    const share = d.symbols.map(s => ({ label: market.get(s).name, value: plan.filter(p => p.picks.some(q => q.symbol === s)).length / plan.length })).sort((a, b) => b.value - a.value);
    return { from, plan, lines, log, share };
  }, [d, v]);
  const tops = [...new Set([1, 2, 3, 5, 8].filter(k => k < d.symbols.length))];
  const task = useAuto(async opt => {
    if (d.problem || !x || x.short) return null;
    const start = Math.max(pickRange(d.times, v)[0], months(12 + v.skip, d.ppy)), cells = tops.flatMap(top => LOOKS.map(lookback => ({ top, lookback })));
    if (d.times.length - start < 60) return null;
    const got = await each(cells, c => { const { run } = compute(d, v, { ...c, start }); return perf(run.equity, run.times, { rf: v.cashRate, ppy: d.ppy }).sharpe; }, opt);
    return { tops, grid: tops.map((_, i) => got.slice(i * LOOKS.length, (i + 1) * LOOKS.length)) };
  }, [d, v]);
  const groups = [...symbolGroups().map(({ value, label }) => ({ value, label })), { value: 'custom', label: '自己选标的' }], name = s => market.get(s)?.name ?? s;
  const title = `${groups.find(g => g.value === r.group)?.label ?? ''}，看 ${r.lookback} 个月动量，持有前 ${r.top} 名，${EVERY.find(e => e.id === r.every)?.label}调仓`;
  const side = html`<${Panel} title="轮动设置" actions=${d.source && html`<${SourceTag} source=${d.source} />`}>
      <${Field} label="标的篮子"><${Select} value=${r.group} options=${groups} onChange=${group => put({ group })} /><//>
      ${r.group === 'custom' && html`<${Field} label="标的"><${SymbolPicker} multi history value=${r.custom} onChange=${custom => put({ custom })} /><//>`}
      <${Field} label="动量回看（月）"><${Slider} value=${r.lookback} min=${1} max=${24} step=${1} fmt=${k => `${k} 个月`} onChange=${lookback => put({ lookback })} /><//>
      <${Field} label="跳过最近" hint="最近一个月常有反转，可以不计入"><${Slider} value=${r.skip} min=${0} max=${3} step=${1} fmt=${k => (k ? `${k} 个月` : '不跳过')} onChange=${skip => put({ skip })} /><//>
      <${Field} label="持有前几名"><${Slider} value=${Math.min(r.top, Math.max(1, d.symbols.length))} min=${1} max=${Math.max(2, Math.min(15, d.symbols.length))} step=${1} fmt=${k => `${k} 名`} onChange=${top => put({ top })} /><//>
      <${Field} label="调仓"><${Seg} value=${r.every} items=${EVERY} onChange=${every => put({ every })} /><//>
      <${Switch} checked=${r.absolute} onChange=${absolute => put({ absolute })} label="涨幅没跑赢现金就空出来" />
      <${Field} label="区间"><${Seg} value=${r.range} items=${[{ id: 'all', label: '全部' }, { id: '10y', label: '10 年' }, { id: '5y', label: '5 年' }, { id: '3y', label: '3 年' }]} onChange=${range => put({ range })} /><//>
      <${Field} label="空出来的钱放在" hint="不选就是现金，按下面的利率计息"><${SymbolPicker} history value=${r.cash} placeholder="现金" onChange=${cash => put({ cash })} /><//>
      ${r.cash && html`<button type="button" class="link small" onClick=${() => put({ cash: '' })}>改回现金</button>`}
      <div class="bt-two"><${Field} label="现金年利率"><${NumInput} pct value=${r.cashRate} min=${0} max=${0.2} onChange=${n => Number.isFinite(n) && put({ cashRate: n })} /><//><${Field} label="单边成本"><${NumInput} pct value=${r.cost} min=${0} max=${0.05} onChange=${n => Number.isFinite(n) && put({ cost: n })} /><//></div>
    <//>`;
  return html`<${Split} title=${title} source=${d.source} side=${side}>${d.problem || x?.short ? html`<${Empty} icon="layers" title="还不能计算" desc=${d.problem ?? '扣掉动量回看之后剩下的数据太短，请缩短回看或选更长的区间。'} />` : html`<${Output} ...${{ x, d, v, put, name, log, setLog, task }} />`}<//>`;
}

function Output({ x, d, v, put, name, log, setLog, task }) {
  const [a, b, c] = x.lines, last = x.plan.at(-1), t = task.result, vs = f => `等权 ${f(b.m)}`, holdText = last.picks.length ? last.picks.map(p => `${name(p.symbol)}（${s1(p.mom)}）`).join('、') : '没有标的达标';
  const years = useMemo(() => x.lines.map(l => yearlyReturns(l.equity, l.times)), [x]), idle = v.cash && d.all.length > d.symbols.length ? name(v.cash) : '现金';
  const save = () => saveCsv('组合轮动', a.times.map((q, i) => ({ 日期: day(q), 动量轮动: +a.equity[i].toFixed(2), 等权再平衡: +b.equity[i].toFixed(2), 买入后不动: +c.equity[i].toFixed(2) })));
  return html`
    <div class="bt-n3"><${Stats} items=${[
      { label: '年化收益', value: s1(a.m.cagr), dir: dir(a.m.cagr), hint: vs(m => s1(m.cagr)) }, { label: '年化波动', value: p1(a.m.vol), hint: vs(m => p1(m.vol)) }, { label: '夏普', value: n2(a.m.sharpe), hint: vs(m => n2(m.sharpe)) },
      { label: '最大回撤', value: p1(a.m.maxDD), hint: vs(m => p1(m.maxDD)) }, { label: '年换手', value: `${fmt.num(a.turnover, 1)} 倍`, hint: `等权 ${fmt.num(b.turnover, 1)} 倍` }, { label: '现金占比', value: fmt.pct(a.idle, 0), hint: '全程平均' },
    ]} /></div>
    ${v.group === 'h:stock' && html`<${Note}>篮子里的公司是按今天的规模选的，当年失败的公司不在里面，三条曲线的收益都偏高，只适合互相比较。<//>`}
    ${d.source === 'sim' && html`<${Note} tone="warn">模拟行情由程序生成，这里的好坏不能说明轮动在真实市场有效。<//>`}
    <div class="bt-signal"><p><strong>最近一次调仓信号（${day(d.times[last.i])}）</strong>：${holdText}${last.picks.length < v.top ? `；空出的 ${v.top - last.picks.length} 份放在${idle}` : ''}。</p></div>
    <${Panel} title="净值" sub=${`${day(a.times[0])} 至 ${day(a.times.at(-1))}，10 万起步`} actions=${html`<${Seg} label="坐标" value=${log} onChange=${setLog} items=${[{ id: 'lin', label: '普通' }, { id: 'log', label: '对数' }]} /><${Button} size="sm" icon="download" onClick=${save}>导出<//>`}>
      <${LineChart} height=${300} log=${log === 'log'} x=${a.times} xType="date" yFmt=${q => fmt.compact(q, 1)} series=${x.lines.map(l => ({ name: l.name, values: l.equity, color: l.color }))} />
      <${LineChart} height=${160} x=${a.times} xType="date" yFmt=${q => fmt.pct(q, 0)} legend=${false} series=${x.lines.slice(0, 2).map(l => ({ name: `${l.name}回撤`, values: drawdown(l.equity).series, color: l.color }))} ariaLabel="回撤" /><//>
    <${Panel} title="年度收益"><${GroupedBars} height=${250} labels=${years[0].map(q => String(q.y))} fmt=${q => fmt.spct(q, 0)} series=${x.lines.map((l, i) => ({ name: l.name, values: years[i].map(q => q.r), color: i === 2 ? 'var(--c-rest)' : l.color }))} /><//>
    <${Panel} title="回看长度和持有数量" sub="每格是夏普，点一格就采用。相邻的格子差别很大，说明结果不稳"><${TaskBar} task=${task} />
      ${t && html`<${Heatmap} rows=${t.tops.map(k => `前 ${k} 名`)} cols=${LOOKS.map(k => `${k} 个月`)} values=${t.grid} fmt=${n2} onCell=${(i, j) => put({ top: t.tops[i], lookback: LOOKS[j] })} />`}<//>
    <${Panel} title="调仓记录" sub=${`共 ${x.log.length} 次，成本合计占本金 ${p1(a.costs / 1e5)}`}><${Table} max=${12} rows=${[...x.log].reverse()} rowKey=${q => q.i} columns=${[
      { key: 't', label: '信号日', render: q => day(q.t) }, { key: 'picks', label: '持有', render: q => q.picks.map(p => name(p.symbol)).join('、') || idle },
      { key: 'turnover', label: '换手', align: 'r', hideSm: true, render: q => fmt.pct(q.traded / q.before, 0) }, { key: 'ret', label: '到下次的收益', align: 'r', render: q => html`<span class=${dir(q.ret)}>${s1(q.ret)}</span>` },
    ]} /><//>
    <${Panel} title="各标的入选的比例"><${BarChart} horizontal height=${Math.max(160, x.share.length * 26 + 30)} items=${x.share.map(q => ({ ...q, color: 'var(--c1)' }))} fmt=${q => fmt.pct(q, 0)} /><//>
    <${Disclosure} title="计算口径"><p class="small">调仓日收盘后按动量排名，下一根收盘成交，买卖都收单边成本。每名占 1/${v.top}，达不到条件的名额放在${idle}。夏普扣除了现金利率。等权再平衡按同样的频率调回等权。</p><//>`;
}
