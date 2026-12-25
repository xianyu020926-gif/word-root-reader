import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sim, DAY, TZ } from '../js/core/sim.js';

const NOW = Date.UTC(2026, 11, 25, 13, 34, 5);
const DAY0 = Math.floor((NOW + TZ) / DAY) * DAY - TZ;

test('分钟线汇总后与日线的开高低收一致，且没有长段平线', () => {
  let bad = 0, flat = 0, days = 0;
  for (const inst of sim.instruments) {
    const minutes = sim.minuteBars(inst.symbol, 5, DAY0 + 1000, 288 * 6 + 1).filter(b => b.t < DAY0);
    const daily = new Map(sim.dailyBars(inst.symbol, DAY0 + 1000, 8).map(b => [b.t, b]));
    for (let k = 0; k < 6; k++) {
      const part = minutes.slice(k * 288, (k + 1) * 288);
      if (part.length < 288) continue;
      const d = daily.get(Math.floor((part[0].t + TZ) / DAY) * DAY);
      const hi = Math.max(...part.map(b => b.h)), lo = Math.min(...part.map(b => b.l));
      const tick = 10 ** -inst.dp;
      days++;
      if (Math.abs(part[0].o - d.o) > tick || Math.abs(part[287].c - d.c) > tick || Math.abs(hi - d.h) > tick || Math.abs(lo - d.l) > tick) bad++;
      let run = 0;
      for (let j = 1; j < 288; j++) {
        run = part[j].c === part[j - 1].c ? run + 1 : 0;
        if (run > 14 && d.h - d.l > 100 * tick) { flat++; break; } // 低价股一整小时停在同一个最小价位是正常的
      }
    }
  }
  assert.ok(days > 400);
  assert.equal(bad, 0);
  assert.equal(flat, 0);
});

test('同一时刻任何地方算出的报价相同，且落在当日高低价之内', () => {
  for (const { symbol } of sim.instruments) {
    const a = sim.live(symbol, NOW), b = sim.live(symbol, NOW);
    assert.deepEqual(a, b);
    assert.ok(a.price <= a.high && a.price >= a.low && a.open <= a.high && a.open >= a.low, symbol);
    assert.ok(a.high >= a.low && a.price > 0);
  }
});

test('相邻两分钟的跳动不超过当日振幅的四分之一', () => {
  for (const { symbol, dp } of sim.instruments) {
    const bars = sim.minuteBars(symbol, 1, DAY0 - 1000, 1440);
    const range = Math.max(...bars.map(b => b.h)) - Math.min(...bars.map(b => b.l));
    for (let k = 1; k < bars.length; k++) assert.ok(Math.abs(bars[k].c - bars[k - 1].c) <= range / 4 + 2 * 10 ** -dp, `${symbol} ${k}`);
  }
});
