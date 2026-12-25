import { html, useMemo } from '../../vendor/preact.js';
import { Disclosure, Note, Panel, Stats, useLocal } from '../../ui/kit.js';
import { Num } from '../../ui/num.js';
import { LineChart } from '../../charts/basic.js';
import { pmt } from '../../lib/tvm.js';
import { store } from '../../core/store.js';
import { fmt } from '../../core/format.js';

/** 全部按今天的购买力计算，利率用扣除通胀后的实际值 */
function plan(v) {
  const m = r => ((1 + r) / (1 + v.inflation)) ** (1 / 12) - 1;
  const a = m(v.before), b = m(v.after);
  const n = Math.max(0, Math.round((v.retire - v.age) * 12)), k = Math.max(0, Math.round((v.life - v.retire) * 12));
  const gap = Math.max(0, v.spend - v.pension);
  const need = Math.abs(b) < 1e-12 ? gap * k : gap * (1 - (1 + b) ** -k) / b;
  const have = v.assets * (1 + a) ** n;
  const extra = n ? Math.max(0, -pmt(a, n, -v.assets, need)) : NaN;
  const path = [];
  let x = v.assets, out = null;
  for (let i = 0; i <= n + k; i++) {
    if (i % 12 === 0) path.push({ age: v.age + i / 12, value: Math.max(0, x) });
    if (x <= 0 && i > n && out == null) out = v.age + i / 12;
    x = i < n ? x * (1 + a) + v.monthly : (x - gap) * (1 + b);
  }
  return { need, have, extra: need <= have ? 0 : extra, path, out, gap };
}
export function Pension() {
  const base = store.getDoc('prefs').currency ?? 'CNY';
  const [v, set] = useLocal('goals.pension', { age: 30, retire: 63, life: 88, spend: 7000, pension: 3500, assets: 200000, monthly: 2000, before: 0.045, after: 0.03, inflation: 0.02 });
  const put = x => set({ ...v, ...x });
  const r = useMemo(() => plan(v), [v]);
  const money = x => fmt.cmoney(x, base);
  if (v.retire <= v.age || v.life <= v.retire) return html`<${Note} tone="warn">退休年龄要大于现在的年龄，预期寿命要大于退休年龄。<button type="button" class="link" onClick=${() => put({ age: 30, retire: 63, life: 88 })}>恢复默认<//><//>`;
  return html`
    <div class="form">
      <${Num} label="现在年龄" value=${v.age} max=${90} onChange=${age => put({ age })} /><${Num} label="退休年龄" value=${v.retire} max=${95} onChange=${retire => put({ retire })} /><${Num} label="预期寿命" value=${v.life} max=${120} onChange=${life => put({ life })} />
      <${Num} label="退休后每月花" hint="按今天的物价" value=${v.spend} onChange=${spend => put({ spend })} /><${Num} label="每月养老金" hint="社保、企业年金等" value=${v.pension} onChange=${pension => put({ pension })} />
      <${Num} label="已有养老储备" value=${v.assets} onChange=${assets => put({ assets })} /><${Num} label="现在每月存" value=${v.monthly} onChange=${monthly => put({ monthly })} />
      <${Num} label="退休前年化" pct min=${-0.05} max=${0.3} value=${v.before} onChange=${before => put({ before })} /><${Num} label="退休后年化" pct min=${-0.05} max=${0.3} value=${v.after} onChange=${after => put({ after })} /><${Num} label="通胀" pct min=${-0.02} max=${0.3} value=${v.inflation} onChange=${inflation => put({ inflation })} />
    </div>
    <${Stats} items=${[
      { label: '退休时需要', value: money(r.need), hint: `补每月 ${fmt.money(r.gap, base, 0)} 的差额，共 ${v.life - v.retire} 年` }, { label: '每月应存', value: r.extra ? fmt.money(r.extra, base, 0) : '不用再存', hint: r.extra > v.monthly ? `比现在多 ${fmt.money(r.extra - v.monthly, base, 0)}` : '现在的存法够了' },
      { label: '现有储备到退休时', value: money(r.have), hint: `能覆盖 ${fmt.pct(Math.min(1, r.need ? r.have / r.need : 1), 0)}` }, { label: '按现在的存法', value: r.out ? `${Math.floor(r.out)} 岁用完` : `够用到 ${v.life} 岁`, hint: r.out ? `离预期寿命还差 ${Math.ceil(v.life - r.out)} 年` : '还有结余' },
    ]} />
    <${Panel} title="养老储备余额" sub="按今天的购买力">
      <${LineChart} height=${280} x=${r.path.map(p => p.age)} xType="num" xFmt=${a => `${fmt.num(a, 0)} 岁`} yFmt=${money} zero refs=${[{ x: v.retire, label: '退休' }]} series=${[{ name: '余额', values: r.path.map(p => p.value), area: true }]} />
    <//>
    <${Disclosure} title="计算口径"><p class="small muted">假设每月存入和支出不变（按购买力），收益率恒定。法定退休年龄正在分步调整，请按自己的出生年月填写。</p><//>`;
}
