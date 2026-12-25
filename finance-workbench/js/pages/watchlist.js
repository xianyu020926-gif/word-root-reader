// 自选：多个清单，表格或小图两种看法。
import { html, memo, useMemo, useState } from '../vendor/preact.js';
import {
  Button, Change, Check, DemoNote, Empty, Field, Menu, Page, Seg, Sym, SymbolPicker, Table, Tabs, Textarea, openModal, promptBox, toast, useLocal,
} from '../ui/kit.js';
import { Sparkline } from '../charts/basic.js';
import { matchSymbols, rowMetrics } from '../lib/watchlist.js';
import { stringify } from '../lib/csv.js';
import { store, useCollection } from '../core/store.js';
import { TYPE_NAME, market, useQuote, useTick } from '../core/market.js';
import { platform } from '../core/platform.js';
import { fx } from '../core/fx.js';
import { go } from '../core/router.js';
import { fmt, today } from '../core/format.js';

const COLUMNS = [
  { key: 'spark', label: '近 30 日' }, { key: 'r5', label: '5 日' }, { key: 'r20', label: '20 日' }, { key: 'ytd', label: '今年' },
  { key: 'pos52', label: '52 周位置' }, { key: 'volRatio', label: '量比' }, { key: 'pe', label: '市盈率' }, { key: 'cap', label: '市值' }, { key: 'note', label: '备注' },
];
const PERIODS = [{ id: 'day', label: '日内' }, { id: '30', label: '1 月' }, { id: '90', label: '3 月' }, { id: '365', label: '1 年' }];

export default function Watchlist() {
  const lists = [...useCollection('watchlists')].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  useCollection('instruments');
  const [active, setActive] = useLocal('watch.list', null);
  const [view, setView] = useLocal('watch.view', 'table');
  const [group, setGroup] = useLocal('watch.group', false);
  const [cols, setCols] = useLocal('watch.cols', ['spark', 'r5', 'r20', 'ytd', 'pos52', 'pe']);
  const [period, setPeriod] = useLocal('watch.period', '90');
  const list = lists.find(l => l.id === active) ?? lists[0];

  const create = async () => {
    const name = await promptBox({ title: '新建清单', label: '清单名称', placeholder: '如：半导体', ok: '新建' });
    if (name) setActive(store.put('watchlists', { name, symbols: [], order: lists.length }).id);
  };
  if (!list) {
    return html`<${Page} title="自选"><${Empty} icon="star" title="还没有自选清单" desc="把常看的标的放在一起，价格、走势和区间位置一眼看完。" action=${html`<${Button} kind="primary" onClick=${create}>新建清单<//>`} /><//>`;
  }

  const save = patch => store.patch('watchlists', list.id, patch);
  const add = symbols => {
    const fresh = symbols.filter(s => !list.symbols.includes(s));
    if (!fresh.length) { toast('已经在清单里了'); return; }
    save({ symbols: [...list.symbols, ...fresh] });
  };
  const remove = symbol => {
    const before = list.symbols;
    save({ symbols: before.filter(s => s !== symbol) });
    toast(`已移除 ${market.get(symbol)?.name ?? symbol}`, { action: '撤销', onAction: () => save({ symbols: before }) });
  };
  const move = (symbol, to) => {
    const rest = list.symbols.filter(s => s !== symbol);
    const at = to === 'top' ? 0 : Math.max(0, Math.min(rest.length, list.symbols.indexOf(symbol) + to));
    save({ symbols: [...rest.slice(0, at), symbol, ...rest.slice(at)] });
  };
  const shift = d => {
    const i = lists.indexOf(list), j = i + d;
    if (j < 0 || j >= lists.length) return;
    const next = [...lists];
    next.splice(j, 0, ...next.splice(i, 1));
    next.forEach((l, order) => l.order !== order && store.patch('watchlists', l.id, { order }));
  };
  const rowMenu = symbol => [
    { label: 'K 线图表', icon: 'candles', onClick: () => go('chart', { symbol }) },
    market.get(symbol)?.type === 'stock' && { label: '公司研究', icon: 'building', onClick: () => go('company', { symbol }) },
    { label: '建预警', icon: 'bell', onClick: () => go('alerts', { action: 'new', symbol }) },
    { label: '模拟买卖', icon: 'swap', onClick: () => go('paper', { symbol }) },
    { label: '记笔记', icon: 'note', onClick: () => go('notes', { action: 'new', symbol }) },
    { label: list.notes?.[symbol] ? '改备注' : '加备注', icon: 'edit', onClick: async () => {
      const text = await promptBox({ title: `${market.get(symbol)?.name ?? symbol} 的备注`, label: '备注', value: list.notes?.[symbol] ?? '' });
      if (text != null) { save({ notes: { ...list.notes, [symbol]: text } }); if (!cols.includes('note')) setCols([...cols, 'note']); }
    } },
    { label: '置顶', icon: 'pin', onClick: () => move(symbol, 'top') },
    { label: '上移', icon: 'up', onClick: () => move(symbol, -1) },
    { label: '下移', icon: 'down', onClick: () => move(symbol, 1) },
    { label: '移出清单', icon: 'x', danger: true, onClick: () => remove(symbol) },
  ];
  const listMenu = [
    { label: '批量添加', icon: 'plus', onClick: () => bulkAdd(add) },
    { label: '重命名', icon: 'edit', onClick: async () => { const name = await promptBox({ title: '重命名清单', label: '清单名称', value: list.name }); if (name) save({ name }); } },
    { label: '左移', icon: 'left', onClick: () => shift(-1), disabled: lists.indexOf(list) === 0 },
    { label: '右移', icon: 'right', onClick: () => shift(1), disabled: lists.indexOf(list) === lists.length - 1 },
    { label: '复制代码', icon: 'copy', onClick: async () => (await platform.copy(list.symbols.join('\n'))) && toast('已复制代码') },
    { label: '导出 CSV', icon: 'download', onClick: () => exportCsv(list) },
    { label: '删除清单', icon: 'trash', danger: true, onClick: () => { const undo = store.remove('watchlists', list.id); toast(`已删除清单「${list.name}」`, { action: '撤销', onAction: undo }); } },
  ];

  return html`<${Page} title="自选" class="wl" actions=${html`<${Button} icon="plus" onClick=${create}>新建清单<//>`}>
    <${DemoNote} names=${['watchlists']} />
    <div class="wl-tabs"><${Tabs} value=${list.id} onChange=${setActive} items=${lists.map(l => ({ id: l.id, label: l.name, count: l.symbols.length }))} /><${Menu} label="清单操作" items=${listMenu} /></div>
    <div class="wl-bar">
      <div class="wl-add"><${SymbolPicker} label="添加标的" placeholder="添加标的：代码或名称" value=${null} exclude=${list.symbols} onChange=${s => add([s])} /></div>
      <${Seg} label="显示方式" value=${view} onChange=${setView} items=${[{ id: 'table', label: '表格' }, { id: 'tiles', label: '小图' }]} />
      ${view === 'table' ? html`<${Button} size="sm" icon="table" onClick=${() => pickColumns(cols, setCols)}>选列<//>` : html`<${Seg} label="区间" value=${period} onChange=${setPeriod} items=${PERIODS} />`}
      <${Check} checked=${group} onChange=${setGroup} label="按类别分组" />
    </div>
    ${!list.symbols.length ? html`<${Empty} icon="star" title="清单是空的" desc="在上面输入代码或名称添加，也可以一次粘贴多个。" action=${html`<${Button} onClick=${() => bulkAdd(add)}>批量添加<//>`} />`
      : view === 'table' ? html`<${Rows} list=${list} cols=${cols} group=${group} rowMenu=${rowMenu} />` : html`<${Tiles} list=${list} period=${period} group=${group} rowMenu=${rowMenu} />`}
  <//>`;
}

// 股票先按市场分，只剩一个市场时再按行业分
const MARKET = { CNY: 'A 股', HKD: '港股', USD: '美股', JPY: '日股' };
function kindOf(symbols) {
  const stocks = symbols.map(s => market.get(s)).filter(i => i?.type === 'stock');
  const single = new Set(stocks.map(i => i.currency)).size === 1 && stocks.length > 8;
  return i => (i?.type !== 'stock' ? TYPE_NAME[i?.type] ?? '其他' : single ? i.sector || '股票' : MARKET[i.currency] ?? '其他股票');
}
function grouped(symbols, on) {
  if (!on) return [['', symbols]];
  const out = new Map(), kind = kindOf(symbols);
  for (const s of symbols) {
    const k = kind(market.get(s));
    out.set(k, [...(out.get(k) ?? []), s]);
  }
  return [...out];
}

/* ---------- 表格 ---------- */
const Price = memo(({ symbol }) => { const q = useQuote(symbol); return fmt.price(symbol, q.price); });
const Pct = memo(({ symbol }) => { const q = useQuote(symbol); return html`<${Change} pct=${q.pct} />`; });

function Rows({ list, cols, group, rowMenu }) {
  const slow = useTick(60000);
  const quick = useTick(5000);
  const stats = useMemo(() => new Map(list.symbols.map(s => {
    const f = market.get(s)?.type === 'stock' ? market.fundamentals(s) : null;
    return [s, { ...rowMetrics(market.bars(s, '1d', { count: 380 }), market.elapsed(s)), pe: f?.pe ?? NaN, cap: f ? fx.convert(f.marketCap, market.get(s).currency, 'CNY') : NaN }];
  })), [list.symbols, slow]);
  const rows = useMemo(() => list.symbols.map(s => ({ symbol: s, ...stats.get(s), price: market.quote(s).price, pct: market.quote(s).pct, note: list.notes?.[s] ?? '' })), [stats, quick, list]);
  const pct = key => ({ align: 'r', sort: true, render: r => html`<${Change} plain pct=${r[key]} />` });
  const defs = {
    spark: { render: r => html`<${Sparkline} values=${r.spark} />` },
    r5: pct('r5'), r20: pct('r20'), ytd: pct('ytd'),
    pos52: { sort: true, render: r => html`<${Range} row=${r} />` },
    volRatio: { align: 'r', sort: true, render: r => fmt.num(r.volRatio, 2) },
    pe: { align: 'r', sort: true, render: r => fmt.num(r.pe, 1) },
    cap: { align: 'r', sort: true, render: r => fmt.cmoney(r.cap, 'CNY', 0) },
    note: { render: r => html`<span class="wl-note">${r.note}</span>` },
  };
  const columns = [
    { key: 'name', label: '名称', sort: r => market.get(r.symbol)?.name ?? r.symbol, render: r => html`<${Sym} symbol=${r.symbol} />` },
    { key: 'price', label: '现价', align: 'r', sort: true, render: r => html`<${Price} symbol=${r.symbol} />` },
    { key: 'pct', label: '涨跌幅', align: 'r', sort: true, render: r => html`<${Pct} symbol=${r.symbol} />` },
    ...COLUMNS.filter(c => cols.includes(c.key)).map(c => ({ ...c, ...defs[c.key] })),
    { key: 'm', label: '', align: 'r', render: r => html`<${Menu} label=${`${market.get(r.symbol)?.name ?? r.symbol} 的操作`} items=${rowMenu(r.symbol)} />` },
  ];
  return grouped(list.symbols, group).map(([name, symbols]) => html`<section key=${name} class="wl-group">
    ${name && html`<h3>${name}</h3>`}
    <${Table} rows=${rows.filter(r => symbols.includes(r.symbol))} rowKey=${r => r.symbol} columns=${columns} />
  </section>`);
}
function Range({ row }) {
  if (!Number.isFinite(row.pos52)) return '—';
  return html`<span class="wl-range" title=${`52 周 ${fmt.price(row.symbol, row.low52)} – ${fmt.price(row.symbol, row.high52)}`}><i><b style=${`left:${row.pos52 * 100}%`}></b></i><span>${fmt.pct(row.pos52, 0)}</span></span>`;
}

/* ---------- 小图 ---------- */
function Tiles({ list, period, group, rowMenu }) {
  return grouped(list.symbols, group).map(([name, symbols]) => html`<section key=${name} class="wl-group">
    ${name && html`<h3>${name}</h3>`}
    <div class="wl-tiles">${symbols.map(s => html`<${Tile} key=${s} symbol=${s} period=${period} menu=${rowMenu(s)} />`)}</div>
  </section>`);
}
function Tile({ symbol, period, menu }) {
  const tick = useTick(period === 'day' ? 15000 : 60000);
  const q = useQuote(symbol);
  const inst = market.get(symbol);
  const values = useMemo(() => {
    const from = Math.floor((Date.now() + 288e5) / 864e5) * 864e5 - 288e5; // 北京时间今天 0 点
    const intraday = period === 'day' ? market.bars(symbol, '5m', { count: 288 }).filter(b => b.t >= from) : [];
    return intraday.length > 1 ? [intraday[0].o, ...intraday.map(b => b.c)] : market.bars(symbol, '1d', { count: period === 'day' ? 30 : +period }).map(b => b.c);
  }, [symbol, period, tick]);
  const move = values.length > 1 ? values[values.length - 1] / values[0] - 1 : NaN;
  return html`<div class="wl-tile">
    <div class="spread"><${Sym} symbol=${symbol} /><${Menu} label=${`${inst?.name ?? symbol} 的操作`} items=${menu} /></div>
    <button type="button" class="wl-plot" aria-label=${`打开 ${inst?.name ?? symbol} 的 K 线`} onClick=${() => go('chart', { symbol })}><${Sparkline} values=${values} width="100%" height=${64} fill /></button>
    <div class="spread"><strong class="tnum">${fmt.price(symbol, q.price)}</strong><${Change} pct=${q.pct} /></div>
    <p class="small muted">${PERIODS.find(p => p.id === period).label} ${fmt.spct(move)}</p>
  </div>`;
}

/* ---------- 弹窗 ---------- */
function pickColumns(cols, setCols) {
  function Pick({ close }) {
    const [v, set] = useState(cols);
    return html`<div class="stack">
      <div class="wl-pick">${COLUMNS.map(c => html`<${Check} key=${c.key} label=${c.label} checked=${v.includes(c.key)} onChange=${on => set(on ? [...v, c.key] : v.filter(k => k !== c.key))} />`)}</div>
      <div class="dlg-f"><${Button} onClick=${() => close()}>取消<//><${Button} kind="primary" onClick=${() => { setCols(v); close(); }}>应用<//></div>
    </div>`;
  }
  openModal(Pick, { title: '显示哪些列', width: 380 });
}
function bulkAdd(add) {
  function Bulk({ close }) {
    const [text, set] = useState('');
    const all = market.list();
    const { found, missing } = matchSymbols(text, all);
    return html`<div class="stack">
      <${Field} label="代码或名称，每行一个，或用逗号分开"><${Textarea} rows=${6} value=${text} onInput=${set} placeholder=${'XLBD\n海峤银行\nBTC'} autofocus /><//>
      <p class="small muted">认出 ${found.length} 个${missing.length ? `，没认出：${missing.slice(0, 6).join('、')}` : ''}</p>
      <div class="dlg-f"><${Button} onClick=${() => close()}>取消<//><${Button} kind="primary" disabled=${!found.length} onClick=${() => { add(found); close(); }}>添加 ${found.length} 个<//></div>
    </div>`;
  }
  openModal(Bulk, { title: '批量添加', width: 460 });
}
function exportCsv(list) {
  const rows = list.symbols.map(s => {
    const i = market.get(s), q = market.quote(s), m = rowMetrics(market.bars(s, '1d', { count: 380 }), market.elapsed(s));
    const p = x => (Number.isFinite(x) ? +(x * 100).toFixed(2) : '');
    return { 代码: s, 名称: i?.name, 类型: TYPE_NAME[i?.type], 币种: i?.currency, 现价: q.price, '涨跌幅%': p(q.pct), '5日%': p(m.r5), '20日%': p(m.r20), '今年%': p(m.ytd), 备注: list.notes?.[s] ?? '' };
  });
  platform.saveFile(`自选-${list.name}-${today()}.csv`, stringify(rows, Object.keys(rows[0] ?? { 代码: '' })));
}
