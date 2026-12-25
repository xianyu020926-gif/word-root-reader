// 日志列表与单笔详情。
import { html, useMemo, useState } from '../../vendor/preact.js';
import { KLine } from '../../charts/kline.js';
import { dir, fmt, pctDir } from '../../core/format.js';
import { market } from '../../core/market.js';
import { go } from '../../core/router.js';
import { store } from '../../core/store.js';
import { excursion } from '../../lib/journal.js';
import { Button, Icon, Input, KV, Menu, Seg, Select, Table, openModal, toast } from '../../ui/kit.js';
import { Two } from '../portfolio/parts.js';
import { openEntry } from './form.js';
import { dayOf, nameOf, R, tradeBars, useJournal } from './parts.js';

const remove = j => toast('已删除 1 条日志', { action: '撤销', onAction: store.remove('journal', [j.id]) });
const stars = n => (n ? `${n} 分` : '—');

function Detail({ id, close }) {
  const { closed, open, base, cfg } = useJournal(), t = [...closed, ...open].find(x => x.id === id);
  const bars = useMemo(() => (t ? tradeBars(t, 40, 20) : []), [t?.symbol, t?.openDate, t?.closeDate]);
  if (!t) return html`<p class="muted">这条日志已经删除。</p>`;
  const e = excursion(t, bars), short = t.side === 'short', near = d => bars.find(b => dayOf(b.t) >= d)?.t, P = x => fmt.price(t.symbol, x);
  const both = (p, r) => (Number.isFinite(p) ? `${fmt.pct(p)}${Number.isFinite(r) ? `，${fmt.num(r, 1)}R` : ''}` : '—');
  return html`<div class="stack">
    ${bars.length > 5 && html`<${KLine} bars=${bars} interval="1d" height=${280} count=${bars.length} compact dp=${market.get(t.symbol)?.dp} name=${nameOf(t)}
      marks=${[{ t: near(t.openDate), price: t.entry, kind: short ? 'sell' : 'buy', text: '开仓' }, ...(t.closed ? [{ t: near(t.closeDate), price: t.exit, kind: short ? 'buy' : 'sell', text: '平仓' }] : [])]}
      lines=${[t.stop > 0 && { id: 'stop', price: t.stop, label: '止损', tone: 'down' }, t.target > 0 && { id: 'target', price: t.target, label: '目标', tone: 'up' }].filter(Boolean)} />`}
    <${KV} cols=${2} items=${[
      ['开仓', `${t.openDate}，${P(t.entry)}`], ['平仓', t.closed ? `${t.closeDate}，${P(t.exit)}` : '持有中'], ['数量', fmt.trim(t.qty)], ['持有', `${t.days} 天`],
      ['止损 / 目标', `${t.stop > 0 ? P(t.stop) : '—'} / ${t.target > 0 ? P(t.target) : '—'}`], ['计划盈亏比', Number.isFinite(t.planned) ? `${fmt.num(t.planned, 1)} : 1` : '—'],
      [t.closed ? '盈亏' : '浮动盈亏', html`<b class=${dir(t.value)}>${fmt.smoney(t.value, base, 0)}</b>`], ['结果', html`<b class=${dir(t.r)}>${R(t.r)}</b>`],
      ['期间最大浮亏', both(e.mae, e.maeR)], ['期间最大浮盈', both(e.mfe, e.mfeR)], ['策略 / 情绪', `${t.setup || '未填'} / ${t.emotion || '未填'}`], ['执行评分', stars(t.rating)],
      ...(t.tags?.length ? [['标签', t.tags.join('、')]] : []),
    ]} />
    ${t.checks && cfg.checklist.length > 0 && html`<ul class="jn-kept">${cfg.checklist.map(c => { const ok = t.checks.includes(c); return html`<li key=${c} class=${ok ? '' : 'muted'}><${Icon} name=${ok ? 'check' : 'x'} size=${16} />${c}${ok ? '' : '：没做到'}</li>`; })}</ul>`}
    ${t.plan && html`<div class="jn-text"><h4>计划</h4><p>${t.plan}</p></div>`}${t.note && html`<div class="jn-text"><h4>复盘</h4><p>${t.note}</p></div>`}
    <div class="dlg-f"><${Button} icon="trash" onClick=${() => { close(); remove(t); }}>删除<//><${Button} icon="chart" onClick=${() => { close(); go('chart', { symbol: t.symbol }); }}>看 K 线<//><${Button} kind="primary" icon="edit" onClick=${() => openEntry(store.all('journal').find(x => x.id === id))}>${t.closed ? '修改' : '修改或平仓'}<//></div>
  </div>`;
}
export const openDetail = t => openModal(({ close }) => html`<${Detail} id=${t.id} close=${close} />`, { title: `${nameOf(t)}，${t.side === 'short' ? '做空' : '做多'}`, width: 720 });

export const tradeColumns = base => [
  { key: 'name', label: '标的', sort: nameOf, render: t => html`<${Two} a=${nameOf(t)} b=${t.side === 'short' ? '做空' : '做多'} />` },
  { key: 'closeDate', label: '开仓 / 平仓', sort: t => t.closeDate || '9999', class: 'nowrap', render: t => html`<${Two} a=${t.openDate} b=${t.closed ? `${t.closeDate.slice(0, 4) === t.openDate.slice(0, 4) ? t.closeDate.slice(5) : t.closeDate} 平，${t.days} 天` : `持有中，${t.days} 天`} />` },
  { key: 'setup', label: '策略 / 情绪', hideSm: true, sort: t => t.setup, render: t => html`<${Two} a=${t.setup || '未填'} b=${t.emotion || '未填'} />` },
  { key: 'px', label: '开仓价 / 平仓价', align: 'r', hideSm: true, render: t => html`<${Two} a=${fmt.price(t.symbol, t.entry)} b=${t.closed ? fmt.price(t.symbol, t.exit) : '—'} />` },
  { key: 'value', label: '盈亏', align: 'r', sort: true, render: t => html`<${Two} a=${html`<b class=${dir(t.value)}>${fmt.smoney(t.value, base, 0)}</b>`} b=${fmt.spct(t.ret)} tone=${pctDir(t.ret)} />` },
  { key: 'r', label: '结果', align: 'r', sort: true, render: t => html`<span class=${dir(t.r)}>${R(t.r)}</span>` },
  { key: 'rating', label: '评分', align: 'r', hideSm: true, sort: true, render: t => stars(t.rating) },
];

const NONE = { state: 'all', setup: '', emotion: '', q: '' };
export function List({ closed, open, base }) {
  const [f, setF] = useState(NONE), set = patch => setF(x => ({ ...x, ...patch })), all = useMemo(() => [...open, ...closed], [open, closed]);
  const options = k => [...new Set(all.map(t => t[k]).filter(Boolean))].map(v => ({ value: v, label: v }));
  const rows = useMemo(() => {
    const q = f.q.trim().toLowerCase();
    return all.filter(t => ({ all: true, open: !t.closed, win: t.closed && t.value > 0, loss: t.closed && t.value < 0 })[f.state] && (!f.setup || t.setup === f.setup) && (!f.emotion || t.emotion === f.emotion)
      && (!q || `${t.symbol} ${nameOf(t)} ${t.plan ?? ''} ${t.note ?? ''} ${(t.tags ?? []).join(' ')}`.toLowerCase().includes(q)));
  }, [all, f]);
  const columns = useMemo(() => [...tradeColumns(base), { key: 'menu', label: '', width: 40, hideSm: true, render: t => html`<${Menu} label=${`${nameOf(t)}：操作`} items=${[
    { label: t.closed ? '修改' : '修改或平仓', icon: 'edit', onClick: () => openEntry(store.all('journal').find(x => x.id === t.id)) }, { label: '看 K 线', icon: 'chart', onClick: () => go('chart', { symbol: t.symbol }) }, { label: '删除', icon: 'trash', danger: true, onClick: () => remove(t) },
  ]} />` }], [base]);
  return html`<div class="stack">
    <div class="row pf-filters jn-filters"><${Seg} label="状态" value=${f.state} onChange=${state => set({ state })} items=${[{ id: 'all', label: '全部' }, { id: 'open', label: '持有中' }, { id: 'win', label: '盈利' }, { id: 'loss', label: '亏损' }]} />
      <${Select} value=${f.setup} onChange=${setup => set({ setup })} label="策略" options=${[{ value: '', label: '全部策略' }, ...options('setup')]} /><${Select} value=${f.emotion} onChange=${emotion => set({ emotion })} label="情绪" options=${[{ value: '', label: '全部情绪' }, ...options('emotion')]} />
      <${Input} value=${f.q} onInput=${q => set({ q })} placeholder="搜索标的、计划、复盘" aria-label="搜索日志" /></div>
    <${Table} rows=${rows} rowKey=${t => t.id} onRow=${openDetail} columns=${columns} empty="没有符合条件的日志" />
  </div>`;
}
