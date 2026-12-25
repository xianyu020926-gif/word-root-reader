// 选股字段表，以及从日线和财务数据算出每个字段。涨跌幅、利率、占比一律小数；市值、成交额折成人民币，单位亿元。
import { adx, atr, boll, cross, macd, rsi } from './indicators.js';
import { barsPerYear, drawdown, logReturns, mean, std } from './stats.js';
import { rowMetrics } from './watchlist.js';
import { REGION } from './markets.js';

export const CATEGORIES = ['行情', '技术', '估值', '盈利', '成长', '财务健康', '分红', '基本信息'];
// [分类, 键, 名称, 类型, 默认条件, {unit, dp, hint, move}]；move 表示按涨跌着色
const RAW = [
  ['行情', 'price', '现价', 'num', ['<=', 100], { dp: 2, hint: '各市场的交易币种' }],
  ['行情', 'pct', '今日涨跌幅', 'pct', ['>=', 0.01], { move: true }],
  ['行情', 'r5', '5 日涨跌幅', 'pct', ['>=', 0.03], { move: true }],
  ['行情', 'r20', '20 日涨跌幅', 'pct', ['>=', 0.05], { move: true }],
  ['行情', 'r60', '60 日涨跌幅', 'pct', ['>=', 0.1], { move: true }],
  ['行情', 'r250', '250 日涨跌幅', 'pct', ['>=', 0.2], { move: true }],
  ['行情', 'ytd', '今年涨跌幅', 'pct', ['>=', 0.1], { move: true }],
  ['行情', 'fromHigh', '距 52 周高点', 'pct', ['<=', 0.05], { hint: '比最高价低多少' }],
  ['行情', 'fromLow', '距 52 周低点', 'pct', ['<=', 0.1], { hint: '比最低价高多少' }],
  ['行情', 'pos52', '52 周区间位置', 'pct', ['>=', 0.8], { dp: 0, hint: '0% 是最低价，100% 是最高价' }],
  ['行情', 'amount20', '20 日均成交额', 'num', ['>=', 10], { unit: '亿元', dp: 1 }],
  ['行情', 'turn20', '20 日均换手率', 'pct', ['>=', 0.005], {}],
  ['行情', 'volRatio', '量比', 'num', ['>=', 1.5], { dp: 2, hint: '当天成交量按已走时间折算，除以前 5 日均量' }],
  ['行情', 'streak', '连涨天数', 'num', ['>=', 3], { unit: '天', dp: 0, hint: '连跌为负数' }],
  ['技术', 'gap20', '偏离 20 日均线', 'pct', ['>=', 0], { move: true }],
  ['技术', 'gap60', '偏离 60 日均线', 'pct', ['>=', 0], { move: true }],
  ['技术', 'gap120', '偏离 120 日均线', 'pct', ['>=', 0], { move: true }],
  ['技术', 'gap250', '偏离 250 日均线', 'pct', ['>=', 0], { move: true }],
  ['技术', 'maBull', '均线多头排列', 'bool', ['=', true], { hint: '5 > 10 > 20 > 60 日均线' }],
  ['技术', 'macdGold', 'MACD 金叉距今', 'num', ['<=', 5], { unit: '天', dp: 0, hint: '0 是今天' }],
  ['技术', 'macdDead', 'MACD 死叉距今', 'num', ['<=', 5], { unit: '天', dp: 0, hint: '0 是今天' }],
  ['技术', 'rsi14', 'RSI(14)', 'num', ['<=', 30], { dp: 1 }],
  ['技术', 'bollPos', '布林带位置', 'pct', ['<=', 0.1], { dp: 0, hint: '0% 是下轨，100% 是上轨' }],
  ['技术', 'atrPct', 'ATR 占股价', 'pct', ['<=', 0.03], { hint: '14 日平均真实波幅 ÷ 现价' }],
  ['技术', 'adx14', 'ADX(14)', 'num', ['>=', 25], { dp: 1, hint: '趋势强弱，不分方向' }],
  ['技术', 'vol60', '年化波动率', 'pct', ['<=', 0.3], { dp: 1, hint: '最近 60 日' }],
  ['技术', 'maxDD', '一年最大回撤', 'pct', ['<=', 0.25], { dp: 1 }],
  ['技术', 'beta', 'Beta', 'num', ['<=', 1], { dp: 2 }],
  ['估值', 'cap', '总市值', 'num', ['>=', 1000], { unit: '亿元', dp: 0 }],
  ['估值', 'pe', '市盈率', 'num', ['<=', 20], { dp: 1, hint: '滚动四季；亏损时没有' }],
  ['估值', 'pb', '市净率', 'num', ['<=', 2], { dp: 2 }],
  ['估值', 'ps', '市销率', 'num', ['<=', 3], { dp: 2 }],
  ['估值', 'peg', 'PEG', 'num', ['<=', 1], { dp: 2, hint: '市盈率 ÷ 利润增速；利润没有增长时没有' }],
  ['估值', 'pcf', '市现率', 'num', ['<=', 15], { dp: 1, hint: '市值 ÷ 经营现金流' }],
  ['估值', 'evEbitda', 'EV/EBITDA', 'num', ['<=', 12], { dp: 1, hint: '银行、保险、证券不适用' }],
  ['估值', 'fcfYield', '自由现金流收益率', 'pct', ['>=', 0.04], { hint: '自由现金流 ÷ 市值' }],
  ['盈利', 'roe', 'ROE', 'pct', ['>=', 0.15], { dp: 1 }],
  ['盈利', 'roa', 'ROA', 'pct', ['>=', 0.08], { dp: 1 }],
  ['盈利', 'roic', 'ROIC', 'pct', ['>=', 0.12], { dp: 1, hint: '银行、保险、证券不适用' }],
  ['盈利', 'grossMargin', '毛利率', 'pct', ['>=', 0.4], { dp: 1 }],
  ['盈利', 'opMargin', '营业利润率', 'pct', ['>=', 0.15], { dp: 1 }],
  ['盈利', 'netMargin', '净利率', 'pct', ['>=', 0.1], { dp: 1 }],
  ['成长', 'revGrowth', '营收增速', 'pct', ['>=', 0.1], { dp: 1, hint: '滚动四季同比' }],
  ['成长', 'profitGrowth', '利润增速', 'pct', ['>=', 0.1], { dp: 1, hint: '滚动四季同比' }],
  ['成长', 'revCagr3', '营收 3 年复合增速', 'pct', ['>=', 0.1], { dp: 1 }],
  ['财务健康', 'debtRatio', '资产负债率', 'pct', ['<=', 0.6], { dp: 1 }],
  ['财务健康', 'currentRatio', '流动比率', 'num', ['>=', 1.5], { dp: 2, hint: '银行、保险、证券不适用' }],
  ['财务健康', 'interestCover', '利息保障倍数', 'num', ['>=', 5], { unit: '倍', dp: 1, hint: '没有有息负债时没有' }],
  ['财务健康', 'netDebtCap', '净负债占市值', 'pct', ['<=', 0], { dp: 1, hint: '负数表示现金多于有息负债' }],
  ['分红', 'dividendYield', '股息率', 'pct', ['>=', 0.03], {}],
  ['分红', 'payout', '分红率', 'pct', ['>=', 0.3], { dp: 0, hint: '分红 ÷ 上一财年利润' }],
  ['基本信息', 'sector', '行业', 'set', ['in', []], {}],
  ['基本信息', 'region', '市场', 'set', ['in', []], { options: Object.values(REGION) }],
  ['基本信息', 'currency', '币种', 'set', ['in', []], { options: Object.keys(REGION) }],
  ['基本信息', 'lotCost', '买一手的金额', 'num', ['<=', 10000], { unit: '元', dp: 0, hint: '折成人民币' }],
];
export const FIELDS = RAW.map(([cat, key, name, type, def, extra]) => ({ cat, key, name, type, def, dp: type === 'pct' ? 2 : 0, ...extra }));
const byKey = new Map(FIELDS.map(f => [f.key, f]));
export const fieldOf = key => byKey.get(key);

const last = x => x[x.length - 1];
/** 最近一次交叉距今几根，dir 为 1（金叉）或 −1（死叉） */
const since = (marks, dir) => { const i = marks.lastIndexOf(dir); return i < 0 ? NaN : marks.length - 1 - i; };

/** 一只股票的全部字段。bars 至少给 380 根；fund 取自 market.fundamentals；toCny 把本币换成人民币 */
export function metricsOf({ inst, bars, fund, elapsed = 1, toCny = x => x }) {
  const c = bars.map(b => b.c), n = c.length, price = last(c), f = fund ?? {};
  const back = k => (n > k ? price / c[n - 1 - k] - 1 : NaN);
  const ma = k => (n >= k ? mean(c.slice(-k)) : NaN);
  const base = rowMetrics(bars, elapsed);
  const done = bars.slice(-21, -1), { dif, dea } = macd(c), x = cross(dif, dea);
  const way = Math.sign(price - c[n - 2]);
  let streak = 0;
  for (let i = n - 1; way && i > 0 && Math.sign(c[i] - c[i - 1]) === way; i--) streak += way;
  const get = (...keys) => Object.fromEntries(keys.map(k => [k, f[k] ?? NaN]));
  return {
    symbol: inst.symbol, name: inst.name, sector: inst.sector || '未分类', region: REGION[inst.currency] ?? '其他', currency: inst.currency, spark: base.spark,
    price, pct: back(1), r5: back(5), r20: back(20), r60: back(60), r250: back(250), ytd: base.ytd,
    fromHigh: 1 - price / base.high52, fromLow: price / base.low52 - 1, pos52: base.pos52, volRatio: base.volRatio, streak,
    amount20: toCny(mean(done.map(b => b.c * b.v))) / 1e8, turn20: f.shares ? mean(done.map(b => b.v)) / (f.shares * 1e8) : NaN,
    gap20: price / ma(20) - 1, gap60: price / ma(60) - 1, gap120: price / ma(120) - 1, gap250: price / ma(250) - 1,
    maBull: n >= 60 ? ma(5) > ma(10) && ma(10) > ma(20) && ma(20) > ma(60) : null,
    macdGold: since(x, 1), macdDead: since(x, -1), rsi14: last(rsi(c)), bollPos: last(boll(c).pctB), atrPct: last(atr(bars, 14)) / price, adx14: last(adx(bars).adx),
    vol60: std(logReturns(c.slice(-61))) * Math.sqrt(barsPerYear(bars)), maxDD: -drawdown(c.slice(-365)).max,
    cap: f.marketCap ? toCny(f.marketCap) : NaN, lotCost: toCny(price * (inst.lot || 1)), netDebtCap: f.marketCap ? f.netDebt / f.marketCap : NaN,
    ...get('beta', 'pe', 'pb', 'ps', 'peg', 'pcf', 'evEbitda', 'fcfYield', 'roe', 'roa', 'roic', 'grossMargin', 'opMargin', 'netMargin',
      'revGrowth', 'profitGrowth', 'revCagr3', 'debtRatio', 'currentRatio', 'interestCover', 'dividendYield', 'payout'),
  };
}
