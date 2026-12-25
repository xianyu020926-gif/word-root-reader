// 东方财富：A 股、港股、美股和主要指数，中国大陆网络可用。
import { isDaily, isoDay, num, rangeStart, SourceError } from '../upstream.mjs';

const QUOTE = 'https://push2.eastmoney.com/api/qt/ulist.np/get';
const KLINE = 'https://push2his.eastmoney.com/api/qt/stock/kline/get';
const PERIOD = { '1m': 1, '5m': 5, '15m': 15, '30m': 30, '60m': 60, '1d': 101, '1w': 102, '1mo': 103 };
// 指数在东方财富的编号和计价货币
const INDEX = {
  '^GSPC': ['100.SPX', 'USD'], '^IXIC': ['100.NDX', 'USD'], '^DJI': ['100.DJIA', 'USD'], '^HSI': ['100.HSI', 'HKD'], '^HSCE': ['100.HSCEI', 'HKD'],
  '^N225': ['100.N225', 'JPY'], '^KS11': ['100.KS11', 'KRW'], '^TWII': ['100.TWII', 'TWD'], '^FTSE': ['100.FTSE', 'GBP'], '^GDAXI': ['100.GDAXI', 'EUR'], '^FCHI': ['100.FCHI', 'EUR'],
};

/** 一个代码可能对应几个编号：美股分 105 纳斯达克、106 纽交所、107 美交所，事先不知道是哪个 */
function ids({ symbol, kind, code }) {
  if (kind === 'cn') return [`${symbol.endsWith('.SS') ? 1 : 0}.${code}`];
  if (kind === 'hk') return [`116.${code.padStart(5, '0')}`];
  if (kind === 'us') return ['105', '106', '107'].map(m => `${m}.${code.replace('-', '_')}`);
  return INDEX[symbol] ? [INDEX[symbol][0]] : [];
}

function currencyOf({ symbol, kind, code }) {
  if (kind === 'us') return 'USD';
  if (kind === 'index') return INDEX[symbol][1];
  if (kind === 'hk') return /^8\d{4}$/.test(code) ? 'CNY' : 'HKD'; // 8 开头五位数是人民币柜台
  return /^900/.test(code) ? 'USD' : /^200/.test(code) ? 'HKD' : 'CNY'; // B 股
}
const lot = s => (s.kind === 'cn' ? 100 : 1); // A 股成交量单位是手

export const eastmoney = {
  name: '东方财富',

  async quotes(list, { get }) {
    const owner = new Map(list.flatMap(s => ids(s).map(id => [id, s])));
    if (!owner.size) return [];
    const query = new URLSearchParams({ fltt: '2', invt: '2', fields: 'f2,f5,f12,f13,f14,f15,f16,f17,f18,f124', secids: [...owner.keys()].join(',') });
    const rows = (await get(`${QUOTE}?${query}`))?.data?.diff ?? [];
    return Object.values(rows).flatMap(r => {
      const s = owner.get(`${r.f13}.${r.f12}`);
      const price = Number.isFinite(num(r.f2)) ? num(r.f2) : num(r.f18); // 停牌时没有现价，用昨收
      if (!s || !(price > 0)) return [];
      return [{
        symbol: s.symbol, name: r.f14, price, prevClose: num(r.f18), open: num(r.f17), high: num(r.f15), low: num(r.f16),
        volume: num(r.f5) * lot(s), currency: currencyOf(s), time: num(r.f124) * 1000,
      }];
    });
  },

  async bars(s, { interval, range }, { get, now }) {
    if (!isDaily(interval) && !['cn', 'hk'].includes(s.kind)) throw new SourceError('empty', '只有 A 股和港股的分钟线');
    const from = isoDay(rangeStart(range, now())).replaceAll('-', '');
    for (const secid of ids(s)) {
      const query = new URLSearchParams({
        secid, klt: PERIOD[interval], fqt: '1', beg: from, end: '20500101', fields1: 'f1,f2,f3,f4,f5,f6', fields2: 'f51,f52,f53,f54,f55,f56',
      });
      const data = (await get(`${KLINE}?${query}`))?.data;
      if (!data?.klines?.length) continue;
      // 每行：日期,开,收,高,低,量
      const bars = data.klines.map(line => {
        const [date, o, c, h, l, v] = line.split(',');
        const t = Date.parse(isDaily(interval) ? `${date}T00:00:00Z` : `${date.replace(' ', 'T')}:00+08:00`);
        return { t, o: num(o), h: num(h), l: num(l), c: num(c), v: num(v) * lot(s) };
      });
      // 前复权会把很早的价格减成零或负数，这一段不能用来算收益率
      const bad = bars.findLastIndex(b => !(b.l > 0));
      return { name: data.name, currency: currencyOf(s), adjust: '前复权', bars: bars.slice(bad + 1) };
    }
    throw new SourceError('empty', '没有这个代码');
  },
};
