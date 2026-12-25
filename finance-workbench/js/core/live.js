// 本机服务器的客户端：公开行情、AI、数据文件。页面不是从本机打开时一律安静地返回“不可用”。
const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]']);
let probe = null;
let storeRead = false;
let lastSaved = '';

async function request(path, { params = {}, ...init } = {}) {
  const url = new URL(path, location.origin);
  for (const [k, v] of Object.entries(params)) if (v !== undefined) url.searchParams.set(k, v);
  try {
    return await fetch(url, init);
  } catch (e) {
    if (init.signal?.aborted) throw e;
    throw new Error('连不上本机服务器，请确认它还在运行');
  }
}
async function api(path, options) {
  const res = await request(path, options);
  const body = await res.json().catch(() => null);
  if (!res.ok || !body?.ok) throw new Error(body?.error ?? `本机服务器返回异常（${res.status}）`);
  return body;
}

/** → {kind:'local', ai, version}；没有本机服务器时为 null。只探测一次 */
function health() {
  if (!LOCAL.has(globalThis.location?.hostname)) return Promise.resolve(null);
  probe ??= api('/api/health').then(h => (h.kind === 'local' ? h : null), () => null);
  return probe;
}

/** → {symbol, name, currency, interval, range, source, adjust, bars}；adjust 是复权口径说明 */
const series = async (symbol, { interval, range } = {}) => (await api('/api/live/bars', { params: { symbol, interval, range } })).data;

/**
 * messages：[{role, content}]；onText 收到的是到目前为止的全文；返回完整回答。
 * 中途断开时抛出的错误带 text（已收到的部分）。
 */
async function ai(messages, { key, onText, signal } = {}) {
  const res = await request('/api/ai', {
    method: 'POST', signal,
    headers: { 'Content-Type': 'application/json', ...(key ? { 'X-Api-Key': key } : {}) },
    body: JSON.stringify({ messages }),
  });
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? `AI 请求没有成功（${res.status}）`);
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let text = '';
  let rest = '';
  for (;;) {
    const { done, value } = await reader.read().catch(e => {
      if (signal?.aborted) throw e;
      return { done: true };
    });
    if (done) throw Object.assign(new Error('连接中断，回答不完整'), { text });
    const events = (rest + value).split('\n\n');
    rest = events.pop();
    for (const event of events) {
      const data = event.replace(/^data: /, '');
      if (data === '[DONE]') return text;
      const part = JSON.parse(data);
      if (part.error) throw Object.assign(new Error(part.error), { text });
      text += part.text;
      onText?.(text);
    }
  }
}

export const live = {
  health,
  available: async () => !!(await health()),

  /** → [{symbol, name, price, prevClose, open, high, low, volume, currency, time, source}]，查不到的代码不在结果里，全部查不到时报错 */
  async quote(symbols) {
    const { data } = await api('/api/live/quote', { params: { symbols: [].concat(symbols).join(',') } });
    return data.map(q => ({ ...q, open: q.open ?? NaN, high: q.high ?? NaN, low: q.low ?? NaN }));
  },
  series,
  /** → [{t, o, h, l, c, v}]。interval：1m 5m 15m 30m 60m 1d 1w 1mo；range：5d 1mo 3mo 6mo 1y 2y 5y 10y max */
  bars: async (symbol, options) => (await series(symbol, options)).bars,
  /** → [{symbol, name, type, exchange, currency, source}] */
  search: async q => (await api('/api/live/search', { params: { q } })).data,
  /** → {base, date, rates, source}：1 单位 base 折合多少各币种 */
  fx: async (base = 'USD') => (await api('/api/live/fx', { params: { base } })).data,
  ai,

  /** 读取本机数据文件；还没有保存过时为 null */
  async loadStore() {
    const { data } = await api('/api/store');
    storeRead = true;
    return data;
  },
  /** 整体保存。没有成功读取过就不写，以免用不完整的数据盖掉文件；一次同步会按分片重复调用，内容相同时跳过 */
  async saveStore(obj) {
    if (!storeRead) throw new Error('没有读到本机数据文件，数据先留在浏览器里，请刷新页面重试');
    const text = JSON.stringify(obj);
    if (text === lastSaved) return;
    await api('/api/store', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: text });
    lastSaved = text;
  },
};
