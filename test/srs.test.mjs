import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MINUTE,
  DAY,
  BOX_INTERVALS,
  MAX_BOX,
  newCard,
  gradeCard,
  dueCards,
  countMastered,
  normalizeTokens,
  diffWords,
  dateKey,
  startOfDay,
  computeStreak,
  projectDueOverflowDay,
  projectBankPlan,
  memoryStrength,
  memoryLabel,
  dueForecast,
} from '../public/srs.mjs';

const T0 = Date.UTC(2026, 11, 26, 12, 0, 0);

test('新卡片立即到期，box 为 0', () => {
  const c = newCard({ word: ' abandon ', meaning: ' v. 放弃 ' }, T0);
  assert.equal(c.word, 'abandon');
  assert.equal(c.box, 0);
  assert.equal(c.due, T0);
  assert.equal(c.reps, 0);
  assert.deepEqual(dueCards([c], T0).map((x) => x.id), [c.id]);
});

test('新卡片默认归入我的词库，可指定所属词库', () => {
  assert.deepEqual(newCard({ word: 'w', meaning: 'm' }, T0).banks, ['mine']);
  assert.deepEqual(newCard({ word: 'w', meaning: 'm', banks: ['cet4', 'cet6'] }, T0).banks, ['cet4', 'cet6']);
});

test('记得：box 逐级上升，间隔按阶梯拉长', () => {
  let c = newCard({ word: 'w', meaning: 'm' }, T0);
  const gaps = [1 * DAY, 2 * DAY, 4 * DAY, 7 * DAY, 15 * DAY, 30 * DAY];
  let now = T0;
  for (const gap of gaps) {
    c = gradeCard(c, 'good', now);
    assert.equal(c.due - now, gap);
    now = c.due;
  }
  assert.equal(c.box, MAX_BOX);
});

test('记得：box 封顶在 MAX_BOX', () => {
  const c = { ...newCard({ word: 'w', meaning: 'm' }, T0), box: MAX_BOX };
  const r = gradeCard(c, 'good', T0);
  assert.equal(r.box, MAX_BOX);
  assert.equal(r.due - T0, BOX_INTERVALS[MAX_BOX]);
});

test('忘了：打回 box 0，1 分钟后重来，lapses+1', () => {
  const c = { ...newCard({ word: 'w', meaning: 'm' }, T0), box: 3, reps: 5, lapses: 1 };
  const r = gradeCard(c, 'again', T0);
  assert.equal(r.box, 0);
  assert.equal(r.due - T0, MINUTE);
  assert.equal(r.lapses, 2);
  assert.equal(r.reps, 6);
  assert.equal(r.lastReviewAt, T0);
});

test('模糊：新卡保持 box 0，10 分钟后再看', () => {
  const c = newCard({ word: 'w', meaning: 'm' }, T0);
  const r = gradeCard(c, 'hard', T0);
  assert.equal(r.box, 0);
  assert.equal(r.due - T0, BOX_INTERVALS[0]);
  assert.equal(r.lapses, 0);
});

test('模糊：老卡间隔减半，box 不变', () => {
  const c = { ...newCard({ word: 'w', meaning: 'm' }, T0), box: 3 };
  const r = gradeCard(c, 'hard', T0);
  assert.equal(r.box, 3);
  assert.equal(r.due - T0, 2 * DAY);
});

test('未知评分等级直接报错', () => {
  const c = newCard({ word: 'w', meaning: 'm' }, T0);
  assert.throws(() => gradeCard(c, 'easy', T0), /unknown grade/);
});

test('到期队列：过滤未到期，按到期时间升序', () => {
  const mk = (id, due) => ({ ...newCard({ word: id, meaning: 'm' }, T0), id, due });
  const list = [mk('a', T0 - 1000), mk('b', T0 + 1000), mk('c', T0 - 5000)];
  assert.deepEqual(dueCards(list, T0).map((x) => x.id), ['c', 'a']);
});

test('已掌握计数：box >= 4', () => {
  const mk = (box) => ({ ...newCard({ word: String(box), meaning: 'm' }, T0), box });
  assert.equal(countMastered([mk(0), mk(3), mk(4), mk(6)]), 2);
});

test('normalizeTokens：大小写、标点、空白、弯引号', () => {
  assert.deepEqual(normalizeTokens("  Hello,   WORLD!  It’s  o'clock. "), ['hello', 'world', "it's", "o'clock"]);
});

test('diffWords：完全一致得满分（忽略大小写和标点）', () => {
  const r = diffWords('The weather is nice today.', 'the weather is nice today');
  assert.equal(r.score, 1);
  assert.equal(r.matched, 5);
  assert.ok(r.ops.every((op) => op.type === 'ok'));
});

test('diffWords：漏词和多写的词都能标出来', () => {
  const r = diffWords('Could you send me the report by Friday?', 'Could you send the report Friday');
  assert.equal(r.total, 8);
  assert.equal(r.matched, 6);
  assert.equal(r.score, 6 / 8);
  assert.deepEqual(
    r.ops.filter((o) => o.type === 'missing').map((o) => o.word),
    ['me', 'by'],
  );
  assert.equal(r.ops.filter((o) => o.type === 'extra').length, 0);
});

test('diffWords：多写的词标为 extra', () => {
  const r = diffWords('I like apples', 'I really like green apples');
  assert.deepEqual(
    r.ops.filter((o) => o.type === 'extra').map((o) => o.word),
    ['really', 'green'],
  );
  assert.equal(r.matched, 3);
  assert.equal(r.extra, 2);
  assert.equal(r.score, 1);
});

test('diffWords：全错得 0 分；空输入全部标记为漏词', () => {
  const r = diffWords('I like apples', 'hello world');
  assert.equal(r.matched, 0);
  assert.equal(r.score, 0);
  assert.ok(r.ops.every((o) => o.type !== 'ok'));
  const r2 = diffWords('I like apples', '');
  assert.equal(r2.score, 0);
  assert.ok(r2.ops.every((o) => o.type === 'missing'));
});

test('新卡片默认未引入（不进入复习队列，等待每日分批解锁）', () => {
  const c = newCard({ word: 'w', meaning: 'm' }, T0);
  assert.equal(c.introduced, false);
  assert.equal(c.introducedAt, null);
});

test('dateKey / startOfDay 使用本地日期', () => {
  const ts = new Date(2026, 11, 26, 23, 30, 0).getTime();
  assert.equal(dateKey(ts), '2026-12-26');
  assert.equal(dateKey(startOfDay(ts) - 1), '2026-12-25');
  assert.equal(new Date(startOfDay(ts)).getHours(), 0);
});

test('computeStreak：连续 3 天为 3，断一天后归零，今天还没学但昨天学了仍连续', () => {
  const day = (y, m, d, h = 12) => new Date(y, m - 1, d, h, 0, 0).getTime();
  const active = { reviewByBank: { cet4: 1 }, dictDone: 0, shadowDone: 0 };
  const now = day(2026, 12, 26);
  const daily = {
    [dateKey(day(2026, 12, 24))]: active,
    [dateKey(day(2026, 12, 25))]: active,
    [dateKey(now)]: active,
  };
  assert.equal(computeStreak(daily, now), 3);
  assert.equal(computeStreak(daily, day(2026, 12, 27)), 3, '今天没学但昨天学了，连续天数保留');
  assert.equal(computeStreak(daily, day(2026, 12, 29)), 0, '断一天后归零');

  const withDict = {
    [dateKey(day(2026, 12, 25))]: { reviewByBank: {}, dictDone: 1, shadowDone: 0 },
    [dateKey(now)]: { reviewByBank: {}, dictDone: 0, shadowDone: 2 },
  };
  assert.equal(computeStreak(withDict, now), 2, '听写 / 跟读也算打卡');

  const empty = { [dateKey(now)]: { reviewByBank: { cet4: 0 }, dictDone: 0, shadowDone: 0 } };
  assert.equal(computeStreak(empty, now), 0, '只有空记录不算打卡');
  assert.equal(computeStreak({}, now), 0);
});

test('到期溢出预测：新词超过复习上限一半时能估算第几天超限', () => {
  assert.equal(projectDueOverflowDay({ cards: [], now: T0, newPerDay: 200, reviewLimit: 100, unlearnedCount: 5000 }), 1);
  assert.equal(projectDueOverflowDay({ cards: [], now: T0, newPerDay: 60, reviewLimit: 100, unlearnedCount: 5000 }), 3);
  assert.equal(projectDueOverflowDay({ cards: [], now: T0, newPerDay: 20, reviewLimit: 100, unlearnedCount: 5000 }), 59);
  assert.equal(projectDueOverflowDay({ cards: [], now: T0, newPerDay: 0, reviewLimit: 100 }), null);
  assert.equal(projectDueOverflowDay({ cards: [], now: T0, newPerDay: 20, reviewLimit: 0 }), null);
  assert.equal(projectDueOverflowDay({ cards: [], now: T0, newPerDay: 100, reviewLimit: 50, maxDays: 5 }), 1);
  const dueNow = Array.from({ length: 400 }, () => ({ box: 3, due: T0 - 1000 }));
  assert.equal(projectDueOverflowDay({ cards: dueNow, now: T0, newPerDay: 20, reviewLimit: 100, unlearnedCount: 0 }), 7);
});

test('词书计划：按每日新词上限算剩余天数与学完日期，改额度即时变化', () => {
  const now = new Date(2026, 11, 27, 10, 0, 0).getTime();
  const p20 = projectBankPlan({ total: 4540, introduced: 20, mastered: 3, newPerDay: 20, now });
  assert.equal(p20.remaining, 4520);
  assert.equal(p20.daysLeft, 226);
  assert.equal(p20.finishAt, startOfDay(now) + 226 * DAY);
  assert.equal(p20.finishKey, dateKey(startOfDay(now) + 226 * DAY));
  assert.equal(p20.mastered, 3);
  const p40 = projectBankPlan({ total: 4540, introduced: 20, newPerDay: 40, now });
  assert.equal(p40.daysLeft, 113);
  assert.ok(p40.finishAt < p20.finishAt);
  const done = projectBankPlan({ total: 100, introduced: 100, newPerDay: 20, now });
  assert.equal(done.daysLeft, 0);
  assert.equal(done.finishKey, dateKey(now));
  const zero = projectBankPlan({ total: 100, introduced: 10, newPerDay: 0, now });
  assert.equal(zero.daysLeft, null);
  assert.equal(zero.finishAt, null);
  assert.equal(zero.finishKey, '');
  const back = projectBankPlan({ total: 100, introduced: 100, dueCount: 250, reviewLimit: 100, now });
  assert.equal(back.backlogCount, 250);
  assert.equal(back.backlogDays, 3);
  assert.equal(projectBankPlan({ total: 100, introduced: 100, dueCount: 10, reviewLimit: 0, now }).backlogDays, null);
});

test('记忆强度：新词 0，box 越高越强，超期与遗忘会衰减，范围 0–100', () => {
  assert.equal(memoryStrength(null, T0), 0);
  const base = newCard({ word: 'w', meaning: 'm' }, T0);
  assert.equal(memoryStrength(base, T0), 0);
  assert.equal(memoryLabel(0), '新词');
  const mk = (box, age, lapses = 0) => ({
    introduced: true,
    box,
    lapses,
    lastReviewAt: T0 - age,
  });
  const s2 = memoryStrength(mk(2, 1000), T0);
  const s4 = memoryStrength(mk(4, 1000), T0);
  const s6 = memoryStrength(mk(6, 1000), T0);
  assert.ok(s2 < s4 && s4 < s6, `${s2} < ${s4} < ${s6}`);
  assert.equal(s4, 75);
  assert.equal(s6, 100);
  assert.equal(memoryStrength(mk(4, BOX_INTERVALS[4] + BOX_INTERVALS[4]), T0), Math.round(75 * 0.65));
  assert.equal(memoryStrength(mk(4, BOX_INTERVALS[4] * 20), T0), 15);
  assert.equal(memoryStrength(mk(4, 1000, 2), T0), 67);
  assert.equal(memoryStrength(mk(4, 1000, 99), T0), 55);
  assert.equal(memoryStrength({ ...mk(6, 1000), reps: 9, introduced: false }, T0), 0);
  assert.ok(memoryLabel(60) === '牢固' && memoryLabel(30) === '薄弱' && memoryLabel(80) === '精通' && memoryLabel(50) === '一般');
});

test('未来 7 天到期预测：过期/今天归第 0 天，按天分桶，跳过挂起与未学', () => {
  const mk = (due, extra = {}) => ({ introduced: true, due, ...extra });
  const now = new Date(2026, 11, 27, 10, 0, 0).getTime();
  const start = startOfDay(now);
  const cards = [
    mk(start - 3 * DAY),
    mk(start + 1000),
    mk(start + 1 * DAY + 1000),
    mk(start + 1 * DAY + 2000),
    mk(start + 6 * DAY + 1000),
    mk(start + 7 * DAY + 1000),
    mk(start + 2 * DAY, { suspended: true }),
    mk(start + 2 * DAY, { introduced: false }),
  ];
  const f = dueForecast(cards, now, 7);
  assert.equal(f.length, 7);
  assert.deepEqual(f.map((x) => x.count), [2, 2, 0, 0, 0, 0, 1]);
  assert.equal(f[0].label, '今天');
  assert.equal(f[1].label, '明天');
  assert.equal(f[0].date, dateKey(start));
  assert.deepEqual(dueForecast([], now, 3).map((x) => x.count), [0, 0, 0]);
});

test('computeStreak：听完一篇听力也算当天打卡', () => {
  const day = (y, m, d) => new Date(y, m - 1, d, 12).getTime();
  const now = day(2026, 12, 27);
  const daily = {
    [dateKey(day(2026, 12, 26))]: { reviewByBank: {}, dictDone: 0, shadowDone: 0, listenDone: 1 },
    [dateKey(now)]: { reviewByBank: {}, dictDone: 0, shadowDone: 0, listenDone: 0 },
  };
  assert.equal(computeStreak(daily, now), 1);
});
