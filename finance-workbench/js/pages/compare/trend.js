import { html, useMemo } from '../../vendor/preact.js';
import { Change, Panel, Seg, Switch, Sym, Table, useLocal } from '../../ui/kit.js';
import { LineChart } from '../../charts/basic.js';
import { AskAI } from '../../ui/ai.js';
import { perf } from '../../lib/perf.js';
import { fmt } from '../../core/format.js';
import { day } from './data.js';

const MODES = [{ id: 'base', label: '起点为 100' }, { id: 'rel', label: '相对强弱' }, { id: 'dd', label: '回撤' }];
const fall = v => { let top = -Infinity; return v.map(x => x / (top = Math.max(top, x)) - 1); };

export function Trend({ data }) {
  const { items, t, c } = data, first = items[0];
  const [saved, setMode] = useLocal('compare.mode', 'base');
  const [log, setLog] = useLocal('compare.log', false);
  const mode = items.length < 2 && saved === 'rel' ? 'base' : saved;
  const series = useMemo(() => items.map((s, i) => ({
    name: s.name, color: s.color,
    values: mode === 'dd' ? fall(c[i]) : mode === 'rel' ? c[i].map((x, k) => ((x / c[i][0]) / (c[0][k] / c[0][0])) * 100) : c[i].map(x => (x / c[i][0]) * 100),
  })).slice(mode === 'rel' ? 1 : 0), [data, mode]);
  const rows = useMemo(() => items.map((s, i) => {
    const p = perf(c[i], t, i ? { bench: c[0] } : {});
    return { ...s, ...p, cagr: p.years >= 0.24 ? p.cagr : NaN, corr: i ? p.corr : 1, beta: i ? p.beta : 1 };
  }), [data]);
  const move = (key, label) => ({ key, label, align: 'r', sort: true, render: r => html`<${Change} plain pct=${r[key]} />` });
  const num = (key, label, show) => ({ key, label, align: 'r', sort: true, render: r => show(r[key]) });
  const brief = () => ({ 区间: `${day(t[0])} 到 ${day(t[t.length - 1])}`, 基准: first.name, 标的: rows.map(r => ({ 名称: r.name, 数据: r.inst.source === 'history' ? '真实历史' : '模拟', 区间收益: r.total, 年化收益: r.cagr, 年化波动: r.vol, 夏普: r.sharpe, 最大回撤: r.maxDD, 与基准相关性: r.corr, 对基准Beta: r.beta })) });
  return html`
    <${Panel} title="走势" sub=${mode === 'rel' ? `和${first.name}相比，线往上走就是跑赢` : mode === 'dd' ? '距离此前最高点的跌幅' : '区间第一天都算作 100'} actions=${html`
        ${mode !== 'dd' && html`<${Switch} label="对数坐标" checked=${log} onChange=${setLog} />`}
        <${Seg} label="看什么" value=${mode} onChange=${setMode} items=${items.length > 1 ? MODES : MODES.filter(m => m.id !== 'rel')} />
        <${AskAI} title="AI 解读对比" prompt="比较这些标的在区间里的收益、风险和相关性，指出差别最大的几点，不要给买卖建议。" data=${brief} />`}>
      <${LineChart} height=${400} x=${t} xType="date" series=${series} log=${log && mode !== 'dd'} yFmt=${mode === 'dd' ? v => fmt.pct(v, 1) : v => fmt.num(v, 1)} refs=${mode !== 'base' ? [] : [{ y: 100, label: '起点' }]} />
    <//>
    <${Panel} title="统计" sub=${items.length > 1 ? `相关性和 Beta 以${first.name}为基准` : ''}>
      <${Table} rows=${rows} rowKey=${r => r.symbol} columns=${[
        { key: 'name', label: '名称', render: r => html`<span class="cp-name"><i style=${`background:${r.color}`}></i><${Sym} symbol=${r.symbol} /></span>` },
        move('total', '区间收益'), move('cagr', '年化收益'), num('vol', '年化波动', v => fmt.pct(v, 1)), num('sharpe', '夏普', v => fmt.num(v, 2)), num('maxDD', '最大回撤', v => fmt.pct(v, 1)),
        move('best', '最好一日'), move('worst', '最差一日'), ...(items.length > 1 ? [num('corr', '相关性', v => fmt.num(v, 2)), num('beta', 'Beta', v => fmt.num(v, 2))] : []),
      ]} />
      <p class="small muted">夏普按无风险利率 0 计算；区间不到三个月不算年化收益。</p>
    <//>`;
}
