// 示例：两个组合和它们的交易记录。成交价取自模拟市场当天收盘价，保证和图表对得上。
import { sim } from '../core/sim.js';
import { addDays, today, parseDate } from '../core/format.js';

const priceOn = (symbol, date) => {
  const d = parseDate(date);
  const ms = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) + 15.9 * 3600000;
  const [bar] = sim.dailyBars(symbol, Math.min(ms, Date.now()), 1);
  return bar.c;
};

export function portfolioDemo() {
  const now = today();
  const back = n => addDays(now, -n);
  let k = 0;
  const held = new Map();
  /** 买入按金额折成整手；卖出按持仓比例。模拟价随日期变化，这样写现金不会透支 */
  const tx = (pf, daysAgo, type, symbol, size, extra = {}) => {
    const inst = sim.instruments.find(i => i.symbol === symbol);
    const date = back(daysAgo);
    const price = priceOn(symbol, date);
    const lot = inst.lot || 1;
    const have = held.get(symbol) ?? 0;
    const qty = type === 'buy' ? Math.max(1, Math.floor(size / price / lot)) * lot : size === 1 ? have : Math.max(1, Math.round((have * size) / lot)) * lot;
    held.set(symbol, have + (type === 'buy' ? qty : -qty));
    const gross = price * qty;
    const fee = Math.max(inst.currency === 'JPY' ? 0 : inst.currency === 'CNY' ? 5 : 1, +(gross * 0.00025).toFixed(inst.currency === 'JPY' ? 0 : 2));
    return {
      id: `demo-t${++k}`, portfolioId: pf, date, type, symbol, qty, price, fee,
      tax: type === 'sell' && inst.currency === 'CNY' && inst.type === 'stock' ? +(gross * 0.0005).toFixed(2) : undefined,
      currency: inst?.currency ?? 'CNY', note: '', ...extra,
    };
  };
  const cash = (pf, daysAgo, type, amount, currency, note) => ({ id: `demo-t${++k}`, portfolioId: pf, date: back(daysAgo), type, amount, currency, note });

  return {
    portfolios: [
      { id: 'demo-core', name: '长期组合', currency: 'CNY', benchmark: 'IDX300', method: 'avg', note: '股债金分散，低频调仓' },
      { id: 'demo-global', name: '海外组合', currency: 'USD', benchmark: 'USX500', method: 'avg', note: '美股与日股，美元计价' },
    ],
    transactions: [
      cash('demo-core', 640, 'deposit', 400000, 'CNY', '首次入金'),
      tx('demo-core', 638, 'buy', 'ETF300', 70000),
      tx('demo-core', 636, 'buy', 'HQYH', 45000),
      tx('demo-core', 610, 'buy', 'DLJY', 100000),
      tx('demo-core', 588, 'buy', 'ETFBND', 70000),
      tx('demo-core', 540, 'buy', 'LCDC', 35000),
      tx('demo-core', 512, 'buy', 'ETFGLD', 40000),
      cash('demo-core', 455, 'deposit', 120000, 'CNY', '年终奖转入'),
      tx('demo-core', 452, 'buy', 'XLBD', 45000),
      tx('demo-core', 430, 'buy', 'QMYY', 30000),
      tx('demo-core', 398, 'buy', 'CYQC', 35000),
      cash('demo-core', 372, 'dividend', 1810, 'CNY', '海峤银行 现金分红'),
      tx('demo-core', 340, 'sell', 'DLJY', 0.5),
      tx('demo-core', 316, 'buy', 'SXDL', 35000),
      tx('demo-core', 270, 'buy', 'TYZN', 25000),
      tx('demo-core', 233, 'sell', 'QMYY', 1),
      tx('demo-core', 205, 'buy', 'ZSKY', 30000),
      cash('demo-core', 180, 'deposit', 60000, 'CNY', '季度定投'),
      tx('demo-core', 176, 'buy', 'ETF300', 30000),
      tx('demo-core', 128, 'sell', 'XLBD', 0.25),
      tx('demo-core', 90, 'buy', 'YCWL', 25000),
      cash('demo-core', 74, 'dividend', 1106, 'CNY', '山汐电力 现金分红'),
      tx('demo-core', 41, 'buy', 'BHXN', 20000),
      tx('demo-core', 12, 'buy', 'ETFBND', 15000),

      cash('demo-global', 520, 'deposit', 40000, 'USD', '首次入金'),
      tx('demo-global', 518, 'buy', 'ETFUS', 12000),
      tx('demo-global', 500, 'buy', 'NPEAK', 8000),
      tx('demo-global', 466, 'buy', 'MAPLR', 6000),
      tx('demo-global', 410, 'buy', 'HELIC', 7000),
      cash('demo-global', 330, 'deposit', 2500000, 'JPY', '日元入金'),
      tx('demo-global', 326, 'buy', 'NAGIS', 900000),
      tx('demo-global', 324, 'buy', 'TSUKE', 900000),
      tx('demo-global', 210, 'sell', 'HELIC', 0.33),
      cash('demo-global', 160, 'dividend', 62.4, 'USD', '枫径零售 季度分红'),
      tx('demo-global', 95, 'buy', 'COBLB', 3000),
    ].map(x => (x.type === 'dividend' ? { ...x, symbol: x.note.startsWith('海峤') ? 'HQYH' : x.note.startsWith('山汐') ? 'SXDL' : 'MAPLR' } : x)),
    watchlists: [
      { id: 'demo-w1', name: '核心关注', order: 0, symbols: ['IDX300', 'XLBD', 'LCDC', 'DLJY', 'TYZN', 'HQYH', 'SXDL', 'NPEAK', 'XAU', 'BTC'] },
      { id: 'demo-w2', name: '海外', order: 1, symbols: ['USX500', 'HELIC', 'NPEAK', 'COBLB', 'MAPLR', 'JPX225', 'TSUKE', 'HOSHD'] },
      { id: 'demo-w3', name: '宏观', order: 2, symbols: ['CN10Y', 'US10Y', 'USDCNY', 'USDJPY', 'XAU', 'WTIC', 'COPPR'] },
    ],
  };
}
