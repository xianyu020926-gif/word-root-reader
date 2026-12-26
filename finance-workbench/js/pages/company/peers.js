import { html, useMemo } from '../../vendor/preact.js';
import { Button, Change, Panel, Select, Sym, SymbolPicker, Table, useLocal } from '../../ui/kit.js';
import { Scatter } from '../../charts/basic.js';
import { rank } from '../../lib/company.js';
import { market } from '../../core/market.js';
import { go } from '../../core/router.js';
import { fmt } from '../../core/format.js';
import { capCny, medians, show, yi } from './shared.js';

const AXES = [['pe', '市盈率', 'mult'], ['pb', '市净率', 'mult'], ['ps', '市销率', 'mult'], ['evEbitda', 'EV / EBITDA', 'mult'], ['roe', 'ROE', 'pct'], ['grossMargin', '毛利率', 'pct'], ['netMargin', '净利率', 'pct'], ['revGrowth', '收入增速', 'pct'], ['profitGrowth', '利润增速', 'pct'], ['dividendYield', '股息率', 'pct'], ['debtRatio', '资产负债率', 'pct']];
const NO_BANK = new Set(['evEbitda', 'grossMargin', 'debtRatio']);
const LOW = new Set(['pe', 'pb', 'ps', 'evEbitda', 'debtRatio']);
export function Peers({ symbol, f, inst, peers, extra, setExtra }) {
  const [x, setX] = useLocal('co-x', 'roe'), [y, setY] = useLocal('co-y', 'pb');
  const me = { symbol, name: inst.name, sector: inst.sector, ...f, cap: capCny(f), pct: market.quote(symbol).pct, me: true }, rows = [me, ...peers], med = useMemo(() => medians(rows), [peers, symbol]);
  const list = f.financial ? AXES.filter(a => !NO_BANK.has(a[0])) : AXES, ax = k => AXES.find(a => a[0] === k), opts = list.map(a => ({ value: a[0], label: a[1] }));
  const col = ([key, label, k]) => ({ key, label, align: 'r', sort: true, render: r => show(r[key], k) });
  const pts = rows.filter(r => Number.isFinite(r[x]) && Number.isFinite(r[y])).map(r => ({ x: r[x], y: r[y], label: r.name, size: r.cap, color: r.me ? 'var(--c2)' : 'var(--c1)', hint: `市值 ${yi(r.cap)}` }));
  const places = list.map(([k, label, kind]) => ({ label, kind, v: f[k], r: rank(peers.map(p => p[k]), f[k]), low: LOW.has(k) })).filter(p => Number.isFinite(p.r));
  return html`<${Table} rows=${rows} sort=${{ key: 'cap', dir: 'desc' }} columns=${[{ key: 'name', label: '公司', render: r => html`<${Sym} symbol=${r.symbol} to="company" sub=${r.me ? '当前公司' : r.sector} />` }, { key: 'pct', label: '今日', align: 'r', sort: true, render: r => html`<${Change} pct=${r.pct} />` }, { key: 'cap', label: '市值（折人民币）', align: 'r', sort: true, render: r => yi(r.cap) }, ...list.map(col), { key: 'x', label: '', render: r => extra.includes(r.symbol) && html`<${Button} size="sm" kind="ghost" onClick=${() => setExtra(extra.filter(s => s !== r.symbol))}>移除<//>` }]}
      foot=${html`<tr><td>中位数</td><td></td><td></td>${list.map(([k, , kind]) => html`<td class="num" key=${k}>${show(med[k], kind)}</td>`)}<td></td></tr>`} />
    <div class="row"><div class="co-add"><${SymbolPicker} types=${['stock']} value="" exclude=${rows.map(r => r.symbol)} label="加一家对比" placeholder="加一家公司一起比" onChange=${s => s && setExtra([...extra, s])} /></div><${Button} icon="compare" onClick=${() => go('compare', { symbols: rows.slice(0, 6).map(r => r.symbol) })}>比走势<//><${Button} icon="filter" onClick=${() => go('screener')}>去选股器<//></div>
    <div class="grid g2"><${Panel} title="位置图" actions=${html`<${Select} label="横轴" value=${x} onChange=${setX} options=${opts} /><${Select} label="纵轴" value=${y} onChange=${setY} options=${opts} />`}>
      <${Scatter} points=${pts} xLabel=${ax(x)[1]} yLabel=${ax(y)[1]} xFmt=${v => show(v, ax(x)[2])} yFmt=${v => show(v, ax(y)[2])} height=${320} />
      <p class="small muted">橙色是${inst.name}，圆越大市值越高。ROE 越高，市场通常愿意给更高的市净率。</p><//>
      <${Panel} title="在同行里排第几"><ul class="co-rank">${places.map(p => html`<li key=${p.label}><span>${p.label}</span><i style=${`--p:${(p.r * 100).toFixed(0)}%`}></i><b class="num">${show(p.v, p.kind)}</b><small>${p.r >= 0.75 ? `偏${p.low && p.label !== '资产负债率' ? '贵' : '高'}` : p.r <= 0.25 ? `偏${p.low && p.label !== '资产负债率' ? '便宜' : '低'}` : '居中'}</small></li>`)}</ul><//></div>`;
}
