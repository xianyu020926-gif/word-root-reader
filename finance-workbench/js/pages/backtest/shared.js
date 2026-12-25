// 回测页共用的小件：左右布局、可取消的分片计算、进度条、导出。
import { html, useEffect, useRef, useState } from '../../vendor/preact.js';
import { Button, Note, Progress, SourceTag, cx } from '../../ui/kit.js';
import { platform } from '../../core/platform.js';
import { fmt, today } from '../../core/format.js';
import { stringify } from '../../lib/csv.js';

/** 左边设置、右边结果。窄屏时设置收成一行，点开才展开 */
export function Split({ title, source, side, children }) {
  const [open, setOpen] = useState(false), top = useRef(null);
  const done = () => { setOpen(false); top.current?.scrollIntoView({ block: 'start' }); };
  return html`<div class="bt-grid" ref=${top}>
    <div class="bt-sum"><span>${title}</span>${source && html`<${SourceTag} source=${source} />`}<${Button} size="sm" icon=${open ? 'check' : 'sliders'} onClick=${() => setOpen(!open)}>${open ? '收起设置' : '改设置'}<//></div>
    <aside class=${cx('bt-side', open && 'open')}>${side}<div class="bt-done"><${Button} kind="primary" onClick=${done}>看结果<//></div></aside>
    <div class="bt-body">${children}</div></div>`;
}

/** start(job, tag)：job 收到 {signal, onProgress}，新任务顶掉旧任务。tag 用来判断结果是否对应当前设置 */
export function useTask() {
  const [s, set] = useState({ state: 'idle', progress: 0, result: null, error: '', tag: null });
  const ctl = useRef(null);
  const start = async (job, tag) => {
    ctl.current?.abort();
    const c = ctl.current = new AbortController();
    const live = patch => { if (!c.signal.aborted) set(x => ({ ...x, ...patch })); };
    let seen = 0;
    live({ state: 'run', progress: 0, error: '' });
    await new Promise(r => setTimeout(r, 0));
    try {
      const result = await job({ signal: c.signal, onProgress: (k, n) => { if (k / n - seen >= 0.03) { seen = k / n; live({ progress: seen }); } } });
      live({ state: 'done', result, tag });
    } catch (e) {
      live({ state: 'error', error: e.message });
    }
  };
  const stop = () => { ctl.current?.abort(); set(x => ({ ...x, state: 'idle' })); };
  useEffect(() => () => ctl.current?.abort(), []);
  return { ...s, start, stop };
}
/** 设置变化后稍等片刻自动开始 */
export function useAuto(job, deps, wait = 250) {
  const task = useTask();
  useEffect(() => { const id = setTimeout(() => task.start(job), wait); return () => clearTimeout(id); }, deps);
  return task;
}
export function TaskBar({ task, label = '正在计算' }) {
  if (task.state === 'error') return html`<${Note} tone="warn">${task.error}<//>`;
  if (task.state !== 'run') return null;
  return html`<div class="bt-task" role="status"><span>${label} ${fmt.pct(task.progress, 0)}</span><${Progress} value=${task.progress} label=${label} /><${Button} size="sm" icon="stop" onClick=${task.stop}>取消<//></div>`;
}
export const saveCsv = (name, rows, cols) => platform.saveFile(`${name}-${today()}.csv`, stringify(rows, cols));
