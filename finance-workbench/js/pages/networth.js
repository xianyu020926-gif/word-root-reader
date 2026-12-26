// 净资产：总额与历史、变化来源、构成、比率、推算、资产清单。总额一律取自 core/worth.js，和总览一致。
import { html, useEffect, useMemo, useRef } from '../vendor/preact.js';
import { Button, DemoNote, Disclosure, Empty, Menu, Note, Page, Panel, Seg, Stats, useLocal } from '../ui/kit.js';
import { AskAI } from '../ui/ai.js';
import { LineChart, ShareBar } from '../charts/basic.js';
import { store, useCollection } from '../core/store.js';
import { useWorth, useWorthSeries } from '../core/worth.js';
import { useCurve } from '../core/curve.js';
import { fmt, today } from '../core/format.js';
import { go } from '../core/router.js';
import { KIND_NAME, balances } from '../lib/ledger.js';
import { habits } from '../lib/networth.js';
import { useLedger } from './ledger/shared.js';
import { AccountRow, GROUPS, openAccount, openReconcile } from './ledger/accounts.js';
import { CASH, Change, Future, Mix, Ratios, Snapshots } from './networth/parts.js';

const PRESET = [['房产', 'asset'], ['车', 'asset'], ['公积金', 'asset'], ['保险现金价值', 'asset'], ['房贷', 'loan'], ['其他资产', 'asset']];
const months = (a, b) => (b.slice(0, 4) - a.slice(0, 4)) * 12 + +b.slice(5, 7) - a.slice(5, 7);

export default function NetWorth() {
  const L = useLedger(), txs = useCollection('transactions'), snaps = useCollection('snapshots'), now = today(), w = useWorth(L.base), curve = useCurve('all', L.base), [range, setRange] = useLocal('networth.range', '12');
  const first = useMemo(() => [...L.accounts.map(a => a.openingDate), ...L.entries.map(e => e.date), curve[0]?.date].filter(Boolean).reduce((a, b) => (a < b ? a : b), now), [L.accounts, L.entries, curve]);
  const age = Math.min(120, months(first, now)), raw = useWorthSeries(Math.max(2, age + 1), L.base), habit = useMemo(() => habits(L.entries, 6, L.convert, now), [L, now]);
  // 最后一点用此刻的数，和上面的总额对得上
  const series = useMemo(() => raw.map((p, i) => (i === raw.length - 1 ? { ...p, date: now, assets: w.assets, liabilities: w.liabilities, net: w.net } : p)).filter((p, i, a) => i === a.length - 1 || p.assets || p.liabilities), [raw, w, now]);
  const live = useRef(w), mine = !store.hasDemo(['accounts', 'entries', 'transactions']) && (L.accounts.length > 0 || txs.length > 0), blank = !L.accounts.length && !txs.length;
  live.current = w;
  // 每天留一份快照，只记用户自己的数据；晚几秒写，等行情就位
  useEffect(() => {
    if (!mine || store.get('snapshots', now)) return;
    const t = setTimeout(() => { const { assets, liabilities, net } = live.current; if (Number.isFinite(net)) store.put('snapshots', { id: now, date: now, assets, liabilities, net, currency: L.base }); }, 2500);
    return () => clearTimeout(t);
  }, [mine, now]);

  const add = html`<${Menu} label="加资产或负债" icon="plus" kind="primary" items=${PRESET.map(([name, kind]) => ({ label: name, onClick: () => openAccount({ kind, name: name === '其他资产' ? '' : name }) })).concat({ label: '银行卡、信用卡等账户', onClick: () => openAccount() })} />`;
  if (blank) return html`<${Page} title="净资产" actions=${add}><${Empty} icon="layers" title="还没有资产" desc="加上银行卡、投资账户、房产和贷款，这里会算出净资产并记录每月变化。余额会跟着记账和投资组合自动更新" action=${html`<${Button} kind="primary" icon="plus" onClick=${() => openAccount()}>加第一个账户<//>`} /><//>`;
  const money = (x, dp = 0) => fmt.money(x, L.base, dp), daily = snaps.filter(s => (s.currency ?? L.base) === L.base).sort((a, b) => (a.date < b.date ? -1 : 1)), shown = range === 'all' ? series : series.slice(-1 - Math.min(+range, series.length - 1));
  const before = series.at(-2), year = series.findLast(p => p.ym < now.slice(0, 4)), diff = p => (p ? fmt.smoney(w.net - p.net, L.base, 0) : '—'), rate = p => (p?.net > 0 ? fmt.spct(w.net / p.net - 1, 1) : ''), bal = balances(L.accounts, L.entries, { asOf: now, convert: L.convert });
  const parts = [...w.byKind].filter(k => k.value > 0).sort((a, b) => b.value - a.value), cash = parts.filter(k => CASH.includes(k.kind)).reduce((s, k) => s + k.value, 0);
  // 记过账但没填过余额的账户，账面会是负数，算进负债会误导人
  const short = L.accounts.filter(a => !a.archived && !['credit', 'loan'].includes(a.kind) && bal[a.id] < -0.005);
  return html`<${Page} title="净资产" actions=${html`<${AskAI} title="AI 看净资产" prompt="根据净资产、构成、每月变化和收支习惯，用中文说明现状、主要变化来源和两三处可以留意的地方。只用给出的数字，不做买卖建议，也不要编造。" data=${{ 币种: L.base, 现在: { 资产: w.assets, 负债: w.liabilities, 净资产: w.net }, 构成: w.byKind, 每月底: series.slice(-13), 近几个月平均收支: habit }} />${add}`}>
    <${DemoNote} names=${['accounts', 'entries', 'transactions']} />
    <section class="nw-top"><div><span class="muted">净资产</span><strong class="num">${money(w.net)}</strong></div><${Stats} items=${[{ label: '比上月底', value: diff(before), hint: rate(before) }, { label: '今年以来', value: diff(year), hint: rate(year) }, { label: '资产', value: money(w.assets) }, { label: '负债', value: money(w.liabilities) }]} /></section>
    ${short.length > 0 && html`<${Note} tone="warn">${short.map(a => `「${a.name}」`).join('')}账面是负数，多半是还没填实际余额，现在先按负债算。<button type="button" class="link" onClick=${() => openReconcile(short[0])}>填「${short[0].name}」的实际余额</button><//>`}
    ${shown.length > 1 ? html`<${Panel} title="每月变化" sub="每月底的净资产，最后一点是现在" actions=${series.length > 13 && html`<${Seg} label="时间范围" items=${[{ id: '12', label: '一年' }, { id: '24', label: '两年' }, { id: 'all', label: '全部' }].slice(0, series.length > 25 ? 3 : 2).map((x, i, a) => (i === a.length - 1 ? { id: 'all', label: '全部' } : x))} value=${range} onChange=${setRange} />`}>
      <${LineChart} series=${[{ name: '净资产', values: shown.map(p => p.net), color: 'var(--c1)' }]} x=${shown.map(p => p.date)} xType="date" yFmt=${x => fmt.compact(x, 1)} height=${270} /><//>` : html`<p class="muted">从今天开始记录，下个月就能看到变化曲线。</p>`}
    <${Panel} title="资产分布"><${ShareBar} items=${parts.map(k => ({ label: k.name ?? KIND_NAME[k.kind], value: k.value }))} fmt=${x => money(x)} /><//>
    ${series.length > 1 && html`<div class="grid g2"><${Change} L=${L} series=${series} curve=${curve} w=${w} /><${Mix} L=${L} series=${series} curve=${curve} w=${w} /></div>`}
    <div class="grid g2"><${Ratios} L=${L} w=${w} habit=${habit} now=${now} /><${Future} L=${L} w=${w} series=${series} habit=${habit} now=${now} /></div>
    ${GROUPS.map(([title, kinds]) => { const list = L.accounts.filter(a => !a.archived && kinds.includes(a.kind)); return list.length > 0 && html`<${Panel} key=${title} title=${title} actions=${html`<span class="num muted">${money(kinds.includes('bank') ? cash : w.byKind.filter(k => kinds.includes(k.kind)).reduce((s, k) => s + k.value, 0))}</span>`}><ul class="lg-list">${list.map(a => html`<${AccountRow} key=${a.id} a=${a} L=${L} balance=${bal[a.id]} show=${f => go('ledger', f)} />`)}</ul><//>`; })}
    ${mine ? daily.length > 0 && html`<${Disclosure} title=${`每日快照（${daily.length} 天）`}><${Snapshots} list=${daily} base=${L.base} /><//>` : html`<p class="muted small">换成自己的数据后，每天打开这页会自动留一份净资产快照。</p>`}<//>`;
}
