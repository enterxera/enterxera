import { repeatedStills, stillIdentity, tmdbStill } from './episodeArt.ts';
import type {
  AnimeAwardItem,
  AnimeDetail,
  AnimeRelationItem,
  AnimeSummary,
  SeasonEpisodesResponse,
  StreamingEpisodeItem,
  StreamingProviderItem,
  WatchOrderResponse,
} from '../../types/anilist';

export const ANIME_SNAPSHOT_SCHEMA_VERSION = 1;

export interface SnapshotCompleteness {
  episodeCount: number;
  episodeStillsCount: number;
  episodeOverviewsCount: number;
  providersCount: number;
  hasTitleLogo: boolean;
  hasBackdrop: boolean;
  hasWatchOrder: boolean;
  watchOrderStepsCount: number;
  hasThemeSongs: boolean;
  hasSourceMaterial: boolean;
  seasonKeys: string[];
}

export interface AnimePageSnapshot {
  schemaVersion: number;
  malId: number;
  anilistId: number | null;
  status: string;
  isComplete: boolean;
  contentHash: string;
  createdAt: string;
  updatedAt: string;
  completeness: SnapshotCompleteness;
  detail: AnimeDetail;
  watchOrder: WatchOrderResponse | null;
  seasonEpisodes: Record<string, SeasonEpisodesResponse>;
}

export interface SnapshotPublicConfig {
  enabled: boolean;
  publicReadBaseUrl: string | null;
  publicCharacterReadBaseUrl?: string | null;
  repo: string | null;
  branch: string;
  pathPrefix: string;
  autoSaveSupported: boolean;
  githubWriteConfigured: boolean;
}

export interface SnapshotSaveResult {
  ok: boolean;
  malId: number;
  saved: boolean;
  updated: boolean;
  reason: 'created' | 'updated' | 'unchanged' | 'not-upgradable' | 'rate-limited' | 'invalid';
  contentHash: string;
  githubCommitted: boolean;
  localSaved: boolean;
  error?: string;
}

const FINISHED_RECHECK_INTERVAL_MS = 14 * 24 * 60 * 60 * 1000;
const INCOMPLETE_RECHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
const RELEASING_RECHECK_INTERVAL_MS = 15 * 60 * 1000;
const UPCOMING_RECHECK_INTERVAL_MS = 2 * 60 * 60 * 1000;

function stripControlChars(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '').trim().slice(0, maxLen);
}

function sanitizeUrlValue(raw: unknown, maxLen = 700): string | null {
  const clean = stripControlChars(raw, maxLen);
  if (!clean) return null;
  if (/^\/api\/(?:img\?url=https%3A%2F%2F|studio-logo\/\d+)/i.test(clean)) {
    return clean;
  }
  try {
    const parsed = new URL(clean);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}

function sanitizeRequiredUrl(raw: unknown, fallback: string, maxLen = 700): string {
  return sanitizeUrlValue(raw, maxLen) ?? fallback;
}

function finiteNumberOrNull(raw: unknown, min = -Infinity, max = Infinity): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return null;
  if (raw < min || raw > max) return null;
  return raw;
}

function sanitizeStringArray(raw: unknown, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const clean = stripControlChars(item, maxLen);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= maxItems) break;
  }
  return out;
}

function sanitizeSummary(raw: unknown, fallbackId = 0): AnimeSummary | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const id = Math.trunc(Number(r.id ?? r.idMal ?? fallbackId));
  if (!Number.isInteger(id) || id <= 0) return null;
  const title = stripControlChars(r.title, 300);
  if (!title) return null;
  const idMal = finiteNumberOrNull(r.idMal, 1, 10_000_000);
  const anilistId = finiteNumberOrNull(r.anilistId, 1, 50_000_000);
  const nextRaw = r.nextAiringEpisode as Record<string, unknown> | null | undefined;
  const nextAiringEpisode =
    nextRaw &&
    typeof nextRaw === 'object' &&
    typeof nextRaw.airingAt === 'number' &&
    Number.isFinite(nextRaw.airingAt) &&
    typeof nextRaw.episode === 'number' &&
    Number.isFinite(nextRaw.episode)
      ? {
          airingAt: Math.trunc(nextRaw.airingAt),
          episode: Math.trunc(nextRaw.episode),
          timeUntilAiring:
            typeof nextRaw.timeUntilAiring === 'number' && Number.isFinite(nextRaw.timeUntilAiring)
              ? Math.trunc(nextRaw.timeUntilAiring)
              : 0,
        }
      : null;

  return {
    id,
    idMal: idMal ? Math.trunc(idMal) : id,
    anilistId: anilistId ? Math.trunc(anilistId) : null,
    title,
    romajiTitle: stripControlChars(r.romajiTitle, 300) || title,
    nativeTitle: stripControlChars(r.nativeTitle, 300) || null,
    titleLogo: sanitizeUrlValue(r.titleLogo),
    format: stripControlChars(r.format, 30) || 'TV',
    status: stripControlChars(r.status, 40) || 'UNKNOWN',
    description: stripControlChars(r.description, 60000),
    season: stripControlChars(r.season, 24) || null,
    seasonYear: finiteNumberOrNull(r.seasonYear, 1917, 2100),
    episodes: finiteNumberOrNull(r.episodes, 0, 10000),
    duration: finiteNumberOrNull(r.duration, 0, 1000),
    averageScore: finiteNumberOrNull(r.averageScore, 0, 100),
    meanScore: finiteNumberOrNull(r.meanScore, 0, 100),
    malScore: finiteNumberOrNull(r.malScore, 0, 10),
    malRank: finiteNumberOrNull(r.malRank, 1, 1_000_000),
    malPopularityRank: finiteNumberOrNull(r.malPopularityRank, 1, 1_000_000),
    malMembers: finiteNumberOrNull(r.malMembers, 0, 100_000_000),
    malScoringUsers: finiteNumberOrNull(r.malScoringUsers, 0, 100_000_000),
    popularity: finiteNumberOrNull(r.popularity, 0, 100_000_000) ?? 0,
    favourites: finiteNumberOrNull(r.favourites, 0, 100_000_000) ?? 0,
    trending: finiteNumberOrNull(r.trending, 0, 100_000_000) ?? 0,
    genres: sanitizeStringArray(r.genres, 24, 60),
    source: stripControlChars(r.source, 60) || null,
    coverImage: sanitizeUrlValue(r.coverImage),
    heroPoster: sanitizeUrlValue(r.heroPoster),
    coverColor: stripControlChars(r.coverColor, 32) || null,
    bannerImage: sanitizeUrlValue(r.bannerImage),
    bannerSrcSet: stripControlChars(r.bannerSrcSet, 2400) || null,
    studios: sanitizeStringArray(r.studios, 16, 120),
    nextAiringEpisode,
    siteUrl: sanitizeRequiredUrl(r.siteUrl, `https://myanimelist.net/anime/${id}`),
  };
}

function sanitizeStreamingProviders(raw: unknown): StreamingProviderItem[] {
  if (!Array.isArray(raw)) return [];
  const out: StreamingProviderItem[] = [];
  for (const item of raw.slice(0, 30)) {
    if (!item || typeof item !== 'object') continue;
    const p = item as Record<string, unknown>;
    const url = sanitizeUrlValue(p.url);
    const id = stripControlChars(p.id, 120);
    const displayName = stripControlChars(p.displayName, 120);
    if (!id || !displayName || !url) continue;
    const tier =
      p.accessTier === 'free' || p.accessTier === 'freemium' || p.accessTier === 'subscription'
        ? p.accessTier
        : 'subscription';
    const videosRaw = Array.isArray(p.playlistVideos) ? p.playlistVideos.slice(0, 200) : undefined;
    const playlistVideos = videosRaw
      ?.map((v) => {
        if (!v || typeof v !== 'object') return null;
        const vr = v as Record<string, unknown>;
        const videoId = stripControlChars(vr.videoId, 64);
        const embedUrl = sanitizeUrlValue(vr.embedUrl);
        const watchUrl = sanitizeUrlValue(vr.watchUrl);
        if (!videoId || !embedUrl || !watchUrl) return null;
        return {
          videoId,
          title: stripControlChars(vr.title, 260) || `Video ${videoId}`,
          thumbnail: sanitizeUrlValue(vr.thumbnail),
          episodeStart: finiteNumberOrNull(vr.episodeStart, 0, 10000),
          episodeEnd: finiteNumberOrNull(vr.episodeEnd, 0, 10000),
          seasonEpisode: finiteNumberOrNull(vr.seasonEpisode, 0, 10000),
          embedUrl,
          watchUrl,
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));

    out.push({
      id,
      site: stripControlChars(p.site, 100) || displayName,
      displayName,
      url,
      accessTier: tier,
      tierLabel: stripControlChars(p.tierLabel, 60) || tier,
      color: stripControlChars(p.color, 32) || null,
      icon: sanitizeUrlValue(p.icon),
      language: stripControlChars(p.language, 40) || null,
      youtubePlaylistId: stripControlChars(p.youtubePlaylistId, 120) || null,
      youtubeChannelName: stripControlChars(p.youtubeChannelName, 120) || null,
      youtubePlaylistTitle: stripControlChars(p.youtubePlaylistTitle, 200) || null,
      embedUrl: sanitizeUrlValue(p.embedUrl),
      isTrailerOnly: Boolean(p.isTrailerOnly),
      ...(playlistVideos && playlistVideos.length > 0 ? { playlistVideos } : {}),
    });
  }
  return out;
}

function sanitizeStreamingEpisodes(raw: unknown, fallbackUrl: string): StreamingEpisodeItem[] {
  if (!Array.isArray(raw)) return [];
  const out: StreamingEpisodeItem[] = [];
  for (const item of raw.slice(0, 3000)) {
    if (!item || typeof item !== 'object') continue;
    const ep = item as Record<string, unknown>;
    const title = stripControlChars(ep.title, 300);
    if (!title) continue;
    out.push({
      title,
      thumbnail: sanitizeUrlValue(ep.thumbnail),
      url: sanitizeRequiredUrl(ep.url, fallbackUrl),
      site: stripControlChars(ep.site, 100) || 'MyAnimeList',
      overview: stripControlChars(ep.overview, 2000) || null,
      runtime: finiteNumberOrNull(ep.runtime, 0, 1000),
      airingAt: finiteNumberOrNull(ep.airingAt, 0, 10_000_000_000),
      isUpcoming: Boolean(ep.isUpcoming),
      inSiteEmbedUrl: sanitizeUrlValue(ep.inSiteEmbedUrl),
      inSiteProvider: stripControlChars(ep.inSiteProvider, 100) || null,
      ...(ep.isFiller ? { isFiller: true } : {}),
      ...(ep.isRecap ? { isRecap: true } : {}),
    });
  }
  return out;
}

function sanitizeExternalLinks(
  raw: unknown
): NonNullable<AnimeDetail['externalLinks']> {
  if (!Array.isArray(raw)) return [];
  const out: NonNullable<AnimeDetail['externalLinks']> = [];
  const seen = new Set<string>();
  const ALLOWED_CATS = new Set(['official', 'social', 'info', 'streaming']);
  for (const item of raw.slice(0, 30)) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const site = stripControlChars(r.site, 80);
    const url = sanitizeUrlValue(r.url);
    if (!site || !url) continue;
    const dedupeKey = url.toLowerCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    const rawCat = stripControlChars(r.category, 24).toLowerCase();
    const category = (ALLOWED_CATS.has(rawCat) ? rawCat : 'info') as
      | 'official'
      | 'social'
      | 'info'
      | 'streaming';
    out.push({ site, url, category });
  }
  return out;
}

function sanitizeAwards(raw: unknown): AnimeAwardItem[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: AnimeAwardItem[] = [];
  const seen = new Set<string>();
  for (const item of raw.slice(0, 80)) {
    if (!item || typeof item !== 'object') continue;
    const a = item as Record<string, unknown>;
    const ceremony = stripControlChars(a.ceremony, 140);
    const category = stripControlChars(a.category, 160);
    const year = finiteNumberOrNull(a.year, 1950, 2100);
    if (!ceremony || !category || year === null) continue;
    const result: 'winner' | 'nominee' = a.result === 'winner' ? 'winner' : 'nominee';
    const key = `${ceremony}|${Math.trunc(year)}|${category}|${result}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const sourceRaw = stripControlChars(a.source, 24);
    const source: AnimeAwardItem['source'] =
      sourceRaw === 'manual' || sourceRaw === 'wikidata' || sourceRaw === 'wikipedia'
        ? sourceRaw
        : 'wikipedia';
    out.push({
      ceremony,
      edition: finiteNumberOrNull(a.edition, 1, 200),
      year: Math.trunc(year),
      category,
      result,
      detail: stripControlChars(a.detail, 240) || null,
      source,
    });
  }
  return out;
}

function sanitizeDetail(raw: unknown, malId: number): AnimeDetail | null {
  const base = sanitizeSummary(raw, malId);
  if (!base) return null;
  const r = raw as Record<string, unknown>;
  const awards = sanitizeAwards(r.awards);

  const tags = Array.isArray(r.tags)
    ? r.tags
        .slice(0, 24)
        .map((t) => {
          if (!t || typeof t !== 'object') return null;
          const tr = t as Record<string, unknown>;
          const name = stripControlChars(tr.name, 80);
          if (!name) return null;
          return {
            name,
            rank: finiteNumberOrNull(tr.rank, 0, 100) ?? 0,
          };
        })
        .filter((x): x is { name: string; rank: number } => Boolean(x))
    : [];

  const trailerRaw = r.trailer as Record<string, unknown> | null | undefined;
  const trailer =
    trailerRaw &&
    typeof trailerRaw === 'object' &&
    stripControlChars(trailerRaw.id, 64) &&
    stripControlChars(trailerRaw.site, 32)
      ? {
          id: stripControlChars(trailerRaw.id, 64),
          site: stripControlChars(trailerRaw.site, 32),
          thumbnail: sanitizeUrlValue(trailerRaw.thumbnail),
        }
      : null;

  const themeSongsRaw = r.themeSongs as Record<string, unknown> | null | undefined;
  const themeSongs =
    themeSongsRaw && typeof themeSongsRaw === 'object'
      ? {
          openings: sanitizeStringArray(themeSongsRaw.openings, 30, 200),
          endings: sanitizeStringArray(themeSongsRaw.endings, 30, 200),
        }
      : null;

  const sourceMatRaw = r.sourceMaterial as Record<string, unknown> | null | undefined;
  const sourceMaterial =
    sourceMatRaw && typeof sourceMatRaw === 'object'
      ? {
          source: stripControlChars(sourceMatRaw.source, 60) || base.source,
          title: stripControlChars(sourceMatRaw.title, 260) || null,
          format: stripControlChars(sourceMatRaw.format, 40) || null,
          status: stripControlChars(sourceMatRaw.status, 40) || null,
          volumes: finiteNumberOrNull(sourceMatRaw.volumes, 0, 10000),
          chapters: finiteNumberOrNull(sourceMatRaw.chapters, 0, 50000),
          malId: finiteNumberOrNull(sourceMatRaw.malId, 1, 10_000_000),
        }
      : {
          source: base.source,
          title: null,
          format: null,
          status: null,
          volumes: finiteNumberOrNull(r.volumes, 0, 10000),
          chapters: finiteNumberOrNull(r.chapters, 0, 50000),
          malId: null,
        };

  const staff = Array.isArray(r.staff)
    ? r.staff
        .slice(0, 30)
        .map((s) => {
          if (!s || typeof s !== 'object') return null;
          const sr = s as Record<string, unknown>;
          const name = stripControlChars(sr.name, 160);
          if (!name) return null;
          return {
            id: finiteNumberOrNull(sr.id, 0, 100_000_000) ?? 0,
            role: stripControlChars(sr.role, 120) || 'Staff',
            name,
            nativeName: stripControlChars(sr.nativeName, 160) || null,
          };
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x))
    : [];

  const characters = Array.isArray(r.characters)
    ? r.characters
        .slice(0, 30)
        .map((c) => {
          if (!c || typeof c !== 'object') return null;
          const cr = c as Record<string, unknown>;
          const characterName = stripControlChars(cr.characterName, 160);
          if (!characterName) return null;
          return {
            characterId: finiteNumberOrNull(cr.characterId, 0, 100_000_000) ?? 0,
            characterName,
            characterNative: stripControlChars(cr.characterNative, 160) || null,
            characterImage: sanitizeUrlValue(cr.characterImage),
            role: stripControlChars(cr.role, 60) || 'SUPPORTING',
            voiceActorName: stripControlChars(cr.voiceActorName, 160) || null,
            voiceActorNative: stripControlChars(cr.voiceActorNative, 160) || null,
            voiceActorImage: sanitizeUrlValue(cr.voiceActorImage),
          };
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x))
    : [];

  const relations: AnimeRelationItem[] = Array.isArray(r.relations)
    ? r.relations
        .slice(0, 30)
        .map((rel) => {
          if (!rel || typeof rel !== 'object') return null;
          const rr = rel as Record<string, unknown>;
          const id = finiteNumberOrNull(rr.id, 1, 10_000_000);
          const title = stripControlChars(rr.title, 260);
          if (!id || !title) return null;
          return {
            id: Math.trunc(id),
            relationType: stripControlChars(rr.relationType, 40) || 'RELATED',
            title,
            format: stripControlChars(rr.format, 30) || null,
            episodes: finiteNumberOrNull(rr.episodes, 0, 10000),
            coverImage: sanitizeUrlValue(rr.coverImage),
          };
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x))
    : [];

  const recommendations = Array.isArray(r.recommendations)
    ? r.recommendations
        .slice(0, 20)
        .map((rec) => sanitizeSummary(rec))
        .filter((x): x is AnimeSummary => Boolean(x))
    : [];

  const edRaw = r.editorialSynopsis as Record<string, unknown> | null | undefined;
  const editorialSynopsis =
    edRaw && typeof edRaw === 'object' && stripControlChars(edRaw.summary, 4000)
      ? {
          summary: stripControlChars(edRaw.summary, 4000),
          productionBrief: stripControlChars(edRaw.productionBrief, 2000),
          watchOrderGuide: stripControlChars(edRaw.watchOrderGuide, 2000),
          highlights: sanitizeStringArray(edRaw.highlights, 10, 200),
          generatedBy: 'EnterXEra Editorial Engine' as const,
        }
      : undefined;

  const ageRating = stripControlChars(r.ageRating, 100) || null;
  const externalLinks = Array.isArray(r.externalLinks)
    ? sanitizeExternalLinks(r.externalLinks)
    : undefined;

  return {
    ...base,
    id: malId,
    idMal: malId,
    tags,
    trailer,
    staff,
    characters,
    relations,
    streamingEpisodes: sanitizeStreamingEpisodes(r.streamingEpisodes, base.siteUrl),
    streamingProviders: sanitizeStreamingProviders(r.streamingProviders),
    recommendations,
    themeSongs,
    sourceMaterial,
    ...(r.ageRating !== undefined ? { ageRating } : {}),
    ...(externalLinks !== undefined ? { externalLinks } : {}),
    ...(awards !== undefined ? { awards } : {}),
    ...(editorialSynopsis ? { editorialSynopsis } : {}),
  };
}

function sanitizeWatchOrder(raw: unknown, malId: number): WatchOrderResponse | null {
  if (!raw || typeof raw !== 'object') return null;
  const w = raw as Record<string, unknown>;
  const franchiseTitle = stripControlChars(w.franchiseTitle, 300);
  if (!franchiseTitle) return null;

  const sanitizeStep = (step: unknown) => {
    if (!step || typeof step !== 'object') return null;
    const s = step as Record<string, unknown>;
    const id = finiteNumberOrNull(s.id, 1, 10_000_000);
    const title = stripControlChars(s.title, 260);
    if (!id || !title) return null;
    return {
      id: Math.trunc(id),
      anilistId: finiteNumberOrNull(s.anilistId, 1, 50_000_000),
      malId: finiteNumberOrNull(s.malId, 1, 10_000_000) ?? Math.trunc(id),
      stepNumber: finiteNumberOrNull(s.stepNumber, 1, 500) ?? 1,
      parallelLabel: stripControlChars(s.parallelLabel, 32) || null,
      title,
      romajiTitle: stripControlChars(s.romajiTitle, 260) || title,
      format: stripControlChars(s.format, 30) || 'TV',
      status: stripControlChars(s.status, 40) || 'UNKNOWN',
      episodes: finiteNumberOrNull(s.episodes, 0, 10000),
      duration: finiteNumberOrNull(s.duration, 0, 1000),
      season: stripControlChars(s.season, 24) || null,
      seasonYear: finiteNumberOrNull(s.seasonYear, 1917, 2100),
      startYear: finiteNumberOrNull(s.startYear, 1917, 2100),
      startMonth: finiteNumberOrNull(s.startMonth, 1, 12),
      startDay: finiteNumberOrNull(s.startDay, 1, 31),
      averageScore: finiteNumberOrNull(s.averageScore, 0, 100),
      coverImage: sanitizeUrlValue(s.coverImage),
      siteUrl: sanitizeRequiredUrl(s.siteUrl, `https://myanimelist.net/anime/${Math.trunc(id)}`),
      isCurrent: Boolean(s.isCurrent),
      isUpcoming: Boolean(s.isUpcoming),
      relationToCurrent: stripControlChars(s.relationToCurrent, 80) || 'ENTRY',
    };
  };

  const ALLOWED_COMP_TYPES = new Set([
    'MOVIE',
    'OVA',
    'ONA',
    'SPECIAL',
    'TV SPECIAL',
    'SIDE STORY',
    'SPIN OFF',
    'ALTERNATIVE',
    'SUMMARY',
    'PARENT',
    'OTHER',
  ]);

  const sanitizeCompanions = (arr: unknown) =>
    Array.isArray(arr)
      ? arr
          .slice(0, 120)
          .map((item) => {
            if (!item || typeof item !== 'object') return null;
            const c = item as Record<string, unknown>;
            const id = finiteNumberOrNull(c.id, 1, 10_000_000);
            const title = stripControlChars(c.title, 260);
            if (!id || !title) return null;
            const relTypeRaw = stripControlChars(c.relationType, 32).toUpperCase();
            const relationType = (
              ALLOWED_COMP_TYPES.has(relTypeRaw) ? relTypeRaw : 'OTHER'
            ) as WatchOrderResponse['companions'][number]['relationType'];
            return {
              id: Math.trunc(id),
              anilistId: finiteNumberOrNull(c.anilistId, 1, 50_000_000),
              malId: finiteNumberOrNull(c.malId, 1, 10_000_000) ?? Math.trunc(id),
              title,
              romajiTitle: stripControlChars(c.romajiTitle, 260) || title,
              format: stripControlChars(c.format, 30) || 'SPECIAL',
              status: stripControlChars(c.status, 40) || 'UNKNOWN',
              episodes: finiteNumberOrNull(c.episodes, 0, 10000),
              duration: finiteNumberOrNull(c.duration, 0, 1000),
              seasonYear: finiteNumberOrNull(c.seasonYear, 1917, 2100),
              averageScore: finiteNumberOrNull(c.averageScore, 0, 100),
              coverImage: sanitizeUrlValue(c.coverImage),
              relationType,
              relatedToTitle: stripControlChars(c.relatedToTitle, 260) || franchiseTitle,
              isCurrent: Boolean(c.isCurrent),
              inMainOrder: Boolean(c.inMainOrder),
            };
          })
          .filter((x): x is NonNullable<typeof x> => Boolean(x))
      : [];

  return {
    animeId: finiteNumberOrNull(w.animeId, 1, 10_000_000) ?? malId,
    anchorMalId: finiteNumberOrNull(w.anchorMalId, 1, 10_000_000),
    anchorAnilistId: finiteNumberOrNull(w.anchorAnilistId, 1, 50_000_000),
    franchiseTitle,
    isStandalone: Boolean(w.isStandalone),
    ordersDiffer: Boolean(w.ordersDiffer),
    defaultOrder: w.defaultOrder === 'chronological' ? 'chronological' : 'release',
    attachedViaParentTitle: stripControlChars(w.attachedViaParentTitle, 260) || null,
    releaseOrder: (Array.isArray(w.releaseOrder) ? w.releaseOrder.slice(0, 120) : [])
      .map(sanitizeStep)
      .filter((x): x is NonNullable<typeof x> => Boolean(x)),
    chronologicalOrder: (Array.isArray(w.chronologicalOrder) ? w.chronologicalOrder.slice(0, 120) : [])
      .map(sanitizeStep)
      .filter((x): x is NonNullable<typeof x> => Boolean(x)),
    movies: sanitizeCompanions(w.movies),
    ovas: sanitizeCompanions(w.ovas),
    onas: sanitizeCompanions(w.onas),
    specials: sanitizeCompanions(w.specials),
    sideStories: sanitizeCompanions(w.sideStories),
    alternatives: sanitizeCompanions(w.alternatives),
    summaries: sanitizeCompanions(w.summaries),
    companions: sanitizeCompanions(w.companions),
  };
}

function sanitizeSeasonEpisodesMap(
  raw: unknown
): Record<string, SeasonEpisodesResponse> {
  if (!raw || typeof raw !== 'object') return {};
  const out: Record<string, SeasonEpisodesResponse> = {};
  const entries = Object.entries(raw as Record<string, unknown>).slice(0, 36);
  for (const [key, val] of entries) {
    if (!/^\d{1,8}$/.test(key) || !val || typeof val !== 'object') continue;
    const s = val as Record<string, unknown>;
    const id = Math.trunc(Number(s.id ?? key));
    const title = stripControlChars(s.title, 300);
    if (!Number.isInteger(id) || id <= 0 || !title) continue;
    const siteUrl = sanitizeRequiredUrl(s.siteUrl, `https://myanimelist.net/anime/${id}`);
    out[String(id)] = {
      id,
      title,
      titleLogo: sanitizeUrlValue(s.titleLogo),
      format: stripControlChars(s.format, 30) || 'TV',
      status: stripControlChars(s.status, 40) || 'UNKNOWN',
      episodesCount: finiteNumberOrNull(s.episodesCount, 0, 10000),
      duration: finiteNumberOrNull(s.duration, 0, 1000),
      sourceLabel: stripControlChars(s.sourceLabel, 240) || 'Verified season episodes',
      siteUrl,
      streamingProviders: sanitizeStreamingProviders(s.streamingProviders),
      episodes: sanitizeStreamingEpisodes(s.episodes, siteUrl),
    };
  }
  return out;
}

export function computeSnapshotCompleteness(input: {
  detail: AnimeDetail;
  watchOrder: WatchOrderResponse | null;
  seasonEpisodes: Record<string, SeasonEpisodesResponse>;
}): SnapshotCompleteness {
  const episodes = input.detail.streamingEpisodes ?? [];
  const duplicates = repeatedStills(episodes);
  const episodeStillsCount = episodes.filter(
    (ep) => Boolean(ep.thumbnail) && !duplicates.has(stillIdentity(ep.thumbnail)!) && ep.thumbnail !== input.detail.coverImage && ep.thumbnail !== input.detail.bannerImage
  ).length;
  const episodeOverviewsCount = episodes.filter((ep) => Boolean(ep.overview?.trim())).length;
  const providersCount = input.detail.streamingProviders?.length ?? 0;
  const watchOrderStepsCount = input.watchOrder?.releaseOrder?.length ?? 0;

  return {
    episodeCount: episodes.length,
    episodeStillsCount,
    episodeOverviewsCount,
    providersCount,
    hasTitleLogo: Boolean(input.detail.titleLogo),
    hasBackdrop: Boolean(input.detail.bannerImage),
    hasWatchOrder: Boolean(input.watchOrder),
    watchOrderStepsCount,
    hasThemeSongs: Boolean(
      (input.detail.themeSongs?.openings?.length ?? 0) > 0 ||
        (input.detail.themeSongs?.endings?.length ?? 0) > 0
    ),
    hasSourceMaterial: Boolean(
      input.detail.sourceMaterial?.volumes ||
        input.detail.sourceMaterial?.chapters ||
        input.detail.sourceMaterial?.source
    ),
    seasonKeys: Object.keys(input.seasonEpisodes).sort(),
  };
}

function stableHash64(str: string): string {
  // Dual 32-bit FNV-1a passes for deterministic 16-hex-char fingerprint across Node, Worker, & Browser
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + (i & 255);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

export function computeSnapshotContentHash(snapshot: {
  schemaVersion: number;
  malId: number;
  detail: AnimeDetail;
  watchOrder: WatchOrderResponse | null;
  seasonEpisodes: Record<string, SeasonEpisodesResponse>;
}): string {
  // Strip volatile countdown seconds (`timeUntilAiring`) so ticking clocks never trigger false diffs
  const normalizedDetail: AnimeDetail = {
    ...snapshot.detail,
    nextAiringEpisode: snapshot.detail.nextAiringEpisode
      ? {
          airingAt: snapshot.detail.nextAiringEpisode.airingAt,
          episode: snapshot.detail.nextAiringEpisode.episode,
          timeUntilAiring: 0,
        }
      : null,
  };

  const sortedSeasons: Record<string, SeasonEpisodesResponse> = {};
  for (const key of Object.keys(snapshot.seasonEpisodes).sort()) {
    sortedSeasons[key] = snapshot.seasonEpisodes[key];
  }

  const canonical = JSON.stringify({
    v: snapshot.schemaVersion,
    malId: snapshot.malId,
    detail: normalizedDetail,
    watchOrder: snapshot.watchOrder,
    seasonEpisodes: sortedSeasons,
  });

  return stableHash64(canonical);
}

export function buildAnimeSnapshot(input: {
  malId: number;
  detail: AnimeDetail;
  watchOrder: WatchOrderResponse | null;
  seasonEpisodes?: Record<string, SeasonEpisodesResponse>;
  isComplete?: boolean;
  createdAt?: string;
  updatedAt?: string;
}): AnimePageSnapshot {
  const nowIso = new Date().toISOString();
  const seasonEpisodes = input.seasonEpisodes ?? {};
  const completeness = computeSnapshotCompleteness({
    detail: input.detail,
    watchOrder: input.watchOrder,
    seasonEpisodes,
  });
  const isComplete =
    input.isComplete !== undefined
      ? Boolean(input.isComplete)
      : Boolean(input.watchOrder);

  const base = {
    schemaVersion: ANIME_SNAPSHOT_SCHEMA_VERSION,
    malId: input.malId,
    anilistId: input.detail.anilistId ?? null,
    status: input.detail.status || 'UNKNOWN',
    isComplete,
    createdAt: input.createdAt || nowIso,
    updatedAt: input.updatedAt || nowIso,
    completeness,
    detail: input.detail,
    watchOrder: input.watchOrder,
    seasonEpisodes,
  };

  return {
    ...base,
    contentHash: computeSnapshotContentHash(base),
  };
}

export function sanitizeSnapshotPayload(raw: unknown): AnimePageSnapshot | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const detailRaw = obj.detail as Record<string, unknown> | undefined;
  const malId = Math.trunc(Number(obj.malId ?? detailRaw?.idMal ?? detailRaw?.id ?? 0));
  if (!Number.isInteger(malId) || malId <= 0 || malId > 10_000_000) {
    return null;
  }

  const detail = sanitizeDetail(detailRaw, malId);
  if (!detail) return null;

  const watchOrder = obj.watchOrder ? sanitizeWatchOrder(obj.watchOrder, malId) : null;
  const seasonEpisodes = sanitizeSeasonEpisodesMap(obj.seasonEpisodes);

  const createdIso =
    typeof obj.createdAt === 'string' && Number.isFinite(Date.parse(obj.createdAt))
      ? new Date(Date.parse(obj.createdAt)).toISOString()
      : new Date().toISOString();
  const updatedIso =
    typeof obj.updatedAt === 'string' && Number.isFinite(Date.parse(obj.updatedAt))
      ? new Date(Date.parse(obj.updatedAt)).toISOString()
      : new Date().toISOString();

  return buildAnimeSnapshot({
    malId,
    detail,
    watchOrder,
    seasonEpisodes,
    isComplete: obj.isComplete !== undefined ? Boolean(obj.isComplete) : Boolean(watchOrder),
    createdAt: createdIso,
    updatedAt: updatedIso,
  });
}

function mergeEpisodesKeepingRicher(
  existingEps: StreamingEpisodeItem[],
  incomingEps: StreamingEpisodeItem[]
): StreamingEpisodeItem[] {
  if (incomingEps.length === 0) return existingEps;
  if (existingEps.length === 0) return incomingEps;

  const previousDuplicates = repeatedStills(existingEps);
  const nextDuplicates = repeatedStills(incomingEps);
  const targetLen = Math.max(existingEps.length, incomingEps.length);
  const merged: StreamingEpisodeItem[] = [];
  for (let i = 0; i < targetLen; i++) {
    const prev = existingEps[i];
    const next = incomingEps[i];
    if (!next) {
      merged.push(prev);
      continue;
    }
    if (!prev) {
      merged.push(next);
      continue;
    }
    merged.push({
      ...next,
      thumbnail: tmdbStill(prev.thumbnail) && !previousDuplicates.has(stillIdentity(prev.thumbnail)!) &&
        (!tmdbStill(next.thumbnail) || nextDuplicates.has(stillIdentity(next.thumbnail)!))
        ? prev.thumbnail : next.thumbnail || prev.thumbnail,
      overview: next.overview || prev.overview || null,
      runtime: next.runtime ?? prev.runtime ?? null,
      airingAt: next.airingAt ?? prev.airingAt ?? null,
      inSiteEmbedUrl: next.inSiteEmbedUrl || prev.inSiteEmbedUrl || null,
      inSiteProvider: next.inSiteProvider || prev.inSiteProvider || null,
      ...(next.isFiller || prev.isFiller ? { isFiller: true } : {}),
      ...(next.isRecap || prev.isRecap ? { isRecap: true } : {}),
    });
  }
  return merged;
}

export function mergeAnimeSnapshots(
  existing: AnimePageSnapshot | null,
  incoming: AnimePageSnapshot
): AnimePageSnapshot {
  if (!existing) return incoming;

  const mergedEpisodes = mergeEpisodesKeepingRicher(
    existing.detail.streamingEpisodes ?? [],
    incoming.detail.streamingEpisodes ?? []
  );
  const mergedProviders =
    (incoming.detail.streamingProviders?.length ?? 0) > 0
      ? incoming.detail.streamingProviders!
      : existing.detail.streamingProviders ?? [];

  const existingAwards = existing.detail.awards;
  const incomingAwards = incoming.detail.awards;
  let mergedAwards: AnimeAwardItem[] | undefined = incomingAwards ?? existingAwards;
  if (Array.isArray(incomingAwards) && Array.isArray(existingAwards)) {
    if (incomingAwards.length === 0 && existingAwards.length > 0) {
      mergedAwards = existingAwards;
    } else {
      const byKey = new Map<string, AnimeAwardItem>();
      for (const a of incomingAwards) {
        byKey.set(`${a.ceremony}|${a.year}|${a.category}|${a.result}`, a);
      }
      for (const a of existingAwards) {
        if (a.source === 'manual') {
          byKey.set(`${a.ceremony}|${a.year}|${a.category}|${a.result}`, a);
        }
      }
      mergedAwards = [...byKey.values()];
    }
  }

  const isRichHtml = (s?: string | null) =>
    /<(html|style|div|section|table|details|h[1-6]|ul|ol|p|blockquote)\b|<!doctype|\|\|/i.test(s || '');
  const mergedDescription =
    isRichHtml(existing.detail.description) && !isRichHtml(incoming.detail.description)
      ? existing.detail.description
      : incoming.detail.description || existing.detail.description;

  const mergedDetail: AnimeDetail = {
    ...incoming.detail,
    description: mergedDescription,
    titleLogo: incoming.detail.titleLogo || existing.detail.titleLogo || null,
    bannerImage: incoming.detail.bannerImage || existing.detail.bannerImage || null,
    bannerSrcSet: incoming.detail.bannerSrcSet || existing.detail.bannerSrcSet || null,
    heroPoster: incoming.detail.heroPoster || existing.detail.heroPoster || incoming.detail.coverImage,
    malScore: incoming.detail.malScore ?? existing.detail.malScore ?? null,
    malRank: incoming.detail.malRank ?? existing.detail.malRank ?? null,
    malPopularityRank: incoming.detail.malPopularityRank ?? existing.detail.malPopularityRank ?? null,
    malMembers: incoming.detail.malMembers ?? existing.detail.malMembers ?? null,
    malScoringUsers: incoming.detail.malScoringUsers ?? existing.detail.malScoringUsers ?? null,
    characters:
      incoming.detail.characters.length > 0 ? incoming.detail.characters : existing.detail.characters,
    staff: incoming.detail.staff.length > 0 ? incoming.detail.staff : existing.detail.staff,
    relations:
      incoming.detail.relations.length > 0 ? incoming.detail.relations : existing.detail.relations,
    recommendations:
      incoming.detail.recommendations.length > 0
        ? incoming.detail.recommendations
        : existing.detail.recommendations,
    streamingProviders: mergedProviders,
    streamingEpisodes: mergedEpisodes,
    themeSongs: (() => {
      const prevThemes = existing.detail.themeSongs;
      const nextThemes = incoming.detail.themeSongs;
      const prevCount = (prevThemes?.openings?.length ?? 0) + (prevThemes?.endings?.length ?? 0);
      const nextCount = (nextThemes?.openings?.length ?? 0) + (nextThemes?.endings?.length ?? 0);
      if (nextCount > 0) return nextThemes!;
      if (prevCount > 0) return prevThemes!;
      return nextThemes ?? prevThemes ?? null;
    })(),
    sourceMaterial: (() => {
      const prevSrc = existing.detail.sourceMaterial;
      const nextSrc = incoming.detail.sourceMaterial;
      if (!prevSrc && !nextSrc) return null;
      return {
        source: nextSrc?.source || prevSrc?.source || incoming.detail.source || null,
        title: nextSrc?.title || prevSrc?.title || null,
        format: nextSrc?.format || prevSrc?.format || null,
        status: nextSrc?.status || prevSrc?.status || null,
        volumes: nextSrc?.volumes ?? prevSrc?.volumes ?? null,
        chapters: nextSrc?.chapters ?? prevSrc?.chapters ?? null,
        malId: nextSrc?.malId ?? prevSrc?.malId ?? null,
      };
    })(),
    ...(incoming.detail.ageRating || existing.detail.ageRating
      ? { ageRating: incoming.detail.ageRating || existing.detail.ageRating || null }
      : existing.detail.ageRating !== undefined || incoming.detail.ageRating !== undefined
        ? { ageRating: incoming.detail.ageRating ?? existing.detail.ageRating ?? null }
        : {}),
    ...(() => {
      const nextLinks = incoming.detail.externalLinks;
      const prevLinks = existing.detail.externalLinks;
      if (Array.isArray(nextLinks) && nextLinks.length > 0) {
        return { externalLinks: nextLinks };
      }
      if (Array.isArray(prevLinks) && prevLinks.length > 0) {
        return { externalLinks: prevLinks };
      }
      if (Array.isArray(nextLinks) || Array.isArray(prevLinks)) {
        return { externalLinks: nextLinks ?? prevLinks ?? [] };
      }
      return {};
    })(),
    ...(mergedAwards !== undefined ? { awards: mergedAwards } : {}),
  };

  const mergedWatchOrder =
    incoming.watchOrder &&
    ((incoming.watchOrder.releaseOrder?.length ?? 0) >=
      (existing.watchOrder?.releaseOrder?.length ?? 0) ||
      !existing.watchOrder)
      ? incoming.watchOrder
      : existing.watchOrder;

  const mergedSeasons: Record<string, SeasonEpisodesResponse> = {
    ...existing.seasonEpisodes,
    ...incoming.seasonEpisodes,
  };

  for (const [key, season] of Object.entries(incoming.seasonEpisodes)) {
    const prev = existing.seasonEpisodes[key];
    if (prev) mergedSeasons[key] = { ...season, episodes: mergeEpisodesKeepingRicher(prev.episodes, season.episodes) };
  }

  return buildAnimeSnapshot({
    malId: incoming.malId,
    detail: mergedDetail,
    watchOrder: mergedWatchOrder,
    seasonEpisodes: mergedSeasons,
    isComplete: existing.isComplete || incoming.isComplete || Boolean(mergedWatchOrder),
    createdAt: existing.createdAt,
    updatedAt: new Date().toISOString(),
  });
}

export function shouldUpgradeSnapshot(
  existing: AnimePageSnapshot | null,
  candidate: AnimePageSnapshot
): { shouldSave: boolean; reason: SnapshotSaveResult['reason']; isUpgrade: boolean } {
  if (!existing) {
    return { shouldSave: true, reason: 'created', isUpgrade: true };
  }

  if (existing.contentHash === candidate.contentHash) {
    return { shouldSave: false, reason: 'unchanged', isUpgrade: false };
  }

  // Prevent regressions when an enrichment call transiently drops existing data
  const prevComp = existing.completeness;
  const nextComp = candidate.completeness;

  if (
    prevComp.episodeStillsCount > nextComp.episodeStillsCount &&
    candidate.status === existing.status &&
    nextComp.episodeCount <= prevComp.episodeCount
  ) {
    return { shouldSave: false, reason: 'not-upgradable', isUpgrade: false };
  }

  if (prevComp.hasTitleLogo && !nextComp.hasTitleLogo) {
    return { shouldSave: false, reason: 'not-upgradable', isUpgrade: false };
  }

  if (prevComp.hasWatchOrder && !nextComp.hasWatchOrder) {
    return { shouldSave: false, reason: 'not-upgradable', isUpgrade: false };
  }

  return { shouldSave: true, reason: 'updated', isUpgrade: true };
}

export function shouldCheckSnapshotFreshness(
  snapshot: AnimePageSnapshot,
  nowMs = Date.now()
): boolean {
  if (snapshot.schemaVersion < ANIME_SNAPSHOT_SCHEMA_VERSION) {
    return true;
  }

  const updatedMs = Date.parse(snapshot.updatedAt);
  const ageMs = Number.isFinite(updatedMs) ? Math.max(0, nowMs - updatedMs) : Infinity;

  // If an airing episode's countdown already passed since snapshot was written, re-check now
  const nextAirSec = snapshot.detail.nextAiringEpisode?.airingAt;
  if (nextAirSec && nextAirSec * 1000 <= nowMs && (!Number.isFinite(updatedMs) || updatedMs < nextAirSec * 1000 + 60_000)) {
    return true;
  }

  const status = (snapshot.status || snapshot.detail.status || '').toUpperCase();
  if (status === 'RELEASING' || status === 'CURRENTLY_AIRING') {
    return ageMs >= RELEASING_RECHECK_INTERVAL_MS;
  }
  if (status === 'NOT_YET_RELEASED') {
    return ageMs >= UPCOMING_RECHECK_INTERVAL_MS;
  }

  // Missing watchOrder, backdrop, logo, awards field, themeSongs, sourceMaterial, ageRating/externalLinks, or stills for episodes -> recheck periodically to pick up daily updates
  const missingThemeOrSource =
    snapshot.detail.themeSongs === undefined || snapshot.detail.sourceMaterial === undefined;
  const missingExtendedMeta =
    snapshot.detail.ageRating === undefined || !Array.isArray(snapshot.detail.externalLinks);
  const missingCoreEnrichment =
    !snapshot.isComplete ||
    !snapshot.completeness.hasWatchOrder ||
    !snapshot.completeness.hasBackdrop ||
    !Array.isArray(snapshot.detail.awards) ||
    missingThemeOrSource ||
    missingExtendedMeta ||
    (snapshot.completeness.episodeCount > 0 && snapshot.completeness.episodeStillsCount === 0);

  if (missingCoreEnrichment) {
    if (!Array.isArray(snapshot.detail.awards) || missingThemeOrSource || missingExtendedMeta) {
      return true;
    }
    return ageMs >= INCOMPLETE_RECHECK_INTERVAL_MS;
  }

  return ageMs >= FINISHED_RECHECK_INTERVAL_MS;
}

export function buildPublicSnapshotUrl(
  config: SnapshotPublicConfig | null | undefined,
  malId: number
): string | null {
  if (!config?.publicReadBaseUrl) return null;
  const cleanBase = config.publicReadBaseUrl.replace(/\/+$/, '');
  return `${cleanBase}/${malId}.json`;
}
