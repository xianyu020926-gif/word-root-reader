// 公共部分：应答、读取请求体、访问来源校验、安全响应头。
import { isIP } from 'node:net';

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const CSP = {
  'default-src': "'self'",
  'script-src': "'self'",
  'style-src': "'self' 'unsafe-inline' https://fonts.googleapis.com",
  'font-src': "'self' https://fonts.gstatic.com",
  'img-src': "'self' data: blob:",
  'connect-src': "'self'",
  'object-src': "'none'",
  'base-uri': "'none'",
  'form-action': "'self'",
  'frame-ancestors': "'self'",
};
const policy = rules => Object.entries(rules).map(([k, v]) => `${k} ${v}`).join('; ');
const PAGE_CSP = policy(CSP);
const TEST_CSP = policy({ ...CSP, 'script-src': "'self' 'unsafe-inline'" }); // tests/ 下的检查页有内联脚本

export const baseHeaders = (pathname = '/') => ({
  'Cache-Control': 'no-store',
  'Content-Security-Policy': pathname.startsWith('/tests/') ? TEST_CSP : PAGE_CSP,
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
});

export function send(res, status, body, type = 'text/plain; charset=utf-8') {
  res.writeHead(status, { ...baseHeaders(), 'Content-Type': type });
  res.end(body);
}
export const sendJson = (res, status, body) => send(res, status, JSON.stringify(body), 'application/json; charset=utf-8');

/** 读取 JSON 请求体。超限时继续收完但丢弃内容，这样浏览器能看到明确的错误，而不是连接被重置 */
export async function readJson(req, limit) {
  if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) throw new HttpError(415, '只接受 JSON 内容');
  const text = await new Promise((resolve, reject) => {
    const tooBig = () => reject(new HttpError(413, `内容超过 ${Math.round(limit / 1e6)} MB 上限`));
    if (Number(req.headers['content-length']) > limit) return tooBig();
    const chunks = [];
    let size = 0;
    req.on('data', chunk => {
      size += chunk.length;
      if (size <= limit) return chunks.push(chunk);
      chunks.length = 0;
      tooBig();
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, '请求内容不是有效的 JSON');
  }
}

export const isLoopback = host => ['localhost', '127.0.0.1', '::1', '[::1]'].includes(String(host).toLowerCase());

/**
 * 只接受指向本机的 Host，防止别的网站把自己的域名解析到 127.0.0.1 来读数据。
 * 用户用 HOST 明确开放给局域网时，再放行 IP 地址、HOST 本身和 ALLOW_HOSTS 列出的名字。
 */
export function checkHost(req, { host, allowHosts = [] }) {
  const name = /^(\[[^\]]+\]|[^:]+)(:\d+)?$/.exec(req.headers.host ?? '')?.[1]?.toLowerCase() ?? '';
  if (isLoopback(name)) return;
  const open = !isLoopback(host);
  if (open && (isIP(name.replace(/^\[|\]$/g, '')) || name === host.toLowerCase() || allowHosts.includes(name))) return;
  throw new HttpError(403, '不能通过这个地址访问，请用 http://127.0.0.1 打开');
}

/** 接口只给本页面自己用：别的网站发来的请求一律拒绝 */
export function checkOrigin(req) {
  const site = req.headers['sec-fetch-site'];
  const { origin } = req.headers;
  let same = !site || site === 'same-origin' || site === 'none';
  if (origin !== undefined) {
    try {
      same &&= new URL(origin).host === req.headers.host;
    } catch {
      same = false;
    }
  }
  if (!same) throw new HttpError(403, '拒绝来自其他网站的请求');
}
