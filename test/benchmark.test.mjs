import test from 'node:test';
import assert from 'node:assert/strict';
import { dateKey } from '../public/srs.mjs';
import {
  QUIZ_TYPES,
  makeQuiz,
  makeListenQuiz,
  makeChallengeQuestion,
  buildMatchGame,
  checkQuizAnswer,
} from '../public/quiz-core.mjs';
import {
  LISTENING_RATES,
  LISTENING_SUBMODES,
  LISTENING_MAX_WORDS,
  isListeningMaterial,
  groupListeningMaterials,
  buildListeningScript,
  splitZhSentences,
  nextListeningIndex,
  clampListeningIndex,
  sanitizeListeningProgress,
  sanitizeListeningDone,
  sleepRemainingMs,
  formatCountdown,
  listeningProgressText,
} from '../public/listening-core.mjs';
import {
  LEVEL_TEST_FAKE_WORDS,
  buildLevelBands,
  createLevelTest,
  nextLevelQuestion,
  answerLevelQuestion,
  estimateLevelResult,
  makeLevelTestRecord,
} from '../public/level-test-core.mjs';
import { CET4_WORDS, CET6_WORDS } from '../public/data-cet.mjs';
import { DAILY_WORDS, DAILY_COMMON_ORDER } from '../public/data-daily.mjs';

const makePool = (n) => Array.from({ length: n }, (_, i) => ({
  id: `id-${i}`,
  word: `word${i}`,
  phonetic: `/w${i}/`,
  meaning: `释义${i}`,
}));

test('听音选义：4 个不重复释义、答案正确，干扰项取同词库近频词', () => {
  const pool = makePool(60);
  const card = pool[30];
  const q = makeListenQuiz({ card, pool, rng: () => 0.37 });
  assert.ok(q);
  assert.equal(q.type, 'listen');
  assert.ok(q.type in QUIZ_TYPES);
  assert.equal(q.prompt, '听发音，选出正确释义');
  assert.equal(q.options.length, 4);
  assert.equal(new Set(q.options.map((o) => o.meaning)).size, 4);
  assert.equal(q.options[q.answerIndex].meaning, card.meaning);
  assert.ok(checkQuizAnswer(q, q.answerIndex));
  assert.ok(!checkQuizAnswer(q, (q.answerIndex + 1) % 4));
  for (const [i, o] of q.options.entries()) {
    if (i === q.answerIndex) continue;
    const idx = Number(o.word.replace('word', ''));
    assert.ok(Number.isInteger(idx) && Math.abs(idx - 30) <= 24, `distractor ${o.word} should be near`);
  }
  assert.equal(makeListenQuiz({ card, pool: [card, pool[1], pool[2]], rng: () => 0.2 }), null);
  const tiny = makeQuiz({ card: pool[0], examples: [], pool: [pool[0]], rng: () => 0.2 });
  assert.ok(['spelling'].includes(tiny.type));
});

test('限时挑战出题：不足 4 词返回 null，否则 4 选 1 且答案正确', () => {
  const pool = makePool(7);
  assert.equal(makeChallengeQuestion(pool.slice(0, 3)), null);
  let state = 0;
  const rng = () => { state = (state + 0.17) % 1; return state; };
  const q = makeChallengeQuestion(pool, rng);
  assert.ok(q);
  assert.equal(q.type, 'meaning');
  assert.equal(q.options.length, 4);
  assert.equal(q.options[q.answerIndex].word, q.word);
  assert.equal(q.options[q.answerIndex].meaning, q.meaning);
  for (const o of q.options) assert.ok(pool.some((c) => c.word === o.word && c.meaning === o.meaning));
});

test('中英连连看：抽 6 对不重复，词池不足或重复过多返回 null', () => {
  const pool = [
    ...makePool(8),
    { id: 'dup1', word: 'word0', meaning: '另一个释义' },
    { id: 'dup2', word: 'word9', meaning: '释义0' },
    { id: 'empty', word: '', meaning: '' },
  ];
  const game = buildMatchGame(pool, { rng: () => 0.5 });
  assert.ok(game);
  assert.equal(game.pairs.length, 6);
  assert.equal(new Set(game.pairs.map((p) => p.word.toLowerCase())).size, 6);
  assert.equal(new Set(game.pairs.map((p) => p.meaning)).size, 6);
  assert.ok(game.pairs.every((p) => p.word.startsWith('word')));
  assert.equal(buildMatchGame(makePool(5)), null);
  assert.equal(buildMatchGame([]), null);
});

test('听力短篇筛选：600 词以内 + 自定义导入，按分类顺序分组', () => {
  const list = [
    { id: 'a', category: 'historic', words: 265 },
    { id: 'b', category: 'historic', words: 1354 },
    { id: 'c', category: 'presidential', words: 510 },
    { id: 'd', category: 'ted', words: 600 },
    { id: 'e', category: 'ted', words: 601 },
    { id: 'f', category: 'custom', words: 5000, custom: true },
  ];
  assert.equal(LISTENING_MAX_WORDS, 600);
  assert.deepEqual(list.filter(isListeningMaterial).map((m) => m.id), ['a', 'c', 'd', 'f']);
  assert.equal(isListeningMaterial(null), false);
  assert.equal(isListeningMaterial({ words: 0 }), false);
  const cats = [
    { id: 'inaugural', name: '就职演说' },
    { id: 'historic', name: '历史名篇' },
    { id: 'ted', name: 'TED 演讲' },
    { id: 'custom', name: '我的导入' },
  ];
  const groups = groupListeningMaterials([
    { id: 'c1', category: 'custom', words: 999 },
    { id: 't2', category: 'ted', words: 471 },
    { id: 'h1', category: 'historic', words: 265 },
    { id: 'h2', category: 'historic', words: 190 },
  ], cats);
  assert.deepEqual(groups.map((g) => [g.id, g.name, g.items.map((i) => i.id)]), [
    ['historic', '历史名篇', ['h1', 'h2']],
    ['ted', 'TED 演讲', ['t2']],
    ['custom', '我的导入', ['c1']],
  ]);
});

test('听力脚本：按段分句、中文按句配对、句数对不上时整段挂首句、保留段落序号', () => {
  const script = buildListeningScript({
    paragraphs: [
      { en: 'Hello there. How are you?', zh: '你好。你好吗？' },
      { en: 'I am fine!', zh: '' },
      { en: '', zh: '空段忽略' },
      { en: 'Dr. Smith went home. He was tired.' },
      { en: 'One. Two. Three.', zh: '一。二。' },
    ],
  });
  assert.deepEqual(script.map((s) => s.en), ['Hello there.', 'How are you?', 'I am fine!', 'Dr. Smith went home.', 'He was tired.', 'One.', 'Two.', 'Three.']);
  assert.deepEqual(script.map((s) => s.idx), [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(script.map((s) => s.paraIdx), [0, 0, 1, 3, 3, 4, 4, 4]);
  assert.deepEqual(script.map((s) => s.paraFirst), [true, false, true, true, false, true, false, false]);
  assert.equal(script[0].zh, '你好。');
  assert.equal(script[1].zh, '你好吗？');
  assert.equal(script[2].hasZh, false);
  assert.equal(script[5].zh, '一。二。', '句数不一致时整段中文只挂首句');
  assert.equal(script[6].zh, '');
  assert.equal(script[6].hasZh, false);
  assert.equal(script[7].hasZh, false);
  assert.deepEqual(splitZhSentences('他说：“走吧！”然后离开了。真的吗？'), ['他说：“走吧！”', '然后离开了。', '真的吗？']);
  assert.deepEqual(splitZhSentences(''), []);
  assert.deepEqual(buildListeningScript({ paragraphs: [] }), []);
  assert.deepEqual(buildListeningScript(null), []);
});

test('听力下一句：顺序、末尾结束、单句循环、AB 循环精确到句', () => {
  assert.equal(nextListeningIndex({ current: 0, total: 5 }), 1);
  assert.equal(nextListeningIndex({ current: 3, total: 5 }), 4);
  assert.equal(nextListeningIndex({ current: 4, total: 5 }), null);
  assert.equal(nextListeningIndex({ current: 2, total: 5, loopOne: true }), 2);
  assert.equal(nextListeningIndex({ current: 1, total: 5, loopOne: true, abStart: 0, abEnd: 3 }), 1, '单句循环优先');
  assert.equal(nextListeningIndex({ current: 0, total: 5, abStart: 1, abEnd: 3 }), 1);
  assert.equal(nextListeningIndex({ current: 1, total: 5, abStart: 1, abEnd: 3 }), 2);
  assert.equal(nextListeningIndex({ current: 2, total: 5, abStart: 1, abEnd: 3 }), 3);
  assert.equal(nextListeningIndex({ current: 3, total: 5, abStart: 1, abEnd: 3 }), 1, '到 B 回到 A');
  assert.equal(nextListeningIndex({ current: 4, total: 5, abStart: 1, abEnd: 3 }), 1);
  assert.equal(nextListeningIndex({ current: 2, total: 5, abStart: 2, abEnd: 2 }), 2, 'A=B 即单句循环');
  assert.equal(nextListeningIndex({ current: 2, total: 5, abStart: 3, abEnd: 1 }), 3, '非法 AB 忽略');
  assert.equal(nextListeningIndex({ current: 1, total: 1 }), null);
  assert.equal(nextListeningIndex({ current: 0, total: 0 }), null);
  assert.equal(clampListeningIndex(-5, 5), 0);
  assert.equal(clampListeningIndex(9, 5), 4);
  assert.equal(clampListeningIndex(3, 0), 0);
});

test('听力进度与睡眠定时辅助函数', () => {
  assert.deepEqual(sanitizeListeningProgress({ a: { idx: 3, total: 10 }, b: { idx: -2, total: 4 }, c: { idx: 9, total: 5 }, bad: { idx: 1, total: 0 }, x: 1 }), {
    a: { idx: 3, total: 10 },
    b: { idx: 0, total: 4 },
    c: { idx: 4, total: 5 },
  });
  assert.deepEqual(sanitizeListeningDone({ a: 123, b: 0, c: 'x', d: '99' }), { a: 123, d: 99 });
  assert.equal(sleepRemainingMs(1000, 400), 600);
  assert.equal(sleepRemainingMs(1000, 2000), 0);
  assert.equal(sleepRemainingMs(null, 0), 0);
  assert.equal(formatCountdown(0), '00:00');
  assert.equal(formatCountdown(61_000), '01:01');
  assert.equal(formatCountdown(900_000), '15:00');
  assert.equal(listeningProgressText({ idx: 0, total: 10 }), '');
  assert.equal(listeningProgressText({ idx: 2, total: 10 }), '听到第 3/10 句');
  assert.equal(listeningProgressText({ idx: 9, total: 10, done: true }), '已听完（共 10 句）');
  assert.equal(listeningProgressText(null), '');
  assert.deepEqual(LISTENING_RATES, [0.5, 0.7, 1, 1.25, 1.5, 2]);
  assert.deepEqual(LISTENING_SUBMODES, ['bilingual', 'en', 'blind']);
});

test('定级词库分层：四级高频 / 四级低频 / 六级 / 口语扩展，互不重复且量足够', () => {
  const bands = buildLevelBands({ cet4: CET4_WORDS, cet6: CET6_WORDS, daily: DAILY_WORDS, commonOrder: DAILY_COMMON_ORDER });
  assert.equal(bands.length, 4);
  assert.deepEqual(bands.map((b) => b.id), [1, 2, 3, 4]);
  assert.ok(bands[0].size >= 1000 && bands[1].size >= 2000 && bands[2].size >= 1000 && bands[3].size >= 800, bands.map((b) => b.size));
  assert.equal(bands[0].size + bands[1].size, new Set(CET4_WORDS.map((w) => w[0].toLowerCase())).size);
  const seen = new Set();
  for (const b of bands) {
    for (const w of b.pool) {
      const key = w.word.toLowerCase();
      assert.ok(!seen.has(key), `duplicate word ${key}`);
      seen.add(key);
      assert.ok(w.meaning, `missing meaning ${w.word}`);
      assert.ok(b.size === b.pool.length);
    }
  }
  assert.ok(bands[3].pool.every((w) => /^[a-z]+$/i.test(w.word)));
});

test('假词检测：假词都不在内置词库与 COCA 前 5000 中，拼写为纯字母', () => {
  assert.ok(LEVEL_TEST_FAKE_WORDS.length >= 24);
  assert.equal(new Set(LEVEL_TEST_FAKE_WORDS).size, LEVEL_TEST_FAKE_WORDS.length);
  const bank = new Set([
    ...CET4_WORDS.map((w) => w[0].toLowerCase()),
    ...CET6_WORDS.map((w) => w[0].toLowerCase()),
    ...DAILY_WORDS.map((w) => w[0].toLowerCase()),
    ...DAILY_COMMON_ORDER.map((w) => w.toLowerCase()),
  ]);
  for (const f of LEVEL_TEST_FAKE_WORDS) {
    assert.match(f, /^[a-z]+$/);
    assert.ok(!bank.has(f.toLowerCase()), `fake word collides: ${f}`);
  }
});

test('定级测试流程：30 题内完成、含 20% 假词、自适应升降档', () => {
  const bands = buildLevelBands({ cet4: CET4_WORDS, cet6: CET6_WORDS, daily: DAILY_WORDS, commonOrder: DAILY_COMMON_ORDER });
  const state = createLevelTest({ bands, rng: () => 0.123 });
  const askedBands = [];
  let seenSelfReal = 0;
  let seenChoice = 0;
  let seenFake = 0;
  let guard = 0;
  while (state.asked < 30) {
    const q = nextLevelQuestion(state);
    assert.ok(q, 'question should exist');
    assert.equal(nextLevelQuestion(state), q, 'same pending question returned');
    if (q.fake) seenFake += 1;
    else if (q.kind === 'self') seenSelfReal += 1;
    else {
      seenChoice += 1;
      assert.equal(q.options.length, 4);
      assert.equal(new Set(q.options).size, 4);
      assert.ok(q.options[q.answerIndex]);
      askedBands.push(q.band);
    }
    if (q.kind === 'choice') answerLevelQuestion(state, q.answerIndex);
    else if (q.fake) answerLevelQuestion(state, 'unknown');
    else answerLevelQuestion(state, 'know');
    guard += 1;
    assert.ok(guard <= 30);
  }
  assert.equal(state.asked, 30);
  assert.equal(state.history.length, 30);
  assert.equal(seenFake, 6);
  assert.equal(seenFake / 30, 0.2);
  assert.ok(seenSelfReal > 0);
  assert.ok(seenChoice > 0);
  assert.equal(nextLevelQuestion(state), null);
  assert.equal(answerLevelQuestion(state, 'know'), null);
  const r = estimateLevelResult(state);
  assert.equal(r.fakeTotal, 6);
  assert.equal(r.fakeHits, 0);
  assert.equal(r.penaltyRate, 0);
  assert.ok(r.estimate >= 6000, `estimate ${r.estimate}`);
  assert.ok(r.low < r.estimate && r.high > r.estimate);
  assert.equal(r.recommendation.bank, 'cet6');
  assert.equal(r.recommendation.level, 3);
  assert.equal(r.bandStats.length, 4);
  assert.ok(r.bandStats.every((b) => b.accuracy === null || (b.accuracy >= 0 && b.accuracy <= 1)));
  assert.ok(askedBands.includes(2) && (askedBands.includes(3) || askedBands.includes(4)), `bands ${askedBands}`);
  const rec = makeLevelTestRecord(state, new Date(2026, 11, 27, 10).getTime());
  assert.equal(rec.date, '2026-12-27');
  assert.equal(rec.estimate, r.estimate);
  assert.equal(rec.rec.bank, 'cet6');
  assert.equal(rec.bands.length, 4);
});

test('定级测试：全不认识 + 假词全选认识 → 估算触底并扣分，推荐 L1', () => {
  const bands = buildLevelBands({ cet4: CET4_WORDS, cet6: CET6_WORDS, daily: DAILY_WORDS, commonOrder: DAILY_COMMON_ORDER });
  const state = createLevelTest({ bands, rng: () => 0.77 });
  while (state.asked < 30) {
    const q = nextLevelQuestion(state);
    if (q.kind === 'choice') answerLevelQuestion(state, (q.answerIndex + 1) % 4);
    else if (q.fake) answerLevelQuestion(state, 'know');
    else answerLevelQuestion(state, 'unknown');
  }
  const r = estimateLevelResult(state);
  assert.equal(r.fakeTotal, 6);
  assert.equal(r.fakeHits, 6);
  assert.equal(r.penaltyRate, 0.25);
  assert.equal(r.estimate, 0);
  assert.ok(r.recommendation.bank === 'cet4' && r.recommendation.level === 1);
  const bandIds = state.history.filter((h) => !h.fake).map((h) => h.band);
  assert.ok(bandIds.includes(1), '连错应降到四级高频档');
});

test('定级测试：假词误判会拉低估算，且不影响自适应档位', () => {
  const bands = buildLevelBands({ cet4: CET4_WORDS, cet6: CET6_WORDS, daily: DAILY_WORDS, commonOrder: DAILY_COMMON_ORDER });
  const run = (fakeAnswer) => {
    const state = createLevelTest({ bands, rng: () => 0.33 });
    while (state.asked < 30) {
      const q = nextLevelQuestion(state);
      if (q.kind === 'choice') answerLevelQuestion(state, q.answerIndex);
      else if (q.fake) answerLevelQuestion(state, fakeAnswer);
      else answerLevelQuestion(state, 'know');
    }
    return { state, r: estimateLevelResult(state) };
  };
  const honest = run('unknown');
  const liar = run('know');
  assert.equal(honest.r.fakeHits, 0);
  assert.equal(liar.r.fakeHits, 6);
  assert.ok(liar.r.estimate < honest.r.estimate);
  assert.ok(Math.abs(liar.r.penaltyRate - 0.25) < 1e-9);
  assert.equal(liar.r.raw, honest.r.raw, '假词不改变真实题自适应档位与原始估算');
  const realBands = (s) => s.history.filter((h) => !h.fake).map((h) => h.band).join(',');
  assert.equal(realBands(liar.state), realBands(honest.state));
});

test('定级测试：题目池太小时不会崩溃', () => {
  const tinyBands = [
    { id: 1, name: 'A', pool: makePool(4).map((c, i) => ({ ...c, word: `a${i}`, meaning: `甲${i}` })), size: 4 },
    { id: 2, name: 'B', pool: makePool(4).map((c, i) => ({ ...c, word: `b${i}`, meaning: `乙${i}` })), size: 4 },
  ];
  const state = createLevelTest({ bands: tinyBands, total: 8, rng: () => 0.4, startBandId: 2 });
  let count = 0;
  let q;
  while ((q = nextLevelQuestion(state)) && count < 20) {
    answerLevelQuestion(state, q.kind === 'choice' ? q.answerIndex : 'know');
    count += 1;
  }
  assert.equal(count, 8);
  const r = estimateLevelResult(state);
  assert.ok(Number.isFinite(r.estimate));
  assert.ok(r.low <= r.estimate && r.estimate <= r.high);
});
