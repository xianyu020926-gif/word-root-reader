// 公式策略编辑器：着色输入、即时校验、插入函数、示例、AI 代写。
import { html, useRef, useState } from '../../vendor/preact.js';
import { Button, Disclosure, Field, Input, Note, Seg, Textarea, cx, openModal, toast } from '../../ui/kit.js';
import { platform, usePlatform } from '../../core/platform.js';
import { DSL_DOC } from '../../lib/backtest.js';
import { EXAMPLES, checkRule, lex, partsOf, sampleOf } from '../../lib/backtest-page-rules.js';

export const PART_NAME = { entry: '买入条件', exit: '卖出条件', shortEntry: '做空条件', shortExit: '平空条件', target: '目标仓位' };

function CodeBox({ part, value, onInput, onFocus }) {
  const check = checkRule(value, part !== 'target');
  return html`<${Field} label=${PART_NAME[part]} error=${check.error} hint=${part === 'target' ? '−1 到 1 的数；写条件时，成立为满仓' : ''}>
    <div class=${cx('bt-code', check.error && 'bad')}>
      <pre aria-hidden="true">${lex(value).map((t, i) => html`<span key=${i} class=${cx(`k-${t.kind}`, check.error && t.pos <= check.pos && check.pos < t.pos + t.text.length && 'err')}>${t.text}</span>`)}${'\n'}</pre>
      <textarea spellcheck=${false} autocapitalize="off" autocomplete="off" aria-label=${PART_NAME[part]} aria-invalid=${!!check.error} value=${value}
        onInput=${e => onInput(e.currentTarget.value)} onFocus=${e => onFocus(part, e.currentTarget)}></textarea>
    </div>
  <//>`;
}

export function FormulaEditor({ set, change }) {
  const parts = partsOf(set.kind).filter(p => set.short || !p.startsWith('short'));
  const focus = useRef({});
  const setPart = (part, text) => change({ code: { ...set.code, [part]: text } });
  const insert = text => {
    const part = parts.includes(focus.current.part) ? focus.current.part : parts[0], el = focus.current.el, cur = set.code[part] ?? '';
    const own = part === focus.current.part && el, a = own ? el.selectionStart : cur.length, b = own ? el.selectionEnd : a;
    setPart(part, cur.slice(0, a) + text + cur.slice(b));
    requestAnimationFrame(() => { if (own) { el.focus(); el.setSelectionRange(a + text.length, a + text.length); } });
  };
  const load = (code, kind = 'rules', short) => change({ mode: 'formula', kind, code: { ...set.code, ...(kind === 'target' ? {} : { shortEntry: '', shortExit: '' }), ...code }, ...(short ? { short: true } : {}) });
  return html`
    <${Seg} label="写法" value=${set.kind} onChange=${kind => change({ kind })} items=${[{ id: 'rules', label: '买卖条件' }, { id: 'target', label: '目标仓位' }]} />
    ${parts.map(p => html`<${CodeBox} key=${p} part=${p} value=${set.code[p] ?? ''} onInput=${t => setPart(p, t)} onFocus=${(part, el) => { focus.current = { part, el }; }} />`)}
    <div class="row">
      <${Button} size="sm" icon="plus" onClick=${() => openModal(({ close }) => html`<${Functions} onPick=${t => { close(); insert(t); }} />`, { title: '插入函数', width: 620 })}>插入函数<//>
      <${Button} size="sm" icon="book" onClick=${() => openModal(({ close }) => html`<${Examples} onPick=${e => { close(); load(e.code, e.kind, e.short); toast(`已载入「${e.name}」`); }} />`, { title: '示例公式', width: 620 })}>示例<//>
    </div>
    <${AiWrite} onUse=${load} />`;
}

function Functions({ onPick }) {
  const [q, setQ] = useState('');
  const word = q.trim().toLowerCase(), list = DSL_DOC.filter(d => `${d.name}${d.sig}${d.desc}`.toLowerCase().includes(word)).sort((a, b) => b.name.startsWith(word) - a.name.startsWith(word));
  return html`<div class="stack"><${Input} value=${q} onInput=${setQ} label="搜索函数" placeholder="搜索：均线、突破、成交量…" autofocus />
    <div class="bt-list">${list.map(d => html`<button key=${d.name} type="button" disabled=${!sampleOf(d)} onClick=${() => onPick(sampleOf(d))}><code>${d.sig}</code><small>${d.desc}</small></button>`)}</div>
    ${!list.length && html`<p class="muted">没有找到。</p>`}</div>`;
}
const Formula = ({ code }) => Object.entries(code).filter(([, t]) => t).map(([k, t]) => html`<small key=${k}>${PART_NAME[k]}：<code>${t}</code></small>`);
const Examples = ({ onPick }) => html`<div class="bt-list">${EXAMPLES.map(e => html`<button key=${e.name} type="button" onClick=${() => onPick(e)}><strong>${e.name}</strong><${Formula} code=${e.code} /></button>`)}</div>`;

/* ---------- AI 代写 ---------- */
const SYSTEM = `你把用户的交易想法改写成回测公式，只能使用下面列出的数据和函数：
${DSL_DOC.map(d => `${d.sig}：${d.desc}`).join('\n')}
返回 JSON：{"kind":"rules","entry":"买入条件","exit":"卖出条件","shortEntry":"做空条件，没有就留空","shortExit":"平空条件，没有就留空","note":"一句话说明你做的假设"}
按仓位比例表达的想法返回 {"kind":"target","target":"-1 到 1 的表达式","note":"…"}。
条件必须是判断式。突破要和上一根的高低点比较。新闻、财务、持仓天数、成本价等公式里没有的东西不要硬凑，在 note 里说明。只输出 JSON。`;
const verify = r => {
  const kind = r?.kind === 'target' ? 'target' : 'rules', code = Object.fromEntries(partsOf(kind).map(k => [k, String(r?.[k] ?? '')]));
  const errors = partsOf(kind).map(k => [k, checkRule(code[k], kind === 'rules').error]).filter(x => x[1]).map(([k, e]) => `${PART_NAME[k]}：${e}`);
  if (!code.entry && !code.shortEntry && !code.target) errors.push('没有给出买入条件');
  return { kind, code, errors, note: String(r?.note ?? '') };
};
function AiWrite({ onUse }) {
  const { ai } = usePlatform();
  const [text, setText] = useState(''), [busy, setBusy] = useState(false), [draft, setDraft] = useState(null);
  if (!ai) return null;
  const write = async () => {
    setBusy(true);
    setDraft(null);
    try {
      let r = verify(await platform.ai.json(text, { system: SYSTEM }));
      if (r.errors.length) r = verify(await platform.ai.json(`${text}\n\n你上次写的公式有错，请改正：\n${JSON.stringify(r.code)}\n${r.errors.join('\n')}`, { system: SYSTEM }));
      setDraft(r);
    } catch (e) {
      toast(e.message, { tone: 'warn' });
    }
    setBusy(false);
  };
  return html`<${Disclosure} title="用一句话描述，让 AI 写公式"><div class="stack">
    <${Textarea} rows=${3} label="交易想法" value=${text} onInput=${setText} placeholder="例如：站上年线，且跌到布林带下轨时买，涨回中轨卖" />
    <div><${Button} size="sm" icon="spark" disabled=${busy || !text.trim()} onClick=${write}>${busy ? '正在写…' : '写成公式'}<//></div>
    ${draft && html`<div class="bt-draft"><${Formula} code=${draft.code} />${draft.note && html`<p class="small muted">${draft.note}</p>`}
      ${draft.errors.length > 0 && html`<${Note} tone="warn">${draft.errors.join('；')}<//>`}
      <div><${Button} size="sm" kind=${draft.errors.length ? 'default' : 'primary'} onClick=${() => { onUse(draft.code, draft.kind, !!draft.code.shortEntry); setDraft(null); }}>${draft.errors.length ? '载入后自己改' : '使用这组公式'}<//></div></div>`}
  </div><//>`;
}
