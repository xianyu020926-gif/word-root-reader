import { html, useMemo } from '../../vendor/preact.js';
import { Empty, IconButton, Panel, Stats, Table, toast } from '../../ui/kit.js';
import { BarChart, LineChart } from '../../charts/basic.js';
import { progress } from '../../lib/training.js';
import { store, useCollection } from '../../core/store.js';
import { market } from '../../core/market.js';
import { fmt } from '../../core/format.js';
import { FAULTS, POOLS } from './shared.js';

export function Record({ onOpen, start }) {
  const list = useCollection('trainings'), p = useMemo(() => progress(list), [list]);
  if (!list.length) return html`<${Empty} icon="target" title="还没有成绩" desc="练完一局后，这里会记下每一局的收益、和买入持有的差距，以及反复出现的问题。" action=${start} />`;
  const m = list.filter(r => Number.isFinite(r.percentile)).length, half = 1.96 * 0.2887 / Math.sqrt(m), gap = p.percentile - 0.5;
  const faults = Object.entries(list.flatMap(r => r.points ?? []).reduce((o, k) => ({ ...o, [k]: (o[k] ?? 0) + 1 }), {})).sort((a, b) => b[1] - a[1]).map(([k, value]) => ({ label: FAULTS[k] ?? k, value }));
  const drop = r => { const undo = store.remove('trainings', r.id); toast('已删除这一局', { action: '撤销', onAction: undo }); };
  return html`<${Stats} items=${[{ label: '练了', value: `${p.n} 局` }, { label: '跑赢买入持有', value: fmt.pct(p.beat, 0), hint: `平均差 ${fmt.spct(p.excess, 1)}` }, { label: '好过随机进出', value: m ? fmt.pct(p.percentile, 0) : '—', hint: '50% 等于随机水平' }, { label: '平均胜率', value: Number.isFinite(p.winRate) ? fmt.pct(p.winRate, 0) : '—' }, { label: '平均最大回撤', value: fmt.pct(p.maxDD, 1) }]} />
    ${m > 0 && html`<p class="tr-say">${m < 5 ? `才练了 ${m} 局，运气占大头。至少练到 20 局，平均成绩才有意义。` : `${m} 局平均好过 ${fmt.pct(p.percentile, 0)} 的随机交易者。只靠运气时平均是 50%，${m} 局的正常波动大约是上下 ${fmt.num(half * 100, 0)} 个百分点，${Math.abs(gap) < half ? '所以现在还分不清是本事还是运气。' : gap > 0 ? '你的成绩已经超出运气的范围。' : '你的成绩比运气还差，先改掉下面反复出现的问题。'}`}</p>`}
    <div class="grid g2">${m > 1 && html`<${Panel} title="好过随机进出的比例" sub="每一局，以及最近 10 局的平均"><${LineChart} height=${240} x=${p.rows.map((_, i) => i + 1)} xType="num" xFmt=${v => `第 ${v} 局`} yFmt=${v => fmt.pct(v, 0)} series=${[{ name: '每一局', values: p.rows.map(r => r.percentile ?? NaN), color: 'var(--c-rest)' }, { name: '最近 10 局平均', values: p.smooth }]} refs=${[{ y: 0.5, label: '随机水平' }]} /><//>`}
      ${faults.length > 0 && html`<${Panel} title="反复出现的问题" sub="出现在多少局里"><${BarChart} horizontal items=${faults} fmt=${v => `${fmt.num(v, 0)} 局`} /><//>`}</div>
    <${Panel} title="每一局"><${Table} rows=${list} sort=${{ key: 'at', dir: 'desc' }} max=${20} onRow=${onOpen} columns=${[{ key: 'at', label: '日期', sort: true, render: r => html`<button type="button" class="link" onClick=${() => onOpen(r)}>${fmt.date(r.at)}</button>` }, { key: 'symbol', label: '行情', render: r => html`${market.get(r.symbol)?.name ?? r.name} <small class="muted">${new Date(r.t0).toISOString().slice(0, 7)}</small>` }, { key: 'pool', label: '题库', hideSm: true, render: r => POOLS.find(x => x.id === r.pool)?.label ?? '' }, { key: 'length', label: '天数', align: 'r', hideSm: true }, { key: 'ret', label: '收益', align: 'r', sort: true, render: r => html`<span class=${r.ret > 0 ? 'up' : r.ret < 0 ? 'down' : ''}>${fmt.spct(r.ret, 1)}</span>` }, { key: 'hold', label: '买入持有', align: 'r', sort: true, render: r => fmt.spct(r.hold, 1) }, { key: 'percentile', label: '好过随机', align: 'r', sort: true, render: r => (Number.isFinite(r.percentile) ? fmt.pct(r.percentile, 0) : '没有交易') }, { key: 'trades', label: '笔数', align: 'r', hideSm: true }, { key: 'x', label: '', align: 'r', render: r => html`<${IconButton} icon="trash" size=${16} label="删除这一局" onClick=${() => drop(r)} />` }]} /><//>`;
}
