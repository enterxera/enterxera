import http from 'node:http';
import fs from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const PORT = Number(process.env.PORT || 8080);
const VIDEO_ID_RE = /^[A-Za-z0-9_-]{6,20}$/;
const CACHE_TTL_MS = 90 * 60 * 1000;
const COOKIES_PATH = '/tmp/yt-cookies.txt';

if (process.env.YOUTUBE_COOKIES_B64?.trim()) {
  try {
    const decoded = Buffer.from(process.env.YOUTUBE_COOKIES_B64.trim(), 'base64').toString('utf8');
    if (decoded.trim()) {
      fs.writeFileSync(COOKIES_PATH, decoded, { mode: 0o600 });
      console.log('[sg-relay] Loaded YOUTUBE_COOKIES_B64 into', COOKIES_PATH);
    }
  } catch (err) {
    console.warn('[sg-relay] Failed to decode YOUTUBE_COOKIES_B64:', err?.message || err);
  }
}

/** @type {Map<string, { url: string; headers: Record<string, string>; mimeType: string; expiresAt: number }>} */
const streamCache = new Map();
/** @type {Map<string, Promise<{ url: string; headers: Record<string, string>; mimeType: string }>>} */
const inflightExtractions = new Map();

function getValidCached(videoId) {
  const hit = streamCache.get(videoId);
  if (hit && Date.now() < hit.expiresAt) return hit;
  if (hit) streamCache.delete(videoId);
  return null;
}

async function extractDirectStream(videoId, forceFresh = false) {
  if (!forceFresh) {
    const cached = getValidCached(videoId);
    if (cached) return cached;
  }

  const pending = inflightExtractions.get(videoId);
  if (pending && !forceFresh) return pending;

  const task = (async () => {
    const args = [
      '--no-playlist',
      '--no-warnings',
      '--dump-single-json',
      '--geo-bypass',
      '-f',
      'best[ext=mp4][vcodec!=none][acodec!=none]/best[vcodec!=none][acodec!=none]/best',
      '--extractor-args',
      'youtube:player_client=android_vr,ios,web',
    ];

    if (fs.existsSync(COOKIES_PATH)) {
      args.push('--cookies', COOKIES_PATH);
    }

    args.push(`https://www.youtube.com/watch?v=${videoId}`);

    const { stdout } = await execFileAsync('yt-dlp', args, {
      timeout: 25000,
      maxBuffer: 8 * 1024 * 1024,
    });

    const info = JSON.parse(stdout);
    const directUrl = info?.url || info?.requested_formats?.[0]?.url;
    if (!directUrl || typeof directUrl !== 'string') {
      throw new Error('yt-dlp did not return a playable progressive stream URL');
    }

    const entry = {
      url: directUrl,
      headers:
        info?.http_headers && typeof info.http_headers === 'object' ? info.http_headers : {},
      mimeType: info?.ext === 'webm' ? 'video/webm' : 'video/mp4',
      expiresAt: Date.now() + CACHE_TTL_MS,
    };

    if (streamCache.size > 300) {
      const oldestKey = streamCache.keys().next().value;
      if (oldestKey) streamCache.delete(oldestKey);
    }
    streamCache.set(videoId, entry);
    return entry;
  })().finally(() => {
    inflightExtractions.delete(videoId);
  });

  inflightExtractions.set(videoId, task);
  return task;
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
  });
  res.end(body);
}

async function handleStreamRequest(req, res, videoId) {
  let entry = await extractDirectStream(videoId, false);
  const fetchUpstream = async (target) => {
    const headers = new Headers();
    for (const [k, v] of Object.entries(target.headers)) {
      if (typeof v === 'string' && !['host', 'content-length'].includes(k.toLowerCase())) {
        headers.set(k, v);
      }
    }
    if (req.headers.range) {
      headers.set('Range', String(req.headers.range));
    }
    return fetch(target.url, {
      method: req.method === 'HEAD' ? 'HEAD' : 'GET',
      headers,
      redirect: 'follow',
      signal: AbortSignal.timeout(20000),
    });
  };

  let upstream = await fetchUpstream(entry);
  if (upstream.status === 403 || upstream.status === 410) {
    streamCache.delete(videoId);
    entry = await extractDirectStream(videoId, true);
    upstream = await fetchUpstream(entry);
  }

  const outHeaders = {
    'Content-Type': upstream.headers.get('content-type') || entry.mimeType,
    'Accept-Ranges': upstream.headers.get('accept-ranges') || 'bytes',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
  };
  const len = upstream.headers.get('content-length');
  if (len) outHeaders['Content-Length'] = len;
  const range = upstream.headers.get('content-range');
  if (range) outHeaders['Content-Range'] = range;

  res.writeHead(upstream.status, outHeaders);
  if (req.method === 'HEAD' || !upstream.body) {
    res.end();
    return;
  }

  const reader = upstream.body.getReader();
  const abortOnClose = () => {
    reader.cancel().catch(() => {});
  };
  res.on('close', abortOnClose);

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!res.writableEnded) {
        const ok = res.write(value);
        if (!ok) {
          await new Promise((resolve) => res.once('drain', resolve));
        }
      }
    }
  } finally {
    res.off('close', abortOnClose);
    if (!res.writableEnded) res.end();
  }
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Range',
    });
    res.end();
    return;
  }

  const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const pathname = reqUrl.pathname.replace(/\/+$/, '') || '/';

  if (pathname === '/health') {
    sendJson(res, 200, {
      status: 'ok',
      service: 'EnterXEra Railway SG Relay',
      cookiesLoaded: fs.existsSync(COOKIES_PATH),
    });
    return;
  }

  const videoId = (reqUrl.searchParams.get('v') || '').trim();
  if (!VIDEO_ID_RE.test(videoId)) {
    sendJson(res, 400, { error: 'Provide a valid YouTube ?v=VIDEO_ID' });
    return;
  }

  try {
    if (pathname === '/stream') {
      await handleStreamRequest(req, res, videoId);
      return;
    }

    // Default "/" metadata endpoint consumed by EnterXEra /api/sg-stream
    await extractDirectStream(videoId, false);
    sendJson(res, 200, {
      videoId,
      streamUrl: `/stream?v=${encodeURIComponent(videoId)}`,
    });
  } catch (err) {
    const msg = err?.stderr ? String(err.stderr).slice(0, 240) : err?.message || 'Relay extraction failed';
    if (!res.headersSent) {
      sendJson(res, 502, { error: msg });
    } else if (!res.writableEnded) {
      res.end();
    }
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[sg-relay] Listening on 0.0.0.0:${PORT}`);
});
