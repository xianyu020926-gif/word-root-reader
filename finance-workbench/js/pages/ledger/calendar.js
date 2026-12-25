// 日历：每天花了多少，点某天看明细。
import { html, useMemo, useState } from '../../vendor/preact.js';
import { Button, Panel, Stats } from '../../ui/kit.js';
import { fmt, today } from '../../core/format.js';
import { calendarMonth, daysPassed, newestFirst } from './calc.js';
import { EntryRow, MonthNav, dayLabel, plain } from './shared.js';
import { openEntry } from './form.js';

const short = x => (x >= 1e4 ? fmt.compact(x, 1) : fmt.num(x, 0));

export function CalendarTab({ L, month, setMonth }) {
  const now = today(), [day, setDay] = useState(now), cal = useMemo(() => calendarMonth(L.entries, month, L.convert), [L, month]);
  const passed = daysPassed(month, now), spent = cal.days.filter(d => d.date <= now), top = spent.reduce((a, d) => (d.expense > (a?.expense ?? 0) ? d : a), null), total = spent.reduce((s, d) => s + d.expense, 0);
  const pick = day.startsWith(month) ? day : top?.date ?? `${month}-01`, rows = newestFirst(L.entries.filter(e => e.date === pick)), info = cal.days[+pick.slice(8) - 1];
  return html`<${MonthNav} value=${month} onChange=${setMonth} />
    <div class="grid g21"><div class="stack">
      <div class="lg-cal"><div class="lg-week" aria-hidden="true">${[...'一二三四五六日'].map(d => html`<span key=${d}>${d}</span>`)}</div>
        <div class="lg-grid">${cal.days.map((d, i) => html`<button key=${d.date} type="button" style=${`--k:${[0, 7, 14, 22, 30, 40][d.level]}%;${i ? '' : `grid-column:${cal.lead + 1}`}`} class=${d.date > now ? 'off' : ''} aria-pressed=${d.date === pick} aria-label=${`${d.day} 日，支出 ${plain(d.expense, L.base)}`} onClick=${() => setDay(d.date)}>
          <span>${d.day}</span>${d.expense > 0 && html`<b class="num">${short(d.expense)}</b>`}${d.income > 0 && html`<small class="num">+${short(d.income)}</small>`}</button>`)}</div></div>
      <p class="muted small">颜色越深，当天花得越多（按当月每天的支出排名分档，房租这样的大额不会压淡其他日子）。</p>
      <${Stats} items=${[{ label: '日均支出', value: fmt.money(passed ? total / passed : NaN, L.base) }, { label: '花得最多', value: top ? fmt.money(top.expense, L.base) : '—', hint: top ? dayLabel(top.date) : '' }, { label: '没花钱的日子', value: `${spent.filter(d => !d.expense).length} 天`, hint: `共 ${passed} 天` }]} />
    </div>
    <${Panel} title=${dayLabel(pick)} sub=${info.count ? `支出 ${plain(info.expense, L.base)}${info.income ? `，收入 ${plain(info.income, L.base)}` : ''}` : '这天没有流水'} actions=${html`<${Button} size="sm" icon="plus" onClick=${() => openEntry({ date: pick })}>记在这天<//>`}>
      <ul class="lg-list">${rows.map(e => html`<${EntryRow} key=${e.id} e=${e} L=${L} onOpen=${openEntry} />`)}</ul><//></div>`;
}
