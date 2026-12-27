import { PRONUNCIATION_GROUPS } from './pronunciation-data.mjs';

const FRAME_MS = 30;
const PAUSE_MIN_MS = 350;

export function speechTokens(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[']/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
}

const PAIR_HINTS = new Map();
const WORD_GROUPS = new Map();
for (const group of PRONUNCIATION_GROUPS) {
  for (const pair of group.pairs || []) {
    const a = speechTokens(pair.a)[0] || '';
    const b = speechTokens(pair.b)[0] || '';
    if (!a || !b) continue;
    PAIR_HINTS.set(`${a}|${b}`, group);
    PAIR_HINTS.set(`${b}|${a}`, group);
    for (const w of [a, b]) {
      if (!WORD_GROUPS.has(w)) WORD_GROUPS.set(w, []);
      const arr = WORD_GROUPS.get(w);
      if (!arr.includes(group)) arr.push(group);
    }
  }
}

export function findGroupForPair(a, b) {
  const ta = speechTokens(a)[0] || '';
  const tb = speechTokens(b)[0] || '';
  if (!ta || !tb) return null;
  return PAIR_HINTS.get(`${ta}|${tb}`) || null;
}

export function findPronunciationHint(expected, heard) {
  const e = speechTokens(expected)[0] || '';
  const h = speechTokens(heard)[0] || '';
  if (e && h) {
    const pairGroup = PAIR_HINTS.get(`${e}|${h}`);
    if (pairGroup) return { kind: 'pair', groupId: pairGroup.id, title: pairGroup.title, tip: pairGroup.tip };
  }
  const groups = e ? WORD_GROUPS.get(e) || [] : [];
  if (groups.length) return { kind: 'word', groupId: groups[0].id, title: groups[0].title, tip: groups[0].tip };
  return null;
}

function tokenArray(value) {
  if (Array.isArray(value)) return value.map((w) => speechTokens(w)[0] || '').filter(Boolean);
  return speechTokens(value);
}

export function alignWords(expected, actual) {
  const a = tokenArray(expected);
  const b = tokenArray(actual);
  const n = a.length;
  const m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n; i >= 0; i -= 1) dp[i][m] = n - i;
  for (let j = m; j >= 0; j -= 1) dp[n][j] = m - j;
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      if (a[i] === b[j]) dp[i][j] = dp[i + 1][j + 1];
      else dp[i][j] = 1 + Math.min(dp[i + 1][j + 1], dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const ops = [];
  let i = 0;
  let j = 0;
  let matched = 0;
  let subs = 0;
  let missing = 0;
  let extra = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      ops.push({ type: 'ok', word: a[i] });
      matched += 1;
      i += 1;
      j += 1;
      continue;
    }
    const subCost = 1 + dp[i + 1][j + 1];
    const missCost = 1 + dp[i + 1][j];
    const extraCost = 1 + dp[i][j + 1];
    if (subCost <= missCost && subCost <= extraCost) {
      ops.push({ type: 'sub', word: a[i], heard: b[j] });
      subs += 1;
      i += 1;
      j += 1;
    } else if (missCost <= extraCost) {
      ops.push({ type: 'missing', word: a[i] });
      missing += 1;
      i += 1;
    } else {
      ops.push({ type: 'extra', heard: b[j] });
      extra += 1;
      j += 1;
    }
  }
  while (i < n) {
    ops.push({ type: 'missing', word: a[i] });
    missing += 1;
    i += 1;
  }
  while (j < m) {
    ops.push({ type: 'extra', heard: b[j] });
    extra += 1;
    j += 1;
  }
  return {
    ops,
    matched,
    subs,
    missing,
    extra,
    total: n,
    score: n === 0 ? 0 : Math.round((matched / n) * 100),
  };
}

const round1 = (x) => Math.round(x * 10) / 10;
const round3 = (x) => Math.round(x * 1000) / 1000;

function emptyAudioStats(durationMs = 0) {
  return {
    durationMs,
    hasSpeech: false,
    avgDb: -90,
    peakDb: -90,
    clippingRatio: 0,
    speechRatio: 0,
    activeMs: 0,
    voicedMs: 0,
    effectiveMs: 0,
    pauseCount: 0,
    pauseTotalMs: 0,
    longestPauseMs: 0,
    frameMs: FRAME_MS,
  };
}

export function audioStatsFromSamples(samples, sampleRate) {
  const sr = Number(sampleRate) || 0;
  const n = samples && Number.isFinite(samples.length) ? samples.length : 0;
  if (!sr || n <= 0) return emptyAudioStats(0);
  const frameLen = Math.max(1, Math.round((sr * FRAME_MS) / 1000));
  const rmsList = [];
  let clipped = 0;
  for (let start = 0; start < n; start += frameLen) {
    const end = Math.min(n, start + frameLen);
    let sum = 0;
    for (let k = start; k < end; k += 1) {
      const v = Number(samples[k]) || 0;
      sum += v * v;
      if (Math.abs(v) >= 0.98) clipped += 1;
    }
    rmsList.push(Math.sqrt(sum / (end - start)));
  }
  const dbs = rmsList.map((r) => 20 * Math.log10(r + 1e-9));
  const peakDb = Math.max(...dbs);
  const threshold = Math.max(-55, peakDb - 32);
  const voiced = dbs.map((db) => db > threshold);
  let first = -1;
  let last = -1;
  let voicedFrames = 0;
  for (let i = 0; i < voiced.length; i += 1) {
    if (!voiced[i]) continue;
    if (first < 0) first = i;
    last = i;
    voicedFrames += 1;
  }
  const durationMs = Math.round((n / sr) * 1000);
  const clippingRatio = clipped / n;
  if (first < 0) {
    return { ...emptyAudioStats(durationMs), peakDb: round1(peakDb), clippingRatio: round3(clippingRatio) };
  }
  let voicedPower = 0;
  for (let i = 0; i < voiced.length; i += 1) {
    if (voiced[i]) voicedPower += rmsList[i] * rmsList[i];
  }
  const avgDb = 20 * Math.log10(Math.sqrt(voicedPower / voicedFrames) + 1e-9);
  let pauseCount = 0;
  let pauseFrames = 0;
  let longestFrames = 0;
  let run = 0;
  for (let i = first; i <= last; i += 1) {
    if (voiced[i]) {
      if (run > 0) {
        const ms = run * FRAME_MS;
        if (ms >= PAUSE_MIN_MS) {
          pauseCount += 1;
          pauseFrames += run;
          longestFrames = Math.max(longestFrames, run);
        }
        run = 0;
      }
    } else {
      run += 1;
    }
  }
  const activeMs = (last - first + 1) * FRAME_MS;
  const voicedMs = voicedFrames * FRAME_MS;
  const pauseTotalMs = pauseFrames * FRAME_MS;
  const effectiveMs = Math.max(voicedMs, activeMs - pauseTotalMs);
  return {
    durationMs,
    hasSpeech: true,
    avgDb: round1(avgDb),
    peakDb: round1(peakDb),
    clippingRatio: round3(clippingRatio),
    speechRatio: round3(activeMs > 0 ? voicedMs / activeMs : 0),
    activeMs,
    voicedMs,
    effectiveMs,
    pauseCount,
    pauseTotalMs,
    longestPauseMs: longestFrames * FRAME_MS,
    frameMs: FRAME_MS,
  };
}

function srNoteFor(status) {
  switch (status) {
    case 'unsupported':
      return '当前浏览器不支持语音识别，本次只评了音量、语速和停顿，未评单词准确度。';
    case 'network':
      return '语音识别连不上浏览器在线服务，本次只评了音量、语速和停顿，未评单词准确度。';
    case 'not-allowed':
    case 'service-not-allowed':
      return '语音识别权限被拒绝，本次只评了音量、语速和停顿，未评单词准确度。';
    case 'no-speech':
      return '语音识别没有听到清晰人声，本次只评了音量、语速和停顿，未评单词准确度。';
    case 'aborted':
      return '语音识别被中断，本次只评了音量、语速和停顿，未评单词准确度。';
    case 'empty':
    case 'ok':
      return '语音识别没有返回文字，本次只评了音量、语速和停顿，未评单词准确度。';
    default:
      return `语音识别没成功（${status}），本次只评了音量、语速和停顿，未评单词准确度。`;
  }
}

function volumeEval(avgDb, clippingRatio) {
  if (clippingRatio > 0.03) {
    return { score: 35, msg: '音量过载或离麦克风太近，有破音风险，离远一点再试' };
  }
  if (avgDb < -42) {
    return { score: 35, msg: `音量偏小（平均 ${Math.round(avgDb)} dB），靠近麦克风或读大声一点` };
  }
  if (avgDb < -34) {
    return { score: 68, msg: `音量略小（平均 ${Math.round(avgDb)} dB），可以再大声一点` };
  }
  if (avgDb <= -6) {
    return { score: 100, msg: '', goodMsg: `音量充足清晰（平均 ${Math.round(avgDb)} dB）` };
  }
  if (avgDb <= 0) {
    return { score: 72, msg: `音量偏大（平均 ${Math.round(avgDb)} dB），稍微离远一点` };
  }
  return { score: 40, msg: '音量过大，有破音风险' };
}

function joinLimited(items, limit = 6) {
  if (items.length <= limit) return items.join('、');
  return `${items.slice(0, limit).join('、')} 等 ${items.length} 个`;
}

export function scoreAttempt({
  expected = '',
  alternatives = null,
  transcript = '',
  srStatus = 'ok',
  audio = null,
  durationMs = 0,
  mode = 'sentence',
} = {}) {
  const altList = Array.isArray(alternatives) && alternatives.length
    ? alternatives.map((x) => String(x || '').trim()).filter(Boolean)
    : null;
  const tTokens = speechTokens(transcript);
  const hasTranscript = tTokens.length > 0;
  const textScored = hasTranscript;

  let chosen = String(expected || '').trim();
  let chosenIndex = -1;
  let ops = [];
  let counts = { total: 0, matched: 0, subs: 0, missing: 0, extra: 0, score: 0 };
  let alternativeResults = null;
  if (textScored) {
    if (altList) {
      alternativeResults = altList.map((alt, idx) => ({ text: alt, index: idx, ...alignWords(alt, tTokens) }));
      let best = alternativeResults[0];
      for (const r of alternativeResults) {
        if (r.score > best.score || (r.score === best.score && r.extra < best.extra)) best = r;
      }
      chosen = best.text;
      chosenIndex = best.index;
      ops = best.ops;
      counts = { total: best.total, matched: best.matched, subs: best.subs, missing: best.missing, extra: best.extra, score: best.score };
    } else {
      const aligned = alignWords(chosen, tTokens);
      ops = aligned.ops;
      counts = { total: aligned.total, matched: aligned.matched, subs: aligned.subs, missing: aligned.missing, extra: aligned.extra, score: aligned.score };
    }
  }
  const expectedWords = altList ? 1 : speechTokens(chosen).length;
  const words = textScored ? counts.total : expectedWords;
  const accuracy = textScored ? counts.score : null;

  let a = audio && typeof audio === 'object' ? audio : null;
  if (a && !a.hasSpeech && hasTranscript) a = null;
  const audioScored = !!a;
  const noSpeech = !!(a && a.hasSpeech === false);

  const notes = [];
  let missingAudioNote = false;
  if (!textScored) {
    if (audioScored) notes.push(srNoteFor(srStatus));
    else notes.push(`${srNoteFor(srStatus).replace(/，本次.*$/, '')}，也没拿到音频波形，这次没有评分依据。`);
  } else if (!audioScored) {
    missingAudioNote = true;
  }

  let paceScore = null;
  let paceLevel = '';
  let paceMsg = '';
  let paceGoodMsg = '';
  let wpm = 0;
  const refMs = Math.max(450, Math.max(1, words) * 440);
  let effMs = 0;
  if (!noSpeech) {
    if (a && a.hasSpeech && a.effectiveMs > 0) effMs = a.effectiveMs;
    else if (!a && textScored && durationMs > 0) effMs = durationMs;
  }
  if (noSpeech) {
    paceScore = 0;
  } else if (effMs > 0) {
    const ratio = effMs / refMs;
    const goodMin = words === 1 ? 0.45 : 0.72;
    const goodMax = words === 1 ? 2.2 : 1.55;
    if (ratio < goodMin * 0.65) {
      paceLevel = 'very-fast';
      paceScore = 40;
    } else if (ratio < goodMin) {
      paceLevel = 'fast';
      paceScore = 68;
    } else if (ratio > goodMax * 1.55) {
      paceLevel = 'very-slow';
      paceScore = 40;
    } else if (ratio > goodMax) {
      paceLevel = 'slow';
      paceScore = 68;
    } else {
      paceLevel = 'good';
      paceScore = 100;
    }
    wpm = words >= 2 ? Math.round(words / (effMs / 60000)) : 0;
    const sec1 = (effMs / 1000).toFixed(1);
    const ref1 = (refMs / 1000).toFixed(1);
    if (paceLevel === 'good') {
      paceGoodMsg = words === 1
        ? `这个词的时长合适（约 ${sec1} 秒）`
        : `语速适中（约 ${wpm} 词/分钟）`;
    } else if (paceLevel === 'fast' || paceLevel === 'very-fast') {
      const word = paceLevel === 'very-fast' ? '太快' : '偏快';
      paceMsg = words === 1
        ? `读得${word}（用时约 ${sec1} 秒，正常约 ${((refMs * goodMin) / 1000).toFixed(1)}–${((refMs * goodMax) / 1000).toFixed(1)} 秒）`
        : `语速${word}（约 ${wpm} 词/分钟，建议 90–170；预计约 ${ref1} 秒，你用了 ${sec1} 秒）`;
    } else {
      const word = paceLevel === 'very-slow' ? '太慢' : '偏慢';
      paceMsg = words === 1
        ? `读得${word}（用时约 ${sec1} 秒，正常约 ${((refMs * goodMin) / 1000).toFixed(1)}–${((refMs * goodMax) / 1000).toFixed(1)} 秒）`
        : `语速${word}（约 ${wpm} 词/分钟，建议 90–170；预计约 ${ref1} 秒，你用了 ${sec1} 秒）`;
    }
  }

  let pauseScore = null;
  let pauseMsg = '';
  let pauseGoodMsg = '';
  if (noSpeech) {
    pauseScore = 0;
  } else if (a && a.hasSpeech) {
    const allowed = words >= 2 ? Math.floor(words / 6) : 0;
    if (a.pauseCount > allowed) {
      pauseScore = Math.max(35, 100 - (a.pauseCount - allowed) * 25);
      pauseMsg = `停顿偏多（${a.pauseCount} 次明显停顿，最长约 ${(a.longestPauseMs / 1000).toFixed(1)} 秒）`;
    } else {
      pauseScore = 100;
      if (words >= 2) pauseGoodMsg = '停顿自然，没有明显卡顿';
    }
  }

  let flowScore = null;
  let flowMsg = '';
  let flowGoodMsg = '';
  if (noSpeech) {
    flowScore = 0;
  } else if (a && a.hasSpeech) {
    const r = a.speechRatio;
    if (r < 0.25) flowScore = 45;
    else if (r < 0.4) flowScore = words === 1 ? 78 : 72;
    else if (r < 0.55) flowScore = words === 1 ? 100 : 88;
    else flowScore = 100;
    if (flowScore < 88) {
      flowMsg = `声音有点断（有效发声只占 ${Math.round(r * 100)}%），尽量连贯地读出来`;
    } else if (words >= 2 && flowScore === 100 && !pauseGoodMsg) {
      flowGoodMsg = '发声连贯';
    }
  }

  let fluency = null;
  if (noSpeech) fluency = 0;
  else if (a && a.hasSpeech && paceScore != null) fluency = Math.round(paceScore * 0.5 + pauseScore * 0.3 + flowScore * 0.2);
  else if (paceScore != null) fluency = paceScore;

  let volume = null;
  let volumeMsg = '';
  let volumeGoodMsg = '';
  if (noSpeech) {
    volume = 0;
  } else if (a && a.hasSpeech) {
    const v = volumeEval(a.avgDb, a.clippingRatio);
    volume = v.score;
    volumeMsg = v.msg;
    volumeGoodMsg = v.goodMsg || '';
  }

  const weighted = [];
  if (accuracy != null) weighted.push({ score: accuracy, weight: 0.55 });
  if (fluency != null) weighted.push({ score: fluency, weight: accuracy != null ? 0.30 : 0.60 });
  if (volume != null) weighted.push({ score: volume, weight: accuracy != null ? 0.15 : 0.40 });
  let total = 0;
  if (weighted.length) {
    const wsum = weighted.reduce((sum, p) => sum + p.weight, 0);
    total = Math.round(weighted.reduce((sum, p) => sum + p.score * p.weight, 0) / wsum);
  }
  if (noSpeech) total = 0;

  const good = [];
  const bad = [];
  if (textScored) {
    const exact = counts.score === 100 && counts.extra === 0;
    if (altList) {
      if (exact) good.push(`听起来就是 ${chosen}，这一组词区分得很清楚`);
      else if (accuracy >= 80) good.push(`很接近 ${chosen}，大部分音没有跑偏`);
      else {
        const pairGroup = findGroupForPair(altList[0], altList[1]);
        bad.push(`听起来不像 ${altList.join(' 或 ')}${transcript.trim() ? `（识别为 “${transcript.trim()}”）` : ''}；这组考的是 ${altList[0]} / ${altList[1]} 的区分${pairGroup ? `：${pairGroup.tip}` : ''}`);
      }
      if (exact && counts.extra > 0) {
        bad.push(`多读了：${ops.filter((o) => o.type === 'extra').map((o) => o.heard).join('、')}`);
      }
    } else {
      if (exact) {
        good.push(words === 1 ? `单词读对了（${chosen}）` : `全部 ${words} 个词都读对了，和原文完全一致`);
      } else if (accuracy >= 80) {
        good.push(`大部分词读准了（命中 ${counts.matched}/${counts.total} 个词）`);
      } else if (counts.matched > 0) {
        const okWords = ops.filter((o) => o.type === 'ok').map((o) => o.word);
        good.push(`读对了 ${counts.matched} 个词：${joinLimited(okWords, 4)}`);
      }
      const subs = ops.filter((o) => o.type === 'sub');
      if (subs.length) {
        const pieces = subs.slice(0, 6).map((o) => {
          const hint = findPronunciationHint(o.word, o.heard);
          return `${o.word} 被识别成 ${o.heard}${hint && hint.kind === 'pair' ? `（容易和 ${hint.title} 混淆，可去发音诊所练这组）` : ''}`;
        });
        if (subs.length > 6) pieces.push(`等 ${subs.length} 处`);
        bad.push(`听错/读错：${pieces.join('；')}`);
      }
      const miss = ops.filter((o) => o.type === 'missing');
      if (miss.length) {
        const missWords = miss.map((o) => o.word);
        const hintBits = [];
        for (const w of missWords) {
          const hint = findPronunciationHint(w, '');
          if (hint) hintBits.push(`${w} 在「${hint.title}」`);
        }
        bad.push(`漏读或没听清：${joinLimited(missWords)}${hintBits.length ? `（${hintBits.join('，')}）` : ''}`);
      }
      const extraOps = ops.filter((o) => o.type === 'extra');
      if (extraOps.length) bad.push(`多读了：${joinLimited(extraOps.map((o) => o.heard))}`);
    }
  } else if (srStatus === 'ok' && a && a.hasSpeech) {
    bad.push('语音识别没听清内容，试着靠近麦克风、读大声一点再试');
  }
  if (paceGoodMsg) good.push(paceGoodMsg);
  if (pauseGoodMsg) good.push(pauseGoodMsg);
  if (flowGoodMsg) good.push(flowGoodMsg);
  if (volumeGoodMsg) good.push(volumeGoodMsg);
  if (noSpeech) bad.push('没有检测到清晰人声，检查麦克风、靠近一点再读一次');
  else {
    if (paceMsg) bad.push(paceMsg);
    if (pauseMsg) bad.push(pauseMsg);
    if (flowMsg) bad.push(flowMsg);
    if (volumeMsg) bad.push(volumeMsg);
  }

  if (missingAudioNote) {
    notes.push(`这次没拿到可用的录音波形（可能浏览器不支持解码，或录音里没有人声），只评了文字准确度${paceScore != null ? '和估算语速' : ''}，未评音量和停顿。`);
  }

  let headline;
  if (noSpeech && !textScored) headline = '没听到清晰人声';
  else if (total >= 90) headline = '非常棒';
  else if (total >= 75) headline = '不错，继续练';
  else if (total >= 60) headline = '还可以，有提升空间';
  else headline = '再试一次会更好';

  return {
    mode,
    expected: String(expected || '').trim(),
    alternatives: altList,
    chosen,
    chosenIndex,
    alternativeResults,
    transcript: String(transcript || '').trim(),
    ops,
    counts,
    total,
    headline,
    breakdown: { accuracy, fluency, volume },
    accuracy,
    fluency,
    volume,
    textScored,
    audioScored,
    noSpeech,
    wpm,
    durationMs,
    audio: a,
    good,
    bad,
    notes,
  };
}
