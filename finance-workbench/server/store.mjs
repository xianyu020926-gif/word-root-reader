// 本机数据文件 .data/store.json：清空浏览器后数据还在。
import { mkdir, open, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export const STORE_LIMIT = 20e6;

const wait = ms => new Promise(ok => { setTimeout(ok, ms); });
/** Windows 上杀毒软件或索引服务可能正开着目标文件，改名会被拒绝，稍等再试 */
export async function replaceFile(from, to, move = rename) {
  for (let i = 0; ; i++) {
    try {
      return await move(from, to);
    } catch (e) {
      if (i === 5 || !['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw e;
      await wait(20 * 2 ** i);
    }
  }
}

export function createStore(dir) {
  const file = join(dir, 'store.json');
  let queue = Promise.resolve();

  async function load() {
    let text;
    try {
      text = await readFile(file, 'utf8');
    } catch (e) {
      if (e.code === 'ENOENT') return null;
      throw e;
    }
    try {
      return JSON.parse(text);
    } catch {
      await rename(file, join(dir, `store.broken-${Date.now()}.json`)); // 留着损坏的文件，不要被下次保存盖掉
      return null;
    }
  }

  // 先写临时文件再改名，中途断电也不会留下半个文件。文件名带进程号，同时开着两个服务器也不会互相写乱
  async function write(data) {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    await writeFile(join(dir, '.gitignore'), '*\n');
    const temp = `${file}.${process.pid}.tmp`;
    const handle = await open(temp, 'w', 0o600);
    try {
      await handle.writeFile(JSON.stringify(data));
      await handle.sync();
    } finally {
      await handle.close();
    }
    await replaceFile(temp, file);
  }

  // 读写排队，一次只做一件
  const next = run => {
    const job = queue.then(run);
    queue = job.catch(() => {});
    return job;
  };
  return { load: () => next(load), save: data => next(() => write(data)) };
}
