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
};

/* ---------------- 服务端语音合成（手机端浏览器兜底） ----------------
 * 手机浏览器大多没有 Web Speech API，前端会自动回退到这里取音频播放。
 * 语音来自 macOS 自带的 say 命令，输出 AAC 编码的 m4a，iOS / 安卓都能直接播。
 * 同一段文本只会合成一次，结果按 sha1 缓存在 .cache/tts 下。
 */
const TTS_OK = process.platform === 'darwin' && !process.env.TTS_DISABLED;
const TTS_VOICES = {
  en: process.env.TTS_VOICE_EN || 'Samantha',
  zh: process.env.TTS_VOICE_ZH || 'Tingting',
};
const TTS_MAX_CHARS = 1200;
const TTS_TIMEOUT = 20000;
const BASE_WPM = 175; // say 默认语速，对应前端 1.0x

const ttsInflight = new Map();

/* 缓存目录：优先项目内 .cache/tts（重启后仍能复用），
 * 若当前进程没有该目录的写权限（如 macOS 对「桌面」的隐私保护），退到系统临时目录。 */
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

function clampRate(rate) {
  const r = Number(rate);
  if (!Number.isFinite(r) || r <= 0) return BASE_WPM;
  return Math.min(400, Math.max(90, Math.round(BASE_WPM * r)));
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
  const voice = lang === 'zh' ? TTS_VOICES.zh : TTS_VOICES.en;
  const wpm = clampRate(rate);
  const key = createHash('sha1').update(`${voice}|${wpm}|${text}`).digest('hex');

  const job = (async () => {
    const dir = await ensureCacheDir();
    const target = join(dir, `${key}.m4a`);
    if (await existsFile(target)) return target;
    const tmp = join(dir, `.${key}.${process.pid}.${Date.now()}.tmp`);
    // 以 - 开头的文本会被 say 当成命令行选项，前面补一个空格，朗读效果不变
    const spoken = /^-/.test(text) ? ` ${text}` : text;
    try {
      await execFileAsync(
        'say',
        ['-v', voice, '-r', String(wpm), '-o', tmp, '--file-format=m4af', '--data-format=aac', spoken],
        { timeout: TTS_TIMEOUT, maxBuffer: 4 * 1024 * 1024 },
      );
      await rename(tmp, target);
    } catch (err) {
      await unlink(tmp).catch(() => {});
      throw err;
    }
    return target;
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
  if (!TTS_OK) {
    sendJson(res, 503, {
      ok: false,
      error: 'tts_unavailable',
      message: '服务端语音未启用：需要 macOS，且未设置 TTS_DISABLED',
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

  let file;
  try {
    file = await synthToFile({ text, lang, rate });
  } catch (err) {
    sendJson(res, 500, { ok: false, error: 'tts_failed', message: String(err?.message || err) });
    return;
  }

  let buf;
  try {
    buf = await readFile(file);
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
    'Content-Type': 'audio/mp4',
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

  try {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      send(405, 'Method Not Allowed', { Allow: 'GET, HEAD' });
      return;
    }
    const url = new URL(req.url, 'http://localhost');
    const pathname = decodeURIComponent(url.pathname);

    if (pathname === '/api/tts') {
      await handleTts(req, res, url);
      return;
    }
    if (pathname === '/api/tts/health') {
      sendJson(res, 200, {
        ok: TTS_OK,
        platform: process.platform,
        voices: TTS_OK ? TTS_VOICES : null,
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

server.listen(PORT, HOST, () => {
  const shownHost = HOST === '0.0.0.0' ? 'localhost' : HOST;
  console.log(`英语自学小站已启动： http://${shownHost}:${PORT}`);
  if (TTS_OK) {
    console.log(`服务端语音已就绪（${TTS_VOICES.en} / ${TTS_VOICES.zh}），手机端不支持浏览器朗读时自动使用`);
  } else {
    console.log('服务端语音不可用：手机端浏览器若不支持朗读将没有声音');
  }
  console.log('按 Ctrl+C 停止');
});
