// 本机数据文件 .data/store.json：清空浏览器后数据还在。
import { mkdir, open, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export const STORE_LIMIT = 20e6;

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
    await rename(temp, file);
  }

  // 读写排队，一次只做一件
  const next = run => {
    const job = queue.then(run);
    queue = job.catch(() => {});
    return job;
  };
  return { load: () => next(load), save: data => next(() => write(data)) };
}
