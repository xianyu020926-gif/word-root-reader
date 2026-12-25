// 示例：交易日志。价格取自模拟市场的日线：进场价在当天高低点之间，离场由止损、目标、到期或"该走没走"决定。
import { sim } from '../core/sim.js';
import { JOURNAL_DEFAULTS } from '../lib/journal.js';

// 标的, 约几天前开仓, 方向, 策略, 情绪, 评分, 目标结果(R), 计划；结果为 null 表示仍持有
const TRADES = [
  ['DLJY', 236, 'long', '突破回踩', '平静', 4, 2.1, '回踩不破再进，一次买够，止损先挂好。'],
  ['LCDC', 228, 'long', '趋势跟随', '自信', 4, 1.6, '顺着大方向做，回落两倍日均波动就走。'],
  ['XLBD', 219, 'long', '盘中追涨', '怕错过', 2, -1.5, ''],
  ['HQYH', 211, 'long', '突破回踩', '平静', 5, -1, '波动小，仓位可以稍大，止损不动。'],
  ['TYZN', 203, 'long', '盘中追涨', '怕错过', 1, -1.8, ''],
  ['TYZN', 194, 'long', '超跌反弹', '急于回本', 1, -1.3, '想把上一笔亏的拿回来。'],
  ['SXDL', 186, 'long', '超跌反弹', '平静', 4, 0.7, '只做一小段修复，不恋战。'],
  ['HELIC', 178, 'long', '趋势跟随', '自信', 5, 2.5, '龙头走强，沿趋势持有到目标。'],
  ['WTIC', 169, 'short', '趋势跟随', '犹豫', 3, -0.4, '反弹无力再空，横盘就撤。'],
  ['CYQC', 161, 'long', '突破回踩', '平静', 4, 1.9, '等第一次回踩，量缩了再买。'],
  ['ZSKY', 153, 'long', '突破回踩', '自信', 4, -1, '突破位下方放止损，破了就认错。'],
  ['ZMJQ', 146, 'long', '盘中追涨', '怕错过', 2, 0.9, ''],
  ['NPEAK', 138, 'long', '趋势跟随', '平静', 4, 1.4, '季度业绩前后不加仓，只拿底仓。'],
  ['GSWD', 130, 'long', '盘中追涨', '怕错过', 2, -1.4, ''],
  ['GSWD', 121, 'long', '超跌反弹', '急于回本', 1, -1.6, '再试一次，跌多了总会弹。'],
  ['BTC', 113, 'long', '趋势跟随', '自信', 3, -1, '小仓位试单，波动大，止损放宽。'],
  ['QMYY', 105, 'long', '突破回踩', '平静', 5, 2.3, '回踩站稳后买入，到目标一次卖完。'],
  ['DRIFM', 97, 'short', '事件驱动', '平静', 4, 1.7, '交付数据公布前后做空，时间止损两周。'],
  ['RJGF', 88, 'long', '超跌反弹', '犹豫', 3, -1, '左侧交易，仓位减半。'],
  ['YCWL', 80, 'long', '突破回踩', '平静', 4, 1.2, '走势慢，给足时间，不提前走。'],
  ['LMZJ', 72, 'long', '盘中追涨', '怕错过', 1, -1.9, ''],
  ['COBLB', 64, 'long', '事件驱动', '自信', 4, 1.6, '数据公布后顺势做，不过夜加仓。'],
  ['BHXN', 56, 'long', '超跌反弹', '平静', 4, 1.1, '第二次探底不破再买。'],
  ['XLBD', 47, 'long', '突破回踩', '平静', 5, 2.1, '上次追高亏过，这次等回踩。'],
  ['TLLX', 38, 'long', '盘中追涨', '怕错过', 2, -1.2, ''],
  ['XAU', 30, 'long', '趋势跟随', '自信', 4, 1.3, '趋势没坏就拿着，回落到止损离场。'],
  ['TSUKE', 6, 'long', '突破回踩', '平静', 0, null, '回踩确认后买入，先看两周。'],
  ['HELIC', 3, 'long', '趋势跟随', '自信', 0, null, '突破后的第一次整理，止损放在整理区下方。'],
];
const RISK = { CNY: 3000, HKD: 3000, USD: 420, JPY: 60000 }; // 每笔愿意亏的上限
const DONE = { stop: '触发止损，按计划离场。', target: '到达目标价，一次卖出。', time: '到了时间还没走出来，按计划离场。' };

const day = t => new Date(t).toISOString().slice(0, 10);

/** 从第 i 根日线进场，推出止损、目标和离场。late 表示追高且没有执行止损 */
function play(bars, i, short, late, { hold, times }, round) {
  const dir = short ? -1 : 1, b = bars[i];
  let atr = 0;
  for (let k = i - 13; k <= i; k++) atr += Math.max(bars[k].h, bars[k - 1].c) - Math.min(bars[k].l, bars[k - 1].c);
  atr /= 14;
  const entry = round(late ? b.l + 0.86 * (b.h - b.l) : b.c);
  const stop = round(entry - dir * atr * (late ? 1.2 : 1.6)), per = dir * (entry - stop), target = round(entry + dir * per * times);
  if (!(per > 0)) return null;
  const out = (k, exit, why, extra) => ({ i, entry, stop, target, k, exit: round(exit), why, r: dir * (exit - entry) / per, ...extra });
  let broken = 0;
  for (let k = i + 1; k < bars.length - 1; k++) {
    const x = bars[k], worst = short ? x.h : x.l, best = short ? x.l : x.h;
    if (!broken && dir * (worst - stop) <= 0) {
      if (!late) return out(k, dir * (x.o - stop) < 0 ? x.o : stop, 'stop');
      broken = k;
    }
    if (!late && dir * (best - target) >= 0) return out(k, target, 'target');
    if (k - i >= hold) return out(k, x.c, 'time', { held: broken ? k - broken : 0, broken: !!broken });
  }
  return null;
}

export function journalDemo(now = Date.now()) {
  const lots = [4, 7, 10, 14, 19].flatMap(hold => [1.8, 2.4].map(times => ({ hold, times }))), busy = new Map();
  const journal = TRADES.map(([symbol, ago, side, setup, emotion, rating, want, plan], n) => {
    const inst = sim.instruments.find(x => x.symbol === symbol), short = side === 'short', late = setup === '盘中追涨' || emotion === '急于回本';
    const round = x => +x.toFixed(inst.dp), bars = sim.dailyBars(symbol, now, ago + 30), at = bars.length - 1 - ago;
    let pick = null;
    if (want === null) {
      const alive = i => { const p = play(bars, i, short, false, { hold: 99, times: 2.4 }, round); return p ? null : i; };
      const i = [0, 1, -1, 2, -2, 3, -3].map(d => at + d).filter(x => x < bars.length - 1).find(x => alive(x) !== null) ?? at;
      const p = play([...bars.slice(0, i + 1), ...Array(3).fill(bars[i])], i, short, false, { hold: 1, times: 2.4 }, round);
      pick = { ...p, i, k: null };
    } else {
      // 同一标的的上一笔没平掉之前，不会再开一笔
      const after = bars.findIndex(b => day(b.t) > (busy.get(symbol) ?? '')), first = Math.max(-6, after - at);
      for (let d = first; d <= first + 12; d++) {
        const b = bars[at + d], prev = bars[at + d - 1];
        for (const opt of lots) {
          const p = play(bars, at + d, short, late, opt, round);
          if (!p) continue;
          // 追涨要追在上涨的日子；亏损的追涨要先跌破过止损，才说得上"没有执行"
          const off = Math.abs(p.r - want) + Math.abs(d) * 0.01 + (setup === '盘中追涨' && b.c < prev.c * 1.004 ? 0.5 : 0) + (late && want < 0 && !p.broken ? 0.6 : 0);
          if (!pick || off < pick.off) pick = { ...p, off };
        }
      }
    }
    const { entry, stop, target, exit, i, k, why, held, broken } = pick;
    const qty = +(Math.max(1, Math.round(RISK[inst.currency] / Math.abs(entry - stop) / inst.lot)) * inst.lot).toFixed(3);
    if (k !== null) busy.set(symbol, day(bars[k].t));
    const closed = k !== null, gross = qty * (entry + (closed ? exit : 0));
    const fee = +(gross * 0.00025 + (closed && inst.type === 'stock' && inst.currency === 'CNY' ? qty * exit * 0.0005 : 0)).toFixed(inst.currency === 'JPY' ? 0 : 2);
    const note = !closed ? '' : late ? (broken && exit < entry ? `跌破止损没有走，又扛了 ${held} 天，亏损比计划大。` : exit > entry ? '结果赚了，但进场没有依据，运气成分大。' : '买完就回落，进场位置太差。') : DONE[why];
    const all = JOURNAL_DEFAULTS.checklist;
    return {
      id: `demo-j${n + 1}`, symbol, name: inst.name, side, currency: inst.currency, openDate: day(bars[i].t), closeDate: closed ? day(bars[k].t) : '', entry, exit: closed ? exit : undefined,
      qty, stop, target, fee, setup, emotion, rating: rating || undefined, tags: late ? ['冲动'] : [], plan, note,
      ...(closed ? { checks: late ? [all[1]] : rating > 3 ? all : all.slice(0, 3) } : {}),
    };
  });
  return { journal };
}
