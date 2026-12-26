// 投资组合：组合切换、总览数字与八个页签。
import { html, useEffect, useMemo, useState } from '../vendor/preact.js';
import { useCurve } from '../core/curve.js';
import { dir, fmt } from '../core/format.js';
import { useHoldings, holdings } from '../core/holdings.js';
import { useCollection, useDoc } from '../core/store.js';
import { mwr, mwrPeriod, twr } from '../lib/portfolio.js';
import { perf } from '../lib/perf.js';
import { AskAI } from '../ui/ai.js';
import { Button, DemoNote, Empty, Menu, Page, Seg, Select, Stats, Tabs, useLocal } from '../ui/kit.js';
import { Allocation } from './portfolio/allocation.js';
import { Attribution } from './portfolio/attribution.js';
import { Closed } from './portfolio/closed.js';
import { Dividends } from './portfolio/dividends.js';
import { METHOD_NAME, openPortfolio, removePortfolio } from './portfolio/edit.js';
import { Holdings } from './portfolio/holdings.js';
import { Import } from './portfolio/import.js';
import { CCY_NAME, assetClass, nameOf } from './portfolio/parts.js';
import { Performance } from './portfolio/performance.js';
import { openTrade, TYPES } from './portfolio/trade-form.js';
import { Trades } from './portfolio/trades.js';

const VIEWS = { holdings: Holdings, trades: Trades, performance: Performance, allocation: Allocation, attribution: Attribution, closed: Closed, dividends: Dividends, import: Import };
const TABS = [['holdings', '持仓'], ['trades', '交易记录'], ['performance', '业绩'], ['allocation', '配置'], ['attribution', '归因'], ['closed', '已平仓'], ['dividends', '分红'], ['import', '导入']].map(([id, label]) => ({ id, label }));

function Figures({ id, base }) {
  const h = useHoldings(id), curve = useCurve(id, base), last = curve[curve.length - 1];
  const r = useMemo(() => { const t = twr(curve); return { t, irr: t.days >= 90 ? mwr(curve) : mwrPeriod(curve) }; }, [curve]);
  const M = x => fmt.money(x, base, 0), S = x => fmt.smoney(x, base, 0), profit = h.total - (last?.invested ?? 0), short = !(r.t.days >= 90);
  const [all, setAll] = useLocal('pf.allStats', false);
  return html`<${Stats} class=${`pf-stats${all ? ' is-all' : ''}`} items=${[
    { label: '总资产', value: M(h.total), hint: last && `净投入 ${M(last.invested)}` }, { label: '今日盈亏', value: S(h.dayChange), delta: fmt.spct(h.dayPct), dir: dir(h.dayChange) },
    { label: '累计盈亏', value: S(profit), delta: last?.invested > 0 ? fmt.spct(profit / last.invested) : undefined, dir: dir(profit) },
    { label: '时间加权收益率', value: fmt.spct(r.t.total), dir: dir(r.t.total), hint: short ? '不足 90 天，不折算年化' : `年化 ${fmt.spct(r.t.annual)}` }, { label: '资金加权收益率', value: fmt.spct(r.irr), dir: dir(r.irr), hint: short ? '按入金时间计算' : '年化，按入金时间（XIRR）' },
    { label: '持仓市值', value: M(h.marketValue), hint: `${h.positions.length} 只` }, { label: '现金', value: M(h.cash), hint: `占 ${fmt.pct(h.cash / h.total, 1)}` },
    { label: '浮动盈亏', value: S(h.unrealized), delta: fmt.spct(h.unrealized / h.invested), dir: dir(h.unrealized) }, { label: '已实现盈亏', value: S(h.realized), dir: dir(h.realized) }, { label: '累计分红', value: M(h.dividends) },
  ]} /><button type="button" class="link pf-more" aria-expanded=${all} onClick=${() => setAll(!all)}>${all ? '收起' : '再看市值、现金、浮动盈亏等 5 项'}</button>`;
}

const PROMPT = '根据数据给这个组合做一次体检，分四段：一、结构与集中度；二、主要风险，包括汇率和单一持仓；三、收益从哪里来；四、最值得进一步核对的三个问题。每段不超过三句，引用数据里的数字。不要给买卖指令或目标价。数据来自模拟行情时请说明。';
function brief(id, name, base, bench, curve) {
  const h = holdings(id), t = twr(curve), by = {};
  for (const p of h.positions) by[assetClass(p.symbol)] = +((by[assetClass(p.symbol)] ?? 0) + p.weight).toFixed(4);
  const risk = t.series.length > 20 ? perf([1, ...t.series.map(p => p.nav)], [t.series[0].date, ...t.series.map(p => p.date)], {}) : {}, r4 = x => (Number.isFinite(x) ? +x.toFixed(4) : null);
  return {
    组合: name, 币种: base, 基准: nameOf(bench), 行情: '模拟', 总资产: Math.round(h.total), 现金占比: r4(h.cash / h.total), 时间加权收益率: r4(t.total), 年化: r4(t.annual), 资金加权年化: r4(mwr(curve)), 年化波动: r4(risk.vol), 最大回撤: r4(risk.maxDD), 天数: t.days, 资产类别: by,
    持仓: [...h.positions].sort((a, b) => b.weight - a.weight).slice(0, 15).map(p => ({ 名称: p.name, 类别: assetClass(p.symbol), 行业: p.sector, 币种: p.currency, 占比: r4(p.weight), 浮盈率: r4(p.unrealizedPct), 今日: r4(p.dayPct) })),
  };
}

export default function Portfolio({ params = {} }) {
  const portfolios = useCollection('portfolios'), txs = useCollection('transactions'), [prefs] = useDoc('prefs');
  const [saved, setId] = useLocal('pf.id', 'all'), [tab, setTab] = useLocal('pf.tab', 'holdings'), [jump, setJump] = useState(null);
  const id = portfolios.some(p => p.id === saved) ? saved : portfolios.length === 1 ? portfolios[0].id : 'all', pf = portfolios.find(p => p.id === id);
  const base = pf?.currency ?? prefs.currency ?? 'CNY', bench = pf?.benchmark || prefs.benchmark || 'IDX300', curve = useCurve(id, base);
  const show = (next, filter) => { setTab(next); setJump(filter ?? null); };
  const record = (preset = {}) => openTrade({ portfolioId: id === 'all' ? undefined : id, ...preset });
  useEffect(() => {
    if (portfolios.some(p => p.id === params.id) || params.id === 'all') setId(params.id);
    if (VIEWS[params.tab]) show(params.tab, params.symbol && { symbol: params.symbol });
    if (params.action === 'new') record({ type: TYPES[params.type] ? params.type : 'buy', symbol: params.symbol ?? '', qty: params.qty, price: params.price });
  }, [params]);
  const mine = id === 'all' ? txs : txs.filter(t => t.portfolioId === id), empty = !mine.length, view = empty && tab !== 'import' ? null : VIEWS[tab] ?? Holdings;
  const pick = portfolios.length > 1 && [{ id: 'all', label: '全部' }, ...portfolios.map(p => ({ id: p.id, label: p.name }))];
  return html`<${Page} title="投资组合" desc="记录每一笔交易，看清持仓、收益来源和风险。" actions=${html`
    ${!empty && html`<${AskAI} title="组合体检" prompt=${PROMPT} data=${() => brief(id, pf?.name ?? '全部组合', base, bench, curve)} />`}
    <${Button} icon="upload" onClick=${() => show('import')}>导入<//><${Button} kind="primary" icon="plus" onClick=${() => record()}>记一笔交易<//>`}>
    <${DemoNote} names=${['portfolios', 'transactions']} />
    <div class="row pf-switch">
      ${pick && (pick.length > 6 ? html`<${Select} value=${id} onChange=${setId} label="组合" options=${pick.map(p => ({ value: p.id, label: p.label }))} />` : html`<${Seg} label="组合" items=${pick} value=${id} onChange=${setId} />`)}
      <${Menu} label="管理组合" icon="briefcase" size="sm" items=${[
        { label: '新建组合', icon: 'plus', onClick: () => openPortfolio(null, setId) }, pf && { label: `编辑「${pf.name}」`, icon: 'edit', onClick: () => openPortfolio(pf) },
        pf && { label: `删除「${pf.name}」`, icon: 'trash', danger: true, onClick: () => removePortfolio(pf, () => setId('all')) },
      ]} />
      <span class="muted small">${CCY_NAME[base] ?? base}计价，基准 ${nameOf(bench)}${pf ? `，${METHOD_NAME[pf.method] ?? METHOD_NAME.avg}` : ''}${pf?.note ? `。${pf.note}` : ''}</span>
    </div>
    ${empty && tab !== 'import' ? html`<${Empty} title=${portfolios.length ? '这个组合还没有交易' : '从第一笔交易开始'} desc="录入买卖和入金，或者导入券商的成交记录，收益、风险和归因会自动算出来。" action=${html`<span class="row"><${Button} kind="primary" onClick=${() => record()}>记一笔交易<//><${Button} onClick=${() => show('import')}>导入 CSV<//>${!portfolios.length && html`<${Button} onClick=${() => openPortfolio(null, setId)}>新建组合<//>`}</span>`} />`
      : html`${!empty && html`<${Figures} id=${id} base=${base} />`}
      <${Tabs} items=${TABS.map(t => (t.id === 'trades' ? { ...t, count: mine.length } : t))} value=${tab} onChange=${t => show(t)} />
      <div class="pf-tab">${html`<${view} key=${`${id}-${tab}`} id=${id} pf=${pf} base=${base} bench=${bench} portfolios=${portfolios} jump=${jump} show=${show} onDone=${to => { if (id !== 'all') setId(to); show('trades'); }} />`}</div>`}
  <//>`;
}
