import type {
  AniListStudioItem,
  AnimeDetail,
  AnimeSummary,
  AiringScheduleItem,
  CatalogPageResponse,
  GlobalSearchResponse,
  GlobalSearchSuggestion,
  HomeFeedResponse,
  NewReleaseItem,
  NewReleasesResponse,
  SeasonEpisodesResponse,
  StreamingEpisodeItem,
  WatchOrderResponse,
} from '../../types/anilist';
import { buildEditorialSynopsis } from './editorialSynopsis';
import { resolveWatchOrder } from './watchOrder';
import {
  attachInSiteEpisodeStreams,
  resolveStreamingProviders,
  type RawExternalLink,
} from './streamingProviders';

export interface ApiEnv {
  TMDB_API_KEY?: string;
  TMDB_READ_ACCESS_TOKEN?: string;
  NYAA_APPS_SCRIPT_URL?: string;
  PUBLIC_SITE_URL?: string;
}

const ANILIST_ENDPOINT = 'https://graphql.anilist.co';
const CACHE_TTL_MS = 3 * 60 * 1000;
const ANIZIP_TTL_MS = 12 * 60 * 60 * 1000;
const TVDB_LOGO_TTL_MS = 24 * 60 * 60 * 1000;

interface CacheRecord<T> {
  expiresAt: number;
  value: T;
}

const apiCache = new Map<string, CacheRecord<unknown>>();
const inflightAniZipEpisodeMap = new Map<string, Promise<AniZipEpisodeMapRecord>>();

function getCached<T>(key: string): T | null {
  const hit = apiCache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    apiCache.delete(key);
    return null;
  }
  return hit.value as T;
}

function setCached<T>(key: string, value: T, ttlMs = CACHE_TTL_MS): T {
  if (apiCache.size > 200) {
    const firstKey = apiCache.keys().next().value;
    if (firstKey) apiCache.delete(firstKey);
  }
  apiCache.set(key, { expiresAt: Date.now() + ttlMs, value });
  return value;
}

function jsonResponse(
  data: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Cache-Control': 'public, max-age=120, s-maxage=300',
      ...extraHeaders,
    },
  });
}

function cleanDescription(raw: string | null | undefined): string {
  if (!raw) return 'No synopsis available for this title yet.';
  return raw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;|&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

interface RawMediaNode {
  id: number;
  idMal: number | null;
  title: {
    english: string | null;
    romaji: string;
    native: string | null;
  };
  format: string | null;
  status: string | null;
  description: string | null;
  season: string | null;
  seasonYear: number | null;
  episodes: number | null;
  duration: number | null;
  averageScore: number | null;
  meanScore: number | null;
  popularity: number | null;
  favourites: number | null;
  trending: number | null;
  genres: string[] | null;
  source: string | null;
  coverImage: {
    extraLarge: string | null;
    large: string | null;
    color: string | null;
  } | null;
  bannerImage: string | null;
  studios?: {
    nodes?: Array<{ name: string }>;
  };
  nextAiringEpisode: {
    airingAt: number;
    episode: number;
    timeUntilAiring: number;
  } | null;
  siteUrl: string;
}

function normalizeSummary(m: RawMediaNode): AnimeSummary {
  const title = m.title.english || m.title.romaji || 'Untitled';
  return {
    id: m.id,
    idMal: m.idMal ?? null,
    title,
    romajiTitle: m.title.romaji,
    nativeTitle: m.title.native ?? null,
    format: m.format ?? 'TV',
    status: m.status ?? 'UNKNOWN',
    description: cleanDescription(m.description),
    season: m.season ?? null,
    seasonYear: m.seasonYear ?? null,
    episodes: m.episodes ?? null,
    duration: m.duration ?? null,
    averageScore: m.averageScore ?? null,
    meanScore: m.meanScore ?? null,
    popularity: m.popularity ?? 0,
    favourites: m.favourites ?? 0,
    trending: m.trending ?? 0,
    genres: m.genres ?? [],
    source: m.source ?? null,
    coverImage: m.coverImage?.extraLarge || m.coverImage?.large || null,
    coverColor: m.coverImage?.color ?? null,
    bannerImage: m.bannerImage ?? null,
    studios: (m.studios?.nodes ?? []).map((s) => s.name),
    nextAiringEpisode: m.nextAiringEpisode ?? null,
    siteUrl: m.siteUrl,
  };
}

async function queryAniList<T>(
  query: string,
  variables: Record<string, unknown> = {}
): Promise<T> {
  const response = await fetch(ANILIST_ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({ query, variables }),
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`AniList HTTP ${response.status}: ${errText.slice(0, 180)}`);
  }

  const json = (await response.json()) as {
    data?: T;
    errors?: Array<{ message: string }>;
  };

  if (json.errors && json.errors.length > 0) {
    throw new Error(json.errors.map((e) => e.message).join('; '));
  }
  if (!json.data) {
    throw new Error('AniList returned empty data');
  }
  return json.data;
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

async function fetchTmdbJson<T>(apiPath: string, env: ApiEnv): Promise<T | null> {
  const token = env.TMDB_READ_ACCESS_TOKEN?.trim();
  const apiKey = env.TMDB_API_KEY?.trim();
  if (!token && !apiKey) return null;

  const url = new URL(`https://api.themoviedb.org/3${apiPath}`);
  const headers: Record<string, string> = { Accept: 'application/json' };

  if (token) {
    headers.Authorization = `Bearer ${token}`;
  } else if (apiKey) {
    url.searchParams.set('api_key', apiKey);
  }

  try {
    const res = await fetch(url.toString(), {
      headers,
      signal: AbortSignal.timeout(2500),
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

interface TmdbSearchCandidate {
  id: number;
  name?: string;
  title?: string;
  original_name?: string;
  original_title?: string;
  original_language?: string;
  genre_ids?: number[];
  popularity?: number;
}

function pickBestTmdbSearchMatch(
  results: TmdbSearchCandidate[],
  queryTitle: string
): number {
  if (results.length === 0) return 0;
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const target = norm(queryTitle);

  const scored = results.map((r) => {
    const isAnim = r.genre_ids?.includes(16) ? 1 : 0;
    const isJa = r.original_language === 'ja' ? 1 : 0;
    const names = [r.name, r.title, r.original_name, r.original_title]
      .filter((n): n is string => Boolean(n))
      .map(norm);
    const exactMatch = names.some((n) => n === target) ? 1 : 0;
    const partialMatch = names.some((n) => n.includes(target) || target.includes(n)) ? 1 : 0;
    const score =
      isAnim * 100 +
      isJa * 50 +
      exactMatch * 40 +
      partialMatch * 15 +
      Math.min(10, Math.log10((r.popularity ?? 0) + 1));
    return { id: r.id, score };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored[0]?.id ?? results[0].id;
}

async function resolveTmdbId(
  env: ApiEnv,
  tmdbIdRaw: number | string | null,
  mediaType: 'tv' | 'movie',
  titleHint?: string,
  imdbId?: string | null,
  romajiHint?: string | null,
  skipRawId = false
): Promise<number> {
  let tmdbId = !skipRawId && tmdbIdRaw ? Number(tmdbIdRaw) : 0;
  if (Number.isInteger(tmdbId) && tmdbId > 0) return tmdbId;

  if (imdbId) {
    const findRes = await fetchTmdbJson<{
      tv_results?: Array<{ id: number }>;
      movie_results?: Array<{ id: number }>;
    }>(`/find/${encodeURIComponent(imdbId)}?external_source=imdb_id`, env);
    tmdbId =
      mediaType === 'movie'
        ? findRes?.movie_results?.[0]?.id ?? findRes?.tv_results?.[0]?.id ?? 0
        : findRes?.tv_results?.[0]?.id ?? findRes?.movie_results?.[0]?.id ?? 0;
    if (tmdbId > 0) return tmdbId;
  }

  const stripSeason = (raw: string) =>
    raw
      .replace(/\(\d{4}\)\s*$/i, '')
      .replace(
        /[:\-–]?\s*(?:(?:The\s+)?Final\s+Season|Season\s*\d+|\d+(?:st|nd|rd|th)\s+Season|Part\s*\d+|\d+(?:st|nd|rd|th)\s+Part|Cour\s*\d+).*$/i,
        ''
      )
      .replace(/\s+(?:II|III|IV|V)$/i, '')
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
      const picked = pickBestTmdbSearchMatch(searchRes.results, q);
      if (picked > 0) return picked;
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
  romajiHint?: string | null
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

  const seasonNum = extractSeasonNumber(titleHint, romajiHint);
  const mediaType = formatHint === 'MOVIE' ? 'movie' : 'tv';

  const cacheKey = `tmdb_art_v2:${mediaType}:${tmdbIdRaw || imdbId || titleHint || romajiHint || ''}:s${seasonNum}`;
  const cached = getCached<TmdbArtworkResult>(cacheKey);
  if (cached) return cached;

  let tmdbId = await resolveTmdbId(
    env,
    tmdbIdRaw,
    mediaType,
    titleHint,
    imdbId,
    romajiHint,
    false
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
      true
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
    mediaType === 'tv' && seasonNum > 1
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
    ? `https://image.tmdb.org/t/p/w780${bestBackdrop.file_path} 780w, https://image.tmdb.org/t/p/w1280${bestBackdrop.file_path} 1280w, https://image.tmdb.org/t/p/original${bestBackdrop.file_path} 1920w`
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
    ? `https://image.tmdb.org/t/p/w780${bestPoster.file_path}`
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
    ? `https://image.tmdb.org/t/p/original${bestEnLogo.file_path}`
    : null;

  return setCached(
    cacheKey,
    {
      heroBackdrop,
      bannerSrcSet,
      heroPoster,
      isSeasonPoster: hasSeasonPosters,
      englishLogo,
    },
    ANIZIP_TTL_MS
  );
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
  maxCandidates = 8
): Promise<TvdbVerifiedLogos> {
  const cacheKey = `tvdb_en_logos:${tvdbId}`;
  const cached = getCached<TvdbVerifiedLogos>(cacheKey);
  if (cached) return cached;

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
    return setCached(cacheKey, { english, nonEnglish }, TVDB_LOGO_TTL_MS);
  } catch {
    return setCached(cacheKey, empty, 30 * 60 * 1000);
  }
}

async function fetchAniZipEnrichment(
  env: ApiEnv,
  anilistId: number,
  includeEpisodes = false,
  titleHint?: string,
  formatHint = 'TV',
  romajiHint?: string | null,
  lightweightBulkMode = false
): Promise<AniZipEnrichment> {
  const isSequel = isSeasonSequelOrPart(titleHint, romajiHint);
  const seasonNum = extractSeasonNumber(titleHint, romajiHint);
  const hasTmdbKey = Boolean(
    env.TMDB_READ_ACCESS_TOKEN?.trim() || env.TMDB_API_KEY?.trim()
  );
  const cacheKey = `anizip_v2:${anilistId}:${includeEpisodes ? 'full' : 'logo'}:s${seasonNum}:${isSequel ? 'seq' : 's1'}:${hasTmdbKey ? 'tmdb' : 'std'}:${lightweightBulkMode ? 'bulk' : 'detail'}`;
  const cached = getCached<AniZipEnrichment>(cacheKey);
  if (cached) return cached;

  const empty: AniZipEnrichment = {
    titleLogo: null,
    heroBackdrop: null,
    bannerSrcSet: null,
    heroPoster: null,
    episodes: [],
  };

  try {
    const res = await fetch(`https://api.ani.zip/mappings?anilist_id=${anilistId}`, {
      signal: AbortSignal.timeout(2500),
    });

    if (!res.ok) {
      const tmdbFallback = await fetchTmdbArtwork(
        env,
        null,
        formatHint,
        titleHint,
        null,
        romajiHint
      );
      const fallbackResult: AniZipEnrichment = {
        titleLogo: tmdbFallback.englishLogo,
        heroBackdrop: tmdbFallback.heroBackdrop,
        bannerSrcSet: tmdbFallback.bannerSrcSet,
        heroPoster:
          !isSequel || tmdbFallback.isSeasonPoster ? tmdbFallback.heroPoster : null,
        episodes: [],
      };
      return setCached(cacheKey, fallbackResult, 30 * 60 * 1000);
    }

    const data = (await res.json()) as {
      images?: Array<{ coverType?: string; url?: string }>;
      mappings?: {
        imdb_id?: string | null;
        thetvdb_id?: number | null;
        themoviedb_id?: string | number | null;
      };
      episodes?: Record<
        string,
        {
          episode?: string;
          episodeNumber?: number;
          title?: { en?: string; 'x-jat'?: string; ja?: string };
          image?: string;
          overview?: string;
          summary?: string;
          runtime?: number;
          length?: number;
        }
      >;
    };

    const tvdbId = data.mappings?.thetvdb_id ?? null;
    const imdbId = data.mappings?.imdb_id ?? null;
    const tmdbId = data.mappings?.themoviedb_id ?? null;

    const tvdbFanart =
      data.images?.find((img) => img.coverType === 'Fanart' && typeof img.url === 'string')
        ?.url ?? null;
    const tvdbPoster =
      data.images?.find((img) => img.coverType === 'Poster' && typeof img.url === 'string')
        ?.url ?? null;

    // On bulk homepage requests, skip multi-page TVDB HTML scraping to stay well under edge subrequest limits
    const [tvdbLogos, tmdbArt] = await Promise.all([
      tvdbId && !lightweightBulkMode
        ? fetchTvdbVerifiedClearlogos(tvdbId)
        : Promise.resolve<TvdbVerifiedLogos>({ english: [], nonEnglish: [] }),
      fetchTmdbArtwork(env, tmdbId, formatHint, titleHint, imdbId, romajiHint),
    ]);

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
        heroBackdrop = tvdbFanart;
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

    const episodes: AniZipEnrichment['episodes'] = [];
    if (includeEpisodes && data.episodes) {
      const entries = Object.entries(data.episodes)
        .filter(([key]) => /^\d+$/.test(key))
        .sort((a, b) => Number(a[0]) - Number(b[0]))
        .slice(0, 150);

      for (const [key, ep] of entries) {
        const epNum = ep.episodeNumber ?? Number(key);
        const epTitle =
          ep.title?.en || ep.title?.['x-jat'] || ep.title?.ja || `Episode ${epNum}`;
        episodes.push({
          title: `Episode ${epNum} - ${epTitle}`,
          thumbnail: ep.image ?? null,
          url: `https://anilist.co/anime/${anilistId}`,
          site: 'Episode Guide',
          overview: ep.overview || ep.summary || null,
          runtime: ep.runtime || ep.length || null,
        });
      }
    }

    return setCached(
      cacheKey,
      { titleLogo, heroBackdrop, bannerSrcSet, heroPoster, episodes },
      ANIZIP_TTL_MS
    );
  } catch {
    return setCached(cacheKey, empty, 15 * 60 * 1000);
  }
}

function normalizeEpisodeTitleKey(title: string): string {
  return title
    .replace(/^Episode\s+\d+(?:\.\d+)?\s*[-–:]\s*/i, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function parseEpisodeNumberFromTitle(title: string): number {
  const match = title.match(/Episode\s+(\d+(?:\.\d+)?)/i);
  return match ? Number(match[1]) : Number.MAX_SAFE_INTEGER;
}

function resolveAccurateEpisodes(
  anilistRaw: Array<{ title: string; thumbnail: string | null; url: string; site: string }>,
  azEpisodes: AniZipEnrichment['episodes'],
  defaultDuration: number | null,
  expectedEpisodes: number | null
): { episodes: StreamingEpisodeItem[]; sourceLabel: string } {
  const normalizedAl = anilistRaw
    .map((ep) => ({
      ...ep,
      overview: null,
      runtime: defaultDuration,
      epNum: parseEpisodeNumberFromTitle(ep.title),
      titleKey: normalizeEpisodeTitleKey(ep.title),
    }))
    .sort((a, b) => a.epNum - b.epNum);

  if (azEpisodes.length > 0) {
    const alByTitle = new Map<string, (typeof normalizedAl)[number]>();
    for (const ep of normalizedAl) {
      if (ep.titleKey) alByTitle.set(ep.titleKey, ep);
    }

    const merged: StreamingEpisodeItem[] = azEpisodes.map((azEp) => {
      const key = normalizeEpisodeTitleKey(azEp.title);
      const matched = key ? alByTitle.get(key) : undefined;
      return {
        title: azEp.title,
        thumbnail: azEp.thumbnail || matched?.thumbnail || null,
        url: matched?.url || azEp.url,
        site: matched?.site || azEp.site,
        overview: azEp.overview,
        runtime: azEp.runtime || defaultDuration,
      };
    });

    const hasMatchedStream = merged.some((m) => m.site !== 'Episode Guide');
    return {
      episodes: merged,
      sourceLabel: hasMatchedStream
        ? 'Verified Season Episodes & Streaming Links'
        : 'Verified Season Episode Guide',
    };
  }

  if (normalizedAl.length > 0) {
    const firstNum = normalizedAl[0].epNum;
    const isLikelySequelLeak =
      expectedEpisodes !== null &&
      expectedEpisodes > 0 &&
      firstNum !== Number.MAX_SAFE_INTEGER &&
      firstNum > expectedEpisodes;

    if (!isLikelySequelLeak) {
      return {
        episodes: normalizedAl.map(({ epNum: _epNum, titleKey: _titleKey, ...rest }) => rest),
        sourceLabel: `Official Streaming Episodes (${normalizedAl[0].site})`,
      };
    }
  }

  return {
    episodes: [],
    sourceLabel: 'Individual episode guide not yet published for this entry',
  };
}

const SUMMARY_FIELDS = `
  id
  idMal
  title {
    english
    romaji
    native
  }
  format
  status
  description(asHtml: false)
  season
  seasonYear
  episodes
  duration
  averageScore
  meanScore
  popularity
  favourites
  trending
  genres
  source
  coverImage {
    extraLarge
    large
    color
  }
  bannerImage
  studios(isMain: true) {
    nodes {
      name
    }
  }
  nextAiringEpisode {
    airingAt
    episode
    timeUntilAiring
  }
  siteUrl
`;

const ALLOWED_FORMATS = new Set(['TV', 'MOVIE', 'OVA', 'ONA', 'SPECIAL', 'TV_SHORT']);
const ALLOWED_SORTS = new Set([
  'TRENDING_DESC',
  'POPULARITY_DESC',
  'SCORE_DESC',
  'START_DATE_DESC',
  'TITLE_ROMAJI',
]);

const PLATFORM_LICENSE_MAP: Record<string, string[]> = {
  FREE_ALL: ['YouTube', 'Tubi TV', 'RetroCrush', 'Hoopla', 'CONtv'],
  YouTube: ['YouTube'],
  'Tubi TV': ['Tubi TV'],
  RetroCrush: ['RetroCrush'],
  Bilibili: ['Bilibili TV', 'Bilibili'],
  iQ: ['iQ'],
  Crunchyroll: ['Crunchyroll'],
  Netflix: ['Netflix'],
};

interface RawNyaaFeedEntry {
  title: string;
  link: string;
  guid: string;
  pubDate: string;
  seeders: number;
  leechers: number;
  downloads: number;
  infoHash: string;
  category: string;
  size: string;
  trusted: boolean;
  remake: boolean;
}

function decodeNyaaXmlEntities(raw: string): string {
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .trim();
}

function extractXmlTag(block: string, tag: string): string {
  const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = block.match(new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}>`, 'i'));
  return match ? decodeNyaaXmlEntities(match[1]) : '';
}

function parseNyaaRssXml(xml: string, maxItems = 75): RawNyaaFeedEntry[] {
  const items: RawNyaaFeedEntry[] = [];
  const itemMatches = xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi);
  for (const m of itemMatches) {
    const block = m[1];
    const title = extractXmlTag(block, 'title');
    if (!title) continue;
    items.push({
      title,
      link: extractXmlTag(block, 'link'),
      guid: extractXmlTag(block, 'guid'),
      pubDate: extractXmlTag(block, 'pubDate'),
      seeders: Number(extractXmlTag(block, 'nyaa:seeders')) || 0,
      leechers: Number(extractXmlTag(block, 'nyaa:leechers')) || 0,
      downloads: Number(extractXmlTag(block, 'nyaa:downloads')) || 0,
      infoHash: extractXmlTag(block, 'nyaa:infoHash'),
      category: extractXmlTag(block, 'nyaa:category') || 'Anime - English-translated',
      size: extractXmlTag(block, 'nyaa:size') || '—',
      trusted: extractXmlTag(block, 'nyaa:trusted').toLowerCase() === 'yes',
      remake: extractXmlTag(block, 'nyaa:remake').toLowerCase() === 'yes',
    });
    if (items.length >= maxItems) break;
  }
  return items;
}

function validateAppsScriptUrl(raw: string): string | null {
  try {
    const u = new URL(raw.trim());
    if (
      u.protocol === 'https:' &&
      (u.hostname === 'script.google.com' || u.hostname === 'script.googleusercontent.com')
    ) {
      return u.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function parseNyaaReleaseTitle(rawTitle: string) {
  let working = rawTitle.trim();

  let releaseGroup: string | null = null;
  const groupMatch = working.match(/^\[([^\]]{1,36})\]\s*/);
  if (groupMatch) {
    releaseGroup = groupMatch[1].trim();
    working = working.slice(groupMatch[0].length).trim();
  }

  const resMatch = rawTitle.match(/\b(2160p|4K|1080p|720p|480p)\b/i);
  const resolution = resMatch ? resMatch[1].toUpperCase().replace('P', 'p') : null;

  let videoCodec: string | null = null;
  if (/\b(HEVC|x265|H\.?265)\b/i.test(rawTitle)) videoCodec = 'HEVC';
  else if (/\b(AV1)\b/i.test(rawTitle)) videoCodec = 'AV1';
  else if (/\b(H\.?264|x264|AVC)\b/i.test(rawTitle)) videoCodec = 'H264';

  let audioType: 'English Dub' | 'Dual Audio' | 'Multi-Sub' | 'Sub' | null = null;
  if (/\b(English\s*Dub|ENG\s*Dub)\b/i.test(rawTitle)) audioType = 'English Dub';
  else if (/\b(Dual[\s._-]*Audio)\b/i.test(rawTitle)) audioType = 'Dual Audio';
  else if (/\b(M-?SUB|Multi[\s._-]*Sub(?:s|title)?)\b/i.test(rawTitle)) audioType = 'Multi-Sub';
  else audioType = 'Sub';

  let sourceTag: string | null = null;
  if (/\bCR\b/i.test(rawTitle)) sourceTag = 'Crunchyroll';
  else if (/\bHIDIVE\b/i.test(rawTitle)) sourceTag = 'HIDIVE';
  else if (/\b(NF|Netflix)\b/i.test(rawTitle)) sourceTag = 'Netflix';
  else if (/\b(AMZN|Amazon)\b/i.test(rawTitle)) sourceTag = 'Prime Video';
  else if (/\bWETV\b/i.test(rawTitle)) sourceTag = 'WeTV';
  else if (/\b(BD|Blu-?Ray|BDRip)\b/i.test(rawTitle)) sourceTag = 'Blu-ray';
  else if (/\bWEB-?DL|WEBRip\b/i.test(rawTitle)) sourceTag = 'WEB-DL';

  working = working
    .replace(/\.(mkv|mp4|avi)$/i, '')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(
      /\((?:[^)]*(?:1080p|720p|480p|2160p|HEVC|x265|x264|AAC|WEB|BD|Batch|Dub|Sub|;|\|)[^)]*)\)/gi,
      ' '
    )
    .replace(
      /\((?:JA|CA|JP|EN|US|FR|DE|ES|PT|IT|KR|CN|TW|END|FINAL|Uncensored|REPACK|v\d+)\)/gi,
      ' '
    )
    .replace(/\s+/g, ' ')
    .trim();

  let seasonNumber: number | null = null;
  let partNumber: number | null = null;
  let episodeNumber: number | null = null;
  let episodeLabel: string | null = null;

  const sxeMatch = working.match(
    /\s*[-–]?\s*S(\d{1,2})E(\d{1,4})(?:\s*[-–~]\s*E?(\d{1,4}))?(?:v\d+)?\b/i
  );
  if (sxeMatch && sxeMatch.index !== undefined) {
    seasonNumber = Number(sxeMatch[1]);
    episodeNumber = Number(sxeMatch[2]);
    episodeLabel = sxeMatch[3]
      ? `EP ${sxeMatch[2].padStart(2, '0')}–${sxeMatch[3].padStart(2, '0')}`
      : `EP ${sxeMatch[2].padStart(2, '0')}`;
    working = working.slice(0, sxeMatch.index).trim();
  } else if (/\b(Batch|Complete)\b/i.test(rawTitle)) {
    episodeLabel = 'Batch';
  } else {
    const dashEpMatch = working.match(
      /\s+[-–]\s+(\d{1,4}(?:\.\d)?)(?:v\d+)?(?:\s+(?:END|FINAL))?(?:\s|$)/i
    );
    if (dashEpMatch && dashEpMatch.index !== undefined) {
      episodeNumber = Number(dashEpMatch[1]);
      const epNum = dashEpMatch[1].includes('.')
        ? dashEpMatch[1]
        : dashEpMatch[1].padStart(2, '0');
      episodeLabel = `EP ${epNum}`;
      working = working.slice(0, dashEpMatch.index).trim();
    } else {
      const trailingEp = working.match(/\s+(?:Ep(?:isode)?\.?\s*)(\d{1,4}(?:\.\d)?)(?:v\d+)?$/i);
      if (trailingEp && trailingEp.index !== undefined) {
        episodeNumber = Number(trailingEp[1]);
        const epNum = trailingEp[1].includes('.')
          ? trailingEp[1]
          : trailingEp[1].padStart(2, '0');
        episodeLabel = `EP ${epNum}`;
        working = working.slice(0, trailingEp.index).trim();
      }
    }
  }

  const ROMAN_NUM: Record<string, number> = { II: 2, III: 3, IV: 4, V: 5 };
  const ORD_NUM: Record<string, number> = {
    '1st': 1,
    '2nd': 2,
    '3rd': 3,
    '4th': 4,
    '5th': 5,
    '6th': 6,
  };

  if (seasonNumber === null) {
    const explicitS = working.match(/\b(?:Season\s*(\d+)|(\d+)(?:st|nd|rd|th)\s+Season)\b/i);
    if (explicitS) {
      seasonNumber = Number(explicitS[1] || explicitS[2]);
    } else {
      const trailingRoman = working.match(/\s+(II|III|IV|V)$/);
      if (trailingRoman) {
        seasonNumber = ROMAN_NUM[trailingRoman[1]] ?? null;
      }
    }
  }

  const explicitPart = working.match(
    /\b(?:(?:Part|Cour)\s*(\d+|II|III|IV)|(\d+(?:st|nd|rd|th))\s+(?:Part|Cour))\b/i
  );
  if (explicitPart) {
    const rawP = explicitPart[1] || explicitPart[2];
    partNumber =
      ORD_NUM[rawP.toLowerCase()] ?? ROMAN_NUM[rawP.toUpperCase()] ?? (Number(rawP) || null);
  }

  const yearMatch = working.match(/\((20\d{2}|19\d{2})\)/);
  const yearHint = yearMatch ? Number(yearMatch[1]) : null;
  const animeTitle = working.replace(/[-–:\s]+$/, '').trim() || rawTitle;

  return {
    animeTitle,
    releaseGroup,
    seasonNumber,
    partNumber,
    yearHint,
    episodeNumber,
    episodeLabel,
    resolution,
    videoCodec,
    audioType,
    sourceTag,
  };
}

function extractSeriesStructure(
  englishTitle: string | null,
  romajiTitle: string,
  parsedSeason: number | null,
  parsedPart: number | null,
  prequelTitle?: string | null
) {
  const display = (englishTitle || romajiTitle || '').trim();
  const combined = `${englishTitle ?? ''} ${romajiTitle}`;

  const ROMAN_VAL: Record<string, number> = { II: 2, III: 3, IV: 4, V: 5 };
  const ORD_VAL: Record<string, number> = {
    '1st': 1,
    '2nd': 2,
    '3rd': 3,
    '4th': 4,
    '5th': 5,
    '6th': 6,
  };

  let seasonNum = parsedSeason;
  if (!seasonNum) {
    const sMatch = combined.match(/\b(?:Season\s*(\d+)|(\d+)(?:st|nd|rd|th)\s+Season)\b/i);
    if (sMatch) {
      seasonNum = Number(sMatch[1] || sMatch[2]);
    } else {
      const romanMatch = display.match(/\s+(II|III|IV|V)$/);
      if (romanMatch) seasonNum = ROMAN_VAL[romanMatch[1]] ?? null;
    }
  }

  let partNum = parsedPart;
  if (!partNum) {
    const pMatch = combined.match(
      /\b(?:(?:Part|Cour)\s*(\d+|II|III|IV)|(\d+(?:st|nd|rd|th))\s+(?:Part|Cour))\b/i
    );
    if (pMatch) {
      const rawP = pMatch[1] || pMatch[2];
      partNum =
        ORD_VAL[rawP.toLowerCase()] ?? ROMAN_VAL[rawP.toUpperCase()] ?? (Number(rawP) || null);
    }
  }

  let base = display
    .replace(
      /\s*[:\-–]?\s*(?:(?:The\s+)?Final\s+Season(?:\s*(?:Part|Cour)\s*(?:\d+|II|III|IV))?|Season\s+\d+(?:\s*(?:Part|Cour)\s*(?:\d+|II|III|IV))?|\d+(?:st|nd|rd|th)\s+Season(?:\s*(?:Part|Cour)\s*(?:\d+|II|III|IV))?|(?:\d+(?:st|nd|rd|th)\s+)?(?:Part|Cour)\s+(?:\d+|II|III|IV)|\d+(?:st|nd|rd|th)\s+(?:Part|Cour))\s*$/i,
      ''
    )
    .replace(/\s+(?:II|III|IV|V)$/, '')
    .replace(/[-–:\s]+$/, '')
    .trim();

  if (base === display && prequelTitle && parsedSeason && parsedSeason > 1) {
    const cleanedPrequel = prequelTitle
      .replace(
        /\s*[:\-–]?\s*(?:Season\s+\d+|\d+(?:st|nd|rd|th)\s+Season|(?:Part|Cour)\s+\d+|\d+(?:st|nd|rd|th)\s+(?:Part|Cour))\s*$/i,
        ''
      )
      .trim();
    if (cleanedPrequel && cleanedPrequel.length >= 3) {
      base = cleanedPrequel;
    }
  }

  const hasFinal = /\bFinal\s+Season\b/i.test(combined);
  const seasonLabel = hasFinal
    ? 'Final Season'
    : seasonNum && seasonNum > 1
      ? `Season ${seasonNum}`
      : 'Season 1';
  const partLabel = partNum && partNum > 1 ? `Part ${partNum}` : null;

  return {
    mainSeriesTitle: base || display,
    seasonLabel,
    partLabel,
    resolvedSeasonNum: seasonNum ?? 1,
  };
}

interface ResolvedReleaseSeries {
  anime: NonNullable<NewReleaseItem['anime']>;
  mainSeriesTitle: string;
  seasonLabel: string | null;
  partLabel: string | null;
  resolvedSeasonNum: number;
  streamingEpisodes: Array<{ title: string; thumbnail: string | null }>;
}

interface ReleaseMetaNode {
  id: number;
  idMal: number | null;
  format: string | null;
  status: string | null;
  seasonYear: number | null;
  averageScore: number | null;
  popularity: number | null;
  synonyms: string[] | null;
  title: { english: string | null; romaji: string; native: string | null };
  coverImage: { extraLarge: string | null; large: string | null; color: string | null } | null;
  bannerImage: string | null;
  studios?: { nodes?: Array<{ name: string }> };
  streamingEpisodes?: Array<{ title: string; thumbnail: string | null }>;
  relations?: {
    edges?: Array<{
      relationType: string;
      node: {
        id: number;
        format: string | null;
        title: { english: string | null; romaji: string };
      } | null;
    }>;
  };
}

function diceSimilarity(a: string, b: string): number {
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
    const count = bigrams.get(bg) ?? 0;
    if (count > 0) {
      bigrams.set(bg, count - 1);
      matches++;
    }
  }
  return (2 * matches) / (a.length - 1 + (b.length - 1));
}

function sanitizeAniListSearchString(rawTitle: string): string {
  return rawTitle
    .replace(/\s+(II|III|IV|V)$/, '')
    .replace(/\s*[-–]\s*$/, '')
    .trim();
}

function buildFallbackSearchString(rawTitle: string): string | null {
  const noSuffix = rawTitle
    .replace(
      /\s*[:\-–]?\s*(?:Season\s+\d+|\d+(?:st|nd|rd|th)\s+Season|(?:Part|Cour)\s+\d+|\d+(?:st|nd|rd|th)\s+(?:Part|Cour))\s*$/i,
      ''
    )
    .replace(/\(\d{4}\)/g, '')
    .replace(/\s+(II|III|IV|V)$/, '')
    .trim();

  if (noSuffix && noSuffix !== rawTitle && noSuffix.length >= 3) {
    return noSuffix;
  }

  const prefix = rawTitle.split(/[:\-–]/)[0]?.trim();
  if (prefix && prefix.length >= 4 && prefix !== rawTitle) {
    return prefix;
  }

  return null;
}

async function runAliasedAniListSearchBatch(
  searches: Array<{ alias: string; search: string }>
): Promise<Record<string, ReleaseMetaNode[]>> {
  if (searches.length === 0) return {};
  const out: Record<string, ReleaseMetaNode[]> = {};

  const MEDIA_FIELDS = `
    id
    idMal
    format
    status
    seasonYear
    averageScore
    popularity
    synonyms
    title { english romaji native }
    coverImage { extraLarge large color }
    bannerImage
    studios(isMain: true) { nodes { name } }
    streamingEpisodes { title thumbnail }
    relations {
      edges {
        relationType
        node {
          id
          format
          title { english romaji }
        }
      }
    }
  `;

  for (let i = 0; i < searches.length; i += 8) {
    const chunk = searches.slice(i, i + 8);
    const varDecls = chunk.map((_, idx) => `$q${idx}: String`).join(', ');
    const fields = chunk
      .map(
        (item, idx) => `
        ${item.alias}: Page(page: 1, perPage: 6) {
          media(type: ANIME, isAdult: false, search: $q${idx}, sort: SEARCH_MATCH) {
            ${MEDIA_FIELDS}
          }
        }`
      )
      .join('\n');

    const variables: Record<string, string> = {};
    chunk.forEach((item, idx) => {
      variables[`q${idx}`] = item.search;
    });

    const gql = `query BatchReleaseMeta(${varDecls}) { ${fields} }`;

    try {
      const data = await queryAniList<Record<string, { media: ReleaseMetaNode[] }>>(
        gql,
        variables
      );
      for (const item of chunk) {
        out[item.alias] = data[item.alias]?.media ?? [];
      }
    } catch {
      for (const item of chunk) {
        if (!out[item.alias]) out[item.alias] = [];
      }
    }

    if (i + 8 < searches.length) {
      await new Promise((r) => setTimeout(r, 150));
    }
  }

  return out;
}

function pickBestReleaseCandidate(
  candidates: ReleaseMetaNode[],
  animeTitle: string,
  seasonNumber: number | null,
  partNumber: number | null,
  yearHint: number | null
): ResolvedReleaseSeries | null {
  if (candidates.length === 0) return null;

  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const targetFull = norm(animeTitle);
  const targetBase = norm(
    animeTitle
      .replace(
        /\s*[:\-–]?\s*(?:Season\s+\d+|\d+(?:st|nd|rd|th)\s+Season|(?:Part|Cour)\s+\d+|\d+(?:st|nd|rd|th)\s+(?:Part|Cour))\s*$/i,
        ''
      )
      .replace(/\(\d{4}\)/g, '')
      .replace(/\s+(II|III|IV|V)$/, '')
  );

  const ranked = candidates.map((m) => {
    const enRaw = m.title.english || '';
    const roRaw = m.title.romaji || '';
    const allLabels = [enRaw, roRaw, ...(m.synonyms ?? [])].filter(Boolean);
    const normLabels = allLabels.map(norm);

    let score = 0;

    if (normLabels.some((l) => l === targetFull)) {
      score += 180;
    } else if (normLabels.some((l) => l === targetBase)) {
      score += 120;
    } else {
      let bestSim = 0;
      for (const lbl of normLabels) {
        const simFull = diceSimilarity(lbl, targetFull);
        const simBase = diceSimilarity(lbl, targetBase);
        const sim = Math.max(simFull, simBase);
        if (sim > bestSim) bestSim = sim;
      }
      if (bestSim >= 0.72) {
        score += Math.round(bestSim * 135);
      } else if (
        normLabels.some(
          (l) =>
            (targetBase.length >= 4 && (l.includes(targetBase) || targetBase.includes(l))) ||
            (targetFull.length >= 4 && (l.includes(targetFull) || targetFull.includes(l)))
        )
      ) {
        score += 65;
      }
    }

    const fullText = allLabels.join(' ');

    if (seasonNumber && seasonNumber > 1) {
      const romanMap: Record<number, string> = { 2: 'II', 3: 'III', 4: 'IV', 5: 'V' };
      const roman = romanMap[seasonNumber] ?? '';
      const seasonRegex = new RegExp(
        `\\b(season\\s*${seasonNumber}|${seasonNumber}(?:nd|rd|th)\\s+season${roman ? `|${roman}` : ''})\\b`,
        'i'
      );
      if (seasonRegex.test(fullText)) score += 95;
      else score -= 75;
    } else if (!seasonNumber && !/season|2nd|3rd|4th|\bII\b|\bIII\b/i.test(animeTitle)) {
      if (/\b(season\s*[2-9]|[2-9](?:nd|rd|th)\s+season)\b/i.test(`${enRaw} ${roRaw}`)) {
        score -= 55;
      }
    }

    if (partNumber && partNumber > 1) {
      const partRegex = new RegExp(
        `\\b((?:part|cour)\\s*${partNumber}|${partNumber}(?:nd|rd|th)\\s+(?:part|cour))\\b`,
        'i'
      );
      if (partRegex.test(fullText)) score += 95;
      else score -= 50;
    }

    if (yearHint && m.seasonYear) {
      if (m.seasonYear === yearHint) score += 120;
      else if (Math.abs(m.seasonYear - yearHint) > 1) score -= 70;
    }

    if (m.format === 'TV' || m.format === 'ONA' || m.format === 'TV_SHORT') score += 18;
    else if (m.format === 'SPECIAL' || m.format === 'MUSIC') score -= 35;

    if (m.status === 'RELEASING') score += 26;
    else if (m.seasonYear && m.seasonYear >= 2025) score += 12;

    score += Math.min(18, Math.log10((m.popularity ?? 0) + 1) * 2.5);
    return { m, score };
  });

  ranked.sort((a, b) => b.score - a.score);
  const best = ranked[0].m;

  const prequelEdge = best.relations?.edges?.find(
    (e) =>
      e.relationType === 'PREQUEL' &&
      e.node &&
      (e.node.format === 'TV' || e.node.format === 'ONA' || e.node.format === 'TV_SHORT')
  );
  const prequelTitle = prequelEdge?.node
    ? prequelEdge.node.title.english || prequelEdge.node.title.romaji
    : null;

  const structure = extractSeriesStructure(
    best.title.english,
    best.title.romaji,
    seasonNumber,
    partNumber,
    prequelTitle
  );

  return {
    anime: {
      id: best.id,
      title: best.title.english || best.title.romaji,
      romajiTitle: best.title.romaji,
      coverImage: best.coverImage?.extraLarge || best.coverImage?.large || null,
      bannerImage: best.bannerImage ?? null,
      coverColor: best.coverImage?.color ?? null,
      format: best.format ?? 'TV',
      averageScore: best.averageScore ?? null,
      seasonYear: best.seasonYear ?? null,
      studios: (best.studios?.nodes ?? []).map((s) => s.name),
    },
    mainSeriesTitle: structure.mainSeriesTitle,
    seasonLabel: structure.seasonLabel,
    partLabel: structure.partLabel,
    resolvedSeasonNum: structure.resolvedSeasonNum,
    streamingEpisodes: best.streamingEpisodes ?? [],
  };
}

async function resolveBatchReleaseAnimeMetadata(
  requests: Array<{
    key: string;
    animeTitle: string;
    seasonNumber: number | null;
    partNumber: number | null;
    yearHint: number | null;
  }>
): Promise<Map<string, ResolvedReleaseSeries | null>> {
  const resolvedMap = new Map<string, ResolvedReleaseSeries | null>();
  const uncached: Array<(typeof requests)[number] & { alias: string; cacheKey: string }> = [];

  requests.forEach((reqItem, idx) => {
    const cacheKey = `release_meta_v3:${reqItem.animeTitle.toLowerCase()}::s${reqItem.seasonNumber ?? 1}::p${reqItem.partNumber ?? 1}`;
    const cached = getCached<ResolvedReleaseSeries | null>(cacheKey);
    if (cached !== null || apiCache.has(cacheKey)) {
      resolvedMap.set(reqItem.key, cached);
    } else {
      uncached.push({ ...reqItem, alias: `q${idx}`, cacheKey });
    }
  });

  if (uncached.length === 0) return resolvedMap;

  const pass1Queries = uncached.map((item) => ({
    alias: item.alias,
    search: sanitizeAniListSearchString(item.animeTitle),
  }));
  const pass1Results = await runAliasedAniListSearchBatch(pass1Queries);

  const pass2Queries: Array<{ alias: string; search: string }> = [];
  for (const item of uncached) {
    const hits = pass1Results[item.alias] ?? [];
    if (hits.length === 0) {
      const fb = buildFallbackSearchString(item.animeTitle);
      if (fb) pass2Queries.push({ alias: item.alias, search: fb });
    }
  }
  const pass2Results =
    pass2Queries.length > 0 ? await runAliasedAniListSearchBatch(pass2Queries) : {};

  const pass3Queries: Array<{ alias: string; search: string }> = [];
  for (const item of uncached) {
    const p1 = pass1Results[item.alias]?.length ?? 0;
    const p2 = pass2Results[item.alias]?.length ?? 0;
    if (p1 === 0 && p2 === 0) {
      const anchor = item.animeTitle
        .replace(/[:\-–,].*$/, '')
        .trim()
        .split(/\s+/)[0]
        ?.trim();
      if (anchor && anchor.length >= 5) {
        pass3Queries.push({ alias: item.alias, search: anchor });
      }
    }
  }
  const pass3Results =
    pass3Queries.length > 0 ? await runAliasedAniListSearchBatch(pass3Queries) : {};

  for (const item of uncached) {
    const candidates =
      (pass1Results[item.alias]?.length ?? 0) > 0
        ? pass1Results[item.alias]
        : (pass2Results[item.alias]?.length ?? 0) > 0
          ? pass2Results[item.alias]
          : pass3Results[item.alias] ?? [];

    if (candidates.length === 0) {
      setCached(item.cacheKey, null, 2 * 60 * 1000);
      resolvedMap.set(item.key, null);
      continue;
    }

    const best = pickBestReleaseCandidate(
      candidates,
      item.animeTitle,
      item.seasonNumber,
      item.partNumber,
      item.yearHint
    );
    setCached(item.cacheKey, best, 12 * 60 * 60 * 1000);
    resolvedMap.set(item.key, best);
  }

  return resolvedMap;
}

interface AniZipEpisodeMapRecord {
  tmdbId: string | number | null;
  tvdbFanart: string | null;
  episodes: Record<
    number,
    {
      title: string | null;
      thumbnail: string | null;
    }
  >;
}

async function fetchAniZipEpisodeMap(anilistId: number): Promise<AniZipEpisodeMapRecord> {
  const cacheKey = `anizip_ep_map_v1:${anilistId}`;
  const cached = getCached<AniZipEpisodeMapRecord>(cacheKey);
  if (cached) return cached;

  const inflight = inflightAniZipEpisodeMap.get(cacheKey);
  if (inflight) return inflight;

  const promise = (async (): Promise<AniZipEpisodeMapRecord> => {
    const empty: AniZipEpisodeMapRecord = { tmdbId: null, tvdbFanart: null, episodes: {} };
    try {
      const res = await fetch(`https://api.ani.zip/mappings?anilist_id=${anilistId}`, {
        signal: AbortSignal.timeout(2800),
      });
      if (!res.ok) return setCached(cacheKey, empty, 30 * 60 * 1000);

      const data = (await res.json()) as {
        images?: Array<{ coverType?: string; url?: string }>;
        mappings?: { themoviedb_id?: string | number | null };
        episodes?: Record<
          string,
          {
            episode?: string;
            episodeNumber?: number;
            title?: { en?: string; 'x-jat'?: string; ja?: string };
            image?: string;
          }
        >;
      };

      const episodes: AniZipEpisodeMapRecord['episodes'] = {};
      if (data.episodes) {
        for (const [k, ep] of Object.entries(data.episodes)) {
          const epNum = ep.episodeNumber ?? (Number.isFinite(Number(k)) ? Number(k) : NaN);
          if (!Number.isFinite(epNum) || epNum <= 0) continue;
          const rawEpTitle = (ep.title?.en || ep.title?.['x-jat'] || ep.title?.ja || '').trim();
          const cleanedTitle =
            rawEpTitle && !/^Episode\s+\d+$/i.test(rawEpTitle) ? rawEpTitle : null;
          episodes[epNum] = {
            title: cleanedTitle,
            thumbnail: ep.image || null,
          };
        }
      }

      const tvdbFanart =
        data.images?.find((img) => img.coverType === 'Fanart' && typeof img.url === 'string')
          ?.url ?? null;

      return setCached(
        cacheKey,
        {
          tmdbId: data.mappings?.themoviedb_id ?? null,
          tvdbFanart,
          episodes,
        },
        6 * 60 * 60 * 1000
      );
    } catch {
      return setCached(cacheKey, empty, 15 * 60 * 1000);
    } finally {
      inflightAniZipEpisodeMap.delete(cacheKey);
    }
  })();

  inflightAniZipEpisodeMap.set(cacheKey, promise);
  return promise;
}

async function resolveEpisodeStillAndTitle(
  env: ApiEnv,
  series: ResolvedReleaseSeries,
  episodeNumber: number | null,
  allowNetworkEnrichment: boolean
): Promise<{
  episodeTitle: string | null;
  episodeThumbnail: string | null;
  isEpisodeStill: boolean;
}> {
  const azCacheKey = `anizip_ep_map_v1:${series.anime.id}`;
  const azMap = allowNetworkEnrichment
    ? await fetchAniZipEpisodeMap(series.anime.id)
    : getCached<AniZipEpisodeMapRecord>(azCacheKey) ?? {
        tmdbId: null,
        tvdbFanart: null,
        episodes: {},
      };

  let episodeTitle: string | null = null;
  let episodeThumbnail: string | null = null;
  let isEpisodeStill = false;

  if (episodeNumber !== null && Number.isFinite(episodeNumber)) {
    const azEp = azMap.episodes[episodeNumber];
    if (azEp) {
      if (azEp.title) episodeTitle = azEp.title;
      if (azEp.thumbnail) {
        episodeThumbnail = azEp.thumbnail;
        isEpisodeStill = true;
      }
    }

    if (!episodeThumbnail || !episodeTitle) {
      const matchedAl = series.streamingEpisodes.find(
        (se) => parseEpisodeNumberFromTitle(se.title) === episodeNumber
      );
      if (matchedAl) {
        if (!episodeThumbnail && matchedAl.thumbnail) {
          episodeThumbnail = matchedAl.thumbnail;
          isEpisodeStill = true;
        }
        if (!episodeTitle) {
          const stripped = matchedAl.title
            .replace(/^Episode\s+\d+(?:\.\d+)?\s*[-–:]\s*/i, '')
            .trim();
          if (stripped && !/^Episode\s+\d+$/i.test(stripped)) {
            episodeTitle = stripped;
          }
        }
      }
    }

    if (allowNetworkEnrichment && (!episodeThumbnail || !episodeTitle) && azMap.tmdbId) {
      const tmdbEp = await fetchTmdbJson<{ name?: string; still_path?: string | null }>(
        `/tv/${azMap.tmdbId}/season/${series.resolvedSeasonNum}/episode/${episodeNumber}?language=en-US`,
        env
      );
      if (tmdbEp) {
        if (!episodeThumbnail && tmdbEp.still_path) {
          episodeThumbnail = `https://image.tmdb.org/t/p/w780${tmdbEp.still_path}`;
          isEpisodeStill = true;
        }
        if (!episodeTitle && tmdbEp.name && !/^Episode\s+\d+$/i.test(tmdbEp.name)) {
          episodeTitle = tmdbEp.name;
        }
      }
    }
  }

  if (!episodeThumbnail) {
    episodeThumbnail =
      azMap.tvdbFanart || series.anime.bannerImage || series.anime.coverImage || null;
  }

  return { episodeTitle, episodeThumbnail, isEpisodeStill };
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
  studioName?: string
): Promise<string | null> {
  const known = STUDIO_OFFICIAL_PNG_MAP[studioId];
  if (known) return known.url;

  const searchName = (studioName || '').trim();
  if (!searchName) return null;

  const cacheKey = `studio_logo_url:${studioId}:${searchName.toLowerCase()}`;
  const cached = getCached<string | null>(cacheKey);
  if (cached !== null || apiCache.has(cacheKey)) return cached;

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
    return setCached(cacheKey, thumbUrl, 24 * 60 * 60 * 1000);
  } catch {
    return setCached(cacheKey, null, 15 * 60 * 1000);
  }
}

interface RawStudioNode {
  id: number;
  name: string;
  isAnimationStudio: boolean;
  favourites: number;
  siteUrl: string;
  media?: {
    nodes?: Array<{
      id: number;
      type: string;
      isAdult: boolean;
      title: { english: string | null; romaji: string };
      coverImage?: { large: string | null };
      averageScore: number | null;
      seasonYear: number | null;
      format: string | null;
    }>;
  };
}

function normalizeStudioNode(st: RawStudioNode): AniListStudioItem {
  return {
    id: st.id,
    name: st.name,
    favourites: st.favourites,
    isAnimationStudio: st.isAnimationStudio,
    siteUrl: st.siteUrl,
    logoUrl: `/api/studio-logo/${st.id}?name=${encodeURIComponent(st.name)}`,
    topMedia: (st.media?.nodes ?? [])
      .filter((m) => m.type === 'ANIME' && !m.isAdult)
      .map((m) => ({
        id: m.id,
        title: m.title.english || m.title.romaji,
        coverImage: m.coverImage?.large ?? null,
        averageScore: m.averageScore ?? null,
        seasonYear: m.seasonYear ?? null,
        format: m.format ?? null,
      })),
  };
}

async function fetchAniListStudiosRawPage(
  alPage: number,
  searchQuery?: string
): Promise<{
  hasNextPage: boolean;
  total: number;
  items: AniListStudioItem[];
}> {
  const cacheKey = `al_studio_raw_v1:${alPage}:${searchQuery?.toLowerCase() ?? ''}`;
  const cached = getCached<{
    hasNextPage: boolean;
    total: number;
    items: AniListStudioItem[];
  }>(cacheKey);
  if (cached) return cached;

  const query = `
    query TopStudios($page: Int, $perPage: Int, $search: String) {
      Page(page: $page, perPage: $perPage) {
        pageInfo {
          total
          hasNextPage
        }
        studios(sort: FAVOURITES_DESC, search: $search) {
          id
          name
          isAnimationStudio
          favourites
          siteUrl
          media(sort: POPULARITY_DESC, perPage: 4, isMain: true) {
            nodes {
              id
              type
              isAdult
              title {
                english
                romaji
              }
              coverImage {
                large
              }
              averageScore
              seasonYear
              format
            }
          }
        }
      }
    }
  `;

  const variables: Record<string, unknown> = {
    page: alPage,
    perPage: 25,
  };
  if (searchQuery) variables.search = searchQuery;

  const data = await queryAniList<{
    Page: {
      pageInfo: { total: number; hasNextPage: boolean };
      studios: RawStudioNode[];
    };
  }>(query, variables);

  const animItems = data.Page.studios
    .filter((st) => st.isAnimationStudio)
    .map(normalizeStudioNode);

  return setCached(
    cacheKey,
    {
      hasNextPage: Boolean(data.Page.pageInfo?.hasNextPage),
      total: data.Page.pageInfo?.total ?? animItems.length,
      items: animItems,
    },
    15 * 60 * 1000
  );
}

export function buildRobotsTxt(requestOrigin: string, env: ApiEnv = {}): string {
  const baseUrl = env.PUBLIC_SITE_URL?.trim().replace(/\/+$/, '') || requestOrigin;
  return [
    'User-agent: *',
    'Allow: /',
    'Disallow: /api/',
    `Sitemap: ${baseUrl}/sitemap.xml`,
  ].join('\n');
}

export function buildSitemapXml(requestOrigin: string, env: ApiEnv = {}): string {
  const baseUrl = env.PUBLIC_SITE_URL?.trim().replace(/\/+$/, '') || requestOrigin;
  const views = [
    '',
    '?view=releases',
    '?view=browse',
    '?view=calendar',
    '?view=studios',
    '?view=about',
    '?view=privacy',
    '?view=terms',
    '?view=dmca',
    '?view=contact',
  ];
  const urls = views
    .map(
      (suffix) =>
        `  <url><loc>${baseUrl}/${suffix}</loc><changefreq>${suffix === '' || suffix === '?view=releases' ? 'hourly' : 'weekly'}</changefreq></url>`
    )
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>`;
}

export async function handleApiRequest(
  request: Request,
  env: ApiEnv = {}
): Promise<Response> {
  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
      },
    });
  }

  const url = new URL(request.url);
  const pathname = url.pathname.replace(/\/+$/, '') || '/';
  const params = url.searchParams;

  // /api/health
  if (pathname === '/api/health') {
    return jsonResponse(
      {
        service: 'EnterXEra Anime × AniList Live Metadata API',
        upstream: ANILIST_ENDPOINT,
        status: 'operational',
        timestamp: new Date().toISOString(),
      },
      200,
      { 'Cache-Control': 'no-store' }
    );
  }

  // /api/home
  if (pathname === '/api/home') {
    const cacheKey = 'home_feed';
    const cached = getCached<HomeFeedResponse>(cacheKey);
    if (cached) return jsonResponse(cached);

    const query = `
      query HomeFeed {
        trending: Page(page: 1, perPage: 10) {
          media(type: ANIME, isAdult: false, sort: TRENDING_DESC) {
            ${SUMMARY_FIELDS}
          }
        }
        simulcasts: Page(page: 1, perPage: 16) {
          media(type: ANIME, isAdult: false, status: RELEASING, sort: POPULARITY_DESC) {
            ${SUMMARY_FIELDS}
          }
        }
        topRated: Page(page: 1, perPage: 16) {
          media(type: ANIME, isAdult: false, sort: SCORE_DESC) {
            ${SUMMARY_FIELDS}
          }
        }
        upcoming: Page(page: 1, perPage: 12) {
          media(type: ANIME, isAdult: false, status: NOT_YET_RELEASED, sort: POPULARITY_DESC) {
            ${SUMMARY_FIELDS}
          }
        }
      }
    `;

    try {
      const data = await queryAniList<{
        trending: { media: RawMediaNode[] };
        simulcasts: { media: RawMediaNode[] };
        topRated: { media: RawMediaNode[] };
        upcoming: { media: RawMediaNode[] };
      }>(query);

      const trendingBase = data.trending.media.map(normalizeSummary);
      const trendingArt = await Promise.allSettled(
        trendingBase.map((item) =>
          fetchAniZipEnrichment(
            env,
            item.id,
            false,
            item.title,
            item.format,
            item.romajiTitle,
            true
          )
        )
      );
      const trending = trendingBase.map((item, idx) => {
        const resArt = trendingArt[idx];
        const art = resArt.status === 'fulfilled' ? resArt.value : null;
        return {
          ...item,
          titleLogo: art?.titleLogo ?? null,
          bannerImage: art?.heroBackdrop || item.bannerImage,
          bannerSrcSet: art?.bannerSrcSet ?? null,
          heroPoster: art?.heroPoster || item.coverImage,
        };
      });

      const payload: HomeFeedResponse = {
        trending,
        simulcasts: data.simulcasts.media.map(normalizeSummary),
        topRated: data.topRated.media.map(normalizeSummary),
        upcoming: data.upcoming.media.map(normalizeSummary),
        source: 'EnterXEra Live Anime Feed',
      };

      return jsonResponse(setCached(cacheKey, payload));
    } catch (err) {
      return jsonResponse(
        { error: err instanceof Error ? err.message : 'Failed to fetch AniList home feed' },
        502,
        { 'Cache-Control': 'no-store' }
      );
    }
  }

  // /api/anime
  if (pathname === '/api/anime') {
    const q = (params.get('q') ?? '').trim();
    const formatRaw = (params.get('format') ?? '').trim();
    const genreRaw = (params.get('genre') ?? '').trim();
    const platformRaw = (params.get('platform') ?? '').trim();
    const sortRaw = (params.get('sort') ?? 'POPULARITY_DESC').trim();
    const page = Math.max(1, Math.min(50, Number(params.get('page')) || 1));
    const perPage = Math.max(1, Math.min(30, Number(params.get('perPage')) || 20));

    const format = ALLOWED_FORMATS.has(formatRaw) ? formatRaw : undefined;
    const genre = genreRaw && genreRaw !== 'All Genres' ? genreRaw : undefined;
    const licensedBy = PLATFORM_LICENSE_MAP[platformRaw];
    const sort = ALLOWED_SORTS.has(sortRaw) ? sortRaw : 'POPULARITY_DESC';

    const cacheKey = `anime:${q}:${format ?? ''}:${genre ?? ''}:${platformRaw}:${sort}:${page}:${perPage}`;
    const cached = getCached<CatalogPageResponse>(cacheKey);
    if (cached) return jsonResponse(cached);

    const query = `
      query BrowseAnime(
        $page: Int,
        $perPage: Int,
        $search: String,
        $format: MediaFormat,
        $genre: String,
        $licensedBy: [String],
        $sort: [MediaSort]
      ) {
        Page(page: $page, perPage: $perPage) {
          pageInfo {
            total
            currentPage
            lastPage
            hasNextPage
          }
          media(
            type: ANIME,
            isAdult: false,
            search: $search,
            format: $format,
            genre: $genre,
            licensedBy_in: $licensedBy,
            sort: $sort
          ) {
            ${SUMMARY_FIELDS}
          }
        }
      }
    `;

    try {
      const variables: Record<string, unknown> = {
        page,
        perPage,
        sort: [sort],
      };
      if (q) variables.search = q;
      if (format) variables.format = format;
      if (genre) variables.genre = genre;
      if (licensedBy) variables.licensedBy = licensedBy;

      const data = await queryAniList<{
        Page: {
          pageInfo: CatalogPageResponse['pageInfo'];
          media: RawMediaNode[];
        };
      }>(query, variables);

      const payload: CatalogPageResponse = {
        pageInfo: data.Page.pageInfo,
        items: data.Page.media.map(normalizeSummary),
      };

      return jsonResponse(setCached(cacheKey, payload));
    } catch (err) {
      return jsonResponse(
        { error: err instanceof Error ? err.message : 'Failed to query AniList catalog' },
        502,
        { 'Cache-Control': 'no-store' }
      );
    }
  }

  // /api/search
  if (pathname === '/api/search') {
    const q = (params.get('q') ?? '').trim();
    const hasTmdbCreds = Boolean(
      env.TMDB_READ_ACCESS_TOKEN?.trim() || env.TMDB_API_KEY?.trim()
    );

    if (q.length < 2) {
      const empty: GlobalSearchResponse = {
        query: q,
        source: hasTmdbCreds ? 'tmdb' : 'anilist',
        items: [],
      };
      return jsonResponse(empty);
    }

    const cacheKey = `global_search:${hasTmdbCreds ? 'tmdb' : 'al'}:${q.toLowerCase()}`;
    const cached = getCached<GlobalSearchResponse>(cacheKey);
    if (cached) return jsonResponse(cached);

    interface TmdbMultiSearchItem {
      id: number;
      name?: string;
      title?: string;
      original_name?: string;
      original_title?: string;
      original_language?: string;
      origin_country?: string[];
      genre_ids?: number[];
      poster_path?: string | null;
      first_air_date?: string;
      release_date?: string;
      vote_average?: number;
      vote_count?: number;
      popularity?: number;
      overview?: string;
    }

    const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
    const target = norm(q);

    if (hasTmdbCreds) {
      try {
        const [tvRes, movieRes] = await Promise.all([
          fetchTmdbJson<{ results?: TmdbMultiSearchItem[] }>(
            `/search/tv?query=${encodeURIComponent(q)}&include_adult=false&language=en-US&page=1`,
            env
          ),
          fetchTmdbJson<{ results?: TmdbMultiSearchItem[] }>(
            `/search/movie?query=${encodeURIComponent(q)}&include_adult=false&language=en-US&page=1`,
            env
          ),
        ]);

        if (tvRes || movieRes) {
          const combined: Array<{ item: TmdbMultiSearchItem; mediaType: 'TV' | 'MOVIE' }> = [
            ...(tvRes?.results ?? []).map((item) => ({ item, mediaType: 'TV' as const })),
            ...(movieRes?.results ?? []).map((item) => ({ item, mediaType: 'MOVIE' as const })),
          ];

          const isAnim = (r: TmdbMultiSearchItem) => Boolean(r.genre_ids?.includes(16));
          const isJp = (r: TmdbMultiSearchItem) =>
            r.original_language === 'ja' || Boolean(r.origin_country?.includes('JP'));

          const strictAnime = combined.filter(({ item }) => isAnim(item) && isJp(item));
          const pool =
            strictAnime.length >= 3
              ? strictAnime
              : combined.filter(({ item }) => isAnim(item));

          const scored = pool.map(({ item, mediaType }) => {
            const title = (item.name || item.title || '').trim();
            const originalTitle = (item.original_name || item.original_title || '').trim();
            const nTitle = norm(title);
            const nOrig = norm(originalTitle);
            const exact = nTitle === target || nOrig === target ? 100 : 0;
            const prefix = nTitle.startsWith(target) || nOrig.startsWith(target) ? 50 : 0;
            const jpBonus = isJp(item) ? 40 : 0;
            const popScore = Math.min(25, Math.log10((item.popularity ?? 0) + 1) * 8);
            return {
              item,
              mediaType,
              rank: exact + prefix + jpBonus + popScore,
            };
          });

          scored.sort((a, b) => b.rank - a.rank);

          const items: GlobalSearchSuggestion[] = scored.slice(0, 8).map(({ item, mediaType }) => {
            const title = item.name || item.title || 'Untitled';
            const originalTitle = item.original_name || item.original_title || null;
            const dateStr = item.first_air_date || item.release_date || '';
            const yearMatch = dateStr.match(/^(\d{4})/);
            return {
              id: `tmdb:${mediaType}:${item.id}`,
              tmdbId: item.id,
              anilistId: null,
              mediaType,
              title,
              originalTitle: originalTitle && originalTitle !== title ? originalTitle : null,
              releaseYear: yearMatch ? Number(yearMatch[1]) : null,
              posterImage: item.poster_path
                ? `https://image.tmdb.org/t/p/w185${item.poster_path}`
                : null,
              score:
                item.vote_average && (item.vote_count ?? 0) > 0
                  ? Math.round(item.vote_average * 10)
                  : null,
              overview: item.overview?.trim() || null,
              source: 'tmdb',
            };
          });

          const payload: GlobalSearchResponse = { query: q, source: 'tmdb', items };
          return jsonResponse(setCached(cacheKey, payload, 2 * 60 * 1000));
        }
      } catch {
        // Fall through to AniList search
      }
    }

    const gql = `
      query GlobalSearch($search: String) {
        Page(page: 1, perPage: 8) {
          media(type: ANIME, isAdult: false, search: $search, sort: SEARCH_MATCH) {
            ${SUMMARY_FIELDS}
          }
        }
      }
    `;

    try {
      const data = await queryAniList<{ Page: { media: RawMediaNode[] } }>(gql, { search: q });
      const items: GlobalSearchSuggestion[] = data.Page.media.map((m) => {
        const summary = normalizeSummary(m);
        return {
          id: `anilist:${summary.id}`,
          tmdbId: null,
          anilistId: summary.id,
          mediaType: summary.format === 'MOVIE' ? 'MOVIE' : 'TV',
          title: summary.title,
          originalTitle:
            summary.romajiTitle && summary.romajiTitle !== summary.title
              ? summary.romajiTitle
              : null,
          releaseYear: summary.seasonYear,
          posterImage: summary.coverImage,
          score: summary.averageScore,
          overview: summary.description,
          source: 'anilist',
        };
      });

      const payload: GlobalSearchResponse = { query: q, source: 'anilist', items };
      return jsonResponse(setCached(cacheKey, payload, 2 * 60 * 1000));
    } catch (err) {
      return jsonResponse(
        { error: err instanceof Error ? err.message : 'Failed to search anime titles' },
        502,
        { 'Cache-Control': 'no-store' }
      );
    }
  }

  // /api/search/resolve
  if (pathname === '/api/search/resolve') {
    const title = (params.get('title') ?? '').trim();
    const originalTitle = (params.get('originalTitle') ?? '').trim();
    const mediaType = params.get('mediaType') === 'MOVIE' ? 'MOVIE' : 'TV';
    const yearRaw = Number(params.get('year'));
    const targetYear = Number.isInteger(yearRaw) && yearRaw > 1950 ? yearRaw : null;

    if (!title && !originalTitle) {
      return jsonResponse({ error: 'Missing title to resolve' }, 400);
    }

    const cacheKey = `resolve_al:${mediaType}:${title.toLowerCase()}:${originalTitle.toLowerCase()}:${targetYear ?? ''}`;
    const cached = getCached<{ anilistId: number }>(cacheKey);
    if (cached) return jsonResponse(cached);

    const gql = `
      query ResolveAnime($search: String) {
        Page(page: 1, perPage: 8) {
          media(type: ANIME, isAdult: false, search: $search, sort: SEARCH_MATCH) {
            id
            format
            seasonYear
            popularity
            title {
              english
              romaji
              native
            }
          }
        }
      }
    `;

    interface ResolveCandidate {
      id: number;
      format: string | null;
      seasonYear: number | null;
      popularity: number | null;
      title: { english: string | null; romaji: string; native: string | null };
    }

    const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

    try {
      const candidates: ResolveCandidate[] = [];
      for (const q of [title, originalTitle]) {
        if (!q) continue;
        const data = await queryAniList<{ Page: { media: ResolveCandidate[] } }>(gql, {
          search: q,
        });
        for (const item of data.Page.media) {
          if (!candidates.some((c) => c.id === item.id)) candidates.push(item);
        }
        if (candidates.length >= 6) break;
      }

      if (candidates.length === 0) {
        return jsonResponse({ error: 'No matching anime entry found' }, 404);
      }

      const targetEn = norm(title);
      const targetOrig = norm(originalTitle);

      const ranked = candidates.map((c) => {
        const names = [c.title.english, c.title.romaji, c.title.native]
          .filter((n): n is string => Boolean(n))
          .map(norm);
        const exactMatch = names.some(
          (n) => (targetEn && n === targetEn) || (targetOrig && n === targetOrig)
        )
          ? 120
          : 0;
        const partialMatch = names.some(
          (n) =>
            (targetEn && (n.includes(targetEn) || targetEn.includes(n))) ||
            (targetOrig && (n.includes(targetOrig) || targetOrig.includes(n)))
        )
          ? 40
          : 0;
        const formatMatch =
          mediaType === 'MOVIE'
            ? c.format === 'MOVIE'
              ? 35
              : -15
            : c.format !== 'MOVIE'
              ? 25
              : -10;
        const yearMatch =
          targetYear && c.seasonYear
            ? c.seasonYear === targetYear
              ? 30
              : Math.abs(c.seasonYear - targetYear) <= 1
                ? 12
                : 0
            : 0;
        const pop = Math.min(15, Math.log10((c.popularity ?? 0) + 1) * 2);
        return { id: c.id, score: exactMatch + partialMatch + formatMatch + yearMatch + pop };
      });

      ranked.sort((a, b) => b.score - a.score);
      const resolved = setCached(cacheKey, { anilistId: ranked[0].id }, 6 * 60 * 60 * 1000);
      return jsonResponse(resolved);
    } catch (err) {
      return jsonResponse(
        { error: err instanceof Error ? err.message : 'Failed to resolve anime entry' },
        502,
        { 'Cache-Control': 'no-store' }
      );
    }
  }

  // /api/releases
  if (pathname === '/api/releases') {
    const rawCat = (params.get('c') ?? '').trim();
    const category = /^\d+_\d+$/.test(rawCat) ? rawCat : '1_2';
    const rawFilter = (params.get('f') ?? '').trim();
    const filter = /^[012]$/.test(rawFilter) ? rawFilter : '0';
    const rawUploaderParam = params.get('u');
    const rawUploader = rawUploaderParam !== null ? rawUploaderParam.trim() : undefined;

    let uploader: string | null = 'Erai-raws';
    if (rawUploader !== undefined) {
      if (rawUploader === '' || rawUploader.toLowerCase() === 'all') {
        uploader = null;
      } else if (/^[a-zA-Z0-9._-]{1,40}$/.test(rawUploader)) {
        uploader = rawUploader;
      } else {
        return jsonResponse({ error: 'Invalid uploader handle' }, 400, {
          'Cache-Control': 'no-store',
        });
      }
    }

    const parsedLimit = Number(params.get('limit'));
    const limit =
      Number.isFinite(parsedLimit) && parsedLimit > 0
        ? Math.min(75, Math.max(1, Math.trunc(parsedLimit)))
        : 75;
    const forceRefresh = params.get('refresh') === '1';

    const queryScriptRaw = (params.get('scriptUrl') ?? '').trim();
    const envScriptRaw = env.NYAA_APPS_SCRIPT_URL?.trim() || '';
    const activeScriptUrl = queryScriptRaw
      ? validateAppsScriptUrl(queryScriptRaw)
      : envScriptRaw
        ? validateAppsScriptUrl(envScriptRaw)
        : null;

    if (queryScriptRaw && !activeScriptUrl) {
      return jsonResponse(
        { error: 'Apps Script URL must be a valid https://script.google.com/... Web App URL' },
        400,
        { 'Cache-Control': 'no-store' }
      );
    }

    const cacheKey = `nyaa_releases_v2:${activeScriptUrl ?? 'direct'}:${uploader ?? 'all'}:${category}:${filter}:${limit}`;
    if (!forceRefresh) {
      const cached = getCached<NewReleasesResponse>(cacheKey);
      if (cached) {
        return jsonResponse(cached, 200, {
          'Cache-Control': 'no-store, no-cache, must-revalidate',
        });
      }
    }

    try {
      let rawEntries: RawNyaaFeedEntry[] = [];
      let via: 'apps-script' | 'nyaa-direct' = 'nyaa-direct';

      if (activeScriptUrl) {
        const targetUrl = new URL(activeScriptUrl);
        targetUrl.searchParams.set('c', category);
        targetUrl.searchParams.set('f', filter);
        if (uploader) targetUrl.searchParams.set('u', uploader);
        targetUrl.searchParams.set('format', 'json');

        const scriptRes = await fetch(targetUrl.toString(), {
          redirect: 'follow',
          headers: { Accept: 'application/json, application/xml, text/xml' },
          signal: AbortSignal.timeout(10000),
        });

        if (!scriptRes.ok) {
          throw new Error(`Apps Script relay returned HTTP ${scriptRes.status}`);
        }

        const bodyText = await scriptRes.text();
        const trimmedBody = bodyText.trim();
        if (trimmedBody.startsWith('{') || trimmedBody.startsWith('[')) {
          const parsedJson = JSON.parse(trimmedBody) as
            | { items?: Partial<RawNyaaFeedEntry>[] }
            | Partial<RawNyaaFeedEntry>[];
          const list = Array.isArray(parsedJson) ? parsedJson : parsedJson.items ?? [];
          rawEntries = list
            .filter((item): item is Partial<RawNyaaFeedEntry> & { title: string } =>
              Boolean(item && typeof item.title === 'string' && item.title.trim())
            )
            .slice(0, limit)
            .map((item) => ({
              title: item.title.trim(),
              link: String(item.link || ''),
              guid: String(item.guid || item.link || ''),
              pubDate: String(item.pubDate || ''),
              seeders: Number(item.seeders) || 0,
              leechers: Number(item.leechers) || 0,
              downloads: Number(item.downloads) || 0,
              infoHash: String(item.infoHash || ''),
              category: String(item.category || 'Anime - English-translated'),
              size: String(item.size || '—'),
              trusted: Boolean(item.trusted),
              remake: Boolean(item.remake),
            }));
        } else if (
          trimmedBody.toLowerCase().startsWith('<!doctype') ||
          trimmedBody.toLowerCase().startsWith('<html')
        ) {
          throw new Error(
            'Apps Script URL returned an HTML page instead of RSS/JSON. Check that Web App access is set to "Anyone".'
          );
        } else {
          rawEntries = parseNyaaRssXml(bodyText, limit);
        }
        via = 'apps-script';
      } else {
        const uploaderParam = uploader ? `&u=${encodeURIComponent(uploader)}` : '';
        const rssUrl = `https://nyaa.si/?page=rss&c=${encodeURIComponent(category)}&f=${encodeURIComponent(filter)}${uploaderParam}`;
        const rssRes = await fetch(rssUrl, {
          headers: {
            Accept: 'application/xml, text/xml',
            'User-Agent': 'EnterXEra-Anime-RSS-Tracker/1.0',
          },
          signal: AbortSignal.timeout(8000),
        });
        if (!rssRes.ok) {
          throw new Error(`Nyaa RSS returned HTTP ${rssRes.status}`);
        }
        const xml = await rssRes.text();
        rawEntries = parseNyaaRssXml(xml, limit);
        via = 'nyaa-direct';
      }

      const dedupedRaw = new Map<
        string,
        {
          entry: RawNyaaFeedEntry;
          parsed: ReturnType<typeof parseNyaaReleaseTitle>;
          publishedAt: number;
        }
      >();

      for (const entry of rawEntries.slice(0, limit)) {
        const parsed = parseNyaaReleaseTitle(entry.title);
        const publishedAt = entry.pubDate ? Date.parse(entry.pubDate) || Date.now() : Date.now();
        const epDedupKey = [
          parsed.animeTitle.toLowerCase().replace(/[^a-z0-9]/g, ''),
          `s${parsed.seasonNumber ?? 1}`,
          `p${parsed.partNumber ?? 1}`,
          parsed.episodeLabel ?? entry.title.toLowerCase(),
        ].join('::');

        const existing = dedupedRaw.get(epDedupKey);
        if (!existing || publishedAt < existing.publishedAt) {
          dedupedRaw.set(epDedupKey, { entry, parsed, publishedAt });
        }
      }

      const uniqueEpisodes = [...dedupedRaw.values()];
      const seriesRequests = new Map<
        string,
        {
          key: string;
          animeTitle: string;
          seasonNumber: number | null;
          partNumber: number | null;
          yearHint: number | null;
        }
      >();

      for (const { parsed } of uniqueEpisodes) {
        const sKey = `${parsed.animeTitle.toLowerCase()}::s${parsed.seasonNumber ?? 1}::p${parsed.partNumber ?? 1}`;
        if (!seriesRequests.has(sKey)) {
          seriesRequests.set(sKey, {
            key: sKey,
            animeTitle: parsed.animeTitle,
            seasonNumber: parsed.seasonNumber,
            partNumber: parsed.partNumber,
            yearHint: parsed.yearHint,
          });
        }
      }

      const seriesMap = await resolveBatchReleaseAnimeMetadata([...seriesRequests.values()]);

      // Keep cold-cache network enrichments well within edge worker subrequest quotas
      const enrichedSeriesBudget = new Set<number>();
      const episodeEnrichments = await Promise.all(
        uniqueEpisodes.map(async ({ parsed }) => {
          const sKey = `${parsed.animeTitle.toLowerCase()}::s${parsed.seasonNumber ?? 1}::p${parsed.partNumber ?? 1}`;
          const series = seriesMap.get(sKey) ?? null;
          if (!series) {
            return { episodeTitle: null, episodeThumbnail: null, isEpisodeStill: false };
          }
          const alreadyCached = Boolean(getCached(`anizip_ep_map_v1:${series.anime.id}`));
          let allowFetch = alreadyCached;
          if (!allowFetch && enrichedSeriesBudget.size < 16) {
            enrichedSeriesBudget.add(series.anime.id);
            allowFetch = true;
          } else if (enrichedSeriesBudget.has(series.anime.id)) {
            allowFetch = true;
          }
          return resolveEpisodeStillAndTitle(env, series, parsed.episodeNumber, allowFetch);
        })
      );

      const finalDeduped = new Map<string, NewReleaseItem>();

      uniqueEpisodes.forEach(({ entry, parsed, publishedAt }, idx) => {
        const sKey = `${parsed.animeTitle.toLowerCase()}::s${parsed.seasonNumber ?? 1}::p${parsed.partNumber ?? 1}`;
        const series = seriesMap.get(sKey) ?? null;
        const epMeta = episodeEnrichments[idx];
        const fallbackStruct = extractSeriesStructure(
          parsed.animeTitle,
          parsed.animeTitle,
          parsed.seasonNumber,
          parsed.partNumber
        );

        const item: NewReleaseItem = {
          id: entry.infoHash || entry.guid || `${publishedAt}-${idx}`,
          rawTitle: entry.title,
          animeTitle: parsed.animeTitle,
          mainSeriesTitle: series?.mainSeriesTitle ?? fallbackStruct.mainSeriesTitle,
          releaseGroup: parsed.releaseGroup,
          seasonNumber: parsed.seasonNumber ?? series?.resolvedSeasonNum ?? null,
          partNumber: parsed.partNumber,
          seasonLabel: series?.seasonLabel ?? fallbackStruct.seasonLabel,
          partLabel: series?.partLabel ?? fallbackStruct.partLabel,
          episodeNumber: parsed.episodeNumber,
          episodeLabel: parsed.episodeLabel,
          episodeTitle: epMeta.episodeTitle,
          episodeThumbnail: epMeta.episodeThumbnail,
          isEpisodeStill: epMeta.isEpisodeStill,
          resolution: parsed.resolution,
          videoCodec: parsed.videoCodec,
          audioType: parsed.audioType,
          sourceTag: parsed.sourceTag,
          pubDate: entry.pubDate,
          publishedAt,
          category: entry.category,
          anime: series?.anime ?? null,
        };

        const postKey = series
          ? `al:${series.anime.id}::${parsed.episodeLabel ?? item.id}`
          : `raw:${parsed.animeTitle.toLowerCase().replace(/[^a-z0-9]/g, '')}::${parsed.episodeLabel ?? item.id}`;

        const prev = finalDeduped.get(postKey);
        if (!prev) {
          finalDeduped.set(postKey, item);
        } else if (item.publishedAt < prev.publishedAt) {
          finalDeduped.set(postKey, {
            ...prev,
            publishedAt: item.publishedAt,
            pubDate: item.pubDate,
          });
        }
      });

      const items = [...finalDeduped.values()].sort((a, b) => b.publishedAt - a.publishedAt);

      const payload: NewReleasesResponse = {
        via,
        scriptConfigured: Boolean(activeScriptUrl),
        uploader,
        totalFetched: rawEntries.length,
        updatedAt: new Date().toISOString(),
        items,
      };

      return jsonResponse(setCached(cacheKey, payload, 2 * 60 * 1000), 200, {
        'Cache-Control': 'no-store, no-cache, must-revalidate',
      });
    } catch (err) {
      return jsonResponse(
        { error: err instanceof Error ? err.message : 'Failed to fetch Nyaa RSS releases' },
        502,
        { 'Cache-Control': 'no-store, no-cache, must-revalidate' }
      );
    }
  }

  // /api/anime/:id/watch-order
  const watchOrderMatch = pathname.match(/^\/api\/anime\/(\d+)\/watch-order$/);
  if (watchOrderMatch) {
    const mediaId = Number(watchOrderMatch[1]);
    if (!Number.isInteger(mediaId) || mediaId <= 0) {
      return jsonResponse({ error: 'Invalid AniList media ID' }, 400);
    }

    const cacheKey = `watch_order_v1:${mediaId}`;
    const cached = getCached<WatchOrderResponse>(cacheKey);
    if (cached) return jsonResponse(cached);

    try {
      const watchOrder = await resolveWatchOrder(mediaId, queryAniList);
      return jsonResponse(setCached(cacheKey, watchOrder, 6 * 60 * 60 * 1000));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to resolve franchise watch order';
      const status = msg === 'Anime series not found' ? 404 : 502;
      return jsonResponse({ error: msg }, status, { 'Cache-Control': 'no-store' });
    }
  }

  // /api/anime/:id/episodes
  const episodesMatch = pathname.match(/^\/api\/anime\/(\d+)\/episodes$/);
  if (episodesMatch) {
    const mediaId = Number(episodesMatch[1]);
    if (!Number.isInteger(mediaId) || mediaId <= 0) {
      return jsonResponse({ error: 'Invalid AniList media ID' }, 400);
    }

    const cacheKey = `season_eps:${mediaId}`;
    const cached = getCached<SeasonEpisodesResponse>(cacheKey);
    if (cached) return jsonResponse(cached);

    const query = `
      query SeasonEpisodes($id: Int!) {
        Media(id: $id, type: ANIME, isAdult: false) {
          id
          title {
            english
            romaji
          }
          format
          status
          episodes
          duration
          siteUrl
          streamingEpisodes {
            title
            thumbnail
            url
            site
          }
          externalLinks {
            id
            url
            site
            type
            language
            color
            icon
          }
        }
      }
    `;

    try {
      interface RawSeasonEpsNode {
        id: number;
        title: { english: string | null; romaji: string };
        format: string | null;
        status: string | null;
        episodes: number | null;
        duration: number | null;
        siteUrl: string;
        streamingEpisodes?: Array<{
          title: string;
          thumbnail: string | null;
          url: string;
          site: string;
        }>;
        externalLinks?: RawExternalLink[];
      }

      const data = await queryAniList<{ Media: RawSeasonEpsNode | null }>(query, { id: mediaId });

      if (!data.Media) {
        return jsonResponse({ error: 'Anime season not found' }, 404);
      }

      const m = data.Media;
      const resolvedTitle = m.title.english || m.title.romaji;
      const [enrichment, seasonProviders] = await Promise.all([
        fetchAniZipEnrichment(env, mediaId, true, resolvedTitle, m.format ?? 'TV', m.title.romaji),
        resolveStreamingProviders(m.externalLinks ?? []),
      ]);
      const resolved = resolveAccurateEpisodes(
        m.streamingEpisodes ?? [],
        enrichment.episodes,
        m.duration ?? null,
        m.episodes ?? null
      );
      const episodesWithInSite = attachInSiteEpisodeStreams(
        resolved.episodes,
        seasonProviders,
        m.duration ?? null,
        resolvedTitle
      );

      const payload: SeasonEpisodesResponse = {
        id: m.id,
        title: resolvedTitle,
        titleLogo: enrichment.titleLogo,
        format: m.format ?? 'TV',
        status: m.status ?? 'UNKNOWN',
        episodesCount: m.episodes ?? null,
        duration: m.duration ?? null,
        sourceLabel: resolved.sourceLabel,
        siteUrl: m.siteUrl,
        episodes: episodesWithInSite,
      };

      return jsonResponse(setCached(cacheKey, payload));
    } catch (err) {
      return jsonResponse(
        { error: err instanceof Error ? err.message : 'Failed to fetch season episodes' },
        502,
        { 'Cache-Control': 'no-store' }
      );
    }
  }

  // /api/anime/:id
  const detailMatch = pathname.match(/^\/api\/anime\/(\d+)$/);
  if (detailMatch) {
    const mediaId = Number(detailMatch[1]);
    if (!Number.isInteger(mediaId) || mediaId <= 0) {
      return jsonResponse({ error: 'Invalid AniList media ID' }, 400);
    }

    const cacheKey = `detail:${mediaId}`;
    const cached = getCached<AnimeDetail>(cacheKey);
    if (cached) return jsonResponse(cached);

    const query = `
      query AnimeDetail($id: Int!) {
        Media(id: $id, type: ANIME, isAdult: false) {
          ${SUMMARY_FIELDS}
          tags {
            name
            rank
            isMediaSpoiler
          }
          trailer {
            id
            site
            thumbnail
          }
          staff(perPage: 12, sort: RELEVANCE) {
            edges {
              role
              node {
                id
                name {
                  full
                  native
                }
              }
            }
          }
          characters(perPage: 12, sort: ROLE) {
            edges {
              role
              node {
                id
                name {
                  full
                  native
                }
                image {
                  medium
                }
              }
              voiceActors(language: JAPANESE, sort: RELEVANCE) {
                id
                name {
                  full
                  native
                }
                image {
                  medium
                }
              }
            }
          }
          relations {
            edges {
              relationType
              node {
                id
                type
                isAdult
                title {
                  english
                  romaji
                }
                format
                episodes
                coverImage {
                  large
                }
              }
            }
          }
          streamingEpisodes {
            title
            thumbnail
            url
            site
          }
          externalLinks {
            id
            url
            site
            type
            language
            color
            icon
          }
          recommendations(perPage: 12, sort: RATING_DESC) {
            nodes {
              mediaRecommendation {
                ${SUMMARY_FIELDS}
              }
            }
          }
        }
      }
    `;

    try {
      interface RawDetailNode extends RawMediaNode {
        tags?: Array<{ name: string; rank: number; isMediaSpoiler: boolean }>;
        trailer?: { id: string; site: string; thumbnail: string | null } | null;
        staff?: {
          edges?: Array<{
            role: string;
            node: { id: number; name: { full: string; native: string | null } };
          }>;
        };
        characters?: {
          edges?: Array<{
            role: string;
            node: {
              id: number;
              name: { full: string; native: string | null };
              image?: { medium: string | null };
            };
            voiceActors?: Array<{
              id: number;
              name: { full: string; native: string | null };
              image?: { medium: string | null };
            }>;
          }>;
        };
        relations?: {
          edges?: Array<{
            relationType: string;
            node: {
              id: number;
              type: string;
              isAdult: boolean;
              title: { english: string | null; romaji: string };
              format: string | null;
              episodes: number | null;
              coverImage?: { large: string | null };
            };
          }>;
        };
        streamingEpisodes?: Array<{
          title: string;
          thumbnail: string | null;
          url: string;
          site: string;
        }>;
        externalLinks?: RawExternalLink[];
        recommendations?: {
          nodes?: Array<{
            mediaRecommendation: RawMediaNode | null;
          }>;
        };
      }

      const data = await queryAniList<{ Media: RawDetailNode | null }>(query, { id: mediaId });

      if (!data.Media) {
        return jsonResponse({ error: 'Anime series not found' }, 404);
      }

      const m = data.Media;
      const base = normalizeSummary(m);
      const [enrichment, streamingProviders] = await Promise.all([
        fetchAniZipEnrichment(env, mediaId, true, base.title, base.format, base.romajiTitle),
        resolveStreamingProviders(m.externalLinks ?? []),
      ]);
      const resolvedEpisodes = resolveAccurateEpisodes(
        m.streamingEpisodes ?? [],
        enrichment.episodes,
        base.duration,
        base.episodes
      );

      const detail: AnimeDetail = {
        ...base,
        titleLogo: enrichment.titleLogo,
        bannerImage: enrichment.heroBackdrop || base.bannerImage,
        bannerSrcSet: enrichment.bannerSrcSet ?? null,
        heroPoster: enrichment.heroPoster || base.coverImage,
        tags: (m.tags ?? [])
          .filter((t) => !t.isMediaSpoiler)
          .slice(0, 8)
          .map((t) => ({ name: t.name, rank: t.rank })),
        trailer: m.trailer ?? null,
        staff: (m.staff?.edges ?? []).map((edge) => ({
          id: edge.node.id,
          role: edge.role,
          name: edge.node.name.full,
          nativeName: edge.node.name.native ?? null,
        })),
        characters: (m.characters?.edges ?? []).map((edge) => {
          const va = edge.voiceActors?.[0];
          return {
            characterId: edge.node.id,
            characterName: edge.node.name.full,
            characterNative: edge.node.name.native ?? null,
            characterImage: edge.node.image?.medium ?? null,
            role: edge.role,
            voiceActorName: va?.name.full ?? null,
            voiceActorNative: va?.name.native ?? null,
            voiceActorImage: va?.image?.medium ?? null,
          };
        }),
        relations: (m.relations?.edges ?? [])
          .filter((edge) => edge.node.type === 'ANIME' && !edge.node.isAdult)
          .slice(0, 12)
          .map((edge) => ({
            id: edge.node.id,
            relationType: edge.relationType.replace(/_/g, ' '),
            title: edge.node.title.english || edge.node.title.romaji,
            format: edge.node.format ?? null,
            episodes: edge.node.episodes ?? null,
            coverImage: edge.node.coverImage?.large ?? null,
          })),
        streamingEpisodes: attachInSiteEpisodeStreams(
          resolvedEpisodes.episodes,
          streamingProviders,
          base.duration,
          base.title
        ),
        streamingProviders,
        recommendations: (m.recommendations?.nodes ?? [])
          .map((n) => n.mediaRecommendation)
          .filter((rec): rec is RawMediaNode => Boolean(rec))
          .map(normalizeSummary),
      };

      detail.editorialSynopsis = buildEditorialSynopsis(detail);

      return jsonResponse(setCached(cacheKey, detail));
    } catch (err) {
      return jsonResponse(
        { error: err instanceof Error ? err.message : 'Failed to fetch AniList detail' },
        502,
        { 'Cache-Control': 'no-store' }
      );
    }
  }

  // /api/schedule
  if (pathname === '/api/schedule') {
    const cacheKey = 'airing_schedule';
    const cached = getCached<{ items: AiringScheduleItem[] }>(cacheKey);
    if (cached) return jsonResponse(cached);

    const nowSec = Math.floor(Date.now() / 1000);
    const weekAheadSec = nowSec + 7 * 24 * 60 * 60;

    const query = `
      query WeeklySchedule($start: Int, $end: Int) {
        Page(page: 1, perPage: 36) {
          airingSchedules(airingAt_greater: $start, airingAt_lesser: $end, sort: TIME) {
            id
            airingAt
            episode
            media {
              ${SUMMARY_FIELDS}
              isAdult
            }
          }
        }
      }
    `;

    try {
      interface RawScheduleNode {
        id: number;
        airingAt: number;
        episode: number;
        media: (RawMediaNode & { isAdult?: boolean }) | null;
      }

      const data = await queryAniList<{
        Page: { airingSchedules: RawScheduleNode[] };
      }>(query, { start: nowSec - 3600, end: weekAheadSec });

      const items: AiringScheduleItem[] = data.Page.airingSchedules
        .filter((s) => s.media && !s.media.isAdult)
        .map((s) => ({
          id: s.id,
          airingAt: s.airingAt,
          episode: s.episode,
          media: normalizeSummary(s.media!),
        }));

      return jsonResponse(setCached(cacheKey, { items }, 5 * 60 * 1000));
    } catch (err) {
      return jsonResponse(
        { error: err instanceof Error ? err.message : 'Failed to fetch AniList schedule' },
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
    const cachedBuf = getCached<{ contentType: string; data: ArrayBuffer }>(bufferKey);
    if (cachedBuf) {
      return new Response(cachedBuf.data, {
        status: 200,
        headers: {
          'Content-Type': cachedBuf.contentType,
          'Cache-Control': 'public, max-age=86400',
          'Access-Control-Allow-Origin': '*',
        },
      });
    }

    const logoUrl = await resolveStudioLogoPngUrl(studioId, studioName);
    if (!logoUrl) {
      return new Response(null, { status: 404 });
    }

    try {
      const imgRes = await fetch(logoUrl, {
        headers: { 'User-Agent': WIKI_USER_AGENT },
        signal: AbortSignal.timeout(5000),
      });
      if (!imgRes.ok) {
        return new Response(null, { status: 404 });
      }
      const contentType = imgRes.headers.get('content-type') || 'image/png';
      const arr = await imgRes.arrayBuffer();
      setCached(bufferKey, { contentType, data: arr }, 24 * 60 * 60 * 1000);
      return new Response(arr, {
        status: 200,
        headers: {
          'Content-Type': contentType,
          'Cache-Control': 'public, max-age=86400',
          'Access-Control-Allow-Origin': '*',
        },
      });
    } catch {
      return new Response(null, { status: 502 });
    }
  }

  // /api/studios
  if (pathname === '/api/studios') {
    const pageRaw = Number(params.get('page'));
    const perPageRaw = Number(params.get('perPage'));
    const page = Number.isFinite(pageRaw) && pageRaw >= 1 ? Math.min(200, Math.trunc(pageRaw)) : 1;
    const perPage =
      Number.isFinite(perPageRaw) && perPageRaw >= 1 ? Math.min(25, Math.trunc(perPageRaw)) : 20;
    const searchQuery = (params.get('q') ?? '').trim();

    const responseCacheKey = `studios_page_v3:${page}:${perPage}:${searchQuery.toLowerCase()}`;
    const cached = getCached<{
      page: number;
      perPage: number;
      hasNextPage: boolean;
      totalEstimated: number;
      items: AniListStudioItem[];
    }>(responseCacheKey);
    if (cached) return jsonResponse(cached);

    try {
      const startIndex = (page - 1) * perPage;
      const neededCount = page * perPage + 1;
      const collected: AniListStudioItem[] = [];
      const seenIds = new Set<number>();

      let alPage = 1;
      let upstreamHasNext = true;
      let totalEstimated = 0;

      while (collected.length < neededCount && upstreamHasNext && alPage <= page + 12) {
        const raw = await fetchAniListStudiosRawPage(alPage, searchQuery || undefined);
        totalEstimated = raw.total;
        upstreamHasNext = raw.hasNextPage;
        for (const item of raw.items) {
          if (!seenIds.has(item.id)) {
            seenIds.add(item.id);
            collected.push(item);
          }
        }
        alPage++;
      }

      const items = collected.slice(startIndex, startIndex + perPage);
      const hasNextPage = collected.length > startIndex + perPage || upstreamHasNext;

      const payload = {
        page,
        perPage,
        hasNextPage,
        totalEstimated,
        items,
      };

      return jsonResponse(setCached(responseCacheKey, payload, 10 * 60 * 1000));
    } catch (err) {
      return jsonResponse(
        { error: err instanceof Error ? err.message : 'Failed to fetch AniList studios' },
        502,
        { 'Cache-Control': 'no-store' }
      );
    }
  }

  return jsonResponse({ error: 'API route not found' }, 404, { 'Cache-Control': 'no-store' });
}
