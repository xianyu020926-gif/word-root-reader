// 国债收益率曲线与利差。收益率单位 %，变动和利差单位 bp（0.01 个百分点）。
import { html, useMemo } from '../../vendor/preact.js';
import { Change, Menu, Panel, Seg, Sym, Table, useLocal } from '../../ui/kit.js';
import { LineChart, Sparkline } from '../../charts/basic.js';
import { rankIn } from '../../lib/markets.js';
import { market, useTick } from '../../core/market.js';
import { fmt } from '../../core/format.js';
import { symbolMenu } from './shared.js';

const CURVES = [{ name: '中国', color: 'var(--c1)', points: { 2: 'CN2Y', 10: 'CN10Y', 30: 'CN30Y' } }, { name: '美国', color: 'var(--c2)', points: { 2: 'US2Y', 10: 'US10Y' } }];
const TENORS = [2, 10, 30];
const AGO = [{ id: 30, label: '1 月前' }, { id: 91, label: '3 月前' }, { id: 365, label: '1 年前' }];
const SPREADS = [
  { id: 'cn', name: '中国 10 年 − 2 年', a: 'CN10Y', b: 'CN2Y' }, { id: 'cnl', name: '中国 30 年 − 10 年', a: 'CN30Y', b: 'CN10Y' }, { id: 'us', name: '美国 10 年 − 2 年', a: 'US10Y', b: 'US2Y' },
  { id: 'cnus', name: '中国 − 美国（10 年）', a: 'CN10Y', b: 'US10Y' }, { id: 'jpus', name: '日本 − 美国（10 年）', a: 'JP10Y', b: 'US10Y' },
];
const SPANS = [{ id: 91, label: '3 月' }, { id: 365, label: '1 年' }, { id: 1095, label: '3 年' }, { id: 9999, label: '全部' }];
const Bp = ({ v }) => html`<${Change} plain value=${v} dp=${1} />`;

export function Rates() {
  const tick = useTick(5000);
  const [ago, setAgo] = useLocal('markets.ago', 365);
  const [pick, setPick] = useLocal('markets.spread', 'cn');
  const [span, setSpan] = useLocal('markets.spreadSpan', 1095);
  const data = useMemo(() => new Map(market.list({ type: 'rate', source: 'sim' }).map(i => [i.symbol, { inst: i, ...market.closes(i.symbol) }])), [tick]);
  const at = (s, k = 0) => { const c = data.get(s)?.c; return c ? c[c.length - 1 - k] : NaN; };
  const label = AGO.find(a => a.id === ago).label;
  const series = CURVES.flatMap(k => [
    { name: `${k.name} 现在`, color: k.color, values: TENORS.map(n => at(k.points[n])) },
    { name: `${k.name} ${label}`, color: k.color, dash: true, width: 1.5, values: TENORS.map(n => at(k.points[n], ago)) },
  ]);
  const marks = CURVES.flatMap(k => TENORS.filter(n => k.points[n]).map(n => ({ x: n, y: at(k.points[n]), label: `${fmt.num(at(k.points[n]), 2)}%` })));
  const spreads = SPREADS.map(s => {
    const a = data.get(s.a), b = data.get(s.b), v = a.c.map((x, i) => (x - b.c[i]) * 100), year = v.slice(-365), now = v[v.length - 1];
    return { ...s, t: a.t, v, now, d20: now - v[v.length - 21], lo: Math.min(...year), hi: Math.max(...year), rank: rankIn(year, now) };
  });
  const cur = spreads.find(s => s.id === pick) ?? spreads[0];
  const yields = [...data.values()].map(({ inst, t, c }) => {
    const y = c.slice(-365), now = c[c.length - 1], year = new Date(t[t.length - 1]).getUTCFullYear(), start = t.findLastIndex(x => new Date(x).getUTCFullYear() < year);
    return { symbol: inst.symbol, name: inst.name, now, day: (now - c[c.length - 2]) * 100, d20: (now - c[c.length - 21]) * 100, ytd: (now - c[start]) * 100, lo: Math.min(...y), hi: Math.max(...y), spark: c.slice(-90) };
  });
  return html`
    <div class="grid g2">
      <${Panel} title="国债收益率曲线" sub="横轴是剩余年限" actions=${html`<${Seg} label="对照日期" value=${ago} onChange=${setAgo} items=${AGO} />`}>
        <${LineChart} height=${320} x=${TENORS} xType="num" xFmt=${v => `${v} 年`} yFmt=${v => `${fmt.num(v, 2)}%`} series=${series} marks=${marks} />
      <//>
      <${Panel} title=${`利差：${cur.name}`} sub=${`现在 ${fmt.signed(cur.now, 1)} bp`} actions=${html`<${Seg} label="区间" value=${span} onChange=${setSpan} items=${SPANS} />`}>
        <${LineChart} height=${320} x=${cur.t.slice(-span)} xType="date" yFmt=${v => `${fmt.num(v, 0)} bp`} series=${[{ name: cur.name, values: cur.v.slice(-span) }]} refs=${[{ y: 0, label: '0' }]} />
      <//>
    </div>
    <${Panel} title="利差" sub="单位 bp，点一行看走势">
      <${Table} rows=${spreads} rowKey=${r => r.id} onRow=${r => setPick(r.id)} columns=${[
        { key: 'name', label: '名称', render: r => html`<button type="button" class=${`mk-pick${r.id === cur.id ? ' on' : ''}`} aria-pressed=${r.id === cur.id} onClick=${() => setPick(r.id)}>${r.name}</button>` },
        { key: 'now', label: '现在', align: 'r', sort: true, render: r => fmt.signed(r.now, 1) }, { key: 'd20', label: '20 日变动', align: 'r', sort: true, render: r => html`<${Bp} v=${r.d20} />` },
        { key: 'lo', label: '一年最低', align: 'r', hideSm: true, render: r => fmt.signed(r.lo, 1) }, { key: 'hi', label: '一年最高', align: 'r', hideSm: true, render: r => fmt.signed(r.hi, 1) },
        { key: 'rank', label: '一年分位', align: 'r', sort: true, render: r => fmt.pct(r.rank, 0) },
      ]} />
    <//>
    <${Panel} title="收益率" sub="变动单位 bp">
      <${Table} rows=${yields} rowKey=${r => r.symbol} columns=${[
        { key: 'name', label: '名称', render: r => html`<${Sym} symbol=${r.symbol} />` }, { key: 'now', label: '收益率', align: 'r', sort: true, render: r => `${fmt.num(r.now, 3)}%` },
        { key: 'day', label: '今日', align: 'r', sort: true, render: r => html`<${Bp} v=${r.day} />` }, { key: 'd20', label: '20 日', align: 'r', sort: true, render: r => html`<${Bp} v=${r.d20} />` }, { key: 'ytd', label: '今年', align: 'r', sort: true, render: r => html`<${Bp} v=${r.ytd} />` },
        { key: 'spark', label: '近 90 日', render: r => html`<${Sparkline} values=${r.spark} />` },
        { key: 'range', label: '一年区间', align: 'r', hideSm: true, render: r => `${fmt.num(r.lo, 2)}% – ${fmt.num(r.hi, 2)}%` },
        { key: 'm', label: '', align: 'r', render: r => html`<${Menu} label=${`${r.name} 的操作`} items=${symbolMenu(r.symbol)} />` },
      ]} />
    <//>`;
}
