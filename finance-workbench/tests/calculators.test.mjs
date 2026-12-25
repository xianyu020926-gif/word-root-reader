import test from 'node:test';
import assert from 'node:assert/strict';
import { CALCS, defaults } from '../js/pages/calculators/list.js';
import { numbers } from '../js/pages/calculators/fields.js';
import { rentOrBuy, rmbCapital, settle } from '../js/pages/calculators/life.js';

test('每个计算器用默认值都能算出结果，且没有 NaN', () => {
  assert.equal(new Set(CALCS.map(c => c.id)).size, CALCS.length);
  for (const c of CALCS) {
    const r = c.run(defaults(c));
    assert.ok(!r.error, `${c.id}: ${r.error}`);
    assert.ok(r.stats.length, c.id);
    for (const [label, value] of r.stats) assert.doesNotMatch(String(value), /NaN|undefined|Infinity/, `${c.id} ${label}`);
    for (const row of r.table?.rows ?? []) { assert.equal(row.length, r.table.cols.length, c.id); for (const x of row) assert.doesNotMatch(String(x), /NaN|undefined|Infinity/, `${c.id} 表格`); }
    for (const s of r.chart?.series ?? []) { assert.equal(s.values.length, r.chart.x.length, c.id); assert.ok(s.values.every(Number.isFinite), c.id); }
  }
});
test('人民币大写', () => {
  const cases = [[0, '零元整'], [1, '壹元整'], [10, '壹拾元整'], [105, '壹佰零伍元整'], [1001, '壹仟零壹元整'], [1010, '壹仟零壹拾元整'], [10000, '壹万元整'], [10809.5, '壹万零捌佰零玖元伍角整'], [100001, '壹拾万零壹元整'], [100100, '壹拾万零壹佰元整'], [110000, '壹拾壹万元整'], [1000000, '壹佰万元整'], [16409.02, '壹万陆仟肆佰零玖元零贰分'], [325.04, '叁佰贰拾伍元零肆分'], [0.05, '伍分'], [0.5, '伍角整'], [100000001, '壹亿零壹元整'], [1234567890.12, '壹拾贰亿叁仟肆佰伍拾陆万柒仟捌佰玖拾元壹角贰分'], [6007.14, '陆仟零柒元壹角肆分'], [107000.53, '壹拾万零柒仟元伍角叁分'], [1000000000000, '壹万亿元整'], [-20, '负贰拾元整']];
  for (const [x, s] of cases) assert.equal(rmbCapital(x), s, String(x));
});
test('分账：人人付同样多，转账后全部结清', () => {
  const items = [{ name: 'A', paid: 360 }, { name: 'B', paid: 120 }, { name: 'C', paid: 0 }, { name: 'D', paid: 48 }];
  const r = settle(items);
  assert.equal(r.avg, 132);
  const net = Object.fromEntries(items.map(x => [x.name, x.paid]));
  for (const m of r.moves) { net[m.from] += m.amount; net[m.to] -= m.amount; }
  for (const v of Object.values(net)) assert.ok(Math.abs(v - 132) < 0.011);
  assert.ok(r.moves.length <= 3);
  const odd = settle([{ name: 'A', paid: 100 }, { name: 'B', paid: 0 }, { name: 'C', paid: 0 }]);
  assert.ok(Math.abs(odd.moves.reduce((s, m) => s + m.amount, 0) - 66.67) < 0.02);
});
test('现金流文本解析认得千分位和各种分隔', () => {
  assert.deepEqual(numbers('-10,000, 2,500\n3000；4000 5000'), [-10000, 2500, 3000, 4000, 5000]);
  assert.deepEqual(numbers('1,2,3'), [1, 2, 3]);
});
test('租买对比：房价不涨、租金极低时租房占优，反之买房占优', () => {
  const base = { price: 2e6, down: 0.3, rate: 0.031, years: 30, fee: 0.03, hold: 0.005, growth: 0, sell: 0.02, rent: 1500, rentUp: 0, invest: 0.04, horizon: 10 };
  const a = rentOrBuy(base).path.at(-1), b = rentOrBuy({ ...base, growth: 0.06, rent: 9000 }).path.at(-1);
  assert.ok(a.rent > a.buy);
  assert.ok(b.buy > b.rent);
});
