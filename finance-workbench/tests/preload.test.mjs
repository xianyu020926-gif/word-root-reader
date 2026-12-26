import test from 'node:test';
import assert from 'node:assert/strict';
import { current, expected } from './tools/preload.mjs';

test('index.html 的预加载清单与实际依赖一致（不一致时运行 node tests/tools/preload.mjs）', () => {
  assert.equal(current(), expected());
});
