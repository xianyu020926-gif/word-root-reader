import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { perf, monthlyReturns, yearlyReturns, rollingReturn, drawdownTable } from '../js/lib/perf.js';

const g = JSON.parse(fs.readFileSync(new URL('./fixtures/perf-golden.json', import.meta.url)));
const utc = d => Date.UTC(...d.split('-').map((v, i) => +v - (i === 1)));
const close = (a, b, label, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol * Math.max(Math.abs(b), 1e-3), `${label}: ${a} ≠ ${b}`);

test('业绩指标与 pandas、scipy 一致；时间用日期串或毫秒结果相同', () => {
  for (const times of [g.times, g.times.map(utc)]) {
    const m = perf(g.nav, times, { rf: 0.02, bench: g.bench });
    for (const [k, v] of Object.entries(g.perf)) close(m[k], v, k);
    assert.equal(m.ppy, 252);
  }
});

test('月度、年度收益和回撤明细', () => {
  const check = (rows, ref) => { assert.equal(rows.length, ref.length); rows.forEach((r, i) => { const { r: a, ...key } = r, { r: b, ...want } = ref[i]; assert.deepEqual(key, want); close(a, b, JSON.stringify(key)); }); };
  check(monthlyReturns(g.nav, g.times), g.monthly);
  check(yearlyReturns(g.nav, g.times), g.yearly);
  const grown = monthlyReturns(g.nav, g.times).reduce((s, p) => s * (1 + p.r), 1);
  close(grown, g.nav.at(-1) / g.nav[0], '月度收益连乘等于总收益');
  const table = drawdownTable(g.nav, g.times);
  assert.equal(table.length, g.drawdowns.length);
  g.drawdowns.forEach((ref, i) => {
    const row = table[i];
    assert.deepEqual([row.peak, row.trough, row.days], [ref.peak, ref.trough, ref.days]);
    if (ref.recovery) assert.equal(row.recovery, ref.recovery); else assert.ok(Number.isNaN(row.recovery));
    close(row.depth, ref.depth, 'depth');
  });
  close(table[0].depth, perf(g.nav, g.times).maxDD, '最深一次即最大回撤');
  assert.equal(drawdownTable(g.nav, g.times, 2).length, 2);
});

test('手算小例', () => {
  const year = [Date.UTC(2022, 0, 1), Date.UTC(2023, 0, 1), Date.UTC(2024, 0, 1), Date.UTC(2025, 0, 1)];
  const m = perf([100, 110, 99, 118.8], year);
  close(m.total, 0.188, 'total');
  close(m.cagr, 1.188 ** (365.2425 / 1096) - 1, 'cagr');
  close(m.maxDD, -0.1, 'maxDD');
  assert.deepEqual([m.ppy, m.ddLength, m.ddDays], [1, 2, 731]);
  close(m.winRate, 2 / 3, 'winRate');
  close(m.omega, 0.3 / 0.1, 'omega');
  assert.deepEqual(rollingReturn([1, 2, 3], 2), [NaN, NaN, 2]);
});

test('退化输入不抛错', () => {
  for (const m of [perf([], []), perf([1], ['2024-01-01']), perf(undefined, undefined), perf([NaN, NaN], [1, 2])]) {
    assert.ok([m.total, m.cagr, m.vol, m.sharpe, m.beta].every(Number.isNaN));
  }
  const flat = perf([1, 1, 1], ['2024-01-01', '2024-01-02', '2024-01-03']);
  assert.deepEqual([flat.total, flat.vol, flat.maxDD, flat.var95], [0, 0, 0, 0]);
  assert.ok(Number.isNaN(flat.sharpe));
  assert.equal(perf([100, 50, -10], ['2024-01-01', '2024-01-02', '2024-01-03']).cagr, -1);
  assert.deepEqual([monthlyReturns([], []), yearlyReturns([], []), drawdownTable([], []), rollingReturn([])], [[], [], [], []]);
  const gap = perf([1, NaN, 1.1], ['2024-01-01', '2024-01-02', '2024-01-03'], { bench: [5, 6, 5.5] });
  close(gap.total, 0.1, '缺失点跳过');
  close(gap.benchTotal, 0.1, '基准同步跳过');
});
