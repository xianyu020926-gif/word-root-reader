// 组装服务器：静态文件 + 本机数据 + 实时行情 + AI。返回还没开始监听的 http.Server，测试可以注入假的 fetch。
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleAi } from './ai.mjs';
import { checkHost, checkOrigin, HttpError, readJson, send, sendJson } from './http.mjs';
import { createLive } from './live.mjs';
import { serveStatic } from './static.mjs';
import { createStore, STORE_LIMIT } from './store.mjs';

export const ROOT = fileURLToPath(new URL('..', import.meta.url));

export function createApp({ env = process.env, fetch = globalThis.fetch, root = ROOT, dataDir = env.DATA_DIR || join(root, '.data'), host = env.HOST || '127.0.0.1' } = {}) {
  const { version } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  const allowHosts = (env.ALLOW_HOSTS ?? '').toLowerCase().split(',').map(x => x.trim()).filter(Boolean);
  const live = createLive({ fetch });
  const store = createStore(dataDir);

  const routes = {
    'GET /api/health': async () => ({ kind: 'local', ai: !!env.DEEPSEEK_API_KEY?.trim(), version }),
    'GET /api/live/quote': async q => {
      const { quotes, missing } = await live.quote(q.get('symbols'));
      return { data: quotes, missing };
    },
    'GET /api/live/bars': async q => ({ data: await live.bars(q.get('symbol'), { interval: q.get('interval') || undefined, range: q.get('range') || undefined }) }),
    'GET /api/live/search': async q => ({ data: await live.search(q.get('q')) }),
    'GET /api/live/fx': async q => ({ data: await live.fx(q.get('base') || undefined) }),
    'GET /api/store': async () => ({ data: await store.load() }),
    'PUT /api/store': async (_q, req) => {
      const body = await readJson(req, STORE_LIMIT);
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, '要保存的内容格式不对');
      await store.save(body);
      return {};
    },
  };

  async function handle(req, res) {
    checkHost(req, { host, allowHosts });
    let url;
    try {
      url = new URL(req.url, 'http://localhost');
    } catch {
      throw new HttpError(400, '地址无效');
    }
    if (!url.pathname.startsWith('/api/')) return serveStatic(req, res, root, url.pathname);
    checkOrigin(req);
    if (url.pathname === '/api/ai' && req.method === 'POST') return handleAi(req, res, { env, fetch });
    const run = routes[`${req.method} ${url.pathname}`];
    if (!run) throw new HttpError(404, '没有这个接口');
    sendJson(res, 200, { ok: true, ...(await run(url.searchParams, req)) });
  }

  return createServer((req, res) => {
    handle(req, res).catch(e => {
      const known = e instanceof HttpError;
      if (!known) console.error('处理请求时出错：', e);
      if (res.headersSent) return res.destroy();
      const status = known ? e.status : 500;
      const message = known ? e.message : '服务器内部错误';
      if (req.url.startsWith('/api/')) sendJson(res, status, { ok: false, error: message });
      else send(res, status, message);
    });
  });
}
