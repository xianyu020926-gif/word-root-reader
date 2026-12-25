import { test } from 'node:test';
import assert from 'node:assert/strict';
import { demoData } from '../js/core/demo.js';
import { positions } from '../js/lib/portfolio.js';
import { sim } from '../js/core/sim.js';

const demo = demoData();

test('示例 id 都以 demo- 开头且不重复', () => {
  for (const [name, list] of Object.entries(demo)) {
    if (name === '$docs') continue;
    assert.ok(Array.isArray(list), name);
    const ids = list.map(x => x.id);
    assert.equal(new Set(ids).size, ids.length, `${name} 有重复 id`);
    for (const id of ids) assert.match(String(id), /^demo-/, name);
  }
});

test('示例组合每天的现金都不为负，持仓都能找到标的', () => {
  const dates = [...new Set(demo.transactions.map(t => t.date))].sort();
  for (const p of demo.portfolios) {
    const mine = demo.transactions.filter(t => t.portfolioId === p.id);
    for (const asOf of dates) {
      const { cash, warnings } = positions(mine, { asOf });
      for (const [c, x] of Object.entries(cash)) assert.ok(x >= -0.01, `${p.name} ${asOf} ${c} ${x}`);
      assert.deepEqual(warnings, []);
    }
  }
  for (const t of demo.transactions) if (t.symbol) assert.ok(sim.has(t.symbol), t.symbol);
  for (const l of demo.watchlists) for (const s of l.symbols) assert.ok(sim.has(s), s);
});
