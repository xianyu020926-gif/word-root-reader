// 复盘：按周或按月带出数字，回答三个问题，存成一篇笔记。
import { html, useMemo, useState } from '../../vendor/preact.js';
import { dir, fmt, today } from '../../core/format.js';
import { go } from '../../core/router.js';
import { store, useCollection } from '../../core/store.js';
import { periodOf, REVIEW_ASKS, reviewBody, shiftPeriod, summarize } from '../../lib/journal.js';
import { Button, Field, IconButton, Panel, Seg, Stats, Table, Textarea, toast } from '../../ui/kit.js';
import { openDetail, tradeColumns } from './list.js';
import { R } from './parts.js';

function Answers({ period, s, list, base, note }) {
  const [a, setA] = useState(note?.journalReview?.answers ?? {});
  const save = () => {
    store.put('notes', { pinned: false, createdAt: Date.now(), ...note, id: `jr-${period.id}`, title: `交易复盘：${period.label}`, body: reviewBody(period, s, a, x => fmt.smoney(x, base, 0)), symbols: [...new Set(list.map(t => t.symbol))], tags: ['交易复盘'], updatedAt: Date.now(), journalReview: { period: period.id, answers: a } });
    toast('复盘已存为笔记', { action: '打开笔记', onAction: () => go('notes', { id: `jr-${period.id}` }) });
  };
  return html`<${Panel} title="三个问题" sub=${note ? '这段时间已经写过复盘，保存会覆盖。' : '写完存成一篇笔记，数字会一起记下来。'}><div class="stack">${REVIEW_ASKS.map(q => html`<${Field} key=${q.key} label=${q.label}><${Textarea} rows=${3} value=${a[q.key] ?? ''} onInput=${v => setA(x => ({ ...x, [q.key]: v }))} aria-label=${q.label} /><//>`)}
    <div><${Button} kind="primary" onClick=${save}>保存复盘<//></div></div><//>`;
}

export function Review({ closed, base }) {
  const notes = useCollection('notes'), [kind, setKind] = useState('month'), [at, setAt] = useState(closed[0]?.closeDate ?? today());
  const period = periodOf(kind, at), within = p => closed.filter(t => t.closeDate >= p.from && t.closeDate <= p.to), list = within(period);
  const s = summarize(list), prev = useMemo(() => summarize(within(shiftPeriod(period, -1))), [closed, period.id]), M = x => fmt.smoney(x, base, 0), word = kind === 'week' ? '上周' : '上月';
  const kept = list.filter(t => Number.isFinite(t.kept)), past = notes.filter(n => n.journalReview).sort((a, b) => (a.id < b.id ? 1 : -1));
  const was = f => (prev.n ? `${word} ${f}` : `${word}没有平仓`);
  return html`<div class="stack pf-sections">
    <div class="spread jn-cal-h"><div class="row"><${IconButton} icon="left" label="上一段" onClick=${() => setAt(shiftPeriod(period, -1).from)} /><h2>${period.label}</h2><${IconButton} icon="right" label="下一段" disabled=${period.to >= today()} onClick=${() => setAt(shiftPeriod(period, 1).from)} /><span class="muted small">${period.from} 至 ${period.to}</span></div>
      <${Seg} label="周期" value=${kind} onChange=${setKind} items=${[{ id: 'week', label: '按周' }, { id: 'month', label: '按月' }]} /></div>
    <${Stats} items=${[
      { label: '平仓', value: `${s.n} 笔`, hint: `${word} ${prev.n} 笔` }, { label: '盈亏', value: s.n ? M(s.total) : '—', dir: dir(s.total), hint: was(M(prev.total)) }, { label: '胜率', value: fmt.pct(s.winRate, 0), hint: was(fmt.pct(prev.winRate, 0)) },
      { label: '平均 R', value: R(s.avgR), dir: dir(s.avgR), hint: was(R(prev.avgR)) }, { label: '清单全部做到', value: kept.length ? `${kept.filter(t => t.kept === 1).length} / ${kept.length}` : '—', hint: '填了清单的交易' },
    ]} />
    ${list.length > 0 && html`<${Table} key=${period.id} rows=${list} rowKey=${t => t.id} onRow=${openDetail} columns=${tradeColumns(base)} />`}
    <${Answers} key=${period.id} period=${period} s=${s} list=${list} base=${base} note=${notes.find(n => n.id === `jr-${period.id}`)} />
    ${past.length > 0 && html`<${Panel} title="写过的复盘"><ul class="jn-past">${past.map(n => html`<li key=${n.id}><button type="button" class="link" onClick=${() => go('notes', { id: n.id })}>${n.title}</button></li>`)}</ul><//>`}
  </div>`;
}
