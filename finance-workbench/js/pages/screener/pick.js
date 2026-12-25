// 弹窗：选字段、选选项、用一句话描述条件。
import { html, useEffect, useRef, useState } from '../../vendor/preact.js';
import { Button, Check, Field, Input, Note, Textarea, openModal } from '../../ui/kit.js';
import { platform } from '../../core/platform.js';
import { SECTORS } from '../../core/market.js';
import { CATEGORIES, FIELDS } from '../../lib/screener-fields.js';
import { complete, describe, fieldGuide, readScreen } from '../../lib/screener.js';

const tidy = f => (f.hint ? `${f.name}：${f.hint}` : f.name);
/** 单选：点一下就返回；多选：勾好再应用 */
export function pickFields({ title, chosen = [], multi = false, fields = FIELDS, onPick }) {
  function Pick({ close }) {
    const [q, setQ] = useState('');
    const [on, setOn] = useState(chosen);
    const s = q.trim().toLowerCase();
    const hit = f => !s || `${f.name}${f.cat}${f.key}`.toLowerCase().includes(s);
    const groups = CATEGORIES.map(cat => [cat, fields.filter(f => f.cat === cat && hit(f))]).filter(g => g[1].length);
    const done = v => { onPick(v); close(); };
    return html`<div class="stack">
      <${Input} label="查找字段" value=${q} onInput=${setQ} placeholder="查找：市盈率、波动、均线…" onEnter=${() => !multi && groups[0] && done(groups[0][1][0].key)} autofocus />
      <div class="sc-pick">${groups.map(([cat, list]) => html`<section key=${cat}><h3>${cat}</h3><div>${list.map(f => (multi
        ? html`<${Check} key=${f.key} label=${f.name} checked=${on.includes(f.key)} onChange=${v => setOn(v ? [...on, f.key] : on.filter(k => k !== f.key))} />`
        : html`<button type="button" key=${f.key} title=${tidy(f)} onClick=${() => done(f.key)}>${f.name}</button>`))}</div></section>`)}
        ${!groups.length && html`<p class="muted">没有叫这个名字的字段。</p>`}</div>
      ${multi && html`<div class="dlg-f"><${Button} onClick=${() => setOn([])}>全部取消<//><${Button} kind="primary" onClick=${() => done(on)}>应用<//></div>`}
    </div>`;
  }
  openModal(Pick, { title, width: 620 });
}
export function pickOptions({ title, options, chosen, onPick }) {
  function Pick({ close }) {
    const [on, setOn] = useState(chosen);
    return html`<div class="stack">
      <div class="sc-opts">${options.map(o => html`<${Check} key=${o} label=${o} checked=${on.includes(o)} onChange=${v => setOn(v ? [...on, o] : on.filter(x => x !== o))} />`)}</div>
      <div class="dlg-f"><${Button} onClick=${() => close()}>取消<//><${Button} kind="primary" disabled=${!on.length} onClick=${() => { onPick(options.filter(o => on.includes(o))); close(); }}>选好了<//></div>
    </div>`;
  }
  openModal(Pick, { title, width: 420 });
}

const SAMPLES = ['市盈率低于 20、股息率超过 3% 的银行和公用事业', '近 20 日涨幅超过 5%，离一年高点不到一成', '利润增速 15% 以上，负债率低于五成，市值超过千亿'];
const SYSTEM = `你把用户的一句中文选股描述转换成筛选条件，只输出一个 JSON 对象，不要解释。
格式：{"join":"and","groups":[{"join":"and","rules":[{"field":"pe","op":"<=","value":20}]}],"ignored":["没法表达的部分"]}
规则：
- field、op 只能取下表列出的。每行依次是：字段 | 名称 | 单位或取值 | 可用的 op | 说明。
- op 为 between 时 value 是两个数字的数组；in、notin 时 value 是字符串数组；其余是一个数字，或 true / false。
- 百分数字段写百分数的数值，5% 写 5。市值单位是亿元人民币，"千亿"写 1000。
- 一组之内都要满足用 and，满足一个即可用 or；"A 或 B，并且 C"这类要拆成两组。
- 表里没有的概念写进 ignored，不要编造字段，也不要用别的字段凑数。

${fieldGuide(SECTORS)}`;

export function describeRules(onApply) {
  function Ask({ close }) {
    const [text, setText] = useState('');
    const [state, setState] = useState({ run: false });
    const ctl = useRef(null);
    useEffect(() => () => ctl.current?.abort(), []);
    const run = async () => {
      ctl.current?.abort();
      const c = (ctl.current = new AbortController());
      setState({ run: true });
      try {
        const raw = await platform.ai.json(text.trim(), { system: SYSTEM, signal: c.signal });
        if (c.signal.aborted) return;
        const { screen, errors } = readScreen(raw, { percent: true, options: { sector: SECTORS } });
        const skipped = (Array.isArray(raw?.ignored) ? raw.ignored : []).filter(x => typeof x === 'string').slice(0, 6).map(x => x.slice(0, 60));
        setState({ run: false, screen, missed: [...skipped, ...errors] });
      } catch (e) {
        if (!c.signal.aborted) setState({ run: false, error: e instanceof SyntaxError ? 'AI 的回答不是可用的条件，请换个说法再试' : e.message });
      }
    };
    const groups = state.screen?.groups.filter(g => g.rules.some(complete)) ?? [];
    return html`<div class="stack">
      <${Field} label="想找什么样的股票"><${Textarea} rows=${3} value=${text} onInput=${setText} placeholder=${SAMPLES[0]} autofocus /><//>
      <div class="sc-samples">${SAMPLES.map(s => html`<button type="button" class="link small" key=${s} onClick=${() => setText(s)}>${s}</button>`)}</div>
      ${state.error && html`<${Note} tone="warn">${state.error}<//>`}
      ${state.screen && html`<div class="sc-read">
        <h3>理解成这些条件</h3>
        ${groups.length ? html`<ul>${groups.map((g, i) => html`<li key=${i}>${g.rules.map(describe).map((s, k) => (k ? `，${g.join === 'or' ? '或' : '且'}${/^[A-Z\d]/.test(s) ? ' ' : ''}${s}` : s)).join('')}</li>`)}</ul>${groups.length > 1 && html`<p class="small muted">各行之间是「${state.screen.join === 'or' ? '或' : '且'}」的关系</p>`}` : html`<p class="muted">没有得到可用的条件，换个说法再试。</p>`}
        ${state.missed.length > 0 && html`<p class="small muted">没有用上：${state.missed.join('；')}</p>`}
      </div>`}
      <div class="dlg-f">
        <${Button} kind=${groups.length ? 'default' : 'primary'} icon="spark" disabled=${!text.trim() || state.run} onClick=${run}>${state.run ? '正在理解…' : groups.length ? '重新理解' : '转成条件'}<//>
        ${groups.length > 0 && html`<${Button} kind="primary" onClick=${() => { onApply(state.screen); close(); }}>用这些条件筛选<//>`}
      </div>
    </div>`;
  }
  openModal(Ask, { title: '用一句话描述条件', width: 540 });
}
