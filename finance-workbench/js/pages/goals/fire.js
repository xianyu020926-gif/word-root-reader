import { html, useMemo } from '../../vendor/preact.js';
import { Button, Disclosure, Panel, Stats, toast, useLocal } from '../../ui/kit.js';
import { Num } from '../../ui/num.js';
import { Heatmap, LineChart } from '../../charts/basic.js';
import { fire } from '../../lib/tvm.js';
import { store } from '../../core/store.js';
import { worth } from '../../core/worth.js';
import { fmt } from '../../core/format.js';
import { averageIncome, averageSpend } from './shared.js';

export function Fire() {
  const base = store.getDoc('prefs').currency ?? 'CNY';
  const [v, set] = useLocal('goals.fire', { age: 30, income: 240000, expense: 120000, assets: 300000, rate: 0.05, inflation: 0.02, swr: 0.04 });
  const put = x => set({ ...v, ...x });
  const r = useMemo(() => fire({ ...v, maxYears: 80 }), [v]);
  const money = x => fmt.cmoney(x, base);
  const reach = Number.isFinite(r.years);
  const spends = [-0.2, -0.1, 0, 0.1, 0.2], rates = [0.02, 0.03, 0.04, 0.05, 0.06, 0.07, 0.08];
  const grid = useMemo(() => spends.map(k => rates.map(rate => fire({ ...v, rate, expense: v.expense * (1 + k), maxYears: 80 }).years)), [v]);
  const levels = [{ name: '精简', k: 0.7 }, { name: '标准', k: 1 }, { name: '宽裕', k: 1.5 }].map(l => ({ ...l, ...fire({ ...v, income: undefined, saving: v.income - v.expense, expense: v.expense * l.k, maxYears: 80 }) }));
  const useMine = () => {
    const all = store.all('entries');
    const expense = Math.round(averageSpend(all, base) * 12), income = Math.round(averageIncome(all, base) * 12), assets = Math.round(worth(base).net);
    if (!expense && !income) return toast('还没有记账数据，先记几笔再来', { tone: 'warn' });
    put({ expense: expense || v.expense, income: income || v.income, assets: Math.max(0, assets) });
    toast('已填入近一年的收支和当前净资产');
  };
  return html`
    <div class="form">
      <${Num} label="年龄" value=${v.age} max=${100} onChange=${age => put({ age })} /><${Num} label="税后年收入" value=${v.income} onChange=${income => put({ income })} /><${Num} label="年支出" min=${1} value=${v.expense} onChange=${expense => put({ expense })} /><${Num} label="现有资产" value=${v.assets} onChange=${assets => put({ assets })} />
      <${Num} label="预期年化收益" pct min=${-0.05} max=${0.3} value=${v.rate} onChange=${rate => put({ rate })} /><${Num} label="通胀" pct min=${-0.02} max=${0.3} value=${v.inflation} onChange=${inflation => put({ inflation })} /><${Num} label="安全提取率" pct min=${0.005} max=${0.2} value=${v.swr} hint="每年取出资产的多少" onChange=${swr => put({ swr })} />
    </div>
    <div class="row"><${Button} size="sm" icon="refresh" onClick=${useMine}>用我的记账和净资产填入<//></div>
    <${Stats} items=${[
      { label: '需要的资产', value: money(r.target), hint: `年支出的 ${fmt.num(1 / v.swr, 0)} 倍，按今天的购买力` }, { label: '还要多久', value: reach ? `${fmt.num(r.years, 1)} 年` : '80 年内到不了', hint: reach ? `大约 ${Math.ceil(v.age + r.years)} 岁` : '试试降低支出或提高收入' },
      { label: '储蓄率', value: fmt.pct(r.savingsRate, 0), hint: `每年存 ${money(v.income - v.expense)}` }, { label: '现有资产能支撑', value: money(v.assets * v.swr), hint: `每年，占支出 ${fmt.pct(v.assets * v.swr / v.expense, 0)}` },
    ]} />
    <${Panel} title="资产走势" sub="已扣除通胀，按今天的购买力">
      <${LineChart} height=${280} x=${r.series.map(p => p.age)} xType="num" xFmt=${a => `${fmt.num(a, 0)} 岁`} yFmt=${money} zero series=${[{ name: '资产', values: r.series.map(p => p.assets), area: true }]} refs=${[{ y: r.target, label: '自由线' }]} />
    <//>
    <div class="grid g2">
      <${Panel} title="支出和收益率的影响" sub="格子里是还需要的年数">
        <${Heatmap} rows=${spends.map(k => (k ? `支出 ${fmt.spct(k, 0)}` : '现在的支出'))} cols=${rates.map(x => fmt.pct(x, 0))} values=${grid} fmt=${x => (Number.isFinite(x) ? `${fmt.num(x, 0)} 年` : '80+')} scale="seq" showValues />
      <//>
      <${Panel} title="三种生活水平">
        <table class="tbl-plain"><thead><tr><th>水平</th><th class="num">年支出</th><th class="num">需要资产</th><th class="num">年数</th></tr></thead><tbody>${levels.map(l => html`<tr key=${l.name}><td>${l.name}</td><td class="num">${money(v.expense * l.k)}</td><td class="num">${money(l.target)}</td><td class="num">${Number.isFinite(l.years) ? fmt.num(l.years, 1) : '80+'}</td></tr>`)}</tbody></table>
        <p class="small muted">储蓄额按现在的水平不变，只改变退休后的支出。</p>
      <//>
    </div>
    <${Disclosure} title="计算口径"><p class="small muted">实际收益率 =（1 + 名义收益）÷（1 + 通胀）− 1。假设每年收益相同；真实市场有波动，越早遇到大跌影响越大，可到「蒙特卡洛」看成功率。</p><//>`;
}
