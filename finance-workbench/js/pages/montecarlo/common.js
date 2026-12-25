// 模拟共用：先快后细的后台运行、进度条、种子输入。组合优化的样本外检验也用它。
import { html, useEffect, useRef, useState } from '../../vendor/preact.js';
import { Button, Field, IconButton, NumInput, Progress } from '../../ui/kit.js';
import { fmt } from '../../core/format.js';
import { runTask } from '../../lib/montecarlo-page.js';

function channel() {
  const subs = new Set(), c = { v: { busy: false }, set(v) { c.v = v; subs.forEach(f => f(v)); }, on(f) { subs.add(f); return () => subs.delete(f); } };
  return c;
}

/**
 * make(n) 返回模拟生成器，或 ctl => Promise；参数无效时返回 null。deps 变化就取消上一次，先用 quick 条路径给出结果，再用 full 条补精度。
 * 进度走单独的通道，只有 SimBar 跟着刷新。→ {res, bar, stop, again}，res 带 size（实际条数）
 */
export function useSim(make, deps, { quick = 1000, full = quick, wait = 300 } = {}) {
  const [res, setRes] = useState(null), [round, setRound] = useState(0);
  const ref = useRef(null);
  if (!ref.current) ref.current = { bar: channel() };
  const { bar } = ref.current;
  useEffect(() => {
    const ctl = new AbortController(), { signal } = ctl;
    ref.current.ctl = ctl;
    const stage = async n => {
      const task = make(n);
      if (!task) { setRes(null); bar.set({ busy: false }); return false; }
      bar.set({ busy: true, p: 0, n });
      const ctl2 = { signal, onProgress: p => bar.set({ busy: true, p, n }) }, out = await (typeof task === 'function' ? task(ctl2) : runTask(task, ctl2));
      if (signal.aborted) return false;
      setRes(out && { ...out, size: n });
      if (!out) bar.set({ busy: false });
      return !!out;
    };
    (async () => {
      try {
        if (full > quick) {
          if (!await stage(quick)) return;
          await new Promise(ok => setTimeout(ok, wait));
          if (signal.aborted) return;
        }
        if (await stage(full)) bar.set({ busy: false });
      } catch (e) {
        console.error(e);
        bar.set({ busy: false, error: true });
      }
    })();
    return () => ctl.abort();
  }, [...deps, quick, full, round]);
  return { res, bar, stop: () => { ref.current.ctl?.abort(); bar.set({ busy: false, stopped: true }); }, again: () => setRound(x => x + 1) };
}

export function SimBar({ sim, busy = n => `正在算 ${fmt.int(n)} 条路径`, done = n => `共 ${fmt.int(n)} 条路径` }) {
  const [v, set] = useState(sim.bar.v);
  useEffect(() => { set(sim.bar.v); return sim.bar.on(set); }, [sim.bar]);
  const n = sim.res?.size;
  return html`<div class="rk-run">
    ${v.busy ? html`<${Progress} value=${v.p} max=${1} label="计算进度" /><span>${busy(v.n)}</span><${Button} size="sm" kind="ghost" onClick=${sim.stop}>停止<//>`
      : v.error ? html`<span class="rk-warn">这组参数算不出结果，换一组再试。</span>`
      : html`<span>${n ? done(n) : ''}${v.stopped ? '，已停止' : ''}</span>${v.stopped && html`<${Button} size="sm" kind="ghost" onClick=${sim.again}>重新计算<//>`}`}
  </div>`;
}

export const SeedField = ({ value, onChange }) => html`<${Field} label="随机种子" hint="同一种子结果相同"><span class="rk-seed">
  <${NumInput} label="随机种子" value=${value} min=${1} max=${999999} step=${1} dp=${0} onChange=${v => v >= 1 && onChange(Math.round(v))} />
  <${IconButton} icon="dice" label="换一组随机数" onClick=${() => onChange(1 + Math.floor(Math.random() * 999998))} /></span><//>`;
