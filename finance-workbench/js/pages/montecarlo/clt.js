// 收敛演示：样本越多误差越小；很多个随机数的平均趋向正态。
import { html, useMemo } from '../../vendor/preact.js';
import { Panel, Seg, useLocal } from '../../ui/kit.js';
import { FanChart, Histogram } from '../../charts/basic.js';
import { fmt } from '../../core/format.js';
import { kurt, skew } from '../../lib/stats.js';
import { converge, meansOf } from '../../lib/montecarlo-page.js';
import { SeedField } from './common.js';

export function Converge() {
  const [s, save] = useLocal('mc.clt', { seed: 42, kind: 'exp', k: 5 }), set = patch => save({ ...s, ...patch });
  const c = useMemo(() => converge({ mu: 0.05, sigma: 0.2, seed: s.seed }), [s.seed]), v = useMemo(() => meansOf({ kind: s.kind, k: s.k, seed: s.seed }), [s.kind, s.k, s.seed]);
  const last = c.sizes.length - 1;
  return html`<div class="grid g2">
    <${Panel} title="要模拟多少次才够" sub="估计一年后赚钱的概率，年收益 5%、波动 20%">
      <${FanChart} height=${300} x=${c.sizes.map(n => fmt.int(n))} xType="cat" yFmt=${x => fmt.pct(x, 0)} bands=${[{ name: '95% 误差范围', lo: c.lo, hi: c.hi }]} mid=${c.sizes.map(() => c.exact)} midName="精确值" series=${c.est.map((values, i) => ({ name: `第 ${i + 1} 组`, values, color: ['var(--c2)', 'var(--c4)', 'var(--c5)'][i], width: 1.5 }))} />
      <p class="rk-say">精确值是 <b>${fmt.pct(c.exact, 1)}</b>。100 次的误差约 ±${fmt.num((c.hi[3] - c.exact) * 100, 0)} 个百分点，${fmt.int(c.sizes[last])} 次只有 ±${fmt.num((c.hi[last] - c.exact) * 100, 1)}。误差要减半，次数得变成四倍。</p>
      <div class="rk-two"><${SeedField} value=${s.seed} onChange=${seed => set({ seed })} /></div>
    <//>
    <${Panel} title="平均值为什么像钟形" sub="每次抽 k 个随机数求平均，重复 4,000 次">
      <div class="row"><${Seg} label="分布" value=${s.kind} onChange=${kind => set({ kind })} items=${[{ id: 'coin', label: '抛硬币' }, { id: 'uniform', label: '均匀' }, { id: 'exp', label: '指数' }]} /><${Seg} label="每次抽几个" value=${s.k} onChange=${k => set({ k })} items=${[1, 2, 5, 30, 200].map(id => ({ id, label: `${id} 个` }))} /></div>
      <${Histogram} height=${280} bins=${40} values=${v} fmt=${x => fmt.num(x, 1)} />
      <p class="rk-say">偏度 ${fmt.num(skew(v))}，超额峰度 ${fmt.num(kurt(v))}，正态分布两项都是 0。${s.k >= 30 ? '已经很接近。' : '再多抽几个看看。'}</p>
    <//>
  </div>`;
}
