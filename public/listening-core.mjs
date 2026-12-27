import { splitSentences } from './text-utils.mjs';

export const LISTENING_MAX_WORDS = 600;

// 听力页只收适合逐句精听的短篇；用户自己导入的演讲稿不受词数限制。
export function isListeningMaterial(meta) {
  if (!meta) return false;
  if (meta.custom || meta.category === 'custom') return true;
  const words = Number(meta.words) || 0;
  return words > 0 && words <= LISTENING_MAX_WORDS;
}

export function groupListeningMaterials(metas, categories = []) {
  const groups = new Map();
  for (const m of metas) {
    const id = m.category || 'custom';
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(m);
  }
  const order = new Map((categories || []).map((c, i) => [c.id, i]));
  const fallbackIndex = (categories || []).length;
  const rankOf = (id) => (order.has(id) ? order.get(id) : fallbackIndex);
  return [...groups.entries()]
    .sort((a, b) => rankOf(a[0]) - rankOf(b[0]))
    .map(([id, items]) => ({
      id,
      name: (categories || []).find((c) => c.id === id)?.name || (id === 'custom' ? '我的导入' : id),
      items,
    }));
}

export const LISTENING_RATES = [0.5, 0.7, 1, 1.25, 1.5, 2];
export const LISTENING_SUBMODES = ['bilingual', 'en', 'blind'];
export const LISTENING_SLEEP_MINUTES = [15, 30, 45];

// 中文按句末标点（。！？!?）拆句，保留收尾引号/括号。
export function splitZhSentences(text) {
  const src = String(text || '').replace(/\s+/g, ' ').trim();
  if (!src) return [];
  const out = [];
  let start = 0;
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (!/[。！？!?]/.test(ch)) continue;
    if ((ch === '!' || ch === '?') && src[i + 1] === ch) continue;
    let end = i + 1;
    while (end < src.length && /[”’」』）)】"]/.test(src[end])) end += 1;
    const piece = src.slice(start, end).trim();
    if (piece) out.push(piece);
    start = end;
  }
  const rest = src.slice(start).trim();
  if (rest) out.push(rest);
  return out;
}

// 把演讲正文按段拆成逐句脚本；中文能按句数一一对上时逐句配对，对不上则整段挂首句。
export function buildListeningScript(speech) {
  const out = [];
  const paras = Array.isArray(speech?.paragraphs) ? speech.paragraphs : [];
  paras.forEach((p, paraIdx) => {
    const en = String(p?.en || '').trim();
    const zh = String(p?.zh || '').trim();
    if (!en) return;
    const sents = splitSentences(en);
    const list = sents.length ? sents : [en];
    const zhSents = zh ? splitZhSentences(zh) : [];
    const aligned = zhSents.length === list.length;
    list.forEach((s, j) => {
      const zhPart = !zh ? '' : aligned ? zhSents[j] : j === 0 ? zh : '';
      out.push({
        idx: out.length,
        paraIdx,
        paraFirst: j === 0,
        en: s,
        zh: zhPart,
        hasZh: !!zhPart,
      });
    });
  });
  return out;
}

export function clampListeningIndex(idx, total) {
  if (!(total > 0)) return 0;
  const n = Math.trunc(Number(idx) || 0);
  return Math.max(0, Math.min(total - 1, n));
}

// 计算下一句：单句循环优先；AB 循环在 B 点回到 A 点；否则顺序下一句，末尾返回 null。
export function nextListeningIndex({ current = 0, total = 0, loopOne = false, abStart = null, abEnd = null } = {}) {
  if (!(total > 0)) return null;
  const cur = clampListeningIndex(current, total);
  if (loopOne) return cur;
  const a = Number.isInteger(abStart) ? abStart : null;
  const b = Number.isInteger(abEnd) ? abEnd : null;
  if (a !== null && b !== null && a >= 0 && b < total && a <= b) {
    if (cur >= b) return a;
    return cur + 1;
  }
  return cur + 1 < total ? cur + 1 : null;
}

export function sanitizeListeningProgress(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [id, val] of Object.entries(raw)) {
    if (!id || !val || typeof val !== 'object') continue;
    const total = Math.max(0, Math.trunc(Number(val.total) || 0));
    const idx = Math.max(0, Math.trunc(Number(val.idx) || 0));
    if (!total) continue;
    out[id] = { idx: Math.min(idx, total - 1), total };
  }
  return out;
}

export function sanitizeListeningDone(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [id, val] of Object.entries(raw)) {
    if (!id) continue;
    const ts = Number(val);
    if (Number.isFinite(ts) && ts > 0) out[id] = ts;
  }
  return out;
}

export function sleepRemainingMs(endsAt, now = Date.now()) {
  if (!Number.isFinite(Number(endsAt))) return 0;
  return Math.max(0, Number(endsAt) - now);
}

export function formatCountdown(ms) {
  const sec = Math.max(0, Math.ceil(Number(ms || 0) / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function listeningProgressText(progress) {
  if (!progress || !progress.total) return '';
  if (progress.done) return `已听完（共 ${progress.total} 句）`;
  if (progress.idx > 0) return `听到第 ${progress.idx + 1}/${progress.total} 句`;
  return '';
}
