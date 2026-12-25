// 交易日志各页共用：读取与换算、持仓期间的日线、R 的写法。
import { html, useMemo } from '../../vendor/preact.js';
import { daysBetween, dir, fmt, today } from '../../core/format.js';
import { fx } from '../../core/fx.js';
import { market, useTick } from '../../core/market.js';
import { useCollection, useDoc } from '../../core/store.js';
import { JOURNAL_DEFAULTS, result } from '../../lib/journal.js';

export const nameOf = j => market.get(j.symbol)?.name ?? j.name ?? j.symbol;
export const R = (x, dp = 2) => (Number.isFinite(x) ? `${fmt.signed(x, dp)}R` : '—');
export const Tone = ({ v, children }) => html`<span class=${dir(v)}>${children}</span>`;
export const dayOf = t => new Date(t).toISOString().slice(0, 10);
export const isClosed = j => !!j.closeDate && Number(j.exit) > 0;

/** 开仓前 before 天到平仓后 after 天的日线 */
export function tradeBars(j, before = 0, after = 0) {
  const last = isClosed(j) ? j.closeDate : today(), all = market.bars(j.symbol, '1d', { count: daysBetween(j.openDate, today()) + before + 3 });
  const a = all.findIndex(b => dayOf(b.t) >= j.openDate);
  if (a < 0) return [];
  let z = a;
  while (z < all.length && dayOf(all[z].t) <= last) z++;
  return all.slice(Math.max(0, a - before), z + after);
}

export function useJournal() {
  const items = useCollection('journal'), [prefs] = useDoc('prefs'), [cfg] = useDoc('journal', JOURNAL_DEFAULTS), base = prefs.currency ?? 'CNY', tick = useTick(5000);
  const opts = { checklist: cfg.checklist, convert: (x, c) => fx.convert(x, c ?? 'CNY', base) };
  const closed = useMemo(() => items.filter(isClosed).map(j => result(j, opts)).sort((a, b) => (a.closeDate < b.closeDate ? 1 : a.closeDate > b.closeDate ? -1 : 0)), [items, cfg, base]);
  const open = useMemo(() => items.filter(j => !isClosed(j)).map(j => result(j, { ...opts, price: market.quote(j.symbol)?.price, now: today() })).sort((a, b) => (a.openDate < b.openDate ? 1 : -1)), [items, cfg, base, tick]);
  return { items, cfg, base, closed, open };
}
