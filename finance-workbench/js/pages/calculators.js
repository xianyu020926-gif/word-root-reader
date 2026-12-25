// 计算器合集。清单与算法在 calculators/ 下，这里只负责表单和展示。
import { html, useEffect, useMemo, useState } from '../vendor/preact.js';
import { Button, DateInput, Field, Input, Note, Page, Select, Stats, Table, Textarea, useLocal } from '../ui/kit.js';
import { Num } from '../ui/num.js';
import { LineChart } from '../charts/basic.js';
import { platform } from '../core/platform.js';
import { go } from '../core/router.js';
import { CALCS, GROUPS, defaults } from './calculators/list.js';

export default function Calculators({ params }) {
  const [id, setId] = useLocal('calc.id', 'compound');
  const [q, setQ] = useState('');
  useEffect(() => { if (CALCS.some(c => c.id === params.calc)) setId(params.calc); }, [params]);
  const calc = CALCS.find(c => c.id === id) ?? CALCS[0];
  const k = q.trim().toLowerCase();
  const groups = GROUPS.map(g => ({ ...g, items: g.items.filter(c => !k || `${c.name}${c.desc}${c.id}`.toLowerCase().includes(k)) })).filter(g => g.items.length);
  return html`<${Page} title="计算器" desc=${`${CALCS.length} 个常用计算，输入会自动保存。`}>
    <div class="ca">
      <nav class="ca-nav" aria-label="计算器列表">
        <${Input} type="search" label="查找计算器" placeholder="查找" value=${q} onInput=${setQ} />
        <div class="ca-pick"><${Select} label="选择计算器" value=${calc.id} onChange=${setId} options=${CALCS.map(c => ({ value: c.id, label: `${c.group}：${c.name}` }))} /></div>
        <div class="ca-list">${groups.map(g => html`<section key=${g.name}><h3>${g.name}</h3>${g.items.map(c => html`<button type="button" key=${c.id} class=${c.id === calc.id ? 'on' : ''} aria-current=${c.id === calc.id ? 'true' : undefined} onClick=${() => setId(c.id)}>${c.name}</button>`)}</section>`)}${!groups.length && html`<p class="muted small">没有找到。</p>`}</div>
      </nav>
      <${Calc} key=${calc.id} calc=${calc} />
    </div>
    <p class="small muted">更专门的计算：<button type="button" class="link" onClick=${() => go('loans')}>贷款</button>、<button type="button" class="link" onClick=${() => go('tax')}>个税</button>、<button type="button" class="link" onClick=${() => go('goals')}>退休与定投</button>、<button type="button" class="link" onClick=${() => go('bonds')}>债券</button>、<button type="button" class="link" onClick=${() => go('forex')}>外汇</button>、<button type="button" class="link" onClick=${() => go('options')}>期权</button>。</p>
  <//>`;
}
function Calc({ calc }) {
  const base = useMemo(() => defaults(calc), [calc]);
  const [saved, set] = useLocal(`calc.${calc.id}`, {});
  const v = { ...base, ...saved };
  const r = useMemo(() => { try { return calc.run(v); } catch (e) { console.error(e); return { error: '这些数字算不出结果，请检查输入。' }; } }, [calc, saved]);
  const put = (key, x) => set({ ...saved, [key]: x });
  const summary = () => [calc.name, ...calc.fields.filter(f => f.type !== 'text').map(f => `${f.label}：${f.type === 'select' ? f.options.find(o => o.value === v[f.k])?.label : f.pct ? `${+(v[f.k] * 100).toFixed(4)}%` : v[f.k]}`), '', ...r.stats.map(s => `${s[0]}：${s[1]}`)].join('\n');
  return html`<section class="ca-main">
    <div class="spread"><div><h2>${calc.name}</h2><p class="muted small">${calc.desc}</p></div><div class="row">${Object.keys(saved).length > 0 && html`<${Button} size="sm" onClick=${() => set({})}>恢复默认<//>`}${r.stats && html`<${Button} size="sm" icon="copy" onClick=${() => platform.copy(r.copy ?? summary())}>${r.copy ? '复制大写' : '复制结果'}<//>`}</div></div>
    <div class="form">${calc.fields.map(f => (f.type === 'num' ? html`<${Num} key=${f.k} ...${{ label: f.label, hint: f.hint, pct: f.pct, suffix: f.suffix, min: f.min ?? 0, max: f.max, dp: f.dp }} value=${v[f.k]} onChange=${x => put(f.k, x)} />`
      : f.type === 'select' ? html`<${Field} key=${f.k} label=${f.label} hint=${f.hint}><${Select} value=${v[f.k]} onChange=${x => put(f.k, x)} options=${f.options} /><//>`
        : f.type === 'date' ? html`<${Field} key=${f.k} label=${f.label} hint=${f.hint}><${DateInput} value=${v[f.k]} onChange=${x => x && put(f.k, x)} /><//>`
          : html`<div class="ca-wide" key=${f.k}><${Field} label=${f.label} hint=${f.hint}><${Textarea} rows=${f.rows} value=${v[f.k]} onInput=${x => put(f.k, x)} /><//></div>`))}</div>
    ${r.error ? html`<${Note} tone="warn">${r.error}<//>` : html`
      <${Stats} items=${r.stats.map(([label, value, hint]) => ({ label, value, hint }))} />
      ${r.note && html`<${Note}>${r.note}<//>`}
      ${r.chart && html`<${LineChart} height=${260} ...${r.chart} />`}
      ${r.table && html`<${Table} rows=${r.table.rows} rowKey=${(_, i) => i} columns=${r.table.cols.map((label, i) => ({ key: String(i), label, align: i ? 'r' : undefined, render: row => row[i] }))} />`}`}
  </section>`;
}
