import { normalizeAnimeTags } from './shared/animeTags.ts';
import {applyEpisodeArt, hasTmdbStill, tmdbStill, repeatedStills, stillIdentity} from './shared/episodeArt';
import { recoverAired } from './shared/releaseTimeline';
import type {
  AiringScheduleItem,
  AniListStudioItem,
  AnimeAwardItem,
  AnimeDetail,
  AnimeExternalLinkItem,
  AnimeRelationItem,
  AnimeScheduleCalendarResponse,
  AnimeSummary,
  CalendarAirType,
  CatalogPageResponse,
  CharacterDetail,
  CharacterLoreEnrichment,
  CharacterMediaAppearance,
  CharacterVoiceActorEntry,
  GlobalSearchResponse,
  GlobalSearchSuggestion,
  HomeFeedResponse,
  MangaDetail,
  NewReleaseItem,
  NewReleasesResponse,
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
  OFFICIAL_RELEASES_QUERY,
  PLATFORM_LICENSE_MAP,
  SUMMARY_FIELDS,
  mapMalFormat,
  mapOfficialAiringScheduleNodes,
  normalizeMalSummary,
  normalizeStudioNode,
  normalizeSummary,
  sanitizeAniListSearchString,
  type RawExternalLinkData,
  type RawMalAnimeNode,
  type RawMediaNode,
  type ReleasePages,
  collectReleasePages,
  type RawStudioNode,
} from './shared/anilistHelpers';
import { buildEditorialSynopsis } from './shared/editorialSynopsis';
import { enrichWatchOrderWithClix, getClixAniToMalMap, loadClixIndex } from './clixIndex';
import {
  attachPlatformFallbackToEpisodes,
  buildBaselineStreamingProviders,
  normalizeStreamingUrl,
} from './shared/streamingHelpers';
import { resolveWatchOrder } from './shared/watchOrder';
import {
  buildAnimeSnapshot,
  mergeAnimeSnapshots,
  sanitizeSnapshotPayload,
  shouldCheckSnapshotFreshness,
  shouldUpgradeSnapshot,
  type AnimePageSnapshot,
  type SnapshotPublicConfig,
  type SnapshotSaveResult,
} from './shared/animeSnapshot';
import {
  buildCharacterSnapshot,
  buildPublicCharacterSnapshotUrl,
  mergeCharacterSnapshots,
  sanitizeCharacterSnapshotPayload,
  shouldCheckCharacterSnapshotFreshness,
  shouldUpgradeCharacterSnapshot,
  type CharacterPageSnapshot,
  type CharacterSnapshotSaveResult,
} from './shared/characterSnapshot';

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
  const swrKey = `official_releases_v3:${queryParams.toString()}`;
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

// Retry one transient GET, respecting provider backoff and the original deadline.
async function readSchedule(url:string,options:RequestInit) {
  let first:Response;
  try {first=await fetch(url,options)}
  catch(error){
    if(options.signal?.aborted || !navigator.onLine)throw error;
    await new Promise(resolve=>setTimeout(resolve,450));
    return fetch(url,options);
  }
  if(![429,502,503,504].includes(first.status))return first;
  const retry=first.headers.get('Retry-After');
  const delay=retry ? (/^\d+$/.test(retry)?Number(retry)*1000:Date.parse(retry)-Date.now()) : 650;
  if(!Number.isFinite(delay)||delay>2500||first.status===429&&!retry)return first;
  await new Promise(resolve=>setTimeout(resolve,Math.max(250,delay)));
  return fetch(url,options);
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

  const res = await readSchedule(`/api/calendar?${params.toString()}`, {
    signal: AbortSignal.timeout(18000),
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
  year?: number;
  status?: string;
  signal?: AbortSignal;
  format?: string;
  genre?: string;
  tag?: string;
  platform?: string;
  sort?: string;
  page?: number;
  perPage?: number;
}): Promise<CatalogPageResponse> {
  const q = (opts.q ?? '').trim();
  const formatRaw = (opts.format ?? '').trim();
  const tag = opts.tag?.trim() || undefined;
  const genreRaw = (opts.genre ?? '').trim();
  const platformRaw = (opts.platform ?? '').trim();
  const sortRaw = (opts.sort ?? 'POPULARITY_DESC').trim();
  const page = Math.max(1, Math.min(50, opts.page || 1));
  const perPage = Math.max(1, Math.min(30, opts.perPage || 20));

  const format = ALLOWED_FORMATS.has(formatRaw) ? formatRaw : undefined;
  const genre = genreRaw && genreRaw !== 'All Genres' ? genreRaw : undefined;
  const licensedBy = PLATFORM_LICENSE_MAP[platformRaw];
  const sort = ALLOWED_SORTS.has(sortRaw) ? sortRaw : 'POPULARITY_DESC';

  const {year, status, signal} = opts;
  const cacheKey = 'catalog_v4:' + JSON.stringify([q,format,genre,tag,platformRaw,sort,page,perPage,year,status]);
  const cached = getClientCached<CatalogPageResponse>(cacheKey);
  if (cached) return cached;

  // Only use the ranking endpoint when it can filter and sort the entire result set.
  const canUseDirectMalCatalog = !q && !format && !genre && !tag && !licensedBy && !status && !year &&
    (sort === 'POPULARITY_DESC' || sort === 'SCORE_DESC');

  if (canUseDirectMalCatalog) {
    try {
      const params = new URLSearchParams({
        sort,
        page: String(page),
        perPage: String(perPage),
      });


      const malRes = await fetch(`/api/mal/catalog?${params.toString()}`, {
        signal: AbortSignal.any([AbortSignal.timeout(getAdaptiveTimeoutMs(12000)), ...(signal ? [signal] : [])]),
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

  signal?.throwIfAborted();
  const aniToMalMap = await getClixAniToMalMap();
  signal?.throwIfAborted();

  const query = `
    query BrowseAnime(
      $page: Int,
      $perPage: Int,
      $search: String,
      $format: MediaFormat,
      $genre: String,
      $tag: String,
      $status: MediaStatus,
      $year: Int,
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
          tag: $tag,
          status: $status,
          seasonYear: $year,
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
  if (tag) variables.tag = tag;
  if (genre) variables.genre = genre;
  if (status) variables.status = status;
  if (year) variables.year = year;
  if (licensedBy) variables.licensedBy = licensedBy;

  const data = await queryAniListBrowser<{
    Page: {
      pageInfo: CatalogPageResponse['pageInfo'];
      media: RawMediaNode[];
    };
  }>(query, variables, signal);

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

export async function fetchWatchOrderFromBrowser(
  malId: number,
  options?: { bypassCache?: boolean }
): Promise<WatchOrderResponse> {
  const bypassCache = Boolean(options?.bypassCache);
  const cacheKey = `browser_watch_order_mal_v2:${malId}`;
  if (!bypassCache) {
    const cached = getClientCached<WatchOrderResponse>(cacheKey);
    if (cached) return cached;
  }

  const reqKey = bypassCache ? `${cacheKey}:fresh` : cacheKey;
  const existing = inflightRequests.get(reqKey);
  if (existing) return existing as Promise<WatchOrderResponse>;

  const promise = getClixAniToMalMap()
    .then((aniToMalMap) =>
      resolveWatchOrder(malId, (q, vars) => queryAniListBrowser(q, vars), aniToMalMap)
    )
    .then((base) => enrichWatchOrderWithClix(base))
    .then((res) => setClientCached(cacheKey, res, 6 * 60 * 60 * 1000))
    .finally(() => inflightRequests.delete(reqKey));

  inflightRequests.set(reqKey, promise);
  return promise;
}

export async function fetchAnimeDetailFromBrowser(
  malId: number,
  onEnriched?: (enriched: AnimeDetail) => void,
  options?: { bypassCache?: boolean }
): Promise<AnimeDetail> {
  const bypassCache = Boolean(options?.bypassCache);
  const cacheKey = `browser_detail_mal_v6:${malId}`;
  const swrKey = `detail_mal_v6:${malId}`;
  if (!bypassCache) {
    const cached = getClientCached<AnimeDetail>(cacheKey);
    if (cached) return cached;
  }

  const reqKey = bypassCache ? `${cacheKey}:fresh` : cacheKey;
  const existing = inflightRequests.get(reqKey);
  if (existing) return existing as Promise<AnimeDetail>;

  const swrCached = bypassCache ? null : readSwrCache<AnimeDetail>(swrKey, 12 * 60 * 60 * 1000);
  if (swrCached && onEnriched) {
    onEnriched(swrCached);
  }

  const promise = (async (): Promise<AnimeDetail> => {
    const query = `
      query AnimeDetailByMal($idMal: Int!) {
        Media(idMal: $idMal, type: ANIME, isAdult: false) {
          ${SUMMARY_FIELDS}
          synonyms
          tags {
            name
            rank
            isMediaSpoiler isGeneralSpoiler isAdult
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
          characters(perPage: 18, sort: ROLE) {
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
                status
                episodes
                chapters
                volumes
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

    interface RawDetailNode extends RawMediaNode {
      synonyms?: string[] | null;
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
            status?: string | null;
            episodes: number | null;
            chapters?: number | null;
            volumes?: number | null;
            coverImage?: { large: string | null };
          };
        }>;
      };
      streamingEpisodes?: Array<{
        thumbnail?: string | null;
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

    const baselineProviders = buildBaselineStreamingProviders(m?.externalLinks ?? [], base.title);
    const baseStreamingLinks = attachPlatformFallbackToEpisodes(
      (m?.streamingEpisodes ?? []).map((ep) => ({
        title: ep.title,
        thumbnail: ep.thumbnail ?? null,
        url: normalizeStreamingUrl(ep.url),
        site: ep.site,
      })),
      baselineProviders,
      base.title
    );

    const mangaEdges = (m?.relations?.edges ?? []).filter(
      (edge) =>
        edge.node.type === 'MANGA' &&
        !edge.node.isAdult &&
        (edge.relationType === 'SOURCE' || edge.relationType === 'ADAPTATION')
    );
    const preferredSourceEdge =
      mangaEdges.find((e) => e.relationType === 'SOURCE') ?? mangaEdges[0] ?? null;

    const initialSourceMaterial: AnimeDetail['sourceMaterial'] = preferredSourceEdge
      ? {
          source: base.source ?? null,
          title:
            preferredSourceEdge.node.title.english ||
            preferredSourceEdge.node.title.romaji ||
            null,
          format: preferredSourceEdge.node.format ?? null,
          status: preferredSourceEdge.node.status ?? null,
          volumes:
            typeof preferredSourceEdge.node.volumes === 'number' &&
            preferredSourceEdge.node.volumes > 0
              ? preferredSourceEdge.node.volumes
              : null,
          chapters:
            typeof preferredSourceEdge.node.chapters === 'number' &&
            preferredSourceEdge.node.chapters > 0
              ? preferredSourceEdge.node.chapters
              : null,
          malId:
            preferredSourceEdge.node.idMal && preferredSourceEdge.node.idMal > 0
              ? preferredSourceEdge.node.idMal
              : null,
        }
      : {
          source: base.source ?? null,
          title: null,
          format: null,
          status: null,
          volumes: null,
          chapters: null,
          malId: null,
        };

    const baselineExternalLinks: AnimeExternalLinkItem[] = [];
    const seenBaseUrls = new Set<string>();
    for (const l of m?.externalLinks ?? []) {
      const site = l.site?.trim();
      const url = l.url?.trim();
      if (!site || !url || !/^https?:\/\//i.test(url)) continue;
      if ((l.type ?? '').toUpperCase() === 'STREAMING') continue;
      const key = url.replace(/\/+$/, '').toLowerCase();
      if (seenBaseUrls.has(key)) continue;
      seenBaseUrls.add(key);
      const low = site.toLowerCase();
      const cat: AnimeExternalLinkItem['category'] =
        low.includes('twitter') || low === 'x' || low.includes('youtube') || low.includes('instagram')
          ? 'social'
          : low.includes('official') || (l.type ?? '').toUpperCase() !== 'INFO'
            ? 'official'
            : 'info';
      baselineExternalLinks.push({
        site: site === 'Twitter' ? 'X (Twitter)' : site,
        url,
        category: cat,
      });
    }

    const detail: AnimeDetail = {
      ...base,
      titleLogo: null,
      bannerSrcSet: null,
      heroPoster: base.coverImage,
      tags: normalizeAnimeTags(m?.tags),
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
      ageRating: swrCached?.ageRating ?? null,
      externalLinks:
        (swrCached?.externalLinks?.length ?? 0) > 0
          ? swrCached!.externalLinks
          : baselineExternalLinks,
      sourceMaterial: initialSourceMaterial,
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
            awards: swrCached.awards ?? detail.awards,
            ageRating: swrCached.ageRating ?? detail.ageRating,
            externalLinks:
              (swrCached.externalLinks?.length ?? 0) > 0
                ? swrCached.externalLinks
                : detail.externalLinks,
            themeSongs: swrCached.themeSongs ?? detail.themeSongs,
            sourceMaterial: swrCached.sourceMaterial ?? detail.sourceMaterial,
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
    const detailSynonyms = [
      ...(m?.synonyms ?? []),
      ...(malNode?.alternative_titles?.synonyms ?? []),
    ].filter((s): s is string => typeof s === 'string' && s.trim().length > 0);
    const hasSourceCounts = Boolean(
      initialSourceMaterial.volumes || initialSourceMaterial.chapters
    );

    // Enrich with 100% TMDB episode stills, clearlogos, backdrops, awards, theme songs, source manga counts & streaming providers keyed by MAL ID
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
          synonyms: detailSynonyms,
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
          hasSourceCounts,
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
          awards?: AnimeAwardItem[];
          ageRating?: string | null;
          externalLinks?: AnimeExternalLinkItem[];
          themeSongs?: { openings: string[]; endings: string[] } | null;
          sourceMaterial?: AnimeDetail['sourceMaterial'];
        };
        const resolvedProviders =
          enriched.streamingProviders.length > 0
            ? enriched.streamingProviders
            : detail.streamingProviders ?? [];
        const resolvedThemes = (() => {
          const eThemes = enriched.themeSongs;
          const cThemes = swrCached?.themeSongs;
          const eCount = (eThemes?.openings?.length ?? 0) + (eThemes?.endings?.length ?? 0);
          const cCount = (cThemes?.openings?.length ?? 0) + (cThemes?.endings?.length ?? 0);
          if (eCount > 0) return eThemes!;
          if (cCount > 0) return cThemes!;
          return eThemes ?? { openings: [], endings: [] };
        })();
        const resolvedSourceMaterial: AnimeDetail['sourceMaterial'] = {
          source:
            initialSourceMaterial.source ||
            enriched.sourceMaterial?.source ||
            swrCached?.sourceMaterial?.source ||
            null,
          title:
            initialSourceMaterial.title ||
            enriched.sourceMaterial?.title ||
            swrCached?.sourceMaterial?.title ||
            null,
          format:
            initialSourceMaterial.format ||
            enriched.sourceMaterial?.format ||
            swrCached?.sourceMaterial?.format ||
            null,
          status:
            initialSourceMaterial.status ||
            enriched.sourceMaterial?.status ||
            swrCached?.sourceMaterial?.status ||
            null,
          volumes:
            initialSourceMaterial.volumes ??
            enriched.sourceMaterial?.volumes ??
            swrCached?.sourceMaterial?.volumes ??
            null,
          chapters:
            initialSourceMaterial.chapters ??
            enriched.sourceMaterial?.chapters ??
            swrCached?.sourceMaterial?.chapters ??
            null,
          malId:
            initialSourceMaterial.malId ??
            enriched.sourceMaterial?.malId ??
            swrCached?.sourceMaterial?.malId ??
            null,
        };
        const merged: AnimeDetail = {
          ...detail,
          titleLogo: enriched.titleLogo ?? null,
          bannerImage: enriched.heroBackdrop || detail.bannerImage,
          bannerSrcSet: enriched.bannerSrcSet ?? null,
          heroPoster: enriched.heroPoster || detail.coverImage,
          streamingProviders: resolvedProviders,
          streamingEpisodes: attachPlatformFallbackToEpisodes(
            enriched.streamingEpisodes,
            resolvedProviders,
            detail.title
          ),
          awards: Array.isArray(enriched.awards) ? enriched.awards : detail.awards ?? [],
          ageRating: enriched.ageRating ?? detail.ageRating ?? null,
          externalLinks:
            Array.isArray(enriched.externalLinks) && enriched.externalLinks.length > 0
              ? enriched.externalLinks
              : detail.externalLinks ?? [],
          themeSongs: resolvedThemes,
          sourceMaterial: resolvedSourceMaterial,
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
  })().finally(() => inflightRequests.delete(reqKey));

  inflightRequests.set(reqKey, promise);
  return promise;
}

export async function fetchSeasonEpisodesFromBrowser(
  seasonMalId: number,
  forceReload = false
): Promise<SeasonEpisodesResponse> {
  const cacheKey = `browser_season_eps_mal_v4:${seasonMalId}`;
  if (!forceReload) {
    const cached = getClientCached<SeasonEpisodesResponse>(cacheKey);
    if (cached?.episodes.length) return cached;
    const saved = await fetchAnimeSnapshotFromBrowser(seasonMalId).catch(() => null);
    const d = saved?.detail;
    if (d?.id === seasonMalId && d.streamingEpisodes.length) {
      return setClientCached<SeasonEpisodesResponse>(cacheKey, {
        id: seasonMalId, title: d.title, titleLogo: d.titleLogo, format: d.format,
        status: d.status, episodesCount: d.episodes, duration: d.duration, siteUrl: d.siteUrl,
        streamingProviders: d.streamingProviders, sourceLabel: 'Saved episode guide',
        episodes: d.streamingEpisodes
      });
    }
    const season = saved?.seasonEpisodes?.[String(seasonMalId)];
    if (season?.episodes.length) return season;
  }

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
      thumbnail?: string | null;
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
        thumbnail: ep.thumbnail ?? null,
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

const releaseStreamingEpisodesCache = new Map<
  number,
  Array<{ title: string; thumbnail: string | null; url?: string; site?: string }>
>();

function stripReleaseSeeds(response: NewReleasesResponse): NewReleasesResponse {
  return {
    ...response,
    items: response.items.map(({ streamingEpisodesSeed: _seed, ...rest }) => rest),
    upcomingItems: (response.upcomingItems ?? []).map(
      ({ streamingEpisodesSeed: _seed, ...rest }) => rest
    ),
  };
}

async function fetchOfficialReleasesBrowserFallback(limit = 48): Promise<NewReleasesResponse> {
  const nowSec = Math.floor(Date.now() / 1000);
  const aniToMalMap = await getClixAniToMalMap();
  const {airedRows, upcomingRows, partial} = await collectReleasePages(nowSec, limit,
    variables => queryAniListBrowser<ReleasePages>(OFFICIAL_RELEASES_QUERY, variables)
  );
  const items = mapOfficialAiringScheduleNodes(airedRows, {
    isUpcoming: false,
    aniToMalMap,
  }).slice(0, limit);
  const upcomingItems = mapOfficialAiringScheduleNodes(upcomingRows, {
    isUpcoming: true,
    aniToMalMap,
  });

  return {
    via: 'anilist-airing',
    partial,
    totalFetched: items.length + upcomingItems.length,
    updatedAt: new Date().toISOString(),
    items,
    upcomingItems,
  };
}

export async function fetchReleasesViaBrowser(
  queryParams: URLSearchParams,
  onEpisodeStillsReady?: (response: NewReleasesResponse) => void,
  initialEnrichLimit = 6
): Promise<NewReleasesResponse> {
  const swrParams = new URLSearchParams(queryParams);
  swrParams.delete('refresh');
  const swrKey = `official_releases_v3:${swrParams.toString()}`;
  const swrCached = readSwrCache<NewReleasesResponse>(swrKey, 6 * 60 * 60 * 1000);
  if (swrCached && onEpisodeStillsReady) {
    onEpisodeStillsReady(swrCached);
  }

  const requestOfficial = async (): Promise<NewReleasesResponse> => {
    const res = await readSchedule(`/api/releases?${queryParams.toString()}`, {
      cache: queryParams.get('refresh') === '1' ? 'no-store' : 'default',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(getAdaptiveTimeoutMs(14000)),
    });
    const rawText = await res.text();
    const trimmed = rawText.trim();
    if (!trimmed.startsWith('{')) {
      throw new Error(`Releases API returned non-JSON response (HTTP ${res.status})`);
    }
    const parsed = JSON.parse(trimmed) as NewReleasesResponse & { error?: string };
    if (!res.ok) {
      throw new Error(parsed.error || `Feed error (${res.status})`);
    }
    return parsed;
  };

  let rawFeed: NewReleasesResponse | null = null;
  try {
    rawFeed = await requestOfficial();
  } catch {
    rawFeed = null;
  }

  if (!rawFeed || !Array.isArray(rawFeed.items) || (rawFeed.upcomingItems != null && !Array.isArray(rawFeed.upcomingItems)) || (rawFeed.items.length === 0 && (rawFeed.upcomingItems?.length ?? 0) === 0)) {
    try {
      const limit = Number(queryParams.get('limit')) || 48;
      rawFeed = await fetchOfficialReleasesBrowserFallback(limit);
    } catch (err) {
      if (swrCached) {
        const cached = {...swrCached, partial: true};
        onEpisodeStillsReady?.(cached);
        return cached;
      }
      throw err instanceof Error ? err : new Error('Unable to load official episode releases');
    }
  }

  // A valid calendar fallback can still be missing most of the aired week.
  if (rawFeed.partial && rawFeed.via === 'animeschedule') {
    onEpisodeStillsReady?.(rawFeed);
    try {
      const official = await fetchOfficialReleasesBrowserFallback(Number(queryParams.get('limit')) || 48);
      if (!official.partial && official.items.length && official.upcomingItems?.length) rawFeed = official;
    } catch {
      // Keep the usable calendar when AniList is unavailable in the browser too.
    }
  }
  rawFeed = recoverAired(rawFeed, swrCached, Date.now());
  const swrById = new Map<string, NewReleaseItem>(
    (swrCached?.items ?? []).map((item) => [item.id, item])
  );

  const items: NewReleaseItem[] = rawFeed.items.map((item) => {
    if (item.anime?.id && item.streamingEpisodesSeed?.length) {
      releaseStreamingEpisodesCache.set(item.anime.id, item.streamingEpisodesSeed);
    }
    const prev = swrById.get(item.id);
    const { streamingEpisodesSeed: _seed, ...cleanItem } = item;
    if (prev && prev.isEpisodeStill && prev.episodeThumbnail && (!cleanItem.isEpisodeStill || (hasTmdbStill(prev) && !hasTmdbStill(cleanItem)))) {
      return {
        ...cleanItem,
        episodeTitle: cleanItem.episodeTitle ?? prev.episodeTitle,
        episodeThumbnail: prev.episodeThumbnail,
        isEpisodeStill: true,
        thumbnailSource: prev.thumbnailSource ?? cleanItem.thumbnailSource ?? null,
      };
    }
    return cleanItem;
  });

  const upcomingItems: NewReleaseItem[] = (rawFeed.upcomingItems ?? []).map(
    ({ streamingEpisodesSeed: _seed, ...cleanItem }) => cleanItem
  );

  const initialResponse: NewReleasesResponse = {
    via: rawFeed.via,
    partial: rawFeed.partial,
    totalFetched: rawFeed.totalFetched ?? items.length + upcomingItems.length,
    updatedAt: rawFeed.updatedAt,
    items,
    upcomingItems,
  };

  onEpisodeStillsReady?.(initialResponse);

  const initialCandidates = items
    .slice(0, Math.max(0, initialEnrichLimit))
    .filter((it) => Boolean(it.anime?.id || it.animeTitle) && !hasTmdbStill(it));

  let finalItems = items;

  if (initialCandidates.length > 0) {
    const patchMap = await enrichReleaseItemsViaBrowser(initialCandidates);
    if (patchMap.size > 0) {
      finalItems = items.map((it) => {
        const ep = patchMap.get(it.id);
        if (!ep) return it;
        return applyEpisodeArt(it, ep);
      });
    }
  }

  const finalResponse: NewReleasesResponse = {
    ...initialResponse,
    items: finalItems,
    upcomingItems,
  };
  writeSwrCache(swrKey, stripReleaseSeeds(finalResponse));
  onEpisodeStillsReady?.(finalResponse);
  return finalResponse;
}

export async function enrichReleaseItemsViaBrowser(
  itemsToEnrich: NewReleaseItem[],
  onUnavailable?: () => void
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

  const targets = itemsToEnrich.filter((it) => Boolean(it.anime?.id || it.animeTitle)).slice(0, 6);
  if (targets.length === 0) return resultMap;

  const enrichPayload = targets.map(it => ({
    animeId: it.anime?.id ?? 0,
    anilistId: it.anime?.anilistId ?? (Number(it.id.match(/^(?:aired|upcoming):al-(\d+):/)?.[1]) || null),
    title: it.anime?.title || it.animeTitle,
    romajiTitle: it.anime?.romajiTitle ?? null,
    format: it.anime?.format ?? it.format,
    seasonYear: it.anime?.seasonYear ?? null,
    publishedAt: it.publishedAt,
    bannerImage: it.anime?.bannerImage ?? null,
    coverImage: it.anime?.coverImage ?? null,
    resolvedSeasonNum: it.seasonNumber ?? 1,
    episodeNumber: it.episodeNumber,
    streamingEpisodes: it.anime ? releaseStreamingEpisodesCache.get(it.anime.id) ?? [] : [],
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
        needsLiveArt?: boolean;
        tmdbConfigured?: boolean;
        enrichments?: Array<{
          episodeTitle: string | null;
          episodeThumbnail: string | null;
          isEpisodeStill: boolean;
          thumbnailSource?: NewReleaseItem['thumbnailSource'];
        }>;
      };
      if (json.needsLiveArt !== false && json.tmdbConfigured === false) onUnavailable?.();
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
  const swrParams = new URLSearchParams(queryParams);
  swrParams.delete('refresh');
  const swrKey = `official_releases_v3:${swrParams.toString()}`;
  writeSwrCache(swrKey, stripReleaseSeeds(response));
}

const SNAPSHOT_SWR_PREFIX = 'anime_page_snapshot_v1:';
let runtimeSnapshotConfig: SnapshotPublicConfig | null = null;
let snapshotConfigPromise: Promise<SnapshotPublicConfig | null> | null = null;
const lastSavedHashByMalId = new Map<number, string>();
const inflightSnapshotSaves = new Map<number, Promise<SnapshotSaveResult | null>>();

export function setRuntimeSnapshotConfig(cfg: SnapshotPublicConfig | null | undefined): void {
  if (!cfg) return;
  runtimeSnapshotConfig = cfg;
}

export async function getRuntimeSnapshotConfig(): Promise<SnapshotPublicConfig | null> {
  if (runtimeSnapshotConfig) return runtimeSnapshotConfig;
  if (typeof window === 'undefined') return null;
  if (!snapshotConfigPromise) {
    snapshotConfigPromise = fetch('/api/snapshots/config', {
      signal: AbortSignal.timeout(getAdaptiveTimeoutMs(4000)),
    })
      .then(async (res) => (res.ok ? ((await res.json()) as SnapshotPublicConfig) : null))
      .then((cfg) => {
        if (cfg) runtimeSnapshotConfig = cfg;
        return cfg;
      })
      .catch(() => null);
  }
  return snapshotConfigPromise;
}

function seedClientCachesFromSnapshot(snapshot: AnimePageSnapshot): void {
  setClientCached(`browser_detail_mal_v6:${snapshot.malId}`, snapshot.detail, 5 * 60 * 1000);
  if (snapshot.watchOrder) {
    setClientCached(
      `browser_watch_order_mal_v2:${snapshot.malId}`,
      snapshot.watchOrder,
      6 * 60 * 60 * 1000
    );
  }
  for (const [seasonIdStr, seasonData] of Object.entries(snapshot.seasonEpisodes ?? {})) {
    setClientCached(`browser_season_eps_mal_v4:${seasonIdStr}`, seasonData, 6 * 60 * 60 * 1000);
  }
}

const pendingAnimeSnapshots = new Map<number, Promise<AnimePageSnapshot | null>>();

export async function fetchAnimeSnapshotFromBrowser(
  malId: number
): Promise<AnimePageSnapshot | null> {
  if (!Number.isInteger(malId) || malId <= 0 || malId > 10_000_000) return null;
  const pending = pendingAnimeSnapshots.get(malId);
  if (pending) return pending;
  const request = readBrowserAnimeSnapshot(malId).finally(() => pendingAnimeSnapshots.delete(malId));
  pendingAnimeSnapshots.set(malId, request);
  return request;
}

async function readBrowserAnimeSnapshot(malId: number): Promise<AnimePageSnapshot | null> {
  const memKey = `browser_snapshot_mal_v1:${malId}`;
  const memHit = getClientCached<AnimePageSnapshot>(memKey);
  if (memHit) return memHit;

  const saved = sanitizeSnapshotPayload(readSwrCache<AnimePageSnapshot>(
    `${SNAPSHOT_SWR_PREFIX}${malId}`,
    7 * 24 * 60 * 60 * 1000
  ));
  const swrHit = saved?.malId === malId && saved.detail.id === malId ? saved : null;

  const fetchUrl = `/api/snapshots/${malId}?optional=1`;

  let remoteSnap: AnimePageSnapshot | null = null;
  try {
    const res = await fetch(fetchUrl, {
      signal: AbortSignal.timeout(getAdaptiveTimeoutMs(5000)),
    });
    if (res.ok && res.status !== 204) {
      remoteSnap = sanitizeSnapshotPayload(await res.json());
      if (remoteSnap?.malId !== malId) remoteSnap = null;
    }
  } catch {
    remoteSnap = null;
  }

  let chosen: AnimePageSnapshot | null = remoteSnap;
  if (swrHit) {
    if (!remoteSnap) {
      chosen = swrHit;
    } else {
      const swrUpdated = Date.parse(swrHit.updatedAt) || 0;
      const remoteUpdated = Date.parse(remoteSnap.updatedAt) || 0;
      if (swrUpdated > remoteUpdated) {
        chosen = mergeAnimeSnapshots(remoteSnap, swrHit);
      } else {
        chosen = mergeAnimeSnapshots(swrHit, remoteSnap);
      }
    }
  }

  if (chosen) {
    setClientCached(memKey, chosen, 5 * 60 * 1000);
    writeSwrCache(`${SNAPSHOT_SWR_PREFIX}${malId}`, chosen);
    seedClientCachesFromSnapshot(chosen);
  }

  return chosen;
}

export async function persistAnimePageSnapshot(input: {
  malId: number;
  detail: AnimeDetail;
  watchOrder: WatchOrderResponse | null;
  seasonEpisodes?: Record<string, SeasonEpisodesResponse>;
  existingSnapshot?: AnimePageSnapshot | null;
  isComplete?: boolean;
}): Promise<SnapshotSaveResult | null> {
  if (typeof window === 'undefined') return null;
  if (!Number.isInteger(input.malId) || input.malId <= 0) return null;

  const rawCandidate = buildAnimeSnapshot({
    malId: input.malId,
    detail: input.detail,
    watchOrder: input.watchOrder,
    seasonEpisodes: input.seasonEpisodes ?? input.existingSnapshot?.seasonEpisodes ?? {},
    isComplete: input.isComplete ?? Boolean(input.watchOrder),
    createdAt: input.existingSnapshot?.createdAt,
  });

  const candidate = mergeAnimeSnapshots(input.existingSnapshot ?? null, rawCandidate);
  const diff = shouldUpgradeSnapshot(input.existingSnapshot ?? null, candidate);
  if (!diff.shouldSave) {
    return null;
  }

  if (lastSavedHashByMalId.get(input.malId) === candidate.contentHash) {
    return null;
  }

  const inflight = inflightSnapshotSaves.get(input.malId);
  if (inflight) {
    await inflight.catch(() => null);
    if (lastSavedHashByMalId.get(input.malId) === candidate.contentHash) {
      return null;
    }
  }

  // Always update browser cache immediately so refreshes stay consistent during raw GitHub CDN propagation
  setClientCached(`browser_snapshot_mal_v1:${input.malId}`, candidate, 5 * 60 * 1000);
  writeSwrCache(`${SNAPSHOT_SWR_PREFIX}${input.malId}`, candidate);
  seedClientCachesFromSnapshot(candidate);

  const savePromise = fetch('/api/snapshots/save', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(getAdaptiveTimeoutMs(14000)),
    body: JSON.stringify(candidate),
  })
    .then(async (res) => {
      if (!res.ok) return null;
      const result = (await res.json()) as SnapshotSaveResult;
      if (result.ok) {
        lastSavedHashByMalId.set(input.malId, result.contentHash || candidate.contentHash);
      }
      return result;
    })
    .catch(() => null)
    .finally(() => {
      inflightSnapshotSaves.delete(input.malId);
    });

  inflightSnapshotSaves.set(input.malId, savePromise);
  return savePromise;
}

type StillGuide = Pick<AnimeDetail, 'title' | 'format' | 'streamingEpisodes'> &
  Partial<Pick<AnimeDetail, 'anilistId' | 'season' | 'seasonYear' | 'romajiTitle' | 'status'>>;
const inflightStillBackfills = new WeakMap<StreamingEpisodeItem[], Promise<StreamingEpisodeItem[] | null>>();

function parseSnapshotEpisodeNumber(title: string, fallbackIndex: number): number {
  const match = title.match(/^Episode\s+(\d+)/i);
  if (match) {
    const parsed = Number(match[1]);
    if (Number.isInteger(parsed) && parsed > 0) return parsed;
  }
  return fallbackIndex + 1;
}

function findMissingAiredEpisodeNumbers(detail: StillGuide): number[] {
  const missing: number[] = [];
  const seen = new Set<number>();
  const episodes = detail.streamingEpisodes ?? [];
  const repeated = repeatedStills(episodes);
  for (let i = 0; i < episodes.length; i++) {
    const ep = episodes[i];
    if (!ep || (ep.isUpcoming && detail.status !== 'FINISHED' && !(ep.airingAt && ep.airingAt * 1000 <= Date.now()))) continue;
    const url = tmdbStill(ep.thumbnail);
    if (url && !repeated.has(stillIdentity(url)!)) continue;
    const epNum = parseSnapshotEpisodeNumber(ep.title, i);
    if (!seen.has(epNum)) {
      seen.add(epNum);
      missing.push(epNum);
    }
  }
  return missing;
}

async function fetchRepairedStills(malId: number, detail: StillGuide): Promise<StreamingEpisodeItem[] | null> {
  if (typeof window === 'undefined') return null;
  if (detail.format === 'MOVIE') return null;

  const initialMissing = findMissingAiredEpisodeNumbers(detail);
  if (initialMissing.length === 0) return null;

  const existingInflight = inflightStillBackfills.get(detail.streamingEpisodes);
  if (existingInflight) return existingInflight;

  const startMonth =
    detail.season === 'WINTER'
      ? 1
      : detail.season === 'SPRING'
        ? 4
        : detail.season === 'SUMMER'
          ? 7
          : detail.season === 'FALL'
            ? 10
            : null;

  const task = (async (): Promise<StreamingEpisodeItem[] | null> => {
    let workingEpisodes = [...(detail.streamingEpisodes ?? [])];
    let totalRecovered = 0;


    for (let pass = 0; pass < 2; pass++) {
      const remainingMissing = findMissingAiredEpisodeNumbers({
        ...detail,
        streamingEpisodes: workingEpisodes,
      });
      if (remainingMissing.length === 0) break;

      interface MissingStillsResponse {
        recovered?: Record<
          string,
          {
            title?: string | null;
            thumbnail: string | null;
            overview?: string | null;
            runtime?: number | null;
          }
        >;
        fetchedSeasons?: number;
        pendingSeasons?: number;
      }
      let resData: MissingStillsResponse | null = null;

      try {
        const res = await fetch('/api/enrich/missing-stills', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(getAdaptiveTimeoutMs(22000)),
          body: JSON.stringify({
            id: malId,
            anilistId: detail.anilistId ?? null,
            title: detail.title,
            romajiTitle: detail.romajiTitle,
            format: detail.format,
            seasonYear: detail.seasonYear,
            startMonth,
            missingEpisodes: remainingMissing.slice(0, 1500),
          }),
        });
        if (!res.ok) break;

        resData = (await res.json()) as MissingStillsResponse;
      } catch {
        break;
      }


      const recoveredMap = resData?.recovered ?? {};
      let passRecovered = 0;

      const requested = new Set(remainingMissing);
      const badPatches = repeatedStills(Object.values(recoveredMap));
      const retained = new Set(workingEpisodes.map(ep => stillIdentity(ep.thumbnail)).filter(Boolean));
      workingEpisodes = workingEpisodes.map((ep, idx) => {
        const epNum = parseSnapshotEpisodeNumber(ep.title, idx);
        if (!requested.has(epNum)) return ep;
        const patch = recoveredMap[String(epNum)];
        if (!patch?.thumbnail || (ep.thumbnail && !tmdbStill(patch.thumbnail))) return ep;
        const identity = stillIdentity(patch.thumbnail);
        if (!identity || badPatches.has(identity) || retained.has(identity)) return ep;
        passRecovered += 1;
        const isGenericTitle =
          /^Episode\s+\d+(?:\s*[-–:]\s*Episode\s+\d+)?$/i.test(ep.title.trim());
        return {
          ...ep,
          title:
            isGenericTitle && patch.title ? `Episode ${epNum} - ${patch.title}` : ep.title,
          thumbnail: patch.thumbnail,
          overview: ep.overview || patch.overview || null,
          runtime: ep.runtime ?? patch.runtime ?? null,
        };
      });

      totalRecovered += passRecovered;
      if (passRecovered === 0 || (resData?.pendingSeasons ?? 0) <= 0) {
        break;
      }
    }

    if (totalRecovered === 0) return null;

    return workingEpisodes;
  })().finally(() => {
    inflightStillBackfills.delete(detail.streamingEpisodes);
  });
  inflightStillBackfills.set(detail.streamingEpisodes, task);
  return task;
}

async function backfillMissingEpisodeStills(malId: number, detail: AnimeDetail) {
  const streamingEpisodes = await fetchRepairedStills(malId, detail);
  if (!streamingEpisodes) return null;
  const upgraded = { ...detail, streamingEpisodes };
  setClientCached(`browser_detail_mal_v6:${malId}`, upgraded);
  writeSwrCache(`detail_mal_v6:${malId}`, upgraded);
  return upgraded;
}

export async function repairSeasonStills(data: SeasonEpisodesResponse) {
  const saved = getClientCached<AnimePageSnapshot>(`browser_snapshot_mal_v1:${data.id}`);
  const episodes = await fetchRepairedStills(data.id, {
    ...saved?.detail, title: data.title, format: data.format, status: data.status,
    streamingEpisodes: data.episodes
  });
  if (!episodes) return null;
  const upgraded = { ...data, episodes };
  setClientCached(`browser_season_eps_mal_v4:${data.id}`, upgraded, 6 * 60 * 60 * 1000);
  return upgraded;
}

export async function loadSeriesDossierWithSnapshot(
  malId: number,
  callbacks: {
    onDetail: (detail: AnimeDetail, meta: { fromSnapshot: boolean; isFinal: boolean }) => void;
    onWatchOrder: (watchOrder: WatchOrderResponse, meta: { fromSnapshot: boolean }) => void;
    onWatchOrderError?: (err: unknown) => void;
    onSnapshot?: (snapshot: AnimePageSnapshot) => void;
    isCancelled?: () => boolean;
  }
): Promise<void> {
  const isCancelled = () => Boolean(callbacks.isCancelled?.());
  // Show the saved dossier immediately, even on a slow snapshot server.
  const local = getClientCached<AnimePageSnapshot>(`browser_snapshot_mal_v1:${malId}`) ??
    sanitizeSnapshotPayload(readSwrCache(`${SNAPSHOT_SWR_PREFIX}${malId}`, 7 * 86400000));
  if (local?.malId === malId && local.detail.id === malId && !isCancelled()) {
    callbacks.onSnapshot?.(local);
    callbacks.onDetail(local.detail, { fromSnapshot: true, isFinal: false });
    if (local.watchOrder) callbacks.onWatchOrder(local.watchOrder, { fromSnapshot: true });
  }
  const snapshot = await fetchAnimeSnapshotFromBrowser(malId).catch(() => null);
  if (isCancelled()) return;

  if (snapshot) {
    callbacks.onSnapshot?.(snapshot);
    callbacks.onDetail(snapshot.detail, { fromSnapshot: true, isFinal: false });
    if (snapshot.watchOrder) {
      callbacks.onWatchOrder(snapshot.watchOrder, { fromSnapshot: true });
    }

    let activeSnapshot = snapshot;

    if (!shouldCheckSnapshotFreshness(snapshot)) {
      callbacks.onDetail(snapshot.detail, { fromSnapshot: true, isFinal: true });
    } else {
      // Background freshness / upgrade check for airing, upcoming, incomplete, or periodic updates
      const [liveDetailRes, liveWoRes] = await Promise.allSettled([
        fetchAnimeDetailFromBrowser(malId, undefined, { bypassCache: true }),
        fetchWatchOrderFromBrowser(malId, { bypassCache: true }),
      ]);
      if (isCancelled()) return;

      const liveDetail =
        liveDetailRes.status === 'fulfilled' ? liveDetailRes.value : snapshot.detail;
      const liveWo =
        liveWoRes.status === 'fulfilled' ? liveWoRes.value : snapshot.watchOrder;

      if (!snapshot.watchOrder && liveWoRes.status === 'rejected') {
        callbacks.onWatchOrderError?.(liveWoRes.reason);
      }

      const liveSnapshot = buildAnimeSnapshot({
        malId,
        detail: liveDetail,
        watchOrder: liveWo,
        seasonEpisodes: snapshot.seasonEpisodes,
        isComplete: Boolean(liveWo),
        createdAt: snapshot.createdAt,
      });
      const merged = mergeAnimeSnapshots(snapshot, liveSnapshot);
      const diff = shouldUpgradeSnapshot(snapshot, merged);

      if (diff.shouldSave) {
        activeSnapshot = merged;
        callbacks.onSnapshot?.(merged);
        callbacks.onDetail(merged.detail, { fromSnapshot: false, isFinal: true });
        if (merged.watchOrder) {
          callbacks.onWatchOrder(merged.watchOrder, { fromSnapshot: false });
        }
        void persistAnimePageSnapshot({
          malId,
          detail: merged.detail,
          watchOrder: merged.watchOrder,
          seasonEpisodes: merged.seasonEpisodes,
          existingSnapshot: snapshot,
          isComplete: merged.isComplete,
        });
      } else {
        callbacks.onDetail(snapshot.detail, { fromSnapshot: true, isFinal: true });
      }
    }

    // Targeted still-backfill pass if multi-season series still has aired episodes missing TMDB stills
    if (!isCancelled() && findMissingAiredEpisodeNumbers(activeSnapshot.detail).length > 0) {
      const upgradedDetail = await backfillMissingEpisodeStills(malId, activeSnapshot.detail);
      if (!isCancelled() && upgradedDetail) {
        const upgradedSnap = buildAnimeSnapshot({
          malId,
          detail: upgradedDetail,
          watchOrder: activeSnapshot.watchOrder,
          seasonEpisodes: activeSnapshot.seasonEpisodes,
          isComplete: activeSnapshot.isComplete,
          createdAt: activeSnapshot.createdAt,
        });
        callbacks.onSnapshot?.(upgradedSnap);
        callbacks.onDetail(upgradedDetail, { fromSnapshot: false, isFinal: true });
        void persistAnimePageSnapshot({
          malId,
          detail: upgradedDetail,
          watchOrder: upgradedSnap.watchOrder,
          seasonEpisodes: upgradedSnap.seasonEpisodes,
          existingSnapshot: activeSnapshot,
          isComplete: upgradedSnap.isComplete,
        });
      }
    }
    return;
  }

  // Brand-new anime: run full live fetch concurrently, render progressively, then persist complete snapshot
  let resolvedDetail: AnimeDetail | null = null;
  let resolvedWatchOrder: WatchOrderResponse | null = null;
  let lastAssembledSnapshot: AnimePageSnapshot | null = null;
  let detailSettled = false;
  let woSettled = false;

  const tryPersistComplete = () => {
    if (!detailSettled || !woSettled || !resolvedDetail) return;
    const prevSnapshot = lastAssembledSnapshot;
    const assembled = buildAnimeSnapshot({
      malId,
      detail: resolvedDetail,
      watchOrder: resolvedWatchOrder,
      seasonEpisodes: {},
      isComplete: Boolean(resolvedWatchOrder),
      createdAt: prevSnapshot?.createdAt,
    });
    lastAssembledSnapshot = assembled;
    callbacks.onSnapshot?.(assembled);
    void persistAnimePageSnapshot({
      malId,
      detail: resolvedDetail,
      watchOrder: resolvedWatchOrder,
      existingSnapshot: prevSnapshot,
      isComplete: Boolean(resolvedWatchOrder),
    });
  };

  const detailPromise = fetchAnimeDetailFromBrowser(malId, (progressiveData) => {
    if (!isCancelled()) {
      callbacks.onDetail(progressiveData, { fromSnapshot: false, isFinal: false });
    }
  })
    .then(async (finalDetail) => {
      resolvedDetail = finalDetail;
      detailSettled = true;
      if (!isCancelled()) {
        callbacks.onDetail(finalDetail, { fromSnapshot: false, isFinal: true });
      }
      tryPersistComplete();

      if (!isCancelled() && findMissingAiredEpisodeNumbers(finalDetail).length > 0) {
        const upgradedDetail = await backfillMissingEpisodeStills(malId, finalDetail);
        if (!isCancelled() && upgradedDetail) {
          resolvedDetail = upgradedDetail;
          callbacks.onDetail(upgradedDetail, { fromSnapshot: false, isFinal: true });
          tryPersistComplete();
        }
      }
    });

  const watchOrderPromise = fetchWatchOrderFromBrowser(malId)
    .then((wo) => {
      resolvedWatchOrder = wo;
      woSettled = true;
      if (!isCancelled()) {
        callbacks.onWatchOrder(wo, { fromSnapshot: false });
      }
      tryPersistComplete();
    })
    .catch((err) => {
      woSettled = true;
      if (!isCancelled()) {
        callbacks.onWatchOrderError?.(err);
      }
      tryPersistComplete();
    });

  await Promise.all([detailPromise, watchOrderPromise]);
}

export async function fetchCharacterDetailFromBrowser(
  characterId: number,
  options?: { bypassCache?: boolean }
): Promise<CharacterDetail> {
  if (!Number.isInteger(characterId) || characterId <= 0) {
    throw new Error('Invalid character ID');
  }

  const bypassCache = Boolean(options?.bypassCache);
  const cacheKey = `browser_character_v1:${characterId}`;
  const swrKey = `character_v1:${characterId}`;

  if (!bypassCache) {
    const cached = getClientCached<CharacterDetail>(cacheKey);
    if (cached) return cached;
  }

  const reqKey = bypassCache ? `${cacheKey}:fresh` : cacheKey;
  const existing = inflightRequests.get(reqKey);
  if (existing) return existing as Promise<CharacterDetail>;

  const swrCached = bypassCache ? null : readSwrCache<CharacterDetail>(swrKey, 12 * 60 * 60 * 1000);

  const promise = (async (): Promise<CharacterDetail> => {
    const query = `
      query CharacterDossier($id: Int!) {
        Character(id: $id) {
          id
          name {
            full
            native
            alternative
            alternativeSpoiler
          }
          image {
            large
            medium
          }
          description(asHtml: false)
          gender
          dateOfBirth {
            year
            month
            day
          }
          age
          bloodType
          favourites
          siteUrl
          media(sort: [POPULARITY_DESC, START_DATE_DESC], page: 1, perPage: 30) {
            edges {
              characterRole
              voiceActors(sort: [LANGUAGE, RELEVANCE]) {
                id
                name {
                  full
                  native
                }
                languageV2
                image {
                  large
                  medium
                }
                siteUrl
              }
              node {
                id
                idMal
                type
                isAdult
                title {
                  english
                  romaji
                  native
                }
                format
                status
                seasonYear
                averageScore
                popularity
                coverImage {
                  extraLarge
                  large
                  color
                }
                siteUrl
              }
            }
          }
        }
      }
    `;

    interface RawCharacterResponse {
      Character: {
        id: number;
        name: {
          full: string;
          native: string | null;
          alternative?: Array<string | null> | null;
          alternativeSpoiler?: Array<string | null> | null;
        };
        image?: {
          large?: string | null;
          medium?: string | null;
        } | null;
        description?: string | null;
        gender?: string | null;
        dateOfBirth?: {
          year?: number | null;
          month?: number | null;
          day?: number | null;
        } | null;
        age?: string | null;
        bloodType?: string | null;
        favourites?: number | null;
        siteUrl?: string | null;
        media?: {
          edges?: Array<{
            characterRole?: string | null;
            voiceActors?: Array<{
              id: number;
              name?: {
                full?: string | null;
                native?: string | null;
              } | null;
              languageV2?: string | null;
              image?: {
                large?: string | null;
                medium?: string | null;
              } | null;
              siteUrl?: string | null;
            } | null> | null;
            node?: {
              id: number;
              idMal?: number | null;
              type?: 'ANIME' | 'MANGA' | string;
              isAdult?: boolean | null;
              title?: {
                english?: string | null;
                romaji?: string | null;
                native?: string | null;
              } | null;
              format?: string | null;
              status?: string | null;
              seasonYear?: number | null;
              averageScore?: number | null;
              popularity?: number | null;
              coverImage?: {
                extraLarge?: string | null;
                large?: string | null;
                color?: string | null;
              } | null;
              siteUrl?: string | null;
            } | null;
          } | null> | null;
        } | null;
      } | null;
    }

    const [aniRes, aniToMalMap] = await Promise.all([
      queryAniListBrowser<RawCharacterResponse>(query, { id: characterId }).catch((err) => {
        if (swrCached) return { Character: null, __fallback: true as const };
        throw err;
      }),
      getClixAniToMalMap().catch(() => ({} as Record<string, number>)),
    ]);

    const ch = aniRes.Character;
    if (!ch) {
      if (swrCached) return swrCached;
      throw new Error('Character not found');
    }

    const animeAppearances: CharacterMediaAppearance[] = [];
    const mangaAppearances: CharacterMediaAppearance[] = [];
    const seenMediaIds = new Set<number>();

    interface VaAccum {
      id: number;
      name: string;
      nativeName: string | null;
      language: string;
      image: string | null;
      siteUrl: string | null;
      mediaTitles: Set<string>;
    }
    const voiceActorMap = new Map<string, VaAccum>();

    for (const edge of ch.media?.edges ?? []) {
      const node = edge?.node;
      if (!node || node.isAdult || seenMediaIds.has(node.id)) continue;
      if (node.type !== 'ANIME' && node.type !== 'MANGA') continue;
      seenMediaIds.add(node.id);

      const title =
        node.title?.english?.trim() ||
        node.title?.romaji?.trim() ||
        node.title?.native?.trim() ||
        'Untitled';
      const romajiTitle = node.title?.romaji?.trim() || title;
      const malId =
        typeof node.idMal === 'number' && node.idMal > 0
          ? node.idMal
          : node.type === 'ANIME'
            ? aniToMalMap[String(node.id)] ?? null
            : null;

      const edgeVas: CharacterMediaAppearance['voiceActors'] = [];
      for (const va of edge?.voiceActors ?? []) {
        if (!va || !va.id || !va.name?.full) continue;
        const language = (va.languageV2 || 'Japanese').trim();
        const vaImage = va.image?.large || va.image?.medium || null;
        const vaEntry = {
          id: va.id,
          name: va.name.full.trim(),
          nativeName: va.name.native?.trim() || null,
          language,
          image: vaImage,
          siteUrl: va.siteUrl || null,
        };
        edgeVas.push(vaEntry);

        const vaKey = `${va.id}:${language.toLowerCase()}`;
        const existingVa = voiceActorMap.get(vaKey);
        if (existingVa) {
          existingVa.mediaTitles.add(title);
          if (!existingVa.image && vaImage) existingVa.image = vaImage;
        } else {
          voiceActorMap.set(vaKey, {
            ...vaEntry,
            mediaTitles: new Set([title]),
          });
        }
      }

      const appearance: CharacterMediaAppearance = {
        id: malId ?? node.id,
        anilistId: node.id,
        malId,
        type: node.type,
        title,
        romajiTitle,
        nativeTitle: node.title?.native?.trim() || null,
        format: node.format ?? null,
        status: node.status ?? null,
        seasonYear: typeof node.seasonYear === 'number' ? node.seasonYear : null,
        averageScore: typeof node.averageScore === 'number' ? node.averageScore : null,
        coverImage: node.coverImage?.extraLarge || node.coverImage?.large || null,
        coverColor: node.coverImage?.color ?? null,
        characterRole: edge?.characterRole ? edge.characterRole.replace(/_/g, ' ') : null,
        popularity: typeof node.popularity === 'number' ? node.popularity : 0,
        siteUrl: node.siteUrl || `https://anilist.co/${node.type.toLowerCase()}/${node.id}`,
        voiceActors: edgeVas,
      };

      if (node.type === 'ANIME') {
        animeAppearances.push(appearance);
      } else {
        mangaAppearances.push(appearance);
      }
    }

    const roleRank = (role: string | null) =>
      role === 'MAIN' ? 0 : role === 'SUPPORTING' ? 1 : 2;

    animeAppearances.sort(
      (a, b) => roleRank(a.characterRole) - roleRank(b.characterRole) || b.popularity - a.popularity
    );
    mangaAppearances.sort(
      (a, b) => roleRank(a.characterRole) - roleRank(b.characterRole) || b.popularity - a.popularity
    );

    const langPriority = (lang: string) => {
      const l = lang.toLowerCase();
      if (l === 'japanese') return 0;
      if (l === 'english') return 1;
      if (l === 'korean') return 2;
      if (l === 'spanish') return 3;
      return 4;
    };

    const voiceActors: CharacterVoiceActorEntry[] = [...voiceActorMap.values()]
      .map((va) => ({
        id: va.id,
        name: va.name,
        nativeName: va.nativeName,
        language: va.language,
        image: va.image,
        siteUrl: va.siteUrl,
        mediaTitles: [...va.mediaTitles],
      }))
      .sort(
        (a, b) =>
          langPriority(a.language) - langPriority(b.language) ||
          b.mediaTitles.length - a.mediaTitles.length ||
          a.name.localeCompare(b.name)
      );

    const flagshipMedia =
      animeAppearances.find((item) => item.malId !== null) ??
      animeAppearances[0] ??
      mangaAppearances[0] ??
      null;

    const dob = ch.dateOfBirth;
    const hasDob =
      dob && (typeof dob.year === 'number' || typeof dob.month === 'number' || typeof dob.day === 'number');

    const detail: CharacterDetail = {
      id: ch.id,
      name: ch.name.full.trim(),
      nativeName: ch.name.native?.trim() || null,
      alternativeNames: (ch.name.alternative ?? [])
        .map((n) => (n ?? '').trim())
        .filter((n) => n.length > 0),
      spoilerAliases: (ch.name.alternativeSpoiler ?? [])
        .map((n) => (n ?? '').trim())
        .filter((n) => n.length > 0),
      image: ch.image?.large || ch.image?.medium || null,
      imageMedium: ch.image?.medium || ch.image?.large || null,
      description: ch.description?.trim() || '',
      gender: ch.gender?.trim() || null,
      age: ch.age?.trim() || null,
      bloodType: ch.bloodType?.trim() || null,
      dateOfBirth: hasDob
        ? {
            year: typeof dob?.year === 'number' ? dob.year : null,
            month: typeof dob?.month === 'number' ? dob.month : null,
            day: typeof dob?.day === 'number' ? dob.day : null,
          }
        : null,
      favourites: typeof ch.favourites === 'number' ? ch.favourites : 0,
      siteUrl: ch.siteUrl || `https://anilist.co/character/${ch.id}`,
      animeAppearances,
      mangaAppearances,
      voiceActors,
      flagshipMedia,
    };

    setClientCached(cacheKey, detail);
    writeSwrCache(swrKey, detail);
    return detail;
  })();

  inflightRequests.set(reqKey, promise);
  try {
    return await promise;
  } finally {
    inflightRequests.delete(reqKey);
  }
}

export async function fetchCharacterLoreEnrichment(
  characterId: number,
  hints?: { name?: string; series?: string }
): Promise<CharacterLoreEnrichment | null> {
  if (!Number.isInteger(characterId) || characterId <= 0) return null;

  const cacheKey = `browser_char_lore_v2:${characterId}`;
  const swrKey = `char_lore_v2:${characterId}`;
  const cached = getClientCached<CharacterLoreEnrichment>(cacheKey);
  if (cached) return cached;

  const existing = inflightRequests.get(cacheKey);
  if (existing) return existing as Promise<CharacterLoreEnrichment | null>;

  const swrCached = readSwrCache<CharacterLoreEnrichment>(swrKey, 24 * 60 * 60 * 1000);

  const promise = (async (): Promise<CharacterLoreEnrichment | null> => {
    try {
      const qs = new URLSearchParams();
      if (hints?.name) qs.set('name', hints.name);
      if (hints?.series) qs.set('series', hints.series);
      const queryStr = qs.toString();
      const res = await fetch(
        `/api/character/${characterId}/lore${queryStr ? `?${queryStr}` : ''}`,
        { signal: AbortSignal.timeout(getAdaptiveTimeoutMs(8000)) }
      );
      if (!res.ok) return swrCached;
      const data = (await res.json()) as CharacterLoreEnrichment;
      setClientCached(cacheKey, data, 60 * 60 * 1000);
      writeSwrCache(swrKey, data);
      return data;
    } catch {
      return swrCached;
    }
  })();

  inflightRequests.set(cacheKey, promise);
  try {
    return await promise;
  } finally {
    inflightRequests.delete(cacheKey);
  }
}

const CHARACTER_SNAPSHOT_SWR_PREFIX = 'character_page_snapshot_v1:';
const lastSavedHashByCharacterId = new Map<number, string>();
const inflightCharacterSnapshotSaves = new Map<
  number,
  Promise<CharacterSnapshotSaveResult | null>
>();

function seedCharacterCachesFromSnapshot(snapshot: CharacterPageSnapshot): void {
  setClientCached(`browser_character_v1:${snapshot.characterId}`, snapshot.detail, 5 * 60 * 1000);
  writeSwrCache(`character_v1:${snapshot.characterId}`, snapshot.detail);
  if (snapshot.lore) {
    setClientCached(`browser_char_lore_v2:${snapshot.characterId}`, snapshot.lore, 60 * 60 * 1000);
    writeSwrCache(`char_lore_v2:${snapshot.characterId}`, snapshot.lore);
  }
}

export async function fetchCharacterSnapshotFromBrowser(
  characterId: number
): Promise<CharacterPageSnapshot | null> {
  if (!Number.isInteger(characterId) || characterId <= 0) return null;

  const memKey = `browser_char_snapshot_v1:${characterId}`;
  const memHit = getClientCached<CharacterPageSnapshot>(memKey);
  if (memHit) return memHit;

  const swrHit = readSwrCache<CharacterPageSnapshot>(
    `${CHARACTER_SNAPSHOT_SWR_PREFIX}${characterId}`,
    7 * 24 * 60 * 60 * 1000
  );

  const cfg = await getRuntimeSnapshotConfig();
  const publicUrl = buildPublicCharacterSnapshotUrl(cfg, characterId);
  const fetchUrl = publicUrl || `/api/character-snapshots/${characterId}`;

  let remoteSnap: CharacterPageSnapshot | null = null;
  try {
    const res = await fetch(fetchUrl, {
      signal: AbortSignal.timeout(getAdaptiveTimeoutMs(5000)),
    });
    if (res.ok) {
      remoteSnap = sanitizeCharacterSnapshotPayload(await res.json());
    }
  } catch {
    remoteSnap = null;
  }

  let chosen: CharacterPageSnapshot | null = remoteSnap;
  if (swrHit) {
    if (!remoteSnap) {
      chosen = swrHit;
    } else {
      const swrUpdated = Date.parse(swrHit.updatedAt) || 0;
      const remoteUpdated = Date.parse(remoteSnap.updatedAt) || 0;
      if (swrUpdated > remoteUpdated) {
        chosen = mergeCharacterSnapshots(remoteSnap, swrHit);
      } else {
        chosen = mergeCharacterSnapshots(swrHit, remoteSnap);
      }
    }
  }

  if (chosen) {
    setClientCached(memKey, chosen, 5 * 60 * 1000);
    writeSwrCache(`${CHARACTER_SNAPSHOT_SWR_PREFIX}${characterId}`, chosen);
    seedCharacterCachesFromSnapshot(chosen);
  }

  return chosen;
}

export async function persistCharacterSnapshot(input: {
  characterId: number;
  detail: CharacterDetail;
  lore: CharacterLoreEnrichment | null;
  existingSnapshot?: CharacterPageSnapshot | null;
  isComplete?: boolean;
}): Promise<CharacterSnapshotSaveResult | null> {
  if (typeof window === 'undefined') return null;
  if (!Number.isInteger(input.characterId) || input.characterId <= 0) return null;

  const rawCandidate = buildCharacterSnapshot({
    characterId: input.characterId,
    detail: input.detail,
    lore: input.lore,
    isComplete: input.isComplete ?? Boolean(input.lore),
    createdAt: input.existingSnapshot?.createdAt,
  });

  const candidate = mergeCharacterSnapshots(input.existingSnapshot ?? null, rawCandidate);
  const diff = shouldUpgradeCharacterSnapshot(input.existingSnapshot ?? null, candidate);
  if (!diff.shouldSave) {
    return null;
  }

  if (lastSavedHashByCharacterId.get(input.characterId) === candidate.contentHash) {
    return null;
  }

  const inflight = inflightCharacterSnapshotSaves.get(input.characterId);
  if (inflight) {
    await inflight.catch(() => null);
    if (lastSavedHashByCharacterId.get(input.characterId) === candidate.contentHash) {
      return null;
    }
  }

  setClientCached(`browser_char_snapshot_v1:${input.characterId}`, candidate, 5 * 60 * 1000);
  writeSwrCache(`${CHARACTER_SNAPSHOT_SWR_PREFIX}${input.characterId}`, candidate);
  seedCharacterCachesFromSnapshot(candidate);

  const savePromise = fetch('/api/character-snapshots/save', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(getAdaptiveTimeoutMs(14000)),
    body: JSON.stringify(candidate),
  })
    .then(async (res) => {
      if (!res.ok) return null;
      const result = (await res.json()) as CharacterSnapshotSaveResult;
      if (result.ok) {
        lastSavedHashByCharacterId.set(
          input.characterId,
          result.contentHash || candidate.contentHash
        );
      }
      return result;
    })
    .catch(() => null)
    .finally(() => {
      inflightCharacterSnapshotSaves.delete(input.characterId);
    });

  inflightCharacterSnapshotSaves.set(input.characterId, savePromise);
  return savePromise;
}

export async function loadCharacterDossierWithSnapshot(
  characterId: number,
  callbacks: {
    onDetail: (detail: CharacterDetail, meta: { fromSnapshot: boolean; isFinal: boolean }) => void;
    onLore: (lore: CharacterLoreEnrichment, meta: { fromSnapshot: boolean }) => void;
    isCancelled?: () => boolean;
    forceRefresh?: boolean;
  }
): Promise<void> {
  const isCancelled = () => Boolean(callbacks.isCancelled?.());
  const snapshot = callbacks.forceRefresh
    ? null
    : await fetchCharacterSnapshotFromBrowser(characterId).catch(() => null);
  if (isCancelled()) return;

  if (snapshot) {
    callbacks.onDetail(snapshot.detail, { fromSnapshot: true, isFinal: false });
    if (snapshot.lore) {
      callbacks.onLore(snapshot.lore, { fromSnapshot: true });
    }

    if (!shouldCheckCharacterSnapshotFreshness(snapshot)) {
      callbacks.onDetail(snapshot.detail, { fromSnapshot: true, isFinal: true });
      return;
    }

    const liveDetail = await fetchCharacterDetailFromBrowser(characterId, {
      bypassCache: true,
    }).catch(() => snapshot.detail);
    if (isCancelled()) return;

    const liveLore = await fetchCharacterLoreEnrichment(characterId, {
      name: liveDetail.name,
      series: liveDetail.flagshipMedia?.title,
    }).catch(() => snapshot.lore);
    if (isCancelled()) return;

    const liveSnapshot = buildCharacterSnapshot({
      characterId,
      detail: liveDetail,
      lore: liveLore ?? snapshot.lore,
      isComplete: Boolean(liveLore ?? snapshot.lore),
      createdAt: snapshot.createdAt,
    });
    const merged = mergeCharacterSnapshots(snapshot, liveSnapshot);
    const diff = shouldUpgradeCharacterSnapshot(snapshot, merged);

    if (diff.shouldSave) {
      callbacks.onDetail(merged.detail, { fromSnapshot: false, isFinal: true });
      if (merged.lore) {
        callbacks.onLore(merged.lore, { fromSnapshot: false });
      }
      void persistCharacterSnapshot({
        characterId,
        detail: merged.detail,
        lore: merged.lore,
        existingSnapshot: snapshot,
        isComplete: merged.isComplete,
      });
    } else {
      callbacks.onDetail(snapshot.detail, { fromSnapshot: true, isFinal: true });
    }
    return;
  }

  // Brand-new character: fetch live AniList character + Wikidata powers/lore, then persist snapshot
  const liveDetail = await fetchCharacterDetailFromBrowser(characterId, {
    bypassCache: Boolean(callbacks.forceRefresh),
  });
  if (isCancelled()) return;

  callbacks.onDetail(liveDetail, { fromSnapshot: false, isFinal: false });

  const liveLore = await fetchCharacterLoreEnrichment(characterId, {
    name: liveDetail.name,
    series: liveDetail.flagshipMedia?.title,
  }).catch(() => null);
  if (isCancelled()) return;

  if (liveLore) {
    callbacks.onLore(liveLore, { fromSnapshot: false });
  }
  callbacks.onDetail(liveDetail, { fromSnapshot: false, isFinal: true });

  void persistCharacterSnapshot({
    characterId,
    detail: liveDetail,
    lore: liveLore,
    isComplete: Boolean(liveLore),
  });
}

export async function fetchMangaDetailFromBrowser(options: {
  anilistId?: number | null;
  malId?: number | null;
}): Promise<MangaDetail> {
  const aniId = options.anilistId && options.anilistId > 0 ? Math.trunc(options.anilistId) : null;
  const malId = options.malId && options.malId > 0 ? Math.trunc(options.malId) : null;
  if (!aniId && !malId) {
    throw new Error('Manga identifier is required.');
  }

  const cacheKey = `browser_manga_v1:${aniId ?? 0}:${malId ?? 0}`;
  const cached = getClientCached<MangaDetail>(cacheKey);
  if (cached) return cached;

  const existing = inflightRequests.get(cacheKey);
  if (existing) return existing as Promise<MangaDetail>;

  const query = `
    query MangaDetail($id: Int, $idMal: Int) {
      Media(id: $id, idMal: $idMal, type: MANGA, isAdult: false) {
        id
        idMal
        format
        status
        description(asHtml: false)
        chapters
        volumes
        averageScore
        popularity
        favourites
        genres
        siteUrl
        startDate { year }
        endDate { year }
        title {
          english
          romaji
          native
        }
        coverImage {
          extraLarge
          large
        }
        bannerImage
        staff(perPage: 8, sort: RELEVANCE) {
          edges {
            role
            node {
              name { full }
            }
          }
        }
      }
    }
  `;

  interface RawMangaMedia {
    id: number;
    idMal?: number | null;
    format?: string | null;
    status?: string | null;
    description?: string | null;
    chapters?: number | null;
    volumes?: number | null;
    averageScore?: number | null;
    popularity?: number | null;
    favourites?: number | null;
    genres?: string[] | null;
    siteUrl?: string | null;
    startDate?: { year?: number | null } | null;
    endDate?: { year?: number | null } | null;
    title: { english?: string | null; romaji: string; native?: string | null };
    coverImage?: { extraLarge?: string | null; large?: string | null } | null;
    bannerImage?: string | null;
    staff?: {
      edges?: Array<{ role?: string | null; node?: { name?: { full?: string | null } } }>;
    } | null;
  }

  const promise = (async (): Promise<MangaDetail> => {
    const data = await queryAniListBrowser<{ Media: RawMangaMedia | null }>(query, {
      id: aniId ?? undefined,
      idMal: aniId ? undefined : malId ?? undefined,
    });
    const m = data.Media;
    if (!m) {
      throw new Error('Manga record not found.');
    }

    const cleanDesc = (m.description || '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/?[^>]+>/g, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim();

    const authors = (m.staff?.edges ?? [])
      .map((e) => ({
        name: e.node?.name?.full?.trim() || '',
        role: e.role?.trim() || 'Creator',
      }))
      .filter((a) => a.name.length > 0)
      .slice(0, 6);

    const detail: MangaDetail = {
      id: m.id,
      idMal: m.idMal ?? null,
      title: m.title.english?.trim() || m.title.romaji,
      romajiTitle: m.title.romaji,
      nativeTitle: m.title.native ?? null,
      format: m.format ?? null,
      status: m.status ?? null,
      description: cleanDesc,
      chapters: typeof m.chapters === 'number' && m.chapters > 0 ? m.chapters : null,
      volumes: typeof m.volumes === 'number' && m.volumes > 0 ? m.volumes : null,
      averageScore: typeof m.averageScore === 'number' && m.averageScore > 0 ? m.averageScore : null,
      popularity: m.popularity ?? 0,
      favourites: m.favourites ?? 0,
      startYear: m.startDate?.year ?? null,
      endYear: m.endDate?.year ?? null,
      genres: (m.genres ?? []).slice(0, 8),
      coverImage: m.coverImage?.extraLarge ?? m.coverImage?.large ?? null,
      bannerImage: m.bannerImage ?? null,
      authors,
      siteUrl: m.siteUrl || `https://anilist.co/manga/${m.id}`,
      malUrl: m.idMal ? `https://myanimelist.net/manga/${m.idMal}` : null,
    };

    return setClientCached(cacheKey, detail, 30 * 60 * 1000);
  })();

  inflightRequests.set(cacheKey, promise);
  try {
    return await promise;
  } finally {
    inflightRequests.delete(cacheKey);
  }
}







