// 调仓：从现在的持仓（或从空仓）走到选中的权重，算出逐笔清单、费用和现金。
import { html, useMemo } from '../../vendor/preact.js';
import { Button, Disclosure, Field, NumInput, Panel, Stats, Switch, Table, confirmBox, toast, today } from '../../ui/kit.js';
import { market } from '../../core/market.js';
import { estimateFees } from '../../core/fees.js';
import { fx } from '../../core/fx.js';
import { platform } from '../../core/platform.js';
import * as Paper from '../../core/paper.js';
import { go } from '../../core/router.js';
import { fmt } from '../../core/format.js';
import { stringify } from '../../lib/csv.js';
import { rebalance } from '../../lib/optimize.js';
import { bandTargets } from '../../lib/optimizer-page.js';

const add = (list, f) => list.reduce((a, x) => a + f(x), 0);

function makePlan(b, o, symbols, w) {
  const real = b.kind === 'portfolio', held = real ? b.positions : [], cash = real ? b.cash : b.total, invest = cash + add(held, p => p.marketValue);
  const now = Object.fromEntries(held.map(p => [p.symbol, p.marketValue / invest]));
  let aim = bandTargets(now, Object.fromEntries(symbols.map((s, i) => [s, Math.max(0, w[i]) * (1 - o.cash)])), o.band);
  if (o.noSell) aim = Object.fromEntries(Object.entries(aim).map(([s, x]) => [s, Math.max(x, now[s] ?? 0)]));
  const info = Object.fromEntries(Object.keys(aim).map(s => { const inst = market.get(s); return [s, { inst, local: held.find(p => p.symbol === s)?.price ?? market.quote(s).price, rate: fx.rate(inst.currency, b.base) }]; }));
  const targets = Object.entries(aim).map(([symbol, weight]) => ({ symbol, weight, price: info[symbol].local * info[symbol].rate, lot: info[symbol].inst.type === 'crypto' ? 0.0001 : info[symbol].inst.lot ?? 1 }));
  let trades = [], left = cash;
  // 先按不收费算，再把真实费用从可用现金里留出来
  for (let k = 0, keep = 0; k < 5; k++) {
    trades = rebalance({ positions: held, targets, cash: cash - keep, total: invest, minTrade: o.minTrade }).map(t => {
      const { inst, local, rate } = info[t.symbol], f = estimateFees(inst, t.side, t.qty, local);
      return { ...t, name: inst.name, currency: inst.currency, local, rate, fee: (f.fee + f.tax) * rate };
    });
    left = cash + add(trades, t => (t.side === 'sell' ? t.amount : -t.amount) - t.fee);
    if (left >= -0.005 || !trades.some(t => t.side === 'buy')) break;
    keep += -left + 1;
  }
  const have = c => (b.cashByCcy?.get ? b.cashByCcy.get(c) : b.cashByCcy?.[c]) ?? 0;
  const short = !real ? [] : [...new Set(trades.map(t => t.currency))].filter(c => c !== b.base).map(c => {
    const own = trades.filter(t => t.currency === c);
    return { c, need: add(own, t => (t.side === 'buy' ? t.amount : -t.amount) + t.fee) / fx.rate(c, b.base) - have(c) };
  }).filter(x => x.need > 1);
  return { real, trades, left, invest, short, buy: add(trades.filter(t => t.side === 'buy'), t => t.amount), sell: add(trades.filter(t => t.side === 'sell'), t => t.amount), fee: add(trades, t => t.fee), off: Math.max(0, ...trades.map(t => Math.abs(t.to - t.target))) };
}

export function Trade({ b, o, set, m, goTab }) {
  const { ctx, chosen } = m, num = key => v => Number.isFinite(v) && set({ [key]: v });
  const p = useMemo(() => (chosen.ok ? makePlan(b, o, ctx.symbols, chosen.w) : null), [b, chosen, o.cash, o.band, o.minTrade, o.noSell]);
  if (!p) return html`<${Panel} title="调仓单"><p class="rk-warn">${chosen.reason}</p><//>`;
  const money = v => fmt.money(v, b.base, 0), { trades } = p, short = chosen.w.some(x => x < -1e-6), paper = Paper.paper?.place ? Paper.paper : null;
  const save = () => platform.saveFile(`调仓单-${today()}.csv`, stringify(trades, [
    { key: 'side', label: '方向', value: t => (t.side === 'buy' ? '买入' : '卖出') }, { key: 'symbol', label: '代码' }, { key: 'name', label: '名称' }, { key: 'qty', label: '数量' }, { key: 'local', label: '参考价' }, { key: 'currency', label: '币种' },
    { key: 'amount', label: `金额(${b.base})`, value: t => t.amount.toFixed(2) }, { key: 'fee', label: `费用(${b.base})`, value: t => t.fee.toFixed(2) }, { key: 'from', label: '调整前权重', value: t => t.from.toFixed(4) }, { key: 'to', label: '调整后权重', value: t => t.to.toFixed(4) },
  ], { bom: true }));
  const send = async () => {
    if (!await confirmBox({ title: `送出 ${trades.length} 笔模拟委托？`, text: '按市价先卖后买，只影响模拟交易账户，不改动投资组合里的记录。', ok: '送出' })) return;
    let done = 0;
    for (const t of trades) { try { const r = await paper.place({ symbol: t.symbol, side: t.side, type: 'market', qty: t.qty }); if (r?.error || r?.ok === false) toast(`${t.name}：${r.error ?? r.reason ?? '没有成交'}`, { tone: 'warn' }); else done++; } catch (e) { toast(`${t.name}：${e.message}`, { tone: 'warn' }); } }
    if (done) toast(`已送出 ${done} 笔模拟委托`, { action: '去看看', onAction: () => go('paper') });
  };
  return html`<${Panel} title=${`按「${chosen.name}」${p.real ? '调仓' : '建仓'}`} sub=${p.real ? `从${b.name}现在的持仓出发` : `从 ${money(b.total)} 现金开始买入`} actions=${html`<${Button} size="sm" onClick=${() => goTab('frontier')}>换一组权重<//>`}>
      <div class="form">
        <${Field} label="保留现金"><${NumInput} pct value=${o.cash} min=${0} max=${0.95} step=${0.01} dp=${1} onChange=${num('cash')} /><//>
        ${p.real && html`<${Field} label="漂移带" hint="偏离不超过它就不动"><${NumInput} pct value=${o.band} min=${0} max=${0.5} step=${0.005} dp=${1} onChange=${num('band')} /><//>`}
        <${Field} label="单笔最少金额"><${NumInput} value=${o.minTrade} min=${0} step=${500} dp=${0} onChange=${num('minTrade')} /><//>
      </div>
      ${p.real && html`<${Switch} label="只买不卖，用现金慢慢靠近目标" checked=${o.noSell} onChange=${noSell => set({ noSell })} />`}
      ${short && html`<p class="rk-warn small">负权重需要融券，这里不生成卖空单，按 0 处理。</p>`}
      ${!trades.length ? html`<p class="rk-say">不需要交易，现在的持仓已经在允许范围内。</p>` : html`
        <${Stats} items=${[
          { label: '卖出', value: money(p.sell), hint: `${trades.filter(t => t.side === 'sell').length} 笔` }, { label: '买入', value: money(p.buy), hint: `${trades.filter(t => t.side === 'buy').length} 笔` },
          { label: '费用', value: money(p.fee), hint: `占成交额 ${fmt.pct(p.fee / (p.buy + p.sell), 2)}` }, { label: '成交后现金', value: money(p.left), hint: `${fmt.pct(p.left / p.invest, 1)}，目标 ${fmt.pct(o.cash, 1)}` }, { label: '离目标最远', value: fmt.pct(p.off, 1), hint: '取整和最少金额所致' },
        ]} />
        ${p.short.map(x => html`<p key=${x.c} class="rk-warn small">${fx.list.find(c => c.code === x.c)?.name ?? x.c}现金不够，还要换入约 ${fmt.money(x.need, x.c, 0)}。</p>`)}
        <${Table} rows=${trades} rowKey=${t => t.symbol} columns=${[
          { key: 'side', label: '方向', render: t => html`<strong class=${t.side === 'buy' ? 'rk-buy' : 'rk-sell'}>${t.side === 'buy' ? '买入' : '卖出'}</strong>` }, { key: 'name', label: '资产', class: 'rk-name' }, { key: 'qty', label: '数量', align: 'r', render: t => fmt.trim(t.qty) },
          { key: 'local', label: '参考价', align: 'r', render: t => fmt.num(t.local, market.get(t.symbol)?.dp ?? 2) }, { key: 'amount', label: '金额', align: 'r', sort: true, render: t => money(t.amount) }, { key: 'fee', label: '费用', align: 'r', render: t => fmt.money(t.fee, b.base, 0) },
          { key: 'to', label: '权重', align: 'r', render: t => html`<span class="nowrap">${fmt.pct(t.from, 1)} → ${fmt.pct(t.to, 1)}</span>` },
        ]} />
        <div class="row"><${Button} icon="download" onClick=${save}>导出 CSV<//>${paper && html`<${Button} kind="primary" icon="swap" onClick=${send}>送到模拟交易<//>`}</div>`}
      <${Disclosure} title="口径"><p class="small muted">参考价是最新价，费用按「投资组合」里相同的规则估算。数量按每手取整，先卖后买，现金不会变成负数。这里只算清单，不会改动你的持仓记录。${b.lost.length ? `${b.lost.map(x => x.name ?? x.symbol).join('、')}行情不足，没有参与，保持不动。` : ''}</p><//>
    <//>`;
}
