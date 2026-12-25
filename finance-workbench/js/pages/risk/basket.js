// 资产篮子：风险分析和组合优化共用。决定分析哪些资产、各占多少、用多长的样本、按什么币种算。
import { html, useEffect, useMemo, useState } from '../../vendor/preact.js';
import { Button, Check, Empty, IconButton, Loading, NumInput, Seg, Select, SymbolPicker, Table, openModal, useLocal } from '../../ui/kit.js';
import { barLabel, market, useTick } from '../../core/market.js';
import { holdings } from '../../core/holdings.js';
import { useCollection, useDoc } from '../../core/store.js';
import { fx } from '../../core/fx.js';
import { go } from '../../core/router.js';
import { fmt } from '../../core/format.js';
import { barsPerYear, returns } from '../../lib/stats.js';
import { alignSeries, asof } from '../../lib/risk-page.js';

const DAY = 86400000;
const HOME = { CNY: 'IDX300', HKD: 'HKIDX', USD: 'USX500', JPY: 'JPX225' };
const PER_USD = { CNY: ['USDCNY', 1], JPY: ['USDJPY', 1], HKD: ['USDHKD', 1], EUR: ['EURUSD', -1], GBP: ['GBPUSD', -1], AUD: ['AUDUSD', -1] };
const KINDS = [{ id: 'portfolio', label: '我的组合' }, { id: 'watchlist', label: '自选清单' }, { id: 'custom', label: '自定义' }, { id: 'history', label: '真实历史样本' }];
const WINDOWS = [{ id: '1', label: '1 年' }, { id: '3', label: '3 年' }, { id: 'all', label: '全部' }];
const SETS = {
  us: { name: '美股大盘股 8 只', symbols: ['H.AAPL', 'H.MSFT', 'H.JPM', 'H.XOM', 'H.JNJ', 'H.PG', 'H.WMT', 'H.HD'] },
  factor: { name: '风格因子 ETF 5 只', symbols: ['H.MTUM', 'H.QUAL', 'H.SIZE', 'H.USMV', 'H.VLUE'] },
};
const DEFAULTS = { kind: 'portfolio', pf: '', wl: '', set: 'us', custom: [], hist: [], win: '3', ccy: '', fx: true, amount: 100000 };
const equalItems = symbols => symbols.map(s => ({ s, w: 1 / symbols.length }));

export const isHist = s => s.startsWith('H.');
export const homeIndex = ccy => HOME[ccy] ?? 'USX500';

/** 已收盘的日线；模拟标的当天还没走完，去掉最后一根 */
export function dailyCloses(symbol) {
  const { t, c } = market.closes(symbol);
  return market.get(symbol)?.source === 'sim' ? { t: t.slice(0, -1), c: c.slice(0, -1) } : { t, c };
}
/** 每个日期 1 单位 from 折多少 to。没有汇率行情的币种按固定参考汇率 */
function ratePath(t, from, to, hist) {
  const leg = ccy => {
    const [pair, sign] = PER_USD[ccy] ?? [], symbol = hist ? `H.${pair}` : pair;
    if (!pair || !market.get(symbol)) return t.map(() => fx.rate('USD', ccy));
    const p = asof(t, dailyCloses(symbol), 40);
    let last = p.find(Number.isFinite);
    return p.map(v => { if (Number.isFinite(v)) last = v; return last ** sign; });
  };
  const a = leg(from), b = leg(to);
  return t.map((_, i) => b[i] / a[i]);
}

function loadReturns(items, { base, win, withFx, bench }) {
  const list = items.map(x => ({ ...x, ...dailyCloses(x.symbol) })), hist = list.every(x => isHist(x.symbol));
  const end = Math.max(0, ...list.map(x => x.t[x.t.length - 1] ?? 0));
  const cut = alignSeries(list, { from: win === 'all' ? -Infinity : end - win * 365.25 * DAY }), used = cut.used.map(i => list[i]);
  const dropped = cut.dropped.map(i => ({ symbol: list[i].symbol, days: list[i].t.length }));
  if (!used.length) return { symbols: [], dropped };
  const full = alignSeries(used, { min: 2 }), start = full.t.indexOf(cut.t[0]);
  const paths = new Map();
  const rate = (ccy, t) => { if (!paths.has(ccy)) paths.set(ccy, ratePath(t, ccy, base, hist)); return paths.get(ccy); };
  const inBase = (c, ccy) => { if (!withFx || !ccy || ccy === base) return c; const k = rate(ccy, full.t); return c.map((x, i) => x * k[i]); };
  const all = full.close.map((c, i) => returns(inBase(c, used[i].currency)));
  // 任意标的在样本日期上的日收益；local 时不折算币种
  const series = (symbol, local) => { const c = asof(full.t, dailyCloses(symbol)); return returns(local ? c : inBase(c, market.get(symbol)?.currency)).slice(start); };
  return {
    symbols: used.map(x => x.symbol), dropped, hist, start, t: cut.t, rets: all.map(r => r.slice(start)), full: { t: full.t, rets: all }, ppy: barsPerYear(full.t),
    bench: series(bench, true), series, levels: symbol => asof(cut.t, dailyCloses(symbol)), fxRets: ccy => returns(rate(ccy, full.t)).slice(start),
  };
}

/** 按当前选择列出资产和金额 */
function pickAssets(s, pfs, lists, prefs) {
  if (s.kind === 'portfolio') {
    const pf = s.pf === 'all' ? null : pfs.find(p => p.id === s.pf) ?? pfs[0];
    const h = holdings(pf?.id ?? 'all', s.ccy || undefined);
    return { name: pf?.name ?? '全部组合', pf: pf?.id ?? 'all', base: h.base, positions: h.positions, cash: h.cash, total: h.total, cashByCcy: h.cashByCcy, bench: pf?.benchmark || prefs.benchmark || homeIndex(h.base) };
  }
  const wl = lists.find(l => l.id === s.wl) ?? lists[0];
  const picked = s.kind === 'watchlist' ? equalItems((wl?.symbols ?? []).filter(x => market.get(x)?.type !== 'rate'))
    : s.kind === 'history' ? (SETS[s.set] ? equalItems(SETS[s.set].symbols) : s.hist) : s.custom;
  const insts = picked.map(x => ({ ...x, i: market.get(x.s) })).filter(x => x.i), count = {};
  insts.forEach(({ i }) => { count[i.currency] = (count[i.currency] ?? 0) + 1; });
  const most = Object.keys(count).sort((a, b) => count[b] - count[a])[0] || 'CNY', base = s.ccy || (s.kind === 'history' ? 'USD' : most);
  const positions = insts.map(({ i, w }) => {
    const { price } = market.quote(i.symbol), value = w * s.amount;
    return { symbol: i.symbol, name: i.name, type: i.type, sector: i.sector || '', currency: i.currency, price, qty: value / (price * fx.rate(i.currency, base)), marketValue: value, weight: w };
  });
  const value = positions.reduce((a, p) => a + p.marketValue, 0);
  return {
    name: s.kind === 'watchlist' ? wl?.name ?? '自选清单' : s.kind === 'history' ? SETS[s.set]?.name ?? '自选的历史样本' : '自定义组合',
    base, positions, cash: s.amount - value, total: s.amount, bench: positions.length && positions.every(p => isHist(p.symbol)) ? 'H.SPX.C' : homeIndex(most), wanted: picked.length,
  };
}

/** → {ok, status, name, base, total, cash, positions, w, t, rets, full, ppy, bench, …}；positions、w、rets 顺序一致 */
export function useBasket() {
  const [saved, save] = useLocal('basket', DEFAULTS);
  const s = { ...DEFAULTS, ...saved }, set = patch => save(x => ({ ...DEFAULTS, ...x, ...patch }));
  const tick = useTick(60000);
  const txs = useCollection('transactions'), pfs = useCollection('portfolios'), lists = useCollection('watchlists'), insts = useCollection('instruments');
  const [prefs] = useDoc('prefs');
  const needs = s.kind === 'history' || (s.kind === 'custom' && s.custom.some(x => isHist(x.s)));
  const [ready, setReady] = useState(() => !!market.get('H.SPX.C'));
  const [failed, setFailed] = useState(false);
  useEffect(() => { if (needs && !ready) market.loadHistory().then(() => setReady(true), () => setFailed(true)); }, [needs, ready]);

  const src = useMemo(() => pickAssets(s, pfs, lists, prefs), [saved, tick, txs, pfs, lists, insts, prefs, ready]);
  const key = JSON.stringify([src.positions.map(p => p.symbol), src.base, s.win, s.fx, src.bench, ready, Math.floor((Date.now() + 288e5) / DAY)]);
  const data = useMemo(() => loadReturns(src.positions, { base: src.base, win: s.win, withFx: s.fx, bench: src.bench }), [key, insts]);
  return useMemo(() => {
    const by = new Map(src.positions.map(p => [p.symbol, p])), positions = data.symbols.map(x => by.get(x)).filter(Boolean);
    const status = needs && !ready ? (failed ? 'failed' : 'loading') : !src.positions.length ? 'empty' : !positions.length ? 'short' : 'ok';
    return {
      ...data, ...src, s, set, status, ok: status === 'ok', kind: s.kind, positions, w: positions.map(p => p.weight), at: Date.now(),
      benchName: market.get(src.bench)?.name ?? src.bench, benchRets: data.bench, foreign: src.positions.some(p => p.currency !== src.base),
      winText: s.win === 'all' ? '全部样本期' : `过去 ${s.win} 年`, lost: data.dropped.map(d => ({ ...d, ...by.get(d.symbol) })),
    };
  }, [src, data, ready, failed]);
}

export function BasketBar({ b }) {
  const { s, set } = b;
  const pfs = useCollection('portfolios'), lists = useCollection('watchlists');
  const day = t => barLabel(t), own = s.kind === 'custom' || (s.kind === 'history' && s.set === 'own');
  const edit = () => editWeights({ rows: own ? (s.kind === 'custom' ? s.custom : s.hist) : [], hist: s.kind === 'history', onSave: rows => set(s.kind === 'custom' ? { custom: rows } : { hist: rows }) });
  const change = kind => {
    if (kind === 'custom' && !s.custom.length && b.positions.length) set({ kind, ccy: '', custom: b.positions.map(p => ({ s: p.symbol, w: +p.weight.toFixed(4) })) });
    else set({ kind, ccy: '' });
  };
  const sumW = b.positions.reduce((a, p) => a + p.weight, 0), lostW = b.lost.reduce((a, p) => a + (p.weight ?? 0), 0), cashW = b.total ? b.cash / b.total : 0;
  return html`<div class="rk-bar">
    <${Seg} label="分析对象" value=${s.kind} onChange=${change} items=${KINDS} />
    ${s.kind === 'portfolio' && pfs.length > 0 && html`<${Select} label="组合" value=${b.pf} onChange=${pf => set({ pf, ccy: '' })} options=${[...pfs.map(p => ({ value: p.id, label: p.name })), { value: 'all', label: '全部组合' }]} />`}
    ${s.kind === 'watchlist' && lists.length > 0 && html`<${Select} label="清单" value=${lists.find(l => l.id === s.wl)?.id ?? lists[0].id} onChange=${wl => set({ wl })} options=${lists.map(l => ({ value: l.id, label: l.name }))} />`}
    ${s.kind === 'history' && html`<${Select} label="样本组" value=${s.set} onChange=${v => { set({ set: v }); }} options=${[...Object.entries(SETS).map(([value, x]) => ({ value, label: x.name })), { value: 'own', label: '自己挑' }]} />`}
    ${own && html`<${Button} icon="edit" onClick=${edit}>标的与权重<//>`}
    ${s.kind !== 'portfolio' && html`<span class="rk-amt"><${NumInput} label="总金额" prefix="金额" min=${1} value=${s.amount} onChange=${v => v > 0 && set({ amount: v })} /></span>`}
    <${Seg} label="样本长度" value=${s.win} onChange=${win => set({ win })} items=${WINDOWS} />
    <${Select} label="计价币种" value=${b.base} onChange=${ccy => set({ ccy })} options=${fx.list.map(c => ({ value: c.code, label: `${c.name} ${c.code}` }))} />
    ${b.foreign && html`<${Check} label="计入汇率波动" checked=${s.fx} onChange=${v => set({ fx: v })} />`}
    ${b.ok && html`<p class="rk-meta">
      ${b.positions.length} 个资产占 ${fmt.pct(sumW, 1)}，${cashW < -0.0005 ? `借入 ${fmt.pct(-cashW, 1)}` : `现金 ${fmt.pct(cashW, 1)}`}，合计 ${fmt.money(b.total, b.base, 0)}。样本 ${day(b.t[0])} 至 ${day(b.t[b.t.length - 1])}，${b.rets[0].length} 天${b.hist ? '真实' : '模拟'}行情。
      ${b.lost.length > 0 && html`<span class="rk-warn">${b.lost.map(p => p.name ?? p.symbol).join('、')}在这段时间的行情不足 60 天，占 ${fmt.pct(lostW, 1)}，没有计入。</span>`}
      ${!b.hist && b.positions.some(p => isHist(p.symbol)) && html`<span class="rk-warn">真实历史样本和模拟标的之间没有真实的相关性，混在一起的结果只能当练习。</span>`}
    </p>`}
  </div>`;
}

export function BasketEmpty({ b }) {
  const { s, set, status } = b;
  if (status === 'loading') return html`<${Loading} label="正在载入历史样本" />`;
  if (status === 'failed') return html`<${Empty} icon="warn" title="历史样本没有读到" desc="检查网络后刷新页面，或先分析模拟市场里的标的。" />`;
  const sample = html`<${Button} onClick=${() => set({ kind: 'history', ccy: '' })}>用真实历史样本试算<//>`;
  if (status === 'short') return html`<${Empty} icon="chart" title="共同行情不足 60 天" desc="样本太短，算不出可信的风险数字。换更长的样本，或在「数据中心」导入这些标的的历史行情。" action=${html`<div class="row"><${Button} kind="primary" onClick=${() => go('data', { tab: 'import' })}>导入行情<//>${sample}</div>`} />`;
  const first = s.kind === 'portfolio' ? { title: '还没有持仓', desc: '录入交易后按真实仓位计算。也可以先挑一组标的看看。', act: ['录入交易', () => go('portfolio', { action: 'new', type: 'buy' })] }
    : s.kind === 'watchlist' ? { title: '清单里没有可以分析的标的', desc: '收益率类指标不能持有，不参与计算。', act: ['去自选添加', () => go('watchlist')] }
    : { title: '还没有选标的', desc: '挑几个标的并填上权重。', act: ['选择标的', () => editWeights({ rows: [], hist: s.kind === 'history', onSave: rows => set(s.kind === 'custom' ? { custom: rows } : { hist: rows }) })] };
  return html`<${Empty} icon="briefcase" title=${first.title} desc=${first.desc} action=${html`<div class="row"><${Button} kind="primary" onClick=${first.act[1]}>${first.act[0]}<//>
    ${s.kind !== 'custom' && html`<${Button} onClick=${() => set({ kind: 'custom', ccy: '' })}>自定义一组标的<//>`}${s.kind !== 'history' && sample}</div>`} />`;
}

/** 弹窗：标的与权重表 */
function editWeights({ rows: initial, hist, onSave }) {
  function Editor({ close }) {
    const [rows, set] = useState(initial);
    const sum = rows.reduce((a, r) => a + (Number.isFinite(r.w) ? r.w : 0), 0);
    const put = (s, w) => set(rows.map(r => (r.s === s ? { ...r, w } : r)));
    return html`<div class="stack">
      <${SymbolPicker} label="添加标的" placeholder="输入代码或名称添加" value=${null} types=${hist ? ['history'] : ['stock', 'etf', 'index', 'commodity', 'crypto', 'fx', 'custom']}
        history=${hist} exclude=${rows.map(r => r.s)} onChange=${s => set([...rows, { s, w: rows.length ? Math.max(0, +(1 - sum).toFixed(4)) : 1 }])} />
      <${Table} rows=${rows} rowKey=${r => r.s} empty="还没有标的。" columns=${[
        { key: 's', label: '标的', render: r => html`${market.get(r.s)?.name ?? r.s} <small class="muted">${r.s}</small>` },
        { key: 'w', label: '权重', align: 'r', width: 130, render: r => html`<${NumInput} label=${`${market.get(r.s)?.name ?? r.s} 权重`} pct value=${r.w} min=${-2} max=${3} step=${0.01} dp=${2} onChange=${w => put(r.s, w)} />` },
        { key: 'x', label: '', width: 44, render: r => html`<${IconButton} icon="x" label="移除" onClick=${() => set(rows.filter(x => x.s !== r.s))} />` },
      ]} />
      <div class="spread"><span class=${sum > 1.0001 ? 'rk-warn' : 'muted'}>合计 ${fmt.pct(sum, 1)}${sum > 1.0001 ? `，相当于借入 ${fmt.pct(sum - 1, 1)}` : sum < 0.9999 ? `，其余 ${fmt.pct(1 - sum, 1)} 是现金` : ''}</span>
        <span class="row"><${Button} size="sm" disabled=${!rows.length} onClick=${() => set(equalItems(rows.map(r => r.s)).map(r => ({ ...r, w: +r.w.toFixed(4) })))}>等权<//>
        <${Button} size="sm" disabled=${!(sum > 0)} onClick=${() => set(rows.map(r => ({ ...r, w: +((r.w || 0) / sum).toFixed(4) })))}>缩放到 100%<//></span></div>
      <div class="dlg-f"><${Button} onClick=${() => close()}>取消<//><${Button} kind="primary" disabled=${!rows.length} onClick=${() => { onSave(rows.map(r => ({ s: r.s, w: r.w || 0 }))); close(); }}>使用这组标的<//></div>
    </div>`;
  }
  openModal(Editor, { title: '标的与权重', width: 520 });
}

/** 权重和风险占比两条横条，同一刻度 */
export const PairBar = ({ a, b, max }) => {
  const bar = (v, c) => html`<i class=${`${c}${v < 0 ? ' neg' : ''}`} style=${`width:${Math.min(100, Math.abs(v) / max * 100)}%`}></i>`;
  return html`<span class="rk-pair" aria-hidden="true">${bar(a, 'a')}${bar(b, 'b')}</span>`;
};
export const PairKey = ({ a, b }) => html`<p class="rk-key"><i class="a"></i>${a}<i class="b"></i>${b}</p>`;
