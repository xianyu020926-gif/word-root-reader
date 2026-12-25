// 导出图片与数据，以及给 AI 的数值摘要。
import { barLabel, market } from '../../core/market.js';
import { platform } from '../../core/platform.js';
import { stringify } from '../../lib/csv.js';
import { indicator, patterns } from '../../lib/indicators.js';
import { periodReturns, riskStats, studiesFor, studyTitle } from '../../lib/chart.js';
import { intervalLabel, levelsOf } from './pane.js';

const FROM = { sim: '模拟行情', history: '真实历史行情' };

export async function savePng(api, symbol, interval) {
  const inst = market.get(symbol);
  await platform.saveFile(`${symbol}-${interval}.png`, await api.toPNG({ title: `${inst.name} ${symbol} · ${intervalLabel(interval)}`, note: FROM[inst.source] ?? '自己录入的价格' }), 'image/png');
}

export async function saveCsv(api, bars, symbol, interval) {
  const { from, to } = api.visible();
  const cols = [{ label: '时间', value: b => barLabel(b.t, interval) }, ...[['开盘', 'o'], ['最高', 'h'], ['最低', 'l'], ['收盘', 'c'], ['成交量', 'v']].map(([label, key]) => ({ label, key }))];
  await platform.saveFile(`${symbol}-${interval}.csv`, stringify(bars.filter(b => b.t >= from && b.t <= to), cols), 'text/csv');
}

export const AI_PROMPT = `请根据下面的数值解读这个标的的走势，用简体中文，三段以内：
1. 现在是上涨、下跌还是横盘，依据是哪几个数；
2. 上下各一到两个值得留意的价位，以及为什么；
3. 出现什么情况说明上面的判断错了。
只用给出的数值，不要编造新闻和基本面，不要给买卖建议。如果数据来源是模拟行情，请在开头说明这只是练习。`;

export function chartSummary({ symbol, interval, bars, view }) {
  const inst = market.get(symbol), daily = market.bars(symbol, '1d');
  const num = (x, dp = Math.max(2, inst.dp ?? 2)) => (Number.isFinite(x) ? +x.toFixed(dp) : null);
  const pack = (rows, f = v => num(v, 4)) => Object.fromEntries(rows.map(([k, v]) => [k, f(v)]).filter(r => r[1] != null));
  const last = bars[bars.length - 1], risk = riskStats(daily), lv = levelsOf(symbol, '1d', daily);
  return {
    标的: `${inst.name}（${symbol}）`, 数据来源: FROM[inst.source] ?? '自己录入', 周期: intervalLabel(interval), 最新时间: barLabel(last.t, interval),
    'K线（时间,开,高,低,收,量）': bars.slice(-24).map(b => [barLabel(b.t, interval), num(b.o), num(b.h), num(b.l), num(b.c), Math.round(b.v)].join(',')),
    指标: Object.fromEntries(studiesFor(view, interval).filter(s => !s.hidden).map(s => [studyTitle(s), pack(indicator(s.key).calc(bars, s.params).lines.map(l => [l.name, l.values[l.values.length - 1]]))])),
    涨幅: pack(periodReturns(daily)),
    波动与位置: pack([['年化波动率（60 日）', risk.vol60], ['ATR(14)', risk.atr], ['52 周最高', risk.high], ['52 周最低', risk.low], ['52 周位置（0 最低 1 最高）', risk.pos], ['近一年最大回撤', risk.maxDD]]),
    价位: {
      枢轴点: lv.pivots && pack(lv.pivots.classic.map(l => [l.name, l.price]), num), 前高: lv.swing.above.map(l => `${num(l.price)}（触及 ${l.touches} 次）`),
      前低: lv.swing.below.map(l => `${num(l.price)}（触及 ${l.touches} 次）`), 成交密集价: lv.area && num(lv.area.poc),
    },
    最近形态: patterns(bars.slice(-60)).slice(-4).map(p => `${barLabel(p.t, interval)} ${p.name}`),
  };
}
