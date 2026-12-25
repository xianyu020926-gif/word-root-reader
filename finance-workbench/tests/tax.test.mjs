import test from 'node:test';
import assert from 'node:assert/strict';
import * as lib from '../js/lib/tax.js';
import {
  BONUS_CLIFFS, BRACKETS, LABOR_BRACKETS, MONTHLY_BRACKETS, POLICY, SPECIAL_DEDUCTIONS,
  bonusTax, compareBonus, iit, laborTax, specialTotal, withholding,
} from '../js/lib/tax.js';

const near = (a, b, tol = 0.005, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} 得到 ${a}，应为 ${b}`);

test('年度税率表：边界税额，跨档连续', () => {
  // 应纳税所得额恰在边界时的税额，按各档累加手算
  const edge = [[36000, 1080], [144000, 11880], [300000, 43080], [420000, 73080], [660000, 145080], [960000, 250080]];
  for (const [x, tax] of edge) {
    const at = iit({ income: 60000 + x });
    assert.equal(at.tax, tax);
    assert.equal(at.toNext, 0);
    const over = iit({ income: 60000 + x + 100 });
    assert.equal(over.level, at.level + 1);
    near(over.tax - tax, 100 * over.rate, 0.011, `${x} 之后按下一档累进`);
  }
  assert.equal(iit({ income: 1060000 }).tax, 250080 + 40000 * 0.45);
  assert.equal(iit({ income: 1060000 }).toNext, Infinity);
  // 速算扣除数与逐档累加等价
  for (const list of [BRACKETS, MONTHLY_BRACKETS, LABOR_BRACKETS]) {
    list.slice(1).forEach((b, i) => near(b.from * b.rate - b.quick, b.from * list[i].rate - list[i].quick, 1e-9));
  }
  BRACKETS.slice(0, -1).forEach((b, i) => near(b.upTo / 12, MONTHLY_BRACKETS[i].upTo, 1e-9));
});

test('综合所得：扣除、收入额折算、汇算', () => {
  const r = iit({ income: 360000, social: 54000, special: 36000 });
  assert.equal(r.taxable, 210000);
  assert.equal(r.tax, 25080);
  assert.equal(r.net, 360000 - 54000 - 25080);
  assert.equal(iit({ income: 60000 }).tax, 0);
  // 劳务 ×80%，稿酬 ×56%，特许权 ×80%
  assert.equal(iit({ income: 100000, labor: 10000, author: 10000, royalty: 10000 }).base, 121600);
  assert.deepEqual(iit({ income: 360000, social: 54000, special: 36000, withheld: 26000 }).settle, { diff: 920, exempt: false });
  assert.deepEqual(iit({ income: 110000, withheld: 0 }).settle, { diff: -2480, exempt: true }, '年收入不超过 12 万元免补');
  assert.equal(iit({ income: 200000, withheld: 11080 }).settle.exempt, true, '补税不超过 400 元');
  assert.equal(iit({ income: 200000, withheld: 11000 }).settle.exempt, false);
});

test('一次性奖金：档位边界与“多发一元”', () => {
  const cases = [[36000, 1080], [36001, 3390.1], [144000, 14190], [144001, 27390.2], [300000, 58590], [420000, 102340], [660000, 193590], [960000, 328840], [1000000, 434840]];
  for (const [x, tax] of cases) assert.equal(bonusTax(x).tax, tax, `奖金 ${x}`);
  // 盲区右端点的公开对照值
  assert.deepEqual(BONUS_CLIFFS.map(c => c.to), [38566.67, 160500, 318333.33, 447500, 706538.46, 1120000]);
  for (const c of BONUS_CLIFFS) {
    near(bonusTax(c.to).net, bonusTax(c.from).net, 0.02);
    assert.ok(bonusTax(c.from + 1).net < bonusTax(c.from).net);
    near(bonusTax(c.from + 0.12).tax - bonusTax(c.from).tax, c.jump, 0.1);
  }
});

test('年终奖比较：低收入并入更省，高收入单独更省，盲区提示', () => {
  const low = compareBonus({ income: 60000, bonus: 36000, social: 9000 });
  assert.equal(low.best, 'merged');
  const high = compareBonus({ income: 400000, bonus: 100000, social: 40000, special: 24000 });
  assert.equal(high.best, 'separate');
  near(high.separate.total, iit({ income: 400000, social: 40000, special: 24000 }).tax + bonusTax(100000).tax);
  near(high.merged.total, iit({ income: 500000, social: 40000, special: 24000 }).tax);
  near(high.save, Math.abs(high.merged.total - high.separate.total));
  const cliff = compareBonus({ income: 200000, bonus: 150000 }).cliff;
  assert.equal(cliff.from, 144000);
  near(cliff.loss, bonusTax(144000).net - bonusTax(150000).net);
  assert.equal(compareBonus({ income: 200000, bonus: 144000 }).cliff, null);
});

test('最省税的工资、奖金拆法不劣于逐百元穷举', () => {
  for (const [income, bonus, social, special] of [[200000, 150000, 30000, 24000], [100000, 38000, 15000, 0], [500000, 20000, 60000, 36000], [1200000, 800000, 90000, 60000], [50000, 10000, 0, 0]]) {
    const { split, separate, merged } = compareBonus({ income, bonus, social, special });
    let least = Infinity;
    for (let b = 0; b <= income + bonus; b += 100) least = Math.min(least, iit({ income: income + bonus - b, social, special }).tax + bonusTax(b).tax);
    assert.ok(split.tax <= least + 0.011, `${income}/${bonus}：${split.tax} 应不高于穷举 ${least}`);
    near(split.wage + split.bonus, income + bonus);
    near(split.save, Math.min(separate.total, merged.total) - split.tax);
  }
});

test('累计预扣：税务总局公告 2018 年第 56 号解读中的两个例子', () => {
  assert.deepEqual(withholding({ income: 10000, social: 1500, special: 1000 }).rows.slice(0, 3).map(r => r.tax), [75, 75, 75]);
  const w = withholding({ income: 30000, social: 4500, special: 2000 });
  assert.deepEqual(w.rows.slice(0, 3).map(r => r.tax), [555, 625, 1850]);
  near(w.tax, iit({ income: 360000, social: 54000, special: 24000 }).tax);
  assert.equal(w.rows.length, 12);
  near(w.net, 360000 - 54000 - w.tax);
});

test('累计预扣：年中入职、首次就业、上年低收入、奖金', () => {
  const mid = withholding({ income: 20000, startMonth: 7 });
  assert.equal(mid.rows.length, 6);
  assert.equal(mid.rows[0].taxable, 15000);
  assert.equal(withholding({ income: 20000, startMonth: 7, firstJob: true }).rows[0].taxable, 0);
  const low = withholding({ income: 8000, lowIncome: true });
  assert.equal(low.rows.findIndex(r => r.tax > 0) + 1, 8);
  // 收入先高后低：不退税，累计已扣不减少
  const drop = withholding({ income: [50000, 1000, 1000] });
  assert.deepEqual(drop.rows.slice(1).map(r => r.tax), new Array(11).fill(0));
  const sep = withholding({ income: 20000, bonus: 36000, bonusMonth: 1 }), mix = withholding({ income: 20000, bonus: 36000, bonusMonth: 1, bonusMode: 'merged' });
  assert.equal(sep.rows[0].bonusTax, 1080);
  near(sep.tax, iit({ income: 240000 }).tax + 1080);
  near(mix.tax, iit({ income: 276000 }).tax);
  near(mix.net, 276000 - mix.tax);
});

test('劳务、稿酬、特许权使用费预扣', () => {
  assert.equal(laborTax(2000).tax, 240);
  assert.equal(laborTax(40000, 'author').tax, 4480);
  assert.equal(laborTax(4000).tax, 640);
  assert.equal(laborTax(800).tax, 0);
  // 应纳税所得额 20,000 与 50,000 的边界
  assert.equal(laborTax(25000).tax, 4000);
  assert.equal(laborTax(62500).tax, 13000);
  assert.equal(laborTax(100000).tax, 25000);
  assert.equal(laborTax(3000, 'royalty').tax, 440);
  assert.equal(laborTax(10000, 'author').credited, 5600);
});

test('专项附加扣除标准与合计', () => {
  const amount = Object.fromEntries(SPECIAL_DEDUCTIONS.map(d => [d.key, d.amount]));
  assert.deepEqual(amount, { children: 2000, infants: 2000, elderly: 3000, loan: 1000, rent: 1500, degree: 400, certificate: 3600, medical: 80000 });
  assert.deepEqual(SPECIAL_DEDUCTIONS.find(d => d.key === 'rent').options.map(o => o.amount), [1500, 1100, 800]);
  assert.equal(specialTotal({ children: 1, share: 0.5, elderly: 1500, loan: true }).total, 12000 + 18000 + 12000);
  assert.equal(specialTotal({ medical: 15000 }).total, 0);
  assert.equal(specialTotal({ medical: 40000 }).total, 25000);
  assert.equal(specialTotal({ medical: 200000 }).total, 80000);
  assert.deepEqual(specialTotal({ loan: true, rent: 1500 }).items.map(x => x.key), ['rent']);
  assert.deepEqual(specialTotal({ loan: true, rent: 800 }).items.map(x => x.key), ['loan']);
  assert.match(POLICY.asOf, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(POLICY.bonusUntil, '2027-12-31');
});

test('非法输入返回 NaN，不抛错', () => {
  assert.ok(Number.isNaN(iit({ income: NaN }).tax));
  assert.ok(Number.isNaN(iit({ income: -1 }).tax));
  assert.equal(iit().tax, 0);
  assert.ok(Number.isNaN(bonusTax('1').tax));
  assert.ok(Number.isNaN(compareBonus({ income: NaN }).save));
  assert.deepEqual(withholding({ income: NaN }).rows, []);
  assert.ok(Number.isNaN(laborTax(100, '其他').tax));
  assert.ok(Number.isNaN(specialTotal({ children: NaN }).total));
  for (const [name, f] of Object.entries(lib)) {
    if (typeof f === 'function') assert.doesNotThrow(() => [f(), f(null), f(null, null, null, null), f({}, {}, {}, {})], name);
  }
});
