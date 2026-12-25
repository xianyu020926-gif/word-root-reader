// 汇率：Frankfurter（欧洲央行参考汇率的公开接口），备用直接读欧洲央行的每日文件。每个工作日更新一次。
import { DAY, each, isoDay, num, rangeStart, SourceError } from '../upstream.mjs';

const HOST = 'https://api.frankfurter.dev/v1';
const ECB = 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml';
const YEAR = 360 * DAY;
const split = ({ symbol }) => [symbol.slice(0, 3), symbol.slice(3, 6)];
const pairName = s => split(s).join('/');

/** → [{t, c}]，按日期升序。跨度大的查询可能只返回周数据，所以按年分段取，最多 10 段 */
async function series(get, s, from, now) {
  const [base, quote] = split(s);
  const starts = [];
  for (let end = now; end > from && starts.length < 10; end -= YEAR) starts.push([Math.max(from, end - YEAR), end]);
  // 任何一段失败都整体报错，不返回中间缺一块的数据；没有数据的早期年份除外
  const parts = await Promise.all(starts.map(([a, b]) => get(`${HOST}/${isoDay(a)}..${isoDay(b)}?${new URLSearchParams({ base, symbols: quote })}`)
    .catch(e => { if (e.code !== 'empty') throw e; })));
  const rows = new Map(parts.flatMap(p => Object.entries(p?.rates ?? {})).map(([date, r]) => [Date.parse(`${date}T00:00:00Z`), num(r[quote])]));
  const out = [...rows].filter(([, c]) => c > 0).map(([t, c]) => ({ t, c })).sort((a, b) => a.t - b.t);
  if (!out.length) throw new SourceError('empty', '没有这个货币对');
  return out;
}

export const frankfurter = {
  name: '欧洲央行参考汇率',

  quotes: (list, { get, now }) => each(list, async s => {
    const rows = await series(get, s, now() - 12 * DAY, now());
    const { t, c } = rows.at(-1);
    return { symbol: s.symbol, name: pairName(s), price: c, prevClose: rows.at(-2)?.c ?? c, open: c, high: c, low: c, volume: 0, currency: split(s)[1], time: t + 15 * 3600000 };
  }),

  async bars(s, { interval, range }, { get, now }) {
    if (interval !== '1d') throw new SourceError('empty', '只有日线');
    const rows = await series(get, s, Math.max(Date.UTC(1999, 0, 4), rangeStart(range, now())), now());
    return { name: pairName(s), currency: split(s)[1], adjust: '每日参考价，不是成交价', bars: rows.map(({ t, c }) => ({ t, o: c, h: c, l: c, c, v: 0 })) };
  },

  /** → {base, date, rates}：1 单位 base 折合多少各币种 */
  async fx(base, { get }) {
    const body = await get(`${HOST}/latest?${new URLSearchParams({ base })}`);
    if (!body?.rates || !body.date) throw new SourceError('empty', '没有这个币种');
    return { base, date: body.date, rates: body.rates };
  },
};

export const ecb = {
  name: '欧洲央行',
  async fx(base, { get }) {
    const xml = await get(ECB, { as: 'text' });
    const date = /time=['"](\d{4}-\d{2}-\d{2})['"]/.exec(xml)?.[1];
    const euro = { EUR: 1 };
    for (const [, code, rate] of xml.matchAll(/currency=['"]([A-Z]{3})['"]\s+rate=['"]([\d.]+)['"]/g)) euro[code] = Number(rate);
    if (!date || Object.keys(euro).length < 5) throw new SourceError('format', '返回内容无法识别');
    if (!euro[base]) throw new SourceError('empty', '没有这个币种');
    const rates = Object.fromEntries(Object.entries(euro).filter(([code]) => code !== base).map(([code, r]) => [code, r / euro[base]]));
    return { base, date, rates };
  },
};
