const ABBREV = new Set([
  'mr', 'mrs', 'ms', 'dr', 'prof', 'st', 'sr', 'jr', 'rev', 'hon', 'gen', 'col', 'lt', 'sgt', 'capt',
  'vs', 'etc', 'eg', 'ie', 'al', 'approx', 'dept', 'est', 'fig', 'op', 'pp', 'vol', 'gov', 'sen',
  'rep', 'pres', 'supt', 'mt', 'ft', 'in', 'oz', 'lb', 'lbs', 'a.m', 'p.m', 'u.s', 'u.s.a', 'u.k', 'u.n',
]);

export function countWords(text) {
  return String(text || '').trim().split(/\s+/).filter((w) => /[A-Za-z0-9]/.test(w)).length;
}

export function splitSentences(text) {
  const src = String(text || '').replace(/\s+/g, ' ').trim();
  if (!src) return [];
  const out = [];
  let start = 0;
  const isDigit = (c) => c >= '0' && c <= '9';
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (ch !== '.' && ch !== '!' && ch !== '?') continue;
    if (ch === '.' && isDigit(src[i - 1] || '') && isDigit(src[i + 1] || '')) continue;
    if (ch === '.' && src[i - 1] === '.') continue;
    let end = i + 1;
    while (end < src.length && /["'”’)\]]/.test(src[end])) end += 1;
    if (end < src.length && !/\s/.test(src[end])) continue;
    if (ch === '.' && src[i + 1] === '.') {
      let j = i;
      while (src[j + 1] === '.') j += 1;
      i = j - 1;
      if (i + 1 < src.length && !/\s/.test(src[i + 1])) continue;
      end = i + 1;
      while (end < src.length && /["'”’)\]]/.test(src[end])) end += 1;
    }
    if (ch === '.') {
      const before = src.slice(Math.max(0, i - 16), i);
      const m = before.match(/(?:^|[\s"'(\[])([A-Za-z][A-Za-z.]*)$/);
      const token = m ? m[1].toLowerCase() : '';
      if (token && ABBREV.has(token)) continue;
      if (/^[A-Za-z]$/.test(m ? m[1] : '')) continue;
      if (/^(?:[a-z]\.){2,}[a-z]?\.?$/.test(token)) continue;
    }
    const piece = src.slice(start, end).trim();
    if (piece && /[A-Za-z0-9]/.test(piece)) out.push(piece);
    start = end;
    while (start < src.length && /\s/.test(src[start])) start += 1;
    if (start < src.length) i = start - 1;
  }
  const rest = src.slice(start).trim();
  if (rest && /[A-Za-z0-9]/.test(rest)) out.push(rest);
  return out;
}

export function estimateLevel(text) {
  const sentences = splitSentences(text);
  if (!sentences.length) return 1;
  const avg = sentences.reduce((sum, s) => sum + countWords(s), 0) / sentences.length;
  if (avg >= 20) return 3;
  if (avg >= 12) return 2;
  return 1;
}

export function tokenizeForLookup(text) {
  const parts = [];
  const re = /([A-Za-z]+(?:[’'][A-Za-z]+)*)|([^A-Za-z]+)/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    if (m[1]) parts.push({ text: m[1], word: true, key: lookupKey(m[1]) });
    else parts.push({ text: m[2], word: false });
  }
  return parts;
}

export function lookupKey(word) {
  return String(word || '').toLowerCase().replace(/[’]/g, "'").replace(/^[^a-z]+|[^a-z]+$/g, '');
}

export function lookupCandidates(word) {
  const key = lookupKey(word);
  const out = new Set();
  if (!key) return [];
  out.add(key);
  if (key.includes("'")) {
    const base = key.replace(/'(s|re|ve|ll|d|m|t)$/u, '');
    if (base) out.add(base);
    if (key.endsWith("n't")) out.add(key.slice(0, -3));
  }
  if (key.endsWith('ies') && key.length > 4) out.add(`${key.slice(0, -3)}y`);
  if (key.endsWith('es') && key.length > 3) out.add(key.slice(0, -2));
  if (key.endsWith('s') && !key.endsWith('ss') && key.length > 2) out.add(key.slice(0, -1));
  if (key.endsWith('ed') && key.length > 3) {
    const stem = key.slice(0, -2);
    out.add(stem);
    out.add(key.slice(0, -1));
    if (/([b-df-hj-np-tv-z])\1$/.test(stem)) out.add(stem.slice(0, -1));
  }
  if (key.endsWith('ing') && key.length > 4) {
    const stem = key.slice(0, -3);
    out.add(stem);
    out.add(`${stem}e`);
    if (/([b-df-hj-np-tv-z])\1$/.test(stem)) out.add(stem.slice(0, -1));
  }
  return [...out];
}
