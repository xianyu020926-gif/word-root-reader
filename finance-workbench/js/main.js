// 启动入口与外壳：导航、顶栏、命令面板、全局快捷键、页面加载。
import { html, render, useEffect, useErrorBoundary, useMemo, useRef, useState } from './vendor/preact.js';
import { GROUPS, PAGES } from './registry.js';
import { bootPlatform, usePlatform } from './core/platform.js';
import { store, useCollection, useDoc, useSync } from './core/store.js';
import { market, TYPE_NAME, useQuotes } from './core/market.js';
import { getSymbol, go, setPages, useRoute } from './core/router.js';
import { fmt, pctDir, clamp } from './core/format.js';
import { demoData } from './core/demo.js';
import { startAlerts } from './core/alerts.js';
import { SHORTCUTS } from './core/shortcuts.js';
import { keepOnLeave, kept, resume, snapshot } from './core/resume.js';
import { Button, Icon, IconButton, Loading, Note, openModal, toast } from './ui/kit.js';

setPages(PAGES.map(p => p.id));
store.setDemo(demoData);
const byId = new Map(PAGES.map(p => [p.id, p]));

/* ---------- 偏好 ---------- */
function applyPrefs({ theme, updown, density } = {}) {
  const root = document.documentElement;
  if (theme === 'light' || theme === 'dark') root.dataset.theme = theme;
  else if (applyPrefs.mine) delete root.dataset.theme;
  applyPrefs.mine = theme === 'light' || theme === 'dark';
  root.dataset.updown = updown === 'us' ? 'us' : 'cn';
  root.dataset.density = density === 'compact' ? 'compact' : 'normal';
}
applyPrefs(store.getDoc('prefs'));
store.subscribe('$doc.prefs', () => applyPrefs(store.getDoc('prefs')));

/* ---------- 页面加载 ---------- */
/** 最近打开过的页面，总览的快捷入口用 */
function remember(id) {
  try {
    const old = JSON.parse(localStorage.getItem('fw.ui.recent') ?? '[]');
    localStorage.setItem('fw.ui.recent', JSON.stringify([id, ...old.filter(x => x !== id)].slice(0, 9)));
  } catch { /* 忽略 */ }
}
const loaded = new Map();
function Outlet({ id, params }) {
  const [, bump] = useState(0);
  const [failed, setFailed] = useState(null);
  const [error, reset] = useErrorBoundary(e => console.error(`页面 ${id} 出错`, e));
  useEffect(() => {
    let on = true;
    setFailed(null);
    if (error) reset();
    if (!loaded.has(id)) {
      byId.get(id).load().then(m => {
        loaded.set(id, m.default);
        if (on) bump(x => x + 1);
      }, e => {
        console.error(`页面 ${id} 载入失败`, e);
        if (on) setFailed(e);
      });
    }
    return () => { on = false; };
  }, [id]);
  useEffect(() => { scrollTo(0, 0); remember(id); }, [id]);
  if (error || failed) {
    return html`<div class="page">
      <header class="page-h"><div><h1>${byId.get(id).name}</h1></div></header>
      <${Note} tone="warn">${failed ? '页面文件没有载入成功，可能是网络中断。' : '这个页面出错了，其他页面不受影响，你的数据也没有丢。'}<br /><span class="small">${String((failed ?? error).message ?? '')}</span><//>
      <div><${Button} icon="refresh" onClick=${() => (failed ? location.reload() : reset())}>${failed ? '重新载入' : '重试'}<//></div>
    </div>`;
  }
  const View = loaded.get(id);
  return View ? html`<${View} key=${id} params=${params} />` : html`<div class="page"><header class="page-h"><div><h1>${byId.get(id).name}</h1></div></header><${Loading} /></div>`;
}

/* ---------- 命令面板 ---------- */
let paletteOpen = false;
const ACTIONS = [
  { name: '记一笔收支', icon: 'plus', keys: 'jizhang add', run: () => go('ledger', { action: 'new' }) },
  { name: '新增一笔交易记录', icon: 'plus', keys: 'jiaoyi buy sell', run: () => go('portfolio', { action: 'new' }) },
  { name: '新建笔记', icon: 'plus', keys: 'biji note', run: () => go('notes', { action: 'new' }) },
  { name: '新建价格预警', icon: 'plus', keys: 'yujing alert', run: () => go('alerts', { action: 'new' }) },
  { name: '切换红涨绿跌 / 绿涨红跌', icon: 'swap', keys: 'yanse color', run: () => {
    const us = store.getDoc('prefs').updown === 'us';
    store.setDoc('prefs', { updown: us ? 'cn' : 'us' });
    toast(us ? '已切换为红涨绿跌' : '已切换为绿涨红跌');
  } },
  { name: '查看快捷键', icon: 'keyboard', keys: 'kuaijiejian shortcut', run: () => showKeys() },
];
let terms = null;
let calcs = null;
function Palette({ close }) {
  const [q, setQ] = useState('');
  const [at, setAt] = useState(0);
  const [, bump] = useState(0);
  const list = useRef();
  useEffect(() => {
    if (!terms) import('./lib/glossary.js').then(m => { terms = m.TERMS ?? []; bump(1); }, () => { terms = []; });
    if (!calcs) import('./pages/calculators/list.js').then(m => { calcs = m.CALCS; bump(2); }, () => { calcs = []; });
  }, []);
  const groups = useMemo(() => {
    const s = q.trim().toLowerCase();
    const hit = (...f) => f.some(x => String(x ?? '').toLowerCase().includes(s));
    const pages = PAGES.filter(p => !s || hit(p.name, p.keys, p.id)).slice(0, s ? 8 : 6).map(p => ({ key: p.id, icon: p.icon, label: p.name, hint: GROUPS.find(g => g.id === p.group).name, run: () => go(p.id) }));
    const syms = (s ? market.list({ q: s }) : ['IDX300', getSymbol(), 'BTC', 'XAU'].filter((x, i, a) => a.indexOf(x) === i).map(market.get)).filter(Boolean).slice(0, 8)
      .map(i => ({ key: i.symbol, icon: 'candles', label: i.name, hint: `${i.symbol} · ${i.sector || TYPE_NAME[i.type]}`, run: () => go('chart', { symbol: i.symbol }) }));
    const acts = ACTIONS.filter(a => !s || hit(a.name, a.keys)).map(a => ({ key: a.name, icon: a.icon, label: a.name, run: a.run }));
    const words = s && terms ? terms.filter(t => hit(t.zh, t.en, t.ja, t.kana, t.abbr)).slice(0, 5).map(t => ({ key: `t-${t.id}`, icon: 'dictionary', label: t.zh, hint: `${t.en} ${t.ja}`, run: () => go('glossary', { term: t.id }) })) : [];
    const tools = s && calcs ? calcs.filter(c => hit(c.name, c.desc, c.id)).slice(0, 4).map(c => ({ key: `c-${c.id}`, icon: 'calculator', label: c.name, hint: '计算器', run: () => go('calculators', { calc: c.id }) })) : [];
    const ask = q.trim().length > 1 ? [{ key: 'ask', icon: 'spark', label: `问 AI 分析师：${q.trim()}`, run: () => go('assistant', { prompt: q.trim() }) }] : [];
    return [['标的', syms], ['页面', pages], ['操作', acts], ['计算器', tools], ['术语', words], ['AI', ask]].sort((a, b) => (s ? 0 : a[0] === '页面' ? -1 : b[0] === '页面' ? 1 : 0)).filter(g => g[1].length);
  }, [q, terms, calcs]);
  const flat = groups.flatMap(g => g[1]);
  const run = x => {
    if (!x) return;
    close();
    x.run();
  };
  useEffect(() => { list.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' }); }, [at]);
  let i = -1;
  return html`<div class="pal">
    <div class="pal-in"><${Icon} name="search" /><input type="text" autofocus autocomplete="off" spellcheck=${false} placeholder="搜索标的、页面、计算器、术语，或直接提问" aria-label="搜索" value=${q}
      onInput=${e => { setQ(e.currentTarget.value); setAt(0); }}
      onKeyDown=${e => {
        if (e.isComposing) return;
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          setAt(clamp(at + (e.key === 'ArrowDown' ? 1 : -1), 0, flat.length - 1));
        } else if (e.key === 'Enter') run(flat[at]);
      }} /><${IconButton} icon="x" label="关闭" onClick=${() => close()} /></div>
    <div class="pal-l" ref=${list}>
      ${!flat.some(x => x.key !== 'ask') && html`<p class="pal-none">没有找到"${q}"。可以试试代码、中文名或拼音首字母。</p>`}
      ${groups.map(([name, items]) => html`<div key=${name}><h3>${name}</h3>${items.map(x => {
        const k = ++i;
        return html`<button key=${x.key} type="button" aria-selected=${k === at} onPointerMove=${() => k !== at && setAt(k)} onClick=${() => run(x)}><${Icon} name=${x.icon} />${x.label}${x.hint && html`<small>${x.hint}</small>`}</button>`;
      })}</div>`)}
    </div>
    <div class="pal-f"><span><kbd>↑</kbd> <kbd>↓</kbd> 选择</span><span><kbd>Enter</kbd> 打开</span><span><kbd>Esc</kbd> 关闭</span></div>
  </div>`;
}
function openPalette() {
  if (paletteOpen) return;
  paletteOpen = true;
  openModal(Palette, { title: '搜索', width: 620, plain: true, onClose: () => { paletteOpen = false; } });
}
function showKeys() {
  openModal(() => html`<dl class="kv" style="--cols:1">${SHORTCUTS.map(([k, v]) => html`<div key=${k}><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>`, { title: '快捷键', width: 460 });
}
function explainSim() {
  openModal(({ close }) => html`<div class="stack">
    <p>这里的公司全部是虚构的，价格由程序按固定种子生成，7×24 小时连续变动。任何设备在同一时刻看到的价格都一样。</p>
    <p>指数、外汇、商品和加密资产用了常见名称，方便理解，但数值同样是模拟的，不能用于真实决策。</p>
    <p>想用真实数据：</p>
    <ul class="md"><li>回测、优化、风险、K 线训练里可以选「真实历史」样本，例如标普 500 指数 1999–2018 年。</li><li>在「数据中心」导入 CSV 行情，或给自己的持仓填写现价。</li><li>在本机运行 <code>node server.mjs</code> 时可以连接公开行情源。</li></ul>
    <div class="dlg-f"><${Button} onClick=${() => { close(); go('data'); }}>打开数据中心<//><${Button} kind="primary" onClick=${() => close()}>知道了<//></div>
  </div>`, { title: '关于模拟行情', width: 540 });
}

/* ---------- 外壳 ---------- */
const TAPE = ['IDX300', 'TECH50', 'HKIDX', 'USX500', 'XAU', 'BTC'];
function Tape() {
  const qs = useQuotes(TAPE);
  return html`<div class="tape">${qs.map(q => html`<button key=${q.symbol} type="button" onClick=${() => go('chart', { symbol: q.symbol })}><span>${q.name.replace(' 模拟', '')}</span><span>${fmt.price(q.symbol, q.price)}</span><span class=${pctDir(q.pct)}>${fmt.spct(q.pct)}</span></button>`)}</div>`;
}
const SYNC_TEXT = { cloud: '数据已同步到你的 Claude 账号', server: '数据已保存到本机文件', local: '数据保存在这个浏览器里' };
function SyncMark() {
  const s = useSync();
  const text = s.error || (s.pending && s.mode !== 'local' ? '正在保存…' : SYNC_TEXT[s.mode]);
  return html`<${IconButton} icon=${s.error ? 'warn' : s.mode === 'local' ? 'database' : 'cloud'} label=${text} onClick=${() => go('data', { tab: 'backup' })} />`;
}
function Nav({ id, open, onClose }) {
  const pending = useCollection('alertlog').filter(x => !x.read).length;
  return html`<nav class=${`nav ${open ? 'on' : ''}`} aria-label="主导航">
    <button type="button" class="nav-t" onClick=${() => { go('home'); onClose(); }}><${Icon} name="chart" size=${22} />金融工作台</button>
    <div class="nav-s">${GROUPS.map(g => html`<div class="nav-g" key=${g.id}><span>${g.name}</span>${PAGES.filter(p => p.group === g.id).map(p => html`<a key=${p.id} class="nav-i" href=${`#${p.id}`} aria-current=${p.id === id ? 'page' : undefined} onClick=${onClose}><${Icon} name=${p.icon} />${p.name}${p.id === 'alerts' && pending > 0 && html`<b>${pending}</b>`}</a>`)}</div>`)}</div>
  </nav>`;
}
const BOTTOM = [['home', '总览'], ['markets', '行情'], ['portfolio', '组合'], ['ledger', '记账']];

function App() {
  const { id, params } = useRoute();
  const [nav, setNav] = useState(false);
  const { kind } = usePlatform();
  useDoc('prefs');
  useEffect(() => { document.title = id === 'home' ? '金融工作台' : `${byId.get(id).name} · 金融工作台`; }, [id]);
  return html`
    <${Nav} id=${id} open=${nav} onClose=${() => setNav(false)} />
    ${nav && html`<button type="button" class="scrim" aria-label="关闭菜单" onClick=${() => setNav(false)}></button>`}
    <header class="top">
      <${IconButton} class="top-m" icon="menu" label="打开菜单" onClick=${() => setNav(true)} size=${21} />
      <button type="button" class="top-q" onClick=${openPalette}><${Icon} name="search" size=${16} /><span>搜索<span class="wide">标的、页面、术语</span></span><kbd>⌘K</kbd></button>
      <${Tape} />
      <div class="top-r">
        <button type="button" class="simflag" onClick=${explainSim}>模拟行情</button>
        <${SyncMark} />
        ${kind === 'claude' && html`<claude-share></claude-share>`}
      </div>
    </header>
    <main class="main"><div class="view"><${Outlet} key=${id} id=${id} params=${params} /></div></main>
    <footer class="foot"><p>行情默认为模拟数据，公司均为虚构。计算结果仅供学习和个人记录，不构成投资、税务或法律建议。</p></footer>
    <nav class="bottom" aria-label="快捷导航">
      ${BOTTOM.map(([p, name]) => html`<button key=${p} type="button" aria-current=${p === id ? 'page' : undefined} onClick=${() => go(p)}><${Icon} name=${byId.get(p).icon} size=${21} />${name}</button>`)}
      <button type="button" onClick=${() => setNav(true)}><${Icon} name="menu" size=${21} />全部</button>
    </nav>`;
}

/* ---------- 快捷键 ---------- */
let chord = 0;
addEventListener('keydown', e => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    openPalette();
    return;
  }
  if (e.metaKey || e.ctrlKey || e.altKey || e.isComposing || document.querySelector('dialog[open]')) return;
  if (e.target.closest?.('input,textarea,select,[contenteditable],canvas,[data-keys]')) return;
  if (e.key === '/') {
    e.preventDefault();
    openPalette();
  } else if (e.key === '?') showKeys();
  else if (e.key.toLowerCase() === 'g') chord = Date.now();
  else if (Date.now() - chord < 1200) {
    const to = { h: 'home', m: 'markets', c: 'chart', p: 'portfolio', l: 'ledger' }[e.key.toLowerCase()];
    if (to) go(to);
    chord = 0;
  }
});

/* ---------- 启动 ---------- */
document.querySelector('link[data-late]').media = 'all';
store.onStorageError = () => toast('浏览器存储空间不足，新的改动可能无法保存在本机', { tone: 'warn' });
let started = false;
function start(saved) {
  if (started) return;
  started = true;
  const mount = document.getElementById('app');
  mount.textContent = '';
  render(html`<${App} />`, mount);
  bootPlatform();
  startAlerts((alert, text) => toast(text, { action: '查看', onAction: () => go('alerts') }));
  import('./core/paper.js').then(m => m.startPaper?.(text => toast(text, { action: '查看', onAction: () => go('paper') })), () => {});
  const before = kept();
  resume(saved?.id ? saved : before);
  keepOnLeave();
}
const hot = window.claude?.hot;
hot?.snapshot?.(snapshot);
if (hot?.ready) {
  hot.ready(start);
  setTimeout(start, 1500);
} else start(hot?.data);
