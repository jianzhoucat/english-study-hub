import test from 'node:test';
import assert from 'node:assert/strict';
import { STARTER_WORDS } from '../public/data.mjs';
import { SENTENCE_SCENES, BASE_SENTENCE_COUNT, EXTRA_SENTENCE_COUNT, sentenceMetaFor, sentenceZhFor } from '../public/data-sentences.mjs';
import { CET4_WORDS, CET6_WORDS } from '../public/data-cet.mjs';
import { EXAMPLES } from '../public/data-examples.mjs';
import { LIFE_BANKS, LIFE_EXAMPLES } from '../public/data-life.mjs';
import { DAILY_WORDS, DAILY_COMMON_ORDER, DAILY_EXAMPLES, DAILY_STATS } from '../public/data-daily.mjs';

function checkBank(rows, minCount, label) {
  assert.ok(rows.length >= minCount, `${label} 只有 ${rows.length} 词，少于 ${minCount}`);
  const seen = new Set();
  for (const row of rows) {
    assert.equal(row.length, 3, `${label} 词条格式不对: ${JSON.stringify(row)}`);
    const [word, phonetic, meaning] = row;
    assert.ok(typeof word === 'string' && word.trim(), `${label} 有空单词`);
    assert.ok(typeof phonetic === 'string', `${label} 音标不是字符串: ${word}`);
    assert.ok(typeof meaning === 'string' && /[\u4e00-\u9fff]/.test(meaning), `${label} 释义缺中文: ${word}`);
    const key = word.toLowerCase();
    assert.ok(!seen.has(key), `${label} 有重复词: ${word}`);
    seen.add(key);
  }
}

test('四级词表：至少 4000 词，字段完整，无重复', () => {
  checkBank(CET4_WORDS, 4000, 'CET4');
});

test('六级词表：至少 1000 词（仅六级新增词），字段完整，无重复', () => {
  checkBank(CET6_WORDS, 1000, 'CET6');
});

test('四级与六级词表不重合', () => {
  const cet4 = new Set(CET4_WORDS.map((w) => w[0].toLowerCase()));
  const overlap = CET6_WORDS.filter((w) => cet4.has(w[0].toLowerCase())).map((w) => w[0]);
  assert.deepEqual(overlap, [], `有 ${overlap.length} 个重合词，如 ${overlap.slice(0, 5).join(', ')}`);
});

test('句库：总数 10180 句，17 个场景，全部句子不重复', () => {
  assert.ok(SENTENCE_SCENES.length >= 17, `场景只有 ${SENTENCE_SCENES.length} 个`);
  const ids = new Set();
  const names = new Set();
  const all = new Set();
  let total = 0;
  for (const scene of SENTENCE_SCENES) {
    assert.ok(scene.id && scene.name, '场景缺少 id 或 name');
    assert.ok(!ids.has(scene.id), `场景 id 重复: ${scene.id}`);
    assert.ok(!names.has(scene.name), `场景名重复: ${scene.name}`);
    assert.ok(!/^日常例句 \d+$/.test(scene.name), `旧分组名未清除: ${scene.name}`);
    ids.add(scene.id);
    names.add(scene.name);
    assert.ok(scene.sentences.length >= 8, `${scene.name} 只有 ${scene.sentences.length} 句`);
    for (const s of scene.sentences) {
      assert.ok(typeof s === 'string' && s.trim().length > 0, `${scene.name} 有空句子`);
      assert.ok(!all.has(s), `句子重复: ${s}`);
      assert.match(s, /[A-Za-z]/, `句子不含英文: ${s}`);
      all.add(s);
      total += 1;
    }
  }
  assert.equal(total, BASE_SENTENCE_COUNT + EXTRA_SENTENCE_COUNT);
  assert.equal(total, 10180);
  assert.equal(BASE_SENTENCE_COUNT, 180);
  assert.equal(EXTRA_SENTENCE_COUNT, 10000);
  assert.deepEqual(
    SENTENCE_SCENES.filter((s) => s.kind === 'base').map((s) => s.id),
    ['daily', 'shopping', 'dining', 'travel', 'transport', 'hotel', 'work', 'meeting', 'interview', 'bank', 'medical', 'social'],
  );
  assert.deepEqual(
    SENTENCE_SCENES.filter((s) => s.kind !== 'base').map((s) => s.id),
    ['core-l1', 'core-l2', 'core-l3', 'proverb', 'professional'],
  );
});

test('句库：主力队列按 L1→L2→L3 排列，不含谚语/专业，相邻句子不同源词', () => {
  const byId = Object.fromEntries(SENTENCE_SCENES.map((s) => [s.id, s]));
  const core = SENTENCE_SCENES.filter((s) => s.kind === 'core');
  assert.deepEqual(core.map((s) => s.id), ['core-l1', 'core-l2', 'core-l3']);
  assert.ok(core.every((g) => g.sentences.length > 0), '三个主力难度组都应有句子');
  const coreSet = new Set(core.flatMap((g) => g.sentences));

  for (const id of ['proverb', 'professional']) {
    const g = byId[id];
    assert.ok(g && g.sentences.length > 0, `${id} 组不应为空`);
    for (const en of g.sentences) {
      assert.ok(!coreSet.has(en), `${en} 同时出现在主力组和 ${id}`);
      assert.equal(sentenceMetaFor(en)?.kind, g.kind, `${en} 类型标签不一致`);
    }
  }
  assert.ok(byId.proverb.sentences.includes("Don't judge a book by its cover."), '谚语组应包含经典谚语');
  assert.ok(byId.professional.sentences.some((s) => /voltage|molecule|laboratory/i.test(s)), '专业组应包含书面/专业句');

  for (const g of core) {
    for (const en of g.sentences) {
      const meta = sentenceMetaFor(en);
      assert.ok(meta, `缺少句子元数据: ${en}`);
      assert.ok(['daily', 'opinion', 'narrative'].includes(meta.kind), `${en} 不是日常/观点/叙述（${meta.kind}）`);
      assert.equal(meta.level, g.level, `${en} 难度标签不一致`);
    }
    for (let i = 1; i < g.sentences.length; i += 1) {
      const prev = sentenceMetaFor(g.sentences[i - 1]);
      const cur = sentenceMetaFor(g.sentences[i]);
      assert.notEqual(prev.word, cur.word, `${g.id} 相邻句子同源词 ${prev.word}: ${g.sentences[i - 1]} / ${g.sentences[i]}`);
    }
  }
  const boundary = (a, b) => assert.notEqual(
    sentenceMetaFor(byId[a].sentences.at(-1)).word,
    sentenceMetaFor(byId[b].sentences[0]).word,
    `${a} 末尾与 ${b} 开头同源词`,
  );
  boundary('core-l1', 'core-l2');
  boundary('core-l2', 'core-l3');
});

test('句库：难度区间对齐需求（L1≤10 / L2 10–18 / L3 18–30），中文翻译全覆盖', () => {
  const wc = (s) => (s.match(/[A-Za-z]+(?:['’-][A-Za-z]+)*/g) || []).length;
  for (const g of SENTENCE_SCENES.filter((s) => s.kind === 'core')) {
    for (const en of g.sentences) {
      const n = wc(en);
      if (g.level === 1) assert.ok(n <= 10, `L1 过长（${n} 词）: ${en}`);
      else if (g.level === 2) assert.ok(n >= 10 && n <= 18, `L2 词数越界（${n} 词）: ${en}`);
      else assert.ok(n >= 18 && n <= 30, `L3 词数越界（${n} 词）: ${en}`);
    }
  }
  for (const scene of SENTENCE_SCENES) {
    for (const en of scene.sentences) {
      assert.ok(sentenceZhFor(en).trim(), `缺中文翻译: ${en}`);
    }
  }
});

test('起步词表保留 32 个', () => {
  assert.equal(STARTER_WORDS.length, 32);
});

test('单词例句：四级、六级、我的词库每个词都有 3 条带中文翻译的例句', () => {
  const words = new Set([
    ...CET4_WORDS.map((w) => w[0]),
    ...CET6_WORDS.map((w) => w[0]),
    ...STARTER_WORDS.map((w) => w.word),
  ].map((w) => w.toLowerCase()));
  for (const w of words) {
    const list = EXAMPLES[w];
    assert.ok(Array.isArray(list) && list.length === 3, `${w} 例句数量不是 3: ${list ? list.length : '缺失'}`);
    const seen = new Set();
    for (const pair of list) {
      assert.equal(pair.length, 2, `${w} 例句格式不对`);
      const [en, zh] = pair;
      assert.ok(typeof en === 'string' && en.trim() && /[A-Za-z]/.test(en), `${w} 英文例句不合法: ${en}`);
      assert.ok(typeof zh === 'string' && /[\u4e00-\u9fff]/.test(zh), `${w} 例句缺中文翻译: ${en}`);
      assert.ok(!seen.has(en), `${w} 有重复例句: ${en}`);
      seen.add(en);
    }
  }
});

test('日常交流词库：5 个主题各 40 条，字段完整，无重复且不与四六级重合', () => {
  const banks = Object.entries(LIFE_BANKS);
  assert.deepEqual(banks.map(([id]) => id), ['daily', 'dining', 'travel', 'work', 'life']);
  const cetKeys = new Set([
    ...CET4_WORDS.map((w) => w[0].toLowerCase()),
    ...CET6_WORDS.map((w) => w[0].toLowerCase()),
  ]);
  const seen = new Set();
  for (const [id, rows] of banks) {
    assert.equal(rows.length, 40, `${id} 应有 40 条，实际 ${rows.length}`);
    for (const row of rows) {
      assert.equal(row.length, 4, `${id} 词条格式不对: ${JSON.stringify(row)}`);
      const [word, phonetic, meaning, examples] = row;
      assert.ok(typeof word === 'string' && /[A-Za-z]/.test(word), `${id} 有空词条`);
      assert.ok(typeof phonetic === 'string' && phonetic.startsWith('/') && phonetic.endsWith('/'), `${id} 音标格式不对: ${word}`);
      assert.ok(typeof meaning === 'string' && /[\u4e00-\u9fff]/.test(meaning), `${id} 释义缺中文: ${word}`);
      assert.ok(Array.isArray(examples) && examples.length === 3, `${id} ${word} 例句数量不是 3`);
      const key = word.toLowerCase();
      assert.ok(!seen.has(key), `日常词库有重复词条: ${word}`);
      assert.ok(!cetKeys.has(key), `日常词库不应与四六级词重复: ${word}`);
      seen.add(key);
    }
  }
});

test('日常交流词库例句：每词 3 条双语例句且不重复，至少一条包含目标词/短语', () => {
  for (const [id, rows] of Object.entries(LIFE_BANKS)) {
    for (const [word, , , examples] of rows) {
      const key = word.toLowerCase();
      assert.deepEqual(LIFE_EXAMPLES[key], examples, `${id} ${word} 的 LIFE_EXAMPLES 映射不对`);
      const seen = new Set();
      let hits = 0;
      for (const pair of examples) {
        assert.equal(pair.length, 2, `${word} 例句格式不对`);
        const [en, zh] = pair;
        assert.ok(typeof en === 'string' && en.trim() && /[A-Za-z]/.test(en), `${word} 英文例句不合法: ${en}`);
        assert.ok(typeof zh === 'string' && /[\u4e00-\u9fff]/.test(zh), `${word} 例句缺中文翻译: ${en}`);
        assert.ok(!seen.has(en), `${word} 有重复例句: ${en}`);
        seen.add(en);
        if (en.toLowerCase().includes(key)) hits += 1;
      }
      assert.ok(hits >= 1, `${word} 的例句里没有出现目标词/短语`);
    }
  }
});

test('日常口语大词库：至少 5000 条常用词，字段完整且无重复', () => {
  assert.ok(DAILY_WORDS.length >= 5000, `日常口语词库只有 ${DAILY_WORDS.length} 条`);
  assert.ok(DAILY_COMMON_ORDER.length >= 5000, `常用词排序表只有 ${DAILY_COMMON_ORDER.length} 条`);
  assert.equal(DAILY_WORDS.length, DAILY_STATS.total);
  const seen = new Set();
  for (const row of DAILY_WORDS) {
    assert.ok(row.length === 3 || row.length === 4, `日常口语词条格式不对: ${JSON.stringify(row)}`);
    const [word, phonetic, meaning] = row;
    assert.ok(typeof word === 'string' && /[A-Za-z]/.test(word), '日常口语有空词条');
    assert.ok(typeof phonetic === 'string' && /^\/.*\/$/.test(phonetic), `日常口语音标格式不对: ${word} -> ${phonetic}`);
    assert.ok(typeof meaning === 'string' && /[\u4e00-\u9fff]/.test(meaning), `日常口语释义缺中文: ${word}`);
    const key = word.toLowerCase();
    assert.ok(!seen.has(key), `日常口语有重复词条: ${word}`);
    seen.add(key);
  }
  const first200 = DAILY_WORDS.slice(0, 200).map((w) => w[0].toLowerCase());
  const phraseKeys = Object.values(LIFE_BANKS).flat().map((w) => w[0].toLowerCase());
  assert.deepEqual(first200, phraseKeys, '日常口语前 200 条应保留原来的 5 个主题短语');
});

test('日常口语每个词都有 3 条带中文翻译的例句，且不重复', () => {
  let totalExamples = 0;
  for (const row of DAILY_WORDS) {
    const [word] = row;
    const key = word.toLowerCase();
    const list = DAILY_EXAMPLES[key] || EXAMPLES[key] || (Array.isArray(row[3]) ? row[3] : []);
    assert.ok(Array.isArray(list) && list.length === 3, `${word} 例句数量不是 3: ${list ? list.length : '缺失'}`);
    assert.deepEqual(DAILY_EXAMPLES[key] || EXAMPLES[key] || row[3], list);
    const seen = new Set();
    for (const pair of list) {
      assert.equal(pair.length, 2, `${word} 例句格式不对`);
      const [en, zh] = pair;
      assert.ok(typeof en === 'string' && en.trim() && /[A-Za-z]/.test(en), `${word} 英文例句不合法: ${en}`);
      assert.ok(typeof zh === 'string' && /[\u4e00-\u9fff]/.test(zh), `${word} 例句缺中文翻译: ${en}`);
      assert.ok(!seen.has(en), `${word} 有重复例句: ${en}`);
      seen.add(en);
    }
    totalExamples += list.length;
  }
  assert.ok(totalExamples >= 15000, `日常口语例句总数只有 ${totalExamples}`);
});
