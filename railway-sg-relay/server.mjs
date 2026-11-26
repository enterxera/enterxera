import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import dns from 'node:dns';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

dns.setDefaultResultOrder('ipv4first');

const execFileAsync = promisify(execFile);

const PORT = Number(process.env.PORT || 8080);
const VIDEO_ID_RE = /^[A-Za-z0-9_-]{6,20}$/;
const CACHE_TTL_MS = 60 * 60 * 1000;
const COOKIES_PATH = '/tmp/yt-cookies.txt';

if (process.env.YOUTUBE_COOKIES_B64?.trim()) {
  try {
    const rawEnv = process.env.YOUTUBE_COOKIES_B64.trim();
    const decoded = rawEnv.includes('# Netscape HTTP Cookie File')
      ? rawEnv
      : Buffer.from(rawEnv, 'base64').toString('utf8');
    if (decoded.trim()) {
      fs.writeFileSync(COOKIES_PATH, decoded.replace(/\r\n/g, '\n'), { mode: 0o600 });
      console.log('[sg-relay] Loaded YOUTUBE_COOKIES_B64 into', COOKIES_PATH);
    }
  } catch (err) {
    console.warn('[sg-relay] Failed to decode YOUTUBE_COOKIES_B64:', err?.message || err);
  }
}

/** @type {Map<string, { url: string; headers: Record<string, string>; mimeType: string; client: string; formatId: string; expiresAt: number }>} */
const streamCache = new Map();
/** @type {Map<string, Promise<{ url: string; headers: Record<string, string>; mimeType: string; client: string; formatId: string }>>} */
const inflightExtractions = new Map();

function getValidCached(videoId) {
  const hit = streamCache.get(videoId);
  if (hit && Date.now() < hit.expiresAt) return hit;
  if (hit) streamCache.delete(videoId);
  return null;
}

function buildSanitizedHeaders(rawHeaders, extraRange) {
  /** @type {Record<string, string>} */
  const out = {};
  if (rawHeaders && typeof rawHeaders === 'object') {
    for (const [k, v] of Object.entries(rawHeaders)) {
      if (typeof v === 'string' && !['host', 'content-length', 'connection'].includes(k.toLowerCase())) {
        out[k] = v;
      }
    }
  }
  if (!out['User-Agent'] && !out['user-agent']) {
    out['User-Agent'] =
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';
  }
  if (extraRange) {
    out['Range'] = extraRange;
  }
  return out;
}

/**
 * Performs an IPv4-locked HTTP/HTTPS request (matching yt-dlp -4) and follows redirects.
 * @param {string} targetUrl
 * @param {{ method?: string; headers?: Record<string, string>; timeoutMs?: number }} [opts]
 * @param {number} [redirectsLeft]
 * @returns {Promise<import('node:http').IncomingMessage>}
 */
function requestIpv4(targetUrl, opts = {}, redirectsLeft = 5) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(targetUrl);
    } catch (err) {
      reject(err);
      return;
    }

    const transport = parsed.protocol === 'http:' ? http : https;
    const method = opts.method || 'GET';
    const timeoutMs = opts.timeoutMs ?? 20000;

    const req = transport.request(
      parsed,
      {
        method,
        headers: opts.headers || {},
        family: 4,
      },
      (res) => {
        const status = res.statusCode || 0;
        const location = res.headers.location;
        if (
          location &&
          [301, 302, 303, 307, 308].includes(status) &&
          redirectsLeft > 0
        ) {
          res.resume();
          const nextUrl = new URL(location, parsed).toString();
          requestIpv4(nextUrl, opts, redirectsLeft - 1).then(resolve, reject);
          return;
        }
        resolve(res);
      }
    );

    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error(`Upstream request timed out after ${timeoutMs}ms`));
    });
    req.on('error', reject);
    req.end();
  });
}

async function probeStreamUrl(url, headers) {
  try {
    const res = await requestIpv4(url, {
      method: 'GET',
      headers: buildSanitizedHeaders(headers, 'bytes=0-1'),
      timeoutMs: 8000,
    });
    const status = res.statusCode || 0;
    res.resume();
    return {
      ok: status === 200 || status === 206,
      status,
    };
  } catch (err) {
    return { ok: false, status: 0, error: err?.message || String(err) };
  }
}

async function runYtDlpCandidate(videoId, candidate, hasCookies) {
  const args = [
    '-4',
    '--no-playlist',
    '--no-warnings',
    '--no-cache-dir',
    '--dump-single-json',
    '--js-runtimes',
    'node',
    '-f',
    'best[ext=mp4][vcodec!=none][acodec!=none][protocol!*=m3u8]/best[vcodec!=none][acodec!=none][protocol!*=m3u8]/18',
  ];

  if (candidate.extractorArgs) {
    args.push('--extractor-args', candidate.extractorArgs);
  }
  if (hasCookies && candidate.useCookies) {
    args.push('--cookies', COOKIES_PATH);
  }

  args.push(`https://www.youtube.com/watch?v=${videoId}`);

  const { stdout } = await execFileAsync('yt-dlp', args, {
    timeout: 22000,
    maxBuffer: 8 * 1024 * 1024,
  });

  const info = JSON.parse(stdout);
  const directUrl = info?.url || info?.requested_formats?.[0]?.url;
  if (!directUrl || typeof directUrl !== 'string') {
    throw new Error(`No progressive URL returned (${candidate.label})`);
  }
  if (/\.m3u8(\?|$)/i.test(directUrl) || String(info?.protocol || '').includes('m3u8')) {
    throw new Error(`Returned HLS playlist instead of progressive stream (${candidate.label})`);
  }

  const headers =
    info?.http_headers && typeof info.http_headers === 'object' ? info.http_headers : {};

  return {
    url: directUrl,
    headers,
    mimeType: info?.ext === 'webm' ? 'video/webm' : 'video/mp4',
    client: candidate.label,
    formatId: String(info?.format_id || 'unknown'),
  };
}

async function extractDirectStream(videoId, forceFresh = false) {
  if (!forceFresh) {
    const cached = getValidCached(videoId);
    if (cached) return cached;
  }

  const pending = inflightExtractions.get(videoId);
  if (pending && !forceFresh) return pending;

  const task = (async () => {
    const hasCookies = fs.existsSync(COOKIES_PATH);
    const candidates = hasCookies
      ? [
          { label: 'tv', extractorArgs: 'youtube:player_client=tv', useCookies: true },
          { label: 'default', extractorArgs: null, useCookies: true },
          { label: 'web_safari', extractorArgs: 'youtube:player_client=web_safari', useCookies: true },
          { label: 'tv_simply', extractorArgs: 'youtube:player_client=tv_simply', useCookies: true },
        ]
      : [
          { label: 'android_vr', extractorArgs: 'youtube:player_client=android_vr', useCookies: false },
          { label: 'default', extractorArgs: null, useCookies: false },
          { label: 'ios,tv', extractorArgs: 'youtube:player_client=ios,tv', useCookies: false },
        ];

    /** @type {string[]} */
    const failureReasons = [];

    for (const candidate of candidates) {
      try {
        const extracted = await runYtDlpCandidate(videoId, candidate, hasCookies);
        const probe = await probeStreamUrl(extracted.url, extracted.headers);
        if (probe.ok) {
          const entry = {
            ...extracted,
            expiresAt: Date.now() + CACHE_TTL_MS,
          };
          if (streamCache.size > 300) {
            const oldestKey = streamCache.keys().next().value;
            if (oldestKey) streamCache.delete(oldestKey);
          }
          streamCache.set(videoId, entry);
          console.log(
            `[sg-relay] Resolved ${videoId} via ${entry.client} (format=${entry.formatId}, probe=${probe.status})`
          );
          return entry;
        }
        failureReasons.push(
          `${candidate.label}(format=${extracted.formatId}) probe HTTP ${probe.status}${probe.error ? ` (${probe.error})` : ''}`
        );
      } catch (err) {
        if (err?.code === 'ENOENT') throw err;
        const msg = err?.stderr ? String(err.stderr).trim() : err?.message || 'failed';
        failureReasons.push(`${candidate.label}: ${msg.split('\n')[0]}`);
      }
    }

    throw new Error(failureReasons.join(' | ') || 'All YouTube extraction strategies failed');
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
    'X-EnterXEra-Relay': '1',
  });
  res.end(body);
}

async function handleStreamRequest(req, res, videoId) {
  let entry = await extractDirectStream(videoId, false);
  const openUpstream = (target) =>
    requestIpv4(target.url, {
      method: req.method === 'HEAD' ? 'HEAD' : 'GET',
      headers: buildSanitizedHeaders(
        target.headers,
        req.headers.range ? String(req.headers.range) : undefined
      ),
      timeoutMs: 25000,
    });

  let upstream = await openUpstream(entry);
  if (upstream.statusCode === 403 || upstream.statusCode === 410) {
    upstream.resume();
    console.warn(
      `[sg-relay] Upstream ${upstream.statusCode} for ${videoId} (${entry.client}, format=${entry.formatId}), refreshing...`
    );
    streamCache.delete(videoId);
    entry = await extractDirectStream(videoId, true);
    upstream = await openUpstream(entry);
  }

  const statusCode = upstream.statusCode || 502;
  if (statusCode >= 400) {
    console.error(
      `[sg-relay] Stream proxy HTTP ${statusCode} for ${videoId} (${entry.client}, format=${entry.formatId})`
    );
  }

  const outHeaders = {
    'Content-Type': upstream.headers['content-type'] || entry.mimeType,
    'Accept-Ranges': upstream.headers['accept-ranges'] || 'bytes',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'X-EnterXEra-Relay': '1',
  };
  if (upstream.headers['content-length']) {
    outHeaders['Content-Length'] = String(upstream.headers['content-length']);
  }
  if (upstream.headers['content-range']) {
    outHeaders['Content-Range'] = String(upstream.headers['content-range']);
  }

  res.writeHead(statusCode, outHeaders);
  if (req.method === 'HEAD') {
    upstream.resume();
    res.end();
    return;
  }

  const abortUpstream = () => {
    upstream.destroy();
  };
  res.on('close', abortUpstream);

  upstream.on('error', (err) => {
    console.error(`[sg-relay] Upstream stream error for ${videoId}:`, err?.message || err);
    if (!res.writableEnded) res.end();
  });

  upstream.on('end', () => {
    res.off('close', abortUpstream);
    if (!res.writableEnded) res.end();
  });

  upstream.pipe(res);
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

  if (pathname === '/favicon.ico') {
    res.writeHead(204);
    res.end();
    return;
  }

  const hasVideoParam = reqUrl.searchParams.has('v');

  if (pathname === '/health' || (pathname === '/' && !hasVideoParam)) {
    sendJson(res, 200, {
      status: 'ok',
      service: 'EnterXEra Railway SG Relay',
      cookiesLoaded: fs.existsSync(COOKIES_PATH),
      endpoints: ['/?v=VIDEO_ID', '/stream?v=VIDEO_ID', '/streams/:videoId'],
    });
    return;
  }

  const streamsPathMatch = pathname.match(/^\/streams\/([A-Za-z0-9_-]{6,20})$/);
  const videoId = (
    streamsPathMatch ? streamsPathMatch[1] : reqUrl.searchParams.get('v') || ''
  ).trim();

  if (!VIDEO_ID_RE.test(videoId)) {
    sendJson(res, 400, { error: 'Provide a valid YouTube ?v=VIDEO_ID' });
    return;
  }

  try {
    if (pathname === '/stream') {
      await handleStreamRequest(req, res, videoId);
      return;
    }

    const entry = await extractDirectStream(videoId, false);
    const streamPath = `/stream?v=${encodeURIComponent(videoId)}`;

    if (streamsPathMatch) {
      sendJson(res, 200, {
        videoStreams: [
          {
            url: streamPath,
            mimeType: entry.mimeType,
            videoOnly: false,
            quality: '720p',
            bitrate: 2000000,
          },
        ],
      });
      return;
    }

    sendJson(res, 200, {
      videoId,
      streamUrl: streamPath,
    });
  } catch (err) {
    const rawMsg = err?.stderr
      ? String(err.stderr).trim()
      : err?.message || 'Relay extraction failed';
    console.error(`[sg-relay] Extraction failed for ${videoId}:`, rawMsg);
    const cleanMsg =
      err?.code === 'ENOENT'
        ? 'yt-dlp binary is missing — ensure Railway Builder is set to Dockerfile (railway.toml included)'
        : rawMsg.slice(0, 480);
    if (!res.headersSent) {
      sendJson(res, 502, { error: cleanMsg });
    } else if (!res.writableEnded) {
      res.end();
    }
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[sg-relay] Listening on 0.0.0.0:${PORT}`);
});
