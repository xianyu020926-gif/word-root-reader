import { html, useState } from '../../vendor/preact.js';
import { Button, Note, NumInput, Panel, Sym, Table } from '../../ui/kit.js';
import { relative } from '../../lib/valuation-page.js';
import { go } from '../../core/router.js';
import { fmt } from '../../core/format.js';
import { gapText } from './dcf.js';

export function Bars({ rows, price, min, max }) {
  const pad = (max - min) * 0.04 || 1, lo = Math.max(0, min - pad), hi = max + pad, at = v => `${(((v - lo) / (hi - lo)) * 100).toFixed(2)}%`, px = v => fmt.num(v, v >= 1000 ? 0 : 1);
  return html`<div class="va-bars" style=${`--now:${at(price)}`}><div class="va-now" aria-hidden="true"><span>现价 ${px(price)}</span></div>
    ${rows.map(r => html`<div key=${r.id ?? r.key} class=${`va-row${r.on === false ? ' off' : ''}`}><div class="va-lab">${r.head ?? r.label}<small>${r.note}</small></div><div class="va-track" role="img" aria-label=${`${r.label}：${px(r.lo)} 到 ${px(r.hi)}，中间 ${px(r.mid)}，现价 ${px(price)}`}><i style=${`left:${at(r.lo)};width:calc(${at(r.hi)} - ${at(r.lo)})`}></i><b style=${`left:${at(r.mid)}`}></b></div><div class="va-num num">${px(r.lo)} – ${px(r.hi)}<small>中间 ${px(r.mid)}</small></div></div>`)}</div>`;
}

export function RelativeTab({ f, a, set, peers }) {
  const [edit, setEdit] = useState(!peers.length), list = relative(f, peers, a.mult), rows = list.filter(m => Number.isFinite(m.midValue)).map(m => ({ id: m.key, label: m.label, note: `${fmt.num(Math.min(m.low, m.median, m.high), 1)} – ${fmt.num(Math.max(m.low, m.median, m.high), 1)} 倍`, lo: m.lowValue, mid: m.midValue, hi: m.highValue }));
  const change = (m, i, v) => { if (!(v > 0)) return; const cur = [m.low, m.median, m.high].map(x => (Number.isFinite(x) ? x : v)); cur[i] = v; set({ mult: { ...a.mult, [m.key]: cur } }); };
  const field = (m, i, name) => html`<${NumInput} label=${`${m.label}${name}`} value=${[m.low, m.median, m.high][i]} dp=${1} min=${0.01} onChange=${v => change(m, i, v)} />`;
  return html`<${Panel} title="按同行的价格，它值多少" sub=${peers.length ? `每股，${f.currency}` : '填上你认为合理的倍数，马上换算成每股价值'}>${rows.length ? html`<${Bars} rows=${rows} price=${f.price} min=${Math.min(f.price, ...rows.map(r => r.lo))} max=${Math.max(f.price, ...rows.map(r => r.hi))} />` : html`<p class="muted">还没有可用的倍数。</p>`}<//>
    <${Panel} title="倍数" actions=${html`${Object.keys(a.mult).length > 0 && html`<${Button} size="sm" icon="undo" onClick=${() => set({ mult: {} })}>用回同行倍数<//>`}<${Button} size="sm" icon="edit" onClick=${() => setEdit(!edit)}>${edit ? '改完了' : '自己填倍数'}<//>`}>
      <${Table} rows=${list} rowKey=${m => m.key} columns=${[{ key: 'label', label: '方法', render: m => html`<span class="nowrap">${m.label}</span>` }, { key: 'own', label: '现在', align: 'r', render: m => (Number.isFinite(m.own) ? fmt.num(m.own, 1) : '—') }, ...[['low', '低', 0], ['median', '中', 1], ['high', '高', 2]].map(([k, name, i]) => ({ key: k, label: peers.length && !edit ? ['25% 分位', '中位数', '75% 分位'][i] : name, align: 'r', render: m => (edit ? field(m, i, name) : Number.isFinite(m[k]) ? fmt.num(m[k], 1) : '—') })), { key: 'midValue', label: '每股价值（中）', align: 'r', render: m => (Number.isFinite(m.midValue) ? fmt.num(m.midValue, 2) : '不适用') }, { key: 'gap', label: '和现价比', align: 'r', render: m => gapText(m.midValue, f.price) }]} />
      <p class="small muted">EV 类倍数先算企业价值，再减去净负债换成每股。亏损或负现金流时对应方法不适用。</p><//>
    ${peers.length > 0 ? html`<${Panel} title="参照公司" actions=${html`<${Button} size="sm" onClick=${() => go('company', { symbol: f.symbol, tab: 'peers' })}>调整同行<//>`}><${Table} rows=${peers} columns=${[{ key: 'name', label: '公司', render: p => html`<${Sym} symbol=${p.symbol} to="company" />` }, ...[['pe', '市盈率'], ['pb', '市净率'], ['ps', '市销率'], ['evEbitda', 'EV / EBITDA']].map(([key, label]) => ({ key, label, align: 'r', sort: true, render: p => (Number.isFinite(p[key]) ? fmt.num(p[key], 1) : '—') })), { key: 'revGrowth', label: '收入增速', align: 'r', sort: true, render: p => fmt.pct(p.revGrowth, 1) }, { key: 'roe', label: 'ROE', align: 'r', sort: true, render: p => fmt.pct(p.roe, 1) }]} /><//>` : html`<${Note}>自己填的公司没有内置同行，请按你了解的行业水平填低、中、高三档倍数。<//>`}`;
}
