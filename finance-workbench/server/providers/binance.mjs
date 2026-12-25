// 币安公开行情：加密资产，以 USDT 计价。
import { each, num, rangeStart, SourceError } from '../upstream.mjs';

const HOST = 'https://data-api.binance.vision/api/v3';
const INTERVAL = { '60m': '1h', '1mo': '1M' };
const PAGE = 1000;
const pairOf = s => s.symbol.replace(/-USDT?$/, 'USDT');

export const binance = {
  name: '币安',

  quotes: (list, { get }) => each(list, async s => {
    const d = await get(`${HOST}/ticker/24hr?symbol=${pairOf(s)}`);
    if (!(num(d?.lastPrice) > 0)) throw new SourceError('empty', '没有报价');
    // 7×24 小时交易没有昨收，用 24 小时前的价格
    return {
      symbol: s.symbol, name: s.symbol.replace(/-.*/, ''), price: num(d.lastPrice), prevClose: num(d.openPrice), open: num(d.openPrice),
      high: num(d.highPrice), low: num(d.lowPrice), volume: num(d.volume), currency: 'USD', time: num(d.closeTime),
    };
  }),

  async bars(s, { interval, range }, { get, now }) {
    const rows = [];
    let start = rangeStart(range, now());
    for (let page = 0; page < 5; page++) {
      const query = new URLSearchParams({ symbol: pairOf(s), interval: INTERVAL[interval] ?? interval, limit: PAGE, startTime: start });
      const part = await get(`${HOST}/klines?${query}`);
      if (!Array.isArray(part)) throw new SourceError('format', '返回内容无法识别');
      rows.push(...part);
      if (part.length < PAGE) break;
      start = part.at(-1)[0] + 1;
    }
    const bars = rows.map(([t, o, h, l, c, v]) => ({ t, o: num(o), h: num(h), l: num(l), c: num(c), v: num(v) }));
    return { name: s.symbol.replace(/-.*/, ''), currency: 'USD', adjust: '以 USDT 计价', bars };
  },
};
