// 季节性：用一个标的的全部历史，不受上面区间的影响。
import { html, useMemo } from '../../vendor/preact.js';
import { Change, Empty, Panel, Table } from '../../ui/kit.js';
import { BarChart, Heatmap } from '../../charts/basic.js';
import { seasonality } from '../../lib/compare.js';
import { quantile } from '../../lib/stats.js';
import { fmt } from '../../core/format.js';
import { load, useOne } from './data.js';

const WEEK = '日一二三四五六';
export function Season({ data, opts }) {
  const one = useOne(data.items);
  const s = useMemo(() => { const d = load([one.item.symbol], { base: opts.base }); return seasonality({ t: d.t, c: d.c[0] }); }, [one.item.symbol, opts.base, data]);
  const years = [...s.years].reverse(), rows = [...s.grid].reverse(), totals = [...s.totals].reverse();
  const max = useMemo(() => quantile(s.grid.flat().filter(Number.isFinite).map(Math.abs), 0.95), [s]);
  const pct = v => fmt.pct(v, 1), months = s.months.map((m, i) => ({ ...m, name: `${i + 1} 月` })), days = s.weekdays.map(d => ({ ...d, name: `周${WEEK[d.d % 7]}` }));
  const cols = (first, n) => [
    { key: 'name', label: first }, { key: 'avg', label: '平均', align: 'r', sort: true, render: r => html`<${Change} plain pct=${r.avg} />` }, ...(n === '年数' ? [{ key: 'median', label: '中位数', align: 'r', sort: true, render: r => html`<${Change} plain pct=${r.median} />` }] : []),
    { key: 'win', label: '上涨占比', align: 'r', sort: true, render: r => fmt.pct(r.win, 0) }, { key: 't', label: 't 值', align: 'r', sort: true, render: r => fmt.num(r.t, 1) }, { key: 'n', label: n, align: 'r', render: r => fmt.int(r.n) },
  ];
  if (!years.length) return html`<${Panel} title="季节性" actions=${one.bar}><${Empty} icon="calendar" title="历史太短" desc="至少要跨过一个月。" /><//>`;
  return html`
    <${Panel} title="每月涨跌" sub=${`${one.item.name}，${years.length} 年历史${s.done ? '' : '，最后一个月还没走完'}`} actions=${one.bar}>
      <${Heatmap} rows=${years} cols=${[...months.map(m => m.name), '全年']} values=${rows.map((r, i) => [...r, totals[i]])} fmt=${pct} scale="updown" min=${-max} max=${max} showValues cellH=${30} />
    <//>
    <div class="grid g2">
      <${Panel} title="各月平均" sub="第一个月和没走完的月份不算"><${BarChart} signed height=${230} fmt=${pct} items=${months.map(m => ({ label: m.name, value: m.avg, hint: `${m.n} 年里 ${fmt.pct(m.win, 0)} 上涨` }))} /><${Table} rows=${months} rowKey=${r => r.name} columns=${cols('月份', '年数')} /><//>
      <${Panel} title="星期几" sub="每天的平均涨幅"><${BarChart} signed height=${230} fmt=${v => fmt.pct(v, 2)} items=${days.map(d => ({ label: d.name, value: d.avg, hint: `${d.n} 天里 ${fmt.pct(d.win, 0)} 上涨` }))} /><${Table} rows=${days} rowKey=${r => r.name} columns=${cols('星期', '天数')} />
        <p class="small muted">t 值的绝对值不到 2，和没有规律分不开。同时看十几个格子，碰巧有一个超过 2 也很常见。</p><//>
    </div>`;
}
