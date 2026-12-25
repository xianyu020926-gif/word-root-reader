import { html, useMemo } from '../../vendor/preact.js';
import { Field, Note, NumInput, Panel, Seg, Stats, Table, SymbolPicker, useLocal } from '../../ui/kit.js';
import { liquidation } from '../../lib/tvm.js';
import { market } from '../../core/market.js';
import { fmt } from '../../core/format.js';
import { rng } from '../../lib/stats.js';

export function Leverage() {
  const [q, set] = useLocal('forex.lev', null);
  const s = { symbol: 'BTC', side: 'long', margin: 1000, leverage: 10, mmr: 0.005, extra: 0, fee: 0.0005, funding: 0.0001, days: 7, ...q };
  const entry = q?.entry ?? market.quote(s.symbol).price;
  const put = x => set({ ...s, entry, ...x });
  const inst = market.get(s.symbol);
  const notional = s.margin * s.leverage;
  const qty = notional / entry;
  const liq = liquidation({ side: s.side, entry, leverage: s.leverage, mmr: s.mmr, extra: s.extra / qty });
  const sign = s.side === 'long' ? 1 : -1;
  const fees = notional * s.fee * 2;
  const fund = notional * s.funding * 3 * s.days * sign;
  const total = s.margin + s.extra;
  const pnl = mv => Math.max(-total, sign * mv * notional - fees - fund);
  const dead = mv => (sign > 0 ? entry * (1 + mv) <= liq.price : entry * (1 + mv) >= liq.price);
  const moves = [-0.3, -0.2, -0.1, -0.05, -0.02, 0.02, 0.05, 0.1, 0.2, 0.3];
  const levs = [2, 3, 5, 10, 20, 50, 100];
  // 用该标的近两年的真实日波动（模拟行情）抽样，看持有这么久碰到强平价的比例
  const hit = useMemo(() => {
    const bars = market.bars(s.symbol, '1d', { count: 730 });
    if (bars.length < 60) return null;
    const r = rng(7), N = 2000, days = Math.max(1, Math.round(s.days));
    const step = bars.slice(1).map((b, i) => [b.l / bars[i].c, b.h / bars[i].c, b.c / bars[i].c]);
    return levs.concat(s.leverage).map(L => {
      const k = liquidation({ side: s.side, entry: 1, leverage: L, mmr: s.mmr }).price;
      let n = 0;
      for (let i = 0; i < N; i++) {
        let p = 1;
        for (let d = 0; d < days; d++) {
          const [lo, hi, c] = step[Math.floor(r() * step.length)];
          if (sign > 0 ? p * lo <= k : p * hi >= k) { n++; break; }
          p *= c;
        }
      }
      return n / N;
    });
  }, [s.symbol, s.side, s.days, s.mmr, s.leverage]);
  const price = x => fmt.price(inst ?? s.symbol, x);
  const num = (label, key, extra = {}) => html`<${Field} label=${label} hint=${extra.hint}><${NumInput} ...${extra} value=${key === 'entry' ? entry : s[key]} min=${extra.min ?? 0} onChange=${v => v >= (extra.min ?? 0) && put({ [key]: v })} /><//>`;
  return html`
    <div class="form">
      <${Field} label="标的"><${SymbolPicker} value=${s.symbol} types=${['crypto', 'commodity', 'fx', 'index', 'stock', 'etf', 'custom']} onChange=${symbol => put({ symbol, entry: market.quote(symbol).price })} /><//>
      <${Field} label="方向"><${Seg} value=${s.side} onChange=${side => put({ side })} items=${[{ id: 'long', label: '做多' }, { id: 'short', label: '做空' }]} /><//>
      ${num('开仓价', 'entry', { min: 1e-6, dp: 6 })} ${num('保证金', 'margin', { min: 0.01, suffix: inst?.currency })} ${num('杠杆', 'leverage', { min: 1, max: 200, suffix: '倍' })} ${num('追加保证金', 'extra')}
      ${num('维持保证金率', 'mmr', { pct: true, max: 0.5, step: 0.001 })} ${num('单边手续费', 'fee', { pct: true, max: 0.05, dp: 3 })} ${num('每 8 小时资金费率', 'funding', { pct: true, min: -0.02, max: 0.02, dp: 4, hint: '正数时多头付给空头' })} ${num('持有天数', 'days', { max: 365 })}
    </div>
    <${Stats} items=${[
      { label: '强平价', value: price(liq.price), hint: `离开仓价 ${fmt.spct(liq.movePct, 2)}` }, { label: '名义仓位', value: fmt.money(notional, inst?.currency), hint: `${fmt.num(qty, 4)} 份` },
      { label: '手续费与资金费', value: fmt.money(fees + Math.max(0, fund), inst?.currency), hint: `占保证金 ${fmt.pct((fees + Math.max(0, fund)) / total, 1)}` }, { label: '持有期内被强平的比例', value: hit ? fmt.pct(hit[hit.length - 1], 0) : '—', hint: '按近两年模拟日波动抽样' },
    ]} />
    ${s.leverage >= 20 && html`<${Note} tone="warn">${s.leverage} 倍杠杆下，价格反向走 ${fmt.pct(Math.abs(liq.movePct), 1)} 就会损失全部保证金。<//>`}
    <div class="grid g2">
      <${Panel} title="价格变动后的损益" sub="已扣手续费和资金费">
        <${Table} rows=${moves} rowKey=${x => x} columns=${[{ key: 'm', label: '价格变动', render: x => `${fmt.spct(x, 0)}（${price(entry * (1 + x))}）` }, { key: 'p', label: '损益', align: 'r', render: x => (dead(x) ? html`<strong class="down">已强平</strong>` : html`<span class=${pnl(x) >= 0 ? 'up' : 'down'}>${fmt.smoney(pnl(x), inst?.currency, 0)}</span>`) }, { key: 'r', label: '占保证金', align: 'r', render: x => (dead(x) ? '−100%' : fmt.spct(pnl(x) / total, 0)) }]} />
      <//>
      <${Panel} title="不同杠杆的强平距离">
        <${Table} rows=${levs.map((L, i) => ({ L, i, ...liquidation({ side: s.side, entry, leverage: L, mmr: s.mmr }) }))} rowKey=${r => r.L} columns=${[{ key: 'L', label: '杠杆', render: r => `${r.L} 倍` }, { key: 'price', label: '强平价', align: 'r', render: r => price(r.price) }, { key: 'movePct', label: '距离', align: 'r', render: r => fmt.spct(r.movePct, 1) }, { key: 'hit', label: `${s.days} 天内被强平`, align: 'r', render: r => (hit ? fmt.pct(hit[r.i], 0) : '—') }]} />
      <//>
    </div>
    <p class="small muted">逐仓模式，维持保证金按标记价计算；各平台的阶梯保证金和强平手续费不同，以平台显示为准。</p>`;
}
