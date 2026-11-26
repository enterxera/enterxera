import type {
  AiringScheduleItem,
  AniListStudioItem,
  AnimeDetail,
  AnimeScheduleCalendarResponse,
  AnimeSummary,
  CalendarAirType,
  CatalogPageResponse,
  GlobalSearchSuggestion,
  HomeFeedResponse,
  NewReleaseItem,
  NewReleasesResponse,
  ParsedNyaaReleasesResponse,
  RegionStatusResponse,
  SeasonEpisodesResponse,
  SingaporeStreamResponse,
  StreamingEpisodeItem,
  StreamingProviderItem,
  StudiosPageResponse,
  WatchOrderResponse,
} from '../types/anilist';
import {
  ALLOWED_FORMATS,
  ALLOWED_SORTS,
  ANILIST_ENDPOINT,
  buildFallbackSearchString,
  extractSeriesStructure,
  normalizeStudioNode,
  normalizeSummary,
  pickBestReleaseCandidate,
  PLATFORM_LICENSE_MAP,
  sanitizeAniListSearchString,
  SUMMARY_FIELDS,
  type RawExternalLinkData,
  type RawMediaNode,
  type RawStudioNode,
  type ReleaseMetaNode,
  type ResolvedReleaseSeries,
} from './shared/anilistHelpers';
import { buildEditorialSynopsis } from './shared/editorialSynopsis';
import { resolveWatchOrder } from './shared/watchOrder';

interface CacheEntry<T> {
  expiresAt: number;
  value: T;
}

const CLIENT_CACHE_TTL_MS = 3 * 60 * 1000;
const clientCache = new Map<string, CacheEntry<unknown>>();
const inflightRequests = new Map<string, Promise<unknown>>();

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

/**
 * Executes AniList GraphQL queries directly from the user's browser IP.
 * AniList explicitly allows browser CORS (Access-Control-Allow-Origin: *),
 * avoiding datacenter/Cloudflare Worker shared-IP rate limits.
 */
export async function queryAniListBrowser<T>(
  query: string,
  variables: Record<string, unknown> = {},
  signal?: AbortSignal
): Promise<T> {
  const maxAttempts = 2;
  let lastError: Error | null = null;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const response = await fetch(ANILIST_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ query, variables }),
      signal,
    });

    if (response.status === 429 && attempt + 1 < maxAttempts) {
      const retryAfterSec = Number(response.headers.get('Retry-After'));
      const waitMs =
        Number.isFinite(retryAfterSec) && retryAfterSec > 0
          ? Math.min(4000, retryAfterSec * 1000)
          : 1100;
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
  }

  throw lastError ?? new Error('AniList request failed');
}

export async function fetchHomeFeedFromBrowser(
  onArtworkReady?: (trendingWithArt: AnimeSummary[]) => void
): Promise<HomeFeedResponse> {
  const cacheKey = 'browser_home_feed_v1';
  const cached = getClientCached<HomeFeedResponse>(cacheKey);
  if (cached) return cached;

  const existing = inflightRequests.get(cacheKey);
  if (existing) return existing as Promise<HomeFeedResponse>;

  const promise = (async (): Promise<HomeFeedResponse> => {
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

    const data = await queryAniListBrowser<{
      trending: { media: RawMediaNode[] };
      simulcasts: { media: RawMediaNode[] };
      topRated: { media: RawMediaNode[] };
      upcoming: { media: RawMediaNode[] };
    }>(query);

    const trendingBase = data.trending.media.map(normalizeSummary);
    let finalTrending = trendingBase;

    // Wait for TMDB/AniZip real posters, backdrops & title logos before revealing Home Hero
    // so fallback text titles & AniList covers only appear if real artwork is unavailable.
    if (trendingBase.length > 0) {
      try {
        const res = await fetch('/api/enrich/artwork', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(7500),
          body: JSON.stringify({
            items: trendingBase.map((item) => ({
              id: item.id,
              title: item.title,
              format: item.format,
              romajiTitle: item.romajiTitle,
            })),
          }),
        });
        if (res.ok) {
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
          if (json.artwork) {
            finalTrending = trendingBase.map((item) => {
              const art = json.artwork?.[String(item.id)];
              if (!art) return item;
              return {
                ...item,
                titleLogo: art.titleLogo ?? item.titleLogo ?? null,
                bannerImage: art.heroBackdrop || item.bannerImage,
                bannerSrcSet: art.bannerSrcSet ?? item.bannerSrcSet ?? null,
                heroPoster: art.heroPoster || item.coverImage,
              };
            });
          }
        }
      } catch {
        // Non-fatal fallback: use AniList banner/cover only when enrichment fails or times out
      }
    }

    const payload: HomeFeedResponse = {
      trending: finalTrending,
      simulcasts: data.simulcasts.media.map(normalizeSummary),
      topRated: data.topRated.media.map(normalizeSummary),
      upcoming: data.upcoming.media.map(normalizeSummary),
      source: 'EnterXEra Live Anime Feed',
    };

    onArtworkReady?.(finalTrending);
    return setClientCached(cacheKey, payload);
  })().finally(() => inflightRequests.delete(cacheKey));

  inflightRequests.set(cacheKey, promise);
  return promise;
}

export async function fetchScheduleFromBrowser(): Promise<AiringScheduleItem[]> {
  const cacheKey = 'browser_schedule_v1';
  const cached = getClientCached<AiringScheduleItem[]>(cacheKey);
  if (cached) return cached;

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

  const items: AiringScheduleItem[] = data.Page.airingSchedules
    .filter((s) => s.media && !s.media.isAdult)
    .map((s) => ({
      id: s.id,
      airingAt: s.airingAt,
      episode: s.episode,
      media: normalizeSummary(s.media!),
    }));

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

export async function resolveAniListIdByTitle(
  title: string,
  romajiTitle?: string | null
): Promise<number | null> {
  const candidates = [title, romajiTitle]
    .map((t) => (t ?? '').trim())
    .filter(Boolean);
  if (candidates.length === 0) return null;

  const cacheKey = `resolve_al_id_v1:${candidates[0].toLowerCase()}`;
  const cached = getClientCached<number | null>(cacheKey);
  if (cached !== null || clientCache.has(cacheKey)) {
    return cached;
  }

  const query = `
    query ResolveAnimeId($search: String) {
      Page(page: 1, perPage: 5) {
        media(type: ANIME, isAdult: false, search: $search, sort: SEARCH_MATCH) {
          id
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
    popularity: number;
    title: { english: string | null; romaji: string };
  }

  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const targets = candidates.map(norm).filter(Boolean);

  for (const raw of candidates) {
    const cleaned = sanitizeAniListSearchString(raw) || raw;
    try {
      const data = await queryAniListBrowser<{ Page: { media: CandidateNode[] } }>(query, {
        search: cleaned,
      });
      const list = data.Page?.media ?? [];
      if (list.length === 0) continue;

      const exact = list.find((m) => {
        const eng = m.title.english ? norm(m.title.english) : '';
        const rom = norm(m.title.romaji);
        return targets.some((t) => t === eng || t === rom);
      });
      const picked = exact ?? list[0];
      if (picked?.id) {
        return setClientCached(cacheKey, picked.id, 24 * 60 * 60 * 1000);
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
  const cacheKey = `browser_studios_raw:${alPage}:${searchQuery?.toLowerCase() ?? ''}`;
  const cached = getClientCached<{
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

  const data = await queryAniListBrowser<{
    Page: {
      pageInfo: { total: number; hasNextPage: boolean };
      studios: RawStudioNode[];
    };
  }>(query, variables);

  const animItems = data.Page.studios
    .filter((st) => st.isAnimationStudio)
    .map(normalizeStudioNode);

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

  const cacheKey = `browser_studios_page:${cleanPage}:${cleanPerPage}:${cleanQuery.toLowerCase()}`;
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

  const cacheKey = `browser_catalog:${q}:${format ?? ''}:${genre ?? ''}:${platformRaw}:${sort}:${page}:${perPage}`;
  const cached = getClientCached<CatalogPageResponse>(cacheKey);
  if (cached) return cached;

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

  const payload: CatalogPageResponse = {
    pageInfo: data.Page.pageInfo,
    items: data.Page.media.map(normalizeSummary),
  };

  return setClientCached(cacheKey, payload);
}

export async function searchAniListSuggestionsFromBrowser(
  queryText: string,
  signal?: AbortSignal
): Promise<GlobalSearchSuggestion[]> {
  const q = queryText.trim();
  if (q.length < 2) return [];

  const cacheKey = `browser_search:${q.toLowerCase()}`;
  const cached = getClientCached<GlobalSearchSuggestion[]>(cacheKey);
  if (cached) return cached;

  const gql = `
    query GlobalSearch($search: String) {
      Page(page: 1, perPage: 8) {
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

  const items: GlobalSearchSuggestion[] = data.Page.media.map((m) => {
    const summary = normalizeSummary(m);
    return {
      id: `anilist:${summary.id}`,
      tmdbId: null,
      anilistId: summary.id,
      mediaType: summary.format === 'MOVIE' ? 'MOVIE' : 'TV',
      title: summary.title,
      originalTitle:
        summary.romajiTitle && summary.romajiTitle !== summary.title ? summary.romajiTitle : null,
      releaseYear: summary.seasonYear,
      posterImage: summary.coverImage,
      score: summary.averageScore,
      overview: summary.description,
      source: 'anilist',
    };
  });

  return setClientCached(cacheKey, items, 2 * 60 * 1000);
}

export async function resolveAniListIdFromBrowser(opts: {
  title: string;
  originalTitle?: string | null;
  mediaType?: 'TV' | 'MOVIE';
  year?: number | null;
}): Promise<number> {
  const title = opts.title.trim();
  const originalTitle = (opts.originalTitle ?? '').trim();
  const mediaType = opts.mediaType === 'MOVIE' ? 'MOVIE' : 'TV';
  const targetYear = opts.year && opts.year > 1950 ? opts.year : null;

  const cacheKey = `browser_resolve:${mediaType}:${title.toLowerCase()}:${originalTitle.toLowerCase()}:${targetYear ?? ''}`;
  const cached = getClientCached<number>(cacheKey);
  if (cached) return cached;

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
  const candidates: ResolveCandidate[] = [];

  for (const q of [title, originalTitle]) {
    if (!q) continue;
    const data = await queryAniListBrowser<{ Page: { media: ResolveCandidate[] } }>(gql, {
      search: q,
    });
    for (const item of data.Page.media) {
      if (!candidates.some((c) => c.id === item.id)) candidates.push(item);
    }
    if (candidates.length >= 6) break;
  }

  if (candidates.length === 0) {
    throw new Error('No matching anime entry found');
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
  return setClientCached(cacheKey, ranked[0].id, 6 * 60 * 60 * 1000);
}

export async function fetchWatchOrderFromBrowser(mediaId: number): Promise<WatchOrderResponse> {
  const cacheKey = `browser_watch_order_v1:${mediaId}`;
  const cached = getClientCached<WatchOrderResponse>(cacheKey);
  if (cached) return cached;

  const existing = inflightRequests.get(cacheKey);
  if (existing) return existing as Promise<WatchOrderResponse>;

  const promise = resolveWatchOrder(mediaId, (q, vars) => queryAniListBrowser(q, vars))
    .then((res) => setClientCached(cacheKey, res, 6 * 60 * 60 * 1000))
    .finally(() => inflightRequests.delete(cacheKey));

  inflightRequests.set(cacheKey, promise);
  return promise;
}

export async function fetchAnimeDetailFromBrowser(
  mediaId: number,
  onEnriched?: (enriched: AnimeDetail) => void
): Promise<AnimeDetail> {
  const cacheKey = `browser_detail_v1:${mediaId}`;
  const cached = getClientCached<AnimeDetail>(cacheKey);
  if (cached) return cached;

  const existing = inflightRequests.get(cacheKey);
  if (existing) return existing as Promise<AnimeDetail>;

  const promise = (async (): Promise<AnimeDetail> => {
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
      externalLinks?: RawExternalLinkData[];
      recommendations?: {
        nodes?: Array<{
          mediaRecommendation: RawMediaNode | null;
        }>;
      };
    }

    const data = await queryAniListBrowser<{ Media: RawDetailNode | null }>(query, { id: mediaId });
    if (!data.Media) {
      throw new Error('Anime series not found');
    }

    const m = data.Media;
    const base = normalizeSummary(m);

    const detail: AnimeDetail = {
      ...base,
      titleLogo: null,
      bannerSrcSet: null,
      heroPoster: base.coverImage,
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
      streamingEpisodes: m.streamingEpisodes ?? [],
      streamingProviders: [],
      recommendations: (m.recommendations?.nodes ?? [])
        .map((n) => n.mediaRecommendation)
        .filter((rec): rec is RawMediaNode => Boolean(rec))
        .map(normalizeSummary),
    };

    detail.editorialSynopsis = buildEditorialSynopsis(detail);

    // Always wait for TMDB/AniZip artwork + providers before ending loading skeleton
    // so fallback text titles & basic covers only appear when real artwork isn't available.
    try {
      const res = await fetch('/api/enrich/detail', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(7500),
        body: JSON.stringify({
          id: m.id,
          title: base.title,
          romajiTitle: base.romajiTitle,
          format: base.format,
          duration: base.duration,
          episodes: base.episodes,
          streamingEpisodes: m.streamingEpisodes ?? [],
          externalLinks: m.externalLinks ?? [],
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
        const merged: AnimeDetail = {
          ...detail,
          titleLogo: enriched.titleLogo ?? null,
          bannerImage: enriched.heroBackdrop || detail.bannerImage,
          bannerSrcSet: enriched.bannerSrcSet ?? null,
          heroPoster: enriched.heroPoster || detail.coverImage,
          streamingProviders: enriched.streamingProviders,
          streamingEpisodes: enriched.streamingEpisodes,
        };
        setClientCached(cacheKey, merged);
        onEnriched?.(merged);
        return merged;
      }
    } catch {
      // Non-fatal fallback: use base AniList detail when enrichment fails or times out
    }

    onEnriched?.(detail);
    return setClientCached(cacheKey, detail, 60 * 1000);
  })().finally(() => inflightRequests.delete(cacheKey));

  inflightRequests.set(cacheKey, promise);
  return promise;
}

export async function fetchSeasonEpisodesFromBrowser(
  seasonId: number
): Promise<SeasonEpisodesResponse> {
  const cacheKey = `browser_season_eps_v1:${seasonId}`;
  const cached = getClientCached<SeasonEpisodesResponse>(cacheKey);
  if (cached) return cached;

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
    externalLinks?: RawExternalLinkData[];
  }

  const data = await queryAniListBrowser<{ Media: RawSeasonEpsNode | null }>(query, {
    id: seasonId,
  });

  if (!data.Media) {
    throw new Error('Anime season not found');
  }

  const m = data.Media;
  const resolvedTitle = m.title.english || m.title.romaji;

  const res = await fetch('/api/enrich/episodes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      id: m.id,
      title: resolvedTitle,
      romajiTitle: m.title.romaji,
      format: m.format ?? 'TV',
      status: m.status ?? 'UNKNOWN',
      episodes: m.episodes ?? null,
      duration: m.duration ?? null,
      siteUrl: m.siteUrl,
      streamingEpisodes: m.streamingEpisodes ?? [],
      externalLinks: m.externalLinks ?? [],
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
      const data = await queryAniListBrowser<Record<string, { media: ReleaseMetaNode[] }>>(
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

async function resolveBatchReleasesFromBrowser(
  requests: ParsedNyaaReleasesResponse['seriesRequests']
): Promise<Map<string, ResolvedReleaseSeries | null>> {
  const resolvedMap = new Map<string, ResolvedReleaseSeries | null>();
  const uncached: Array<(typeof requests)[number] & { alias: string; cacheKey: string }> = [];

  requests.forEach((reqItem, idx) => {
    const cacheKey = `browser_release_meta_v1:${reqItem.animeTitle.toLowerCase()}::s${reqItem.seasonNumber ?? 1}::p${reqItem.partNumber ?? 1}`;
    const hit = getClientCached<ResolvedReleaseSeries | null>(cacheKey);
    if (hit !== null || clientCache.has(cacheKey)) {
      resolvedMap.set(reqItem.key, hit);
    } else {
      uncached.push({ ...reqItem, alias: `q${idx}`, cacheKey });
    }
  });

  if (uncached.length === 0) return resolvedMap;

  const pass1Results = await runBrowserAliasedSearchBatch(
    uncached.map((item) => ({
      alias: item.alias,
      search: sanitizeAniListSearchString(item.animeTitle),
    }))
  );

  const pass2Queries: Array<{ alias: string; search: string }> = [];
  for (const item of uncached) {
    if ((pass1Results[item.alias] ?? []).length === 0) {
      const fb = buildFallbackSearchString(item.animeTitle);
      if (fb) pass2Queries.push({ alias: item.alias, search: fb });
    }
  }
  const pass2Results =
    pass2Queries.length > 0 ? await runBrowserAliasedSearchBatch(pass2Queries) : {};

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
    pass3Queries.length > 0 ? await runBrowserAliasedSearchBatch(pass3Queries) : {};

  for (const item of uncached) {
    const candidates =
      (pass1Results[item.alias]?.length ?? 0) > 0
        ? pass1Results[item.alias]
        : (pass2Results[item.alias]?.length ?? 0) > 0
          ? pass2Results[item.alias]
          : pass3Results[item.alias] ?? [];

    if (candidates.length === 0) {
      setClientCached(item.cacheKey, null, 2 * 60 * 1000);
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
    setClientCached(item.cacheKey, best, 6 * 60 * 60 * 1000);
    resolvedMap.set(item.key, best);
  }

  return resolvedMap;
}

export async function fetchReleasesViaBrowserAniList(
  queryParams: URLSearchParams,
  onEpisodeStillsReady?: (response: NewReleasesResponse) => void
): Promise<NewReleasesResponse> {
  const requestParsed = async (): Promise<ParsedNyaaReleasesResponse> => {
    const res = await fetch(`/api/releases?${queryParams.toString()}`, {
      cache: 'no-store',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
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
      if (isWarmup && attempt < retryDelays.length) {
        await new Promise((r) => setTimeout(r, retryDelays[attempt]));
        continue;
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
    throw new Error('Unable to load new episode releases');
  }

  // Step 2: Resolve all anime series metadata directly from the user's browser IP against AniList
  const seriesMap = await resolveBatchReleasesFromBrowser(parsedFeed.seriesRequests);

  const finalDeduped = new Map<string, NewReleaseItem>();
  parsedFeed.entries.forEach((entry, idx) => {
    const series = seriesMap.get(entry.seriesKey) ?? null;
    const fallbackStruct = extractSeriesStructure(
      entry.animeTitle,
      entry.animeTitle,
      entry.seasonNumber,
      entry.partNumber
    );

    const item: NewReleaseItem = {
      id: entry.id || `${entry.publishedAt}-${idx}`,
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
      episodeTitle: null,
      episodeThumbnail: series?.anime.bannerImage || series?.anime.coverImage || null,
      isEpisodeStill: false,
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
      ? `al:${series.anime.id}::${entry.episodeLabel ?? item.id}`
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
  const initialResponse: NewReleasesResponse = {
    via: parsedFeed.via,
    scriptConfigured: parsedFeed.scriptConfigured,
    uploader: parsedFeed.uploader,
    totalFetched: parsedFeed.totalFetched,
    updatedAt: parsedFeed.updatedAt,
    items,
  };

  // Step 3: Enrich episode stills & episode titles via server AniZip + TMDB endpoint (no AniList call on server!)
  const enrichPayload = items.map((it) => {
    const matchedEntry = parsedFeed!.entries.find(
      (e) =>
        (it.anime && seriesMap.get(e.seriesKey)?.anime.id === it.anime.id && e.episodeLabel === it.episodeLabel) ||
        e.id === it.id
    );
    const series = matchedEntry ? seriesMap.get(matchedEntry.seriesKey) ?? null : null;
    return it.anime
      ? {
          animeId: it.anime.id,
          bannerImage: it.anime.bannerImage,
          coverImage: it.anime.coverImage,
          resolvedSeasonNum: series?.resolvedSeasonNum ?? it.seasonNumber ?? 1,
          episodeNumber: it.episodeNumber,
          streamingEpisodes: series?.streamingEpisodes ?? [],
        }
      : null;
  });

  let finalItems = items;

  if (enrichPayload.some(Boolean)) {
    try {
      const res = await fetch('/api/enrich/release-episodes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(7500),
        body: JSON.stringify({ requests: enrichPayload }),
      });
      if (res.ok) {
        const json = (await res.json()) as {
          enrichments?: Array<{
            episodeTitle: string | null;
            episodeThumbnail: string | null;
            isEpisodeStill: boolean;
          }>;
        };
        if (json.enrichments) {
          finalItems = items.map((it, idx) => {
            const ep = json.enrichments?.[idx];
            if (!ep) return it;
            return {
              ...it,
              episodeTitle: ep.episodeTitle ?? it.episodeTitle,
              episodeThumbnail: ep.episodeThumbnail ?? it.episodeThumbnail,
              isEpisodeStill: ep.isEpisodeStill,
            };
          });
        }
      }
    } catch {
      // Non-fatal fallback: show series banner/cover only when episode enrichment fails or times out
    }
  }

  const finalResponse: NewReleasesResponse = {
    ...initialResponse,
    items: finalItems,
  };
  onEpisodeStillsReady?.(finalResponse);
  return finalResponse;
}

export async function fetchRegionStatus(): Promise<RegionStatusResponse> {
  const cacheKey = 'cf_region_status_v1';
  const cached = getClientCached<RegionStatusResponse>(cacheKey);
  if (cached) return cached;

  const existing = inflightRequests.get(cacheKey);
  if (existing) return existing as Promise<RegionStatusResponse>;

  const promise = fetch('/api/region', { cache: 'no-store' })
    .then(async (res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as RegionStatusResponse;
      return setClientCached(cacheKey, data, 10 * 60 * 1000);
    })
    .finally(() => inflightRequests.delete(cacheKey));

  inflightRequests.set(cacheKey, promise);
  return promise;
}

export async function fetchSingaporeStream(
  videoId: string,
  playlistId?: string | null
): Promise<SingaporeStreamResponse> {
  const cleanId = videoId.trim();
  const cleanList = playlistId?.trim() || '';
  const cacheKey = `sg_stream_v2:${cleanId}:${cleanList}`;
  const cached = getClientCached<SingaporeStreamResponse>(cacheKey);
  if (cached) return cached;

  const qs = new URLSearchParams();
  if (cleanId) qs.set('v', cleanId);
  if (cleanList) qs.set('list', cleanList);

  const res = await fetch(`/api/sg-stream?${qs.toString()}`);
  if (!res.ok) {
    throw new Error(`Singapore stream lookup returned HTTP ${res.status}`);
  }
  const data = (await res.json()) as SingaporeStreamResponse;
  return setClientCached(cacheKey, data, 15 * 60 * 1000);
}
