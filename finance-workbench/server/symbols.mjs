// 统一的代码写法（与雅虎一致）：
//   600519.SS 沪　000001.SZ 深　920002.BJ 北　0700.HK 港　AAPL、BRK-B 美　7203.T 等其他市场
//   ^GSPC 指数　USDCNY=X 外汇　GC=F 期货　BTC-USD 加密资产
import { HttpError } from './http.mjs';

const SHAPE = /^\^?[A-Z0-9][A-Z0-9.=-]{0,19}$/;
const KINDS = [
  ['cn', /^\d{6}\.(SS|SZ|BJ)$/],
  ['hk', /^\d{4,5}\.HK$/],
  ['index', /^\^/],
  ['fx', /^[A-Z]{6}=X$/],
  ['future', /=F$/],
  ['crypto', /^[A-Z0-9]{2,12}-USDT?$/],
  ['us', /^[A-Z]{1,5}(-[A-Z]{1,2})?$/],
  ['other', /./],
];

// 只写六位数字时按号段判断交易所
const exchangeOf = code => (/^(4|8|92)/.test(code) ? 'BJ' : /^[569]/.test(code) ? 'SS' : 'SZ');

/** 接受 600519、sh600519、600519.SH、00700、700.HK、hk00700、JPY=X 等常见写法 → {symbol, kind, code} */
export function parseSymbol(input) {
  let s = String(input ?? '').trim().toUpperCase();
  let m;
  if ((m = /^(SH|SZ|BJ)(\d{6})$/.exec(s))) s = `${m[2]}.${m[1]}`;
  if ((m = /^(\d{6})(?:\.(SH|SS|SZ|BJ))?$/.exec(s))) s = `${m[1]}.${m[2] === 'SH' ? 'SS' : m[2] ?? exchangeOf(m[1])}`;
  else if ((m = /^(?:HK(\d{1,5})|(\d{1,5})\.HK|(\d{5}))$/.exec(s))) s = `${String(Number(m[1] ?? m[2] ?? m[3])).padStart(4, '0')}.HK`;
  else if ((m = /^([A-Z]{3})=X$/.exec(s))) s = `USD${m[1]}=X`;
  if (!SHAPE.test(s)) throw new HttpError(400, '代码写法不对，例如 600519、0700.HK、AAPL、USDCNY=X');
  return { symbol: s, kind: KINDS.find(([, re]) => re.test(s))[0], code: s.replace(/\.[A-Z]+$/, '') };
}

const INDEX_CURRENCY = {
  '^GSPC': 'USD', '^IXIC': 'USD', '^NDX': 'USD', '^DJI': 'USD', '^HSI': 'HKD', '^HSCE': 'HKD', '^N225': 'JPY', '^KS11': 'KRW', '^TWII': 'TWD',
  '^FTSE': 'GBP', '^GDAXI': 'EUR', '^FCHI': 'EUR',
};
/** 计价货币；判断不了的返回 undefined */
export function currencyOf({ symbol, kind, code }) {
  if (kind === 'us' || kind === 'crypto') return 'USD';
  if (kind === 'fx') return symbol.slice(3, 6);
  if (kind === 'hk') return /^8\d{4}$/.test(code) ? 'CNY' : 'HKD'; // 8 开头五位数是人民币柜台
  if (kind === 'cn') return /^900\d+\.SS/.test(symbol) ? 'USD' : /^200\d+\.SZ/.test(symbol) ? 'HKD' : 'CNY'; // B 股
  return INDEX_CURRENCY[symbol];
}
