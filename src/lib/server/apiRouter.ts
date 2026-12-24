import { buildTmdbStillUrl, repeatedStills, stillIdentity, tmdbStill } from '../shared/episodeArt';
import {providerGroups} from '../shared/plus';
import { calendarWeeks } from '../shared/calendarDays';
import { canonicalOrigin } from '../shared/seo';
import type {
  AnimeExternalLinkItem,
  AnimeScheduleCalendarItem,
  AnimeScheduleCalendarResponse,
  AnimeSummary,
  CalendarAirType,
  CharacterLoreEnrichment,
  GlobalSearchResponse,
  GlobalSearchSuggestion,
  NewReleaseItem,
  NewReleasesResponse,
  SeasonEpisodesResponse,
  StreamingEpisodeItem,
  WatchlistEntry,
} from '../../types/anilist';
import {
  ANILIST_ENDPOINT,
  OFFICIAL_RELEASES_QUERY,
  extractSeriesStructure,
  mapMalFormat,
  mapOfficialAiringScheduleNodes,
  normalizeMalSummary,
  normalizeOfficialStreamName,
  parseEpisodeNumberFromTitle,
  type RawMalAnimeNode,
  type ReleasePages,
  collectReleasePages,
} from '../shared/anilistHelpers';
import {
  attachInSiteEpisodeStreams,
  resolveStreamingProviders,
  type RawExternalLink,
} from './streamingProviders';
import { normalizeStreamingUrl } from '../shared/streamingHelpers';
import type { D1DatabaseLike, R2BucketLike } from './cfTypes';
import { verifyGoogleBearerToken } from './googleToken';
import { getFrameVMaxReviewsForMalId } from './framevmaxReviews';
import { sendLegalNotificationEmail } from './legalEmail';
import {
  getAnimeMergedMapStats,
  lookupMergedTmdbMapping,
  resolveMergedTmdbTarget,
} from './animeMergedMap';
import {
  deleteReviewInD1,
  deleteUserWatchlistItem,
  getStorageStatus,
  getUserSeriesNote,
  listReviewsForAnime,
  listUserEpisodeProgress,
  listUserWatchlist,
  mergeUserWatchlistItems,
  upsertReviewInD1,
  upsertUserEpisodeProgress,
  upsertUserSeriesNote,
  upsertUserWatchlistItem,
} from './storage';
import {
  getSnapshotPublicConfig,
  getSnapshotServerStatus,
  readCharacterSnapshotForServer,
  readSnapshotForServer,
  saveCharacterSnapshotIfChanged,
  saveSnapshotIfChanged,
  type SnapshotEnv,
} from './snapshotStore';
import { getAnimeAwardsIndexStats, lookupAnimeAwards } from './animeAwards';

export interface ApiEnv extends SnapshotEnv {
  ANIMESCHEDULE_API_TOKEN?: string;
  MAL_CLIENT_ID?: string;
  PUBLIC_ADMIN_EMAIL?: string;
  PUBLIC_GOOGLE_CLIENT_ID?: string;
  TMDB_API_KEY?: string;
  TMDB_READ_ACCESS_TOKEN?: string;
  RESEND_API_KEY?: string;
  LEGAL_EMAIL_FROM?: string;
  PUBLIC_SITE_URL?: string;
  DB?: D1DatabaseLike;
  MEDIA_BUCKET?: R2BucketLike;
}

const MAL_API_BASE = 'https://api.myanimelist.net/v2';
const MAL_ANIME_FIELDS = [
  'id',
  'title',
  'main_picture',
  'alternative_titles',
  'start_date',
  'end_date',
  'synopsis',
  'mean',
  'rank',
  'popularity',
  'num_list_users',
  'num_scoring_users',
  'nsfw',
  'media_type',
  'status',
  'num_episodes',
  'start_season',
  'broadcast',
  'source',
  'average_episode_duration',
  'rating',
  'genres',
  'studios',
  'related_anime{id,title,main_picture,alternative_titles,media_type,status,num_episodes,start_date,start_season,mean,average_episode_duration}',
  'recommendations{id,title,main_picture,alternative_titles,media_type,status,num_episodes,start_season,mean,num_list_users,studios,genres}',
].join(',');

const MAL_LIST_FIELDS = [
  'id',
  'title',
  'main_picture',
  'alternative_titles',
  'start_date',
  'synopsis',
  'mean',
  'num_list_users',
  'num_scoring_users',
  'nsfw',
  'media_type',
  'status',
  'num_episodes',
  'start_season',
  'source',
  'average_episode_duration',
  'genres',
  'studios',
].join(',');

const CACHE_TTL_MS = 3 * 60 * 1000;
const ANIZIP_TTL_MS = 12 * 60 * 60 * 1000;
const TVDB_LOGO_TTL_MS = 24 * 60 * 60 * 1000;

interface CacheRecord<T> {
  expiresAt: number;
  value: T;
}

const apiCache = new Map<string, CacheRecord<unknown>>();
const binaryCache = new Map<string, CacheRecord<{ contentType: string; data: ArrayBuffer }>>();
const inflightAniZipEpisodeMap = new Map<string, Promise<AniZipEpisodeMapRecord>>();
const inflightBinaryFetches = new Map<
  string,
  Promise<{ contentType: string; data: ArrayBuffer } | null>
>();

const MAX_API_CACHE_ENTRIES = 2000;
const MAX_BINARY_CACHE_ENTRIES = 80;
const MAX_BINARY_BYTES = 3 * 1024 * 1024;

const SLOW_IMAGE_PROXY_HOSTS = new Set([
  'artworks.thetvdb.com',
  'images.metahub.space',
  'img.animeschedule.net',
]);

const ALLOWED_IMAGE_PROXY_HOSTS = new Set([
  'image.tmdb.org',
  'artworks.thetvdb.com',
  'images.metahub.space',
  's4.anilist.co',
  'cdn.myanimelist.net',
  'img.animeschedule.net',
  'upload.wikimedia.org',
  'thumb.wikimedia.org',
  'commons.wikimedia.org',
]);

function getCached<T>(key: string): T | null {
  const hit = apiCache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    apiCache.delete(key);
    return null;
  }
  apiCache.delete(key);
  apiCache.set(key, hit);
  return hit.value as T;
}

function setCached<T>(key: string, value: T, ttlMs = CACHE_TTL_MS): T {
  if (apiCache.has(key)) {
    apiCache.delete(key);
  } else if (apiCache.size >= MAX_API_CACHE_ENTRIES) {
    const firstKey = apiCache.keys().next().value;
    if (firstKey) apiCache.delete(firstKey);
  }
  apiCache.set(key, { expiresAt: Date.now() + ttlMs, value });
  return value;
}

function getBinaryCached(key: string): { contentType: string; data: ArrayBuffer } | null {
  const hit = binaryCache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    binaryCache.delete(key);
    return null;
  }
  binaryCache.delete(key);
  binaryCache.set(key, hit);
  return hit.value;
}

function setBinaryCached(
  key: string,
  value: { contentType: string; data: ArrayBuffer },
  ttlMs = 24 * 60 * 60 * 1000
): { contentType: string; data: ArrayBuffer } {
  if (value.data.byteLength <= MAX_BINARY_BYTES) {
    if (binaryCache.has(key)) {
      binaryCache.delete(key);
    } else if (binaryCache.size >= MAX_BINARY_CACHE_ENTRIES) {
      const firstKey = binaryCache.keys().next().value;
      if (firstKey) binaryCache.delete(firstKey);
    }
    binaryCache.set(key, { expiresAt: Date.now() + ttlMs, value });
  }
  return value;
}

function proxySlowArtUrl(rawUrl: string | null | undefined): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('/api/img?')) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return trimmed;
    if (SLOW_IMAGE_PROXY_HOSTS.has(parsed.hostname.toLowerCase())) {
      return `/api/img?url=${encodeURIComponent(trimmed)}`;
    }
    return trimmed;
  } catch {
    return trimmed;
  }
}

function edgeCacheHeaders(
  browserMaxAgeSec: number,
  edgeSMaxAgeSec: number,
  swrSec = 600
): Record<string, string> {
  const bAge = Math.max(0, Math.floor(browserMaxAgeSec));
  const eAge = Math.max(bAge, Math.floor(edgeSMaxAgeSec));
  const swr = Math.max(0, Math.floor(swrSec));
  return {
    'Cache-Control': `public, max-age=${bAge}, s-maxage=${eAge}, stale-while-revalidate=${swr}`,
    'CDN-Cache-Control': `public, s-maxage=${eAge}, stale-while-revalidate=${swr}`,
    'Cloudflare-CDN-Cache-Control': `public, max-age=${eAge}, stale-while-revalidate=${swr}`,
  };
}

function cfFetchOptions(ttlSec: number): RequestInit {
  if (!getEdgeCache()) return {};
  return {
    cf: {
      cacheEverything: true,
      cacheTtl: Math.max(30, Math.floor(ttlSec)),
    },
  } as RequestInit;
}

type WaitUntilFn = (promise: Promise<unknown>) => void;

function getEdgeCache(): Cache | null {
  try {
    const cfCaches = (globalThis as unknown as { caches?: { default?: Cache } }).caches;
    return cfCaches?.default ?? null;
  } catch {
    return null;
  }
}

function edgeCacheUrl(key: string): string {
  return `https://edge-cache.enterxera.internal/${encodeURIComponent(key)}`;
}

async function getEdgeCachedJson<T>(key: string): Promise<T | null> {
  const cache = getEdgeCache();
  if (!cache) return null;
  try {
    const match = await cache.match(edgeCacheUrl(key));
    if (!match) return null;
    return (await match.json()) as T;
  } catch {
    return null;
  }
}

async function setEdgeCachedJson(
  key: string,
  value: unknown,
  ttlSec: number,
  waitUntil?: WaitUntilFn
): Promise<void> {
  const cache = getEdgeCache();
  if (!cache) return;
  try {
    const res = new Response(JSON.stringify(value), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': `public, max-age=${Math.max(10, Math.floor(ttlSec))}`,
      },
    });
    const putPromise = cache.put(edgeCacheUrl(key), res).catch(() => undefined);
    if (waitUntil) {
      waitUntil(putPromise);
    } else {
      await putPromise;
    }
  } catch {
    // Ignore edge cache write failures
  }
}

async function getEdgeCachedBinary(
  key: string
): Promise<{ contentType: string; data: ArrayBuffer } | null> {
  const cache = getEdgeCache();
  if (!cache) return null;
  try {
    const match = await cache.match(edgeCacheUrl(key));
    if (!match) return null;
    const contentType = match.headers.get('Content-Type') || 'image/png';
    const data = await match.arrayBuffer();
    return { contentType, data };
  } catch {
    return null;
  }
}

async function setEdgeCachedBinary(
  key: string,
  contentType: string,
  data: ArrayBuffer,
  ttlSec: number,
  waitUntil?: WaitUntilFn
): Promise<void> {
  const cache = getEdgeCache();
  if (!cache) return;
  try {
    const res = new Response(data.slice(0), {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Cache-Control': `public, max-age=${Math.max(60, Math.floor(ttlSec))}`,
      },
    });
    const putPromise = cache.put(edgeCacheUrl(key), res).catch(() => undefined);
    if (waitUntil) {
      waitUntil(putPromise);
    } else {
      await putPromise;
    }
  } catch {
    // Ignore edge cache write failures
  }
}

function jsonResponse(
  data: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {}
): Response {
  const isNoStore = status >= 400 || (extraHeaders['Cache-Control'] || '').includes('no-store');
  const cacheDefaults = isNoStore
    ? { 'Cache-Control': 'no-store' }
    : edgeCacheHeaders(120, 300, 600);
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      ...cacheDefaults,
      ...extraHeaders,
    },
  });
}

function privateJsonResponse(
  data: unknown,
  status = 200,
  requestOrigin?: string | null
): Response {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  };
  if (requestOrigin && /^https?:\/\//i.test(requestOrigin)) {
    headers['Access-Control-Allow-Origin'] = requestOrigin;
    headers['Vary'] = 'Origin';
  }
  return new Response(JSON.stringify(data), { status, headers });
}

interface AniZipEnrichment {
  titleLogo: string | null;
  heroBackdrop: string | null;
  bannerSrcSet: string | null;
  heroPoster: string | null;
  episodes: Array<{
    title: string;
    thumbnail: string | null;
    url: string;
    site: string;
    overview: string | null;
    runtime: number | null;
    airingAt?: number | null;
    isUpcoming?: boolean;
  }>;
}

interface TvdbVerifiedLogos {
  english: Array<{ artId: number; url: string }>;
  nonEnglish: string[];
}

function isSeasonSequelOrPart(titleHint?: string, romajiHint?: string | null): boolean {
  const combined = `${titleHint ?? ''} ${romajiHint ?? ''}`.trim();
  if (!combined) return false;
  if (
    /\b(season\s*[2-9]|2nd\s+season|3rd\s+season|[4-9]th\s+season|part\s*[2-9]|2nd\s+part|3rd\s+part|cour\s*[2-9]|2nd\s+cour|3rd\s+cour|final\s+season)\b/i.test(
      combined
    )
  ) {
    return true;
  }
  return /\b(II|III|IV|V)\b/.test(combined);
}

function extractSeasonNumber(titleHint?: string, romajiHint?: string | null): number {
  for (const hint of [titleHint, romajiHint]) {
    if (!hint) continue;
    const sMatch = hint.match(/\bseason\s*(\d+)\b/i);
    if (sMatch) return Math.max(1, Number(sMatch[1]));
    const ordMatch = hint.match(/\b(\d+)(?:st|nd|rd|th)\s+season\b/i);
    if (ordMatch) return Math.max(1, Number(ordMatch[1]));
    if (/\bfinal\s+season\b/i.test(hint)) return 4;
    if (/\bV\b/.test(hint)) return 5;
    if (/\bIV\b/.test(hint)) return 4;
    if (/\bIII\b/.test(hint)) return 3;
    if (/\bII\b/.test(hint)) return 2;
  }
  return 1;
}

interface TmdbArtworkResult {
  heroBackdrop: string | null;
  bannerSrcSet: string | null;
  heroPoster: string | null;
  isSeasonPoster: boolean;
  englishLogo: string | null;
}

interface TmdbImageAsset {
  file_path: string;
  iso_639_1: string | null;
  width: number;
  height: number;
  aspect_ratio?: number;
  vote_average: number;
  vote_count: number;
}

async function fetchTmdbJsonWithStatus<T>(
  apiPath: string,
  env: ApiEnv
): Promise<{ data: T | null; failed: boolean }> {
  const token = env.TMDB_READ_ACCESS_TOKEN?.trim();
  const apiKey = env.TMDB_API_KEY?.trim();
  if (!token && !apiKey) return { data: null, failed: false };

  const url = new URL(`https://api.themoviedb.org/3${apiPath}`);
  const headers: Record<string, string> = { Accept: 'application/json' };

  if (token) {
    headers.Authorization = `Bearer ${token}`;
  } else if (apiKey) {
    url.searchParams.set('api_key', apiKey);
  }

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(url.toString(), {
        headers,
        signal: AbortSignal.timeout(7000),
      });
      if (res.status === 404) {
        return { data: null, failed: false };
      }
      if ((res.status === 429 || res.status >= 500) && attempt === 0) {
        const retrySec = Number(res.headers.get('Retry-After') || 0);
        const delayMs =
          Number.isFinite(retrySec) && retrySec > 0
            ? Math.min(1200, Math.max(250, retrySec * 1000))
            : 380;
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        continue;
      }
      if (!res.ok) {
        return { data: null, failed: true };
      }
      return { data: (await res.json()) as T, failed: false };
    } catch {
      if (attempt === 0) {
        await new Promise((resolve) => setTimeout(resolve, 200));
        continue;
      }
      return { data: null, failed: true };
    }
  }
  return { data: null, failed: true };
}

async function fetchTmdbJson<T>(apiPath: string, env: ApiEnv): Promise<T | null> {
  const { data } = await fetchTmdbJsonWithStatus<T>(apiPath, env);
  return data;
}

interface TmdbSearchCandidate {
  id: number;
  name?: string;
  title?: string;
  original_name?: string;
  original_title?: string;
  original_language?: string;
  first_air_date?: string;
  release_date?: string;
  genre_ids?: number[];
  popularity?: number;
}

function isRelevantTmdbCandidate(
  r: TmdbSearchCandidate,
  queryTitle: string
): boolean {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const target = norm(queryTitle);
  const isAnim = Boolean(r.genre_ids?.includes(16));
  const isJa = r.original_language === 'ja';
  const names = [r.name, r.title, r.original_name, r.original_title]
    .filter((n): n is string => Boolean(n))
    .map(norm);
  const exactMatch = Boolean(target) && names.some((n) => n === target);
  const partialMatch =
    target.length >= 4 && names.some((n) => n.includes(target) || target.includes(n));
  return isAnim || isJa || exactMatch || partialMatch;
}

function pickBestTmdbSearchMatch(
  results: TmdbSearchCandidate[],
  queryTitle: string,
  yearHint?: number | null,
  isSequel = false
): number {
  if (results.length === 0) return 0;
  const relevant = results.filter((r) => isRelevantTmdbCandidate(r, queryTitle));
  if (relevant.length === 0) return 0;

  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const target = norm(queryTitle);

  const scored = relevant.map((r) => {
    const isAnim = r.genre_ids?.includes(16) ? 1 : 0;
    const isJa = r.original_language === 'ja' ? 1 : 0;
    const names = [r.name, r.title, r.original_name, r.original_title]
      .filter((n): n is string => Boolean(n))
      .map(norm);
    const exactMatch = names.some((n) => n === target) ? 1 : 0;
    const partialMatch =
      target.length >= 4 && names.some((n) => n.includes(target) || target.includes(n)) ? 1 : 0;
    const dateRaw = r.first_air_date || r.release_date || '';
    const yrMatch = dateRaw.match(/^(\d{4})/);
    const candYear = yrMatch ? Number(yrMatch[1]) : null;
    let yearBonus = 0;
    if (yearHint && candYear) {
      if (candYear === yearHint) yearBonus = 45;
      else if (Math.abs(candYear - yearHint) === 1) yearBonus = 20;
      else if (isSequel && candYear < yearHint && yearHint - candYear <= 15) yearBonus = 15;
      else if (candYear > yearHint + 1) yearBonus = -60;
      else if (!isSequel && yearHint - candYear >= 8) yearBonus = -35;
    }
    const score =
      isAnim * 100 +
      isJa * 50 +
      exactMatch * 40 +
      partialMatch * 15 +
      yearBonus +
      Math.min(10, Math.log10((r.popularity ?? 0) + 1));
    return { id: r.id, score };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored[0]?.id ?? 0;
}

async function resolveTmdbId(
  env: ApiEnv,
  tmdbIdRaw: number | string | null,
  mediaType: 'tv' | 'movie',
  titleHint?: string,
  imdbId?: string | null,
  romajiHint?: string | null,
  skipRawId = false,
  yearHint?: number | null,
  isSequel = false,
  waitUntil?: WaitUntilFn
): Promise<number> {
  let tmdbId = !skipRawId && tmdbIdRaw ? Number(tmdbIdRaw) : 0;
  if (Number.isInteger(tmdbId) && tmdbId > 0) return tmdbId;

  const resolveKey = `tmdb_resolved_id_v1:${mediaType}:${imdbId ?? ''}:${titleHint ?? ''}:${romajiHint ?? ''}:${yearHint ?? ''}:${isSequel ? '1' : '0'}`;
  const cachedId = getCached<number>(resolveKey);
  if (cachedId && cachedId > 0) return cachedId;

  const edgeId = await getEdgeCachedJson<number>(resolveKey);
  if (edgeId && edgeId > 0) {
    return setCached(resolveKey, edgeId, ANIZIP_TTL_MS);
  }

  if (imdbId) {
    const findRes = await fetchTmdbJson<{
      tv_results?: Array<{ id: number }>;
      movie_results?: Array<{ id: number }>;
    }>(`/find/${encodeURIComponent(imdbId)}?external_source=imdb_id`, env);
    tmdbId =
      mediaType === 'movie'
        ? findRes?.movie_results?.[0]?.id ?? findRes?.tv_results?.[0]?.id ?? 0
        : findRes?.tv_results?.[0]?.id ?? findRes?.movie_results?.[0]?.id ?? 0;
    if (tmdbId > 0) {
      await setEdgeCachedJson(resolveKey, tmdbId, 24 * 60 * 60, waitUntil);
      return setCached(resolveKey, tmdbId, ANIZIP_TTL_MS);
    }
  }

  const stripSeason = (raw: string) =>
    raw
      .replace(/\(\d{4}\)\s*$/i, '')
      .replace(/["'「」『』\[\]]/g, '')
      .replace(
        /[:\-–]?\s*(?:(?:The\s+)?Final\s+(?:Season|Chapters?)|Season\s*\d+|\d+(?:st|nd|rd|th)\s+Season|Part\s*\d+|\d+(?:st|nd|rd|th)\s+Part|Cour\s*\d+|Thousand-Year\s+Blood\s+War.*|Entertainment\s+District\s+Arc|Swordsmith\s+Village\s+Arc|Hashira\s+Training\s+Arc|Mugen\s+Train\s+Arc).*$/i,
        ''
      )
      .replace(/\s+(?:II|III|IV|V|[2-9])$/i, '')
      .trim();

  const queries: string[] = [];
  for (const candidate of [titleHint, romajiHint]) {
    if (!candidate) continue;
    const baseQuery = stripSeason(candidate) || candidate;
    if (baseQuery && !queries.includes(baseQuery)) queries.push(baseQuery);
    const colonBase = baseQuery.split(/[:\-–]/)[0]?.trim();
    if (colonBase && colonBase.length >= 4 && !queries.includes(colonBase)) {
      queries.push(colonBase);
    }
  }

  for (const q of queries) {
    const searchRes = await fetchTmdbJson<{ results?: TmdbSearchCandidate[] }>(
      `/search/${mediaType}?query=${encodeURIComponent(q)}&include_adult=false&language=en-US`,
      env
    );
    if (searchRes?.results && searchRes.results.length > 0) {
      const picked = pickBestTmdbSearchMatch(searchRes.results, q, yearHint, isSequel);
      if (picked > 0) {
        await setEdgeCachedJson(resolveKey, picked, 24 * 60 * 60, waitUntil);
        return setCached(resolveKey, picked, ANIZIP_TTL_MS);
      }
    }
  }

  return 0;
}

async function fetchTmdbArtwork(
  env: ApiEnv,
  tmdbIdRaw: number | string | null,
  formatHint: string,
  titleHint?: string,
  imdbId?: string | null,
  romajiHint?: string | null,
  yearHint?: number | null,
  waitUntil?: WaitUntilFn,
  preferredMediaType?: 'tv' | 'movie' | null,
  preferredSeasonNum?: number | null
): Promise<TmdbArtworkResult> {
  const empty: TmdbArtworkResult = {
    heroBackdrop: null,
    bannerSrcSet: null,
    heroPoster: null,
    isSeasonPoster: false,
    englishLogo: null,
  };

  const hasCreds = Boolean(
    env.TMDB_READ_ACCESS_TOKEN?.trim() || env.TMDB_API_KEY?.trim()
  );
  if (!hasCreds) return empty;

  const hasExplicitSeason =
    typeof preferredSeasonNum === 'number' &&
    Number.isInteger(preferredSeasonNum) &&
    preferredSeasonNum >= 0;
  const seasonNum = hasExplicitSeason
    ? preferredSeasonNum
    : extractSeasonNumber(titleHint, romajiHint);
  const isSequel =
    (hasExplicitSeason && preferredSeasonNum > 1) ||
    isSeasonSequelOrPart(titleHint, romajiHint);
  const mediaType: 'tv' | 'movie' =
    preferredMediaType ?? (formatHint === 'MOVIE' ? 'movie' : 'tv');

  const cacheKey = `tmdb_art_v4:${mediaType}:${tmdbIdRaw || imdbId || titleHint || romajiHint || ''}:s${seasonNum}:y${yearHint ?? ''}`;
  const cached = getCached<TmdbArtworkResult>(cacheKey);
  if (cached) return cached;

  const edgeCached = await getEdgeCachedJson<TmdbArtworkResult>(cacheKey);
  if (edgeCached) {
    return setCached(cacheKey, edgeCached, ANIZIP_TTL_MS);
  }

  let tmdbId = await resolveTmdbId(
    env,
    tmdbIdRaw,
    mediaType,
    titleHint,
    imdbId,
    romajiHint,
    false,
    yearHint,
    isSequel,
    waitUntil
  );
  if (!tmdbId) return setCached(cacheKey, empty, 60 * 60 * 1000);

  interface TmdbImagesResponse {
    backdrops?: TmdbImageAsset[];
    posters?: TmdbImageAsset[];
    logos?: TmdbImageAsset[];
  }

  let seriesImgs = await fetchTmdbJson<TmdbImagesResponse>(
    `/${mediaType}/${tmdbId}/images?include_image_language=en,null`,
    env
  );

  if (!seriesImgs && tmdbIdRaw) {
    const fallbackId = await resolveTmdbId(
      env,
      null,
      mediaType,
      titleHint,
      imdbId,
      romajiHint,
      true,
      yearHint,
      isSequel,
      waitUntil
    );
    if (fallbackId > 0 && fallbackId !== tmdbId) {
      tmdbId = fallbackId;
      seriesImgs = await fetchTmdbJson<TmdbImagesResponse>(
        `/${mediaType}/${tmdbId}/images?include_image_language=en,null`,
        env
      );
    }
  }

  const seasonImgs =
    mediaType === 'tv' && (seasonNum > 1 || (hasExplicitSeason && seasonNum === 0))
      ? await fetchTmdbJson<{ posters?: TmdbImageAsset[] }>(
          `/tv/${tmdbId}/season/${seasonNum}/images?include_image_language=en,null`,
          env
        )
      : null;

  const backdrops = [...(seriesImgs?.backdrops ?? [])].sort((a, b) => {
    const aTextless = a.iso_639_1 === null ? 1 : 0;
    const bTextless = b.iso_639_1 === null ? 1 : 0;
    if (aTextless !== bTextless) return bTextless - aTextless;
    const aScore = a.vote_average * Math.log2((a.vote_count ?? 0) + 2);
    const bScore = b.vote_average * Math.log2((b.vote_count ?? 0) + 2);
    return bScore - aScore;
  });

  const bestBackdrop = backdrops.find((b) => b.width >= 1280) ?? backdrops[0];
  const heroBackdrop = bestBackdrop
    ? `https://image.tmdb.org/t/p/w1280${bestBackdrop.file_path}`
    : null;
  const bannerSrcSet = bestBackdrop
    ? `https://image.tmdb.org/t/p/w780${bestBackdrop.file_path} 780w, https://image.tmdb.org/t/p/w1280${bestBackdrop.file_path} 1280w`
    : null;

  const hasSeasonPosters = Boolean(seasonImgs?.posters && seasonImgs.posters.length > 0);
  const posterPool = hasSeasonPosters ? seasonImgs!.posters! : seriesImgs?.posters ?? [];
  const sortedPosters = [...posterPool].sort((a, b) => {
    const aEn = a.iso_639_1 === 'en' ? 1 : 0;
    const bEn = b.iso_639_1 === 'en' ? 1 : 0;
    if (aEn !== bEn) return bEn - aEn;
    return b.vote_average - a.vote_average;
  });
  const bestPoster = sortedPosters[0];
  const heroPoster = bestPoster
    ? `https://image.tmdb.org/t/p/w500${bestPoster.file_path}`
    : null;

  const logoQualityTier = (l: TmdbImageAsset): number => {
    const isSvg = l.file_path.toLowerCase().endsWith('.svg');
    if (isSvg || (l.width ?? 0) >= 600) return 2;
    if ((l.width ?? 0) >= 350) return 1;
    return 0;
  };

  const enLogos = [...(seriesImgs?.logos ?? [])]
    .filter((l) => {
      if (l.iso_639_1 !== 'en') return false;
      const lower = l.file_path.toLowerCase();
      return lower.endsWith('.png') || lower.endsWith('.svg');
    })
    .sort((a, b) => {
      const tierDiff = logoQualityTier(b) - logoQualityTier(a);
      if (tierDiff !== 0) return tierDiff;
      const aPng = a.file_path.toLowerCase().endsWith('.png') ? 1 : 0;
      const bPng = b.file_path.toLowerCase().endsWith('.png') ? 1 : 0;
      if (aPng !== bPng) return bPng - aPng;
      const aScore = a.vote_average * Math.log2((a.vote_count ?? 0) + 2);
      const bScore = b.vote_average * Math.log2((b.vote_count ?? 0) + 2);
      if (Math.abs(bScore - aScore) > 0.25) return bScore - aScore;
      return (b.width ?? 0) - (a.width ?? 0);
    });

  const bestEnLogo = enLogos[0];
  const englishLogo = bestEnLogo
    ? `https://image.tmdb.org/t/p/${bestEnLogo.file_path.toLowerCase().endsWith('.svg') ? 'original' : 'w500'}${bestEnLogo.file_path}`
    : null;

  const result: TmdbArtworkResult = {
    heroBackdrop,
    bannerSrcSet,
    heroPoster,
    isSeasonPoster: hasSeasonPosters,
    englishLogo,
  };
  await setEdgeCachedJson(cacheKey, result, 12 * 60 * 60, waitUntil);
  return setCached(cacheKey, result, ANIZIP_TTL_MS);
}

async function fetchContentLength(url: string): Promise<number | null> {
  try {
    const res = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(1600) });
    if (!res.ok) return null;
    const len = Number(res.headers.get('content-length'));
    return Number.isFinite(len) && len > 0 ? len : null;
  } catch {
    return null;
  }
}

async function fetchTvdbVerifiedClearlogos(
  tvdbId: number,
  maxCandidates = 8,
  waitUntil?: WaitUntilFn
): Promise<TvdbVerifiedLogos> {
  const cacheKey = `tvdb_en_logos:${tvdbId}`;
  const cached = getCached<TvdbVerifiedLogos>(cacheKey);
  if (cached) return cached;

  const edgeCached = await getEdgeCachedJson<TvdbVerifiedLogos>(cacheKey);
  if (edgeCached) {
    return setCached(cacheKey, edgeCached, TVDB_LOGO_TTL_MS);
  }

  const empty: TvdbVerifiedLogos = { english: [], nonEnglish: [] };
  try {
    const res = await fetch(`https://thetvdb.com/dereferrer/series/${tvdbId}`, {
      redirect: 'follow',
      signal: AbortSignal.timeout(2600),
    });
    if (!res.ok) return setCached(cacheKey, empty, 60 * 60 * 1000);

    const html = await res.text();
    const matches = [
      ...html.matchAll(
        /data-id="(\d+)"[^>]*>\s*<img\s+data-src="(https:\/\/artworks\.thetvdb\.com\/banners\/[^"]*clearlogo[^"]*\.png)"/gi
      ),
    ];

    const seen = new Set<string>();
    const candidates: Array<{ artId: number; url: string }> = [];
    for (const m of matches) {
      const artId = Number(m[1]);
      const url = m[2];
      if (!Number.isFinite(artId) || seen.has(url)) continue;
      seen.add(url);
      candidates.push({ artId, url });
      if (candidates.length >= maxCandidates) break;
    }

    if (candidates.length === 0) {
      await setEdgeCachedJson(cacheKey, empty, 6 * 60 * 60, waitUntil);
      return setCached(cacheKey, empty, TVDB_LOGO_TTL_MS);
    }

    const checks = await Promise.allSettled(
      candidates.map(async (c) => {
        const artRes = await fetch(`https://thetvdb.com/artwork/${c.artId}`, {
          signal: AbortSignal.timeout(2000),
        });
        if (!artRes.ok) return { ...c, lang: 'Unknown' };
        const artHtml = await artRes.text();
        const langMatch = artHtml.match(/Language<\/strong>\s*<span>([^<]+)/i);
        const lang = langMatch ? langMatch[1].trim() : 'Unknown';
        return { ...c, lang };
      })
    );

    const english: Array<{ artId: number; url: string }> = [];
    const nonEnglish: string[] = [];

    for (const item of checks) {
      if (item.status !== 'fulfilled') continue;
      if (item.value.lang.toLowerCase() === 'english') {
        english.push({ artId: item.value.artId, url: item.value.url });
      } else if (item.value.lang !== 'Unknown') {
        nonEnglish.push(item.value.url);
      }
    }

    english.sort((a, b) => a.artId - b.artId);
    const result = { english, nonEnglish };
    await setEdgeCachedJson(cacheKey, result, 24 * 60 * 60, waitUntil);
    return setCached(cacheKey, result, TVDB_LOGO_TTL_MS);
  } catch {
    return setCached(cacheKey, empty, 30 * 60 * 1000);
  }
}

interface TmdbEpisodeItem {
  episode_number: number;
  season_number: number;
  name?: string;
  overview?: string;
  runtime?: number | null;
  still_path?: string | null;
  air_date?: string | null;
}

interface TmdbTvDetails {
  id: number;
  seasons?: Array<{
    season_number: number;
    episode_count: number;
    air_date?: string | null;
    name?: string;
  }>;
}

interface TmdbMovieDetails {
  id: number;
  title?: string;
  overview?: string;
  runtime?: number | null;
  backdrop_path?: string | null;
}

interface AniZipMappingResponse {
  images?: Array<{ coverType?: string; url?: string }>;
  mappings?: {
    mal_id?: number | null;
    anilist_id?: number | null;
    imdb_id?: string | null;
    thetvdb_id?: number | null;
    themoviedb_id?: string | number | null;
  };
  episodes?: Record<
    string,
    {
      episode?: string;
      episodeNumber?: number;
      seasonNumber?: number;
      absoluteEpisodeNumber?: number;
      airDate?: string;
      title?: { en?: string; 'x-jat'?: string; ja?: string };
      overview?: string;
      summary?: string;
      runtime?: number;
      length?: number;
      image?: string;
    }
  >;
}

async function fetchMalJson<T>(
  apiPath: string,
  env: ApiEnv,
  ttlMs = 10 * 60 * 1000,
  waitUntil?: WaitUntilFn
): Promise<T | null> {
  const clientId = env.MAL_CLIENT_ID?.trim();
  if (!clientId) return null;

  const cacheKey = `mal_v2:${apiPath}`;
  const cached = getCached<T>(cacheKey);
  if (cached) return cached;

  const edgeCached = await getEdgeCachedJson<T>(cacheKey);
  if (edgeCached) {
    return setCached(cacheKey, edgeCached, ttlMs);
  }

  try {
    const res = await fetch(`${MAL_API_BASE}${apiPath}`, {
      headers: {
        'X-MAL-CLIENT-ID': clientId,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(7000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as T;
    setCached(cacheKey, data, ttlMs);
    await setEdgeCachedJson(cacheKey, data, Math.max(60, Math.floor(ttlMs / 1000)), waitUntil);
    return data;
  } catch {
    return null;
  }
}

interface PublicMalStatsPayload {
  malScore: number | null;
  malRank: number | null;
  malPopularityRank: number | null;
  malMembers: number | null;
  malScoringUsers: number | null;
}

function parseFormattedInt(raw: string | undefined): number | null {
  if (!raw) return null;
  const parsed = Number(raw.replace(/,/g, '').trim());
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

async function fetchPublicMalStats(
  malId: number,
  waitUntil?: WaitUntilFn
): Promise<PublicMalStatsPayload | null> {
  const cacheKey = `mal_public_stats_v1:${malId}`;
  const cached = getCached<PublicMalStatsPayload>(cacheKey);
  if (cached) return cached;

  const edgeCached = await getEdgeCachedJson<PublicMalStatsPayload>(cacheKey);
  if (edgeCached) {
    return setCached(cacheKey, edgeCached, 30 * 60 * 1000);
  }

  let stats: PublicMalStatsPayload | null = null;

  // 1. Official MyAnimeList series page microdata
  try {
    const res = await fetch(`https://myanimelist.net/anime/${malId}`, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; EnterXEraBot/1.0; +https://enterxera.com)',
        Accept: 'text/html,application/xhtml+xml',
      },
      signal: AbortSignal.timeout(4500),
    });
    if (res.ok) {
      const html = await res.text();
      const scoreMatch =
        html.match(/itemprop="ratingValue"[^>]*>\s*([\d.]+)\s*</i) ||
        html.match(/class="score-label[^"]*"[^>]*>\s*([\d.]+)\s*</i);
      const rawScore = scoreMatch ? Number(scoreMatch[1]) : NaN;
      const malScore =
        Number.isFinite(rawScore) && rawScore > 0 && rawScore <= 10
          ? Number(rawScore.toFixed(2))
          : null;

      const ratersMatch =
        html.match(/itemprop="ratingCount"[^>]*>\s*([\d,]+)\s*</i) ||
        html.match(/scored by[^0-9<]*<[^>]*>([\d,]+)<\/span>\s*[\d,]*\s*users/i);
      const rankMatch = html.match(
        /class="numbers ranked"[\s\S]{0,220}?<strong>\s*#([\d,]+)\s*<\/strong>/i
      );
      const popMatch = html.match(
        /class="numbers popularity"[\s\S]{0,180}?<strong>\s*#([\d,]+)\s*<\/strong>/i
      );
      const membersMatch = html.match(
        /class="numbers members"[\s\S]{0,180}?<strong>\s*([\d,]+)\s*<\/strong>/i
      );

      const parsed: PublicMalStatsPayload = {
        malScore,
        malRank: parseFormattedInt(rankMatch?.[1]),
        malPopularityRank: parseFormattedInt(popMatch?.[1]),
        malMembers: parseFormattedInt(membersMatch?.[1]),
        malScoringUsers: parseFormattedInt(ratersMatch?.[1]),
      };

      if (
        parsed.malScore !== null ||
        parsed.malMembers !== null ||
        parsed.malRank !== null ||
        parsed.malScoringUsers !== null
      ) {
        stats = parsed;
      }
    }
  } catch {
    // Fall through to Jikan v4 fallback
  }

  // 2. Public Jikan v4 MAL mirror fallback
  if (!stats) {
    try {
      const jikanRes = await fetch(`https://api.jikan.moe/v4/anime/${malId}`, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(3500),
      });
      if (jikanRes.ok) {
        const json = (await jikanRes.json()) as {
          data?: {
            score?: number | null;
            scored_by?: number | null;
            rank?: number | null;
            popularity?: number | null;
            members?: number | null;
          };
        };
        const d = json.data;
        if (d) {
          const malScore =
            typeof d.score === 'number' && Number.isFinite(d.score) && d.score > 0
              ? Number(d.score.toFixed(2))
              : null;
          const parsed: PublicMalStatsPayload = {
            malScore,
            malRank: typeof d.rank === 'number' && d.rank > 0 ? d.rank : null,
            malPopularityRank:
              typeof d.popularity === 'number' && d.popularity > 0 ? d.popularity : null,
            malMembers: typeof d.members === 'number' && d.members > 0 ? d.members : null,
            malScoringUsers:
              typeof d.scored_by === 'number' && d.scored_by > 0 ? d.scored_by : null,
          };
          if (
            parsed.malScore !== null ||
            parsed.malMembers !== null ||
            parsed.malRank !== null ||
            parsed.malScoringUsers !== null
          ) {
            stats = parsed;
          }
        }
      }
    } catch {
      // Non-fatal fallback
    }
  }

  if (stats) {
    setCached(cacheKey, stats, 30 * 60 * 1000);
    await setEdgeCachedJson(cacheKey, stats, 30 * 60, waitUntil);
  }
  return stats;
}

interface JikanThemesAndSourcePayload {
  themeSongs: { openings: string[]; endings: string[] };
  ageRating: string | null;
  jikanExternalLinks: Array<{ name: string; url: string }>;
  sourceMaterial: {
    source: string | null;
    title: string | null;
    format: string | null;
    status: string | null;
    volumes: number | null;
    chapters: number | null;
    malId: number | null;
  } | null;
}

function classifyExternalLinkCategory(
  siteName: string,
  url: string,
  rawType?: string | null
): AnimeExternalLinkItem['category'] {
  const typeUpper = (rawType ?? '').toUpperCase();
  if (typeUpper === 'STREAMING') return 'streaming';
  const lowSite = siteName.toLowerCase();
  const lowUrl = url.toLowerCase();
  if (
    lowSite.includes('twitter') ||
    lowSite === 'x' ||
    lowUrl.includes('twitter.com') ||
    lowUrl.includes('x.com/') ||
    lowSite.includes('youtube') ||
    lowSite.includes('instagram') ||
    lowSite.includes('tiktok')
  ) {
    return 'social';
  }
  if (
    lowSite.includes('official') ||
    (!lowUrl.includes('wikipedia.org') &&
      !lowUrl.includes('anidb.net') &&
      !lowUrl.includes('animenewsnetwork.com') &&
      !lowUrl.includes('myanimelist.net') &&
      !lowUrl.includes('anilist.co') &&
      !lowUrl.includes('fandom.com') &&
      !lowUrl.includes('syoboi.jp') &&
      typeUpper !== 'INFO')
  ) {
    return 'official';
  }
  return 'info';
}

function mergeAnimeExternalLinks(
  malId: number,
  anilistLinks: RawExternalLink[],
  jikanLinks: Array<{ name: string; url: string }>
): AnimeExternalLinkItem[] {
  const out: AnimeExternalLinkItem[] = [];
  const seenUrls = new Set<string>();
  const seenLabels = new Set<string>();

  const pushLink = (siteRaw: string, urlRaw: string, rawType?: string | null) => {
    const url = urlRaw.trim();
    const site = siteRaw.trim();
    if (!site || !url) return;
    let parsed: URL;
    try {
      parsed = new URL(url);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return;
    } catch {
      return;
    }
    const normUrl = parsed.toString().replace(/\/+$/, '').toLowerCase();
    const category = classifyExternalLinkCategory(site, parsed.toString(), rawType);
    if (category === 'streaming') return; // streaming providers already have dedicated Where to Watch section
    const labelKey = `${category}:${site.toLowerCase()}`;
    if (seenUrls.has(normUrl) || (seenLabels.has(labelKey) && site.toLowerCase() !== 'official site')) {
      return;
    }
    seenUrls.add(normUrl);
    seenLabels.add(labelKey);
    out.push({
      site: site === 'Twitter' ? 'X (Twitter)' : site,
      url: parsed.toString(),
      category,
    });
  };

  for (const l of anilistLinks) {
    if (l.site && l.url) {
      pushLink(l.site, l.url, l.type);
    }
  }
  for (const l of jikanLinks) {
    if (l.name && l.url) {
      pushLink(l.name, l.url);
    }
  }
  pushLink('MyAnimeList', `https://myanimelist.net/anime/${malId}`, 'INFO');

  const priority = (cat: AnimeExternalLinkItem['category']) =>
    cat === 'official' ? 0 : cat === 'social' ? 1 : 2;
  return out.sort((a, b) => priority(a.category) - priority(b.category)).slice(0, 14);
}

async function fetchJikanThemesAndSource(
  malId: number,
  skipMangaLookup: boolean,
  waitUntil?: (p: Promise<unknown>) => void
): Promise<JikanThemesAndSourcePayload> {
  const cacheKey = `jikan_themes_src_v2:${malId}:${skipMangaLookup ? 'themes' : 'full'}`;
  const mem = getCached<JikanThemesAndSourcePayload>(cacheKey);
  if (mem) return mem;

  const edge = await getEdgeCachedJson<JikanThemesAndSourcePayload>(cacheKey);
  if (edge) {
    setCached(cacheKey, edge, 6 * 60 * 60 * 1000);
    return edge;
  }

  let openings: string[] = [];
  let endings: string[] = [];
  let ageRating: string | null = null;
  let jikanExternalLinks: Array<{ name: string; url: string }> = [];
  let sourceMaterial: JikanThemesAndSourcePayload['sourceMaterial'] = null;
  let fetchedAnimeOk = false;

  try {
    const res = await fetch(`https://api.jikan.moe/v4/anime/${malId}/full`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(3500),
    });
    if (res.ok) {
      fetchedAnimeOk = true;
      const json = (await res.json()) as {
        data?: {
          source?: string | null;
          rating?: string | null;
          external?: Array<{ name?: string; url?: string }>;
          theme?: {
            openings?: string[];
            endings?: string[];
          };
          relations?: Array<{
            relation?: string;
            entry?: Array<{
              mal_id?: number;
              type?: string;
              name?: string;
            }>;
          }>;
        };
      };
      const d = json.data;
      if (d?.rating && typeof d.rating === 'string' && !/^none$/i.test(d.rating.trim())) {
        ageRating = d.rating.trim();
      }
      if (Array.isArray(d?.external)) {
        jikanExternalLinks = d.external
          .filter(
            (e): e is { name: string; url: string } =>
              typeof e?.name === 'string' &&
              typeof e?.url === 'string' &&
              e.name.trim().length > 0 &&
              /^https?:\/\//i.test(e.url.trim())
          )
          .slice(0, 16);
      }
      if (d?.theme) {
        const cleanThemes = (arr: unknown): string[] =>
          Array.isArray(arr)
            ? arr
                .map((s) => (typeof s === 'string' ? s.trim() : ''))
                .filter((s) => s.length > 0 && !/^none$/i.test(s))
                .slice(0, 30)
            : [];
        openings = cleanThemes(d.theme.openings);
        endings = cleanThemes(d.theme.endings);
      }

      const adaptationRel = (d?.relations ?? []).find(
        (rel) =>
          rel.relation &&
          /^(adaptation|source)$/i.test(rel.relation.trim()) &&
          Array.isArray(rel.entry) &&
          rel.entry.some((e) => e.type === 'manga' && Number(e.mal_id) > 0)
      );
      const mangaEntry = adaptationRel?.entry?.find(
        (e) => e.type === 'manga' && Number(e.mal_id) > 0
      );

      if (mangaEntry?.mal_id) {
        const mangaId = Number(mangaEntry.mal_id);
        sourceMaterial = {
          source: d?.source ? d.source.toUpperCase().replace(/\s+/g, '_') : null,
          title: mangaEntry.name?.trim() || null,
          format: null,
          status: null,
          volumes: null,
          chapters: null,
          malId: mangaId,
        };

        if (!skipMangaLookup) {
          try {
            const mangaRes = await fetch(`https://api.jikan.moe/v4/manga/${mangaId}`, {
              headers: { Accept: 'application/json' },
              signal: AbortSignal.timeout(2600),
            });
            if (mangaRes.ok) {
              const mJson = (await mangaRes.json()) as {
                data?: {
                  title?: string | null;
                  title_english?: string | null;
                  type?: string | null;
                  status?: string | null;
                  volumes?: number | null;
                  chapters?: number | null;
                };
              };
              const md = mJson.data;
              if (md) {
                sourceMaterial = {
                  source: sourceMaterial.source,
                  title: md.title_english?.trim() || md.title?.trim() || sourceMaterial.title,
                  format: md.type?.trim() || null,
                  status: md.status?.trim() || null,
                  volumes: typeof md.volumes === 'number' && md.volumes > 0 ? md.volumes : null,
                  chapters: typeof md.chapters === 'number' && md.chapters > 0 ? md.chapters : null,
                  malId: mangaId,
                };
              }
            }
          } catch {
            // Non-fatal: still keep manga malId and title
          }
        }
      }
    }
  } catch {
    // Non-fatal fallback
  }

  const result: JikanThemesAndSourcePayload = {
    themeSongs: { openings, endings },
    ageRating,
    jikanExternalLinks,
    sourceMaterial,
  };

  const ttlMs = fetchedAnimeOk ? 12 * 60 * 60 * 1000 : 5 * 60 * 1000;
  setCached(cacheKey, result, ttlMs);
  if (fetchedAnimeOk) {
    await setEdgeCachedJson(cacheKey, result, 12 * 60 * 60, waitUntil);
  }
  return result;
}

type EpisodeFlagsRecord = Record<number, { isFiller?: boolean; isRecap?: boolean }>;

async function fetchJikanEpisodeFlags(
  malId: number,
  expectedEpisodes: number | null,
  waitUntil?: (p: Promise<unknown>) => void
): Promise<EpisodeFlagsRecord> {
  if (expectedEpisodes !== null && expectedEpisodes <= 1) {
    return {};
  }

  const cacheKey = `jikan_ep_flags_v1:${malId}`;
  const mem = getCached<EpisodeFlagsRecord>(cacheKey);
  if (mem) return mem;

  const edge = await getEdgeCachedJson<EpisodeFlagsRecord>(cacheKey);
  if (edge) {
    setCached(cacheKey, edge, 12 * 60 * 60 * 1000);
    return edge;
  }

  const flags: EpisodeFlagsRecord = {};
  let fetchedOk = false;

  interface JikanEpPage {
    pagination?: { last_visible_page?: number; has_next_page?: boolean };
    data?: Array<{ mal_id?: number; filler?: boolean; recap?: boolean }>;
  }

  const collectPage = (json: JikanEpPage) => {
    for (const row of json.data ?? []) {
      const epNum = Math.trunc(Number(row.mal_id));
      if (!Number.isInteger(epNum) || epNum <= 0) continue;
      if (row.filler || row.recap) {
        flags[epNum] = {
          ...(row.filler ? { isFiller: true } : {}),
          ...(row.recap ? { isRecap: true } : {}),
        };
      }
    }
  };

  try {
    const res1 = await fetch(`https://api.jikan.moe/v4/anime/${malId}/episodes?page=1`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(3000),
    });
    if (res1.ok) {
      fetchedOk = true;
      const p1 = (await res1.json()) as JikanEpPage;
      collectPage(p1);

      const lastPage = Math.min(10, Math.max(1, Number(p1.pagination?.last_visible_page ?? 1)));
      if (lastPage > 1 && p1.pagination?.has_next_page) {
        const pageNumbers: number[] = [];
        for (let p = 2; p <= lastPage; p++) {
          pageNumbers.push(p);
        }
        // Fetch remaining pages gently in batches of 3 to respect Jikan rate limits
        for (let i = 0; i < pageNumbers.length; i += 3) {
          const batch = pageNumbers.slice(i, i + 3);
          const results = await Promise.allSettled(
            batch.map(async (pageNum) => {
              const r = await fetch(
                `https://api.jikan.moe/v4/anime/${malId}/episodes?page=${pageNum}`,
                {
                  headers: { Accept: 'application/json' },
                  signal: AbortSignal.timeout(2600),
                }
              );
              if (!r.ok) return null;
              return (await r.json()) as JikanEpPage;
            })
          );
          for (const r of results) {
            if (r.status === 'fulfilled' && r.value) {
              collectPage(r.value);
            }
          }
        }
      }
    }
  } catch {
    // Non-fatal fallback
  }

  setCached(cacheKey, flags, fetchedOk ? 12 * 60 * 60 * 1000 : 10 * 60 * 1000);
  if (fetchedOk) {
    await setEdgeCachedJson(cacheKey, flags, 12 * 60 * 60, waitUntil);
  }
  return flags;
}

function attachEpisodeFillerFlags(
  episodes: StreamingEpisodeItem[],
  flags: EpisodeFlagsRecord
): StreamingEpisodeItem[] {
  if (!episodes.length) return episodes;
  const flagKeys = Object.keys(flags);
  if (flagKeys.length === 0) return episodes;

  return episodes.map((ep, idx) => {
    const parsedNum = parseEpisodeNumberFromTitle(ep.title);
    const epNum = parsedNum !== Number.MAX_SAFE_INTEGER ? parsedNum : idx + 1;
    const matched = flags[epNum];
    if (!matched) return ep;
    return {
      ...ep,
      ...(matched.isFiller ? { isFiller: true } : {}),
      ...(matched.isRecap ? { isRecap: true } : {}),
    };
  });
}

function getCurrentMalSeasonInfo(now = new Date()): {
  year: number;
  season: 'winter' | 'spring' | 'summer' | 'fall';
} {
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth() + 1;
  const season =
    month <= 3 ? 'winter' : month <= 6 ? 'spring' : month <= 9 ? 'summer' : 'fall';
  return { year, season };
}

async function fetchTmdbSeasonEpisodesWithStatus(
  tmdbId: number,
  seasonNumber: number,
  env: ApiEnv,
  waitUntil?: WaitUntilFn
): Promise<{ eps: TmdbEpisodeItem[]; failed: boolean; fromCache: boolean }> {
  const cacheKey = `tmdb_season_eps_v2:${tmdbId}:s${seasonNumber}`;
  const cached = getCached<TmdbEpisodeItem[]>(cacheKey);
  if (cached) return { eps: cached, failed: false, fromCache: true };

  const edgeCached = await getEdgeCachedJson<TmdbEpisodeItem[]>(cacheKey);
  if (edgeCached && edgeCached.length > 0) {
    return {
      eps: setCached(cacheKey, edgeCached, ANIZIP_TTL_MS),
      failed: false,
      fromCache: true,
    };
  }

  const { data: seasonData, failed } = await fetchTmdbJsonWithStatus<{
    episodes?: TmdbEpisodeItem[];
  }>(`/tv/${tmdbId}/season/${seasonNumber}?language=en-US`, env);

  if (failed) {
    // Do not poison cache with [] on transient TMDB / subrequest failures
    return { eps: [], failed: true, fromCache: false };
  }

  const eps = Array.isArray(seasonData?.episodes) ? seasonData.episodes : [];
  if (eps.length > 0) {
    await setEdgeCachedJson(cacheKey, eps, 6 * 60 * 60, waitUntil);
  }
  return {
    eps: setCached(cacheKey, eps, eps.length > 0 ? ANIZIP_TTL_MS : 10 * 60 * 1000),
    failed: false,
    fromCache: false,
  };
}

async function fetchTmdbSeasonEpisodes(
  tmdbId: number,
  seasonNumber: number,
  env: ApiEnv,
  waitUntil?: WaitUntilFn
): Promise<TmdbEpisodeItem[]> {
  const { eps } = await fetchTmdbSeasonEpisodesWithStatus(tmdbId, seasonNumber, env, waitUntil);
  return eps;
}

async function fetchTmdbSeasonsInBatches(
  tmdbId: number,
  seasonsList: number[],
  env: ApiEnv,
  waitUntil?: WaitUntilFn,
  maxUncachedFetches = 18,
  batchSize = 5
): Promise<{
  seasonsMap: Map<number, TmdbEpisodeItem[]>;
  failedCount: number;
  skippedCount: number;
  uncachedFetched: number;
}> {
  const seasonsMap = new Map<number, TmdbEpisodeItem[]>();
  let failedCount = 0;
  let skippedCount = 0;
  let uncachedFetched = 0;

  const remainingToFetch: number[] = [];
  for (const sNum of seasonsList) {
    const memHit = getCached<TmdbEpisodeItem[]>(`tmdb_season_eps_v2:${tmdbId}:s${sNum}`);
    if (memHit) {
      seasonsMap.set(sNum, memHit);
    } else {
      remainingToFetch.push(sNum);
    }
  }

  for (let i = 0; i < remainingToFetch.length; i += batchSize) {
    if (uncachedFetched >= maxUncachedFetches) {
      skippedCount += remainingToFetch.length - i;
      break;
    }
    const slice = remainingToFetch.slice(i, i + batchSize);
    const results = await Promise.all(
      slice.map(async (sNum) => ({
        sNum,
        res: await fetchTmdbSeasonEpisodesWithStatus(tmdbId, sNum, env, waitUntil),
      }))
    );
    for (const { sNum, res } of results) {
      if (!res.fromCache) {
        uncachedFetched += 1;
      }
      if (res.failed) {
        failedCount += 1;
      } else {
        seasonsMap.set(sNum, res.eps);
      }
    }
  }

  return { seasonsMap, failedCount, skippedCount, uncachedFetched };
}

async function fetchTmdbTvDetails(
  tmdbId: number,
  env: ApiEnv,
  waitUntil?: WaitUntilFn
): Promise<TmdbTvDetails | null> {
  const cacheKey = `tmdb_tv_info_v1:${tmdbId}`;
  const cached = getCached<TmdbTvDetails | null>(cacheKey);
  if (cached !== null || apiCache.has(cacheKey)) return cached;

  const edgeCached = await getEdgeCachedJson<TmdbTvDetails>(cacheKey);
  if (edgeCached) {
    return setCached(cacheKey, edgeCached, ANIZIP_TTL_MS);
  }

  const data = await fetchTmdbJson<TmdbTvDetails>(`/tv/${tmdbId}?language=en-US`, env);
  if (data) {
    await setEdgeCachedJson(cacheKey, data, 6 * 60 * 60, waitUntil);
  }
  return setCached(cacheKey, data, data ? ANIZIP_TTL_MS : 5 * 60 * 1000);
}

function parseDateMs(raw?: string | null): number | null {
  if (!raw) return null;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? ms : null;
}

function titleBigramSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const bigrams = new Map<string, number>();
  for (let i = 0; i < a.length - 1; i++) {
    const bg = a.slice(i, i + 2);
    bigrams.set(bg, (bigrams.get(bg) ?? 0) + 1);
  }
  let matches = 0;
  for (let i = 0; i < b.length - 1; i++) {
    const bg = b.slice(i, i + 2);
    const cnt = bigrams.get(bg) ?? 0;
    if (cnt > 0) {
      bigrams.set(bg, cnt - 1);
      matches++;
    }
  }
  return (2 * matches) / (a.length - 1 + (b.length - 1));
}

function normalizeCleanTitle(raw?: string | null): string {
  if (!raw) return '';
  return raw
    .replace(/^Episode\s+\d+(?:\.\d+)?\s*[-–:]\s*/i, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function inferTmdbSeasonFromDate(
  tvInfo: TmdbTvDetails | null,
  startYear: number | null,
  startMonth: number | null,
  titleHint?: string,
  romajiHint?: string | null
): number {
  const regularSeasons = (tvInfo?.seasons ?? []).filter(
    (s) => s.season_number > 0 && (s.episode_count ?? 0) > 0
  );
  if (startYear && regularSeasons.length > 0) {
    const targetMs = Date.UTC(startYear, Math.max(0, (startMonth ?? 1) - 1), 15);
    let bestSeason = 0;
    let bestDiff = Infinity;
    for (const s of regularSeasons) {
      const ms = parseDateMs(s.air_date);
      if (ms === null) continue;
      const diffDays = Math.abs(ms - targetMs) / (1000 * 60 * 60 * 24);
      const toleranceDays = startMonth ? 95 : 195;
      if (diffDays <= toleranceDays && diffDays < bestDiff) {
        bestDiff = diffDays;
        bestSeason = s.season_number;
      }
    }
    if (bestSeason > 0) return bestSeason;

    // Fallback for split-cour / second part of an earlier TMDB season (e.g. Bleach TYBW P2, Demon Slayer Entertainment District)
    let latestPriorSeason = 0;
    let latestPriorMs = -Infinity;
    for (const s of regularSeasons) {
      const ms = parseDateMs(s.air_date);
      if (ms === null) continue;
      if (ms <= targetMs + 21 * 24 * 60 * 60 * 1000 && ms > latestPriorMs) {
        latestPriorMs = ms;
        latestPriorSeason = s.season_number;
      }
    }
    if (latestPriorSeason > 0) return latestPriorSeason;
  }
  return extractSeasonNumber(titleHint, romajiHint);
}

function selectCandidateTmdbSeasons(
  tvInfo: TmdbTvDetails | null,
  azEntries: Array<[string, NonNullable<AniZipMappingResponse['episodes']>[string]]>,
  inferredSeason: number,
  startYearHint: number | null,
  startMonthHint: number | null,
  formatHint: string
): { seasonsList: number[]; singleSeasonOnly: boolean } {
  const validSeasons = (tvInfo?.seasons ?? []).filter(
    (s) => s.season_number >= 0 && (s.episode_count ?? 0) > 0
  );
  const nonZeroSeasons = validSeasons
    .filter((s) => s.season_number > 0)
    .sort((a, b) => a.season_number - b.season_number);
  const validSet = new Set(validSeasons.map((s) => s.season_number));
  const singleSeasonOnly = nonZeroSeasons.length === 1;

  const prioritized = new Set<number>();
  const addIfValid = (sNum: number) => {
    if (validSet.size === 0) {
      if (sNum >= 0) prioritized.add(sNum);
    } else if (validSet.has(sNum)) {
      prioritized.add(sNum);
    }
  };

  // 1. Inferred TMDB season + immediate neighbor (handles TVDB vs TMDB season shifts like Demon Slayer)
  addIfValid(inferredSeason);
  if (inferredSeason > 1) addIfValid(inferredSeason - 1);

  // 2. Date-window overlapping TMDB seasons from AniZip episode airDates or series premiere
  let minAirMs = Infinity;
  let maxAirMs = -Infinity;
  for (const [, azEp] of azEntries) {
    const ms = parseDateMs(azEp.airDate);
    if (ms !== null) {
      if (ms < minAirMs) minAirMs = ms;
      if (ms > maxAirMs) maxAirMs = ms;
    }
  }
  if (!Number.isFinite(minAirMs) && startYearHint) {
    minAirMs = Date.UTC(startYearHint, Math.max(0, (startMonthHint ?? 1) - 1), 1);
    maxAirMs = minAirMs + 180 * 24 * 60 * 60 * 1000;
  }

  if (Number.isFinite(minAirMs) && nonZeroSeasons.length > 0) {
    const DAY_MS = 24 * 60 * 60 * 1000;
    let latestSeasonBeforeStart = 0;
    let latestBeforeMs = -Infinity;

    for (const s of nonZeroSeasons) {
      const sMs = parseDateMs(s.air_date);
      if (sMs === null) continue;
      if (sMs <= minAirMs + 14 * DAY_MS && sMs > latestBeforeMs) {
        latestBeforeMs = sMs;
        latestSeasonBeforeStart = s.season_number;
      }
      if (sMs >= minAirMs - 380 * DAY_MS && sMs <= maxAirMs + 45 * DAY_MS) {
        addIfValid(s.season_number);
      }
    }
    if (latestSeasonBeforeStart > 0) {
      addIfValid(latestSeasonBeforeStart);
    }
  }

  // 3. Explicit AniZip season numbers (including Season 0 specials)
  for (const [, azEp] of azEntries) {
    if (typeof azEp.seasonNumber === 'number' && azEp.seasonNumber >= 0) {
      addIfValid(azEp.seasonNumber);
    }
  }

  // 4. Specials/OVAs often live in TMDB Season 0
  if (formatHint === 'OVA' || formatHint === 'SPECIAL') {
    addIfValid(0);
  }

  // 5. Season 1 fallback for single-season / absolute-numbered TMDB shows
  if (
    singleSeasonOnly ||
    prioritized.size === 0 ||
    azEntries.some(
      ([, ep]) =>
        ep.absoluteEpisodeNumber &&
        ep.episodeNumber &&
        ep.absoluteEpisodeNumber !== ep.episodeNumber
    )
  ) {
    addIfValid(1);
  }

  // 6. If regular show has <= 6 seasons on TMDB and still room, include all regular seasons for rock-solid matching
  if (nonZeroSeasons.length <= 6) {
    for (const s of nonZeroSeasons) {
      addIfValid(s.season_number);
    }
  }

  return {
    seasonsList: [...prioritized].slice(0, 30),
    singleSeasonOnly,
  };
}



interface MatchTmdbEpisodeParams {
  mappedSeason?: boolean;
  seasonHint: number;
  episodeHint: number;
  malEpNum: number;
  absHint: number | null;
  airDateHint: string | null;
  titleHint?: string | null;
  inferredSeason?: number;
  singleSeasonOnly: boolean;
  sequenceHint?: { seasonNumber: number; nextEpisodeNumber: number } | null;
  seriesStartDateHint?: string | null;
  isSequel?: boolean;
}

function isAirDateCompatible(
  airDateHint: string | null,
  tmdbAirDate: string | null | undefined,
  maxDiffDays = 21
): boolean {
  const aMs = parseDateMs(airDateHint);
  const bMs = parseDateMs(tmdbAirDate);
  if (aMs === null || bMs === null) return true;
  const diffDays = Math.abs(aMs - bMs) / (1000 * 60 * 60 * 24);
  return diffDays <= maxDiffDays;
}

function isSeriesDateCompatible(
  seriesStartDateHint: string | null | undefined,
  tmdbAirDate: string | null | undefined,
  isSequelOrLaterSeason: boolean
): boolean {
  if (!isSequelOrLaterSeason || !seriesStartDateHint || !tmdbAirDate) return true;
  const startMs = parseDateMs(seriesStartDateHint);
  const epMs = parseDateMs(tmdbAirDate);
  if (startMs === null || epMs === null) return true;
  // Never match episodes from a prior season aired > 28 days before this sequel/cour premiered
  return epMs >= startMs - 28 * 24 * 60 * 60 * 1000;
}

function matchTmdbEpisodeEntry(
  seasonsMap: Map<number, TmdbEpisodeItem[]>,
  seasonHintOrParams: number | MatchTmdbEpisodeParams,
  episodeHintArg?: number,
  absHintArg?: number | null,
  airDateHintArg?: string | null,
  singleSeasonOnlyArg?: boolean
): TmdbEpisodeItem | null {
  const opts: MatchTmdbEpisodeParams =
    typeof seasonHintOrParams === 'object'
      ? seasonHintOrParams
      : {
          seasonHint: seasonHintOrParams,
          episodeHint: episodeHintArg ?? 1,
          malEpNum: episodeHintArg ?? 1,
          absHint: absHintArg ?? null,
          airDateHint: airDateHintArg ?? null,
          titleHint: null,
          inferredSeason: seasonHintOrParams,
          singleSeasonOnly: Boolean(singleSeasonOnlyArg),
        };

  // A nearby air date alone must not redirect a mapped episode to a neighbour.
  if (opts.mappedSeason) {
    const season = seasonsMap.get(opts.seasonHint) ?? [];
    const exact = season.find(e => e.episode_number === opts.episodeHint);
    if (exact && isAirDateCompatible(opts.airDateHint, exact.air_date, 14)) return exact;
    const absolute = opts.absHint && season.find(e => e.episode_number === opts.absHint);
    if (absolute && isAirDateCompatible(opts.airDateHint, absolute.air_date, 14)) return absolute;
    // Split cours may use absolute numbering. Only match inside the mapped season.
    seasonsMap = new Map([[opts.seasonHint, season]]);
  }
  const normTitleHint = normalizeCleanTitle(opts.titleHint);
  const targetAirMs = parseDateMs(opts.airDateHint);
  const isSequelOrLater = Boolean(
    opts.isSequel || opts.seasonHint > 1 || (opts.inferredSeason ?? 1) > 1
  );

  // Build candidate pool: include Season 0 only if seasonHint is 0 or no non-zero seasons match
  const nonZeroEntries: TmdbEpisodeItem[] = [];
  const allEntries: TmdbEpisodeItem[] = [];
  for (const [sNum, eps] of seasonsMap.entries()) {
    for (const ep of eps) {
      allEntries.push(ep);
      if (sNum > 0) nonZeroEntries.push(ep);
    }
  }
  const searchPool =
    opts.seasonHint === 0 || nonZeroEntries.length === 0 ? allEntries : nonZeroEntries;

  // 1. Air-Date match across fetched TMDB seasons (±5 days, scored by date proximity, title similarity & hints)
  if (targetAirMs !== null && searchPool.length > 0) {
    const dateCandidates: Array<{ ep: TmdbEpisodeItem; score: number; diffDays: number }> = [];
    for (const ep of searchPool) {
      const epMs = parseDateMs(ep.air_date);
      if (epMs === null) continue;
      const diffDays = Math.abs(epMs - targetAirMs) / (1000 * 60 * 60 * 24);
      if (diffDays <= 5) {
        if (opts.mappedSeason && diffDays > 1 && ep.episode_number !== opts.episodeHint) continue;
        const epTitleNorm = normalizeCleanTitle(ep.name);
        const sim =
          normTitleHint.length >= 4 && epTitleNorm.length >= 4
            ? titleBigramSimilarity(normTitleHint, epTitleNorm)
            : 0;
        const score =
          (5 - diffDays) * 12 +
          sim * 50 +
          (ep.season_number === opts.seasonHint ? 8 : 0) +
          (ep.episode_number === opts.episodeHint ? 6 : 0) +
          (ep.episode_number === opts.malEpNum ? 4 : 0);
        dateCandidates.push({ ep, score, diffDays });
      }
    }
    if (dateCandidates.length > 0) {
      dateCandidates.sort((a, b) => b.score - a.score);
      return dateCandidates[0].ep;
    }
  }

  // 2. Strong normalized episode title match across fetched TMDB seasons (when airDate shifted/missing)
  if (normTitleHint.length >= 5 && !/^episode\d+$/.test(normTitleHint)) {
    let bestTitleMatch: { ep: TmdbEpisodeItem; sim: number } | null = null;
    for (const ep of searchPool) {
      const epTitleNorm = normalizeCleanTitle(ep.name);
      if (epTitleNorm.length < 5 || /^episode\d+$/.test(epTitleNorm)) continue;
      if (!isAirDateCompatible(opts.airDateHint, ep.air_date, 45)) continue;
      const sim = titleBigramSimilarity(normTitleHint, epTitleNorm);
      if (sim >= 0.78 && (!bestTitleMatch || sim > bestTitleMatch.sim)) {
        bestTitleMatch = { ep, sim };
      }
    }
    if (bestTitleMatch) return bestTitleMatch.ep;
  }

  // 2b. Relaxed Air-Date match (±14 days) when episode number or partial title agrees
  if (targetAirMs !== null && searchPool.length > 0) {
    const relaxedCandidates: Array<{ ep: TmdbEpisodeItem; score: number }> = [];
    for (const ep of searchPool) {
      const epMs = parseDateMs(ep.air_date);
      if (epMs === null) continue;
      const diffDays = Math.abs(epMs - targetAirMs) / (1000 * 60 * 60 * 24);
      if (diffDays <= 14) {
        const numMatches =
          ep.episode_number === opts.episodeHint || ep.episode_number === opts.malEpNum;
        const epTitleNorm = normalizeCleanTitle(ep.name);
        const sim =
          normTitleHint.length >= 4 && epTitleNorm.length >= 4
            ? titleBigramSimilarity(normTitleHint, epTitleNorm)
            : 0;
        if (numMatches || sim >= 0.62) {
          relaxedCandidates.push({
            ep,
            score: (14 - diffDays) * 5 + (numMatches ? 25 : 0) + sim * 40,
          });
        }
      }
    }
    if (relaxedCandidates.length > 0) {
      relaxedCandidates.sort((a, b) => b.score - a.score);
      return relaxedCandidates[0].ep;
    }
  }

  // 3. Direct (seasonHint, episodeHint) ONLY if airDate & series premiere date do not conflict
  const hintedSeasonEps = seasonsMap.get(opts.seasonHint) ?? [];
  const direct = hintedSeasonEps.find((e) => e.episode_number === opts.episodeHint);
  if (
    direct &&
    isAirDateCompatible(opts.airDateHint, direct.air_date, 21) &&
    isSeriesDateCompatible(opts.seriesStartDateHint, direct.air_date, isSequelOrLater)
  ) {
    return direct;
  }

  // 4. Absolute episode number in Season 1 when TMDB groups all cours into Season 1
  const s1Eps = seasonsMap.get(1) ?? [];
  if (opts.absHint && opts.absHint > opts.malEpNum) {
    const absMatch = s1Eps.find((e) => e.episode_number === opts.absHint);
    if (
      absMatch &&
      isAirDateCompatible(opts.airDateHint, absMatch.air_date, 21) &&
      isSeriesDateCompatible(opts.seriesStartDateHint, absMatch.air_date, isSequelOrLater)
    ) {
      return absMatch;
    }
  }

  // 5. Inferred TMDB season match (e.g. TVDB season shifted relative to TMDB season)
  if (opts.inferredSeason !== undefined && opts.inferredSeason !== opts.seasonHint) {
    const infEps = seasonsMap.get(opts.inferredSeason) ?? [];
    const infByMal = infEps.find((e) => e.episode_number === opts.malEpNum);
    if (
      infByMal &&
      isAirDateCompatible(opts.airDateHint, infByMal.air_date, 21) &&
      isSeriesDateCompatible(opts.seriesStartDateHint, infByMal.air_date, isSequelOrLater)
    ) {
      return infByMal;
    }
    const infByHint = infEps.find((e) => e.episode_number === opts.episodeHint);
    if (
      infByHint &&
      isAirDateCompatible(opts.airDateHint, infByHint.air_date, 21) &&
      isSeriesDateCompatible(opts.seriesStartDateHint, infByHint.air_date, isSequelOrLater)
    ) {
      return infByHint;
    }
  }

  // 6. Sequential continuation from previous matched episode (helpful when an episode lacks airDate)
  if (opts.sequenceHint) {
    const seqEps = seasonsMap.get(opts.sequenceHint.seasonNumber) ?? [];
    const seqMatch = seqEps.find(
      (e) => e.episode_number === opts.sequenceHint!.nextEpisodeNumber
    );
    if (
      seqMatch &&
      isAirDateCompatible(opts.airDateHint, seqMatch.air_date, 21) &&
      isSeriesDateCompatible(opts.seriesStartDateHint, seqMatch.air_date, isSequelOrLater)
    ) {
      return seqMatch;
    }
  }

  // 7. Absolute episode number fallback in Season 1 (when absHint === malEpNum)
  if (opts.absHint && opts.absHint > 0) {
    const absMatch = s1Eps.find((e) => e.episode_number === opts.absHint);
    if (
      absMatch &&
      isAirDateCompatible(opts.airDateHint, absMatch.air_date, 21) &&
      isSeriesDateCompatible(opts.seriesStartDateHint, absMatch.air_date, isSequelOrLater)
    ) {
      return absMatch;
    }
  }

  // 8. Single-season Season 1 fallback ONLY when seasonHint <= 1 and air dates are compatible
  if (opts.singleSeasonOnly && opts.seasonHint <= 1) {
    const s1Fallback = s1Eps.find((e) => e.episode_number === opts.episodeHint);
    if (
      s1Fallback &&
      isAirDateCompatible(opts.airDateHint, s1Fallback.air_date, 21) &&
      isSeriesDateCompatible(opts.seriesStartDateHint, s1Fallback.air_date, isSequelOrLater)
    ) {
      return s1Fallback;
    }
  }

  return null;
}

async function fetchAniZipRaw(
  malId: number,
  anilistId?: number | null
): Promise<{ data: AniZipMappingResponse | null; failedTransiently: boolean }> {
  const urls = [`https://api.ani.zip/mappings?mal_id=${malId}`];
  if (anilistId && anilistId > 0) {
    urls.push(`https://api.ani.zip/mappings?anilist_id=${anilistId}`);
  }

  let bestData: AniZipMappingResponse | null = null;
  let failedTransiently = false;

  for (const url of urls) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
      if (!res.ok) {
        if (res.status >= 500 || res.status === 429) failedTransiently = true;
        continue;
      }
      const parsed = (await res.json()) as AniZipMappingResponse;
      bestData = parsed;
      const hasValidEps =
        parsed.episodes &&
        Object.entries(parsed.episodes).some(
          ([k, ep]) =>
            /^\d+$/.test(k) &&
            Boolean(
              ep &&
                (ep.episodeNumber ||
                  ep.seasonNumber !== undefined ||
                  ep.absoluteEpisodeNumber ||
                  ep.airDate ||
                  ep.title?.en)
            )
        );
      if (hasValidEps) {
        return { data: parsed, failedTransiently: false };
      }
    } catch {
      failedTransiently = true;
    }
  }

  return { data: bestData, failedTransiently };
}

async function fetchAniZipEnrichment(
  env: ApiEnv,
  malId: number,
  includeEpisodes = false,
  titleHint?: string,
  formatHint = 'TV',
  romajiHint?: string | null,
  lightweightBulkMode = false,
  episodesHintCount?: number | null,
  startYearHint?: number | null,
  startMonthHint?: number | null,
  anilistIdHint?: number | null,
  startDateHint?: string | null,
  waitUntil?: WaitUntilFn
): Promise<AniZipEnrichment> {
  const isSequel = isSeasonSequelOrPart(titleHint, romajiHint);
  const seasonNum = extractSeasonNumber(titleHint, romajiHint);
  const hasTmdbKey = Boolean(
    env.TMDB_READ_ACCESS_TOKEN?.trim() || env.TMDB_API_KEY?.trim()
  );
  const cacheKey = `anizip_mal_tmdb_v8:${malId}:${includeEpisodes ? 'full' : 'logo'}:s${seasonNum}:${isSequel ? 'seq' : 's1'}:${hasTmdbKey ? 'tmdb' : 'std'}:${lightweightBulkMode ? 'bulk' : 'detail'}`;
  const cached = getCached<AniZipEnrichment>(cacheKey);
  if (cached) return cached;

  const edgeCached = await getEdgeCachedJson<AniZipEnrichment>(cacheKey);
  if (edgeCached) {
    return setCached(cacheKey, edgeCached, ANIZIP_TTL_MS);
  }

  const empty: AniZipEnrichment = {
    titleLogo: null,
    heroBackdrop: null,
    bannerSrcSet: null,
    heroPoster: null,
    episodes: [],
  };

  try {
    const [{ data, failedTransiently }, mergedMapping] = await Promise.all([
      fetchAniZipRaw(malId, includeEpisodes ? anilistIdHint : null),
      lookupMergedTmdbMapping(malId, anilistIdHint),
    ]);

    const mergedTarget = resolveMergedTmdbTarget(mergedMapping, formatHint);
    const tvdbId = mergedMapping?.tvdbId ?? data?.mappings?.thetvdb_id ?? null;
    const imdbId = mergedMapping?.imdbId ?? data?.mappings?.imdb_id ?? null;
    const primaryTmdbId = mergedTarget?.tmdbId ?? data?.mappings?.themoviedb_id ?? null;
    const mediaType: 'tv' | 'movie' =
      mergedTarget?.mediaType ?? (formatHint === 'MOVIE' ? 'movie' : 'tv');
    const preferredMergedSeason = mergedTarget?.tmdbSeason ?? null;

    const tvdbFanart =
      data?.images?.find((img) => img.coverType === 'Fanart' && typeof img.url === 'string')
        ?.url ?? null;
    const tvdbPoster =
      data?.images?.find((img) => img.coverType === 'Poster' && typeof img.url === 'string')
        ?.url ?? null;

    const [tvdbLogos, tmdbArt, initialResolvedTmdbId] = await Promise.all([
      tvdbId && !lightweightBulkMode
        ? fetchTvdbVerifiedClearlogos(tvdbId, 8, waitUntil)
        : Promise.resolve<TvdbVerifiedLogos>({ english: [], nonEnglish: [] }),
      fetchTmdbArtwork(
        env,
        primaryTmdbId,
        formatHint,
        titleHint,
        imdbId,
        romajiHint,
        startYearHint ?? null,
        waitUntil,
        mediaType,
        preferredMergedSeason
      ),
      includeEpisodes && hasTmdbKey
        ? resolveTmdbId(
            env,
            primaryTmdbId,
            mediaType,
            titleHint,
            imdbId,
            romajiHint,
            false,
            startYearHint ?? null,
            isSequel,
            waitUntil
          )
        : Promise.resolve(0),
    ]);

    let resolvedTmdbId = initialResolvedTmdbId;

    let titleLogo: string | null = null;
    const nonEnglishTvdbUrls = tvdbLogos.nonEnglish;

    if (tvdbLogos.english.length > 0) {
      titleLogo = isSequel
        ? tvdbLogos.english[tvdbLogos.english.length - 1].url
        : tvdbLogos.english[0].url;
    }

    if (!titleLogo && tmdbArt.englishLogo) {
      titleLogo = tmdbArt.englishLogo;
    }

    if (!titleLogo && imdbId) {
      const metahubUrl = `https://images.metahub.space/logo/large/${imdbId}/img`;
      if (lightweightBulkMode) {
        titleLogo = metahubUrl;
      } else {
        const metahubLen = await fetchContentLength(metahubUrl);
        if (metahubLen !== null) {
          let matchesNonEnglish = false;
          if (nonEnglishTvdbUrls.length > 0) {
            const nonEnLengths = await Promise.all(
              nonEnglishTvdbUrls.slice(0, 4).map((u) => fetchContentLength(u))
            );
            matchesNonEnglish = nonEnLengths.some(
              (len) => len !== null && len === metahubLen
            );
          }
          if (!matchesNonEnglish) {
            titleLogo = metahubUrl;
          }
        }
      }
    }

    let heroBackdrop: string | null = tmdbArt.heroBackdrop;
    const bannerSrcSet: string | null = tmdbArt.bannerSrcSet;
    let heroPoster: string | null =
      !isSequel || tmdbArt.isSeasonPoster ? tmdbArt.heroPoster : null;

    if (!heroBackdrop) {
      const metahubBg = imdbId
        ? `https://images.metahub.space/background/medium/${imdbId}/img`
        : null;
      if (tvdbFanart && lightweightBulkMode) {
        heroBackdrop = metahubBg ?? tvdbFanart;
      } else if (tvdbFanart) {
        const fanartLen = await fetchContentLength(tvdbFanart);
        if (fanartLen !== null && fanartLen <= 650_000) {
          heroBackdrop = tvdbFanart;
        } else if (metahubBg) {
          const mhLen = await fetchContentLength(metahubBg);
          heroBackdrop = mhLen !== null ? metahubBg : tvdbFanart;
        } else {
          heroBackdrop = tvdbFanart;
        }
      } else if (metahubBg) {
        if (lightweightBulkMode) {
          heroBackdrop = metahubBg;
        } else {
          const mhLen = await fetchContentLength(metahubBg);
          if (mhLen !== null) heroBackdrop = metahubBg;
        }
      }
    }

    if (!heroPoster && !isSequel) {
      heroPoster = tvdbPoster;
    }

    titleLogo = proxySlowArtUrl(titleLogo);
    heroBackdrop = proxySlowArtUrl(heroBackdrop);
    heroPoster = proxySlowArtUrl(heroPoster);

    let tmdbSeasonIncomplete = false;
    const episodes: AniZipEnrichment['episodes'] = [];
    if (includeEpisodes) {
      const malUrl = `https://myanimelist.net/anime/${malId}`;
      const azEntries = data?.episodes
        ? Object.entries(data.episodes)
            .filter(([key, ep]) => {
              if (!/^\d+$/.test(key) || !ep) return false;
              return Boolean(
                ep.episodeNumber ||
                  ep.seasonNumber !== undefined ||
                  ep.absoluteEpisodeNumber ||
                  ep.airDate ||
                  ep.title?.en ||
                  ep.title?.['x-jat'] ||
                  ep.title?.ja
              );
            })
            .sort((a, b) => Number(a[0]) - Number(b[0]))
        : [];

      if (hasTmdbKey) {
        let effectiveMediaType: 'tv' | 'movie' = mediaType;
        if (resolvedTmdbId === 0 && (formatHint === 'OVA' || formatHint === 'SPECIAL')) {
          const movieId = await resolveTmdbId(
            env,
            mergedMapping?.tmdbMovieId ?? data?.mappings?.themoviedb_id ?? null,
            'movie',
            titleHint,
            imdbId,
            romajiHint,
            false,
            startYearHint ?? null,
            isSequel,
            waitUntil
          );
          if (movieId > 0) {
            resolvedTmdbId = movieId;
            effectiveMediaType = 'movie';
          }
        }

        if (resolvedTmdbId > 0 && effectiveMediaType === 'movie') {
          const movieData = await fetchTmdbJson<TmdbMovieDetails>(
            `/movie/${resolvedTmdbId}?language=en-US`,
            env
          );
          const stillUrl = buildTmdbStillUrl(movieData?.backdrop_path) ?? tmdbArt.heroBackdrop;
          const azFirst = azEntries[0]?.[1];
          const movieTitle =
            movieData?.title?.trim() ||
            azFirst?.title?.en ||
            azFirst?.title?.['x-jat'] ||
            titleHint ||
            'Feature Film';
          episodes.push({
            title: `Episode 1 - ${movieTitle}`,
            thumbnail: stillUrl,
            url: malUrl,
            site: stillUrl ? 'TMDB Episode Guide' : 'Episode Guide',
            overview: movieData?.overview?.trim() || azFirst?.overview || azFirst?.summary || null,
            runtime: movieData?.runtime || azFirst?.runtime || azFirst?.length || null,
          });
        } else if (resolvedTmdbId > 0) {
          let tvInfo = await fetchTmdbTvDetails(resolvedTmdbId, env, waitUntil);

          // If mapped TMDB ID pointed to a wrong/missing TV record, retry via IMDB / title search
          if (!tvInfo && primaryTmdbId) {
            const searchId = await resolveTmdbId(
              env,
              null,
              'tv',
              titleHint,
              imdbId,
              romajiHint,
              true,
              startYearHint ?? null,
              isSequel
            );
            if (searchId > 0 && searchId !== resolvedTmdbId) {
              resolvedTmdbId = searchId;
              tvInfo = await fetchTmdbTvDetails(resolvedTmdbId, env, waitUntil);
            }
          }

          // OVA/SPECIAL fallback if mapped ID was actually a TMDB movie
          if (!tvInfo && (formatHint === 'OVA' || formatHint === 'SPECIAL')) {
            const movieCandidateId = mergedMapping?.tmdbMovieId ?? resolvedTmdbId;
            const movieData = await fetchTmdbJson<TmdbMovieDetails>(
              `/movie/${movieCandidateId}?language=en-US`,
              env
            );
            if (movieData?.id) {
              const stillUrl = buildTmdbStillUrl(movieData.backdrop_path) ?? tmdbArt.heroBackdrop;
              episodes.push({
                title: `Episode 1 - ${movieData.title?.trim() || titleHint || 'Special'}`,
                thumbnail: stillUrl,
                url: malUrl,
                site: stillUrl ? 'TMDB Episode Guide' : 'Episode Guide',
                overview: movieData.overview?.trim() || null,
                runtime: movieData.runtime ?? null,
              });
            }
          }

          const derivedSeriesStartDate =
            startDateHint ??
            (startYearHint
              ? `${startYearHint}-${String(startMonthHint ?? 1).padStart(2, '0')}-01`
              : null);

          if (episodes.length === 0 && tvInfo) {
            const hasValidMergedSeason =
              preferredMergedSeason !== null &&
              preferredMergedSeason >= 0 &&
              (tvInfo.seasons ?? []).some(
                (s) =>
                  s.season_number === preferredMergedSeason &&
                  (s.episode_count ?? 0) > 0
              );

            const inferredSeason = hasValidMergedSeason
              ? preferredMergedSeason!
              : inferTmdbSeasonFromDate(
                  tvInfo,
                  startYearHint ?? null,
                  startMonthHint ?? null,
                  titleHint,
                  romajiHint
                );
            const { seasonsList, singleSeasonOnly } = selectCandidateTmdbSeasons(
              tvInfo,
              azEntries,
              inferredSeason,
              startYearHint ?? null,
              startMonthHint ?? null,
              formatHint
            );

            const batchRes = await fetchTmdbSeasonsInBatches(
              resolvedTmdbId,
              hasValidMergedSeason ? [preferredMergedSeason!] : seasonsList,
              env,
              waitUntil,
              14,
              5
            );
            if (batchRes.failedCount > 0 || batchRes.skippedCount > 0) {
              tmdbSeasonIncomplete = true;
            }
            const tmdbSeasonsMap = batchRes.seasonsMap;

            if (azEntries.length > 0) {
              let lastMatchedSeq: { seasonNumber: number; nextEpisodeNumber: number } | null = null;
              for (const [key, azEp] of azEntries) {
                const malEpNum = Number(key);
                const sHint = hasValidMergedSeason
                  ? preferredMergedSeason!
                  : typeof azEp.seasonNumber === 'number' && azEp.seasonNumber >= 0
                    ? azEp.seasonNumber
                    : inferredSeason;
                const eHint =
                  azEp.episodeNumber && azEp.episodeNumber > 0 ? azEp.episodeNumber : malEpNum;
                const azTitle =
                  azEp.title?.en || azEp.title?.['x-jat'] || azEp.title?.ja || null;

                const tmdbEp = matchTmdbEpisodeEntry(tmdbSeasonsMap, {
                  mappedSeason: hasValidMergedSeason,
                  seasonHint: sHint,
                  episodeHint: eHint,
                  malEpNum,
                  absHint: azEp.absoluteEpisodeNumber ?? null,
                  airDateHint: azEp.airDate ?? null,
                  titleHint: azTitle,
                  inferredSeason,
                  singleSeasonOnly,
                  sequenceHint: lastMatchedSeq,
                  seriesStartDateHint: derivedSeriesStartDate,
                  isSequel,
                });

                if (tmdbEp) {
                  lastMatchedSeq = {
                    seasonNumber: tmdbEp.season_number,
                    nextEpisodeNumber: tmdbEp.episode_number + 1,
                  };
                }

                const cleanTmdbTitle =
                  tmdbEp?.name && !/^Episode\s+\d+$/i.test(tmdbEp.name.trim())
                    ? tmdbEp.name.trim()
                    : null;
                const epTitle = cleanTmdbTitle || azTitle || `Episode ${malEpNum}`;

                const epAirMs = parseDateMs(tmdbEp?.air_date ?? azEp.airDate ?? null);
                const epAiringAt = epAirMs !== null ? Math.floor(epAirMs / 1000) : null;
                const epIsUpcoming = epAirMs !== null && epAirMs > Date.now();

                const stillUrl =
                  buildTmdbStillUrl(tmdbEp?.still_path) ||
                  (typeof azEp.image === 'string' && azEp.image.startsWith('https://')
                    ? azEp.image
                    : null);

                episodes.push({
                  title: `Episode ${malEpNum} - ${epTitle}`,
                  thumbnail: stillUrl,
                  url: malUrl,
                  site: tmdbEp?.still_path
                    ? 'TMDB Episode Guide'
                    : azEp.image
                      ? 'TheTVDB Episode Guide'
                      : 'Episode Guide',
                  overview: tmdbEp?.overview?.trim() || azEp.overview || azEp.summary || null,
                  runtime: tmdbEp?.runtime || azEp.runtime || azEp.length || null,
                  airingAt: epAiringAt,
                  isUpcoming: epIsUpcoming,
                });
              }

              // If AniZip lags behind TMDB on a currently airing season, append newer aired TMDB episodes
              if (
                lastMatchedSeq &&
                (!episodesHintCount || episodes.length < episodesHintCount)
              ) {
                const contSeasonEps = tmdbSeasonsMap.get(lastMatchedSeq.seasonNumber) ?? [];
                const cutoffMs = Date.now() + 24 * 60 * 60 * 1000;
                const maxToAdd = episodesHintCount
                  ? Math.max(0, episodesHintCount - episodes.length)
                  : 24;
                const trailing = contSeasonEps
                  .filter((ep) => {
                    if (ep.episode_number < lastMatchedSeq!.nextEpisodeNumber) return false;
                    const epMs = parseDateMs(ep.air_date);
                    return epMs !== null && epMs <= cutoffMs;
                  })
                  .slice(0, maxToAdd);

                for (const tmdbEp of trailing) {
                  const nextNum = episodes.length + 1;
                  const epTitle =
                    tmdbEp.name && !/^Episode\s+\d+$/i.test(tmdbEp.name.trim())
                      ? tmdbEp.name.trim()
                      : `Episode ${nextNum}`;
                  const epAirMs = parseDateMs(tmdbEp.air_date);
                  episodes.push({
                    title: `Episode ${nextNum} - ${epTitle}`,
                    thumbnail: buildTmdbStillUrl(tmdbEp.still_path),
                    url: malUrl,
                    site: tmdbEp.still_path ? 'TMDB Episode Guide' : 'Episode Guide',
                    overview: tmdbEp.overview?.trim() || null,
                    runtime: tmdbEp.runtime ?? null,
                    airingAt: epAirMs !== null ? Math.floor(epAirMs / 1000) : null,
                    isUpcoming: epAirMs !== null && epAirMs > Date.now(),
                  });
                }
              }
            } else {
              const firstNonEmpty = (...candidates: Array<TmdbEpisodeItem[] | undefined>) =>
                candidates.find((list) => Array.isArray(list) && list.length > 0) ?? [];
              const anyNonEmpty = [...tmdbSeasonsMap.values()].find((list) => list.length > 0);
              const rawSeasonEps = firstNonEmpty(
                tmdbSeasonsMap.get(inferredSeason),
                inferredSeason > 1 ? tmdbSeasonsMap.get(inferredSeason - 1) : undefined,
                tmdbSeasonsMap.get(1),
                formatHint === 'OVA' || formatHint === 'SPECIAL' ? tmdbSeasonsMap.get(0) : undefined,
                anyNonEmpty
              );

              // If split cour shares one TMDB season, align start slice by series premiere date (even when episodesHintCount is null while airing)
              let sliceStart = 0;
              const startMs =
                parseDateMs(startDateHint) ??
                (startYearHint
                  ? Date.UTC(startYearHint, Math.max(0, (startMonthHint ?? 1) - 1), 1)
                  : null);
              if (startMs !== null && rawSeasonEps.length > 1) {
                const firstEpMs = parseDateMs(rawSeasonEps[0]?.air_date);
                const needsCourAlign =
                  (episodesHintCount &&
                    episodesHintCount > 0 &&
                    rawSeasonEps.length > episodesHintCount + 2) ||
                  (firstEpMs !== null && startMs - firstEpMs > 45 * 24 * 60 * 60 * 1000);
                if (needsCourAlign) {
                  const startIdx = rawSeasonEps.findIndex((ep) => {
                    const epMs = parseDateMs(ep.air_date);
                    return epMs !== null && epMs >= startMs - 14 * 24 * 60 * 60 * 1000;
                  });
                  if (startIdx >= 0) sliceStart = startIdx;
                }
              }

              const afterSlice = sliceStart > 0 ? rawSeasonEps.slice(sliceStart) : rawSeasonEps;
              const seasonEps =
                episodesHintCount && episodesHintCount > 0 && afterSlice.length > episodesHintCount
                  ? afterSlice.slice(0, episodesHintCount)
                  : afterSlice;

              seasonEps.forEach((tmdbEp, idx) => {
                const displayEpNum = sliceStart > 0 ? idx + 1 : tmdbEp.episode_number;
                const epTitle =
                  tmdbEp.name && !/^Episode\s+\d+$/i.test(tmdbEp.name.trim())
                    ? tmdbEp.name.trim()
                    : `Episode ${displayEpNum}`;
                const epAirMs = parseDateMs(tmdbEp.air_date);
                episodes.push({
                  title: `Episode ${displayEpNum} - ${epTitle}`,
                  thumbnail: buildTmdbStillUrl(tmdbEp.still_path),
                  url: malUrl,
                  site: tmdbEp.still_path ? 'TMDB Episode Guide' : 'Episode Guide',
                  overview: tmdbEp.overview?.trim() || null,
                  runtime: tmdbEp.runtime ?? null,
                  airingAt: epAirMs !== null ? Math.floor(epAirMs / 1000) : null,
                  isUpcoming: epAirMs !== null && epAirMs > Date.now(),
                });
              });
            }
          }
        }
      }

      if (episodes.length === 0 && azEntries.length > 0) {
        for (const [key, ep] of azEntries) {
          const epNum = Number(key);
          const epTitle =
            ep.title?.en || ep.title?.['x-jat'] || ep.title?.ja || `Episode ${epNum}`;
          const epAirMs = parseDateMs(ep.airDate ?? null);
          const stillUrl =
            typeof ep.image === 'string' && ep.image.startsWith('https://')
              ? ep.image
              : null;
          episodes.push({
            title: `Episode ${epNum} - ${epTitle}`,
            thumbnail: stillUrl,
            url: malUrl,
            site: stillUrl ? 'TheTVDB Episode Guide' : 'Episode Guide',
            overview: ep.overview || ep.summary || null,
            runtime: ep.runtime || ep.length || null,
            airingAt: epAirMs !== null ? Math.floor(epAirMs / 1000) : null,
            isUpcoming: epAirMs !== null && epAirMs > Date.now(),
          });
        }
      }
    }

    const resultPayload: AniZipEnrichment = {
      titleLogo,
      heroBackdrop,
      bannerSrcSet,
      heroPoster,
      episodes,
    };
    const isSolidResult =
      !tmdbSeasonIncomplete &&
      (episodes.some((e) => Boolean(e.thumbnail)) ||
        Boolean(heroBackdrop) ||
        Boolean(titleLogo) ||
        (!failedTransiently && episodes.length > 0));
    const ttlMs = isSolidResult ? ANIZIP_TTL_MS : 3 * 60 * 1000;
    if (isSolidResult) {
      await setEdgeCachedJson(cacheKey, resultPayload, 6 * 60 * 60, waitUntil);
    }
    return setCached(cacheKey, resultPayload, ttlMs);
  } catch {
    return setCached(cacheKey, empty, 2 * 60 * 1000);
  }
}

function normalizeEpisodeTitleKey(title: string): string {
  return title
    .replace(/^Episode\s+\d+(?:\.\d+)?\s*[-–:]\s*/i, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function resolveAccurateEpisodes(
  anilistRaw: Array<{ title: string; thumbnail: string | null; url: string; site: string }>,
  tmdbEpisodes: AniZipEnrichment['episodes'],
  defaultDuration: number | null,
  expectedEpisodes: number | null,
  malId?: number,
  statusHint?: string | null,
  airedEpisodesHint?: number | null,
  nextAiringEpisode?: { airingAt: number; episode: number; timeUntilAiring?: number } | null
): { episodes: StreamingEpisodeItem[]; sourceLabel: string } {
  const secureThumbnail = (src?: string | null) => src?.startsWith('https://') ? src : null;
  const normalizedAl = anilistRaw
    .map((ep) => ({
      ...ep,
      overview: null,
      runtime: defaultDuration,
      epNum: parseEpisodeNumberFromTitle(ep.title),
      titleKey: normalizeEpisodeTitleKey(ep.title),
    }))
    .sort((a, b) => a.epNum - b.epNum);

  const nowSec = Math.floor(Date.now() / 1000);
  const validNextAiring =
    nextAiringEpisode && nextAiringEpisode.episode > 0 && nextAiringEpisode.airingAt > nowSec
      ? nextAiringEpisode
      : null;

  const appendUpcomingIfNeeded = (list: StreamingEpisodeItem[]): StreamingEpisodeItem[] => {
    if (!validNextAiring) {
      return list;
    }
    const existingIdx = list.findIndex((item, idx) => {
      const n = parseEpisodeNumberFromTitle(item.title);
      const effectiveNum = n !== Number.MAX_SAFE_INTEGER ? n : idx + 1;
      return effectiveNum === validNextAiring.episode;
    });
    if (existingIdx >= 0) {
      return list.map((item, idx) =>
        idx === existingIdx
          ? {
              ...item,
              airingAt: validNextAiring.airingAt,
              isUpcoming: true,
            }
          : item
      );
    }
    const malUrl = malId ? `https://myanimelist.net/anime/${malId}` : '#';
    return [
      ...list,
      {
        title: `Episode ${validNextAiring.episode} - Scheduled Broadcast`,
        thumbnail: null,
        url: malUrl,
        site: 'Upcoming Broadcast',
        overview: null,
        runtime: defaultDuration,
        airingAt: validNextAiring.airingAt,
        isUpcoming: true,
      },
    ];
  };

  if (tmdbEpisodes.length > 0) {
    const alByTitle = new Map<string, (typeof normalizedAl)[number]>();
    const alByNum = new Map<number, (typeof normalizedAl)[number]>();
    for (const ep of normalizedAl) {
      if (ep.titleKey) alByTitle.set(ep.titleKey, ep);
      if (ep.epNum !== Number.MAX_SAFE_INTEGER) alByNum.set(ep.epNum, ep);
    }

    const merged: StreamingEpisodeItem[] = tmdbEpisodes.map((epItem, idx) => {
      const key = normalizeEpisodeTitleKey(epItem.title);
      const epNum = parseEpisodeNumberFromTitle(epItem.title);
      const resolvedEpNum = epNum !== Number.MAX_SAFE_INTEGER ? epNum : idx + 1;
      const matched =
        (key ? alByTitle.get(key) : undefined) ??
        (epNum !== Number.MAX_SAFE_INTEGER ? alByNum.get(epNum) : alByNum.get(idx + 1));
      const resolvedUrl = matched?.url ? normalizeStreamingUrl(matched.url) : epItem.url;

      // Prefer AniList's exact broadcast timestamp over TMDB's date-only midnight-UTC timestamp
      let resolvedAiringAt: number | null = epItem.airingAt ?? null;
      if (validNextAiring && resolvedEpNum === validNextAiring.episode) {
        resolvedAiringAt = validNextAiring.airingAt;
      } else if (
        validNextAiring &&
        resolvedEpNum > validNextAiring.episode &&
        statusHint === 'RELEASING' &&
        (resolvedAiringAt === null || resolvedAiringAt % 86400 === 0)
      ) {
        const projected =
          validNextAiring.airingAt + (resolvedEpNum - validNextAiring.episode) * 7 * 86400;
        if (resolvedAiringAt === null || Math.abs(projected - resolvedAiringAt) <= 36 * 3600) {
          resolvedAiringAt = projected;
        }
      }

      // Always recompute isUpcoming live against nowSec (never trust stale cached epItem.isUpcoming)
      let isUpcoming = false;
      if (statusHint === 'FINISHED') {
        isUpcoming = false;
      } else if (validNextAiring && statusHint === 'RELEASING') {
        isUpcoming = resolvedEpNum >= validNextAiring.episode;
      } else if (resolvedAiringAt !== null) {
        isUpcoming = resolvedAiringAt > nowSec;
      } else {
        isUpcoming = Boolean(epItem.isUpcoming);
      }

      return {
        title: epItem.title,
        thumbnail: epItem.thumbnail || secureThumbnail(alByNum.get(resolvedEpNum)?.thumbnail ?? matched?.thumbnail),
        url: resolvedUrl,
        site: matched?.site || epItem.site,
        overview: epItem.overview,
        runtime: epItem.runtime || defaultDuration,
        airingAt: resolvedAiringAt,
        isUpcoming,
      };
    });

    const withUpcoming = appendUpcomingIfNeeded(merged);
    const hasEpisodeStills = withUpcoming.some((m) => Boolean(m.thumbnail));
    return {
      episodes: withUpcoming,
      sourceLabel: hasEpisodeStills
        ? 'Episode Stills & Streaming Links'
        : 'Verified Season Episode Guide',
    };
  }

  if (normalizedAl.length > 0 && statusHint !== 'NOT_YET_RELEASED') {
    const baseList = normalizedAl.map(({ epNum: _epNum, titleKey: _titleKey, url, ...rest }) => ({
      ...rest,
      url: normalizeStreamingUrl(url),
      thumbnail: secureThumbnail(rest.thumbnail),
    }));
    return {
      episodes: appendUpcomingIfNeeded(baseList),
      sourceLabel: `Episode Metadata (${normalizedAl[0].site})`,
    };
  }

  // Final metadata fallback: for already-finished or airing series with confirmed episode counts
  const fallbackCount =
    statusHint === 'FINISHED' && expectedEpisodes && expectedEpisodes > 0
      ? Math.min(500, expectedEpisodes)
      : airedEpisodesHint && airedEpisodesHint > 0
        ? Math.min(500, airedEpisodesHint)
        : 0;

  if (malId && (fallbackCount > 0 || nextAiringEpisode) && statusHint !== 'NOT_YET_RELEASED') {
    const malUrl = `https://myanimelist.net/anime/${malId}`;
    const indexedStubs: StreamingEpisodeItem[] = Array.from(
      { length: fallbackCount },
      (_, idx) => ({
        title: `Episode ${idx + 1}`,
        thumbnail: null,
        url: malUrl,
        site: 'Episode Guide',
        overview: null,
        runtime: defaultDuration,
      })
    );
    return {
      episodes: appendUpcomingIfNeeded(indexedStubs),
      sourceLabel: 'Official MAL Episode Index',
    };
  }

  return {
    episodes: [],
    sourceLabel: 'Individual episode guide not yet published for this entry',
  };
}


interface AniZipEpisodeMapRecord {
  tmdbId: string | number | null;
  imdbId: string | null;
  episodes: Record<
    number,
    {
      title: string | null;
      seasonNumber: number | null;
      episodeNumber: number | null;
      absoluteEpisodeNumber: number | null;
      airDate: string | null;
      image: string | null;
    }
  >;
}

async function fetchAniZipEpisodeMap(
  malId: number,
  waitUntil?: WaitUntilFn
): Promise<AniZipEpisodeMapRecord> {
  const cacheKey = `anizip_mal_ep_map_v4:${malId}`;
  const cached = getCached<AniZipEpisodeMapRecord>(cacheKey);
  if (cached) return cached;

  const edgeCached = await getEdgeCachedJson<AniZipEpisodeMapRecord>(cacheKey);
  if (edgeCached) {
    return setCached(cacheKey, edgeCached, 6 * 60 * 60 * 1000);
  }

  const inflight = inflightAniZipEpisodeMap.get(cacheKey);
  if (inflight) return inflight;

  const promise = (async (): Promise<AniZipEpisodeMapRecord> => {
    const empty: AniZipEpisodeMapRecord = { tmdbId: null, imdbId: null, episodes: {} };
    try {
      const res = await fetch(`https://api.ani.zip/mappings?mal_id=${malId}`, {
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) return setCached(cacheKey, empty, 2 * 60 * 1000);

      const data = (await res.json()) as AniZipMappingResponse;

      const episodes: AniZipEpisodeMapRecord['episodes'] = {};
      if (data.episodes) {
        for (const [k, ep] of Object.entries(data.episodes)) {
          if (!ep || !/^\d+$/.test(k)) continue;
          const hasAnyField = Boolean(
            ep.episodeNumber ||
              ep.seasonNumber !== undefined ||
              ep.absoluteEpisodeNumber ||
              ep.airDate ||
              ep.image ||
              ep.title?.en ||
              ep.title?.['x-jat'] ||
              ep.title?.ja
          );
          if (!hasAnyField) continue;
          const epNum = Number(k);
          if (!Number.isFinite(epNum) || epNum <= 0) continue;
          const rawEpTitle = (ep.title?.en || ep.title?.['x-jat'] || ep.title?.ja || '').trim();
          const cleanedTitle =
            rawEpTitle && !/^Episode\s+\d+$/i.test(rawEpTitle) ? rawEpTitle : null;
          episodes[epNum] = {
            title: cleanedTitle,
            seasonNumber: ep.seasonNumber ?? null,
            episodeNumber: ep.episodeNumber ?? null,
            absoluteEpisodeNumber: ep.absoluteEpisodeNumber ?? null,
            airDate: ep.airDate ?? null,
            image: typeof ep.image === 'string' && ep.image.trim() ? ep.image.trim() : null,
          };
        }
      }

      const record: AniZipEpisodeMapRecord = {
        tmdbId: data.mappings?.themoviedb_id ?? null,
        imdbId: data.mappings?.imdb_id ?? null,
        episodes,
      };
      if (record.tmdbId || Object.keys(episodes).length > 0) {
        await setEdgeCachedJson(cacheKey, record, 6 * 60 * 60, waitUntil);
      }
      return setCached(cacheKey, record, 6 * 60 * 60 * 1000);
    } catch {
      return setCached(cacheKey, empty, 2 * 60 * 1000);
    } finally {
      inflightAniZipEpisodeMap.delete(cacheKey);
    }
  })();

  inflightAniZipEpisodeMap.set(cacheKey, promise);
  return promise;
}

type ReleaseThumbnailSource = 'tmdb' | 'anizip' | 'anilist' | 'mal' | 'series-art' | null;

async function resolveEpisodeStillAndTitle(
  env: ApiEnv,
  series: {
    animeId: number;
    anilistId?: number | null;
    title?: string;
    romajiTitle?: string | null;
    format?: string | null;
    seasonYear?: number | null;
    publishedAt?: number | null;
    bannerImage: string | null;
    coverImage: string | null;
    resolvedSeasonNum: number;
    streamingEpisodes: Array<{ title: string; thumbnail: string | null; url?: string; site?: string }>;
  },
  episodeNumber: number | null,
  allowNetworkEnrichment: boolean,
  waitUntil?: WaitUntilFn,
  subrequestBudget?: { remaining: number }
): Promise<{
  episodeTitle: string | null;
  episodeThumbnail: string | null;
  isEpisodeStill: boolean;
  thumbnailSource: ReleaseThumbnailSource;
}> {
  const hasMal = series.animeId > 0;
  const alId = Number.isSafeInteger(series.anilistId) && Number(series.anilistId) > 0 ? series.anilistId : null;
  const identity = hasMal ? series.animeId : alId ? "al-" + alId : JSON.stringify([series.title, series.format, series.seasonYear]);
  const relCacheKey = 'rel_ep_still_v6:' + identity + ':' + series.resolvedSeasonNum + ':' + episodeNumber;
  const cachedStill = getCached<{
    episodeTitle: string | null;
    episodeThumbnail: string | null;
    isEpisodeStill: boolean;
    thumbnailSource: ReleaseThumbnailSource;
  }>(relCacheKey);
  if (cachedStill && (cachedStill.thumbnailSource === 'tmdb' || !allowNetworkEnrichment)) {
    return cachedStill;
  }
  const edgeStill = await getEdgeCachedJson<{
    episodeTitle: string | null;
    episodeThumbnail: string | null;
    isEpisodeStill: boolean;
    thumbnailSource: ReleaseThumbnailSource;
  }>(relCacheKey);
  if (edgeStill?.thumbnailSource === 'tmdb') {
    return setCached(relCacheKey, edgeStill, 6 * 60 * 60 * 1000);
  }

  const consumeBudget = (cost = 1): boolean => {
    if (!allowNetworkEnrichment) return false;
    if (!subrequestBudget) return true;
    if (subrequestBudget.remaining <= 0) return false;
    subrequestBudget.remaining = Math.max(0, subrequestBudget.remaining - cost);
    return true;
  };

  const azCacheKey = `anizip_mal_ep_map_v4:${series.animeId}`;
  const cachedAz = getCached<AniZipEpisodeMapRecord>(azCacheKey);
  const [azMap, mergedMapping] = await Promise.all([
    cachedAz
      ? Promise.resolve(cachedAz)
      : hasMal && consumeBudget(1)
        ? fetchAniZipEpisodeMap(series.animeId, waitUntil)
        : Promise.resolve({
            tmdbId: null,
            imdbId: null,
            episodes: {},
          } as AniZipEpisodeMapRecord),
    hasMal || alId ? lookupMergedTmdbMapping(series.animeId, alId) : null,
  ]);

  const mergedTarget = resolveMergedTmdbTarget(mergedMapping, series.format ?? 'TV');
  const preferredTmdbId = mergedTarget?.tmdbId ?? azMap.tmdbId;
  const preferredImdbId = mergedMapping?.imdbId ?? azMap.imdbId;
  const preferredMediaType: 'tv' | 'movie' =
    mergedTarget?.mediaType ?? (series.format === 'MOVIE' ? 'movie' : 'tv');
  const preferredMergedSeason = mergedTarget?.tmdbSeason ?? null;

  let episodeTitle: string | null = null;
  let episodeThumbnail: string | null = null;
  let isEpisodeStill = false;
  let thumbnailSource: ReleaseThumbnailSource = null;

  let matchedAl: { title: string; thumbnail: string | null; url?: string; site?: string } | undefined;
  let azEp: AniZipEpisodeMapRecord['episodes'][number] | undefined;

  if (episodeNumber !== null && Number.isFinite(episodeNumber)) {
    azEp = azMap.episodes[episodeNumber];
    if (azEp?.title) {
      episodeTitle = azEp.title;
    }

    matchedAl = series.streamingEpisodes.find(
      (se) => parseEpisodeNumberFromTitle(se.title) === episodeNumber
    );
    if (!episodeTitle && matchedAl) {
      const stripped = matchedAl.title
        .replace(/^Episode\s+\d+(?:\.\d+)?\s*[-–:]\s*/i, '')
        .trim();
      if (stripped && !/^Episode\s+\d+$/i.test(stripped)) {
        episodeTitle = stripped;
      }
    }

    const fallbackAirDate =
      azEp?.airDate ??
      (series.publishedAt && Number.isFinite(series.publishedAt)
        ? new Date(series.publishedAt).toISOString().slice(0, 10)
        : null);

    const hasTmdbCreds = Boolean(
      env.TMDB_READ_ACCESS_TOKEN?.trim() || env.TMDB_API_KEY?.trim()
    );
    if (allowNetworkEnrichment && hasTmdbCreds) {
      const isSequel =
        (preferredMergedSeason !== null && preferredMergedSeason > 1) ||
        series.resolvedSeasonNum > 1 ||
        isSeasonSequelOrPart(series.title, series.romajiTitle);
      const hasDirectTmdbId = Boolean(preferredTmdbId && Number(preferredTmdbId) > 0);
      const tmdbId =
        hasDirectTmdbId || consumeBudget(2)
          ? await resolveTmdbId(
              env,
              preferredTmdbId,
              preferredMediaType,
              series.title,
              preferredImdbId,
              series.romajiTitle,
              false,
              series.seasonYear ?? null,
              isSequel
            )
          : 0;

      if (tmdbId > 0) {
        if (preferredMediaType === 'movie') {
          if (consumeBudget(1)) {
            const movieData = await fetchTmdbJson<TmdbMovieDetails>(
              `/movie/${tmdbId}?language=en-US`,
              env
            );
            if (movieData?.backdrop_path) {
              episodeThumbnail = buildTmdbStillUrl(movieData.backdrop_path);
              isEpisodeStill = Boolean(episodeThumbnail);
              if (episodeThumbnail) thumbnailSource = 'tmdb';
            }
            if (!episodeTitle && movieData?.title) {
              episodeTitle = movieData.title.trim();
            }
          }
        } else {
          const tvInfoCacheKey = `tmdb_tv_info_v1:${tmdbId}`;
          const tvInfo =
            getCached<TmdbTvDetails | null>(tvInfoCacheKey) ??
            (consumeBudget(1) ? await fetchTmdbTvDetails(tmdbId, env, waitUntil) : null);
          const nonZeroSeasons = (tvInfo?.seasons ?? []).filter(
            (s) => s.season_number > 0 && (s.episode_count ?? 0) > 0
          );
          const singleSeasonOnly = nonZeroSeasons.length === 1;
          const validSeasonSet = new Set(
            (tvInfo?.seasons ?? [])
              .filter((s) => s.season_number >= 0 && (s.episode_count ?? 0) > 0)
              .map((s) => s.season_number)
          );

          const hasValidMergedSeason =
            preferredMergedSeason !== null &&
            preferredMergedSeason >= 0 &&
            (validSeasonSet.size === 0 || validSeasonSet.has(preferredMergedSeason));

          // Compute exact season & episode offset from anime_merged.json + AniZip mapping + airDate overlap
          let targetSeason = hasValidMergedSeason
            ? preferredMergedSeason!
            : typeof azEp?.seasonNumber === 'number' && azEp.seasonNumber >= 0
              ? azEp.seasonNumber
              : series.resolvedSeasonNum > 0
                ? series.resolvedSeasonNum
                : 1;
          let targetEp =
            azEp?.episodeNumber && azEp.episodeNumber > 0 ? azEp.episodeNumber : episodeNumber;

          if (!azEp) {
            const ep1 = azMap.episodes[1];
            if (ep1?.seasonNumber && ep1.seasonNumber > 0) {
              if (!hasValidMergedSeason) {
                targetSeason = ep1.seasonNumber;
              }
              const offset = (ep1.episodeNumber ?? 1) - 1;
              if (offset > 0) {
                targetEp = episodeNumber + offset;
              }
            }
          }

          const seasonCacheList = new Set<number>();
          const addValidSeason = (sNum: number) => {
            if (validSeasonSet.size === 0 || validSeasonSet.has(sNum)) {
              seasonCacheList.add(sNum);
            }
          };

          if (hasValidMergedSeason) {
            addValidSeason(preferredMergedSeason!);
          }
          addValidSeason(targetSeason);
          if (series.resolvedSeasonNum > 0) {
            addValidSeason(series.resolvedSeasonNum);
          }
          const refAirDate = azEp?.airDate ?? fallbackAirDate;
          if (refAirDate) {
            const epMs = parseDateMs(refAirDate);
            if (epMs !== null) {
              let bestPrior = 0;
              let bestPriorMs = -Infinity;
              for (const s of nonZeroSeasons) {
                const sMs = parseDateMs(s.air_date);
                if (sMs !== null && sMs <= epMs + 14 * 24 * 60 * 60 * 1000 && sMs > bestPriorMs) {
                  bestPriorMs = sMs;
                  bestPrior = s.season_number;
                }
              }
              if (bestPrior > 0) addValidSeason(bestPrior);
            }
          }
          if (targetSeason > 1) addValidSeason(targetSeason - 1);
          if (singleSeasonOnly || azEp?.absoluteEpisodeNumber || seasonCacheList.size === 0) {
            addValidSeason(1);
          }

          const seasonsToFetch = [...seasonCacheList].slice(0, 3);
          const fetchedSeasons = await Promise.all(
            seasonsToFetch.map(async (sNum) => {
              const sCacheKey = `tmdb_season_eps_v2:${tmdbId}:s${sNum}`;
              const cachedSeasonEps = getCached<TmdbEpisodeItem[]>(sCacheKey);
              if (cachedSeasonEps) {
                return { sNum, eps: cachedSeasonEps };
              }
              if (!consumeBudget(1)) {
                return { sNum, eps: [] as TmdbEpisodeItem[] };
              }
              return {
                sNum,
                eps: await fetchTmdbSeasonEpisodes(tmdbId, sNum, env, waitUntil),
              };
            })
          );
          const tmdbSeasonsMap = new Map<number, TmdbEpisodeItem[]>(
            fetchedSeasons.map((x) => [x.sNum, x.eps])
          );

          const tmdbEp = matchTmdbEpisodeEntry(tmdbSeasonsMap, {
            mappedSeason: hasValidMergedSeason,
            seasonHint: targetSeason,
            episodeHint: targetEp,
            malEpNum: episodeNumber,
            absHint: azEp?.absoluteEpisodeNumber ?? null,
            airDateHint: refAirDate,
            titleHint: episodeTitle,
            inferredSeason: hasValidMergedSeason
              ? preferredMergedSeason!
              : series.resolvedSeasonNum > 0
                ? series.resolvedSeasonNum
                : targetSeason,
            singleSeasonOnly,
            seriesStartDateHint: series.seasonYear ? `${series.seasonYear}-01-01` : null,
            isSequel,
          });

          if (tmdbEp) {
            if (tmdbEp.still_path) {
              episodeThumbnail = buildTmdbStillUrl(tmdbEp.still_path);
              isEpisodeStill = Boolean(episodeThumbnail);
              if (episodeThumbnail) thumbnailSource = 'tmdb';
            }
            if (!episodeTitle && tmdbEp.name && !/^Episode\s+\d+$/i.test(tmdbEp.name)) {
              episodeTitle = tmdbEp.name.trim();
            }
          }
        }
      }
    }
  }

  // Fallback chain when TMDB episode still isn't available: AniZip image -> AniList streaming thumb -> Series artwork
  if (!episodeThumbnail && azEp?.image) {
    episodeThumbnail = proxySlowArtUrl(azEp.image) ?? azEp.image;
    isEpisodeStill = Boolean(episodeThumbnail);
    if (episodeThumbnail) thumbnailSource = 'anizip';
  }
  if (!episodeThumbnail && matchedAl?.thumbnail) {
    episodeThumbnail = matchedAl.thumbnail;
    isEpisodeStill = true;
    thumbnailSource = 'anilist';
  }
  if (!episodeThumbnail) {
    const seriesArt = series.bannerImage || series.coverImage || null;
    if (seriesArt) {
      episodeThumbnail = seriesArt;
      isEpisodeStill = false;
      thumbnailSource = 'series-art';
    }
  }

  const out = { episodeTitle, episodeThumbnail, isEpisodeStill, thumbnailSource };
  if (thumbnailSource === 'tmdb') {
    setCached(relCacheKey, out, 6 * 60 * 60 * 1000);
    await setEdgeCachedJson(relCacheKey, out, 6 * 60 * 60, waitUntil);
  } else if (allowNetworkEnrichment) {
    setCached(relCacheKey, out, 5 * 60 * 1000);
  }
  return out;
}

const WIKI_USER_AGENT = 'EnterXEraAnime/1.0 (https://enterxera.app; dev@enterxera.app)';

const STUDIO_OFFICIAL_PNG_MAP: Record<number, { name: string; url: string }> = {
  2: {
    name: 'Kyoto Animation',
    url: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/b/bf/Kyoto_Animation_logo.svg/500px-Kyoto_Animation_logo.svg.png',
  },
  11: {
    name: 'MADHOUSE',
    url: 'https://upload.wikimedia.org/wikipedia/commons/8/89/Madhouse_Logo.png',
  },
  569: {
    name: 'MAPPA',
    url: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/0/06/MAPPA_Logo.svg/500px-MAPPA_Logo.svg.png',
  },
  43: {
    name: 'ufotable',
    url: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/9/98/Ufotable_logo.svg/500px-Ufotable_logo.svg.png',
  },
  4: {
    name: 'bones',
    url: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/f/f9/Bones_logo.svg/500px-Bones_logo.svg.png',
  },
  21: {
    name: 'Studio Ghibli',
    url: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/a/a6/Studio_Ghibli.svg/500px-Studio_Ghibli.svg.png',
  },
  858: {
    name: 'WIT STUDIO',
    url: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/0/09/Wit_studio.svg/500px-Wit_studio.svg.png',
  },
  561: {
    name: 'A-1 Pictures',
    url: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/d/d9/A-1_Pictures_Logo.svg/500px-A-1_Pictures_Logo.svg.png',
  },
  44: {
    name: 'Shaft',
    url: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/9/93/Shaft_studio_logo.svg/500px-Shaft_studio_logo.svg.png',
  },
  803: {
    name: 'TRIGGER',
    url: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/6/63/Trigger_Logo.svg/500px-Trigger_Logo.svg.png',
  },
  6222: {
    name: 'CloverWorks',
    url: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/3/3b/CloverWorks_Logo.svg/500px-CloverWorks_Logo.svg.png',
  },
  10: {
    name: 'Production I.G',
    url: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/5/5a/Production_I.G_Logo.svg/500px-Production_I.G_Logo.svg.png',
  },
  287: {
    name: 'david production',
    url: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/1/11/David_Production_logo.svg/500px-David_Production_logo.svg.png',
  },
  314: {
    name: 'WHITE FOX',
    url: 'https://upload.wikimedia.org/wikipedia/commons/c/cc/White_Fox_Logo.png',
  },
  18: {
    name: 'Toei Animation',
    url: 'https://upload.wikimedia.org/wikipedia/commons/0/09/Toei_Animation_Logo.png',
  },
  7: {
    name: 'J.C.STAFF',
    url: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/f/f5/J.C.Staff_Logo.svg/500px-J.C.Staff_Logo.svg.png',
  },
  6: {
    name: 'GAINAX',
    url: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/2/27/GAINAX.svg/500px-GAINAX.svg.png',
  },
  14: {
    name: 'Sunrise',
    url: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/c/c7/SUNRISE2024.png/500px-SUNRISE2024.png',
  },
  6145: {
    name: 'Science SARU',
    url: 'https://upload.wikimedia.org/wikipedia/commons/f/f6/Science_Saru_Logo.png',
  },
  1: {
    name: 'Studio Pierrot',
    url: 'https://upload.wikimedia.org/wikipedia/commons/1/14/Studio_Pierrot_logo.png',
  },
};

async function resolveStudioLogoPngUrl(
  studioId: number,
  studioName?: string,
  waitUntil?: WaitUntilFn
): Promise<string | null> {
  const known = STUDIO_OFFICIAL_PNG_MAP[studioId];
  if (known) return known.url;

  const searchName = (studioName || '').trim();
  if (!searchName) return null;

  const cacheKey = `studio_logo_url:${studioId}:${searchName.toLowerCase()}`;
  const cached = getCached<string | null>(cacheKey);
  if (cached !== null || apiCache.has(cacheKey)) return cached;

  const edgeUrl = await getEdgeCachedJson<string>(cacheKey);
  if (edgeUrl) {
    return setCached(cacheKey, edgeUrl, 24 * 60 * 60 * 1000);
  }

  try {
    const wpRes = await fetch(
      `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(`${searchName} animation studio`)}&srlimit=1&format=json`,
      { headers: { 'User-Agent': WIKI_USER_AGENT }, signal: AbortSignal.timeout(3500) }
    );
    if (!wpRes.ok) return setCached(cacheKey, null, 30 * 60 * 1000);
    const wpJson = (await wpRes.json()) as { query?: { search?: Array<{ title: string }> } };
    const title = wpJson.query?.search?.[0]?.title;
    if (!title) return setCached(cacheKey, null, 60 * 60 * 1000);

    const ppRes = await fetch(
      `https://en.wikipedia.org/w/api.php?action=query&titles=${encodeURIComponent(title)}&prop=pageprops&redirects=1&format=json`,
      { headers: { 'User-Agent': WIKI_USER_AGENT }, signal: AbortSignal.timeout(3500) }
    );
    if (!ppRes.ok) return setCached(cacheKey, null, 30 * 60 * 1000);
    const ppJson = (await ppRes.json()) as {
      query?: { pages?: Record<string, { pageprops?: { wikibase_item?: string } }> };
    };
    const qid = Object.values(ppJson.query?.pages ?? {})[0]?.pageprops?.wikibase_item;
    if (!qid) return setCached(cacheKey, null, 60 * 60 * 1000);

    const wdRes = await fetch(
      `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${encodeURIComponent(qid)}&props=claims&format=json`,
      { headers: { 'User-Agent': WIKI_USER_AGENT }, signal: AbortSignal.timeout(3500) }
    );
    if (!wdRes.ok) return setCached(cacheKey, null, 30 * 60 * 1000);
    const wdJson = (await wdRes.json()) as {
      entities?: Record<
        string,
        { claims?: { P154?: Array<{ mainsnak?: { datavalue?: { value?: string } } }> } }
      >;
    };
    const fileName = wdJson.entities?.[qid]?.claims?.P154?.[0]?.mainsnak?.datavalue?.value;
    if (!fileName) return setCached(cacheKey, null, 60 * 60 * 1000);

    const commonsRes = await fetch(
      `https://commons.wikimedia.org/w/api.php?action=query&titles=${encodeURIComponent(`File:${fileName}`)}&prop=imageinfo&iiprop=url&iiurlwidth=500&format=json`,
      { headers: { 'User-Agent': WIKI_USER_AGENT }, signal: AbortSignal.timeout(3500) }
    );
    if (!commonsRes.ok) return setCached(cacheKey, null, 30 * 60 * 1000);
    const commonsJson = (await commonsRes.json()) as {
      query?: { pages?: Record<string, { imageinfo?: Array<{ thumburl?: string; url?: string }> }> };
    };
    const info = Object.values(commonsJson.query?.pages ?? {})[0]?.imageinfo?.[0];
    const thumbUrl = info?.thumburl || info?.url || null;
    if (thumbUrl) {
      await setEdgeCachedJson(cacheKey, thumbUrl, 24 * 60 * 60, waitUntil);
    }
    return setCached(cacheKey, thumbUrl, 24 * 60 * 60 * 1000);
  } catch {
    return setCached(cacheKey, null, 15 * 60 * 1000);
  }
}

interface RawWikidataClaim {
  mainsnak?: {
    datavalue?: {
      type?: string;
      value?:
        | string
        | { id?: string; amount?: string; unit?: string };
    };
  };
}

interface RawWikidataEntity {
  claims?: Record<string, RawWikidataClaim[]>;
  sitelinks?: {
    enwiki?: { title?: string };
  };
}

function emptyCharacterLore(characterId: number): CharacterLoreEnrichment {
  return {
    characterId,
    qid: null,
    malCharacterId: null,
    abilities: [],
    equipment: [],
    occupations: [],
    affiliations: [],
    ranks: [],
    clans: [],
    creators: [],
    mentors: [],
    students: [],
    eyeColor: null,
    hairColor: null,
    height: null,
    weight: null,
    originPlace: null,
    universe: null,
    wikipediaTitle: null,
    malFavorites: null,
    galleryImages: [],
  };
}

function normalizeCharacterTraitLabel(raw: string, stripWord?: string): string {
  let text = raw.trim();
  if (stripWord) {
    text = text.replace(new RegExp(`\\s+${stripWord}$`, 'i'), '').trim();
  }
  if (!text) return '';
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function formatWikidataQuantity(
  claim: RawWikidataClaim | undefined,
  kind: 'height' | 'weight'
): string | null {
  const val = claim?.mainsnak?.datavalue?.value;
  if (!val || typeof val === 'string' || !val.amount) return null;
  const num = Number(val.amount);
  if (!Number.isFinite(num) || num <= 0) return null;
  const unitQid = val.unit ? val.unit.split('/').pop() : '';

  if (kind === 'height') {
    if (unitQid === 'Q11573') {
      const cm = Math.round(num * 100);
      return `${cm} cm`;
    }
    if (unitQid === 'Q174728') {
      return `${Math.round(num)} cm`;
    }
    return `${num}`;
  }

  if (unitQid === 'Q11570') {
    return `${Math.round(num * 10) / 10} kg`;
  }
  return `${Math.round(num * 10) / 10}`;
}

async function resolveCharacterLoreFromWikidata(
  characterId: number,
  hints: { name?: string; series?: string },
  _waitUntil?: (p: Promise<unknown>) => void
): Promise<CharacterLoreEnrichment> {
  const result = emptyCharacterLore(characterId);
  const headers = {
    'User-Agent': WIKI_USER_AGENT,
    Accept: 'application/json',
  };

  let qid: string | null = null;

  try {
    const sparql = `SELECT ?item WHERE { ?item wdt:P11736 "${characterId}" . } LIMIT 1`;
    const spRes = await fetch(
      `https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(sparql)}`,
      {
        headers: {
          ...headers,
          Accept: 'application/sparql-results+json',
        },
        signal: AbortSignal.timeout(4000),
      }
    );
    if (spRes.ok) {
      const spJson = (await spRes.json()) as {
        results?: { bindings?: Array<{ item?: { value?: string } }> };
      };
      const uri = spJson.results?.bindings?.[0]?.item?.value;
      if (uri) {
        const parsedQid = uri.split('/').pop();
        if (parsedQid && /^Q\d+$/.test(parsedQid)) {
          qid = parsedQid;
        }
      }
    }
  } catch {
    // Fall back to Wikipedia lookup if SPARQL is unavailable or slow
  }

  // Fallback via English Wikipedia when Wikidata doesn't have P11736 linked yet
  if (!qid && hints.name) {
    try {
      const searchTerms = hints.series
        ? `"${hints.name}" ${hints.series}`
        : `${hints.name} anime character`;
      const wpRes = await fetch(
        `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(searchTerms)}&srlimit=2&format=json`,
        { headers, signal: AbortSignal.timeout(2500) }
      );
      if (wpRes.ok) {
        const wpJson = (await wpRes.json()) as {
          query?: { search?: Array<{ title: string; snippet?: string }> };
        };
        const hitTitle = wpJson.query?.search?.[0]?.title;
        if (hitTitle) {
          const ppRes = await fetch(
            `https://en.wikipedia.org/w/api.php?action=query&titles=${encodeURIComponent(hitTitle)}&prop=pageprops&redirects=1&format=json`,
            { headers, signal: AbortSignal.timeout(2500) }
          );
          if (ppRes.ok) {
            const ppJson = (await ppRes.json()) as {
              query?: { pages?: Record<string, { pageprops?: { wikibase_item?: string } }> };
            };
            const candidateQid = Object.values(ppJson.query?.pages ?? {})[0]?.pageprops?.wikibase_item;
            if (candidateQid && /^Q\d+$/.test(candidateQid)) {
              qid = candidateQid;
            }
          }
        }
      }
    } catch {
      // Ignore fallback lookup errors
    }
  }

  if (!qid) return result;

  try {
    const wdRes = await fetch(
      `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${encodeURIComponent(qid)}&props=claims|sitelinks&format=json`,
      { headers, signal: AbortSignal.timeout(4000) }
    );
    if (!wdRes.ok) return result;
    const wdJson = (await wdRes.json()) as { entities?: Record<string, RawWikidataEntity> };
    const ent = wdJson.entities?.[qid];
    const claims = ent?.claims;
    if (!claims) return result;

    // Verify if matched via fallback that this entity is a fictional character or has narrative universe
    const instanceIds = (claims.P31 ?? [])
      .map((c) => {
        const v = c.mainsnak?.datavalue?.value;
        return typeof v === 'object' && v?.id ? v.id : null;
      })
      .filter((x): x is string => Boolean(x));

    const hasFictionalClass =
      Boolean(claims.P11736?.length) ||
      Boolean(claims.P4085?.length) ||
      Boolean(claims.P1080?.length) ||
      Boolean(claims.P2563?.length) ||
      instanceIds.some((id) =>
        ['Q95074', 'Q15632617', 'Q80447738', 'Q3658341', 'Q15773317', 'Q21070598', 'Q4271324'].includes(id)
      );

    if (!hasFictionalClass) {
      return result;
    }

    result.qid = qid;
    result.wikipediaTitle = ent?.sitelinks?.enwiki?.title ?? null;

    const malRaw = claims.P4085?.[0]?.mainsnak?.datavalue?.value;
    if (typeof malRaw === 'string' && /^\d+$/.test(malRaw.trim())) {
      result.malCharacterId = Number(malRaw.trim());
    }

    result.height = formatWikidataQuantity(claims.P2048?.[0], 'height');
    result.weight = formatWikidataQuantity(claims.P2067?.[0], 'weight');

    const getIds = (prop: string, limit = 20): string[] => {
      const ids: string[] = [];
      for (const c of claims[prop] ?? []) {
        const v = c.mainsnak?.datavalue?.value;
        if (typeof v === 'object' && v?.id) {
          ids.push(v.id);
          if (ids.length >= limit) break;
        }
      }
      return ids;
    };

    const abilityIds = getIds('P2563', 40);
    const equipmentIds = getIds('P2283', 16);
    const occIds = getIds('P106', 10);
    const affIds = getIds('P463', 14);
    const rankIds = [...getIds('P410', 6), ...getIds('P39', 6)];
    const clanIds = getIds('P53', 6);
    const creatorIds = getIds('P170', 6);
    const mentorIds = getIds('P1066', 8);
    const studentIds = getIds('P802', 8);
    const eyeIds = getIds('P1340', 2);
    const hairIds = getIds('P1884', 2);
    const originIds = [...getIds('P19', 2), ...getIds('P551', 2)];
    const universeIds = getIds('P1080', 2);

    const allLabelIds = [
      ...new Set([
        ...abilityIds,
        ...equipmentIds,
        ...occIds,
        ...affIds,
        ...rankIds,
        ...clanIds,
        ...creatorIds,
        ...mentorIds,
        ...studentIds,
        ...eyeIds,
        ...hairIds,
        ...originIds,
        ...universeIds,
      ]),
    ];

    const labels = new Map<string, string>();
    for (let i = 0; i < allLabelIds.length; i += 50) {
      const batch = allLabelIds.slice(i, i + 50);
      if (batch.length === 0) continue;
      const lblRes = await fetch(
        `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${encodeURIComponent(batch.join('|'))}&props=labels&languages=en&format=json`,
        { headers, signal: AbortSignal.timeout(3500) }
      );
      if (!lblRes.ok) continue;
      const lblJson = (await lblRes.json()) as {
        entities?: Record<string, { labels?: { en?: { value?: string } } }>;
      };
      for (const [eid, eobj] of Object.entries(lblJson.entities ?? {})) {
        const val = eobj.labels?.en?.value?.trim();
        if (val) labels.set(eid, val);
      }
    }

    const resolveList = (ids: string[], maxLen = 20): string[] => {
      const seen = new Set<string>();
      const out: string[] = [];
      for (const id of ids) {
        const label = labels.get(id);
        if (!label) continue;
        const clean = label.trim();
        if (!clean || seen.has(clean.toLowerCase())) continue;
        seen.add(clean.toLowerCase());
        out.push(clean);
        if (out.length >= maxLen) break;
      }
      return out;
    };

    const rawAbilities = resolveList(abilityIds, 40)
      .filter((a) => !/\((?:Ultimate Ninja|video game|game)\)/i.test(a) && a.toLowerCase() !== 'fart');
    // Sort shorter/iconic ability names first while preserving meaningful order
    result.abilities = rawAbilities.sort((a, b) => a.length - b.length).slice(0, 32);
    result.equipment = resolveList(equipmentIds, 14);
    result.occupations = resolveList(occIds, 8).map((s) => normalizeCharacterTraitLabel(s));
    result.affiliations = resolveList(affIds, 12);
    result.ranks = resolveList(rankIds, 8).map((s) => normalizeCharacterTraitLabel(s));
    result.clans = resolveList(clanIds, 6);
    result.creators = resolveList(creatorIds, 4);
    result.mentors = resolveList(mentorIds, 6);
    result.students = resolveList(studentIds, 8);

    const eyeRaw = resolveList(eyeIds, 1)[0];
    const hairRaw = resolveList(hairIds, 1)[0];
    result.eyeColor = eyeRaw ? normalizeCharacterTraitLabel(eyeRaw, 'eyes?') : null;
    result.hairColor = hairRaw ? normalizeCharacterTraitLabel(hairRaw, 'hair') : null;
    result.originPlace = resolveList(originIds, 1)[0] ?? null;
    result.universe = resolveList(universeIds, 1)[0] ?? null;

    // Fetch MAL character favorites & official portrait gallery via Jikan when malCharacterId is linked
    if (result.malCharacterId) {
      const [charInfoRes, charPicsRes] = await Promise.allSettled([
        fetch(`https://api.jikan.moe/v4/characters/${result.malCharacterId}`, {
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(2500),
        }),
        fetch(`https://api.jikan.moe/v4/characters/${result.malCharacterId}/pictures`, {
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(2500),
        }),
      ]);

      if (charInfoRes.status === 'fulfilled' && charInfoRes.value.ok) {
        const cJson = (await charInfoRes.value.json()) as {
          data?: { favorites?: number | null };
        };
        if (typeof cJson.data?.favorites === 'number' && Number.isFinite(cJson.data.favorites)) {
          result.malFavorites = Math.max(0, Math.trunc(cJson.data.favorites));
        }
      }

      if (charPicsRes.status === 'fulfilled' && charPicsRes.value.ok) {
        const pJson = (await charPicsRes.value.json()) as {
          data?: Array<{ jpg?: { image_url?: string | null } }>;
        };
        const gallery: string[] = [];
        const seenImgs = new Set<string>();
        for (const item of pJson.data ?? []) {
          const url = item.jpg?.image_url?.trim();
          if (!url || !/^https?:\/\//i.test(url) || seenImgs.has(url)) continue;
          seenImgs.add(url);
          gallery.push(url);
          if (gallery.length >= 8) break;
        }
        result.galleryImages = gallery;
      }
    }

    return result;
  } catch {
    return result;
  }
}

const ANIMESCHEDULE_BASE = 'https://animeschedule.net/api/v3';
const ANIMESCHEDULE_IMG_BASE = 'https://img.animeschedule.net/production/assets/public/img';
const inflightCalendarRequests = new Map<CalendarAirType, Promise<AnimeScheduleCalendarResponse>>();
let inflightOngoingRawPromise: Promise<RawAnimeScheduleItem[]> | null = null;

interface RawAnimeScheduleItem {
  id?: string;
  title?: string;
  preferredTitle?: string;
  route?: string;
  premier?: string;
  subPremier?: string;
  dubPremier?: string;
  season?: { title?: string; season?: string };
  jpnTime?: string;
  subTime?: string;
  dubTime?: string;
  subExists?: boolean;
  dubExists?: boolean;
  leadingAiredEpisode?: number;
  episodes?: number;
  lengthMin?: number;
  status?: string;
  imageVersionRoute?: string;
  delayedFrom?: string;
  delayedUntil?: string;
  genres?: Array<{ name?: string; route?: string }>;
  studios?: Array<{ name?: string; route?: string }>;
  mediaTypes?: Array<{ name?: string; route?: string }>;
  stats?: {
    averageScore?: number;
    trackedCount?: number;
    colorDarkMode?: string;
  };
  names?: {
    english?: string;
    romaji?: string;
    native?: string;
  };
  websites?: {
    streams?: Array<{ platform?: string }>;
  };
}

interface RawAnimeScheduleTimetableEntry {
  title?: string;
  route?: string;
  romaji?: string;
  english?: string;
  native?: string;
  episodeDate?: string;
  episodeNumber?: number;
  episodes?: number;
  lengthMin?: number;
  delayedFrom?: string;
  delayedUntil?: string;
  status?: string;
  airType?: string;
  imageVersionRoute?: string;
  streams?: Record<string, string>;
  mediaTypes?: Array<{ name?: string }>;
}

function isValidIsoTimestamp(raw?: string | null): raw is string {
  if (!raw || typeof raw !== 'string') return false;
  if (raw.startsWith('0001-')) return false;
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) && parsed > 0;
}

function resolveWeeklySlotMs(anchorIso: string, nowMs: number): number | null {
  const anchorMs = Date.parse(anchorIso);
  if (!Number.isFinite(anchorMs)) return null;
  const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
  const windowStartMs = nowMs - 16 * 60 * 60 * 1000;
  const diffWeeks = Math.floor((windowStartMs - anchorMs) / WEEK_MS);
  let slotMs = anchorMs + diffWeeks * WEEK_MS;
  while (slotMs < windowStartMs) {
    slotMs += WEEK_MS;
  }
  return slotMs;
}

function combineDubAnchorIso(dubPremierIso: string, subTimeIso: string): string | null {
  const prem = new Date(dubPremierIso);
  const sub = new Date(subTimeIso);
  if (!Number.isFinite(prem.getTime()) || !Number.isFinite(sub.getTime())) return null;
  const combined = new Date(
    Date.UTC(
      prem.getUTCFullYear(),
      prem.getUTCMonth(),
      prem.getUTCDate(),
      sub.getUTCHours(),
      sub.getUTCMinutes(),
      sub.getUTCSeconds()
    )
  );
  return combined.toISOString();
}

async function fetchAnimeScheduleOngoingRaw(
  forceRefresh = false,
  waitUntil?: WaitUntilFn
): Promise<RawAnimeScheduleItem[]> {
  const rawCacheKey = 'animeschedule_ongoing_raw_v1';
  if (!forceRefresh) {
    const cached = getCached<RawAnimeScheduleItem[]>(rawCacheKey);
    if (cached) return cached;
    const edgeCached = await getEdgeCachedJson<RawAnimeScheduleItem[]>(rawCacheKey);
    if (edgeCached && edgeCached.length > 0) {
      setCached(rawCacheKey, edgeCached, 20 * 60 * 1000);
      return edgeCached;
    }
  }

  if (inflightOngoingRawPromise) return inflightOngoingRawPromise;

  inflightOngoingRawPromise = (async () => {
    const collected = new Map<string, RawAnimeScheduleItem>();
    for (let page = 1; page <= 3; page++) {
      const url = `${ANIMESCHEDULE_BASE}/anime?airing-statuses=ongoing&st=popularity&page=${page}`;
      const res = await fetch(url, {
        headers: {
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(10000),
      });

      if (!res.ok) {
        if (collected.size > 0) break;
        throw new Error(`AnimeSchedule API returned HTTP ${res.status}`);
      }

      const json = (await res.json()) as { anime?: RawAnimeScheduleItem[] };
      const list = Array.isArray(json.anime) ? json.anime : [];
      for (const entry of list) {
        const key = entry.id || entry.route;
        if (key && !collected.has(key)) {
          collected.set(key, entry);
        }
      }
      if (list.length < 18) break;
      if (page < 3) {
        await new Promise((r) => setTimeout(r, 100));
      }
    }
    const result = [...collected.values()];
    if (result.length > 0) {
      setCached(rawCacheKey, result, 20 * 60 * 1000);
      await setEdgeCachedJson(rawCacheKey, result, 20 * 60, waitUntil);
    }
    return result;
  })();

  try {
    return await inflightOngoingRawPromise;
  } finally {
    inflightOngoingRawPromise = null;
  }
}

async function fetchAnimeScheduleCalendar(
  env: ApiEnv,
  airType: CalendarAirType,
  forceRefresh = false,
  waitUntil?: WaitUntilFn
): Promise<AnimeScheduleCalendarResponse> {
  const inflight = inflightCalendarRequests.get(airType);
  if (inflight) return inflight;

  const task = (async (): Promise<AnimeScheduleCalendarResponse> => {
    const nowMs = Date.now();
    const token = env.ANIMESCHEDULE_API_TOKEN?.trim();

    if (token) {
      try {
        // Local days can cross UTC week and ISO year boundaries.
        const batches = await Promise.allSettled(calendarWeeks(nowMs).map(async query => {
          const res = await fetch(`${ANIMESCHEDULE_BASE}/timetables/${airType}?${query}`, {
            headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
            signal: AbortSignal.timeout(8000)
          });
          if (!res.ok) return [];
          const batch = await res.json() as RawAnimeScheduleTimetableEntry[];
          return Array.isArray(batch) ? batch : [];
        }));
        const rows = batches.flatMap(result => result.status === 'fulfilled' ? result.value : []);
        const seen = new Set<string>();
        const relevant = rows.filter(row => {
          if (!row.route || !row.episodeDate || !isValidIsoTimestamp(row.episodeDate)) return false;
          const key = JSON.stringify([row.route, row.episodeNumber ?? row.episodeDate]);
          if (seen.has(key) || Math.abs(Date.parse(row.episodeDate) - nowMs) > 7 * 86400000) return false;
          seen.add(key);
          return true;
        });
        if (relevant.length) {
          const items: AnimeScheduleCalendarItem[] = relevant
            .map((r, idx) => {
              const epMs = Date.parse(r.episodeDate!);
              const delayedUntilValid = isValidIsoTimestamp(r.delayedUntil) ? r.delayedUntil! : null;
              const isDelayed = Boolean(
                isValidIsoTimestamp(r.delayedFrom) ||
                  (delayedUntilValid && Date.parse(delayedUntilValid) > nowMs)
              );
              return {
                id: `${r.route}-${r.episodeNumber ?? idx}`,
                route: r.route!,
                title: (r.english || r.title || r.romaji || 'Untitled').trim(),
                romajiTitle: (r.romaji || r.title || 'Untitled').trim(),
                nativeTitle: r.native?.trim() || null,
                airingAt: Math.floor(epMs / 1000),
                episode: Math.max(1, Number(r.episodeNumber) || 1),
                totalEpisodes: r.episodes && r.episodes > 0 ? r.episodes : null,
                lengthMin: r.lengthMin && r.lengthMin > 0 ? r.lengthMin : null,
                format: r.mediaTypes?.[0]?.name || 'TV',
                season: null,
                coverImage: proxySlowArtUrl(
                  r.imageVersionRoute
                    ? `${ANIMESCHEDULE_IMG_BASE}/${r.imageVersionRoute}`
                    : null
                ),
                dominantColor: null,
                averageScore: null,
                trackedCount: 0,
                studios: [],
                genres: [],
                streams: r.streams ? Object.keys(r.streams) : [],
                subExists: airType === 'sub',
                dubExists: airType === 'dub',
                airType,
                isDelayed,
                delayedUntil: delayedUntilValid,
                hasAired: epMs <= nowMs,
              };
            })
            .sort((a, b) => a.airingAt - b.airingAt);

          return {
            source: 'animeschedule-timetable',
            airType,
            updatedAt: new Date().toISOString(),
            items,
          };
        }
      } catch {
        // Fall through to public AnimeSchedule v3 ongoing API
      }
    }

    const rawItems = await fetchAnimeScheduleOngoingRaw(forceRefresh, waitUntil);

    const items: AnimeScheduleCalendarItem[] = [];
    for (const raw of rawItems) {
      if (!raw.route) continue;

      let anchorIso: string | null = null;
      if (airType === 'sub') {
        anchorIso = isValidIsoTimestamp(raw.subTime)
          ? raw.subTime
          : isValidIsoTimestamp(raw.jpnTime)
            ? raw.jpnTime
            : null;
      } else if (airType === 'raw') {
        anchorIso = isValidIsoTimestamp(raw.jpnTime)
          ? raw.jpnTime
          : isValidIsoTimestamp(raw.subTime)
            ? raw.subTime
            : null;
      } else {
        if (isValidIsoTimestamp(raw.dubTime)) {
          anchorIso = raw.dubTime;
        } else if (
          raw.dubExists &&
          isValidIsoTimestamp(raw.dubPremier) &&
          isValidIsoTimestamp(raw.subTime)
        ) {
          anchorIso = combineDubAnchorIso(raw.dubPremier, raw.subTime);
        }
      }

      if (!anchorIso) continue;
      const slotMs = resolveWeeklySlotMs(anchorIso, nowMs);
      if (!slotMs) continue;

      const hasAired = slotMs <= nowMs;
      const leading = Math.max(0, Number(raw.leadingAiredEpisode) || 0);
      const totalEps = raw.episodes && raw.episodes > 0 ? raw.episodes : null;
      let episode = hasAired ? Math.max(1, leading) : leading + 1;
      if (totalEps && episode > totalEps) episode = totalEps;

      const delayedUntilValid = isValidIsoTimestamp(raw.delayedUntil) ? raw.delayedUntil : null;
      const isDelayed = Boolean(
        (isValidIsoTimestamp(raw.delayedFrom) && Date.parse(raw.delayedFrom) <= slotMs) ||
          (delayedUntilValid && Date.parse(delayedUntilValid) > nowMs)
      );

      const title = (raw.names?.english || raw.preferredTitle || raw.title || 'Untitled').trim();
      const romajiTitle = (raw.names?.romaji || raw.preferredTitle || raw.title || title).trim();
      const rawColor = raw.stats?.colorDarkMode?.trim();
      const dominantColor = rawColor
        ? rawColor.startsWith('#')
          ? rawColor
          : `#${rawColor}`
        : null;

      items.push({
        id: raw.id || raw.route,
        route: raw.route,
        title,
        romajiTitle,
        nativeTitle: raw.names?.native?.trim() || null,
        airingAt: Math.floor(slotMs / 1000),
        episode,
        totalEpisodes: totalEps,
        lengthMin: raw.lengthMin && raw.lengthMin > 0 ? raw.lengthMin : null,
        format: raw.mediaTypes?.[0]?.name || 'TV',
        season: raw.season?.title || null,
        coverImage: proxySlowArtUrl(
          raw.imageVersionRoute
            ? `${ANIMESCHEDULE_IMG_BASE}/${raw.imageVersionRoute}`
            : null
        ),
        dominantColor,
        averageScore:
          raw.stats?.averageScore && raw.stats.averageScore > 0
            ? Math.round(raw.stats.averageScore)
            : null,
        trackedCount: raw.stats?.trackedCount ?? 0,
        studios: (raw.studios ?? []).map((s) => s.name).filter((n): n is string => Boolean(n)),
        genres: (raw.genres ?? [])
          .map((g) => g.name)
          .filter((n): n is string => Boolean(n))
          .slice(0, 4),
        streams: (raw.websites?.streams ?? [])
          .map((s) => s.platform)
          .filter((p): p is string => Boolean(p)),
        subExists: Boolean(raw.subExists),
        dubExists: Boolean(raw.dubExists),
        airType,
        isDelayed,
        delayedUntil: delayedUntilValid,
        hasAired,
      });
    }

    items.sort((a, b) => a.airingAt - b.airingAt);

    return {
      source: 'animeschedule-v3',
      airType,
      updatedAt: new Date().toISOString(),
      items,
    };
  })();

  inflightCalendarRequests.set(airType, task);
  try {
    return await task;
  } finally {
    inflightCalendarRequests.delete(airType);
  }
}

export function buildRobotsTxt(requestOrigin: string, env: ApiEnv = {}): string {
  const baseUrl = canonicalOrigin(requestOrigin, env.PUBLIC_SITE_URL);
  return [
    'User-agent: *',
    'Allow: /',
    'Disallow: /api/',
    `Sitemap: ${baseUrl}/sitemap.xml`,
  ].join('\n');
}

export function buildSitemapXml(
  requestOrigin: string,
  env: ApiEnv = {},
  extraAnimeIds: number[] = []
): string {
  const baseUrl = (canonicalOrigin(requestOrigin, env.PUBLIC_SITE_URL)).replace(
    /&/g,
    '&amp;'
  );
  const routes = [
    '',
    'releases',
    'browse',
    'calendar',
    'studios',
    'about',
    'privacy',
    'terms',
    'dmca',
    'contact',
  ];
  const staticUrls = routes.map((slug) => {
    const freq = slug === '' || slug === 'releases' || slug === 'calendar' ? 'hourly' : 'weekly';
    const prio = slug === '' ? '1.0' : ['releases', 'browse', 'calendar', 'studios'].includes(slug) ? '0.9' : '0.5';
    return `  <url><loc>${baseUrl}/${slug}</loc><changefreq>${freq}</changefreq><priority>${prio}</priority></url>`;
  });

  const seenIds = new Set<number>();
  const animeUrls: string[] = [];
  for (const rawId of extraAnimeIds) {
    const id = Math.trunc(Number(rawId));
    if (!Number.isInteger(id) || id <= 0 || seenIds.has(id)) continue;
    seenIds.add(id);
    animeUrls.push(
      `  <url><loc>${baseUrl}/anime/${id}</loc><changefreq>daily</changefreq><priority>0.8</priority></url>`
    );
  }

  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${[...staticUrls, ...animeUrls].join('\n')}\n</urlset>`;
}

async function fetchOfficialEpisodeReleases(
  env: ApiEnv,
  limit: number,
  forceRefresh = false,
  waitUntil?: WaitUntilFn
): Promise<NewReleasesResponse> {
  const nowSec = Math.floor(Date.now() / 1000);
  const deadline = AbortSignal.timeout(9500);
  try {
    const { airedRows, upcomingRows, partial } = await collectReleasePages(nowSec, limit, async variables => {
      const response = await fetch(ANILIST_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ query: OFFICIAL_RELEASES_QUERY, variables }),
        signal: deadline
      });
      if (!response.ok) throw new Error('Schedule unavailable');
      const body = await response.json() as { data?: ReleasePages };
      if (!body.data) throw new Error('Missing broadcast schedule');
      return body.data;
    });
    const items = mapOfficialAiringScheduleNodes(airedRows, { isUpcoming: false }).slice(0, limit);
    const upcomingItems = mapOfficialAiringScheduleNodes(upcomingRows, { isUpcoming: true });

    if (items.length > 0 || (upcomingItems.length > 0 && !partial)) {
      return {
        via: 'anilist-airing',
        partial,
        totalFetched: items.length + upcomingItems.length,
        updatedAt: new Date().toISOString(),
        items,
        upcomingItems,
      };
    }
  } catch {
    // Fall through to official AnimeSchedule API v3 timetable/ongoing feed
  }

  const cal = await fetchAnimeScheduleCalendar(env, 'sub', forceRefresh, waitUntil);
  const airedItems: NewReleaseItem[] = [];
  const upcomingItems: NewReleaseItem[] = [];

  for (const entry of cal.items) {
    if (entry.isDelayed) continue;
    const struct = extractSeriesStructure(entry.title, entry.romajiTitle, null, null);
    const epNum = Math.max(1, Number(entry.episode) || 1);
    const epPadded = String(epNum).padStart(2, '0');
    const publishedAt = entry.airingAt * 1000;
    const streamSet = new Set<string>();
    for (const s of entry.streams) {
      const norm = normalizeOfficialStreamName(s);
      if (norm) streamSet.add(norm);
    }

    const releaseItem: NewReleaseItem = {
      id: `${entry.hasAired ? 'aired' : 'upcoming'}:as:${entry.id}:${epNum}`,
      animeTitle: entry.title,
      mainSeriesTitle: struct.mainSeriesTitle,
      seasonNumber: struct.resolvedSeasonNum,
      partNumber: null,
      seasonLabel: struct.seasonLabel,
      partLabel: struct.partLabel,
      episodeNumber: epNum,
      totalEpisodes: entry.totalEpisodes ?? null,
      episodeLabel: `EP ${epPadded}`,
      episodeTitle: entry.hasAired ? null : 'Scheduled Broadcast',
      episodeThumbnail: entry.coverImage,
      isEpisodeStill: false,
      thumbnailSource: entry.coverImage ? 'series-art' : null,
      isUpcoming: !entry.hasAired,
      isPremiere: epNum === 1,
      isFinale: Boolean(entry.totalEpisodes && epNum === entry.totalEpisodes),
      airingAt: entry.airingAt,
      format: entry.format || 'TV',
      duration: entry.lengthMin ?? null,
      streams: [...streamSet].slice(0, 5),
      broadcastSource: 'animeschedule',
      pubDate: new Date(publishedAt).toUTCString(),
      publishedAt,
      category: entry.format || 'TV',
      anime: null,
    };

    if (entry.hasAired || releaseItem.publishedAt <= Date.now()) {
      airedItems.push(releaseItem);
    } else {
      upcomingItems.push(releaseItem);
    }
  }

  airedItems.sort((a, b) => b.publishedAt - a.publishedAt);
  upcomingItems.sort((a, b) => a.publishedAt - b.publishedAt);

  return {
    via: 'animeschedule',
    partial: true,
    totalFetched: airedItems.length + upcomingItems.length,
    updatedAt: cal.updatedAt,
    items: airedItems.slice(0, limit),
    upcomingItems,
  };
}


export async function handleApiRequest(
  request: Request,
  env: ApiEnv = {},
  waitUntil?: WaitUntilFn
): Promise<Response> {
  try {
    const reqUrl = new URL(request.url);
    const cleanPath = reqUrl.pathname.replace(/\/+$/, '') || '/';
    const forceRefresh = reqUrl.searchParams.get('refresh') === '1';
    const isEdgeCacheableGet =
      request.method === 'GET' &&
      !forceRefresh &&
      (cleanPath.startsWith('/api/mal/') ||
        cleanPath === '/api/calendar' ||
        cleanPath === '/api/releases' ||
        cleanPath === '/api/search');

    const edgeCache = isEdgeCacheableGet ? getEdgeCache() : null;
    const edgeKeyReq = edgeCache ? new Request(reqUrl.toString(), { method: 'GET' }) : null;
    if (edgeCache && edgeKeyReq) {
      try {
        const hit = await edgeCache.match(edgeKeyReq);
        if (hit) return hit;
      } catch {
        // Ignore edge cache read failures
      }
    }

    const response = await handleApiRequestInner(request, env, waitUntil);

    if (
      edgeCache &&
      edgeKeyReq &&
      response.status === 200 &&
      !(response.headers.get('Cache-Control') || '').includes('no-store')
    ) {
      const putPromise = edgeCache.put(edgeKeyReq, response.clone()).catch(() => undefined);
      if (waitUntil) {
        waitUntil(putPromise);
      }
    }

    return response;
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : 'Internal API error' },
      502,
      { 'Cache-Control': 'no-store' }
    );
  }
}

async function handleApiRequestInner(
  request: Request,
  env: ApiEnv = {},
  waitUntil?: WaitUntilFn
): Promise<Response> {
  if (request.method === 'OPTIONS') {
    const reqOrigin = request.headers.get('origin');
    const headers: Record<string, string> = {
      'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, Range',
    };
    if (reqOrigin && /^https?:\/\//i.test(reqOrigin)) {
      headers['Access-Control-Allow-Origin'] = reqOrigin;
      headers['Vary'] = 'Origin';
    }
    return new Response(null, { status: 204, headers });
  }

  const url = new URL(request.url);
  const pathname = url.pathname.replace(/\/+$/, '') || '/';
  const params = url.searchParams;

  // GET /api/img?url=... (Edge-cached binary proxy for slow third-party art/thumbnail hosts)
  if (pathname === '/api/img' && request.method === 'GET') {
    const rawTarget = (params.get('url') ?? '').trim();
    let parsedTarget: URL;
    try {
      parsedTarget = new URL(rawTarget);
    } catch {
      return new Response(null, { status: 400 });
    }
    const targetHost = parsedTarget.hostname.toLowerCase();
    if (parsedTarget.protocol !== 'https:' || !ALLOWED_IMAGE_PROXY_HOSTS.has(targetHost)) {
      return new Response(null, { status: 403 });
    }

    const normalizedTarget = parsedTarget.toString();
    const imgCacheKey = `proxy_img_v1:${normalizedTarget}`;

    const memHit = getBinaryCached(imgCacheKey);
    if (memHit) {
      return new Response(memHit.data.slice(0), {
        status: 200,
        headers: {
          'Content-Type': memHit.contentType,
          'Access-Control-Allow-Origin': '*',
          ...edgeCacheHeaders(604800, 2592000, 604800),
        },
      });
    }

    const edgeHit = await getEdgeCachedBinary(imgCacheKey);
    if (edgeHit) {
      setBinaryCached(imgCacheKey, edgeHit, 24 * 60 * 60 * 1000);
      return new Response(edgeHit.data.slice(0), {
        status: 200,
        headers: {
          'Content-Type': edgeHit.contentType,
          'Access-Control-Allow-Origin': '*',
          ...edgeCacheHeaders(604800, 2592000, 604800),
        },
      });
    }

    let pending = inflightBinaryFetches.get(imgCacheKey);
    if (!pending) {
      pending = (async () => {
        try {
          const upstreamRes = await fetch(normalizedTarget, {
            ...cfFetchOptions(604800),
            headers: {
              Accept: 'image/avif,image/webp,image/png,image/jpeg,image/svg+xml,image/*;q=0.8',
              'User-Agent': 'EnterXEra-Edge-Image-Proxy/1.0',
            },
            signal: AbortSignal.timeout(7000),
          });
          if (!upstreamRes.ok) return null;
          const contentType = (
            upstreamRes.headers.get('content-type') || 'image/jpeg'
          ).split(';')[0].trim();
          if (
            !contentType.startsWith('image/') &&
            contentType !== 'application/octet-stream'
          ) {
            return null;
          }
          const resolvedType =
            contentType === 'application/octet-stream' ? 'image/png' : contentType;
          const data = await upstreamRes.arrayBuffer();
          if (data.byteLength === 0) return null;
          const payload = { contentType: resolvedType, data };
          setBinaryCached(imgCacheKey, payload, 24 * 60 * 60 * 1000);
          await setEdgeCachedBinary(imgCacheKey, resolvedType, data, 7 * 24 * 60 * 60, waitUntil);
          return payload;
        } catch {
          return null;
        } finally {
          inflightBinaryFetches.delete(imgCacheKey);
        }
      })();
      inflightBinaryFetches.set(imgCacheKey, pending);
    }

    const fetched = await pending;
    if (!fetched) {
      return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
    }
    return new Response(fetched.data.slice(0), {
      status: 200,
      headers: {
        'Content-Type': fetched.contentType,
        'Access-Control-Allow-Origin': '*',
        ...edgeCacheHeaders(604800, 2592000, 604800),
      },
    });
  }

  if(pathname==='/api/anime-news' && request.method==='GET'){
    const key='news:toei:1';
    type Story={title:string;url:string};
    const cached=getCached<Story[]>(key);
    if(cached)return jsonResponse({articles:cached},200,edgeCacheHeaders(900,1800,3600));
    const articles:Story[]=[];
    try{
      const res=await fetch('https://www.toei-animation.com/feed/',{signal:AbortSignal.timeout(6000)});
      if(res.ok){
        const xml=await res.text();
        for(const match of xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)){
          const title=match[1].match(/<title>([\s\S]*?)<\/title>/i)?.[1]?.replace(/<!\[CDATA\[|\]\]>/g,'').replace(/&amp;/g,'&').trim();
          const url=match[1].match(/<link>\s*(https:\/\/www\.toei-animation\.com\/[^<\s]+)\s*<\/link>/i)?.[1];
          if(title&&url)articles.push({title:title.slice(0,160),url});
          if(articles.length===6)break;
        }
      }
    }catch{/* The news panel keeps official publisher links when offline. */}
    setCached(key,articles,articles.length?1800000:60000);
    return jsonResponse({articles},200);
  }

  if(pathname==='/api/availability' && request.method==='GET'){
    const id=Number(params.get('mal'));
    const country=params.get('country')||'';
    if(!Number.isSafeInteger(id)||id<1||id>10000000||!/^[A-Z]{2}$/.test(country))return jsonResponse({error:'Invalid title or country'},400);
    if(!env.TMDB_API_KEY && !env.TMDB_READ_ACCESS_TOKEN)return jsonResponse({state:'unconfigured'},200);
    const target=await lookupMergedTmdbMapping(id);
    const mapped=resolveMergedTmdbTarget(target,target?.format||'TV');
    if(!mapped)return jsonResponse({state:'unmapped'},200);
    const key='regions:'+mapped.mediaType+':'+mapped.tmdbId;
    type Regions=Record<string,Record<string,unknown>>;
    let regions=getCached<Regions>(key);
    if(!regions){
      const data=await fetchTmdbJson<{results:Regions}>('/'+mapped.mediaType+'/'+mapped.tmdbId+'/watch/providers',env);
      if(!data?.results)return jsonResponse({state:'unavailable'},200);
      regions=data.results;
      setCached(key,regions,3600000);
    }
    const region=regions[country]??{};
    const link=typeof region.link==='string' && region.link.startsWith('https://www.themoviedb.org/')?region.link:null;
    return jsonResponse({state:'ok',country,link,groups:providerGroups(region)},200,edgeCacheHeaders(1800,3600,3600));
  }

  // /api/health
  if (pathname === '/api/health') {
    const hasMalClientId = Boolean(env.MAL_CLIENT_ID?.trim());
    const snapshotStatus = await getSnapshotServerStatus(env);
    return jsonResponse(
      {
        service: 'EnterXEra Anime Metadata & Enrichment API',
        primaryCatalog: hasMalClientId ? 'myanimelist-v2' : 'anilist-idMal-fallback',
        malEndpoint: MAL_API_BASE,
        upstream: ANILIST_ENDPOINT,
        status: 'operational',
        manualCommunityUploads: 'disabled',
        catalogSources: [
          'myanimelist-v2',
          'anilist-graphql',
          'tmdb-v3',
          'animeschedule-v3',
          'anime_merged.json',
        ],
        animeMergedMappings: getAnimeMergedMapStats(),
        animeSnapshots: snapshotStatus,
        envConfigured: {
          malClientId: hasMalClientId,
          animeScheduleToken: Boolean(env.ANIMESCHEDULE_API_TOKEN?.trim()),
          tmdb: Boolean(env.TMDB_READ_ACCESS_TOKEN?.trim() || env.TMDB_API_KEY?.trim()),
          githubSnapshots: snapshotStatus.githubWriteConfigured,
        },
        timestamp: new Date().toISOString(),
      },
      200,
      { 'Cache-Control': 'no-store' }
    );
  }

  // POST /api/legal/dmca (Statutory 17 U.S.C. § 512(c)(3) & § 512(g) Notice Filing & Validation)
  if (pathname === '/api/legal/dmca' && request.method === 'POST') {
    const clientIp = (
      request.headers.get('cf-connecting-ip') ||
      request.headers.get('x-forwarded-for')?.split(',')[0] ||
      request.headers.get('x-real-ip') ||
      'unknown'
    ).trim();
    const rateKey = `legal_rate:dmca:${clientIp}`;
    const recentRate = getCached<{ count: number; resetAt: number }>(rateKey);
    const nowMs = Date.now();
    if (recentRate && recentRate.resetAt > nowMs && recentRate.count >= 6) {
      return jsonResponse(
        {
          error:
            'Too many compliance submissions from this network. Please wait a few minutes or email dmca@enterxera.xyz directly.',
        },
        429,
        { 'Cache-Control': 'no-store' }
      );
    }

    let rawBody: Record<string, unknown>;
    try {
      rawBody = (await request.json()) as Record<string, unknown>;
    } catch {
      return jsonResponse({ error: 'Invalid JSON request payload' }, 400, {
        'Cache-Control': 'no-store',
      });
    }

    const cleanText = (val: unknown, maxLen: number): string =>
      typeof val === 'string'
        ? val.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '').trim().slice(0, maxLen)
        : '';

    const honeypot = cleanText(rawBody.website, 100);
    if (honeypot) {
      return jsonResponse({ error: 'Invalid form submission' }, 400, {
        'Cache-Control': 'no-store',
      });
    }

    const requestType =
      rawBody.requestType === 'counter-notice' ? 'counter-notice' : 'takedown';
    const claimantName = cleanText(rawBody.claimantName, 120);
    const organization = cleanText(rawBody.organization, 120);
    const email = cleanText(rawBody.email, 160);
    const workTitle = cleanText(rawBody.workTitle, 200);
    const workReferenceUrl = cleanText(rawBody.workReferenceUrl, 500);
    const description = cleanText(rawBody.description, 3000);
    const electronicSignature = cleanText(rawBody.electronicSignature, 120);
    const goodFaithConsent = rawBody.goodFaithConsent === true;
    const perjuryConsent = rawBody.perjuryConsent === true;

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
    if (claimantName.length < 2) {
      return jsonResponse(
        { error: 'Full legal name (at least 2 characters) is required.', field: 'claimantName' },
        400,
        { 'Cache-Control': 'no-store' }
      );
    }
    if (!emailRegex.test(email)) {
      return jsonResponse(
        { error: 'Please provide a valid contact email address.', field: 'email' },
        400,
        { 'Cache-Control': 'no-store' }
      );
    }
    if (workTitle.length < 2) {
      return jsonResponse(
        {
          error: 'Please identify the copyrighted work or title involved.',
          field: 'workTitle',
        },
        400,
        { 'Cache-Control': 'no-store' }
      );
    }

    const isSafeHttpUrl = (candidate: string): boolean => {
      if (/^\/anime\/\d+(?:[/?#].*)?$/i.test(candidate)) return true;
      try {
        const parsed = new URL(candidate);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
      } catch {
        return false;
      }
    };

    if (workReferenceUrl && !isSafeHttpUrl(workReferenceUrl)) {
      return jsonResponse(
        {
          error: 'Authorized original reference URL must start with http:// or https://.',
          field: 'workReferenceUrl',
        },
        400,
        { 'Cache-Control': 'no-store' }
      );
    }

    const rawUrls = Array.isArray(rawBody.infringingUrls) ? rawBody.infringingUrls : [];
    const infringingUrls = rawUrls
      .map((u) => cleanText(u, 500))
      .filter(Boolean)
      .slice(0, 15);

    if (infringingUrls.length === 0 || infringingUrls.some((u) => !isSafeHttpUrl(u))) {
      return jsonResponse(
        {
          error:
            'Provide at least one valid EnterXEra URL (http(s)://... or /anime/<id>) to locate the material.',
          field: 'infringingUrls',
        },
        400,
        { 'Cache-Control': 'no-store' }
      );
    }

    if (description.length < 15) {
      return jsonResponse(
        {
          error: 'Please describe the specific metadata, thumbnail, or link at issue (min 15 characters).',
          field: 'description',
        },
        400,
        { 'Cache-Control': 'no-store' }
      );
    }

    if (!goodFaithConsent || !perjuryConsent) {
      return jsonResponse(
        {
          error:
            'Both statutory good-faith and accuracy under penalty of perjury declarations are required under 17 U.S.C. § 512.',
          field: 'consents',
        },
        400,
        { 'Cache-Control': 'no-store' }
      );
    }

    if (electronicSignature.length < 2) {
      return jsonResponse(
        {
          error: 'Please type your full legal name as your electronic signature.',
          field: 'electronicSignature',
        },
        400,
        { 'Cache-Control': 'no-store' }
      );
    }

    setCached(
      rateKey,
      {
        count: (recentRate && recentRate.resetAt > nowMs ? recentRate.count : 0) + 1,
        resetAt:
          recentRate && recentRate.resetAt > nowMs
            ? recentRate.resetAt
            : nowMs + 10 * 60 * 1000,
      },
      10 * 60 * 1000
    );

    const submittedAt = new Date().toISOString();
    const dateStamp = submittedAt.slice(0, 10).replace(/-/g, '');
    const uniqueSuffix = crypto.randomUUID().slice(0, 6).toUpperCase();
    const referenceId = `${requestType === 'counter-notice' ? 'DMCA-CN' : 'DMCA'}-${dateStamp}-${uniqueSuffix}`;

    const formattedNotice = [
      `ENTERXERA ANIME — ${requestType === 'counter-notice' ? 'DMCA COUNTER-NOTIFICATION (17 U.S.C. § 512(g))' : 'DMCA TAKEDOWN NOTICE (17 U.S.C. § 512(c)(3))'}`,
      `Reference ID: ${referenceId}`,
      `Submitted (UTC): ${submittedAt}`,
      `Designated Agent: EnterXEra Compliance Desk <dmca@enterxera.xyz>`,
      ``,
      `1. CLAIMANT / SUBMITTER DETAILS`,
      `Legal Name: ${claimantName}`,
      `Organization / Rights Holder: ${organization || 'Individual Rights Holder'}`,
      `Contact Email: ${email}`,
      ``,
      `2. COPYRIGHTED WORK IDENTIFICATION`,
      `Work Title: ${workTitle}`,
      `Authorized Reference URL: ${workReferenceUrl || 'Not specified'}`,
      ``,
      `3. MATERIAL REQUESTED FOR ${requestType === 'counter-notice' ? 'RESTORATION' : 'REMOVAL'}`,
      ...infringingUrls.map((u, idx) => `   ${idx + 1}. ${u}`),
      ``,
      `4. BASIS OF CLAIM / STATEMENT`,
      description,
      ``,
      `5. STATUTORY DECLARATIONS & ELECTRONIC SIGNATURE`,
      requestType === 'counter-notice'
        ? `[CONFIRMED] I swear, under penalty of perjury, that I have a good faith belief the material was removed or disabled as a result of mistake or misidentification, and I consent to the jurisdiction of the applicable federal court.`
        : `[CONFIRMED] I have a good faith belief that use of the material in the manner complained of is not authorized by the copyright owner, its agent, or the law.`,
      `[CONFIRMED] The information in this notification is accurate, and under penalty of perjury, I am the owner or authorized to act on behalf of the owner of an exclusive right that is allegedly infringed.`,
      `Electronic Signature: /s/ ${electronicSignature}`,
    ].join('\n');

    const [emailDispatched] = await Promise.all([
      sendLegalNotificationEmail(env, {
        to: 'dmca@enterxera.xyz',
        replyTo: email,
        subject: `[${referenceId}] ${requestType === 'counter-notice' ? 'DMCA Counter-Notice' : 'DMCA Takedown Notice'} — ${workTitle}`,
        badge: requestType === 'counter-notice' ? 'DMCA Counter-Notice' : 'DMCA Takedown Notice',
        title: workTitle,
        referenceId,
        submittedAt,
        fields: [
          { label: 'Claimant Name', value: claimantName },
          { label: 'Organization', value: organization || 'Individual Rights Holder' },
          { label: 'Contact Email', value: email },
          { label: 'Work Title', value: workTitle },
          { label: 'Reference URL', value: workReferenceUrl || 'Not specified' },
          { label: 'Infringing URL(s)', value: infringingUrls.join('\n') },
          { label: 'Electronic Signature', value: `/s/ ${electronicSignature}` },
        ],
        bodyTitle: 'Basis of Claim / Statement',
        bodyText: description,
        plainText: formattedNotice,
      }),
      sendLegalNotificationEmail(env, {
        to: email,
        replyTo: 'dmca@enterxera.xyz',
        subject: `[${referenceId}] We received your DMCA Notice — EnterXEra Anime`,
        badge: 'Confirmation Receipt',
        title: `DMCA Notice Received: ${workTitle}`,
        referenceId,
        submittedAt,
        fields: [
          { label: 'Claimant Name', value: claimantName },
          { label: 'Request Type', value: requestType === 'counter-notice' ? 'DMCA Counter-Notice' : 'DMCA Takedown Notice' },
          { label: 'Work Title', value: workTitle },
          { label: 'Submitted URL(s)', value: infringingUrls.join('\n') },
          { label: 'Estimated Review', value: 'Within 24–48 hours by EnterXEra Compliance Desk' },
        ],
        bodyTitle: 'Copy of Your Submitted Notice',
        bodyText: `Hello ${claimantName},\n\nThank you for contacting EnterXEra Anime. This is an automated confirmation that we have received your DMCA submission under reference ${referenceId}. Our Compliance Desk will review your notice and respond promptly.\n\nIf you need to add further details, simply reply to this email (dmca@enterxera.xyz).\n\n---\n${description}`,
        plainText: `Hello ${claimantName},\n\nWe have received your DMCA submission (${referenceId}). Our Compliance Desk will review it within 24-48 hours.\n\n${formattedNotice}`,
      }),
    ]);

    return jsonResponse(
      {
        ok: true,
        referenceId,
        requestType,
        submittedAt,
        claimantName,
        workTitle,
        infringingUrls,
        formattedNotice,
        emailDispatched,
      },
      201,
      { 'Cache-Control': 'no-store' }
    );
  }

  // POST /api/legal/contact (Validated Support, Metadata Correction & Privacy Request Endpoint)
  if (pathname === '/api/legal/contact' && request.method === 'POST') {
    const clientIp = (
      request.headers.get('cf-connecting-ip') ||
      request.headers.get('x-forwarded-for')?.split(',')[0] ||
      request.headers.get('x-real-ip') ||
      'unknown'
    ).trim();
    const rateKey = `legal_rate:contact:${clientIp}`;
    const recentRate = getCached<{ count: number; resetAt: number }>(rateKey);
    const nowMs = Date.now();
    if (recentRate && recentRate.resetAt > nowMs && recentRate.count >= 8) {
      return jsonResponse(
        {
          error:
            'Rate limit reached for support submissions. Please wait a few minutes or email contact@enterxera.xyz.',
        },
        429,
        { 'Cache-Control': 'no-store' }
      );
    }

    let rawBody: Record<string, unknown>;
    try {
      rawBody = (await request.json()) as Record<string, unknown>;
    } catch {
      return jsonResponse({ error: 'Invalid JSON request payload' }, 400, {
        'Cache-Control': 'no-store',
      });
    }

    const cleanText = (val: unknown, maxLen: number): string =>
      typeof val === 'string'
        ? val.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '').trim().slice(0, maxLen)
        : '';

    if (cleanText(rawBody.website, 100)) {
      return jsonResponse({ error: 'Invalid form submission' }, 400, {
        'Cache-Control': 'no-store',
      });
    }

    const ALLOWED_TOPICS = new Set([
      'General Feedback',
      'Metadata Correction',
      'Awards / Watch Order Correction',
      'Copyright / DMCA',
      'Privacy / Data Request',
      'Advertising / Partnership',
    ]);

    const name = cleanText(rawBody.name, 100);
    const email = cleanText(rawBody.email, 160);
    const rawTopic = cleanText(rawBody.topic, 80);
    const topic = ALLOWED_TOPICS.has(rawTopic) ? rawTopic : 'General Feedback';
    const seriesRef = cleanText(rawBody.seriesRef, 200);
    const message = cleanText(rawBody.message, 3000);
    const privacyAck = rawBody.privacyAck === true;

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
    if (name.length < 2) {
      return jsonResponse(
        { error: 'Please enter your name (at least 2 characters).', field: 'name' },
        400,
        { 'Cache-Control': 'no-store' }
      );
    }
    if (!emailRegex.test(email)) {
      return jsonResponse(
        { error: 'Please provide a valid reply email address.', field: 'email' },
        400,
        { 'Cache-Control': 'no-store' }
      );
    }
    if (message.length < 10) {
      return jsonResponse(
        { error: 'Message must be at least 10 characters long.', field: 'message' },
        400,
        { 'Cache-Control': 'no-store' }
      );
    }
    if (!privacyAck) {
      return jsonResponse(
        { error: 'Please acknowledge the Privacy Policy before submitting.', field: 'privacyAck' },
        400,
        { 'Cache-Control': 'no-store' }
      );
    }

    setCached(
      rateKey,
      {
        count: (recentRate && recentRate.resetAt > nowMs ? recentRate.count : 0) + 1,
        resetAt:
          recentRate && recentRate.resetAt > nowMs
            ? recentRate.resetAt
            : nowMs + 10 * 60 * 1000,
      },
      10 * 60 * 1000
    );

    const submittedAt = new Date().toISOString();
    const dateStamp = submittedAt.slice(0, 10).replace(/-/g, '');
    const uniqueSuffix = crypto.randomUUID().slice(0, 6).toUpperCase();
    const referenceId = `SUP-${dateStamp}-${uniqueSuffix}`;

    const formattedReceipt = [
      `ENTERXERA ANIME — SUPPORT & COMPLIANCE TICKET`,
      `Ticket Reference: ${referenceId}`,
      `Submitted (UTC): ${submittedAt}`,
      `Topic: ${topic}`,
      `Sender: ${name} <${email}>`,
      seriesRef ? `Series / MAL Reference: ${seriesRef}` : '',
      ``,
      `Message:`,
      message,
    ]
      .filter(Boolean)
      .join('\n');

    const [emailDispatched] = await Promise.all([
      sendLegalNotificationEmail(env, {
        to: 'contact@enterxera.xyz',
        replyTo: email,
        subject: `[${referenceId}] ${topic} — ${name}`,
        badge: 'Support & Contact',
        title: topic,
        referenceId,
        submittedAt,
        fields: [
          { label: 'Sender Name', value: name },
          { label: 'Sender Email', value: email },
          { label: 'Topic', value: topic },
          ...(seriesRef ? [{ label: 'Series / MAL Ref', value: seriesRef }] : []),
        ],
        bodyTitle: 'Message',
        bodyText: message,
        plainText: formattedReceipt,
      }),
      sendLegalNotificationEmail(env, {
        to: email,
        replyTo: 'contact@enterxera.xyz',
        subject: `[${referenceId}] We received your message — EnterXEra Anime`,
        badge: 'Support Receipt',
        title: `Ticket Received: ${topic}`,
        referenceId,
        submittedAt,
        fields: [
          { label: 'Name', value: name },
          { label: 'Topic', value: topic },
          ...(seriesRef ? [{ label: 'Series / MAL Ref', value: seriesRef }] : []),
          { label: 'Estimated Reply', value: 'Within 24–48 hours by EnterXEra Support' },
        ],
        bodyTitle: 'Copy of Your Message',
        bodyText: `Hi ${name},\n\nThank you for reaching out to EnterXEra Anime! We have received your message under ticket ${referenceId} and will get back to you shortly.\n\nIf you have anything else to add, just reply directly to this email.\n\n---\n${message}`,
        plainText: `Hi ${name},\n\nWe have received your support message (${referenceId}) and will reply within 24-48 hours.\n\n${formattedReceipt}`,
      }),
    ]);

    return jsonResponse(
      {
        ok: true,
        referenceId,
        topic,
        submittedAt,
        formattedReceipt,
        emailDispatched,
      },
      201,
      { 'Cache-Control': 'no-store' }
    );
  }

  // GET /api/mal/anime/:id (Official MyAnimeList API v2 dossier endpoint + public MAL stats fallback)
  const malAnimeMatch = pathname.match(/^\/api\/mal\/anime\/(\d+)$/);
  if (malAnimeMatch && request.method === 'GET') {
    const malId = Number(malAnimeMatch[1]);
    if (!Number.isInteger(malId) || malId <= 0) {
      return jsonResponse({ error: 'Invalid MAL ID' }, 400);
    }
    if (!env.MAL_CLIENT_ID?.trim()) {
      const malStats = await fetchPublicMalStats(malId, waitUntil);
      return jsonResponse(
        { configured: false, node: null, malStats },
        200,
        malStats ? edgeCacheHeaders(600, 1800, 600) : undefined
      );
    }
    const raw = await fetchMalJson<RawMalAnimeNode>(
      `/anime/${malId}?fields=${encodeURIComponent(MAL_ANIME_FIELDS)}`,
      env,
      15 * 60 * 1000,
      waitUntil
    );
    if (!raw) {
      const malStats = await fetchPublicMalStats(malId, waitUntil);
      return jsonResponse({ configured: true, node: null, malStats }, malStats ? 200 : 404);
    }
    const summary = normalizeMalSummary(raw);
    return jsonResponse({
      configured: true,
      summary,
      malStats: {
        malScore: summary.malScore ?? null,
        malRank: summary.malRank ?? null,
        malPopularityRank: summary.malPopularityRank ?? null,
        malMembers: summary.malMembers ?? null,
        malScoringUsers: summary.malScoringUsers ?? null,
      },
      node: raw,
    });
  }

  // GET /api/mal/home (Official MyAnimeList API v2 seasonal trending & rankings feed)
  if (pathname === '/api/mal/home' && request.method === 'GET') {
    if (!env.MAL_CLIENT_ID?.trim()) {
      return jsonResponse({ configured: false });
    }

    const { year, season } = getCurrentMalSeasonInfo();
    const homeCacheKey = `mal_home_feed_v3:${year}_${season}`;
    const cachedHome = getCached<Record<string, unknown>>(homeCacheKey);
    if (cachedHome) {
      return jsonResponse(cachedHome);
    }
    const edgeHome = await getEdgeCachedJson<Record<string, unknown>>(homeCacheKey);
    if (edgeHome) {
      setCached(homeCacheKey, edgeHome, 5 * 60 * 1000);
      return jsonResponse(edgeHome);
    }

    type MalRankRes = { data?: Array<{ node: RawMalAnimeNode }> };
    const [seasonNow, airing, popular, topRated, upcoming] = await Promise.all([
      fetchMalJson<MalRankRes>(
        `/anime/season/${year}/${season}?sort=anime_num_list_users&limit=30&fields=${encodeURIComponent(MAL_LIST_FIELDS)}`,
        env,
        5 * 60 * 1000,
        waitUntil
      ),
      fetchMalJson<MalRankRes>(
        `/anime/ranking?ranking_type=airing&limit=25&fields=${encodeURIComponent(MAL_LIST_FIELDS)}`,
        env,
        5 * 60 * 1000,
        waitUntil
      ),
      fetchMalJson<MalRankRes>(
        `/anime/ranking?ranking_type=bypopularity&limit=18&fields=${encodeURIComponent(MAL_LIST_FIELDS)}`,
        env,
        10 * 60 * 1000,
        waitUntil
      ),
      fetchMalJson<MalRankRes>(
        `/anime/ranking?ranking_type=all&limit=18&fields=${encodeURIComponent(MAL_LIST_FIELDS)}`,
        env,
        10 * 60 * 1000,
        waitUntil
      ),
      fetchMalJson<MalRankRes>(
        `/anime/ranking?ranking_type=upcoming&limit=14&fields=${encodeURIComponent(MAL_LIST_FIELDS)}`,
        env,
        10 * 60 * 1000,
        waitUntil
      ),
    ]);

    const filterSafeNodes = (r: MalRankRes | null): RawMalAnimeNode[] =>
      (r?.data ?? [])
        .map((entry) => entry.node)
        .filter((node) => Boolean(node?.id) && node.nsfw !== 'black');

    const mapNodes = (nodes: RawMalAnimeNode[]): AnimeSummary[] =>
      nodes.map((node) => normalizeMalSummary(node));

    const seasonNodes = filterSafeNodes(seasonNow);
    const airingNodes = filterSafeNodes(airing);

    // Currently Trending on MAL = active current season titles sorted by MAL member count,
    // supplemented by high-popularity currently airing series if fewer than 12.
    const activeSeasonNodes = seasonNodes
      .filter((n) => n.status === 'currently_airing' || n.status === 'finished_airing')
      .sort((a, b) => {
        const aAiring = a.status === 'currently_airing' ? 1 : 0;
        const bAiring = b.status === 'currently_airing' ? 1 : 0;
        if (aAiring !== bAiring) return bAiring - aAiring;
        return (b.num_list_users ?? 0) - (a.num_list_users ?? 0);
      });

    const trendingNodes: RawMalAnimeNode[] = [];
    const seenTrending = new Set<number>();
    for (const node of activeSeasonNodes) {
      if (seenTrending.has(node.id)) continue;
      seenTrending.add(node.id);
      trendingNodes.push(node);
      if (trendingNodes.length >= 12) break;
    }

    if (trendingNodes.length < 12) {
      const popularAiring = [...airingNodes].sort(
        (a, b) => (b.num_list_users ?? 0) - (a.num_list_users ?? 0)
      );
      for (const node of popularAiring) {
        if (seenTrending.has(node.id)) continue;
        seenTrending.add(node.id);
        trendingNodes.push(node);
        if (trendingNodes.length >= 12) break;
      }
    }

    const popularList = mapNodes(filterSafeNodes(popular)).slice(0, 16);
    const topRatedList = mapNodes(filterSafeNodes(topRated)).slice(0, 16);
    const simulcastsList = mapNodes(airingNodes).slice(0, 16);
    const trendingList =
      trendingNodes.length > 0
        ? mapNodes(trendingNodes).slice(0, 10)
        : simulcastsList.length > 0
          ? simulcastsList.slice(0, 10)
          : popularList.slice(0, 10);

    const payload = {
      configured: true,
      trending: trendingList,
      simulcasts: simulcastsList,
      popular: popularList,
      topRated: topRatedList,
      upcoming: mapNodes(filterSafeNodes(upcoming)).slice(0, 12),
    };

    if (trendingList.length > 0 || simulcastsList.length > 0 || popularList.length > 0) {
      setCached(homeCacheKey, payload, 5 * 60 * 1000);
      await setEdgeCachedJson(homeCacheKey, payload, 5 * 60, waitUntil);
    }

    return jsonResponse(payload);
  }

  // GET /api/mal/catalog (Official MyAnimeList API v2 search & ranking catalog)
  if (pathname === '/api/mal/catalog' && request.method === 'GET') {
    if (!env.MAL_CLIENT_ID?.trim()) {
      return jsonResponse({ configured: false });
    }

    const q = (params.get('q') ?? '').trim();
    const sort = (params.get('sort') ?? 'POPULARITY_DESC').trim();
    const format = (params.get('format') ?? '').trim().toUpperCase();
    const page = Math.max(1, Math.min(50, Number(params.get('page')) || 1));
    const perPage = Math.max(1, Math.min(30, Number(params.get('perPage')) || 20));
    const offset = (page - 1) * perPage;

    type MalListRes = {
      data?: Array<{ node: RawMalAnimeNode }>;
      paging?: { next?: string };
    };

    let malRes: MalListRes | null = null;
    if (q.length >= 2) {
      malRes = await fetchMalJson<MalListRes>(
        `/anime?q=${encodeURIComponent(q)}&limit=${perPage}&offset=${offset}&nsfw=false&fields=${encodeURIComponent(MAL_LIST_FIELDS)}`,
        env,
        5 * 60 * 1000,
        waitUntil
      );
    } else if (sort === 'TRENDING_DESC' || sort === 'START_DATE_DESC') {
      const { year, season } = getCurrentMalSeasonInfo();
      malRes = await fetchMalJson<MalListRes>(
        `/anime/season/${year}/${season}?sort=anime_num_list_users&limit=${perPage}&offset=${offset}&fields=${encodeURIComponent(MAL_LIST_FIELDS)}`,
        env,
        5 * 60 * 1000,
        waitUntil
      );
      if (sort === 'TRENDING_DESC' && (!malRes?.data || malRes.data.length === 0)) {
        malRes = await fetchMalJson<MalListRes>(
          `/anime/ranking?ranking_type=airing&limit=${perPage}&offset=${offset}&fields=${encodeURIComponent(MAL_LIST_FIELDS)}`,
          env,
          5 * 60 * 1000,
          waitUntil
        );
      }
    } else {
      const rankingType = sort === 'SCORE_DESC' ? 'all' : 'bypopularity';
      malRes = await fetchMalJson<MalListRes>(
        `/anime/ranking?ranking_type=${rankingType}&limit=${perPage}&offset=${offset}&fields=${encodeURIComponent(MAL_LIST_FIELDS)}`,
        env,
        5 * 60 * 1000,
        waitUntil
      );
    }

    let rawNodes = (malRes?.data ?? [])
      .map((d) => d.node)
      .filter((n) => Boolean(n?.id) && n.nsfw !== 'black');

    if (sort === 'START_DATE_DESC' && q.length < 2) {
      rawNodes = [...rawNodes].sort((a, b) =>
        (b.start_date || '').localeCompare(a.start_date || '')
      );
    } else if (sort === 'TRENDING_DESC' && q.length < 2) {
      rawNodes = [...rawNodes].sort((a, b) => {
        const aActive = a.status === 'currently_airing' ? 1 : 0;
        const bActive = b.status === 'currently_airing' ? 1 : 0;
        if (aActive !== bActive) return bActive - aActive;
        return (b.num_list_users ?? 0) - (a.num_list_users ?? 0);
      });
    }

    let items = rawNodes.map((n) => normalizeMalSummary(n));
    if (format) {
      items = items.filter((item) => item.format === format);
    }

    const hasNextPage = Boolean(malRes?.paging?.next);
    return jsonResponse({
      configured: true,
      pageInfo: {
        total: hasNextPage ? page * perPage + perPage : offset + items.length,
        currentPage: page,
        lastPage: hasNextPage ? page + 1 : page,
        hasNextPage,
      },
      items,
    });
  }

  // POST /api/enrich/artwork (TMDB / AniZip clearlogo & backdrop enrichment keyed by MAL ID)
  if (pathname === '/api/enrich/artwork' && request.method === 'POST') {
    try {
      const body = (await request.json()) as {
        items?: Array<{ id: number; title?: string; format?: string; romajiTitle?: string | null }>;
      };
      const items = Array.isArray(body.items) ? body.items.slice(0, 12) : [];
      const hasTmdbCreds = Boolean(
        env.TMDB_READ_ACCESS_TOKEN?.trim() || env.TMDB_API_KEY?.trim()
      );
      const batchKey = `enrich_artwork_batch_v2:${hasTmdbCreds ? 'tmdb' : 'std'}:${items
        .map((i) => `${Number(i.id)}:${i.format ?? 'TV'}`)
        .sort()
        .join(',')}`;

      const cachedBatch = getCached<{ artwork: Record<string, unknown> }>(batchKey);
      if (cachedBatch) {
        return jsonResponse(cachedBatch, 200, edgeCacheHeaders(1800, 21600, 3600));
      }
      const edgeBatch = await getEdgeCachedJson<{ artwork: Record<string, unknown> }>(batchKey);
      if (edgeBatch) {
        setCached(batchKey, edgeBatch, 6 * 60 * 60 * 1000);
        return jsonResponse(edgeBatch, 200, edgeCacheHeaders(1800, 21600, 3600));
      }

      const results = await Promise.allSettled(
        items.map((item) =>
          fetchAniZipEnrichment(
            env,
            Number(item.id),
            false,
            item.title,
            item.format ?? 'TV',
            item.romajiTitle ?? null,
            true,
            null,
            null,
            null,
            null,
            null,
            waitUntil
          )
        )
      );

      const artwork: Record<
        string,
        {
          titleLogo: string | null;
          heroBackdrop: string | null;
          bannerSrcSet: string | null;
          heroPoster: string | null;
        }
      > = {};

      items.forEach((item, idx) => {
        const res = results[idx];
        if (res.status === 'fulfilled') {
          artwork[String(item.id)] = {
            titleLogo: res.value.titleLogo,
            heroBackdrop: res.value.heroBackdrop,
            bannerSrcSet: res.value.bannerSrcSet,
            heroPoster: res.value.heroPoster,
          };
        }
      });

      const payload = { artwork };
      if (Object.keys(artwork).length > 0) {
        setCached(batchKey, payload, 6 * 60 * 60 * 1000);
        await setEdgeCachedJson(batchKey, payload, 6 * 60 * 60, waitUntil);
      }

      return jsonResponse(payload, 200, edgeCacheHeaders(1800, 21600, 3600));
    } catch {
      return jsonResponse({ error: 'Invalid artwork enrichment request' }, 400);
    }
  }

  // POST /api/enrich/detail (TMDB 100% episode stills + artwork + free/licensed streaming providers keyed by MAL ID)
  if (pathname === '/api/enrich/detail' && request.method === 'POST') {
    try {
      const body = (await request.json()) as {
        id: number;
        anilistId?: number | null;
        title: string;
        romajiTitle?: string | null;
        synonyms?: string[] | null;
        format?: string;
        status?: string;
        duration?: number | null;
        episodes?: number | null;
        seasonYear?: number | null;
        startMonth?: number | null;
        startDate?: string | null;
        airedEpisodes?: number | null;
        nextAiringEpisode?: { airingAt: number; episode: number; timeUntilAiring?: number } | null;
        streamingEpisodes?: Array<{
          title: string;
          thumbnail: string | null;
          url: string;
          site: string;
        }>;
        externalLinks?: RawExternalLink[];
        hasSourceCounts?: boolean;
      };

      const malId = Number(body.id);
      if (!Number.isInteger(malId) || malId <= 0) {
        return jsonResponse({ error: 'Invalid MAL ID' }, 400);
      }

      const hasTmdbCreds = Boolean(
        env.TMDB_READ_ACCESS_TOKEN?.trim() || env.TMDB_API_KEY?.trim()
      );
      const detailCacheKey = `enrich_detail_v7:${malId}:${hasTmdbCreds ? 'tmdb' : 'std'}:${body.status ?? ''}:${body.episodes ?? 0}:${body.airedEpisodes ?? 0}:${body.nextAiringEpisode?.episode ?? 0}:${body.streamingEpisodes?.length ?? 0}:${body.externalLinks?.length ?? 0}`;
      const memDetail = getCached<Record<string, unknown>>(detailCacheKey);
      if (memDetail) {
        return jsonResponse(memDetail, 200, edgeCacheHeaders(600, 7200, 1800));
      }
      const edgeDetail = await getEdgeCachedJson<Record<string, unknown>>(detailCacheKey);
      if (edgeDetail) {
        setCached(detailCacheKey, edgeDetail, 2 * 60 * 60 * 1000);
        return jsonResponse(edgeDetail, 200, edgeCacheHeaders(600, 7200, 1800));
      }

      const [enrichment, streamingProviders, awards, jikanExtra, episodeFlags] = await Promise.all([
        fetchAniZipEnrichment(
          env,
          malId,
          true,
          body.title,
          body.format ?? 'TV',
          body.romajiTitle ?? null,
          false,
          body.episodes ?? null,
          body.seasonYear ?? null,
          body.startMonth ?? null,
          body.anilistId ?? null,
          body.startDate ?? null,
          waitUntil
        ),
        resolveStreamingProviders(body.externalLinks ?? []),
        lookupAnimeAwards(
          {
            title: body.title,
            romajiTitle: body.romajiTitle ?? null,
            synonyms: body.synonyms ?? null,
            seasonYear: body.seasonYear ?? null,
            format: body.format ?? 'TV',
            status: body.status ?? null,
          },
          waitUntil
        ),
        fetchJikanThemesAndSource(malId, Boolean(body.hasSourceCounts), waitUntil),
        fetchJikanEpisodeFlags(malId, body.episodes ?? null, waitUntil),
      ]);

      const resolvedEpisodes = resolveAccurateEpisodes(
        body.streamingEpisodes ?? [],
        enrichment.episodes,
        body.duration ?? null,
        body.episodes ?? null,
        malId,
        body.status ?? null,
        body.airedEpisodes ?? null,
        body.nextAiringEpisode ?? null
      );

      const tmdbByNum = new Map<
        number,
        { title?: string | null; thumbnail: string | null; overview?: string | null; runtime?: number | null }
      >();
      enrichment.episodes.forEach((ep, idx) => {
        const parsedNum = parseEpisodeNumberFromTitle(ep.title);
        const epNum = parsedNum !== Number.MAX_SAFE_INTEGER ? parsedNum : idx + 1;
        tmdbByNum.set(epNum, {
          title: ep.title.replace(/^Episode\s+\d+(?:\.\d+)?\s*[-–:]\s*/i, '').trim() || null,
          thumbnail: ep.thumbnail,
          overview: ep.overview,
          runtime: ep.runtime,
        });
      });

      const streamingEpisodes: StreamingEpisodeItem[] = attachEpisodeFillerFlags(
        attachInSiteEpisodeStreams(
          resolvedEpisodes.episodes,
          streamingProviders,
          body.duration ?? null,
          body.title,
          tmdbByNum
        ),
        episodeFlags
      );

      const externalLinks = mergeAnimeExternalLinks(
        malId,
        body.externalLinks ?? [],
        jikanExtra.jikanExternalLinks
      );

      const payload = {
        titleLogo: enrichment.titleLogo,
        heroBackdrop: enrichment.heroBackdrop,
        bannerSrcSet: enrichment.bannerSrcSet,
        heroPoster: enrichment.heroPoster,
        streamingProviders,
        streamingEpisodes,
        awards,
        ageRating: jikanExtra.ageRating,
        externalLinks,
        themeSongs: jikanExtra.themeSongs,
        sourceMaterial: jikanExtra.sourceMaterial,
      };
      const airedMissingCount = streamingEpisodes.filter(
        (ep) => !ep.isUpcoming && !ep.thumbnail
      ).length;
      const isPartialTmdb =
        hasTmdbCreds &&
        streamingEpisodes.length > 0 &&
        airedMissingCount > Math.max(8, Math.floor(streamingEpisodes.length * 0.2));
      setCached(detailCacheKey, payload, isPartialTmdb ? 3 * 60 * 1000 : 2 * 60 * 60 * 1000);
      if (!isPartialTmdb) {
        await setEdgeCachedJson(detailCacheKey, payload, 2 * 60 * 60, waitUntil);
      }

      return jsonResponse(
        payload,
        200,
        isPartialTmdb ? edgeCacheHeaders(60, 180, 120) : edgeCacheHeaders(600, 7200, 1800)
      );
    } catch (err) {
      return jsonResponse(
        { error: err instanceof Error ? err.message : 'Failed to enrich series detail' },
        502,
        { 'Cache-Control': 'no-store' }
      );
    }
  }

  // POST /api/enrich/episodes (Season switcher 100% TMDB episode stills + in-site streams keyed by MAL ID)
  if (pathname === '/api/enrich/episodes' && request.method === 'POST') {
    try {
      const body = (await request.json()) as {
        id: number;
        anilistId?: number | null;
        title: string;
        romajiTitle?: string | null;
        format?: string;
        status?: string;
        episodes?: number | null;
        duration?: number | null;
        seasonYear?: number | null;
        startMonth?: number | null;
        startDate?: string | null;
        airedEpisodes?: number | null;
        nextAiringEpisode?: { airingAt: number; episode: number; timeUntilAiring?: number } | null;
        siteUrl?: string;
        streamingEpisodes?: Array<{
          title: string;
          thumbnail: string | null;
          url: string;
          site: string;
        }>;
        externalLinks?: RawExternalLink[];
      };

      const malId = Number(body.id);
      if (!Number.isInteger(malId) || malId <= 0) {
        return jsonResponse({ error: 'Invalid MAL ID' }, 400);
      }

      const hasTmdbCreds = Boolean(
        env.TMDB_READ_ACCESS_TOKEN?.trim() || env.TMDB_API_KEY?.trim()
      );
      const epsCacheKey = `enrich_episodes_v6:${malId}:${hasTmdbCreds ? 'tmdb' : 'std'}:${body.status ?? ''}:${body.episodes ?? 0}:${body.airedEpisodes ?? 0}:${body.nextAiringEpisode?.episode ?? 0}:${body.streamingEpisodes?.length ?? 0}`;
      const memEps = getCached<SeasonEpisodesResponse>(epsCacheKey);
      if (memEps) {
        return jsonResponse(memEps, 200, edgeCacheHeaders(600, 7200, 1800));
      }
      const edgeEps = await getEdgeCachedJson<SeasonEpisodesResponse>(epsCacheKey);
      if (edgeEps) {
        setCached(epsCacheKey, edgeEps, 2 * 60 * 60 * 1000);
        return jsonResponse(edgeEps, 200, edgeCacheHeaders(600, 7200, 1800));
      }

      const [enrichment, seasonProviders, episodeFlags] = await Promise.all([
        fetchAniZipEnrichment(
          env,
          malId,
          true,
          body.title,
          body.format ?? 'TV',
          body.romajiTitle ?? null,
          false,
          body.episodes ?? null,
          body.seasonYear ?? null,
          body.startMonth ?? null,
          body.anilistId ?? null,
          body.startDate ?? null,
          waitUntil
        ),
        resolveStreamingProviders(body.externalLinks ?? []),
        fetchJikanEpisodeFlags(malId, body.episodes ?? null, waitUntil),
      ]);

      const resolved = resolveAccurateEpisodes(
        body.streamingEpisodes ?? [],
        enrichment.episodes,
        body.duration ?? null,
        body.episodes ?? null,
        malId,
        body.status ?? null,
        body.airedEpisodes ?? null,
        body.nextAiringEpisode ?? null
      );

      const tmdbByNum = new Map<
        number,
        { title?: string | null; thumbnail: string | null; overview?: string | null; runtime?: number | null }
      >();
      enrichment.episodes.forEach((ep, idx) => {
        const parsedNum = parseEpisodeNumberFromTitle(ep.title);
        const epNum = parsedNum !== Number.MAX_SAFE_INTEGER ? parsedNum : idx + 1;
        tmdbByNum.set(epNum, {
          title: ep.title.replace(/^Episode\s+\d+(?:\.\d+)?\s*[-–:]\s*/i, '').trim() || null,
          thumbnail: ep.thumbnail,
          overview: ep.overview,
          runtime: ep.runtime,
        });
      });

      const episodesWithInSite = attachEpisodeFillerFlags(
        attachInSiteEpisodeStreams(
          resolved.episodes,
          seasonProviders,
          body.duration ?? null,
          body.title,
          tmdbByNum
        ),
        episodeFlags
      );

      const payload: SeasonEpisodesResponse = {
        id: malId,
        title: body.title,
        titleLogo: enrichment.titleLogo,
        format: body.format ?? 'TV',
        status: body.status ?? 'UNKNOWN',
        episodesCount: body.episodes ?? null,
        duration: body.duration ?? null,
        sourceLabel: resolved.sourceLabel,
        siteUrl: body.siteUrl ?? `https://myanimelist.net/anime/${malId}`,
        streamingProviders: seasonProviders,
        episodes: episodesWithInSite,
      };

      setCached(epsCacheKey, payload, 2 * 60 * 60 * 1000);
      await setEdgeCachedJson(epsCacheKey, payload, 2 * 60 * 60, waitUntil);

      return jsonResponse(payload, 200, edgeCacheHeaders(600, 7200, 1800));
    } catch (err) {
      return jsonResponse(
        { error: err instanceof Error ? err.message : 'Failed to enrich season episodes' },
        502,
        { 'Cache-Control': 'no-store' }
      );
    }
  }

  // POST /api/enrich/release-episodes (TMDB episode stills + AniZip/AniList/series-art fallbacks keyed by MAL ID)
  if (pathname === '/api/enrich/release-episodes' && request.method === 'POST') {
    try {
      const body = (await request.json()) as {
        requests?: Array<{
          animeId: number;
          anilistId?: number | null;
          title?: string;
          romajiTitle?: string | null;
          format?: string | null;
          seasonYear?: number | null;
          publishedAt?: number | null;
          bannerImage: string | null;
          coverImage: string | null;
          resolvedSeasonNum: number;
          episodeNumber: number | null;
          streamingEpisodes: Array<{ title: string; thumbnail: string | null; url?: string; site?: string }>;
        } | null>;
      };

      const requests = Array.isArray(body.requests) ? body.requests.slice(0, 75) : [];
      const enrichedSeriesBudget = new Set<string>();
      const snapshots = new Map<number, ReturnType<typeof readSnapshotForServer>>();
      let needsLiveArt = false;
      // Keep outbound fetches well within Cloudflare Workers Free Tier's 50-subrequest ceiling
      const subrequestBudget = { remaining: 28 };

      const enrichments = await Promise.all(
        requests.map(async (item) => {
          if (!item || !Number.isSafeInteger(item.animeId) || item.animeId < 0 ||
              (!item.animeId && (typeof item.title !== 'string' || !item.title.trim() || item.title.length > 300))) {
            return {
              episodeTitle: null,
              episodeThumbnail: null,
              isEpisodeStill: false,
              thumbnailSource: null,
            };
          }
          try {
            const key = item.animeId ? String(item.animeId) : 'title:' + item.title;
            const allowFetch = enrichedSeriesBudget.has(key) || enrichedSeriesBudget.size < 6;
            if (allowFetch) enrichedSeriesBudget.add(key);
            // A single saved MAL JSON can satisfy several cards in this batch.
            let savedTitle: string | null = null;
            let series = item;
            if (allowFetch && item.animeId > 0 && item.episodeNumber) {
              let pending = snapshots.get(item.animeId);
              if (!pending) {
                pending = readSnapshotForServer(env, item.animeId).catch(() => null);
                snapshots.set(item.animeId, pending);
              }
              const snapshot = (await pending)?.snapshot;
              if (snapshot?.malId === item.animeId && snapshot.detail.id === item.animeId) {
                const detail = snapshot.detail;
                series = { ...item, title: detail.title, romajiTitle: detail.romajiTitle || item.romajiTitle,
                  anilistId: detail.anilistId ?? item.anilistId, format: detail.format || item.format,
                  seasonYear: detail.seasonYear ?? item.seasonYear };
                for (const list of [detail.streamingEpisodes, snapshot.seasonEpisodes?.[String(item.animeId)]?.episodes ?? []]) {
                  const ep = list.find(e => parseEpisodeNumberFromTitle(e.title) === item.episodeNumber);
                  if (!ep) continue;
                  const name = ep.title.replace(/^Episode\s+\d+\s*[-:–—]?\s*/i, '').trim();
                  if (name) savedTitle ??= name;
                  const url = tmdbStill(ep.thumbnail);
                  if (url && !repeatedStills(list).has(stillIdentity(url)!) &&
                      ![detail.bannerImage, detail.coverImage, detail.heroPoster].some(src => tmdbStill(src) === url)) {
                    return { episodeTitle: savedTitle, episodeThumbnail: url, isEpisodeStill: true, thumbnailSource: 'tmdb' };
                  }
                }
              }
            }
            needsLiveArt = true;
            const live = await resolveEpisodeStillAndTitle(
              env,
              series,
              item.episodeNumber,
              allowFetch,
              waitUntil,
              subrequestBudget
            );
            return { ...live, episodeTitle: savedTitle ?? live.episodeTitle };
          } catch {
            return {
              episodeTitle: null,
              episodeThumbnail: null,
              isEpisodeStill: false,
              thumbnailSource: null,
            };
          }
        })
      );

      return jsonResponse({ enrichments, needsLiveArt, tmdbConfigured: Boolean(
        env.TMDB_API_KEY?.trim() || env.TMDB_READ_ACCESS_TOKEN?.trim()
      ) });
    } catch {
      return jsonResponse({ error: 'Invalid release episode enrichment payload' }, 400);
    }
  }

  // POST /api/enrich/missing-stills (Targeted TMDB episode-still backfill for multi-season series)
  if (pathname === '/api/enrich/missing-stills' && request.method === 'POST') {
    try {
      const body = (await request.json()) as {
        id: number;
        anilistId?: number | null;
        title?: string;
        romajiTitle?: string | null;
        format?: string;
        seasonYear?: number | null;
        startMonth?: number | null;
        startDate?: string | null;
        missingEpisodes?: number[];
      };

      const malId = Number(body.id);
      if (!Number.isInteger(malId) || malId <= 0) {
        return jsonResponse({ error: 'Invalid MAL ID' }, 400, { 'Cache-Control': 'no-store' });
      }

      const hasTmdbCreds = Boolean(
        env.TMDB_READ_ACCESS_TOKEN?.trim() || env.TMDB_API_KEY?.trim()
      );
      const missingNums = [
        ...new Set(
          (Array.isArray(body.missingEpisodes) ? body.missingEpisodes : [])
            .map((n) => Math.trunc(Number(n)))
            .filter((n) => Number.isInteger(n) && n >= 1 && n <= 3000)
        ),
      ]
        .sort((a, b) => a - b)
        .slice(0, 1500);

      if (missingNums.length === 0) {
        return jsonResponse(
          { malId, recovered: {}, fetchedSeasons: 0, pendingSeasons: 0 },
          200,
          { 'Cache-Control': 'no-store' }
        );
      }

      const formatHint = body.format ?? 'TV';
      const isSequel = isSeasonSequelOrPart(body.title, body.romajiTitle);
      const [{ data: azData }, mergedMapping] = await Promise.all([
        fetchAniZipRaw(malId, body.anilistId ?? null),
        lookupMergedTmdbMapping(malId, body.anilistId ?? null),
      ]);

      const mergedTarget = resolveMergedTmdbTarget(mergedMapping, formatHint);
      const imdbId = mergedMapping?.imdbId ?? azData?.mappings?.imdb_id ?? null;
      const primaryTmdbId = mergedTarget?.tmdbId ?? azData?.mappings?.themoviedb_id ?? null;
      const mediaType: 'tv' | 'movie' =
        mergedTarget?.mediaType ?? (formatHint === 'MOVIE' ? 'movie' : 'tv');

      if (mediaType === 'movie') {
        return jsonResponse(
          { malId, recovered: {}, fetchedSeasons: 0, pendingSeasons: 0 },
          200,
          { 'Cache-Control': 'no-store' }
        );
      }

      const resolvedTmdbId = hasTmdbCreds
        ? await resolveTmdbId(
            env,
            primaryTmdbId,
            mediaType,
            body.title,
            imdbId,
            body.romajiTitle ?? null,
            false,
            body.seasonYear ?? null,
            isSequel,
            waitUntil
          )
        : 0;

      const tvInfo = resolvedTmdbId > 0 ? await fetchTmdbTvDetails(resolvedTmdbId, env, waitUntil) : null;

      const missingSet = new Set(missingNums);
      const azEntries = azData?.episodes
        ? Object.entries(azData.episodes)
            .filter(([key, ep]) => /^\d+$/.test(key) && Boolean(ep))
            .sort((a, b) => Number(a[0]) - Number(b[0]))
        : [];
      const azByMalEp = new Map<number, (typeof azEntries)[number][1]>();
      const missingAzEntries: typeof azEntries = [];
      for (const entry of azEntries) {
        const epNum = Number(entry[0]);
        azByMalEp.set(epNum, entry[1]);
        if (missingSet.has(epNum)) {
          missingAzEntries.push(entry);
        }
      }

      if (!hasTmdbCreds || resolvedTmdbId <= 0 || !tvInfo) {
        const azFallbackRecovered: Record<
          string,
          { title?: string | null; thumbnail: string | null; overview?: string | null; runtime?: number | null }
        > = {};
        for (const malEpNum of missingNums) {
          const azEp = azByMalEp.get(malEpNum);
          if (azEp?.image && typeof azEp.image === 'string' && azEp.image.startsWith('https://')) {
            const azTitle = azEp.title?.en || azEp.title?.['x-jat'] || azEp.title?.ja || null;
            azFallbackRecovered[String(malEpNum)] = {
              title: azTitle,
              thumbnail: azEp.image,
              overview: azEp.overview || azEp.summary || null,
              runtime: azEp.runtime || azEp.length || null,
            };
          }
        }
        return jsonResponse(
          {
            malId,
            recovered: azFallbackRecovered,
            fetchedSeasons: 0,
            pendingSeasons: 0,
          },
          200,
          { 'Cache-Control': 'no-store' }
        );
      }

      const nonZeroSeasons = (tvInfo.seasons ?? [])
        .filter((s) => s.season_number > 0 && (s.episode_count ?? 0) > 0)
        .sort((a, b) => a.season_number - b.season_number);
      const validSet = new Set(
        (tvInfo.seasons ?? [])
          .filter((s) => s.season_number >= 0 && (s.episode_count ?? 0) > 0)
          .map((s) => s.season_number)
      );

      const candidateSeasons = new Set<number>();
      const DAY_MS = 24 * 60 * 60 * 1000;

      // Build active date intervals for each TMDB season and pick only seasons overlapping missing episodes
      const datedSeasons = nonZeroSeasons
        .map((s) => ({ sNum: s.season_number, startMs: parseDateMs(s.air_date) }))
        .filter((x): x is { sNum: number; startMs: number } => x.startMs !== null)
        .sort((a, b) => a.startMs - b.startMs);

      for (const [, azEp] of missingAzEntries) {
        const epMs = parseDateMs(azEp.airDate);
        if (epMs !== null && datedSeasons.length > 0) {
          for (let i = 0; i < datedSeasons.length; i++) {
            const cur = datedSeasons[i];
            const nextStart = i + 1 < datedSeasons.length ? datedSeasons[i + 1].startMs : Infinity;
            if (epMs >= cur.startMs - 30 * DAY_MS && epMs <= nextStart + 30 * DAY_MS) {
              candidateSeasons.add(cur.sNum);
            }
          }
        }
        if (typeof azEp.seasonNumber === 'number' && validSet.has(azEp.seasonNumber)) {
          candidateSeasons.add(azEp.seasonNumber);
        }
      }

      if (candidateSeasons.size === 0) {
        const inferredSeason = inferTmdbSeasonFromDate(
          tvInfo,
          body.seasonYear ?? null,
          body.startMonth ?? null,
          body.title,
          body.romajiTitle ?? null
        );
        const fallback = selectCandidateTmdbSeasons(
          tvInfo,
          missingAzEntries.length > 0 ? missingAzEntries : azEntries,
          inferredSeason,
          body.seasonYear ?? null,
          body.startMonth ?? null,
          formatHint
        );
        for (const sNum of fallback.seasonsList) {
          candidateSeasons.add(sNum);
        }
      }

      const mapped = mergedTarget?.tmdbSeason;
      const seasonList = mapped != null && validSet.has(mapped)
        ? [mapped] : [...candidateSeasons].sort((a, b) => a - b);
      const batchRes = await fetchTmdbSeasonsInBatches(
        resolvedTmdbId,
        seasonList,
        env,
        waitUntil,
        18,
        5
      );
      const tmdbSeasonsMap = batchRes.seasonsMap;
      const singleSeasonOnly = nonZeroSeasons.length === 1;
      const preferredMergedSeason = mergedTarget?.tmdbSeason ?? null;
      const hasValidMergedSeason =
        preferredMergedSeason !== null &&
        preferredMergedSeason >= 0 &&
        validSet.has(preferredMergedSeason);
      const inferredSeason = hasValidMergedSeason
        ? preferredMergedSeason!
        : inferTmdbSeasonFromDate(
            tvInfo,
            body.seasonYear ?? null,
            body.startMonth ?? null,
            body.title,
            body.romajiTitle ?? null
          );
      const derivedSeriesStartDate =
        body.startDate ??
        (body.seasonYear
          ? `${body.seasonYear}-${String(body.startMonth ?? 1).padStart(2, '0')}-01`
          : null);

      const recovered: Record<
        string,
        { title?: string | null; thumbnail: string | null; overview?: string | null; runtime?: number | null }
      > = {};
      let lastMatchedSeq: { seasonNumber: number; nextEpisodeNumber: number } | null = null;

      for (const malEpNum of missingNums) {
        const azEp = azByMalEp.get(malEpNum);
        const sHint = hasValidMergedSeason
          ? preferredMergedSeason!
          : typeof azEp?.seasonNumber === 'number' && azEp.seasonNumber >= 0
            ? azEp.seasonNumber
            : inferredSeason;
        const eHint = azEp?.episodeNumber && azEp.episodeNumber > 0 ? azEp.episodeNumber : malEpNum;
        const azTitle = azEp?.title?.en || azEp?.title?.['x-jat'] || azEp?.title?.ja || null;

        const tmdbEp = matchTmdbEpisodeEntry(tmdbSeasonsMap, {
          mappedSeason: hasValidMergedSeason,
          seasonHint: sHint,
          episodeHint: eHint,
          malEpNum,
          absHint: azEp?.absoluteEpisodeNumber ?? null,
          airDateHint: azEp?.airDate ?? null,
          titleHint: azTitle,
          inferredSeason,
          singleSeasonOnly,
          sequenceHint: lastMatchedSeq,
          seriesStartDateHint: derivedSeriesStartDate,
          isSequel,
        });

        if (tmdbEp) {
          lastMatchedSeq = {
            seasonNumber: tmdbEp.season_number,
            nextEpisodeNumber: tmdbEp.episode_number + 1,
          };
        }

        const thumb =
          buildTmdbStillUrl(tmdbEp?.still_path) ||
          (typeof azEp?.image === 'string' && azEp.image.startsWith('https://')
            ? azEp.image
            : null);

        if (thumb) {
          const cleanName =
            tmdbEp?.name && !/^Episode\s+\d+$/i.test(tmdbEp.name.trim())
              ? tmdbEp.name.trim()
              : azTitle;
          recovered[String(malEpNum)] = {
            title: cleanName,
            thumbnail: thumb,
            overview: tmdbEp?.overview?.trim() || azEp?.overview || azEp?.summary || null,
            runtime: tmdbEp?.runtime ?? azEp?.runtime ?? azEp?.length ?? null,
          };
        }
      }

      return jsonResponse(
        {
          malId,
          recovered,
          fetchedSeasons: batchRes.uncachedFetched,
          pendingSeasons: batchRes.skippedCount + batchRes.failedCount,
        },
        200,
        { 'Cache-Control': 'no-store' }
      );
    } catch {
      return jsonResponse({ error: 'Failed to backfill missing episode stills' }, 502, {
        'Cache-Control': 'no-store',
      });
    }
  }

  // /api/search (Official MAL API v2 primary when configured; otherwise browser MAL-keyed AniList fallback — never TMDB)
  if (pathname === '/api/search') {
    const q = (params.get('q') ?? '').trim();
    const hasMalCreds = Boolean(env.MAL_CLIENT_ID?.trim());

    if (q.length < 2) {
      const empty: GlobalSearchResponse = {
        query: q,
        source: hasMalCreds ? 'mal' : 'anilist',
        items: [],
      };
      return jsonResponse(empty);
    }

    if (hasMalCreds) {
      const malCacheKey = `global_search_mal_v1:${q.toLowerCase()}`;
      const malCached = getCached<GlobalSearchResponse>(malCacheKey);
      if (malCached) return jsonResponse(malCached);

      const malSearch = await fetchMalJson<{ data?: Array<{ node: RawMalAnimeNode }> }>(
        `/anime?q=${encodeURIComponent(q)}&limit=8&nsfw=false&fields=${encodeURIComponent(MAL_LIST_FIELDS)}`,
        env,
        5 * 60 * 1000,
        waitUntil
      );

      if (malSearch?.data) {
        const items: GlobalSearchSuggestion[] = malSearch.data
          .filter(({ node }) => Boolean(node?.id) && node.nsfw !== 'black')
          .map(({ node }) => {
            const summary = normalizeMalSummary(node);
            return {
              id: `mal:${node.id}`,
              malId: node.id,
              tmdbId: null,
              anilistId: null,
              mediaType: mapMalFormat(node.media_type) === 'MOVIE' ? 'MOVIE' : 'TV',
              title: summary.title,
              originalTitle:
                summary.romajiTitle && summary.romajiTitle !== summary.title
                  ? summary.romajiTitle
                  : null,
              releaseYear: summary.seasonYear,
              posterImage: summary.coverImage,
              score: summary.averageScore,
              overview: summary.description,
              source: 'mal',
            };
          });

        const payload: GlobalSearchResponse = { query: q, source: 'mal', items };
        setCached(malCacheKey, payload, 2 * 60 * 1000);
        await setEdgeCachedJson(malCacheKey, payload, 5 * 60, waitUntil);
        return jsonResponse(payload);
      }
    }

    const anilistCacheKey = `global_search_anilist_v3:${q.toLowerCase()}`;
    const anilistCached = getCached<GlobalSearchResponse>(anilistCacheKey);
    if (anilistCached) return jsonResponse(anilistCached);

    const edgeCached = await getEdgeCachedJson<GlobalSearchResponse>(anilistCacheKey);
    if (edgeCached && edgeCached.items.length > 0) {
      setCached(anilistCacheKey, edgeCached, 5 * 60 * 1000);
      return jsonResponse(edgeCached);
    }

    try {
      const gqlQuery = `query SearchAnimeSuggestions($q: String) {
        Page(page: 1, perPage: 8) {
          media(type: ANIME, isAdult: false, search: $q, sort: SEARCH_MATCH) {
            id
            idMal
            title {
              romaji
              english
              native
              userPreferred
            }
            format
            status
            seasonYear
            averageScore
            coverImage {
              large
              medium
            }
            description(asHtml: false)
          }
        }
      }`;

      const res = await fetch(ANILIST_ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ query: gqlQuery, variables: { q } }),
        signal: AbortSignal.timeout(6500),
      });

      if (res.ok) {
        const gqlData = (await res.json()) as {
          data?: {
            Page?: {
              media?: Array<{
                id: number;
                idMal?: number | null;
                title?: {
                  romaji?: string | null;
                  english?: string | null;
                  native?: string | null;
                  userPreferred?: string | null;
                };
                format?: string | null;
                status?: string | null;
                seasonYear?: number | null;
                averageScore?: number | null;
                coverImage?: { large?: string | null; medium?: string | null };
                description?: string | null;
              }>;
            };
          };
        };

        const mediaList = gqlData.data?.Page?.media ?? [];
        const items: GlobalSearchSuggestion[] = mediaList.map((node) => {
          const displayTitle =
            node.title?.english || node.title?.userPreferred || node.title?.romaji || 'Untitled';
          const originalTitle =
            node.title?.romaji && node.title.romaji !== displayTitle
              ? node.title.romaji
              : node.title?.native && node.title.native !== displayTitle
                ? node.title.native
                : null;
          const malId = node.idMal && node.idMal > 0 ? node.idMal : node.id;
          const cleanFormat = node.format === 'MOVIE' ? 'MOVIE' : 'TV';
          const cleanScore =
            typeof node.averageScore === 'number' && node.averageScore > 0
              ? Number((node.averageScore / 10).toFixed(1))
              : null;
          const cleanOverview = node.description
            ? node.description.replace(/<[^>]*>/g, '').replace(/[\r\n]+/g, ' ').trim().slice(0, 240)
            : null;

          return {
            id: `mal:${malId}`,
            malId,
            tmdbId: null,
            anilistId: node.id,
            mediaType: cleanFormat,
            title: displayTitle,
            originalTitle,
            releaseYear: node.seasonYear ?? null,
            posterImage: node.coverImage?.large || node.coverImage?.medium || null,
            score: cleanScore,
            overview: cleanOverview,
            source: 'anilist',
          };
        });

        const payload: GlobalSearchResponse = { query: q, source: 'anilist', items };
        setCached(anilistCacheKey, payload, 5 * 60 * 1000);
        await setEdgeCachedJson(anilistCacheKey, payload, 10 * 60, waitUntil);
        return jsonResponse(payload);
      }
    } catch {
      // Fall through to empty if network issue
    }

    const fallback: GlobalSearchResponse = {
      query: q,
      source: 'anilist',
      items: [],
      needsClientFallback: true,
    };
    return jsonResponse(fallback, 200, { 'Cache-Control': 'no-store' });
  }

  // /api/calendar (AnimeSchedule API v3 weekly broadcast calendar)
  if (pathname === '/api/calendar') {
    const rawAirType = (params.get('airType') ?? 'sub').trim().toLowerCase();
    const airType: CalendarAirType =
      rawAirType === 'raw' || rawAirType === 'dub' ? rawAirType : 'sub';
    const forceRefresh = params.get('refresh') === '1';

    const CALENDAR_TTL_MS = 15 * 60 * 1000;
    const cacheKey = `animeschedule_calendar_v1:${airType}`;
    const staleKey = `animeschedule_calendar_stale:${airType}`;

    if (!forceRefresh) {
      const cached = getCached<AnimeScheduleCalendarResponse>(cacheKey);
      if (cached) {
        return jsonResponse(cached);
      }
      const edgeCached = await getEdgeCachedJson<AnimeScheduleCalendarResponse>(cacheKey);
      if (edgeCached) {
        setCached(cacheKey, edgeCached, CALENDAR_TTL_MS);
        return jsonResponse(edgeCached);
      }
    }

    try {
      const payload = await fetchAnimeScheduleCalendar(env, airType, forceRefresh, waitUntil);
      setCached(cacheKey, payload, CALENDAR_TTL_MS);
      setCached(staleKey, payload, 12 * 60 * 60 * 1000);
      await setEdgeCachedJson(cacheKey, payload, 15 * 60, waitUntil);
      await setEdgeCachedJson(staleKey, payload, 12 * 60 * 60, waitUntil);
      return jsonResponse(payload);
    } catch (err) {
      const stale =
        getCached<AnimeScheduleCalendarResponse>(staleKey) ??
        (await getEdgeCachedJson<AnimeScheduleCalendarResponse>(staleKey));
      if (stale) {
        return jsonResponse(stale);
      }
      return jsonResponse(
        { error: err instanceof Error ? err.message : 'Failed to load AnimeSchedule calendar' },
        502,
        { 'Cache-Control': 'no-store' }
      );
    }
  }

  // /api/releases (Official aired & upcoming anime episode broadcasts from AniList AiringSchedules & AnimeSchedule API v3)
  if (pathname === '/api/releases') {
    const parsedLimit = Number(params.get('limit'));
    const limit =
      Number.isFinite(parsedLimit) && parsedLimit > 0
        ? Math.min(500, Math.max(1, Math.trunc(parsedLimit)))
        : 48;
    const forceRefresh = params.get('refresh') === '1';

    const cacheKey = `official_releases_v2:${limit}`;
    const staleKey = `official_releases_stale_v2:${limit}`;

    if (!forceRefresh) {
      const cached = getCached<NewReleasesResponse>(cacheKey);
      if (cached) {
        return jsonResponse(cached, 200, edgeCacheHeaders(60, 180, 300));
      }
      const edgeCached = await getEdgeCachedJson<NewReleasesResponse>(cacheKey);
      if (edgeCached) {
        setCached(cacheKey, edgeCached, 3 * 60 * 1000);
        return jsonResponse(edgeCached, 200, edgeCacheHeaders(60, 180, 300));
      }
    }

    try {
      const payload = await fetchOfficialEpisodeReleases(env, limit, forceRefresh, waitUntil);
      if (payload.partial) {
        // A truncated response must not replace a complete fallback snapshot.
        return jsonResponse(payload, 200, { 'Cache-Control': 'no-store' });
      }
      setCached(cacheKey, payload, 3 * 60 * 1000);
      setCached(staleKey, payload, 6 * 60 * 60 * 1000);
      await setEdgeCachedJson(cacheKey, payload, 3 * 60, waitUntil);
      await setEdgeCachedJson(staleKey, payload, 6 * 60 * 60, waitUntil);

      return jsonResponse(
        payload,
        200,
        forceRefresh ? { 'Cache-Control': 'no-store' } : edgeCacheHeaders(60, 180, 300)
      );
    } catch (err) {
      const stale =
        getCached<NewReleasesResponse>(staleKey) ??
        (await getEdgeCachedJson<NewReleasesResponse>(staleKey));
      if (stale) {
        return jsonResponse({ ...stale, partial: true }, 200, edgeCacheHeaders(30, 120, 300));
      }
      return jsonResponse(
        {
          error:
            err instanceof Error ? err.message : 'Unable to sync official episode broadcast feed',
        },
        502,
        { 'Cache-Control': 'no-store' }
      );
    }
  }

  // /api/studio-logo/:id
  const studioLogoMatch = pathname.match(/^\/api\/studio-logo\/(\d+)$/);
  if (studioLogoMatch) {
    const studioId = Number(studioLogoMatch[1]);
    if (!Number.isInteger(studioId) || studioId <= 0) {
      return new Response(null, { status: 400 });
    }

    const studioName = (params.get('name') ?? '').trim() || undefined;
    const bufferKey = `studio_logo_png_buf:${studioId}`;
    const cachedBuf =
      getBinaryCached(bufferKey) ??
      (await getEdgeCachedBinary(bufferKey));
    if (cachedBuf) {
      setBinaryCached(bufferKey, cachedBuf, 24 * 60 * 60 * 1000);
      return new Response(cachedBuf.data.slice(0), {
        status: 200,
        headers: {
          'Content-Type': cachedBuf.contentType,
          'Access-Control-Allow-Origin': '*',
          ...edgeCacheHeaders(86400, 604800, 86400),
        },
      });
    }

    const logoUrl = await resolveStudioLogoPngUrl(studioId, studioName, waitUntil);
    if (!logoUrl) {
      return new Response(null, { status: 404 });
    }

    try {
      const imgRes = await fetch(logoUrl, {
        ...cfFetchOptions(86400),
        headers: { 'User-Agent': WIKI_USER_AGENT },
        signal: AbortSignal.timeout(5000),
      });
      if (!imgRes.ok) {
        return new Response(null, { status: 404 });
      }
      const contentType = imgRes.headers.get('content-type') || 'image/png';
      const arr = await imgRes.arrayBuffer();
      setBinaryCached(bufferKey, { contentType, data: arr }, 24 * 60 * 60 * 1000);
      await setEdgeCachedBinary(bufferKey, contentType, arr, 24 * 60 * 60, waitUntil);
      return new Response(arr.slice(0), {
        status: 200,
        headers: {
          'Content-Type': contentType,
          'Access-Control-Allow-Origin': '*',
          ...edgeCacheHeaders(86400, 604800, 86400),
        },
      });
    } catch {
      return new Response(null, { status: 502 });
    }
  }

  // /api/character/:id/lore
  const characterLoreMatch = pathname.match(/^\/api\/character\/(\d+)\/lore$/);
  if (characterLoreMatch && request.method === 'GET') {
    const characterId = Number(characterLoreMatch[1]);
    if (!Number.isInteger(characterId) || characterId <= 0) {
      return jsonResponse({ error: 'Invalid character id' }, 400);
    }

    const nameHint = (params.get('name') ?? '').trim();
    const seriesHint = (params.get('series') ?? '').trim();
    const cacheKey = `char_lore_v2:${characterId}`;
    const memHit = getCached<CharacterLoreEnrichment>(cacheKey);
    if (memHit) {
      return jsonResponse(memHit, 200, edgeCacheHeaders(86400, 604800, 86400));
    }

    const edgeHit = await getEdgeCachedJson<CharacterLoreEnrichment>(cacheKey);
    if (edgeHit) {
      setCached(cacheKey, edgeHit, 6 * 60 * 60 * 1000);
      return jsonResponse(edgeHit, 200, edgeCacheHeaders(86400, 604800, 86400));
    }

    const lore = await resolveCharacterLoreFromWikidata(
      characterId,
      { name: nameHint, series: seriesHint },
      waitUntil
    );

    const ttlMs = lore.qid ? 24 * 60 * 60 * 1000 : 30 * 60 * 1000;
    const ttlSec = lore.qid ? 86400 : 1800;
    setCached(cacheKey, lore, ttlMs);
    await setEdgeCachedJson(cacheKey, lore, ttlSec, waitUntil);

    return jsonResponse(lore, 200, edgeCacheHeaders(ttlSec, 86400, ttlSec));
  }

  // Manual community catalog, Wikidata lookup, and submission moderation routes are disabled.
  // Metadata is sourced exclusively from MyAnimeList, AniList, and TMDB APIs (+ anime_merged.json mappings).
  if (
    pathname === '/api/wikidata/lookup' ||
    pathname === '/api/catalog' ||
    pathname === '/api/catalog/export.json' ||
    pathname.startsWith('/api/catalog/') ||
    pathname === '/api/submissions' ||
    pathname.startsWith('/api/submissions/')
  ) {
    return jsonResponse(
      {
        error:
          'Manual community catalog uploads and submissions have been discontinued. Anime metadata is sourced directly from MyAnimeList, AniList, and TMDB APIs.',
        code: 'MANUAL_UPLOADS_DISABLED',
      },
      410,
      { 'Cache-Control': 'no-store' }
    );
  }

  // GET /api/awards (Live Wikipedia Crunchyroll Anime Awards & Japan Academy Film Prize lookup)
  if (pathname === '/api/awards' && request.method === 'GET') {
    const title = (params.get('title') ?? '').trim();
    if (!title) {
      return jsonResponse({ stats: getAnimeAwardsIndexStats(), awards: [] }, 200, edgeCacheHeaders(300, 1800, 600));
    }
    const romajiTitle = (params.get('romajiTitle') ?? '').trim() || null;
    const format = (params.get('format') ?? '').trim() || null;
    const status = (params.get('status') ?? '').trim() || null;
    const yearRaw = Number(params.get('seasonYear'));
    const seasonYear = Number.isInteger(yearRaw) && yearRaw >= 1950 ? yearRaw : null;
    const synonyms = params
      .getAll('synonyms')
      .flatMap((s) => s.split('||'))
      .map((s) => s.trim())
      .filter(Boolean);

    const awards = await lookupAnimeAwards(
      { title, romajiTitle, synonyms, seasonYear, format, status },
      waitUntil
    );
    return jsonResponse(
      { awards, stats: getAnimeAwardsIndexStats() },
      200,
      edgeCacheHeaders(600, 7200, 1800)
    );
  }

  // GET /api/snapshots/config (Public read base URL & snapshot storage capabilities)
  if (pathname === '/api/snapshots/config' && request.method === 'GET') {
    return jsonResponse(getSnapshotPublicConfig(env), 200, { 'Cache-Control': 'no-store' });
  }

  // GET /api/snapshots/:malId (Reads permanent/local snapshot JSON)
  const snapshotGetMatch = pathname.match(/^\/api\/snapshots\/(\d+)$/);
  if (snapshotGetMatch && request.method === 'GET') {
    const malId = Number(snapshotGetMatch[1]);
    if (!Number.isInteger(malId) || malId <= 0 || malId > 10_000_000) {
      return jsonResponse({ error: 'Invalid MAL ID' }, 400);
    }
    const found = await readSnapshotForServer(env, malId);
    if (!found) {
      if (params.get('optional') === '1') {
        return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
      }
      return jsonResponse({ error: 'Snapshot not found' }, 404, { 'Cache-Control': 'no-store' });
    }
    const isFinished = (found.snapshot.status || '').toUpperCase() === 'FINISHED';
    return jsonResponse(found.snapshot, 200, {
      'X-Snapshot-Source': found.source,
      'Cache-Control': isFinished ? 'public, max-age=300, stale-while-revalidate=600' : 'public, max-age=60',
    });
  }

  // POST /api/snapshots/save (Auto-create & diff-based auto-update for per-MAL-ID anime snapshots)
  if (pathname === '/api/snapshots/save' && request.method === 'POST') {
    const clientIp = (
      request.headers.get('cf-connecting-ip') ||
      request.headers.get('x-forwarded-for')?.split(',')[0] ||
      request.headers.get('x-real-ip') ||
      'unknown'
    ).trim();
    const rateKey = `snapshot_save_rate:${clientIp}`;
    const rate = getCached<{ count: number; resetAt: number }>(rateKey);
    const nowMs = Date.now();
    if (rate && rate.resetAt > nowMs && rate.count >= 40) {
      return jsonResponse(
        {
          ok: false,
          saved: false,
          updated: false,
          reason: 'rate-limited',
          error: 'Snapshot sync rate limit exceeded',
        },
        429,
        { 'Cache-Control': 'no-store' }
      );
    }

    const contentLenHeader = Number(request.headers.get('content-length') || 0);
    if (contentLenHeader > 5_000_000) {
      return jsonResponse(
        { ok: false, saved: false, updated: false, reason: 'invalid', error: 'Payload too large' },
        413,
        { 'Cache-Control': 'no-store' }
      );
    }

    let rawText: string;
    try {
      rawText = await request.text();
    } catch {
      return jsonResponse(
        { ok: false, saved: false, updated: false, reason: 'invalid', error: 'Invalid request body' },
        400,
        { 'Cache-Control': 'no-store' }
      );
    }
    if (!rawText || rawText.length > 5_000_000) {
      return jsonResponse(
        { ok: false, saved: false, updated: false, reason: 'invalid', error: 'Payload exceeds size limit' },
        413,
        { 'Cache-Control': 'no-store' }
      );
    }

    let parsedBody: unknown;
    try {
      parsedBody = JSON.parse(rawText);
    } catch {
      return jsonResponse(
        { ok: false, saved: false, updated: false, reason: 'invalid', error: 'Malformed JSON body' },
        400,
        { 'Cache-Control': 'no-store' }
      );
    }

    setCached(
      rateKey,
      {
        count: (rate && rate.resetAt > nowMs ? rate.count : 0) + 1,
        resetAt: rate && rate.resetAt > nowMs ? rate.resetAt : nowMs + 10 * 60 * 1000,
      },
      10 * 60 * 1000
    );

    const result = await saveSnapshotIfChanged(env, parsedBody);
    return jsonResponse(
      result,
      result.ok ? 200 : 400,
      { 'Cache-Control': 'no-store' }
    );
  }

  // GET /api/character-snapshots/:characterId
  const charSnapshotGetMatch = pathname.match(/^\/api\/character-snapshots\/(\d+)$/);
  if (charSnapshotGetMatch && request.method === 'GET') {
    const characterId = Number(charSnapshotGetMatch[1]);
    if (!Number.isInteger(characterId) || characterId <= 0 || characterId > 50_000_000) {
      return jsonResponse({ error: 'Invalid character ID' }, 400);
    }
    const found = await readCharacterSnapshotForServer(env, characterId);
    if (!found) {
      return jsonResponse({ error: 'Character snapshot not found' }, 404, {
        'Cache-Control': 'no-store',
      });
    }
    return jsonResponse(found.snapshot, 200, {
      'X-Snapshot-Source': found.source,
      'Cache-Control': found.snapshot.isComplete
        ? 'public, max-age=300, stale-while-revalidate=600'
        : 'public, max-age=60',
    });
  }

  // POST /api/character-snapshots/save
  if (pathname === '/api/character-snapshots/save' && request.method === 'POST') {
    const clientIp = (
      request.headers.get('cf-connecting-ip') ||
      request.headers.get('x-forwarded-for')?.split(',')[0] ||
      request.headers.get('x-real-ip') ||
      'unknown'
    ).trim();
    const rateKey = `char_snapshot_save_rate:${clientIp}`;
    const rate = getCached<{ count: number; resetAt: number }>(rateKey);
    const nowMs = Date.now();
    if (rate && rate.resetAt > nowMs && rate.count >= 40) {
      return jsonResponse(
        {
          ok: false,
          saved: false,
          updated: false,
          reason: 'rate-limited',
          error: 'Character snapshot sync rate limit exceeded',
        },
        429,
        { 'Cache-Control': 'no-store' }
      );
    }

    const contentLenHeader = Number(request.headers.get('content-length') || 0);
    if (contentLenHeader > 3_000_000) {
      return jsonResponse(
        { ok: false, saved: false, updated: false, reason: 'invalid', error: 'Payload too large' },
        413,
        { 'Cache-Control': 'no-store' }
      );
    }

    let rawText: string;
    try {
      rawText = await request.text();
    } catch {
      return jsonResponse(
        { ok: false, saved: false, updated: false, reason: 'invalid', error: 'Invalid request body' },
        400,
        { 'Cache-Control': 'no-store' }
      );
    }
    if (!rawText || rawText.length > 3_000_000) {
      return jsonResponse(
        { ok: false, saved: false, updated: false, reason: 'invalid', error: 'Payload exceeds size limit' },
        413,
        { 'Cache-Control': 'no-store' }
      );
    }

    let parsedBody: unknown;
    try {
      parsedBody = JSON.parse(rawText);
    } catch {
      return jsonResponse(
        { ok: false, saved: false, updated: false, reason: 'invalid', error: 'Malformed JSON body' },
        400,
        { 'Cache-Control': 'no-store' }
      );
    }

    setCached(
      rateKey,
      {
        count: (rate && rate.resetAt > nowMs ? rate.count : 0) + 1,
        resetAt: rate && rate.resetAt > nowMs ? rate.resetAt : nowMs + 10 * 60 * 1000,
      },
      10 * 60 * 1000
    );

    const result = await saveCharacterSnapshotIfChanged(env, parsedBody);
    return jsonResponse(
      result,
      result.ok ? 200 : 400,
      { 'Cache-Control': 'no-store' }
    );
  }

  // GET /api/storage/status (D1 & R2 backend status)
  if (pathname === '/api/storage/status' && request.method === 'GET') {
    try {
      const status = await getStorageStatus(env);
      return jsonResponse(status, 200, { 'Cache-Control': 'no-store' });
    } catch (err) {
      return jsonResponse(
        { error: err instanceof Error ? err.message : 'Failed to inspect D1/R2 storage' },
        500,
        { 'Cache-Control': 'no-store' }
      );
    }
  }

  // GET /api/auth/config (Runtime public Google OAuth Client ID for browser GIS)
  if (pathname === '/api/auth/config' && request.method === 'GET') {
    return jsonResponse(
      {
        googleClientId: env.PUBLIC_GOOGLE_CLIENT_ID?.trim() || '',
      },
      200,
      { 'Cache-Control': 'no-store' }
    );
  }

  // GET /api/video-reviews?malId=...
  if (pathname === '/api/video-reviews' && request.method === 'GET') {
    const malId = Number(params.get('malId') || params.get('animeId'));
    const data = await getFrameVMaxReviewsForMalId(malId);
    return jsonResponse(data, 200, { 'Cache-Control': 'public, max-age=120' });
  }

  // GET /api/reviews?animeId=..., POST /api/reviews, DELETE /api/reviews/:id
  if (pathname === '/api/reviews' && request.method === 'GET') {
    const animeId = Number(params.get('animeId'));
    if (!Number.isInteger(animeId) || animeId <= 0) {
      return jsonResponse({ items: [] }, 200, { 'Cache-Control': 'no-store' });
    }
    try {
      const items = await listReviewsForAnime(env, animeId);
      return jsonResponse({ items }, 200, { 'Cache-Control': 'no-store' });
    } catch {
      return jsonResponse({ items: [] }, 200, { 'Cache-Control': 'no-store' });
    }
  }

  if (pathname === '/api/reviews' && request.method === 'POST') {
    const reqOrigin = request.headers.get('origin');
    const authUser = await verifyGoogleBearerToken(request, env);
    if (!authUser || !authUser.emailVerified) {
      return privateJsonResponse({ error: 'Verified sign-in required.' }, 401, reqOrigin);
    }

    let rawBody: Record<string, unknown>;
    try {
      rawBody = (await request.json()) as Record<string, unknown>;
    } catch {
      return privateJsonResponse({ error: 'Invalid JSON payload.' }, 400, reqOrigin);
    }

    const animeId = Math.trunc(Number(rawBody.animeId));
    const rating = Math.max(1, Math.min(10, Math.round(Number(rawBody.rating) || 0)));
    const title = typeof rawBody.title === 'string' ? rawBody.title.trim().slice(0, 140) : '';
    const body = typeof rawBody.body === 'string' ? rawBody.body.trim().slice(0, 3000) : '';

    if (!Number.isInteger(animeId) || animeId <= 0) {
      return privateJsonResponse({ error: 'Valid anime ID required.' }, 400, reqOrigin);
    }
    if (title.length < 3 || body.length < 20) {
      return privateJsonResponse(
        { error: 'Headline (min 3 chars) and review body (min 20 chars) are required.' },
        400,
        reqOrigin
      );
    }

    const now = Date.now();
    const saved = await upsertReviewInD1(env, {
      id: `${animeId}_${authUser.uid}`,
      animeId,
      authorUid: authUser.uid,
      authorName: authUser.displayName,
      authorPhoto: authUser.photoURL,
      rating,
      title,
      body,
      createdAtMs: now,
      updatedAtMs: now,
    });
    return privateJsonResponse({ ok: true, item: saved }, 200, reqOrigin);
  }

  const reviewDeleteMatch = pathname.match(/^\/api\/reviews\/([a-zA-Z0-9_-]{1,128})$/);
  if (reviewDeleteMatch && request.method === 'DELETE') {
    const reqOrigin = request.headers.get('origin');
    const authUser = await verifyGoogleBearerToken(request, env);
    if (!authUser || !authUser.emailVerified) {
      return privateJsonResponse({ error: 'Verified sign-in required.' }, 401, reqOrigin);
    }
    const reviewId = reviewDeleteMatch[1];
    const endsWithUid = reviewId.endsWith(`_${authUser.uid}`);
    if (!endsWithUid && !authUser.isAdmin) {
      return privateJsonResponse({ error: 'Forbidden.' }, 403, reqOrigin);
    }
    await deleteReviewInD1(env, reviewId);
    return privateJsonResponse({ ok: true }, 200, reqOrigin);
  }

  // GET /api/user/watchlist, PUT /api/user/watchlist, DELETE /api/user/watchlist/:animeId
  if (pathname === '/api/user/watchlist' && request.method === 'GET') {
    const reqOrigin = request.headers.get('origin');
    const authUser = await verifyGoogleBearerToken(request, env);
    if (!authUser || !authUser.emailVerified) {
      return privateJsonResponse({ error: 'Verified sign-in required.' }, 401, reqOrigin);
    }
    const items = await listUserWatchlist(env, authUser.uid);
    return privateJsonResponse({ items }, 200, reqOrigin);
  }

  if (pathname === '/api/user/watchlist' && request.method === 'PUT') {
    const reqOrigin = request.headers.get('origin');
    const authUser = await verifyGoogleBearerToken(request, env);
    if (!authUser || !authUser.emailVerified) {
      return privateJsonResponse({ error: 'Verified sign-in required.' }, 401, reqOrigin);
    }

    let rawBody: Record<string, unknown>;
    try {
      rawBody = (await request.json()) as Record<string, unknown>;
    } catch {
      return privateJsonResponse({ error: 'Invalid JSON payload.' }, 400, reqOrigin);
    }

    if (Array.isArray(rawBody.entries)) {
      const items = await mergeUserWatchlistItems(
        env,
        authUser.uid,
        rawBody.entries as Array<Partial<WatchlistEntry>>
      );
      return privateJsonResponse({ ok: true, items }, 200, reqOrigin);
    }

    if (rawBody.entry && typeof rawBody.entry === 'object') {
      const saved = await upsertUserWatchlistItem(
        env,
        authUser.uid,
        rawBody.entry as Partial<WatchlistEntry>
      );
      if (!saved) {
        return privateJsonResponse({ error: 'Valid watchlist entry required.' }, 400, reqOrigin);
      }
      return privateJsonResponse({ ok: true, item: saved }, 200, reqOrigin);
    }

    return privateJsonResponse({ error: 'Missing watchlist entry or entries.' }, 400, reqOrigin);
  }

  const watchlistDeleteMatch = pathname.match(/^\/api\/user\/watchlist\/(\d{1,9})$/);
  if (watchlistDeleteMatch && request.method === 'DELETE') {
    const reqOrigin = request.headers.get('origin');
    const authUser = await verifyGoogleBearerToken(request, env);
    if (!authUser || !authUser.emailVerified) {
      return privateJsonResponse({ error: 'Verified sign-in required.' }, 401, reqOrigin);
    }
    const animeId = Number(watchlistDeleteMatch[1]);
    await deleteUserWatchlistItem(env, authUser.uid, animeId);
    return privateJsonResponse({ ok: true }, 200, reqOrigin);
  }

  // GET /api/user/notes?animeId=..., PUT /api/user/notes
  if (pathname === '/api/user/notes' && request.method === 'GET') {
    const reqOrigin = request.headers.get('origin');
    const authUser = await verifyGoogleBearerToken(request, env);
    if (!authUser || !authUser.emailVerified) {
      return privateJsonResponse({ error: 'Verified sign-in required.' }, 401, reqOrigin);
    }
    const animeId = Number(params.get('animeId'));
    if (!Number.isInteger(animeId) || animeId <= 0) {
      return privateJsonResponse({ error: 'Valid anime ID required.' }, 400, reqOrigin);
    }
    const note = await getUserSeriesNote(env, authUser.uid, animeId);
    return privateJsonResponse({ note }, 200, reqOrigin);
  }

  if (pathname === '/api/user/notes' && request.method === 'PUT') {
    const reqOrigin = request.headers.get('origin');
    const authUser = await verifyGoogleBearerToken(request, env);
    if (!authUser || !authUser.emailVerified) {
      return privateJsonResponse({ error: 'Verified sign-in required.' }, 401, reqOrigin);
    }

    let rawBody: Record<string, unknown>;
    try {
      rawBody = (await request.json()) as Record<string, unknown>;
    } catch {
      return privateJsonResponse({ error: 'Invalid JSON payload.' }, 400, reqOrigin);
    }

    const animeId = Math.trunc(Number(rawBody.animeId));
    if (!Number.isInteger(animeId) || animeId <= 0) {
      return privateJsonResponse({ error: 'Valid anime ID required.' }, 400, reqOrigin);
    }
    const noteText = typeof rawBody.note === 'string' ? rawBody.note : '';
    const savedNote = await upsertUserSeriesNote(env, authUser.uid, animeId, noteText);
    return privateJsonResponse({ ok: true, note: savedNote }, 200, reqOrigin);
  }

  // GET /api/user/progress, PUT /api/user/progress
  if (pathname === '/api/user/progress' && request.method === 'GET') {
    const reqOrigin = request.headers.get('origin');
    const authUser = await verifyGoogleBearerToken(request, env);
    if (!authUser || !authUser.emailVerified) {
      return privateJsonResponse({ error: 'Verified sign-in required.' }, 401, reqOrigin);
    }
    const items = await listUserEpisodeProgress(env, authUser.uid);
    return privateJsonResponse({ items }, 200, reqOrigin);
  }

  if (pathname === '/api/user/progress' && request.method === 'PUT') {
    const reqOrigin = request.headers.get('origin');
    const authUser = await verifyGoogleBearerToken(request, env);
    if (!authUser || !authUser.emailVerified) {
      return privateJsonResponse({ error: 'Verified sign-in required.' }, 401, reqOrigin);
    }

    let rawBody: Record<string, unknown>;
    try {
      rawBody = (await request.json()) as Record<string, unknown>;
    } catch {
      return privateJsonResponse({ error: 'Invalid JSON payload.' }, 400, reqOrigin);
    }

    const animeId = Math.trunc(Number(rawBody.animeId));
    if (!Number.isInteger(animeId) || animeId <= 0) {
      return privateJsonResponse({ error: 'Valid anime ID required.' }, 400, reqOrigin);
    }
    const saved = await upsertUserEpisodeProgress(
      env,
      authUser.uid,
      animeId,
      rawBody.watchedEpisodes,
      rawBody.totalEpisodes
    );
    return privateJsonResponse({ ok: true, item: saved }, 200, reqOrigin);
  }

  // Manual media uploads are discontinued; artwork/stills are sourced from MAL, AniList, and TMDB APIs.
  if (pathname === '/api/media/upload' || pathname.startsWith('/api/media/')) {
    return jsonResponse(
      {
        error:
          'Manual media uploads have been discontinued. Artwork and episode stills are sourced directly from MyAnimeList, AniList, and TMDB.',
        code: 'MANUAL_UPLOADS_DISABLED',
      },
      410,
      { 'Cache-Control': 'no-store' }
    );
  }

  return jsonResponse({ error: 'API route not found' }, 404, { 'Cache-Control': 'no-store' });
}
