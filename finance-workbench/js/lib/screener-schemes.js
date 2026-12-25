// 内置选股方案。阈值是常见取法，只是起点，套用后可以逐条改。
const all = (...rules) => ({ join: 'and', groups: [{ join: 'and', rules: rules.map(([field, op, value]) => ({ field, op, value })) }] });

export const SCHEMES = [
  { id: 'value', name: '低估值高股息', logic: '市盈率、市净率都低，股息率在 3% 以上', screen: all(['pe', '<=', 20], ['pb', '<=', 2.5], ['dividendYield', '>=', 0.03]) },
  { id: 'growth', name: '优质成长', logic: '资本回报高，营收和利润都在两位数增长', screen: all(['roe', '>=', 0.15], ['revGrowth', '>=', 0.12], ['profitGrowth', '>=', 0.12], ['debtRatio', '<=', 0.6]) },
  { id: 'garp', name: '合理价格成长', logic: '利润有增长，而市盈率相对增速不贵（GARP）', screen: all(['peg', '<=', 1.5], ['pe', '<=', 40], ['profitGrowth', '>=', 0.08]) },
  { id: 'cash', name: '现金牛', logic: '自由现金流相对市值高，并且愿意分红', screen: all(['fcfYield', '>=', 0.05], ['dividendYield', '>=', 0.02], ['interestCover', '>=', 5]) },
  { id: 'lowvol', name: '低波动', logic: '波动率、Beta 和回撤都小', screen: all(['vol60', '<=', 0.25], ['beta', '<=', 0.9], ['maxDD', '<=', 0.25]) },
  { id: 'breakout', name: '突破新高', logic: '离 52 周高点不到 3%，近 20 日上涨', screen: all(['fromHigh', '<=', 0.03], ['r20', '>=', 0.03]) },
  { id: 'rebound', name: '超跌反弹', logic: '从高点跌去两成以上，近 5 日开始回升', screen: all(['fromHigh', '>=', 0.2], ['r60', '<=', -0.05], ['r5', '>', 0]) },
  { id: 'trend', name: '均线多头', logic: '均线多头排列，并且没有涨得离 20 日线太远', screen: all(['maBull', '=', true], ['gap20', '<=', 0.1]) },
  { id: 'volume', name: '放量上涨', logic: '今天上涨，成交量明显大于平时', screen: all(['pct', '>=', 0.005], ['volRatio', '>=', 1.2]) },
  { id: 'macd', name: 'MACD 金叉', logic: '最近 5 天出现金叉，价格在 60 日均线上方', screen: all(['macdGold', '<=', 5], ['gap60', '>=', 0]) },
  { id: 'pullback', name: '上升趋势回调', logic: '长期趋势向上，短期回到 20 日均线以下', screen: all(['gap250', '>=', 0], ['r250', '>=', 0.1], ['gap20', '<=', 0]) },
  { id: 'oversold', name: '布林下轨', logic: '价格贴近布林带下轨，RSI 不高', screen: all(['bollPos', '<=', 0.15], ['rsi14', '<=', 45]) },
  { id: 'small', name: '小市值', logic: '市值 500 亿元以下，仍然盈利', screen: all(['cap', '<=', 500], ['netMargin', '>', 0]) },
  { id: 'quality', name: '高回报低市净率', logic: 'ROE 在 12% 以上，市净率不超过 3 倍', screen: all(['roe', '>=', 0.12], ['pb', '<=', 3]) },
  { id: 'defence', name: '防御行业', logic: '公用事业、食品饮料、医药、通信里波动较小的', screen: all(['sector', 'in', ['公用事业', '食品饮料', '医药', '通信']], ['vol60', '<=', 0.32]) },
  {
    id: 'leverage', name: '高杠杆预警', logic: '负债率高，或者利润盖不住几倍利息（不含金融业）',
    screen: { join: 'and', groups: [{ join: 'and', rules: [{ field: 'sector', op: 'notin', value: ['银行', '非银金融'] }] }, { join: 'or', rules: [{ field: 'debtRatio', op: '>=', value: 0.65 }, { field: 'interestCover', op: '<=', value: 5 }, { field: 'netDebtCap', op: '>=', value: 0.5 }] }] },
  },
];
