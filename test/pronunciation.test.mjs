import test from 'node:test';
import assert from 'node:assert/strict';
import { PRONUNCIATION_GROUPS, clinicGroupById, sanitizePronunciationDone } from '../public/pronunciation-data.mjs';

test('发音诊所数据：8 组、每组 10 组真实词对、中文要点齐全', () => {
  assert.equal(PRONUNCIATION_GROUPS.length, 8);
  const ids = new Set();
  for (const g of PRONUNCIATION_GROUPS) {
    assert.ok(g.id && !ids.has(g.id), `分组 id 唯一：${g.id}`);
    ids.add(g.id);
    assert.ok(g.title.length > 0 && g.subtitle.length > 0 && g.tip.length > 20, `${g.id} 标题/说明/要点齐全`);
    assert.equal(g.pairs.length, 10, `${g.id} 应有 10 组最小对立对`);
    for (const p of g.pairs) {
      assert.match(p.a, /^[A-Za-z]+$/, `${g.id} A 是英文词：${p.a}`);
      assert.match(p.b, /^[A-Za-z]+$/, `${g.id} B 是英文词：${p.b}`);
      assert.notEqual(p.a.toLowerCase(), p.b.toLowerCase());
      assert.ok(p.aZh && p.bZh, `${g.id} 词对带中文释义`);
    }
  }
  assert.equal(clinicGroupById('th-s')?.title, '/θ/ 对 /s/');
  assert.equal(clinicGroupById('nope'), null);
});

test('发音诊所进度清洗：只保留合法分组和有效时间戳', () => {
  assert.deepEqual(sanitizePronunciationDone({ 'th-s': 1700000000000, 'r-l': 5, fake: 9, 'v-w': 0, 'n-ng': 'x' }), {
    'th-s': 1700000000000,
    'r-l': 5,
  });
  assert.deepEqual(sanitizePronunciationDone(null), {});
  assert.deepEqual(sanitizePronunciationDone([]), {});
});
