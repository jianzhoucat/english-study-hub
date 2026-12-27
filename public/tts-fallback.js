/* 语音朗读门面（必须在 app.js 之前同步加载）
 *
 * 手机浏览器大多没有 Web Speech API，导致「当前浏览器不支持语音合成」。
 * 这里在 window 上放一个 speechSynthesis 门面：
 *   - 浏览器自带朗读可用时，照旧走原生（桌面端零延迟、离线）
 *   - 不可用时，自动改用服务端的 /api/tts（macOS say 合成好的 m4a）播放
 * app.js 只认 speak / cancel / getVoices / onvoiceschanged，无需改动。
 *
 * URL 参数：?tts=net 强制走服务器语音；?tts=native 强制走浏览器朗读。
 */
(function () {
  'use strict';
  if (window.__ttsFacadeInstalled) return;
  window.__ttsFacadeInstalled = true;

  var NativeSynth = window.speechSynthesis;
  var NativeUtt = window.SpeechSynthesisUtterance;
  var NATIVE_OK = !!(NativeSynth && NativeUtt && typeof NativeSynth.speak === 'function');

  var params = new URLSearchParams(window.location.search || '');
  var force = (params.get('tts') || '').toLowerCase();

  var NET_VOICES = [
    { voiceURI: 'tts-net:en-US', name: 'Samantha（服务器语音）', lang: 'en-US', localService: false, default: true },
    { voiceURI: 'tts-net:zh-CN', name: 'Tingting（服务器语音）', lang: 'zh-CN', localService: false, default: false },
  ];

  var mode = force === 'net' ? 'net' : NATIVE_OK ? 'native' : 'net';
  var voicesChangedHandler = null;

  /* ---------------- 自定义 Utterance（只承载参数与回调） ---------------- */

  function Utt(text) {
    this.text = text == null ? '' : String(text);
    this.lang = '';
    this.voice = null;
    this.rate = 1;
    this.pitch = 1;
    this.volume = 1;
    this.onstart = null;
    this.onend = null;
    this.onerror = null;
    this.onboundary = null;
    this.onmark = null;
    this.onpause = null;
    this.onresume = null;
    this._listeners = null;
  }
  Utt.prototype.addEventListener = function (type, fn) {
    if (!this._listeners) this._listeners = {};
    (this._listeners[type] = this._listeners[type] || []).push(fn);
  };
  Utt.prototype.removeEventListener = function (type, fn) {
    var list = this._listeners && this._listeners[type];
    if (!list) return;
    var i = list.indexOf(fn);
    if (i >= 0) list.splice(i, 1);
  };
  Utt.prototype.dispatchEvent = function (ev) {
    fire(this, (ev && ev.type) || '', ev);
    return true;
  };

  function fire(u, type, payload) {
    var ev = payload || { type: type, target: u };
    var handler = u['on' + type];
    if (typeof handler === 'function') {
      try { handler(ev); } catch (e) { /* 回调异常不影响播放 */ }
    }
    var list = u._listeners && u._listeners[type];
    if (list && list.length) {
      list.slice().forEach(function (fn) {
        try { fn(ev); } catch (e) { /* 同上 */ }
      });
    }
  }

  /* ---------------- 轻量提示（不依赖 app.js 的 toast） ---------------- */

  var notifyTimer = null;
  function notify(text) {
    try {
      var old = document.getElementById('tts-fallback-tip');
      if (old && old.parentNode) old.parentNode.removeChild(old);
      var box = document.createElement('div');
      box.id = 'tts-fallback-tip';
      box.setAttribute('role', 'status');
      box.textContent = text;
      box.style.cssText = 'position:fixed;left:50%;bottom:92px;transform:translateX(-50%);' +
        'max-width:84vw;padding:10px 16px;border-radius:12px;background:rgba(30,34,40,.94);' +
        'color:#fff;font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;' +
        'z-index:99999;box-shadow:0 8px 24px rgba(0,0,0,.25);text-align:center;pointer-events:none';
      (document.body || document.documentElement).appendChild(box);
      clearTimeout(notifyTimer);
      notifyTimer = setTimeout(function () {
        if (box.parentNode) box.parentNode.removeChild(box);
      }, 3600);
    } catch (e) { /* 提示失败无所谓 */ }
  }

  /* ---------------- 服务端语音 ---------------- */

  var serverOk = null; // null 未知 / true / false
  var serverCheck = null;
  var serverRetryAt = 0; // 连不上时，隔几秒允许再试，避免一次失败就永久判死

  function checkServer(force) {
    var now = Date.now();
    if (!force) {
      if (serverOk === true) return Promise.resolve(true);
      if (serverOk === false && now < serverRetryAt) return Promise.resolve(false);
    }
    if (serverCheck) return serverCheck;
    serverCheck = fetch('/api/tts/health', { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) {
        serverOk = !!(j && j.ok);
      })
      .catch(function () {
        serverOk = false;
      })
      .then(function () {
        if (!serverOk) serverRetryAt = Date.now() + 3000;
        serverCheck = null;
        return serverOk === true;
      });
    return serverCheck;
  }

  function langOf(u) {
    var raw = (u.voice && u.voice.lang) || u.lang || 'en';
    return /^zh/i.test(String(raw)) ? 'zh' : 'en';
  }

  function ttsUrl(u) {
    var rate = Number(u.rate);
    if (!isFinite(rate) || rate <= 0) rate = 1;
    rate = Math.min(1.6, Math.max(0.5, rate));
    var qs = new URLSearchParams();
    qs.set('text', u.text);
    qs.set('lang', langOf(u));
    qs.set('rate', String(rate));
    return '/api/tts?' + qs.toString();
  }

  // 单例 Audio：iOS 上同一个元素更不容易被判为「未经用户允许的播放」
  var sharedAudio = null;
  var audioUnlocked = false;

  function getAudio() {
    if (!sharedAudio) {
      sharedAudio = new Audio();
      sharedAudio.preload = 'auto';
    }
    return sharedAudio;
  }

  var SILENT =
    'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=';

  function unlockAudio() {
    if (!audioUnlocked) {
      audioUnlocked = true;
      try {
        var a = getAudio();
        a.src = SILENT;
        a.volume = 0;
        a.play().then(function () { a.pause(); }).catch(function () {});
      } catch (e) { /* 忽略 */ }
    }
    checkServer();
  }
  document.addEventListener('touchstart', unlockAudio, { passive: true });
  document.addEventListener('mousedown', unlockAudio, { passive: true });
  document.addEventListener('keydown', unlockAudio);

  // 切回前台 / 网络恢复时重新探测，避免一次连不上就再也播不了
  window.addEventListener('online', function () { checkServer(true); });
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) checkServer();
  });

  var net = {
    queue: [],
    current: null,
    gen: 0,
  };

  function hardStop() {
    var a = sharedAudio;
    if (!a) return;
    try {
      a.onended = null;
      a.onerror = null;
      a.onplaying = null;
      a.pause();
      a.removeAttribute('src');
      a.load();
    } catch (e) { /* 忽略 */ }
  }

  function abortQueue() {
    net.gen += 1;
    net.queue.length = 0;
    var had = net.current;
    net.current = null;
    if (had) hardStop();
  }

  function pump() {
    if (net.current || !net.queue.length) return;
    var item = net.queue.shift();
    net.current = item;

    var gen = item.gen;
    var u = item.u;
    var audio = getAudio();

    var settled = false;
    function done(ok) {
      if (settled) return;
      settled = true;
      if (net.current === item) net.current = null;
      if (gen === net.gen) {
        fire(u, ok ? 'end' : 'error', ok ? null : { type: 'error', target: u, error: 'tts-failed' });
      }
      pump();
    }

    audio.onplaying = function () {
      if (gen === net.gen) fire(u, 'start', { type: 'start', target: u });
    };
    audio.onended = function () { done(true); };
    audio.onerror = function () { done(false); };

    // 解锁时把音量压到 0，这里恢复
    audio.volume = 1;
    audio.src = item.url;

    var p;
    try {
      p = audio.play();
    } catch (e) {
      done(false);
      return;
    }
    if (p && typeof p.then === 'function') {
      p.catch(function (err) {
        if (err && err.name === 'NotAllowedError') {
          abortQueue();
          notify('浏览器要求先点一下页面，才能播放声音');
        }
        done(false);
      });
      // 播放下一条前先把它预取到浏览器缓存，切句时几乎无延迟
      var next = net.queue[0];
      if (next) {
        try { fetch(next.url, { cache: 'force-cache' }).catch(function () {}); } catch (e) { /* 忽略 */ }
      }
    }
  }

  function enqueue(u) {
    net.queue.push({ u: u, url: ttsUrl(u), gen: net.gen });
    pump();
  }

  var SERVER_TIP = '连不上电脑上的小站服务：请确认手机和电脑连同一个 Wi-Fi，再刷新本页';

  function speakNet(u) {
    if (!u.text) {
      fire(u, 'end');
      return;
    }
    // 已知服务端可用时同步入队，保证 play() 落在用户手势的调用栈里（iOS 要求）
    if (serverOk === true) {
      enqueue(u);
      return;
    }
    if (serverOk === false && Date.now() < serverRetryAt) {
      notify(SERVER_TIP);
      fire(u, 'error', { type: 'error', target: u, error: 'server-unavailable' });
      return;
    }
    // 未知或已过冷却期：再试一次（网络恢复后能自动接上）
    checkServer(true).then(function (ok) {
      if (!ok) {
        notify(SERVER_TIP);
        fire(u, 'error', { type: 'error', target: u, error: 'server-unavailable' });
        return;
      }
      enqueue(u);
    });
  }

  /* ---------------- 原生语音 ---------------- */

  function nativeVoices() {
    if (!NATIVE_OK) return [];
    try {
      return NativeSynth.getVoices() || [];
    } catch (e) {
      return [];
    }
  }

  function speakNative(u) {
    var n;
    try {
      n = new NativeUtt(u.text);
    } catch (e) {
      fire(u, 'error', { type: 'error', target: u, error: 'synthesis-failed' });
      return;
    }
    if (u.lang) n.lang = u.lang;
    n.rate = Number(u.rate) || 1;
    n.pitch = Number(u.pitch) || 1;
    n.volume = Number(u.volume) || 1;
    var v = u.voice;
    if (v && v.voiceURI && !/^tts-net:/.test(String(v.voiceURI))) {
      try { n.voice = v; } catch (e) { /* 某些浏览器该属性只读 */ }
    }
    n.onstart = function (e) { fire(u, 'start', e); };
    n.onend = function (e) { fire(u, 'end', e); };
    n.onerror = function (e) { fire(u, 'error', e); };
    try {
      NativeSynth.speak(n);
    } catch (e) {
      fire(u, 'error', { type: 'error', target: u, error: 'synthesis-failed' });
    }
  }

  /* ---------------- 模式探测：有 API 但没有语音时自动改用服务器语音 ---------------- */

  var probeTimer = null;

  function scheduleProbe(delay) {
    if (!NATIVE_OK || force === 'native' || mode !== 'native') return;
    clearTimeout(probeTimer);
    probeTimer = setTimeout(probe, delay);
  }

  function probe() {
    if (mode !== 'native') return;
    if (nativeVoices().length) return;
    checkServer().then(function (ok) {
      if (mode !== 'native') return;
      if (nativeVoices().length) return;
      if (!ok) {
        // 服务端也不可用，保持原生（app.js 会提示如何安装系统语音）
        scheduleProbe(4000);
        return;
      }
      mode = 'net';
      if (typeof voicesChangedHandler === 'function') {
        try { voicesChangedHandler(); } catch (e) { /* 忽略 */ }
      }
    });
  }

  /* ---------------- 门面对象 ---------------- */

  var facade = {
    get speaking() {
      return mode === 'native' ? !!NativeSynth.speaking : !!net.current;
    },
    get pending() {
      return mode === 'native' ? !!NativeSynth.pending : net.queue.length > 0;
    },
    get paused() {
      return mode === 'native' ? !!NativeSynth.paused : false;
    },
    get onvoiceschanged() {
      return voicesChangedHandler;
    },
    set onvoiceschanged(fn) {
      voicesChangedHandler = fn;
    },
    getVoices: function () {
      if (mode === 'net') return NET_VOICES.slice();
      return nativeVoices().slice();
    },
    speak: function (u) {
      if (!u) return;
      if (mode === 'native') speakNative(u);
      else speakNet(u);
    },
    cancel: function () {
      if (mode === 'native') {
        try { NativeSynth.cancel(); } catch (e) { /* 忽略 */ }
        return;
      }
      abortQueue();
    },
    pause: function () {
      if (mode === 'native') {
        try { NativeSynth.pause(); } catch (e) { /* 忽略 */ }
        return;
      }
      if (net.current && sharedAudio) {
        try { sharedAudio.pause(); } catch (e) { /* 忽略 */ }
      }
    },
    resume: function () {
      if (mode === 'native') {
        try { NativeSynth.resume(); } catch (e) { /* 忽略 */ }
        return;
      }
      if (net.current && sharedAudio) {
        try { sharedAudio.play().catch(function () {}); } catch (e) { /* 忽略 */ }
      }
    },
  };

  // speechSynthesis 在规范里是只读属性，需要用 defineProperty 覆盖
  try {
    Object.defineProperty(window, 'speechSynthesis', {
      value: facade,
      configurable: true,
      writable: true,
    });
  } catch (e) {
    try { window.speechSynthesis = facade; } catch (e2) { /* 实在不行只能放弃 */ }
  }
  window.SpeechSynthesisUtterance = Utt;
  // 部分浏览器不允许改写 speechSynthesis，app.js 会优先读这个引用
  window.__speechFacade = facade;

  // 提前问一次服务端状态，用户点播放时就能同步起播
  checkServer();

  if (NATIVE_OK) {
    try {
      NativeSynth.addEventListener('voiceschanged', function () {
        if (mode === 'native' && nativeVoices().length) clearTimeout(probeTimer);
        if (typeof voicesChangedHandler === 'function') {
          try { voicesChangedHandler(); } catch (e) { /* 忽略 */ }
        }
        scheduleProbe(900);
      });
    } catch (e) { /* 忽略 */ }
    scheduleProbe(1100);
  }
})();
