export const MINUTE = 60_000;
export const DAY = 24 * 60 * MINUTE;

export const BOX_INTERVALS = [
  10 * MINUTE,
  1 * DAY,
  2 * DAY,
  4 * DAY,
  7 * DAY,
  15 * DAY,
  30 * DAY,
];
export const MAX_BOX = BOX_INTERVALS.length - 1;
export const MASTERED_BOX = 4;

export function newCard({ word, meaning, phonetic = '', example = '', banks = ['mine'] }, now = Date.now()) {
  return {
    id: `${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    word: word.trim(),
    meaning: meaning.trim(),
    phonetic: phonetic.trim(),
    example: example.trim(),
    banks: [...banks],
    introduced: false,
    introducedAt: null,
    box: 0,
    due: now,
    lapses: 0,
    reps: 0,
    createdAt: now,
    lastReviewAt: null,
  };
}

export function dateKey(ts = Date.now()) {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function startOfDay(ts = Date.now()) {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function dayActive(rec) {
  if (!rec) return false;
  if (rec.dictDone > 0 || rec.shadowDone > 0 || rec.listenDone > 0 || rec.speechSeconds > 0) return true;
  return !!(rec.reviewByBank && Object.values(rec.reviewByBank).some((n) => n > 0));
}

function dayVacation(rec) {
  return !!(rec && rec.vacation === true);
}

export function computeStreak(daily, now = Date.now()) {
  const d = new Date(startOfDay(now));
  if (!dayActive(daily[dateKey(d.getTime())])) d.setDate(d.getDate() - 1);
  let streak = 0;
  while (true) {
    const rec = daily[dateKey(d.getTime())];
    if (dayActive(rec)) {
      streak += 1;
    } else if (!dayVacation(rec)) {
      break;
    }
    d.setDate(d.getDate() - 1);
  }
  return streak;
}

export function gradeCard(card, result, now = Date.now()) {
  if (!['again', 'hard', 'good'].includes(result)) {
    throw new Error(`unknown grade: ${result}`);
  }
  let box = card.box;
  let due;
  if (result === 'again') {
    box = 0;
    due = now + MINUTE;
  } else if (result === 'hard') {
    const interval = box === 0 ? BOX_INTERVALS[0] : Math.max(BOX_INTERVALS[0], Math.round(BOX_INTERVALS[box] / 2));
    due = now + interval;
  } else {
    box = Math.min(box + 1, MAX_BOX);
    due = now + BOX_INTERVALS[box];
  }
  return {
    ...card,
    box,
    due,
    lapses: result === 'again' ? card.lapses + 1 : card.lapses,
    reps: card.reps + 1,
    lastReviewAt: now,
  };
}

export function dueCards(cards, now = Date.now()) {
  return cards.filter((c) => c.due <= now).sort((a, b) => a.due - b.due);
}

export function countMastered(cards) {
  return cards.filter((c) => c.box >= MASTERED_BOX).length;
}

export function normalizeTokens(text) {
  return text
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[^a-z0-9'\s]/g, ' ')
    .replace(/'+/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
}

export function diffWords(expected, actual) {
  const a = Array.isArray(expected) ? expected : normalizeTokens(expected);
  const b = Array.isArray(actual) ? actual : normalizeTokens(actual);
  const n = a.length;
  const m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const ops = [];
  let i = 0;
  let j = 0;
  let matched = 0;
  let extra = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      ops.push({ type: 'ok', word: a[i] });
      matched++;
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ type: 'missing', word: a[i] });
      i++;
    } else {
      ops.push({ type: 'extra', word: b[j] });
      extra++;
      j++;
    }
  }
  while (i < n) ops.push({ type: 'missing', word: a[i++] });
  while (j < m) {
    ops.push({ type: 'extra', word: b[j++] });
    extra++;
  }
  return { ops, matched, extra, total: n, score: n === 0 ? 1 : matched / n };
}

// 估算“按当前设置，约多少天后每日到期量会超过复习上限”。
// 简化模型：每天按 newPerDay 解锁新词并评为“记得”，所有到期卡当天复习完并评为“记得”。
// cards: [{ box, due }]（已解锁且今天之前加入的卡片）；unlearnedCount: 还能解锁的新词总数。
export function projectDueOverflowDay({
  cards = [],
  now = Date.now(),
  newPerDay = 20,
  reviewLimit = 100,
  unlearnedCount = Infinity,
  maxDays = 90,
} = {}) {
  if (!(reviewLimit > 0) || !(newPerDay > 0) || !(maxDays > 0)) return null;
  const start = startOfDay(now);
  const dayOf = (ts) => Math.round((startOfDay(ts) - start) / DAY);
  const schedule = new Map();
  const add = (day, box, n = 1) => {
    if (day < 1 || day > maxDays || n <= 0) return;
    if (!schedule.has(day)) schedule.set(day, new Map());
    const m = schedule.get(day);
    m.set(box, (m.get(box) || 0) + n);
  };
  for (const c of cards) {
    const box = Math.max(0, Math.min(MAX_BOX, Math.trunc(Number(c.box) || 0)));
    const day = dayOf(c.due);
    if (day <= 0) {
      const nextBox = Math.min(box + 1, MAX_BOX);
      add(dayOf(now + BOX_INTERVALS[nextBox]), nextBox);
    } else {
      add(day, box);
    }
  }
  let remaining = Number.isFinite(unlearnedCount) ? Math.max(0, Math.floor(unlearnedCount)) : newPerDay * (maxDays + 1);
  for (let d = 0; d < maxDays; d += 1) {
    const n = Math.min(newPerDay, remaining);
    remaining -= n;
    add(d + 1, 1, n);
  }
  for (let d = 1; d <= maxDays; d += 1) {
    const bucket = schedule.get(d);
    if (!bucket) continue;
    let total = 0;
    for (const n of bucket.values()) total += n;
    if (total > reviewLimit) return d;
    for (const [box, n] of bucket) {
      const nextBox = Math.min(box + 1, MAX_BOX);
      const gapDays = Math.max(1, Math.round(BOX_INTERVALS[nextBox] / DAY));
      add(d + gapDays, nextBox, n);
    }
  }
  return null;
}

// 词书完成计划：按每天新词上限估算剩余天数与预计学完日期；积压按每天复习上限估算消化天数。
export function projectBankPlan({
  total = 0,
  introduced = 0,
  mastered = 0,
  dueCount = 0,
  newPerDay = 20,
  reviewLimit = 0,
  now = Date.now(),
} = {}) {
  const totalN = Math.max(0, Math.trunc(Number(total) || 0));
  const introducedN = Math.min(totalN, Math.max(0, Math.trunc(Number(introduced) || 0)));
  const remaining = Math.max(0, totalN - introducedN);
  const perDay = Math.max(0, Math.trunc(Number(newPerDay) || 0));
  const backlogCount = Math.max(0, Math.trunc(Number(dueCount) || 0));
  const reviewPerDay = Math.max(0, Math.trunc(Number(reviewLimit) || 0));
  let daysLeft = null;
  let finishAt = null;
  if (remaining === 0) {
    daysLeft = 0;
    finishAt = startOfDay(now);
  } else if (perDay > 0) {
    daysLeft = Math.ceil(remaining / perDay);
    finishAt = startOfDay(now) + daysLeft * DAY;
  }
  let backlogDays = 0;
  if (backlogCount > 0) backlogDays = reviewPerDay > 0 ? Math.ceil(backlogCount / reviewPerDay) : null;
  return {
    total: totalN,
    introduced: introducedN,
    remaining,
    mastered: Math.max(0, Math.trunc(Number(mastered) || 0)),
    newPerDay: perDay,
    daysLeft,
    finishAt,
    finishKey: finishAt === null ? '' : dateKey(finishAt),
    backlogCount,
    reviewPerDay,
    backlogDays,
  };
}

const STRENGTH_BASE = [15, 30, 45, 60, 75, 90, 100];

// 记忆强度（0–100）：由 box 基础值、超期衰减、遗忘次数扣分推算。
export function memoryStrength(card, now = Date.now()) {
  if (!card || !card.introduced || card.lastReviewAt === null || card.lastReviewAt === undefined) return 0;
  const box = Math.max(0, Math.min(MAX_BOX, Math.trunc(Number(card.box) || 0)));
  const interval = BOX_INTERVALS[box];
  let strength = STRENGTH_BASE[box];
  const age = Math.max(0, now - Number(card.lastReviewAt));
  const overdue = age - interval;
  if (overdue > 0 && interval > 0) {
    const factor = Math.max(0.2, 1 - 0.35 * (overdue / interval));
    strength *= factor;
  }
  strength -= Math.min(20, Math.max(0, Number(card.lapses) || 0) * 4);
  return Math.max(0, Math.min(100, Math.round(strength)));
}

export function memoryLabel(strength) {
  if (!(strength > 0)) return '新词';
  if (strength < 35) return '薄弱';
  if (strength < 55) return '一般';
  if (strength < 75) return '牢固';
  return '精通';
}

// 未来 N 天到期预测（第 0 格含已过期与今天到期）。
export function dueForecast(cards = [], now = Date.now(), days = 7) {
  const n = Math.max(1, Math.trunc(Number(days) || 7));
  const start = startOfDay(now);
  const counts = new Array(n).fill(0);
  for (const c of cards) {
    if (!c || c.suspended || !c.introduced) continue;
    const due = Number(c.due);
    if (!Number.isFinite(due)) continue;
    const offset = Math.floor((due - start) / DAY);
    if (offset < 0) counts[0] += 1;
    else if (offset < n) counts[offset] += 1;
  }
  return counts.map((count, idx) => ({
    offset: idx,
    date: dateKey(start + idx * DAY),
    label: idx === 0 ? '今天' : idx === 1 ? '明天' : dateKey(start + idx * DAY).slice(5),
    count,
  }));
}
