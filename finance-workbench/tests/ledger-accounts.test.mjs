import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lacking } from '../js/pages/ledger/shared.js';

const names = list => lacking(list, 'CNY').map(a => a.name);

test('常用账户：只补用户还没有的', () => {
  assert.deepEqual(names([]), ['微信', '支付宝', '现金', '银行卡', '信用卡']);
  assert.deepEqual(names([{ name: '招商银行', kind: 'bank' }]), ['微信', '支付宝', '现金', '信用卡'], '有银行账户就不再给「银行卡」');
  assert.deepEqual(names([{ name: '支付宝', kind: 'wallet' }, { name: '零花钱', kind: 'cash' }]), ['微信', '银行卡', '信用卡'], '有支付宝不等于有微信');
  assert.deepEqual(names([{ name: '电子钱包', kind: 'wallet', alias: '微信 支付宝' }]), ['现金', '银行卡', '信用卡'], '写在别名里的算有');
  assert.deepEqual(names([{ name: '钱包', kind: 'wallet', alias: '' }]), ['现金', '银行卡', '信用卡'], '没写牌子的钱包两样都算');
});
