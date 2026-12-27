import { audioStatsFromSamples, scoreAttempt } from './speech-score.mjs';

export function speechRecognitionSupported() {
  return typeof window !== 'undefined' && !!(window.SpeechRecognition || window.webkitSpeechRecognition);
}

export function recordingSupported() {
  return typeof navigator !== 'undefined'
    && !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia)
    && typeof MediaRecorder !== 'undefined';
}

export async function decodeAudioStats(blob) {
  if (!blob || !blob.size || typeof window === 'undefined') return null;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  let ctx = null;
  try {
    const arr = await blob.arrayBuffer();
    ctx = new AC();
    const buf = await ctx.decodeAudioData(arr);
    if (!buf || !buf.length || !buf.numberOfChannels) return null;
    let samples;
    if (buf.numberOfChannels === 1) {
      samples = buf.getChannelData(0);
    } else {
      const n = buf.length;
      samples = new Float32Array(n);
      for (let c = 0; c < buf.numberOfChannels; c += 1) {
        const data = buf.getChannelData(c);
        for (let i = 0; i < n; i += 1) samples[i] += data[i];
      }
      const ch = buf.numberOfChannels;
      for (let i = 0; i < n; i += 1) samples[i] /= ch;
    }
    return audioStatsFromSamples(samples, buf.sampleRate);
  } catch {
    return null;
  } finally {
    if (ctx) {
      try {
        await ctx.close();
      } catch {
        /* ignore */
      }
    }
  }
}

export function createScoreRecorder({
  expected = '',
  alternatives = null,
  mode = 'sentence',
  onStatus = () => {},
  onTranscript = () => {},
  onDone = () => {},
  onError = () => {},
} = {}) {
  let state = 'idle';
  let stream = null;
  let recorder = null;
  let chunks = [];
  let sr = null;
  let srSupported = false;
  let srError = null;
  let srFinal = '';
  let srInterim = '';
  let srEnded = false;
  let srEndResolve = null;
  let startAt = 0;
  let doneEmitted = false;

  function stopTracks() {
    if (!stream) return;
    try {
      stream.getTracks().forEach((t) => t.stop());
    } catch {
      /* ignore */
    }
    stream = null;
  }

  function clearSR() {
    if (!sr) return;
    const old = sr;
    sr = null;
    try {
      old.onresult = null;
      old.onerror = null;
      old.onend = null;
    } catch {
      /* ignore */
    }
    try {
      old.abort();
    } catch {
      /* ignore */
    }
  }

  function waitSREnd(ms = 900) {
    if (!sr || srEnded) return Promise.resolve();
    return new Promise((resolve) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        resolve();
      }, ms);
      srEndResolve = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      };
    });
  }

  function startSR() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      srSupported = false;
      return;
    }
    srSupported = true;
    srError = null;
    srFinal = '';
    srInterim = '';
    srEnded = false;
    srEndResolve = null;
    try {
      sr = new SR();
      sr.lang = 'en-US';
      sr.continuous = true;
      sr.interimResults = true;
      sr.maxAlternatives = 1;
      sr.onresult = (e) => {
        let finals = '';
        let interims = '';
        const results = (e && e.results) || [];
        for (let i = 0; i < results.length; i += 1) {
          const res = results[i];
          if (!res) continue;
          const txt = String((res[0] && res[0].transcript) || '').trim();
          if (!txt) continue;
          if (res.isFinal) finals += (finals ? ' ' : '') + txt;
          else interims += (interims ? ' ' : '') + txt;
        }
        srFinal = finals.trim();
        srInterim = interims.trim();
        const current = srFinal || srInterim;
        if (current) onTranscript({ text: current, final: srFinal, interim: srInterim });
      };
      sr.onerror = (e) => {
        srError = (e && e.error) || 'error';
      };
      sr.onend = () => {
        srEnded = true;
        if (srEndResolve) {
          const fn = srEndResolve;
          srEndResolve = null;
          fn();
        }
      };
      sr.start();
    } catch {
      srError = 'start-failed';
      sr = null;
    }
  }

  async function finish() {
    if (doneEmitted) return;
    doneEmitted = true;
    const rec = recorder;
    recorder = null;
    const type = (rec && rec.mimeType) || 'audio/webm';
    const blob = new Blob(chunks, { type });
    const durationMs = Math.max(1, Date.now() - startAt);
    if (sr && !srEnded) await waitSREnd(900);
    const currentSr = sr;
    sr = null;
    if (currentSr && !srEnded) {
      try {
        currentSr.abort();
      } catch {
        /* ignore */
      }
    }
    stopTracks();
    if (state === 'aborted') {
      onStatus('aborted');
      return;
    }
    const transcript = (srFinal || srInterim || '').trim();
    let srStatus;
    if (!srSupported) srStatus = 'unsupported';
    else if (transcript) srStatus = 'ok';
    else if (srError) srStatus = srError;
    else srStatus = 'empty';
    let audioStats = null;
    try {
      audioStats = await decodeAudioStats(blob);
    } catch {
      audioStats = null;
    }
    if (state === 'aborted') {
      onStatus('aborted');
      return;
    }
    const result = scoreAttempt({ expected, alternatives, transcript, srStatus, audio: audioStats, durationMs, mode });
    const url = URL.createObjectURL(blob);
    state = 'done';
    onStatus('done');
    onDone({ result, blob, url, durationMs, audioStats, transcript });
  }

  async function start() {
    if (state !== 'idle') return false;
    if (!recordingSupported()) {
      onError('unsupported', new Error('recording unsupported'));
      return false;
    }
    state = 'starting';
    onStatus('starting');
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (err) {
      if (state === 'starting') state = 'idle';
      onError('mic', err);
      return false;
    }
    if (state !== 'starting') {
      stopTracks();
      return false;
    }
    try {
      chunks = [];
      recorder = new MediaRecorder(stream);
    } catch (err) {
      stopTracks();
      state = 'idle';
      onError('recorder', err);
      return false;
    }
    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    };
    recorder.onstop = () => {
      void finish();
    };
    recorder.onerror = (e) => {
      try {
        recorder.onstop = null;
      } catch {
        /* ignore */
      }
      recorder = null;
      stopTracks();
      clearSR();
      state = 'idle';
      onError('recorder', (e && e.error) || e);
    };
    startAt = Date.now();
    try {
      recorder.start();
    } catch (err) {
      try {
        recorder.onstop = null;
      } catch {
        /* ignore */
      }
      recorder = null;
      stopTracks();
      state = 'idle';
      onError('recorder', err);
      return false;
    }
    state = 'recording';
    startSR();
    onStatus('recording');
    return true;
  }

  function stop() {
    if (state === 'starting') {
      abort();
      return;
    }
    if (state !== 'recording') return;
    state = 'processing';
    onStatus('processing');
    try {
      recorder.stop();
    } catch {
      void finish();
    }
    if (sr && !srEnded) {
      try {
        sr.stop();
      } catch {
        /* ignore */
      }
    }
  }

  function abort() {
    if (state === 'idle' || state === 'done' || state === 'aborted') return;
    const alreadyFinishing = doneEmitted;
    state = 'aborted';
    clearSR();
    const rec = recorder;
    recorder = null;
    if (rec) {
      try {
        rec.onstop = null;
        rec.ondataavailable = null;
        if (rec.state !== 'inactive') rec.stop();
      } catch {
        /* ignore */
      }
    }
    stopTracks();
    if (!alreadyFinishing) onStatus('aborted');
  }

  return {
    start,
    stop,
    abort,
    isRecording: () => state === 'recording',
    isBusy: () => state === 'starting' || state === 'recording' || state === 'processing',
    getState: () => state,
  };
}
