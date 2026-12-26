// 看页面：截图，并报告控制台错误和整页横向溢出。自带临时服务器，不需要先启动什么。
// 用法：node tests/tools/shot.mjs <pageId> [--w 1280] [--h 900] [--dark] [--touch] [--full] [--empty] [--out 路径，默认系统临时目录的 fw-shots] [--wait 毫秒] [--do "js"]
// --do 里可用 page（Playwright Page）和 sleep(ms)；--empty 表示清除示例数据后再看。
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { open } from './browser.mjs';

const args = process.argv.slice(2);
const id = args[0]?.startsWith('--') ? 'home' : args[0] ?? 'home';
const flag = k => args.includes(`--${k}`);
const opt = (k, d) => (flag(k) ? args[args.indexOf(`--${k}`) + 1] : d);
const w = +opt('w', 1280);
const name = [id, w, flag('dark') && 'dark', flag('empty') && 'empty'].filter(Boolean).join('-');
const out = opt('out', join(tmpdir(), 'fw-shots', `${name}.png`));

const app = await open(id, { w, h: +opt('h', 900), dark: flag('dark'), empty: flag('empty'), wait: +opt('wait', 1200), ...(flag('touch') ? { touch: true } : {}) });
try {
  const script = opt('do', '');
  if (script) await new (Object.getPrototypeOf(async () => {}).constructor)('page', 'sleep', script)(app.page, app.sleep);
  const over = await app.overflow();
  await app.shot(out, flag('full'));
  console.log(`截图 ${out}`);
  console.log(over ? `横向溢出：${JSON.stringify(over)}` : '无横向溢出');
  console.log(app.errors.length ? `控制台错误 ${app.errors.length} 条：\n- ${[...new Set(app.errors)].join('\n- ')}` : '无控制台错误');
  process.exitCode = app.errors.length || over ? 1 : 0;
} finally {
  await app.close();
}
