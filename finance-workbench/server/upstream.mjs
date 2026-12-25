// 访问外部数据源的唯一出口：固定域名、超时、并发上限、统一的错误说法。
const HOSTS = new Set([
  'query1.finance.yahoo.com', 'push2.eastmoney.com', 'push2his.eastmoney.com', 'qt.gtimg.cn', 'smartbox.gtimg.cn',
  'data-api.binance.vision', 'api.frankfurter.dev', 'www.ecb.europa.eu',
]);
const MAX_BYTES = 8e6;

/** code：empty = 数据源正常但没有这个代码；其余（network、limited、format）说明数据源暂时不好用 */
export class SourceError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const statusError = status => {
  if (status === 404) return new SourceError('empty', '没有这个代码');
  if (status === 400 || status === 422) return new SourceError('empty', '不支持这个请求');
  if (status >= 300 && status < 400) return new SourceError('limited', '要求跳转到别的页面');
  if ([401, 403, 418, 429, 451].includes(status)) return new SourceError('limited', '暂时拒绝访问');
  return new SourceError('network', `服务异常（${status}）`);
};

/** 返回 get(url, {as})：as 为 json（默认）、text 或 gbk */
export function createUpstream({ fetch, timeout = 8000, parallel = 6 }) {
  let active = 0;
  const waiting = [];
  const acquire = () => (active < parallel ? void active++ : new Promise(next => waiting.push(next)));
  const release = () => (waiting.length ? waiting.shift()() : active--);

  return async function get(url, { as = 'json' } = {}) {
    const { protocol, hostname } = new URL(url);
    if (protocol !== 'https:' || !HOSTS.has(hostname)) throw new Error(`不允许访问 ${hostname}`);
    await acquire();
    try {
      const res = await fetch(url, {
        redirect: 'manual',
        signal: AbortSignal.timeout(timeout),
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; finance-workbench/1.0)', Accept: '*/*' },
      });
      if (res.status !== 200) throw statusError(res.status);
      if (Number(res.headers.get('content-length')) > MAX_BYTES) throw new SourceError('format', '返回内容过大');
      const text = new TextDecoder(as === 'gbk' ? 'gbk' : 'utf-8').decode(await res.arrayBuffer());
      if (as !== 'json') return text;
      if (/^\s*</.test(text)) throw new SourceError('format', '返回了网页而不是数据');
      try {
        return JSON.parse(text);
      } catch {
        throw new SourceError('format', '返回内容无法识别');
      }
    } catch (e) {
      if (e instanceof SourceError) throw e;
      throw new SourceError('network', e?.name === 'TimeoutError' ? '连接超时' : '连不上');
    } finally {
      release();
    }
  };
}

/* ---------- 各数据源共用的小工具 ---------- */
export const DAY = 86400000;
export const num = x => (x === null || x === undefined || x === '' || x === '-' ? NaN : Number(x));
/** 去掉换算留下的浮点噪声，例如 8.12 / 1.16 = 7.000000000000001 */
export const tidy = x => (Number.isFinite(x) ? Number(x.toPrecision(10)) : null);
export const isDaily = interval => ['1d', '1w', '1mo'].includes(interval);
/** 不同数据源对周线、月线的日期标法不同，统一成周一和当月 1 日 */
export const periodStart = (t, interval) => {
  if (interval === '1w') return t - ((new Date(t).getUTCDay() + 6) % 7) * DAY;
  if (interval === '1mo') return Date.UTC(new Date(t).getUTCFullYear(), new Date(t).getUTCMonth(), 1);
  return t;
};
const RANGE_DAYS = { '5d': 7, '1mo': 31, '3mo': 92, '6mo': 183, '1y': 366, '2y': 731, '5y': 1827, '10y': 3653, max: 36500 };
export const RANGES = Object.keys(RANGE_DAYS);
export const rangeStart = (range, now) => Math.max(0, now - RANGE_DAYS[range] * DAY);
export const isoDay = t => new Date(t).toISOString().slice(0, 10);

/** 逐个请求：只要有一个成功就返回成功的部分，全部失败才报错（优先报“数据源不好用”） */
export async function each(list, load) {
  const results = await Promise.allSettled(list.map(load));
  const good = results.filter(r => r.status === 'fulfilled').map(r => r.value);
  if (good.length || !results.length) return good;
  const errors = results.map(r => r.reason);
  throw errors.find(e => e.code !== 'empty') ?? errors[0];
}
