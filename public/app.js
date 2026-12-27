import {
  BOX_INTERVALS,
  DAY,
  MAX_BOX,
  MINUTE,
  newCard,
  gradeCard,
  countMastered,
  diffWords,
  dateKey,
  startOfDay,
  computeStreak,
  projectDueOverflowDay,
  projectBankPlan,
  memoryStrength,
  memoryLabel,
  dueForecast,
} from './srs.mjs';
import { STARTER_WORDS } from './data.mjs';
import { SENTENCE_SCENES, CORE_SCENE_IDS, sentenceZhFor, sentenceMetaFor } from './data-sentences.mjs';
import { CET4_WORDS, CET6_WORDS } from './data-cet.mjs';
import { EXAMPLES } from './data-examples.mjs';
import { DAILY_WORDS, DAILY_EXAMPLES, DAILY_COMMON_ORDER } from './data-daily.mjs';
import { splitSentences, estimateLevel, tokenizeForLookup, lookupKey, lookupCandidates } from './text-utils.mjs';
import {
  CUSTOM_SPEECH_LIMIT,
  LONG_SPEECH_WORDS,
  isLongSpeech,
  speechDurationMin,
  speechReadPercent,
  nextAvailableAt,
  makeCustomSpeech,
  normalizeImportedCustom,
  filterSpeechList,
  buildBackupSpeechPayload,
  applyVacationToCards,
  markVacationDays,
} from './speech-core.mjs';
import { QUIZ_TYPES, makeQuiz, checkQuizAnswer, makeChallengeQuestion, buildMatchGame } from './quiz-core.mjs';
import {
  LEVEL_TEST_DEFAULT_TOTAL,
  buildLevelBands,
  createLevelTest,
  nextLevelQuestion,
  answerLevelQuestion,
  estimateLevelResult,
  makeLevelTestRecord,
} from './level-test-core.mjs';
import {
  LISTENING_RATES,
  LISTENING_SUBMODES,
  LISTENING_SLEEP_MINUTES,
  LISTENING_MAX_WORDS,
  isListeningMaterial,
  groupListeningMaterials,
  buildListeningScript,
  clampListeningIndex,
  nextListeningIndex,
  sanitizeListeningProgress,
  sanitizeListeningDone,
  sleepRemainingMs,
  formatCountdown,
  listeningProgressText,
} from './listening-core.mjs';
import { PRONUNCIATION_GROUPS, clinicGroupById, sanitizePronunciationDone } from './pronunciation-data.mjs';
import { createScoreRecorder } from './score-recorder.mjs';

const LS = {
  cards: 'eng.v1.cards',
  prefs: 'eng.v1.prefs',
  stats: 'eng.v1.stats',
  daily: 'eng.v1.daily',
  sentences: 'eng.v1.sentences',
  customSpeeches: 'eng.v1.customSpeeches',
};
const RATES = [0.7, 0.85, 1, 1.15, 1.3];
const AP_GAPS = [2, 3, 5, 8];
const LEECH_LAPSES = 5;
const PANELS = { vocab: 'tab-vocab', dictation: 'tab-dictation', shadow: 'tab-shadow', speech: 'tab-speech', listening: 'tab-listening', stats: 'tab-stats' };
const TOKEN_TIP = { ok: '正确', missing: '漏了或听错了', extra: '多写或听错了' };
const GRADE_NAME = { again: '忘了', hard: '模糊', good: '记得' };
const ALL_SENTENCES = SENTENCE_SCENES.flatMap((s) => s.sentences.map((en) => ({ scene: s.id, en })));
const SENTENCE_CATALOG = new Map(ALL_SENTENCES.map((s) => [s.en, s]));
const SCENE_NAME = Object.fromEntries(SENTENCE_SCENES.map((s) => [s.id, s.name]));
SCENE_NAME.speech = '演讲名句';
SCENE_NAME.core = '日常主力（L1–L3）';
const CORE_GROUP_SET = new Set(CORE_SCENE_IDS);
const SCENE_TOTAL = new Map(SENTENCE_SCENES.map((s) => [s.id, s.sentences.length]));
SCENE_TOTAL.set('core', SENTENCE_SCENES.filter((s) => CORE_GROUP_SET.has(s.id)).reduce((sum, s) => sum + s.sentences.length, 0));
const LEVEL_NAME = { 1: 'L1 基础', 2: 'L2 进阶', 3: 'L3 长难句', all: '全部难度' };
const STOPWORDS = new Set('a an the is are was were be been being am to of in on at it its i you he she we they and or but for with that this these those so as by from his her their my your our me him them us do does did have has had not no if then than there here what which who whom whose when where why how can could will would shall should may might must into about up down out off over under again just too very s t d ll m re ve'.split(' '));
const BANK_DEFS = {
  cet4: { name: '四级词汇', words: CET4_WORDS },
  cet6: { name: '六级词汇', words: CET6_WORDS },
  daily: { name: '日常口语', words: DAILY_WORDS },
  mine: { name: '我的词库', words: null },
};
const BANK_IDS = Object.keys(BANK_DEFS);
const OLD_THEME_BANKS = ['dining', 'travel', 'work', 'life'];
const LEGACY_LIFE_BANKS = ['daily', ...OLD_THEME_BANKS];
const normalizeBankId = (id) => (OLD_THEME_BANKS.includes(id) ? 'daily' : id);
const normalizeUnlocked = (raw, banks, introduced, introducedAt) => {
  const out = {};
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const [key, val] of Object.entries(raw)) {
      const id = normalizeBankId(key);
      if (BANK_IDS.includes(id) && Number.isFinite(Number(val))) out[id] = Math.max(out[id] || 0, Number(val));
    }
  }
  if (!Object.keys(out).length && introduced) {
    const ts = Number.isFinite(introducedAt) ? introducedAt : Date.now();
    for (const b of banks || []) {
      const id = normalizeBankId(b);
      if (BANK_IDS.includes(id)) out[id] = ts;
    }
  }
  return out;
};
const bankUnlockedAt = (card, bank) => {
  const t = card && card.unlocked ? card.unlocked[bank] : null;
  return Number.isFinite(Number(t)) ? Number(t) : null;
};
const CET4_KEYS = new Set(CET4_WORDS.map((w) => w[0].toLowerCase()));
const CET6_KEYS = new Set(CET6_WORDS.map((w) => w[0].toLowerCase()));

const $ = (id) => document.getElementById(id);
const ui = {
  tabs: [...document.querySelectorAll('.tab')],
  rateSelect: $('rate-select'),
  btnTheme: $('btn-theme'),
  voiceWarn: $('voice-warn'),
  vacationBanner: $('vacation-banner'),
  backupWarn: $('backup-warn'),
  updateBanner: $('update-banner'),
  gsInput: $('gs-input'),
  globalResults: $('global-results'),

  streakBar: $('streak-bar'),
  vNewToday: $('v-new-today'),
  vDue: $('v-due'),
  vDueNote: $('v-due-note'),
  vUnlearned: $('v-unlearned'),
  vMastered: $('v-mastered'),
  todayPlan: $('today-plan'),
  planNew: $('plan-new'),
  planReview: $('plan-review'),
  planDict: $('plan-dict'),
  planShadow: $('plan-shadow'),
  planSpeech: $('plan-speech'),
  planWarn: $('plan-warn'),
  vacationDays: $('vacation-days'),
  btnVacation: $('btn-vacation'),
  vCard: $('v-card'),
  vNav: $('v-nav'),
  bankPlan: $('bank-plan'),
  gamePanel: $('game-panel'),
  btnMatch: $('btn-match'),
  btnChallenge: $('btn-challenge'),
  bankBtns: [...document.querySelectorAll('.bank-btn')],
  vPrev: $('v-prev'),
  vNext: $('v-next'),
  vPos: $('v-pos'),
  apBtn: $('v-autoplay'),
  apGap: $('ap-gap'),
  apExample: $('ap-example'),
  apSleep: $('ap-sleep'),
  apSleepLeft: $('ap-sleep-left'),
  quizMode: $('quiz-mode'),
  autoReadNew: $('auto-read-new'),
  addForm: $('add-form'),
  addWord: $('add-word'),
  addPhonetic: $('add-phonetic'),
  addMeaning: $('add-meaning'),
  addExample: $('add-example'),
  bulkInput: $('bulk-input'),
  bulkBtn: $('bulk-btn'),
  manageBox: $('manage-box'),
  mgSearch: $('mg-search'),
  mgFilter: $('mg-filter'),
  mgReset: $('mg-reset'),
  mgList: $('mg-list'),

  dProgress: $('d-progress'),
  dCombo: $('d-combo'),
  dStats: $('d-stats'),
  dScene: $('d-scene'),
  dLevel: $('d-level'),
  dPlay: $('d-play'),
  dSlow: $('d-slow'),
  dAuto: $('d-auto'),
  dScoreArea: $('d-score-area'),
  dRecord: $('d-record'),
  dRecordMsg: $('d-record-msg'),
  dScoreResult: $('d-score-result'),
  dInputWrap: $('d-input-wrap'),
  dInput: $('d-input'),
  dSubmit: $('d-submit'),
  dGiveUp: $('d-giveup'),
  dResult: $('d-result'),
  dNextRow: $('d-next-row'),
  dNext: $('d-next'),

  sProgress: $('s-progress'),
  sStats: $('s-stats'),
  sScene: $('s-scene'),
  sLevel: $('s-level'),
  sText: $('s-text'),
  sZh: $('s-zh'),
  sZhBtn: $('s-zh-btn'),
  sPlay: $('s-play'),
  sSlow: $('s-slow'),
  sRecord: $('s-record'),
  sScoreMsg: $('s-score-msg'),
  sScoreResult: $('s-score-result'),
  sDone: $('s-done'),
  sRetry: $('s-retry'),
  sPractice: $('s-practice'),
  sClinicBtn: $('s-clinic-btn'),
  sClinic: $('s-clinic'),
  clinicProgress: $('clinic-progress'),
  clinicClose: $('clinic-close'),
  clinicList: $('clinic-list'),
  clinicDetail: $('clinic-detail'),

  spListView: $('sp-list-view'),
  spReaderView: $('sp-reader-view'),
  spFavView: $('sp-fav-view'),
  spImportView: $('sp-import-view'),
  spSearch: $('sp-search'),
  spCat: $('sp-cat'),
  spLevel: $('sp-level'),
  spSort: $('sp-sort'),
  spNew: $('sp-new'),
  spOpenFav: $('sp-open-fav'),
  spSummary: $('sp-summary'),
  spList: $('sp-list'),
  spBack: $('sp-back'),
  spMode: $('sp-mode'),
  spZhAll: $('sp-zh-all'),
  spPlayAll: $('sp-play-all'),
  spStop: $('sp-stop'),
  spDelete: $('sp-delete'),
  spMeta: $('sp-meta'),
  spNotice: $('sp-notice'),
  spNotes: $('sp-notes'),
  spPrompt: $('sp-prompt'),
  spStructure: $('sp-structure'),
  spPatterns: $('sp-patterns'),
  spBody: $('sp-body'),
  spProgress: $('sp-progress'),
  spFavBack: $('sp-fav-back'),
  spFavSend: $('sp-fav-send'),
  spFavClear: $('sp-fav-clear'),
  spFavList: $('sp-fav-list'),
  spImportBack: $('sp-import-back'),
  spImportForm: $('sp-import-form'),
  spiTitle: $('spi-title'),
  spiTitleZh: $('spi-title-zh'),
  spiSpeaker: $('spi-speaker'),
  spiYear: $('spi-year'),
  spiOccasion: $('spi-occasion'),
  spiLevel: $('spi-level'),
  spiSource: $('spi-source'),
  spiBody: $('spi-body'),
  spiZh: $('spi-zh'),

  stStreak: $('st-streak'),
  stDays: $('st-days'),
  stMastered: $('st-mastered'),
  stToday: $('st-today'),
  stHeat: $('st-heat'),
  stHeatDetail: $('st-heat-detail'),
  stDict: $('st-dict'),
  stMastery: $('st-mastery'),
  stWrong: $('st-wrong'),
  stSpeechRead: $('st-speeches-read'),
  stSpeechFavs: $('st-speech-favs'),
  stSpeechWords: $('st-speech-words'),
  stCombo: $('st-combo'),
  stChallengeBest: $('st-challenge-best'),
  stMatchBest: $('st-match-best'),
  stListeningDone: $('st-listening-done'),
  stClinic: $('st-clinic'),
  stChallenge: $('st-challenge'),
  stMemory: $('st-memory'),
  stForecast: $('st-forecast'),

  ltLast: $('lt-last'),
  ltStart: $('lt-start'),
  ltCancel: $('lt-cancel'),
  ltBox: $('lt-box'),
  ltResult: $('lt-result'),
  btnPoster: $('btn-poster'),
  posterBox: $('poster-box'),

  lstListView: $('lst-list-view'),
  lstPlayerView: $('lst-player-view'),
  lstSearch: $('lst-search'),
  lstLevel: $('lst-level'),
  lstSort: $('lst-sort'),
  lstSummary: $('lst-summary'),
  lstList: $('lst-list'),
  lstBack: $('lst-back'),
  lstPlay: $('lst-play'),
  lstPrev: $('lst-prev'),
  lstNext: $('lst-next'),
  lstLoop: $('lst-loop'),
  lstA: $('lst-a'),
  lstB: $('lst-b'),
  lstAbClear: $('lst-ab-clear'),
  lstMeta: $('lst-meta'),
  lstNotice: $('lst-notice'),
  lstRate: $('lst-rate'),
  lstSub: $('lst-sub'),
  lstSleep: $('lst-sleep'),
  lstSleepLeft: $('lst-sleep-left'),
  lstProgress: $('lst-progress'),
  lstBody: $('lst-body'),
  lstSendDict: $('lst-send-dict'),
  lstSendShadow: $('lst-send-shadow'),

  wordPop: $('word-pop'),
  helpOverlay: $('help-overlay'),
  helpClose: $('help-close'),
  helpBody: $('help-body'),
  toast: $('toast'),
};

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    node.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return node;
}

let toastTimer = null;
let toastAction = null;
function hideToast() {
  ui.toast.classList.add('hidden');
  toastAction = null;
  clearTimeout(toastTimer);
}
function toast(msg, ms = 2200, action = null) {
  ui.toast.replaceChildren(document.createTextNode(msg));
  toastAction = action ? action.onclick : null;
  if (action) {
    ui.toast.append(el('button', {
      class: 'toast-btn',
      type: 'button',
      onclick: () => {
        const fn = toastAction;
        hideToast();
        if (fn) fn();
      },
    }, action.label));
  }
  ui.toast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    ui.toast.classList.add('hidden');
    toastAction = null;
  }, ms);
}

function loadJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}
function saveJSON(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    toast('本地存储写入失败（可能是隐私模式或空间不足）');
  }
}
const toNonNegInt = (v) => (Number.isFinite(Number(v)) ? Math.max(0, Math.trunc(Number(v))) : 0);
const toLimit = (v, fallback) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(0, Math.min(999, Math.trunc(n))) : fallback;
};

let cards = loadJSON(LS.cards, null);
if (!Array.isArray(cards)) {
  cards = STARTER_WORDS.map((w) => ({ ...newCard(w), unlocked: {} }));
  saveJSON(LS.cards, cards);
} else {
  let changed = false;
  cards = cards.map((c) => {
    let next = c;
    if (!Array.isArray(next.banks) || !next.banks.length) {
      next = { ...next, banks: ['mine'] };
    }
    if (typeof next.introduced !== 'boolean') {
      const introduced = next.reps > 0 || next.box > 0 || next.lastReviewAt !== null;
      next = {
        ...next,
        introduced,
        introducedAt: introduced ? (Number.isFinite(next.lastReviewAt) ? next.lastReviewAt : (next.createdAt || Date.now())) : null,
      };
    } else if (next.introduced && !Number.isFinite(next.introducedAt)) {
      next = { ...next, introducedAt: next.lastReviewAt || next.createdAt || Date.now() };
    }
    const unlocked = normalizeUnlocked(next.unlocked, next.banks, next.introduced, next.introducedAt);
    if (JSON.stringify(unlocked) !== JSON.stringify(next.unlocked || {})) {
      next = { ...next, unlocked };
    }
    if (next !== c) changed = true;
    return next;
  });
  if (changed) saveJSON(LS.cards, cards);
}
function saveCards() {
  saveJSON(LS.cards, cards);
}

const SCENE_IDS = new Set(SENTENCE_SCENES.map((s) => s.id));
SCENE_IDS.add('speech');
SCENE_IDS.add('core');
function normalizeScene(v) {
  if (typeof v === 'string' && /^everyday-\d+$/.test(v)) return 'core';
  return v === 'all' || v === 'wrong' || SCENE_IDS.has(v) ? v : 'all';
}
function sceneMatches(scene, groupId) {
  if (scene === 'all') return true;
  if (scene === 'core') return CORE_GROUP_SET.has(groupId);
  return scene === groupId;
}
function sceneList(scene, level = 'all') {
  const base = scene === 'all' ? ALL_SENTENCES : ALL_SENTENCES.filter((s) => sceneMatches(scene, s.scene));
  if (level === 'all') return base;
  return base.filter((s) => sentLevel(s.en) === Number(level));
}
function fillSceneSelect(sel, current) {
  sel.replaceChildren();
  sel.append(el('option', { value: 'all' }, `全部场景（${ALL_SENTENCES.length} 句）`));
  const makeGroup = (label, entries) => {
    const g = document.createElement('optgroup');
    g.label = label;
    for (const { value, text } of entries) g.append(el('option', { value }, text));
    sel.append(g);
  };
  makeGroup('基础场景', SENTENCE_SCENES.filter((s) => s.kind === 'base').map((s) => ({
    value: s.id,
    text: `${s.name}（${s.sentences.length} 句）`,
  })));
  makeGroup('日常例句（按难度）', [
    { value: 'core', text: `日常主力全部（${SCENE_TOTAL.get('core')} 句）` },
    ...SENTENCE_SCENES.filter((s) => s.kind === 'core').map((s) => ({
      value: s.id,
      text: `${s.name}（${s.sentences.length} 句）`,
    })),
  ]);
  makeGroup('谚语与格言', SENTENCE_SCENES.filter((s) => s.kind === 'proverb').map((s) => ({
    value: s.id,
    text: `${s.name}（${s.sentences.length} 句）`,
  })));
  makeGroup('书面与专业', SENTENCE_SCENES.filter((s) => s.kind === 'professional').map((s) => ({
    value: s.id,
    text: `${s.name}（${s.sentences.length} 句）`,
  })));
  makeGroup('其他', [
    { value: 'speech', text: '演讲名句（来自演讲模块）' },
    { value: 'wrong', text: '错题本（集中重练错题）' },
  ]);
  sel.value = SCENE_IDS.has(current) || current === 'all' || current === 'wrong' ? current : 'all';
}

let prefs = Object.assign(
  {
    voiceURI: '',
    rate: 1,
    bank: 'cet4',
    bankPos: {},
    bankSchema: 0,
    dictScene: 'all',
    shadowScene: 'all',
    dictIndex: 0,
    shadowIndex: 0,
    dailyNewLimit: 20,
    dailyReviewLimit: 100,
    dictGoal: 10,
    shadowGoal: 10,
    speechGoalMin: 0,
    apGap: 3,
    apExample: false,
    autoReadNew: false,
    quizMode: 'flip',
    theme: 'light',
    dictLevel: '2',
    shadowLevel: '2',
    speechFavs: [],
    speechProgress: {},
    listeningRate: 1,
    listeningSubMode: 'bilingual',
    listeningProgress: {},
    listeningDone: {},
    pronunciationDone: {},
    apSleepMin: 0,
    practiceDict: [],
    practiceShadow: [],
    lastBackupAt: 0,
    backupRemindShownAt: 0,
    vacationUntil: 0,
    backlogLapsesFirst: false,
  },
  loadJSON(LS.prefs, {}),
);
if (!RATES.includes(prefs.rate)) prefs.rate = 1;
prefs.bank = normalizeBankId(prefs.bank);
if (!BANK_IDS.includes(prefs.bank)) prefs.bank = 'cet4';
if (!prefs.bankPos || typeof prefs.bankPos !== 'object') prefs.bankPos = {};
prefs.dailyNewLimit = toLimit(prefs.dailyNewLimit, 20);
prefs.dailyReviewLimit = toLimit(prefs.dailyReviewLimit, 100);
prefs.dictGoal = toLimit(prefs.dictGoal, 10);
prefs.shadowGoal = toLimit(prefs.shadowGoal, 10);
prefs.speechGoalMin = Math.min(240, toLimit(prefs.speechGoalMin, 0));
if (!AP_GAPS.includes(prefs.apGap)) prefs.apGap = 3;
prefs.apExample = !!prefs.apExample;
prefs.autoReadNew = !!prefs.autoReadNew;
prefs.quizMode = ['flip', 'mix'].includes(prefs.quizMode) ? prefs.quizMode : 'flip';
prefs.theme = ['light', 'dark'].includes(prefs.theme) ? prefs.theme : 'light';
prefs.dictLevel = ['all', '1', '2', '3'].includes(String(prefs.dictLevel)) ? String(prefs.dictLevel) : '2';
prefs.shadowLevel = ['all', '1', '2', '3'].includes(String(prefs.shadowLevel)) ? String(prefs.shadowLevel) : '2';
prefs.dictScene = normalizeScene(prefs.dictScene);
prefs.shadowScene = normalizeScene(prefs.shadowScene);
prefs.speechFavs = sanitizeSpeechFavs(prefs.speechFavs);
prefs.speechProgress = sanitizeSpeechProgress(prefs.speechProgress);
prefs.listeningRate = LISTENING_RATES.includes(Number(prefs.listeningRate)) ? Number(prefs.listeningRate) : 1;
prefs.listeningSubMode = LISTENING_SUBMODES.includes(prefs.listeningSubMode) ? prefs.listeningSubMode : 'bilingual';
prefs.listeningProgress = sanitizeListeningProgress(prefs.listeningProgress);
prefs.listeningDone = sanitizeListeningDone(prefs.listeningDone);
prefs.pronunciationDone = sanitizePronunciationDone(prefs.pronunciationDone);
prefs.apSleepMin = LISTENING_SLEEP_MINUTES.includes(Number(prefs.apSleepMin)) ? Number(prefs.apSleepMin) : 0;
prefs.practiceDict = sanitizeQueue(prefs.practiceDict);
prefs.practiceShadow = sanitizeQueue(prefs.practiceShadow);
prefs.lastBackupAt = Number.isFinite(Number(prefs.lastBackupAt)) ? Number(prefs.lastBackupAt) : 0;
prefs.backupRemindShownAt = Number.isFinite(Number(prefs.backupRemindShownAt)) ? Number(prefs.backupRemindShownAt) : 0;
prefs.vacationUntil = Number.isFinite(Number(prefs.vacationUntil)) ? Number(prefs.vacationUntil) : 0;
prefs.backlogLapsesFirst = !!prefs.backlogLapsesFirst;
function sanitizeSpeechFavs(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  for (const f of raw) {
    if (!f || typeof f.id !== 'string' || !f.id) continue;
    const idx = Math.trunc(Number(f.idx));
    if (!Number.isInteger(idx) || idx < 0) continue;
    const key = `${f.id}:${idx}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ id: f.id, idx });
  }
  return out;
}
function sanitizeSpeechProgress(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [id, p] of Object.entries(raw)) {
    if (!p || typeof p !== 'object') continue;
    const read = toNonNegInt(p.read);
    const total = toNonNegInt(p.total);
    if (read > 0 && total > 0) out[id] = { read: Math.min(read, total), total };
  }
  return out;
}
function sanitizeQueue(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const t of raw) {
    if (typeof t !== 'string') continue;
    const s = t.trim();
    if (s && !out.includes(s)) out.push(s);
  }
  return out.slice(-200);
}
function savePrefs() {
  saveJSON(LS.prefs, prefs);
}

let customSpeeches = normalizeImportedCustom(loadJSON(LS.customSpeeches, []));
function saveCustomSpeeches() {
  saveJSON(LS.customSpeeches, customSpeeches);
}

function applyTheme() {
  document.documentElement.dataset.theme = prefs.theme === 'dark' ? 'dark' : '';
  if (ui.btnTheme) ui.btnTheme.textContent = prefs.theme === 'dark' ? '浅色' : '深色';
}
function isVacation(now = Date.now()) {
  return prefs.vacationUntil > now;
}
function vacationResumeText() {
  const d = new Date(prefs.vacationUntil);
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日`;
}
const isLeech = (c) => (c.lapses || 0) >= LEECH_LAPSES;

// v0.2 把六级全表改成六级新增词；v0.4 把 5 个日常小主题合并成一个大词库「日常口语」，旧卡片进度和切库位置都保留
function migrateBankSchema() {
  if (prefs.bankSchema === 3) return;
  let changed = false;
  const kept = [];
  for (const c of cards) {
    const had4 = c.banks.includes('cet4');
    const had6 = c.banks.includes('cet6');
    const key = c.word.toLowerCase();
    const banks = [];
    if (c.banks.includes('mine')) banks.push('mine');
    if ((had4 || had6) && CET4_KEYS.has(key)) banks.push('cet4');
    if (had6 && CET6_KEYS.has(key)) banks.push('cet6');
    if (LEGACY_LIFE_BANKS.some((id) => c.banks.includes(id))) banks.push('daily');
    if (!banks.length) {
      changed = true;
      continue;
    }
    const unlocked = {};
    if (c.unlocked && typeof c.unlocked === 'object') {
      for (const b of banks) {
        if (Number.isFinite(Number(c.unlocked[b]))) unlocked[b] = Number(c.unlocked[b]);
      }
    }
    if (c.introduced && !Object.keys(unlocked).length) {
      const ts = Number.isFinite(c.introducedAt) ? c.introducedAt : (Number.isFinite(c.lastReviewAt) ? c.lastReviewAt : Date.now());
      for (const b of banks) unlocked[b] = ts;
    }
    if (banks.join('|') !== c.banks.join('|') || JSON.stringify(unlocked) !== JSON.stringify(c.unlocked || {})) {
      c.banks = banks;
      c.unlocked = unlocked;
      changed = true;
    }
    kept.push(c);
  }
  if (changed) {
    cards = kept;
    saveCards();
  }
  const oldPos = prefs.bankPos && typeof prefs.bankPos === 'object' ? prefs.bankPos : {};
  const pos = {};
  for (const [k, v] of Object.entries(oldPos)) {
    const id = normalizeBankId(k);
    if (BANK_IDS.includes(id) && pos[id] === undefined) pos[id] = v;
  }
  if (JSON.stringify(pos) !== JSON.stringify(oldPos)) prefs.bankPos = pos;
  prefs.bankSchema = 3;
  savePrefs();
}
migrateBankSchema();

function sanitizeStats(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const out = {
    reviews: toNonNegInt(s.reviews),
    dictationDone: toNonNegInt(s.dictationDone),
    dictationPerfect: toNonNegInt(s.dictationPerfect),
    shadowDone: toNonNegInt(s.shadowDone),
    levelTestHistory: [],
    challenge: { best: 0, history: [] },
    match: { bestMs: 0, plays: 0, history: [] },
  };
  if (Array.isArray(s.levelTestHistory)) {
    out.levelTestHistory = s.levelTestHistory
      .filter((r) => r && Number.isFinite(Number(r.at)) && Number.isFinite(Number(r.estimate)))
      .map((r) => ({
        at: Number(r.at),
        date: typeof r.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.date) ? r.date : dateKey(Number(r.at)),
        estimate: toNonNegInt(r.estimate),
        low: toNonNegInt(r.low),
        high: toNonNegInt(r.high),
        fakeTotal: toNonNegInt(r.fakeTotal),
        fakeHits: toNonNegInt(r.fakeHits),
        bands: Array.isArray(r.bands) ? r.bands.map((b) => ({
          id: Number(b?.id) || 0,
          name: typeof b?.name === 'string' ? b.name : '',
          size: toNonNegInt(b?.size),
          asked: toNonNegInt(b?.asked),
          correct: toNonNegInt(b?.correct),
          accuracy: Number.isFinite(Number(b?.accuracy)) ? Math.max(0, Math.min(1, Number(b.accuracy))) : null,
        })) : [],
        rec: r.rec && typeof r.rec === 'object'
          ? {
            bank: BANK_IDS.includes(r.rec.bank) ? r.rec.bank : 'cet4',
            level: [1, 2, 3].includes(Number(r.rec.level)) ? Number(r.rec.level) : 2,
            newPerDay: Math.max(5, Math.min(100, toNonNegInt(r.rec.newPerDay) || 20)),
            label: typeof r.rec.label === 'string' ? r.rec.label : '',
          }
          : null,
      }))
      .slice(-20);
  }
  const ch = s.challenge && typeof s.challenge === 'object' ? s.challenge : {};
  out.challenge.best = toNonNegInt(ch.best);
  if (Array.isArray(ch.history)) {
    out.challenge.history = ch.history
      .filter((h) => h && Number.isFinite(Number(h.at)) && Number.isFinite(Number(h.score)))
      .map((h) => ({
        date: typeof h.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(h.date) ? h.date : dateKey(Number(h.at)),
        score: toNonNegInt(h.score),
        answered: toNonNegInt(h.answered),
        at: Number(h.at),
      }))
      .slice(-30);
  }
  const mt = s.match && typeof s.match === 'object' ? s.match : {};
  out.match.bestMs = Math.max(0, Number(mt.bestMs) || 0);
  out.match.plays = toNonNegInt(mt.plays);
  if (Array.isArray(mt.history)) {
    out.match.history = mt.history
      .filter((h) => h && Number.isFinite(Number(h.at)) && Number.isFinite(Number(h.ms)))
      .map((h) => ({ at: Number(h.at), ms: Math.max(0, Number(h.ms) || 0), mistakes: toNonNegInt(h.mistakes) }))
      .slice(-20);
  }
  return out;
}

let stats = sanitizeStats(loadJSON(LS.stats, {}));
function saveStats() {
  saveJSON(LS.stats, stats);
}

/* ---------------- 每日记录 / 学习数据 ---------------- */

let daily = loadJSON(LS.daily, {});
if (!daily || typeof daily !== 'object' || Array.isArray(daily)) daily = {};
function saveDaily() {
  saveJSON(LS.daily, daily);
}
const todayKey = () => dateKey(Date.now());

function todayRecord(create = true) {
  const key = todayKey();
  let rec = daily[key];
  if (!rec || typeof rec !== 'object') {
    if (!create) return { reviewByBank: {}, dictDone: 0, dictPerfect: 0, shadowDone: 0, listenDone: 0, maxCombo: 0, studySeconds: 0, speechSeconds: 0, mastered: 0 };
    rec = { reviewByBank: {}, dictDone: 0, dictPerfect: 0, shadowDone: 0, listenDone: 0, maxCombo: 0, studySeconds: 0, speechSeconds: 0, mastered: 0 };
    daily[key] = rec;
  }
  if (!rec.reviewByBank || typeof rec.reviewByBank !== 'object') rec.reviewByBank = {};
  for (const k of ['dictDone', 'dictPerfect', 'shadowDone', 'listenDone', 'maxCombo', 'studySeconds', 'speechSeconds', 'mastered']) {
    if (!Number.isFinite(rec[k])) rec[k] = 0;
  }
  return rec;
}

function totalMasteredAll() {
  return countMastered(cards.filter((c) => c.introduced && !c.suspended));
}
function reviewedCount(rec) {
  return Object.values(rec?.reviewByBank || {}).reduce((a, b) => a + (Number(b) || 0), 0);
}
function dayActivity(rec) {
  if (!rec) return 0;
  return reviewedCount(rec) + (rec.dictDone || 0) + (rec.shadowDone || 0) + (rec.listenDone || 0) + (rec.speechSeconds > 0 ? 1 : 0);
}
function touchDailyMastered() {
  const rec = todayRecord();
  rec.mastered = totalMasteredAll();
  saveDaily();
}

/* ---------------- 句子卡（听写 / 跟读 复习调度） ---------------- */

let sentCards = loadJSON(LS.sentences, null);
if (!Array.isArray(sentCards)) sentCards = [];
sentCards = sentCards
  .filter((c) => c && typeof c.text === 'string' && c.text)
  .map((c) => ({
    id: typeof c.id === 'string' && c.id ? c.id : `s-${Math.random().toString(36).slice(2, 9)}`,
    text: c.text,
    scene: SENTENCE_CATALOG.get(c.text)?.scene || normalizeScene(c.scene),
    box: Number.isFinite(Number(c.box)) ? Math.max(0, Math.min(MAX_BOX, Math.trunc(Number(c.box)))) : 0,
    due: Number.isFinite(Number(c.due)) ? Number(c.due) : Date.now(),
    lapses: toNonNegInt(c.lapses),
    reps: toNonNegInt(c.reps),
    createdAt: Number.isFinite(Number(c.createdAt)) ? Number(c.createdAt) : Date.now(),
    lastReviewAt: Number.isFinite(Number(c.lastReviewAt)) ? Number(c.lastReviewAt) : null,
    lastGrade: ['again', 'hard', 'good'].includes(c.lastGrade) ? c.lastGrade : null,
  }));
const sentByText = new Map();
function rebuildSentIndex() {
  sentByText.clear();
  for (const c of sentCards) sentByText.set(c.text, c);
}
rebuildSentIndex();
function saveSentCards() {
  saveJSON(LS.sentences, sentCards);
}
function sentTextId(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `s-${(h >>> 0).toString(36)}`;
}
function defaultSentCard(text, scene = null) {
  const meta = SENTENCE_CATALOG.get(text);
  const sc = meta?.scene || (scene && SCENE_IDS.has(scene) ? scene : null);
  if (!sc) return null;
  const now = Date.now();
  return {
    id: sentTextId(text),
    text,
    scene: sc,
    box: 0,
    due: now,
    lapses: 0,
    reps: 0,
    createdAt: now,
    lastReviewAt: null,
    lastGrade: null,
  };
}

/* ---------------- 朗读（浏览器自带语音合成） ---------------- */

// tts-fallback.js 会把兼容层挂到 __speechFacade（手机浏览器无内置朗读时改用服务端语音）
const synth = window.__speechFacade || ('speechSynthesis' in window ? window.speechSynthesis : null);
let voices = [];
let allVoices = [];

function refreshVoices() {
  if (!synth) return;
  allVoices = synth.getVoices();
  voices = allVoices.filter((v) => /^en([-_]|$)/i.test(v.lang));
  if (!voices.length) return;
  const keep =
    voices.find((v) => v.voiceURI === prefs.voiceURI) ||
    voices.find((v) => /^en[-_]US/i.test(v.lang)) ||
    voices[0];
  if (prefs.voiceURI !== keep.voiceURI) {
    prefs.voiceURI = keep.voiceURI;
    savePrefs();
  }
  updateVoiceWarn();
}

let voiceWarnTimer = null;
function updateVoiceWarn() {
  if (!ui.voiceWarn) return;
  clearTimeout(voiceWarnTimer);
  voiceWarnTimer = setTimeout(() => {
    if (!synth) return;
    if (voices.length > 0) {
      ui.voiceWarn.classList.add('hidden');
      ui.voiceWarn.replaceChildren();
      return;
    }
    ui.voiceWarn.replaceChildren(
      el('span', {}, allVoices.length
        ? '没有检测到英语语音（English），朗读可能没有声音或发音不准。请到系统设置安装英语语音：'
        : '浏览器还没有返回可用的朗读语音。如果点朗读没有声音，请到系统设置安装英语语音：'),
      el('span', {}, 'macOS：系统设置 → 辅助功能 → 朗读内容 → 系统声音 → 管理声音 → 英语（下载）；Windows：设置 → 时间和语言 → 语言和区域 → 添加 English (United States)，并在「语音」里安装英语语音包。'),
      el('button', { class: 'small ghost', type: 'button', onclick: () => { refreshVoices(); toast('已重新检测语音'); } }, '重新检测'),
    );
    ui.voiceWarn.classList.remove('hidden');
  }, 1200);
}

function makeZhUtterance(seg) {
  const m = new SpeechSynthesisUtterance(seg);
  const zhVoice = pickChineseVoice();
  if (zhVoice) {
    m.voice = zhVoice;
    m.lang = zhVoice.lang;
  } else {
    m.lang = 'zh-CN';
  }
  m.rate = prefs.rate;
  return m;
}

function makeUtterance(text, opts = {}) {
  const u = new SpeechSynthesisUtterance(text);
  const v = voices.find((x) => x.voiceURI === prefs.voiceURI);
  if (v) {
    u.voice = v;
    u.lang = v.lang;
  } else {
    u.lang = 'en-US';
  }
  u.rate = opts.rate ?? prefs.rate;
  return u;
}

function speak(text, opts = {}) {
  if (!synth) {
    toast('当前浏览器不支持语音合成，建议用 Chrome / Edge / Safari');
    return;
  }
  stopAutoplay();
  stopDictAuto();
  pauseListening();
  synth.cancel();
  synth.speak(makeUtterance(text, opts));
}

function meaningSegmentsForSpeech(meaning) {
  const cleaned = meaning
    .replace(/[;；]/g, '；')
    .replace(/[,，]/g, '，')
    .replace(/\(/g, '（')
    .replace(/\)/g, '）')
    .replace(/[:：]/g, '：')
    .replace(/[^\u4e00-\u9fff\u3400-\u4dbf，。；、：！？（）《》〈〉“”‘’—…]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned
    .split(/\s*；\s*|\s+/)
    .map((s) => s.replace(/^[，。、；：]+|[，。、；：]+$/g, '').trim())
    .filter(Boolean);
}

function pickChineseVoice() {
  return allVoices.find((v) => /^zh[-_]CN/i.test(v.lang))
    || allVoices.find((v) => /^zh([-_]|$)/i.test(v.lang))
    || null;
}

function speakWord(card) {
  if (!synth) {
    toast('当前浏览器不支持语音合成，建议用 Chrome / Edge / Safari');
    return;
  }
  stopAutoplay();
  pauseListening();
  synth.cancel();
  synth.speak(makeUtterance(card.word));
  const zhVoice = pickChineseVoice();
  for (const seg of meaningSegmentsForSpeech(card.meaning || '')) {
    const m = new SpeechSynthesisUtterance(seg);
    if (zhVoice) {
      m.voice = zhVoice;
      m.lang = zhVoice.lang;
    } else {
      m.lang = 'zh-CN';
    }
    m.rate = prefs.rate;
    synth.speak(m);
  }
}

/* ---------------- 背单词（间隔重复） ---------------- */

let currentCard = null;
let session = { bank: '', ids: [], idx: 0 };
const bankSessions = new Map();

function bankCards() {
  return cards.filter((c) => c.banks.includes(prefs.bank));
}

function ensureBankLoaded(bank) {
  const def = BANK_DEFS[bank];
  if (!def || !def.words) return false;
  let present = 0;
  for (const c of cards) if (c.banks.includes(bank)) present += 1;
  if (present >= def.words.length) return false;
  const byWord = new Map(cards.map((c) => [c.word.toLowerCase(), c]));
  for (const [word, phonetic, meaning] of def.words) {
    const key = word.toLowerCase();
    const existing = byWord.get(key);
    if (existing) {
      if (!existing.banks.includes(bank)) existing.banks = [...existing.banks, bank];
    } else {
      const card = { ...newCard({ word, phonetic, meaning, banks: [bank] }), unlocked: {} };
      cards.push(card);
      byWord.set(key, card);
    }
  }
  saveCards();
  return true;
}

function bankTotalCount(bank) {
  if (bank === 'mine') return cards.filter((c) => c.banks.includes('mine') && !c.suspended).length;
  return BANK_DEFS[bank]?.words?.length || 0;
}

function currentBankPlan(bank = prefs.bank, now = Date.now()) {
  const st = vocabStats(bank, now);
  return projectBankPlan({
    total: bankTotalCount(bank),
    introduced: st.unlocked.length,
    mastered: st.mastered,
    dueCount: st.dueAll.length,
    newPerDay: prefs.dailyNewLimit,
    reviewLimit: prefs.dailyReviewLimit,
    now,
  });
}

function updateBankPlan() {
  const now = Date.now();
  for (const btn of ui.bankBtns) {
    const id = btn.dataset.bank;
    const plan = currentBankPlan(id, now);
    const pct = plan.total > 0 ? Math.min(100, Math.round((plan.introduced / plan.total) * 100)) : 0;
    const fill = btn.querySelector('.bank-prog i');
    if (fill) fill.style.width = `${pct}%`;
    btn.title = plan.total > 0
      ? `${BANK_DEFS[id].name}：已引入 ${plan.introduced}/${plan.total}（${pct}%），已掌握 ${plan.mastered}`
      : '';
  }
  if (!ui.bankPlan) return;
  const plan = currentBankPlan(prefs.bank, now);
  const name = BANK_DEFS[prefs.bank].name;
  if (plan.total === 0) {
    ui.bankPlan.textContent = `${name}还是空的：在下面“添加单词”或“批量导入”里加入单词`;
    return;
  }
  const parts = [`已引入 ${plan.introduced}/${plan.total}`, `已掌握 ${plan.mastered}/${plan.total}`];
  if (plan.remaining === 0) {
    parts.push('已全部引入，接下来按复习计划巩固');
  } else if (plan.newPerDay <= 0) {
    parts.push(`每日新词上限为 0，暂不引入新词（还剩 ${plan.remaining} 个）`);
  } else {
    parts.push(`按每天 ${plan.newPerDay} 个新词，预计 ${plan.daysLeft} 天后学完（${plan.finishKey}）`);
  }
  if (plan.backlogCount > 0) {
    parts.push(plan.backlogDays
      ? `当前积压 ${plan.backlogCount} 词，按每天 ${plan.reviewPerDay} 个复习约 ${plan.backlogDays} 天消化`
      : `当前积压 ${plan.backlogCount} 词到期未复习`);
  }
  ui.bankPlan.textContent = `${name}计划：${parts.join(' · ')}`;
}

function paintBankBar() {
  for (const btn of ui.bankBtns) {
    const id = btn.dataset.bank;
    btn.classList.toggle('active', id === prefs.bank);
    const count = id === 'mine'
      ? cards.filter((c) => c.banks.includes('mine')).length
      : BANK_DEFS[id].words.length;
    btn.querySelector('.bank-count').textContent = count;
  }
  updateBankPlan();
}

function switchBank(bank) {
  if (!BANK_IDS.includes(bank) || bank === prefs.bank) return;
  stopGame();
  stopAutoplay();
  if (synth) synth.cancel();
  if (session.bank && session.bank !== bank) {
    if (session.ids.length) bankSessions.set(session.bank, { day: todayKey(), ids: [...session.ids], idx: session.idx });
    else bankSessions.delete(session.bank);
  }
  prefs.bank = bank;
  savePrefs();
  const loaded = ensureBankLoaded(bank);
  paintBankBar();
  const cached = bankSessions.get(bank);
  const valid = cached && cached.day === todayKey()
    ? cached.ids.filter((id) => {
        const c = cardById(id);
        return c && !c.suspended && c.banks.includes(bank);
      })
    : [];
  if (valid.length) {
    session = { bank, ids: valid, idx: Math.min(Math.max(cached.idx, 0), valid.length - 1) };
    syncCurrentFromSession();
  } else {
    buildSession(bank);
  }
  updateDailyUI();
  if (loaded) toast(`已载入${BANK_DEFS[bank].name}，共 ${BANK_DEFS[bank].words.length} 词`);
}

function findCard(word) {
  const key = word.toLowerCase();
  return cards.find((c) => c.word.toLowerCase() === key);
}
function cardById(id) {
  return cards.find((c) => c.id === id);
}

function formatDur(ms) {
  if (ms < 60 * MINUTE) return `${Math.round(ms / MINUTE)} 分钟`;
  if (ms % DAY === 0) return `${ms / DAY} 天`;
  return `${Math.round(ms / (60 * MINUTE))} 小时`;
}

function hintFor(card, result) {
  if (result === 'again') return '1 分钟后重来';
  if (result === 'hard') {
    const wait = card.box === 0 ? BOX_INTERVALS[0] : Math.max(BOX_INTERVALS[0], Math.round(BOX_INTERVALS[card.box] / 2));
    return `${formatDur(wait)}后再看`;
  }
  return `${formatDur(BOX_INTERVALS[Math.min(card.box + 1, MAX_BOX)])}后再看`;
}

function bankList(bank) {
  const def = BANK_DEFS[bank];
  if (!def.words) return cards.filter((c) => c.banks.includes('mine') && !c.suspended);
  const byWord = new Map();
  for (const c of cards) if (c.banks.includes(bank) && !c.suspended) byWord.set(c.word.toLowerCase(), c);
  return def.words.map(([word]) => byWord.get(word.toLowerCase())).filter(Boolean);
}

function vocabStats(bank, now = Date.now()) {
  const scope = cards.filter((c) => c.banks.includes(bank) && !c.suspended);
  const start = startOfDay(now);
  const unlocked = scope.filter((c) => bankUnlockedAt(c, bank) !== null);
  const newToday = unlocked.filter((c) => bankUnlockedAt(c, bank) >= start);
  const dueAll = unlocked
    .filter((c) => c.due <= now && (bankUnlockedAt(c, bank) < start || c.lastReviewAt !== null))
    .sort((a, b) => a.due - b.due);
  const rec = todayRecord(false);
  const reviewedToday = rec.reviewByBank[bank] || 0;
  const reviewLeft = prefs.dailyReviewLimit > 0 ? Math.max(0, prefs.dailyReviewLimit - reviewedToday) : Infinity;
  const dueShown = Math.min(dueAll.length, reviewLeft);
  const tomorrowEnd = start + 2 * DAY;
  const dueTomorrow = unlocked.filter((c) => c.due > now && c.due < tomorrowEnd).length;
  return {
    scope,
    unlocked,
    newToday,
    dueAll,
    dueShown,
    reviewLeft,
    reviewedToday,
    mastered: countMastered(unlocked),
    unlearned: scope.length - unlocked.length,
    dueTomorrow,
  };
}

function unlockNewWords(bank, now = Date.now()) {
  const limit = prefs.dailyNewLimit;
  if (limit <= 0) return 0;
  if (isVacation(now)) return 0;
  const start = startOfDay(now);
  const scope = cards.filter((c) => c.banks.includes(bank) && !c.suspended);
  const unlockedToday = scope.filter((c) => {
    const t = bankUnlockedAt(c, bank);
    return t !== null && t >= start;
  }).length;
  let remaining = limit - unlockedToday;
  if (remaining <= 0) return 0;
  let added = 0;
  for (const card of bankList(bank)) {
    if (remaining <= 0) break;
    if (bankUnlockedAt(card, bank) !== null) continue;
    if (Number(card.availableAt) > now) continue;
    const firstTime = !card.introduced;
    if (Number(card.availableAt) > 0 && Number(card.availableAt) <= now) {
      card.due = Math.min(card.due, now);
      delete card.availableAt;
    }
    card.unlocked = { ...(card.unlocked || {}), [bank]: now };
    card.introduced = true;
    if (!Number.isFinite(card.introducedAt)) card.introducedAt = now;
    if (firstTime) card.due = now;
    remaining -= 1;
    added += 1;
  }
  if (added > 0) saveCards();
  return added;
}

function buildSession(bank, now = Date.now()) {
  session = { bank, ids: [], idx: 0 };
  if (!bank) {
    currentCard = null;
    paintVocabCard();
    return;
  }
  unlockNewWords(bank, now);
  const start = startOfDay(now);
  const ordered = bankList(bank);
  const order = new Map(ordered.map((c, i) => [c.id, i]));
  const unlocked = ordered.filter((c) => bankUnlockedAt(c, bank) !== null);
  const dueAll = unlocked
    .filter((c) => c.due <= now && (bankUnlockedAt(c, bank) < start || c.lastReviewAt !== null))
    .sort((a, b) => {
      if (prefs.backlogLapsesFirst) {
        const la = (a.lapses || 0) > 0 ? 0 : 1;
        const lb = (b.lapses || 0) > 0 ? 0 : 1;
        if (la !== lb) return la - lb;
      }
      return (a.due - b.due) || ((order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
    });
  const rec = todayRecord(false);
  const reviewedToday = rec.reviewByBank[bank] || 0;
  const reviewLeft = prefs.dailyReviewLimit > 0 ? Math.max(0, prefs.dailyReviewLimit - reviewedToday) : Infinity;
  const dueList = prefs.dailyReviewLimit > 0 ? dueAll.slice(0, reviewLeft) : dueAll;
  const newList = unlocked.filter((c) => bankUnlockedAt(c, bank) >= start && (c.lastReviewAt === null || c.lastReviewAt < start));
  const ids = [];
  for (const c of dueList) ids.push(c.id);
  for (const c of newList) if (!ids.includes(c.id)) ids.push(c.id);
  session.ids = ids;
  syncCurrentFromSession();
}

function syncCurrentFromSession() {
  if (!session.ids.length) {
    currentCard = null;
    paintVocabCard();
    return;
  }
  if (session.idx < 0) session.idx = 0;
  if (session.idx >= session.ids.length) session.idx = 0;
  const found = cardById(session.ids[session.idx]);
  if (!found) {
    session.ids.splice(session.idx, 1);
    syncCurrentFromSession();
    return;
  }
  currentCard = found;
  paintVocabCard();
}

function removeCurrentFromSession(sync = true) {
  const id = currentCard?.id;
  if (id) session.ids = session.ids.filter((x) => x !== id);
  if (session.ids.length && session.idx >= session.ids.length) session.idx = 0;
  if (sync) syncCurrentFromSession();
}

function advanceVocab() {
  if (session.bank !== prefs.bank || !session.ids.length) {
    buildSession(prefs.bank);
  } else {
    syncCurrentFromSession();
  }
}

function moveVocab(delta) {
  stopAutoplay();
  if (!session.ids.length) return;
  const len = session.ids.length;
  session.idx = ((session.idx + delta) % len + len) % len;
  if (synth) synth.cancel();
  syncCurrentFromSession();
}

/* ---------------- 连播模式（自动朗读 + 自动下一个，不评分、不改 SRS 数据） ---------------- */

const autoplay = { on: false, gen: 0, timer: null, list: [], idx: 0 };
let apSleepTimer = null;
let apSleepTick = null;
let apSleepEndsAt = 0;

function cancelApSleep(resetSelect = false) {
  if (apSleepTimer) {
    clearTimeout(apSleepTimer);
    apSleepTimer = null;
  }
  if (apSleepTick) {
    clearInterval(apSleepTick);
    apSleepTick = null;
  }
  apSleepEndsAt = 0;
  if (ui.apSleepLeft) ui.apSleepLeft.textContent = '';
  if (resetSelect && ui.apSleep) ui.apSleep.value = '0';
}

function armApSleep(min) {
  if (apSleepTimer) {
    clearTimeout(apSleepTimer);
    apSleepTimer = null;
  }
  if (apSleepTick) {
    clearInterval(apSleepTick);
    apSleepTick = null;
  }
  if (!min) {
    apSleepEndsAt = 0;
    if (ui.apSleepLeft) ui.apSleepLeft.textContent = '';
    return;
  }
  apSleepEndsAt = Date.now() + min * 60_000;
  const tick = () => {
    const left = sleepRemainingMs(apSleepEndsAt, Date.now());
    if (ui.apSleepLeft) ui.apSleepLeft.textContent = `剩 ${formatCountdown(left)}`;
    if (left <= 0) {
      cancelApSleep(true);
      prefs.apSleepMin = 0;
      savePrefs();
      stopAutoplay();
      toast('睡眠定时到，已停止连播');
    }
  };
  tick();
  apSleepTick = setInterval(tick, 1000);
  apSleepTimer = setTimeout(tick, min * 60_000 + 60);
}

function autoplaySource() {
  if (session.ids.length) return session.ids.map(cardById).filter(Boolean);
  return bankList(prefs.bank);
}

function updateAutoplayBtn() {
  ui.apBtn.textContent = autoplay.on ? '⏸ 停止连播' : '▶ 连播';
  ui.apBtn.classList.toggle('recording', autoplay.on);
}

function stopAutoplay() {
  const wasOn = autoplay.on;
  autoplay.on = false;
  autoplay.gen += 1;
  if (autoplay.timer) {
    clearTimeout(autoplay.timer);
    autoplay.timer = null;
  }
  cancelApSleep(false);
  if (wasOn) {
    pauseListening();
    if (synth) synth.cancel();
    updateAutoplayBtn();
  }
}

function startAutoplay() {
  if (!synth) {
    toast('当前浏览器不支持语音合成，建议用 Chrome / Edge / Safari');
    return;
  }
  const list = autoplaySource();
  if (!list.length) {
    toast('当前词库没有可播放的单词');
    return;
  }
  autoplay.on = true;
  autoplay.list = list;
  const cur = currentCard ? list.findIndex((c) => c.id === currentCard.id) : -1;
  autoplay.idx = cur >= 0 ? cur : 0;
  updateAutoplayBtn();
  if (prefs.apSleepMin > 0) armApSleep(prefs.apSleepMin);
  autoplaySpeakCurrent();
}

function toggleAutoplay() {
  if (autoplay.on) stopAutoplay();
  else startAutoplay();
}

function autoplaySpeakCurrent() {
  if (!autoplay.on) return;
  const card = autoplay.list[autoplay.idx];
  if (!card) {
    stopAutoplay();
    return;
  }
  const gen = ++autoplay.gen;
  currentCard = card;
  if (session.ids.length) {
    const si = session.ids.indexOf(card.id);
    if (si >= 0) session.idx = si;
  }
  paintVocabCard();
  synth.cancel();
  const items = [{ u: makeUtterance(card.word), pauseAfter: 0 }];
  for (const seg of meaningSegmentsForSpeech(card.meaning || '')) {
    items.push({ u: makeZhUtterance(seg), pauseAfter: 0 });
  }
  if (prefs.apExample) {
    const exs = exampleSentencesFor(card).map(([en]) => en).filter(Boolean);
    exs.forEach((en, i) => {
      items.push({ u: makeUtterance(en), pauseAfter: i < exs.length - 1 ? 0.6 : 0 });
    });
  }
  const scheduleNext = (delaySec) => {
    if (!autoplay.on || gen !== autoplay.gen) return;
    autoplay.timer = setTimeout(() => {
      if (!autoplay.on || gen !== autoplay.gen) return;
      autoplay.idx = (autoplay.idx + 1) % autoplay.list.length;
      autoplaySpeakCurrent();
    }, delaySec * 1000);
  };
  const speakAt = (i) => {
    if (!autoplay.on || gen !== autoplay.gen) return;
    if (i >= items.length) {
      scheduleNext(prefs.apGap);
      return;
    }
    const item = items[i];
    const goNext = () => {
      if (!autoplay.on || gen !== autoplay.gen) return;
      if (item.pauseAfter > 0) {
        autoplay.timer = setTimeout(() => speakAt(i + 1), item.pauseAfter * 1000);
      } else {
        speakAt(i + 1);
      }
    };
    item.u.onend = goNext;
    item.u.onerror = goNext;
    synth.speak(item.u);
  };
  speakAt(0);
}

function exampleSentencesFor(card) {
  const key = card.word.toLowerCase();
  const dict = DAILY_EXAMPLES[key] || EXAMPLES[key] || [];
  if (dict.length) return dict.slice(0, 3);
  return card.example ? [[card.example, '']] : [];
}

function memoryBarNode(card, now = Date.now()) {
  const s = memoryStrength(card, now);
  return el('div', { class: `memory-bar${s > 0 ? '' : ' is-new'}` },
    el('span', { class: 'memory-label' }, '记忆强度'),
    el('div', { class: 'memory-track' }, el('i', { class: 'memory-fill', style: `width:${s}%` })),
    el('span', { class: 'memory-text' }, s > 0 ? `${s}% · ${memoryLabel(s)}` : memoryLabel(s)),
  );
}

const BACKLOG_THRESHOLD = 200;
function backlogNode(st) {
  if (st.dueAll.length <= BACKLOG_THRESHOLD) return null;
  const perDay = prefs.dailyReviewLimit > 0 ? prefs.dailyReviewLimit : Math.max(1, st.dueAll.length);
  const days = Math.max(1, Math.ceil(st.dueAll.length / perDay));
  const active = !!prefs.backlogLapsesFirst;
  return el('div', { class: 'backlog-bar' },
    el('span', {}, `积压 ${st.dueAll.length} 词，按每天 ${perDay} 约 ${days} 天消化`),
    el('button', {
      class: `small ${active ? 'primary' : 'ghost'}`,
      type: 'button',
      'aria-pressed': active ? 'true' : 'false',
      onclick: toggleBacklogMode,
    }, active ? '已开启：只复习最近忘的' : '只复习最近忘的'),
  );
}
function toggleBacklogMode() {
  stopAutoplay();
  prefs.backlogLapsesFirst = !prefs.backlogLapsesFirst;
  savePrefs();
  session.bank = '';
  bankSessions.clear();
  if (activeTab === 'vocab') advanceVocab();
  updateDailyUI();
  toast(prefs.backlogLapsesFirst ? '已开启：优先复习最近忘过的词（lapses > 0）' : '已关闭：恢复按到期时间复习');
}

let vocabScore = { cardId: '', recorder: null, status: 'idle', result: null, audioUrl: '', msg: '', els: null };

function revokeVocabScoreAudio() {
  if (vocabScore.audioUrl) {
    URL.revokeObjectURL(vocabScore.audioUrl);
    vocabScore.audioUrl = '';
  }
}

function resetVocabScore() {
  const rec = vocabScore.recorder;
  vocabScore.recorder = null;
  if (rec) rec.abort();
  revokeVocabScoreAudio();
  vocabScore.status = 'idle';
  vocabScore.result = null;
  vocabScore.msg = '';
  vocabScore.els = null;
}

function updateVocabScoreUI() {
  const els = vocabScore.els;
  if (!els) return;
  applyScoreBtn(els.btn, vocabScore.status, '录音评分');
  els.msg.textContent = vocabScore.msg || scoreStatusMsg(vocabScore.status);
  if (els.area) {
    els.area.classList.toggle('hidden', vocabScore.status === 'idle' && !vocabScore.result && !vocabScore.msg);
  }
  if (vocabScore.status === 'idle' && !vocabScore.result && els.result) els.result.replaceChildren();
}

function vocabScoreAreaNode(c) {
  const btn = el('button', { type: 'button', class: 'ghost score-action', id: 'v-record', onclick: onVocabScoreClick }, '录音评分');
  const msgEl = el('span', { class: 'hint', id: 'v-score-msg' });
  const resultEl = el('div', { class: 'score-result', id: 'v-score-result' });
  const area = el('div', { class: 'card-score', id: 'v-score-area' }, msgEl, resultEl);
  vocabScore.els = { btn, msg: msgEl, result: resultEl, area };
  updateVocabScoreUI();
  if (vocabScore.result) {
    renderScorePanel(resultEl, vocabScore.result, {
      audioUrl: vocabScore.audioUrl,
      onRetest: startVocabScore,
      targetLabel: `目标单词：${c.word}`,
    });
  }
  return area;
}

function onVocabScoreClick() {
  const rec = vocabScore.recorder;
  if (rec && rec.isRecording()) {
    rec.stop();
    return;
  }
  if (rec && rec.isBusy()) return;
  startVocabScore();
}

function startVocabScore() {
  const c = currentCard;
  if (!c) return;
  if (vocabScore.recorder && vocabScore.recorder.isBusy()) return;
  const prev = vocabScore.recorder;
  vocabScore.recorder = null;
  if (prev) prev.abort();
  revokeVocabScoreAudio();
  vocabScore.result = null;
  vocabScore.msg = '';
  vocabScore.status = 'starting';
  if (vocabScore.els && vocabScore.els.result) vocabScore.els.result.replaceChildren();
  updateVocabScoreUI();
  const expected = c.word;
  const rec = createScoreRecorder({
    expected,
    mode: 'word',
    onStatus: (s) => {
      if (vocabScore.recorder !== rec) return;
      if (s === 'aborted') {
        vocabScore.recorder = null;
        vocabScore.status = 'idle';
        vocabScore.msg = '';
        updateVocabScoreUI();
        return;
      }
      if (s === 'done') return;
      vocabScore.status = s;
      updateVocabScoreUI();
    },
    onTranscript: ({ text }) => {
      if (vocabScore.recorder !== rec || vocabScore.status !== 'recording') return;
      vocabScore.msg = `听到：${text}`;
      updateVocabScoreUI();
    },
    onDone: ({ result, url }) => {
      if (vocabScore.recorder !== rec) {
        URL.revokeObjectURL(url);
        return;
      }
      vocabScore.recorder = null;
      vocabScore.status = 'done';
      vocabScore.result = result;
      vocabScore.msg = '';
      vocabScore.audioUrl = url;
      updateVocabScoreUI();
      if (vocabScore.els && vocabScore.els.result) {
        renderScorePanel(vocabScore.els.result, result, {
          audioUrl: url,
          onRetest: startVocabScore,
          targetLabel: `目标单词：${expected}`,
        });
      }
    },
    onError: (code, err) => {
      if (vocabScore.recorder !== rec) return;
      vocabScore.recorder = null;
      vocabScore.status = 'idle';
      vocabScore.msg = scoreErrorText(code, err);
      updateVocabScoreUI();
    },
  });
  vocabScore.recorder = rec;
  rec.start();
}

function abortVocabScore() {
  const rec = vocabScore.recorder;
  if (rec && rec.isBusy()) {
    vocabScore.recorder = null;
    vocabScore.status = 'idle';
    vocabScore.msg = '';
    rec.abort();
    updateVocabScoreUI();
  }
}

let exScore = { cardId: '', idx: -1, text: '', recorder: null, status: 'idle', result: null, audioUrl: '', msg: '', els: null };

function revokeExScoreAudio() {
  if (exScore.audioUrl) {
    URL.revokeObjectURL(exScore.audioUrl);
    exScore.audioUrl = '';
  }
}

function resetExScore() {
  const rec = exScore.recorder;
  exScore.recorder = null;
  if (rec) rec.abort();
  revokeExScoreAudio();
  exScore.status = 'idle';
  exScore.idx = -1;
  exScore.text = '';
  exScore.result = null;
  exScore.msg = '';
  exScore.els = null;
}

function updateExScoreUI() {
  const els = exScore.els;
  if (!els) return;
  els.btns.forEach((btn, i) => {
    if (i === exScore.idx) {
      applyScoreBtn(btn, exScore.status, '录音评分');
    } else {
      btn.textContent = '录音评分';
      btn.classList.remove('recording');
      btn.disabled = false;
    }
  });
  els.msg.textContent = exScore.msg || scoreStatusMsg(exScore.status);
  if (els.area) {
    els.area.classList.toggle('hidden', exScore.status === 'idle' && !exScore.result && !exScore.msg);
  }
  if (exScore.status === 'idle' && !exScore.result && els.result) els.result.replaceChildren();
}

function exampleScoreAreaNode(btns) {
  const msgEl = el('span', { class: 'hint', id: 'ex-score-msg' });
  const resultEl = el('div', { class: 'score-result', id: 'ex-score-result' });
  const area = el('div', { class: 'card-score example-score-area', id: 'ex-score-area' }, msgEl, resultEl);
  exScore.els = { btns, msg: msgEl, result: resultEl, area };
  updateExScoreUI();
  if (exScore.result && exScore.idx >= 0) {
    renderScorePanel(resultEl, exScore.result, {
      audioUrl: exScore.audioUrl,
      onRetest: () => startExampleScore(exScore.idx, exScore.text),
      targetLabel: `目标例句：${exScore.text}`,
    });
  }
  return area;
}

function onExampleScoreClick(idx, text) {
  const rec = exScore.recorder;
  if (rec && exScore.idx === idx) {
    if (rec.isRecording()) {
      rec.stop();
      return;
    }
    if (rec.isBusy()) return;
  }
  startExampleScore(idx, text);
}

function startExampleScore(idx, text) {
  if (!currentCard) return;
  const list = exampleSentencesFor(currentCard);
  const target = list[idx] ? list[idx][0] : String(text || '');
  if (!target) return;
  const prev = exScore.recorder;
  exScore.recorder = null;
  if (prev) prev.abort();
  revokeExScoreAudio();
  exScore.idx = idx;
  exScore.text = target;
  exScore.result = null;
  exScore.msg = '';
  exScore.status = 'starting';
  if (exScore.els && exScore.els.result) exScore.els.result.replaceChildren();
  updateExScoreUI();
  const rec = createScoreRecorder({
    expected: target,
    mode: 'sentence',
    onStatus: (s) => {
      if (exScore.recorder !== rec) return;
      if (s === 'aborted') {
        exScore.recorder = null;
        exScore.status = 'idle';
        exScore.msg = '';
        updateExScoreUI();
        return;
      }
      if (s === 'done') return;
      exScore.status = s;
      updateExScoreUI();
    },
    onTranscript: ({ text: heard }) => {
      if (exScore.recorder !== rec || exScore.status !== 'recording') return;
      exScore.msg = `听到：${heard}`;
      updateExScoreUI();
    },
    onDone: ({ result, url }) => {
      if (exScore.recorder !== rec) {
        URL.revokeObjectURL(url);
        return;
      }
      exScore.recorder = null;
      exScore.status = 'done';
      exScore.result = result;
      exScore.msg = '';
      exScore.audioUrl = url;
      updateExScoreUI();
      if (exScore.els && exScore.els.result) {
        renderScorePanel(exScore.els.result, result, {
          audioUrl: url,
          onRetest: () => startExampleScore(idx, target),
          targetLabel: `目标例句：${target}`,
        });
      }
    },
    onError: (code, err) => {
      if (exScore.recorder !== rec) return;
      exScore.recorder = null;
      exScore.status = 'idle';
      exScore.msg = scoreErrorText(code, err);
      updateExScoreUI();
    },
  });
  exScore.recorder = rec;
  rec.start();
}

function abortExScore() {
  const rec = exScore.recorder;
  if (!rec || !rec.isBusy()) return;
  exScore.recorder = null;
  exScore.status = 'idle';
  exScore.msg = '';
  rec.abort();
  updateExScoreUI();
}

function paintVocabCard() {
  const now = Date.now();
  const st = vocabStats(prefs.bank, now);
  const start = startOfDay(now);
  ui.vNewToday.textContent = `${st.newToday.length}/${prefs.dailyNewLimit}`;
  ui.vDue.textContent = st.dueShown;
  if (ui.vDueNote) {
    const newLeft = st.newToday.filter((c) => c.lastReviewAt === null || c.lastReviewAt < start).length;
    ui.vDueNote.textContent = newLeft > 0 ? ` · 新词剩 ${newLeft}` : '';
    ui.vDue.title = '到点的复习词（受每日复习上限约束）；今日新词排在复习之后，按每日新词上限解锁';
  }
  ui.vUnlearned.textContent = st.unlearned;
  ui.vMastered.textContent = st.mastered;
  ui.vPos.textContent = currentCard && session.ids.length
    ? `今日队列 第 ${session.idx + 1} / ${session.ids.length} 个`
    : (autoplay.on && currentCard ? `连播 第 ${autoplay.idx + 1} / ${autoplay.list.length} 个` : '');
  ui.vPrev.disabled = session.ids.length <= 1;
  ui.vNext.disabled = session.ids.length <= 1;
  updateTodayPlan();
  updateStreakBar();

  const scoreCardId = currentCard ? currentCard.id : '';
  if (vocabScore.cardId !== scoreCardId) {
    resetVocabScore();
    vocabScore.cardId = scoreCardId;
  } else if (vocabScore.recorder && vocabScore.recorder.isBusy()) {
    const prev = vocabScore.recorder;
    vocabScore.recorder = null;
    prev.abort();
    vocabScore.status = 'idle';
    vocabScore.msg = '';
    vocabScore.result = null;
    revokeVocabScoreAudio();
    vocabScore.els = null;
  }

  if (exScore.cardId !== scoreCardId) {
    resetExScore();
    exScore.cardId = scoreCardId;
  } else if (exScore.recorder && exScore.recorder.isBusy()) {
    const prevEx = exScore.recorder;
    exScore.recorder = null;
    prevEx.abort();
    exScore.status = 'idle';
    exScore.msg = '';
    exScore.result = null;
    exScore.idx = -1;
    exScore.text = '';
    revokeExScoreAudio();
    exScore.els = null;
  }

  const box = ui.vCard;
  box.replaceChildren();
  const backlog = backlogNode(st);
  if (backlog) box.append(backlog);

  if (!currentCard) {
    if (!st.scope.length) {
      box.append(
        el('div', { class: 'empty' },
          el('p', { class: 'empty-title' }, '这个词库还没有单词'),
          el('p', { class: 'hint' }, '可以切换词库，或者添加新单词。'),
        ),
      );
      return;
    }
    if (isVacation(now)) {
      box.append(
        el('div', { class: 'empty' },
          el('p', { class: 'empty-title' }, '休假中'),
          el('p', { class: 'hint' }, `已暂停新词解锁，${vacationResumeText()}恢复；也可以点顶部黄条的“提前恢复”。`),
        ),
      );
      return;
    }
    let detail = `明天还有 ${st.dueTomorrow} 个词到期`;
    if (st.dueAll.length > 0 && st.reviewLeft === 0 && prefs.dailyReviewLimit > 0) {
      detail = `已到每日复习上限（${prefs.dailyReviewLimit}），还有 ${st.dueAll.length} 个到期词留到之后复习；明天还有 ${st.dueTomorrow} 个词到期；可在“每日计划设置”里调高上限`;
    } else if (st.dueAll.length > 0) {
      detail = `还有 ${st.dueAll.length} 个词到点了，切换标签或稍等 1 分钟后再回来复习`;
    } else if (st.unlearned > 0) {
      detail += `，还有 ${st.unlearned} 个未学习词会按每天 ${prefs.dailyNewLimit} 个解锁`;
    }
    box.append(
      el('div', { class: 'empty' },
        el('p', { class: 'empty-title' }, '今日词汇任务已完成'),
        el('p', { class: 'hint' }, `${detail}。`),
      ),
    );
    return;
  }

  const c = currentCard;
  if (prefs.quizMode === 'mix' && !autoplay.on) {
    renderQuizCard(box, c);
    return;
  }

  const scoreArea = vocabScoreAreaNode(c);
  const nodes = [
    comboBadgeNode(),
    el('div', { class: 'word' }, c.word),
    c.phonetic ? el('div', { class: 'phonetic' }, c.phonetic) : null,
    el('div', { class: 'card-actions' },
      el('button', { class: 'play-btn', onclick: () => speakWord(c) }, '播放'),
      vocabScore.els.btn,
      el('button', { class: 'ghost skip-btn', onclick: skipCurrentCard }, '太简单，跳过'),
    ),
    scoreArea,
    el('div', { class: 'meaning' }, c.meaning),
    memoryBarNode(c, now),
  ];
  if (isLeech(c) && !c.suspended) {
    nodes.push(el('div', { class: 'card-warn' },
      el('span', {}, `这个词忘了 ${c.lapses} 次，试试编辑助记/例句，或暂时挂起。 `),
      el('button', { class: 'small ghost', type: 'button', onclick: () => suspendCard(c, true) }, '挂起'),
    ));
  }
  const exBtns = [];
  const exNodes = exampleSentencesFor(c).map(([en, zh], i) => {
    const btn = el('button', { type: 'button', class: 'example-score-btn ghost', onclick: () => onExampleScoreClick(i, en) }, '录音评分');
    exBtns.push(btn);
    return el('div', { class: 'example-item' },
      el('div', { class: 'example-en' }, en),
      el('div', { class: 'example-foot' },
        el('button', { class: 'example-play', onclick: () => speak(en) }, '朗读'),
        btn,
        zh ? el('span', { class: 'example-zh' }, zh) : null,
      ),
    );
  });
  nodes.push(
    el('div', { class: 'examples' }, ...exNodes),
    exampleScoreAreaNode(exBtns),
    el('div', { class: 'grade-row' },
      gradeBtn('again', '1 忘了', hintFor(c, 'again')),
      gradeBtn('hard', '2 模糊', hintFor(c, 'hard')),
      gradeBtn('good', '3 记得', hintFor(c, 'good')),
    ),
    el('p', { class: 'hint' }, '快捷键：空格 播放 · 1 忘了 · 2 模糊 · 3 记得 · ← → 上/下一个 · P 连播 · Backspace 撤销上次评分/跳过 · 例句“录音评分”可跟读例句'),
  );
  box.append(...nodes.filter(Boolean));
}

function gradeBtn(result, label, hint) {
  const key = { again: '1', hard: '2', good: '3' }[result];
  return el('button', {
    class: `grade-btn ${result}`,
    type: 'button',
    'aria-label': `${label}（快捷键 ${key}）`,
    onclick: () => onGrade(result),
  },
    el('span', {}, label),
    el('small', {}, hint),
  );
}

function recordWordReview(bank) {
  const rec = todayRecord();
  rec.reviewByBank[bank] = (rec.reviewByBank[bank] || 0) + 1;
  rec.mastered = totalMasteredAll();
  saveDaily();
}

let combo = 0;
function bumpCombo(correct) {
  if (correct) {
    combo += 1;
    const rec = todayRecord();
    if (combo > (rec.maxCombo || 0)) {
      rec.maxCombo = combo;
      saveDaily();
    }
  } else {
    combo = 0;
  }
  updateDictCombo();
  return combo;
}
function comboBadgeNode() {
  if (combo < 2) return null;
  const cls = combo >= 50 ? 'hot50' : combo >= 20 ? 'hot20' : combo >= 10 ? 'hot10' : combo >= 5 ? 'hot5' : 'hot3';
  return el('div', { class: `combo-badge ${cls}` }, `🔥 连击 ×${combo}`);
}
function updateDictCombo() {
  if (!ui.dCombo) return;
  ui.dCombo.textContent = combo >= 2 ? `🔥 连击 ×${combo}` : '';
  ui.dCombo.classList.toggle('hot', combo >= 5);
}

function gradeCurrentCore(result) {
  const now = Date.now();
  const graded = gradeCard(currentCard, result, now);
  const updated = {
    ...graded,
    unlocked: { ...(graded.unlocked || {}), [prefs.bank]: bankUnlockedAt(graded, prefs.bank) ?? now },
    introduced: true,
    introducedAt: graded.introducedAt || now,
  };
  cards = cards.map((c) => (c.id === updated.id ? updated : c));
  saveCards();
  stats.reviews += 1;
  saveStats();
  recordWordReview(prefs.bank);
  bumpCombo(result === 'good');
  return updated;
}

function snapshotGrade() {
  const rec = todayRecord(false);
  return {
    card: currentCard ? { ...currentCard, unlocked: { ...(currentCard.unlocked || {}) } } : null,
    statsReviews: stats.reviews,
    reviewByBank: { ...(rec.reviewByBank || {}) },
    session: { bank: session.bank, ids: [...session.ids], idx: session.idx },
    combo,
  };
}

function undoLastGrade() {
  const snap = lastGradeUndo;
  lastGradeUndo = null;
  if (!snap || !snap.card) return;
  cards = cards.map((c) => (c.id === snap.card.id ? snap.card : c));
  saveCards();
  stats.reviews = snap.statsReviews;
  saveStats();
  const rec = todayRecord();
  rec.reviewByBank = { ...snap.reviewByBank };
  rec.mastered = totalMasteredAll();
  saveDaily();
  session = { bank: snap.session.bank, ids: [...snap.session.ids], idx: snap.session.idx };
  quiz = null;
  combo = snap.combo ?? 0;
  currentCard = cardById(snap.card.id) || null;
  hideToast();
  paintVocabCard();
  updateDailyUI();
  renderManageList();
  toast('已撤销上一次评分');
}

function onGrade(result) {
  if (!currentCard) return;
  if (prefs.quizMode === 'mix' && !autoplay.on) return;
  stopAutoplay();
  const prevId = currentCard.id;
  const snap = snapshotGrade();
  gradeCurrentCore(result);
  lastGradeUndo = snap;
  removeCurrentFromSession();
  updateDailyUI();
  toast(`已标记“${GRADE_NAME[result]}”`, 5000, { label: '撤销', onclick: undoLastGrade });
  if (prefs.autoReadNew && activeTab === 'vocab' && currentCard && currentCard.id !== prevId) {
    speakWord(currentCard);
  }
}

function suspendCard(c, next = false) {
  if (!c) return;
  stopAutoplay();
  cards = cards.map((x) => (x.id === c.id ? { ...x, suspended: true } : x));
  saveCards();
  removeCurrentFromSession();
  updateDailyUI();
  renderManageListSafe();
  toast(`已挂起“${c.word}”，可在“词库管理 → 已挂起”里恢复`);
}
function renderManageListSafe() {
  if (ui.manageBox && ui.manageBox.open) renderManageList();
}

function skipCurrentCard() {
  if (!currentCard) return;
  stopAutoplay();
  const snap = snapshotGrade();
  const now = Date.now();
  const c = currentCard;
  const updated = {
    ...c,
    unlocked: { ...(c.unlocked || {}), [prefs.bank]: bankUnlockedAt(c, prefs.bank) ?? now },
    introduced: true,
    introducedAt: c.introducedAt || now,
    box: MAX_BOX,
    due: now + BOX_INTERVALS[MAX_BOX],
    reps: c.reps + 1,
    lastReviewAt: now,
  };
  cards = cards.map((x) => (x.id === updated.id ? updated : x));
  saveCards();
  lastGradeUndo = snap;
  recordWordReview(prefs.bank);
  removeCurrentFromSession();
  updateDailyUI();
  renderManageList();
  toast(`已把“${updated.word}”标记为熟悉，跳过学习`, 5000, { label: '撤销', onclick: undoLastGrade });
}

function makeCardAvailableNow(card, now = Date.now()) {
  const ts = startOfDay(now) - 1;
  card.unlocked = { ...(card.unlocked || {}), mine: ts };
  card.introduced = true;
  if (!card.introducedAt) card.introducedAt = ts;
  card.due = Math.min(card.due, now);
  delete card.availableAt;
}

/* ---------------- 混合题型（R6） ---------------- */

let quiz = null;
let lastGradeUndo = null;
let commonRankMapCache = null;

function commonRankMap() {
  if (!commonRankMapCache) {
    commonRankMapCache = new Map(DAILY_COMMON_ORDER.map((w, i) => [String(w).toLowerCase(), i]));
  }
  return commonRankMapCache;
}

function quizPoolFor(card) {
  const rank = commonRankMap();
  return bankList(prefs.bank)
    .filter((x) => x.id !== card.id && x.meaning && x.word)
    .map((x, i) => ({ x, i, r: rank.has(x.word.toLowerCase()) ? rank.get(x.word.toLowerCase()) : 1e9 }))
    .sort((a, b) => (a.r - b.r) || (a.i - b.i))
    .map((v) => v.x);
}

function ensureQuiz(c) {
  if (quiz && quiz.cardId === c.id && quiz.cardReps === c.reps) return quiz;
  const pool = quizPoolFor(c);
  const q = makeQuiz({ card: c, examples: exampleSentencesFor(c), pool });
  quiz = { cardId: c.id, cardReps: c.reps, q, answered: false, correct: null, response: null };
  return quiz;
}

function speakQuizAudio(text) {
  if (!synth) {
    toast('当前浏览器不支持语音合成，建议用 Chrome / Edge / Safari');
    return;
  }
  stopSpeechTTS();
  synth.cancel();
  synth.speak(makeUtterance(text));
}

function renderQuizCard(box, c) {
  const st = ensureQuiz(c);
  const q = st.q;
  const active = !st.answered;
  const wrap = el('div', { class: 'quiz-box' });
  wrap.append(el('div', { class: 'quiz-title' }, `题型：${QUIZ_TYPES[q.type]} · 第 ${session.idx + 1} / ${session.ids.length} 个`));
  const badge = comboBadgeNode();
  if (badge) wrap.append(badge);
  if (q.type === 'meaning') {
    wrap.append(
      el('div', { class: 'quiz-prompt' }, q.word),
      q.phonetic ? el('div', { class: 'phonetic' }, q.phonetic) : null,
      el('div', { class: 'card-actions' }, el('button', { class: 'play-btn', type: 'button', onclick: () => speakQuizAudio(q.word) }, '播放')),
    );
  } else if (q.type === 'word') {
    wrap.append(el('div', { class: 'quiz-prompt' }, q.meaning));
  } else if (q.type === 'spelling') {
    wrap.append(
      el('div', { class: 'quiz-prompt' }, q.prompt),
      q.meaning ? el('div', { class: 'hint' }, `释义提示：${q.meaning}`) : null,
      el('div', { class: 'card-actions' }, el('button', { class: 'play-btn', type: 'button', onclick: () => speakQuizAudio(q.word) }, '播放发音')),
    );
  } else if (q.type === 'listen') {
    wrap.append(
      el('div', { class: 'quiz-prompt' }, q.prompt),
      el('div', { class: 'card-actions' }, el('button', { class: 'play-btn', type: 'button', onclick: () => speakQuizAudio(q.word) }, '▶ 再听一次')),
    );
  } else {
    wrap.append(
      el('div', { class: 'quiz-cloze' }, q.prompt),
      el('div', { class: 'hint' }, `提示：${q.meaning}`),
    );
  }
  wrap.append(memoryBarNode(c));
  if (q.type === 'meaning' || q.type === 'word' || q.type === 'listen') {
    const opts = el('div', { class: 'quiz-options' });
    q.options.forEach((o, i) => {
      let cls = 'quiz-option';
      if (st.answered) {
        if (i === q.answerIndex) cls += ' correct';
        else if (i === st.response) cls += ' wrong';
      }
      opts.append(el('button', { class: cls, type: 'button', disabled: !active, onclick: () => answerQuiz(i) },
        el('b', {}, `${'ABCD'[i]}. `), q.type === 'word' ? o.word : o.meaning));
    });
    wrap.append(opts);
  } else {
    const input = el('input', {
      type: 'text',
      placeholder: q.type === 'cloze' ? '填入缺失的单词' : '输入你听到的单词',
      autocomplete: 'off',
      autocapitalize: 'off',
      spellcheck: 'false',
      disabled: st.answered ? true : undefined,
    });
    if (st.answered) input.value = st.response || '';
    const submit = () => { if (!st.answered) answerQuiz(input.value); };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        if (st.answered) quizContinue();
        else submit();
      }
    });
    wrap.append(el('div', { class: 'quiz-input-row' }, input, el('button', { class: 'primary', type: 'button', disabled: !active, onclick: submit }, '提交')));
    if (active) setTimeout(() => input.focus(), 0);
  }
  if (st.answered) {
    if (q.type === 'spelling' || q.type === 'cloze') {
      wrap.append(
        el('div', { class: `quiz-feedback ${st.correct ? 'ok' : 'bad'}` }, st.correct ? '✓ 正确' : `✗ 正确拼写：${q.answer}`),
        el('div', { class: 'quiz-answer' }, `单词：${q.word} ${q.phonetic || ''} · 释义：${q.meaning}`),
      );
    } else {
      wrap.append(
        el('div', { class: `quiz-feedback ${st.correct ? 'ok' : 'bad'}` }, st.correct ? '✓ 答对了，已记为“记得”' : '✗ 答错了，已记为“忘了”，1 分钟后会再出现'),
        el('div', { class: 'quiz-answer' }, q.type === 'listen' ? `单词：${q.word} ${q.phonetic || ''} · 释义：${q.meaning}` : `释义：${q.meaning}`),
      );
    }
    wrap.append(el('button', { class: 'primary quiz-continue', type: 'button', onclick: quizContinue }, '继续 (Enter)'));
  } else {
    wrap.append(el('p', { class: 'hint' }, '答对记为“记得”，答错记为“忘了”；在「复习题型」里可以切回翻卡自评'));
  }
  box.append(wrap);
  if ((q.type === 'spelling' || q.type === 'listen') && active) setTimeout(() => speakQuizAudio(q.word), 60);
}

function answerQuiz(response) {
  if (!quiz || quiz.answered || !currentCard) return;
  if ((quiz.q.type === 'spelling' || quiz.q.type === 'cloze') && !String(response || '').trim()) {
    toast('先输入答案');
    return;
  }
  const correct = checkQuizAnswer(quiz.q, response);
  quiz.answered = true;
  quiz.correct = correct;
  quiz.response = response;
  const snap = snapshotGrade();
  gradeCurrentCore(correct ? 'good' : 'again');
  lastGradeUndo = snap;
  removeCurrentFromSession(false);
  updateDailyUI();
  paintVocabCard();
  toast(`已标记“${correct ? '记得' : '忘了'}”`, 5000, { label: '撤销', onclick: undoLastGrade });
}

function quizContinue() {
  if (!quiz || !quiz.answered) return;
  quiz = null;
  advanceVocab();
  updateDailyUI();
}

function focusMineCard(card, extras = []) {
  if (!card) return;
  bankSessions.delete('mine');
  if (prefs.bank !== 'mine') switchBank('mine');
  if (session.bank !== 'mine' || !session.ids.length) buildSession('mine');
  for (const c of [...extras, card]) {
    if (c && !session.ids.includes(c.id)) session.ids.push(c.id);
  }
  session.idx = session.ids.indexOf(card.id);
  if (activeTab === 'vocab') syncCurrentFromSession();
}

function addWordFromForm(e) {
  e.preventDefault();
  const word = ui.addWord.value.trim();
  const meaning = ui.addMeaning.value.trim();
  if (!word || !meaning) {
    toast('单词和释义都要填');
    return;
  }
  const existing = findCard(word);
  if (existing && existing.banks.includes('mine')) {
    toast('我的词库里已经有这个词了');
    return;
  }
  let addedCard;
  if (existing) {
    existing.banks = [...existing.banks, 'mine'];
    addedCard = existing;
  } else {
    addedCard = {
      ...newCard({
        word,
        meaning,
        phonetic: ui.addPhonetic.value,
        example: ui.addExample.value,
      }),
      unlocked: {},
    };
    cards.push(addedCard);
  }
  makeCardAvailableNow(addedCard);
  saveCards();
  ui.addForm.reset();
  toast(`已添加到我的词库：${word}`);
  paintBankBar();
  focusMineCard(addedCard);
  updateDailyUI();
  renderManageList();
}

function importBulk() {
  const lines = ui.bulkInput.value.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!lines.length) {
    toast('先粘贴要导入的内容');
    return;
  }
  let added = 0;
  let dup = 0;
  let bad = 0;
  let lastAdded = null;
  const addedCards = [];
  for (const line of lines) {
    const [word = '', meaning = '', example = ''] = line.split('|').map((s) => s.trim());
    if (!word || !meaning) {
      bad += 1;
      continue;
    }
    const existing = findCard(word);
    if (existing && existing.banks.includes('mine')) {
      dup += 1;
      continue;
    }
    if (existing) {
      existing.banks = [...existing.banks, 'mine'];
      lastAdded = existing;
    } else {
      lastAdded = { ...newCard({ word, meaning, example }), unlocked: {} };
      cards.push(lastAdded);
    }
    makeCardAvailableNow(lastAdded);
    addedCards.push(lastAdded);
    added += 1;
  }
  if (added > 0) {
    saveCards();
    ui.bulkInput.value = '';
    focusMineCard(lastAdded, addedCards);
    paintBankBar();
    updateDailyUI();
    renderManageList();
  }
  const parts = [`新增 ${added} 个到我的词库`];
  if (dup) parts.push(`重复跳过 ${dup} 个`);
  if (bad) parts.push(`格式不对跳过 ${bad} 行`);
  toast(parts.join('，'));
}

/* ---------------- 词库管理 ---------------- */

let mgEditingId = null;

function mineCards() {
  return cards.filter((c) => c.banks.includes('mine'));
}

function manageMatchFilter(c, filter, now) {
  if (filter === 'suspended') return !!c.suspended;
  if (filter === 'leech') return isLeech(c) && !c.suspended;
  if (filter === 'deferred') return !c.suspended && Number(c.availableAt) > now;
  const unlocked = bankUnlockedAt(c, 'mine') !== null;
  if (filter === 'new') return !c.suspended && !unlocked && !(Number(c.availableAt) > now);
  if (filter === 'mastered') return !c.suspended && unlocked && c.box >= 4;
  if (filter === 'learning') return !c.suspended && unlocked && c.box < 4;
  return true;
}

function manageTag(c, now) {
  if (c.suspended) return { text: '已挂起', cls: ' leech suspended' };
  if (Number(c.availableAt) > now) return { text: '待明日新词', cls: ' deferred' };
  const unlocked = bankUnlockedAt(c, 'mine') !== null;
  const base = unlocked ? (c.box >= 4 ? '已掌握' : '学习中') : '未学习';
  if (isLeech(c)) return { text: `顽固词（忘 ${c.lapses} 次）· ${base}`, cls: ' leech' };
  return { text: base, cls: '' };
}

function unsuspendWord(id) {
  const c = cardById(id);
  if (!c) return;
  cards = cards.map((x) => {
    if (x.id !== id) return x;
    const next = { ...x };
    delete next.suspended;
    return next;
  });
  saveCards();
  paintBankBar();
  if (prefs.bank === 'mine' || session.bank === prefs.bank) {
    if (session.bank === prefs.bank && session.ids.length) syncCurrentFromSession();
    else advanceVocab();
  }
  renderManageListSafe();
  updateDailyUI();
  toast(`已恢复“${c.word}”`);
}

function renderManageList() {
  if (!ui.mgList) return;
  const q = ui.mgSearch.value.trim().toLowerCase();
  const filter = ui.mgFilter ? ui.mgFilter.value : 'all';
  const now = Date.now();
  const list = mineCards().filter((c) =>
    manageMatchFilter(c, filter, now)
    && (!q
      || c.word.toLowerCase().includes(q)
      || c.meaning.toLowerCase().includes(q)
      || (c.example || '').toLowerCase().includes(q)));
  ui.mgList.replaceChildren();
  if (!list.length) {
    ui.mgList.append(el('div', { class: 'mg-empty' }, q ? '没有匹配的单词' : '这个筛选下没有单词'));
    return;
  }
  for (const c of list) {
    if (mgEditingId === c.id) {
      const meaningInput = el('input', { value: c.meaning, placeholder: '中文释义' });
      const exampleInput = el('input', { value: c.example || '', placeholder: '例句（可选）' });
      const save = () => {
        const meaning = meaningInput.value.trim();
        if (!meaning) {
          toast('释义不能为空');
          return;
        }
        cards = cards.map((x) => (x.id === c.id ? { ...x, meaning, example: exampleInput.value.trim() } : x));
        saveCards();
        mgEditingId = null;
        renderManageList();
        paintVocabCard();
        if (activeTab === 'vocab') advanceVocab();
        toast('已保存修改');
      };
      ui.mgList.append(
        el('div', { class: 'mg-row' },
          el('div', { class: 'mg-main' },
            el('span', { class: 'mg-word' }, c.word),
            c.phonetic ? el('span', { class: 'mg-phonetic' }, c.phonetic) : null,
          ),
          el('div', { class: 'mg-edit-form' },
            meaningInput,
            exampleInput,
            el('div', { class: 'mg-actions' },
              el('button', { class: 'small primary', type: 'button', onclick: save }, '保存'),
              el('button', { class: 'small ghost', type: 'button', onclick: () => { mgEditingId = null; renderManageList(); } }, '取消'),
            ),
          ),
        ),
      );
      meaningInput.focus();
      continue;
    }
    const tag = manageTag(c, now);
    const actions = el('div', { class: 'mg-actions' },
      el('button', { class: 'small ghost', type: 'button', onclick: () => { mgEditingId = c.id; renderManageList(); } }, '编辑'),
      el('button', { class: 'small ghost', type: 'button', onclick: () => deleteMineWord(c.id) }, '删除'),
    );
    if (c.suspended) {
      actions.append(el('button', { class: 'small primary', type: 'button', onclick: () => unsuspendWord(c.id) }, '恢复'));
    } else {
      actions.append(
        el('button', { class: 'small ghost', type: 'button', onclick: () => markWordKnown(c.id) }, '标记已认识'),
        el('button', { class: 'small ghost', type: 'button', onclick: () => suspendCard(c) }, '挂起'),
      );
    }
    ui.mgList.append(
      el('div', { class: 'mg-row' },
        el('div', { class: 'mg-main' },
          el('span', { class: 'mg-word' }, c.word),
          c.phonetic ? el('span', { class: 'mg-phonetic' }, c.phonetic) : null,
          el('span', { class: `mg-tag${tag.cls}` }, tag.text),
          c.fromSpeech ? el('span', { class: 'mg-tag' }, '来自演讲') : null,
        ),
        el('div', { class: 'mg-meaning' }, c.meaning),
        c.example ? el('div', { class: 'mg-example' }, c.example) : null,
        isLeech(c) && !c.suspended
          ? el('div', { class: 'mg-warn' }, `这个词已经忘了 ${c.lapses} 次，可以编辑释义或例句，或者先挂起，避免每次复习都被它拖住。`)
          : null,
        actions,
      ),
    );
  }
}

function deleteMineWord(id) {
  const c = cardById(id);
  if (!c) return;
  if (!confirm(`删除“${c.word}”？这个单词的学习进度也会一起删掉。`)) return;
  if (c.banks.length > 1) {
    cards = cards.map((x) => {
      if (x.id !== id) return x;
      const unlocked = { ...(x.unlocked || {}) };
      delete unlocked.mine;
      return { ...x, banks: x.banks.filter((b) => b !== 'mine'), unlocked };
    });
  } else {
    cards = cards.filter((x) => x.id !== id);
  }
  saveCards();
  bankSessions.delete('mine');
  session.ids = session.ids.filter((x) => x !== id);
  if (prefs.bank === 'mine') syncCurrentFromSession(); else paintVocabCard();
  paintBankBar();
  renderManageList();
  updateDailyUI();
  toast(`已删除：${c.word}`);
}

function markWordKnown(id) {
  const c = cardById(id);
  if (!c) return;
  const now = Date.now();
  const updated = {
    ...c,
    unlocked: { ...(c.unlocked || {}), mine: bankUnlockedAt(c, 'mine') ?? now },
    introduced: true,
    introducedAt: c.introducedAt || now,
    box: MAX_BOX,
    due: now + BOX_INTERVALS[MAX_BOX],
    reps: c.reps + 1,
    lastReviewAt: now,
  };
  cards = cards.map((x) => (x.id === id ? updated : x));
  saveCards();
  touchDailyMastered();
  session.ids = session.ids.filter((x) => x !== id);
  if (prefs.bank === 'mine' || prefs.bank === 'cet4') {
    if (session.bank === prefs.bank) syncCurrentFromSession(); else paintVocabCard();
  }
  renderManageList();
  updateDailyUI();
  toast(`已把“${c.word}”标记为认识`);
}

function resetBankProgress() {
  const bank = prefs.bank;
  const name = BANK_DEFS[bank].name;
  if (!confirm(`重置“${name}”的学习进度？\n\n当前词库里的单词会回到“未学习”状态，复习记录清空；自建词不会被删除。`)) return;
  const now = Date.now();
  let count = 0;
  cards = cards.map((c) => {
    if (!c.banks.includes(bank)) return c;
    count += 1;
    const unlocked = { ...(c.unlocked || {}) };
    delete unlocked[bank];
    const stillUnlocked = Object.keys(unlocked).length > 0;
    return {
      ...c,
      unlocked,
      box: 0,
      due: now,
      lapses: 0,
      reps: 0,
      lastReviewAt: null,
      introduced: stillUnlocked,
      introducedAt: stillUnlocked ? c.introducedAt : null,
    };
  });
  saveCards();
  mgEditingId = null;
  const rec = daily[todayKey()];
  if (rec && rec.reviewByBank) rec.reviewByBank[bank] = 0;
  if (rec) {
    rec.mastered = totalMasteredAll();
    saveDaily();
  }
  paintBankBar();
  bankSessions.clear();
  buildSession(bank);
  renderManageList();
  updateDailyUI();
  toast(`已重置“${name}”的学习进度（共 ${count} 个词）`);
}

/* ---------------- 学习游戏 / 打卡海报 / 定级测试 ---------------- */

const games = { mode: '', challenge: null, match: null, timer: null };

function updateGameEntries() {
  if (!ui.btnChallenge) return;
  const done = challengeDoneToday();
  const busy = !!games.mode;
  ui.btnChallenge.disabled = !!done || busy;
  ui.btnChallenge.textContent = done ? `今日挑战已完成（${done.score} 分）` : '60 秒限时挑战';
  ui.btnChallenge.title = done ? '每天一次，明天再来' : '60 秒看词选义，答对得分，不改变复习进度';
  if (ui.btnMatch) {
    ui.btnMatch.disabled = busy;
    ui.btnMatch.title = '中英连连看：配对 6 组单词和释义';
  }
}

function challengeDoneToday() {
  const key = todayKey();
  return (stats.challenge?.history || []).find((h) => h.date === key) || null;
}

function showGamePanel() {
  if (ui.vCard) ui.vCard.classList.add('hidden');
  if (ui.vNav) ui.vNav.classList.add('hidden');
  if (ui.gamePanel) {
    ui.gamePanel.classList.remove('hidden');
    ui.gamePanel.replaceChildren();
  }
  updateGameEntries();
}

function stopGame() {
  if (games.timer) {
    clearInterval(games.timer);
    games.timer = null;
  }
  if (games.challenge) clearTimeout(games.challenge.pending);
  games.mode = '';
  games.challenge = null;
  games.match = null;
  if (ui.gamePanel) {
    ui.gamePanel.classList.add('hidden');
    ui.gamePanel.replaceChildren();
  }
  if (ui.vCard) ui.vCard.classList.remove('hidden');
  if (ui.vNav) ui.vNav.classList.remove('hidden');
  updateGameEntries();
}

function exitGame() {
  stopGame();
  if (activeTab === 'vocab') paintVocabCard();
  updateDailyUI();
}

function startChallenge() {
  if (games.mode) return;
  if (challengeDoneToday()) {
    toast('今天的限时挑战已经完成，明天再来');
    return;
  }
  const st = vocabStats(prefs.bank);
  let pool = [...new Set([...st.unlocked, ...bankList(prefs.bank)])].filter((c) => c && !c.suspended && c.word && c.meaning);
  if (pool.length < 4) pool = cards.filter((c) => !c.suspended && c.word && c.meaning);
  if (pool.length < 4) {
    toast('至少要有 4 个单词才能开始挑战');
    return;
  }
  stopAutoplay();
  if (synth) synth.cancel();
  const startAt = Date.now();
  games.mode = 'challenge';
  games.challenge = {
    pool,
    score: 0,
    answered: 0,
    streak: 0,
    bestStreak: 0,
    startAt,
    endsAt: startAt + 60_000,
    q: null,
    feedback: null,
    pending: null,
    done: false,
    timedOut: false,
  };
  showGamePanel();
  nextChallengeQuestion();
  games.timer = setInterval(challengeTick, 200);
}

function challengeTick() {
  const c = games.challenge;
  if (!c || c.done) {
    if (games.timer) {
      clearInterval(games.timer);
      games.timer = null;
    }
    return;
  }
  const now = Date.now();
  const left = Math.max(0, Math.ceil((c.endsAt - now) / 1000));
  const leftEl = $('ch-left');
  if (leftEl) leftEl.textContent = String(left);
  if (now >= c.endsAt) endChallenge(true);
}

function nextChallengeQuestion() {
  const c = games.challenge;
  if (!c || c.done) return;
  const q = makeChallengeQuestion(c.pool);
  if (!q) {
    endChallenge(false);
    return;
  }
  c.q = q;
  c.feedback = null;
  renderChallenge();
}

function renderChallenge() {
  const c = games.challenge;
  if (!c) return;
  const left = Math.max(0, Math.ceil((c.endsAt - Date.now()) / 1000));
  const wrap = el('div', { class: 'game-box challenge-box' });
  wrap.append(
    el('div', { class: 'game-status' },
      el('span', {}, '剩余 ', el('b', { id: 'ch-left' }, String(left)), ' 秒'),
      el('span', {}, '得分 ', el('b', { id: 'ch-score' }, String(c.score))),
      el('span', {}, '连对 ', el('b', { id: 'ch-streak' }, String(c.streak))),
      el('span', { class: 'hint' }, '快捷键 A–D / 1–4'),
      el('button', { class: 'ghost small', type: 'button', id: 'ch-end', onclick: () => endChallenge(false) }, '结束并结算'),
    ),
  );
  const q = c.q;
  if (!q) {
    ui.gamePanel.replaceChildren(wrap);
    return;
  }
  wrap.append(
    el('div', { class: 'quiz-prompt' }, q.word),
    q.phonetic ? el('div', { class: 'phonetic' }, q.phonetic) : null,
  );
  const opts = el('div', { class: 'quiz-options' });
  q.options.forEach((o, i) => {
    let cls = 'quiz-option';
    if (c.feedback) {
      if (i === q.answerIndex) cls += ' correct';
      else if (i === c.feedback.picked) cls += ' wrong';
    }
    opts.append(el('button', {
      class: cls,
      type: 'button',
      'data-idx': i,
      disabled: !!c.feedback || c.done,
      onclick: () => answerChallenge(i),
    }, el('b', {}, `${'ABCD'[i]}. `), o.meaning));
  });
  wrap.append(opts);
  if (c.feedback) {
    wrap.append(el('div', { class: `quiz-feedback ${c.feedback.correct ? 'ok' : 'bad'}` },
      c.feedback.correct ? '✓ 答对了' : `✗ 正确答案：${q.options[q.answerIndex].meaning}`));
  }
  ui.gamePanel.replaceChildren(wrap);
}

function answerChallenge(i) {
  const c = games.challenge;
  if (!c || c.done || c.feedback || !c.q) return;
  const correct = i === c.q.answerIndex;
  c.answered += 1;
  if (correct) {
    c.score += 1;
    c.streak += 1;
    c.bestStreak = Math.max(c.bestStreak, c.streak);
  } else {
    c.streak = 0;
  }
  c.feedback = { picked: i, correct };
  renderChallenge();
  clearTimeout(c.pending);
  c.pending = setTimeout(() => {
    if (games.challenge !== c || c.done) return;
    nextChallengeQuestion();
  }, correct ? 240 : 700);
}

function endChallenge(timedOut) {
  const c = games.challenge;
  if (!c || c.done) return;
  if (!timedOut && c.answered === 0) {
    exitGame();
    toast('已退出挑战，本次不计入');
    return;
  }
  c.done = true;
  c.timedOut = !!timedOut;
  clearTimeout(c.pending);
  if (games.timer) {
    clearInterval(games.timer);
    games.timer = null;
  }
  const now = Date.now();
  const rec = { date: todayKey(), score: c.score, answered: c.answered, at: now };
  const hist = Array.isArray(stats.challenge.history) ? stats.challenge.history : [];
  hist.push(rec);
  stats.challenge.history = hist.slice(-30);
  if (c.score > stats.challenge.best) stats.challenge.best = c.score;
  saveStats();
  games.mode = '';
  ui.gamePanel.replaceChildren(el('div', { class: 'game-box challenge-box' },
    el('h3', {}, c.timedOut ? '时间到！' : '挑战结束'),
    el('div', { class: 'game-result' },
      '得分 ', el('b', { id: 'ch-result-score' }, String(c.score)), ' 分 · 答对 ',
      el('b', {}, String(c.score)), ' / ', String(c.answered), ' 题 · 最高连对 ', String(c.bestStreak),
    ),
    el('div', { class: 'hint' }, `历史最佳 ${stats.challenge.best} 分 · 每天可挑战一次，不改变复习进度`),
    el('div', { class: 'play-row' },
      el('button', { class: 'primary', type: 'button', id: 'ch-back', onclick: exitGame }, '返回背单词'),
    ),
  ));
  updateGameEntries();
  updateDailyUI();
}

function startMatch() {
  if (games.mode) return;
  const sessionCards = session.bank === prefs.bank ? session.ids.map(cardById).filter(Boolean) : [];
  const leech = cards.filter((c) => c.banks.includes(prefs.bank) && !c.suspended && ((c.lapses || 0) > 0 || (c.reps || 0) > 0));
  const pool = [...sessionCards, ...leech, ...bankList(prefs.bank)];
  const game = buildMatchGame(pool, { pairs: 6 });
  if (!game) {
    toast('当前词库里可用的单词不足 6 个，先去背几个词再来玩');
    return;
  }
  stopAutoplay();
  if (synth) synth.cancel();
  games.mode = 'match';
  games.match = {
    pairs: game.pairs,
    selected: null,
    matched: new Set(),
    locks: new Set(),
    mistakes: 0,
    startAt: Date.now(),
    elapsedMs: 0,
    done: false,
  };
  showGamePanel();
  renderMatch();
  games.timer = setInterval(() => {
    const m = games.match;
    if (!m || m.done) return;
    m.elapsedMs = Date.now() - m.startAt;
    const t = $('mt-time');
    if (t) t.textContent = (m.elapsedMs / 1000).toFixed(1);
  }, 100);
}

function shuffleArr(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function matchTileNode(pair, kind, pairIdx) {
  const tile = el('button', {
    class: 'match-tile',
    type: 'button',
    'data-pair': String(pairIdx),
    'data-kind': kind,
    onclick: () => onMatchTile(pairIdx, kind, tile),
  }, kind === 'word' ? pair.word : pair.meaning);
  return tile;
}

function renderMatch() {
  const m = games.match;
  if (!m) return;
  if (m.done) {
    renderMatchResult();
    return;
  }
  const wrap = el('div', { class: 'game-box match-box' });
  wrap.append(
    el('div', { class: 'game-status' },
      el('span', {}, '中英连连看 · 用时 ', el('b', { id: 'mt-time' }, '0.0'), ' 秒'),
      el('span', {}, '失误 ', el('b', { id: 'mt-mist' }, String(m.mistakes))),
      el('span', { class: 'hint' }, '点一个英文，再点它对应的中文释义'),
      el('button', { class: 'ghost small', type: 'button', id: 'mt-exit', onclick: exitGame }, '退出'),
    ),
  );
  const left = el('div', { class: 'match-col' });
  const right = el('div', { class: 'match-col' });
  for (const idx of shuffleArr(m.pairs.map((_, i) => i))) left.append(matchTileNode(m.pairs[idx], 'word', idx));
  for (const idx of shuffleArr(m.pairs.map((_, i) => i))) right.append(matchTileNode(m.pairs[idx], 'meaning', idx));
  wrap.append(el('div', { class: 'match-cols' }, left, right));
  ui.gamePanel.replaceChildren(wrap);
}

function onMatchTile(pairIdx, kind, tile) {
  const m = games.match;
  if (!m || m.done) return;
  if (m.matched.has(pairIdx) || m.locks.has(pairIdx)) return;
  if (m.selected && m.selected.pair === pairIdx && m.selected.kind === kind) {
    m.selected.el.classList.remove('selected');
    m.selected = null;
    return;
  }
  if (!m.selected) {
    m.selected = { pair: pairIdx, kind, el: tile };
    tile.classList.add('selected');
    return;
  }
  const first = m.selected;
  m.selected = null;
  first.el.classList.remove('selected');
  if (first.pair === pairIdx) {
    m.matched.add(pairIdx);
    first.el.classList.add('matched');
    tile.classList.add('matched');
    first.el.disabled = true;
    tile.disabled = true;
    if (m.matched.size === m.pairs.length) finishMatch();
    return;
  }
  m.mistakes += 1;
  const mt = $('mt-mist');
  if (mt) mt.textContent = String(m.mistakes);
  m.locks.add(first.pair);
  m.locks.add(pairIdx);
  first.el.classList.add('wrong');
  tile.classList.add('wrong');
  setTimeout(() => {
    if (games.match !== m || m.done) return;
    first.el.classList.remove('wrong');
    tile.classList.remove('wrong');
    m.locks.delete(first.pair);
    m.locks.delete(pairIdx);
  }, 420);
}

function finishMatch() {
  const m = games.match;
  if (!m || m.done) return;
  m.done = true;
  m.elapsedMs = Math.max(1, Date.now() - m.startAt);
  if (games.timer) {
    clearInterval(games.timer);
    games.timer = null;
  }
  const hist = Array.isArray(stats.match.history) ? stats.match.history : [];
  hist.push({ at: Date.now(), ms: m.elapsedMs, mistakes: m.mistakes });
  stats.match.history = hist.slice(-20);
  stats.match.plays = (stats.match.plays || 0) + 1;
  if (!stats.match.bestMs || m.elapsedMs < stats.match.bestMs) stats.match.bestMs = m.elapsedMs;
  saveStats();
  games.mode = '';
  renderMatchResult();
  updateGameEntries();
  updateDailyUI();
}

function renderMatchResult() {
  const m = games.match;
  if (!m) return;
  const best = stats.match.bestMs;
  ui.gamePanel.replaceChildren(el('div', { class: 'game-box match-box' },
    el('h3', {}, '全部配对完成！'),
    el('div', { class: 'game-result' },
      '用时 ', el('b', { id: 'mt-result' }, (m.elapsedMs / 1000).toFixed(1)), ' 秒 · 失误 ', String(m.mistakes), ' 次',
    ),
    best ? el('div', { class: 'hint' }, `历史最快 ${(best / 1000).toFixed(1)} 秒`) : null,
    el('div', { class: 'play-row' },
      el('button', { class: 'primary', type: 'button', id: 'mt-again', onclick: () => { stopGame(); startMatch(); } }, '再来一局'),
      el('button', { class: 'ghost', type: 'button', id: 'mt-back', onclick: exitGame }, '返回背单词'),
    ),
  ));
}

function renderPoster() {
  if (!ui.posterBox) return;
  const now = Date.now();
  const key = dateKey(now);
  const rec = todayRecord(false);
  const streak = computeStreak(daily, now);
  const wordsToday = reviewedCount(rec);
  const sentToday = (rec.dictDone || 0) + (rec.shadowDone || 0);
  const learnToday = cards.filter((c) => c.introduced && c.introducedAt && dateKey(c.introducedAt) === key).length;
  const masteredNow = totalMasteredAll();
  const provScene = SENTENCE_SCENES.find((s) => s.id === 'proverb');
  const provList = provScene && Array.isArray(provScene.sentences) ? provScene.sentences : [];
  let quoteEn = '';
  let quoteZh = '';
  if (provList.length) {
    const seed = [...key].reduce((a, ch) => a + ch.charCodeAt(0), 0);
    quoteEn = provList[seed % provList.length];
    quoteZh = sentenceZhFor(quoteEn) || '';
  }
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 720;
    canvas.height = 960;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('canvas 2d unavailable');
    const font = '-apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif';
    const g = ctx.createLinearGradient(0, 0, 720, 960);
    g.addColorStop(0, '#eaf2ff');
    g.addColorStop(0.55, '#f4efff');
    g.addColorStop(1, '#e6fbf1');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 720, 960);
    ctx.fillStyle = 'rgba(98, 126, 255, 0.12)';
    ctx.beginPath();
    ctx.arc(650, 110, 170, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(56, 189, 248, 0.12)';
    ctx.beginPath();
    ctx.arc(60, 880, 190, 0, Math.PI * 2);
    ctx.fill();
    const roundRect = (x, y, w, h, r) => {
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.arcTo(x + w, y, x + w, y + h, r);
      ctx.arcTo(x + w, y + h, x, y + h, r);
      ctx.arcTo(x, y + h, x, y, r);
      ctx.arcTo(x, y, x + w, y, r);
      ctx.closePath();
    };
    ctx.fillStyle = '#ffffff';
    ctx.shadowColor = 'rgba(35, 52, 110, 0.16)';
    ctx.shadowBlur = 32;
    ctx.shadowOffsetY = 12;
    roundRect(48, 56, 624, 848, 36);
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#4257c9';
    ctx.font = `bold 26px ${font}`;
    ctx.fillText('英语自学小站 · 今日打卡', 92, 128);
    ctx.fillStyle = '#6b7699';
    ctx.font = `20px ${font}`;
    ctx.fillText(key, 92, 166);
    ctx.fillStyle = '#1f2540';
    ctx.font = `bold 84px ${font}`;
    ctx.fillText(String(streak), 92, 276);
    const wStreak = ctx.measureText(String(streak)).width;
    ctx.fillStyle = '#4257c9';
    ctx.font = `bold 32px ${font}`;
    ctx.fillText('天连续学习', 92 + wStreak + 16, 268);
    const cardsData = [
      ['今日复习', `${wordsToday}`, '词'],
      ['今日句子', `${sentToday}`, '句'],
      ['今日新学', `${learnToday}`, '词'],
    ];
    cardsData.forEach(([label, value, unit], i) => {
      const x = 92 + i * 186;
      ctx.fillStyle = '#f4f7ff';
      roundRect(x, 326, 164, 132, 22);
      ctx.fill();
      ctx.fillStyle = '#6b7699';
      ctx.font = `20px ${font}`;
      ctx.fillText(label, x + 20, 368);
      ctx.fillStyle = '#1f2540';
      ctx.font = `bold 44px ${font}`;
      ctx.fillText(value, x + 20, 424);
      const wv = ctx.measureText(value).width;
      ctx.fillStyle = '#6b7699';
      ctx.font = `20px ${font}`;
      ctx.fillText(unit, x + 26 + wv, 424);
    });
    ctx.fillStyle = '#4257c9';
    ctx.font = `bold 22px ${font}`;
    ctx.fillText(`累计已掌握 ${masteredNow} 词`, 92, 512);
    ctx.fillStyle = '#eef2ff';
    roundRect(92, 548, 536, 250, 24);
    ctx.fill();
    ctx.fillStyle = '#4257c9';
    ctx.font = `bold 22px ${font}`;
    ctx.fillText('今日一句', 120, 600);
    ctx.fillStyle = '#1f2540';
    ctx.font = `bold 28px ${font}`;
    const wrapText = (text, x, y, maxW, lineH, maxLines) => {
      const words = String(text).split(/\s+/);
      let line = '';
      let lines = 0;
      for (const w of words) {
        const test = line ? `${line} ${w}` : w;
        if (ctx.measureText(test).width > maxW && line) {
          ctx.fillText(line, x, y + lines * lineH);
          lines += 1;
          line = w;
          if (lines >= maxLines) return y + lines * lineH;
        } else {
          line = test;
        }
      }
      if (line && lines < maxLines) {
        ctx.fillText(line, x, y + lines * lineH);
        lines += 1;
      }
      return y + lines * lineH;
    };
    let yAfter = wrapText(quoteEn, 120, 648, 480, 38, 3);
    if (quoteZh) {
      ctx.fillStyle = '#5b6380';
      ctx.font = `22px ${font}`;
      wrapText(quoteZh, 120, Math.min(770, yAfter + 30), 480, 32, 2);
    }
    if (streak > 0) {
      ctx.fillStyle = '#4257c9';
      ctx.font = `bold 24px ${font}`;
      ctx.fillText(`已连续学习 ${streak} 天，继续加油！`, 92, 852);
    } else {
      ctx.fillStyle = '#6b7699';
      ctx.font = `22px ${font}`;
      ctx.fillText('今天开始，每天进步一点点。', 92, 852);
    }
    ctx.fillStyle = '#9aa3bf';
    ctx.font = `18px ${font}`;
    ctx.fillText('本地生成 · 数据只保存在这台设备', 92, 888);

    const url = canvas.toDataURL('image/png');
    const img = el('img', {
      src: url,
      alt: '今日打卡海报',
      class: 'poster-img',
      'data-date': key,
      'data-streak': String(streak),
      'data-words': String(wordsToday),
      'data-sentences': String(sentToday),
      'data-learn': String(learnToday),
    });
    const dl = el('a', { href: url, download: `english-checkin-${key}.png`, class: 'poster-download', id: 'poster-download' }, '下载海报 PNG');
    ui.posterBox.replaceChildren(img, el('div', { class: 'poster-actions' }, dl, el('span', { class: 'hint' }, '海报在本地浏览器生成，不会上传；手机上可长按图片保存')));
    ui.posterBox.classList.remove('hidden');
    toast('已生成今日打卡海报');
  } catch (err) {
    toast('生成海报失败：当前浏览器不支持画布');
  }
}

let levelTest = null;
let levelBandsCache = null;

function levelBands() {
  if (!levelBandsCache) {
    levelBandsCache = buildLevelBands({
      cet4: CET4_WORDS,
      cet6: CET6_WORDS,
      daily: DAILY_WORDS,
      commonOrder: DAILY_COMMON_ORDER,
    });
  }
  return levelBandsCache;
}

function startLevelTest() {
  if (levelTest) return;
  if (activeTab !== 'stats') switchTab('stats');
  levelTest = createLevelTest({ bands: levelBands(), total: LEVEL_TEST_DEFAULT_TOTAL });
  if (ui.ltResult) {
    ui.ltResult.classList.add('hidden');
    ui.ltResult.replaceChildren();
  }
  if (ui.ltCancel) ui.ltCancel.classList.remove('hidden');
  if (ui.ltStart) ui.ltStart.disabled = true;
  if (ui.ltBox) ui.ltBox.classList.remove('hidden');
  renderLevelTestQuestion();
}

function cancelLevelTest() {
  levelTest = null;
  if (ui.ltBox) {
    ui.ltBox.classList.add('hidden');
    ui.ltBox.replaceChildren();
  }
  if (ui.ltResult) {
    ui.ltResult.classList.add('hidden');
    ui.ltResult.replaceChildren();
  }
  if (ui.ltCancel) ui.ltCancel.classList.add('hidden');
  if (ui.ltStart) {
    ui.ltStart.disabled = false;
    ui.ltStart.textContent = '开始定级测试';
  }
}

function renderLevelTestQuestion() {
  if (!levelTest || !ui.ltBox) return;
  const q = nextLevelQuestion(levelTest);
  if (!q) {
    finishLevelTest();
    return;
  }
  const state = levelTest;
  const wrap = el('div', { class: 'lt-box-inner' });
  wrap.append(el('div', { class: 'lt-progress' },
    `第 ${q.idx} / ${state.total} 题`, el('span', { class: 'hint' }, ` · ${q.bandName}`)));
  wrap.append(el('div', { class: 'lt-word' }, q.word));
  if (q.kind === 'choice') {
    if (q.phonetic) wrap.append(el('div', { class: 'phonetic' }, q.phonetic));
    const opts = el('div', { class: 'quiz-options lt-options' });
    q.options.forEach((opt, i) => {
      opts.append(el('button', {
        class: 'quiz-option lt-option',
        type: 'button',
        'data-idx': i,
        onclick: () => answerLevelTest(i),
      }, el('b', {}, `${'ABCD'[i]}. `), opt));
    });
    wrap.append(el('div', { class: 'hint' }, '选出这个单词的正确中文释义'), opts);
  } else {
    wrap.append(
      el('div', { class: 'hint' }, q.fake ? '你认识这个词吗？（按真实情况选）' : '你认识这个词吗？'),
      el('div', { class: 'play-row lt-self' },
        el('button', { class: 'primary', type: 'button', 'data-self': 'know', onclick: () => answerLevelTest('know') }, '认识'),
        el('button', { class: 'ghost', type: 'button', 'data-self': 'unknown', onclick: () => answerLevelTest('unknown') }, '不认识'),
      ),
    );
  }
  const done = state.history.length;
  wrap.append(el('div', { class: 'lt-bar' }, el('i', { style: `width:${Math.round((done / state.total) * 100)}%` })));
  ui.ltBox.replaceChildren(wrap);
}

function answerLevelTest(response) {
  if (!levelTest) return;
  const res = answerLevelQuestion(levelTest, response);
  if (!res) return;
  if (res.done) finishLevelTest();
  else renderLevelTestQuestion();
}

function finishLevelTest() {
  if (!levelTest) return;
  const result = estimateLevelResult(levelTest);
  const record = makeLevelTestRecord(levelTest, Date.now());
  stats.levelTestHistory.push(record);
  stats.levelTestHistory = stats.levelTestHistory.slice(-20);
  saveStats();
  levelTest = null;
  if (ui.ltBox) {
    ui.ltBox.classList.add('hidden');
    ui.ltBox.replaceChildren();
  }
  if (ui.ltCancel) ui.ltCancel.classList.add('hidden');
  if (ui.ltStart) {
    ui.ltStart.disabled = false;
    ui.ltStart.textContent = '再测一次';
  }
  renderLevelTestResult(result);
  renderLevelTestLast();
  toast('定级测试完成');
}

function renderLevelTestResult(result) {
  if (!ui.ltResult) return;
  const rec = result.recommendation;
  const rows = result.bandStats.map((b) => el('div', { class: 'lt-band-row' },
    el('span', { class: 'lt-band-name' }, b.name),
    el('div', { class: 'trend-bar' }, el('i', { style: `width:${b.accuracy === null ? 0 : Math.round(b.accuracy * 100)}%` })),
    el('span', { class: 'num' }, b.accuracy === null ? '未测到（按相邻档估算）' : `${Math.round(b.accuracy * 100)}%（${b.correct}/${b.asked}）`),
  ));
  ui.ltResult.replaceChildren(
    el('div', { class: 'lt-result-head' },
      '估算词汇量 ', el('b', { id: 'lt-estimate' }, String(result.estimate)),
      ` 词（区间 ${result.low}–${result.high}）`),
    el('div', { class: 'hint' },
      `共 ${result.asked} 题 · 假词检测 ${result.fakeTotal} 个，误判认识 ${result.fakeHits} 个${result.fakeHits > 0 ? ` · 估算已扣 ${Math.round(result.penaltyRate * 100)}%` : ''}${result.fakeHits >= 3 ? ' · 自评可能偏高，建议按真实情况再测一次' : ''}`),
    el('div', { class: 'lt-bands' }, ...rows),
    el('div', { class: 'lt-rec' }, '推荐：', el('b', { id: 'lt-rec-label' }, rec.label)),
    el('div', { class: 'play-row' },
      el('button', { class: 'primary small', type: 'button', id: 'lt-apply', onclick: () => applyLevelTestRecommendation(rec) }, '应用推荐计划'),
      el('span', { class: 'hint' }, '应用后会切换词库、句库难度和每日新词上限，不会删除已有学习进度')),
  );
  ui.ltResult.classList.remove('hidden');
}

function applyLevelTestRecommendation(rec) {
  if (!rec) return;
  stopAutoplay();
  stopDictAuto();
  stopGame();
  stopListening();
  const bank = BANK_IDS.includes(rec.bank) ? rec.bank : 'cet4';
  if (bank !== prefs.bank) {
    if (session.bank && session.bank !== bank) {
      if (session.ids.length) bankSessions.set(session.bank, { day: todayKey(), ids: [...session.ids], idx: session.idx });
      else bankSessions.delete(session.bank);
    }
    prefs.bank = bank;
    ensureBankLoaded(bank);
  }
  prefs.dailyNewLimit = Math.max(5, Math.min(100, toNonNegInt(rec.newPerDay) || 20));
  prefs.dictLevel = String(rec.level);
  prefs.shadowLevel = String(rec.level);
  dictLevel = prefs.dictLevel;
  shadowLevel = prefs.shadowLevel;
  savePrefs();
  syncPlanInputs();
  if (ui.dLevel) ui.dLevel.value = dictLevel;
  if (ui.sLevel) ui.sLevel.value = shadowLevel;
  session.bank = '';
  bankSessions.clear();
  paintBankBar();
  if (activeTab === 'vocab') advanceVocab();
  updateDailyUI();
  toast(`已应用推荐计划：${rec.label || BANK_DEFS[bank].name}`);
}

function renderLevelTestLast() {
  if (!ui.ltLast) return;
  const hist = stats.levelTestHistory || [];
  if (!hist.length) {
    ui.ltLast.textContent = '还没有测过；测完可以一键套用推荐计划。';
    if (ui.ltStart && !levelTest) ui.ltStart.textContent = '开始定级测试';
    return;
  }
  const last = hist[hist.length - 1];
  const prev = hist.length > 1 ? hist[hist.length - 2] : null;
  const days = Math.floor((Date.now() - last.at) / DAY);
  const diff = prev ? last.estimate - prev.estimate : null;
  const parts = [
    `上次测试：${last.date}，估算 ${last.estimate} 词（${last.low}–${last.high}）`,
    last.rec?.label ? `推荐：${last.rec.label}` : '',
    diff === null ? '' : `较上次 ${diff >= 0 ? '+' : ''}${diff} 词`,
    days >= 30 ? '距上次超过 30 天，可以重测' : '',
  ].filter(Boolean);
  ui.ltLast.textContent = parts.join(' · ');
  if (ui.ltStart && !levelTest) ui.ltStart.textContent = '重新测一次';
}

/* ---------------- 今日任务 / 统计面板 ---------------- */

function applyRecommendedPlan() {
  stopAutoplay();
  prefs.dailyNewLimit = 20;
  prefs.dailyReviewLimit = 100;
  savePrefs();
  syncPlanInputs();
  session.bank = '';
  bankSessions.clear();
  if (activeTab === 'vocab') advanceVocab();
  updateDailyUI();
  toast('已调整为推荐值：新词 20 / 复习 100');
}

function syncPlanInputs() {
  ui.planNew.value = prefs.dailyNewLimit;
  ui.planReview.value = prefs.dailyReviewLimit;
  ui.planDict.value = prefs.dictGoal;
  ui.planShadow.value = prefs.shadowGoal;
  if (ui.planSpeech) ui.planSpeech.value = prefs.speechGoalMin;
  if (ui.planWarn) {
    const warn = prefs.dailyReviewLimit > 0 && prefs.dailyNewLimit > prefs.dailyReviewLimit / 2;
    if (warn) {
      const now = Date.now();
      const start = startOfDay(now);
      const st = vocabStats(prefs.bank, now);
      const simCards = st.unlocked
        .filter((c) => bankUnlockedAt(c, prefs.bank) < start)
        .map((c) => ({ box: c.box, due: c.due }));
      const days = projectDueOverflowDay({
        cards: simCards,
        now,
        newPerDay: prefs.dailyNewLimit,
        reviewLimit: prefs.dailyReviewLimit,
        unlearnedCount: st.unlearned,
      });
      const when = days ? `约 ${days} 天后` : '不久后';
      const suggest = Math.max(1, Math.min(30, Math.floor(prefs.dailyReviewLimit / 2)));
      ui.planWarn.replaceChildren(
        el('span', {}, `按当前设置（新词 ${prefs.dailyNewLimit} / 复习 ${prefs.dailyReviewLimit}），${when}每日到期量将超过复习上限；建议新词 ≤ ${suggest}。`),
        el('button', { class: 'small primary', type: 'button', onclick: applyRecommendedPlan }, '调整为推荐值（新词 20 / 复习 100）'),
      );
    } else {
      ui.planWarn.replaceChildren();
    }
    ui.planWarn.classList.toggle('hidden', !warn);
  }
}

function startVacation(days) {
  const now = Date.now();
  cards = applyVacationToCards(cards, now, days);
  saveCards();
  markVacationDays(daily, now, days);
  saveDaily();
  prefs.vacationUntil = startOfDay(now) + days * DAY;
  savePrefs();
  stopAutoplay();
  session.bank = '';
  bankSessions.clear();
  if (activeTab === 'vocab') advanceVocab();
  renderVacationBanner();
  updateDailyUI();
  toast(`已开始休假 ${days} 天：已学单词的到期时间已顺延，期间不上新词`);
}

function endVacation() {
  const now = Date.now();
  const today = startOfDay(now);
  prefs.vacationUntil = 0;
  savePrefs();
  for (const [key, rec] of Object.entries(daily)) {
    if (!rec || rec.vacation !== true) continue;
    const [y, m, d] = key.split('-').map(Number);
    const ts = new Date(y, m - 1, d).getTime();
    if (ts < today) continue;
    const { vacation, ...rest } = rec;
    const hasData = reviewedCount(rest) > 0 || (rest.dictDone || 0) > 0 || (rest.shadowDone || 0) > 0 || (rest.listenDone || 0) > 0 || (rest.speechSeconds || 0) > 0 || (rest.studySeconds || 0) > 0;
    if (hasData) daily[key] = rest;
    else delete daily[key];
  }
  saveDaily();
  session.bank = '';
  bankSessions.clear();
  if (activeTab === 'vocab') advanceVocab();
  renderVacationBanner();
  updateDailyUI();
  toast('已提前恢复学习');
}

function renderVacationBanner() {
  if (!ui.vacationBanner) return;
  if (!isVacation()) {
    ui.vacationBanner.classList.add('hidden');
    ui.vacationBanner.replaceChildren();
    return;
  }
  ui.vacationBanner.replaceChildren(
    el('span', {}, `休假中，${vacationResumeText()}恢复学习 · 期间新词暂停解锁，已学单词的到期时间已顺延`),
    el('span', { class: 'banner-actions' },
      el('button', { class: 'small ghost', type: 'button', onclick: endVacation }, '提前恢复'),
    ),
  );
  ui.vacationBanner.classList.remove('hidden');
}

function updateBackupWarn() {
  if (!ui.backupWarn) return;
  const hasData = cards.some((c) => c.introduced || c.reps > 0) || sentCards.length > 0 || Object.keys(daily).length > 0 || customSpeeches.length > 0;
  if (!hasData) {
    ui.backupWarn.classList.add('hidden');
    return;
  }
  const now = Date.now();
  const stale = !prefs.lastBackupAt || now - prefs.lastBackupAt > 7 * DAY;
  const shownToday = prefs.backupRemindShownAt && dateKey(prefs.backupRemindShownAt) === todayKey();
  if (!stale || shownToday) {
    ui.backupWarn.classList.add('hidden');
    ui.backupWarn.replaceChildren();
    return;
  }
  const ago = prefs.lastBackupAt ? `上次备份是 ${Math.floor((now - prefs.lastBackupAt) / DAY)} 天前` : '还没有导出过备份';
  ui.backupWarn.replaceChildren(
    el('span', {}, `学习记录只保存在这个浏览器里，清理缓存会丢失（${ago}）。建议导出备份文件存好。`),
    el('span', { class: 'banner-actions' },
      el('button', { class: 'small primary', type: 'button', onclick: exportBackup }, '立即导出'),
      el('button', { class: 'small ghost', type: 'button', onclick: () => { prefs.backupRemindShownAt = Date.now(); savePrefs(); updateBackupWarn(); } }, '今天不再提示'),
    ),
  );
  ui.backupWarn.classList.remove('hidden');
}

function hideBackupWarn() {
  if (!ui.backupWarn) return;
  ui.backupWarn.classList.add('hidden');
  ui.backupWarn.replaceChildren();
}

function updateTodayPlan() {
  if (!ui.todayPlan) return;
  const st = vocabStats(prefs.bank);
  const rec = todayRecord(false);
  const dictDone = rec.dictDone || 0;
  const shadowDone = rec.shadowDone || 0;
  const speechMin = Math.floor((rec.speechSeconds || 0) / 60);
  const vocabDone = session.bank === prefs.bank && session.ids.length === 0;
  const speechDone = prefs.speechGoalMin <= 0 || speechMin >= prefs.speechGoalMin;
  const allDone = vocabDone && dictDone >= prefs.dictGoal && shadowDone >= prefs.shadowGoal && speechDone;
  const nodes = [
    el('span', {}, '今日任务：'),
    el('span', {}, '复习 ', el('b', {}, st.dueShown), ' 词'),
    el('span', {}, '新词 ', el('b', {}, `${st.newToday.length}/${prefs.dailyNewLimit}`), ' 词'),
    el('span', {}, '听写 ', el('b', {}, `${dictDone}/${prefs.dictGoal}`), ' 句'),
    el('span', {}, '跟读 ', el('b', {}, `${shadowDone}/${prefs.shadowGoal}`), ' 句'),
  ];
  if (prefs.speechGoalMin > 0) {
    nodes.push(el('span', {}, '演讲 ', el('b', {}, `${speechMin}/${prefs.speechGoalMin}`), ' 分钟'));
  }
  const plan = currentBankPlan(prefs.bank, Date.now());
  if (plan.total > 0) {
    const name = BANK_DEFS[prefs.bank].name;
    if (plan.remaining === 0) nodes.push(el('span', {}, `· ${name}已全部引入`));
    else if (plan.daysLeft) nodes.push(el('span', {}, `· 距学完${name}约 ${plan.daysLeft} 天`));
  }
  if (isVacation()) nodes.push(el('span', {}, '· 休假中'));
  else if (allDone) nodes.push(el('span', {}, '· 今日任务已完成'));
  ui.todayPlan.replaceChildren(...nodes);
  ui.todayPlan.classList.toggle('done', allDone && !isVacation());
}

function updateStreakBar() {
  if (!ui.streakBar) return;
  const rec = todayRecord(false);
  const words = reviewedCount(rec);
  const sentences = (rec.dictDone || 0) + (rec.shadowDone || 0);
  ui.streakBar.replaceChildren(
    el('span', {}, '连续学习 ', el('b', {}, computeStreak(daily, Date.now())), ' 天'),
    el('span', {}, ' ｜ 今日已学 ', el('b', {}, words), ' 词 / ', el('b', {}, sentences), ' 句'),
  );
}

function updateDailyUI() {
  updateStreakBar();
  updateBankPlan();
  if (ui.todayPlan) updateTodayPlan();
  updateGameEntries();
  updateDictCombo();
  if (activeTab === 'stats') renderStats();
}

function renderStats() {
  if (!ui.stStreak) return;
  const now = Date.now();
  const today = startOfDay(now);
  const masteredNow = totalMasteredAll();
  const rec = todayRecord(false);
  ui.stStreak.textContent = computeStreak(daily, now);
  ui.stDays.textContent = Object.values(daily).filter((r) => dayActivity(r) > 0).length;
  ui.stMastered.textContent = masteredNow;
  const speechMin = Math.floor((rec.speechSeconds || 0) / 60);
  ui.stToday.textContent = `${reviewedCount(rec)} 词 / ${(rec.dictDone || 0) + (rec.shadowDone || 0)} 句${speechMin > 0 ? ` · 演讲 ${speechMin} 分钟` : ''}`;
  if (ui.stCombo) ui.stCombo.textContent = rec.maxCombo || 0;
  if (ui.stChallengeBest) ui.stChallengeBest.textContent = stats.challenge.best > 0 ? stats.challenge.best : '—';
  if (ui.stMatchBest) ui.stMatchBest.textContent = stats.match.bestMs > 0 ? (stats.match.bestMs / 1000).toFixed(1) : '—';
  if (ui.stListeningDone) ui.stListeningDone.textContent = Object.keys(prefs.listeningDone || {}).length;
  if (ui.stClinic) ui.stClinic.textContent = clinicDoneIds().length;
  updateSpeechStats();
  renderLevelTestLast();
  renderChallengeCurve();
  renderMemoryStats(now);
  renderForecast(now);

  ui.stHeat.replaceChildren();
  const heatInfo = new Map();
  for (let i = 29; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    const key = dateKey(d.getTime());
    const r = daily[key] || {};
    const rv = reviewedCount(r);
    const nw = cards.filter((c) => c.introduced && c.introducedAt && dateKey(c.introducedAt) === key).length;
    if (r.vacation === true) {
      heatInfo.set(key, { cls: 'vac', text: '休', tip: `${key}：休假中（不计卡）` });
      continue;
    }
    const smin = Math.round((r.speechSeconds || 0) / 60);
    const n = rv + (r.dictDone || 0) + (r.shadowDone || 0) + (r.listenDone || 0) + smin;
    const lv = n === 0 ? 0 : n <= 5 ? 1 : n <= 15 ? 2 : n <= 35 ? 3 : 4;
    const tip = `${key}：复习 ${rv} 词，新学 ${nw} 词，听写 ${r.dictDone || 0} 句，跟读 ${r.shadowDone || 0} 句${r.listenDone ? `，听完听力 ${r.listenDone} 篇` : ''}${smin > 0 ? `，演讲/听力 ${smin} 分钟` : ''}`;
    heatInfo.set(key, { cls: `lv${lv}`, text: '', tip });
  }
  const WEEK_LABELS = ['一', '二', '三', '四', '五', '六', '日'];
  const startDate = new Date(today);
  startDate.setDate(startDate.getDate() - 29);
  const startDow = (startDate.getDay() + 6) % 7;
  const weekStart = new Date(startDate);
  weekStart.setDate(weekStart.getDate() - startDow);
  for (let dow = 0; dow < 7; dow += 1) {
    ui.stHeat.append(el('span', { class: 'heat-row-label', 'aria-hidden': 'true' }, WEEK_LABELS[dow]));
    for (let w = 0; w < 6; w += 1) {
      const d = new Date(weekStart);
      d.setDate(d.getDate() + w * 7 + dow);
      const key = dateKey(d.getTime());
      const info = heatInfo.get(key);
      if (!info) {
        ui.stHeat.append(el('span', { class: 'heat-blank', 'aria-hidden': 'true' }));
        continue;
      }
      ui.stHeat.append(el('button', {
        type: 'button',
        class: `heat-cell ${info.cls}`,
        title: info.tip,
        'data-date': key,
        'data-tip': info.tip,
        'aria-label': info.tip,
      }, info.text || null));
    }
  }
  if (ui.stHeatDetail) ui.stHeatDetail.textContent = '点按格子查看当天详情';

  ui.stDict.replaceChildren();
  const allDictDays = Object.keys(daily)
    .filter((k) => (daily[k]?.dictDone || 0) > 0)
    .sort();
  const dictDays = allDictDays.slice(-7);
  if (!dictDays.length) {
    ui.stDict.append(el('div', { class: 'hint' }, '还没有听写记录'));
  } else {
    for (const key of dictDays) {
      const r = daily[key];
      const pct = Math.round(((r.dictPerfect || 0) / r.dictDone) * 100);
      ui.stDict.append(
        el('div', { class: 'trend-row' },
          el('span', {}, key.slice(5)),
          el('div', { class: 'trend-bar' }, el('i', { style: `width:${pct}%` })),
          el('span', { class: 'num' }, `${pct}%（${r.dictPerfect || 0}/${r.dictDone}）`),
        ),
      );
    }
    ui.stDict.append(el('div', { class: 'hint dict-days-note' },
      allDictDays.length > dictDays.length
        ? `共练习 ${allDictDays.length} 天（这里显示最近 7 个练习日）`
        : `共练习 ${allDictDays.length} 天`));
  }

  ui.stMastery.replaceChildren();
  const studyKeys = Object.keys(daily).filter((k) => dayActivity(daily[k]) > 0).sort();
  let firstStudy = new Date(today);
  if (studyKeys.length) {
    const [fy, fm, fd] = studyKeys[0].split('-').map(Number);
    const ts = new Date(fy, fm - 1, fd).getTime();
    firstStudy = new Date(Math.min(ts, today));
  }
  const windowStart = new Date(today);
  windowStart.setDate(windowStart.getDate() - 13);
  const from = firstStudy > windowStart ? firstStudy : windowStart;
  const fromKey = dateKey(from.getTime());
  let lastKnown = 0;
  for (const key of Object.keys(daily).sort()) {
    if (key >= fromKey) break;
    const v = daily[key]?.mastered;
    if (Number.isFinite(v)) lastKnown = v;
  }
  const series = [];
  const todayKeyStr = dateKey(today);
  const cur = new Date(from);
  while (cur.getTime() <= today) {
    const key = dateKey(cur.getTime());
    const dayRec = daily[key];
    if (dayRec && Number.isFinite(dayRec.mastered)) lastKnown = dayRec.mastered;
    series.push({ key, value: key === todayKeyStr ? masteredNow : lastKnown });
    cur.setDate(cur.getDate() + 1);
  }
  const maxVal = Math.max(1, ...series.map((x) => x.value));
  for (const item of series) {
    const h = Math.round((item.value / maxVal) * 84);
    ui.stMastery.append(
      el('div', { class: `bar-col${item.value === 0 ? ' zero' : ''}`, title: `${item.key}：已掌握 ${item.value} 词` },
        el('b', {}, item.value === 0 ? '' : item.value),
        el('i', { style: `height:${h}px` }),
        el('span', {}, item.key.slice(5)),
      ),
    );
  }

  ui.stWrong.replaceChildren();
  const wrong = sentCards
    .filter((c) => c.lastGrade === 'again' || c.lastGrade === 'hard')
    .sort((a, b) => (b.lastReviewAt || 0) - (a.lastReviewAt || 0));
  if (!wrong.length) {
    ui.stWrong.append(el('div', { class: 'hint' }, '暂无错题，继续保持'));
  } else {
    for (const c of wrong.slice(0, 30)) {
      const label = GRADE_NAME[c.lastGrade] || c.lastGrade;
      const scene = SCENE_NAME[c.scene] || '';
      ui.stWrong.append(
        el('div', { class: 'wrong-item' },
          el('span', {}, c.text),
          el('span', { class: 'wrong-meta' }, `${scene ? `${scene} · ` : ''}${label} · 累计忘 ${c.lapses || 0} 次`),
        ),
      );
    }
  }
}

async function updateSpeechStats() {
  if (!ui.stSpeechRead) return;
  const metas = await allSpeechMetas();
  const byId = new Map(metas.map((m) => [m.id, m]));
  let read = 0;
  for (const [id, p] of Object.entries(prefs.speechProgress)) {
    const meta = byId.get(id);
    const total = p.total || meta?.paragraphCount || 0;
    if (speechReadPercent(p.read, total) >= 80) read += 1;
  }
  ui.stSpeechRead.textContent = read;
  ui.stSpeechFavs.textContent = prefs.speechFavs.length;
  ui.stSpeechWords.textContent = cards.filter((c) => c.fromSpeech && c.banks.includes('mine')).length;
}

function renderChallengeCurve() {
  if (!ui.stChallenge) return;
  ui.stChallenge.replaceChildren();
  const hist = (stats.challenge?.history || []).slice(-10);
  if (!hist.length) {
    ui.stChallenge.append(el('div', { class: 'hint' }, '还没有挑战记录；在「背单词」里点「60 秒限时挑战」试试'));
    return;
  }
  const maxScore = Math.max(1, ...hist.map((h) => h.score));
  for (const h of hist) {
    const pct = Math.round((h.score / maxScore) * 100);
    ui.stChallenge.append(
      el('div', { class: 'trend-row' },
        el('span', {}, h.date.slice(5)),
        el('div', { class: 'trend-bar' }, el('i', { style: `width:${pct}%` })),
        el('span', { class: 'num' }, `${h.score} 分（答 ${h.answered} 题）`),
      ),
    );
  }
  ui.stChallenge.append(el('div', { class: 'hint' }, `共挑战 ${stats.challenge.history.length} 次 · 历史最佳 ${stats.challenge.best} 分`));
}

function renderMemoryStats(now = Date.now()) {
  if (!ui.stMemory) return;
  const buckets = [
    { name: '薄弱', range: '0–34', min: 0, max: 34, count: 0 },
    { name: '一般', range: '35–54', min: 35, max: 54, count: 0 },
    { name: '牢固', range: '55–74', min: 55, max: 74, count: 0 },
    { name: '精通', range: '75–100', min: 75, max: 100, count: 0 },
  ];
  const scope = cards.filter((c) => c.introduced && !c.suspended);
  const reviewed = scope.filter((c) => c.lastReviewAt !== null && c.lastReviewAt !== undefined);
  for (const c of reviewed) {
    const s = memoryStrength(c, now);
    const b = buckets.find((x) => s >= x.min && s <= x.max) || buckets[0];
    b.count += 1;
  }
  ui.stMemory.replaceChildren();
  if (!reviewed.length) {
    ui.stMemory.append(el('div', { class: 'hint' }, '还没有复习过的词；背几个词并评分后这里会显示记忆强度分布'));
    return;
  }
  for (const b of buckets) {
    const pct = Math.round((b.count / reviewed.length) * 100);
    ui.stMemory.append(
      el('div', { class: 'memory-row' },
        el('span', { class: 'memory-name' }, b.name, el('small', {}, ` ${b.range}`)),
        el('div', { class: 'memory-track' }, el('i', { class: 'memory-fill', style: `width:${pct}%` })),
        el('span', { class: 'num' }, `${b.count} 词（${pct}%）`),
      ),
    );
  }
  ui.stMemory.append(el('div', { class: 'hint' }, `已复习 ${reviewed.length} 词（不含挂起）；另有 ${scope.length - reviewed.length} 个已引入还没复习的新词`));
}

function renderForecast(now = Date.now()) {
  if (!ui.stForecast) return;
  const data = dueForecast(cards, now, 7);
  const max = Math.max(1, ...data.map((d) => d.count));
  ui.stForecast.replaceChildren();
  for (const d of data) {
    const h = d.count === 0 ? 0 : Math.max(6, Math.round((d.count / max) * 84));
    ui.stForecast.append(
      el('div', { class: `bar-col${d.count === 0 ? ' zero' : ''}`, title: `${d.date}：${d.count} 词到期` },
        el('b', {}, d.count === 0 ? '' : String(d.count)),
        el('i', { style: `height:${h}px` }),
        el('span', {}, d.label),
      ),
    );
  }
  ui.stForecast.append(el('div', { class: 'hint forecast-note' },
    `今天到期 ${data[0]?.count || 0} 词 · 明天 ${data[1]?.count || 0} 词 · 7 天内共 ${data.reduce((a, b) => a + b.count, 0)} 词`));
}

/* ---------------- 句子调度（听写 / 跟读 共用） ---------------- */

function sentLevel(en) {
  return sentenceMetaFor(en)?.level || estimateLevel(en);
}
function levelMatches(level, en) {
  return level === 'all' || sentLevel(en) === Number(level);
}

function queueFor(queueKey) {
  return Array.isArray(prefs[queueKey]) ? prefs[queueKey] : [];
}
function removeFromQueue(queueKey, text) {
  const q = prefs[queueKey];
  if (!Array.isArray(q) || !q.includes(text)) return;
  prefs[queueKey] = q.filter((t) => t !== text);
  savePrefs();
}

function sentCardFor(text, scene = null) {
  return sentByText.get(text) || defaultSentCard(text, scene) || defaultSentCard(text, 'speech');
}
function updateSentCard(text, updated) {
  if (sentByText.has(text)) {
    sentCards = sentCards.map((c) => (c.text === text ? updated : c));
  } else {
    sentCards.push(updated);
  }
  sentByText.set(text, updated);
  saveSentCards();
}
function gradeSentenceCard(text, result, now = Date.now(), scene = null) {
  const before = sentCardFor(text, scene);
  if (!before) return null;
  const updated = gradeCard(before, result, now);
  updated.lastGrade = result;
  updateSentCard(text, updated);
  return { before, updated };
}
function wrongSentCards() {
  return sentCards.filter((c) => c.lastGrade === 'again' || c.lastGrade === 'hard');
}
function sentenceCounts(scene, level = 'all', queueKey = null) {
  const now = Date.now();
  if (scene === 'wrong') {
    const n = wrongSentCards().filter((c) => levelMatches(level, c.text)).length;
    return { due: 0, fresh: n, wrong: n };
  }
  if (scene === 'speech') {
    let due = 0;
    for (const c of sentCards) {
      if (c.scene === 'speech' && c.reps > 0 && c.due <= now) due += 1;
    }
    return { due, fresh: queueKey ? queueFor(queueKey).length : 0, wrong: 0 };
  }
  const total = sceneList(scene, level).length;
  let due = 0;
  let progressed = 0;
  for (const c of sentCards) {
    if (c.scene === 'speech') continue;
    if (!sceneMatches(scene, c.scene)) continue;
    if (!levelMatches(level, c.text)) continue;
    if (c.reps > 0) {
      progressed += 1;
      if (c.due <= now) due += 1;
    }
  }
  return { due, fresh: Math.max(0, total - progressed), wrong: 0 };
}
function pickSentence(scene, excludeText = null, { level = 'all', queueKey = null } = {}) {
  const now = Date.now();
  if (scene === 'wrong') {
    const pool = wrongSentCards()
      .filter((c) => levelMatches(level, c.text))
      .sort((a, b) => (a.lastReviewAt || 0) - (b.lastReviewAt || 0));
    const pick = pool.find((c) => c.text !== excludeText) || pool[0];
    return pick ? { scene: pick.scene, en: pick.text } : null;
  }
  if (queueKey) {
    const qpick = queueFor(queueKey).find((t) => t !== excludeText);
    if (qpick) return { scene: 'speech', en: qpick, fromQueue: true };
  }
  const due = sentCards
    .filter((c) => {
      if (c.scene === 'speech') {
        if (scene !== 'all' && scene !== 'speech') return false;
      } else if (scene === 'speech') {
        return false;
      } else if (!sceneMatches(scene, c.scene)) {
        return false;
      }
      return c.reps > 0 && c.due <= now && levelMatches(level, c.text);
    })
    .sort((a, b) => a.due - b.due);
  const pickDue = due.find((c) => c.text !== excludeText) || due[0];
  if (pickDue) return { scene: pickDue.scene, en: pickDue.text };
  if (scene === 'speech') return null;
  for (const s of sceneList(scene, level)) {
    if (s.en === excludeText) continue;
    const card = sentByText.get(s.en);
    if (!card || card.reps === 0) return { scene: s.scene, en: s.en };
  }
  return null;
}

/* ---------------- 录音评分（通用 UI） ---------------- */

function scoreErrorText(code, err) {
  if (code === 'unsupported') return '当前浏览器不支持录音，请换新版 Chrome / Edge / Safari';
  if (code === 'mic') {
    const name = err && err.name;
    if (name === 'NotAllowedError' || name === 'SecurityError') return '没有拿到麦克风权限：请在浏览器地址栏允许麦克风后再试';
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') return '没有找到麦克风，请检查电脑麦克风是否接好';
    return `拿不到麦克风：${(err && (err.name || err.message)) || '未知错误'}`;
  }
  return '录音初始化失败，请重试或换新版浏览器';
}

function scoreStatusMsg(status) {
  if (status === 'starting') return '正在准备麦克风…';
  if (status === 'recording') return '正在录音，读完点“停止录音”';
  if (status === 'processing') return '正在分析录音，稍等…';
  return '';
}

function applyScoreBtn(btn, status, idleLabel, recordingLabel = '停止录音') {
  if (!btn) return;
  if (status === 'starting') btn.textContent = '准备麦克风…';
  else if (status === 'recording') btn.textContent = recordingLabel;
  else if (status === 'processing') btn.textContent = '分析中…';
  else btn.textContent = idleLabel;
  btn.classList.toggle('recording', status === 'recording');
  btn.disabled = status === 'starting' || status === 'processing';
}

function scoreMetric(label, value) {
  return el('span', { class: `score-metric${value == null ? ' na' : ''}` },
    el('small', {}, label),
    el('b', {}, value == null ? '—' : String(value)),
  );
}

function scoreRingClass(result) {
  if (!(result.textScored || result.audioScored)) return 'none';
  if (result.total >= 90) return 'great';
  if (result.total >= 75) return 'good';
  if (result.total >= 60) return 'ok';
  return 'low';
}

function scoreOpsNode(result) {
  if (!result.textScored || !result.ops || !result.ops.length) return null;
  const wrap = el('div', { class: 'score-words' });
  for (const op of result.ops) {
    if (op.type === 'ok') {
      wrap.append(el('span', { class: 'tok ok', title: '读对了' }, op.word));
    } else if (op.type === 'sub') {
      wrap.append(el('span', { class: 'tok sub', title: `应读 ${op.word}，识别成 ${op.heard}` }, `${op.word} → ${op.heard}`));
    } else if (op.type === 'missing') {
      wrap.append(el('span', { class: 'tok missing', title: '漏读或没听清' }, op.word));
    } else {
      wrap.append(el('span', { class: 'tok extra', title: `多读了 ${op.heard}` }, `+${op.heard}`));
    }
  }
  return wrap;
}

function renderScorePanel(container, result, opts = {}) {
  if (!container || !result) return;
  const { audioUrl = '', onRetest = null, hideAudio = false, hideRetest = false, compact = false, targetLabel = '' } = opts;
  container.replaceChildren();
  const hasTotal = !!(result.textScored || result.audioScored);
  const ring = el('div', {
    class: `score-dial ${scoreRingClass(result)}`,
    style: `--pct:${hasTotal ? Math.max(0, Math.min(100, result.total)) : 0}`,
    role: 'img',
    'aria-label': hasTotal ? `本次得分 ${result.total} 分` : '本次没有评分',
  },
    el('span', { class: 'score-num' }, hasTotal ? String(result.total) : '—'),
    el('small', {}, '分'),
  );
  const head = el('div', { class: 'score-head' },
    ring,
    el('div', { class: 'score-head-main' },
      el('div', { class: 'score-title' }, result.headline || ''),
      targetLabel ? el('div', { class: 'score-target hint' }, targetLabel) : null,
      el('div', { class: 'score-breakdown' },
        scoreMetric('准确度', result.accuracy),
        scoreMetric('流利度', result.fluency),
        scoreMetric('音量', result.volume),
      ),
    ),
  );
  const parts = [head];
  const opsNode = scoreOpsNode(result);
  if (opsNode) parts.push(opsNode);
  if (result.textScored && result.transcript) {
    parts.push(el('div', { class: 'score-heard' }, `识别到的内容：${result.transcript}`));
  }
  const goodItems = Array.isArray(result.good) ? result.good : [];
  const badItems = Array.isArray(result.bad) ? result.bad : [];
  parts.push(el('div', { class: 'score-fb' },
    el('div', { class: 'score-good' },
      el('div', { class: 'score-fb-title' }, '哪里好'),
      goodItems.length
        ? el('ul', {}, ...goodItems.map((t) => el('li', {}, t)))
        : el('p', { class: 'hint' }, '这次没有特别突出的亮点，再读一遍试试'),
    ),
    el('div', { class: 'score-bad' },
      el('div', { class: 'score-fb-title' }, '哪里不好'),
      badItems.length
        ? el('ul', {}, ...badItems.map((t) => el('li', {}, t)))
        : el('p', { class: 'hint' }, '没有发现明显问题'),
    ),
  ));
  if (result.notes && result.notes.length) {
    parts.push(el('div', { class: 'score-notes' }, ...result.notes.map((n) => el('p', { class: 'hint' }, n))));
  }
  const actions = el('div', { class: 'score-actions' });
  if (audioUrl && !hideAudio) {
    actions.append(el('audio', { class: 'score-audio', controls: true, src: audioUrl }));
  }
  if (!hideRetest && onRetest) {
    actions.append(el('button', { type: 'button', class: 'small primary score-retest', onclick: () => onRetest() }, '重新测试'));
  }
  if (actions.childNodes.length) parts.push(actions);
  container.append(el('div', { class: `score-panel${compact ? ' compact' : ''}`, 'data-total': hasTotal ? String(result.total) : '' }, ...parts));
}

/* ---------------- 听写 ---------------- */

let dictScene = normalizeScene(prefs.dictScene);
let dictLevel = String(prefs.dictLevel);
let dictCurrent = null;
let dictPhase = 'input';
let dictRes = null;
let dictGrade = null;
let dictBefore = null;

function dictSentence() {
  return dictCurrent ? dictCurrent.en : '';
}

const DICT_AUTO_GAP_MS = 1500;
const dictAuto = { on: false, gen: 0, timer: null, rate: 1 };

function updateDictAutoBtn() {
  if (!ui.dAuto) return;
  ui.dAuto.textContent = dictAuto.on ? '停止自动播放' : '自动播放';
  ui.dAuto.classList.toggle('recording', dictAuto.on);
  ui.dAuto.setAttribute('aria-pressed', dictAuto.on ? 'true' : 'false');
}

function stopDictAuto() {
  if (!dictAuto.on && !dictAuto.timer) return;
  const wasOn = dictAuto.on;
  dictAuto.on = false;
  dictAuto.gen += 1;
  if (dictAuto.timer) {
    clearTimeout(dictAuto.timer);
    dictAuto.timer = null;
  }
  updateDictAutoBtn();
  if (wasOn && synth) synth.cancel();
}

function startDictAuto(rate = 1) {
  if (!synth) {
    toast('当前浏览器不支持语音合成，建议用 Chrome / Edge / Safari');
    return;
  }
  if (!dictCurrent || dictPhase !== 'input') return;
  stopDictAuto();
  dictAuto.on = true;
  dictAuto.rate = rate;
  updateDictAutoBtn();
  dictAutoSpeak();
}

function toggleDictAuto() {
  if (dictAuto.on) stopDictAuto();
  else startDictAuto(1);
}

function dictAutoSpeak() {
  if (!dictAuto.on) return;
  if (!dictCurrent || dictPhase !== 'input' || activeTab !== 'dictation') {
    stopDictAuto();
    return;
  }
  const gen = ++dictAuto.gen;
  synth.cancel();
  const u = makeUtterance(dictCurrent.en, { rate: dictAuto.rate });
  let finished = false;
  const again = () => {
    if (finished) return;
    finished = true;
    if (!dictAuto.on || gen !== dictAuto.gen) return;
    dictAuto.timer = setTimeout(() => {
      dictAuto.timer = null;
      if (!dictAuto.on || gen !== dictAuto.gen) return;
      dictAutoSpeak();
    }, DICT_AUTO_GAP_MS);
  };
  u.onend = again;
  u.onerror = again;
  synth.speak(u);
}

function sceneLabel(scene) {
  if (scene === 'all') return '全部场景';
  if (scene === 'wrong') return '错题本';
  return SCENE_NAME[scene];
}

function dictProgressText() {
  const rec = todayRecord(false);
  const counts = sentenceCounts(dictScene, dictLevel, 'practiceDict');
  const parts = [`${sceneLabel(dictScene)} · ${LEVEL_NAME[dictLevel]} · 今日听写 ${rec.dictDone || 0}/${prefs.dictGoal} 句`];
  if (dictScene === 'wrong') parts.push(`错题 ${counts.wrong} 句`);
  else parts.push(`到期 ${counts.due} 句 · 新句 ${counts.fresh} 句`);
  const qn = queueFor('practiceDict').length;
  if (qn > 0 && dictScene !== 'speech') parts.push(`演讲队列 ${qn} 句优先`);
  return parts.join(' · ');
}

function addWrongWord(word, btn) {
  const info = lookupWordInfo(word);
  const existing = findCard(info.word);
  if (existing && existing.banks.includes('mine')) {
    btn.classList.add('added');
    btn.disabled = true;
    btn.textContent = `已在词库 · ${info.word}`;
    toast(`“${info.word}”已经在我的词库了`);
    return;
  }
  addLookupWordToMine(info, { deferred: true, fromSpeech: false, meaningFallback: '听写错词（待补充释义）' });
  btn.classList.add('added');
  btn.disabled = true;
  btn.textContent = `已加入（明日新词）· ${info.word}`;
  toast(`已把“${info.word}”加入我的词库，明天进入新词队列`);
}

let dictScore = { key: '', recorder: null, status: 'idle', result: null, audioUrl: '', msg: '' };

function updateDictScoreUI() {
  if (!ui.dRecord) return;
  applyScoreBtn(ui.dRecord, dictScore.status, '录音评分');
  if (ui.dRecordMsg) ui.dRecordMsg.textContent = dictScore.msg || scoreStatusMsg(dictScore.status);
}

function resetDictScore() {
  const rec = dictScore.recorder;
  dictScore.recorder = null;
  if (rec) rec.abort();
  if (dictScore.audioUrl) {
    URL.revokeObjectURL(dictScore.audioUrl);
    dictScore.audioUrl = '';
  }
  dictScore.status = 'idle';
  dictScore.result = null;
  dictScore.msg = '';
  if (ui.dScoreResult) ui.dScoreResult.replaceChildren();
  updateDictScoreUI();
}

function onDictScoreClick() {
  const rec = dictScore.recorder;
  if (rec && rec.isRecording()) {
    rec.stop();
    return;
  }
  if (rec && rec.isBusy()) return;
  startDictScore();
}

function startDictScore() {
  if (!dictCurrent) return;
  if (dictScore.recorder && dictScore.recorder.isBusy()) return;
  stopDictAuto();
  const prev = dictScore.recorder;
  dictScore.recorder = null;
  if (prev) prev.abort();
  if (dictScore.audioUrl) {
    URL.revokeObjectURL(dictScore.audioUrl);
    dictScore.audioUrl = '';
  }
  dictScore.result = null;
  dictScore.msg = '';
  dictScore.status = 'starting';
  if (ui.dScoreResult) ui.dScoreResult.replaceChildren();
  updateDictScoreUI();
  const expected = dictCurrent.en;
  const rec = createScoreRecorder({
    expected,
    mode: 'sentence',
    onStatus: (s) => {
      if (dictScore.recorder !== rec) return;
      if (s === 'aborted') {
        dictScore.recorder = null;
        dictScore.status = 'idle';
        dictScore.msg = '';
        updateDictScoreUI();
        return;
      }
      if (s === 'done') return;
      dictScore.status = s;
      updateDictScoreUI();
    },
    onTranscript: ({ text }) => {
      if (dictScore.recorder !== rec || dictScore.status !== 'recording') return;
      dictScore.msg = `听到：${text}`;
      updateDictScoreUI();
    },
    onDone: ({ result, url }) => {
      if (dictScore.recorder !== rec) {
        URL.revokeObjectURL(url);
        return;
      }
      dictScore.recorder = null;
      dictScore.status = 'done';
      dictScore.result = result;
      dictScore.msg = '';
      dictScore.audioUrl = url;
      updateDictScoreUI();
      if (ui.dScoreResult) {
        renderScorePanel(ui.dScoreResult, result, {
          audioUrl: url,
          onRetest: startDictScore,
          targetLabel: `目标句子：${expected}`,
        });
      }
    },
    onError: (code, err) => {
      if (dictScore.recorder !== rec) return;
      dictScore.recorder = null;
      dictScore.status = 'idle';
      dictScore.msg = scoreErrorText(code, err);
      updateDictScoreUI();
    },
  });
  dictScore.recorder = rec;
  rec.start();
}

function abortDictScore() {
  const rec = dictScore.recorder;
  if (!rec || !rec.isBusy()) return;
  dictScore.recorder = null;
  dictScore.status = 'idle';
  dictScore.msg = '';
  rec.abort();
  updateDictScoreUI();
}

function renderDictResult() {
  if (!dictCurrent || !dictRes) return;
  paintDiff(ui.dResult, dictRes, '原句：', dictCurrent.en);
  const zh = sentenceZhFor(dictCurrent.en);
  if (zh) {
    ui.dResult.append(el('div', { class: 'answer-line' }, el('span', { class: 'hint' }, '中文：'), zh));
  }
  const miss = [];
  for (const op of dictRes.ops) {
    if (op.type !== 'missing') continue;
    const w = op.word;
    if (!w || w.length < 3 || STOPWORDS.has(w) || !/^[a-z']+$/.test(w)) continue;
    if (!miss.includes(w)) miss.push(w);
  }
  if (miss.length) {
    const chips = miss.slice(0, 12).map((w) => {
      const btn = el('button', { class: 'wrong-chip', type: 'button' }, `＋ ${w}`);
      btn.addEventListener('click', () => addWrongWord(w, btn));
      return btn;
    });
    ui.dResult.append(
      el('div', { class: 'wrong-chips' },
        el('span', { class: 'hint' }, '没写对的词（点一下明天进新词队列）：'),
        ...chips,
      ),
    );
  }
  const row = el('div', { class: 'grade-override' },
    el('span', { class: 'hint' }, `已自动标记为「${GRADE_NAME[dictGrade]}」，可改判：`),
    ...['again', 'hard', 'good'].map((g) =>
      el('button', {
        class: `grade-btn small ${g} ${dictGrade === g ? 'active' : ''}`,
        type: 'button',
        onclick: () => overrideDictGrade(g),
      }, GRADE_NAME[g]),
    ),
  );
  ui.dResult.append(row);
}

function renderDictation() {
  const scoreKey = dictCurrent ? dictCurrent.en : '';
  if (dictScore.key !== scoreKey) {
    resetDictScore();
    dictScore.key = scoreKey;
  }
  if (ui.dScoreArea) ui.dScoreArea.classList.toggle('hidden', !dictCurrent);
  if (ui.dAuto) ui.dAuto.disabled = !dictCurrent || dictPhase !== 'input';
  ui.dProgress.textContent = dictProgressText();
  updateDictCombo();
  ui.dStats.textContent = stats.dictationDone
    ? `累计练了 ${stats.dictationDone} 次，全对 ${stats.dictationPerfect} 次`
    : '';
  if (!dictCurrent) {
    ui.dInputWrap.classList.add('hidden');
    ui.dNextRow.classList.add('hidden');
    ui.dResult.classList.remove('hidden');
    let detail;
    if (dictScene === 'wrong') {
      detail = '错题本里目前没有句子，去正常场景里练几句吧。';
    } else if (dictScene === 'speech') {
      detail = queueFor('practiceDict').length
        ? '演讲队列里的句子都练完了；去演讲模块点句子旁的「听」可以继续加入。'
        : '还没有从演讲模块送来的句子：打开一篇演讲，点句子旁的「听」就会排进这里优先练习。';
    } else {
      const now = Date.now();
      const future = sentCards.filter((c) => {
        if (c.reps <= 0 || c.due <= now) return false;
        if (c.scene === 'speech') return dictScene === 'all';
        if (!sceneMatches(dictScene, c.scene)) return false;
        return levelMatches(dictLevel, c.text);
      }).length;
      detail = future > 0
        ? `已练过的句子排进复习计划了，还有 ${future} 句以后再复习；可以换一个场景或难度，或者去跟读 / 背单词。`
        : '这个场景 / 难度暂时没有可练的句子。';
    }
    ui.dResult.replaceChildren(
      el('div', { class: 'empty' },
        el('p', { class: 'empty-title' }, `${sceneLabel(dictScene)} 今天练完了`),
        el('p', { class: 'hint' }, detail),
      ),
    );
    return;
  }
  if (dictPhase === 'input') {
    ui.dResult.replaceChildren();
    ui.dResult.classList.add('hidden');
    ui.dNextRow.classList.add('hidden');
    ui.dInputWrap.classList.remove('hidden');
    ui.dInput.value = '';
    ui.dInput.focus();
  } else {
    ui.dInputWrap.classList.add('hidden');
    ui.dResult.classList.remove('hidden');
    ui.dNextRow.classList.remove('hidden');
    renderDictResult();
  }
}

function loadDictCurrent() {
  stopDictAuto();
  dictCurrent = pickSentence(dictScene, null, { level: dictLevel, queueKey: 'practiceDict' });
  dictPhase = 'input';
  dictRes = null;
  dictGrade = null;
  dictBefore = null;
  renderDictation();
  if (dictCurrent) speak(dictCurrent.en);
}

function changeDictScene() {
  dictScene = normalizeScene(ui.dScene.value);
  prefs.dictScene = dictScene;
  savePrefs();
  loadDictCurrent();
}

function changeDictLevel() {
  dictLevel = ['all', '1', '2', '3'].includes(ui.dLevel.value) ? ui.dLevel.value : '2';
  prefs.dictLevel = dictLevel;
  savePrefs();
  loadDictCurrent();
}

function recordDictationResult(perfect) {
  stats.dictationDone += 1;
  if (perfect) stats.dictationPerfect += 1;
  saveStats();
  const rec = todayRecord();
  rec.dictDone += 1;
  if (perfect) rec.dictPerfect += 1;
  rec.mastered = totalMasteredAll();
  saveDaily();
  bumpCombo(perfect);
}

function submitDictation() {
  if (!dictCurrent) return;
  stopDictAuto();
  const text = ui.dInput.value.trim();
  if (!text) {
    toast('先写下你听到的句子；听不出来可以点“看答案”');
    return;
  }
  const sentence = dictCurrent.en;
  const res = diffWords(sentence, text);
  const perfect = res.matched === res.total && res.extra === 0;
  const auto = perfect ? 'good' : (res.score >= 0.8 ? 'hard' : 'again');
  const graded = gradeSentenceCard(sentence, auto, Date.now(), dictCurrent.scene === 'speech' ? 'speech' : null);
  removeFromQueue('practiceDict', sentence);
  dictBefore = graded ? graded.before : null;
  dictRes = res;
  dictGrade = auto;
  recordDictationResult(perfect);
  dictPhase = 'result';
  renderDictation();
  updateDailyUI();
}

function giveUpDictation() {
  if (!dictCurrent) return;
  stopDictAuto();
  const sentence = dictCurrent.en;
  const graded = gradeSentenceCard(sentence, 'again', Date.now(), dictCurrent.scene === 'speech' ? 'speech' : null);
  removeFromQueue('practiceDict', sentence);
  dictBefore = graded ? graded.before : null;
  dictRes = diffWords(sentence, '');
  dictGrade = 'again';
  recordDictationResult(false);
  dictPhase = 'result';
  renderDictation();
  updateDailyUI();
  toast('已记为“忘了”，1 分钟后会再出现');
}

function overrideDictGrade(result) {
  if (!dictCurrent || !dictBefore || dictGrade === result) return;
  const now = Date.now();
  const updated = gradeCard(dictBefore, result, now);
  updated.lastGrade = result;
  updateSentCard(dictCurrent.en, updated);
  dictGrade = result;
  renderDictResult();
}

function nextDictation() {
  if (!dictCurrent) return;
  stopDictAuto();
  dictCurrent = pickSentence(dictScene, dictCurrent.en, { level: dictLevel, queueKey: 'practiceDict' });
  dictPhase = 'input';
  dictRes = null;
  dictGrade = null;
  dictBefore = null;
  renderDictation();
  if (dictCurrent) speak(dictCurrent.en);
  updateDailyUI();
}

function paintDiff(container, res, answerLabel, answerText) {
  container.replaceChildren();
  const perfect = res.matched === res.total && res.extra === 0;
  const summary = perfect
    ? `全对！${res.matched}/${res.total}`
    : `命中 ${res.matched}/${res.total}（${Math.round(res.score * 100)}%）`;

  const diff = el('div', { class: 'diff' });
  for (const op of res.ops) {
    diff.append(el('span', { class: `tok ${op.type}`, title: TOKEN_TIP[op.type] }, op.word));
  }
  const legend = el('div', { class: 'legend' },
    el('span', {}, el('i', { class: 'lg-ok' }), '正确'),
    el('span', {}, el('i', { class: 'lg-missing' }), '漏了或听错'),
    el('span', {}, el('i', { class: 'lg-extra' }), '多写了'),
  );
  container.append(
    el('div', { class: 'score' }, summary),
    diff,
    legend,
    el('div', { class: 'answer-line' }, el('span', { class: 'hint' }, answerLabel), answerText),
  );
}

/* ---------------- 影子跟读 ---------------- */

let shadowScene = normalizeScene(prefs.shadowScene);
let shadowLevel = String(prefs.shadowLevel);
let shadowShowZh = false;
let shadowCurrent = null;
let shadowRecorded = false;
let shadowScore = { key: '', recorder: null, status: 'idle', result: null, audioUrl: '', msg: '' };

function shadowSentence() {
  return shadowCurrent ? shadowCurrent.en : '';
}

function updateShadowRecordUI() {
  if (!ui.sRecord) return;
  applyScoreBtn(ui.sRecord, shadowScore.status, '录音评分');
  if (ui.sScoreMsg) ui.sScoreMsg.textContent = shadowScore.msg || scoreStatusMsg(shadowScore.status);
}

function resetShadowScore() {
  const rec = shadowScore.recorder;
  shadowScore.recorder = null;
  if (rec) rec.abort();
  if (shadowScore.audioUrl) {
    URL.revokeObjectURL(shadowScore.audioUrl);
    shadowScore.audioUrl = '';
  }
  shadowScore.status = 'idle';
  shadowScore.result = null;
  shadowScore.msg = '';
  if (ui.sScoreResult) ui.sScoreResult.replaceChildren();
  updateShadowRecordUI();
}

function abortShadowScore() {
  const rec = shadowScore.recorder;
  if (!rec || !rec.isBusy()) return;
  shadowScore.recorder = null;
  shadowScore.status = 'idle';
  shadowScore.msg = '';
  rec.abort();
  updateShadowRecordUI();
}

function shadowProgressText() {
  const rec = todayRecord(false);
  const counts = sentenceCounts(shadowScene, shadowLevel, 'practiceShadow');
  const parts = [`${sceneLabel(shadowScene)} · ${LEVEL_NAME[shadowLevel]} · 今日跟读 ${rec.shadowDone || 0}/${prefs.shadowGoal} 句`];
  if (shadowScene === 'wrong') parts.push(`错题 ${counts.wrong} 句`);
  else parts.push(`到期 ${counts.due} 句 · 新句 ${counts.fresh} 句`);
  const qn = queueFor('practiceShadow').length;
  if (qn > 0 && shadowScene !== 'speech') parts.push(`演讲队列 ${qn} 句优先`);
  return parts.join(' · ');
}

function renderShadow() {
  ui.sProgress.textContent = shadowProgressText();
  ui.sStats.textContent = stats.shadowDone ? `累计跟读 ${stats.shadowDone} 次` : '';
  resetShadowScore();
  shadowRecorded = false;
  const zh = shadowCurrent ? sentenceZhFor(shadowCurrent.en) : '';
  if (ui.sZh) {
    ui.sZh.textContent = zh || '';
    ui.sZh.classList.toggle('hidden', !(shadowShowZh && zh));
  }
  if (ui.sZhBtn) {
    ui.sZhBtn.disabled = !zh;
    ui.sZhBtn.textContent = zh ? (shadowShowZh ? '收起中文' : '看中文') : '暂无中文';
  }
  if (!shadowCurrent) {
    ui.sText.textContent = shadowScene === 'wrong'
      ? '错题本里目前没有句子。'
      : shadowScene === 'speech'
        ? (queueFor('practiceShadow').length
          ? '演讲队列里的句子都练完了；去演讲模块点句子旁的「跟」可以继续加入。'
          : '还没有从演讲模块送来的句子：打开一篇演讲，点句子旁的「跟」就会排进这里优先练习。')
        : `${sceneLabel(shadowScene)} 今天练完了；已练过的句子排进复习计划，晚点会再出现。`;
    for (const btn of [ui.sPlay, ui.sSlow, ui.sRecord, ui.sDone, ui.sRetry]) btn.disabled = true;
    return;
  }
  for (const btn of [ui.sPlay, ui.sSlow, ui.sRecord, ui.sDone, ui.sRetry]) btn.disabled = false;
  ui.sText.textContent = shadowCurrent.en;
}

function loadShadowCurrent(excludeText = null) {
  shadowShowZh = false;
  shadowCurrent = pickSentence(shadowScene, excludeText, { level: shadowLevel, queueKey: 'practiceShadow' });
  renderShadow();
}

function changeShadowScene() {
  abortShadowScore();
  shadowScene = normalizeScene(ui.sScene.value);
  prefs.shadowScene = shadowScene;
  savePrefs();
  loadShadowCurrent();
}

function changeShadowLevel() {
  abortShadowScore();
  shadowLevel = ['all', '1', '2', '3'].includes(ui.sLevel.value) ? ui.sLevel.value : '2';
  prefs.shadowLevel = shadowLevel;
  savePrefs();
  loadShadowCurrent();
}

function finishShadowGood() {
  if (!shadowCurrent) return;
  if (!shadowRecorded) {
    toast('先录一遍音，再点“跟上了”');
    return;
  }
  const sentence = shadowCurrent.en;
  gradeSentenceCard(sentence, 'good', Date.now(), shadowCurrent.scene === 'speech' ? 'speech' : null);
  removeFromQueue('practiceShadow', sentence);
  stats.shadowDone += 1;
  saveStats();
  const rec = todayRecord();
  rec.shadowDone += 1;
  rec.mastered = totalMasteredAll();
  saveDaily();
  toast('已记为“跟上了”，这句今天不会再出现');
  nextShadow();
  updateDailyUI();
}

function retryShadow() {
  if (!shadowCurrent) return;
  const sentence = shadowCurrent.en;
  abortShadowScore();
  gradeSentenceCard(sentence, 'again', Date.now(), shadowCurrent.scene === 'speech' ? 'speech' : null);
  removeFromQueue('practiceShadow', sentence);
  shadowRecorded = false;
  renderShadow();
  toast('已记为“再练一遍”，1 分钟后会再出现');
  speak(sentence);
  updateDailyUI();
}

function onShadowRecordClick() {
  const rec = shadowScore.recorder;
  if (rec && rec.isRecording()) {
    rec.stop();
    return;
  }
  if (rec && rec.isBusy()) return;
  startShadowScore();
}

function startShadowScore() {
  if (!shadowCurrent) return;
  if (shadowScore.recorder && shadowScore.recorder.isBusy()) return;
  const prev = shadowScore.recorder;
  shadowScore.recorder = null;
  if (prev) prev.abort();
  if (shadowScore.audioUrl) {
    URL.revokeObjectURL(shadowScore.audioUrl);
    shadowScore.audioUrl = '';
  }
  shadowScore.result = null;
  shadowScore.msg = '';
  shadowScore.status = 'starting';
  if (ui.sScoreResult) ui.sScoreResult.replaceChildren();
  updateShadowRecordUI();
  const expected = shadowCurrent.en;
  const rec = createScoreRecorder({
    expected,
    mode: 'sentence',
    onStatus: (s) => {
      if (shadowScore.recorder !== rec) return;
      if (s === 'aborted') {
        shadowScore.recorder = null;
        shadowScore.status = 'idle';
        shadowScore.msg = '';
        updateShadowRecordUI();
        return;
      }
      if (s === 'done') return;
      shadowScore.status = s;
      updateShadowRecordUI();
    },
    onTranscript: ({ text }) => {
      if (shadowScore.recorder !== rec || shadowScore.status !== 'recording') return;
      shadowScore.msg = `听到：${text}`;
      updateShadowRecordUI();
    },
    onDone: ({ result, url }) => {
      if (shadowScore.recorder !== rec) {
        URL.revokeObjectURL(url);
        return;
      }
      shadowScore.recorder = null;
      shadowScore.status = 'done';
      shadowScore.result = result;
      shadowScore.msg = '';
      shadowScore.audioUrl = url;
      shadowRecorded = true;
      updateShadowRecordUI();
      if (ui.sScoreResult) {
        renderScorePanel(ui.sScoreResult, result, {
          audioUrl: url,
          onRetest: startShadowScore,
          targetLabel: `目标句子：${expected}`,
        });
      }
    },
    onError: (code, err) => {
      if (shadowScore.recorder !== rec) return;
      shadowScore.recorder = null;
      shadowScore.status = 'idle';
      shadowScore.msg = scoreErrorText(code, err);
      updateShadowRecordUI();
    },
  });
  shadowScore.recorder = rec;
  rec.start();
}

function nextShadow() {
  abortShadowScore();
  const prev = shadowCurrent ? shadowCurrent.en : null;
  shadowShowZh = false;
  shadowCurrent = pickSentence(shadowScene, prev, { level: shadowLevel, queueKey: 'practiceShadow' });
  renderShadow();
}

/* ---------------- 发音诊所 ---------------- */

let clinicOpen = false;
let clinicGroup = null;
let clinicTTSGen = 0;
let clinicRecording = null;
const clinicAudioUrls = new Set();

function clinicDoneIds() {
  const done = prefs.pronunciationDone && typeof prefs.pronunciationDone === 'object' ? prefs.pronunciationDone : {};
  return PRONUNCIATION_GROUPS.filter((g) => done[g.id]).map((g) => g.id);
}

function stopClinicTTS() {
  clinicTTSGen += 1;
  if (synth) synth.cancel();
}

function clearClinicAudioUrls() {
  for (const u of clinicAudioUrls) URL.revokeObjectURL(u);
  clinicAudioUrls.clear();
}

function applyClinicRecBtn(btn, status) {
  if (!btn) return;
  if (status === 'starting') btn.textContent = '准备中…';
  else if (status === 'recording') btn.textContent = '停止录音';
  else if (status === 'processing') btn.textContent = '分析中…';
  else btn.textContent = '录音';
  btn.classList.toggle('recording', status === 'recording');
  btn.disabled = status === 'starting' || status === 'processing';
}

function discardClinicRecording() {
  const st = clinicRecording;
  if (!st) return;
  clinicRecording = null;
  try {
    st.recorder.abort();
  } catch {
    /* ignore */
  }
  applyClinicRecBtn(st.btn, 'idle');
}

function startClinicRecord(key, btn, audio, slot, pair) {
  if (!clinicOpen || !btn || !btn.isConnected) return;
  if (clinicRecording) discardClinicRecording();
  if (slot) slot.replaceChildren();
  applyClinicRecBtn(btn, 'starting');
  const expected = pair.a;
  const alternatives = [pair.a, pair.b];
  const rec = createScoreRecorder({
    expected,
    alternatives,
    mode: 'word',
    onStatus: (s) => {
      if (!clinicRecording || clinicRecording.recorder !== rec) return;
      if (s === 'aborted') {
        clinicRecording = null;
        applyClinicRecBtn(btn, 'idle');
        return;
      }
      if (s === 'done') return;
      applyClinicRecBtn(btn, s);
    },
    onTranscript: ({ text }) => {
      if (!clinicRecording || clinicRecording.recorder !== rec) return;
      if (slot) slot.replaceChildren(el('p', { class: 'hint score-live' }, `听到：${text}`));
    },
    onDone: ({ result, url }) => {
      if (!clinicRecording || clinicRecording.recorder !== rec) {
        URL.revokeObjectURL(url);
        return;
      }
      clinicRecording = null;
      const old = audio.dataset.objUrl;
      if (old && clinicAudioUrls.has(old)) {
        URL.revokeObjectURL(old);
        clinicAudioUrls.delete(old);
      }
      clinicAudioUrls.add(url);
      audio.dataset.objUrl = url;
      audio.src = url;
      audio.hidden = false;
      applyClinicRecBtn(btn, 'idle');
      if (slot) {
        renderScorePanel(slot, result, {
          hideAudio: true,
          compact: true,
          targetLabel: `本行对比：${pair.a} / ${pair.b}`,
          onRetest: () => startClinicRecord(key, btn, audio, slot, pair),
        });
      }
    },
    onError: (code, err) => {
      if (!clinicRecording || clinicRecording.recorder !== rec) return;
      clinicRecording = null;
      applyClinicRecBtn(btn, 'idle');
      if (slot) slot.replaceChildren(el('p', { class: 'hint score-error' }, scoreErrorText(code, err)));
    },
  });
  clinicRecording = { key, recorder: rec, btn, audio, slot, pair };
  rec.start();
}

function toggleClinicRecord(key, btn, audio, slot, pair) {
  const st = clinicRecording;
  if (st && st.key === key) {
    if (st.recorder.isRecording()) st.recorder.stop();
    return;
  }
  if (st) discardClinicRecording();
  startClinicRecord(key, btn, audio, slot, pair);
}

function playClinicWord(word) {
  stopClinicTTS();
  speak(word);
}

function playClinicGroup(group) {
  if (!synth) {
    toast('当前浏览器不支持语音合成，建议用 Chrome / Edge / Safari');
    return;
  }
  stopClinicTTS();
  const items = [];
  for (const p of group.pairs) items.push(p.a, p.b);
  const gen = clinicTTSGen;
  let i = 0;
  const next = () => {
    if (gen !== clinicTTSGen || i >= items.length) return;
    const u = makeUtterance(items[i++]);
    u.onend = () => setTimeout(() => {
      if (gen === clinicTTSGen) next();
    }, 100);
    u.onerror = () => {
      if (gen === clinicTTSGen) next();
    };
    synth.speak(u);
  };
  next();
}

function renderClinicList() {
  if (!ui.clinicList) return;
  const doneIds = new Set(clinicDoneIds());
  ui.clinicProgress.textContent = `发音诊所 · 已练 ${doneIds.size}/${PRONUNCIATION_GROUPS.length} 组`;
  ui.clinicList.replaceChildren();
  for (const g of PRONUNCIATION_GROUPS) {
    const isDone = doneIds.has(g.id);
    ui.clinicList.append(el('button', {
      type: 'button',
      class: `clinic-card${isDone ? ' done' : ''}`,
      'data-group': g.id,
      onclick: () => openClinicGroup(g.id),
    },
      el('span', { class: 'clinic-card-title' }, g.title, isDone ? el('span', { class: 'clinic-done-badge' }, '已练 ✓') : null),
      el('span', { class: 'clinic-card-sub' }, g.subtitle),
      el('span', { class: 'clinic-card-meta' }, '10 组最小对立对'),
    ));
  }
}

function renderClinicDetail(g) {
  if (!ui.clinicDetail) return;
  const isDone = !!prefs.pronunciationDone[g.id];
  const backBtn = el('button', {
    type: 'button',
    class: 'ghost small clinic-back',
    onclick: () => showClinicList(),
  }, '← 返回分组');
  const pairs = el('div', { class: 'clinic-pairs' });
  g.pairs.forEach((p, i) => {
    const audio = el('audio', { class: 'clinic-audio', controls: true, hidden: true });
    const slot = el('div', { class: 'clinic-score-slot' });
    const recBtn = el('button', { type: 'button', class: 'ghost small clinic-rec' }, '录音');
    recBtn.addEventListener('click', () => toggleClinicRecord(`${g.id}:${i}`, recBtn, audio, slot, p));
    pairs.append(el('div', { class: 'clinic-pair', 'data-pair': i },
      el('span', { class: 'clinic-num' }, i + 1),
      el('div', { class: 'clinic-words' },
        el('button', {
          type: 'button',
          class: 'clinic-word clinic-word-a',
          'data-side': 'a',
          'data-say': p.a,
          onclick: () => playClinicWord(p.a),
        }, el('span', { class: 'clinic-word-en' }, p.a), el('small', {}, p.aZh)),
        el('span', { class: 'clinic-vs' }, 'vs'),
        el('button', {
          type: 'button',
          class: 'clinic-word clinic-word-b',
          'data-side': 'b',
          'data-say': p.b,
          onclick: () => playClinicWord(p.b),
        }, el('span', { class: 'clinic-word-en' }, p.b), el('small', {}, p.bZh)),
      ),
      recBtn,
      audio,
      slot,
    ));
  });
  const doneBtn = el('button', {
    type: 'button',
    class: 'primary small clinic-done',
    disabled: isDone ? true : undefined,
  }, isDone ? '已完成本组 ✓' : '完成本组');
  doneBtn.addEventListener('click', () => {
    stopClinicTTS();
    discardClinicRecording();
    if (!prefs.pronunciationDone[g.id]) {
      prefs.pronunciationDone[g.id] = Date.now();
      savePrefs();
      toast(`已练完「${g.title}」，记入统计`);
    }
    renderClinicDetail(g);
    if (ui.stClinic) ui.stClinic.textContent = String(clinicDoneIds().length);
  });
  ui.clinicDetail.replaceChildren(
    el('div', { class: 'clinic-detail-head' },
      el('div', {},
        el('h3', {}, g.title, isDone ? el('span', { class: 'clinic-done-badge' }, '已练 ✓') : null),
        el('p', { class: 'hint' }, g.subtitle),
      ),
      backBtn,
    ),
    el('div', { class: 'clinic-tip' }, el('b', {}, '发音要点：'), g.tip),
    el('div', { class: 'play-row' },
      el('button', {
        type: 'button',
        class: 'primary small clinic-demo-all',
        onclick: () => playClinicGroup(g),
      }, '▶ 听本组 10 组对比'),
      el('button', {
        type: 'button',
        class: 'ghost small clinic-stop',
        onclick: () => stopClinicTTS(),
      }, '停止'),
    ),
    pairs,
    el('div', { class: 'play-row' },
      doneBtn,
      el('span', { class: 'hint clinic-foot-hint' }, '点 A / B 听示范；点“录音”跟读，停止后会给出评分和哪里好、哪里不好，可重新测试或回放对比。'),
    ),
  );
}

function openClinicGroup(id) {
  const g = clinicGroupById(id);
  if (!g) return;
  stopClinicTTS();
  discardClinicRecording();
  clearClinicAudioUrls();
  clinicGroup = g;
  ui.clinicList.classList.add('hidden');
  ui.clinicDetail.classList.remove('hidden');
  renderClinicDetail(g);
}

function showClinicList() {
  stopClinicTTS();
  discardClinicRecording();
  clearClinicAudioUrls();
  clinicGroup = null;
  if (ui.clinicDetail) {
    ui.clinicDetail.replaceChildren();
    ui.clinicDetail.classList.add('hidden');
  }
  if (ui.clinicList) ui.clinicList.classList.remove('hidden');
  renderClinicList();
}

function openClinic() {
  if (clinicOpen) return;
  abortShadowScore();
  clinicOpen = true;
  ui.sPractice.classList.add('hidden');
  ui.sClinic.classList.remove('hidden');
  ui.sClinicBtn.classList.add('hidden');
  showClinicList();
}

function closeClinic() {
  stopClinicTTS();
  discardClinicRecording();
  clearClinicAudioUrls();
  const wasOpen = clinicOpen;
  clinicOpen = false;
  clinicGroup = null;
  if (ui.sClinic) ui.sClinic.classList.add('hidden');
  if (ui.sPractice) ui.sPractice.classList.remove('hidden');
  if (ui.clinicDetail) {
    ui.clinicDetail.replaceChildren();
    ui.clinicDetail.classList.add('hidden');
  }
  if (ui.clinicList) ui.clinicList.classList.remove('hidden');
  if (ui.sClinicBtn) {
    ui.sClinicBtn.textContent = '发音诊所';
    ui.sClinicBtn.classList.remove('hidden');
  }
  if (wasOpen && activeTab === 'shadow') renderShadow();
}

/* ---------------- 名人演讲模块 ---------------- */

let speechIndex = null;
let speechIndexPromise = null;
let spView = 'list';
let spCurrent = null;
let spCurrentId = '';
let spMode = 'full';
let spShowZhAll = false;
let spZhOpen = new Set();
let spObserver = null;
let spTTSGen = 0;
let spHighlightEl = null;
let spOpenGen = 0;
let spListGen = 0;
let spFavGen = 0;
let spScore = { key: '', recorder: null, status: 'idle', audioUrl: '', btn: null, slot: null, sentence: '', idx: -1 };

function applySpScoreBtn() {
  const btn = spScore.btn;
  if (!btn) return;
  if (spScore.status === 'starting') btn.textContent = '…';
  else if (spScore.status === 'recording') btn.textContent = '停';
  else if (spScore.status === 'processing') btn.textContent = '…';
  else btn.textContent = '评';
  btn.classList.toggle('scoring', spScore.status === 'recording');
  btn.disabled = spScore.status === 'starting' || spScore.status === 'processing';
}

function spScoreLiveText() {
  if (spScore.status === 'starting') return '正在准备麦克风…';
  if (spScore.status === 'recording') return '正在录音，读完点句末“停”';
  if (spScore.status === 'processing') return '正在分析录音，稍等…';
  return '';
}

function showSpScoreLive(text) {
  if (!spScore.slot) return;
  const msg = text || spScoreLiveText();
  if (msg) spScore.slot.replaceChildren(el('p', { class: 'hint score-live' }, msg));
}

function cleanupSpScoreUI() {
  const oldBtn = spScore.btn;
  if (oldBtn) {
    oldBtn.textContent = '评';
    oldBtn.classList.remove('scoring');
    oldBtn.disabled = false;
  }
  if (spScore.slot) spScore.slot.replaceChildren();
  spScore.btn = null;
  spScore.slot = null;
}

function resetSpScore() {
  const rec = spScore.recorder;
  spScore.recorder = null;
  if (rec) rec.abort();
  if (spScore.audioUrl) {
    URL.revokeObjectURL(spScore.audioUrl);
    spScore.audioUrl = '';
  }
  spScore.status = 'idle';
  spScore.key = '';
  spScore.sentence = '';
  spScore.idx = -1;
  cleanupSpScoreUI();
}

function abortSpeechScore() {
  const rec = spScore.recorder;
  if (!rec || !rec.isBusy()) return;
  spScore.recorder = null;
  spScore.status = 'idle';
  rec.abort();
  cleanupSpScoreUI();
}

function onSpeechScoreClick(btn, sentence, idx) {
  const key = `${spCurrent ? spCurrent.meta.id : ''}:${idx}:${sentence}`;
  const rec = spScore.recorder;
  if (rec && spScore.key === key) {
    if (rec.isRecording()) rec.stop();
    return;
  }
  startSpeechScore(sentence, idx, btn);
}

function startSpeechScore(sentence, idx, btnArg = null) {
  if (!spCurrent) return;
  const paraEl = ui.spBody ? ui.spBody.querySelector(`.sp-para[data-idx="${idx}"]`) : null;
  const slot = paraEl ? paraEl.querySelector('.sp-score-slot') : null;
  if (!paraEl || !slot) return;
  let btn = btnArg && btnArg.isConnected ? btnArg : (spScore.btn && spScore.btn.isConnected ? spScore.btn : null);
  if (!btn) {
    const wrap = [...paraEl.querySelectorAll('.sp-sent-wrap')].find((w) => w.querySelector('.sp-sent')?.dataset.sent === sentence);
    btn = wrap ? wrap.querySelector('.sp-score-btn') : null;
  }
  const oldRec = spScore.recorder;
  spScore.recorder = null;
  if (oldRec) oldRec.abort();
  if (spScore.audioUrl) {
    URL.revokeObjectURL(spScore.audioUrl);
    spScore.audioUrl = '';
  }
  cleanupSpScoreUI();
  stopSpeechTTS();
  spScore.key = `${spCurrent.meta.id}:${idx}:${sentence}`;
  spScore.sentence = sentence;
  spScore.idx = idx;
  spScore.btn = btn;
  spScore.slot = slot;
  spScore.status = 'starting';
  applySpScoreBtn();
  showSpScoreLive();
  const rec = createScoreRecorder({
    expected: sentence,
    mode: 'sentence',
    onStatus: (s) => {
      if (spScore.recorder !== rec) return;
      if (s === 'aborted') {
        spScore.recorder = null;
        spScore.status = 'idle';
        cleanupSpScoreUI();
        return;
      }
      if (s === 'done') return;
      spScore.status = s;
      applySpScoreBtn();
      showSpScoreLive();
    },
    onTranscript: ({ text }) => {
      if (spScore.recorder !== rec || spScore.status !== 'recording') return;
      showSpScoreLive(`听到：${text}`);
    },
    onDone: ({ result, url }) => {
      if (spScore.recorder !== rec || !spScore.slot) {
        URL.revokeObjectURL(url);
        return;
      }
      spScore.recorder = null;
      spScore.status = 'done';
      spScore.audioUrl = url;
      applySpScoreBtn();
      renderScorePanel(spScore.slot, result, {
        audioUrl: url,
        targetLabel: `目标句子：${sentence}`,
        onRetest: () => startSpeechScore(sentence, idx),
      });
    },
    onError: (code, err) => {
      if (spScore.recorder !== rec) return;
      spScore.recorder = null;
      spScore.status = 'idle';
      applySpScoreBtn();
      if (spScore.slot) {
        spScore.slot.replaceChildren(el('p', { class: 'hint score-error' }, scoreErrorText(code, err)));
      }
    },
  });
  spScore.recorder = rec;
  rec.start();
}

function loadSpeechIndex() {
  if (speechIndex) return Promise.resolve(speechIndex);
  if (!speechIndexPromise) {
    speechIndexPromise = import('./data-speeches.mjs').then((m) => {
      speechIndex = { list: m.SPEECHES, categories: m.SPEECH_CATEGORIES, license: m.SPEECH_LICENSE };
      return speechIndex;
    }).catch((err) => {
      speechIndexPromise = null;
      throw err;
    });
  }
  return speechIndexPromise;
}

function customSpeechMetas() {
  return customSpeeches.map((s) => s.meta);
}

async function allSpeechMetas() {
  try {
    const idx = await loadSpeechIndex();
    return [...idx.list, ...customSpeechMetas()];
  } catch {
    return customSpeechMetas();
  }
}

async function loadSpeechBody(id) {
  const custom = customSpeeches.find((s) => s.meta.id === id);
  if (custom) return custom;
  const idx = await loadSpeechIndex();
  const meta = idx.list.find((m) => m.id === id);
  if (!meta) return null;
  const mod = await import(new URL(meta.file, import.meta.url).href);
  return mod.default || null;
}

function speechReadPercentOf(id) {
  const p = prefs.speechProgress[id];
  if (!p || !p.total) return 0;
  return speechReadPercent(p.read, p.total);
}

function fillSpeechCatSelect() {
  if (!ui.spCat || !speechIndex) return;
  const keep = ui.spCat.value || 'all';
  const cats = speechIndex.categories || [];
  const counts = new Map();
  for (const m of speechIndex.list) counts.set(m.category, (counts.get(m.category) || 0) + 1);
  const customCount = customSpeeches.length;
  const opts = [el('option', { value: 'all' }, `全部分类（${speechIndex.list.length + customCount} 篇）`)];
  for (const c of cats) opts.push(el('option', { value: c.id }, `${c.name}（${counts.get(c.id) || 0} 篇）`));
  opts.push(el('option', { value: 'custom' }, `我的导入（${customCount} 篇）`));
  ui.spCat.replaceChildren(...opts);
  ui.spCat.value = [...ui.spCat.options].some((o) => o.value === keep) ? keep : 'all';
}

function speechCardNode(meta, licenseMap, cats) {
  const read = speechReadPercentOf(meta.id);
  const sub = [meta.speakerZh ? `${meta.speaker}（${meta.speakerZh}）` : meta.speaker, meta.year ? String(meta.year) : '', meta.occasionZh || meta.occasion].filter(Boolean).join(' · ');
  const lic = licenseMap[meta.license] || { short: meta.license || 'A', name: '' };
  const catName = cats.find((c) => c.id === meta.category)?.name || (meta.category === 'custom' ? '我的导入' : meta.category);
  const badges = [
    el('span', { class: `sp-badge lic-${meta.license}` }, `版权 ${lic.short} · ${lic.name}`),
    el('span', { class: `sp-badge lv-${meta.level}` }, LEVEL_NAME[meta.level] || `L${meta.level}`),
    el('span', { class: 'sp-badge' }, catName),
    el('span', { class: 'sp-badge' }, `${meta.words} 词`),
    el('span', { class: 'sp-badge' }, `约 ${speechDurationMin(meta.words)} 分钟`),
  ];
  if (meta.excerptOnly) badges.push(el('span', { class: 'sp-badge warn' }, '节选'));
  if (meta.custom) badges.push(el('span', { class: 'sp-badge' }, '我的导入'));
  const card = el('div', {
    class: `sp-card${read >= 80 ? ' read' : ''}`,
    tabindex: '0',
    role: 'button',
    'aria-label': `打开 ${meta.title}`,
  },
    el('div', { class: 'sp-card-title' }, meta.title, meta.titleZh ? el('span', { class: 'sp-card-title-zh' }, ` ${meta.titleZh}`) : null),
    el('div', { class: 'sp-card-sub' }, sub),
    el('div', { class: 'sp-card-badges' }, ...badges),
    read > 0 ? el('div', { class: 'sp-card-foot' }, el('span', { class: 'sp-progress-text' }, `已读 ${read}%`)) : null,
  );
  card.addEventListener('click', () => openSpeech(meta.id));
  card.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      openSpeech(meta.id);
    }
  });
  return card;
}

async function renderSpeechList() {
  if (!ui.spList) return;
  const gen = ++spListGen;
  if (!speechIndex) ui.spSummary.textContent = '正在加载演讲索引…';
  let idx;
  try {
    idx = await loadSpeechIndex();
  } catch (err) {
    if (gen !== spListGen) return;
    ui.spSummary.textContent = '加载演讲索引失败，请刷新页面后重试';
    return;
  }
  if (gen !== spListGen) return;
  fillSpeechCatSelect();
  const custom = customSpeechMetas();
  const metas = filterSpeechList(idx.list, {
    category: ui.spCat.value || 'all',
    level: ui.spLevel.value || 'all',
    q: ui.spSearch.value,
    sort: ui.spSort.value || 'rec',
    custom,
  });
  const readCount = [...idx.list, ...custom].filter((m) => speechReadPercentOf(m.id) >= 80).length;
  ui.spSummary.textContent = `显示 ${metas.length} 篇（收录 ${idx.list.length} 篇 + 我的导入 ${custom.length} 篇）· 已读 ${readCount} 篇（读到 80% 以上记为已读）`;
  ui.spList.replaceChildren();
  if (!metas.length) {
    ui.spList.append(el('div', { class: 'sp-empty' }, ui.spSearch.value.trim() ? '没有匹配的演讲，换个关键词或筛选条件试试' : '这个筛选条件下没有演讲'));
    return;
  }
  const licenseMap = idx.license || {};
  for (const meta of metas) ui.spList.append(speechCardNode(meta, licenseMap, idx.categories || []));
}

function showSpeechView(view) {
  spView = view;
  if (view !== 'reader') {
    stopSpeechTTS();
    resetSpScore();
    closeWordPop();
    if (spObserver) {
      spObserver.disconnect();
      spObserver = null;
    }
  }
  if (!ui.spListView) return;
  ui.spListView.classList.toggle('hidden', view !== 'list');
  ui.spReaderView.classList.toggle('hidden', view !== 'reader');
  ui.spFavView.classList.toggle('hidden', view !== 'fav');
  ui.spImportView.classList.toggle('hidden', view !== 'import');
  if (view === 'list') renderSpeechList();
  else if (view === 'fav') renderSpeechFavs();
}

async function openSpeechTab() {
  if (spView === 'reader' && spCurrent) {
    showSpeechView('reader');
    return;
  }
  showSpeechView(spView === 'fav' || spView === 'import' ? spView : 'list');
}

async function openSpeech(id) {
  stopSpeechTTS();
  resetSpScore();
  closeWordPop();
  const gen = ++spOpenGen;
  spCurrentId = id;
  spCurrent = null;
  spMode = 'full';
  spShowZhAll = false;
  spZhOpen = new Set();
  ui.spMeta.replaceChildren(el('div', { class: 'sp-empty' }, '正在加载正文…'));
  for (const n of [ui.spNotice, ui.spNotes, ui.spPrompt, ui.spStructure, ui.spPatterns, ui.spBody, ui.spProgress]) {
    n.replaceChildren();
    if (n !== ui.spBody && n !== ui.spProgress) n.classList.add('hidden');
  }
  showSpeechView('reader');
  let speech;
  try {
    speech = await loadSpeechBody(id);
  } catch (err) {
    if (gen !== spOpenGen) return;
    ui.spMeta.replaceChildren(el('div', { class: 'sp-empty' }, `加载失败：${err && err.message ? err.message : err}`));
    return;
  }
  if (gen !== spOpenGen) return;
  if (!speech) {
    ui.spMeta.replaceChildren(el('div', { class: 'sp-empty' }, '没有找到这篇演讲'));
    return;
  }
  const total = speech.paragraphs.length;
  const hl = (speech.highlights || []).filter((i) => Number.isInteger(i) && i >= 0 && i < total);
  const hasHl = hl.length > 0 && hl.length < total;
  spCurrent = speech;
  spMode = hasHl && isLongSpeech(speech.meta.words) ? 'highlights' : 'full';
  renderSpeechReader();
}

function stopSpeechTTS() {
  spTTSGen += 1;
  clearSpeaking();
  pauseListening();
  if (synth) synth.cancel();
}

function setSpeaking(node) {
  if (spHighlightEl && spHighlightEl !== node) spHighlightEl.classList.remove('speaking');
  spHighlightEl = node || null;
  if (!node) return;
  node.classList.add('speaking');
  const r = node.getBoundingClientRect();
  if (r.top < 70 || r.bottom > window.innerHeight - 40) {
    node.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
}

function clearSpeaking() {
  if (spHighlightEl) spHighlightEl.classList.remove('speaking');
  spHighlightEl = null;
}

function speakSpeechSequence(items) {
  if (!synth) {
    toast('当前浏览器不支持语音合成，建议用 Chrome / Edge / Safari');
    return;
  }
  stopSpeechTTS();
  if (!items.length) {
    toast('没有可朗读的内容');
    return;
  }
  const gen = spTTSGen;
  let i = 0;
  const next = () => {
    if (gen !== spTTSGen) return;
    if (i >= items.length) {
      clearSpeaking();
      return;
    }
    const item = items[i++];
    setSpeaking(item.node);
    const u = item.u;
    u.onend = next;
    u.onerror = next;
    synth.speak(u);
  };
  next();
}

function playSpeechSentence(node, text) {
  if (!synth) {
    toast('当前浏览器不支持语音合成，建议用 Chrome / Edge / Safari');
    return;
  }
  stopSpeechTTS();
  const gen = spTTSGen;
  setSpeaking(node);
  const u = makeUtterance(text);
  const done = () => {
    if (gen !== spTTSGen) return;
    clearSpeaking();
  };
  u.onend = done;
  u.onerror = done;
  synth.speak(u);
}

function playSpeechParagraph(idx) {
  if (!spCurrent) return;
  const p = spCurrent.paragraphs[idx];
  const paraEl = ui.spBody.querySelector(`.sp-para[data-idx="${idx}"]`);
  if (!p || !paraEl) return;
  const sentNodes = [...paraEl.querySelectorAll('.sp-sent')];
  const sents = splitSentences(p.en);
  const items = sents.map((s, i) => ({ node: sentNodes[i] || paraEl, u: makeUtterance(s) }));
  if (!items.length) items.push({ node: paraEl, u: makeUtterance(p.en) });
  speakSpeechSequence(items);
}

function playSpeechVisible() {
  if (!spCurrent) return;
  const items = [];
  for (const paraEl of ui.spBody.querySelectorAll('.sp-para')) {
    const idx = Number(paraEl.dataset.idx);
    const p = spCurrent.paragraphs[idx];
    if (!p) continue;
    const sentNodes = [...paraEl.querySelectorAll('.sp-sent')];
    const sents = splitSentences(p.en);
    if (!sents.length) {
      items.push({ node: paraEl, u: makeUtterance(p.en) });
      continue;
    }
    sents.forEach((s, i) => items.push({ node: sentNodes[i] || paraEl, u: makeUtterance(s) }));
  }
  speakSpeechSequence(items);
}

function isFav(id, idx) {
  return prefs.speechFavs.some((f) => f.id === id && f.idx === idx);
}

function refreshFavButtons(id, idx) {
  if (!ui.spBody) return;
  const faved = isFav(id, idx);
  for (const btn of ui.spBody.querySelectorAll('.sp-fav-btn')) {
    if (btn.dataset.favId === id && Number(btn.dataset.favIdx) === idx) {
      btn.classList.toggle('faved', faved);
      btn.textContent = faved ? '★ 已收藏' : '☆ 收藏';
    }
  }
}

function toggleFav(id, idx) {
  const exists = isFav(id, idx);
  if (exists) prefs.speechFavs = prefs.speechFavs.filter((f) => !(f.id === id && f.idx === idx));
  else prefs.speechFavs = [...prefs.speechFavs, { id, idx }];
  savePrefs();
  refreshFavButtons(id, idx);
  toast(exists ? '已取消收藏' : '已收藏到“我的名段”');
  if (activeTab === 'stats') renderStats();
}

function queueSpeechSentence(text, queueKey, label, silent = false) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  if (!t) return false;
  const q = queueFor(queueKey);
  if (q.includes(t)) {
    if (!silent) toast(`这句已经在${label}队列里了`);
    return false;
  }
  const next = [...q, t].slice(-200);
  prefs[queueKey] = next;
  savePrefs();
  if (!silent) toast(`已送去${label}队列（共 ${next.length} 句），下次练习优先出现`);
  return true;
}

function queueListSingle(text, queueKey, label) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  return queueSpeechSentence(t, queueKey, label);
}

function applyParaZh(paraEl, idx) {
  const zh = paraEl.querySelector('.sp-para-zh');
  const btn = paraEl.querySelector('.sp-zh-btn');
  const visible = spShowZhAll || spZhOpen.has(idx);
  if (zh) zh.classList.toggle('hidden', !visible);
  if (btn) btn.textContent = visible ? '收起中文' : '中文';
}

function syncSpeechToolbar() {
  if (!spCurrent) return;
  const speech = spCurrent;
  const total = speech.paragraphs.length;
  const hl = (speech.highlights || []).filter((i) => Number.isInteger(i) && i >= 0 && i < total);
  const hasHl = hl.length > 0 && hl.length < total;
  ui.spMode.disabled = !hasHl;
  ui.spMode.textContent = hasHl ? (spMode === 'highlights' ? `显示全文（${total} 段）` : `只看名段（${hl.length} 段）`) : '全文已展开';
  const hasZh = speech.paragraphs.some((p) => p.zh);
  ui.spZhAll.disabled = !hasZh;
  ui.spZhAll.textContent = hasZh ? (spShowZhAll ? '收起中文' : '显示中文') : '暂无中文';
  ui.spPlayAll.textContent = spMode === 'highlights' ? '▶ 朗读名段' : '▶ 朗读全文';
  ui.spDelete.classList.toggle('hidden', !speech.meta.custom);
}

function updateSpeechProgressText() {
  if (!ui.spProgress || !spCurrent) return;
  const total = spCurrent.paragraphs.length;
  const pct = speechReadPercentOf(spCurrent.meta.id);
  const parts = [`已读 ${pct}%（读到 80% 以上记为已读）`];
  if (spMode === 'highlights') parts.push('当前只看名段；点“显示全文”可展开全文');
  ui.spProgress.textContent = parts.join(' · ');
}

function setupSpeechObserver() {
  if (spObserver) {
    spObserver.disconnect();
    spObserver = null;
  }
  if (!spCurrent || !('IntersectionObserver' in window)) return;
  const id = spCurrent.meta.id;
  const total = spCurrent.paragraphs.length;
  if (!total) return;
  const seen = new Set();
  let dirty = false;
  spObserver = new IntersectionObserver((entries) => {
    for (const en of entries) {
      if (!en.isIntersecting) continue;
      const idx = Number(en.target.dataset.idx);
      if (!Number.isInteger(idx) || idx < 0 || idx >= total) continue;
      seen.add(idx);
      dirty = true;
    }
    if (!dirty || !seen.size) return;
    dirty = false;
    const cur = prefs.speechProgress[id];
    const prevRead = cur ? Math.min(cur.read, cur.total || total) : 0;
    const maxIdx = Math.max(...seen);
    const read = Math.min(total, Math.max(prevRead, maxIdx + 1));
    if (!cur || read !== cur.read || cur.total !== total) {
      prefs.speechProgress[id] = { read, total };
      savePrefs();
      updateSpeechProgressText();
    }
  }, { threshold: 0.4 });
  for (const node of ui.spBody.querySelectorAll('.sp-para')) spObserver.observe(node);
}

function toggleAllZh() {
  if (!spCurrent) return;
  const hasZh = spCurrent.paragraphs.some((p) => p.zh);
  if (!hasZh) return;
  spShowZhAll = !spShowZhAll;
  if (spShowZhAll) spZhOpen = new Set();
  for (const paraEl of ui.spBody.querySelectorAll('.sp-para')) applyParaZh(paraEl, Number(paraEl.dataset.idx));
  syncSpeechToolbar();
}

function toggleParaZh(idx) {
  const visible = spShowZhAll || spZhOpen.has(idx);
  if (spShowZhAll) {
    spShowZhAll = false;
    spZhOpen = new Set([...ui.spBody.querySelectorAll('.sp-para')].map((n) => Number(n.dataset.idx)).filter((i) => i !== idx));
  } else if (visible) {
    spZhOpen.delete(idx);
  } else {
    spZhOpen.add(idx);
  }
  for (const paraEl of ui.spBody.querySelectorAll('.sp-para')) applyParaZh(paraEl, Number(paraEl.dataset.idx));
  syncSpeechToolbar();
}

function toggleSpeechMode() {
  if (!spCurrent) return;
  stopSpeechTTS();
  spMode = spMode === 'highlights' ? 'full' : 'highlights';
  renderSpeechBody();
}

function buildParaNode(speech, idx, p) {
  const sents = splitSentences(p.en || '');
  const sentenceNodes = sents.map((s) => {
    const sent = el('span', { class: 'sp-sent', 'data-sent': s });
    for (const t of tokenizeForLookup(s)) {
      if (t.word) sent.append(el('span', { class: 'sp-word', 'data-key': t.key, role: 'button', tabindex: '0', title: '点击查词' }, t.text));
      else sent.append(document.createTextNode(t.text));
    }
    return el('span', { class: 'sp-sent-wrap' },
      sent,
      ' ',
      el('span', { class: 'sent-actions' },
        el('button', { class: 'sent-btn', type: 'button', title: '朗读这句', onclick: () => playSpeechSentence(sent, s) }, '▶'),
        el('button', { class: 'sent-btn', type: 'button', title: '送去听写（加入听写队列，下次优先练习）', onclick: () => queueListSingle(s, 'practiceDict', '听写') }, '听'),
        el('button', { class: 'sent-btn', type: 'button', title: '送去跟读（加入跟读队列，下次优先练习）', onclick: () => queueListSingle(s, 'practiceShadow', '跟读') }, '跟'),
        el('button', { class: 'sent-btn sp-score-btn', type: 'button', title: '录音评分（朗读这句并评分）', onclick: (e) => onSpeechScoreClick(e.currentTarget, s, idx) }, '评'),
      ),
    );
  });
  const enNode = el('div', { class: 'sp-para-en' }, sentenceNodes.length ? sentenceNodes : [p.en || '']);
  enNode.addEventListener('click', (e) => {
    const w = e.target.closest ? e.target.closest('.sp-word') : null;
    if (!w) return;
    e.stopPropagation();
    openWordPop(w.dataset.key, w);
  });
  enNode.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const w = e.target.closest ? e.target.closest('.sp-word') : null;
    if (!w) return;
    e.preventDefault();
    openWordPop(w.dataset.key, w);
  });
  const zh = p.zh || '';
  const zhNode = zh
    ? el('div', { class: `sp-para-zh${spShowZhAll || spZhOpen.has(idx) ? '' : ' hidden'}` }, zh)
    : null;
  const faved = isFav(speech.meta.id, idx);
  const favBtn = el('button', {
    class: `small ghost sp-fav-btn${faved ? ' faved' : ''}`,
    type: 'button',
    'data-fav-id': speech.meta.id,
    'data-fav-idx': idx,
    onclick: () => toggleFav(speech.meta.id, idx),
  }, faved ? '★ 已收藏' : '☆ 收藏');
  const tools = el('div', { class: 'sp-para-tools' },
    el('span', { class: 'hint' }, `第 ${idx + 1} 段`),
    el('button', { class: 'small ghost', type: 'button', onclick: () => playSpeechParagraph(idx) }, '朗读本段'),
    zh ? el('button', { class: 'small ghost sp-zh-btn', type: 'button', onclick: () => toggleParaZh(idx) }, spShowZhAll || spZhOpen.has(idx) ? '收起中文' : '中文') : null,
    favBtn,
  );
  const scoreSlot = el('div', { class: 'sp-score-slot' });
  return el('div', { class: `sp-para${p.famous ? ' famous' : ''}`, 'data-idx': idx }, enNode, zhNode, tools, scoreSlot);
}

function renderSpeechBody() {
  if (!spCurrent) return;
  stopSpeechTTS();
  resetSpScore();
  const speech = spCurrent;
  const total = speech.paragraphs.length;
  const hl = (speech.highlights || []).filter((i) => Number.isInteger(i) && i >= 0 && i < total);
  const hasHl = hl.length > 0 && hl.length < total;
  if (spMode === 'highlights' && !hasHl) spMode = 'full';
  const indices = spMode === 'highlights' ? hl.slice().sort((a, b) => a - b) : speech.paragraphs.map((_, i) => i);
  ui.spBody.replaceChildren(...indices.map((i) => buildParaNode(speech, i, speech.paragraphs[i])));
  syncSpeechToolbar();
  updateSpeechProgressText();
  setupSpeechObserver();
}

const STRUCT_LABEL = { hook: '开场钩子', argument: '核心论点', evidence: '例证 / 细节', closing: '收尾升华' };

function renderSpeechReader() {
  if (!spCurrent) return;
  const speech = spCurrent;
  const meta = speech.meta;
  const idx = speechIndex || { license: {}, categories: [] };
  const licenseMap = idx.license || {};
  const lic = licenseMap[meta.license] || { short: meta.license || 'A', name: '' };
  const catName = (idx.categories || []).find((c) => c.id === meta.category)?.name || (meta.category === 'custom' ? '我的导入' : meta.category);
  const sub = [meta.speakerZh ? `${meta.speaker}（${meta.speakerZh}）` : meta.speaker, meta.year ? String(meta.year) : '', meta.occasionZh || meta.occasion].filter(Boolean).join(' · ');
  const metaNodes = [
    el('h2', { class: 'sp-title' }, meta.title),
    meta.titleZh ? el('div', { class: 'sp-title-zh' }, meta.titleZh) : null,
    el('div', { class: 'sp-meta-row' }, sub),
    el('div', { class: 'sp-meta-row' },
      el('span', { class: `sp-badge lic-${meta.license}` }, `版权 ${lic.short} · ${lic.name}`),
      el('span', { class: `sp-badge lv-${meta.level}` }, LEVEL_NAME[meta.level] || `L${meta.level}`),
      el('span', { class: 'sp-badge' }, catName),
      el('span', { class: 'sp-badge' }, `${meta.words} 词`),
      el('span', { class: 'sp-badge' }, `约 ${speechDurationMin(meta.words)} 分钟`),
      meta.excerptOnly ? el('span', { class: 'sp-badge warn' }, '节选') : null,
    ),
  ];
  if (meta.source && /^https?:\/\//i.test(meta.source)) {
    metaNodes.push(el('div', { class: 'sp-meta-row sp-src' },
      el('a', { href: meta.source, target: '_blank', rel: 'noopener noreferrer' }, '查看原文出处 ↗'),
      meta.sourceNote ? el('span', { class: 'hint' }, ` ${meta.sourceNote}`) : null,
    ));
  } else if (meta.sourceNote) {
    metaNodes.push(el('div', { class: 'sp-meta-row sp-src' }, el('span', { class: 'hint' }, meta.sourceNote)));
  }
  ui.spMeta.replaceChildren(...metaNodes.filter(Boolean));

  let notice = '';
  if (meta.license === 'C') {
    notice = '版权提示（C · 节选引用）：这篇演讲仍在版权保护期，本站仅收录不超过 300 词的名段节选并附原文出处，供个人学习使用；请勿公开转发、转载或用于商业用途。导出备份不包含这篇正文。';
  } else if (meta.license === 'B') {
    notice = `许可说明（B · 开放许可）：${meta.sourceNote || '开放许可作品，仅限个人非商业学习使用。'}`;
  } else if (meta.custom) {
    notice = '这是你自行导入的演讲稿，只保存在本机浏览器里；导出备份时会一起带上（备份不含 C 层版权节选）。';
  }
  if (notice) {
    ui.spNotice.textContent = notice;
    ui.spNotice.classList.remove('hidden');
  } else {
    ui.spNotice.textContent = '';
    ui.spNotice.classList.add('hidden');
  }

  if (speech.notes) {
    ui.spNotes.replaceChildren(el('span', { class: 'speech-notes-label' }, '导语 / 背景：'), speech.notes);
    ui.spNotes.classList.remove('hidden');
  } else {
    ui.spNotes.replaceChildren();
    ui.spNotes.classList.add('hidden');
  }

  if (speech.prompt) {
    ui.spPrompt.replaceChildren(el('h4', {}, '赛题提示'), el('p', {}, speech.prompt));
    ui.spPrompt.classList.remove('hidden');
  } else {
    ui.spPrompt.replaceChildren();
    ui.spPrompt.classList.add('hidden');
  }

  if (speech.structure && typeof speech.structure === 'object') {
    const rows = [];
    for (const key of ['hook', 'argument', 'evidence', 'closing']) {
      if (!speech.structure[key]) continue;
      rows.push(el('div', { class: 'sp-struct-item', 'data-key': key },
        el('b', {}, STRUCT_LABEL[key]),
        el('span', {}, speech.structure[key]),
      ));
    }
    for (const [key, val] of Object.entries(speech.structure)) {
      if (STRUCT_LABEL[key] || !val) continue;
      rows.push(el('div', { class: 'sp-struct-item' }, el('b', {}, key), el('span', {}, String(val))));
    }
    ui.spStructure.replaceChildren(el('h4', {}, '范文结构拆解'), ...rows);
    ui.spStructure.classList.remove('hidden');
  } else {
    ui.spStructure.replaceChildren();
    ui.spStructure.classList.add('hidden');
  }

  if (Array.isArray(speech.patterns) && speech.patterns.length) {
    ui.spPatterns.replaceChildren(
      el('h4', {}, `可借鉴句型（${speech.patterns.length}）`),
      ...speech.patterns.map((pt) => el('div', { class: 'sp-pattern' },
        el('div', { class: 'sp-pattern-en' }, pt.en),
        pt.zh ? el('div', { class: 'sp-pattern-zh' }, pt.zh) : null,
      )),
    );
    ui.spPatterns.classList.remove('hidden');
  } else {
    ui.spPatterns.replaceChildren();
    ui.spPatterns.classList.add('hidden');
  }

  renderSpeechBody();
}

async function renderSpeechFavs() {
  if (!ui.spFavList) return;
  const gen = ++spFavGen;
  const favs = prefs.speechFavs.slice();
  ui.spFavList.replaceChildren(el('div', { class: 'sp-empty' }, favs.length ? '正在加载收藏的名段…' : '还没有收藏的名段。打开任意演讲，点段落下方的“☆ 收藏”即可。'));
  if (!favs.length) return;
  let idx = null;
  try {
    idx = await loadSpeechIndex();
  } catch {
    idx = null;
  }
  const metas = new Map([...(idx ? idx.list : []), ...customSpeechMetas()].map((m) => [m.id, m]));
  const rows = [];
  for (const fav of favs) {
    const meta = metas.get(fav.id);
    if (!meta) continue;
    let speech = null;
    try {
      speech = await loadSpeechBody(fav.id);
    } catch {
      speech = null;
    }
    if (!speech) continue;
    const p = speech.paragraphs[fav.idx];
    if (!p) continue;
    const text = p.en || '';
    rows.push(el('div', { class: 'sp-fav-item' },
      el('div', { class: 'sp-fav-src' }, `${meta.title}${meta.titleZh ? `（${meta.titleZh}）` : ''} · ${meta.speaker}${meta.year ? ` · ${meta.year}` : ''} · 第 ${fav.idx + 1} 段`),
      el('div', { class: 'sp-fav-text' }, text),
      p.zh ? el('div', { class: 'sp-para-zh' }, p.zh) : null,
      el('div', { class: 'sp-fav-actions' },
        el('button', { class: 'small primary', type: 'button', onclick: () => { stopSpeechTTS(); speak(text); } }, '朗读'),
        el('button', { class: 'small ghost', type: 'button', onclick: () => queueSpeechSentence(text, 'practiceDict', '听写') }, '送去听写'),
        el('button', { class: 'small ghost', type: 'button', onclick: () => queueSpeechSentence(text, 'practiceShadow', '跟读') }, '送去跟读'),
        el('button', { class: 'small ghost', type: 'button', onclick: () => openSpeech(fav.id) }, '打开原文'),
        el('button', { class: 'small ghost', type: 'button', onclick: () => { toggleFav(fav.id, fav.idx); renderSpeechFavs(); } }, '取消收藏'),
      ),
    ));
  }
  if (gen !== spFavGen) return;
  ui.spFavList.replaceChildren();
  if (!rows.length) {
    ui.spFavList.append(el('div', { class: 'sp-empty' }, '收藏的演讲或段落已不存在。'));
    return;
  }
  for (const r of rows) ui.spFavList.append(r);
}

async function queueAllFavsToShadow() {
  const favs = prefs.speechFavs.slice();
  if (!favs.length) {
    toast('还没有收藏的名段');
    return;
  }
  let added = 0;
  let skipped = 0;
  for (const fav of favs) {
    let speech = null;
    try {
      speech = await loadSpeechBody(fav.id);
    } catch {
      speech = null;
    }
    const text = speech && speech.paragraphs[fav.idx] ? speech.paragraphs[fav.idx].en : '';
    if (!text) continue;
    if (queueSpeechSentence(text, 'practiceShadow', '跟读', true)) added += 1;
    else skipped += 1;
  }
  toast(`已把 ${added} 段排入跟读队列${skipped ? `（${skipped} 段已在队列里）` : ''}`);
}

async function submitSpeechImport(e) {
  e.preventDefault();
  const source = ui.spiSource.value.trim();
  if (source && !/^https?:\/\//i.test(source)) {
    toast('出处链接需要以 http:// 或 https:// 开头');
    return;
  }
  const res = makeCustomSpeech({
    title: ui.spiTitle.value,
    speaker: ui.spiSpeaker.value,
    text: ui.spiBody.value,
    zhText: ui.spiZh.value,
    level: ui.spiLevel.value ? Number(ui.spiLevel.value) : undefined,
  });
  if (!res.ok) {
    toast(res.error);
    return;
  }
  const speech = res.speech;
  speech.meta.titleZh = ui.spiTitleZh.value.trim();
  const year = Math.trunc(Number(ui.spiYear.value));
  if (Number.isFinite(year) && year >= 1500 && year <= 2100) speech.meta.year = year;
  const occ = ui.spiOccasion.value.trim();
  if (occ) {
    speech.meta.occasion = occ;
    speech.meta.occasionZh = occ;
  }
  speech.meta.source = source;
  if (speech.meta.titleZh && !speech.meta.speakerZh) {
    speech.meta.speakerZh = '';
  }
  customSpeeches = [...customSpeeches, speech];
  saveCustomSpeeches();
  ui.spImportForm.reset();
  toast(`已导入：${speech.meta.title}（${speech.meta.words} 词）`);
  showSpeechView('list');
}

function deleteCustomSpeech() {
  if (!spCurrent || !spCurrent.meta.custom) return;
  const id = spCurrent.meta.id;
  if (!confirm(`删除导入的演讲“${spCurrent.meta.title}”？`)) return;
  customSpeeches = customSpeeches.filter((s) => s.meta.id !== id);
  saveCustomSpeeches();
  prefs.speechFavs = prefs.speechFavs.filter((f) => f.id !== id);
  delete prefs.speechProgress[id];
  savePrefs();
  spCurrent = null;
  spCurrentId = '';
  stopSpeechTTS();
  toast('已删除这篇导入的演讲');
  showSpeechView('list');
}

/* ---------------- 听力播放器（逐句精听） ---------------- */

let lstView = 'list';
let lstCurrent = null;
let lstActiveId = '';
let lstScript = [];
let lstIdx = 0;
let lstPlaying = false;
let lstGen = 0;
let lstOpenGen = 0;
let lstListGen = 0;
let lstLoopOne = false;
let lstA = null;
let lstB = null;
let lstSleepTimer = null;
let lstSleepTick = null;
let lstSleepEndsAt = 0;

function stopListeningPlayback() {
  const was = lstPlaying;
  lstPlaying = false;
  lstGen += 1;
  if (was && synth) synth.cancel();
  if (ui.lstPlay) ui.lstPlay.textContent = '▶ 播放';
  highlightListeningRow();
  syncListeningControls();
  updateListeningProgress();
}

function pauseListening() {
  if (!lstPlaying) return;
  lstPlaying = false;
  lstGen += 1;
  if (synth) synth.cancel();
  saveListeningProgress();
  highlightListeningRow();
  syncListeningControls();
  updateListeningProgress();
}

function cancelListeningSleep() {
  if (lstSleepTimer) {
    clearTimeout(lstSleepTimer);
    lstSleepTimer = null;
  }
  if (lstSleepTick) {
    clearInterval(lstSleepTick);
    lstSleepTick = null;
  }
  lstSleepEndsAt = 0;
  if (ui.lstSleep) ui.lstSleep.value = '0';
  if (ui.lstSleepLeft) ui.lstSleepLeft.textContent = '';
}

function armListeningSleep(min) {
  if (lstSleepTimer) {
    clearTimeout(lstSleepTimer);
    lstSleepTimer = null;
  }
  if (lstSleepTick) {
    clearInterval(lstSleepTick);
    lstSleepTick = null;
  }
  if (!min) {
    lstSleepEndsAt = 0;
    if (ui.lstSleepLeft) ui.lstSleepLeft.textContent = '';
    return;
  }
  lstSleepEndsAt = Date.now() + min * 60_000;
  const tick = () => {
    const left = sleepRemainingMs(lstSleepEndsAt, Date.now());
    if (ui.lstSleepLeft) ui.lstSleepLeft.textContent = `剩 ${formatCountdown(left)}`;
    if (left <= 0) {
      cancelListeningSleep();
      stopListeningPlayback();
      toast('睡眠定时到，已停止播放');
    }
  };
  tick();
  lstSleepTick = setInterval(tick, 1000);
  lstSleepTimer = setTimeout(tick, min * 60_000 + 60);
}

function stopListening() {
  stopListeningPlayback();
  cancelListeningSleep();
  lstCurrent = null;
  lstActiveId = '';
  lstScript = [];
  lstIdx = 0;
  lstLoopOne = false;
  lstA = null;
  lstB = null;
  lstOpenGen += 1;
  lstGen += 1;
}

function saveListeningProgress() {
  const id = lstCurrent?.meta.id;
  if (!id || !lstScript.length) return;
  prefs.listeningProgress[id] = { idx: lstIdx, total: lstScript.length };
  savePrefs();
}

function updateListeningProgress() {
  if (!ui.lstProgress) return;
  const total = lstScript.length;
  if (!total) {
    ui.lstProgress.textContent = '';
    return;
  }
  const id = lstCurrent?.meta.id;
  const done = !!(id && prefs.listeningDone[id]);
  if (done && !lstPlaying && lstIdx >= total - 1) {
    ui.lstProgress.textContent = `已听完（共 ${total} 句）`;
    return;
  }
  const bits = [`第 ${lstIdx + 1}/${total} 句`];
  if (done) bits.push('已听完');
  if (lstLoopOne) bits.push('单句循环');
  if (lstA !== null && lstB !== null) bits.push(`AB 循环第 ${lstA + 1}–${lstB + 1} 句`);
  else if (lstA !== null) bits.push(`A 点第 ${lstA + 1} 句`);
  else if (lstB !== null) bits.push(`B 点第 ${lstB + 1} 句`);
  ui.lstProgress.textContent = bits.join(' · ');
}

function syncListeningControls() {
  if (ui.lstPlay) ui.lstPlay.textContent = lstPlaying ? '⏸ 暂停' : '▶ 播放';
  if (ui.lstLoop) {
    ui.lstLoop.setAttribute('aria-pressed', lstLoopOne ? 'true' : 'false');
    ui.lstLoop.classList.toggle('active', lstLoopOne);
    ui.lstLoop.textContent = lstLoopOne ? '单句循环：开' : '单句循环';
  }
  if (ui.lstA) ui.lstA.textContent = lstA === null ? '设 A 点' : `A = 第 ${lstA + 1} 句`;
  if (ui.lstB) ui.lstB.textContent = lstB === null ? '设 B 点' : `B = 第 ${lstB + 1} 句`;
  if (ui.lstRate) ui.lstRate.value = String(prefs.listeningRate);
  if (ui.lstSub) ui.lstSub.value = prefs.listeningSubMode;
  if (ui.lstBody) {
    ui.lstBody.classList.remove('sub-bilingual', 'sub-en', 'sub-blind');
    ui.lstBody.classList.add(`sub-${prefs.listeningSubMode}`);
  }
}

function highlightListeningRow() {
  if (!ui.lstBody) return;
  const doneId = lstCurrent?.meta.id;
  const done = !!(doneId && prefs.listeningDone[doneId]);
  for (const row of ui.lstBody.querySelectorAll('.lst-row')) {
    const i = Number(row.dataset.idx);
    row.classList.toggle('current', i === lstIdx);
    row.classList.toggle('speaking', lstPlaying && i === lstIdx);
    row.classList.toggle('done', i < lstIdx || (done && i === lstIdx && lstIdx === lstScript.length - 1));
  }
  const cur = ui.lstBody.querySelector(`.lst-row[data-idx="${lstIdx}"]`);
  if (cur && lstPlaying) {
    const r = cur.getBoundingClientRect();
    if (r.top < 80 || r.bottom > window.innerHeight - 100) cur.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
}

function renderListeningBody() {
  if (!ui.lstBody) return;
  const rows = lstScript.map((s, i) => {
    const text = el('div', { class: 'lst-text' });
    for (const t of tokenizeForLookup(s.en)) {
      if (t.word) text.append(el('span', { class: 'sp-word', 'data-key': t.key, role: 'button', tabindex: '0', title: '点击查词' }, t.text));
      else text.append(document.createTextNode(t.text));
    }
    const row = el('div', { class: `lst-row${s.paraFirst && i > 0 ? ' para-first' : ''}`, 'data-idx': i },
      el('span', { class: 'lst-num' }, String(i + 1)),
      el('div', { class: 'lst-main' },
        text,
        s.hasZh ? el('div', { class: 'lst-zh' }, s.zh) : null,
        el('div', { class: 'sent-actions lst-actions' },
          el('button', { class: 'sent-btn', type: 'button', 'data-act': 'play', title: '从这一句开始播放', 'aria-label': '从这一句开始播放' }, '▶'),
          el('button', { class: 'sent-btn', type: 'button', 'data-act': 'dict', title: '送去听写', 'aria-label': '送去听写' }, '听'),
          el('button', { class: 'sent-btn', type: 'button', 'data-act': 'shadow', title: '送去跟读', 'aria-label': '送去跟读' }, '跟'),
          s.hasZh ? el('button', { class: 'sent-btn lst-zh-btn', type: 'button', 'data-act': 'zh', title: '显示 / 隐藏中文' }, '中文') : null,
        ),
      ),
    );
    row.addEventListener('click', (e) => {
      const wordEl = e.target.closest ? e.target.closest('.sp-word') : null;
      if (wordEl) {
        e.stopPropagation();
        openWordPop(wordEl.dataset.key, wordEl);
        return;
      }
      const btn = e.target.closest ? e.target.closest('button') : null;
      if (btn) {
        e.stopPropagation();
        const act = btn.dataset.act;
        if (act === 'zh') {
          row.classList.toggle('zh-open');
          return;
        }
        if (act === 'dict') {
          queueListSingle(s.en, 'practiceDict', '听写');
          return;
        }
        if (act === 'shadow') {
          queueListSingle(s.en, 'practiceShadow', '跟读');
          return;
        }
        playListeningFrom(i);
        return;
      }
      playListeningFrom(i);
    });
    return row;
  });
  ui.lstBody.replaceChildren(...rows);
  highlightListeningRow();
}

function renderListeningPlayer() {
  if (!lstCurrent || !ui.lstMeta) return;
  const speech = lstCurrent;
  const meta = speech.meta;
  const licenseMap = (speechIndex && speechIndex.license) || {};
  const cats = (speechIndex && speechIndex.categories) || [];
  const sub = [meta.speakerZh ? `${meta.speaker}（${meta.speakerZh}）` : meta.speaker, meta.year ? String(meta.year) : '', meta.occasionZh || meta.occasion].filter(Boolean).join(' · ');
  const lic = licenseMap[meta.license] || { short: meta.license || 'A', name: '' };
  const catName = cats.find((c) => c.id === meta.category)?.name || (meta.category === 'custom' ? '我的导入' : meta.category);
  const badges = [
    el('span', { class: `sp-badge lic-${meta.license}` }, `版权 ${lic.short} · ${lic.name}`),
    el('span', { class: `sp-badge lv-${meta.level}` }, LEVEL_NAME[meta.level] || `L${meta.level}`),
    el('span', { class: 'sp-badge' }, catName),
    el('span', { class: 'sp-badge' }, `${meta.words} 词`),
    el('span', { class: 'sp-badge' }, `约 ${speechDurationMin(meta.words)} 分钟`),
  ];
  if (meta.excerptOnly) badges.push(el('span', { class: 'sp-badge warn' }, '节选'));
  if (meta.custom) badges.push(el('span', { class: 'sp-badge' }, '我的导入'));
  const home = prefs.listeningProgress[meta.id];
  const done = !!prefs.listeningDone[meta.id];
  const foot = [listeningProgressText({ ...(home || {}), done }), done ? '' : (home && home.idx > 0 ? '已自动续播' : '')].filter(Boolean).join(' · ');
  ui.lstMeta.replaceChildren(
    ...[
      el('h2', { class: 'sp-title' }, meta.title),
      meta.titleZh ? el('div', { class: 'sp-title-zh' }, meta.titleZh) : null,
      el('div', { class: 'sp-meta-row' }, sub),
      el('div', { class: 'sp-meta-row' }, ...badges),
      foot ? el('div', { class: 'sp-meta-row' }, el('span', { class: 'sp-progress-text' }, foot)) : null,
    ].filter(Boolean),
  );
  let notice = '';
  if (meta.license === 'C') notice = '版权提示（C · 节选引用）：仅收录不超过 300 词的节选并附出处，供个人学习使用；请勿公开转发、转载或用于商业用途。';
  else if (meta.license === 'B') notice = `许可说明（B · 开放许可）：${meta.sourceNote || '开放许可作品，仅限个人非商业学习使用。'}`;
  else if (meta.custom) notice = '这是你自行导入的演讲稿，只保存在本机浏览器；导出备份时会一起带上（不含 C 层版权节选）。';
  notice = (notice ? `${notice} ` : '') + '音频由浏览器语音合成朗读，不是真人录音。';
  ui.lstNotice.textContent = notice;
  ui.lstNotice.classList.remove('hidden');
  ui.lstBody.classList.remove('sub-bilingual', 'sub-en', 'sub-blind');
  ui.lstBody.classList.add(`sub-${prefs.listeningSubMode}`);
  renderListeningBody();
  syncListeningControls();
  updateListeningProgress();
}

function renderListeningListCard(meta, licenseMap, cats) {
  const prog = prefs.listeningProgress[meta.id];
  const done = !!prefs.listeningDone[meta.id];
  const progText = listeningProgressText({ ...(prog || {}), done });
  const sub = [meta.speakerZh ? `${meta.speaker}（${meta.speakerZh}）` : meta.speaker, meta.year ? String(meta.year) : '', meta.occasionZh || meta.occasion].filter(Boolean).join(' · ');
  const lic = licenseMap[meta.license] || { short: meta.license || 'A', name: '' };
  const catName = cats.find((c) => c.id === meta.category)?.name || (meta.category === 'custom' ? '我的导入' : meta.category);
  const badges = [
    el('span', { class: `sp-badge lic-${meta.license}` }, `版权 ${lic.short} · ${lic.name}`),
    el('span', { class: `sp-badge lv-${meta.level}` }, LEVEL_NAME[meta.level] || `L${meta.level}`),
    el('span', { class: 'sp-badge' }, catName),
    el('span', { class: 'sp-badge' }, `${meta.words} 词`),
    el('span', { class: 'sp-badge' }, `约 ${speechDurationMin(meta.words)} 分钟`),
  ];
  if (meta.excerptOnly) badges.push(el('span', { class: 'sp-badge warn' }, '节选'));
  if (meta.custom) badges.push(el('span', { class: 'sp-badge' }, '我的导入'));
  const card = el('div', {
    class: `sp-card${done ? ' read' : ''}`,
    'data-id': meta.id,
    tabindex: '0',
    role: 'button',
    'aria-label': `进入听力 ${meta.title}`,
  },
    el('div', { class: 'sp-card-title' }, meta.title, meta.titleZh ? el('span', { class: 'sp-card-title-zh' }, ` ${meta.titleZh}`) : null),
    el('div', { class: 'sp-card-sub' }, sub),
    el('div', { class: 'sp-card-badges' }, ...badges),
    progText ? el('div', { class: 'sp-card-foot' }, el('span', { class: 'sp-progress-text' }, done ? `✓ ${progText}` : progText)) : null,
  );
  card.addEventListener('click', () => openListening(meta.id));
  card.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      openListening(meta.id);
    }
  });
  return card;
}

async function renderListeningList() {
  if (!ui.lstListView) return;
  const gen = ++lstListGen;
  if (!speechIndex) ui.lstSummary.textContent = '正在加载听力列表…';
  let idx;
  try {
    idx = await loadSpeechIndex();
  } catch {
    if (gen !== lstListGen) return;
    ui.lstSummary.textContent = '加载演讲索引失败，请刷新页面后重试';
    return;
  }
  if (gen !== lstListGen) return;
  const custom = customSpeechMetas();
  const eligible = idx.list.filter(isListeningMaterial);
  const metas = filterSpeechList(eligible, {
    category: 'all',
    level: ui.lstLevel ? ui.lstLevel.value : 'all',
    q: ui.lstSearch ? ui.lstSearch.value : '',
    sort: ui.lstSort ? ui.lstSort.value : 'rec',
    custom,
  });
  const doneCount = [...idx.list, ...custom].filter((m) => prefs.listeningDone[m.id]).length;
  ui.lstSummary.textContent = `显示 ${metas.length} 篇（精听短篇 ${eligible.length} 篇 · ${LISTENING_MAX_WORDS} 词以内 + 我的导入 ${custom.length} 篇）· 已听完 ${doneCount} 篇`;
  ui.lstList.replaceChildren();
  if (!metas.length) {
    ui.lstList.append(el('div', { class: 'sp-empty' }, ui.lstSearch && ui.lstSearch.value.trim() ? '没有匹配的短篇演讲，换个关键词或筛选条件试试' : '这个筛选条件下没有短篇演讲'));
    return;
  }
  const licenseMap = idx.license || {};
  const categories = idx.categories || [];
  for (const group of groupListeningMaterials(metas, categories)) {
    ui.lstList.append(el('h3', { class: 'lst-group-title' }, group.name, el('span', { class: 'lst-group-count' }, `${group.items.length} 篇`)));
    for (const meta of group.items) ui.lstList.append(renderListeningListCard(meta, licenseMap, categories));
  }
}

function showListeningView(view) {
  lstView = view;
  if (view !== 'player') {
    stopListeningPlayback();
    cancelListeningSleep();
    closeWordPop();
  }
  if (!ui.lstListView) return;
  ui.lstListView.classList.toggle('hidden', view !== 'list');
  ui.lstPlayerView.classList.toggle('hidden', view !== 'player');
  if (view === 'list') renderListeningList();
}

async function openListeningTab() {
  if (lstView === 'player' && lstCurrent) {
    renderListeningPlayer();
    return;
  }
  showListeningView('list');
}

function backToListeningList() {
  stopListeningPlayback();
  cancelListeningSleep();
  closeWordPop();
  lstView = 'list';
  if (ui.lstListView) {
    ui.lstListView.classList.remove('hidden');
    ui.lstPlayerView.classList.add('hidden');
  }
  renderListeningList();
}

async function openListening(id) {
  stopListeningPlayback();
  cancelListeningSleep();
  stopSpeechTTS();
  stopAutoplay();
  closeWordPop();
  const gen = ++lstOpenGen;
  lstCurrent = null;
  lstActiveId = '';
  lstScript = [];
  lstIdx = 0;
  lstLoopOne = false;
  lstA = null;
  lstB = null;
  ui.lstMeta.replaceChildren(el('div', { class: 'sp-empty' }, '正在加载正文…'));
  ui.lstNotice.classList.add('hidden');
  ui.lstNotice.textContent = '';
  ui.lstBody.replaceChildren();
  showListeningView('player');
  let speech;
  try {
    speech = await loadSpeechBody(id);
  } catch (err) {
    if (gen !== lstOpenGen) return;
    ui.lstMeta.replaceChildren(el('div', { class: 'sp-empty' }, `加载失败：${err && err.message ? err.message : err}`));
    return;
  }
  if (gen !== lstOpenGen) return;
  if (!speech) {
    ui.lstMeta.replaceChildren(el('div', { class: 'sp-empty' }, '没有找到这篇演讲'));
    return;
  }
  const script = buildListeningScript(speech);
  if (!script.length) {
    ui.lstMeta.replaceChildren(el('div', { class: 'sp-empty' }, '这篇没有可听的英文句子'));
    return;
  }
  lstCurrent = speech;
  lstActiveId = speech.meta.id;
  lstScript = script;
  const saved = prefs.listeningProgress[speech.meta.id];
  lstIdx = clampListeningIndex(saved ? saved.idx : 0, script.length);
  renderListeningPlayer();
}

function playListeningFrom(idx, opts = {}) {
  if (!synth) {
    toast('当前浏览器不支持语音合成，建议用 Chrome / Edge / Safari');
    return;
  }
  if (!lstScript.length) return;
  lstIdx = clampListeningIndex(idx, lstScript.length);
  lstPlaying = true;
  lstGen += 1;
  const gen = lstGen;
  if (opts.cancel !== false) synth.cancel();
  saveListeningProgress();
  highlightListeningRow();
  updateListeningProgress();
  syncListeningControls();
  const playCurrent = () => {
    if (gen !== lstGen || !lstPlaying) return;
    const s = lstScript[lstIdx];
    if (!s) {
      finishListening();
      return;
    }
    highlightListeningRow();
    updateListeningProgress();
    const u = makeUtterance(s.en, { rate: prefs.listeningRate });
    const advance = () => {
      if (gen !== lstGen || !lstPlaying) return;
      const nextIdx = nextListeningIndex({
        current: lstIdx,
        total: lstScript.length,
        loopOne: lstLoopOne,
        abStart: lstA,
        abEnd: lstB,
      });
      if (nextIdx === null) {
        finishListening();
        return;
      }
      lstIdx = nextIdx;
      saveListeningProgress();
      updateListeningProgress();
      highlightListeningRow();
      playCurrent();
    };
    u.onend = advance;
    u.onerror = advance;
    synth.speak(u);
  };
  playCurrent();
}

function toggleListeningPlay() {
  if (!lstScript.length) return;
  if (lstPlaying) pauseListening();
  else playListeningFrom(lstIdx);
}

function finishListening() {
  const id = lstCurrent?.meta.id;
  lstPlaying = false;
  lstGen += 1;
  if (synth) synth.cancel();
  highlightListeningRow();
  syncListeningControls();
  updateListeningProgress();
  if (!id) return;
  const first = !prefs.listeningDone[id];
  prefs.listeningDone[id] = Date.now();
  prefs.listeningProgress[id] = { idx: lstScript.length - 1, total: lstScript.length };
  savePrefs();
  if (first) {
    const rec = todayRecord();
    rec.listenDone = (rec.listenDone || 0) + 1;
    saveDaily();
  }
  toast(first ? `已听完《${lstCurrent.meta.title}》，计入今日打卡` : `已听完《${lstCurrent.meta.title}》`);
  updateDailyUI();
  if (ui.lstProgress) ui.lstProgress.textContent = `已听完（共 ${lstScript.length} 句）`;
}

function listeningStep(delta) {
  if (!lstScript.length) return;
  const target = clampListeningIndex(lstIdx + delta, lstScript.length);
  if (lstPlaying) {
    playListeningFrom(target);
  } else {
    lstIdx = target;
    saveListeningProgress();
    highlightListeningRow();
    updateListeningProgress();
  }
}

function toggleListeningLoop() {
  lstLoopOne = !lstLoopOne;
  syncListeningControls();
  updateListeningProgress();
}

function setListeningPoint(which) {
  if (!lstScript.length) return;
  if (which === 'a') {
    lstA = lstIdx;
    if (lstB !== null && lstB < lstA) lstB = null;
  } else {
    if (lstA === null) {
      toast('先设 A 点，再设 B 点');
      return;
    }
    if (lstIdx < lstA) {
      toast('B 点要在 A 点之后');
      return;
    }
    lstB = lstIdx;
  }
  syncListeningControls();
  updateListeningProgress();
  if (which === 'b' && lstA !== null && lstB !== null && lstIdx > lstB && lstPlaying) playListeningFrom(lstA);
}

function clearListeningAB() {
  lstA = null;
  lstB = null;
  syncListeningControls();
  updateListeningProgress();
}

function setListeningRate(v) {
  const n = Number(v);
  prefs.listeningRate = LISTENING_RATES.includes(n) ? n : 1;
  savePrefs();
  if (ui.lstRate) ui.lstRate.value = String(prefs.listeningRate);
  if (lstPlaying) playListeningFrom(lstIdx);
}

function setListeningSub(v) {
  prefs.listeningSubMode = LISTENING_SUBMODES.includes(v) ? v : 'bilingual';
  savePrefs();
  syncListeningControls();
}

function sendListeningAll(kind) {
  if (!lstScript.length) return;
  const queueKey = kind === 'dict' ? 'practiceDict' : 'practiceShadow';
  const label = kind === 'dict' ? '听写' : '跟读';
  let added = 0;
  for (const s of lstScript) {
    if (queueSpeechSentence(s.en, queueKey, label, true)) added += 1;
  }
  toast(added > 0 ? `已把 ${added} 句送去${label}队列（下次优先练习）` : `这篇的句子都已经在${label}队列里了`);
}

/* ---------------- 点词查义弹层 ---------------- */

function openWordPop(key, targetEl) {
  if (!ui.wordPop) return;
  closeWordPop();
  renderWordPop(key);
  const r = (targetEl || ui.wordPop).getBoundingClientRect();
  ui.wordPop.classList.remove('hidden');
  const popW = ui.wordPop.offsetWidth || 280;
  const popH = ui.wordPop.offsetHeight || 140;
  let left = r.left + window.scrollX;
  let top = r.bottom + window.scrollY + 8;
  left = Math.max(8, Math.min(left, window.scrollX + window.innerWidth - popW - 8));
  if (r.bottom + popH + 16 > window.innerHeight) top = r.top + window.scrollY - popH - 8;
  ui.wordPop.style.left = `${left}px`;
  ui.wordPop.style.top = `${Math.max(8, top)}px`;
}

function closeWordPop() {
  if (!ui.wordPop) return;
  ui.wordPop.classList.add('hidden');
  ui.wordPop.replaceChildren();
}

function renderWordPop(query) {
  const info = lookupWordInfo(query);
  const card = findCard(info.word);
  const inMine = !!(card && card.banks.includes('mine'));
  const bankNames = info.banks.map((b) => BANK_DEFS[b]?.name || b);
  const box = el('div', { class: 'wp-card' });
  box.append(
    el('div', { class: 'wp-head' },
      el('span', { class: 'wp-word' }, info.found ? info.word : (info.key || query)),
      info.phonetic ? el('span', { class: 'wp-phonetic' }, info.phonetic) : null,
      el('button', { class: 'wp-close', type: 'button', title: '关闭 (Esc)', onclick: closeWordPop }, '×'),
    ),
  );
  if (info.found) {
    box.append(
      el('div', { class: 'wp-meaning' }, info.meaning),
      el('div', { class: 'wp-tags' },
        ...bankNames.map((n) => el('span', { class: 'wp-tag' }, n)),
        inMine ? el('span', { class: 'wp-tag mine' }, `我的词库 · ${srsStatusText(card)}`) : null,
      ),
    );
    const actions = el('div', { class: 'wp-actions' },
      el('button', { class: 'small ghost', type: 'button', onclick: () => speak(info.word) }, '朗读'),
    );
    if (inMine) {
      actions.append(el('button', { class: 'small primary', type: 'button', onclick: () => goLearnWord(info.word) }, '去我的词库学习'));
    } else {
      actions.append(el('button', { class: 'small primary', type: 'button', onclick: () => {
        addLookupWordToMine(info, { deferred: true, fromSpeech: true });
        toast(`已把“${info.word}”加入生词本（我的词库），明天进入新词队列`);
        closeWordPop();
      } }, '加入生词本（明日新词）'));
    }
    box.append(actions);
  } else {
    box.append(el('div', { class: 'wp-meaning hint' }, '本地词库（四级 / 六级 / 日常口语）里没有查到这个词，可以手动加入生词本：'));
    const input = el('input', { type: 'text', placeholder: '中文释义（必填）', autocomplete: 'off' });
    const add = () => {
      const meaning = input.value.trim();
      if (!meaning) {
        toast('先填一下中文释义');
        input.focus();
        return;
      }
      addLookupWordToMine(
        { word: info.key || String(query || '').trim(), phonetic: '', meaning, banks: [], found: false },
        { deferred: true, fromSpeech: true },
      );
      toast(`已把“${info.key || query}”加入生词本，明天进入新词队列`);
      closeWordPop();
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        add();
      }
    });
    box.append(el('div', { class: 'wp-add' }, input, el('button', { class: 'small primary', type: 'button', onclick: add }, '加入')));
  }
  ui.wordPop.replaceChildren(box);
  const firstInput = ui.wordPop.querySelector('input');
  if (firstInput) setTimeout(() => firstInput.focus(), 0);
}

/* ---------------- 查词（点词查义 / 全局查词 R23） ---------------- */

let lookupIndex = null;
function getLookupIndex() {
  if (lookupIndex) return lookupIndex;
  lookupIndex = new Map();
  const add = (word, phonetic, meaning, bank) => {
    const key = lookupKey(word);
    if (!key) return;
    let info = lookupIndex.get(key);
    if (!info) {
      info = { word, phonetic: phonetic || '', meaning: meaning || '', banks: [] };
      lookupIndex.set(key, info);
    }
    if (!info.banks.includes(bank)) info.banks.push(bank);
    if (!info.meaning && meaning) info.meaning = meaning;
    if (!info.phonetic && phonetic) info.phonetic = phonetic;
  };
  for (const [w, p, m] of CET4_WORDS) add(w, p, m, 'cet4');
  for (const [w, p, m] of CET6_WORDS) add(w, p, m, 'cet6');
  for (const [w, p, m] of DAILY_WORDS) add(w, p, m, 'daily');
  return lookupIndex;
}

function lookupWordInfo(query) {
  const idx = getLookupIndex();
  for (const cand of lookupCandidates(query)) {
    const hit = idx.get(cand);
    if (hit) return { ...hit, found: true, query: String(query || ''), key: cand };
  }
  const key = lookupKey(query) || String(query || '').trim().toLowerCase();
  return { word: key || String(query || '').trim(), phonetic: '', meaning: '', banks: [], found: false, query: String(query || ''), key };
}

function srsStatusText(card) {
  if (!card) return '不在词库';
  if (card.suspended) return '已挂起';
  if (Number(card.availableAt) > Date.now()) return '待明日新词';
  if (!card.introduced) return '未学习';
  if (card.box >= 4) return '已掌握';
  if (card.due <= Date.now()) return '待复习';
  return `学习中（${formatDur(card.due - Date.now())}后复习）`;
}

function addLookupWordToMine(info, { deferred = false, fromSpeech = false, meaningFallback = '' } = {}) {
  const word = String(info.word || '').trim();
  if (!word) return null;
  const meaning = (info.meaning || '').trim() || meaningFallback || '（待补充释义）';
  const now = Date.now();
  let card = findCard(word);
  if (card && card.banks.includes('mine')) {
    if (deferred && !(Number(card.availableAt) > now)) {
      card.availableAt = nextAvailableAt(now);
      saveCards();
    }
    return card;
  }
  if (card) {
    card.banks = [...card.banks, 'mine'];
    if (!card.meaning && meaning) card.meaning = meaning;
    if (!card.phonetic && info.phonetic) card.phonetic = info.phonetic;
  } else {
    card = { ...newCard({ word, phonetic: info.phonetic || '', meaning }), unlocked: {} };
    cards.push(card);
  }
  if (fromSpeech) card.fromSpeech = true;
  if (deferred) card.availableAt = nextAvailableAt(now);
  else makeCardAvailableNow(card, now);
  saveCards();
  if (!deferred) {
    bankSessions.delete('mine');
    if (prefs.bank === 'mine') {
      if (activeTab === 'vocab') focusMineCard(card);
      else session = { bank: '', ids: [], idx: 0 };
    }
  }
  paintBankBar();
  renderManageListSafe();
  updateDailyUI();
  return card;
}

function goLearnWord(word) {
  const card = findCard(word);
  if (!card || !card.banks.includes('mine')) {
    toast('这个词还不在我的词库里');
    return;
  }
  stopAutoplay();
  if (synth) synth.cancel();
  prefs.bank = 'mine';
  savePrefs();
  paintBankBar();
  session = { bank: '', ids: [], idx: 0 };
  bankSessions.clear();
  buildSession('mine');
  const at = session.ids.indexOf(card.id);
  if (at < 0) {
    session.ids.unshift(card.id);
    session.idx = 0;
  } else {
    session.idx = at;
  }
  closeGlobalResults();
  closeWordPop();
  if (activeTab !== 'vocab') switchTab('vocab');
  syncCurrentFromSession();
  updateDailyUI();
}

let gsTimer = null;
function closeGlobalResults() {
  if (!ui.globalResults) return;
  ui.globalResults.classList.add('hidden');
  ui.globalResults.replaceChildren();
}

function globalResultRow(info) {
  const card = findCard(info.word);
  const inMine = !!(card && card.banks.includes('mine'));
  const bankNames = info.banks.filter((b) => b !== 'mine').map((b) => BANK_DEFS[b]?.name || b);
  const actions = el('div', { class: 'gs-actions' });
  if (inMine) {
    actions.append(el('button', { class: 'small primary', type: 'button', onclick: () => goLearnWord(info.word) }, '去我的词库学习'));
  } else {
    actions.append(el('button', { class: 'small primary', type: 'button', onclick: () => {
      addLookupWordToMine(info, { deferred: false });
      toast(`已加入我的词库：${info.word}`);
      runGlobalSearch();
    } }, '加入我的词库'));
  }
  actions.append(el('button', { class: 'small ghost', type: 'button', onclick: () => speak(info.word) }, '朗读'));
  return el('div', { class: 'gs-row' },
    el('div', { class: 'gs-main' },
      el('span', { class: 'gs-word' }, info.word),
      info.phonetic ? el('span', { class: 'gs-phonetic' }, info.phonetic) : null,
      ...bankNames.map((n) => el('span', { class: 'gs-tag' }, n)),
      inMine ? el('span', { class: 'gs-tag mine' }, '我的词库') : null,
    ),
    el('div', { class: 'gs-meaning' }, info.meaning || '（暂无释义）'),
    el('div', { class: 'gs-foot' },
      el('span', { class: 'hint' }, srsStatusText(card)),
      actions,
    ),
  );
}

function runGlobalSearch() {
  const q = ui.gsInput.value.trim();
  if (!q) {
    closeGlobalResults();
    return;
  }
  const idx = getLookupIndex();
  const lq = q.toLowerCase();
  const rows = [];
  const seen = new Set();
  const push = (info) => {
    const key = lookupKey(info.word);
    if (!key || seen.has(key)) return;
    seen.add(key);
    rows.push({ ...info, word: info.word, key });
  };
  const exact = idx.get(lq);
  if (exact) push(exact);
  const prefix = [];
  const contains = [];
  for (const [key, info] of idx) {
    if (key === lq) continue;
    if (key.startsWith(lq)) prefix.push(info);
    else if (info.word.toLowerCase().includes(lq) || info.meaning.toLowerCase().includes(lq)) contains.push(info);
  }
  prefix.sort((a, b) => a.word.length - b.word.length || a.word.localeCompare(b.word));
  contains.sort((a, b) => a.word.localeCompare(b.word));
  for (const info of prefix.slice(0, 12)) push(info);
  for (const info of contains.slice(0, 12)) push(info);
  if (rows.length < 12) {
    for (const c of cards) {
      if (!c.banks.includes('mine')) continue;
      const key = lookupKey(c.word);
      if (!key || seen.has(key)) continue;
      if (key.includes(lq) || (c.meaning || '').toLowerCase().includes(lq)) {
        push({ word: c.word, phonetic: c.phonetic || '', meaning: c.meaning || '', banks: ['mine'] });
        if (rows.length >= 12) break;
      }
    }
  }
  const top = rows.slice(0, 12);
  ui.globalResults.replaceChildren();
  if (!top.length) {
    ui.globalResults.append(el('div', { class: 'gs-empty' }, `没查到“${q}”。可以在背单词页的“添加单词”里手动加入。`));
  } else {
    for (const r of top) ui.globalResults.append(globalResultRow(r));
  }
  ui.globalResults.classList.remove('hidden');
}

function scheduleGlobalSearch() {
  clearTimeout(gsTimer);
  gsTimer = setTimeout(runGlobalSearch, 120);
}

/* ---------------- 帮助浮层（R24） ---------------- */

const HELP_BY_TAB = {
  vocab: [
    ['空格', '播放当前单词（发音 + 中文释义，多义词之间会停顿）'],
    ['1 / 2 / 3', '忘了 / 模糊 / 记得（混合题型用 A–D 或输入后 Enter 作答）'],
    ['← / →', '上一个 / 下一个'],
    ['P', '开启 / 停止连播（勾选“读例句”会把三条例句都读一遍）'],
    ['Backspace', '撤销上一次评分或跳过（5 秒内）'],
    ['/', '聚焦全局查词'],
    ['?', '打开 / 关闭本帮助'],
  ],
  dictation: [
    ['空格', '重播当前句子（作答前）'],
    ['Enter', '提交答案；看答案后按 Enter 进入下一句'],
    ['/', '聚焦全局查词'],
  ],
  shadow: [
    ['空格', '播放原句'],
    ['R', '开始 / 停止录音'],
    ['Enter', '跟上了，下一句'],
  ],
  speech: [
    ['Esc', '从阅读页 / 我的名段 / 导入页返回列表'],
    ['点击单词', '查词释义；加入生词本后明天进入新词队列'],
    ['▶ / 听 / 跟', '逐句朗读 / 送去听写队列 / 送去跟读队列（下一句优先练）'],
  ],
  listening: [
    ['空格', '播放 / 暂停逐句听力'],
    ['← / →', '上一句 / 下一句'],
    ['Esc', '从播放页返回听力列表'],
    ['点击句子', '从这一句开始播放；点句中的单词查词'],
    ['▶ / 听 / 跟', '从该句开始播放 / 送去听写 / 送去跟读'],
  ],
  stats: [
    ['?', '打开 / 关闭本帮助'],
  ],
};

function openHelp() {
  if (!ui.helpOverlay || !ui.helpBody) return;
  const groups = [['vocab', '背单词'], ['dictation', '听写'], ['shadow', '跟读'], ['speech', '演讲'], ['listening', '听力'], ['stats', '统计']];
  const nodes = [];
  for (const [key, name] of groups) {
    nodes.push(el('h4', { class: 'help-tab' }, name));
    nodes.push(el('div', { class: 'help-list' },
      ...HELP_BY_TAB[key].map(([k, d]) => el('div', { class: 'help-row' }, el('kbd', {}, k), el('span', {}, d)))));
  }
  ui.helpBody.replaceChildren(...nodes);
  ui.helpOverlay.classList.remove('hidden');
}
function closeHelp() {
  if (ui.helpOverlay) ui.helpOverlay.classList.add('hidden');
}
function helpOpen() {
  return !!(ui.helpOverlay && !ui.helpOverlay.classList.contains('hidden'));
}

/* ---------------- 标签切换 / 全局事件 ---------------- */

let activeTab = '';

function switchTab(name) {
  if (name === activeTab) return;
  const prev = activeTab;
  activeTab = name;
  clearTimeout(gsTimer);
  if (ui.gsInput) ui.gsInput.value = '';
  closeGlobalResults();
  ui.tabs.forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
  for (const [key, id] of Object.entries(PANELS)) {
    $(id).classList.toggle('hidden', key !== name);
  }
  stopAutoplay();
  stopDictAuto();
  stopGame();
  if (prev === 'listening' && name !== 'listening') {
    stopListeningPlayback();
    cancelListeningSleep();
    closeWordPop();
  }
  if (synth) synth.cancel();
  if (prev === 'speech' && name !== 'speech') {
    stopSpeechTTS();
    resetSpScore();
    closeWordPop();
    if (spObserver) {
      spObserver.disconnect();
      spObserver = null;
    }
  }
  abortVocabScore();
  abortExScore();
  abortDictScore();
  abortShadowScore();
  abortSpeechScore();
  if (name !== 'shadow') closeClinic();
  if (name === 'vocab') {
    advanceVocab();
  } else if (name === 'dictation') {
    loadDictCurrent();
  } else if (name === 'shadow') {
    loadShadowCurrent();
  } else if (name === 'speech') {
    openSpeechTab();
  } else if (name === 'listening') {
    openListeningTab();
  } else if (name === 'stats') {
    renderStats();
  }
  // 切页后回到顶部：手机上导航固定在底部，不回到顶部会停在上一个页面的滚动位置
  if (window.scrollY > 0) window.scrollTo(0, 0);
}

function dateStamp() {
  return new Date().toISOString().slice(0, 10);
}

function exportBackup() {
  const data = {
    app: 'english-self-study',
    version: 3,
    exportedAt: new Date().toISOString(),
    cards,
    prefs,
    stats,
    daily,
    sentences: sentCards,
    speech: buildBackupSpeechPayload({ customSpeeches, favorites: prefs.speechFavs }),
  };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = el('a', { href: url, download: `english-backup-${dateStamp()}.json` });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  prefs.lastBackupAt = Date.now();
  savePrefs();
  hideBackupWarn();
  toast('已导出备份文件（不含 C 层版权节选正文）');
}

function bindEvents() {
  ui.tabs.forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.tab)));

  ui.rateSelect.addEventListener('change', () => {
    prefs.rate = Number(ui.rateSelect.value);
    savePrefs();
  });
  ui.btnTheme.addEventListener('click', () => {
    prefs.theme = prefs.theme === 'dark' ? 'light' : 'dark';
    savePrefs();
    applyTheme();
  });
  ui.helpClose.addEventListener('click', closeHelp);
  ui.helpOverlay.addEventListener('click', (e) => {
    if (e.target === ui.helpOverlay) closeHelp();
  });

  if (ui.stHeat) {
    ui.stHeat.addEventListener('click', (e) => {
      const cell = e.target.closest('.heat-cell');
      if (!cell || !ui.stHeatDetail) return;
      ui.stHeat.querySelectorAll('.heat-cell.selected').forEach((n) => n.classList.remove('selected'));
      cell.classList.add('selected');
      ui.stHeatDetail.textContent = cell.dataset.tip || cell.title || '';
    });
  }

  const applyPlan = () => {
    stopAutoplay();
    const oldNew = prefs.dailyNewLimit;
    const oldReview = prefs.dailyReviewLimit;
    prefs.dailyNewLimit = toLimit(ui.planNew.value, prefs.dailyNewLimit);
    prefs.dailyReviewLimit = toLimit(ui.planReview.value, prefs.dailyReviewLimit);
    prefs.dictGoal = toLimit(ui.planDict.value, prefs.dictGoal);
    prefs.shadowGoal = toLimit(ui.planShadow.value, prefs.shadowGoal);
    prefs.speechGoalMin = Math.min(240, toLimit(ui.planSpeech.value, prefs.speechGoalMin));
    savePrefs();
    syncPlanInputs();
    if (prefs.dailyNewLimit !== oldNew || prefs.dailyReviewLimit !== oldReview) {
      session.bank = '';
      bankSessions.clear();
    }
    if (activeTab === 'vocab') advanceVocab();
    updateDailyUI();
    toast('每日计划已更新');
  };
  for (const inp of [ui.planNew, ui.planReview, ui.planDict, ui.planShadow, ui.planSpeech]) {
    if (inp) inp.addEventListener('change', applyPlan);
  }
  ui.btnVacation.addEventListener('click', () => {
    if (isVacation()) {
      endVacation();
      return;
    }
    const days = Number(ui.vacationDays.value) || 3;
    if (!confirm(`开始休假 ${days} 天？\n\n已学单词的到期时间会顺延 ${days} 天，期间暂停解锁新词，连续学习天数不会断。`)) return;
    startVacation(days);
  });

  ui.gsInput.addEventListener('input', scheduleGlobalSearch);
  ui.gsInput.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeGlobalResults();
      ui.gsInput.blur();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      clearTimeout(gsTimer);
      runGlobalSearch();
    }
  });
  ui.globalResults.addEventListener('click', (e) => e.stopPropagation());
  if (ui.wordPop) ui.wordPop.addEventListener('click', (e) => e.stopPropagation());
  document.addEventListener('click', (e) => {
    if (!ui.globalResults.contains(e.target) && e.target !== ui.gsInput) closeGlobalResults();
    if (ui.wordPop && !ui.wordPop.classList.contains('hidden')
      && !ui.wordPop.contains(e.target) && !(e.target.classList && e.target.classList.contains('sp-word'))) {
      closeWordPop();
    }
  });

  ui.addForm.addEventListener('submit', addWordFromForm);
  ui.bulkBtn.addEventListener('click', importBulk);
  ui.manageBox.addEventListener('toggle', () => {
    if (ui.manageBox.open) renderManageList();
  });
  ui.mgSearch.addEventListener('input', renderManageList);
  ui.mgFilter.addEventListener('change', renderManageList);
  ui.mgReset.addEventListener('click', resetBankProgress);

  ui.bankBtns.forEach((btn) => btn.addEventListener('click', () => switchBank(btn.dataset.bank)));
  ui.vPrev.addEventListener('click', () => moveVocab(-1));
  ui.vNext.addEventListener('click', () => moveVocab(1));

  ui.apBtn.addEventListener('click', toggleAutoplay);
  ui.apGap.addEventListener('change', () => {
    prefs.apGap = AP_GAPS.includes(Number(ui.apGap.value)) ? Number(ui.apGap.value) : 3;
    savePrefs();
  });
  ui.apExample.addEventListener('change', () => {
    prefs.apExample = ui.apExample.checked;
    savePrefs();
  });
  if (ui.apSleep) {
    ui.apSleep.addEventListener('change', () => {
      const min = Number(ui.apSleep.value);
      prefs.apSleepMin = LISTENING_SLEEP_MINUTES.includes(min) ? min : 0;
      savePrefs();
      if (autoplay.on && prefs.apSleepMin > 0) armApSleep(prefs.apSleepMin);
      else cancelApSleep(false);
    });
  }
  if (ui.btnChallenge) ui.btnChallenge.addEventListener('click', startChallenge);
  if (ui.btnMatch) ui.btnMatch.addEventListener('click', startMatch);
  if (ui.ltStart) ui.ltStart.addEventListener('click', startLevelTest);
  if (ui.ltCancel) ui.ltCancel.addEventListener('click', cancelLevelTest);
  if (ui.btnPoster) ui.btnPoster.addEventListener('click', renderPoster);
  ui.quizMode.addEventListener('change', () => {
    prefs.quizMode = ['flip', 'mix'].includes(ui.quizMode.value) ? ui.quizMode.value : 'flip';
    savePrefs();
    quiz = null;
    lastGradeUndo = null;
    stopAutoplay();
    if (activeTab === 'vocab') paintVocabCard();
  });
  ui.autoReadNew.addEventListener('change', () => {
    prefs.autoReadNew = ui.autoReadNew.checked;
    savePrefs();
  });

  ui.dScene.addEventListener('change', changeDictScene);
  ui.dLevel.addEventListener('change', changeDictLevel);
  ui.dPlay.addEventListener('click', () => {
    if (!dictCurrent) return;
    if (dictAuto.on) startDictAuto(1);
    else speak(dictSentence());
  });
  ui.dSlow.addEventListener('click', () => {
    if (!dictCurrent) return;
    if (dictAuto.on) startDictAuto(0.7);
    else speak(dictSentence(), { rate: 0.7 });
  });
  if (ui.dAuto) ui.dAuto.addEventListener('click', toggleDictAuto);
  ui.dRecord.addEventListener('click', onDictScoreClick);
  ui.dSubmit.addEventListener('click', submitDictation);
  ui.dGiveUp.addEventListener('click', giveUpDictation);
  ui.dNext.addEventListener('click', nextDictation);
  ui.dInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      submitDictation();
    }
  });

  ui.sScene.addEventListener('change', changeShadowScene);
  ui.sLevel.addEventListener('change', changeShadowLevel);
  ui.sPlay.addEventListener('click', () => { if (shadowCurrent) speak(shadowSentence()); });
  ui.sSlow.addEventListener('click', () => { if (shadowCurrent) speak(shadowSentence(), { rate: 0.7 }); });
  ui.sZhBtn.addEventListener('click', () => {
    const zh = shadowCurrent ? sentenceZhFor(shadowCurrent.en) : '';
    if (!zh) return;
    shadowShowZh = !shadowShowZh;
    ui.sZh.textContent = zh;
    ui.sZh.classList.toggle('hidden', !shadowShowZh);
    ui.sZhBtn.textContent = shadowShowZh ? '收起中文' : '看中文';
  });
  ui.sRecord.addEventListener('click', onShadowRecordClick);
  ui.sDone.addEventListener('click', finishShadowGood);
  ui.sRetry.addEventListener('click', retryShadow);
  ui.sClinicBtn.addEventListener('click', () => {
    if (clinicOpen) closeClinic();
    else openClinic();
  });
  ui.clinicClose.addEventListener('click', closeClinic);

  ui.spSearch.addEventListener('input', () => renderSpeechList());
  ui.spCat.addEventListener('change', () => renderSpeechList());
  ui.spLevel.addEventListener('change', () => renderSpeechList());
  ui.spSort.addEventListener('change', () => renderSpeechList());
  ui.spNew.addEventListener('click', () => showSpeechView('import'));
  ui.spOpenFav.addEventListener('click', () => showSpeechView('fav'));
  ui.spBack.addEventListener('click', () => showSpeechView('list'));
  ui.spFavBack.addEventListener('click', () => showSpeechView('list'));
  ui.spImportBack.addEventListener('click', () => showSpeechView('list'));
  ui.spMode.addEventListener('click', toggleSpeechMode);
  ui.spZhAll.addEventListener('click', toggleAllZh);
  ui.spPlayAll.addEventListener('click', () => {
    stopSpeechTTS();
    playSpeechVisible();
  });
  ui.spStop.addEventListener('click', () => {
    stopSpeechTTS();
    toast('已停止朗读');
  });
  ui.spDelete.addEventListener('click', deleteCustomSpeech);
  ui.spFavSend.addEventListener('click', queueAllFavsToShadow);
  ui.spFavClear.addEventListener('click', () => {
    if (!prefs.speechFavs.length) {
      toast('收藏已经是空的');
      return;
    }
    if (!confirm(`清空 ${prefs.speechFavs.length} 段收藏的名段？`)) return;
    prefs.speechFavs = [];
    savePrefs();
    renderSpeechFavs();
    toast('已清空收藏');
  });
  ui.spImportForm.addEventListener('submit', submitSpeechImport);

  if (ui.lstSearch) ui.lstSearch.addEventListener('input', () => renderListeningList());
  if (ui.lstLevel) ui.lstLevel.addEventListener('change', () => renderListeningList());
  if (ui.lstSort) ui.lstSort.addEventListener('change', () => renderListeningList());
  if (ui.lstBack) ui.lstBack.addEventListener('click', backToListeningList);
  if (ui.lstPlay) ui.lstPlay.addEventListener('click', toggleListeningPlay);
  if (ui.lstPrev) ui.lstPrev.addEventListener('click', () => listeningStep(-1));
  if (ui.lstNext) ui.lstNext.addEventListener('click', () => listeningStep(1));
  if (ui.lstLoop) ui.lstLoop.addEventListener('click', toggleListeningLoop);
  if (ui.lstA) ui.lstA.addEventListener('click', () => setListeningPoint('a'));
  if (ui.lstB) ui.lstB.addEventListener('click', () => setListeningPoint('b'));
  if (ui.lstAbClear) ui.lstAbClear.addEventListener('click', clearListeningAB);
  if (ui.lstRate) ui.lstRate.addEventListener('change', () => setListeningRate(ui.lstRate.value));
  if (ui.lstSub) ui.lstSub.addEventListener('change', () => setListeningSub(ui.lstSub.value));
  if (ui.lstSleep) {
    ui.lstSleep.addEventListener('change', () => {
      const min = Number(ui.lstSleep.value);
      if (LISTENING_SLEEP_MINUTES.includes(min)) armListeningSleep(min);
      else cancelListeningSleep();
    });
  }
  if (ui.lstSendDict) ui.lstSendDict.addEventListener('click', () => sendListeningAll('dict'));
  if (ui.lstSendShadow) ui.lstSendShadow.addEventListener('click', () => sendListeningAll('shadow'));

  document.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    const t = e.target;
    const typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
    if (helpOpen()) {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeHelp();
      }
      return;
    }
    if (e.key === 'Escape') {
      if (ui.wordPop && !ui.wordPop.classList.contains('hidden')) {
        closeWordPop();
        return;
      }
      if (ui.globalResults && !ui.globalResults.classList.contains('hidden')) {
        closeGlobalResults();
        return;
      }
      if (games.mode === 'challenge') {
        e.preventDefault();
        endChallenge(false);
        return;
      }
      if (games.mode === 'match') {
        e.preventDefault();
        exitGame();
        return;
      }
      if (activeTab === 'speech' && spView !== 'list' && !typing) {
        e.preventDefault();
        showSpeechView('list');
        return;
      }
      if (activeTab === 'listening' && lstView === 'player' && !typing) {
        e.preventDefault();
        backToListeningList();
        return;
      }
    }
    if (typing) return;
    if (e.key === '?') {
      e.preventDefault();
      openHelp();
      return;
    }
    if (e.key === '/') {
      e.preventDefault();
      ui.gsInput.focus();
      return;
    }
    if (games.mode === 'challenge') {
      const key = e.key.toLowerCase();
      const idx = { a: 0, b: 1, c: 2, d: 3, '1': 0, '2': 1, '3': 2, '4': 3 }[key];
      if (idx !== undefined) {
        e.preventDefault();
        answerChallenge(idx);
      }
      return;
    }
    if (games.mode) return;
    if (activeTab === 'vocab') {
      if (e.key === ' ') {
        e.preventDefault();
        if (currentCard) {
          if (prefs.quizMode === 'mix' && !autoplay.on) speakQuizAudio(currentCard.word);
          else speakWord(currentCard);
        }
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        moveVocab(-1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        moveVocab(1);
      } else if (e.key === '1') {
        onGrade('again');
      } else if (e.key === '2') {
        onGrade('hard');
      } else if (e.key === '3') {
        onGrade('good');
      } else if (e.key === 'p' || e.key === 'P') {
        e.preventDefault();
        toggleAutoplay();
      } else if (e.key === 'Backspace') {
        if (lastGradeUndo) {
          e.preventDefault();
          undoLastGrade();
        }
      }
    } else if (activeTab === 'dictation') {
      if (e.key === ' ' && dictPhase === 'input') {
        e.preventDefault();
        if (dictCurrent) {
          if (dictAuto.on) startDictAuto(dictAuto.rate);
          else speak(dictSentence());
        }
      } else if (e.key === 'Enter' && dictPhase === 'result') {
        e.preventDefault();
        nextDictation();
      }
    } else if (activeTab === 'shadow') {
      const onButton = t && (t.tagName === 'BUTTON' || t.tagName === 'A');
      if (clinicOpen) {
        if (e.key === 'Escape') {
          e.preventDefault();
          closeClinic();
        } else if (e.key === ' ' && !onButton) {
          e.preventDefault();
        }
        return;
      }
      if (e.key === ' ' && !onButton) {
        e.preventDefault();
        if (shadowCurrent) speak(shadowSentence());
      } else if (e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        if (!shadowCurrent) return;
        onShadowRecordClick();
      } else if (e.key === 'Enter' && !onButton) {
        e.preventDefault();
        finishShadowGood();
      }
    } else if (activeTab === 'listening') {
      const onButton = t && (t.tagName === 'BUTTON' || t.tagName === 'A');
      if (e.key === ' ' && !onButton) {
        e.preventDefault();
        toggleListeningPlay();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        listeningStep(-1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        listeningStep(1);
      }
    }
  });

  let lastActivityAt = 0;
  const markActivity = () => { lastActivityAt = Date.now(); };
  for (const evt of ['pointerdown', 'keydown', 'touchstart']) {
    document.addEventListener(evt, markActivity, { passive: true });
  }
  setInterval(() => {
    if (document.visibilityState !== 'visible') return;
    if (!lastActivityAt || Date.now() - lastActivityAt > 3 * 60_000) return;
    const rec = todayRecord();
    rec.studySeconds += 30;
    if (activeTab === 'speech' || activeTab === 'listening') {
      rec.speechSeconds = (rec.speechSeconds || 0) + 30;
      updateTodayPlan();
      updateStreakBar();
    }
    saveDaily();
  }, 30_000);
}

/* ---------------- 版本更新提示（静态 version.json，无需重启服务） ---------------- */
let appVersion = null;
let versionCheckBusy = false;
let updateAvailable = false;
async function checkAppVersion() {
  if (versionCheckBusy || updateAvailable) return;
  versionCheckBusy = true;
  try {
    const res = await fetch('./version.json', { cache: 'no-store' });
    if (!res.ok) return;
    const data = await res.json();
    const v = String((data && data.version) || '');
    if (!v) return;
    if (!appVersion) { appVersion = v; return; }
    if (v !== appVersion) showUpdateBanner();
  } catch {
    // 本地文件缺失或离线时忽略版本检测
  } finally {
    versionCheckBusy = false;
  }
}
function showUpdateBanner() {
  if (updateAvailable || !ui.updateBanner) return;
  updateAvailable = true;
  ui.updateBanner.replaceChildren(
    el('span', {}, '发现新版本，刷新以更新（旧页面可能仍显示旧数据或旧代码）。'),
    el('span', { class: 'banner-actions' },
      el('button', { class: 'small primary', type: 'button', onclick: () => location.reload() }, '刷新以更新'),
    ),
  );
  ui.updateBanner.classList.remove('hidden');
}
checkAppVersion();
window.addEventListener('focus', checkAppVersion);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') checkAppVersion();
});
setInterval(() => {
  if (document.visibilityState === 'visible') checkAppVersion();
}, 60_000);

refreshVoices();
if (synth && 'onvoiceschanged' in synth) synth.onvoiceschanged = refreshVoices;
ui.rateSelect.value = String(prefs.rate);
ui.apGap.value = String(prefs.apGap);
ui.apExample.checked = prefs.apExample;
ui.quizMode.value = prefs.quizMode;
ui.autoReadNew.checked = prefs.autoReadNew;
ui.dLevel.value = dictLevel;
ui.sLevel.value = shadowLevel;
ui.mgFilter.value = 'all';
if (ui.apSleep) ui.apSleep.value = String(prefs.apSleepMin);
if (ui.lstRate) ui.lstRate.value = String(prefs.listeningRate);
if (ui.lstSub) ui.lstSub.value = prefs.listeningSubMode;
if (ui.lstSleep) ui.lstSleep.value = '0';
if (ui.lstLevel) ui.lstLevel.value = 'all';
if (ui.lstSort) ui.lstSort.value = 'rec';
applyTheme();
updateAutoplayBtn();
syncPlanInputs();
fillSceneSelect(ui.dScene, dictScene);
fillSceneSelect(ui.sScene, shadowScene);
bindEvents();
paintBankBar();
ensureBankLoaded(prefs.bank);
paintBankBar();
switchTab('vocab');
renderVacationBanner();
updateDailyUI();
renderManageList();
setTimeout(updateBackupWarn, 1200);
