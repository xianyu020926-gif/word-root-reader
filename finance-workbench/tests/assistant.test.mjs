import test from 'node:test';
import assert from 'node:assert/strict';
import { compact, history, offlinePrompt, titleOf, trimChat, withData } from '../js/lib/assistant.js';

test('数据压缩：去空值、留 5 位有效数字', () => {
  assert.deepEqual(compact({ a: 1.23456789, b: NaN, c: null, d: '', e: [], f: { g: undefined }, h: [1, NaN, { x: 2 }], i: 0, j: false }), { a: 1.2346, h: [1, { x: 2 }], i: 0, j: false });
  assert.equal(withData('问', { a: NaN }), '问');
  assert.match(withData('问', { a: 1 }), /^问\n\n数据（JSON，来自工作台）：\n\{"a":1\}$/);
});
test('历史裁剪：从用户消息开始、角色交替、跳过报错', () => {
  const m = [{ role: 'user', content: 'a'.repeat(50) }, { role: 'assistant', content: 'b'.repeat(50) }, { role: 'user', content: 'c' }, { role: 'assistant', content: '', error: 'x' }, { role: 'user', content: 'd' }, { role: 'assistant', content: 'e' }];
  assert.deepEqual(history(m, 20), [{ role: 'user', content: 'c\n\nd' }, { role: 'assistant', content: 'e' }]);
  assert.equal(history(m, 60)[0].role, 'user');
  assert.deepEqual(history([]), []);
});
test('会话过长时删最早几轮，标题截断', () => {
  const m = Array.from({ length: 10 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: 'x'.repeat(100) }));
  const t = trimChat(m, 450); assert.equal(t.length, 4); assert.equal(t[0].role, 'user');
  assert.equal(titleOf('  换行\n标题  '), '换行 标题'); assert.equal(titleOf(''), '新对话'); assert.equal(titleOf('一'.repeat(30)).length, 23);
  assert.match(offlinePrompt('问', { a: 1 }), /---\n\n问/);
});
