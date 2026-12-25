// 预算页的几块：改额度、建议、近半年、收入三分法、少花一点。
import { html, useMemo, useState } from '../../vendor/preact.js';
import { Button, Disclosure, Field, NumInput, Panel, Seg, Select, Slider, Stats, Table, openModal, toast, useLocal } from '../../ui/kit.js';
import { store, useCollection, useDoc } from '../../core/store.js';
import { fx } from '../../core/fx.js';
import { fmt, uid } from '../../core/format.js';
import { CATEGORIES, monthSummary } from '../../lib/ledger.js';
import { NEEDS, TOTAL, amountIn, shiftMonth, splitIncome, suggestBudgets, whatIf, withAmount } from '../../lib/budget.js';
import { plain, useLedger } from '../ledger/shared.js';

const spentIn = (L, m, category) => { const s = monthSummary(L.entries, m, L.convert); return category === TOTAL ? s.expense : s.byCategory.find(c => c.category === category)?.amount ?? 0; };
export const Bar = ({ value, mark, state, label }) => html`<span class=${`bd-bar ${state ?? ''}`} role="img" aria-label=${label}><i style=${`width:${Math.min(1, Math.max(0, value || 0)) * 100}%`}></i>${mark > 0 && mark < 1 && html`<b style=${`left:${mark * 100}%`}></b>`}</span>`;

/** 改额度：从 month 起生效，之前的月份保持原样 */
export const openBudget = (init, month) => openModal(({ close }) => html`<${BudgetForm} init=${init} month=${month} close=${close} />`, { title: init.category ? `${init.category}的预算` : '加一项预算', width: 440 });
function BudgetForm({ init, month, close }) {
  const L = useLedger(), budgets = useCollection('budgets'), free = [TOTAL, ...CATEGORIES.expense.map(c => c.name)].filter(c => !budgets.some(b => b.category === c));
  const [category, setCategory] = useState(init.category ?? free[0]), old = budgets.find(b => b.category === category), ccy = old?.currency ?? L.base, [x, setX] = useState(old ? amountIn(old, month) : NaN), [tried, setTried] = useState(false);
  const back = n => spentIn(L, shiftMonth(month, -n), category), last = back(1), avg = (last + back(2) + back(3)) / 3, before = old ? amountIn(old, shiftMonth(month, -1)) : NaN;
  const fill = (label, v, exact) => v > 0 && html`<${Button} size="sm" onClick=${() => setX(exact ? v : Math.round(fx.convert(v, L.base, ccy)))}>${label} ${fmt.num(exact ? v : fx.convert(v, L.base, ccy), 0)}<//>`;
  const save = e => {
    e.preventDefault();
    if (!(x > 0)) return setTried(true);
    store.put('budgets', withAmount(old ?? { id: uid('b-'), category, currency: L.base, amount: 0 }, x, month));
    toast(old ? '已改额度' : `已加上${category}预算`, { action: '撤销', onAction: () => (old ? store.put('budgets', old) : store.remove('budgets', store.all('budgets').find(b => b.category === category)?.id)) });
    close();
  };
  return html`<form class="lg-form" onSubmit=${save}>
    ${!init.category && html`<${Field} label="给哪一项"><${Select} value=${category} onChange=${setCategory} options=${free} /><//>`}
    <${Field} label="每月额度" error=${tried && !(x > 0) && '填一个大于 0 的数'} hint=${`从 ${fmt.month(month)}起一直沿用，之前的月份不变`}><${NumInput} autofocus value=${x} min=${0} step=${50} suffix=${ccy} onChange=${setX} /><//>
    <div class="row">${fill('上月额度', before, true)}${fill('上月花了', last)}${fill('3 个月平均', avg)}</div>
    <div class="dlg-f lg-foot">${old && html`<${Button} kind="danger" onClick=${() => { toast(`已删除${category}预算`, { action: '撤销', onAction: store.remove('budgets', old.id) }); close(); }}>删除<//>`}<${Button} onClick=${() => close()}>取消<//><${Button} kind="primary" type="submit">保存<//></div></form>`;
}

export function Suggest({ L, budgets, month }) {
  const list = useMemo(() => suggestBudgets({ budgets, entries: L.entries, month, convert: L.convert }).filter(s => s.off), [L, budgets, month]);
  const adopt = items => {
    const olds = items.map(s => budgets.find(b => b.id === s.id)).filter(Boolean), made = [];
    for (const s of items) {
      const b = budgets.find(k => k.id === s.id), saved = store.put('budgets', withAmount(b ?? { id: uid('b-'), category: s.category, currency: L.base, amount: 0 }, Math.round(fx.convert(s.suggest, L.base, b?.currency ?? L.base)), month));
      if (!b) made.push(saved.id);
    }
    toast(items.length > 1 ? `已采用 ${items.length} 项建议` : `${items[0].category}额度已定为 ${fmt.num(items[0].suggest, 0)}`, { action: '撤销', onAction: () => { store.remove('budgets', made); store.putMany('budgets', olds); } });
  };
  if (!list.length) return null;
  return html`<${Panel} title="建议额度" sub="按前 3 个月的平均支出取整；只列出没设额度，或和实际差两成以上的" actions=${list.length > 1 && html`<${Button} size="sm" onClick=${() => adopt(list)}>全部采用<//>`}>
    <${Table} rows=${list} rowKey=${s => s.category} columns=${[{ key: 'category', label: '分类' }, { key: 'avg', label: '月均支出', align: 'r', render: s => fmt.num(s.avg, 0) }, { key: 'budget', label: '现在', align: 'r', hideSm: true, render: s => (Number.isFinite(s.budget) ? fmt.num(s.budget, 0) : '没设') }, { key: 'suggest', label: '建议', align: 'r', render: s => html`<strong>${fmt.num(s.suggest, 0)}</strong>` }, { key: 'act', label: '', align: 'r', render: s => html`<${Button} size="sm" onClick=${() => adopt([s])}>采用<//>` }]} /><//>`;
}

export function HalfYear({ L, budgets, month }) {
  const data = useMemo(() => {
    const months = Array.from({ length: 6 }, (_, i) => shiftMonth(month, i - 5));
    return { months, rows: budgets.map(b => { const cells = months.map(m => ({ spent: spentIn(L, m, b.category), limit: L.convert(amountIn(b, m), b.currency) })), past = cells.slice(0, -1).filter(c => c.spent); return { id: b.id, category: b.category, cells, avg: past.length ? past.reduce((s, c) => s + c.spent, 0) / past.length : NaN, over: cells.filter(c => c.spent > c.limit + 0.005).length }; }).sort((a, b) => (b.category === TOTAL) - (a.category === TOTAL) || b.avg - a.avg) };
  }, [L, budgets, month]);
  return html`<${Panel} title="近 6 个月" sub="加粗的月份超过了当时的额度"><${Table} rows=${data.rows} rowKey=${r => r.id} columns=${[{ key: 'category', label: '分类' },
    ...data.months.map((m, i) => ({ key: m, label: `${+m.slice(5)} 月`, align: 'r', hideSm: i < 3, render: r => { const c = r.cells[i]; return html`<span class=${c.spent > c.limit + 0.005 ? 'bd-hot' : ''} title=${`额度 ${plain(c.limit, L.base)}`}>${fmt.num(c.spent, 0)}</span>`; } })),
    { key: 'avg', label: '前几月平均', align: 'r', hideSm: true, render: r => fmt.num(r.avg, 0) }, { key: 'over', label: '超支', align: 'r', render: r => (r.over ? `${r.over} 次` : '—') }]} /><//>`;
}

const PART = [['need', '需要', 0.5, '房租、吃饭、交通这类省不掉的'], ['want', '想要', 0.3, '购物、娱乐、旅行'], ['save', '储蓄', 0.2, '没花掉的收入，加上归到储蓄的分类']], OPTS = { needs: {} };
export function Split({ L, month }) {
  const [opts, set] = useDoc('budget', OPTS), [span, setSpan] = useLocal('budget.span', '3'), map = { ...NEEDS, ...opts.needs }, months = span === '3' ? [1, 2, 3].map(n => shiftMonth(month, -n)) : [month];
  const s = useMemo(() => splitIncome(months.map(m => monthSummary(L.entries, m, L.convert)), map), [L, month, span, opts.needs]);
  return html`<${Panel} title="50 / 30 / 20 检查" sub="一条常用的参考：收入的一半用于需要，三成用于想要，两成存下来" actions=${html`<${Seg} label="统计范围" items=${[{ id: '3', label: '前 3 个月' }, { id: '1', label: '当月' }]} value=${span} onChange=${setSpan} />`}>
    ${s.income > 0 ? html`<ul class="lg-list">${PART.map(([k, name, goal, hint], i) => { const v = s.ratio[k], off = k === 'save' ? v < goal - 0.005 : v > goal + 0.005; return html`<li class="bd-part" key=${k}><span><b>${name}</b><small>${hint}</small></span><${Bar} value=${v} mark=${goal} state=${`p${i}`} label=${`${name} ${fmt.pct(v, 0)}，参考 ${fmt.pct(goal, 0)}`} />
      <span class="num"><b>${fmt.pct(v, 0)}</b><small>${off ? `比参考${v > goal ? '多' : '少'} ${fmt.money(Math.abs(v - goal) * s.income / months.length, L.base, 0)}/月` : '在参考范围内'}</small></span></li>`; })}</ul>`
      : html`<p class="muted">这段时间没有收入记录，算不出比例。</p>`}
    <${Disclosure} title="改哪些算需要、哪些算想要"><div class="bd-map">${CATEGORIES.expense.map(c => html`<${Field} key=${c.name} label=${c.name}><${Seg} label=${c.name} items=${PART.map(([id, label]) => ({ id, label }))} value=${map[c.name] ?? 'want'} onChange=${v => set({ needs: { ...opts.needs, [c.name]: v } })} /><//>`)}</div><//><//>`;
}

export function Less({ L, month }) {
  const [x, setX] = useLocal('budget.less', 300), [rate, setRate] = useLocal('budget.rate', 0.03), avg = useMemo(() => [1, 2, 3].reduce((s, n) => s + spentIn(L, shiftMonth(month, -n), TOTAL), 0) / 3, [L, month]);
  const top = Math.max(500, Math.ceil((avg || 5000) * 0.4 / 500) * 500), w = whatIf(x, rate || 0), money = v => fmt.money(v, L.base, 0);
  return html`<${Panel} title="如果每月少花一点"><div class="bd-less"><${Field} label=${`每月少花 ${money(x)}`} hint=${avg > 0 ? `约为平时支出的 ${fmt.pct(x / avg, 0)}` : ''}><${Slider} label="每月少花" min=${0} max=${top} step=${50} value=${Math.min(x, top)} onChange=${setX} fmt=${money} /><//><${Field} label="存起来的年化收益"><${NumInput} pct value=${rate} min=${0} max=${0.2} step=${0.005} onChange=${setRate} /><//></div>
    <${Stats} items=${[{ label: '一年省下', value: money(w.year) }, { label: '五年省下', value: money(w.five) }, { label: `按 ${fmt.trim((rate || 0) * 100, 2)}% 存着，五年后`, value: money(w.grown), hint: '收益率是假设' }]} /><//>`;
}
