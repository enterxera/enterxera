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

export interface ResolvedReleaseSeries {
  anime: NonNullable<NewReleaseItem['anime']>;
  mainSeriesTitle: string;
  seasonLabel: string | null;
  partLabel: string | null;
  resolvedSeasonNum: number;
  streamingEpisodes: Array<{ title: string; thumbnail: string | null }>;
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

export function normalizeSummary(m: RawMediaNode): AnimeSummary {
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

export function normalizeStudioNode(st: RawStudioNode): AniListStudioItem {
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
    .replace(/\s+(II|III|IV|V)$/, '')
    .replace(/\s*[-–]\s*$/, '')
    .trim();
}

export function buildFallbackSearchString(rawTitle: string): string | null {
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

export function pickBestReleaseCandidate(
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
