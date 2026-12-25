// 币种表。perUSD 是内置参考汇率（1 美元折合多少该币种），只作初始值，
// 用户可在「偏好设置」手动改、让 AI 联网更新，或在本机版读取实时汇率。
export const CURRENCIES = [
  { code: 'CNY', name: '人民币', sign: '¥', dp: 2, perUSD: 7.0 },
  { code: 'USD', name: '美元', sign: '$', dp: 2, perUSD: 1 },
  { code: 'JPY', name: '日元', sign: 'JP¥', dp: 0, perUSD: 155 },
  { code: 'HKD', name: '港元', sign: 'HK$', dp: 2, perUSD: 7.8 },
  { code: 'EUR', name: '欧元', sign: '€', dp: 2, perUSD: 0.86 },
  { code: 'GBP', name: '英镑', sign: '£', dp: 2, perUSD: 0.75 },
  { code: 'AUD', name: '澳元', sign: 'A$', dp: 2, perUSD: 1.5 },
  { code: 'CAD', name: '加元', sign: 'C$', dp: 2, perUSD: 1.38 },
  { code: 'CHF', name: '瑞士法郎', sign: 'CHF ', dp: 2, perUSD: 0.8 },
  { code: 'SGD', name: '新加坡元', sign: 'S$', dp: 2, perUSD: 1.29 },
  { code: 'KRW', name: '韩元', sign: '₩', dp: 0, perUSD: 1420 },
  { code: 'TWD', name: '新台币', sign: 'NT$', dp: 0, perUSD: 31 },
];

const byCode = new Map(CURRENCIES.map(c => [c.code, c]));
export const currencyMeta = code => byCode.get(code) ?? { code, name: code, sign: code ? `${code} ` : '', dp: 2, perUSD: NaN };
