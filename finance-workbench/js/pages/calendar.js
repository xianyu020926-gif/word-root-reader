// 财经日历：月历、列表、倒计时，自己的日程与账单、还款放在一起。
import { html, useEffect, useMemo, useState } from '../vendor/preact.js';
import { Badge, Button, DateInput, DemoNote, Empty, Field, IconButton, Input, Menu, Page, Panel, Seg, Select, SymbolPicker, Tabs, Textarea, openModal, toast, useLocal } from '../ui/kit.js';
import { CHECKED, KINDS, eventsBetween, shortTitle, toIcs } from '../lib/events.js';
import { store, useCollection } from '../core/store.js';
import { market } from '../core/market.js';
import { platform } from '../core/platform.js';
import { go } from '../core/router.js';
import { addDays, addMonths, daysBetween, fmt, today, uid } from '../core/format.js';

const REGION = [{ value: '', label: '全部地区' }, { value: 'cn', label: '中国' }, { value: 'us', label: '美国' }, { value: 'jp', label: '日本' }, { value: 'eu', label: '欧洲' }];
const NAME = Object.fromEntries(KINDS.map(k => [k.id, k.name]));
const wd = d => '日一二三四五六'[new Date(`${d}T00:00:00Z`).getUTCDay()];
const dayName = d => `${+d.slice(5, 7)} 月 ${+d.slice(8)} 日 周${wd(d)}`;
const left = d => { const n = daysBetween(today(), d); return n === 0 ? '今天' : n === 1 ? '明天' : n < 0 ? `${-n} 天前` : `${n} 天后`; };
const lastDay = ym => addDays(addMonths(`${ym}-01`, 1), -1);

function EventForm({ value, close }) {
  const [f, setF] = useState(value), [err, setErr] = useState('');
  const set = p => setF(x => ({ ...x, ...p }));
  const save = e => {
    e.preventDefault();
    if (!f.title?.trim()) return setErr('写一个标题');
    if (!f.date) return setErr('选一个日期');
    const { id = uid('ev'), title, date, time, kind = 'custom', symbol, note } = f;
    store.put('events', { id, title: title.trim(), date, time: time || '', kind, symbol: symbol || '', note: note?.trim() ?? '' });
    toast(value.id ? '已保存' : `已加到 ${dayName(date)}`);
    close();
  };
  return html`<form class="form" onSubmit=${save}>
    <${Field} label="标题" error=${err}><${Input} value=${f.title} onInput=${title => set({ title })} autoFocus maxlength="80" /><//>
    <div class="grid g2"><${Field} label="日期"><${DateInput} value=${f.date} onChange=${date => set({ date })} /><//>
      <${Field} label="时间" hint="北京时间，可不填"><${Input} type="time" value=${f.time} onInput=${time => set({ time })} /><//></div>
    <${Field} label="类型"><${Select} value=${f.kind ?? 'custom'} onChange=${kind => set({ kind })} options=${KINDS.filter(k => !['bill', 'loan'].includes(k.id)).map(k => ({ value: k.id, label: k.id === 'earnings' ? '财报' : k.name }))} /><//>
    <${Field} label="相关标的" hint="可不填"><${SymbolPicker} value=${f.symbol} onChange=${symbol => set({ symbol })} /><//>
    <${Field} label="备注"><${Textarea} rows=${3} value=${f.note} onInput=${note => set({ note })} /><//>
    <div class="dlg-f"><${Button} onClick=${() => close()}>取消<//><${Button} kind="primary" type="submit">保存<//></div>
  </form>`;
}
export const editEvent = value => openModal(({ close }) => html`<${EventForm} value=${value} close=${close} />`, { title: value.id ? '修改日程' : '新建日程' });

const drop = e => { const undo = store.remove('events', e.id); toast('已删除日程', { action: '撤销', onAction: undo }); };
const LINK = { bill: ['看账单', () => go('ledger', { tab: 'recurring' })], loan: ['看贷款', () => go('loans', { tab: 'mine' })] };

function Row({ e, withDate }) {
  const link = LINK[e.kind], inst = e.symbol && market.get(e.symbol);
  return html`<li class="cal-row" data-k=${e.kind}>
    <span class="cal-when tnum">${withDate && html`<b>${left(e.date)}</b>`}${withDate ? `${+e.date.slice(5, 7)}/${+e.date.slice(8)}` : e.time || '全天'}${withDate && e.time ? ` ${e.time}` : ''}</span>
    <div><strong>${e.title}</strong>${e.approx && html` <${Badge}>预计<//>`}
      <small>${[NAME[e.kind], Number.isFinite(e.amount) && fmt.money(e.amount, e.currency, 0), e.note].filter(Boolean).join('，')}</small></div>
    <span class="cal-act">
      ${inst && html`<button type="button" class="link" onClick=${() => go(inst.type === 'stock' ? 'company' : 'chart', { symbol: e.symbol })}>${inst.type === 'stock' ? '公司' : '行情'}</button>`}
      ${link && html`<button type="button" class="link" onClick=${link[1]}>${link[0]}</button>`}
      ${e.source === 'user' ? html`<${IconButton} icon="edit" size=${16} label=${`修改 ${e.title}`} onClick=${() => editEvent(e)} /><${IconButton} icon="trash" size=${16} label=${`删除 ${e.title}`} onClick=${() => drop(e)} />`
        : !link && html`<${IconButton} icon="note" size=${16} label=${`给 ${e.title} 写笔记`} onClick=${() => go('notes', { action: 'new', title: `${e.date} ${e.title}`, symbol: e.symbol })} />`}
    </span></li>`;
}

function Month({ ym, map, day, onDay }) {
  const first = `${ym}-01`, lead = (new Date(`${first}T00:00:00Z`).getUTCDay() + 6) % 7, n = +lastDay(ym).slice(8), now = today();
  const move = e => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    if (!step) return;
    e.preventDefault();
    const d = addDays(day, step);
    onDay(d);
    requestAnimationFrame(() => document.querySelector(`.cal-grid [data-d="${d}"]`)?.focus());
  };
  return html`<div class="cal-month"><div class="cal-week" aria-hidden="true">${[...'一二三四五六日'].map(d => html`<span key=${d}>${d}</span>`)}</div>
    <div class="cal-grid" onKeyDown=${move}>${lead > 0 && html`<div class="cal-pad" style=${`grid-column:span ${lead}`}></div>`}${Array.from({ length: n }, (_, i) => {
      const d = `${ym}-${String(i + 1).padStart(2, '0')}`, list = map.get(d) ?? [];
      return html`<button key=${d} type="button" data-d=${d} class=${`${d === now ? 'now' : ''}${wd(d) === '六' || wd(d) === '日' ? ' off' : ''}`} aria-pressed=${d === day} tabindex=${d === day ? 0 : -1}
        aria-label=${`${dayName(d)}，${list.length ? `${list.length} 项：${list.slice(0, 5).map(e => e.title).join('、')}` : '没有日程'}`} onClick=${() => onDay(d)}>
        <b>${i + 1}</b>${list.slice(0, list.length > 4 ? 3 : 4).map(e => html`<span key=${e.id} data-k=${e.kind}>${shortTitle(e)}</span>`)}${list.length > 4 && html`<small>还有 ${list.length - 3} 项</small>`}
        ${list.length > 0 && html`<i aria-hidden="true">${list.slice(0, 4).map(e => html`<u key=${e.id} data-k=${e.kind}></u>`)}</i>`}</button>`;
    })}</div></div>`;
}

const WATCH = [['美联储利率决议', /^美联储利率/], ['欧洲央行', /^欧洲央行/], ['日本央行', /^日本央行/], ['LPR 报价', /^LPR/], ['美国 CPI', /^美国 \d+ 月 CPI/], ['美国非农', /非农/], ['中国 CPI', /^中国 \d+ 月 CPI/], ['A 股休市', /^A 股休市/], ['美股休市', /^美股休市/]];
function Countdown({ all }) {
  const next = WATCH.map(([name, re]) => [name, all.find(e => re.test(e.title))]).filter(x => x[1]).sort((a, b) => (a[1].date < b[1].date ? -1 : 1));
  return html`<${Panel} title="倒计时"><ul class="cal-count">${next.map(([name, e]) => html`<li key=${name}><span>${name}<small>${dayName(e.date)}${e.time ? ` ${e.time}` : ''}${e.title.includes('：') ? `，${e.title.split('：')[1]}` : ''}</small></span><b>${left(e.date)}</b></li>`)}</ul><//>`;
}

export default function CalendarPage({ params }) {
  const user = useCollection('events'), recurring = useCollection('recurring'), loans = useCollection('loans'), lists = useCollection('watchlists'), txs = useCollection('transactions');
  const now = today();
  const [day, setDay] = useState(now), [ym, setYm] = useState(now.slice(0, 7)), [tab, setTab] = useLocal('ca-tab', 'month'), [hidden, setHidden] = useLocal('ca-hide', []), [region, setRegion] = useLocal('ca-region', '');
  useEffect(() => { if (params?.action === 'new') editEvent({ date: params.date || day, title: params.title ?? '', symbol: params.symbol ?? '' }); if (params?.date) { setDay(params.date); setYm(params.date.slice(0, 7)); } }, [params]);
  const opts = useMemo(() => ({ user, recurring, loans, symbols: [...new Set([...lists.flatMap(l => l.symbols), ...txs.map(t => t.symbol).filter(Boolean)])] }), [user, recurring, loans, lists, txs]);
  const keep = e => !hidden.includes(e.kind) && (!region || !e.region || e.region === region);
  const month = useMemo(() => eventsBetween(`${ym}-01`, lastDay(ym), opts), [ym, opts]);
  const ahead = useMemo(() => eventsBetween(now, addMonths(now, 12), opts), [now, opts]);
  const shown = month.filter(keep), map = new Map();
  for (const e of shown) map.set(e.date, [...(map.get(e.date) ?? []), e]);
  const pick = d => { setDay(d); setYm(d.slice(0, 7)); };
  const step = n => { const d = addMonths(`${ym}-01`, n); pick(d.slice(0, 7) === now.slice(0, 7) ? now : d); };
  const save = async (list, name) => (await platform.saveFile(`${name}.ics`, toIcs(list), 'text/calendar')) && toast(`已导出 ${list.length} 条日程`);
  const counts = Object.fromEntries(KINDS.map(k => [k.id, month.filter(e => e.kind === k.id).length]));
  const toggle = id => setHidden(h => (h.includes(id) ? h.filter(x => x !== id) : [...h, id]));
  const next = ahead.filter(keep), of = map.get(day) ?? [];
  return html`<${Page} title="财经日历" desc="时间都是北京时间。标着「预计」的按惯例推算，以官方公告为准。" actions=${html`
      <${Menu} label="导出" icon="download" kind="default" items=${[{ label: `导出 ${+ym.slice(5)} 月`, onClick: () => save(shown, `财经日历 ${ym}`) }, { label: '导出未来一年', onClick: () => save(next, '财经日历') }]} />
      <${Button} kind="primary" icon="plus" onClick=${() => editEvent({ date: day })}>新建日程<//>`}>
    <${DemoNote} names=${['events', 'recurring', 'loans']} />
    <div class="cal-bar"><${Tabs} items=${[{ id: 'month', label: '月历' }, { id: 'list', label: '列表' }]} value=${tab} onChange=${setTab} /></div>
    <div class="cal-filter" role="group" aria-label="显示哪些日程">${KINDS.map(k => html`<button key=${k.id} type="button" data-k=${k.id} aria-pressed=${!hidden.includes(k.id)} onClick=${() => toggle(k.id)}>${k.name}${tab === 'month' && counts[k.id] ? ` ${counts[k.id]}` : ''}</button>`)}
      <${Select} value=${region} onChange=${setRegion} options=${REGION} label="地区" /></div>
    ${tab === 'month' ? html`
      <div class="cal-nav"><${IconButton} icon="left" label="上个月" onClick=${() => step(-1)} /><h2>${ym.slice(0, 4)} 年 ${+ym.slice(5)} 月</h2><${IconButton} icon="right" label="下个月" onClick=${() => step(1)} />${ym !== now.slice(0, 7) && html`<${Button} size="sm" onClick=${() => pick(now)}>回到今天<//>`}</div>
      <div class="cal-main"><${Month} ym=${ym} map=${map} day=${day} onDay=${pick} />
        <div class="stack"><${Panel} title=${dayName(day)} sub=${left(day)} actions=${html`<${Button} size="sm" icon="plus" onClick=${() => editEvent({ date: day })}>加日程<//>`}>
          ${of.length ? html`<ul class="cal-list">${of.map(e => html`<${Row} key=${e.id} e=${e} />`)}</ul>` : html`<p class="muted small">这一天没有日程。</p>`}<//>
          <${Countdown} all=${ahead} /></div></div>`
      : next.length ? html`<${Panel} title="接下来 12 个月" sub=${`${next.length} 项，央行会议和美国数据日程核对于 ${CHECKED}`}>${Object.entries(Object.groupBy ? Object.groupBy(next, e => e.date.slice(0, 7)) : next.reduce((a, e) => ((a[e.date.slice(0, 7)] ??= []).push(e), a), {})).map(([m, list], i) => html`<${MonthList} key=${m} m=${m} list=${list} first=${i < 2} />`)}<//>`
        : html`<${Empty} icon="calendar" title="没有符合条件的日程" desc="上面关掉的类型太多了。" action=${html`<${Button} onClick=${() => { setHidden([]); setRegion(''); }}>全部显示<//>`} />`}
  <//>`;
}
function MonthList({ m, list, first }) {
  const [open, setOpen] = useState(first);
  return html`<section class="cal-sec"><h3><button type="button" aria-expanded=${open} onClick=${() => setOpen(!open)}>${m.slice(0, 4)} 年 ${+m.slice(5)} 月<small>${list.length} 项</small></button></h3>${open && html`<ul class="cal-list wide">${list.map(e => html`<${Row} key=${e.id} e=${e} withDate />`)}</ul>`}</section>`;
}
