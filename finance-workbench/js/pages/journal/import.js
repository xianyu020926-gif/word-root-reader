// 从投资组合或模拟盘的平仓记录写入日志。
import { html, useMemo, useState } from '../../vendor/preact.js';
import { dir, fmt, uid } from '../../core/format.js';
import { market } from '../../core/market.js';
import * as paperCore from '../../core/paper.js';
import { store, useCollection } from '../../core/store.js';
import { fillsToTransactions, fromClosed, result } from '../../lib/journal.js';
import { positions } from '../../lib/portfolio.js';
import { Button, Seg, Table, openModal, toast } from '../../ui/kit.js';
import { Two } from '../portfolio/parts.js';
import { nameOf } from './parts.js';

const usePaper = paperCore.usePaper ?? (() => null);

function ImportForm({ close }) {
  const txs = useCollection('transactions'), portfolios = useCollection('portfolios'), journal = useCollection('journal'), paper = usePaper();
  const [from, setFrom] = useState('portfolio'), [off, setOff] = useState({}), have = new Set(journal.map(j => j.sourceKey).filter(Boolean));
  const rows = useMemo(() => {
    if (from === 'portfolio') return fromClosed(positions(txs.filter(t => portfolios.some(p => p.id === t.portfolioId)), { method: Object.fromEntries(portfolios.map(p => [p.id, p.method ?? 'avg'])) }).closed, 'portfolio');
    const fills = fillsToTransactions(paper?.fills ?? paper?.trades ?? paper?.orders, s => market.get(s)?.currency ?? 'CNY');
    return fromClosed(positions(fills).closed, 'paper');
  }, [from, txs, portfolios, paper]);
  const list = rows.map(r => ({ ...r, had: have.has(r.sourceKey) })).sort((a, b) => (a.closeDate < b.closeDate ? 1 : -1)), chosen = list.filter(r => !r.had && !off[r.sourceKey]);
  const run = () => {
    const items = chosen.map(({ had, ...r }) => ({ ...r, id: uid('j'), name: nameOf(r), setup: '', emotion: '', tags: [], plan: '', note: '' }));
    store.putMany('journal', items);
    close();
    toast(`已写入 ${items.length} 笔，记得补上止损、策略和情绪`, { action: '撤销', onAction: () => store.remove('journal', items.map(x => x.id)) });
  };
  return html`<div class="stack"><${Seg} label="来源" value=${from} onChange=${setFrom} items=${[{ id: 'portfolio', label: '投资组合' }, { id: 'paper', label: '模拟交易' }]} />
    <${Table} rows=${list} rowKey=${r => r.sourceKey} empty=${from === 'paper' ? '模拟交易里还没有平仓记录' : '投资组合里还没有平仓记录'} columns=${[
      { key: 'on', label: '', width: 34, render: r => html`<label class="check pf-pick"><input type="checkbox" disabled=${r.had} checked=${!r.had && !off[r.sourceKey]} aria-label="写入这一笔" onChange=${e => { const v = !e.currentTarget.checked; setOff(o => ({ ...o, [r.sourceKey]: v })); }} /></label>` },
      { key: 's', label: '标的', render: r => html`<${Two} a=${nameOf(r)} b=${`${r.side === 'short' ? '做空' : '做多'} ${fmt.trim(r.qty)}`} />` }, { key: 'd', label: '开仓 / 平仓', render: r => html`<${Two} a=${r.openDate} b=${r.closeDate} />` },
      { key: 'p', label: '盈亏', align: 'r', render: r => { const x = result(r).pnl; return html`<span class=${dir(x)}>${fmt.smoney(x, r.currency, 0)}</span>`; } }, { key: 'h', label: '', render: r => (r.had ? html`<span class="muted small">已在日志里</span>` : '') },
    ]} />
    <p class="muted small">价格已把买卖费用折算在内，所以费用记为 0。</p>
    <div class="dlg-f"><${Button} onClick=${() => close()}>取消<//><${Button} kind="primary" disabled=${!chosen.length} onClick=${run}>写入 ${chosen.length} 笔<//></div></div>`;
}
export const openImport = () => openModal(ImportForm, { title: '从平仓记录导入', width: 640 });
