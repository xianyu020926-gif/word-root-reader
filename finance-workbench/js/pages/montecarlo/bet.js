// 仓位与破产：胜率、盈亏比和每笔风险决定资金曲线的分布。
import { html } from '../../vendor/preact.js';
import { Disclosure, Field, Panel, Select, Slider, Stats, Table, useLocal } from '../../ui/kit.js';
import { FanChart, Histogram, LineChart } from '../../charts/basic.js';
import { fmt } from '../../core/format.js';
import { quantileSorted } from '../../lib/stats.js';
import { betGrowth, betTask, kellyShare } from '../../lib/montecarlo-page.js';
import { SeedField, SimBar, useSim } from './common.js';

const DEFAULTS = { p: 0.45, b: 1.8, f: 0.02, trades: 200, ruin: 0.5, n: 10000, seed: 42 };
/** 同一组随机数下依次模拟几种仓位 */
function* sizesTask(fs, opt) {
  const list = [];
  for (const [i, f] of fs.entries()) {
    const task = betTask({ ...opt, f });
    let s = task.next();
    while (!s.done) { yield (i + s.value) / fs.length; s = task.next(); }
    list.push({ f, ...s.value });
  }
  return { list };
}

export function Bet() {
  const [saved, save] = useLocal('mc.bet', DEFAULTS), s = { ...DEFAULTS, ...saved }, set = patch => save(x => ({ ...DEFAULTS, ...x, ...patch }));
  const kelly = kellyShare(s.p, s.b), edge = s.p * s.b - (1 - s.p), good = kelly > 0;
  const fs = [s.f, ...(good ? [kelly / 2, kelly, Math.min(0.95, kelly * 2)] : [0.01, 0.05])];
  const sim = useSim(n => sizesTask(fs, { p: s.p, b: s.b, trades: s.trades, ruin: s.ruin, seed: s.seed, n }), [s.p, s.b, s.f, s.trades, s.ruin, s.seed], { full: s.n });
  const { res } = sim, r = res?.list[0], names = good ? ['现在的设定', '半凯利', '凯利', '两倍凯利'] : ['现在的设定', '每笔 1%', '每笔 5%'];
  const mult = v => `${fmt.num(v, v < 0.1 ? 3 : v < 100 ? 2 : 0)} 倍`, top = Math.min(0.95, Math.max(0.1, s.f * 1.5, good ? kelly * 2.3 : 0.1)), grid = Array.from({ length: 80 }, (_, i) => top * i / 79);
  const field = (key, label, min, max, step, f) => html`<${Field} label=${label}><${Slider} value=${s[key]} min=${min} max=${max} step=${step} fmt=${f} onChange=${v => set({ [key]: v })} /><//>`;
  return html`<div class="grid g12">
    <${Panel} title="交易系统"><div class="rk-side">
      ${field('p', '胜率', 0.05, 0.95, 0.01, v => fmt.pct(v, 0))}${field('b', '盈亏比', 0.2, 8, 0.1, v => fmt.num(v, 1))}${field('f', '每笔亏损占资金', 0.0025, 0.5, 0.0025, v => fmt.pct(v, 2))}${field('trades', '交易笔数', 20, 1000, 10, v => fmt.int(v))}${field('ruin', '跌到多少算破产', 0.05, 0.9, 0.05, v => fmt.pct(v, 0))}
      <div class="form"><${Field} label="路径数量"><${Select} value=${s.n} onChange=${n => set({ n: +n })} options=${[2000, 10000, 20000].map(v => ({ value: v, label: fmt.int(v) }))} /><//><${SeedField} value=${s.seed} onChange=${seed => set({ seed })} /></div>
    </div><//>
    <div class="stack">
      <${SimBar} sim=${sim} />
      ${r && html`
        <p class="rk-say">${good ? html`每冒 1 元风险，平均赚 <b>${fmt.num(edge)}</b> 元。凯利仓位是 <b>${fmt.pct(kelly, 1)}</b>，超过它，资金反而长得更慢，波动更大。` : html`这套系统每冒 1 元风险平均亏 <b>${fmt.num(-edge)}</b> 元，任何仓位长期都会亏，减仓只能亏得慢一点。`}</p>
        <${Stats} items=${[
          { label: '破产概率', value: fmt.pct(r.ruin, 1), hint: `跌到 ${fmt.pct(s.ruin, 0)} 以下` }, { label: '期末资金中位数', value: mult(r.median) }, { label: '最后亏钱', value: fmt.pct(r.loss, 1) },
          { label: '平均最大回撤', value: fmt.pct(r.maxDD, 0) }, { label: '最长连亏', value: `${fmt.num(r.streak, 0)} 笔`, hint: '平均值' },
        ]} />
        <${Panel} title="资金曲线的范围" sub="起始资金为 1，对数刻度"><${FanChart} height=${300} log x=${r.x} xType="num" xFmt=${v => `${fmt.num(v, 0)} 笔`} yFmt=${v => fmt.num(v, v < 1 ? 2 : 1)} bands=${r.fan.bands} mid=${r.fan.mid} midName="中位数" refs=${[{ y: s.ruin, label: '破产线' }]} /><//>
        <${Panel} title="换一种仓位会怎样" sub="同一组随机数，只改每笔风险"><${Table} rows=${res.list.map((x, i) => ({ ...x, name: names[i] }))} rowKey=${x => x.name} columns=${[
          { key: 'name', label: '仓位', render: x => html`${x.name}<small class="rk-how">每笔 ${fmt.pct(x.f, 1)}</small>` }, { key: 'median', label: '期末中位数', align: 'r', render: x => mult(x.median) }, { key: 'p5', label: '最差 5%', align: 'r', render: x => mult(x.p5) },
          { key: 'dd', label: '平均回撤', align: 'r', render: x => fmt.pct(x.maxDD, 0) }, { key: 'ruin', label: '破产', align: 'r', render: x => fmt.pct(x.ruin, 1) },
        ]} /><//>
        <div class="grid g2">
          <${Panel} title="每笔风险和长期增速"><${LineChart} height=${240} x=${grid} xType="num" xFmt=${v => fmt.pct(v, 0)} yFmt=${v => fmt.spct(v, 1)} zero legend=${false} series=${[{ name: '每笔平均增速', values: grid.map(f => Math.expm1(betGrowth(f, s.p, s.b))) }]} refs=${[...(good ? [{ x: kelly, label: '凯利' }] : []), { x: s.f, label: '现在' }]} /><//>
          <${Panel} title="期末资金分布" sub="略去最高的 2%"><${Histogram} height=${240} bins=${36} values=${r.final.filter(v => v <= quantileSorted(r.final, 0.98))} fmt=${v => fmt.num(v, 1)} split=${1} splitNames=${['亏损', '盈利']} /><//>
        </div>
        <${Disclosure} title="口径"><p class="small muted">每笔押上当前资金的固定比例，输了亏掉这部分，赢了赚它的“盈亏比”倍；各笔互相独立。跌破破产线后不再交易。真实的胜率和盈亏比都有误差，所以常用半凯利或更低。</p><//>`}
    </div>
  </div>`;
}
