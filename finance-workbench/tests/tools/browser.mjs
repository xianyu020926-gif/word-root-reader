// 打开应用页面做检查：自带临时服务器（随机端口），用完即关。
//   import { open } from './browser.mjs';
//   const { page, sleep, errors, shot, close } = await open('ledger', { w: 390, touch: true });
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const { chromium } = createRequire(import.meta.url)('playwright');
const ROOT = fileURLToPath(new URL('../../', import.meta.url));

const freePort = () => new Promise(ok => {
  const s = createServer().listen(0, '127.0.0.1', () => {
    const { port } = s.address();
    s.close(() => ok(port));
  });
});

async function serve() {
  const port = await freePort();
  // 每次都用自己的临时数据目录，互不串数据，也不碰用户的 .data
  const dir = mkdtempSync(join(tmpdir(), 'fw-'));
  const child = spawn(process.execPath, ['server.mjs'], { cwd: ROOT, env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', DATA_DIR: dir }, stdio: 'ignore' });
  for (let i = 0; i < 60; i++) {
    if (await fetch(`http://127.0.0.1:${port}/`).then(r => r.ok, () => false)) break;
    await new Promise(r => setTimeout(r, 100));
  }
  // 脚本中途出错退出时也要把服务器和临时目录带走
  const clean = () => { child.kill(); rmSync(dir, { recursive: true, force: true }); };
  process.once('exit', clean);
  const stop = () => {
    process.off('exit', clean);
    child.once('exit', () => rmSync(dir, { recursive: true, force: true }));
    child.kill();
  };
  return { port, stop };
}

/** opts: w h dark touch empty wait storage（写入 localStorage 的键值） path（默认应用首页） setup(ctx, page)（载入前的准备，如装上模拟的 Claude 环境） */
export async function open(id = 'home', opts = {}) {
  const { w = 1280, h = 900, dark = false, touch = w < 760, empty = false, wait = 1200, storage = {}, path = '/', setup } = opts;
  const server = await serve();
  const browser = await chromium.launch();
  const ctx = await browser.newContext({
    viewport: { width: w, height: h }, colorScheme: dark ? 'dark' : 'light', hasTouch: touch, isMobile: touch,
    locale: 'zh-CN', timezoneId: 'Asia/Shanghai', permissions: ['clipboard-read', 'clipboard-write'],
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', m => m.type() === 'error' && !/fonts\.g|favicon/.test(m.text() + m.location().url) && errors.push(`${m.text()} ${m.location().url ?? ''}`));
  page.on('pageerror', e => errors.push(`${e.message}\n${(e.stack ?? '').split('\n').slice(1, 4).join('\n')}`));
  await page.route(/fonts\.(googleapis|gstatic)\.com/, r => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
  const seed = { ...storage };
  if (empty) seed['fw.s.$doc.meta'] = JSON.stringify({ n: '$doc', k: 'meta', v: { demoCleared: 1 }, u: 1 });
  await page.addInitScript(s => { for (const [k, v] of Object.entries(s)) if (localStorage.getItem(k) === null) localStorage.setItem(k, v); }, seed);
  await setup?.(ctx, page);
  await page.goto(`http://127.0.0.1:${server.port}${path}${id ? `#${id}` : ''}`, { waitUntil: 'load' });
  await page.waitForTimeout(wait);
  return {
    page, errors,
    sleep: ms => page.waitForTimeout(ms),
    async shot(out, full = false) {
      await mkdir(dirname(out), { recursive: true });
      await page.screenshot({ path: out, fullPage: full });
    },
    /** 整页横向溢出时返回越界元素 */
    overflow: () => page.evaluate(() => {
      const vw = document.documentElement.clientWidth;
      if (document.documentElement.scrollWidth <= vw + 1) return null;
      const bad = [];
      for (const el of document.querySelectorAll('.view *')) {
        const r = el.getBoundingClientRect();
        if (r.right > vw + 1 && r.width > 0 && !el.closest('.tbl,.seg,.tabs,pre')) bad.push(`${el.tagName.toLowerCase()}.${String(el.className?.baseVal ?? el.className).split(' ').join('.')} right=${Math.round(r.right)}`);
      }
      return { scrollWidth: document.documentElement.scrollWidth, vw, bad: bad.slice(0, 8) };
    }),
    async close() {
      await browser.close();
      server.stop();
    },
  };
}
