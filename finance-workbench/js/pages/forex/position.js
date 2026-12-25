import { html } from '../../vendor/preact.js';
import { Disclosure, Field, NumInput, Panel, Select, Stats, Table, useLocal } from '../../ui/kit.js';
import { pip } from '../../lib/tvm.js';
import { fx } from '../../core/fx.js';
import { useDoc } from '../../core/store.js';
import { fmt } from '../../core/format.js';

const PAIRS = ['EURUSD', 'USDJPY', 'GBPUSD', 'AUDUSD', 'USDCNY', 'USDHKD', 'EURCNY', 'CNYJPY'];
export function Position() {
  useDoc('prefs');
  const [q, set] = useLocal('forex.pos', { pair: 'USDJPY', account: 'CNY', equity: 100000, risk: 0.01, stop: 40, target: 80, leverage: 20, rBase: 0.036, rQuote: 0.0075, side: 'long' });
  const put = x => set({ ...q, ...x });
  const base = q.pair.slice(0, 3), quote = q.pair.slice(3);
  const price = fx.rate(base, quote);
  const pipSize = quote === 'JPY' ? 0.01 : 0.0001;
  const one = pip({ lots: 1, pipSize, toAccount: fx.rate(quote, q.account), pips: 1, price });
  const riskMoney = q.equity * q.risk;
  const lots = Math.floor(riskMoney / (one.value * q.stop) * 100) / 100;
  const notional = lots * 100000 * fx.rate(base, q.account);
  const swap = notional * (q.rBase - q.rQuote) * (q.side === 'long' ? 1 : -1) / 365;
  const m = x => fmt.money(x, q.account);
  const num = (label, key, extra = {}) => html`<${Field} label=${label} hint=${extra.hint}><${NumInput} ...${extra} value=${q[key]} min=${extra.min ?? 0} onChange=${v => v >= (extra.min ?? 0) && put({ [key]: v })} /><//>`;
  return html`
    <div class="form">
      <${Field} label="货币对"><${Select} value=${q.pair} onChange=${pair => put({ pair })} options=${PAIRS.map(p => ({ value: p, label: `${p.slice(0, 3)}/${p.slice(3)}` }))} /><//>
      <${Field} label="方向"><${Select} value=${q.side} onChange=${side => put({ side })} options=${[{ value: 'long', label: '做多' }, { value: 'short', label: '做空' }]} /><//>
      <${Field} label="账户币种"><${Select} value=${q.account} onChange=${account => put({ account })} options=${fx.list.map(c => ({ value: c.code, label: c.code }))} /><//>
      ${num('账户资金', 'equity')} ${num('单笔最多亏', 'risk', { pct: true, max: 1, step: 0.001 })} ${num('止损', 'stop', { suffix: '点', min: 0.1 })} ${num('止盈', 'target', { suffix: '点' })} ${num('杠杆', 'leverage', { suffix: '倍', min: 1 })}
      ${num(`${base} 利率`, 'rBase', { pct: true })} ${num(`${quote} 利率`, 'rQuote', { pct: true })}
    </div>
    <${Stats} items=${[
      { label: '建议手数', value: `${fmt.num(lots)} 手`, hint: `${fmt.int(lots * 100000)} ${base}` }, { label: '止损时亏损', value: m(lots * one.value * q.stop), hint: `占资金 ${fmt.pct(lots * one.value * q.stop / q.equity, 2)}` },
      { label: '止盈时盈利', value: m(lots * one.value * q.target), hint: `盈亏比 ${fmt.num(q.target / q.stop, 1)}` }, { label: '占用保证金', value: m(notional / q.leverage), hint: `名义金额 ${fmt.cmoney(notional, q.account)}` },
    ]} />
    <div class="grid g2">
      <${Panel} title="每点价值" sub=${`参考价 ${fmt.num(price, quote === 'JPY' ? 3 : 5)}，1 点 = ${pipSize}`}>
        <${Table} rows=${[['标准手', 1], ['迷你手', 0.1], ['微型手', 0.01]]} rowKey=${r => r[0]} columns=${[{ key: 'a', label: '手数', render: r => `${r[0]}（${fmt.int(r[1] * 100000)}）` }, { key: 'b', label: quote, align: 'r', render: r => fmt.num(one.quote * r[1], 3) }, { key: 'c', label: q.account, align: 'r', render: r => fmt.num(one.value * r[1], 3) }]} />
      <//>
      <${Panel} title="隔夜利息" sub="按两边利率差估算，经纪商会另加点差">
        <${Table} rows=${[['每天', 1], ['每月', 30], ['每年', 365]]} rowKey=${r => r[0]} columns=${[{ key: 'a', label: '持有', render: r => r[0] }, { key: 'b', label: '利息', align: 'r', render: r => html`<span class=${swap > 0 ? 'up' : swap < 0 ? 'down' : ''}>${fmt.smoney(swap * r[1], q.account)}</span>` }, { key: 'c', label: '占保证金', align: 'r', render: r => fmt.spct(swap * r[1] * q.leverage / notional, 2) }]} />
      <//>
    </div>
    <${Disclosure} title="计算口径"><p class="small muted">手数 = 资金 × 单笔风险 ÷（止损点数 × 每点价值），向下取到 0.01 手。汇率用「偏好设置」里的参考汇率，不是实时报价。</p><//>`;
}
