import { html, useEffect, useMemo, useState } from '../../vendor/preact.js';
import { Button, DateInput, DemoNote, Empty, Field, Input, Menu, Panel, Progress, Select, Stats, Table, openModal, promptBox, toast } from '../../ui/kit.js';
import { Num } from '../../ui/num.js';
import { LineChart } from '../../charts/basic.js';
import { grow, nper, pmt } from '../../lib/tvm.js';
import { store, useCollection } from '../../core/store.js';
import { fx } from '../../core/fx.js';
import { useWorth } from '../../core/worth.js';
import { addMonths, daysBetween, fmt, today } from '../../core/format.js';
import { averageSpend } from './shared.js';

const monthsTo = d => Math.max(0, Math.round(daysBetween(today(), d) / 30.44));
/** 一个目标的推算：按现在的存法何时到、按期完成每月要存多少 */
export function project(g) {
  const i = (1 + (g.rate || 0)) ** (1 / 12) - 1;
  const left = Math.max(0, g.target - g.saved);
  const need = left === 0 ? 0 : i ? nper(i, -(g.monthly || 0), -g.saved, g.target) : g.monthly > 0 ? left / g.monthly : NaN;
  const months = Number.isFinite(need) && need >= 0 ? Math.ceil(need) : left ? Infinity : 0;
  const n = g.deadline ? monthsTo(g.deadline) : NaN;
  const required = !left ? 0 : n > 0 ? Math.max(0, i ? -pmt(i, n, -g.saved, g.target) : left / n) : NaN;
  return { left, months, done: months === Infinity ? '' : addMonths(today(), months), required, onTrack: !left || (g.deadline ? months <= n : months < Infinity), pct: g.target ? g.saved / g.target : 0, n };
}

export function Goals({ params }) {
  const goals = useCollection('goals');
  const entries = useCollection('entries');
  const w = useWorth();
  const [pick, setPick] = useState(null);
  useEffect(() => { if (params.action === 'new') editGoal(); }, [params]);
  const base = w.base;
  const spend = useMemo(() => averageSpend(entries, base), [entries, base]);
  const liquid = (w.accounts ?? []).filter(a => ['cash', 'bank', 'wallet'].includes(a.kind)).reduce((s, a) => s + Math.max(0, a.value), 0);
  const rows = goals.map(g => ({ ...g, ...project(g) }));
  const sum = f => rows.reduce((s, g) => s + fx.convert(f(g), g.currency, base), 0);
  const cur = rows.find(g => g.id === pick) ?? rows[0];
  if (!rows.length) return html`<${Empty} icon="flag" title="还没有目标" desc="写下金额和期限，这里会算出每月该存多少。" action=${html`<${Button} kind="primary" onClick=${() => editGoal()}>新建目标<//>`} />`;
  return html`
    <${DemoNote} names=${['goals']} />
    <${Stats} items=${[
      { label: '目标合计', value: fmt.cmoney(sum(g => g.target), base) }, { label: '已经存下', value: fmt.cmoney(sum(g => g.saved), base), hint: fmt.pct(sum(g => g.saved) / sum(g => g.target), 0) },
      { label: '每月计划存', value: fmt.money(sum(g => (g.left ? g.monthly || 0 : 0)), base, 0), hint: `按期完成需要 ${fmt.money(sum(g => (Number.isFinite(g.required) ? g.required : g.left ? g.monthly || 0 : 0)), base, 0)}` },
      { label: '现金够花多久', value: spend > 0 && liquid > 0 ? `${fmt.num(liquid / spend, 1)} 个月` : '—', hint: spend > 0 ? `近一年月均支出 ${fmt.money(spend, base, 0)}` : '记账后可算出' },
    ]} />
    <${Panel} title="我的目标" actions=${html`<${Button} size="sm" kind="primary" icon="plus" onClick=${() => editGoal()}>新建目标<//>`}>
      <div class="gl-list">${rows.map(g => html`<article key=${g.id} class=${`gl-row ${g.id === cur.id ? 'on' : ''}`}>
        <button type="button" class="gl-name" aria-pressed=${g.id === cur.id} onClick=${() => setPick(g.id)}><strong>${g.name}</strong><small>${g.note}</small></button>
        <div class="gl-bar"><${Progress} value=${g.saved} max=${g.target} label=${g.name} /><span class="small">${fmt.money(g.saved, g.currency, 0)} / ${fmt.money(g.target, g.currency, 0)}，${fmt.pct(g.pct, 0)}</span></div>
        <p class="gl-say">${!g.left ? '已经达成' : g.months === Infinity ? html`<span class="warn-t">按现在的存法到不了</span>` : `照现在的存法 ${fmt.month(g.done.slice(0, 7))} 达成`}
          ${g.left > 0 && g.deadline && html`<br /><small class=${g.onTrack ? 'muted' : 'warn-t'}>${g.onTrack ? `赶得上 ${fmt.month(g.deadline.slice(0, 7))} 的期限` : `要赶上 ${fmt.month(g.deadline.slice(0, 7))}，每月需存 ${fmt.money(g.required, g.currency, 0)}`}</small>`}</p>
        <div class="row"><${Button} size="sm" onClick=${() => deposit(g)}>存一笔<//><${Menu} label="目标操作" items=${[{ label: '编辑', icon: 'edit', onClick: () => editGoal(g) }, { label: '删除', icon: 'trash', danger: true, onClick: () => toast('已删除目标', { action: '撤销', onAction: store.remove('goals', g.id) }) }]} /></div>
      </article>`)}</div>
    <//>
    <${Projection} g=${cur} />`;
}

function Projection({ g }) {
  const span = Math.min(360, Math.max(12, Number.isFinite(g.months) ? g.months + 2 : 60, Number.isFinite(g.n) ? g.n + 2 : 0));
  const line = m => grow({ initial: g.saved, monthly: m, annual: g.rate || 0, years: span / 12 }).series.map(p => p.value);
  const x = Array.from({ length: span + 1 }, (_, i) => Date.parse(`${addMonths(today(), i)}T00:00:00Z`));
  const alt = Number.isFinite(g.required) && g.required > (g.monthly || 0) ? g.required : (g.monthly || 0) * 1.2;
  return html`<${Panel} title=${`${g.name}：未来余额`} sub=${`假设年化收益 ${fmt.pct(g.rate || 0, 1)}，不保证实现`}>
    <${LineChart} height=${260} x=${x} xType="date" yFmt=${v => fmt.cmoney(v, g.currency)} zero refs=${[{ y: g.target, label: '目标' }, ...(g.deadline ? [{ x: Date.parse(`${g.deadline}T00:00:00Z`), label: '期限' }] : [])]}
      series=${[{ name: `每月存 ${fmt.money(g.monthly || 0, g.currency, 0)}`, values: line(g.monthly || 0) }, { name: `每月存 ${fmt.money(alt, g.currency, 0)}`, values: line(alt), dash: true, color: 'var(--c2)' }]} />
  <//>`;
}

async function deposit(g) {
  const v = await promptBox({ title: `往「${g.name}」存一笔`, label: `金额（${g.currency}），取出填负数`, value: String(g.monthly || '') });
  const x = Number(String(v ?? '').replace(/[,，\s]/g, ''));
  if (v == null) return;
  if (!Number.isFinite(x) || x === 0) return toast('请填写数字金额', { tone: 'warn' });
  const saved = +(g.saved + x).toFixed(2);
  store.patch('goals', g.id, { saved });
  toast(saved >= g.target ? `「${g.name}」已达成` : `已记入 ${fmt.money(x, g.currency)}`, { action: '撤销', onAction: () => store.patch('goals', g.id, { saved: g.saved }) });
}

export function editGoal(preset = {}) {
  function Form({ close }) {
    const [v, set] = useState({ name: '', target: 50000, saved: 0, currency: store.getDoc('prefs').currency ?? 'CNY', deadline: addMonths(today(), 24), monthly: 2000, rate: 0.02, note: '', ...preset });
    const put = x => set(s => ({ ...s, ...x }));
    const p = project(v);
    const save = e => {
      e.preventDefault();
      if (!v.name.trim()) return toast('给目标起个名字', { tone: 'warn' });
      const { left: _l, months: _m, done: _d, required: _r, onTrack: _o, pct: _p, n: _n, demo: _x, ...rest } = v;
      store.put('goals', { ...rest, name: v.name.trim() });
      toast(preset.id ? '目标已更新' : '目标已建立');
      close();
    };
    return html`<form class="stack" onSubmit=${save}>
      <${Field} label="名称"><${Input} value=${v.name} onInput=${name => put({ name })} placeholder="例如：买车首付" maxlength="40" autofocus /><//>
      <div class="form"><${Num} label="目标金额" value=${v.target} min=${1} onChange=${target => put({ target })} /><${Field} label="币种"><${Select} value=${v.currency} onChange=${currency => put({ currency })} options=${fx.list.map(c => ({ value: c.code, label: c.code }))} /><//>
        <${Num} label="已存" value=${v.saved} onChange=${saved => put({ saved })} /><${Num} label="每月存" value=${v.monthly} onChange=${monthly => put({ monthly })} />
        <${Field} label="期限"><${DateInput} value=${v.deadline} onChange=${deadline => put({ deadline })} /><//><${Num} label="预期年化" pct max=${0.5} value=${v.rate} onChange=${rate => put({ rate })} /></div>
      <${Field} label="备注"><${Input} value=${v.note} onInput=${note => put({ note })} maxlength="80" /><//>
      <p class="muted small">${!p.left ? '已经够了。' : p.months === Infinity ? '按现在的存法到不了，请提高每月金额。' : `按这个存法 ${fmt.month(p.done.slice(0, 7))} 达成；要按期完成每月需存 ${fmt.money(p.required, v.currency, 0)}。`}</p>
      <div class="dlg-f"><${Button} onClick=${() => close()}>取消<//><${Button} kind="primary" type="submit">保存目标<//></div>
    </form>`;
  }
  openModal(Form, { title: preset.id ? '编辑目标' : '新建目标', width: 560 });
}
