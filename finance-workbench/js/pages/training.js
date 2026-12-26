// K 线训练：随机抽一段行情，逐日决定买卖，结束后揭晓并复盘。
import { html, useEffect, useMemo, useState } from '../vendor/preact.js';
import { Button, Field, Loading, Note, NumInput, Page, Panel, Seg, Select, Switch, Tabs, toast, useLocal } from '../ui/kit.js';
import { store, useCollection } from '../core/store.js';
import { market, useHistory } from '../core/market.js';
import { go } from '../core/router.js';
import { Round } from './training/round.js';
import { Result, grade } from './training/result.js';
import { Record } from './training/record.js';
import { LENGTHS, POOLS, deal, loadRound, playable } from './training/shared.js';

const NEW = { pool: 'real', length: 80, fee: 0.001, short: false };
export default function Training({ params }) {
  const ready = useHistory(), list = useCollection('trainings');
  const [tab, setTab] = useLocal('tr-tab', 'play'), [cfg, setCfg] = useLocal('tr-cfg', NEW), [round, setRound] = useLocal('tr-round', null), [show, setShow] = useState(null);
  useEffect(() => { if (params?.tab) setTab(params.tab); }, [params]);
  const waiting = round?.symbol.startsWith('H.') && !ready;
  const data = useMemo(() => (round && !waiting ? loadRound(round) : null), [round?.id, round?.length, waiting]);
  const start = () => { const r = deal(cfg); if (!r) return toast('这个题库里没有够长的行情，换一个或缩短天数', { tone: 'warn' }); setShow(null); setTab('play'); setRound(r); };
  const again = r => { setShow(null); setTab('play'); setRound({ ...cfg, ...r, id: `${r.id.split('~')[0]}~${Date.now().toString(36)}`, actions: [], cursor: 0 }); };
  const end = () => {
    const g = grade(round);
    if (!g) return;
    const { s, rv } = g, fin = v => (Number.isFinite(v) ? +v.toFixed(5) : null);
    const rec = { id: round.id, at: Date.now(), pool: round.pool, symbol: round.symbol, name: market.get(round.symbol)?.name, t0: round.t0, length: round.length, fee: round.fee, short: round.short, capital: round.capital, seed: round.seed, actions: round.actions, ret: fin(s.ret), hold: fin(s.holdRet), percentile: fin(s.percentile), winRate: fin(s.winRate), maxDD: fin(s.maxDD), trades: s.trades.length, points: rv.points.map(p => p.key) };
    store.put('trainings', rec); setRound(null); setShow({ id: rec.id, from: 'play' });
  };
  const shown = show && list.find(r => r.id === show.id), pool = POOLS.find(p => p.id === cfg.pool) ?? POOLS[0], n = cfg.pool === 'real' && !ready ? 0 : playable(cfg.pool, cfg.length).length;
  const begin = html`<${Button} kind="primary" icon="target" disabled=${!n} onClick=${start}>开始一局<//>`;
  const body = shown ? (shown.symbol.startsWith('H.') && !ready ? html`<${Loading} />` : html`<${Result} key=${shown.id} rec=${shown} onAgain=${start} onSame=${() => again(shown)} onBack=${show.from === 'log' ? () => setShow(null) : null} />`)
    : tab === 'log' ? html`<${Record} onOpen=${r => setShow({ id: r.id, from: 'log' })} start=${begin} />`
      : waiting ? html`<${Loading} />`
        : round && data ? html`<${Round} key=${round.id} round=${round} data=${data} setRound=${setRound} onEnd=${end} onQuit=${() => setRound(null)} />`
          : html`${round && html`<${Note} tone="warn">上一局的行情已经不在了，重新开始吧。<//>`}<div class="grid g21"><${Panel} title="开始一局"><div class="stack">
              <${Field} label="题库" hint=${pool.hint}><${Select} value=${cfg.pool} onChange=${v => setCfg(c => ({ ...c, pool: v }))} options=${POOLS.map(p => ({ value: p.id, label: p.label }))} /><//>
              ${!n && (cfg.pool === 'real' && !ready ? html`<p class="muted small">正在读取真实历史…</p>` : html`<${Note}>没有够长的行情。${cfg.pool === 'own' ? html`先到<button type="button" class="link" onClick=${() => go('data', { tab: 'import' })}>数据中心</button>导入日线。` : '缩短天数试试。'}<//>`)}
              <${Field} label="这一局多少天"><${Seg} value=${String(cfg.length)} onChange=${v => setCfg(c => ({ ...c, length: +v }))} items=${LENGTHS.map(v => ({ id: String(v), label: `${v} 天` }))} /><//>
              <div class="grid g2"><${Field} label="单边手续费" hint="买和卖各收一次"><${NumInput} value=${cfg.fee} pct suffix="%" min=${0} max=${0.02} onChange=${v => Number.isFinite(v) && setCfg(c => ({ ...c, fee: v }))} /><//></div>
              <${Switch} checked=${cfg.short} onChange=${v => setCfg(c => ({ ...c, short: v }))} label="允许做空" />
              <div>${begin}</div></div><//>
            <${Panel} title="怎么练"><ol class="tr-how"><li>随机抽一段行情，不告诉你是什么、哪一年，本金 10 万。</li><li>先看开始之前的走势，再一天一天往前走。每一天只能看到当天为止的 K 线。</li><li>下单按第二天开盘价成交。止损、止盈盘中碰到就成交，跳空时按开盘价。</li><li>结束后揭晓标的，和一直持有比，再和 500 个随机进出的人比。</li></ol><p class="small muted">历史走势不会重演。这里练的是止损、仓位和耐心，成绩好不代表实盘能赚钱。</p><//></div>`;
  return html`<${Page} title="K 线训练">
    <${Tabs} value=${shown && show.from === 'log' ? 'log' : tab} onChange=${t => { setShow(null); setTab(t); }} items=${[{ id: 'play', label: round ? '进行中' : '训练' }, { id: 'log', label: '成绩', count: list.length || undefined }]} />${body}<//>`;
}
