// 日历：每个平仓日的盈亏。
import { html, useMemo, useState } from '../../vendor/preact.js';
import { addMonths, dir, fmt, today } from '../../core/format.js';
import { daily, monthCells, summarize } from '../../lib/journal.js';
import { IconButton, Table } from '../../ui/kit.js';
import { openDetail, tradeColumns } from './list.js';
import { R } from './parts.js';

export function Calendar({ closed, base }) {
  const [ym, setYm] = useState((closed[0]?.closeDate ?? today()).slice(0, 7)), [day, setDay] = useState('');
  const map = useMemo(() => daily(closed), [closed]), top = useMemo(() => Math.max(1, ...[...map.values()].map(d => Math.abs(d.value))), [map]);
  const list = closed.filter(t => t.closeDate.startsWith(day || ym)), s = summarize(closed.filter(t => t.closeDate.startsWith(ym)));
  const months = useMemo(() => { const by = new Map(); for (const t of closed) by.set(t.closeDate.slice(0, 7), (by.get(t.closeDate.slice(0, 7)) ?? 0) + t.value); return Array.from({ length: 12 }, (_, i) => addMonths(`${today().slice(0, 7)}-01`, i - 11).slice(0, 7)).map(m => [m, by.get(m)]); }, [closed]);
  const move = n => { setYm(addMonths(`${ym}-01`, n).slice(0, 7)); setDay(''); };
  return html`<div class="stack">
    <div class="jn-months" role="group" aria-label="最近 12 个月">${months.map(([m, v]) => html`<button key=${m} type="button" aria-pressed=${m === ym} onClick=${() => { setYm(m); setDay(''); }}><span>${m.endsWith('-01') || m === months[0][0] ? `${m.slice(2, 4)} 年 ` : ''}${+m.slice(5)} 月</span><b class=${dir(v ?? 0)}>${v === undefined ? '—' : `${v >= 0 ? '+' : '−'}${fmt.compact(Math.abs(v))}`}</b></button>`)}</div>
    <div class="spread jn-cal-h"><div class="row"><${IconButton} icon="left" label="上个月" onClick=${() => move(-1)} /><h2>${fmt.month(`${ym}-01`)}</h2><${IconButton} icon="right" label="下个月" onClick=${() => move(1)} disabled=${ym >= today().slice(0, 7)} /></div>
      <p>${s.n ? html`平仓 ${s.n} 笔，<b class=${dir(s.total)}>${fmt.smoney(s.total, base, 0)}</b>，${R(s.totalR, 1)}` : html`<span class="muted">这个月没有平仓</span>`}</p></div>
    <div class="jn-cal" role="group" aria-label=${`${ym} 每日盈亏`}>${['一', '二', '三', '四', '五', '六', '日'].map(w => html`<span key=${w} class="jn-w">${w}</span>`)}
      ${monthCells(ym).map((d, i) => {
        const x = d && map.get(d);
        if (!d) return html`<span key=${`e${i}`}></span>`;
        if (!x) return html`<span key=${d} class="jn-d muted">${+d.slice(8)}</span>`;
        return html`<button key=${d} type="button" class="jn-d" aria-pressed=${day === d} aria-label=${`${d}，${x.n} 笔，${fmt.smoney(x.value, base, 0)}`} style=${`background:color-mix(in srgb, var(${x.value >= 0 ? '--rise' : '--fall'}) ${Math.round(8 + 34 * Math.sqrt(Math.abs(x.value) / top))}%, transparent)`} onClick=${() => setDay(day === d ? '' : d)}>
          <span>${+d.slice(8)}</span><b>${x.value >= 0 ? '+' : '−'}${fmt.compact(Math.abs(x.value))}</b><small>${x.n} 笔</small></button>`;
      })}</div>
    <p class="muted small">按平仓日计，单位 ${base}。${day ? `下面是 ${day} 的交易，再点一次看整月。` : '点有颜色的日期看当天的交易。'}</p>
    ${list.length > 0 && html`<${Table} key=${day || ym} rows=${list} rowKey=${t => t.id} onRow=${openDetail} columns=${tradeColumns(base)} />`}
  </div>`;
}
