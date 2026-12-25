import { html } from '../../vendor/preact.js';
import { Disclosure, Field, Panel, Select, Stats, Table, useLocal } from '../../ui/kit.js';
import { Num } from '../../ui/num.js';
import { carryCost, forwardFx } from '../../lib/tvm.js';
import { fx } from '../../core/fx.js';
import { useDoc } from '../../core/store.js';
import { fmt } from '../../core/format.js';

export function Futures() {
  useDoc('prefs');
  const [f, setF] = useLocal('forex.fwd', { base: 'USD', quote: 'CNY', rd: 0.016, rf: 0.036, days: 180, amount: 10000 });
  const [c, setC] = useLocal('forex.carry', { spot: 4700, futures: 4720, days: 45, r: 0.02, q: 0.022, storage: 0, mult: 300, margin: 0.12, lots: 1 });
  const spot = fx.rate(f.base, f.quote);
  const w = forwardFx({ spot, rd: f.rd, rf: f.rf, days: f.days });
  const k = carryCost(c);
  const codes = fx.list.map(x => ({ value: x.code, label: x.code }));
  const rows = [30, 90, 180, 365, 730].map(days => ({ days, ...forwardFx({ spot, rd: f.rd, rf: f.rf, days }) }));
  const notional = c.futures * c.mult * c.lots;
  return html`
    <${Panel} title="远期汇率与锁汇" sub="由两种货币的利差决定，与看涨看跌无关">
      <div class="form">
        <${Field} label="外币"><${Select} value=${f.base} onChange=${base => setF({ ...f, base })} options=${codes} /><//><${Field} label="本币"><${Select} value=${f.quote} onChange=${quote => setF({ ...f, quote })} options=${codes} /><//>
        <${Num} label="外币利率" pct min=${-0.05} value=${f.rf} onChange=${rf => setF({ ...f, rf })} /><${Num} label="本币利率" pct min=${-0.05} value=${f.rd} onChange=${rd => setF({ ...f, rd })} />
        <${Num} label="期限" suffix="天" min=${1} value=${f.days} onChange=${days => setF({ ...f, days })} /><${Num} label="外币金额" value=${f.amount} onChange=${amount => setF({ ...f, amount })} />
      </div>
      <${Stats} items=${[{ label: '即期参考', value: fmt.num(spot, 4) }, { label: `${f.days} 天远期`, value: fmt.num(w.forward, 4), hint: `掉期点 ${fmt.signed(w.points * 1e4, 0)}` }, { label: '折合年化升贴水', value: fmt.spct(w.premium, 2), hint: w.premium < 0 ? '外币远期更便宜' : '外币远期更贵' }, { label: '锁定后可得', value: fmt.money(f.amount * w.forward, f.quote), hint: `比即期 ${fmt.smoney(f.amount * w.points, f.quote)}` }]} />
      <${Table} rows=${rows} rowKey=${r => r.days} columns=${[{ key: 'days', label: '期限', render: r => `${r.days} 天` }, { key: 'forward', label: '远期汇率', align: 'r', render: r => fmt.num(r.forward, 4) }, { key: 'points', label: '掉期点', align: 'r', render: r => fmt.signed(r.points * 1e4, 0) }, { key: 'premium', label: '年化', align: 'r', render: r => fmt.spct(r.premium, 2) }]} />
    <//>
    <${Panel} title="期货基差与保证金" sub="默认是一手沪深 300 类股指期货的示例参数">
      <div class="form">
        <${Num} label="现货价" min=${0.0001} value=${c.spot} onChange=${x => setC({ ...c, spot: x })} /><${Num} label="期货价" min=${0.0001} value=${c.futures} onChange=${x => setC({ ...c, futures: x })} /><${Num} label="剩余天数" min=${1} suffix="天" value=${c.days} onChange=${days => setC({ ...c, days })} />
        <${Num} label="资金成本" pct min=${-0.05} value=${c.r} onChange=${r => setC({ ...c, r })} /><${Num} label="股息或便利收益" pct value=${c.q} onChange=${q => setC({ ...c, q })} /><${Num} label="仓储成本" pct value=${c.storage} onChange=${storage => setC({ ...c, storage })} />
        <${Num} label="合约乘数" min=${1} value=${c.mult} onChange=${mult => setC({ ...c, mult })} /><${Num} label="保证金比例" pct min=${0.001} value=${c.margin} onChange=${margin => setC({ ...c, margin })} /><${Num} label="手数" min=${1} dp=${0} value=${c.lots} onChange=${lots => setC({ ...c, lots })} />
      </div>
      <${Stats} items=${[{ label: '理论期货价', value: fmt.num(k.fair), hint: `实际${k.mispricing > 0 ? '高' : '低'} ${fmt.num(Math.abs(k.mispricing))}` }, { label: '基差（期货减现货）', value: fmt.signed(k.basis), hint: `年化 ${fmt.spct(k.annualBasis, 2)}` }, { label: '隐含资金利率', value: fmt.pct(k.impliedRepo, 2), hint: '买现货卖期货的年化收益' }, { label: '保证金', value: fmt.cmoney(notional * c.margin, 'CNY'), hint: `合约价值 ${fmt.cmoney(notional, 'CNY')}，杠杆 ${fmt.num(1 / c.margin, 1)} 倍` }]} />
      <${Table} rows=${[-0.1, -0.05, -0.02, 0.02, 0.05, 0.1]} rowKey=${x => x} columns=${[{ key: 'a', label: '期货变动', render: x => fmt.spct(x, 0) }, { key: 'b', label: '多头损益', align: 'r', render: x => html`<span class=${x > 0 ? 'up' : 'down'}>${fmt.smoney(notional * x, 'CNY', 0)}</span>` }, { key: 'c', label: '占保证金', align: 'r', render: x => fmt.spct(x / c.margin, 0) }]} />
    <//>
    <${Disclosure} title="计算口径"><p class="small muted">远期汇率按抛补利率平价、单利、360 天计；期货理论价 = 现货 × e^(（资金成本 + 仓储 − 收益）× 年数)。</p><//>`;
}
