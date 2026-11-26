import type {
  AiringScheduleItem,
  AniListStudioItem,
  AnimeDetail,
  AnimeRelationItem,
  AnimeScheduleCalendarResponse,
  AnimeSummary,
  CalendarAirType,
  CatalogPageResponse,
  GlobalSearchResponse,
  GlobalSearchSuggestion,
  HomeFeedResponse,
  NewReleaseItem,
  NewReleasesResponse,
  ParsedNyaaReleasesResponse,
  SeasonEpisodesResponse,
  StreamingEpisodeItem,
  StreamingProviderItem,
  StudiosPageResponse,
  WatchOrderResponse,
} from '../types/anilist';
import {
  ALLOWED_FORMATS,
  ALLOWED_SORTS,
  ANILIST_ENDPOINT,
  buildAnchorSearchQueries,
  buildFallbackSearchString,
  extractSeriesStructure,
  mapMalFormat,
  normalizeMalSummary,
  normalizeStudioNode,
  normalizeSummary,
  pickBestReleaseCandidate,
  PLATFORM_LICENSE_MAP,
  sanitizeAniListSearchString,
  SUMMARY_FIELDS,
  type RawExternalLinkData,
  type RawMalAnimeNode,
  type RawMediaNode,
  type RawStudioNode,
  type ReleaseMetaNode,
  type ResolvedReleaseSeries,
} from './shared/anilistHelpers';
import { buildEditorialSynopsis } from './shared/editorialSynopsis';
import { enrichWatchOrderWithClix, getClixAniToMalMap, loadClixIndex } from './clixIndex';
import {
  attachPlatformFallbackToEpisodes,
  buildBaselineStreamingProviders,
  normalizeStreamingUrl,
} from './shared/streamingHelpers';
import { resolveWatchOrder } from './shared/watchOrder';

interface CacheEntry<T> {
  expiresAt: number;
  value: T;
}

const CLIENT_CACHE_TTL_MS = 3 * 60 * 1000;
const SWR_STORAGE_PREFIX = 'enterxera_swr_v2:';
const clientCache = new Map<string, CacheEntry<unknown>>();
const inflightRequests = new Map<string, Promise<unknown>>();

function getAdaptiveTimeoutMs(baseMs: number): number {
  if (typeof navigator === 'undefined') return baseMs;
  const conn = (navigator as Navigator & {
    connection?: { effectiveType?: string; saveData?: boolean };
  }).connection;
  if (!conn) return baseMs;
  if (conn.saveData || conn.effectiveType === 'slow-2g' || conn.effectiveType === '2g') {
    return Math.round(baseMs * 1.85);
  }
  if (conn.effectiveType === '3g') {
    return Math.round(baseMs * 1.45);
  }
  return baseMs;
}

function readSwrCache<T>(key: string, maxAgeMs: number): T | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(`${SWR_STORAGE_PREFIX}${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { savedAt?: number; value?: T };
    if (!parsed || typeof parsed.savedAt !== 'number' || parsed.value === undefined) return null;
    if (Date.now() - parsed.savedAt > maxAgeMs) return null;
    return parsed.value;
  } catch {
    return null;
  }
}

function writeSwrCache<T>(key: string, value: T): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  const fullKey = `${SWR_STORAGE_PREFIX}${key}`;
  const serialized = JSON.stringify({ savedAt: Date.now(), value });
  // Skip storing huge payloads > 450 KB in localStorage
  if (serialized.length > 450_000) return;

  try {
    window.localStorage.setItem(fullKey, serialized);
  } catch {
    // Evict older SWR entries on quota pressure and retry once
    try {
      const swrKeys: Array<{ k: string; savedAt: number }> = [];
      for (let i = 0; i < window.localStorage.length; i++) {
        const k = window.localStorage.key(i);
        if (!k || !k.startsWith(SWR_STORAGE_PREFIX)) continue;
        let savedAt = 0;
        try {
          const item = JSON.parse(window.localStorage.getItem(k) || '{}') as { savedAt?: number };
          savedAt = typeof item.savedAt === 'number' ? item.savedAt : 0;
        } catch {
          savedAt = 0;
        }
        swrKeys.push({ k, savedAt });
      }
      swrKeys.sort((a, b) => a.savedAt - b.savedAt);
      const removeCount = Math.max(2, Math.ceil(swrKeys.length / 2));
      for (let i = 0; i < removeCount && i < swrKeys.length; i++) {
        window.localStorage.removeItem(swrKeys[i].k);
      }
      window.localStorage.setItem(fullKey, serialized);
    } catch {
      // Ignore storage failures in restricted browsing modes
    }
  }
}

export function getCachedHomeFeedSnapshot(): HomeFeedResponse | null {
  return (
    getClientCached<HomeFeedResponse>('browser_home_feed_mal_v2') ??
    readSwrCache<HomeFeedResponse>('home_feed_mal_v2', 12 * 60 * 60 * 1000)
  );
}

export function getCachedReleasesSnapshot(queryParams: URLSearchParams): NewReleasesResponse | null {
  const swrKey = `releases:${queryParams.toString()}`;
  return readSwrCache<NewReleasesResponse>(swrKey, 6 * 60 * 60 * 1000);
}

function getClientCached<T>(key: string): T | null {
  const hit = clientCache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    clientCache.delete(key);
    return null;
  }
  return hit.value as T;
}

function setClientCached<T>(key: string, value: T, ttlMs = CLIENT_CACHE_TTL_MS): T {
  if (clientCache.size > 250) {
    const first = clientCache.keys().next().value;
    if (first) clientCache.delete(first);
  }
  clientCache.set(key, { expiresAt: Date.now() + ttlMs, value });
  return value;
}

function createTimedSignal(
  timeoutMs: number,
  externalSignal?: AbortSignal
): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new DOMException('Request timeout', 'TimeoutError')), timeoutMs);

  const onExternalAbort = () => controller.abort(externalSignal?.reason);
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    },
  };
}

/**
 * Executes supplemental AniList GraphQL queries directly from the user's browser IP
 * only for fields Official MAL API v2 does not expose (characters, Japanese voice actors,
 * staff, nextAiringEpisode live countdown, trailers, official stream externalLinks, studios).
 */
export async function queryAniListBrowser<T>(
  query: string,
  variables: Record<string, unknown> = {},
  signal?: AbortSignal
): Promise<T> {
  const maxAttempts = 2;
  let lastError: Error | null = null;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const timed = createTimedSignal(getAdaptiveTimeoutMs(15000), signal);
    try {
      const response = await fetch(ANILIST_ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ query, variables }),
        signal: timed.signal,
      });

      if ((response.status === 429 || response.status >= 500) && attempt + 1 < maxAttempts) {
        const retryAfterSec = Number(response.headers.get('Retry-After'));
        const waitMs =
          Number.isFinite(retryAfterSec) && retryAfterSec > 0
            ? Math.min(4000, retryAfterSec * 1000)
            : 900 + attempt * 600;
        await new Promise((r) => setTimeout(r, waitMs));
        continue;
      }

      if (!response.ok) {
        const errText = await response.text().catch(() => '');
        lastError = new Error(`AniList HTTP ${response.status}: ${errText.slice(0, 180)}`);
        break;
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
    } catch (err) {
      if (signal?.aborted) {
        throw err instanceof Error ? err : new Error('Request aborted');
      }
      lastError = err instanceof Error ? err : new Error('AniList request failed');
      if (attempt + 1 < maxAttempts) {
        await new Promise((r) => setTimeout(r, 750));
        continue;
      }
    } finally {
      timed.cleanup();
    }
  }

  throw lastError ?? new Error('AniList request failed');
}

function resolveNodeMalId(
  m: { id: number; idMal?: number | null },
  aniToMalMap: Record<string, number>
): number | null {
  if (m.idMal && m.idMal > 0) return m.idMal;
  const mapped = aniToMalMap[String(m.id)];
  return mapped && mapped > 0 ? mapped : null;
}

const SEASON_TO_MONTH: Record<string, number> = {
  WINTER: 1,
  SPRING: 4,
  SUMMER: 7,
  FALL: 10,
};

function extractEnrichDateHints(opts: {
  malStartDate?: string | null;
  malSeason?: string | null;
  aniStartDate?: { year: number | null; month: number | null; day: number | null } | null;
  season?: string | null;
  seasonYear?: number | null;
}): { startMonth: number | null; startDate: string | null } {
  const pad2 = (n: number) => String(n).padStart(2, '0');

  let startDate: string | null = null;
  let startMonth: number | null = null;

  if (opts.malStartDate) {
    const full = opts.malStartDate.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (full) {
      startDate = `${full[1]}-${full[2]}-${full[3]}`;
      startMonth = Number(full[2]);
    } else {
      const ym = opts.malStartDate.match(/^(\d{4})-(\d{2})/);
      if (ym) {
        startMonth = Number(ym[2]);
      }
    }
  }

  if (!startDate && opts.aniStartDate?.year && opts.aniStartDate?.month) {
    const day = opts.aniStartDate.day && opts.aniStartDate.day > 0 ? opts.aniStartDate.day : 1;
    startDate = `${opts.aniStartDate.year}-${pad2(opts.aniStartDate.month)}-${pad2(day)}`;
    startMonth = opts.aniStartDate.month;
  }

  if (!startMonth) {
    const seasonKey = (opts.malSeason || opts.season || '').toUpperCase();
    if (seasonKey && SEASON_TO_MONTH[seasonKey]) {
      startMonth = SEASON_TO_MONTH[seasonKey];
    }
  }

  return { startMonth, startDate };
}

export async function fetchHomeFeedFromBrowser(
  onArtworkReady?: (trendingWithArt: AnimeSummary[], updatedSimulcasts?: AnimeSummary[]) => void
): Promise<HomeFeedResponse> {
  const cacheKey = 'browser_home_feed_mal_v2';
  const swrKey = 'home_feed_mal_v2';
  const cached = getClientCached<HomeFeedResponse>(cacheKey);
  if (cached) return cached;

  const existing = inflightRequests.get(cacheKey);
  if (existing) return existing as Promise<HomeFeedResponse>;

  const promise = (async (): Promise<HomeFeedResponse> => {
    let trendingBase: AnimeSummary[] = [];
    let simulcastsBase: AnimeSummary[] = [];
    let topRatedBase: AnimeSummary[] = [];
    let upcomingBase: AnimeSummary[] = [];
    let sourceLabel = 'MyAnimeList Official API v2';
    let malLoadedSuccessfully = false;

    // Primary: Official MyAnimeList API v2 (/api/mal/home)
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const malRes = await fetch('/api/mal/home', {
          signal: AbortSignal.timeout(getAdaptiveTimeoutMs(12000)),
        });
        if (malRes.ok) {
          const malJson = (await malRes.json()) as {
            configured?: boolean;
            trending?: AnimeSummary[];
            simulcasts?: AnimeSummary[];
            popular?: AnimeSummary[];
            topRated?: AnimeSummary[];
            upcoming?: AnimeSummary[];
          };
          const malTrending = malJson.trending ?? [];
          const malSimulcasts = malJson.simulcasts ?? [];
          const malPopular = malJson.popular ?? [];
          const malTopRated = malJson.topRated ?? [];
          const malUpcoming = malJson.upcoming ?? [];

          if (
            malJson.configured &&
            (malTrending.length > 0 || malSimulcasts.length > 0 || malPopular.length > 0)
          ) {
            trendingBase =
              malTrending.length > 0
                ? malTrending
                : malSimulcasts.length > 0
                  ? malSimulcasts.slice(0, 10)
                  : malPopular.slice(0, 10);
            simulcastsBase = malSimulcasts.length > 0 ? malSimulcasts : trendingBase;
            topRatedBase = malTopRated.length > 0 ? malTopRated : malPopular;
            upcomingBase = malUpcoming;
            malLoadedSuccessfully = true;
            break;
          }
          break;
        }
        if (malRes.status < 500) break;
      } catch {
        if (attempt === 0) {
          await new Promise((r) => setTimeout(r, 600));
        }
      }
    }

    if (trendingBase.length === 0) {
      sourceLabel = 'EnterXEra Live Anime Feed (MAL-Keyed)';
      try {
        const aniToMalMap = await getClixAniToMalMap();
        const query = `
          query HomeFeed {
            trending: Page(page: 1, perPage: 12) {
              media(type: ANIME, isAdult: false, sort: TRENDING_DESC) {
                ${SUMMARY_FIELDS}
              }
            }
            simulcasts: Page(page: 1, perPage: 18) {
              media(type: ANIME, isAdult: false, status: RELEASING, sort: POPULARITY_DESC) {
                ${SUMMARY_FIELDS}
              }
            }
            topRated: Page(page: 1, perPage: 18) {
              media(type: ANIME, isAdult: false, sort: SCORE_DESC) {
                ${SUMMARY_FIELDS}
              }
            }
            upcoming: Page(page: 1, perPage: 14) {
              media(type: ANIME, isAdult: false, status: NOT_YET_RELEASED, sort: POPULARITY_DESC) {
                ${SUMMARY_FIELDS}
              }
            }
          }
        `;

        const data = await queryAniListBrowser<{
          trending: { media: RawMediaNode[] };
          simulcasts: { media: RawMediaNode[] };
          topRated: { media: RawMediaNode[] };
          upcoming: { media: RawMediaNode[] };
        }>(query);

        const normalizeMalOnly = (nodes: RawMediaNode[], max: number): AnimeSummary[] =>
          nodes
            .map((m) => {
              const malId = resolveNodeMalId(m, aniToMalMap);
              return malId ? normalizeSummary(m, malId) : null;
            })
            .filter((item): item is AnimeSummary => Boolean(item))
            .slice(0, max);

        trendingBase = normalizeMalOnly(data.trending.media, 10);
        simulcastsBase = normalizeMalOnly(data.simulcasts.media, 16);
        topRatedBase = normalizeMalOnly(data.topRated.media, 16);
        upcomingBase = normalizeMalOnly(data.upcoming.media, 12);
      } catch (err) {
        const swrFallback = readSwrCache<HomeFeedResponse>(swrKey, 7 * 24 * 60 * 60 * 1000);
        if (swrFallback) {
          return setClientCached(cacheKey, swrFallback, 60 * 1000);
        }
        throw err;
      }
    }

    const basePayload: HomeFeedResponse = {
      trending: trendingBase,
      simulcasts: simulcastsBase,
      topRated: topRatedBase,
      upcoming: upcomingBase,
      source: sourceLabel,
    };

    let artworkMapPromise:
      | Promise<Record<
          string,
          {
            titleLogo: string | null;
            heroBackdrop: string | null;
            bannerSrcSet: string | null;
            heroPoster: string | null;
          }
        > | null>
      | null = null;

    const getArtworkMap = () => {
      if (artworkMapPromise) return artworkMapPromise;
      artworkMapPromise = (async () => {
        if (trendingBase.length === 0) return null;
        try {
          const res = await fetch('/api/enrich/artwork', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: AbortSignal.timeout(getAdaptiveTimeoutMs(14000)),
            body: JSON.stringify({
              items: trendingBase.map((item) => ({
                id: item.id,
                title: item.title,
                format: item.format,
                romajiTitle: item.romajiTitle,
              })),
            }),
          });
          if (!res.ok) return null;
          const json = (await res.json()) as {
            artwork?: Record<
              string,
              {
                titleLogo: string | null;
                heroBackdrop: string | null;
                bannerSrcSet: string | null;
                heroPoster: string | null;
              }
            >;
          };
          return json.artwork ?? null;
        } catch {
          return null;
        }
      })();
      return artworkMapPromise;
    };

    const applyArtwork = (
      list: AnimeSummary[],
      artworkMap: Awaited<ReturnType<typeof getArtworkMap>>
    ): AnimeSummary[] => {
      if (!artworkMap) return list;
      return list.map((item) => {
        const art = artworkMap[String(item.id)];
        if (!art) return item;
        return {
          ...item,
          titleLogo: art.titleLogo ?? item.titleLogo ?? null,
          bannerImage: art.heroBackdrop || item.bannerImage,
          bannerSrcSet: art.bannerSrcSet ?? item.bannerSrcSet ?? null,
          heroPoster: item.coverImage || art.heroPoster,
        };
      });
    };

    const runSupplementalAndArtwork = async (): Promise<HomeFeedResponse> => {
      let currentTrending = trendingBase;
      let currentSimulcasts = simulcastsBase;

      const countdownTask = (async () => {
        if (!malLoadedSuccessfully) return;
        const airingMalIds = [
          ...new Set([
            ...currentTrending.filter((w) => w.status === 'RELEASING').map((w) => w.id),
            ...currentSimulcasts.slice(0, 16).map((w) => w.id),
          ]),
        ].slice(0, 20);

        if (airingMalIds.length === 0) return;
        try {
          const countdownRes = await queryAniListBrowser<{
            Page: {
              media: Array<{
                id: number;
                idMal: number | null;
                bannerImage: string | null;
                nextAiringEpisode: AnimeSummary['nextAiringEpisode'];
              }>;
            };
          }>(
            `query AiringSupplements($ids: [Int]) {
              Page(page: 1, perPage: 20) {
                media(type: ANIME, isAdult: false, idMal_in: $ids) {
                  id
                  idMal
                  bannerImage
                  nextAiringEpisode { airingAt episode timeUntilAiring }
                }
              }
            }`,
            { ids: airingMalIds }
          );
          const byMal = new Map(
            countdownRes.Page.media
              .filter((m) => m.idMal && m.idMal > 0)
              .map((m) => [m.idMal!, m])
          );
          const patch = (list: AnimeSummary[]) =>
            list.map((item) => {
              const extra = byMal.get(item.id);
              if (!extra) return item;
              return {
                ...item,
                anilistId: extra.id,
                bannerImage: item.bannerImage || extra.bannerImage,
                nextAiringEpisode: extra.nextAiringEpisode ?? item.nextAiringEpisode,
              };
            });
          currentTrending = patch(currentTrending);
          currentSimulcasts = patch(currentSimulcasts);
        } catch {
          // Non-fatal: countdowns are supplemental
        }
      })();

      const [, artworkMap] = await Promise.all([countdownTask, getArtworkMap()]);
      currentTrending = applyArtwork(currentTrending, artworkMap);

      const enrichedPayload: HomeFeedResponse = {
        trending: currentTrending,
        simulcasts: currentSimulcasts,
        topRated: topRatedBase,
        upcoming: upcomingBase,
        source: sourceLabel,
      };
      setClientCached(cacheKey, enrichedPayload);
      writeSwrCache(swrKey, enrichedPayload);
      return enrichedPayload;
    };

    const existingSwr = readSwrCache<HomeFeedResponse>(swrKey, 7 * 24 * 60 * 60 * 1000);
    const hasEnrichedSwr = Boolean(
      existingSwr?.trending?.some((t) => Boolean(t.titleLogo || t.bannerSrcSet))
    );

    if (onArtworkReady && hasEnrichedSwr) {
      // UI already displays enriched SWR snapshot immediately; settle full refresh before notifying so hero never flickers back to un-enriched images
      return runSupplementalAndArtwork();
    }

    if (onArtworkReady) {
      // Cold load: wait briefly (up to 2.5s) for artwork enrichment so the hero mounts directly with the final image & logo without double-downloading
      const artworkPromise = getArtworkMap();
      const timedArtwork = await Promise.race([
        artworkPromise,
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 2500)),
      ]);

      const initialPayload: HomeFeedResponse = timedArtwork
        ? {
            ...basePayload,
            trending: applyArtwork(trendingBase, timedArtwork),
          }
        : basePayload;

      setClientCached(cacheKey, initialPayload, timedArtwork ? CLIENT_CACHE_TTL_MS : 30 * 1000);
      if (timedArtwork) {
        writeSwrCache(swrKey, initialPayload);
      }

      void runSupplementalAndArtwork().then((enriched) => {
        onArtworkReady(enriched.trending, enriched.simulcasts);
      });
      return initialPayload;
    }

    return runSupplementalAndArtwork();
  })().finally(() => inflightRequests.delete(cacheKey));

  inflightRequests.set(cacheKey, promise);
  return promise;
}

export async function fetchScheduleFromBrowser(): Promise<AiringScheduleItem[]> {
  const cacheKey = 'browser_schedule_mal_v2';
  const cached = getClientCached<AiringScheduleItem[]>(cacheKey);
  if (cached) return cached;

  const aniToMalMap = await getClixAniToMalMap();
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

  interface RawScheduleNode {
    id: number;
    airingAt: number;
    episode: number;
    media: (RawMediaNode & { isAdult?: boolean }) | null;
  }

  const data = await queryAniListBrowser<{
    Page: { airingSchedules: RawScheduleNode[] };
  }>(query, { start: nowSec - 3600, end: weekAheadSec });

  const items: AiringScheduleItem[] = [];
  for (const s of data.Page.airingSchedules) {
    if (!s.media || s.media.isAdult) continue;
    const malId = resolveNodeMalId(s.media, aniToMalMap);
    if (!malId) continue;
    items.push({
      id: s.id,
      airingAt: s.airingAt,
      episode: s.episode,
      media: normalizeSummary(s.media, malId),
    });
  }

  return setClientCached(cacheKey, items, 5 * 60 * 1000);
}

export async function fetchCalendarFromAnimeSchedule(
  airType: CalendarAirType = 'sub',
  forceRefresh = false
): Promise<AnimeScheduleCalendarResponse> {
  const cacheKey = `animeschedule_calendar:${airType}`;
  if (!forceRefresh) {
    const cached = getClientCached<AnimeScheduleCalendarResponse>(cacheKey);
    if (cached) return cached;
  }

  const params = new URLSearchParams({ airType });
  if (forceRefresh) params.set('refresh', '1');

  const res = await fetch(`/api/calendar?${params.toString()}`, {
    cache: forceRefresh ? 'no-store' : 'default',
    credentials: 'same-origin',
    headers: { Accept: 'application/json' },
  });

  const text = await res.text();
  if (!text.trim().startsWith('{')) {
    throw new Error(`Calendar API returned non-JSON response (HTTP ${res.status})`);
  }
  const data = JSON.parse(text) as AnimeScheduleCalendarResponse & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `AnimeSchedule API error (${res.status})`);
  }

  return setClientCached(cacheKey, data, 10 * 60 * 1000);
}

export async function resolveMalIdByTitle(
  title: string,
  romajiTitle?: string | null
): Promise<number | null> {
  const candidates = [title, romajiTitle]
    .map((t) => (t ?? '').trim())
    .filter(Boolean);
  if (candidates.length === 0) return null;

  const cacheKey = `resolve_mal_id_v2:${candidates[0].toLowerCase()}`;
  const cached = getClientCached<number | null>(cacheKey);
  if (cached !== null || clientCache.has(cacheKey)) {
    return cached;
  }

  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const targets = candidates.map(norm).filter(Boolean);

  // 1. Prefer Official MAL v2 server search if configured
  for (const raw of candidates) {
    try {
      const res = await fetch(`/api/search?q=${encodeURIComponent(raw)}`, {
        signal: AbortSignal.timeout(4000),
      });
      if (res.ok) {
        const searchData = (await res.json()) as GlobalSearchResponse;
        if (searchData.source === 'mal' && searchData.items.length > 0) {
          const exact = searchData.items.find((item) => {
            const eng = norm(item.title);
            const orig = item.originalTitle ? norm(item.originalTitle) : '';
            return targets.some((t) => t === eng || t === orig);
          });
          const picked = exact ?? searchData.items[0];
          if (picked?.malId && picked.malId > 0) {
            return setClientCached(cacheKey, picked.malId, 24 * 60 * 60 * 1000);
          }
        }
      }
    } catch {
      // Fall through to Clix / minimal AniList lookup
    }
  }

  // 2. Check Clix local static MAL index
  const clixIndex = await loadClixIndex();
  if (clixIndex) {
    for (const [malStr, tuple] of Object.entries(clixIndex.n)) {
      const en = tuple[1] ? norm(tuple[1]) : '';
      const ro = tuple[2] ? norm(tuple[2]) : '';
      if (targets.some((t) => (en && t === en) || (ro && t === ro))) {
        const malId = Number(malStr);
        if (Number.isInteger(malId) && malId > 0) {
          return setClientCached(cacheKey, malId, 24 * 60 * 60 * 1000);
        }
      }
    }
  }

  // 3. Minimal AniList fallback querying idMal
  const aniToMalMap = clixIndex?.a ?? {};
  const query = `
    query ResolveMalId($search: String) {
      Page(page: 1, perPage: 5) {
        media(type: ANIME, isAdult: false, search: $search, sort: SEARCH_MATCH) {
          id
          idMal
          popularity
          title {
            english
            romaji
          }
        }
      }
    }
  `;

  interface CandidateNode {
    id: number;
    idMal: number | null;
    popularity: number;
    title: { english: string | null; romaji: string };
  }

  for (const raw of candidates) {
    const cleaned = sanitizeAniListSearchString(raw) || raw;
    try {
      const data = await queryAniListBrowser<{ Page: { media: CandidateNode[] } }>(query, {
        search: cleaned,
      });
      const list = (data.Page?.media ?? []).filter((m) => resolveNodeMalId(m, aniToMalMap) !== null);
      if (list.length === 0) continue;

      const exact = list.find((m) => {
        const eng = m.title.english ? norm(m.title.english) : '';
        const rom = norm(m.title.romaji);
        return targets.some((t) => t === eng || t === rom);
      });
      const picked = exact ?? list[0];
      const malId = picked ? resolveNodeMalId(picked, aniToMalMap) : null;
      if (malId) {
        return setClientCached(cacheKey, malId, 24 * 60 * 60 * 1000);
      }
    } catch {
      // Try next candidate
    }
  }

  return setClientCached(cacheKey, null, 10 * 60 * 1000);
}

async function fetchStudiosRawPageFromBrowser(
  alPage: number,
  searchQuery?: string
): Promise<{
  hasNextPage: boolean;
  total: number;
  items: AniListStudioItem[];
}> {
  const cacheKey = `browser_studios_raw_mal_v2:${alPage}:${searchQuery?.toLowerCase() ?? ''}`;
  const cached = getClientCached<{
    hasNextPage: boolean;
    total: number;
    items: AniListStudioItem[];
  }>(cacheKey);
  if (cached) return cached;

  const aniToMalMap = await getClixAniToMalMap();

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
              idMal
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

  const data = await queryAniListBrowser<{
    Page: {
      pageInfo: { total: number; hasNextPage: boolean };
      studios: RawStudioNode[];
    };
  }>(query, variables);

  const animItems = data.Page.studios
    .filter((st) => st.isAnimationStudio)
    .map((st) => normalizeStudioNode(st, aniToMalMap));

  return setClientCached(
    cacheKey,
    {
      hasNextPage: Boolean(data.Page.pageInfo?.hasNextPage),
      total: data.Page.pageInfo?.total ?? animItems.length,
      items: animItems,
    },
    10 * 60 * 1000
  );
}

export async function fetchStudiosFromBrowser(
  page = 1,
  perPage = 20,
  searchQuery = ''
): Promise<StudiosPageResponse> {
  const cleanPage = Number.isFinite(page) && page >= 1 ? Math.min(200, Math.trunc(page)) : 1;
  const cleanPerPage =
    Number.isFinite(perPage) && perPage >= 1 ? Math.min(25, Math.trunc(perPage)) : 20;
  const cleanQuery = searchQuery.trim();

  const cacheKey = `browser_studios_page_mal_v2:${cleanPage}:${cleanPerPage}:${cleanQuery.toLowerCase()}`;
  const cached = getClientCached<StudiosPageResponse>(cacheKey);
  if (cached) return cached;

  const startIndex = (cleanPage - 1) * cleanPerPage;
  const neededCount = cleanPage * cleanPerPage + 1;
  const collected: AniListStudioItem[] = [];
  const seenIds = new Set<number>();

  let alPage = 1;
  let upstreamHasNext = true;
  let totalEstimated = 0;

  while (collected.length < neededCount && upstreamHasNext && alPage <= cleanPage + 12) {
    const raw = await fetchStudiosRawPageFromBrowser(alPage, cleanQuery || undefined);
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

  const items = collected.slice(startIndex, startIndex + cleanPerPage);
  const hasNextPage = collected.length > startIndex + cleanPerPage || upstreamHasNext;

  return setClientCached(
    cacheKey,
    {
      page: cleanPage,
      perPage: cleanPerPage,
      hasNextPage,
      totalEstimated,
      items,
    },
    10 * 60 * 1000
  );
}

export async function fetchCatalogFromBrowser(opts: {
  q?: string;
  format?: string;
  genre?: string;
  platform?: string;
  sort?: string;
  page?: number;
  perPage?: number;
}): Promise<CatalogPageResponse> {
  const q = (opts.q ?? '').trim();
  const formatRaw = (opts.format ?? '').trim();
  const genreRaw = (opts.genre ?? '').trim();
  const platformRaw = (opts.platform ?? '').trim();
  const sortRaw = (opts.sort ?? 'POPULARITY_DESC').trim();
  const page = Math.max(1, Math.min(50, opts.page || 1));
  const perPage = Math.max(1, Math.min(30, opts.perPage || 20));

  const format = ALLOWED_FORMATS.has(formatRaw) ? formatRaw : undefined;
  const genre = genreRaw && genreRaw !== 'All Genres' ? genreRaw : undefined;
  const licensedBy = PLATFORM_LICENSE_MAP[platformRaw];
  const sort = ALLOWED_SORTS.has(sortRaw) ? sortRaw : 'POPULARITY_DESC';

  const cacheKey = `browser_catalog_mal_v2:${q}:${format ?? ''}:${genre ?? ''}:${platformRaw}:${sort}:${page}:${perPage}`;
  const cached = getClientCached<CatalogPageResponse>(cacheKey);
  if (cached) return cached;

  // Primary: Official MyAnimeList API v2 when no AniList-exclusive filters (genre / licensedBy / romaji sort) are active
  const canUseDirectMalCatalog =
    !genre &&
    !licensedBy &&
    (q.length >= 2 ||
      sort === 'POPULARITY_DESC' ||
      sort === 'SCORE_DESC' ||
      sort === 'TRENDING_DESC' ||
      sort === 'START_DATE_DESC');

  if (canUseDirectMalCatalog) {
    try {
      const params = new URLSearchParams({
        sort,
        page: String(page),
        perPage: String(perPage),
      });
      if (q) params.set('q', q);
      if (format) params.set('format', format);

      const malRes = await fetch(`/api/mal/catalog?${params.toString()}`, {
        signal: AbortSignal.timeout(getAdaptiveTimeoutMs(12000)),
      });
      if (malRes.ok) {
        const malJson = (await malRes.json()) as {
          configured?: boolean;
          pageInfo?: CatalogPageResponse['pageInfo'];
          items?: AnimeSummary[];
        };
        if (malJson.configured && malJson.pageInfo && malJson.items) {
          return setClientCached(cacheKey, {
            pageInfo: malJson.pageInfo,
            items: malJson.items,
          });
        }
      }
    } catch {
      // Fall through to supplemental AniList idMal catalog query
    }
  }

  const aniToMalMap = await getClixAniToMalMap();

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

  const variables: Record<string, unknown> = {
    page,
    perPage,
    sort: [sort],
  };
  if (q) variables.search = q;
  if (format) variables.format = format;
  if (genre) variables.genre = genre;
  if (licensedBy) variables.licensedBy = licensedBy;

  const data = await queryAniListBrowser<{
    Page: {
      pageInfo: CatalogPageResponse['pageInfo'];
      media: RawMediaNode[];
    };
  }>(query, variables);

  const items = data.Page.media
    .map((m) => {
      const malId = resolveNodeMalId(m, aniToMalMap);
      return malId ? normalizeSummary(m, malId) : null;
    })
    .filter((item): item is AnimeSummary => Boolean(item));

  const payload: CatalogPageResponse = {
    pageInfo: data.Page.pageInfo,
    items,
  };

  return setClientCached(cacheKey, payload);
}

export async function searchMalSuggestionsFromBrowser(
  queryText: string,
  signal?: AbortSignal
): Promise<GlobalSearchSuggestion[]> {
  const q = queryText.trim();
  if (q.length < 2) return [];

  const cacheKey = `browser_search_mal_v2:${q.toLowerCase()}`;
  const cached = getClientCached<GlobalSearchSuggestion[]>(cacheKey);
  if (cached) return cached;

  const aniToMalMap = await getClixAniToMalMap();

  const gql = `
    query GlobalSearch($search: String) {
      Page(page: 1, perPage: 10) {
        media(type: ANIME, isAdult: false, search: $search, sort: SEARCH_MATCH) {
          ${SUMMARY_FIELDS}
        }
      }
    }
  `;

  const data = await queryAniListBrowser<{ Page: { media: RawMediaNode[] } }>(
    gql,
    { search: q },
    signal
  );

  const items: GlobalSearchSuggestion[] = [];
  for (const m of data.Page.media) {
    const malId = resolveNodeMalId(m, aniToMalMap);
    if (!malId) continue;
    const summary = normalizeSummary(m, malId);
    items.push({
      id: `mal:${malId}`,
      malId,
      tmdbId: null,
      anilistId: m.id,
      mediaType: summary.format === 'MOVIE' ? 'MOVIE' : 'TV',
      title: summary.title,
      originalTitle:
        summary.romajiTitle && summary.romajiTitle !== summary.title ? summary.romajiTitle : null,
      releaseYear: summary.seasonYear,
      posterImage: summary.coverImage,
      score: summary.averageScore,
      overview: summary.description,
      source: 'mal',
    });
    if (items.length >= 8) break;
  }

  return setClientCached(cacheKey, items, 2 * 60 * 1000);
}

export async function resolveMalIdFromBrowser(opts: {
  title: string;
  originalTitle?: string | null;
  mediaType?: 'TV' | 'MOVIE';
  year?: number | null;
}): Promise<number> {
  const title = opts.title.trim();
  const originalTitle = (opts.originalTitle ?? '').trim();
  const mediaType = opts.mediaType === 'MOVIE' ? 'MOVIE' : 'TV';
  const targetYear = opts.year && opts.year > 1950 ? opts.year : null;

  const cacheKey = `browser_resolve_mal_v2:${mediaType}:${title.toLowerCase()}:${originalTitle.toLowerCase()}:${targetYear ?? ''}`;
  const cached = getClientCached<number>(cacheKey);
  if (cached) return cached;

  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const targetEn = norm(title);
  const targetOrig = norm(originalTitle);

  // 1. Fast static Clix index lookup first (zero external API rate limits)
  const clix = await loadClixIndex();
  if (clix) {
    const clixMatches: Array<{ malId: number; score: number }> = [];
    for (const [malStr, tuple] of Object.entries(clix.n)) {
      const en = tuple[1] ? norm(tuple[1]) : '';
      const ro = tuple[2] ? norm(tuple[2]) : '';
      const fmt = tuple[3] || '';
      const yr = tuple[7] || 0;
      const exact =
        (targetEn && (en === targetEn || ro === targetEn)) ||
        (targetOrig && (en === targetOrig || ro === targetOrig));
      if (!exact) continue;
      let score = 120;
      if (mediaType === 'MOVIE') score += fmt === 'MOVIE' ? 35 : -15;
      else score += fmt !== 'MOVIE' ? 25 : -10;
      if (targetYear && yr) {
        if (yr === targetYear) score += 30;
        else if (Math.abs(yr - targetYear) <= 1) score += 12;
      }
      clixMatches.push({ malId: Number(malStr), score });
    }
    if (clixMatches.length > 0) {
      clixMatches.sort((a, b) => b.score - a.score);
      return setClientCached(cacheKey, clixMatches[0].malId, 6 * 60 * 60 * 1000);
    }
  }

  // 2. Fallback minimal AniList idMal query
  const aniToMalMap = clix?.a ?? {};
  const gql = `
    query ResolveAnimeMalId($search: String) {
      Page(page: 1, perPage: 8) {
        media(type: ANIME, isAdult: false, search: $search, sort: SEARCH_MATCH) {
          id
          idMal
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
    idMal: number | null;
    format: string | null;
    seasonYear: number | null;
    popularity: number | null;
    title: { english: string | null; romaji: string; native: string | null };
  }

  const candidates: Array<ResolveCandidate & { resolvedMalId: number }> = [];

  for (const q of [title, originalTitle]) {
    if (!q) continue;
    const data = await queryAniListBrowser<{ Page: { media: ResolveCandidate[] } }>(gql, {
      search: q,
    });
    for (const item of data.Page.media) {
      const resolvedMalId = resolveNodeMalId(item, aniToMalMap);
      if (!resolvedMalId) continue;
      if (!candidates.some((c) => c.resolvedMalId === resolvedMalId)) {
        candidates.push({ ...item, resolvedMalId });
      }
    }
    if (candidates.length >= 6) break;
  }

  if (candidates.length === 0) {
    throw new Error('No matching MAL anime entry found');
  }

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
    return { malId: c.resolvedMalId, score: exactMatch + partialMatch + formatMatch + yearMatch + pop };
  });

  ranked.sort((a, b) => b.score - a.score);
  return setClientCached(cacheKey, ranked[0].malId, 6 * 60 * 60 * 1000);
}

export async function fetchWatchOrderFromBrowser(malId: number): Promise<WatchOrderResponse> {
  const cacheKey = `browser_watch_order_mal_v2:${malId}`;
  const cached = getClientCached<WatchOrderResponse>(cacheKey);
  if (cached) return cached;

  const existing = inflightRequests.get(cacheKey);
  if (existing) return existing as Promise<WatchOrderResponse>;

  const promise = getClixAniToMalMap()
    .then((aniToMalMap) =>
      resolveWatchOrder(malId, (q, vars) => queryAniListBrowser(q, vars), aniToMalMap)
    )
    .then((base) => enrichWatchOrderWithClix(base))
    .then((res) => setClientCached(cacheKey, res, 6 * 60 * 60 * 1000))
    .finally(() => inflightRequests.delete(cacheKey));

  inflightRequests.set(cacheKey, promise);
  return promise;
}

export async function fetchAnimeDetailFromBrowser(
  malId: number,
  onEnriched?: (enriched: AnimeDetail) => void
): Promise<AnimeDetail> {
  const cacheKey = `browser_detail_mal_v4:${malId}`;
  const swrKey = `detail_mal_v4:${malId}`;
  const cached = getClientCached<AnimeDetail>(cacheKey);
  if (cached) return cached;

  const existing = inflightRequests.get(cacheKey);
  if (existing) return existing as Promise<AnimeDetail>;

  const swrCached = readSwrCache<AnimeDetail>(swrKey, 12 * 60 * 60 * 1000);
  if (swrCached && onEnriched) {
    onEnriched(swrCached);
  }

  const promise = (async (): Promise<AnimeDetail> => {
    const query = `
      query AnimeDetailByMal($idMal: Int!) {
        Media(idMal: $idMal, type: ANIME, isAdult: false) {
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
                idMal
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
            idMal?: number | null;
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
        url: string;
        site: string;
      }>;
      externalLinks?: RawExternalLinkData[];
      recommendations?: {
        nodes?: Array<{
          mediaRecommendation: RawMediaNode | null;
        }>;
      };
    }

    interface MalStatsFields {
      malScore?: number | null;
      malRank?: number | null;
      malPopularityRank?: number | null;
      malMembers?: number | null;
      malScoringUsers?: number | null;
    }

    interface MalAnimeEndpointRes {
      configured?: boolean;
      summary?: AnimeSummary | null;
      node?: RawMalAnimeNode | null;
      malStats?: MalStatsFields | null;
    }

    const [malResult, aniResult, aniToMalMap] = await Promise.all([
      fetch(`/api/mal/anime/${malId}`, { signal: AbortSignal.timeout(getAdaptiveTimeoutMs(9000)) })
        .then(async (r) => (r.ok ? ((await r.json()) as MalAnimeEndpointRes) : null))
        .catch(() => null),
      queryAniListBrowser<{ Media: RawDetailNode | null }>(query, { idMal: malId }).catch(() => ({
        Media: null,
      })),
      getClixAniToMalMap(),
    ]);

    const malNode = malResult?.configured ? malResult.node ?? null : null;
    const malSummary = malResult?.configured ? malResult.summary ?? null : null;
    const malStats = malResult?.malStats ?? null;
    const m = aniResult.Media;

    if (!malSummary && !m) {
      if (swrCached) return swrCached;
      throw new Error('Anime series not found');
    }

    const aniBase = m ? normalizeSummary(m, malId) : null;
    const resolvedMalScore =
      malSummary?.malScore ?? malStats?.malScore ?? null;
    const base: AnimeSummary = malSummary
      ? {
          ...malSummary,
          id: malId,
          idMal: malId,
          anilistId: m?.id ?? null,
          malScore: resolvedMalScore,
          malRank: malSummary.malRank ?? malStats?.malRank ?? null,
          malPopularityRank:
            malSummary.malPopularityRank ?? malStats?.malPopularityRank ?? null,
          malMembers: malSummary.malMembers ?? malStats?.malMembers ?? null,
          malScoringUsers:
            malSummary.malScoringUsers ?? malStats?.malScoringUsers ?? null,
          coverColor: aniBase?.coverColor ?? null,
          bannerImage: aniBase?.bannerImage ?? null,
          nextAiringEpisode: aniBase?.nextAiringEpisode ?? null,
          studios: malSummary.studios.length > 0 ? malSummary.studios : aniBase?.studios ?? [],
          genres: malSummary.genres.length > 0 ? malSummary.genres : aniBase?.genres ?? [],
          episodes: malSummary.episodes ?? aniBase?.episodes ?? null,
          duration: malSummary.duration ?? aniBase?.duration ?? null,
          averageScore: malSummary.averageScore ?? aniBase?.averageScore ?? null,
          siteUrl: `https://myanimelist.net/anime/${malId}`,
        }
      : {
          ...aniBase!,
          id: malId,
          idMal: malId,
          anilistId: m!.id,
          malScore: resolvedMalScore,
          malRank: malStats?.malRank ?? null,
          malPopularityRank: malStats?.malPopularityRank ?? null,
          malMembers: malStats?.malMembers ?? null,
          malScoringUsers: malStats?.malScoringUsers ?? null,
          averageScore:
            resolvedMalScore !== null
              ? Math.round(resolvedMalScore * 10)
              : aniBase!.averageScore,
          popularity: malStats?.malMembers ?? aniBase!.popularity,
          siteUrl: `https://myanimelist.net/anime/${malId}`,
        };

    // Merge relations keyed strictly by official MAL ID
    const relationsMap = new Map<number, AnimeRelationItem>();
    for (const rel of malNode?.related_anime ?? []) {
      if (!rel.node?.id) continue;
      relationsMap.set(rel.node.id, {
        id: rel.node.id,
        relationType: (rel.relation_type_formatted || rel.relation_type || 'RELATED')
          .replace(/_/g, ' ')
          .toUpperCase(),
        title: rel.node.alternative_titles?.en?.trim() || rel.node.title,
        format: rel.node.media_type ? mapMalFormat(rel.node.media_type) : null,
        episodes: rel.node.num_episodes ?? null,
        coverImage: rel.node.main_picture?.large || rel.node.main_picture?.medium || null,
      });
    }
    for (const edge of m?.relations?.edges ?? []) {
      if (edge.node.type !== 'ANIME' || edge.node.isAdult) continue;
      const relMalId = resolveNodeMalId(edge.node, aniToMalMap);
      if (!relMalId || relationsMap.has(relMalId)) continue;
      relationsMap.set(relMalId, {
        id: relMalId,
        relationType: edge.relationType.replace(/_/g, ' '),
        title: edge.node.title.english || edge.node.title.romaji,
        format: edge.node.format ?? null,
        episodes: edge.node.episodes ?? null,
        coverImage: edge.node.coverImage?.large ?? null,
      });
    }

    // Merge recommendations keyed strictly by official MAL ID
    const recsMap = new Map<number, AnimeSummary>();
    for (const rec of malNode?.recommendations ?? []) {
      if (!rec.node?.id) continue;
      recsMap.set(rec.node.id, normalizeMalSummary(rec.node));
    }
    for (const n of m?.recommendations?.nodes ?? []) {
      const rec = n.mediaRecommendation;
      if (!rec) continue;
      const recMalId = resolveNodeMalId(rec, aniToMalMap);
      if (!recMalId || recsMap.has(recMalId)) continue;
      recsMap.set(recMalId, normalizeSummary(rec, recMalId));
    }

    const baselineProviders = buildBaselineStreamingProviders(m?.externalLinks ?? []);
    const baseStreamingLinks = attachPlatformFallbackToEpisodes(
      (m?.streamingEpisodes ?? []).map((ep) => ({
        title: ep.title,
        thumbnail: null,
        url: normalizeStreamingUrl(ep.url),
        site: ep.site,
      })),
      baselineProviders
    );

    const detail: AnimeDetail = {
      ...base,
      titleLogo: null,
      bannerSrcSet: null,
      heroPoster: base.coverImage,
      tags: (m?.tags ?? [])
        .filter((t) => !t.isMediaSpoiler)
        .slice(0, 8)
        .map((t) => ({ name: t.name, rank: t.rank })),
      trailer: m?.trailer ?? null,
      staff: (m?.staff?.edges ?? []).map((edge) => ({
        id: edge.node.id,
        role: edge.role,
        name: edge.node.name.full,
        nativeName: edge.node.name.native ?? null,
      })),
      characters: (m?.characters?.edges ?? []).map((edge) => {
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
      relations: [...relationsMap.values()].slice(0, 12),
      streamingEpisodes: baseStreamingLinks,
      streamingProviders: baselineProviders,
      recommendations: [...recsMap.values()].slice(0, 12),
    };

    detail.editorialSynopsis = buildEditorialSynopsis(detail);

    // Emit immediate detail metadata before waiting for TMDB episode stills so slow connections show the page right away
    if (onEnriched) {
      const immediateDetail: AnimeDetail = swrCached
        ? {
            ...detail,
            titleLogo: swrCached.titleLogo ?? detail.titleLogo,
            bannerImage: swrCached.bannerImage || detail.bannerImage,
            bannerSrcSet: swrCached.bannerSrcSet ?? detail.bannerSrcSet,
            heroPoster: swrCached.heroPoster || detail.heroPoster,
            streamingProviders:
              (swrCached.streamingProviders?.length ?? 0) > 0
                ? swrCached.streamingProviders
                : detail.streamingProviders,
            streamingEpisodes:
              swrCached.streamingEpisodes.length > 0
                ? swrCached.streamingEpisodes
                : detail.streamingEpisodes,
          }
        : detail;
      onEnriched(immediateDetail);
    }

    const { startMonth, startDate } = extractEnrichDateHints({
      malStartDate: malNode?.start_date ?? null,
      malSeason: malNode?.start_season?.season ?? null,
      aniStartDate: m?.startDate ?? null,
      season: base.season,
      seasonYear: base.seasonYear,
    });
    const airedEpisodes =
      base.nextAiringEpisode?.episode && base.nextAiringEpisode.episode > 1
        ? base.nextAiringEpisode.episode - 1
        : null;

    // Enrich with 100% TMDB episode stills, clearlogos, backdrops & streaming providers keyed by MAL ID
    try {
      const res = await fetch('/api/enrich/detail', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(getAdaptiveTimeoutMs(22000)),
        body: JSON.stringify({
          id: malId,
          anilistId: base.anilistId ?? m?.id ?? null,
          title: base.title,
          romajiTitle: base.romajiTitle,
          format: base.format,
          status: base.status,
          duration: base.duration,
          episodes: base.episodes,
          seasonYear: base.seasonYear,
          startMonth,
          startDate,
          airedEpisodes,
          nextAiringEpisode: base.nextAiringEpisode ?? null,
          streamingEpisodes: baseStreamingLinks,
          externalLinks: m?.externalLinks ?? [],
        }),
      });
      if (res.ok) {
        const enriched = (await res.json()) as {
          titleLogo: string | null;
          heroBackdrop: string | null;
          bannerSrcSet: string | null;
          heroPoster: string | null;
          streamingProviders: StreamingProviderItem[];
          streamingEpisodes: StreamingEpisodeItem[];
        };
        const resolvedProviders =
          enriched.streamingProviders.length > 0
            ? enriched.streamingProviders
            : detail.streamingProviders ?? [];
        const merged: AnimeDetail = {
          ...detail,
          titleLogo: enriched.titleLogo ?? null,
          bannerImage: enriched.heroBackdrop || detail.bannerImage,
          bannerSrcSet: enriched.bannerSrcSet ?? null,
          heroPoster: enriched.heroPoster || detail.coverImage,
          streamingProviders: resolvedProviders,
          streamingEpisodes: attachPlatformFallbackToEpisodes(
            enriched.streamingEpisodes,
            resolvedProviders
          ),
        };
        setClientCached(cacheKey, merged);
        writeSwrCache(swrKey, merged);
        onEnriched?.(merged);
        return merged;
      }
    } catch {
      // Non-fatal fallback: preserves zero non-TMDB episode stills
    }

    onEnriched?.(detail);
    return setClientCached(cacheKey, detail, 60 * 1000);
  })().finally(() => inflightRequests.delete(cacheKey));

  inflightRequests.set(cacheKey, promise);
  return promise;
}

export async function fetchSeasonEpisodesFromBrowser(
  seasonMalId: number
): Promise<SeasonEpisodesResponse> {
  const cacheKey = `browser_season_eps_mal_v3:${seasonMalId}`;
  const cached = getClientCached<SeasonEpisodesResponse>(cacheKey);
  if (cached) return cached;

  const query = `
    query SeasonEpisodesByMal($idMal: Int!) {
      Media(idMal: $idMal, type: ANIME, isAdult: false) {
        id
        idMal
        title {
          english
          romaji
        }
        format
        status
        episodes
        duration
        season
        seasonYear
        startDate {
          year
          month
          day
        }
        nextAiringEpisode {
          airingAt
          episode
          timeUntilAiring
        }
        streamingEpisodes {
          title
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

  interface RawSeasonEpsNode {
    id: number;
    idMal?: number | null;
    title: { english: string | null; romaji: string };
    format: string | null;
    status: string | null;
    episodes: number | null;
    duration: number | null;
    season?: string | null;
    seasonYear?: number | null;
    startDate?: { year: number | null; month: number | null; day: number | null } | null;
    nextAiringEpisode?: { airingAt: number; episode: number; timeUntilAiring: number } | null;
    streamingEpisodes?: Array<{
      title: string;
      url: string;
      site: string;
    }>;
    externalLinks?: RawExternalLinkData[];
  }

  const [malRes, aniData] = await Promise.all([
    fetch(`/api/mal/anime/${seasonMalId}`, { signal: AbortSignal.timeout(getAdaptiveTimeoutMs(9000)) })
      .then(async (r) =>
        r.ok
          ? ((await r.json()) as {
              configured?: boolean;
              summary?: AnimeSummary | null;
              node?: RawMalAnimeNode | null;
            })
          : null
      )
      .catch(() => null),
    queryAniListBrowser<{ Media: RawSeasonEpsNode | null }>(query, { idMal: seasonMalId }).catch(
      () => ({ Media: null })
    ),
  ]);

  const m = aniData.Media;
  const malNode = malRes?.configured ? malRes.node ?? null : null;
  const malSummary = malRes?.configured ? malRes.summary ?? null : null;

  if (!malSummary && !m) {
    throw new Error('Anime season not found');
  }

  const resolvedTitle = malSummary?.title || m?.title.english || m?.title.romaji || `MAL #${seasonMalId}`;
  const romajiTitle = malSummary?.romajiTitle || m?.title.romaji || resolvedTitle;
  const format = malSummary?.format || m?.format || 'TV';
  const status = malSummary?.status || m?.status || 'UNKNOWN';
  const episodes = malSummary?.episodes ?? m?.episodes ?? null;
  const duration = malSummary?.duration ?? m?.duration ?? null;
  const season = malSummary?.season || m?.season || null;
  const seasonYear = malSummary?.seasonYear ?? m?.seasonYear ?? null;
  const { startMonth, startDate } = extractEnrichDateHints({
    malStartDate: malNode?.start_date ?? null,
    malSeason: malNode?.start_season?.season ?? null,
    aniStartDate: m?.startDate ?? null,
    season,
    seasonYear,
  });
  const airedEpisodes =
    m?.nextAiringEpisode?.episode && m.nextAiringEpisode.episode > 1
      ? m.nextAiringEpisode.episode - 1
      : null;

  const res = await fetch('/api/enrich/episodes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(getAdaptiveTimeoutMs(22000)),
    body: JSON.stringify({
      id: seasonMalId,
      anilistId: m?.id ?? null,
      title: resolvedTitle,
      romajiTitle,
      format,
      status,
      episodes,
      duration,
      seasonYear,
      startMonth,
      startDate,
      airedEpisodes,
      nextAiringEpisode: m?.nextAiringEpisode ?? null,
      siteUrl: `https://myanimelist.net/anime/${seasonMalId}`,
      streamingEpisodes: (m?.streamingEpisodes ?? []).map((ep) => ({
        ...ep,
        thumbnail: null,
      })),
      externalLinks: m?.externalLinks ?? [],
    }),
  });

  if (!res.ok) {
    throw new Error(`Unable to enrich season episodes (${res.status})`);
  }

  const payload = (await res.json()) as SeasonEpisodesResponse;
  return setClientCached(cacheKey, payload);
}

async function runBrowserAliasedSearchBatch(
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
    streamingEpisodes { title thumbnail url site }
    nextAiringEpisode { airingAt episode timeUntilAiring }
    relations {
      edges {
        relationType
        node {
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
          streamingEpisodes { title thumbnail url site }
          nextAiringEpisode { airingAt episode timeUntilAiring }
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
      const data = await queryAniListBrowser<Record<string, { media: ReleaseMetaNode[] }>>(
        gql,
        variables
      );
      for (const item of chunk) {
        out[item.alias] = (data[item.alias]?.media ?? []).map((node) => ({
          ...node,
          streamingEpisodes: (node.streamingEpisodes ?? []).map((se) => ({
            title: se.title,
            thumbnail: se.thumbnail ?? null,
            url: se.url,
            site: se.site,
          })),
        }));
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

function dedupeReleaseMetaNodes(nodes: ReleaseMetaNode[]): ReleaseMetaNode[] {
  const byId = new Map<number, ReleaseMetaNode>();
  for (const n of nodes) {
    if (n && !byId.has(n.id)) {
      byId.set(n.id, n);
    }
  }
  return [...byId.values()];
}

async function resolveBatchReleasesFromBrowser(
  requests: ParsedNyaaReleasesResponse['seriesRequests']
): Promise<Map<string, ResolvedReleaseSeries | null>> {
  const resolvedMap = new Map<string, ResolvedReleaseSeries | null>();
  const uncached: Array<(typeof requests)[number] & { alias: string; cacheKey: string }> = [];

  requests.forEach((reqItem, idx) => {
    const cacheKey = `browser_release_meta_mal_v3:${reqItem.animeTitle.toLowerCase()}::s${reqItem.seasonNumber ?? 1}::p${reqItem.partNumber ?? 1}`;
    const hit = getClientCached<ResolvedReleaseSeries | null>(cacheKey);
    if (hit !== null || clientCache.has(cacheKey)) {
      resolvedMap.set(reqItem.key, hit);
    } else {
      uncached.push({ ...reqItem, alias: `q${idx}`, cacheKey });
    }
  });

  if (uncached.length === 0) return resolvedMap;

  const [aniToMalMap, pass1Results] = await Promise.all([
    getClixAniToMalMap(),
    runBrowserAliasedSearchBatch(
      uncached.map((item) => ({
        alias: item.alias,
        search: sanitizeAniListSearchString(item.animeTitle),
      }))
    ),
  ]);

  const pass2Queries: Array<{ alias: string; search: string }> = [];
  for (const item of uncached) {
    if ((pass1Results[item.alias] ?? []).length === 0) {
      const fb = buildFallbackSearchString(item.animeTitle);
      if (fb) pass2Queries.push({ alias: item.alias, search: fb });
    }
  }
  const pass2Results =
    pass2Queries.length > 0 ? await runBrowserAliasedSearchBatch(pass2Queries) : {};

  // Try anchor queries when Pass 1 & 2 yielded no candidates or failed titleScore threshold
  const pass3Queries: Array<{ alias: string; search: string; parentAlias: string }> = [];
  for (const item of uncached) {
    const combined12 = dedupeReleaseMetaNodes([
      ...(pass1Results[item.alias] ?? []),
      ...(pass2Results[item.alias] ?? []),
    ]);
    const prelimBest =
      combined12.length > 0
        ? pickBestReleaseCandidate(
            combined12,
            item.animeTitle,
            item.seasonNumber,
            item.partNumber,
            item.yearHint,
            aniToMalMap
          )
        : null;
    if (!prelimBest) {
      const anchors = buildAnchorSearchQueries(item.animeTitle).slice(0, 2);
      anchors.forEach((anchor, aIdx) => {
        pass3Queries.push({
          alias: `${item.alias}_a${aIdx}`,
          search: anchor,
          parentAlias: item.alias,
        });
      });
    }
  }
  const pass3Raw =
    pass3Queries.length > 0
      ? await runBrowserAliasedSearchBatch(
          pass3Queries.map(({ alias, search }) => ({ alias, search }))
        )
      : {};
  const pass3Results: Record<string, ReleaseMetaNode[]> = {};
  for (const pq of pass3Queries) {
    const hits = pass3Raw[pq.alias] ?? [];
    if (hits.length > 0) {
      pass3Results[pq.parentAlias] = [...(pass3Results[pq.parentAlias] ?? []), ...hits];
    }
  }

  const unresolvedForClix: typeof uncached = [];

  for (const item of uncached) {
    const candidates = dedupeReleaseMetaNodes([
      ...(pass1Results[item.alias] ?? []),
      ...(pass2Results[item.alias] ?? []),
      ...(pass3Results[item.alias] ?? []),
    ]);

    if (candidates.length === 0) {
      unresolvedForClix.push(item);
      continue;
    }

    const best = pickBestReleaseCandidate(
      candidates,
      item.animeTitle,
      item.seasonNumber,
      item.partNumber,
      item.yearHint,
      aniToMalMap
    );
    if (!best) {
      unresolvedForClix.push(item);
      continue;
    }
    setClientCached(item.cacheKey, best, 6 * 60 * 60 * 1000);
    resolvedMap.set(item.key, best);
  }

  if (unresolvedForClix.length > 0) {
    const clixIndex = await loadClixIndex();
    const clixNodes = clixIndex ? Object.entries(clixIndex.n) : [];
    const normTitle = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

    for (const item of unresolvedForClix) {
      const targetNorm = normTitle(sanitizeAniListSearchString(item.animeTitle) || item.animeTitle);
      let clixBest: ResolvedReleaseSeries | null = null;
      if (targetNorm.length >= 3 && clixNodes.length > 0) {
        let bestScore = -1;
        for (const [malIdStr, tuple] of clixNodes) {
          const malId = Number(malIdStr);
          if (!Number.isInteger(malId) || malId <= 0) continue;
          const [anilistId, titleEn, titleRo, format, , , , year, avgScore, coverPath] = tuple;
          const enNorm = normTitle(titleEn || '');
          const roNorm = normTitle(titleRo || '');
          let matchScore = 0;
          if (enNorm === targetNorm || roNorm === targetNorm) {
            matchScore = 100;
          } else if (
            targetNorm.length >= 5 &&
            ((enNorm && (enNorm.includes(targetNorm) || targetNorm.includes(enNorm))) ||
              (roNorm && (roNorm.includes(targetNorm) || targetNorm.includes(roNorm))))
          ) {
            matchScore = 60;
          }
          if (matchScore === 0) continue;
          if (item.yearHint && year === item.yearHint) matchScore += 25;
          if (matchScore > bestScore) {
            bestScore = matchScore;
            const cover =
              coverPath && coverPath.startsWith('http')
                ? coverPath
                : coverPath
                  ? `https://cdn.myanimelist.net/images/anime/${coverPath}`
                  : null;
            const struct = extractSeriesStructure(
              titleEn || null,
              titleRo || titleEn || item.animeTitle,
              item.seasonNumber,
              item.partNumber
            );
            clixBest = {
              anime: {
                id: malId,
                anilistId: anilistId || null,
                title: (titleEn || titleRo || item.animeTitle).trim(),
                romajiTitle: titleRo || titleEn || item.animeTitle,
                coverImage: cover,
                bannerImage: null,
                coverColor: null,
                format: format || 'TV',
                averageScore: avgScore || null,
                seasonYear: year || null,
                studios: [],
                nextAiringEpisode: null,
              },
              mainSeriesTitle: struct.mainSeriesTitle || titleEn || titleRo || item.animeTitle,
              seasonLabel:
                item.seasonNumber && item.seasonNumber > 1
                  ? `Season ${item.seasonNumber}`
                  : struct.seasonLabel,
              partLabel: item.partNumber ? `Part ${item.partNumber}` : struct.partLabel,
              resolvedSeasonNum: struct.resolvedSeasonNum,
              streamingEpisodes: [],
            };
          }
        }
      }
      setClientCached(item.cacheKey, clixBest, clixBest ? 60 * 60 * 1000 : 2 * 60 * 1000);
      resolvedMap.set(item.key, clixBest);
    }
  }

  return resolvedMap;
}

export async function fetchReleasesViaBrowser(
  queryParams: URLSearchParams,
  onEpisodeStillsReady?: (response: NewReleasesResponse) => void,
  initialEnrichLimit = 6
): Promise<NewReleasesResponse> {
  const swrKey = `releases:${queryParams.toString()}`;
  const swrCached = readSwrCache<NewReleasesResponse>(swrKey, 6 * 60 * 60 * 1000);
  if (swrCached && onEpisodeStillsReady) {
    onEpisodeStillsReady(swrCached);
  }

  const requestParsed = async (): Promise<ParsedNyaaReleasesResponse> => {
    const res = await fetch(`/api/releases?${queryParams.toString()}`, {
      cache: 'no-store',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(getAdaptiveTimeoutMs(18000)),
    });
    const rawText = await res.text();
    const trimmed = rawText.trim();
    if (!trimmed.startsWith('{')) {
      const titleMatch = trimmed.match(/<title[^>]*>([^<]+)<\/title>/i);
      const pageTitle = titleMatch ? titleMatch[1].trim() : 'HTML page';
      const isCookieCheck =
        res.url.includes('__cookie_check') || /cookie\s*check/i.test(pageTitle);
      const isWarmup = /starting\s*server/i.test(pageTitle);
      const err = new Error(
        isCookieCheck
          ? 'Preview session cookie expired (Cookie check). Click Reload Page to refresh your session.'
          : isWarmup
            ? `__WARMUP__:${res.status}`
            : `Release API returned "${pageTitle}" (HTTP ${res.status}) instead of JSON.`
      );
      if (isCookieCheck) err.name = 'CookieCheckError';
      throw err;
    }
    const parsed = JSON.parse(trimmed) as ParsedNyaaReleasesResponse & {
      error?: string;
      relayError?: string | null;
      scriptConfigured?: boolean;
    };
    if (!res.ok) {
      let msg = parsed.error || `Feed error (${res.status})`;
      if (parsed.relayError && !msg.includes(parsed.relayError)) {
        msg = `${msg} (${parsed.relayError})`;
      }
      throw new Error(msg);
    }
    return parsed;
  };

  let parsedFeed: ParsedNyaaReleasesResponse | null = null;
  const retryDelays = [1200, 2200];
  for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
    try {
      parsedFeed = await requestParsed();
      break;
    } catch (err) {
      const isWarmup = err instanceof Error && err.message.startsWith('__WARMUP__:');
      const isCookieCheck = err instanceof Error && err.name === 'CookieCheckError';
      if ((isWarmup || !isCookieCheck) && attempt < retryDelays.length) {
        await new Promise((r) => setTimeout(r, retryDelays[attempt]));
        continue;
      }
      if (swrCached) {
        onEpisodeStillsReady?.(swrCached);
        return swrCached;
      }
      if (isWarmup) {
        throw new Error(
          'Server is still warming up. Please wait a moment and click Retry Sync.'
        );
      }
      throw err;
    }
  }

  if (!parsedFeed) {
    if (swrCached) return swrCached;
    throw new Error('Unable to load new episode releases');
  }

  const seriesMap = await resolveBatchReleasesFromBrowser(parsedFeed.seriesRequests);

  const swrById = new Map<string, NewReleaseItem>(
    (swrCached?.items ?? []).map((item) => [item.id, item])
  );

  const finalDeduped = new Map<string, NewReleaseItem>();
  parsedFeed.entries.forEach((entry, idx) => {
    const series = seriesMap.get(entry.seriesKey) ?? null;
    const fallbackStruct = extractSeriesStructure(
      entry.animeTitle,
      entry.animeTitle,
      entry.seasonNumber,
      entry.partNumber
    );

    const id = entry.id || `${entry.publishedAt}-${idx}`;
    const prevCached = swrById.get(id);

    const item: NewReleaseItem = {
      id,
      rawTitle: entry.rawTitle,
      animeTitle: entry.animeTitle,
      mainSeriesTitle: series?.mainSeriesTitle ?? fallbackStruct.mainSeriesTitle,
      releaseGroup: entry.releaseGroup,
      seasonNumber: entry.seasonNumber ?? series?.resolvedSeasonNum ?? null,
      partNumber: entry.partNumber,
      seasonLabel: series?.seasonLabel ?? fallbackStruct.seasonLabel,
      partLabel: series?.partLabel ?? fallbackStruct.partLabel,
      episodeNumber: entry.episodeNumber,
      episodeLabel: entry.episodeLabel,
      episodeTitle: prevCached?.episodeTitle ?? null,
      episodeThumbnail:
        prevCached?.episodeThumbnail ??
        (series?.anime.bannerImage || series?.anime.coverImage || null),
      isEpisodeStill: Boolean(prevCached?.isEpisodeStill && prevCached.episodeThumbnail),
      thumbnailSource:
        prevCached?.thumbnailSource ??
        (series?.anime.bannerImage || series?.anime.coverImage ? 'series-art' : null),
      isUpcoming: false,
      airingAt: null,
      resolution: entry.resolution,
      videoCodec: entry.videoCodec,
      audioType: entry.audioType,
      sourceTag: entry.sourceTag,
      pubDate: entry.pubDate,
      publishedAt: entry.publishedAt,
      category: entry.category,
      anime: series?.anime ?? null,
    };

    const postKey = series
      ? `mal:${series.anime.id}::${entry.episodeLabel ?? item.id}`
      : `raw:${entry.animeTitle.toLowerCase().replace(/[^a-z0-9]/g, '')}::${entry.episodeLabel ?? item.id}`;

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

  for (const it of items) {
    if (!it.anime?.id) continue;
    const matchedEntry = parsedFeed.entries.find(
      (e) =>
        (it.anime && seriesMap.get(e.seriesKey)?.anime.id === it.anime.id && e.episodeLabel === it.episodeLabel) ||
        e.id === it.id
    );
    const series = matchedEntry ? seriesMap.get(matchedEntry.seriesKey) ?? null : null;
    if (series?.streamingEpisodes?.length) {
      releaseStreamingEpisodesCache.set(it.anime.id, series.streamingEpisodes);
    }
  }

  // Build upcoming scheduled episodes from resolved currently-airing series
  const nowSec = Math.floor(Date.now() / 1000);
  const releasedMalEpKeys = new Set<string>(
    items
      .filter((it) => it.anime?.id && it.episodeNumber !== null)
      .map((it) => `${it.anime!.id}:${it.episodeNumber}`)
  );
  const upcomingByMal = new Map<number, NewReleaseItem>();
  for (const it of items) {
    const anime = it.anime;
    const nextEp = anime?.nextAiringEpisode;
    if (!anime?.id || !nextEp || !nextEp.airingAt || nextEp.airingAt <= nowSec) continue;
    if (upcomingByMal.has(anime.id)) continue;
    if (releasedMalEpKeys.has(`${anime.id}:${nextEp.episode}`)) continue;

    const epPadded = String(nextEp.episode).padStart(2, '0');
    const seriesArt = anime.bannerImage || anime.coverImage || null;
    upcomingByMal.set(anime.id, {
      id: `upcoming:${anime.id}:${nextEp.episode}`,
      rawTitle: `${it.mainSeriesTitle} - Episode ${epPadded}`,
      animeTitle: anime.title,
      mainSeriesTitle: it.mainSeriesTitle,
      releaseGroup: it.releaseGroup,
      seasonNumber: it.seasonNumber,
      partNumber: it.partNumber,
      seasonLabel: it.seasonLabel,
      partLabel: it.partLabel,
      episodeNumber: nextEp.episode,
      episodeLabel: `EP ${epPadded}`,
      episodeTitle: 'Scheduled Broadcast',
      episodeThumbnail: seriesArt,
      isEpisodeStill: false,
      thumbnailSource: seriesArt ? 'series-art' : null,
      isUpcoming: true,
      airingAt: nextEp.airingAt,
      resolution: it.resolution,
      videoCodec: it.videoCodec,
      audioType: it.audioType,
      sourceTag: it.sourceTag,
      pubDate: new Date(nextEp.airingAt * 1000).toUTCString(),
      publishedAt: nextEp.airingAt * 1000,
      category: it.category,
      anime,
    });
  }
  const upcomingItems = [...upcomingByMal.values()].sort(
    (a, b) => (a.airingAt ?? 0) - (b.airingAt ?? 0)
  );

  const initialResponse: NewReleasesResponse = {
    via: parsedFeed.via,
    scriptConfigured: parsedFeed.scriptConfigured,
    uploader: parsedFeed.uploader,
    totalFetched: parsedFeed.totalFetched,
    updatedAt: parsedFeed.updatedAt,
    items,
    upcomingItems,
  };

  // Emit release cards immediately so slow connections don't block the grid while episode stills resolve
  onEpisodeStillsReady?.(initialResponse);

  // Enrich only the initially visible batch (default 6) first to stay fast and within Worker subrequest limits
  const initialCandidates = items
    .slice(0, Math.max(1, initialEnrichLimit))
    .filter((it) => Boolean(it.anime?.id) && !(it.isEpisodeStill && it.episodeThumbnail));

  let finalItems = items;

  if (initialCandidates.length > 0) {
    const patchMap = await enrichReleaseItemsViaBrowser(initialCandidates);
    if (patchMap.size > 0) {
      finalItems = items.map((it) => {
        const ep = patchMap.get(it.id);
        if (!ep) return it;
        return {
          ...it,
          episodeTitle: ep.episodeTitle ?? it.episodeTitle,
          episodeThumbnail: ep.episodeThumbnail ?? it.episodeThumbnail,
          isEpisodeStill: Boolean(ep.isEpisodeStill && ep.episodeThumbnail) || it.isEpisodeStill,
          thumbnailSource: ep.thumbnailSource ?? it.thumbnailSource ?? null,
        };
      });
    }
  }

  const finalResponse: NewReleasesResponse = {
    ...initialResponse,
    items: finalItems,
    upcomingItems,
  };
  writeSwrCache(swrKey, finalResponse);
  onEpisodeStillsReady?.(finalResponse);
  return finalResponse;
}

const releaseStreamingEpisodesCache = new Map<
  number,
  Array<{ title: string; thumbnail: string | null; url?: string; site?: string }>
>();

export async function enrichReleaseItemsViaBrowser(
  itemsToEnrich: NewReleaseItem[]
): Promise<
  Map<
    string,
    {
      episodeTitle: string | null;
      episodeThumbnail: string | null;
      isEpisodeStill: boolean;
      thumbnailSource?: NewReleaseItem['thumbnailSource'];
    }
  >
> {
  const resultMap = new Map<
    string,
    {
      episodeTitle: string | null;
      episodeThumbnail: string | null;
      isEpisodeStill: boolean;
      thumbnailSource?: NewReleaseItem['thumbnailSource'];
    }
  >();

  const targets = itemsToEnrich.filter((it) => Boolean(it.anime?.id)).slice(0, 6);
  if (targets.length === 0) return resultMap;

  const enrichPayload = targets.map((it) => ({
    animeId: it.anime!.id,
    title: it.anime!.title,
    romajiTitle: it.anime!.romajiTitle,
    format: it.anime!.format,
    seasonYear: it.anime!.seasonYear ?? null,
    publishedAt: it.publishedAt,
    bannerImage: it.anime!.bannerImage,
    coverImage: it.anime!.coverImage,
    resolvedSeasonNum: it.seasonNumber ?? 1,
    episodeNumber: it.episodeNumber,
    streamingEpisodes: releaseStreamingEpisodesCache.get(it.anime!.id) ?? [],
  }));

  try {
    const res = await fetch('/api/enrich/release-episodes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(getAdaptiveTimeoutMs(18000)),
      body: JSON.stringify({ requests: enrichPayload }),
    });
    if (res.ok) {
      const json = (await res.json()) as {
        enrichments?: Array<{
          episodeTitle: string | null;
          episodeThumbnail: string | null;
          isEpisodeStill: boolean;
          thumbnailSource?: NewReleaseItem['thumbnailSource'];
        }>;
      };
      if (json.enrichments) {
        targets.forEach((it, idx) => {
          const ep = json.enrichments?.[idx];
          if (ep) {
            resultMap.set(it.id, ep);
          }
        });
      }
    }
  } catch {
    // Non-fatal fallback: preserves null or cached stills
  }

  return resultMap;
}

export function persistReleasesSnapshot(
  queryParams: URLSearchParams,
  response: NewReleasesResponse
): void {
  const swrKey = `releases:${queryParams.toString()}`;
  writeSwrCache(swrKey, response);
}

