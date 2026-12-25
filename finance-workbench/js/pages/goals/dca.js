import { html, useMemo } from '../../vendor/preact.js';
import { Field, Loading, Note, Panel, Select, Stats, SymbolPicker, useLocal } from '../../ui/kit.js';
import { Num } from '../../ui/num.js';
import { Histogram, LineChart } from '../../charts/basic.js';
import { dca } from '../../lib/tvm.js';
import { market, useHistory } from '../../core/market.js';
import { fmt } from '../../core/format.js';

const EVERY = [{ value: 'm', label: '每月' }, { value: 'w', label: '每周' }, { value: '2w', label: '每两周' }, { value: 'q', label: '每季度' }];
const day = t => new Date(t).toISOString().slice(0, 10);
/** 按日历周期取投入日的下标 */
function schedule(bars, every) {
  const key = b => { const d = new Date(b.t), w = Math.floor((b.t / 864e5 + 3) / 7); return every === 'm' ? d.getUTCFullYear() * 12 + d.getUTCMonth() : every === 'q' ? d.getUTCFullYear() * 4 + Math.floor(d.getUTCMonth() / 3) : every === 'w' ? w : Math.floor(w / 2); };
  return bars.filter((b, i) => i === 0 || key(b) !== key(bars[i - 1]));
}
export function Dca() {
  const [v, set] = useLocal('goals.dca', { symbol: 'H.SPX', amount: 1000, every: 'm', years: 10, fee: 0.0015 });
  const put = x => set({ ...v, ...x });
  const ready = useHistory();
  const r = useMemo(() => {
    const all = market.bars(v.symbol, '1d');
    if (all.length < 60) return null;
    const pts = schedule(all, v.every);
    const span = v.years * 365.25 * 864e5;
    const from = pts.findIndex(b => b.t >= pts[pts.length - 1].t - span);
    const run = list => dca({ prices: list.map(b => b.c), amount: v.amount, fee: v.fee, dates: list.map(b => day(b.t)) });
    const mine = pts.slice(Math.max(0, from));
    const one = run(mine);
    // 每个可能的起点都定投同样年数，看结果分布
    const starts = [];
    for (let i = 0; i < pts.length; i++) {
      const j = pts.findIndex((b, k) => k > i && b.t >= pts[i].t + span);
      if (j < 0) break;
      const x = run(pts.slice(i, j + 1));
      starts.push({ t: pts[i].t, annual: x.annual, ret: x.ret, lump: x.lump.ret });
    }
    return { mine, one, starts, short: from <= 0 && pts[0].t > pts[pts.length - 1].t - span };
  }, [v, ready]);
  if (!ready) return html`<${Loading} label="正在载入历史样本" />`;
  const inst = market.get(v.symbol);
  const money = x => fmt.cmoney(x, inst?.currency);
  const ann = r?.starts.map(s => s.annual).filter(Number.isFinite) ?? [];
  return html`
    <div class="form">
      <${Field} label="标的" hint=${inst?.source === 'history' ? '真实历史价格' : '模拟行情'}><${SymbolPicker} history value=${v.symbol} onChange=${symbol => put({ symbol })} /><//>
      <${Num} label="每次投入" min=${1} value=${v.amount} suffix=${inst?.currency} onChange=${amount => put({ amount })} /><${Field} label="频率"><${Select} value=${v.every} onChange=${every => put({ every })} options=${EVERY} /><//>
      <${Num} label="定投年数" min=${0.5} max=${40} suffix="年" value=${v.years} onChange=${years => put({ years })} /><${Num} label="买入费率" pct max=${0.05} dp=${3} value=${v.fee} onChange=${fee => put({ fee })} />
    </div>
    ${!r ? html`<${Note}>这个标的的历史太短，换一个试试。<//>` : html`
    ${r.short && html`<${Note}>历史只有 ${fmt.num((r.mine[r.mine.length - 1].t - r.mine[0].t) / 31557600000, 1)} 年，已按全部数据计算。<//>`}
    <${Stats} items=${[
      { label: '累计投入', value: money(r.one.invested), hint: `${r.one.times} 次` }, { label: '期末市值', value: money(r.one.value), delta: fmt.spct(r.one.ret, 1), dir: r.one.ret > 0 ? 'up' : 'down' },
      { label: '年化收益', value: fmt.pct(r.one.annual, 2), hint: '按每笔投入的实际日期' }, { label: '一次性买入会得到', value: money(r.one.lump.value), hint: fmt.spct(r.one.lump.ret, 1) },
    ]} />
    <${Panel} title="投入与市值" sub=${`${day(r.mine[0].t)} 至 ${day(r.mine[r.mine.length - 1].t)}，平均成本 ${fmt.price(inst, r.one.avgCost)}，期间均价 ${fmt.price(inst, r.one.avgPrice)}`}>
      <${LineChart} height=${280} x=${r.mine.map(b => b.t)} xType="date" yFmt=${money} zero series=${[{ name: '市值', values: r.one.series.map(p => p.value) }, { name: '累计投入', values: r.one.series.map(p => p.invested), color: 'var(--c-rest)', dash: true }]} />
    <//>
    ${ann.length > 5 && html`<${Panel} title=${`换个起点会怎样`} sub=${`从 ${ann.length} 个不同时间开始，各定投 ${v.years} 年的年化收益。亏损的占 ${fmt.pct(ann.filter(x => x < 0).length / ann.length, 0)}，定投胜过一次性买入的占 ${fmt.pct(r.starts.filter(s => s.ret > s.lump).length / r.starts.length, 0)}`}>
      <${Histogram} height=${240} values=${ann} bins=${24} fmt=${x => fmt.pct(x, 1)} split=${0} refs=${[{ x: r.one.annual, label: '最近一段' }]} />
    <//>`}
    <p class="small muted">历史结果不代表未来。指数点位不含分红，实际持有指数基金的收益会略高。</p>`}`;
}
