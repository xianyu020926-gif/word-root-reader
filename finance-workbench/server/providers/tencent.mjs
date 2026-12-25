// 腾讯行情：A 股、港股、美股报价和中文搜索，中国大陆网络可用。返回的是 GBK 编码的脚本文本。
import { num } from '../upstream.mjs';

const INDEX = { '^HSI': 'hkHSI', '^GSPC': 'usINX', '^IXIC': 'usIXIC', '^DJI': 'usDJI' };
const US_INDEX = { '.INX': '^GSPC', '.IXIC': '^IXIC', '.DJI': '^DJI' };
const PREFIX = { SS: 'sh', SZ: 'sz', BJ: 'bj' };
const EXCHANGE = { sh: '上海', sz: '深圳', bj: '北京', hk: '香港', us: '美国' };

function idOf({ symbol, kind, code }) {
  if (kind === 'cn') return PREFIX[symbol.slice(-2)] + code;
  if (kind === 'hk') return `hk${code.padStart(5, '0')}`;
  if (kind === 'us') return `us${code.replace('-', '.')}`;
  return INDEX[symbol];
}

/** 当地时间文本 → 毫秒。A 股写成 20260105150003，港股 2026/01/05 16:08:12，美股 2026-01-05 16:00:02（纽约时间） */
function parseTime(text, zone) {
  const d = String(text).replace(/\D/g, '');
  if (d.length !== 14) return NaN;
  const utc = Date.UTC(d.slice(0, 4), d.slice(4, 6) - 1, d.slice(6, 8), d.slice(8, 10), d.slice(10, 12), d.slice(12, 14));
  const shown = new Date(utc).toLocaleString('en-US', { timeZone: zone, timeZoneName: 'longOffset' });
  const [, sign, h, m] = /GMT([+-])(\d+):(\d+)/.exec(shown) ?? [];
  return sign ? utc - (sign === '-' ? -1 : 1) * (h * 60 + Number(m)) * 60000 : utc;
}

export const tencent = {
  name: '腾讯行情',

  async quotes(list, { get }) {
    const owner = new Map(list.filter(idOf).map(s => [idOf(s), s]));
    if (!owner.size) return [];
    const text = await get(`https://qt.gtimg.cn/q=${[...owner.keys()].join(',')}`, { as: 'gbk' });
    return [...text.matchAll(/v_([\w.]+)="([^"]*)"/g)].flatMap(([, id, body]) => {
      const s = owner.get(id);
      const f = body.split('~');
      if (!s || !(num(f[3]) > 0)) return [];
      const us = id.startsWith('us');
      return [{
        symbol: s.symbol, name: f[1], price: num(f[3]), prevClose: num(f[4]), open: num(f[5]), high: num(f[33]), low: num(f[34]),
        volume: num(f[6]) * (s.kind === 'cn' ? 100 : 1), currency: us ? 'USD' : id.startsWith('hk') ? 'HKD' : 'CNY',
        time: parseTime(f[30], us ? 'America/New_York' : 'Asia/Shanghai'),
      }];
    });
  },

  async search(q, { get }) {
    const text = await get(`https://smartbox.gtimg.cn/s3/?${new URLSearchParams({ v: '2', t: 'all', q })}`, { as: 'gbk' });
    const body = /v_hint="([^"]*)"/.exec(text)?.[1] ?? '';
    // 每项：市场~代码~名称~拼音~类型；名称里的汉字写成 \uXXXX
    return body.split('^').flatMap(item => {
      const [market, raw, label = '', , kind = ''] = item.split('~');
      const type = /^GP/.test(kind) ? 'stock' : kind === 'ZS' ? 'index' : /ETF|LOF/.test(kind) ? 'etf' : null;
      if (!type || !raw || !EXCHANGE[market]) return [];
      const code = raw.toUpperCase();
      const symbol = {
        sh: () => `${code}.SS`, sz: () => `${code}.SZ`, bj: () => `${code}.BJ`,
        hk: () => (/^\d+$/.test(code) ? `${String(Number(code)).padStart(4, '0')}.HK` : code === 'HSI' ? '^HSI' : null),
        us: () => (code.startsWith('.') ? US_INDEX[code] : code.replace(/\.(OQ|N|AM|PS|A)$/, '').replace('.', '-')),
      }[market]();
      const name = label.replace(/\\u([0-9a-f]{4})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
      return symbol ? [{ symbol, name, type, exchange: EXCHANGE[market] }] : [];
    });
  },
};
