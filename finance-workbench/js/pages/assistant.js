// AI 分析师：多会话问答，可勾选附带哪些数据。没有 AI 时可以复制整理好的问题和数据，粘到别处用。
import { html, useEffect, useMemo, useRef, useState } from '../vendor/preact.js';
import { Button, DemoNote, Icon, IconButton, Input, Menu, Note, Page, Switch, SymbolPicker, promptBox, textBox, toast, useLocal } from '../ui/kit.js';
import { Markdown } from '../ui/ai.js';
import { SYSTEM, chatToMarkdown, history, offlinePrompt, titleOf, trimChat, withData } from '../lib/assistant.js';
import { store, useCollection } from '../core/store.js';
import { platform, usePlatform } from '../core/platform.js';
import { market } from '../core/market.js';
import { go } from '../core/router.js';
import { fmt, uid } from '../core/format.js';
import { SOURCES, collect } from './assistant/context.js';

const nameOf = s => market.get(s)?.name ?? s;
const COARSE = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
const kilo = n => (n < 1000 ? `${n} 字` : `${(n / 1000).toFixed(1)} 千字`);

function Bubble({ m, last, busy, onRetry, onEdit }) {
  if (m.role === 'user') return html`<div class="as-me"><p>${m.content}</p><small>${m.used?.length ? `附带：${m.used.join('、')}` : '没有附带数据'}${last || busy ? '' : html` <button type="button" class="link" onClick=${onEdit}>再问一次</button>`}</small></div>`;
  const save = () => { const id = uid('n'), now = Date.now(); store.put('notes', { id, title: titleOf(m.ask || 'AI 分析师的回答'), body: `${m.content}\n\n> AI 生成，${fmt.date(now)}`, tags: ['AI'], symbols: m.symbols ?? [], pinned: false, createdAt: now, updatedAt: now }); toast('已存为笔记', { action: '打开', onAction: () => go('notes', { id }) }); };
  return html`<div class="as-ai">${m.content ? html`<${Markdown} text=${m.content} />` : busy && html`<p class="muted ai-wait">正在分析…</p>`}
    ${m.error && html`<${Note} tone="warn">${m.error}<//>`}
    ${m.sources?.length > 0 && html`<div class="ai-src"><strong>来源</strong>${m.sources.map(s => html`<a key=${s.url} href=${s.url} target="_blank" rel="noopener noreferrer">${s.title || s.url}</a>`)}</div>`}
    ${!busy && html`<div class="as-act">${m.content && html`<${Button} size="sm" kind="ghost" icon="copy" onClick=${async () => (await platform.copy(m.content)) && toast('已复制')}>复制<//><${Button} size="sm" kind="ghost" icon="note" onClick=${save}>存为笔记<//>`}${last && html`<${Button} size="sm" kind="ghost" icon="refresh" onClick=${onRetry}>重新回答<//>`}</div>`}</div>`;
}

export default function Assistant({ params }) {
  const chats = useCollection('chats'), { ai, search, kind } = usePlatform();
  const [id, setId] = useLocal('as-chat', ''), [text, setText] = useLocal('as-draft', ''), [ctx, setCtx] = useLocal('as-ctx', { sources: ['portfolio'], symbols: [] }), [web, setWeb] = useLocal('as-web', false), [live, setLive] = useState(null), [adding, setAdding] = useState(false), [q, setQ] = useState('');
  const ctl = useRef(null), end = useRef(), box = useRef();
  const list = useMemo(() => [...chats].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0)).filter(c => !q || `${c.title}\n${c.messages.map(m => m.content).join('\n')}`.toLowerCase().includes(q.toLowerCase())), [chats, q]);
  const chat = chats.find(c => c.id === id), msgs = [...(chat?.messages ?? []), ...(live?.chat === (chat?.id ?? id) ? [live.msg] : [])], busy = !!live;
  const avail = SOURCES.filter(s => s.has()), on = ctx.sources.filter(x => avail.some(s => s.id === x)), symbols = ctx.symbols.filter(s => market.get(s));
  const toggle = s => setCtx(c => ({ ...c, sources: c.sources.includes(s) ? c.sources.filter(x => x !== s) : [...c.sources, s] }));
  const used = [...SOURCES.filter(s => on.includes(s.id)).map(s => s.name), ...symbols.map(nameOf)];

  useEffect(() => () => ctl.current?.abort(), []);
  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest' }); }, [msgs.length, live?.msg.content.length > 0]);
  useEffect(() => {
    if (!params) return;
    if (params.symbol) setCtx(c => ({ ...c, symbols: [...new Set([params.symbol, ...c.symbols])].slice(0, 5) }));
    if (params.prompt) { setId(''); setText(params.prompt); box.current?.focus(); }
  }, [params]);

  const persist = (cid, messages, title) => store.put('chats', { ...(store.get('chats', cid) ?? { id: cid, createdAt: Date.now(), title }), messages: trimChat(messages), updatedAt: Date.now() });
  const ask = async (question, base = chat?.messages ?? [], c = { sources: on, symbols }) => {
    const cid = chat?.id ?? uid('c'), usedNow = [...SOURCES.filter(s => c.sources.includes(s.id)).map(s => s.name), ...c.symbols.map(nameOf)];
    const mine = { role: 'user', content: question, used: usedNow, ctx: c, t: Date.now() }, all = [...base, mine];
    persist(cid, all, titleOf(question));
    setId(cid); setText('');
    const blank = { role: 'assistant', content: '', ask: question, symbols: c.symbols, t: Date.now() }, stop = (ctl.current = new AbortController());
    setLive({ chat: cid, msg: blank });
    let got = '';
    const finish = extra => { persist(cid, [...all, { ...blank, content: got, ...extra }]); setLive(null); };
    try {
      const past = history(base), payload = [...past, { role: 'user', content: withData(question, collect(c)) }];
      const r = await platform.ai.ask(payload, { system: SYSTEM, signal: stop.signal, webSearch: web && search, onText: t => { got = t; if (!stop.signal.aborted) setLive({ chat: cid, msg: { ...blank, content: t } }); } });
      got = r.text;
      finish({ sources: r.sources, ...(r.truncated ? { error: '回答太长，被截断了。可以让它接着说。' } : {}) });
    } catch (e) { got = e.partial || got; finish(e.code === 'aborted' ? (got ? {} : { error: '已停止' }) : { error: e.message }); }
  };
  const send = () => { const t = text.trim(); if (!t || busy) return; if (!ai) return copyOut(t); ask(t); };
  const copyOut = async t => (await platform.copy(offlinePrompt(t, collect({ sources: on, symbols })))) && toast('已复制问题和数据，可以粘到任何 AI 对话里');
  const retry = () => { const m = chat.messages, i = m.findLastIndex(x => x.role === 'user'); ask(m[i].content, m.slice(0, i), m[i].ctx); };
  const remove = c => { const undo = store.remove('chats', c.id); if (c.id === id) setId(''); toast('已删除对话', { action: '撤销', onAction: undo }); };
  const rename = async c => { const title = await promptBox({ title: '改名', label: '对话名称', value: c.title }); if (title) store.patch('chats', c.id, { title }); };
  const suggest = s => { const c = { sources: [s.id], symbols: [] }; setCtx(c); return s.text; };
  const asks = avail.flatMap(s => s.asks.map(t => ({ id: s.id, icon: s.icon, text: t }))).slice(0, 9);
  const preview = () => { const d = withData('', collect({ sources: on, symbols })).trim(); textBox({ title: '会一起发送的数据', desc: d ? `共 ${kilo(d.length)}。每次提问都按当时的数字重新整理。` : '没有勾选数据，只会发送你的问题。', text: d || '（无）' }); };
  const actions = c => [{ label: '改名', icon: 'edit', onClick: () => rename(c) }, { label: '导出 Markdown', icon: 'download', onClick: () => platform.saveFile(`${c.title.replace(/[\\/:*?"<>|]/g, ' ')}.md`, chatToMarkdown(c), 'text/markdown') }, { label: '删除', icon: 'trash', danger: true, onClick: () => remove(c) }];
  const item = c => html`<li key=${c.id} class=${c.id === id ? 'on' : ''}><button type="button" aria-current=${c.id === id ? 'true' : undefined} onClick=${() => setId(c.id)}><span>${c.title}</span><small>${fmt.date(c.updatedAt)}</small></button><${Menu} label=${`${c.title} 的操作`} size="sm" items=${actions(c)} /></li>`;

  return html`<${Page} title="AI 分析师" actions=${html`${list.length > 0 && html`<span class="as-hist"><${Menu} label="历史对话" icon="clock" kind="default" items=${list.slice(0, 20).map(c => ({ label: c.title, onClick: () => setId(c.id) }))} /></span>`}<${Button} icon="plus" disabled=${!chat} onClick=${() => { setId(''); box.current?.focus(); }}>新对话<//>`}>
    <${DemoNote} names=${['transactions', 'entries']} />
    ${!ai && html`<${Note}>这里没有连接 AI。写好问题后点「复制问题和数据」，粘到任何 AI 对话里都能用；本机运行时，可在「偏好设置」填入 DeepSeek 密钥后直接提问。<//>`}
    <div class=${`as-main${chats.length ? '' : ' solo'}`}>
      ${chats.length > 0 && html`<nav class="as-side" aria-label="历史对话">${chats.length > 5 && html`<${Input} type="search" value=${q} onInput=${setQ} label="搜索对话" placeholder="搜索对话" />`}<ul>${list.map(item)}</ul></nav>`}
      <div class="as-chat">
        <div class="as-log" role="log" aria-live="polite" aria-busy=${busy}>
          ${msgs.map((m, i) => html`<${Bubble} key=${i} m=${m} last=${i === msgs.length - 1} busy=${busy && i === msgs.length - 1} onRetry=${retry} onEdit=${() => { setText(m.content); if (m.ctx) setCtx(m.ctx); box.current?.focus(); }} />`)}
          ${!msgs.length && html`<div class="as-start"><h2>可以这样问</h2><ul>${asks.map(s => html`<li key=${s.text}><button type="button" onClick=${() => { const t = suggest(s); if (ai) ask(t, [], { sources: [s.id], symbols: [] }); else setText(t); }}><${Icon} name=${s.icon} size=${17} /><span>${s.text}</span></button></li>`)}</ul></div>`}
          <span ref=${end}></span>
        </div>
        <form class="as-box" onSubmit=${e => { e.preventDefault(); send(); }}>
          <div class="as-ctx" role="group" aria-label="附带的数据">${avail.map(s => html`<button key=${s.id} type="button" aria-pressed=${on.includes(s.id)} onClick=${() => toggle(s.id)}>${s.name}</button>`)}
            ${symbols.map(s => html`<span class="as-sym" key=${s}>${nameOf(s)}<${IconButton} icon="x" size=${13} label=${`移除 ${nameOf(s)}`} onClick=${() => setCtx(c => ({ ...c, symbols: c.symbols.filter(x => x !== s) }))} /></span>`)}
            ${symbols.length < 5 && html`<button type="button" aria-expanded=${adding} onClick=${() => setAdding(!adding)}><${Icon} name="plus" size=${13} />标的</button>`}</div>
          ${adding && html`<${SymbolPicker} autoFocus value="" label="附带标的" onChange=${s => { setAdding(false); if (s) setCtx(c => ({ ...c, symbols: [...new Set([...c.symbols, s])] })); }} />`}
          <textarea ref=${box} rows="2" value=${text} aria-label="问题" placeholder=${used.length ? `关于${used.slice(0, 2).join('和')}，想问什么` : '想问什么'} onInput=${e => setText(e.currentTarget.value)} onKeyDown=${e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !COARSE) { e.preventDefault(); send(); } }}></textarea>
          <div class="as-foot"><button type="button" class="link small" onClick=${preview}>看看会发送什么</button>${ai && search && html`<${Switch} checked=${web} onChange=${setWeb} label="联网搜索" />`}
            ${busy ? html`<${Button} icon="stop" onClick=${() => ctl.current?.abort()}>停止<//>` : html`<${Button} kind="primary" type="submit" icon=${ai ? 'send' : 'copy'} disabled=${!text.trim()}>${ai ? '发送' : '复制问题和数据'}<//>`}</div>
        </form>
        <p class="small muted">${ai ? `问题和勾选的数据会发给 ${kind === 'local' ? 'DeepSeek' : 'Claude'}。回答由 AI 生成，可能有误，不构成投资建议。` : '回答由你使用的 AI 生成，不构成投资建议。'}</p>
      </div>
    </div>
  <//>`;
}
