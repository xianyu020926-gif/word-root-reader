import test from 'node:test';
import assert from 'node:assert/strict';
import { allTags, fileName, fromMarkdown, mentions, pickNotes, plainText, tasks, toMarkdown, toggleTask, wordCount } from '../js/lib/notes.js';

const N = [{ id: 'a', title: '星澜半导体', body: '看 [[xlbd]] 和 [[BTC]]\n- [ ] 等季报\n- [x] 读年报', tags: ['个股', '半导体'], symbols: ['XLBD'], updatedAt: 2, createdAt: 9 }, { id: 'b', title: '周记', body: '平淡的一周', tags: ['个股'], symbols: [], updatedAt: 5, createdAt: 1 }, { id: 'c', title: '清单', body: '', pinned: true, updatedAt: 1, createdAt: 3 }];
test('提及、任务与勾选', () => {
  assert.deepEqual(mentions(N[0].body), ['XLBD', 'BTC']);
  assert.deepEqual(tasks(N[0]), [{ line: 1, done: false, text: '等季报' }, { line: 2, done: true, text: '读年报' }]);
  const b = toggleTask(N[0].body, 1); assert.equal(tasks({ body: b })[0].done, true); assert.equal(toggleTask(b, 1), N[0].body); assert.equal(toggleTask(N[0].body, 0), N[0].body);
});
test('搜索、标签和排序', () => {
  const ids = o => pickNotes(N, o).map(n => n.id).join('');
  assert.equal(ids({}), 'cba'); assert.equal(ids({ sort: 'created' }), 'cab'); assert.equal(ids({ tag: '个股' }), 'ba'); assert.equal(ids({ symbol: 'XLBD' }), 'a');
  assert.equal(ids({ q: '半导体 季报' }), 'a'); assert.equal(ids({ q: '半导体 周记' }), ''); assert.equal(ids({ q: '比特币', nameOf: s => (s === 'XLBD' ? '比特币' : s) }), 'a');
  assert.deepEqual(allTags(N), [['个股', 2], ['半导体', 1]]);
});
test('导出后导回不丢信息', () => {
  const back = fromMarkdown(toMarkdown({ ...N[0], updatedAt: Date.UTC(2026, 5, 1, 12) }));
  assert.deepEqual([back.title, back.body, back.tags, back.symbols], [N[0].title, N[0].body, N[0].tags, N[0].symbols]);
  assert.deepEqual(fromMarkdown('\uFEFF# 标题\r\n\r\n正文'), { title: '标题', body: '正文', tags: [], symbols: [] });
  assert.equal(fromMarkdown('正文', '文件名').title, '文件名');
});
test('摘要、字数、文件名', () => {
  assert.equal(plainText('## 结论\n- **好** [官网](https://a.b)\n| a | b |\n|---|---|\n| 1 | 2 |'), '结论 好 官网 a b 1 2');
  assert.equal(wordCount('毛利率 45.2% up'), 5); assert.equal(fileName('a/b:c*?'), 'a b c'); assert.equal(fileName('///'), '笔记');
});
