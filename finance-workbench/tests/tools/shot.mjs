// 看页面用的小工具：打开某个页面、可选执行一段操作、截图，并报告控制台错误和横向溢出。
// 用法：node tests/tools/shot.mjs <pageId> [--w 1280] [--h 900] [--dark] [--touch] [--full] [--out 路径] [--do "js"] [--wait 毫秒] [--empty] [--port 4173]
// --do 里可用 page（Playwright Page）和 sleep(ms)；--empty 表示清除示例数据后再看。
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');

const args = process.argv.slice(2);
const id = args[0]?.startsWith('--') ? 'home' : args[0] ?? 'home';
const flag = k => args.includes(`--${k}`);
const opt = (k, d) => (args.includes(`--${k}`) ? args[args.indexOf(`--${k}`) + 1] : d);
const w = +opt('w', 1280), h = +opt('h', 900), port = opt('port', 4173);
const out = opt('out', `/tmp/claude-0/s/472925209657/scratchpad/shots/${id}-${w}${flag('dark') ? '-dark' : ''}.png`);

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: w, height: h }, colorScheme: flag('dark') ? 'dark' : 'light', hasTouch: flag('touch') || w < 760, isMobile: flag('touch'), locale: 'zh-CN', timezoneId: 'Asia/Shanghai' });
const page = await ctx.newPage();
const errors = [];
page.on('console', m => m.type() === 'error' && !/fonts\.g|ERR_|favicon|core\/paper\.js|lib\/glossary\.js/.test(m.text() + m.location().url) && errors.push(m.text()));
page.on('pageerror', e => errors.push(`${e.message}\n${(e.stack ?? '').split('\n').slice(1, 4).join('\n')}`));
page.on('response', r => r.status() >= 400 && r.url().includes(`:${port}`) && !/paper\.js|glossary\.js/.test(r.url()) && errors.push(`HTTP ${r.status()} ${r.url()}`));
await page.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
if (flag('empty')) await page.addInitScript(() => localStorage.setItem('fw.s.$doc.meta', JSON.stringify({ n: '$doc', k: 'meta', v: { demoCleared: 1 }, u: 1 })));
await page.goto(`http://127.0.0.1:${port}/#${id}`, { waitUntil: 'load' });
const sleep = ms => page.waitForTimeout(ms);
await sleep(+opt('wait', 1200));
const script = opt('do', '');
if (script) await new (Object.getPrototypeOf(async () => {}).constructor)('page', 'sleep', script)(page, sleep);
const over = await page.evaluate(() => {
  const vw = document.documentElement.clientWidth;
  const bad = [];
  if (document.documentElement.scrollWidth > vw + 1) {
    for (const el of document.querySelectorAll('.view *')) {
      const r = el.getBoundingClientRect();
      if (r.right > vw + 1 && r.width > 0 && !el.closest('.tbl,.seg,.tabs,pre,[style*="overflow"]')) bad.push(`${el.tagName.toLowerCase()}.${String(el.className?.baseVal ?? el.className).split(' ').join('.')} right=${Math.round(r.right)}`);
    }
    return { scrollWidth: document.documentElement.scrollWidth, vw, bad: bad.slice(0, 8) };
  }
  return null;
});
await (await import('node:fs/promises')).mkdir(out.replace(/\/[^/]*$/, ''), { recursive: true });
await page.screenshot({ path: out, fullPage: flag('full') });
await browser.close();
console.log(`截图 ${out}`);
console.log(over ? `横向溢出：${JSON.stringify(over)}` : '无横向溢出');
console.log(errors.length ? `控制台错误 ${errors.length} 条：\n- ${[...new Set(errors)].join('\n- ')}` : '无控制台错误');
process.exitCode = errors.length || over ? 1 : 0;
