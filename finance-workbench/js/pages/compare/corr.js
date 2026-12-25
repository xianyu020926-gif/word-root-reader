import { html, useMemo } from '../../vendor/preact.js';
import { Button, Empty, Loading, Panel, Seg, Stats, Sym, Table, useLocal } from '../../ui/kit.js';
import { Heatmap, LineChart } from '../../charts/basic.js';
import { corrTable, matrixSummary, weekly } from '../../lib/compare.js';
import { barsPerYear, corr, mean, returns, rollingCorr, std } from '../../lib/stats.js';
import { market } from '../../core/market.js';
import { fmt } from '../../core/format.js';
import { useChunks } from '../markets/shared.js';
import { FREQ, MAX, isLevel, load } from './data.js';

const WINDOWS = { d: [20, 60, 120], w: [13, 26, 52] };
const two = v => fmt.num(v, 2);

export function Corr({ data, pair, opts, symbols, onSymbols }) {
  const { items } = data;
  const [method, setMethod] = useLocal('compare.method', 'pearson');
  const [freq, setFreq] = useLocal('compare.freq', 'd');
  const [step, setStep] = useLocal('compare.win', 1);
  const src = useMemo(() => (freq === 'w' ? weekly(data) : data), [data, freq]);
  const rets = useMemo(() => src.c.map(returns), [src]);
  const m = useMemo(() => corrTable(rets, method), [rets, method]);
  const s = useMemo(() => matrixSummary(m), [m]);
  const names = items.map(i => i.name), unit = freq === 'w' ? '周' : '日', win = WINDOWS[freq][step] ?? 60;
  const roll = useMemo(() => rollingCorr(rets[pair.ia], rets[pair.ib], win), [rets, pair.ia, pair.ib, win]);
  const both = x => (x ? `${names[x.i]}、${names[x.j]}` : '');
  const known = roll.filter(Number.isFinite);
  return html`
    <${Panel} title="相关性矩阵" sub=${`${rets[0].length} 个${unit}收益率，点格子看这一对的滚动相关性`} actions=${html`<${Seg} label="算法" value=${method} onChange=${setMethod} items=${[{ id: 'pearson', label: '皮尔逊' }, { id: 'spearman', label: '斯皮尔曼' }]} /><${Seg} label="频率" value=${freq} onChange=${setFreq} items=${FREQ} />`}>
      <${Heatmap} rows=${names} cols=${names} values=${m} fmt=${two} scale="div" min=${-1} max=${1} showValues onCell=${(r, c) => r !== c && pair.set([items[r].symbol, items[c].symbol])} />
      <${Stats} items=${[{ label: '两两平均', value: two(s.avg) }, { label: '最同步', value: two(s.top?.v), hint: both(s.top) }, { label: '最不同步', value: two(s.low?.v), hint: both(s.low) }]} />
    <//>
    <${Panel} title="滚动相关性" sub=${`${pair.A.name} 与 ${pair.B.name}${known.length ? `，现在 ${two(known[known.length - 1])}，平均 ${two(mean(known))}` : ''}`} actions=${html`${pair.bar('甲', '乙')}<${Seg} label="窗口" value=${step} onChange=${setStep} items=${WINDOWS[freq].map((n, i) => ({ id: i, label: `${n} ${unit}` }))} />`}>
      ${known.length > 1 ? html`<${LineChart} height=${260} x=${src.t.slice(1)} xType="date" series=${[{ name: `${win} ${unit}相关性`, values: roll }]} yFmt=${two} refs=${[{ y: 0, label: '' }]} />` : html`<${Empty} icon="calendar" title=${`区间不够 ${win} ${unit}`} desc="把区间拉长，或者选短一点的窗口。" />`}
    <//>
    <${Diversifiers} data=${data} base=${opts.base} symbols=${symbols} onSymbols=${onSymbols} />`;
}

/** 和基准最不同步的标的：模拟的只和模拟的比，真实历史只和真实历史比 */
function Diversifiers({ data, base, symbols, onSymbols }) {
  const first = data.items[0], n = data.t.length, from = data.t[0], to = data.t[n - 1];
  const pool = useMemo(() => (n < 60 ? null : market.list(first.inst.source === 'history' ? { type: 'history' } : { source: 'sim' }).filter(i => i.symbol !== first.symbol && !isLevel(i))), [first.symbol, n < 60]);
  const { done, progress, out } = useChunks(pool, i => {
    const d = load([first.symbol, i.symbol], { base, range: 'custom', from, to });
    if (d.t.length < Math.max(60, n * 0.8)) return null;
    const [a, b] = d.c.map(returns), k = Math.sqrt(barsPerYear(d.t));
    return { symbol: i.symbol, corr: corr(a, b), vol: std(b) * k, own: std(a) * k, half: std(a.map((x, j) => (x + b[j]) / 2)) * k };
  }, [pool, base, from, to]);
  const rows = done ? [...out].sort((a, b) => a.corr - b.corr).slice(0, 10) : [];
  const pct = v => fmt.pct(v, 1);
  return html`<${Panel} title="最能分散的标的" sub=${`和${first.name}相关性最低的 10 个`}>
    ${n < 60 ? html`<${Empty} icon="calendar" title="区间太短" desc="至少要 60 个共同交易日。" />` : !done ? html`<${Loading} label="正在逐个计算" progress=${progress} />` : html`
    <${Table} rows=${rows} rowKey=${r => r.symbol} empty="没有时间对得上的标的" columns=${[
      { key: 'name', label: '名称', render: r => html`<${Sym} symbol=${r.symbol} />` },
      { key: 'corr', label: '相关性', align: 'r', sort: true, render: r => two(r.corr) }, { key: 'vol', label: '年化波动', align: 'r', sort: true, render: r => pct(r.vol) },
      { key: 'half', label: '各半组合的波动', align: 'r', sort: true, render: r => pct(r.half) }, { key: 'cut', label: '比单独持有低', align: 'r', render: r => (r.half < r.own ? pct(1 - r.half / r.own) : '—') },
      { key: 'add', label: '', align: 'r', render: r => (symbols.includes(r.symbol) ? html`<span class="small muted">已在对比里</span>` : html`<${Button} size="sm" kind="ghost" disabled=${symbols.length >= MAX} onClick=${() => onSymbols([...symbols, r.symbol])}>加入对比<//>`) },
    ]} /><p class="small muted">各半组合每天调回一半一半。${first.name}自己的年化波动是 ${pct(rows[0]?.own)}。相关性会变，过去低不代表以后低。</p>`}
  <//>`;
}
