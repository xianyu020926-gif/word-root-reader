// 公开行情源体检：每个数据源、每种功能各取一次，说明现在能不能用、读出来的数合不合理。
// 用法：node tests/tools/live-check.mjs
// 会访问东方财富、腾讯、雅虎、币安、Frankfurter 和欧洲央行的公开接口，不带任何个人信息。有失败或可疑时退出码是 1。
import { pathToFileURL } from 'node:url';
import { parseSymbol } from '../../server/symbols.mjs';
import { createUpstream, DAY, isoDay } from '../../server/upstream.mjs';
import { binance } from '../../server/providers/binance.mjs';
import { eastmoney } from '../../server/providers/eastmoney.mjs';
import { ecb, frankfurter } from '../../server/providers/rates.mjs';
import { tencent } from '../../server/providers/tencent.mjs';
import { yahoo } from '../../server/providers/yahoo.mjs';

const STALE = 12 * DAY; // 长假最多停这么久，更旧就是读错了时间，或者接口给的是旧数据
export const CASES = [
  [eastmoney, 'quotes', '600519', '000001.SZ', '0700.HK', 'AAPL', '^HSI'],
  [eastmoney, 'bars', '600519', '0700.HK', 'AAPL', '^HSI'],
  [tencent, 'quotes', '600519', '000001.SZ', '0700.HK', 'AAPL', '^HSI'],
  [tencent, 'search', '茅台', '腾讯'],
  [yahoo, 'quotes', 'AAPL', '600519', '0700.HK', '7203.T', '^HSI', 'USDCNY=X', 'GC=F', 'BTC-USD'],
  [yahoo, 'bars', 'AAPL', '600519'],
  [yahoo, 'search', 'toyota'],
  [binance, 'quotes', 'BTC-USD'],
  [binance, 'bars', 'BTC-USD'],
  [frankfurter, 'quotes', 'USDCNY=X'],
  [frankfurter, 'bars', 'USDCNY=X'],
  [frankfurter, 'fx', 'USD'],
  [ecb, 'fx', 'USD'],
];
const NAME = { quotes: '报价', bars: '日线', search: '搜索', fx: '汇率' };
const day = t => (Number.isFinite(t) ? isoDay(t) : '无法识别的时间');
const far = (a, b, r) => !(Math.abs(a / b - 1) <= r);

/* ---------- 读出来的数合不合理：字段错位时价格、时间通常会离谱 ---------- */
export function doubtQuote(q, now) {
  const out = [];
  if (!(q.price > 0)) return ['没有价格'];
  if (!q.name) out.push('没有名称');
  if (q.prevClose > 0 && far(q.price, q.prevClose, 0.3)) out.push(`昨收 ${q.prevClose} 和现价差太多`);
  if (q.high > 0 && q.low > 0 && (q.price > q.high * 1.001 || q.price < q.low * 0.999)) out.push(`不在当日高低点 ${q.low} 到 ${q.high} 之间`);
  if (!(Math.abs(now - q.time) < STALE)) out.push(`时间是 ${day(q.time)}`);
  return out;
}
export function doubtBars(rows, now) {
  const list = rows.filter(b => b.c > 0);
  if (!list.length) return ['一根也没有'];
  const out = [];
  if (list.length < 150) out.push(`一年只有 ${list.length} 根`);
  if (list.some((b, i) => i && !(b.t > list[i - 1].t))) out.push('日期没有按先后排');
  if (list.some(b => b.h < b.l || b.c > b.h * 1.001 || b.c < b.l * 0.999)) out.push('收盘价超出高低点');
  if (!(Math.abs(now - list.at(-1).t) < STALE)) out.push(`最后一根是 ${day(list.at(-1).t)}`);
  return out;
}

async function one([source, what, ...inputs], ctx) {
  const now = ctx.now(), row = (input, state, text, extra) => ({ source: source.name, what, input, state, text, ...extra });
  return Promise.all(inputs.map(async input => {
    try {
      if (what === 'quotes') {
        const [q] = await source.quotes([parseSymbol(input)], ctx);
        if (!q) return row(input, '失败', '没有这个代码');
        const bad = doubtQuote(q, now);
        return row(input, bad.length ? '可疑' : '可用', [`${q.name} ${q.price} ${q.currency ?? ''}，${day(q.time)}`, ...bad].join('；'), { price: q.price });
      }
      if (what === 'bars') {
        const { name, bars } = await source.bars(parseSymbol(input), { interval: '1d', range: '1y' }, ctx), bad = doubtBars(bars, now), last = bars.filter(b => b.c > 0).at(-1);
        return row(input, bad.length ? '可疑' : '可用', [`${name} ${bars.length} 根${last ? `，最后 ${day(last.t)} 收 ${last.c}` : ''}`, ...bad].join('；'));
      }
      if (what === 'search') {
        const list = await source.search(input, ctx);
        return row(input, list.length ? '可用' : '可疑', list.length ? `${list.length} 条，第一条 ${list[0].symbol} ${list[0].name}` : '没有结果');
      }
      const { date, rates } = await source.fx(input, ctx), n = Object.keys(rates).length, bad = [n < 20 && `只有 ${n} 种`, !(now - Date.parse(date) < STALE) && `日期是 ${date}`].filter(Boolean);
      return row(input, bad.length ? '可疑' : '可用', [`${date}，${n} 种，1 ${input} = ${rates.CNY} CNY`, ...bad].join('；'));
    } catch (e) {
      return row(input, '失败', e.code ? e.message : `解析出错：${e.message}`);
    }
  }));
}

/** → {rows, clash}：clash 是同一标的在不同数据源差 2% 以上的 */
export async function check({ fetch = globalThis.fetch, now = Date.now, cases = CASES } = {}) {
  const ctx = { get: createUpstream({ fetch }), now }, rows = (await Promise.all(cases.map(c => one(c, ctx)))).flat(), groups = new Map();
  for (const r of rows) if (r.price > 0) groups.set(r.input, [...(groups.get(r.input) ?? []), r]);
  const clash = [...groups].filter(([, list]) => far(Math.max(...list.map(r => r.price)), Math.min(...list.map(r => r.price)), 0.02))
    .map(([input, list]) => `${input}：${list.map(r => `${r.source} ${r.price}`).join('，')}`);
  return { rows, clash };
}

export function report({ rows, clash }) {
  const count = s => rows.filter(r => r.state === s).length, lines = rows.map(r => `[${r.state}] ${r.source} ${NAME[r.what]} ${r.input}：${r.text}`);
  if (clash.length) lines.push('', '不同数据源对不上（差 2% 以上，多半是有一家读错了字段）：', ...clash.map(c => `  ${c}`));
  lines.push('', `小结：可用 ${count('可用')}，可疑 ${count('可疑')}，失败 ${count('失败')}`);
  if (rows.every(r => /连不上|连接超时/.test(r.text))) {
    lines.push('全部连不上，多半是网络或代理。Node 不会自动用系统代理：先设好环境变量 HTTPS_PROXY，再加参数运行：node --use-env-proxy tests/tools/live-check.mjs（Node 22.21 或 24.5 以上）');
  } else if (count('失败')) lines.push('雅虎在中国大陆通常连不上；只要同一类标的还有别的数据源可用，工作台就能取到行情。');
  return lines.join('\n');
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href.toLowerCase() === import.meta.url.toLowerCase()) {
  const result = await check();
  console.log(report(result));
  process.exitCode = result.clash.length || result.rows.some(r => r.state !== '可用') ? 1 : 0;
}
