// 配对：价差或比价、协整检验、z 值、均值回归回测、批量扫描。
import { html, useMemo, useState } from '../../vendor/preact.js';
import { Button, Empty, Field, NumInput, Panel, Progress, Seg, Select, Stats, Sym, Table, useLocal } from '../../ui/kit.js';
import { LineChart } from '../../charts/basic.js';
import { backtestPair, fitPair, zscore } from '../../lib/compare.js';
import { corr, mean, returns } from '../../lib/stats.js';
import { market } from '../../core/market.js';
import { fmt } from '../../core/format.js';
import { useChunks } from '../markets/shared.js';
import { load } from './data.js';

const WINDOWS = [{ id: 60, label: '60 日' }, { id: 120, label: '120 日' }, { id: 0, label: '整段' }];
const GROUPS = [['now', '当前标的'], ['sector', '同行业股票'], ['index', '指数和 ETF'], ['commodity', '商品'], ['fx', '外汇'], ['real', '真实历史股票']].map(([value, label]) => ({ value, label }));
const RULE = { entry: 2, exit: 0.5, stop: 4, cost: 0.001 };
const num = v => fmt.num(v, 2), last = x => x[x.length - 1];
const pText = p => (p < 0.001 ? '< 0.001' : fmt.num(p, 3));

export function Pairs({ data, pair, opts, symbols, onSymbols }) {
  const [kind, setKind] = useLocal('compare.pairKind', 'spread');
  const [win, setWin] = useLocal('compare.pairWin', 60);
  const [rule, setRule] = useLocal('compare.pairRule', RULE);
  const a = data.c[pair.ia], b = data.c[pair.ib], ratio = kind === 'ratio', short = data.t.length < 60;
  const f = useMemo(() => (short ? null : fitPair(a, b, { ratio })), [a, b, ratio, short]);
  const z = useMemo(() => (f ? zscore(f.spread, win) : []), [f, win]);
  const test = useMemo(() => (f ? backtestPair({ a, b, beta: f.beta, z, ...RULE, ...rule }) : null), [f, z, rule]);
  const A = pair.A.name, B = pair.B.name, now = last(z);
  const use = (x, y) => { onSymbols([x, y, ...symbols.filter(s => s !== x && s !== y)].slice(0, 8)); pair.set([x, y]); };
  return html`
    <${Panel} title="价差" sub=${ratio ? `${A} ÷ ${B}` : f ? `ln ${A} ${f.beta < 0 ? '+' : '−'} ${num(Math.abs(f.beta))} × ln ${B}` : ''} actions=${html`${pair.bar('标的甲', '标的乙')}<${Seg} label="口径" value=${kind} onChange=${setKind} items=${[{ id: 'spread', label: '价差' }, { id: 'ratio', label: '比价' }]} /><${Seg} label="z 值窗口" value=${win} onChange=${setWin} items=${WINDOWS} />`}>
      ${!f ? html`<${Empty} icon="calendar" title="区间太短" desc="至少要 60 个共同交易日。" />` : html`
      <${Stats} items=${[
        { label: '现在的 z 值', value: num(now), hint: Math.abs(now) < 1 ? '在平常范围里' : `${now > 0 ? A : B}相对偏贵` }, { label: '对冲比例', value: ratio ? '1（比价）' : num(f.beta), hint: ratio ? '' : `${B}涨 1%，${A}平均${f.beta < 0 ? '跌' : '涨'} ${num(Math.abs(f.beta))}%` },
        { label: ratio ? 'ADF 检验 p 值' : '协整检验 p 值', value: pText(f.p), hint: `t = ${num(f.t)}，5% 临界值 ${num(f.crit['5%'])}` }, { label: '半衰期', value: Number.isFinite(f.half) ? `${fmt.num(f.half, 0)} 天` : '—', hint: '偏离缩小一半要的时间' }, { label: '日收益相关性', value: num(corr(returns(a), returns(b))) },
      ]} />
      <p>${f.linked ? `在这段时间里，两者的${ratio ? '比价' : '价差'}有回到平均水平的倾向。` : `在这段时间里，看不出两者的${ratio ? '比价' : '价差'}会回到平均水平。`}</p>
      <${LineChart} height=${270} x=${data.t} xType="date" series=${[{ name: 'z 值', values: z }]} yFmt=${num} bands=${[{ from: -1, to: 1, axis: 'y', label: '±1' }, { from: -2, to: 2, axis: 'y', label: '±2' }]} />
      <${LineChart} height=${180} x=${data.t} xType="date" series=${[{ name: ratio ? '比价' : '价差（对数）', color: 'var(--c2)', values: ratio ? a.map((x, i) => x / b[i]) : f.spread }]} yFmt=${v => fmt.num(v, 3)} />`}
    <//>
    ${test && html`<${Backtest} test=${test} t=${data.t} rule=${{ ...RULE, ...rule }} setRule=${setRule} />`}
    <${Scan} items=${data.items} opts=${opts} ratio=${ratio} win=${win} onUse=${use} />`;
}

function Backtest({ test, t, rule, setRule }) {
  const { equity, trades } = test, done = trades.filter(x => !x.open);
  let top = 1;
  const dd = equity.reduce((m, v) => Math.min(m, v / (top = Math.max(top, v)) - 1), 0);
  const field = (key, label, extra) => html`<${Field} label=${label}><${NumInput} value=${rule[key]} onChange=${v => Number.isFinite(v) && setRule({ ...rule, [key]: v })} min=${0} ...${extra} /><//>`;
  return html`<${Panel} title="均值回归回测" sub="z 值偏离就做反向的一对，回来就平仓；信号次日生效">
    <div class="cp-rule">${field('entry', '开仓 z 值', { step: 0.1 })}${field('exit', '平仓 z 值', { step: 0.1 })}${field('stop', '止损 z 值', { step: 0.1 })}${field('cost', '每次换手成本', { pct: true, suffix: '%', step: 0.01 })}</div>
    ${!trades.length ? html`<${Empty} icon="flask" title="没有触发交易" desc="把开仓 z 值调低，或者拉长区间。" />` : html`
    <${Stats} items=${[{ label: '累计收益', value: fmt.spct(last(equity) - 1) }, { label: '最大回撤', value: fmt.pct(dd) }, { label: '交易次数', value: `${trades.length} 次`, hint: trades.length > done.length ? '有一次还没平仓' : '' }, { label: '胜率', value: done.length ? fmt.pct(done.filter(x => x.r > 0).length / done.length, 0) : '—' }, { label: '平均持有', value: `${fmt.num(mean(trades.map(x => x.to - x.from)), 0)} 天` }]} />
    <${LineChart} height=${200} x=${t} xType="date" series=${[{ name: '净值', values: equity, area: true }]} yFmt=${v => fmt.num(v, 3)} />`}
    <p class="small muted">对冲比例用整段数据估计，等于提前知道了后面的走势，结果会偏乐观；也没有算融券成本。</p>
  <//>`;
}

const combos = list => list.flatMap((a, i) => list.slice(i + 1).map(b => [a.symbol, b.symbol]));
function pairsOf(group, items) {
  const sim = type => market.list({ type, source: 'sim' });
  if (group === 'now') return combos(items);
  if (group === 'index') return combos([...sim('index'), ...sim('etf')]);
  if (group === 'real') return combos(market.list({ type: 'history' }).filter(i => i.kind === 'stock' && !i.symbol.endsWith('.K')));
  if (group !== 'sector') return combos(sim(group));
  const by = new Map();
  for (const i of sim('stock')) by.set(i.sector, [...(by.get(i.sector) ?? []), i]);
  return [...by.values()].flatMap(combos);
}

function Scan({ items, opts, ratio, win, onUse }) {
  const [group, setGroup] = useLocal('compare.scan', 'sector');
  const [job, setJob] = useState(null);
  const { done, progress, out } = useChunks(job, ([x, y]) => {
    const d = load([x, y], opts);
    if (d.t.length < 120) return { x, y, p: NaN };
    const f = fitPair(d.c[0], d.c[1], { ratio });
    return { id: x + y, x, y, corr: corr(returns(d.c[0]), returns(d.c[1])), beta: f.beta, p: f.p, half: f.half, z: last(zscore(f.spread, win)) };
  }, [job]);
  const rows = out.filter(r => Number.isFinite(r.p)).sort((a, b) => a.p - b.p), hits = rows.filter(r => r.p < 0.05).length;
  return html`<${Panel} title="扫描配对" sub="在一组标的里两两检验，协整最明显的排前面" actions=${html`<${Select} label="范围" value=${group} onChange=${g => { setGroup(g); setJob(null); }} options=${GROUPS} />${job && !done ? html`<${Button} onClick=${() => setJob(null)}>停止<//>` : html`<${Button} kind="primary" onClick=${() => setJob(pairsOf(group, items))}>开始扫描<//>`}`}>
    ${job && !done && html`<${Progress} value=${progress} label=${`正在检验 ${job.length} 对`} />`}
    ${job && done && !rows.length && html`<${Empty} icon="calendar" title="没有可以检验的配对" desc="每一对至少要 120 个共同交易日，把区间拉长再试。" />`}
    ${rows.length > 0 && html`<${Table} rows=${rows.slice(0, 15)} rowKey=${r => r.id} columns=${[
      { key: 'x', label: '标的甲', render: r => html`<${Sym} symbol=${r.x} />` }, { key: 'y', label: '标的乙', render: r => html`<${Sym} symbol=${r.y} />` },
      { key: 'p', label: 'p 值', align: 'r', sort: true, render: r => pText(r.p) }, { key: 'half', label: '半衰期（天）', align: 'r', sort: true, render: r => fmt.num(r.half, 0) }, { key: 'corr', label: '相关性', align: 'r', sort: true, render: r => num(r.corr) },
      { key: 'beta', label: '对冲比例', align: 'r', render: r => num(r.beta) }, { key: 'z', label: '现在的 z 值', align: 'r', sort: true, render: r => num(r.z) },
      { key: 'go', label: '', align: 'r', render: r => html`<${Button} size="sm" kind="ghost" onClick=${() => onUse(r.x, r.y)}>看这一对<//>` },
    ]} />`}
    ${job && done && rows.length > 0 && html`<p class="small muted">检验了 ${rows.length} 对，${hits} 对的 p 值低于 0.05。就算都没有关系，碰巧也会有大约 ${fmt.num(rows.length * 0.05, 0)} 对。</p>`}
  <//>`;
}
