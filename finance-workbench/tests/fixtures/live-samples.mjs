// 各数据源的响应样本，供 server.test.mjs 使用。
// 按公开接口的格式手工构造，价格是编的，不是从真实接口录制的响应。
const at = iso => Date.parse(iso) / 1000;

export const yahooChart = {
  chart: {
    result: [{
      meta: {
        currency: 'USD', symbol: 'AAPL', exchangeName: 'NMS', instrumentType: 'EQUITY', regularMarketTime: at('2026-01-05T21:00:01Z'), gmtoffset: -18000, exchangeTimezoneName: 'America/New_York',
        regularMarketPrice: 271.29998779296875, regularMarketDayHigh: 272.9, regularMarketDayLow: 268.4, regularMarketVolume: 45000000, shortName: 'Apple Inc.', chartPreviousClose: 260, dataGranularity: '1d', range: '5d',
      },
      // 第一根在夏令时（开盘 13:30 UTC），其余在冬令时（14:30 UTC）；倒数第二行没有成交，各项为 null
      timestamp: ['2025-10-31T13:30:00Z', '2025-12-31T14:30:00Z', '2026-01-02T14:30:00Z', '2026-01-03T14:30:00Z', '2026-01-05T21:00:01Z'].map(at),
      indicators: {
        quote: [{
          open: [265.1, 268, 267.5, null, 270], high: [266, 270, 269.99, null, 272.9], low: [264, 267.2, 266.01, null, 268.4],
          close: [265.5, 269.5, 269.1000061035156, null, 271.2999877929688], volume: [40000000, 38000000, 41000000, null, 45000000],
        }],
        adjclose: [{ adjclose: [265.2, 269.2, 269.1, null, 271.3] }],
      },
    }],
    error: null,
  },
};
export const yahooMissing = { chart: { result: null, error: { code: 'Not Found', description: 'No data found, symbol may be delisted' } } };
export const yahooSearch = {
  count: 4,
  quotes: [
    { exchange: 'NMS', shortname: 'Apple Inc.', quoteType: 'EQUITY', symbol: 'AAPL', exchDisp: 'NASDAQ' },
    { exchange: 'FRA', longname: 'Apple Inc.', quoteType: 'EQUITY', symbol: 'APC.F', exchDisp: 'Frankfurt' },
    { exchange: 'OPR', shortname: 'AAPL Jan 2026 call', quoteType: 'OPTION', symbol: 'AAPL260116C00200000' },
    { index: 'quotes', name: '没有代码的条目' },
  ],
  news: [],
};

// f2 现价 f5 量（手） f12 代码 f13 市场 f14 名称 f15 高 f16 低 f17 开 f18 昨收 f124 时间；停牌时价格是 '-'
export const eastmoneyQuotes = {
  rc: 0, data: { total: 3, diff: [
    { f2: 1405, f5: 25013, f12: '600519', f13: 1, f14: '贵州茅台', f15: 1410.88, f16: 1395.01, f17: 1400, f18: 1398.5, f124: at('2026-01-05T07:00:03Z') },
    { f2: '-', f5: '-', f12: '000099', f13: 0, f14: '停牌样本', f15: '-', f16: '-', f17: '-', f18: 12.3, f124: at('2026-01-05T07:00:03Z') },
    { f2: 600.5, f5: 12345678, f12: '00700', f13: 116, f14: '腾讯控股', f15: 604, f16: 595.5, f17: 599, f18: 598, f124: at('2026-01-05T08:08:12Z') },
  ] },
};
// 每行：日期,开,收,高,低,量,额,振幅。第一行是前复权减成负数的早期价格
export const eastmoneyKline = {
  rc: 0, data: { code: '600519', market: 1, name: '贵州茅台', decimal: 2, klines: [
    '2005-03-01,-3.10,-2.95,-2.90,-3.20,9000,30000000.00,2.10',
    '2025-12-31,1390.00,1395.00,1399.00,1388.00,21000,2900000000.00,0.79',
    '2026-01-05,1400.00,1405.00,1410.88,1395.01,25013,3511350000.00,1.13',
  ] },
};
export const eastmoneyMinutes = { rc: 0, data: { code: '600519', market: 1, name: '贵州茅台', klines: ['2026-01-05 09:35,1400.00,1401.00,1402.00,1399.00,500,70000000.00,0.2', '2026-01-05 09:40,1401.00,1403.00,1403.50,1400.50,420,58000000.00,0.2'] } };
export const eastmoneyNone = { rc: 100, data: null };

// GBK 编码的原始字节（base64）：600519、停牌的 000099、00700、AAPL
export const tencentQuotes = Buffer.from('dl9zaDYwMDUxOT0iMX6589bdw6nMqH42MDA1MTl+MTQwNS4wMH4xMzk4LjUwfjE0MDAuMDB+MjUwMTN+MTI1MDB+MTI1MTN+MTQwNC45OX4zfjE0MDQuNTB+OH4xNDA0LjAwfjIxfjE0MDMuODB+Mn'
  + '4xNDAzLjUwfjV+MTQwNS4wMH42fjE0MDUuMjB+NH4xNDA1LjUwfjl+MTQwNS44OH4xfjE0MDYuMDB+MzB+fjIwMjYwMTA1MTUwMDAzfjYuNTB+MC40Nn4xNDEwLjg4fjEzOTUuMDF+MTQwNS4wMC8y'
  + 'NTAxMy8zNTExMzUwMDAwfjI1MDEzfjM1MTEzNX4wLjIwIjsKdl9zejAwMDA5OT0iNTF+zaPFxtH5sb5+MDAwMDk5fjAuMDB+MTIuMzB+MC4wMH4wfjB+MH4wLjAwfjB+MC4wMH4wfjAuMDB+MH4wLj'
  + 'AwfjB+MC4wMH4wfjAuMDB+MH4wLjAwfjB+MC4wMH4wfjAuMDB+MH4wLjAwfjB+fjIwMjYwMTA1MTUwMDAzfjAuMDB+MC4wMH4wLjAwfjAuMDB+MC4wMC8wLzB+MH4wfjAuMDAiOwp2X2hrMDA3MDA9'
  + 'IjEwMH7M2tG2v9i5yX4wMDcwMH42MDAuNTAwfjU5OC4wMDB+NTk5LjAwMH4xMjM0NTY3OC4wfjB+MH42MDAuNTAwfjB+MH4wfjB+MH4wfjB+MH4wfjYwMC41MDB+MH4wfjB+MH4wfjB+MH4wfjB+MT'
  + 'IzNDU2NzguMH4yMDI2LzAxLzA1IDE2OjA4OjEyfjIuNTAwfjAuNDJ+NjA0LjAwMH41OTUuNTAwfjYwMC41MDB+MTIzNDU2NzguMH43NDAwMDAwMDAwLjAwMH4wIjsKdl91c0FBUEw9IjIwMH7Gu7n7'
  + 'fkFBUEwuT1F+MjcxLjMwfjI2OS4xMH4yNzAuMDB+NDUwMDAwMDB+MH4wfjI3MS4yOH4xfjB+MH4wfjB+MH4wfjB+MH4yNzEuMjh+MX4wfjB+MH4wfjB+MH4wfjB+fjIwMjYtMDEtMDUgMTY6MDA6MD'
  + 'J+Mi4yMH4wLjgyfjI3Mi45MH4yNjguNDB+VVNEfjQ1MDAwMDAwfjEyMjAwMDAwMDAwfjAuMzAiOwo=', 'base64');
export const tencentNone = Buffer.from('v_pv_none_match="1";\n');
export const tencentSearch = Buffer.from(String.raw`v_hint="sh~600519~\u8d35\u5dde\u8305\u53f0~gzmt~GP-A^hk~00700~\u817e\u8baf\u63a7\u80a1~txkg~GP^us~aapl.oq~\u82f9\u679c~*~GP^us~.inx~\u6807\u666e500~*~ZS^sh~510300~\u6caa\u6df1300ETF~hs300etf~ETF^jj~000001~\u534e\u590f\u6210\u957f~hxcz~KJ"` + '\n');
export const tencentSearchNone = Buffer.from('v_hint="N"\n');

export const binanceTicker = { symbol: 'BTCUSDT', openPrice: '90000.00', highPrice: '93500.00', lowPrice: '89500.10', lastPrice: '92500.50', volume: '15000.5', closeTime: Date.parse('2026-01-05T12:00:00Z') };
/** n 根从 start 开始的日线，格式与 klines 接口一致 */
export const binanceKlines = (start, n) => Array.from({ length: n }, (_, i) => {
  const t = start + i * 86400000;
  return [t, '100.0', '110.0', '95.0', String(100 + (i % 7)), '12.5', t + 86399999, '1250', 10, '6', '600', '0'];
});

export const frankfurterLatest = { amount: 1, base: 'USD', date: '2026-01-05', rates: { CNY: 6.98, EUR: 0.86, JPY: 155.2 } };
export const frankfurterSeries = { amount: 1, base: 'USD', start_date: '2025-12-31', end_date: '2026-01-05', rates: { '2026-01-05': { CNY: 6.98 }, '2025-12-31': { CNY: 6.99 }, '2026-01-02': { CNY: 6.985 } } };
export const ecbDaily = `<?xml version="1.0" encoding="UTF-8"?>
<gesmes:Envelope xmlns:gesmes="http://www.gesmes.org/xml/2002-08-01"><gesmes:subject>Reference rates</gesmes:subject>
<Cube><Cube time='2026-01-05'><Cube currency='USD' rate='1.16'/><Cube currency='JPY' rate='180.0'/><Cube currency='GBP' rate='0.87'/><Cube currency='CNY' rate='8.12'/><Cube currency='HKD' rate='9.03'/></Cube></Cube></gesmes:Envelope>`;
export const htmlPage = '<!DOCTYPE html><html><head><title>Will be right back</title></head><body>请稍后再试</body></html>';
