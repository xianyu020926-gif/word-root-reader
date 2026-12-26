import test from 'node:test';
import assert from 'node:assert/strict';
import { CATEGORIES, MODES, TERMS, lookup, makeQuiz } from '../js/lib/glossary.js';
import { PAGES } from '../js/registry.js';
import { rng } from '../js/lib/stats.js';

test('每条都完整：编号、中文不重复，假名只有假名，分类和页面都存在', () => {
  const cats = new Set(CATEGORIES.map(c => c.id)), pages = new Set(PAGES.map(p => p.id));
  assert.equal(new Set(TERMS.map(t => t.id)).size, TERMS.length); assert.equal(new Set(TERMS.map(t => t.zh)).size, TERMS.length);
  for (const t of TERMS) {
    for (const k of ['id', 'zh', 'en', 'ja', 'def']) assert.ok(t[k], `${t.id} 缺 ${k}`);
    assert.match(t.id, /^[a-z0-9-]+$/); assert.ok(cats.has(t.cat)); assert.ok(!t.page || pages.has(t.page), `${t.id} → ${t.page}`);
    assert.match(t.kana, /^[ぁ-ゖァ-ヶー・A-Za-z/]*$/, `${t.id} ${t.kana}`);
    if (/[一-龠]/.test(t.ja)) assert.ok(t.kana, `${t.id} 有汉字但没有假名`);
    assert.match(t.def, /[。]$/, t.id); assert.ok(t.def.length <= 80, `${t.id} 解释太长 ${t.def.length}`);
  }
  assert.ok(TERMS.length >= 190, `${TERMS.length}`); for (const c of CATEGORIES) assert.ok(TERMS.filter(t => t.cat === c.id).length >= 8, c.id);
});
test('查找：中、英、日、假名、缩写都能找到，完全相同的排最前', () => {
  for (const q of ['市盈率', 'price-to-earnings', '株価収益率', 'かぶかしゅうえきりつ', 'PER', 'ｐｅｒ']) assert.equal(lookup(q)[0].id, 'pe', q);
  assert.equal(lookup('ろすかっと')[0].id, 'forced-liquidation'); assert.equal(lookup('beta')[0].id, 'beta'); assert.equal(lookup('不存在的词').length, 0); assert.equal(lookup('').length, TERMS.length);
});
test('自测：答案在选项里，四个选项各不相同，题目不重复', () => {
  for (const { id } of MODES) {
    const q = makeQuiz({ list: TERMS, mode: id, n: 40, rnd: rng(3) }); assert.equal(q.length, 40); assert.equal(new Set(q.map(x => x.id)).size, 40);
    for (const x of q) { assert.equal(x.options.length, 4); assert.equal(new Set(x.options.map(o => o.text)).size, 4); assert.ok(x.options.some(o => o.id === x.id)); }
  }
  assert.equal(makeQuiz({ list: TERMS.slice(0, 2), n: 10 }).length, 2);
});
test('例子里的数字算得对', () => {
  const near = (a, b, e) => assert.ok(Math.abs(a - b) < e, `${a} ${b}`);
  near(1.03 ** 24, 2.03, 0.01); near(1.07 ** 30, 7.61, 0.01); near(1.05 / 1.03 - 1, 0.0194, 1e-4); near(0.55 - 0.45, 0.1, 1e-9); near(0.4 * 2 - 0.6, 0.2, 1e-9); near(1 - (1.05 / 1.06) ** 30, 0.25, 0.01);
  // 分 12 期、每期手续费 0.6%：每期还 1/12 + 0.006
  let lo = 0, hi = 0.05; for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2, pv = (1 / 12 + 0.006) * (1 - (1 + m) ** -12) / m; pv > 1 ? (lo = m) : (hi = m); } near(lo * 12, 0.13, 0.003);
});
