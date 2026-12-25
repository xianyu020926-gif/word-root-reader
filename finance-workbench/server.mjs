// 金融工作台 · 本机服务器（零依赖）。用法：node server.mjs，可用 PORT / HOST 环境变量改端口和监听地址。
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const PORT = Number(process.env.PORT) || 4173;
const HOST = process.env.HOST || '127.0.0.1';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
};

function send(res, status, body, type = 'text/plain; charset=utf-8') {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(body);
}

// 把 URL 路径解析成 ROOT 内的真实文件；越界、点文件、不存在都返回 null
async function locate(pathname) {
  let path;
  try { path = decodeURIComponent(pathname); } catch { return null; }
  if (path.includes('\0') || path.includes('\\')) return null;
  if (path.split('/').some((part) => part.startsWith('.'))) return null;
  const root = await realpath(ROOT);
  let file = resolve(root, '.' + path);
  try {
    let info = await stat(file);
    if (info.isDirectory()) {
      file = join(file, 'index.html');
      info = await stat(file);
    }
    file = await realpath(file);
    if (!info.isFile() || !(file + sep).startsWith(root + sep)) return null;
    return { file, size: info.size };
  } catch { return null; }
}

const server = createServer(async (req, res) => {
  try {
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, '只支持 GET');
    const { pathname } = new URL(req.url, 'http://localhost');
    if (pathname === '/api/health') return send(res, 200, '{"ok":true,"kind":"local","ai":false,"version":"0.1.0"}', MIME['.json']);
    const hit = await locate(pathname);
    if (!hit) return send(res, 404, '找不到：' + pathname);
    res.writeHead(200, {
      'Content-Type': MIME[extname(hit.file).toLowerCase()] || 'application/octet-stream',
      'Content-Length': hit.size,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    if (req.method === 'HEAD') return res.end();
    createReadStream(hit.file).on('error', () => res.destroy()).pipe(res);
  } catch {
    if (!res.headersSent) send(res, 500, '服务器内部错误');
    else res.destroy();
  }
});

server.on('error', (err) => {
  console.error(err.code === 'EADDRINUSE' ? `端口 ${PORT} 已被占用，换一个：PORT=4200 node server.mjs` : `启动失败：${err.message}`);
  process.exit(1);
});
server.listen(PORT, HOST, () => console.log(`金融工作台已启动：http://${HOST}:${PORT}/ （按 Ctrl+C 停止）`));
