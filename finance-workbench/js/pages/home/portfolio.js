import { html, useMemo } from '../../vendor/preact.js';
import { Button, Empty, Panel, Seg, Select, useLocal } from '../../ui/kit.js';
import { BarChart, LineChart } from '../../charts/basic.js';
import { twr } from '../../lib/portfolio.js';
import { priceAt, useCurve } from '../../core/curve.js';
import { useHoldings } from '../../core/holdings.js';
import { useCollection, useDoc } from '../../core/store.js';
import { market, useTick } from '../../core/market.js';
import { addDays, fmt, today } from '../../core/format.js';
import { go } from '../../core/router.js';

const RANGES = [{ id: '1m', label: '1 月' }, { id: '3m', label: '3 月' }, { id: 'ytd', label: '今年' }, { id: '1y', label: '1 年' }, { id: 'all', label: '全部' }];
const startOf = id => ({ '1m': addDays(today(), -30), '3m': addDays(today(), -91), ytd: `${today().slice(0, 4)}-01-01`, '1y': addDays(today(), -365) })[id] ?? '';

/** 区间收益率曲线：两条线都从区间起点归零 */
export function Curve() {
  const list = useCollection('portfolios');
  const [prefs] = useDoc('prefs');
  const [id, setId] = useLocal('home.pf', 'all');
  const [range, setRange] = useLocal('home.range', '1y');
  const pf = list.find(p => p.id === id);
  const curve = useCurve(pf ? pf.id : 'all');
  const bench = pf?.benchmark || prefs.benchmark || 'IDX300';
  const data = useMemo(() => {
    const from = startOf(range);
    const s = twr(curve).series;
    let i = s.findIndex(p => p.date >= from);
    if (i < 0) return null;
    i = Math.max(0, i - 1); // 从区间前一天的收盘起算
    const nav0 = i === 0 && s[0].date >= from ? 1 : s[i].nav;
    const part = s.slice(i);
    const b0 = priceAt(bench, part[0].date);
    return { x: part.map(p => p.date), mine: part.map(p => p.nav / nav0 - 1), other: part.map(p => priceAt(bench, p.date) / b0 - 1) };
  }, [curve, range, bench]);
  const actions = html`${list.length > 1 && html`<${Select} label="组合" value=${pf ? id : 'all'} onChange=${setId} options=${[{ value: 'all', label: '全部组合' }, ...list.map(p => ({ value: p.id, label: p.name }))]} />`}<${Seg} label="区间" value=${range} onChange=${setRange} items=${RANGES} />`;
  if (!curve.length) {
    return html`<${Panel} title="组合走势"><${Empty} icon="chart" title="还没有交易记录" desc="录入买卖后，这里按天画出收益率，并和指数对比。" action=${html`<${Button} onClick=${() => go('portfolio', { action: 'new' })}>录入第一笔<//>`} /><//>`;
  }
  const name = market.get(bench)?.name ?? bench;
  const a = data?.mine.at(-1), b = data?.other.at(-1);
  return html`<${Panel} title="组合走势" sub=${data ? `${pf?.name ?? '全部组合'} ${fmt.spct(a)}，${name} ${fmt.spct(b)}，${a >= b ? '跑赢' : '落后'} ${fmt.num(Math.abs(a - b) * 100, 2)} 个百分点` : ''} actions=${actions}>
    ${data && html`<${LineChart} height=${276} x=${data.x} xType="date" zero yFmt=${v => fmt.spct(v, 1)} series=${[{ name: pf?.name ?? '全部组合', values: data.mine, area: true }, { name, values: data.other, color: 'var(--ink-3)', dash: true }]} />`}
  <//>`;
}

/** 今日每个持仓贡献了多少 */
export function Contributions() {
  useTick(3000);
  const h = useHoldings('all');
  const rows = [...h.positions].sort((a, b) => Math.abs(b.dayChange) - Math.abs(a.dayChange)).slice(0, 8).sort((a, b) => b.dayChange - a.dayChange);
  return html`<${Panel} title="今日盈亏来源" actions=${rows.length > 0 && html`<${Button} kind="ghost" size="sm" onClick=${() => go('portfolio')}>全部持仓<//>`}>
    ${rows.length ? html`<${BarChart} horizontal signed table=${false} items=${rows.map(r => ({ label: r.name, value: Math.round(r.dayChange), hint: fmt.spct(r.dayPct) }))} fmt=${v => fmt.smoney(v, h.base, 0)} />` : html`<p class="muted small">有持仓后，这里列出当天盈亏最大的几个。</p>`}
  <//>`;
}
