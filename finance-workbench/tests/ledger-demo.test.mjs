import { test } from 'node:test';
import assert from 'node:assert/strict';
import { financeDemo } from '../js/demo/finance.js';
import { balances, categoryInfo, monthSummary, recurringDue } from '../js/lib/ledger.js';
import { addDays } from '../js/core/format.js';
import { CURRENCIES } from '../js/core/currencies.js';

const per = Object.fromEntries(CURRENCIES.map(c => [c.code, c.perUSD])), convert = (x, c) => (x * per.CNY) / per[c];

test('示例账本：任何一天打开，现金类账户都不透支，流水不超过今天', () => {
  for (let now = '2026-07-03'; now < '2028-08-01'; now = addDays(now, 13)) {
    const { accounts, entries } = financeDemo(now), ids = new Set(entries.map(e => e.id));
    assert.equal(ids.size, entries.length);
    assert.ok(entries.every(e => e.date <= now && e.date >= accounts[0].openingDate));
    for (let d = accounts[0].openingDate; d <= now; d = addDays(d, 4)) {
      const b = balances(accounts, entries, { asOf: d, convert });
      for (const k of ['bank', 'wallet', 'cash']) assert.ok(b[`demo-acc-${k}`] >= 0, `${now} 打开，${d} 的 ${k} 为 ${b[`demo-acc-${k}`]}`);
      assert.ok(b['demo-acc-credit'] <= 0.01 && b['demo-acc-credit'] > -30000, `${d} 信用卡 ${b['demo-acc-credit']}`);
      assert.ok(b['demo-acc-loan'] <= 0);
    }
  }
});

test('示例账本：每月笔数、金额和引用都合理，过去的月份不随日期变化', () => {
  const a = financeDemo('2026-12-25'), b = financeDemo('2026-12-27');
  const months = [...new Set(a.entries.map(e => e.date.slice(0, 7)))];
  assert.equal(months.length, 13);
  for (const m of months.slice(0, 12)) {
    const n = a.entries.filter(e => e.date.startsWith(m)).length, s = monthSummary(a.entries, m, convert);
    assert.ok(n >= 42 && n <= 68, `${m} ${n} 笔`);
    assert.ok(s.expense > 7500 && s.expense < 19000, `${m} 支出 ${s.expense}`);
  }
  const acc = new Set(a.accounts.map(x => x.id));
  for (const e of [...a.entries, ...a.recurring]) {
    assert.ok(!e.accountId || acc.has(e.accountId));
    assert.ok(!e.toAccountId || acc.has(e.toAccountId));
    if (e.type !== 'transfer') assert.equal(categoryInfo(e.category, e.type).type, e.type, e.category);
  }
  const old = e => e.date < '2026-12-01' && /^demo-e\d{4}-\d{2}-\d+$/.test(e.id);
  assert.deepEqual(a.entries.filter(old), b.entries.filter(old));
  assert.equal(recurringDue(a.recurring, '', '2026-12-25').length, 1, '总有一笔到期待确认');
});
