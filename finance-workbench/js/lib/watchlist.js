// 自选列表用到的日线统计。bars 为升序日线，末根是当天；elapsed 是当天已走完的比例，用来折算量比。
const DAY = 86400000;

export function rowMetrics(bars, elapsed = 1) {
  const n = bars.length;
  if (!n) return { r5: NaN, r20: NaN, ytd: NaN, pos52: NaN, high52: NaN, low52: NaN, volRatio: NaN, spark: [] };
  const last = bars[n - 1].c;
  const back = k => (n > k ? last / bars[n - 1 - k].c - 1 : NaN);
  const year = new Date(bars[n - 1].t).getUTCFullYear();
  const prev = bars.findLast(b => new Date(b.t).getUTCFullYear() < year);
  const from = bars[n - 1].t - 365 * DAY;
  const win = bars.filter(b => b.t > from);
  const high52 = Math.max(...win.map(b => b.h)), low52 = Math.min(...win.map(b => b.l));
  const vols = bars.slice(-6, -1).map(b => b.v);
  const avg = vols.reduce((a, x) => a + x, 0) / vols.length;
  return {
    r5: back(5), r20: back(20), ytd: prev ? last / prev.c - 1 : NaN,
    high52, low52, pos52: high52 > low52 ? (last - low52) / (high52 - low52) : NaN,
    volRatio: avg > 0 ? bars[n - 1].v / avg / elapsed : NaN,
    spark: bars.slice(-30).map(b => b.c),
  };
}

/** 从一段文字里认出标的：先按代码，再按名称。返回 {found: symbol[], missing: string[]} */
export function matchSymbols(text, instruments) {
  const byCode = new Map(instruments.map(i => [i.symbol.toUpperCase(), i.symbol]));
  const byName = new Map(instruments.map(i => [i.name.replace(/\s+/g, ''), i.symbol]));
  const found = [], missing = [];
  for (const raw of String(text).split(/[\n,，;；、\t]+|\s{2,}/).map(s => s.trim()).filter(Boolean)) {
    const whole = byCode.get(raw.toUpperCase()) ?? byName.get(raw.replace(/\s+/g, ''));
    const list = whole ? [whole] : raw.split(/\s+/).map(w => byCode.get(w.toUpperCase()) ?? byName.get(w));
    const hits = list.filter(Boolean);
    if (hits.length) found.push(...hits);
    else missing.push(raw);
  }
  return { found: [...new Set(found)], missing };
}
