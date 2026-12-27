import test from 'node:test';
import assert from 'node:assert/strict';
import {
  speechTokens,
  alignWords,
  findPronunciationHint,
  findGroupForPair,
  audioStatsFromSamples,
  scoreAttempt,
} from '../public/speech-score.mjs';

const SR = 16000;

function tone(sec, amp = 0.2) {
  return new Float32Array(Math.round(sec * SR)).fill(amp);
}

function silence(sec) {
  return new Float32Array(Math.round(sec * SR));
}

function concat(...parts) {
  const total = parts.reduce((sum, p) => sum + p.length, 0);
  const out = new Float32Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

function statsFor(...parts) {
  return audioStatsFromSamples(concat(...parts), SR);
}

test('speechTokens lowercases and strips punctuation and apostrophes', () => {
  assert.deepEqual(speechTokens("Don't stop, Mr. Smith's!"), ['dont', 'stop', 'mr', 'smiths']);
  assert.deepEqual(speechTokens('  Hello   world  '), ['hello', 'world']);
  assert.deepEqual(speechTokens(''), []);
  assert.deepEqual(speechTokens("It’s fine."), ['its', 'fine']);
});

test('alignWords exact match scores 100', () => {
  const r = alignWords('I think so', 'i think so');
  assert.equal(r.matched, 3);
  assert.equal(r.subs, 0);
  assert.equal(r.missing, 0);
  assert.equal(r.extra, 0);
  assert.equal(r.score, 100);
  assert.deepEqual(r.ops.map((o) => o.type), ['ok', 'ok', 'ok']);
});

test('alignWords detects substitution', () => {
  const r = alignWords('I think so', 'i sink so');
  assert.equal(r.matched, 2);
  assert.equal(r.subs, 1);
  assert.equal(r.score, 67);
  const sub = r.ops.find((o) => o.type === 'sub');
  assert.equal(sub.word, 'think');
  assert.equal(sub.heard, 'sink');
});

test('alignWords detects missing and extra words', () => {
  const miss = alignWords('the quick brown fox', 'the brown fox');
  assert.equal(miss.missing, 1);
  assert.equal(miss.matched, 3);
  assert.equal(miss.score, 75);
  assert.equal(miss.ops.find((o) => o.type === 'missing').word, 'quick');

  const extra = alignWords('hello world', 'hello big world');
  assert.equal(extra.extra, 1);
  assert.equal(extra.matched, 2);
  assert.equal(extra.score, 100);
  assert.equal(extra.ops.find((o) => o.type === 'extra').heard, 'big');
});

test('alignWords handles empty actual', () => {
  const r = alignWords('one two', '');
  assert.equal(r.matched, 0);
  assert.equal(r.missing, 2);
  assert.equal(r.score, 0);
});

test('pronunciation hints resolve from clinic groups', () => {
  const pair = findPronunciationHint('think', 'sink');
  assert.ok(pair);
  assert.equal(pair.kind, 'pair');
  assert.equal(pair.groupId, 'th-s');
  assert.ok(pair.tip.includes('θ'));

  const word = findPronunciationHint('think', 'banana');
  assert.ok(word);
  assert.equal(word.kind, 'word');
  assert.equal(word.groupId, 'th-s');

  assert.equal(findPronunciationHint('banana', 'apple'), null);
  assert.ok(findGroupForPair('sink', 'think'));
  assert.equal(findGroupForPair('banana', 'apple'), null);
});

test('audioStatsFromSamples returns no speech for silence', () => {
  const s = audioStatsFromSamples(silence(1), SR);
  assert.equal(s.hasSpeech, false);
  assert.equal(s.durationMs, 1000);
  assert.equal(s.voicedMs, 0);
  assert.equal(s.pauseCount, 0);
});

test('audioStatsFromSamples measures steady speech', () => {
  const s = audioStatsFromSamples(tone(1, 0.3), SR);
  assert.equal(s.hasSpeech, true);
  assert.ok(s.avgDb > -12 && s.avgDb < -9);
  assert.equal(s.pauseCount, 0);
  assert.equal(s.pauseTotalMs, 0);
  assert.equal(s.speechRatio, 1);
  assert.equal(s.clippingRatio, 0);
  assert.ok(s.activeMs >= 990 && s.activeMs <= 1020);
  assert.ok(s.effectiveMs >= 960);
});

test('audioStatsFromSamples detects a pause between speech', () => {
  const s = statsFor(tone(0.5, 0.3), silence(0.5), tone(0.5, 0.3));
  assert.equal(s.hasSpeech, true);
  assert.equal(s.pauseCount, 1);
  assert.ok(s.longestPauseMs >= 450 && s.longestPauseMs <= 540);
  assert.ok(s.pauseTotalMs >= 450 && s.pauseTotalMs <= 540);
  assert.ok(s.speechRatio > 0.6 && s.speechRatio < 0.72);
  assert.ok(s.effectiveMs <= s.activeMs - s.pauseTotalMs + 1);
});

test('audioStatsFromSamples flags clipping', () => {
  const s = audioStatsFromSamples(tone(0.5, 1), SR);
  assert.equal(s.hasSpeech, true);
  assert.ok(s.clippingRatio > 0.03);
});

test('scoreAttempt gives top marks for exact clear speech', () => {
  const dummy = statsFor(tone(1.4, 0.2));
  const a = statsFor(tone(1.4, 0.2));
  assert.ok(dummy.hasSpeech);
  const r = scoreAttempt({
    expected: 'I think so',
    transcript: 'I think so',
    srStatus: 'ok',
    audio: a,
    durationMs: 1400,
  });
  assert.equal(r.textScored, true);
  assert.equal(r.audioScored, true);
  assert.equal(r.accuracy, 100);
  assert.equal(r.fluency, 100);
  assert.equal(r.volume, 100);
  assert.equal(r.total, 100);
  assert.equal(r.headline, '非常棒');
  assert.equal(r.bad.length, 0);
  assert.ok(r.good.some((g) => g.includes('全部 3 个词都读对了')));
  assert.ok(r.good.some((g) => g.includes('语速适中')));
  assert.equal(r.notes.length, 0);
});

test('scoreAttempt reports substitution with clinic hint', () => {
  const r = scoreAttempt({
    expected: 'I think so',
    transcript: 'I sink so',
    srStatus: 'ok',
    audio: statsFor(tone(1.4, 0.2)),
    durationMs: 1400,
  });
  assert.equal(r.accuracy, 67);
  assert.ok(r.bad.some((b) => b.includes('听错/读错') && b.includes('think 被识别成 sink') && b.includes('发音诊所')));
  assert.ok(r.total < 100);
});

test('scoreAttempt reports missing and extra words', () => {
  const miss = scoreAttempt({
    expected: 'the quick brown fox',
    transcript: 'the brown fox',
    srStatus: 'ok',
    audio: statsFor(tone(1.8, 0.2)),
    durationMs: 1800,
  });
  assert.ok(miss.bad.some((b) => b.includes('漏读或没听清') && b.includes('quick')));
  assert.equal(miss.accuracy, 75);

  const extra = scoreAttempt({
    expected: 'hello world',
    transcript: 'hello big world',
    srStatus: 'ok',
    audio: statsFor(tone(1.2, 0.2)),
    durationMs: 1200,
  });
  assert.ok(extra.bad.some((b) => b.includes('多读了') && b.includes('big')));
  assert.equal(extra.accuracy, 100);
});

test('scoreAttempt picks best alternative for minimal pairs', () => {
  const ok = scoreAttempt({
    expected: 'think',
    alternatives: ['think', 'sink'],
    transcript: 'sink',
    srStatus: 'ok',
    audio: statsFor(tone(0.6, 0.2)),
    durationMs: 600,
  });
  assert.equal(ok.chosen, 'sink');
  assert.equal(ok.chosenIndex, 1);
  assert.equal(ok.accuracy, 100);
  assert.equal(ok.counts.total, 1);
  assert.ok(ok.good.some((g) => g.includes('听起来就是 sink')));
  assert.equal(ok.bad.length, 0);

  const wrong = scoreAttempt({
    expected: 'think',
    alternatives: ['think', 'sink'],
    transcript: 'banana',
    srStatus: 'ok',
    audio: statsFor(tone(0.6, 0.2)),
    durationMs: 600,
  });
  assert.equal(wrong.accuracy, 0);
  assert.ok(wrong.bad.some((b) => b.includes('听起来不像 think 或 sink') && b.includes('这组考的是 think / sink 的区分')));
  assert.ok(wrong.total < 60);
});

test('scoreAttempt falls back to audio-only when SR unsupported', () => {
  const r = scoreAttempt({
    expected: 'I think so',
    transcript: '',
    srStatus: 'unsupported',
    audio: statsFor(tone(1.4, 0.2)),
    durationMs: 1400,
  });
  assert.equal(r.textScored, false);
  assert.equal(r.accuracy, null);
  assert.equal(r.audioScored, true);
  assert.ok(r.fluency != null && r.fluency > 80);
  assert.equal(r.volume, 100);
  assert.ok(r.total > 80);
  assert.ok(r.notes.some((n) => n.includes('当前浏览器不支持语音识别') && n.includes('未评单词准确度')));
  assert.ok(r.good.length > 0);
});

test('scoreAttempt explains SR network failure', () => {
  const r = scoreAttempt({
    expected: 'I think so',
    transcript: '',
    srStatus: 'network',
    audio: statsFor(tone(1.4, 0.2)),
    durationMs: 1400,
  });
  assert.equal(r.accuracy, null);
  assert.ok(r.notes.some((n) => n.includes('连不上浏览器在线服务')));
});

test('scoreAttempt returns zero without audio or transcript', () => {
  const r = scoreAttempt({
    expected: 'I think so',
    transcript: '',
    srStatus: 'unsupported',
    audio: null,
    durationMs: 1200,
  });
  assert.equal(r.total, 0);
  assert.equal(r.textScored, false);
  assert.equal(r.audioScored, false);
  assert.equal(r.accuracy, null);
  assert.ok(r.notes.some((n) => n.includes('这次没有评分依据')));
});

test('scoreAttempt reports no speech when audio is silent', () => {
  const r = scoreAttempt({
    expected: 'I think so',
    transcript: '',
    srStatus: 'no-speech',
    audio: statsFor(silence(1.2)),
    durationMs: 1200,
  });
  assert.equal(r.noSpeech, true);
  assert.equal(r.total, 0);
  assert.equal(r.headline, '没听到清晰人声');
  assert.ok(r.bad.some((b) => b.includes('没有检测到清晰人声')));
  assert.ok(r.notes.some((n) => n.includes('没有听到清晰人声')));
});

test('scoreAttempt keeps text score when audio decode is unavailable', () => {
  const r = scoreAttempt({
    expected: 'I think so',
    transcript: 'I think so',
    srStatus: 'ok',
    audio: null,
    durationMs: 1400,
  });
  assert.equal(r.accuracy, 100);
  assert.equal(r.audioScored, false);
  assert.equal(r.volume, null);
  assert.ok(r.fluency != null);
  assert.ok(r.notes.some((n) => n.includes('没拿到可用的录音波形') && n.includes('未评音量和停顿')));
});

test('scoreAttempt penalizes quiet recording and explains how to fix', () => {
  const r = scoreAttempt({
    expected: 'I think so',
    transcript: 'I think so',
    srStatus: 'ok',
    audio: statsFor(tone(1.4, 0.005)),
    durationMs: 1400,
  });
  assert.equal(r.volume, 35);
  assert.ok(r.bad.some((b) => b.includes('音量偏小')));
  assert.ok(r.total < 95);
});

test('scoreAttempt penalizes clipping', () => {
  const r = scoreAttempt({
    expected: 'I think so',
    transcript: 'I think so',
    srStatus: 'ok',
    audio: statsFor(tone(1.4, 1)),
    durationMs: 1400,
  });
  assert.equal(r.volume, 35);
  assert.ok(r.bad.some((b) => b.includes('破音')));
});

test('scoreAttempt flags too many pauses', () => {
  const audio = statsFor(tone(0.4, 0.25), silence(0.5), tone(0.4, 0.25), silence(0.5), tone(0.4, 0.25));
  const r = scoreAttempt({
    expected: 'hello world',
    transcript: 'hello world',
    srStatus: 'ok',
    audio,
    durationMs: 2200,
  });
  assert.equal(audio.pauseCount, 2);
  assert.ok(r.bad.some((b) => b.includes('停顿偏多') && b.includes('2 次明显停顿')));
  assert.ok(r.fluency < 100);
});

test('scoreAttempt flags too-fast speech', () => {
  const r = scoreAttempt({
    expected: 'I think this is great',
    transcript: 'I think this is great',
    srStatus: 'ok',
    audio: statsFor(tone(0.5, 0.2)),
    durationMs: 500,
  });
  assert.ok(r.bad.some((b) => b.includes('语速') && (b.includes('太快') || b.includes('偏快'))));
  assert.ok(r.fluency < 100);
});

test('scoreAttempt flags too-slow speech', () => {
  const r = scoreAttempt({
    expected: 'I think this is great',
    transcript: 'I think this is great',
    srStatus: 'ok',
    audio: statsFor(tone(8, 0.2)),
    durationMs: 8000,
  });
  assert.ok(r.bad.some((b) => b.includes('语速') && (b.includes('太慢') || b.includes('偏慢'))));
  assert.ok(r.fluency < 100);
});
