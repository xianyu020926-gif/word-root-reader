import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JOURNAL_DEFAULTS, breakdown, contrasts, daily, excursion, fillsToTransactions, fromClosed, monthCells, periodOf, result, reviewBody, shiftPeriod, summarize } from '../js/lib/journal.js';
import { positions } from '../js/lib/portfolio.js';
import { journalDemo } from '../js/demo/journal.js';
import { sim } from '../js/core/sim.js';

const near = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);
const T = (o, c, r, value = r * 100, x = {}) => ({ openDate: o, closeDate: c, r, value, days: 2, ...x });

test('单笔：盈亏、R、计划盈亏比，做空与未平仓', () => {
  const long = result({ side: 'long', entry: 10, exit: 12, stop: 9, target: 13, qty: 100, fee: 10, plan: '回踩再买', openDate: '2026-01-05', closeDate: '2026-01-09', currency: 'USD', checks: ['a'] }, { checklist: ['a', 'b'], convert: x => x * 7 });
  assert.deepEqual([long.pnl, long.value, long.r, long.planned, long.days, long.kept, long.plan], [190, 1330, 1.9, 3, 4, 0.5, '回踩再买']);
  const short = result({ side: 'short', entry: 20, exit: 21, stop: 21, target: 17, qty: 10, openDate: '2026-01-05', closeDate: '2026-01-05' });
  assert.deepEqual([short.pnl, short.r, short.planned, short.days], [-10, -1, 3, 0]);
  const open = result({ side: 'long', entry: 10, stop: 11, qty: 1, openDate: '2026-01-05' }, { price: 12, now: '2026-01-08' });
  assert.deepEqual([open.closed, open.pnl, Number.isNaN(open.r), open.days], [false, 2, true, 3]);
});

test('汇总：胜率、盈亏比、利润因子、连亏、累计 R', () => {
  const s = summarize([T('2026-01-02', '2026-01-09', 2), T('2026-01-01', '2026-01-03', -1), T('2026-01-03', '2026-01-05', -1), T('2026-01-04', '2026-01-12', 1), T('2026-01-05', '2026-01-10', -0.5)]);
  assert.deepEqual([s.n, s.wins, s.losses, s.maxLoss, s.maxWin], [5, 2, 3, 2, 1]);
  near(s.winRate, 0.4); near(s.payoff, 150 / (250 / 3)); near(s.profitFactor, 300 / 250); near(s.avgR, 0.1); near(s.expectancy, 10);
  assert.deepEqual(s.curve.map(p => p.r), [-1, -2, 0, -0.5, 0.5]);
  assert.ok(Number.isNaN(summarize([]).winRate));
});

test('分组与差异', () => {
  const rows = [...Array(6)].map((_, i) => T('2026-01-05', '2026-01-07', 1 + i * 0.1, 100, { emotion: '平静', setup: 'A' })).concat([...Array(5)].map((_, i) => T('2026-01-06', '2026-01-08', -1 - i * 0.1, -100, { emotion: '怕错过', setup: 'B' })));
  const b = breakdown(rows, 'emotion');
  assert.deepEqual(b.map(x => [x.key, x.n, x.few]), [['平静', 6, true], ['怕错过', 5, true]]);
  assert.deepEqual(breakdown(rows, 'weekday').map(x => x.key), ['周一', '周二']);
  const c = contrasts(rows);
  assert.equal(c.length, 1, '同一批交易换个维度不重复报告');
  near(Math.abs(c[0].r - c[0].restR), 1.25 + 1.2);
});

test('最大浮亏浮盈只看持仓期间', () => {
  const bar = (d, o, h, l, c) => ({ t: Date.parse(`${d}T00:00:00Z`), o, h, l, c });
  const bars = [bar('2026-01-05', 9, 15, 5, 10), bar('2026-01-06', 10, 12, 9.5, 11), bar('2026-01-07', 11.5, 20, 3, 4)];
  const e = excursion({ side: 'long', entry: 10, stop: 9, exit: 11.8, openDate: '2026-01-05', closeDate: '2026-01-07' }, bars);
  near(e.mae, 0.05); near(e.mfe, 0.2); near(e.maeR, 0.5); near(e.mfeR, 2);
  const s = excursion({ side: 'short', entry: 10, stop: 11, exit: 9.8, openDate: '2026-01-05', closeDate: '2026-01-07' }, bars);
  near(s.mae, 0.2); near(s.mfe, 0.05);
});

test('日历、ISO 周与复盘正文', () => {
  assert.deepEqual([...daily([T('a', '2026-01-02', 1), T('a', '2026-01-02', -3)])], [['2026-01-02', { value: -200, n: 2 }]]);
  const cells = monthCells('2026-12');
  assert.equal(cells.indexOf('2026-12-01'), 1);
  assert.deepEqual([cells.length, cells.lastIndexOf('2026-12-31'), monthCells('2027-02').length], [35, 31, 28]);
  assert.deepEqual(['2026-12-25', '2027-01-01', '2026-01-01', '2024-12-30'].map(d => periodOf('week', d).id), ['2026-W52', '2026-W53', '2026-W01', '2025-W01']);
  assert.deepEqual([periodOf('month', '2028-02-10').to, shiftPeriod(periodOf('month', '2026-12-25'), 1).id, shiftPeriod(periodOf('week', '2026-12-25'), -1).from], ['2028-02-29', '2027-01', '2026-12-14']);
  assert.match(reviewBody(periodOf('week', '2026-12-25'), summarize([T('a', 'b', 1)]), { good: '等回踩' }, x => `¥${x}`), /胜率 100%[\s\S]*等回踩[\s\S]*（未填）/);
});

test('从平仓记录导入，盈亏不变', () => {
  const fills = [{ side: 'sell', symbol: 'A', qty: 100, price: 9, fee: 2, status: 'filled', t: Date.parse('2026-02-03T04:00:00Z') }, { side: 'buy', symbol: 'A', qty: 100, price: 10, fee: 1, status: 'filled', t: Date.parse('2026-01-05T04:00:00Z') }, { side: 'buy', symbol: 'A', qty: 1, price: 1, status: 'cancelled', t: 1 }];
  const { closed } = positions(fillsToTransactions(fills, () => 'CNY'));
  const [j] = fromClosed(closed, 'paper');
  near(result(j).pnl, -103);
  assert.equal(j.sourceKey, 'paper|A|2026-01-05|2026-02-03|100');
});

test('示例日志：价格在当天高低点之间，规律每天都成立', () => {
  const start = Date.UTC(2026, 11, 25, 6);
  for (let d = 0; d < 60; d += 4) {
    const now = start + d * 864e5 + (d % 7) * 3e6, { journal } = journalDemo(now), today = new Date(now + 288e5).toISOString().slice(0, 10);
    assert.equal(journal.length, 28);
    for (const j of journal) {
      const bars = new Map(sim.dailyBars(j.symbol, now, 300).map(b => [new Date(b.t).toISOString().slice(0, 10), b])), a = bars.get(j.openDate);
      assert.ok(j.entry >= a.l && j.entry <= a.h, `${j.id} 开仓价 ${j.entry} 不在 ${a.l}–${a.h}`);
      assert.ok(j.side === 'short' ? j.stop > j.entry && j.target < j.entry : j.stop < j.entry && j.target > j.entry, j.id);
      if (!j.closeDate) continue;
      const z = bars.get(j.closeDate);
      assert.ok(j.exit >= z.l && j.exit <= z.h && j.closeDate > j.openDate && j.closeDate < today, `${j.id} 平仓`);
    }
    const rows = journal.map(j => result(j, { checklist: JOURNAL_DEFAULTS.checklist })).filter(r => r.closed);
    const rash = summarize(rows.filter(r => r.tags.includes('冲动'))), calm = summarize(rows.filter(r => !r.tags.includes('冲动')));
    assert.ok(rows.length === 26 && rash.avgR < -0.8 && calm.avgR > 0.45, `第 ${d} 天 ${rash.avgR} ${calm.avgR}`);
    assert.ok(contrasts(rows).length >= 1);
  }
});
