import { DAY, startOfDay } from './srs.mjs';
import { countWords, estimateLevel } from './text-utils.mjs';

export const CUSTOM_SPEECH_LIMIT = 30 * 1024;
export const LONG_SPEECH_WORDS = 900;

export function splitSpeechParagraphs(text) {
  const raw = String(text || '').replace(/\r\n?/g, '\n').trim();
  if (!raw) return [];
  if (!/\n\s*\n+/.test(raw)) {
    return raw.split(/\n+/).map((p) => p.replace(/[ \t]+/g, ' ').trim()).filter((p) => /[A-Za-z]/.test(p));
  }
  return raw.split(/\n\s*\n+/).map((p) => p.replace(/[ \t]+/g, ' ').replace(/\n+/g, ' ').trim()).filter((p) => /[A-Za-z]/.test(p));
}

export function splitZhParagraphs(text) {
  const raw = String(text || '').replace(/\r\n?/g, '\n').trim();
  if (!raw) return [];
  if (/\n\s*\n+/.test(raw)) {
    return raw.split(/\n\s*\n+/).map((p) => p.replace(/[ \t]+/g, ' ').replace(/\n+/g, ' ').trim()).filter(Boolean);
  }
  return raw.split(/\n+/).map((p) => p.trim()).filter(Boolean);
}

export function isLongSpeech(words) {
  return Number(words) > LONG_SPEECH_WORDS;
}

export function speechDurationMin(words) {
  const w = Number(words) || 0;
  if (w <= 0) return 0;
  return Math.max(1, Math.round(w / 130));
}

export function customSpeechBytes(obj) {
  return new TextEncoder().encode(JSON.stringify(obj)).length;
}

export function makeCustomSpeech(input = {}, now = Date.now()) {
  const title = String(input.title || '').trim() || '未命名演讲';
  const speaker = String(input.speaker || '').trim() || '未填写';
  const paragraphs = splitSpeechParagraphs(input.text);
  if (!paragraphs.length) return { ok: false, error: '正文不能为空（至少一段英文）' };
  const zhParas = splitZhParagraphs(input.zhText);
  if (zhParas.length && zhParas.length !== paragraphs.length) {
    return { ok: false, error: `中文翻译有 ${zhParas.length} 段，英文有 ${paragraphs.length} 段，需要一一对应（或整体留空）` };
  }
  const words = countWords(paragraphs.join(' '));
  let level = Number(input.level);
  if (![1, 2, 3].includes(level)) level = Math.min(3, Math.max(1, estimateLevel(paragraphs.join(' '))));
  const id = `custom-${now.toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  const bodyParas = paragraphs.map((en, i) => (zhParas[i] ? { en, zh: zhParas[i] } : { en }));
  const meta = {
    id,
    title,
    titleZh: '',
    speaker,
    speakerZh: '',
    year: 0,
    occasion: 'My Import',
    occasionZh: '我的导入',
    category: 'custom',
    level,
    words,
    license: 'A',
    excerptOnly: false,
    source: '',
    sourceNote: '用户自行导入，仅保存在本机浏览器',
    audioUrl: '',
    file: '',
    rank: 900,
    hasZh: zhParas.length > 0,
    hasStructure: false,
    custom: true,
  };
  const highlights = paragraphs.length > 2 ? [0, paragraphs.length - 1] : paragraphs.map((_, i) => i);
  const speech = {
    meta,
    highlights,
    paragraphs: bodyParas.map((p, i) => (highlights.includes(i) ? { ...p, famous: true } : p)),
    notes: '自行导入的演讲。中文翻译可选，按原文段落逐段对应填写。',
  };
  const bytes = customSpeechBytes(speech);
  if (bytes > CUSTOM_SPEECH_LIMIT) {
    return { ok: false, error: `单篇不能超过 30KB（当前约 ${(bytes / 1024).toFixed(1)}KB）` };
  }
  return { ok: true, speech, bytes };
}

export function filterSpeechList(list, { category = 'all', level = 'all', q = '', sort = 'rec', custom = [] } = {}) {
  const all = [...list, ...custom];
  const kw = String(q || '').trim().toLowerCase();
  const out = all.filter((s) => {
    if (category !== 'all' && s.category !== category) return false;
    if (level !== 'all' && Number(s.level) !== Number(level)) return false;
    if (!kw) return true;
    return `${s.title} ${s.titleZh || ''} ${s.speaker} ${s.speakerZh || ''}`.toLowerCase().includes(kw);
  });
  const cmp = {
    rec: (a, b) => (a.rank ?? 500) - (b.rank ?? 500) || (b.year || 0) - (a.year || 0) || a.title.localeCompare(b.title),
    year: (a, b) => (b.year || 0) - (a.year || 0) || (a.rank ?? 500) - (b.rank ?? 500),
    words: (a, b) => (a.words || 0) - (b.words || 0) || a.title.localeCompare(b.title),
  };
  return out.sort(cmp[sort] || cmp.rec);
}

export function speechReadPercent(progress, totalParas) {
  const n = Math.max(0, Math.min(totalParas || 0, Number(progress) || 0));
  if (!totalParas) return 0;
  return Math.round((n / totalParas) * 100);
}

// 从演讲点词加入生词本：默认次日才进入新词队列
export function nextAvailableAt(now = Date.now()) {
  return startOfDay(now) + DAY;
}

export function buildBackupSpeechPayload({ customSpeeches = [], favorites = [] } = {}) {
  return {
    custom: customSpeeches
      .filter((s) => s && s.meta?.license !== 'C')
      .map((s) => ({
        meta: { ...(s.meta || {}), custom: true },
        highlights: Array.isArray(s.highlights) ? s.highlights : [],
        paragraphs: (s.paragraphs || []).map((p) => ({ en: p.en, ...(p.zh ? { zh: p.zh } : {}) })),
        notes: s.notes || '',
      })),
    favorites: favorites.map((f) => ({ id: f.id, idx: f.idx })),
  };
}

export function normalizeImportedCustom(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const meta = item.meta && typeof item.meta === 'object' ? item.meta : null;
    if (!meta || meta.category !== 'custom' || typeof meta.id !== 'string' || !meta.id) continue;
    if (meta.license === 'C') continue;
    const paragraphs = (item.paragraphs || [])
      .filter((p) => p && typeof p.en === 'string' && /[A-Za-z]/.test(p.en))
      .map((p) => ({ en: p.en.replace(/\s+/g, ' ').trim(), ...(typeof p.zh === 'string' && p.zh ? { zh: p.zh } : {}) }));
    if (!paragraphs.length) continue;
    const words = countWords(paragraphs.map((p) => p.en).join(' '));
    const speech = {
      meta: {
        ...meta,
        title: String(meta.title || '未命名演讲'),
        speaker: String(meta.speaker || '未填写'),
        titleZh: '',
        speakerZh: '',
        year: 0,
        occasion: 'My Import',
        occasionZh: '我的导入',
        category: 'custom',
        level: [1, 2, 3].includes(Number(meta.level)) ? Number(meta.level) : 2,
        words,
        license: 'A',
        excerptOnly: false,
        source: '',
        sourceNote: '用户自行导入，仅保存在本机浏览器',
        audioUrl: '',
        file: '',
        rank: 900,
        hasZh: paragraphs.some((p) => p.zh),
        hasStructure: false,
        custom: true,
      },
      highlights: Array.isArray(item.highlights) ? item.highlights.filter((i) => Number.isInteger(i) && i >= 0 && i < paragraphs.length) : [0],
      paragraphs,
      notes: typeof item.notes === 'string' ? item.notes : '',
    };
    if (customSpeechBytes(speech) > CUSTOM_SPEECH_LIMIT) continue;
    if (out.some((s) => s.meta.id === speech.meta.id)) continue;
    out.push(speech);
  }
  return out;
}

export function applyVacationToCards(cards, now, days) {
  const shift = Math.max(1, Math.trunc(days)) * DAY;
  return cards.map((c) => {
    const unlocked = c.unlocked && typeof c.unlocked === 'object' ? Object.keys(c.unlocked).length > 0 : false;
    if (!c.introduced && !unlocked) return c;
    const due = Number.isFinite(Number(c.due)) ? Number(c.due) : now;
    return { ...c, due: Math.max(due, now) + shift };
  });
}

export function markVacationDays(daily, now, days) {
  const n = Math.max(1, Math.trunc(days));
  const base = startOfDay(now);
  for (let i = 0; i < n; i += 1) {
    const d = new Date(base);
    d.setDate(d.getDate() + i);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    const key = `${y}-${m}-${day}`;
    const rec = daily[key] && typeof daily[key] === 'object' ? daily[key] : { reviewByBank: {}, dictDone: 0, dictPerfect: 0, shadowDone: 0, studySeconds: 0, mastered: 0 };
    daily[key] = { ...rec, vacation: true };
  }
  return daily;
}
