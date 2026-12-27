import test from 'node:test';
import assert from 'node:assert/strict';
import { SPEECHES, SPEECH_CATEGORIES, SPEECH_LICENSE, speechMetaById } from '../public/data-speeches.mjs';
import {
  CUSTOM_SPEECH_LIMIT,
  LONG_SPEECH_WORDS,
  splitSpeechParagraphs,
  isLongSpeech,
  speechDurationMin,
  makeCustomSpeech,
  filterSpeechList,
  speechReadPercent,
  nextAvailableAt,
  buildBackupSpeechPayload,
  normalizeImportedCustom,
  applyVacationToCards,
  markVacationDays,
} from '../public/speech-core.mjs';
import { clozeSentence, makeQuiz, checkQuizAnswer, QUIZ_TYPES } from '../public/quiz-core.mjs';
import { splitSentences, countWords, estimateLevel, tokenizeForLookup, lookupKey, lookupCandidates } from '../public/text-utils.mjs';
import { computeStreak, dateKey, DAY, startOfDay } from '../public/srs.mjs';
import { CET4_WORDS, CET6_WORDS } from '../public/data-cet.mjs';
import { DAILY_WORDS } from '../public/data-daily.mjs';

test('演讲索引：64 篇，id 唯一，分类与许可字段合法', () => {
  assert.ok(SPEECHES.length >= 60, `演讲只有 ${SPEECHES.length} 篇`);
  const ids = new Set();
  const catIds = new Set(SPEECH_CATEGORIES.map((c) => c.id));
  for (const m of SPEECHES) {
    assert.ok(m.id && !ids.has(m.id), `id 重复或缺失: ${m.id}`);
    ids.add(m.id);
    assert.ok(m.title && m.speaker, `${m.id} 缺标题或演讲者`);
    assert.ok(catIds.has(m.category), `${m.id} 分类非法: ${m.category}`);
    assert.ok(['A', 'B', 'C'].includes(m.license), `${m.id} 许可非法: ${m.license}`);
    assert.ok(SPEECH_LICENSE[m.license], `${m.id} 许可无说明`);
    assert.ok([1, 2, 3].includes(m.level), `${m.id} 难度非法`);
    assert.ok(m.words > 0, `${m.id} 词数非法`);
    assert.ok(Number.isInteger(m.year), `${m.id} 年份非法`);
    assert.equal(typeof m.hasZh, 'boolean', `${m.id} hasZh 不是布尔值`);
    assert.equal(typeof m.hasStructure, 'boolean', `${m.id} hasStructure 不是布尔值`);
    assert.equal(speechMetaById(m.id), m);
  }
  assert.equal(speechMetaById('no-such-id'), null);
  const cats = {};
  for (const m of SPEECHES) cats[m.category] = (cats[m.category] || 0) + 1;
  assert.equal(cats.inaugural, 21);
  assert.equal(cats.historic, 13);
  assert.equal(cats.presidential, 10);
  assert.equal(cats.ted, 10);
  assert.equal(cats.contest, 10);
  const lic = { A: 0, B: 0, C: 0 };
  for (const m of SPEECHES) lic[m.license] += 1;
  assert.deepEqual(lic, { A: 45, B: 10, C: 9 });
});

test('演讲正文：每篇文件可加载，A 层带中文，C 层仅节选 ≤300 词且无中文、有出处', async () => {
  let totalWords = 0;
  for (const m of SPEECHES) {
    const mod = await import(new URL(`../public/speeches/${m.id}.mjs`, import.meta.url).href);
    const sp = mod.default;
    assert.ok(sp && Array.isArray(sp.paragraphs) && sp.paragraphs.length > 0, `${m.id} 正文为空`);
    assert.equal(sp.meta.id, m.id, `${m.id} meta.id 不一致`);
    assert.ok(Array.isArray(sp.highlights), `${m.id} 缺 highlights`);
    for (const idx of sp.highlights) {
      assert.ok(Number.isInteger(idx) && idx >= 0 && idx < sp.paragraphs.length, `${m.id} highlight 越界: ${idx}`);
    }
    let words = 0;
    for (const p of sp.paragraphs) {
      assert.ok(typeof p.en === 'string' && /[A-Za-z]/.test(p.en), `${m.id} 有空英文段`);
      words += countWords(p.en);
      if (p.zh !== undefined) assert.ok(typeof p.zh === 'string' && /[\u4e00-\u9fff]/.test(p.zh), `${m.id} 中文段非法`);
    }
    totalWords += words;
    if (m.license === 'A') {
      assert.equal(m.hasZh, true, `${m.id} A 层应有中文`);
      assert.ok(sp.paragraphs.every((p) => p.zh), `${m.id} A 层有段落缺中文`);
      assert.equal(m.excerptOnly, false);
    }
    if (m.license === 'B') {
      assert.equal(m.category, 'ted', `${m.id} B 层应仅用于 TED`);
      assert.equal(m.hasZh, false, `${m.id} TED 不提供中文翻译`);
      assert.ok(sp.paragraphs.every((p) => !p.zh), `${m.id} TED 段落不应含中文`);
    }
    if (m.license === 'C') {
      assert.equal(m.excerptOnly, true, `${m.id} C 层应标节选`);
      assert.equal(m.hasZh, false, `${m.id} C 层不应有中文`);
      assert.ok(sp.paragraphs.every((p) => !p.zh), `${m.id} C 层段落不应含中文`);
      assert.ok(words <= 300, `${m.id} C 层节选 ${words} 词，超过 300 词上限`);
      assert.match(m.source || '', /^https?:\/\//, `${m.id} C 层缺出处链接`);
    }
    if (m.category === 'contest') {
      assert.equal(m.license, 'A');
      assert.equal(m.hasStructure, true);
      assert.ok(typeof sp.prompt === 'string' && sp.prompt.length > 10, `${m.id} 范文缺赛题提示`);
      for (const key of ['hook', 'argument', 'evidence', 'closing']) {
        assert.ok(typeof sp.structure?.[key] === 'string' && sp.structure[key], `${m.id} 结构缺 ${key}`);
      }
      assert.ok(Array.isArray(sp.patterns) && sp.patterns.length >= 5, `${m.id} 可借鉴句型不足 5 条`);
      for (const pt of sp.patterns) {
        assert.ok(pt.en && /[\u4e00-\u9fff]/.test(pt.zh || ''), `${m.id} 句型缺中英对照`);
      }
      assert.ok(m.words >= 400 && m.words <= 650, `${m.id} 范文词数 ${m.words} 不在 400–650`);
    }
  }
  assert.ok(totalWords >= 80000, `总词数只有 ${totalWords}`);
});

test('段落拆分与长度工具', () => {
  assert.deepEqual(splitSpeechParagraphs('  Hello world.\n\nSecond para.\n  '), ['Hello world.', 'Second para.']);
  assert.deepEqual(splitSpeechParagraphs('Line one.\nLine two.\n\nLine three.'), ['Line one. Line two.', 'Line three.']);
  assert.deepEqual(splitSpeechParagraphs('Line one.\nLine two.'), ['Line one.', 'Line two.']);
  assert.deepEqual(splitSpeechParagraphs(''), []);
  assert.deepEqual(splitSpeechParagraphs('   \n\n  '), []);
  assert.equal(isLongSpeech(LONG_SPEECH_WORDS), false);
  assert.equal(isLongSpeech(LONG_SPEECH_WORDS + 1), true);
  assert.equal(speechDurationMin(0), 0);
  assert.equal(speechDurationMin(130), 1);
  assert.equal(speechDurationMin(1300), 10);
});

test('筛选与排序：分类 / 难度 / 关键字 / 自定义 / 排序', () => {
  const contest = filterSpeechList(SPEECHES, { category: 'contest' });
  assert.equal(contest.length, 10);
  assert.ok(contest.every((s) => s.category === 'contest'));
  const lv1 = filterSpeechList(SPEECHES, { level: '1' });
  assert.ok(lv1.length > 0 && lv1.every((s) => s.level === 1));
  const kw = filterSpeechList(SPEECHES, { q: 'lincoln' });
  assert.ok(kw.length >= 1 && kw.every((s) => /lincoln/i.test(`${s.title} ${s.speaker}`)));
  const byRec = filterSpeechList(SPEECHES, { sort: 'rec' });
  for (let i = 1; i < byRec.length; i += 1) assert.ok((byRec[i - 1].rank ?? 500) <= (byRec[i].rank ?? 500));
  const byYear = filterSpeechList(SPEECHES, { sort: 'year' });
  for (let i = 1; i < byYear.length; i += 1) assert.ok(byYear[i - 1].year >= byYear[i].year);
  const byWords = filterSpeechList(SPEECHES, { sort: 'words' });
  for (let i = 1; i < byWords.length; i += 1) assert.ok(byWords[i - 1].words <= byWords[i].words);
  const custom = { id: 'custom-x', title: 'My Speech', titleZh: '', speaker: 'Me', speakerZh: '', category: 'custom', level: 2, words: 20, year: 0, rank: 900 };
  const withCustom = filterSpeechList(SPEECHES, { custom: [custom] });
  assert.equal(withCustom.length, SPEECHES.length + 1);
  assert.equal(filterSpeechList(SPEECHES, { category: 'custom', custom: [custom] }).length, 1);
  assert.equal(filterSpeechList(SPEECHES, { q: 'my speech', custom: [custom] }).length, 1);
});

test('阅读进度百分比', () => {
  assert.equal(speechReadPercent(0, 10), 0);
  assert.equal(speechReadPercent(8, 10), 80);
  assert.equal(speechReadPercent(4, 5), 80);
  assert.equal(speechReadPercent(20, 10), 100);
  assert.equal(speechReadPercent(3, 0), 0);
});

test('自定义导入：校验、自动估算难度、30KB 上限、中文段落对应', () => {
  assert.equal(CUSTOM_SPEECH_LIMIT, 30 * 1024);
  const ok = makeCustomSpeech({
    title: ' My Talk ',
    speaker: ' Alice ',
    text: 'Hello everyone. Today I want to share an idea.\n\nThis is the second paragraph of my talk.',
    zhText: '大家好。今天我想分享一个想法。\n\n这是我演讲的第二段。',
    level: 1,
  }, 1700000000000);
  assert.equal(ok.ok, true);
  assert.equal(ok.speech.meta.title, 'My Talk');
  assert.equal(ok.speech.meta.speaker, 'Alice');
  assert.equal(ok.speech.meta.category, 'custom');
  assert.equal(ok.speech.meta.license, 'A');
  assert.equal(ok.speech.meta.custom, true);
  assert.equal(ok.speech.meta.hasZh, true);
  assert.equal(ok.speech.paragraphs.length, 2);
  assert.equal(ok.speech.paragraphs[0].zh, '大家好。今天我想分享一个想法。');
  assert.ok(ok.bytes < CUSTOM_SPEECH_LIMIT);
  assert.deepEqual(ok.speech.highlights, [0, 1]);

  const autoLevel = makeCustomSpeech({ title: 'T', speaker: 'S', text: 'Hi. Bye.' });
  assert.equal(autoLevel.ok, true);
  assert.ok([1, 2, 3].includes(autoLevel.speech.meta.level));
  assert.equal(autoLevel.speech.meta.hasZh, false);
  assert.equal(autoLevel.speech.paragraphs[0].zh, undefined);

  assert.equal(makeCustomSpeech({ title: 'T', speaker: 'S', text: '   ' }).ok, false);
  const mismatch = makeCustomSpeech({ title: 'T', speaker: 'S', text: 'One.\n\nTwo.', zhText: '只有一段' });
  assert.equal(mismatch.ok, false);
  assert.match(mismatch.error, /对应/);

  const huge = makeCustomSpeech({ title: 'T', speaker: 'S', text: 'word '.repeat(9000) });
  assert.equal(huge.ok, false);
  assert.match(huge.error, /30KB/);
});

test('自定义导入归一化：拒绝 C 层与脏数据，去重、限长', () => {
  const good = makeCustomSpeech({ title: 'Keep', speaker: 'Me', text: 'One two three.\n\nFour five six.' }).speech;
  const cLayer = { ...structuredClone(good), meta: { ...good.meta, id: 'c-evil', license: 'C' } };
  assert.equal(normalizeImportedCustom([good, cLayer, good, null, { meta: { id: 'x', category: 'historic' }, paragraphs: [{ en: 'Hi.' }] }, { meta: { id: 'y', category: 'custom' }, paragraphs: [] }]).length, 1);
  assert.notEqual(normalizeImportedCustom([]).length, 1);
  assert.deepEqual(normalizeImportedCustom(null), []);
});

test('备份载荷：包含自定义导入与收藏，排除 C 层节选正文', () => {
  const good = makeCustomSpeech({ title: 'Keep', speaker: 'Me', text: 'One two three.' }).speech;
  const cLayer = { ...structuredClone(good), meta: { ...good.meta, id: 'c-1', license: 'C' } };
  const payload = buildBackupSpeechPayload({ customSpeeches: [good, cLayer], favorites: [{ id: 'gettysburg-1863', idx: 0, extra: 'x' }] });
  assert.equal(payload.custom.length, 1);
  assert.equal(payload.custom[0].meta.id, good.meta.id);
  assert.equal(payload.custom[0].paragraphs[0].en, 'One two three.');
  assert.deepEqual(payload.favorites, [{ id: 'gettysburg-1863', idx: 0 }]);
  const json = JSON.stringify(payload);
  assert.ok(!json.includes('"c-1"'));
});

test('点词加入生词本：默认次日才进入新词队列', () => {
  const noon = new Date(2026, 11, 27, 12, 0, 0).getTime();
  const at = nextAvailableAt(noon);
  assert.equal(at, startOfDay(noon) + DAY);
  assert.ok(at > noon);
  assert.equal(dateKey(at), '2026-12-28');
});

test('假期模式：只顺延已学词，标记休假日记，连续天数跳过休假', () => {
  const now = new Date(2026, 11, 27, 10, 0, 0).getTime();
  const cards = [
    { id: 'new', introduced: false, due: now - DAY },
    { id: 'learned', introduced: true, due: now - 1000 },
    { id: 'unlocked', unlocked: { cet4: 1 }, due: now - DAY },
  ];
  const out = applyVacationToCards(cards, now, 3);
  assert.equal(out[0].due, cards[0].due);
  assert.equal(out[1].due, now + 3 * DAY);
  assert.equal(out[2].due, now + 3 * DAY);
  assert.notEqual(out, cards);
  assert.equal(cards[1].due, now - 1000);

  const daily = {};
  markVacationDays(daily, now, 3);
  assert.equal(daily['2026-12-27'].vacation, true);
  assert.equal(daily['2026-12-28'].vacation, true);
  assert.equal(daily['2026-12-29'].vacation, true);
  assert.equal(daily['2026-12-30'], undefined);

  const streakDaily = {
    '2026-12-25': { reviewByBank: { cet4: 5 } },
    '2026-12-26': { vacation: true },
    '2026-12-27': { vacation: true },
  };
  assert.equal(computeStreak(streakDaily, now), 1);
  streakDaily['2026-12-28'] = { speechSeconds: 60 };
  assert.equal(computeStreak(streakDaily, new Date(2026, 11, 28, 9).getTime()), 2);
  assert.equal(computeStreak({ '2026-12-28': { reviewByBank: {} } }, new Date(2026, 11, 28, 9).getTime()), 0);
});

test('混合题型：五种题型结构合法、答案判定正确', () => {
  assert.deepEqual(Object.keys(QUIZ_TYPES).sort(), ['cloze', 'listen', 'meaning', 'spelling', 'word']);
  assert.equal(clozeSentence('She tried to abandon the plan.', 'abandon'), 'She tried to _____ the plan.');
  assert.equal(clozeSentence('No match here.', 'abandon'), null);
  assert.equal(clozeSentence('abandonment', 'abandon'), null);
  const pool = [
    { id: 'a', word: 'abandon', meaning: 'v. 放弃', phonetic: '/əˈbændən/' },
    { id: 'b', word: 'benefit', meaning: 'n. 好处' },
    { id: 'c', word: 'capable', meaning: 'adj. 有能力的' },
    { id: 'd', word: 'decline', meaning: 'v. 下降' },
    { id: 'e', word: 'eager', meaning: 'adj. 渴望的' },
  ];
  const seen = new Set();
  let clozeSeen = false;
  for (let reps = 0; reps < 40; reps += 1) {
    const card = { ...pool[0], reps, id: 'card-a' };
    const q = makeQuiz({ card, examples: [['We must abandon the old habit.', '我们必须放弃旧习惯。']], pool, rng: () => 0.42 });
    seen.add(q.type);
    assert.ok(q.type in QUIZ_TYPES);
    assert.equal(q.cardId, 'card-a');
    if (q.type === 'meaning' || q.type === 'word' || q.type === 'listen') {
      assert.equal(q.options.length, 4);
      assert.ok(q.answerIndex >= 0 && q.answerIndex < 4);
      if (q.type === 'listen') {
        assert.equal(q.prompt, '听发音，选出正确释义');
        assert.equal(q.options[q.answerIndex].meaning, 'v. 放弃');
        assert.equal(new Set(q.options.map((o) => o.meaning)).size, 4);
      } else {
        assert.equal(q.options[q.answerIndex].word, 'abandon');
      }
      assert.ok(checkQuizAnswer(q, q.answerIndex));
      assert.ok(!checkQuizAnswer(q, (q.answerIndex + 1) % 4));
    } else if (q.type === 'spelling') {
      assert.equal(q.answer, 'abandon');
      assert.ok(checkQuizAnswer(q, ' Abandon '));
      assert.ok(checkQuizAnswer(q, 'abandon'));
      assert.ok(!checkQuizAnswer(q, 'abandn'));
    } else {
      clozeSeen = true;
      assert.equal(q.answer, 'abandon');
      assert.match(q.prompt, /_____/);
      assert.ok(checkQuizAnswer(q, 'abandon'));
    }
  }
  assert.deepEqual([...seen].sort(), ['cloze', 'listen', 'meaning', 'spelling', 'word']);
  assert.ok(clozeSeen);
  const tiny = makeQuiz({ card: pool[0], examples: [], pool: [pool[0]], rng: () => 0.1 });
  assert.equal(tiny.type, 'spelling');
  assert.equal(checkQuizAnswer(null, 0), false);
});

test('文本工具：分句、词数、难度估算、查词候选', () => {
  assert.deepEqual(splitSentences('I said no. Then I left! Really?'), ['I said no.', 'Then I left!', 'Really?']);
  assert.deepEqual(splitSentences('Dr. Smith went home. He was tired.'), ['Dr. Smith went home.', 'He was tired.']);
  assert.deepEqual(splitSentences('It costs 3.5 dollars. OK.'), ['It costs 3.5 dollars.', 'OK.']);
  assert.equal(countWords(' one two  three '), 3);
  assert.equal(estimateLevel('Short one. Short two.'), 1);
  assert.equal(estimateLevel('This sentence is deliberately written with about twelve or more words today easily. Another sentence also contains roughly twelve or more words right here too.'), 2);
  assert.equal(estimateLevel('This is a very long academic sentence that stretches across many words in order to exceed twenty words easily in total length today. Another equally long sentence follows here with many extra descriptive words attached to the main clause to keep the average high.'), 3);
  assert.equal(lookupKey("  Don't! "), "don't");
  const cands = lookupCandidates('studies');
  assert.ok(cands.includes('studies') && cands.includes('study'));
  assert.ok(lookupCandidates("don't").includes('do'));
  assert.ok(lookupCandidates('running').includes('run'));
  assert.ok(lookupCandidates('').length === 0);
  const toks = tokenizeForLookup("Hello, don't stop!");
  assert.deepEqual(toks.filter((t) => t.word).map((t) => t.key), ['hello', "don't", 'stop']);
});

test('音标清洗：四六级 / 日常词库不含错字 ә 和 ∫', async () => {
  for (const [label, rows] of [['CET4', CET4_WORDS], ['CET6', CET6_WORDS], ['DAILY', DAILY_WORDS]]) {
    const bad = rows.filter((r) => /[ә∫]/.test(r[1])).map((r) => `${r[0]} ${r[1]}`);
    assert.deepEqual(bad.slice(0, 5), [], `${label} 有 ${bad.length} 处错字音标`);
  }
});
