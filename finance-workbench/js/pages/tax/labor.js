import { html } from '../../vendor/preact.js';
import { Field, Note, Panel, Seg, Stats, Table, useLocal } from '../../ui/kit.js';
import { Num } from '../../ui/num.js';
import { laborTax } from '../../lib/tax.js';
import { fmt } from '../../core/format.js';
import { yuan } from './shared.js';

/** 已知想到手的金额，反推税前应开多少 */
function grossUp(net, kind) {
  let lo = net, hi = net * 2 + 1000;
  for (let i = 0; i < 80; i++) { const m = (lo + hi) / 2; if (laborTax(m, kind).net < net) lo = m; else hi = m; }
  return Math.ceil(hi * 100) / 100;
}
export function Labor() {
  const [v, set] = useLocal('tax.labor', { kind: 'labor', dir: 'gross', amount: 10000 });
  const gross = v.dir === 'gross' ? v.amount : grossUp(v.amount, v.kind);
  const r = laborTax(gross, v.kind);
  return html`
    <div class="form">
      <${Field} label="收入类型"><${Seg} value=${v.kind} onChange=${kind => set({ ...v, kind })} items=${[{ id: 'labor', label: '劳务' }, { id: 'author', label: '稿酬' }, { id: 'royalty', label: '特许权' }]} /><//>
      <${Field} label="已知"><${Seg} value=${v.dir} onChange=${dir => set({ ...v, dir })} items=${[{ id: 'gross', label: '税前金额' }, { id: 'net', label: '想到手' }]} /><//>
      <${Num} label=${v.dir === 'gross' ? '每次税前' : '每次到手'} suffix="元" value=${v.amount} onChange=${amount => set({ ...v, amount })} />
    </div>
    <${Stats} items=${[{ label: '税前', value: yuan(gross, 2) }, { label: '预扣个税', value: yuan(r.tax, 2), hint: `预扣率 ${fmt.pct(r.rate, 0)}` }, { label: '到手', value: yuan(r.net, 2) }, { label: '计入年度综合所得', value: yuan(r.credited, 2), hint: '汇算时按这个金额并入工资' }]} />
    <${Note}>这里是支付方预扣的金额，不是最终税额。次年汇算时会和工资合并重算，收入不高的人通常可以退回一部分。<//>
    <${Panel} title="常见金额对照"><${Table} rows=${[800, 1000, 3000, 5000, 10000, 20000, 25000, 50000, 62500, 100000]} rowKey=${x => x} columns=${[{ key: 'g', label: '税前', render: x => yuan(x) }, ...[['labor', '劳务到手'], ['author', '稿酬到手'], ['royalty', '特许权到手']].map(([k, label]) => ({ key: k, label, align: 'r', render: x => yuan(laborTax(x, k).net) })), { key: 't', label: '劳务预扣', align: 'r', hideSm: true, render: x => yuan(laborTax(x, 'labor').tax) }]} /><//>
    <p class="small muted">每次收入不超过 4,000 元减除 800 元，超过的减除 20%；稿酬再按 70% 计算。未计增值税和附加。</p>`;
}
