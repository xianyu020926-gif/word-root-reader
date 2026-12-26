// 本机服务器：静态文件、访问限制、数据文件、行情适配、AI 代理，以及浏览器端 live.js。
// 外部接口全部用假的 fetch 和 fixtures/live-samples.mjs 里构造的样本，不联网，也不能证明真实接口可用。
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { request } from 'node:http';
import { connect } from 'node:net';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp, ROOT } from '../server/app.mjs';
import { createLive } from '../server/live.mjs';
import { replaceFile } from '../server/store.mjs';
import { parseSymbol, currencyOf } from '../server/symbols.mjs';
import { createUpstream } from '../server/upstream.mjs';
import { loadHistoryFile } from '../js/core/history.js';
import * as sample from './fixtures/live-samples.mjs';

const day = (y, m, d) => Date.UTC(y, m - 1, d);
const json = (body, init) => new Response(JSON.stringify(body), init);
const timeout = () => { throw new DOMException('timed out', 'TimeoutError'); };

/** 假的 fetch：rules 是 [[网址片段, () => Response], …]，记录访问过的网址 */
function fake(rules) {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push(String(url));
    const rule = rules.find(([part]) => String(url).includes(part));
    assert.ok(rule, `没有预料到的请求：${url}`);
    return rule[1](String(url), init);
  };
  return Object.assign(fetch, { calls });
}

const cleanup = [];
after(async () => { for (const fn of cleanup.reverse()) await fn(); });
async function start(options = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'fw-test-'));
  const server = createApp({ env: {}, fetch: fake([]), dataDir, ...options });
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  const { port } = server.address();
  cleanup.push(async () => {
    server.closeAllConnections();
    await new Promise(ok => server.close(ok));
    await rm(dataDir, { recursive: true, force: true });
  });
  return { port, dataDir, server, base: `http://127.0.0.1:${port}` };
}
/** 已经关掉的服务器的地址 */
async function closed() {
  const { port, base } = await start();
  await cleanup.pop()();
  return { port, base };
}
/** fetch 不能改 Host，也会规范化 .. ，这里直接发原始请求 */
const raw = (port, path, { method = 'GET', headers = {} } = {}) => new Promise((ok, fail) => {
  const req = request({ host: '127.0.0.1', port, path, method, headers }, res => {
    const chunks = [];
    res.on('data', c => chunks.push(c)).on('end', () => ok({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString() }));
  });
  req.on('error', fail).end();
});
/** 逐字节发送请求头，返回状态码：node:http 会把空的 Host 自动补全 */
const wire = (port, text) => new Promise(ok => {
  let out = '';
  connect(port, '127.0.0.1').on('data', d => { out += d; }).on('close', () => ok(Number(out.split(' ')[1]))).write(text);
});

/* ---------- 静态文件与访问限制 ---------- */
test('静态文件：类型、不缓存、安全响应头', async () => {
  const { base } = await start();
  for (const [path, type] of [['/', 'text/html'], ['/js/main.js', 'text/javascript'], ['/css/tokens.css', 'text/css'], ['/data/history.json', 'application/json']]) {
    const res = await fetch(base + path);
    assert.equal(res.status, 200, path);
    assert.match(res.headers.get('content-type'), new RegExp(`^${type}`));
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.match(res.headers.get('content-security-policy'), /default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https:\/\/fonts\.googleapis\.com/);
    assert.ok((await res.arrayBuffer()).byteLength === Number(res.headers.get('content-length')), path);
  }
  const head = await fetch(`${base}/js/main.js`, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
  assert.equal((await fetch(`${base}/`, { method: 'POST' })).status, 405);
  const history = await loadHistoryFile(`${base}/data/history.json`);
  assert.equal(history.barsOf('H.SPX').length, 5031);
});

test('静态文件：不能越出目录，也不提供点开头的文件', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'fw-site-'));
  cleanup.push(() => rm(dir, { recursive: true, force: true }));
  const root = join(dir, 'site');
  await mkdir(join(root, 'js'), { recursive: true });
  await mkdir(join(root, '.data'));
  await Promise.all([[root, 'index.html'], [root, '.env'], [root, '.data/store.json'], [dir, 'secret.txt']].map(([at, name]) => writeFile(join(at, name), name === 'index.html' ? '首页' : '机密')));
  // Windows 上建文件链接要管理员权限，建不了就只测目录联接（junction，不要权限；其他系统会忽略这个参数）
  await symlink(join(dir, 'secret.txt'), join(root, 'link.txt')).catch(e => { if (process.platform !== 'win32') throw e; });
  await symlink(dir, join(root, 'up'), 'junction');
  await symlink(join(root, '.data'), join(root, 'DATA~1'), 'junction'); // 模拟 Windows 短文件名
  const { port } = await start({ root });
  assert.equal((await raw(port, '/?x=1')).text, '首页');
  for (const path of [
    '/../secret.txt', '/..%2fsecret.txt', '/%2e%2e/secret.txt', '/js/..%2f..%2fsecret.txt', '/js%5c..%5c..%5csecret.txt', '/%2fetc/passwd', '///etc/passwd', '/link.txt', '/up/secret.txt',
    '/.env', '/%2eenv', '/.data/store.json', '/DATA~1/store.json', '/js/%2e%2e/%2edata/store.json', '/a%00.js', '/%zz', '/none.js', '/js/',
  ]) {
    const res = await raw(port, path);
    assert.equal(res.status, 404, path);
    assert.ok(!res.text.includes('机密'), path);
  }
});

test('Host 必须指向本机；开放给局域网时只放行 IP 和指定名字', async () => {
  const local = await start();
  for (const [host, status] of [['127.0.0.1', 200], ['localhost:4173', 200], ['[::1]:4173', 200], ['evil.example', 403], ['127.0.0.1.evil.example', 403], ['192.168.1.5:4173', 403]]) {
    assert.equal((await raw(local.port, '/', { headers: { host } })).status, status, host);
  }
  assert.equal(await wire(local.port, 'GET / HTTP/1.1\r\nHost: \r\nConnection: close\r\n\r\n'), 403);
  assert.equal(await wire(local.port, 'GET / HTTP/1.0\r\n\r\n'), 403);
  assert.match((await raw(local.port, '/api/health', { headers: { host: 'evil.example' } })).text, /"ok":false/);
  const lan = await start({ host: '0.0.0.0', env: { ALLOW_HOSTS: 'nas.local' } });
  for (const [host, status] of [['192.168.1.5:4173', 200], ['[fe80::1]:4173', 200], ['nas.local:4173', 200], ['evil.example', 403]]) {
    assert.equal((await raw(lan.port, '/', { headers: { host } })).status, status, host);
  }
});

test('接口拒绝来自其他网站的请求', async () => {
  const { port, base } = await start();
  const host = `127.0.0.1:${port}`;
  for (const headers of [{ origin: 'https://evil.example' }, { origin: 'null' }, { origin: `http://localhost:${port}` }, { 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-site': 'same-site' }]) {
    const res = await raw(port, '/api/store', { headers: { host, ...headers } });
    assert.equal(res.status, 403, JSON.stringify(headers));
    assert.equal(res.headers['access-control-allow-origin'], undefined);
  }
  for (const headers of [{}, { origin: base }, { 'sec-fetch-site': 'same-origin' }, { 'sec-fetch-site': 'none' }]) assert.equal((await raw(port, '/api/store', { headers: { host, ...headers } })).status, 200);
  assert.equal((await raw(port, '/api/store', { method: 'OPTIONS', headers: { host } })).status, 404);
  assert.equal((await raw(port, '/api/nope', { headers: { host } })).status, 404);
});

test('server.mjs 直接运行：打印中文地址，端口被占时说明原因', async () => {
  const { port } = await start();
  const run = env => new Promise(ok => {
    const child = spawn(process.execPath, ['server.mjs'], { cwd: ROOT, env: { ...process.env, HOST: '127.0.0.1', DATA_DIR: join(tmpdir(), 'fw-unused'), ...env } });
    let out = '';
    const seen = chunk => {
      out += chunk;
      if (/已启动|已被占用/.test(out)) child.kill();
    };
    child.stdout.on('data', seen);
    child.stderr.on('data', seen);
    child.on('exit', () => ok(out));
  });
  assert.match(await run({ PORT: String(port) }), new RegExp(`端口 ${port} 已被占用`));
  const free = (await closed()).port;
  assert.match(await run({ PORT: String(free) }), new RegExp(`金融工作台已启动：http://127\\.0\\.0\\.1:${free}/`));
});

/* ---------- 数据文件 ---------- */
test('数据文件：保存、读回、权限、忽略规则、损坏时留底', async () => {
  const { base, dataDir } = await start();
  const get = async () => (await fetch(`${base}/api/store`)).json();
  const put = body => fetch(`${base}/api/store`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body });
  assert.deepEqual(await get(), { ok: true, data: null });
  const data = { shards: [{ n: 'notes', k: '', items: { a: { id: 'a', title: '笔记 📒' } } }] };
  assert.deepEqual(await (await put(JSON.stringify(data))).json(), { ok: true });
  assert.deepEqual((await get()).data, data);
  if (process.platform !== 'win32') assert.equal((await stat(join(dataDir, 'store.json'))).mode & 0o777, 0o600); // Windows 没有这种权限位
  assert.equal(await readFile(join(dataDir, '.gitignore'), 'utf8'), '*\n');

  // 并发保存：最后得到其中一份完整内容，不留临时文件
  await Promise.all(Array.from({ length: 12 }, (_, i) => put(JSON.stringify({ i, pad: 'x'.repeat(5000 * (12 - i)) }))));
  const last = (await get()).data;
  assert.equal(last.pad.length, 5000 * (12 - last.i));
  assert.ok(!(await readdir(dataDir)).some(f => f.endsWith('.tmp')));

  assert.equal((await put('[1]')).status, 400);
  assert.equal((await put('{"a":')).status, 400);
  assert.equal((await fetch(`${base}/api/store`, { method: 'PUT', body: '{}' })).status, 415);
  const big = await put(JSON.stringify({ pad: 'x'.repeat(20e6) }));
  assert.equal(big.status, 413);
  assert.match((await big.json()).error, /20 MB/);
  assert.equal((await get()).data.i, last.i);

  await writeFile(join(dataDir, 'store.json'), '{"shards":[');
  assert.equal((await get()).data, null);
  assert.ok((await readdir(dataDir)).some(f => f.startsWith('store.broken-')));
});

test('改名被占用时稍等再试，别的错误和一直占用照常报出来', async () => {
  const flaky = (code, times) => {
    let n = 0;
    return Object.assign(async () => { if (n++ < times) throw Object.assign(new Error(code), { code }); }, { count: () => n });
  };
  const busy = flaky('EPERM', 2);
  await replaceFile('a', 'b', busy);
  assert.equal(busy.count(), 3);
  const gone = flaky('ENOENT', 9);
  await assert.rejects(replaceFile('a', 'b', gone), { code: 'ENOENT' });
  assert.equal(gone.count(), 1);
  const stuck = flaky('EBUSY', 99);
  await assert.rejects(replaceFile('a', 'b', stuck), { code: 'EBUSY' });
  assert.equal(stuck.count(), 6);
});

/* ---------- 代码写法 ---------- */
test('代码写法：常见写法统一成一种', () => {
  const cases = {
    600519: ['600519.SS', 'cn', 'CNY'], sh600519: ['600519.SS', 'cn', 'CNY'], '600519.sh': ['600519.SS', 'cn', 'CNY'], '000001.SS': ['000001.SS', 'cn', 'CNY'], '000001': ['000001.SZ', 'cn', 'CNY'],
    300750: ['300750.SZ', 'cn', 'CNY'], 510300: ['510300.SS', 'cn', 'CNY'], 920002: ['920002.BJ', 'cn', 'CNY'], 830799: ['830799.BJ', 'cn', 'CNY'], 900901: ['900901.SS', 'cn', 'USD'], 200011: ['200011.SZ', 'cn', 'HKD'],
    '700.hk': ['0700.HK', 'hk', 'HKD'], hk00700: ['0700.HK', 'hk', 'HKD'], '09988': ['9988.HK', 'hk', 'HKD'], '80700.HK': ['80700.HK', 'hk', 'CNY'],
    aapl: ['AAPL', 'us', 'USD'], 'BRK-B': ['BRK-B', 'us', 'USD'], '^GSPC': ['^GSPC', 'index', 'USD'], '7203.T': ['7203.T', 'other', undefined],
    'usdcny=x': ['USDCNY=X', 'fx', 'CNY'], 'JPY=X': ['USDJPY=X', 'fx', 'JPY'], 'GC=F': ['GC=F', 'future', undefined], 'BTC-USD': ['BTC-USD', 'crypto', 'USD'],
  };
  for (const [input, [symbol, kind, currency]] of Object.entries(cases)) {
    const s = parseSymbol(input);
    assert.deepEqual([s.symbol, s.kind, currencyOf(s)], [symbol, kind, currency], input);
  }
  for (const bad of ['', '  ', '../etc', 'A B', 'AAPL&x=1', '<b>', '茅台', 'http://x', 'A'.repeat(30), '.HK', '=X']) assert.throws(() => parseSymbol(bad), /代码写法不对/, bad);
});

/* ---------- 行情适配 ---------- */
test('雅虎：报价的昨收取上一交易日，K 线去空行、日期不受夏令时影响', async () => {
  const live = createLive({ fetch: fake([['yahoo.com/v8/finance/chart/AAPL', () => json(sample.yahooChart)]]) });
  const { quotes: [q], missing } = await live.quote('AAPL');
  assert.deepEqual(q, {
    symbol: 'AAPL', name: 'Apple Inc.', price: 271.3, prevClose: 269.1, open: 270, high: 272.9, low: 268.4, volume: 45000000,
    currency: 'USD', time: Date.parse('2026-01-05T21:00:01Z'), source: '雅虎财经',
  });
  assert.deepEqual(missing, []);
  const r = await live.bars('aapl', { interval: '1d', range: '1y' });
  assert.deepEqual(r.bars.map(b => b.t), [day(2025, 10, 31), day(2025, 12, 31), day(2026, 1, 2), day(2026, 1, 5)]);
  assert.deepEqual(r.bars.at(-1), { t: day(2026, 1, 5), o: 270, h: 272.9, l: 268.4, c: 271.3, v: 45000000 });
  assert.deepEqual([r.symbol, r.currency, r.interval, r.range, r.source], ['AAPL', 'USD', '1d', '1y', '雅虎财经']);
});

test('雅虎：外汇按伦敦零点标时间，便士换成英镑，周线对齐到周一，重复的行合并', async () => {
  const chart = (meta, stamps, close) => json({ chart: { result: [{ meta: { regularMarketPrice: close.at(-1), regularMarketTime: Date.parse(stamps.at(-1)) / 1000, ...meta }, timestamp: stamps.map(s => Date.parse(s) / 1000), indicators: { quote: [{ close }] } }] } });
  const live = createLive({ fetch: fake([
    ['chart/USDCNY%3DX', () => chart({ currency: 'CNY', gmtoffset: 0 }, ['2025-07-06T23:00:00Z', '2026-01-05T00:00:00Z'], [7.17, 6.98])],
    ['chart/BP.L', () => chart({ currency: 'GBp', gmtoffset: 0 }, ['2025-12-29T08:00:00Z', '2026-01-02T16:35:00Z', '2026-01-05T08:00:00Z'], [430, 441, 450])],
  ]) });
  const fx = await live.bars('USDCNY=X');
  assert.deepEqual(fx.bars.map(b => b.t), [day(2025, 7, 7), day(2026, 1, 5)]); // 夏令时的 23:00 属于第二天
  const week = await live.bars('BP.L', { interval: '1w' });
  assert.equal(week.currency, 'GBP');
  assert.deepEqual(week.bars, [{ t: day(2025, 12, 29), o: 4.3, h: 4.41, l: 4.3, c: 4.41, v: 0 }, { t: day(2026, 1, 5), o: 4.5, h: 4.5, l: 4.5, c: 4.5, v: 0 }]);
});

test('东方财富：批量报价，手换算成股，停牌用昨收；K 线字段顺序和前复权负价', async () => {
  const fetch = fake([['ulist.np', () => json(sample.eastmoneyQuotes)], ['klt=101', () => json(sample.eastmoneyKline)], ['klt=5&', () => json(sample.eastmoneyMinutes)]]);
  const live = createLive({ fetch });
  const { quotes } = await live.quote('600519,000099,00700');
  assert.deepEqual(quotes[0], {
    symbol: '600519.SS', name: '贵州茅台', price: 1405, prevClose: 1398.5, open: 1400, high: 1410.88, low: 1395.01, volume: 2501300,
    currency: 'CNY', time: Date.parse('2026-01-05T15:00:03+08:00'), source: '东方财富',
  });
  assert.deepEqual([quotes[1].price, quotes[1].open, quotes[1].volume], [12.3, null, 0]);
  assert.deepEqual([quotes[2].symbol, quotes[2].volume, quotes[2].currency], ['0700.HK', 12345678, 'HKD']);
  assert.match(decodeURIComponent(fetch.calls.find(u => u.includes('0.000099') || u.includes('0.000099'.replace('.', '%2E')))), /secids=1\.600519,0\.000099/);

  const r = await live.bars('600519', { range: 'max' });
  assert.equal(r.adjust, '前复权');
  assert.deepEqual(r.bars, [{ t: day(2025, 12, 31), o: 1390, h: 1399, l: 1388, c: 1395, v: 2100000 }, { t: day(2026, 1, 5), o: 1400, h: 1410.88, l: 1395.01, c: 1405, v: 2501300 }]);
  const m = await live.bars('600519', { interval: '5m', range: '5y' });
  assert.equal(m.range, '1mo'); // 分钟线超出上限时按上限取
  assert.equal(m.bars[0].t, Date.parse('2026-01-05T09:35:00+08:00'));
});

test('连不上或返回网页时换下一个数据源，并在一段时间内少用它', async () => {
  let clock = Date.parse('2026-01-05T12:00:00Z');
  let mode = timeout;
  const fetch = fake([
    ['yahoo.com', () => mode()],
    ['secid=105.', () => json(sample.eastmoneyNone)], ['secid=106.', () => json(sample.eastmoneyKline)],
  ]);
  const live = createLive({ fetch, clock: () => clock });
  assert.equal((await live.bars('IBM')).source, '东方财富');
  assert.ok(fetch.calls[0].includes('yahoo.com'));
  assert.ok(fetch.calls.some(u => u.includes('105.IBM')) && fetch.calls.some(u => u.includes('106.IBM')));
  fetch.calls.length = 0;
  await live.bars('GE');
  assert.ok(!fetch.calls.some(u => u.includes('yahoo.com')), '冷却期内先用别的数据源');
  fetch.calls.length = 0;
  clock += 3 * 60000;
  mode = () => new Response(sample.htmlPage, { headers: { 'content-type': 'text/html' } });
  assert.equal((await live.bars('KO')).source, '东方财富');
  assert.ok(fetch.calls[0].includes('yahoo.com'), '冷却期过后重新优先');
});

test('全部失败：区分没有这个代码和数据源不可用', async () => {
  const none = createLive({ fetch: fake([['yahoo.com', () => json(sample.yahooMissing, { status: 404 })], ['ulist.np', () => json(sample.eastmoneyNone)], ['qt.gtimg.cn', () => new Response(sample.tencentNone)]]) });
  await assert.rejects(none.quote('ZZZZZ'), e => e.status === 404 && /没有取到 ZZZZZ 的行情：/.test(e.message) && /没有这个代码/.test(e.message));
  const down = createLive({ fetch: fake([['yahoo.com', () => json({}, { status: 429 })], ['ulist.np', timeout], ['qt.gtimg.cn', () => { throw new TypeError('fetch failed'); }]]) });
  await assert.rejects(down.quote('AAPL'), e => e.status === 502 && e.message.includes('雅虎财经暂时拒绝访问，东方财富连接超时，腾讯行情连不上'));
  const odd = createLive({ fetch: fake([['yahoo.com', () => json({ chart: { result: [{ meta: {}, timestamp: 5 }] } })]]) });
  const { warn } = console;
  console.warn = () => {};
  try {
    await assert.rejects(odd.bars('7203.T'), e => e.status === 502 && /格式有变化/.test(e.message));
  } finally {
    console.warn = warn;
  }
});

test('腾讯：GBK 中文名、各市场的时区，只补前面没查到的代码', async () => {
  const live = createLive({ fetch: fake([['ulist.np', timeout], ['yahoo.com', timeout], ['qt.gtimg.cn/q=', () => new Response(sample.tencentQuotes)]]) });
  const { quotes, missing } = await live.quote('600519,00700,AAPL,000099');
  assert.deepEqual(quotes.map(q => [q.symbol, q.name, q.price, q.currency, q.volume, new Date(q.time).toISOString()]), [
    ['600519.SS', '贵州茅台', 1405, 'CNY', 2501300, '2026-01-05T07:00:03.000Z'],
    ['0700.HK', '腾讯控股', 600.5, 'HKD', 12345678, '2026-01-05T08:08:12.000Z'],
    ['AAPL', '苹果', 271.3, 'USD', 45000000, '2026-01-05T21:00:02.000Z'],
  ]);
  assert.deepEqual([quotes[0].open, quotes[0].high, quotes[0].low, quotes[0].prevClose], [1400, 1410.88, 1395.01, 1398.5]);
  assert.deepEqual(missing, ['000099.SZ']);
});

test('搜索：中文先查腾讯，英文先查雅虎，结果带统一代码和币种', async () => {
  const fetch = fake([['smartbox', url => new Response(url.includes('q=zzzz') ? sample.tencentSearchNone : sample.tencentSearch)], ['v1/finance/search', url => json(url.includes('zzzz') ? { quotes: [] } : sample.yahooSearch)]]);
  const live = createLive({ fetch });
  const zh = await live.search('茅台');
  assert.deepEqual(zh.map(x => [x.symbol, x.name, x.type, x.exchange, x.currency]), [
    ['600519.SS', '贵州茅台', 'stock', '上海', 'CNY'], ['0700.HK', '腾讯控股', 'stock', '香港', 'HKD'], ['AAPL', '苹果', 'stock', '美国', 'USD'], ['^GSPC', '标普500', 'index', '美国', 'USD'], ['510300.SS', '沪深300ETF', 'etf', '上海', 'CNY'],
  ]);
  assert.ok(fetch.calls.every(u => u.includes('smartbox')));
  const en = await live.search('apple');
  assert.deepEqual(en.map(x => [x.symbol, x.exchange, x.type]), [['AAPL', 'NASDAQ', 'stock'], ['APC.F', 'Frankfurt', 'stock']]);
  assert.deepEqual(await live.search('zzzz'), []);
  for (const bad of ['', ' ', 'x'.repeat(41), 'a\u0000b']) await assert.rejects(live.search(bad), e => e.status === 400);
});

test('币安：报价，长区间分页取完', async () => {
  const now = Date.parse('2026-01-05T12:00:00Z');
  const fetch = fake([
    ['ticker/24hr?symbol=BTCUSDT', () => json(sample.binanceTicker)],
    ['klines', url => {
      const p = new URL(url).searchParams;
      const start = Math.ceil(Number(p.get('startTime')) / 86400000) * 86400000;
      return json(sample.binanceKlines(start, Math.min(Number(p.get('limit')), Math.floor((now - start) / 86400000) + 1)));
    }],
  ]);
  const live = createLive({ fetch, clock: () => now });
  const { quotes: [q] } = await live.quote('BTC-USD');
  assert.deepEqual([q.price, q.prevClose, q.currency, q.source], [92500.5, 90000, 'USD', '币安']);
  const r = await live.bars('BTC-USD', { range: '5y' });
  assert.equal(r.bars.length, 1827);
  assert.ok(r.bars.every((b, i, a) => !i || b.t - a[i - 1].t === 86400000));
  assert.equal(r.bars.at(-1).t, day(2026, 1, 5));
});

test('汇率：Frankfurter 优先，失败时用欧洲央行文件换算；外汇报价也能退回参考汇率', async () => {
  const now = Date.parse('2026-01-06T00:00:00Z');
  const good = createLive({ fetch: fake([['frankfurter.dev/v1/latest?base=USD', () => json(sample.frankfurterLatest)], ['frankfurter.dev/v1/20', () => json(sample.frankfurterSeries)], ['yahoo.com', timeout]]), clock: () => now });
  assert.deepEqual(await good.fx('usd'), { base: 'USD', date: '2026-01-05', rates: { CNY: 6.98, EUR: 0.86, JPY: 155.2 }, source: '欧洲央行参考汇率' });
  const { quotes: [q] } = await good.quote('USDCNY=X');
  assert.deepEqual([q.price, q.prevClose, q.name, q.source], [6.98, 6.985, 'USD/CNY', '欧洲央行参考汇率']);
  assert.deepEqual((await good.bars('USDCNY=X', { range: '5y' })).bars.map(b => [b.t, b.c]), [[day(2025, 12, 31), 6.99], [day(2026, 1, 2), 6.985], [day(2026, 1, 5), 6.98]]);

  const backup = createLive({ fetch: fake([['frankfurter.dev', () => json({}, { status: 503 })], ['ecb.europa.eu', () => new Response(sample.ecbDaily)]]) });
  const r = await backup.fx('USD');
  assert.equal(r.source, '欧洲央行');
  assert.equal(r.rates.CNY, 7); // 8.12 / 1.16
  assert.equal(r.rates.EUR, 0.8620689655);
  assert.ok(!('USD' in r.rates));
  await assert.rejects(backup.fx('美元'), e => e.status === 400);
});

test('缓存、并发上限和参数检查', async () => {
  let clock = 1e12, active = 0, peak = 0;
  const fetch = fake([['yahoo.com', async () => {
    peak = Math.max(peak, ++active);
    await new Promise(ok => setTimeout(ok, 5));
    active--;
    return json(sample.yahooChart);
  }]]);
  const live = createLive({ fetch, clock: () => clock });
  const many = Array.from({ length: 30 }, (_, i) => `${1000 + i}.T`).join(',');
  assert.equal((await live.quote(many)).quotes.length, 30);
  assert.ok(peak > 1 && peak <= 6, `同时 ${peak} 个请求`);
  await live.quote(many);
  assert.equal(fetch.calls.length, 30, '10 秒内用缓存');
  clock += 11000;
  await live.quote('1000.T');
  assert.equal(fetch.calls.length, 31);
  await Promise.all([live.bars('1000.T'), live.bars('1000.T')]);
  assert.equal(fetch.calls.length, 32, '同时发出的相同请求只查一次');

  const before = fetch.calls.length;
  for (const p of [live.quote(''), live.quote('a b'), live.quote(Array(51).fill('AAPL').join(',')), live.bars('AAPL', { interval: '2d' }), live.bars('AAPL', { range: '99y' })]) await assert.rejects(p, e => e.status === 400);
  assert.equal(fetch.calls.length, before);
});

test('外部请求只能去固定域名，不跟随跳转', async () => {
  const get = createUpstream({ fetch: fake([['yahoo.com', (_url, init) => {
    assert.equal(init.redirect, 'manual');
    return new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/' } });
  }]]) });
  for (const url of ['https://evil.example/', 'http://query1.finance.yahoo.com/', 'https://query1.finance.yahoo.com.evil.example/', 'http://127.0.0.1/']) await assert.rejects(get(url), /不允许访问/);
  await assert.rejects(get('https://query1.finance.yahoo.com/x'), /跳转/);
});

/* ---------- AI ---------- */
/** parts 逐段送达；最后正常结束（end）、出错（fail）或一直不结束（hang） */
const sse = (parts, last = 'end') => new Response(new ReadableStream({
  pull(c) {
    if (parts.length) c.enqueue(typeof parts[0] === 'string' ? new TextEncoder().encode(parts.shift()) : parts.shift());
    else if (last === 'fail') c.error(new Error('断开'));
    else if (last === 'end') c.close();
  },
}), { headers: { 'content-type': 'text/event-stream' } });
const delta = text => `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`;
const ask = (base, body, headers = {}) => fetch(`${base}/api/ai`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
const hello = { messages: [{ role: 'user', content: '你好' }] };

test('AI 代理：转发内容、密钥优先级、流式结果，日志里没有密钥', async () => {
  const seen = [];
  const bytes = new TextEncoder().encode(delta('涨跌'));
  const upstream = async (url, init) => {
    seen.push({ url, auth: init.headers.Authorization, body: JSON.parse(init.body) });
    // 在汉字的字节中间切开，夹杂保活注释和空增量
    return sse([': keep-alive\n\n', bytes.slice(0, 41), bytes.slice(41), 'data: {"choices":[{"delta":{"role":"assistant","content":""}}]}\n\ndata: ', delta('都有').slice(6), 'data: [DONE]\n\n']);
  };
  const logs = [];
  const original = { log: console.log, warn: console.warn, error: console.error };
  for (const k of Object.keys(original)) console[k] = (...a) => logs.push(a.join(' '));
  try {
    const { base } = await start({ fetch: upstream, env: { DEEPSEEK_API_KEY: 'sk-from-env-000', DEEPSEEK_MODEL: 'my-model' } });
    assert.equal((await (await fetch(`${base}/api/health`)).json()).ai, true);
    const res = await ask(base, hello);
    assert.match(res.headers.get('content-type'), /^text\/event-stream/);
    assert.equal(await res.text(), 'data: {"text":"涨跌"}\n\ndata: {"text":"都有"}\n\ndata: [DONE]\n\n');
    await (await ask(base, hello, { 'X-Api-Key': 'sk-from-page-111' })).text();
  } finally {
    Object.assign(console, original);
  }
  assert.deepEqual(seen.map(s => s.auth), ['Bearer sk-from-env-000', 'Bearer sk-from-page-111']);
  assert.equal(seen[0].url, 'https://api.deepseek.com/chat/completions');
  assert.deepEqual([seen[0].body.model, seen[0].body.stream, seen[0].body.messages], ['my-model', true, hello.messages]);
  assert.ok(!logs.join('\n').includes('sk-'));
});

test('AI 代理：错误说明和请求检查', async () => {
  let status = 200;
  const { base } = await start({ fetch: async () => json({ error: { message: 'Your api key: ****0000 is invalid' } }, { status }) });
  const fail = async (body, headers) => {
    const res = await ask(base, body, headers);
    return [res.status, (await res.json()).error];
  };
  assert.match((await fail(hello))[1], /还没有配置 DeepSeek 密钥/);
  const key = { 'X-Api-Key': 'sk-test-000000' };
  for (const [code, out, text] of [[401, 401, /密钥无效/], [402, 402, /余额不足/], [429, 429, /太频繁/], [404, 502, /DEEPSEEK_MODEL/], [500, 502, /服务异常（500）/]]) {
    status = code;
    const [got, message] = await fail(hello, key);
    assert.equal(got, out);
    assert.match(message, text);
    assert.ok(!message.includes('****'), '不转述上游原文');
  }
  for (const messages of [undefined, [], [{ role: 'tool', content: 'x' }], [{ role: 'user', content: '' }], [{ role: 'user', content: 5 }]]) assert.equal((await fail({ messages }, key))[0], 400);
  assert.equal((await fail({ messages: [{ role: 'user', content: 'x'.repeat(1e6) }] }, key))[0], 413);
});

test('AI 代理：浏览器停止时，上游请求也停止', async () => {
  let stopped;
  const done = new Promise(ok => { stopped = ok; });
  const { base } = await start({ fetch: async (_url, { signal }) => {
    signal.addEventListener('abort', stopped);
    return new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(delta('开头'))); signal.addEventListener('abort', () => c.error(new Error('abort'))); } }));
  } });
  const ctl = new AbortController();
  const res = await fetch(`${base}/api/ai`, { method: 'POST', signal: ctl.signal, headers: { 'Content-Type': 'application/json', 'X-Api-Key': 'sk-test-000000' }, body: JSON.stringify(hello) });
  await res.body.getReader().read();
  ctl.abort();
  await done;
});

/* ---------- 浏览器端 live.js ---------- */
test('live.js：只在本机地址探测，接口形状与页面约定一致', async () => {
  const load = async (origin, tag) => {
    globalThis.location = { origin, hostname: new URL(origin).hostname };
    return (await import(`../js/core/live.js?${tag}`)).live;
  };
  let reply = () => sse([delta('先涨'), delta('后跌'), 'data: [DONE]\n\n']);
  const upstream = fake([
    ['yahoo.com/v8', () => json(sample.yahooChart)], ['v1/finance/search', () => json(sample.yahooSearch)],
    ['frankfurter.dev', () => json(sample.frankfurterLatest)], ['ulist.np', () => json(sample.eastmoneyQuotes)], ['deepseek.com', () => reply()],
  ]);
  const { base, dataDir, server } = await start({ fetch: upstream });

  const away = await load('https://example.com', 'away');
  assert.equal(await away.available(), false);
  assert.equal(await away.health(), null);

  const live = await load(base, 'local');
  assert.equal(await live.available(), true);
  assert.deepEqual(await live.health(), { ok: true, kind: 'local', ai: false, version: '1.0.0' });
  const [q] = await live.quote(['AAPL']);
  assert.equal(q.price, 271.3);
  const quotes = await live.quote(['600519', '000099']);
  assert.deepEqual(quotes.map(x => x.symbol), ['600519.SS', '000099.SZ']);
  assert.ok(Number.isNaN(quotes[1].open), '缺失值是 NaN');
  const bars = await live.bars('AAPL', { interval: '1d', range: '5y' });
  assert.ok(Array.isArray(bars) && bars.length === 4 && bars.every(b => ['t', 'o', 'h', 'l', 'c', 'v'].every(k => Number.isFinite(b[k]))));
  assert.equal((await live.series('AAPL')).adjust, '已按拆股调整，不含分红');
  assert.equal((await live.search('apple'))[0].symbol, 'AAPL');
  assert.equal((await live.fx('USD')).rates.CNY, 6.98);
  await assert.rejects(live.quote(['a b']), /代码写法不对/);

  assert.equal(await live.loadStore(), null);
  await live.saveStore({ shards: [1] });
  assert.deepEqual(await live.loadStore(), { shards: [1] });
  const { mtimeMs } = await stat(join(dataDir, 'store.json'));
  await live.saveStore({ shards: [1] });
  assert.equal((await stat(join(dataDir, 'store.json'))).mtimeMs, mtimeMs, '内容没变就不重复写');

  const texts = [];
  assert.equal(await live.ai(hello.messages, { key: 'sk-test-000000', onText: t => texts.push(t) }), '先涨后跌');
  assert.deepEqual(texts, ['先涨', '先涨后跌']);
  const cut = e => e.message === '连接中断，回答不完整' && e.text === '说到一半' && e.code === undefined;
  reply = () => sse([delta('说到一半')], 'fail');
  await assert.rejects(live.ai(hello.messages, { key: 'sk-test-000000' }), cut);
  reply = () => sse(['data: [DONE]\n\n']);
  await assert.rejects(live.ai(hello.messages, { key: 'sk-test-000000' }), /没有返回内容/);
  await assert.rejects(live.ai(hello.messages), /还没有配置 DeepSeek 密钥/);
  await assert.rejects(live.ai(hello.messages, { signal: AbortSignal.abort() }), { name: 'AbortError' });

  reply = () => sse([delta('说到一半')], 'hang');
  const stop = new AbortController();
  await assert.rejects(live.ai(hello.messages, { key: 'sk-test-000000', signal: stop.signal, onText: () => stop.abort() }), { name: 'AbortError' });
  await assert.rejects(live.ai(hello.messages, { key: 'sk-test-000000', onText: () => server.closeAllConnections() }), cut);

  // 读取失败过，就不能用手上不完整的数据去覆盖文件
  const down = await load((await closed()).base, 'down');
  assert.equal(await down.available(), false);
  await assert.rejects(down.loadStore(), /连不上本机服务器/);
  await assert.rejects(down.saveStore({ shards: [] }), /没有读到本机数据文件/);
  delete globalThis.location;
});
