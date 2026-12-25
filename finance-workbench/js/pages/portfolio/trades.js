// 交易记录：筛选、批量处理、逐笔持仓。
import { html, useEffect, useMemo, useState } from '../../vendor/preact.js';
import { fmt, today } from '../../core/format.js';
import { fx } from '../../core/fx.js';
import { go } from '../../core/router.js';
import { store, useCollection } from '../../core/store.js';
import { cashEffect, chargeOf, runningQty } from '../../lib/portfolio-page.js';
import { Button, Empty, Input, Menu, Select, Table, toast } from '../../ui/kit.js';
import { exportCsv } from './import.js';
import { nameOf, Two } from './parts.js';
import { openTrade, TYPES } from './trade-form.js';

const Pick = ({ on, onChange, label }) => html`<label class="check pf-pick"><input type="checkbox" checked=${on} aria-label=${label} onChange=${e => onChange(e.currentTarget.checked)} /></label>`;
const NONE = { symbol: '', type: '', year: '', q: '' };
const drop = list => {
  const undo = store.remove('transactions', list.map(t => t.id));
  toast(`已删除 ${list.length} 笔`, { action: '撤销', onAction: undo });
};

export function Trades({ id, base, portfolios, jump }) {
  const all = useCollection('transactions');
  const [f, setF] = useState({ ...NONE, symbol: jump?.symbol ?? '' }), [picked, setPicked] = useState(() => new Set());
  useEffect(() => { if (jump) setF({ ...NONE, symbol: jump.symbol ?? '' }); }, [jump]);
  useEffect(() => setPicked(new Set()), [id]);
  const set = patch => setF(x => ({ ...x, ...patch }));
  const mine = useMemo(() => all.map((t, i) => ({ t, i })).filter(x => id === 'all' || x.t.portfolioId === id).sort((a, b) => (a.t.date < b.t.date ? 1 : a.t.date > b.t.date ? -1 : b.i - a.i)).map(x => x.t), [all, id]);
  const held = useMemo(() => runningQty(all), [all]);
  const symbols = useMemo(() => [...new Set(mine.map(t => t.symbol).filter(Boolean))].sort((a, b) => nameOf(a).localeCompare(nameOf(b), 'zh')), [mine]);
  const years = useMemo(() => [...new Set(mine.map(t => t.date.slice(0, 4)))], [mine]);
  const rows = useMemo(() => {
    const q = f.q.trim().toLowerCase();
    return mine.filter(t => (!f.symbol || t.symbol === f.symbol) && (!f.type || t.type === f.type) && (!f.year || t.date.startsWith(f.year))
      && (!q || `${t.symbol ?? ''} ${t.symbol ? nameOf(t.symbol) : ''} ${TYPES[t.type]} ${t.note ?? ''} ${t.date}`.toLowerCase().includes(q)));
  }, [mine, f]);
  const chosen = rows.filter(t => picked.has(t.id));
  const pick = (ids, on) => setPicked(s => { const n = new Set(s); for (const x of ids) on ? n.add(x) : n.delete(x); return n; });
  const total = (types, of) => rows.filter(t => types.includes(t.type)).reduce((a, t) => a + fx.convert(of(t), t.currency, base), 0);
  const sums = [['买入', total(['buy'], t => t.qty * t.price)], ['卖出', total(['sell'], t => t.qty * t.price)], ['分红', total(['dividend'], cashEffect)], ['费用与税', total(['buy', 'sell', 'dividend'], chargeOf) + total(['fee'], t => -cashEffect(t))]].filter(x => x[1]);
  const move = portfolioId => {
    const old = chosen;
    store.putMany('transactions', old.map(t => ({ ...t, portfolioId })));
    setPicked(new Set());
    toast(`已移动 ${old.length} 笔`, { action: '撤销', onAction: () => store.putMany('transactions', old) });
  };
  const columns = [
    { key: 'pick', width: 34, label: html`<${Pick} on=${rows.length > 0 && chosen.length === rows.length} onChange=${on => pick(rows.map(t => t.id), on)} label="全选" />`, render: t => html`<${Pick} on=${picked.has(t.id)} onChange=${on => pick([t.id], on)} label=${`选择 ${t.date} ${TYPES[t.type]}`} />` },
    { key: 'date', label: '日期', sort: true, render: t => html`<${Two} a=${t.date} b=${TYPES[t.type]} />` },
    { key: 'symbol', label: '标的', render: t => (t.symbol ? html`<${Two} a=${nameOf(t.symbol)} b=${t.symbol} />` : html`<span class="muted">现金</span>`) },
    { key: 'qty', label: '数量 / 价格', align: 'r', hideSm: true, render: t => (t.type === 'split' ? `1 变 ${fmt.trim(t.ratio)}` : t.type === 'buy' || t.type === 'sell' ? html`<${Two} a=${fmt.trim(t.qty)} b=${fmt.price(t.symbol, t.price)} />` : '') },
    { key: 'amount', label: '现金变动', align: 'r', sort: (t => fx.convert(cashEffect(t), t.currency, base)), render: t => (t.type === 'split' ? '—' : html`<${Two} a=${fmt.smoney(cashEffect(t), t.currency)} b=${chargeOf(t) ? `含费税 ${fmt.num(chargeOf(t), 2)}` : t.currency} />`) },
    { key: 'held', label: '成交后持有', align: 'r', hideSm: true, render: t => (held.has(t.id) ? fmt.trim(held.get(t.id)) : '') },
    ...(id === 'all' && portfolios.length > 1 ? [{ key: 'pf', label: '组合', hideSm: true, render: t => portfolios.find(p => p.id === t.portfolioId)?.name ?? '—' }] : []),
    { key: 'note', label: '备注', hideSm: true, class: 'pf-note', render: t => t.note ?? '' },
    { key: 'menu', label: '', width: 40, render: t => html`<${Menu} label="操作" items=${[
      { label: '修改', icon: 'edit', onClick: () => openTrade(t) }, { label: '复制一笔', icon: 'copy', onClick: () => openTrade({ ...t, id: undefined, date: today() }) },
      t.symbol && { label: '看 K 线', icon: 'chart', onClick: () => go('chart', { symbol: t.symbol }) }, { label: '删除', icon: 'trash', danger: true, onClick: () => drop([t]) },
    ]} />` },
  ];
  if (!mine.length) return html`<${Empty} title="还没有交易记录" desc="录入第一笔，或者从券商导出的文件导入。" action=${html`<${Button} kind="primary" onClick=${() => openTrade({ portfolioId: id === 'all' ? undefined : id })}>记一笔交易<//>`} />`;
  return html`<div class="stack">
    <div class="row pf-filters">
      <${Input} value=${f.q} onInput=${q => set({ q })} placeholder="搜索标的、备注" aria-label="搜索交易" />
      <${Select} value=${f.symbol} onChange=${symbol => set({ symbol })} label="标的" options=${[{ value: '', label: '全部标的' }, ...symbols.map(s => ({ value: s, label: nameOf(s) }))]} />
      <${Select} value=${f.type} onChange=${type => set({ type })} label="类型" options=${[{ value: '', label: '全部类型' }, ...Object.entries(TYPES).map(([value, label]) => ({ value, label }))]} />
      <${Select} value=${f.year} onChange=${year => set({ year })} label="年份" options=${[{ value: '', label: '全部年份' }, ...years.map(y => ({ value: y, label: `${y} 年` }))]} />
      <${Button} icon="download" onClick=${() => exportCsv(rows)}>导出<//>
    </div>
    ${chosen.length ? html`<div class="row pf-bulk"><b>已选 ${chosen.length} 笔</b>
      ${portfolios.length > 1 && html`<${Select} value="" onChange=${v => v && move(v)} label="移到" options=${[{ value: '', label: '移到…' }, ...portfolios.filter(p => p.id !== id).map(p => ({ value: p.id, label: p.name }))]} />`}
      <${Button} size="sm" onClick=${() => exportCsv(chosen)}>导出所选<//><${Button} size="sm" kind="danger" onClick=${() => { drop(chosen); setPicked(new Set()); }}>删除所选<//><button type="button" class="link" onClick=${() => setPicked(new Set())}>取消选择</button></div>`
    : html`<p class="muted small pf-sum">${rows.length} 笔${sums.map(([k, v]) => html`<span key=${k}>${k} <b class="tnum">${fmt.cmoney(v, base)}</b></span>`)}</p>`}
    <${Table} columns=${columns} rows=${rows} rowKey=${t => t.id} onRow=${t => openTrade(t)} empty="没有符合条件的交易" />
  </div>`;
}
