// 预算：每月额度、时间进度、建议、近半年、收入三分法、少花一点。
import { html, useMemo, useState } from '../vendor/preact.js';
import { Button, DemoNote, Empty, Icon, IconButton, Menu, Page, Panel, Stats, cx, toast } from '../ui/kit.js';
import { AskAI } from '../ui/ai.js';
import { store, useCollection } from '../core/store.js';
import { fmt, today, ym } from '../core/format.js';
import { go } from '../core/router.js';
import { categoryInfo, monthSummary } from '../lib/ledger.js';
import { TOTAL, amountIn, budgetRows, clock, shiftMonth, withAmount } from '../lib/budget.js';
import { MonthNav, plain, useLedger } from './ledger/shared.js';
import { Bar, HalfYear, Less, Split, Suggest, openBudget } from './budget/parts.js';

const pct = x => fmt.pct(x, 0);

/** 没设总预算时，把各项额度加起来当总额 */
function whole(rows, t) {
  const items = rows.filter(r => r.category !== TOTAL), own = rows.find(r => r.category === TOTAL);
  if (own || !items.length) return own;
  const sum = k => items.reduce((s, r) => s + r[k], 0), r = Object.fromEntries(['budget', 'spent', 'left', 'expected', 'wait', 'free', 'projected'].map(k => [k, sum(k)]));
  return { ...r, category: '各项合计', perDay: t.left ? Math.max(0, r.free) / t.left : NaN, over: -r.left, state: r.left < -0.005 ? 'over' : r.spent > r.expected * 1.05 + 1 ? 'fast' : 'ok' };
}

export default function Budget({ params = {} }) {
  const L = useLedger(), budgets = useCollection('budgets'), now = today(), cur = ym(now), [month, setMonth] = useState(/^\d{4}-\d{2}$/.test(params.month) ? params.month : cur), t = clock(month, now), past = month < cur;
  const rows = useMemo(() => budgetRows({ budgets, entries: L.entries, recurring: L.recurring, month, now, convert: L.convert }), [budgets, L, month, now]), items = rows.filter(r => r.category !== TOTAL), total = whole(rows, t);
  const others = useMemo(() => monthSummary(L.entries, month, L.convert).byCategory.filter(c => c.amount > 0 && !budgets.some(b => b.category !== TOTAL && categoryInfo(b.category, 'expense').name === c.category)), [L, budgets, month]);
  const money = x => fmt.money(x, L.base), prev = shiftMonth(month, -1), changed = budgets.filter(b => amountIn(b, prev) !== amountIn(b, month));
  const copy = () => { store.putMany('budgets', changed.map(b => withAmount(b, amountIn(b, prev), month))); toast(`已把 ${changed.length} 项改回上月额度`, { action: '撤销', onAction: () => store.putMany('budgets', changed) }); };
  const add = html`<${Button} kind="primary" icon="plus" onClick=${() => openBudget({}, month)}>加一项预算<//>`;
  return html`<${Page} title="预算" actions=${html`${budgets.length > 0 && html`<${AskAI} title="AI 看这个月的预算" prompt="根据预算和实际支出，用中文指出哪几项最需要留意、按现在的速度月底会怎样、可以从哪里调整。只用给出的数字，不要编造。" data=${{ 月份: month, 今天: now, 币种: L.base, 预算: rows.map(({ category, budget, spent, expected, left, projected }) => ({ category, budget, spent, 按进度应花: expected, left, 月底推算: projected })), 没设预算的支出: others.map(c => [c.category, c.amount]) }} />`}${add}`}>
    <${DemoNote} names=${['budgets', 'entries']} />
    ${!budgets.length ? html`<${Empty} icon="meter" title="还没有预算" desc=${L.entries.length ? '下面按你前 3 个月的支出算好了建议，点「采用」就行；也可以先只定一个总额' : '先定一个每月总额，再给餐饮、购物这类容易超的单独设额度'} action=${add} /><${Suggest} L=${L} budgets=${budgets} month=${month} />` : html`
    <div class="spread"><${MonthNav} value=${month} onChange=${setMonth} />${changed.length > 0 && html`<${Menu} label="更多操作" items=${[{ label: `改回上月额度（${changed.length} 项）`, icon: 'undo', onClick: copy }]} />`}</div>
    <section class="stack"><${Stats} items=${[{ label: total.category, value: money(total.budget) }, { label: '已花', value: money(total.spent), hint: pct(total.spent / total.budget) }, { label: total.left < 0 ? '超支' : '还剩', value: money(Math.abs(total.left)) },
        past ? { label: '结果', value: total.left < 0 ? '超过额度' : '没超' } : { label: '剩余每天可用', value: money(total.perDay), hint: total.wait > 0.5 ? `已扣掉还没付的固定支出 ${plain(total.wait, L.base)}` : `还有 ${t.left} 天` }]} />
      <div class="bd-total"><${Bar} value=${total.spent / total.budget} mark=${total.expected / total.budget} state=${total.state} label=${`已花 ${pct(total.spent / total.budget)}`} />
        <p>${past ? `这个月花了额度的 ${pct(total.spent / total.budget)}` : html`按时间进度应花 ${pct(total.expected / total.budget)}，已花 <strong>${pct(total.spent / total.budget)}</strong>${total.projected > 0 ? `。照这个速度，月底大约花 ${fmt.money(total.projected, L.base, 0)}` : ''}`}</p>
        <p class="muted small">竖线是按时间进度应该花到的位置。房租这类周期账单按到期日算，其余按天平均。</p></div></section>
    <${Panel} title="各项预算" sub="点一项看它的流水"><ul class="lg-list">${items.map(r => html`<li class=${cx('bd-row', r.state)} key=${r.id}><button type="button" class="bd-main" onClick=${() => go('ledger', { category: r.category, month })}><${Icon} name=${r.icon} size=${19} />
        <span class="bd-name"><b>${r.category}</b><small>${r.state === 'over' ? html`<em>超支 ${plain(r.over, L.base)}</em>` : past ? `剩 ${plain(r.left, L.base)}` : `剩 ${plain(r.left, L.base)}，每天可用 ${plain(r.perDay, L.base)}`}${r.state === 'fast' && !past ? html`，<em>比进度快</em>` : ''}</small></span>
        <span class="num">${plain(r.spent, L.base)}<small>额度 ${plain(r.budget, L.base)}</small></span>
        <${Bar} value=${r.spent / r.budget} mark=${past ? 0 : r.expected / r.budget} state=${r.state} label=${`${r.category}已花 ${pct(r.spent / r.budget)}`} /></button><${IconButton} icon="edit" label=${`改${r.category}的额度`} onClick=${() => openBudget(r, month)} /></li>`)}</ul>
      ${others.length > 0 && html`<div class="bd-others"><span class="muted">没设额度的支出：</span>${others.map(c => html`<button key=${c.category} type="button" class="link" onClick=${() => openBudget({ category: c.category }, month)}>${c.category} ${fmt.num(c.amount, 0)}</button>`)}</div>`}
      <div class="row"><${Button} size="sm" icon="edit" onClick=${() => openBudget({ category: TOTAL }, month)}>${rows.some(r => r.category === TOTAL) ? '改总预算' : '定总预算'}<//></div><//>
    ${!past && html`<${Suggest} L=${L} budgets=${budgets} month=${month} />`}
    <${HalfYear} L=${L} budgets=${budgets} month=${month} />
    <div class="grid g2"><${Split} L=${L} month=${month} /><${Less} L=${L} month=${month} /></div>`}<//>`;
}
