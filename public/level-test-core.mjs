import { dateKey } from './srs.mjs';

export const LEVEL_TEST_DEFAULT_TOTAL = 30;
export const LEVEL_TEST_FAKE_RATIO = 0.2;

// 拼写像真词、但词典与内置词库都不存在的假词，用于检测“认识/不认识”自评是否诚实。
export const LEVEL_TEST_FAKE_WORDS = [
  'abstrain', 'benevorous', 'calamitious', 'gratifize', 'hesitize', 'juxtapize',
  'lucidate', 'magnanimize', 'obfuscule', 'perpetuize', 'quintessental', 'reverberize',
  'tenacify', 'ubiquitize', 'venerize', 'whimsicate', 'candidacious', 'empathify',
  'meticulize', 'resilify', 'voracify', 'pensivate', 'audacify', 'diligify',
  'eloquify', 'plausibilize', 'subliminate', 'taciturnize', 'erudify', 'fastidize',
  'gregarize', 'indefatigize', 'perspicacify', 'serendipitize', 'surreptize', 'unctify', 'zealotize',
];

function shuffle(arr, rng) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const cleanWord = (w) => (w && typeof w[0] === 'string' ? { word: String(w[0]).trim(), phonetic: String(w[1] || '').trim(), meaning: String(w[2] || '').trim() } : null);

export function buildLevelBands({ cet4 = [], cet6 = [], daily = [], commonOrder = [] } = {}) {
  const rank = new Map(commonOrder.map((w, i) => [String(w).toLowerCase(), i]));
  const rankOf = (w) => {
    const r = rank.get(w.toLowerCase());
    return r === undefined ? Infinity : r;
  };
  const sortByRank = (rows) => rows
    .map((r, i) => ({ r, i }))
    .sort((a, b) => (rankOf(a.r.word) - rankOf(b.r.word)) || (a.i - b.i))
    .map((x) => x.r);
  const dedupe = (rows) => {
    const seen = new Set();
    const out = [];
    for (const r of rows) {
      if (!r || !r.word || !r.meaning) continue;
      const key = r.word.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(r);
    }
    return out;
  };
  const c4 = dedupe(cet4.map(cleanWord));
  const c6 = dedupe(cet6.map(cleanWord));
  const c4Keys = new Set(c4.map((x) => x.word.toLowerCase()));
  const c6Keys = new Set(c6.map((x) => x.word.toLowerCase()));
  const c4High = sortByRank(c4.filter((x) => rankOf(x.word) < 1500));
  const c4Low = sortByRank(c4.filter((x) => rankOf(x.word) >= 1500));
  const c6Sorted = sortByRank(c6);
  const dailyExtra = sortByRank(dedupe(daily.map(cleanWord).filter((x) => x
    && /^[a-z]+$/i.test(x.word)
    && !c4Keys.has(x.word.toLowerCase())
    && !c6Keys.has(x.word.toLowerCase()))));
  return [
    { id: 1, name: '四级高频', pool: c4High },
    { id: 2, name: '四级低频', pool: c4Low },
    { id: 3, name: '六级核心', pool: c6Sorted },
    { id: 4, name: '口语扩展（高频外）', pool: dailyExtra },
  ].map((b) => ({ ...b, size: b.pool.length }));
}

export function createLevelTest({
  bands,
  fakeWords = LEVEL_TEST_FAKE_WORDS,
  total = LEVEL_TEST_DEFAULT_TOTAL,
  rng = Math.random,
  startBandId = 2,
} = {}) {
  if (!Array.isArray(bands) || !bands.length) throw new Error('bands required');
  const totalN = Math.max(4, Math.trunc(Number(total) || LEVEL_TEST_DEFAULT_TOTAL));
  const startIdx = Math.max(0, Math.min(bands.length - 1, bands.findIndex((b) => b.id === startBandId) >= 0 ? bands.findIndex((b) => b.id === startBandId) : Math.floor(bands.length / 2)));
  return {
    bands,
    fakeWords: [...new Set(fakeWords.filter((w) => typeof w === 'string' && w))],
    total: totalN,
    rng,
    bandIdx: startIdx,
    streak: 0,
    asked: 0,
    history: [],
    usedWords: new Set(),
    usedFakes: new Set(),
    current: null,
    fakeTotal: Math.max(1, Math.round(totalN * LEVEL_TEST_FAKE_RATIO)),
  };
}

function chooseWord(state, bandIdx) {
  const n = state.bands.length;
  for (let d = 0; d < n; d += 1) {
    for (const idx of [bandIdx + d, bandIdx - d]) {
      if (idx < 0 || idx >= n) continue;
      const pool = state.bands[idx].pool;
      const start = pool.length ? Math.floor(state.rng() * pool.length) : 0;
      for (let k = 0; k < pool.length; k += 1) {
        const w = pool[(start + k) % pool.length];
        const key = w.word.toLowerCase();
        if (!state.usedWords.has(key)) {
          state.usedWords.add(key);
          return { word: w, bandIdx: idx };
        }
      }
    }
  }
  return null;
}

function makeChoiceOptions(answer, pool, rng) {
  const seen = new Set([answer.word.toLowerCase(), answer.meaning]);
  const distractors = [];
  for (const w of shuffle(pool, rng)) {
    if (seen.has(w.word.toLowerCase()) || seen.has(w.meaning)) continue;
    seen.add(w.word.toLowerCase());
    seen.add(w.meaning);
    distractors.push(w.meaning);
    if (distractors.length === 3) break;
  }
  if (distractors.length < 3) return null;
  const options = shuffle([answer.meaning, ...distractors], rng);
  return { options, answerIndex: options.indexOf(answer.meaning) };
}

export function nextLevelQuestion(state) {
  if (!state || state.asked >= state.total) return null;
  if (state.current) return state.current;
  const n = state.asked + 1;
  const fakeBudget = Math.min(state.fakeTotal, state.fakeWords.length);
  const fakeSlots = Math.floor(state.total / 5);
  const wantFake = fakeSlots > 0 && fakeBudget > 0 && n % 5 === 0 && state.usedFakes.size < fakeBudget && state.usedFakes.size < fakeSlots;
  if (wantFake) {
    const available = state.fakeWords.filter((w) => !state.usedFakes.has(w));
    const word = available[Math.floor(state.rng() * available.length)];
    state.usedFakes.add(word);
    state.current = { idx: n, kind: 'self', fake: true, word, band: null, bandName: '假词检测' };
    return state.current;
  }
  const picked = chooseWord(state, state.bandIdx);
  if (!picked) return null;
  const band = state.bands[picked.bandIdx];
  const useChoice = n % 3 !== 0;
  if (useChoice) {
    const built = makeChoiceOptions(picked.word, band.pool, state.rng);
    if (built) {
      state.current = {
        idx: n,
        kind: 'choice',
        fake: false,
        word: picked.word.word,
        phonetic: picked.word.phonetic || '',
        band: band.id,
        bandName: band.name,
        options: built.options,
        answerIndex: built.answerIndex,
      };
      return state.current;
    }
  }
  state.current = {
    idx: n,
    kind: 'self',
    fake: false,
    word: picked.word.word,
    band: band.id,
    bandName: band.name,
  };
  return state.current;
}

export function answerLevelQuestion(state, response) {
  if (!state || !state.current) return null;
  const q = state.current;
  let correct;
  if (q.kind === 'choice') correct = Number(response) === q.answerIndex;
  else if (q.fake) correct = response !== 'know';
  else correct = response === 'know';
  state.history.push({
    idx: q.idx,
    band: q.band,
    kind: q.kind,
    fake: q.fake,
    word: q.word,
    correct,
  });
  state.asked += 1;
  state.current = null;
  if (!q.fake) {
    if (correct) {
      state.streak += 1;
      if (state.streak >= 2 && state.bandIdx < state.bands.length - 1) {
        state.bandIdx += 1;
        state.streak = 0;
      }
    } else {
      state.streak = 0;
      state.bandIdx = Math.max(0, state.bandIdx - 1);
    }
  }
  return {
    correct,
    fake: q.fake,
    fakeHit: q.fake && !correct,
    done: state.asked >= state.total,
    history: state.history,
  };
}

export function estimateLevelResult(state, bands = state.bands) {
  const byBand = new Map();
  let realAsked = 0;
  let realCorrect = 0;
  let fakeTotal = 0;
  let fakeHits = 0;
  for (const h of state.history) {
    if (h.fake) {
      fakeTotal += 1;
      if (!h.correct) fakeHits += 1;
      continue;
    }
    const b = byBand.get(h.band) || { asked: 0, correct: 0 };
    b.asked += 1;
    if (h.correct) b.correct += 1;
    byBand.set(h.band, b);
    realAsked += 1;
    if (h.correct) realCorrect += 1;
  }
  const overall = realAsked ? realCorrect / realAsked : 0;
  const measured = bands.map((b) => {
    const x = byBand.get(b.id);
    return x && x.asked ? x.correct / x.asked : null;
  });
  const accFor = (i) => {
    if (measured[i] !== null) return measured[i];
    for (let d = 1; d < bands.length; d += 1) {
      if (i - d >= 0 && measured[i - d] !== null) return measured[i - d];
      if (i + d < bands.length && measured[i + d] !== null) return measured[i + d];
    }
    return overall;
  };
  let raw = 0;
  bands.forEach((b, i) => {
    raw += accFor(i) * b.size;
  });
  const penaltyRate = Math.min(0.25, fakeHits * 0.05);
  const adjusted = raw * (1 - penaltyRate);
  const round100 = (x) => Math.round(x / 100) * 100;
  let estimate = Math.max(0, round100(adjusted));
  const half = Math.max(300, round100(estimate * 0.1));
  const low = Math.max(0, round100(estimate - half));
  const high = round100(estimate + half);
  const bandStats = bands.map((b, i) => {
    const x = byBand.get(b.id) || { asked: 0, correct: 0 };
    return {
      id: b.id,
      name: b.name,
      size: b.size,
      asked: x.asked,
      correct: x.correct,
      accuracy: x.asked ? x.correct / x.asked : null,
    };
  });
  let recommendation;
  if (estimate >= 6000) recommendation = { bank: 'cet6', level: 3, newPerDay: 20, label: '六级词库 · 句库 L3 · 每日新词 20' };
  else if (estimate >= 4000) recommendation = { bank: 'cet6', level: 2, newPerDay: 20, label: '六级词库 · 句库 L2 · 每日新词 20' };
  else if (estimate >= 2500) recommendation = { bank: 'cet4', level: 2, newPerDay: 20, label: '四级词库 · 句库 L2 · 每日新词 20' };
  else recommendation = { bank: 'cet4', level: 1, newPerDay: 15, label: '四级词库 · 句库 L1 · 每日新词 15' };
  return {
    asked: state.asked,
    total: state.total,
    raw: Math.round(raw),
    estimate,
    low,
    high,
    penaltyRate,
    fakeTotal,
    fakeHits,
    bandStats,
    recommendation,
  };
}

export function makeLevelTestRecord(state, at = Date.now()) {
  const r = estimateLevelResult(state);
  return {
    at,
    date: dateKey(at),
    estimate: r.estimate,
    low: r.low,
    high: r.high,
    fakeTotal: r.fakeTotal,
    fakeHits: r.fakeHits,
    bands: r.bandStats,
    rec: r.recommendation,
  };
}
