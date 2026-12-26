import { html, useState } from '../../vendor/preact.js';
import { Button, DateInput, Empty, Field, Input, Menu, Note, NumInput, Panel, Select, SourceTag, Sym, Table, openModal, toast } from '../../ui/kit.js';
import { store, useCollection } from '../../core/store.js';
import { SECTORS, TYPE_NAME, market } from '../../core/market.js';
import { fx } from '../../core/fx.js';
import { live } from '../../core/live.js';
import { platform, usePlatform } from '../../core/platform.js';
import { currencyMeta } from '../../core/currencies.js';
import { fmt, today, toDateStr } from '../../core/format.js';
import { go } from '../../core/router.js';

const TYPES = ['stock', 'etf', 'fund', 'bond', 'index', 'fx', 'commodity', 'crypto', 'custom'].map(value => ({ value, label: TYPE_NAME[value] }));

export function Instruments({ goTab }) {
  const list = useCollection('instruments');
  useCollection('bars');
  const { search, kind } = usePlatform();
  const rows = list.map(x => ({ ...x, bars: store.get('bars', x.symbol)?.t.length ?? 0 }));
  const remove = x => {
    const undo = market.removeCustom(x.symbol);
    toast(`已删除 ${x.name}`, { action: '撤销', onAction: undo });
  };
  const actions = html`
    ${search && list.length > 0 && html`<${Button} size="sm" icon="search" onClick=${() => lookup(list)}>联网查价<//>`}
    <${Button} size="sm" kind="primary" icon="plus" onClick=${() => edit()}>添加标的<//>`;
  return html`
    <${Panel} title="自定义标的" sub="基金、理财、实盘股票等。填上现价就能在组合里计算市值。" actions=${actions}>
      <${Table} rows=${rows} rowKey=${x => x.symbol} sort=${{ key: 'name', dir: 'asc' }} columns=${[
        { key: 'name', label: '名称', sort: true, render: x => html`<${Sym} symbol=${x.symbol} />` },
        { key: 'type', label: '类型', hideSm: true, render: x => TYPE_NAME[x.type] ?? '自定义' },
        { key: 'price', label: '现价', align: 'r', render: x => { const q = market.quote(x.symbol); return html`${fmt.price(x, q.price)} <span class="muted">${x.currency}</span>`; } },
        { key: 'priceDate', label: '价格日期', align: 'r', sort: true, render: x => x.priceDate || '—' },
        { key: 'source', label: '来源', hideSm: true, render: x => html`<${SourceTag} source=${x.source} />` },
        { key: 'bars', label: '日线', align: 'r', hideSm: true, sort: true, render: x => (x.bars ? `${x.bars} 根` : '—') },
        { key: 'm', label: '', align: 'r', render: x => html`<${Menu} label=${`${x.name} 的操作`} items=${[
          { label: '改现价', icon: 'edit', onClick: () => setPrice(x) },
          { label: '编辑资料', icon: 'note', onClick: () => edit(x) },
          search && { label: '联网查价', icon: 'search', onClick: () => lookup([x]) },
          { label: '看走势', icon: 'candles', onClick: () => go('chart', { symbol: x.symbol }) },
          { label: '记一笔交易', icon: 'plus', onClick: () => go('portfolio', { action: 'new', symbol: x.symbol }) },
          { label: '删除', icon: 'trash', danger: true, onClick: () => remove(x) },
        ]} />` },
      ]} empty=${html`<${Empty} icon="database" title="还没有自定义标的" desc="手里的真实基金或股票可以加进来，手动填价，或导入 CSV 历史行情。" action=${html`<div class="row"><${Button} kind="primary" onClick=${() => edit()}>添加标的<//><${Button} onClick=${() => goTab('import')}>导入 CSV<//></div>`} />`} />
    <//>
    ${kind === 'local' && html`<${LiveSearch} />`}`;
}

/* ---------- 新建与编辑 ---------- */
export function edit(item) {
  openModal(({ close }) => html`<${Form} item=${item} close=${close} />`, { title: item ? `编辑 ${item.name}` : '添加标的', width: 600 });
}
function Form({ item, close }) {
  const [v, set] = useState(() => ({ symbol: '', name: '', type: 'stock', currency: 'CNY', sector: '', dp: 2, lot: 1, price: NaN, priceDate: today(), ...item }));
  const [tried, setTried] = useState(false);
  const put = patch => set(x => ({ ...x, ...patch }));
  const code = v.symbol.trim().toUpperCase();
  const clash = !item && code && market.get(code);
  const codeError = !code ? '请填写代码' : !/^[A-Z0-9.\-=^_]{1,24}$/.test(code) ? '只能用字母、数字和 . - = ^ _' : clash ? `代码已被「${clash.name}」使用` : '';
  const save = e => {
    e.preventDefault();
    setTried(true);
    if (codeError || !v.name.trim()) return;
    const digits = (String(v.price).split('.')[1] ?? '').length;
    market.addCustom({ ...v, symbol: code, name: v.name.trim(), sector: v.sector.trim(), dp: Math.min(6, Math.max(v.dp, Number.isFinite(v.price) ? digits : 0)), price: Number.isFinite(v.price) ? v.price : undefined, source: Number.isFinite(v.price) && v.price !== item?.price ? 'manual' : v.source ?? 'manual' });
    toast(item ? '已保存' : `已添加 ${v.name.trim()}`);
    close();
  };
  return html`<form class="stack" onSubmit=${save}>
    <div class="form">
      <${Field} label="代码" error=${tried || clash ? codeError : ''}><${Input} value=${v.symbol} onInput=${symbol => put({ symbol })} placeholder="如 510300.SH" disabled=${!!item} autofocus=${!item} /><//>
      <${Field} label="名称" error=${tried && !v.name.trim() ? '请填写名称' : ''}><${Input} value=${v.name} onInput=${name => put({ name })} /><//>
      <${Field} label="类型"><${Select} value=${v.type} onChange=${type => put({ type })} options=${TYPES} /><//>
      <${Field} label="币种"><${Select} value=${v.currency} onChange=${currency => put({ currency, dp: currencyMeta(currency).dp || 2 })} options=${fx.list.map(c => c.code)} /><//>
      <${Field} label="现价"><${NumInput} value=${v.price} min=${0} onChange=${price => put({ price })} suffix=${v.currency} /><//>
      <${Field} label="价格日期"><${DateInput} value=${v.priceDate} max=${today()} onChange=${priceDate => put({ priceDate })} /><//>
      <${Field} label="行业" hint="用于组合的行业分布"><${Input} value=${v.sector} onInput=${sector => put({ sector })} list="fw-sectors" /><//>
      <${Field} label="价格小数位"><${Select} value=${v.dp} onChange=${dp => put({ dp })} options=${[0, 2, 3, 4, 6].map(value => ({ value, label: `${value} 位` }))} /><//>
      <${Field} label="每手数量"><${NumInput} value=${v.lot} min=${0} onChange=${lot => put({ lot: lot || 1 })} /><//>
    </div>
    <datalist id="fw-sectors">${SECTORS.map(s => html`<option key=${s} value=${s} />`)}</datalist>
    <div class="dlg-f"><${Button} onClick=${() => close()}>取消<//><${Button} kind="primary" type="submit">${item ? '保存修改' : '添加标的'}<//></div>
  </form>`;
}

function setPrice(x) {
  function Quick({ close }) {
    const [price, set] = useState(market.quote(x.symbol).price);
    const [date, setDate] = useState(today());
    return html`<form class="stack" onSubmit=${e => {
      e.preventDefault();
      if (!(price > 0)) return;
      market.setManualPrice(x.symbol, price, { date, source: 'manual' });
      toast('价格已更新');
      close();
    }}>
      <div class="form"><${Field} label="现价"><${NumInput} value=${price} min=${0} onChange=${set} suffix=${x.currency} autofocus /><//><${Field} label="日期"><${DateInput} value=${date} max=${today()} onChange=${setDate} /><//></div>
      <div class="dlg-f"><${Button} onClick=${() => close()}>取消<//><${Button} kind="primary" type="submit" disabled=${!(price > 0)}>保存价格<//></div>
    </form>`;
  }
  openModal(Quick, { title: `${x.name} 的现价`, width: 440 });
}

/* ---------- AI 联网查价：只发送代码、名称、币种 ---------- */
function lookup(items) {
  openModal(({ close }) => html`<${Lookup} items=${items} close=${close} />`, { title: '联网查价', width: 640 });
}
function Lookup({ items, close }) {
  const [state, setState] = useState('idle');
  const [rows, setRows] = useState([]);
  const [error, setError] = useState('');
  const run = async () => {
    setState('busy');
    setError('');
    try {
      const ask = items.map(x => ({ code: x.symbol, name: x.name, currency: x.currency }));
      const r = await platform.ai.json(`请联网查询下列金融产品的最新价格（基金查单位净值）。查不到或不确定的不要猜，price 写 null。只返回 JSON 数组：[{"code":"原样返回","price":数字或null,"currency":"币种代码","date":"YYYY-MM-DD","url":"来源网页 https://…"}]\n\n${JSON.stringify(ask)}`, { webSearch: true });
      const found = (Array.isArray(r) ? r : r?.data ?? []).filter(y => y && typeof y === 'object');
      setRows(items.map(x => {
        const y = found.find(z => String(z.code).toUpperCase() === x.symbol.toUpperCase());
        const price = Number(y?.price);
        const old = market.quote(x.symbol).price;
        const problem = !(price > 0) ? '没有查到' : y.currency && y.currency !== x.currency ? `币种是 ${y.currency}` : '';
        return { ...x, next: price, old, date: /^\d{4}-\d{2}-\d{2}$/.test(y?.date) && y.date <= today() ? y.date : today(), url: /^https:\/\//.test(y?.url) ? y.url : '', problem, use: !problem };
      }));
      setState('done');
    } catch (e) {
      setError(e.message);
      setState('idle');
    }
  };
  const picked = rows.filter(r => r.use);
  if (state !== 'done') {
    return html`<div class="stack">
      <p>将把 ${items.length} 个标的的代码、名称和币种发给 Claude 联网查询，不包含你的持仓数量。</p>
      ${error && html`<${Note} tone="warn">${error}<//>`}
      <div class="dlg-f"><${Button} onClick=${() => close()}>取消<//><${Button} kind="primary" onClick=${run} disabled=${state === 'busy'}>${state === 'busy' ? '正在查询…' : '开始查询'}<//></div>
    </div>`;
  }
  return html`<div class="stack">
    <p class="small muted">请打开来源核对，勾选要采用的价格。</p>
    <${Table} rows=${rows} rowKey=${x => x.symbol} columns=${[
      { key: 'use', label: '采用', render: x => html`<input type="checkbox" aria-label=${`采用 ${x.name}`} checked=${x.use} disabled=${!!x.problem} onChange=${e => setRows(rows.map(r => (r === x ? { ...r, use: e.currentTarget.checked } : r)))} />` },
      { key: 'name', label: '名称' },
      { key: 'old', label: '原价', align: 'r', render: x => fmt.price(x, x.old) },
      { key: 'next', label: '查到', align: 'r', render: x => (x.problem ? html`<span class="muted">${x.problem}</span>` : fmt.price(x, x.next)) },
      { key: 'date', label: '日期', align: 'r', render: x => (x.problem ? '—' : x.date) },
      { key: 'url', label: '来源', render: x => (x.url ? html`<a href=${x.url} target="_blank" rel="noopener noreferrer">${new URL(x.url).hostname}</a>` : '—') },
    ]} />
    <div class="dlg-f"><${Button} onClick=${() => close()}>不采用<//><${Button} kind="primary" disabled=${!picked.length} onClick=${() => {
      for (const r of picked) market.setManualPrice(r.symbol, r.next, { date: r.date, source: 'ai' });
      toast(`已更新 ${picked.length} 个价格`);
      close();
    }}>采用选中的 ${picked.length} 个<//></div>
  </div>`;
}

/* ---------- 本机版：公开行情源 ---------- */
function LiveSearch() {
  const [q, setQ] = useState('');
  const [rows, setRows] = useState(null);
  const [busy, setBusy] = useState('');
  const run = async (key, fn) => {
    setBusy(key);
    try { await fn(); } catch (e) { toast(e.message, { tone: 'warn' }); } finally { setBusy(''); }
  };
  const add = x => run(x.symbol, async () => {
    const [quote] = await live.quote([x.symbol]);
    const list = await live.bars(x.symbol, { interval: '1d', range: '5y' }).catch(() => []);
    market.addCustom({ symbol: x.symbol, name: x.name || quote?.name || x.symbol, type: x.type ?? 'stock', currency: quote?.currency ?? x.currency ?? 'USD', price: quote?.price, priceDate: toDateStr(new Date(quote?.time ?? Date.now())), source: 'live', dp: 2 }, list);
    toast(`已添加 ${x.name || x.symbol}，${list.length} 根日线`);
  });
  return html`<${Panel} title="从公开行情源添加" sub="通过你电脑上的服务器读取，数据可能有延迟，仅供个人参考。价格不会自动更新，再添加一次就取最新的。">
    <form class="row" onSubmit=${e => { e.preventDefault(); if (q.trim()) run('q', async () => setRows(await live.search(q.trim()))); }}>
      <${Input} label="搜索代码或名称" placeholder="如 600519、AAPL、7203.T" value=${q} onInput=${setQ} style="max-width:300px" />
      <${Button} type="submit" disabled=${!q.trim() || busy === 'q'}>${busy === 'q' ? '搜索中…' : '搜索'}<//>
    </form>
    ${rows && html`<${Table} rows=${rows} rowKey=${x => x.symbol} empty="没有找到。可以换成完整代码再试。" columns=${[
      { key: 'name', label: '名称' }, { key: 'symbol', label: '代码' }, { key: 'exchange', label: '市场', hideSm: true },
      { key: 'a', label: '', align: 'r', render: x => html`<${Button} size="sm" disabled=${!!busy} onClick=${() => add(x)}>${busy === x.symbol ? '添加中…' : '添加'}<//>` },
    ]} />`}
  <//>`;
}
