import type {
  AniListStudioItem,
  AnimeSummary,
  NewReleaseItem,
} from '../../types/anilist';

export const ANILIST_ENDPOINT = 'https://graphql.anilist.co';

export interface RawExternalLinkData {
  id: number;
  url: string | null;
  site: string;
  type: string | null;
  language: string | null;
  color: string | null;
  icon: string | null;
}

export interface RawMediaNode {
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
  startDate?: {
    year: number | null;
    month: number | null;
    day: number | null;
  } | null;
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

export interface RawStudioNode {
  id: number;
  name: string;
  isAnimationStudio: boolean;
  favourites: number;
  siteUrl: string;
  media?: {
    nodes?: Array<{
      id: number;
      idMal?: number | null;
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

export interface ReleaseMetaRelationNode {
  id: number;
  idMal?: number | null;
  format: string | null;
  status?: string | null;
  seasonYear?: number | null;
  averageScore?: number | null;
  popularity?: number | null;
  synonyms?: string[] | null;
  title: { english: string | null; romaji: string; native?: string | null };
  coverImage?: { extraLarge: string | null; large: string | null; color: string | null } | null;
  bannerImage?: string | null;
  studios?: { nodes?: Array<{ name: string }> };
  streamingEpisodes?: Array<{ title: string; thumbnail: string | null; url?: string; site?: string }>;
  nextAiringEpisode?: { airingAt: number; episode: number; timeUntilAiring: number } | null;
}

export interface ReleaseMetaNode {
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
  streamingEpisodes?: Array<{ title: string; thumbnail: string | null; url?: string; site?: string }>;
  nextAiringEpisode?: { airingAt: number; episode: number; timeUntilAiring: number } | null;
  relations?: {
    edges?: Array<{
      relationType: string;
      node: ReleaseMetaRelationNode | null;
    }>;
  };
}

export interface ResolvedReleaseSeries {
  anime: NonNullable<NewReleaseItem['anime']>;
  mainSeriesTitle: string;
  seasonLabel: string | null;
  partLabel: string | null;
  resolvedSeasonNum: number;
  streamingEpisodes: Array<{ title: string; thumbnail: string | null; url?: string; site?: string }>;
}

export const SUMMARY_FIELDS = `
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
  startDate {
    year
    month
    day
  }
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

export const ALLOWED_FORMATS = new Set(['TV', 'MOVIE', 'OVA', 'ONA', 'SPECIAL', 'TV_SHORT']);
export const ALLOWED_SORTS = new Set([
  'TRENDING_DESC',
  'POPULARITY_DESC',
  'SCORE_DESC',
  'START_DATE_DESC',
  'TITLE_ROMAJI',
]);

export const PLATFORM_LICENSE_MAP: Record<string, string[]> = {
  FREE_ALL: ['YouTube', 'Tubi TV', 'RetroCrush', 'Hoopla', 'CONtv'],
  YouTube: ['YouTube'],
  'Tubi TV': ['Tubi TV'],
  RetroCrush: ['RetroCrush'],
  Bilibili: ['Bilibili TV', 'Bilibili'],
  iQ: ['iQ'],
  Crunchyroll: ['Crunchyroll'],
  Netflix: ['Netflix'],
};

export function cleanDescription(raw: string | null | undefined): string {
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

export interface RawMalAnimeNode {
  id: number;
  title: string;
  main_picture?: { medium?: string; large?: string };
  alternative_titles?: { en?: string; ja?: string; synonyms?: string[] };
  start_date?: string;
  end_date?: string;
  synopsis?: string;
  mean?: number;
  rank?: number;
  popularity?: number;
  num_list_users?: number;
  num_scoring_users?: number;
  nsfw?: string;
  media_type?: string;
  status?: string;
  num_episodes?: number;
  start_season?: { year?: number; season?: string };
  source?: string;
  average_episode_duration?: number;
  genres?: Array<{ id: number; name: string }>;
  studios?: Array<{ id: number; name: string }>;
  related_anime?: Array<{
    node: RawMalAnimeNode;
    relation_type: string;
    relation_type_formatted?: string;
  }>;
  recommendations?: Array<{
    node: RawMalAnimeNode;
    num_recommendations?: number;
  }>;
}

export function mapMalFormat(mediaType?: string | null): string {
  switch ((mediaType || '').toLowerCase()) {
    case 'tv':
      return 'TV';
    case 'movie':
      return 'MOVIE';
    case 'ova':
      return 'OVA';
    case 'ona':
      return 'ONA';
    case 'tv_special':
    case 'special':
      return 'SPECIAL';
    case 'music':
      return 'MUSIC';
    default:
      return (mediaType || 'TV').toUpperCase();
  }
}

export function mapMalStatus(status?: string | null): string {
  switch ((status || '').toLowerCase()) {
    case 'currently_airing':
      return 'RELEASING';
    case 'finished_airing':
      return 'FINISHED';
    case 'not_yet_aired':
      return 'NOT_YET_RELEASED';
    default:
      return 'UNKNOWN';
  }
}

export function normalizeMalSummary(m: RawMalAnimeNode): AnimeSummary {
  const en = m.alternative_titles?.en?.trim() || null;
  const ro = m.title?.trim() || en || `Anime #${m.id}`;
  const title = en || ro;
  const startYearMatch = m.start_date?.match(/^(\d{4})/);
  const seasonYear = m.start_season?.year ?? (startYearMatch ? Number(startYearMatch[1]) : null);
  const season = m.start_season?.season ? m.start_season.season.toUpperCase() : null;
  const malScore =
    typeof m.mean === 'number' && Number.isFinite(m.mean) && m.mean > 0
      ? Number(m.mean.toFixed(2))
      : null;
  const averageScore = malScore !== null ? Math.round(malScore * 10) : null;
  const duration =
    typeof m.average_episode_duration === 'number' && m.average_episode_duration > 0
      ? Math.max(1, Math.round(m.average_episode_duration / 60))
      : null;

  return {
    id: m.id,
    idMal: m.id,
    anilistId: null,
    title,
    romajiTitle: ro,
    nativeTitle: m.alternative_titles?.ja?.trim() || null,
    format: mapMalFormat(m.media_type),
    status: mapMalStatus(m.status),
    description: cleanDescription(m.synopsis),
    season,
    seasonYear,
    episodes: m.num_episodes && m.num_episodes > 0 ? m.num_episodes : null,
    duration,
    averageScore,
    meanScore: averageScore,
    malScore,
    malRank: typeof m.rank === 'number' && m.rank > 0 ? m.rank : null,
    malPopularityRank:
      typeof m.popularity === 'number' && m.popularity > 0 ? m.popularity : null,
    malMembers:
      typeof m.num_list_users === 'number' && m.num_list_users >= 0 ? m.num_list_users : null,
    malScoringUsers:
      typeof m.num_scoring_users === 'number' && m.num_scoring_users >= 0
        ? m.num_scoring_users
        : null,
    popularity: m.num_list_users ?? 0,
    favourites: m.num_scoring_users ?? 0,
    trending: 0,
    genres: (m.genres ?? []).map((g) => g.name),
    source: m.source ? m.source.toUpperCase() : null,
    coverImage: m.main_picture?.large || m.main_picture?.medium || null,
    coverColor: null,
    bannerImage: null,
    studios: (m.studios ?? []).map((s) => s.name),
    nextAiringEpisode: null,
    siteUrl: `https://myanimelist.net/anime/${m.id}`,
  };
}

export function normalizeSummary(
  m: RawMediaNode,
  malOverride?: number | null
): AnimeSummary {
  const resolvedMalId =
    m.idMal && m.idMal > 0
      ? m.idMal
      : malOverride && malOverride > 0
        ? malOverride
        : null;
  const primaryId = resolvedMalId ?? m.id;
  const title = m.title.english || m.title.romaji || 'Untitled';
  return {
    id: primaryId,
    idMal: resolvedMalId,
    anilistId: m.id,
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
    siteUrl: resolvedMalId ? `https://myanimelist.net/anime/${resolvedMalId}` : m.siteUrl,
  };
}

export function normalizeStudioNode(
  st: RawStudioNode,
  aniToMalMap?: Record<string, number>
): AniListStudioItem {
  return {
    id: st.id,
    name: st.name,
    favourites: st.favourites,
    isAnimationStudio: st.isAnimationStudio,
    siteUrl: st.siteUrl,
    logoUrl: `/api/studio-logo/${st.id}?name=${encodeURIComponent(st.name)}`,
    topMedia: (st.media?.nodes ?? [])
      .filter((m) => m.type === 'ANIME' && !m.isAdult)
      .map((m) => {
        const malId = m.idMal && m.idMal > 0 ? m.idMal : aniToMalMap?.[String(m.id)] ?? null;
        return {
          id: malId ?? 0,
          title: m.title.english || m.title.romaji,
          coverImage: m.coverImage?.large ?? null,
          averageScore: m.averageScore ?? null,
          seasonYear: m.seasonYear ?? null,
          format: m.format ?? null,
        };
      })
      .filter((m) => m.id > 0),
  };
}

export function parseEpisodeNumberFromTitle(title: string): number {
  const match = title.match(/Episode\s+(\d+(?:\.\d+)?)/i);
  return match ? Number(match[1]) : Number.MAX_SAFE_INTEGER;
}

export function extractSeriesStructure(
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

export function sanitizeAniListSearchString(rawTitle: string): string {
  return rawTitle
    .replace(/\(\d{4}\)/g, ' ')
    .replace(/\s+(II|III|IV|V)$/, '')
    .replace(/\s*[-–]\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function buildFallbackSearchString(rawTitle: string): string | null {
  const noSuffix = rawTitle
    .replace(
      /\s*[:\-–]?\s*(?:(?:The\s+)?Final\s+Season(?:\s*(?:Part|Cour)\s*(?:\d+|II|III|IV))?|Season\s+\d+|\d+(?:st|nd|rd|th)\s+Season|(?:Part|Cour)\s+\d+|\d+(?:st|nd|rd|th)\s+(?:Part|Cour))\s*$/i,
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

export function buildAnchorSearchQueries(rawTitle: string): string[] {
  const queries: string[] = [];
  const push = (q: string | null | undefined) => {
    const cleaned = (q ?? '').replace(/\s+/g, ' ').trim();
    if (cleaned.length >= 4 && !queries.includes(cleaned)) {
      queries.push(cleaned);
    }
  };

  const base = buildFallbackSearchString(rawTitle) ?? sanitizeAniListSearchString(rawTitle);
  const words = base.split(/\s+/).filter(Boolean);
  if (words.length >= 3) {
    push(words.slice(0, 3).join(' '));
  }
  if (words.length >= 2) {
    push(words.slice(0, 2).join(' '));
  }

  const segments = rawTitle.split(/[:\-–]/).map((s) => s.trim()).filter(Boolean);
  for (const seg of segments) {
    if (seg.length >= 5) push(seg);
  }

  const firstWord = words[0]?.replace(/[^a-zA-Z0-9]/g, '');
  if (firstWord && firstWord.length >= 5) {
    push(firstWord);
  }

  return queries;
}

function relaxRomanization(normStr: string): string {
  return normStr
    .replace(/ou/g, 'o')
    .replace(/oo/g, 'o')
    .replace(/uu/g, 'u')
    .replace(/ii/g, 'i')
    .replace(/aa/g, 'a')
    .replace(/ee/g, 'e');
}

function getEffectiveMalId(
  node: { id: number; idMal?: number | null },
  aniToMalMap?: Record<string, number>
): number | null {
  if (node.idMal && node.idMal > 0) return node.idMal;
  const mapped = aniToMalMap?.[String(node.id)];
  return mapped && mapped > 0 ? mapped : null;
}

export function pickBestReleaseCandidate(
  candidates: ReleaseMetaNode[],
  animeTitle: string,
  seasonNumber: number | null,
  partNumber: number | null,
  yearHint: number | null,
  aniToMalMap?: Record<string, number>
): ResolvedReleaseSeries | null {
  if (candidates.length === 0) return null;

  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const targetFull = norm(animeTitle);
  const targetFullRelax = relaxRomanization(targetFull);
  const targetBaseRaw = animeTitle
    .replace(
      /\s*[:\-–]?\s*(?:(?:The\s+)?Final\s+Season(?:\s*(?:Part|Cour)\s*(?:\d+|II|III|IV))?|Season\s+\d+|\d+(?:st|nd|rd|th)\s+Season|(?:Part|Cour)\s+\d+|\d+(?:st|nd|rd|th)\s+(?:Part|Cour))\s*$/i,
      ''
    )
    .replace(/\(\d{4}\)/g, '')
    .replace(/\s+(II|III|IV|V)$/, '')
    .trim();
  const targetBase = norm(targetBaseRaw);
  const targetBaseRelax = relaxRomanization(targetBase);

  const validCandidates = candidates.filter((c) => Boolean(getEffectiveMalId(c, aniToMalMap)));
  const pool = validCandidates.length > 0 ? validCandidates : candidates;

  const ranked = pool.map((m) => {
    const enRaw = m.title.english || '';
    const roRaw = m.title.romaji || '';
    const allLabels = [enRaw, roRaw, ...(m.synonyms ?? [])].filter(Boolean);
    const normLabels = allLabels.map(norm);
    const relaxLabels = normLabels.map(relaxRomanization);

    let titleScore = 0;

    if (
      normLabels.some((l) => l === targetFull) ||
      relaxLabels.some((l) => l === targetFullRelax)
    ) {
      titleScore = 180;
    } else if (
      normLabels.some((l) => l === targetBase) ||
      relaxLabels.some((l) => l === targetBaseRelax)
    ) {
      titleScore = 135;
    } else {
      let bestSim = 0;
      for (let idx = 0; idx < normLabels.length; idx++) {
        const lbl = normLabels[idx];
        const rLbl = relaxLabels[idx];
        const sim = Math.max(
          diceSimilarity(lbl, targetFull),
          diceSimilarity(lbl, targetBase),
          diceSimilarity(rLbl, targetFullRelax),
          diceSimilarity(rLbl, targetBaseRelax)
        );
        if (sim > bestSim) bestSim = sim;
      }
      if (bestSim >= 0.65) {
        titleScore = Math.round(bestSim * 145);
      } else if (
        normLabels.some(
          (l, idx) =>
            (targetBase.length >= 4 &&
              (l.includes(targetBase) ||
                targetBase.includes(l) ||
                relaxLabels[idx].includes(targetBaseRelax) ||
                targetBaseRelax.includes(relaxLabels[idx]))) ||
            (targetFull.length >= 4 &&
              (l.includes(targetFull) ||
                targetFull.includes(l) ||
                relaxLabels[idx].includes(targetFullRelax) ||
                targetFullRelax.includes(relaxLabels[idx])))
        )
      ) {
        titleScore = 75;
      } else {
        // Word-overlap check for multi-language/donghua titles with shared anchors
        const targetWords = animeTitle
          .toLowerCase()
          .split(/[^a-z0-9]+/)
          .filter((w) => w.length >= 4);
        const labelWords = new Set(
          allLabels
            .join(' ')
            .toLowerCase()
            .split(/[^a-z0-9]+/)
            .filter((w) => w.length >= 4)
        );
        const overlapCount = targetWords.filter((w) => labelWords.has(w)).length;
        if (overlapCount >= 2) {
          titleScore = 55 + overlapCount * 10;
        } else if (overlapCount === 1 && targetWords.length <= 2) {
          titleScore = 40;
        }
      }
    }

    let score = titleScore;
    const fullText = allLabels.join(' ');

    if (seasonNumber && seasonNumber > 1) {
      const romanMap: Record<number, string> = { 2: 'II', 3: 'III', 4: 'IV', 5: 'V' };
      const roman = romanMap[seasonNumber] ?? '';
      const seasonRegex = new RegExp(
        `\\b(season\\s*${seasonNumber}|${seasonNumber}(?:nd|rd|th)\\s+season|第${seasonNumber}期${roman ? `|${roman}` : ''})\\b`,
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

    if (m.status === 'RELEASING') score += 28;
    else if (m.seasonYear && m.seasonYear >= 2025) score += 12;

    score += Math.min(18, Math.log10((m.popularity ?? 0) + 1) * 2.5);
    return { m, score, titleScore };
  });

  ranked.sort((a, b) => b.score - a.score);
  const top = ranked[0];
  if (!top || top.titleScore < 35) return null;

  let chosen: ReleaseMetaNode | ReleaseMetaRelationNode = top.m;

  // If release explicitly indicates Season 2+ or Part 2+, follow SEQUEL relation when Season 1 matched
  if ((seasonNumber && seasonNumber > 1) || (partNumber && partNumber > 1)) {
    const chosenText = [
      chosen.title.english || '',
      chosen.title.romaji || '',
      ...('synonyms' in chosen && Array.isArray(chosen.synonyms) ? chosen.synonyms : []),
    ].join(' ');
    const targetRegex =
      seasonNumber && seasonNumber > 1
        ? new RegExp(`\\b(season\\s*${seasonNumber}|${seasonNumber}(?:nd|rd|th)\\s+season)\\b`, 'i')
        : new RegExp(`\\b((?:part|cour)\\s*${partNumber}|${partNumber}(?:nd|rd|th)\\s+(?:part|cour))\\b`, 'i');

    if (!targetRegex.test(chosenText)) {
      const sequelNodes = (top.m.relations?.edges ?? [])
        .filter(
          (e) =>
            e.relationType === 'SEQUEL' &&
            e.node &&
            (e.node.format === 'TV' || e.node.format === 'ONA' || e.node.format === 'TV_SHORT') &&
            Boolean(getEffectiveMalId(e.node, aniToMalMap))
        )
        .map((e) => e.node!);

      const matchingSequel =
        sequelNodes.find((n) =>
          targetRegex.test(
            `${n.title.english ?? ''} ${n.title.romaji} ${(n.synonyms ?? []).join(' ')}`
          )
        ) ??
        sequelNodes.find((n) => n.status === 'RELEASING') ??
        (seasonNumber === 2 ? sequelNodes[0] : undefined);

      if (matchingSequel) {
        chosen = matchingSequel;
      }
    }
  }

  const effectiveMalId = getEffectiveMalId(chosen, aniToMalMap);
  if (!effectiveMalId || effectiveMalId <= 0) return null;

  const prequelEdge = top.m.relations?.edges?.find(
    (e) =>
      e.relationType === 'PREQUEL' &&
      e.node &&
      (e.node.format === 'TV' || e.node.format === 'ONA' || e.node.format === 'TV_SHORT')
  );
  const prequelTitle = prequelEdge?.node
    ? prequelEdge.node.title.english || prequelEdge.node.title.romaji
    : null;

  const structure = extractSeriesStructure(
    chosen.title.english,
    chosen.title.romaji,
    seasonNumber,
    partNumber,
    prequelTitle
  );

  return {
    anime: {
      id: effectiveMalId,
      anilistId: chosen.id,
      title: chosen.title.english || chosen.title.romaji,
      romajiTitle: chosen.title.romaji,
      coverImage: chosen.coverImage?.extraLarge || chosen.coverImage?.large || null,
      bannerImage: chosen.bannerImage ?? null,
      coverColor: chosen.coverImage?.color ?? null,
      format: chosen.format ?? 'TV',
      averageScore: chosen.averageScore ?? null,
      seasonYear: chosen.seasonYear ?? null,
      studios: (chosen.studios?.nodes ?? []).map((s) => s.name),
      nextAiringEpisode: chosen.nextAiringEpisode ?? null,
    },
    mainSeriesTitle: structure.mainSeriesTitle,
    seasonLabel: structure.seasonLabel,
    partLabel: structure.partLabel,
    resolvedSeasonNum: structure.resolvedSeasonNum,
    streamingEpisodes: chosen.streamingEpisodes ?? [],
  };
}

export const OFFICIAL_RELEASES_QUERY = `
  query OfficialEpisodeReleases($pastStart: Int, $now: Int, $futureEnd: Int, $perPage: Int, $page: Int!, $before: Int!, $past: Boolean!, $future: Boolean!) {
    aired: Page(page: $page, perPage: $perPage) @include(if: $past) {
      pageInfo { hasNextPage }
      airingSchedules(airingAt_greater: $pastStart, airingAt_lesser: $before, sort: TIME_DESC) {
        id
        airingAt
        episode
        media {
          id
          idMal
          isAdult
          format
          status
          episodes
          duration
          season
          seasonYear
          averageScore
          title {
            english
            romaji
            native
          }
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
          streamingEpisodes {
            title
            thumbnail
            url
            site
          }
          externalLinks {
            site
            type
          }
          nextAiringEpisode {
            airingAt
            episode
            timeUntilAiring
          }
          relations {
            edges {
              relationType
              node {
                id
                idMal
                format
                title {
                  english
                  romaji
                }
              }
            }
          }
        }
      }
    }
    upcoming: Page(page: $page, perPage: $perPage) @include(if: $future) {
      pageInfo { hasNextPage }
      airingSchedules(airingAt_greater: $now, airingAt_lesser: $futureEnd, sort: TIME) {
        id
        airingAt
        episode
        media {
          id
          idMal
          isAdult
          format
          status
          episodes
          duration
          season
          seasonYear
          averageScore
          title {
            english
            romaji
            native
          }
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
          streamingEpisodes {
            title
            thumbnail
            url
            site
          }
          externalLinks {
            site
            type
          }
          nextAiringEpisode {
            airingAt
            episode
            timeUntilAiring
          }
          relations {
            edges {
              relationType
              node {
                id
                idMal
                format
                title {
                  english
                  romaji
                }
              }
            }
          }
        }
      }
    }
  }
`;

export interface RawOfficialAiringScheduleNode {
  id: number;
  airingAt: number;
  episode: number;
  media: {
    id: number;
    idMal?: number | null;
    isAdult?: boolean | null;
    format?: string | null;
    status?: string | null;
    episodes?: number | null;
    duration?: number | null;
    season?: string | null;
    seasonYear?: number | null;
    averageScore?: number | null;
    title: {
      english?: string | null;
      romaji: string;
      native?: string | null;
    };
    coverImage?: {
      extraLarge?: string | null;
      large?: string | null;
      color?: string | null;
    } | null;
    bannerImage?: string | null;
    studios?: {
      nodes?: Array<{ name: string }>;
    } | null;
    streamingEpisodes?: Array<{
      title: string;
      thumbnail: string | null;
      url?: string;
      site?: string;
    }> | null;
    externalLinks?: Array<{
      site?: string | null;
      type?: string | null;
    }> | null;
    nextAiringEpisode?: {
      airingAt: number;
      episode: number;
      timeUntilAiring: number;
    } | null;
    relations?: {
      edges?: Array<{
        relationType?: string | null;
        node?: {
          id: number;
          idMal?: number | null;
          format?: string | null;
          title?: {
            english?: string | null;
            romaji?: string | null;
          } | null;
        } | null;
      }>;
    } | null;
  } | null;
}

export function normalizeOfficialStreamName(raw?: string | null): string | null {
  const clean = (raw ?? '').trim();
  if (!clean) return null;
  const low = clean.toLowerCase();
  if (low === 'apple' || low === 'apple tv' || low === 'apple tv+') return null;
  if (low.includes('crunchyroll')) return 'Crunchyroll';
  if (low.includes('netflix')) return 'Netflix';
  if (low.includes('hidive')) return 'HIDIVE';
  if (low.includes('amazon') || low.includes('prime video')) return 'Prime Video';
  if (low.includes('disney')) return 'Disney+';
  if (low.includes('hulu')) return 'Hulu';
  if (low.includes('youtube') || low.includes('muse') || low.includes('ani-one')) return 'YouTube';
  if (low.includes('bilibili')) return 'Bilibili';
  if (low === 'iq' || low.includes('iqiyi')) return 'iQIYI';
  if (low.includes('tubi')) return 'Tubi TV';
  if (low.includes('retrocrush')) return 'RetroCrush';
  return clean;
}

export function mapOfficialAiringScheduleNodes(
  rows: RawOfficialAiringScheduleNode[],
  options: {
    isUpcoming: boolean;
    aniToMalMap?: Record<string, number>;
  }
): NewReleaseItem[] {
  const deduped = new Map<string, NewReleaseItem>();

  for (const row of rows) {
    const m = row?.media;
    if (!m || m.isAdult) continue;
    const malId = getEffectiveMalId(m, options.aniToMalMap);
    const seriesId = malId ?? 'al-' + m.id;
    const epNum = Math.max(1, Number(row.episode) || 1);
    const dedupKey = `${seriesId}:${epNum}`;
    if (deduped.has(dedupKey)) continue;

    const prequelEdge = m.relations?.edges?.find(
      (e) =>
        e.relationType === 'PREQUEL' &&
        e.node &&
        (e.node.format === 'TV' || e.node.format === 'ONA' || e.node.format === 'TV_SHORT')
    );
    const prequelTitle = prequelEdge?.node
      ? prequelEdge.node.title?.english || prequelEdge.node.title?.romaji || null
      : null;

    const structure = extractSeriesStructure(
      m.title.english ?? null,
      m.title.romaji,
      null,
      null,
      prequelTitle
    );

    const epPadded = String(epNum).padStart(2, '0');
    const epLabel = `EP ${epPadded}`;
    const streamingEpisodes = (m.streamingEpisodes ?? []).map((se) => ({
      title: se.title,
      thumbnail: se.thumbnail ?? null,
      url: se.url,
      site: se.site,
    }));

    const matchedStreamEp = streamingEpisodes.find(
      (se) => parseEpisodeNumberFromTitle(se.title) === epNum
    );
    let episodeTitle: string | null = null;
    if (matchedStreamEp?.title) {
      const stripped = matchedStreamEp.title
        .replace(/^Episode\s+\d+(?:\.\d+)?\s*[-–:]\s*/i, '')
        .trim();
      if (stripped && !/^Episode\s+\d+$/i.test(stripped)) {
        episodeTitle = stripped;
      }
    } else if (options.isUpcoming) {
      episodeTitle = 'Scheduled Broadcast';
    }

    const coverImage = m.coverImage?.extraLarge || m.coverImage?.large || null;
    const bannerImage = m.bannerImage ?? null;
    const matchedThumb = matchedStreamEp?.thumbnail || null;
    const fallbackArt = bannerImage || coverImage || null;

    const streamSet = new Set<string>();
    for (const link of m.externalLinks ?? []) {
      if (link.type && link.type !== 'STREAMING') continue;
      const norm = normalizeOfficialStreamName(link.site);
      if (norm) streamSet.add(norm);
    }
    for (const se of streamingEpisodes) {
      const norm = normalizeOfficialStreamName(se.site);
      if (norm) streamSet.add(norm);
    }

    const totalEpisodes = m.episodes && m.episodes > 0 ? m.episodes : null;
    const publishedAtMs = Math.max(0, Number(row.airingAt) || 0) * 1000;
    const animeTitle = (m.title.english || m.title.romaji || 'Untitled').trim();

    deduped.set(dedupKey, {
      id: `${options.isUpcoming ? 'upcoming' : 'aired'}:${seriesId}:${epNum}`,
      animeTitle,
      mainSeriesTitle: structure.mainSeriesTitle,
      seasonNumber: structure.resolvedSeasonNum,
      partNumber: null,
      seasonLabel: structure.seasonLabel,
      partLabel: structure.partLabel,
      episodeNumber: epNum,
      totalEpisodes,
      episodeLabel: epLabel,
      episodeTitle,
      episodeThumbnail: matchedThumb ?? fallbackArt,
      isEpisodeStill: Boolean(matchedThumb),
      thumbnailSource: matchedThumb ? 'anilist' : fallbackArt ? 'series-art' : null,
      isUpcoming: options.isUpcoming,
      isPremiere: epNum === 1,
      isFinale: Boolean(totalEpisodes && epNum === totalEpisodes),
      airingAt: row.airingAt,
      format: m.format ?? 'TV',
      duration: m.duration ?? null,
      streams: [...streamSet].slice(0, 5),
      broadcastSource: 'anilist-airing',
      pubDate: new Date(publishedAtMs).toUTCString(),
      publishedAt: publishedAtMs,
      category: m.format ?? 'TV',
      anime: malId
        ? {
            id: malId,
            anilistId: m.id,
            title: animeTitle,
            romajiTitle: m.title.romaji,
            coverImage,
            bannerImage,
            coverColor: m.coverImage?.color ?? null,
            format: m.format ?? 'TV',
            averageScore: m.averageScore ?? null,
            seasonYear: m.seasonYear ?? null,
            studios: (m.studios?.nodes ?? []).map((s) => s.name),
            nextAiringEpisode: m.nextAiringEpisode ?? null,
          }
        : null,
      streamingEpisodesSeed: streamingEpisodes,
    });
  }

  const list = [...deduped.values()];
  list.sort((a, b) =>
    options.isUpcoming ? a.publishedAt - b.publishedAt : b.publishedAt - a.publishedAt
  );
  return list;
}


interface SchedulePage {
  airingSchedules: RawOfficialAiringScheduleNode[];
  pageInfo?: { hasNextPage: boolean };
}
export interface ReleasePages { aired?: SchedulePage; upcoming?: SchedulePage }

export async function collectReleasePages(
  now: number, limit: number,
  request: (variables: Record<string, number | boolean>) => Promise<ReleasePages>
) {
  const airedRows: RawOfficialAiringScheduleNode[] = [];
  const upcomingRows: RawOfficialAiringScheduleNode[] = [];
  const perPage = Math.min(50, Math.max(24, limit));
  let past = true;
  let future = true;
  let partial = false;
  for (let page = 1; page <= Math.min(10, Math.ceil(limit / perPage)) && (past || future); page++) {
    try {
      const data = await request({
        now, before: now + 1, pastStart: now - 7 * 86400 - 1, futureEnd: now + 7 * 86400 + 1,
        page, perPage, past, future
      });
      if (past) {
        if (!Array.isArray(data.aired?.airingSchedules)) partial = true;
        else airedRows.push(...data.aired.airingSchedules);
        past = !!data.aired?.pageInfo?.hasNextPage;
      }
      if (future) {
        if (!Array.isArray(data.upcoming?.airingSchedules)) partial = true;
        else upcomingRows.push(...data.upcoming.airingSchedules);
        future = !!data.upcoming?.pageInfo?.hasNextPage;
      }
    } catch (error) {
      if (!airedRows.length && !upcomingRows.length) throw error;
      partial = true;
      break;
    }
  }
  return {airedRows, upcomingRows, partial: partial || past || future};
}
