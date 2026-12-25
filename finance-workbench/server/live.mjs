// 实时行情：按标的类型依次尝试几个公开数据源，统一成同一种格式。
// 接口地址和字段按各家公开网页的格式整理，只用构造的样本测试过，没有在真实接口上验证；
// 数据源改版时，只需要改 providers/ 里对应的文件。
import { HttpError } from './http.mjs';
import { currencyOf, parseSymbol } from './symbols.mjs';
import { createUpstream, isDaily, periodStart, RANGES, SourceError, tidy } from './upstream.mjs';
import { binance } from './providers/binance.mjs';
import { eastmoney } from './providers/eastmoney.mjs';
import { ecb, frankfurter } from './providers/rates.mjs';
import { tencent } from './providers/tencent.mjs';
import { yahoo } from './providers/yahoo.mjs';

const ROUTES = {
  cn: [eastmoney, tencent, yahoo],
  hk: [eastmoney, tencent, yahoo],
  us: [yahoo, eastmoney, tencent],
  index: [yahoo, eastmoney, tencent],
  fx: [yahoo, frankfurter],
  crypto: [binance, yahoo],
  future: [yahoo],
  other: [yahoo],
};
const MINUTE = 60000;
const TTL = { quote: 10000, bars: 10 * MINUTE, search: 60 * MINUTE, fx: 6 * 60 * MINUTE };
const REST = 2 * MINUTE; // 数据源出错后，这段时间内排到最后再试
const MAX_SYMBOLS = 50;
// 分钟线只有最近一段有数据，超出的按上限取
const INTRADAY_RANGE = { '1m': '5d', '5m': '1mo', '15m': '1mo', '30m': '1mo', '60m': '2y' };
export const INTERVALS = [...Object.keys(INTRADAY_RANGE), '1d', '1w', '1mo'];

/* ---------- 统一格式 ---------- */
const positive = x => (x > 0 ? tidy(x) : null);
const cleanQuote = (q, source, now) => ({
  symbol: q.symbol, name: String(q.name || q.symbol).trim().slice(0, 80), price: tidy(q.price), prevClose: positive(q.prevClose) ?? tidy(q.price),
  open: positive(q.open), high: positive(q.high), low: positive(q.low), volume: q.volume > 0 ? q.volume : 0,
  currency: q.currency, time: q.time > 0 ? q.time : now, source,
});

/** 去掉没有成交的空行，补齐开高低，按时间排序，合并同一天（周、月）重复出现的行 */
function cleanBars(rows, interval) {
  const out = [];
  for (const r of rows.filter(x => x.c > 0 && Number.isFinite(x.t)).sort((a, b) => a.t - b.t)) {
    const o = r.o > 0 ? r.o : r.c;
    const b = {
      t: periodStart(r.t, interval), o: tidy(o), h: tidy(Math.max(o, r.c, r.h > 0 ? r.h : 0)), l: tidy(Math.min(o, r.c, r.l > 0 ? r.l : Infinity)), c: tidy(r.c), v: r.v > 0 ? r.v : 0,
    };
    const last = out.at(-1);
    if (last?.t !== b.t) out.push(b);
    else Object.assign(last, { h: Math.max(last.h, b.h), l: Math.min(last.l, b.l), c: b.c, v: Math.max(last.v, b.v) });
  }
  return out;
}

/* ---------- 缓存 ---------- */
function createCache(clock, max) {
  const map = new Map();
  const peek = key => (map.get(key)?.until > clock() ? map.get(key).value : undefined);
  const put = (key, value, ttl) => {
    map.delete(key);
    map.set(key, { value, until: clock() + ttl });
    if (map.size > max) map.delete(map.keys().next().value);
  };
  return {
    peek, put,
    /** 同一个请求正在进行时共用结果；失败的不缓存 */
    through(key, ttl, load) {
      const hit = peek(key);
      if (hit !== undefined) return hit;
      const job = load();
      put(key, job, ttl);
      job.catch(() => map.get(key)?.value === job && map.delete(key));
      return job;
    },
  };
}

export function createLive({ fetch, clock = Date.now }) {
  const ctx = { get: createUpstream({ fetch }), now: clock };
  const quotes = createCache(clock, 2000);
  const bars = createCache(clock, 60);
  const others = createCache(clock, 300);
  const resting = new Map();

  const order = list => {
    const tired = p => resting.get(p) > clock();
    return [...list.filter(p => !tired(p)), ...list.filter(tired)];
  };
  const note = (problems, provider, e) => {
    // 数据源改版会在解析时抛出普通错误：记到终端方便排查，同时照常换下一个数据源
    if (!(e instanceof SourceError)) console.warn(`${provider.name}的返回格式可能变了：`, e.message);
    const { code, message } = e instanceof SourceError ? e : new SourceError('format', '返回的格式有变化');
    if (code !== 'empty') resting.set(provider, clock() + REST);
    problems.push({ code, text: `${provider.name}${message}` });
  };
  const failure = (what, problems) => new HttpError(
    problems.every(p => p.code === 'empty') ? 404 : 502,
    `${what}：${[...new Set(problems.map(p => p.text))].join('，') || '没有可用的数据源'}`,
  );
  /** 依次尝试，返回第一个有结果的 */
  async function firstOf(list, what, run) {
    const problems = [];
    for (const provider of order(list)) {
      try {
        return { provider, value: await run(provider) };
      } catch (e) {
        note(problems, provider, e);
      }
    }
    throw failure(what, problems);
  }

  return {
    /** → {quotes, missing} */
    async quote(input) {
      const names = String(input ?? '').split(',').map(x => x.trim()).filter(Boolean);
      if (!names.length) throw new HttpError(400, '缺少代码');
      if (names.length > MAX_SYMBOLS) throw new HttpError(400, `一次最多查 ${MAX_SYMBOLS} 个代码`);
      const want = [...new Map(names.map(parseSymbol).map(s => [s.symbol, s])).values()];
      const found = new Map(want.map(s => [s.symbol, quotes.peek(s.symbol)]).filter(([, q]) => q));
      const problems = [];
      await Promise.all(Object.keys(ROUTES).map(async kind => {
        let left = want.filter(s => s.kind === kind && !found.has(s.symbol));
        for (const provider of order(ROUTES[kind])) {
          if (!left.length) return;
          try {
            for (const raw of await provider.quotes(left, ctx)) {
              const q = cleanQuote(raw, provider.name, clock());
              found.set(q.symbol, q);
              quotes.put(q.symbol, q, TTL.quote);
            }
            left = left.filter(s => !found.has(s.symbol));
            if (left.length) problems.push({ code: 'empty', text: `${provider.name}没有这个代码` });
          } catch (e) {
            note(problems, provider, e);
          }
        }
      }));
      if (!found.size) throw failure(`没有取到 ${want.map(s => s.symbol).slice(0, 3).join('、')} 的行情`, problems);
      return { quotes: want.flatMap(s => found.get(s.symbol) ?? []), missing: want.filter(s => !found.has(s.symbol)).map(s => s.symbol) };
    },

    /** → {symbol, name, currency, interval, range, source, adjust, bars} */
    async bars(input, { interval = '1d', range = '2y' } = {}) {
      const s = parseSymbol(input);
      if (!INTERVALS.includes(interval)) throw new HttpError(400, `周期只支持 ${INTERVALS.join('、')}`);
      if (!RANGES.includes(range)) throw new HttpError(400, `区间只支持 ${RANGES.join('、')}`);
      const cap = INTRADAY_RANGE[interval];
      const span = cap && RANGES.indexOf(range) > RANGES.indexOf(cap) ? cap : range;
      return bars.through(`${s.symbol}|${interval}|${span}`, isDaily(interval) ? TTL.bars : MINUTE, async () => {
        const { provider, value } = await firstOf(ROUTES[s.kind].filter(p => p.bars), `没有取到 ${s.symbol} 的 K 线`, async p => {
          const raw = await p.bars(s, { interval, range: span }, ctx);
          const list = cleanBars(raw.bars, interval);
          if (!list.length) throw new SourceError('empty', '没有数据');
          return { ...raw, bars: list };
        });
        return { symbol: s.symbol, name: value.name, currency: value.currency, interval, range: span, source: provider.name, adjust: value.adjust, bars: value.bars };
      });
    },

    /** → [{symbol, name, type, exchange, currency, source}] */
    async search(input) {
      const q = String(input ?? '').trim();
      if (!q || q.length > 40 || /[\0-\x1f\x7f]/.test(q)) throw new HttpError(400, '请输入 1 到 40 个字的代码或名称');
      // 中文和纯数字代码先查国内数据源，其余先查雅虎；第一个有结果的为准
      const list = /[\u4e00-\u9fff]|^\d{5,6}$/.test(q) ? [tencent, yahoo] : [yahoo, tencent];
      return others.through(`search|${q.toLowerCase()}`, TTL.search, async () => {
        const problems = [];
        for (const provider of order(list)) {
          try {
            const rows = new Map();
            for (const x of await provider.search(q, ctx)) {
              let s;
              try { s = parseSymbol(x.symbol); } catch { continue; } // 名单里偶尔有不支持的代码写法
              if (!rows.has(s.symbol)) rows.set(s.symbol, { ...x, symbol: s.symbol, currency: currencyOf(s), source: provider.name });
            }
            if (rows.size) return [...rows.values()].slice(0, 20);
          } catch (e) {
            note(problems, provider, e);
          }
        }
        if (problems.length === list.length) throw failure('搜索没有成功', problems);
        return [];
      });
    },

    /** → {base, date, rates, source}：1 单位 base 折合多少各币种 */
    async fx(input = 'USD') {
      const base = String(input).trim().toUpperCase();
      if (!/^[A-Z]{3}$/.test(base)) throw new HttpError(400, '币种要写成三位字母，例如 USD');
      return others.through(`fx|${base}`, TTL.fx, async () => {
        const { provider, value } = await firstOf([frankfurter, ecb], `没有取到 ${base} 的汇率`, p => p.fx(base, ctx));
        const rates = Object.fromEntries(Object.entries(value.rates).filter(([code, r]) => /^[A-Z]{3}$/.test(code) && r > 0).map(([code, r]) => [code, tidy(r)]));
        return { base, date: value.date, rates, source: provider.name };
      });
    },
  };
}
