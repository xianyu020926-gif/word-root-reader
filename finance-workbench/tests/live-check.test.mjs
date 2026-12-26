// 行情源体检脚本自己的判断对不对。用构造的样本，不联网。
import test from 'node:test';
import assert from 'node:assert/strict';
import { check, doubtBars, doubtQuote, report } from './tools/live-check.mjs';
import { eastmoney } from '../server/providers/eastmoney.mjs';
import { ecb } from '../server/providers/rates.mjs';
import { tencent } from '../server/providers/tencent.mjs';
import { yahoo } from '../server/providers/yahoo.mjs';
import * as sample from './fixtures/live-samples.mjs';

const now = () => Date.parse('2026-01-06T02:00:00Z');
const json = body => new Response(JSON.stringify(body));
const serve = rules => async url => {
  const hit = rules.find(([part]) => String(url).includes(part));
  if (!hit) throw new TypeError('fetch failed');
  return hit[1]();
};

test('报价：正常的放行，字段错位的指出来', () => {
  const good = { name: '贵州茅台', price: 1405, prevClose: 1398.5, high: 1410, low: 1395, time: now() - 3600000 };
  assert.deepEqual(doubtQuote(good, now()), []);
  assert.match(doubtQuote({ ...good, prevClose: 25013 }, now()).join(), /昨收/);
  assert.match(doubtQuote({ ...good, price: 1500, prevClose: 1450 }, now()).join(), /高低点/);
  assert.match(doubtQuote({ ...good, time: NaN }, now()).join(), /无法识别的时间/);
  assert.match(doubtQuote({ ...good, time: now() - 40 * 86400000 }, now()).join(), /2025-11-27/);
  assert.deepEqual(doubtQuote({ ...good, price: NaN }, now()), ['没有价格']);
});

test('日线：根数、顺序、高低点、日期', () => {
  const rows = Array.from({ length: 240 }, (_, i) => ({ t: now() - (240 - i) * 86400000, h: 11, l: 9, c: 10 }));
  assert.deepEqual(doubtBars(rows, now()), []);
  assert.match(doubtBars(rows.slice(-20), now()).join(), /只有 20 根/);
  assert.match(doubtBars([...rows].reverse(), now()).join(), /先后/);
  assert.match(doubtBars(rows.map(b => ({ ...b, c: 20 })), now()).join(), /高低点/);
  assert.match(doubtBars(rows.slice(0, 200), now()).join(), /最后一根/);
  assert.deepEqual(doubtBars([], now()), ['一根也没有']);
});

test('整体：一家正常、一家连不上、一家改版、一家报错价', async () => {
  const fetch = serve([
    ['push2.eastmoney.com', () => json(sample.eastmoneyQuotes)],
    ['qt.gtimg.cn', () => new Response(sample.tencentQuotes)],
    ['www.ecb.europa.eu', () => new Response(sample.htmlPage)],
  ]);
  const cases = [[eastmoney, 'quotes', '600519'], [tencent, 'quotes', '600519'], [yahoo, 'quotes', 'AAPL'], [ecb, 'fx', 'USD']];
  const result = await check({ fetch, now, cases }), by = Object.fromEntries(result.rows.map(r => [r.source, r]));
  assert.equal(by['东方财富'].state, '可用');
  assert.equal(by['腾讯行情'].state, '可用');
  assert.match(by['雅虎财经'].text, /连不上/);
  assert.match(by['欧洲央行'].text, /无法识别/);
  assert.deepEqual(result.clash, []);
  assert.match(report(result), /小结：可用 2，可疑 0，失败 2/);

  const wrong = structuredClone(sample.eastmoneyQuotes);
  wrong.data.diff[0].f2 = 1398.5 * 1.2;
  const odd = await check({ fetch: serve([['push2.eastmoney.com', () => json(wrong)], ['qt.gtimg.cn', () => new Response(sample.tencentQuotes)]]), now, cases: cases.slice(0, 2) });
  assert.equal(odd.clash.length, 1);
  assert.match(report(odd), /对不上/);

  const dead = await check({ fetch: serve([]), now, cases });
  assert.match(report(dead), /全部连不上.*--use-env-proxy/);
});
