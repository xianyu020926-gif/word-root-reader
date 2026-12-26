// 金融词典：中、英、日三语对照，可搜索、收藏、听发音，带自测。
import { html, useEffect, useMemo, useRef, useState } from '../vendor/preact.js';
import { Badge, Button, Empty, Field, IconButton, Input, KV, Page, Panel, Progress, Seg, Select, Stats, Tabs, cx, toast, useLocal } from '../ui/kit.js';
import { AskAI } from '../ui/ai.js';
import { useDoc } from '../core/store.js';
import { platform } from '../core/platform.js';
import { go } from '../core/router.js';
import { PAGES } from '../registry.js';
import { CATEGORIES, MODES, TERM, TERMS, lookup, makeQuiz } from '../lib/glossary.js';
import { stringify } from '../lib/csv.js';
import { fmt } from '../core/format.js';

const CAT = new Map(CATEGORIES.map(c => [c.id, c.name])), byId = new Map(PAGES.map(p => [p.id, p])), canSpeak = typeof speechSynthesis !== 'undefined' && typeof SpeechSynthesisUtterance !== 'undefined';
const speak = (text, lang) => { const u = new SpeechSynthesisUtterance(text); u.lang = lang; speechSynthesis.cancel(); speechSynthesis.speak(u); };

function Term({ t, open, onOpen, star, onStar }) {
  const ref = useRef();
  useEffect(() => { if (open === 'jump') ref.current?.scrollIntoView({ block: 'center' }); }, [open]);
  return html`<li ref=${ref} class=${cx('gy-item', open && 'on')}>
    <div class="gy-row"><button type="button" class="gy-head" aria-expanded=${!!open} onClick=${onOpen}><b>${t.zh}</b><span lang="en">${t.en}</span><span lang="ja">${t.ja}${t.kana && html`<small>${t.kana}</small>`}</span><i>${t.abbr}</i></button><${IconButton} icon="star" size=${17} label=${`${star ? '取消收藏' : '收藏'} ${t.zh}`} class=${star ? 'gy-star' : ''} onClick=${onStar} /></div>
    ${open && html`<div class="gy-body"><p>${t.def}</p>${t.formula && html`<p class="gy-f">${t.formula}</p>`}${t.example && html`<p class="muted">例：${t.example}</p>`}
      <div class="row">${canSpeak && html`<${Button} size="sm" icon="sound" onClick=${() => speak(t.en, 'en-US')}>英语<//><${Button} size="sm" icon="sound" onClick=${() => speak(t.ja, 'ja-JP')}>日语<//>`}${t.page && html`<${Button} size="sm" icon=${byId.get(t.page).icon} onClick=${() => go(t.page)}>去${byId.get(t.page).name}<//>`}<${AskAI} title=${`讲讲「${t.zh}」`} prompt=${`用一个贴近生活的例子解释「${t.zh}」（${t.en}，日语 ${t.ja}），带具体数字算一遍，再说一个初学者最容易弄错的地方。面向没有金融背景的读者，200 字以内。`} /></div></div>`}</li>`;
}

function Quiz({ doc, setDoc }) {
  const [mode, setMode] = useLocal('gy-mode', 'zh-en'), [range, setRange] = useLocal('gy-range', 'all'), [n, setN] = useLocal('gy-n', 10), [run, setRun] = useState(null);
  const stat = doc.stat ?? {}, stars = doc.stars ?? {}, missed = TERMS.filter(t => (stat[t.id]?.[1] ?? 0) > (stat[t.id]?.[0] ?? 0) * 0.5);
  const pool = range === 'all' ? TERMS : range === 'star' ? TERMS.filter(t => stars[t.id]) : range === 'miss' ? missed : TERMS.filter(t => t.cat === range);
  const begin = (list, count = n) => setRun({ list: makeQuiz({ list, mode, n: count, weigh: t => { const [r = 0, w = 0] = stat[t.id] ?? []; return r + w ? (1 + 2 * w) / (1 + r) : 1; } }), at: 0, pick: null, wrong: [], right: 0 });
  const q = run?.list[run.at];
  const answer = id => { if (!q || run.pick) return; const good = id === q.id; setRun(o => ({ ...o, pick: id, right: o.right + good, wrong: good ? o.wrong : [...o.wrong, q.id] })); setDoc(d => { const [r = 0, w = 0] = d?.stat?.[q.id] ?? []; return { ...d, stat: { ...d?.stat, [q.id]: [r + good, w + !good] } }; }); };
  const next = () => setRun(o => ({ ...o, at: o.at + 1, pick: null }));
  useEffect(() => {
    const on = e => { if (e.metaKey || e.ctrlKey || e.altKey || !q || document.querySelector('dialog[open]') || e.target.closest?.('input,textarea,select')) return; const k = +e.key; if (k >= 1 && k <= 4 && !run.pick) { e.preventDefault(); answer(q.options[k - 1]?.id); } else if (e.key === 'Enter' && run.pick && !e.target.closest?.('button')) { e.preventDefault(); next(); } };
    addEventListener('keydown', on); return () => removeEventListener('keydown', on);
  });
  if (run && !q) return html`<${Panel} title="这一组做完了"><${Stats} items=${[{ label: '答对', value: `${run.right} / ${run.list.length}` }, { label: '正确率', value: fmt.pct(run.right / run.list.length, 0) }]} />
    ${run.wrong.length > 0 ? html`<h3 class="gy-h">再看一遍答错的</h3><ul class="gy-list">${run.wrong.map(id => TERM.get(id)).map(t => html`<li key=${t.id} class="gy-miss"><b>${t.zh}</b><span lang="en">${t.en}</span><span lang="ja">${t.ja} ${t.kana && html`<small>${t.kana}</small>`}</span><p>${t.def}</p></li>`)}</ul>` : html`<p>全部答对。</p>`}
    <div class="row">${run.wrong.length > 0 && html`<${Button} kind="primary" onClick=${() => begin(run.wrong.map(id => TERM.get(id)), run.wrong.length)}>只做错题<//>`}<${Button} kind=${run.wrong.length ? undefined : 'primary'} onClick=${() => begin(pool)}>再来一组<//><${Button} onClick=${() => setRun(null)}>换设置<//></div><//>`;
  if (run) { const t = TERM.get(q.id); return html`<div class="gy-quiz"><div class="spread"><span class="muted">第 ${run.at + 1} 题，共 ${run.list.length} 题</span><${Button} size="sm" onClick=${() => setRun(null)}>退出<//></div><${Progress} value=${run.at / run.list.length} label="进度" />
    <h2 class=${cx('gy-ask', mode === 'def-zh' && 'long')} lang=${mode.startsWith('en') ? 'en' : mode.startsWith('ja') ? 'ja' : 'zh'}>${q.ask}${q.kana && run.pick && html`<small>${q.kana}</small>`}</h2>
    <ol class="gy-opts">${q.options.map((o, i) => html`<li key=${o.id}><button type="button" disabled=${!!run.pick} class=${run.pick ? (o.id === q.id ? 'yes' : o.id === run.pick ? 'no' : '') : ''} onClick=${() => answer(o.id)}><i>${i + 1}</i><span>${o.text}${o.kana && run.pick && html`<small>${o.kana}</small>`}</span>${run.pick && o.id === q.id && html`<${Badge} tone="teal">正确<//>`}${run.pick === o.id && o.id !== q.id && html`<${Badge} tone="warn">你选的<//>`}</button></li>`)}</ol>
    ${run.pick && html`<div class="gy-after" role="status"><p><b>${t.zh}</b> <span lang="en">${t.en}</span> <span lang="ja">${t.ja}</span></p><p>${t.def}</p><div class="row"><${Button} kind="primary" autoFocus onClick=${next}>${run.at + 1 < run.list.length ? '下一题' : '看结果'}<//>${canSpeak && html`<${Button} icon="sound" onClick=${() => speak(mode.includes('ja') ? t.ja : t.en, mode.includes('ja') ? 'ja-JP' : 'en-US')}>听发音<//>`}</div></div>`}</div>`; }
  const done = Object.keys(stat).length, right = Object.values(stat).reduce((s, x) => s + x[0], 0), all = Object.values(stat).reduce((s, x) => s + x[0] + x[1], 0);
  return html`<div class="grid g21"><${Panel} title="自测"><div class="stack"><${Field} label="题型"><${Select} value=${mode} onChange=${setMode} options=${MODES.map(m => ({ value: m.id, label: m.label }))} /><//>
      <${Field} label="范围"><${Select} value=${range} onChange=${setRange} options=${[{ value: 'all', label: `全部（${TERMS.length}）` }, { value: 'star', label: `我收藏的（${Object.keys(stars).length}）` }, { value: 'miss', label: `常答错的（${missed.length}）` }, ...CATEGORIES.map(c => ({ value: c.id, label: `${c.name}（${TERMS.filter(t => t.cat === c.id).length}）` }))]} /><//>
      <${Field} label="题数"><${Seg} value=${String(n)} onChange=${v => setN(+v)} items=${[10, 20, 40].map(v => ({ id: String(v), label: `${v} 题` }))} /><//>
      <div><${Button} kind="primary" disabled=${!pool.length} onClick=${() => begin(pool)}>开始<//></div>${!pool.length && html`<p class="muted small">这个范围里还没有词。</p>`}</div><//>
    <${Panel} title="练习情况"><${KV} items=${[['练过的词', `${done} / ${TERMS.length}`], ['总正确率', all ? fmt.pct(right / all, 0) : '—'], ['常答错的词', `${missed.length}`]]} /><p class="small muted">答错过的词会更常出现。答题时可以按数字键 1 到 4 选择，回车进入下一题。</p><//></div>`;
}

export default function Glossary({ params }) {
  const [raw, setDoc] = useDoc('glossary'), doc = raw ?? {}, stars = doc.stars ?? {};
  const [tab, setTab] = useLocal('gy-tab', 'list'), [q, setQ] = useState(''), [cat, setCat] = useState('all'), [open, setOpen] = useState(null), [max, setMax] = useState(60);
  useEffect(() => { const t = params?.term && TERM.get(params.term); if (t) { setTab('list'); setQ(''); setCat(t.cat); setOpen({ id: t.id, jump: true }); setMax(400); } }, [params]);
  const base = cat === 'all' ? TERMS : cat === 'star' ? TERMS.filter(t => stars[t.id]) : TERMS.filter(t => t.cat === cat), list = useMemo(() => lookup(q, q.trim() && cat !== 'star' ? TERMS : base), [q, cat, raw]);
  const toggle = id => setDoc(d => { const s = { ...d?.stars }; if (s[id]) delete s[id]; else s[id] = 1; return { ...d, stars: s }; });
  const save = async () => { await platform.saveFile('金融词典.csv', stringify(list.map(t => ({ ...t, cat: CAT.get(t.cat) })), [['zh', '中文'], ['en', 'English'], ['ja', '日本語'], ['kana', '假名'], ['abbr', '缩写'], ['cat', '分类'], ['def', '解释'], ['formula', '公式'], ['example', '例子']].map(([key, label]) => ({ key, label })), { bom: true }), 'text/csv'); toast(`已导出 ${list.length} 条，可以导入 Anki 等背词软件`); };
  return html`<${Page} title="金融词典" desc=${`${TERMS.length} 个常用词，中文、英文、日文对照。`} actions=${tab === 'list' && html`<${Button} size="sm" icon="download" onClick=${save}>导出表格<//>`}>
    <${Tabs} value=${tab} onChange=${setTab} items=${[{ id: 'list', label: '词条' }, { id: 'quiz', label: '自测' }]} />
    ${tab === 'quiz' ? html`<${Quiz} doc=${doc} setDoc=${setDoc} />` : html`
    <div class="gy-find"><${Input} type="search" value=${q} onInput=${v => { setQ(v); setMax(60); }} placeholder="中文、English、日本語、かな、缩写" label="查词" /></div>
    <div class="gy-cats" role="group" aria-label="分类">${[{ id: 'all', name: '全部' }, { id: 'star', name: `收藏 ${Object.keys(stars).length || ''}` }, ...CATEGORIES].map(c => html`<button key=${c.id} type="button" aria-pressed=${cat === c.id} onClick=${() => { setCat(c.id); setMax(60); }}>${c.name}</button>`)}</div>
    ${list.length ? html`<ul class="gy-list">${list.slice(0, max).map(t => html`<${Term} key=${t.id} t=${t} open=${open?.id === t.id && (open.jump ? 'jump' : 'yes')} onOpen=${() => setOpen(open?.id === t.id ? null : { id: t.id })} star=${!!stars[t.id]} onStar=${() => toggle(t.id)} />`)}</ul>${list.length > max && html`<${Button} onClick=${() => setMax(max + 100)}>再显示 ${Math.min(100, list.length - max)} 条<//>`}`
      : html`<${Empty} icon="search" title=${cat === 'star' && !q ? '还没有收藏' : '没有找到'} desc=${cat === 'star' && !q ? '点词条右边的星号，收藏后可以单独自测。' : '换个写法试试，或者让 AI 解释。'} action=${q.trim() && html`<${AskAI} title=${q} prompt=${`用简体中文解释金融术语「${q}」：一句话定义、英文、日文（带假名）、一个带数字的例子。如果它不是金融术语，直接说明。`} />`} />`}`}
  <//>`;
}
