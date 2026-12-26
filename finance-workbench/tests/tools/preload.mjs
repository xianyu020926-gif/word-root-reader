// 首屏模块的预加载清单：浏览器不必一层层发现依赖。
// 改动了 main.js 或总览页的 import 后运行：node tests/tools/preload.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const INDEX = resolve(ROOT, 'index.html');
const BLOCK = /<!-- 预加载 -->[\s\S]*?<!-- \/预加载 -->/;

/** 静态 import 的全部文件（不含 import() 动态载入的） */
export function graph(entries) {
  const seen = new Set(entries.map(f => resolve(ROOT, f)));
  for (const file of seen) {
    for (const [, from] of readFileSync(file, 'utf8').matchAll(/(?:^|\n)\s*(?:import|export)\b[^;'"]*?(?:from\s*)?['"](\.[^'"]+)['"]/g)) seen.add(resolve(dirname(file), from));
  }
  return [...seen].map(f => relative(ROOT, f).split(sep).join('/'));
}
export const expected = () => `<!-- 预加载 -->\n${graph(['js/main.js', 'js/pages/home.js']).map(f => `<link rel="modulepreload" href="${f}">`).join('\n')}\n<!-- /预加载 -->`;
export const current = () => readFileSync(INDEX, 'utf8').replaceAll('\r\n', '\n').match(BLOCK)?.[0];

// 不分大小写：Windows 的盘符可能是 d: 也可能是 D:
if (process.argv[1] && pathToFileURL(process.argv[1]).href.toLowerCase() === import.meta.url.toLowerCase()) {
  writeFileSync(INDEX, readFileSync(INDEX, 'utf8').replace(BLOCK, expected()));
  console.log(`已写入 ${graph(['js/main.js', 'js/pages/home.js']).length} 个模块`);
}
