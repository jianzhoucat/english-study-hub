import { normalizeTokens } from './srs.mjs';

function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
function escRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
function shuffle(arr, rng) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export const QUIZ_TYPES = {
  meaning: '看词选义',
  word: '看义选词',
  spelling: '听音拼写',
  cloze: '例句填空',
  listen: '听音选义',
};

const QUIZ_ORDER = ['meaning', 'word', 'spelling', 'cloze', 'listen'];

export function clozeSentence(exampleEn, word) {
  const re = new RegExp(`\\b${escRe(word)}\\b`, 'i');
  if (!exampleEn || !re.test(exampleEn)) return null;
  return exampleEn.replace(re, '_____');
}

function pickDistractors(card, pool, rng, nearby) {
  const base = pool.filter((c) => c && c.id !== card.id && c.meaning && c.word
    && c.word.toLowerCase() !== card.word.toLowerCase() && c.meaning !== card.meaning);
  let ordered;
  if (nearby) {
    const idx = pool.findIndex((c) => c && (c.id === card.id || c.word.toLowerCase() === card.word.toLowerCase()));
    if (idx >= 0) {
      ordered = base
        .map((c) => ({ c, d: Math.abs(pool.indexOf(c) - idx) }))
        .sort((a, b) => (a.d - b.d) || ((pool.indexOf(a.c)) - (pool.indexOf(b.c))))
        .slice(0, 24)
        .map((x) => x.c);
      ordered = shuffle(ordered, rng);
    } else {
      ordered = shuffle(base, rng);
    }
  } else {
    ordered = shuffle(base, rng);
  }
  const seen = new Set([card.meaning]);
  const distractors = [];
  for (const o of ordered) {
    if (seen.has(o.meaning)) continue;
    seen.add(o.meaning);
    distractors.push(o);
    if (distractors.length === 3) break;
  }
  return distractors.length === 3 ? distractors : null;
}

function buildOptions(card, distractors, rng) {
  const answerObj = { word: card.word, meaning: card.meaning };
  const opts = shuffle([answerObj, ...distractors.map((d) => ({ word: d.word, meaning: d.meaning }))], rng);
  return {
    options: opts.map((o) => ({ word: o.word, meaning: o.meaning })),
    answerIndex: opts.findIndex((o) => o.word === answerObj.word && o.meaning === answerObj.meaning),
  };
}

export function makeMeaningQuiz({ card, pool = [], type = 'meaning', rng = Math.random, nearby = false } = {}) {
  if (!card || !card.word || !card.meaning) return null;
  const distractors = pickDistractors(card, pool, rng, nearby);
  if (!distractors) return null;
  const { options, answerIndex } = buildOptions(card, distractors, rng);
  return {
    type,
    cardId: card.id,
    word: card.word,
    meaning: card.meaning,
    prompt: type === 'listen' ? '听发音，选出正确释义' : card.word,
    phonetic: type === 'meaning' ? card.phonetic || '' : '',
    options,
    answerIndex,
  };
}

export function makeListenQuiz({ card, pool = [], rng = Math.random } = {}) {
  return makeMeaningQuiz({ card, pool, type: 'listen', rng, nearby: true });
}

export function makeQuiz({ card, examples = [], pool = [], rng = Math.random } = {}) {
  const typeIdx = (hashStr(card.id) + (Number(card.reps) || 0)) % QUIZ_ORDER.length;
  let type = QUIZ_ORDER[typeIdx];
  let cloze = null;
  if (type === 'cloze') {
    for (const [en] of examples) {
      const c = clozeSentence(en, card.word);
      if (c) { cloze = c; break; }
    }
    if (!cloze) type = 'word';
  }
  if (type === 'meaning' || type === 'word' || type === 'listen') {
    const distractors = pool.length ? pickDistractors(card, pool, rng, type === 'listen') : null;
    if (distractors) {
      const { options, answerIndex } = buildOptions(card, distractors, rng);
      return {
        type,
        cardId: card.id,
        word: card.word,
        meaning: card.meaning,
        prompt: type === 'meaning' ? card.word : type === 'listen' ? '听发音，选出正确释义' : card.meaning,
        phonetic: type === 'meaning' ? card.phonetic || '' : '',
        options,
        answerIndex,
      };
    }
    if (type === 'listen') type = 'word';
    if (type === 'meaning' && pool.length) {
      const fallback = pickDistractors(card, pool, rng, false);
      if (!fallback) type = 'word';
    }
  }
  if (type === 'spelling') {
    return { type, cardId: card.id, word: card.word, meaning: card.meaning, prompt: '听发音，拼出这个单词', answer: card.word };
  }
  if (type === 'cloze') {
    return { type, cardId: card.id, word: card.word, meaning: card.meaning, prompt: cloze, answer: card.word };
  }
  return { type: 'spelling', cardId: card.id, word: card.word, meaning: card.meaning, prompt: '听发音，拼出这个单词', answer: card.word };
}

export function checkQuizAnswer(quiz, response) {
  if (!quiz) return false;
  if (quiz.type === 'meaning' || quiz.type === 'word' || quiz.type === 'listen') return Number(response) === quiz.answerIndex;
  const a = normalizeTokens(String(quiz.answer || '')).join(' ');
  const b = normalizeTokens(String(response || '')).join(' ');
  return !!a && a === b;
}

// 限时挑战：从词池随机抽一张卡片，生成 4 选 1 的看词选义题。
export function makeChallengeQuestion(cards = [], rng = Math.random) {
  const valid = cards.filter((c) => c && c.word && c.meaning);
  if (valid.length < 4) return null;
  const card = valid[Math.floor(rng() * valid.length)];
  return makeMeaningQuiz({ card, pool: valid, type: 'meaning', rng, nearby: false });
}

// 中英连连看：抽 6 对不重复单词/释义。
export function buildMatchGame(cards = [], { pairs = 6, rng = Math.random } = {}) {
  const seenWords = new Set();
  const seenMeanings = new Set();
  const picked = [];
  for (const c of shuffle(cards.filter((x) => x && x.word && x.meaning), rng)) {
    const w = c.word.toLowerCase();
    if (seenWords.has(w) || seenMeanings.has(c.meaning)) continue;
    seenWords.add(w);
    seenMeanings.add(c.meaning);
    picked.push({ id: c.id, word: c.word, meaning: c.meaning });
    if (picked.length === pairs) break;
  }
  return picked.length === pairs ? { pairs: picked } : null;
}
