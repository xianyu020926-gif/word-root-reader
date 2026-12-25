// 业绩：净值与基准、区间收益、月度收益、回撤、风险指标、滚动波动。
import { html, useMemo } from '../../vendor/preact.js';
import { Heatmap, LineChart } from '../../charts/basic.js';
import { priceAt, useCurve } from '../../core/curve.js';
import { fmt, pctDir, today } from '../../core/format.js';
import { drawdownTable, monthlyReturns, perf, yearlyReturns } from '../../lib/perf.js';
import { twr } from '../../lib/portfolio.js';
import { periodStart, periodTable, windowOf } from '../../lib/portfolio-page.js';
import { barsPerYear, drawdown, rolling, std } from '../../lib/stats.js';
import { Empty, KV, NumInput, Panel, Seg, Table, useLocal } from '../../ui/kit.js';
import { nameOf, useSlowHoldings } from './parts.js';

const RANGES = [{ id: '1m', label: '近一月' }, { id: '3m', label: '近三月' }, { id: 'ytd', label: '今年' }, { id: '1y', label: '近一年' }, { id: 'all', label: '全部' }];
const P = x => fmt.pct(x), S = x => html`<span class=${pctDir(x)}>${fmt.spct(x)}</span>`, N = x => fmt.num(x, 2);
const RISK = [['累计收益', 'total', S], ['年化收益', 'cagr', S], ['年化波动', 'vol', P], ['最大回撤', 'maxDD', P], ['最长回撤天数', 'ddDays', fmt.int], ['夏普比率', 'sharpe', N], ['索提诺比率', 'sortino', N], ['卡玛比率', 'calmar', N], ['上涨天数占比', 'winRate', P], ['最好一天', 'best', S], ['最差一天', 'worst', S], ['单日 95% VaR', 'var95', P], ['单日 95% CVaR', 'cvar95', P]];
const REL = [['Beta', 'beta', N], ['年化 Alpha', 'alpha', S], ['相关系数', 'corr', N], ['跟踪误差', 'te', P], ['信息比率', 'ir', N], ['上行捕获', 'upCapture', P], ['下行捕获', 'downCapture', P]];
const moves = v => v.slice(1).map((x, i) => x / v[i] - 1);

export function Performance({ id, base, bench }) {
  const curve = useCurve(id, base), h = useSlowHoldings(id), benchName = nameOf(bench), now = today();
  const [range, setRange] = useLocal('pf.range', 'all'), [view, setView] = useLocal('pf.view', 'index'), [rf, setRf] = useLocal('pf.rf', 0.02);
  const d = useMemo(() => {
    const { series } = twr(curve);
    if (series.length < 2) return null;
    // 首日之前补一个净值 1，首日的涨跌才会计入
    const times = [series[0].date, ...series.map(p => p.date)], nav = [1, ...series.map(p => p.nav)], other = times.map(t => priceAt(bench, t));
    const years = yearlyReturns(nav, times), cells = new Map(monthlyReturns(nav, times).map(m => [`${m.y}-${m.m}`, m.r])), first = monthlyReturns(nav, times)[0].m;
    const off = first === 0 || monthlyReturns(nav, times).some(m => m.m === 0) ? 0 : 1, ppy = barsPerYear(times);
    const vol = v => rolling(moves(v), 60, w => std(w)).map(x => x * Math.sqrt(ppy));
    return {
      series, times, nav, other, dd: drawdown(nav).series, ddb: drawdown(other).series, worst: drawdownTable(nav, times, 5), vol: vol(nav), volb: vol(other),
      years: years.map(y => `${y.y}`).reverse(), heat: years.map(y => [...Array.from({ length: 12 }, (_, i) => cells.get(`${y.y}-${i + off}`) ?? NaN), y.r]).reverse(),
    };
  }, [curve, bench]);
  const risk = useMemo(() => d && { mine: perf(d.nav, d.times, { rf, bench: d.other }), other: perf(d.other, d.times, { rf }) }, [d, rf]);
  const chart = useMemo(() => {
    const w = d && windowOf(d.series, periodStart(range, now));
    if (!w) return null;
    const b0 = priceAt(bench, w.points[0].date), part = curve.slice(w.i);
    return {
      x: w.points.map(p => p.date), mine: w.points.map(p => p.nav / w.nav0 - 1), other: w.points.map(p => priceAt(bench, p.date) / b0 - 1), value: part.map(p => p.value), put: part.map(p => p.invested),
      marks: part.filter((p, i) => i && Math.abs(p.flow) > 1).map(p => ({ x: p.date, y: p.value, label: `${p.flow > 0 ? '入金' : '出金'} ${fmt.cmoney(Math.abs(p.flow), base)}`, tone: 'teal' })),
    };
  }, [d, range, bench, now]);
  if (!d || !chart) return html`<${Empty} title="记录不足两天" desc="有了第二天的价格，就能算出业绩。" />`;
  const mine = chart.mine.at(-1), other = chart.other.at(-1), gap = (mine - other) * 100;
  const periods = periodTable(curve, d.series, { now, benchAt: t => priceAt(bench, t) }).map(r => (r.id === 'day' ? { ...r, ret: h.dayPct, pnl: h.dayChange, excess: h.dayPct - r.bench } : r));
  return html`<div class="stack pf-sections">
    <${Panel} title="净值走势" sub=${view === 'index' ? `组合 ${fmt.spct(mine)}，${benchName} ${fmt.spct(other)}，${gap >= 0 ? '跑赢' : '落后'} ${fmt.num(Math.abs(gap), 2)} 个百分点。已剔除入金和出金的影响。` : `总资产 ${fmt.money(chart.value.at(-1), base, 0)}，累计净投入 ${fmt.money(chart.put.at(-1), base, 0)}。`}
      actions=${html`<${Seg} label="口径" value=${view} onChange=${setView} items=${[{ id: 'index', label: '收益率' }, { id: 'money', label: '金额' }]} /><${Seg} label="区间" value=${range} onChange=${setRange} items=${RANGES} />`}>
      ${view === 'index' ? html`<${LineChart} height=${300} x=${chart.x} xType="date" zero yFmt=${v => fmt.spct(v, 1)} series=${[{ name: '组合', values: chart.mine }, { name: benchName, values: chart.other, color: 'var(--ink-3)', dash: true }]} />`
        : html`<${LineChart} height=${300} x=${chart.x} xType="date" yFmt=${v => fmt.cmoney(v, base)} marks=${chart.marks} series=${[{ name: '总资产', values: chart.value }, { name: '累计净投入', values: chart.put, color: 'var(--ink-3)', dash: true }]} />`}
    <//>
    <div class="grid g2">
      <${Panel} title="区间收益" sub=${`对比 ${benchName}`}><${Table} rows=${periods} columns=${[
        { key: 'label', label: '区间', render: r => r.label }, { key: 'ret', label: '组合', align: 'r', render: r => S(r.ret) }, { key: 'bench', label: '基准', align: 'r', render: r => S(r.bench) },
        { key: 'excess', label: '超额', align: 'r', render: r => S(r.excess) }, { key: 'pnl', label: '盈亏', align: 'r', render: r => html`<span class=${pctDir(r.pnl)}>${fmt.smoney(r.pnl, base, 0)}</span>` },
      ]} /><//>
      <${Panel} title="最深的五次回撤" sub="从高点跌下来，到重新创新高为止算一次"><${Table} rows=${d.worst} rowKey=${r => r.peak} columns=${[
        { key: 'depth', label: '幅度', render: r => html`<b class="tnum">${fmt.pct(r.depth)}</b>` }, { key: 'peak', label: '高点' }, { key: 'trough', label: '低点' },
        { key: 'recovery', label: '收复', render: r => (typeof r.recovery === 'string' ? r.recovery : '未收复') }, { key: 'days', label: '历时', align: 'r', render: r => `${r.days} 天` },
      ]} /><//>
    </div>
    <${Panel} title="月度收益" sub="单位 %，空白表示当时还没有持仓"><${Heatmap} rows=${d.years} cols=${[...Array.from({ length: 12 }, (_, i) => `${i + 1}月`), '全年']} values=${d.heat} scale="updown" showValues fmt=${v => fmt.signed(v * 100, 1)} /><//>
    <div class="grid g2">
      <${Panel} title="回撤" sub="离前期最高净值有多远"><${LineChart} height=${220} x=${d.times} xType="date" zero yFmt=${v => fmt.pct(v, 0)} series=${[{ name: '组合', values: d.dd, area: true }, { name: benchName, values: d.ddb, color: 'var(--ink-3)', dash: true }]} /><//>
      <${Panel} title="滚动波动率" sub="过去 60 天，折成年化"><${LineChart} height=${220} x=${d.times.slice(1)} xType="date" yFmt=${v => fmt.pct(v, 0)} series=${[{ name: '组合', values: d.vol }, { name: benchName, values: d.volb, color: 'var(--ink-3)', dash: true }]} /><//>
    </div>
    <div class="grid g2">
      <${Panel} title="风险指标" sub="从第一笔交易算起，按日收益计算" actions=${html`<label class="pf-rf">无风险利率 <${NumInput} value=${rf} onChange=${v => setRf(Number.isFinite(v) ? v : 0)} pct dp=${2} min=${0} label="无风险利率" /></label>`}>
        <${Table} rows=${RISK} rowKey=${r => r[1]} columns=${[{ key: 'k', label: '指标', render: r => r[0] }, { key: 'a', label: '组合', align: 'r', render: r => r[2](risk.mine[r[1]]) }, { key: 'b', label: benchName, align: 'r', render: r => r[2](risk.other[r[1]]) }]} />
      <//>
      <${Panel} title=${`相对 ${benchName}`} sub="Alpha 是扣除市场涨跌后的年化超额；捕获率是基准涨、跌的日子里组合跟了多少"><${KV} cols=${1} items=${REL.map(([k, key, f]) => [k, f(risk.mine[key])])} /><//>
    </div>
  </div>`;
}
