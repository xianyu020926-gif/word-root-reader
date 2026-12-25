// 雅虎财经：全球股票、指数、外汇、期货。中国大陆网络通常连不上。
import { DAY, each, isDaily, num, SourceError } from '../upstream.mjs';

const HOST = 'https://query1.finance.yahoo.com';
const INTERVAL = { '1w': '1wk' };
// 部分市场按最小货币单位报价，换回标准单位
const MINOR = { GBp: ['GBP', 100], GBX: ['GBP', 100], ZAc: ['ZAR', 100], ILA: ['ILS', 100] };
const TYPE = { EQUITY: 'stock', ETF: 'etf', MUTUALFUND: 'custom', INDEX: 'index', CURRENCY: 'fx', FUTURE: 'commodity', CRYPTOCURRENCY: 'crypto' };

// 价格是单精度浮点数，271.3 会写成 271.29998779296875：找回原来的写法
const exact = x => {
  const single = Math.fround(x);
  if (Math.abs(x - single) > Math.abs(x) * 1e-14) return x; // 本来就是正常的双精度数
  for (let digits = 1; digits < 9; digits++) {
    const y = Number(x.toPrecision(digits));
    if (Math.fround(y) === single) return y;
  }
  return x;
};

// 日线时间戳是当地开盘时刻或零点。接口只给当前的时差，夏令时切换会差 1 小时，所以多加 1 小时再取日期
const localDay = (sec, offset) => Math.floor((sec + offset + 3600) / 86400) * DAY;

async function chart(get, symbol, interval, range) {
  const query = new URLSearchParams({ interval: INTERVAL[interval] ?? interval, range, includePrePost: 'false' });
  const body = await get(`${HOST}/v8/finance/chart/${encodeURIComponent(symbol)}?${query}`);
  const result = body?.chart?.result?.[0];
  if (!result?.meta) throw new SourceError('empty', '没有这个代码');

  const { meta, timestamp = [], indicators } = result;
  const q = indicators?.quote?.[0] ?? {};
  const [currency, unit] = MINOR[meta.currency] ?? [meta.currency || 'USD', 1];
  const offset = meta.gmtoffset ?? 0;
  const price = x => exact(num(x)) / unit;
  return {
    name: meta.shortName || meta.longName || symbol,
    currency,
    bars: timestamp.map((sec, i) => ({
      t: isDaily(interval) ? localDay(sec, offset) : sec * 1000,
      o: price(q.open?.[i]), h: price(q.high?.[i]), l: price(q.low?.[i]), c: price(q.close?.[i]), v: num(q.volume?.[i]),
    })),
    now: {
      price: price(meta.regularMarketPrice), high: price(meta.regularMarketDayHigh), low: price(meta.regularMarketDayLow), volume: num(meta.regularMarketVolume),
      prevClose: price(meta.previousClose ?? meta.chartPreviousClose), time: num(meta.regularMarketTime) * 1000, day: localDay(num(meta.regularMarketTime), offset),
    },
  };
}

export const yahoo = {
  name: '雅虎财经',

  quotes: (list, { get }) => each(list, async ({ symbol }) => {
    const { name, currency, bars, now } = await chart(get, symbol, '1d', '5d');
    const closed = bars.filter(b => Number.isFinite(b.c));
    const price = Number.isFinite(now.price) ? now.price : closed.at(-1)?.c;
    if (!Number.isFinite(price)) throw new SourceError('empty', '没有报价');
    return {
      symbol, name, price, currency, high: now.high, low: now.low, volume: now.volume, time: now.time,
      open: closed.findLast(b => b.t === now.day)?.o,
      prevClose: closed.findLast(b => b.t < now.day)?.c ?? now.prevClose,
    };
  }),

  async bars({ symbol }, { interval, range }, { get }) {
    const { name, currency, bars } = await chart(get, symbol, interval, range);
    return { name, currency, adjust: '已按拆股调整，不含分红', bars };
  },

  async search(q, { get }) {
    const body = await get(`${HOST}/v1/finance/search?${new URLSearchParams({ q, quotesCount: '12', newsCount: '0' })}`);
    return (body?.quotes ?? []).filter(x => x.symbol && TYPE[x.quoteType]).map(x => ({
      symbol: x.symbol, name: x.shortname || x.longname || x.symbol, type: TYPE[x.quoteType], exchange: x.exchDisp || x.exchange || '',
    }));
  },
};
