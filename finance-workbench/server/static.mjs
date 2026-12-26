// 静态文件：只读、不缓存、不越界，点开头的文件和目录（.data 等）不对外提供。
import { createReadStream } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import { extname, join, relative, resolve, sep } from 'node:path';
import { baseHeaders, HttpError } from './http.mjs';

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.map': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.ico': 'image/x-icon',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.wasm': 'application/wasm',
};

const hidden = parts => parts.some(part => part.startsWith('.'));

async function locate(root, pathname) {
  let path;
  try { path = decodeURIComponent(pathname); } catch { return null; }
  if (/[\0\\]/.test(path) || hidden(path.split('/'))) return null;
  try {
    const base = await realpath(root);
    let file = resolve(base, `.${path}`);
    if ((await stat(file)).isDirectory()) file = join(file, 'index.html');
    file = await realpath(file); // 符号链接也不能指到目录外面
    const info = await stat(file);
    if (!info.isFile() || !file.startsWith(base + sep)) return null;
    // 换个名字也不行：Windows 的短文件名里 .data 可以写成 DATA~1
    return hidden(relative(base, file).split(sep)) ? null : { file, size: info.size };
  } catch {
    return null;
  }
}

export async function serveStatic(req, res, root, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, '只支持读取');
  const hit = await locate(root, pathname);
  if (!hit) throw new HttpError(404, '没有这个文件');
  res.writeHead(200, {
    ...baseHeaders(pathname),
    'Content-Type': MIME[extname(hit.file).toLowerCase()] ?? 'application/octet-stream',
    'Content-Length': hit.size,
  });
  if (req.method === 'HEAD') return res.end();
  createReadStream(hit.file).on('error', () => res.destroy()).pipe(res);
}
