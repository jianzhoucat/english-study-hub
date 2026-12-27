import { createServer } from 'node:http';
import { readFile, writeFile, mkdir, rename, stat, unlink } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { extname, resolve, sep, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);

const ROOT = resolve(fileURLToPath(new URL('./public', import.meta.url)));
const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT) || 5173;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.wav': 'audio/wav',
};

/* ---------------- 服务端语音合成（手机端浏览器兜底） ----------------
 * 手机浏览器大多没有 Web Speech API，前端会自动回退到这里取音频播放。
 * 启动时自动挑一个可用引擎：
 *   say       macOS 自带，输出 m4a（AAC），零依赖
 *   edge-tts  微软神经语音（pip install edge-tts），输出 mp3，音质最接近真人
 *   espeak    Linux 常见兜底引擎，输出 wav，发音生硬但保证能出声
 * 同一段文本只合成一次，按 sha1 缓存。
 */
const TTS_MAX_CHARS = 1200;
const TTS_TIMEOUT = 25000;
const BASE_WPM = 175; // say / espeak 的基准语速，对应前端 1.0x

const SAY_VOICES = {
  en: process.env.TTS_SAY_EN || 'Samantha',
  zh: process.env.TTS_SAY_ZH || 'Tingting',
};
const EDGE_VOICES = {
  en: process.env.TTS_EDGE_EN || 'en-US-AriaNeural',
  zh: process.env.TTS_EDGE_ZH || 'zh-CN-XiaoxiaoNeural',
};

let TTS_ENGINE = { name: 'none', ext: '.m4a', mime: 'audio/mp4', cmd: null };

const ttsInflight = new Map();

/* 缓存目录：优先项目内 .cache/tts，无写权限时（如 macOS 对「桌面」的隐私保护）退到系统临时目录 */
let cacheDirPromise = null;

async function pickCacheDir() {
  const candidates = [];
  if (process.env.TTS_CACHE_DIR) candidates.push(resolve(process.env.TTS_CACHE_DIR));
  candidates.push(resolve(fileURLToPath(new URL('./.cache/tts', import.meta.url))));
  candidates.push(join(tmpdir(), 'english-self-study-tts'));
  for (const dir of candidates) {
    try {
      await mkdir(dir, { recursive: true });
      const probe = join(dir, `.w${process.pid}`);
      await writeFile(probe, '');
      await unlink(probe).catch(() => {});
      return dir;
    } catch {
      // 换下一个候选目录
    }
  }
  throw new Error('没有可写的语音缓存目录');
}

function ensureCacheDir() {
  if (!cacheDirPromise) {
    cacheDirPromise = pickCacheDir().catch((err) => {
      cacheDirPromise = null; // 允许下次重试
      throw err;
    });
    cacheDirPromise.catch(() => {}); // 失败由调用方处理，这里只避免重复报未处理拒绝
  }
  return cacheDirPromise;
}

function clampWpm(rate) {
  const r = Number(rate);
  if (!Number.isFinite(r) || r <= 0) return BASE_WPM;
  return Math.min(400, Math.max(90, Math.round(BASE_WPM * r)));
}

function clampPercent(rate) {
  const r = Number(rate);
  const pct = Math.round(((Number.isFinite(r) && r > 0 ? r : 1) - 1) * 100);
  return Math.min(60, Math.max(-50, pct));
}

async function canRun(cmd, args) {
  try {
    await execFileAsync(cmd, args, { timeout: 8000 });
    return true;
  } catch {
    return false;
  }
}

async function detectEngine() {
  if (process.env.TTS_DISABLED) return { name: 'none', ext: '.m4a', mime: 'audio/mp4', cmd: null };

  const want = (process.env.TTS_ENGINE || 'auto').toLowerCase();
  const order = want === 'auto' ? ['say', 'edge', 'espeak'] : [want];

  for (const id of order) {
    if (id === 'say') {
      if (process.platform !== 'darwin') continue;
      if (await canRun('say', ['-v', '?'])) {
        return { name: 'say', ext: '.m4a', mime: 'audio/mp4', cmd: ['say'] };
      }
    }
    if (id === 'edge') {
      if (await canRun('edge-tts', ['--version'])) {
        return { name: 'edge', ext: '.mp3', mime: 'audio/mpeg', cmd: ['edge-tts'] };
      }
      if (await canRun('python3', ['-m', 'edge_tts', '--version'])) {
        return { name: 'edge', ext: '.mp3', mime: 'audio/mpeg', cmd: ['python3', '-m', 'edge_tts'] };
      }
    }
    if (id === 'espeak') {
      if (await canRun('espeak-ng', ['--version'])) {
        return { name: 'espeak', ext: '.wav', mime: 'audio/wav', cmd: ['espeak-ng'] };
      }
      if (await canRun('espeak', ['--version'])) {
        return { name: 'espeak', ext: '.wav', mime: 'audio/wav', cmd: ['espeak'] };
      }
    }
  }
  return { name: 'none', ext: '.m4a', mime: 'audio/mp4', cmd: null };
}

function buildSynthCommand(engine, { text, lang, rate, tmp }) {
  // 以 - 开头的文本会被当成命令行选项，前面补一个空格，朗读效果不变
  const spoken = /^-/.test(text) ? ` ${text}` : text;

  if (engine.name === 'say') {
    return [
      '-v', SAY_VOICES[lang],
      '-r', String(clampWpm(rate)),
      '-o', tmp,
      '--file-format=m4af', '--data-format=aac',
      spoken,
    ];
  }
  if (engine.name === 'edge') {
    const pct = clampPercent(rate);
    return [
      '--voice', EDGE_VOICES[lang],
      `--rate=${pct >= 0 ? '+' : ''}${pct}%`,
      `--text=${text}`,
      '--write-media', tmp,
    ];
  }
  if (engine.name === 'espeak') {
    return [
      '-v', lang === 'zh' ? 'zh' : 'en-us',
      '-s', String(clampWpm(rate)),
      '-w', tmp,
      spoken,
    ];
  }
  throw new Error(`没有可用的语音引擎（${engine.name}）`);
}

async function existsFile(path) {
  try {
    const s = await stat(path);
    return s.isFile() && s.size > 0;
  } catch {
    return false;
  }
}

function synthToFile({ text, lang, rate }) {
  const engine = TTS_ENGINE;
  const wpmKey = engine.name === 'edge' ? clampPercent(rate) : clampWpm(rate);
  const key = createHash('sha1').update(`${engine.name}|${lang}|${wpmKey}|${text}`).digest('hex');

  const job = (async () => {
    const dir = await ensureCacheDir();
    const target = join(dir, `${key}${engine.ext}`);
    if (await existsFile(target)) return { file: target, mime: engine.mime };

    const tmpBase = join(dir, `.${key}.${process.pid}.${Date.now()}.tmp`);
    const tmp = `${tmpBase}${engine.ext}`;
    const [bin, ...rest] = engine.cmd;
    const args = [...rest, ...buildSynthCommand(engine, { text, lang, rate, tmp })];
    try {
      await execFileAsync(bin, args, { timeout: TTS_TIMEOUT, maxBuffer: 4 * 1024 * 1024 });
      await rename(tmp, target);
    } catch (err) {
      await unlink(tmp).catch(() => {});
      throw err;
    }
    return { file: target, mime: engine.mime };
  })().finally(() => ttsInflight.delete(key));

  ttsInflight.set(key, job);
  return job;
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

async function handleTts(req, res, url) {
  if (TTS_ENGINE.name === 'none') {
    sendJson(res, 503, {
      ok: false,
      error: 'tts_unavailable',
      message: '服务器上没有可用的语音引擎：macOS 装 say，Linux 建议 pip install edge-tts 或 apt install espeak-ng',
    });
    return;
  }
  const text = (url.searchParams.get('text') || '').trim();
  if (!text) {
    sendJson(res, 400, { ok: false, error: 'empty_text' });
    return;
  }
  if (text.length > TTS_MAX_CHARS) {
    sendJson(res, 413, { ok: false, error: 'text_too_long', max: TTS_MAX_CHARS });
    return;
  }
  const lang = (url.searchParams.get('lang') || 'en').toLowerCase().startsWith('zh') ? 'zh' : 'en';
  const rate = url.searchParams.get('rate') ?? '1';

  let out;
  try {
    out = await synthToFile({ text, lang, rate });
  } catch (err) {
    sendJson(res, 500, { ok: false, error: 'tts_failed', engine: TTS_ENGINE.name, message: String(err?.message || err) });
    return;
  }

  let buf;
  try {
    buf = await readFile(out.file);
  } catch {
    sendJson(res, 500, { ok: false, error: 'tts_read_failed' });
    return;
  }
  if (!buf.length) {
    sendJson(res, 500, { ok: false, error: 'tts_empty_audio' });
    return;
  }

  const total = buf.length;
  const headers = {
    'Content-Type': out.mime,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'public, max-age=31536000, immutable',
  };

  const range = req.headers.range;
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(String(range).trim());
    if (m) {
      let start = m[1] === '' ? null : Number(m[1]);
      let end = m[2] === '' ? null : Number(m[2]);
      if (start === null && end === null) {
        start = 0;
        end = total - 1;
      } else if (start === null) {
        start = Math.max(0, total - end);
        end = total - 1;
      } else if (end === null || end >= total) {
        end = total - 1;
      }
      if (start > end || start >= total) {
        res.writeHead(416, { 'Content-Range': `bytes */${total}` });
        res.end();
        return;
      }
      const chunk = buf.subarray(start, end + 1);
      res.writeHead(206, {
        ...headers,
        'Content-Range': `bytes ${start}-${end}/${total}`,
        'Content-Length': chunk.length,
      });
      res.end(req.method === 'HEAD' ? undefined : chunk);
      return;
    }
  }

  res.writeHead(200, { ...headers, 'Content-Length': total });
  res.end(req.method === 'HEAD' ? undefined : buf);
}

const server = createServer(async (req, res) => {
  const send = (status, body, headers = {}) => {
    res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', ...headers });
    res.end(req.method === 'HEAD' ? undefined : body);
  };

  let logPath = '';
  let logQuery = '';
  const t0 = Date.now();
  res.on('finish', () => {
    if (!logPath.startsWith('/api/')) return;
    const q = logQuery.length > 60 ? `${logQuery.slice(0, 60)}…` : logQuery;
    const from = String(req.socket.remoteAddress || '').replace('::ffff:', '');
    console.log(`[api] ${req.method} ${logPath}${q} → ${res.statusCode} ${Date.now() - t0}ms ${from}`);
  });

  try {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      send(405, 'Method Not Allowed', { Allow: 'GET, HEAD' });
      return;
    }
    const url = new URL(req.url, 'http://localhost');
    const pathname = decodeURIComponent(url.pathname);
    logPath = pathname;
    logQuery = url.search;

    if (pathname === '/api/tts') {
      await handleTts(req, res, url);
      return;
    }
    if (pathname === '/api/tts/health') {
      sendJson(res, 200, {
        ok: TTS_ENGINE.name !== 'none',
        engine: TTS_ENGINE.name,
        voices: TTS_ENGINE.name === 'edge' ? EDGE_VOICES : TTS_ENGINE.name === 'say' ? SAY_VOICES : null,
        maxChars: TTS_MAX_CHARS,
      });
      return;
    }

    const rel = pathname.replace(/^[/\\]+/, '');
    const filePath = resolve(ROOT, rel === '' ? 'index.html' : rel);
    if (filePath !== ROOT && !filePath.startsWith(ROOT + sep)) {
      send(403, 'Forbidden');
      return;
    }
    const body = await readFile(filePath);
    res.writeHead(200, {
      'Content-Type': MIME[extname(filePath).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(req.method === 'HEAD' ? undefined : body);
  } catch (err) {
    if (err && (err.code === 'ENOENT' || err.code === 'EISDIR')) send(404, '404 Not Found');
    else send(500, '500 Internal Server Error');
  }
});

TTS_ENGINE = await detectEngine();

server.listen(PORT, HOST, () => {
  const shownHost = HOST === '0.0.0.0' ? 'localhost' : HOST;
  console.log(`英语自学小站已启动： http://${shownHost}:${PORT}`);
  if (TTS_ENGINE.name === 'none') {
    console.log('服务端语音不可用：手机浏览器若不支持朗读将没有声音');
    console.log('  Linux 服务器建议：pip3 install edge-tts（音质最好）或 apt install espeak-ng（兜底）');
  } else {
    console.log(`服务端语音引擎：${TTS_ENGINE.name}`);
  }
  console.log('按 Ctrl+C 停止');
});
