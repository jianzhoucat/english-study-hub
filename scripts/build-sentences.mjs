#!/usr/bin/env node
// 离线生成 public/data-sentences.mjs：从单词例句里筛出 10000 句，按难度 L1–L3 和类型分组。
// 用法：node scripts/build-sentences.mjs [--report]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SENTENCE_SCENES as BASE_SENTENCE_SCENES } from '../public/data.mjs';
import { EXAMPLES } from '../public/data-examples.mjs';
import { BASE_SENTENCE_ZH } from '../public/data-sentence-zh.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'public', 'data-sentences.mjs');
const REPORT_ONLY = process.argv.includes('--report');

const EXTRA_TARGET = 10000;
const MIN_WORDS = 4;
const MAX_WORDS = 22;
const SHUFFLE_SEED = 20261227;

const KINDS = ['daily', 'opinion', 'narrative', 'proverb', 'professional'];
const KIND_INDEX = Object.fromEntries(KINDS.map((k, i) => [k, i]));

const PROVERB_KEYS = [
  'actions speak louder than words', 'a bird in the hand', 'a cat may look at a king', 'a friend in need',
  'a little knowledge', 'all that glitters', 'all work and no play', 'an apple a day', 'an eye for an eye',
  'as you sow', 'a stitch in time', 'a watched pot', 'barking dogs', 'beauty is in the eye',
  'better late than never', 'better safe than sorry', 'better to be safe than sorry', 'birds of a feather',
  'blood is thicker than water', 'count your chickens', 'put all your eggs', 'judge a book by its cover',
  'bite the hand that feeds', 'cry over spilt milk', 'early to bed', 'easier said than done',
  'every cloud has a silver lining', 'every dog has its day', 'every dog has his day', 'experience is the mother',
  'familiarity breeds contempt', 'fortune favors the brave', 'fortune favours the brave', 'teach a man to fish',
  'god helps those', 'good things come to those who wait', 'great minds think alike', 'honesty is the best policy',
  'hope springs eternal', 'if it ain\'t broke', 'if you can\'t beat them', 'ignorance is bliss',
  'it takes two to tango', 'knowledge is power', 'laughter is the best medicine', 'let sleeping dogs lie',
  'look before you leap', 'love conquers all', 'many hands make light work', 'necessity is the mother of invention',
  'no man is an island', 'no pain, no gain', 'no news is good news', 'once bitten, twice shy',
  'one man\'s meat', 'out of sight, out of mind', 'practice makes perfect', 'practice what you preach',
  'prevention is better than cure', 'rome was not built in a day', 'silence is golden', 'spare the rod',
  'still waters run deep', 'strike while the iron', 'the early bird catches', 'grass is always greener',
  'pen is mightier than the sword', 'no smoke without fire', 'no time like the present', 'time and tide',
  'time is money', 'too many cooks', 'two heads are better than one', 'united we stand', 'when in rome',
  'where there is a will', 'lead a horse to water', 'reap what you sow', 'have your cake and eat it',
  'rolling stone gathers no moss', 'a bad workman', 'chain is only as strong', 'leopard cannot change',
  'journey of a thousand miles', 'house divided', 'man is known by the company', 'fool and his money',
  'good beginning is half done', 'new broom sweeps clean', 'penny saved is a penny earned',
  'smooth sea never made', 'tree is known by its fruit', 'all roads lead to rome', 'all\'s well that ends well',
  'all is well that ends well', 'idle brain', 'ounce of prevention', 'any port in a storm',
  'appearances are deceptive', 'april showers', 'bad news travels fast', 'beauty is only skin deep',
  'beggars cannot be choosers', 'beggars can\'t be choosers', 'brevity is the soul of wit', 'charity begins at home',
  'cleanliness is next to godliness', 'clothes make the man', 'constant dropping', 'courtesy costs nothing',
  'curiosity killed the cat', 'dead men tell no tales', 'discretion is the better part', 'divide and rule',
  'do as you would be done by', 'look a gift horse', 'put the cart before the horse', 'throw the baby out with the bathwater',
  'empty vessels', 'enough is as good as a feast', 'even a worm will turn', 'every rose has its thorn',
  'example is better than precept', 'extremes meet', 'faint heart', 'fine feathers', 'first come, first served',
  'fools rush in', 'forbidden fruit is sweet', 'forewarned is forearmed', 'give him an inch', 'give the devil his due',
  'grasp all, lose all', 'half a loaf', 'handsome is as handsome does', 'haste makes waste', 'he who hesitates',
  'he who laughs last', 'health is better than wealth', 'history repeats itself', 'homer sometimes nods',
  'honey is sweet', 'hope for the best', 'hunger is the best sauce', 'if you want a thing done', 'in for a penny',
  'ill wind', 'never too late to learn', 'it takes all sorts', 'jack of all trades', 'kill two birds',
  'least said', 'lend your money', 'like father, like son', 'little strokes', 'live and let live', 'love is blind',
  'love me, love my dog', 'make hay while', 'man proposes', 'manners make the man', 'many a little',
  'many a true word', 'misfortunes never come singly', 'money talks', 'more haste, less speed', 'murder will out',
  'nature abhors a vacuum', 'never say die', 'no cross, no crown', 'no rose without a thorn',
  'nothing is impossible to a willing heart', 'nothing venture', 'old habits die hard', 'one swallow does not make a summer',
  'opportunity knocks', 'penny wise, pound foolish', 'pride goes before a fall', 'procrastination is the thief',
  'rats desert a sinking ship', 'red sky at night', 'repetition is the mother', 'see no evil', 'set a thief to catch a thief',
  'silence gives consent', 'slow and steady wins the race', 'speech is silver', 'take care of the pence', 'talk is cheap',
  'tall trees catch much wind', 'tastes differ', 'apple does not fall far', 'best things in life are free',
  'darkest hour is just before dawn', 'devil is in the details', 'end justifies the means', 'exception proves the rule',
  'pot calls the kettle black', 'road to hell is paved', 'squeaky wheel gets the grease', 'two sides to every question',
  'no accounting for tastes', 'no place like home', 'no royal road to learning', 'nothing new under the sun',
  'live in glass houses', 'think twice before', 'time flies', 'time heals all wounds', 'time waits for no one',
  'to err is human', 'tomorrow never comes', 'two wrongs do not make a right', 'virtue is its own reward',
  'walls have ears', 'waste not, want not', 'well begun is half done', 'what goes around comes around',
  'what goes up must come down', 'what is worth doing', 'when the cat\'s away', 'when the going gets tough',
  'while the cat is away', 'wise men learn', 'words cut more than swords', 'you cannot eat your cake',
  'you cannot make a silk purse', 'you cannot please everyone', 'you cannot serve two masters',
  'you cannot teach an old dog', 'you get what you pay for', 'you win some, you lose some', 'zeal without knowledge',
  'one good turn deserves another', 'a problem shared is a problem halved', 'a word to the wise',
  'every man is the architect', 'every man has his price', 'everyone thinks his own burden',
  'first impressions are half the battle', 'give a dog a bad name', 'give credit where credit is due',
  'good wine needs no bush', 'great oaks from little acorns', 'he that is full of himself', 'he who makes no mistakes',
  'it is an ill wind', 'it is never too late', 'it is no use crying', 'it is not the mountain', 'jack of all trades',
  'let bygones be bygones', 'life is but a span', 'life is not all beer and skittles', 'make the best of a bad job',
  'many a slip', 'mighty oaks from little acorns', 'no gains without pains', 'no man can do two things at once',
  'nothing succeeds like success', 'one cannot be in two places at once', 'one good turn', 'one man\'s meat is another man\'s poison',
  'one swallow', 'opportunity only knocks once', 'patience is a virtue', 'penny wise', 'possession is nine',
  'power corrupts', 'promise little', 'self-praise is no recommendation', 'set a thief', 'small is beautiful',
  'success has many fathers', 'tastes differ', 'the best fish swim near the bottom', 'the greatest talkers',
  'the hardest part is getting started', 'the pot calls', 'the shoemaker\'s son', 'the truth will out',
  'the way to a man\'s heart', 'there are two sides', 'there is no accounting', 'there is no place like home',
  'there is no royal road', 'there is nothing new under the sun', 'they who live in glass houses',
  'to know what is right', 'train up a child', 'true love never grows old', 'trust but verify',
  'truth is stranger than fiction', 'union is strength', 'what is done by night', 'what you sow, you reap',
  'where there is love', 'where there is no hope', 'wish is father to the thought', 'wishes do not always come true',
  'worry is like a rocking chair', 'youth looks forward',
];

// 主题词：任一命中即视为“书面与专业”
const PRO_STRONG = [
  'voltage', 'circuit', 'electron', 'desktop', 'windows 98', 'execution window', 'translucent', 'embed a website',
  'algorithm', 'database', 'software', 'hardware', 'molecule', 'chromosome', 'protein', 'enzyme', 'theorem',
  'hypothesis', 'coefficient', 'plaintiff', 'defendant', 'statute', 'legislation', 'tariff', 'inflation',
  'fiscal', 'monetary', 'mortgage', 'securities', 'dividend', 'curriculum', 'dissertation', 'methodology',
  'empirical', 'turbine', 'pipeline', 'refinery', 'municipal', 'jurisdiction', 'ordinance', 'bureaucracy',
  'sovereignty', 'treaty', 'amendment', 'ratification', 'compiler', 'encryption', 'bandwidth', 'latency',
  'processor', 'kernel', 'operating system', 'syntax', 'morphology', 'phonology', 'semantics', 'organism',
  'gene', 'gravity', 'chemical', 'laboratory', 'diagnosis', 'symptom', 'surgery', 'prescription', 'parliament',
  'congress', 'senate', 'revenue', 'investment', 'accounting', 'pedagogy', 'thesis', 'citation', 'quantitative',
  'qualitative', 'infrastructure', 'diplomatic', 'specification', 'architecture', 'protocol', 'binary',
];

// 弱主题词：累计命中 2 个才归入“书面与专业”，避免把日常句误分
const PRO_WEAK = [
  'network', 'interface', 'framework', 'component', 'module', 'storage', 'server', 'memory', 'configuration',
  'parameter', 'variable', 'equation', 'experiment', 'patient', 'treatment', 'disease', 'contract', 'court',
  'regulation', 'policy', 'budget', 'finance', 'financial', 'economy', 'economic', 'industry', 'industrial',
  'manufacturing', 'engineering', 'technology', 'technical', 'scientific', 'research', 'analysis', 'data',
  'system', 'process', 'structure', 'function', 'method', 'theory', 'concept', 'principle', 'standard',
  'institution', 'organization', 'government', 'committee', 'department', 'management', 'strategy',
];

const PRO_STRONG_RE = new RegExp(`\\b(?:${PRO_STRONG.map(escapeRe).join('|')})\\b`, 'i');
const PRO_WEAK_RE = new RegExp(`\\b(?:${PRO_WEAK.map(escapeRe).join('|')})\\b`, 'gi');

const OPINION_RE = /\b(?:i think|i believe|i feel|i agree|i disagree|in my opinion|in my view|i would argue|i'd say|i doubt|i'm afraid|it seems to me|it seems that|arguably|personally|frankly|honestly|should|ought to|must|need to|it is important|it's important|it is necessary|it's necessary|the key is|the best way|why not|how about|what if|i'd rather|i prefer|better to)\b/i;

const NARRATIVE_RE = /\b(?:yesterday|last night|last week|last year|last month|this morning|the other day|once upon a time|one day|suddenly|finally|after that|when i was|lived|went|told|said|asked|replied|decided|started|finished|happened|found|thought|knew|felt|came|took|gave|made|got|stood|sat|ran|walked|opened|closed|looked|turned|realized|remembered|forgot|met|left|arrived|returned)\b/i;

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeText(s) {
  return s.toLowerCase().replace(/[’‘]/g, "'").replace(/[^a-z0-9'\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

function classifyKind(en) {
  const lower = en.toLowerCase();
  const norm = normalizeText(en);
  if (/\bproverbs?\b|old saying|as the saying goes/.test(lower) || PROVERB_KEYS.some((k) => norm.includes(k))) {
    return 'proverb';
  }
  const strongHits = PRO_STRONG_RE.test(en);
  let weakHits = 0;
  PRO_WEAK_RE.lastIndex = 0;
  while (PRO_WEAK_RE.exec(en)) {
    weakHits += 1;
    if (weakHits >= 2) break;
  }
  if (strongHits || weakHits >= 2) return 'professional';
  if (OPINION_RE.test(en)) return 'opinion';
  if (NARRATIVE_RE.test(en)) return 'narrative';
  return 'daily';
}

// 与《需求-听写句库扩充.md》对齐：L1 5–10 词（4 词极短句也归 L1），L2 10–18 词，L3 18–30 词
function classifyLevel(en) {
  const tokens = en.match(/[A-Za-z]+(?:['’-][A-Za-z]+)*/g) || [];
  const wc = tokens.length;
  if (wc >= 18) return 3;
  if (wc >= 10) return 2;
  return 1;
}

const BASE_ZH = BASE_SENTENCE_ZH;
const baseTexts = new Set();
for (const scene of BASE_SENTENCE_SCENES) {
  for (const s of scene.sentences) baseTexts.add(s);
}

// 与旧版完全相同的选取规则与顺序，保证 10000 句文本不丢失、不换句
function buildPicked() {
  const entries = Object.entries(EXAMPLES);
  const picked = [];
  const seen = new Set(baseTexts);
  for (let round = 0; round < 3 && picked.length < EXTRA_TARGET; round += 1) {
    for (let w = 0; w < entries.length; w += 1) {
      if (picked.length >= EXTRA_TARGET) break;
      const [word, pairs] = entries[w];
      const pair = pairs[round];
      if (!pair) continue;
      const en = String(pair[0] || '').trim();
      const zh = String(pair[1] || '').trim();
      if (!en || seen.has(en)) continue;
      if (!/^[\x20-\x7E]+$/.test(en)) continue;
      if (!/[.!?]$/.test(en)) continue;
      if (!/[A-Za-z]/.test(en)) continue;
      const words = en.split(/\s+/).filter(Boolean).length;
      if (words < MIN_WORDS || words > MAX_WORDS) continue;
      seen.add(en);
      picked.push({ code: w * 4 + round, word: String(word), en, zh, level: classifyLevel(en), kind: classifyKind(en) });
    }
  }
  return picked;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle(arr, seed) {
  const out = arr.slice();
  const rng = mulberry32(seed);
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function separateSameSource(items, seed) {
  const arr = shuffle(items, seed);
  for (let pass = 0; pass < 20; pass += 1) {
    let changed = false;
    for (let i = 1; i < arr.length; i += 1) {
      if (arr[i].word !== arr[i - 1].word) continue;
      let j = i + 1;
      while (j < arr.length && (arr[j].word === arr[i - 1].word || (j + 1 < arr.length && arr[j].word === arr[j + 1].word))) j += 1;
      if (j >= arr.length) {
        j = i + 1;
        while (j < arr.length && arr[j].word === arr[i - 1].word) j += 1;
      }
      if (j < arr.length) {
        [arr[i], arr[j]] = [arr[j], arr[i]];
        changed = true;
      }
    }
    if (!changed) break;
  }
  return arr;
}

function fixBoundary(prevArr, nextArr) {
  if (!prevArr.length || !nextArr.length) return;
  const lastWord = prevArr[prevArr.length - 1].word;
  if (nextArr[0].word !== lastWord) return;
  const j = nextArr.findIndex((x) => x.word !== lastWord);
  if (j > 0) [nextArr[0], nextArr[j]] = [nextArr[j], nextArr[0]];
}

function countAdjacentSame(arr) {
  let n = 0;
  for (let i = 1; i < arr.length; i += 1) if (arr[i].word === arr[i - 1].word) n += 1;
  return n;
}

const picked = buildPicked();
const main = picked.filter((x) => ['daily', 'opinion', 'narrative'].includes(x.kind));
const proverb = picked.filter((x) => x.kind === 'proverb');
const professional = picked.filter((x) => x.kind === 'professional');

const byLevel = { 1: [], 2: [], 3: [] };
for (const x of main) byLevel[x.level].push(x);

const coreL1 = separateSameSource(byLevel[1], SHUFFLE_SEED + 1);
const coreL2 = separateSameSource(byLevel[2], SHUFFLE_SEED + 2);
const coreL3 = separateSameSource(byLevel[3], SHUFFLE_SEED + 3);
fixBoundary(coreL1, coreL2);
fixBoundary(coreL2, coreL3);
const proverbArr = separateSameSource(proverb, SHUFFLE_SEED + 4);
const professionalArr = separateSameSource(professional, SHUFFLE_SEED + 5);

const groups = [
  { id: 'core-l1', name: 'L1 短句', kind: 'core', level: 1, items: coreL1 },
  { id: 'core-l2', name: 'L2 进阶', kind: 'core', level: 2, items: coreL2 },
  { id: 'core-l3', name: 'L3 长句', kind: 'core', level: 3, items: coreL3 },
  { id: 'proverb', name: '谚语与格言', kind: 'proverb', level: null, items: proverbArr },
  { id: 'professional', name: '书面与专业', kind: 'professional', level: null, items: professionalArr },
];

const extraTotal = groups.reduce((sum, g) => sum + g.items.length, 0);
const kindCounts = {};
for (const x of picked) kindCounts[x.kind] = (kindCounts[x.kind] || 0) + 1;
const levelCounts = { 1: 0, 2: 0, 3: 0 };
for (const x of picked) levelCounts[x.level] += 1;

if (REPORT_ONLY) {
  console.log('picked:', picked.length, 'main:', main.length);
  console.log('kinds:', kindCounts);
  console.log('levels(all):', levelCounts);
  console.log('groups:', groups.map((g) => `${g.id}=${g.items.length}`).join(', '));
  console.log('adjacent same source:', {
    l1: countAdjacentSame(coreL1), l2: countAdjacentSame(coreL2), l3: countAdjacentSame(coreL3),
    proverb: countAdjacentSame(proverbArr), professional: countAdjacentSame(professionalArr),
  });
  for (const g of groups) {
    console.log(`\n--- ${g.id} samples ---`);
    const rng = mulberry32(7);
    for (let i = 0; i < 8; i += 1) {
      const x = g.items[Math.floor(rng() * g.items.length)];
      console.log(`[${x.level}] ${x.en}  // src=${x.word}`);
    }
  }
  process.exit(0);
}

if (picked.length !== EXTRA_TARGET) {
  throw new Error(`expected ${EXTRA_TARGET} picked sentences, got ${picked.length}`);
}
for (const g of groups) {
  const bad = countAdjacentSame(g.items);
  if (bad) throw new Error(`${g.id} still has ${bad} adjacent same-source pairs`);
}
if (coreL1[0]?.word === coreL1[coreL1.length - 1]?.word) throw new Error('core-l1 boundary collision');
if (coreL2[0]?.word === coreL1[coreL1.length - 1]?.word) throw new Error('core-l1/l2 boundary collision');
if (coreL3[0]?.word === coreL2[coreL2.length - 1]?.word) throw new Error('core-l2/l3 boundary collision');

const rowsLiteral = groups.map((g) => {
  const rows = g.items.map((x) => `[${x.code},${x.level},${KIND_INDEX[x.kind]}]`);
  const lines = [];
  for (let i = 0; i < rows.length; i += 14) lines.push('      ' + rows.slice(i, i + 14).join(','));
  return `  {\n    id: '${g.id}',\n    name: '${g.name}',\n    kind: '${g.kind}',\n    level: ${g.level === null ? 'null' : g.level},\n    rows: [\n${lines.join(',\n')}\n    ],\n  }`;
}).join(',\n');

const out = `// AUTO-GENERATED by scripts/build-sentences.mjs — 请勿手改；改筛选/打标规则请改脚本后重新生成。
// 12 个基础场景 180 句 + 从单词例句筛出的 10000 句：L1/L2/L3 三个主力难度组 + 谚语与格言 + 书面与专业。
// 英文与中文复用 data-examples.mjs / data-sentence-zh.mjs；这里只存 (例句编号, 难度, 类型) 三元组和分组顺序。
import { SENTENCE_SCENES as BASE_SENTENCE_SCENES } from './data.mjs';
import { EXAMPLES } from './data-examples.mjs';
import { BASE_SENTENCE_ZH } from './data-sentence-zh.mjs';

export const SENTENCE_KINDS = ${JSON.stringify(KINDS)};
export const CORE_SCENE_IDS = ['core-l1', 'core-l2', 'core-l3'];

const EXAMPLE_LISTS = Object.values(EXAMPLES);
const EXAMPLE_WORDS = Object.keys(EXAMPLES);
const GROUPS = [
${rowsLiteral},
];

const metaByText = new Map();
for (const scene of BASE_SENTENCE_SCENES) {
  for (const en of scene.sentences) {
    metaByText.set(en, { level: 1, kind: 'daily', group: scene.id, word: '' });
  }
}

const extraZh = new Map();
const extraScenes = GROUPS.map((g) => {
  const sentences = g.rows.map(([code, level, kindIdx]) => {
    const wordIdx = code >> 2;
    const round = code & 3;
    const pair = EXAMPLE_LISTS[wordIdx]?.[round];
    const en = String(pair?.[0] || '').trim();
    const zh = String(pair?.[1] || '').trim();
    if (en && zh && !extraZh.has(en)) extraZh.set(en, zh);
    if (en && !metaByText.has(en)) {
      metaByText.set(en, { level, kind: SENTENCE_KINDS[kindIdx], group: g.id, word: EXAMPLE_WORDS[wordIdx] || '' });
    }
    return en;
  }).filter(Boolean);
  return { id: g.id, name: g.name, kind: g.kind, level: g.level, sentences };
});

export const SENTENCE_SCENES = [
  ...BASE_SENTENCE_SCENES.map((s) => ({ ...s, kind: 'base', level: null })),
  ...extraScenes,
];
export const BASE_SENTENCE_COUNT = BASE_SENTENCE_SCENES.reduce((sum, s) => sum + s.sentences.length, 0);
export const EXTRA_SENTENCE_COUNT = extraScenes.reduce((sum, s) => sum + s.sentences.length, 0);
export { BASE_SENTENCE_ZH };

export function sentenceZhFor(text) {
  return BASE_SENTENCE_ZH[text] || extraZh.get(text) || '';
}

export function sentenceMetaFor(text) {
  return metaByText.get(text) || null;
}
`;

fs.writeFileSync(OUT, out, 'utf8');
console.log(`wrote ${OUT} (${Buffer.byteLength(out)} bytes)`);
console.log('groups:', groups.map((g) => `${g.id}=${g.items.length}`).join(', '), 'total extra:', extraTotal);
console.log('kinds:', kindCounts, 'levels(all):', levelCounts);
