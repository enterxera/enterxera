import type { WatchOrderCompanionItem, WatchOrderResponse } from '../types/anilist';

type CompactNodeTuple = [
  anilistId: number,
  titleEnglish: string,
  titleRomaji: string,
  format: string,
  status: string,
  episodes: number,
  duration: number,
  year: number,
  score: number,
  coverPath: string,
];

interface CompactRelEntry {
  f?: number[];
  p?: number[];
  m?: number[];
  o?: number[];
  n?: number[];
  s?: number[];
  r?: Array<[number, string]>;
}

interface ClixIndexPayload {
  v: number;
  generatedAt: string;
  a: Record<string, number>;
  n: Record<string, CompactNodeTuple>;
  g: Record<string, CompactRelEntry>;
}

const MAL_COVER_PREFIX = 'https://cdn.myanimelist.net/images/anime/';

let cachedIndex: ClixIndexPayload | null = null;
let inflightIndexLoad: Promise<ClixIndexPayload | null> | null = null;

export async function loadClixIndex(): Promise<ClixIndexPayload | null> {
  if (cachedIndex) return cachedIndex;
  if (typeof window === 'undefined') return null;
  if (inflightIndexLoad) return inflightIndexLoad;

  inflightIndexLoad = fetch('/data/clix-index.json', {
    signal: AbortSignal.timeout(12000),
  })
    .then(async (res) => {
      if (!res.ok) return null;
      const json = (await res.json()) as ClixIndexPayload;
      if (json && json.n && json.g && json.a) {
        cachedIndex = json;
        return json;
      }
      return null;
    })
    .catch(() => null)
    .finally(() => {
      inflightIndexLoad = null;
    });

  return inflightIndexLoad;
}

export async function getClixAniToMalMap(): Promise<Record<string, number>> {
  const index = await loadClixIndex();
  return index?.a ?? {};
}

function expandCover(raw: string): string | null {
  if (!raw) return null;
  if (raw.startsWith('http://') || raw.startsWith('https://')) return raw;
  return `${MAL_COVER_PREFIX}${raw}`;
}

function resolveRelationLabel(
  relCodes: Set<string>,
  format: string
): WatchOrderCompanionItem['relationType'] {
  if (relCodes.has('sm')) return 'SUMMARY';
  if (relCodes.has('av') || relCodes.has('as')) return 'ALTERNATIVE';
  if (relCodes.has('ss')) return 'SIDE STORY';
  if (relCodes.has('so')) return 'SPIN OFF';
  if (relCodes.has('ps') || relCodes.has('fs')) return 'PARENT';
  if (format === 'MOVIE') return 'MOVIE';
  if (format === 'OVA') return 'OVA';
  if (format === 'ONA') return 'ONA';
  if (format === 'TV_SPECIAL') return 'TV SPECIAL';
  if (format === 'SPECIAL') return 'SPECIAL';
  return 'OTHER';
}

function sortByYearAndId(a: WatchOrderCompanionItem, b: WatchOrderCompanionItem): number {
  const ya = a.seasonYear ?? 9999;
  const yb = b.seasonYear ?? 9999;
  if (ya !== yb) return ya - yb;
  return Math.abs(a.id) - Math.abs(b.id);
}

function mergeItemLists(
  primary: WatchOrderCompanionItem[],
  secondary: WatchOrderCompanionItem[]
): WatchOrderCompanionItem[] {
  const byKey = new Map<string, WatchOrderCompanionItem>();

  const keyFor = (item: WatchOrderCompanionItem): string => {
    if (item.malId && item.malId > 0) return `mal:${item.malId}`;
    if (item.anilistId && item.anilistId > 0) return `ani:${item.anilistId}`;
    return `id:${item.id}`;
  };

  for (const item of [...primary, ...secondary]) {
    const k = keyFor(item);
    const existing = byKey.get(k);
    if (!existing) {
      byKey.set(k, item);
      continue;
    }
    byKey.set(k, {
      ...existing,
      anilistId: existing.anilistId ?? item.anilistId,
      malId: existing.malId ?? item.malId,
      coverImage: existing.coverImage || item.coverImage,
      episodes: existing.episodes ?? item.episodes,
      duration: existing.duration ?? item.duration,
      seasonYear: existing.seasonYear ?? item.seasonYear,
      averageScore: existing.averageScore ?? item.averageScore,
      inMainOrder: Boolean(existing.inMainOrder || item.inMainOrder),
    });
  }

  return [...byKey.values()].sort(sortByYearAndId);
}

export async function enrichWatchOrderWithClix(
  base: WatchOrderResponse
): Promise<WatchOrderResponse> {
  const index = await loadClixIndex();
  const mainMalIds = new Set(base.releaseOrder.map((s) => s.id));

  const classifyExisting = (list: WatchOrderCompanionItem[], targetFormat?: string) =>
    list.map((item) => {
      const resolvedMalId =
        item.malId && item.malId > 0
          ? item.malId
          : item.anilistId && index?.a[String(item.anilistId)]
            ? index.a[String(item.anilistId)]
            : item.id > 0
              ? item.id
              : null;
      const primaryId = resolvedMalId ?? item.id;
      return {
        ...item,
        id: primaryId,
        anilistId: item.anilistId ?? null,
        malId: resolvedMalId,
        inMainOrder: mainMalIds.has(primaryId),
        format: item.format || targetFormat || 'ANIME',
      };
    });

  const baseCompanions = classifyExisting(base.companions);
  const baseAlternatives = classifyExisting(base.alternatives);
  const baseSummaries = classifyExisting(base.summaries);

  if (!index) {
    return {
      ...base,
      movies: baseCompanions.filter((i) => i.format === 'MOVIE'),
      ovas: baseCompanions.filter((i) => i.format === 'OVA'),
      onas: baseCompanions.filter((i) => i.format === 'ONA'),
      specials: baseCompanions.filter((i) => i.format === 'SPECIAL' || i.format === 'TV_SPECIAL'),
      sideStories: baseCompanions,
      alternatives: baseAlternatives,
      summaries: baseSummaries,
      companions: baseCompanions,
    };
  }

  const anchorMalId =
    base.anchorMalId && base.anchorMalId > 0
      ? base.anchorMalId
      : base.animeId > 0 && index.n[String(base.animeId)]
        ? base.animeId
        : index.a[String(base.animeId)] ?? 0;

  // Collect MAL IDs from every main-order step & companion
  const seedMalIds = new Set<number>();
  if (anchorMalId > 0) seedMalIds.add(anchorMalId);
  for (const step of base.releaseOrder) {
    if (step.id > 0) seedMalIds.add(step.id);
  }
  for (const c of [...baseCompanions, ...baseAlternatives, ...baseSummaries]) {
    if (c.malId && c.malId > 0) seedMalIds.add(c.malId);
  }

  if (seedMalIds.size === 0) {
    return {
      ...base,
      movies: baseCompanions.filter((i) => i.format === 'MOVIE'),
      ovas: baseCompanions.filter((i) => i.format === 'OVA'),
      onas: baseCompanions.filter((i) => i.format === 'ONA'),
      specials: baseCompanions.filter((i) => i.format === 'SPECIAL' || i.format === 'TV_SPECIAL'),
      sideStories: baseCompanions,
      alternatives: baseAlternatives,
      summaries: baseSummaries,
      companions: baseCompanions,
    };
  }

  // Expand franchise spine & parent links (avoids cross-franchise character crossovers)
  const franchiseSet = new Set<number>();
  const bfsQueue = [...seedMalIds];
  while (bfsQueue.length > 0 && franchiseSet.size < 160) {
    const curr = bfsQueue.shift()!;
    if (!curr || franchiseSet.has(curr)) continue;
    franchiseSet.add(curr);
    const rel = index.g[String(curr)];
    if (!rel) continue;
    for (const id of rel.f ?? []) {
      if (!franchiseSet.has(id)) bfsQueue.push(id);
    }
    for (const id of rel.p ?? []) {
      if (!franchiseSet.has(id)) bfsQueue.push(id);
    }
    for (const [targetId, code] of rel.r ?? []) {
      if (['s', 'p', 'ps', 'fs'].includes(code) && !franchiseSet.has(targetId)) {
        bfsQueue.push(targetId);
      }
    }
  }

  // Collect all direct 1-hop related entries + precomputed categorized arrays across the whole franchise
  const collected = new Map<
    number,
    {
      relCodes: Set<string>;
      fromTitle: string;
      explicitKinds: Set<'movie' | 'ova' | 'ona' | 'special'>;
    }
  >();

  const recordRelated = (
    targetMalId: number,
    fromTitle: string,
    code?: string,
    explicitKind?: 'movie' | 'ova' | 'ona' | 'special'
  ) => {
    if (!targetMalId || targetMalId === anchorMalId) return;
    if (!index.n[String(targetMalId)]) return;
    let bucket = collected.get(targetMalId);
    if (!bucket) {
      bucket = {
        relCodes: new Set<string>(),
        fromTitle,
        explicitKinds: new Set<'movie' | 'ova' | 'ona' | 'special'>(),
      };
      collected.set(targetMalId, bucket);
    }
    if (code) bucket.relCodes.add(code);
    if (explicitKind) bucket.explicitKinds.add(explicitKind);
  };

  for (const fid of franchiseSet) {
    const tuple = index.n[String(fid)];
    const fromTitle = tuple ? tuple[1] || tuple[2] || base.franchiseTitle : base.franchiseTitle;
    if (fid !== anchorMalId) {
      recordRelated(fid, fromTitle);
    }
    const rel = index.g[String(fid)];
    if (!rel) continue;
    for (const id of rel.m ?? []) recordRelated(id, fromTitle, undefined, 'movie');
    for (const id of rel.o ?? []) recordRelated(id, fromTitle, undefined, 'ova');
    for (const id of rel.n ?? []) recordRelated(id, fromTitle, undefined, 'ona');
    for (const id of rel.s ?? []) recordRelated(id, fromTitle, undefined, 'special');
    for (const [targetId, code] of rel.r ?? []) {
      if (code === 'c' && fid !== anchorMalId) continue;
      recordRelated(targetId, fromTitle, code);
    }
  }

  const clixMovies: WatchOrderCompanionItem[] = [];
  const clixOvas: WatchOrderCompanionItem[] = [];
  const clixOnas: WatchOrderCompanionItem[] = [];
  const clixSpecials: WatchOrderCompanionItem[] = [];
  const clixSideStories: WatchOrderCompanionItem[] = [];
  const clixAlternatives: WatchOrderCompanionItem[] = [];
  const clixSummaries: WatchOrderCompanionItem[] = [];

  for (const [malId, meta] of collected.entries()) {
    const tuple = index.n[String(malId)];
    if (!tuple) continue;

    const [aniId, titleEn, titleRo, fmtRaw, status, episodes, duration, year, score, coverPath] =
      tuple;
    if (malId === base.animeId || malId === anchorMalId) continue;

    const format = fmtRaw || 'SPECIAL';
    const relationType = resolveRelationLabel(meta.relCodes, format);
    const title = titleEn || titleRo || `MAL #${malId}`;
    const item: WatchOrderCompanionItem = {
      id: malId,
      anilistId: aniId > 0 ? aniId : null,
      malId,
      title,
      romajiTitle: titleRo || title,
      format,
      status: status || 'UNKNOWN',
      episodes: episodes > 0 ? episodes : null,
      duration: duration > 0 ? duration : null,
      seasonYear: year > 0 ? year : null,
      averageScore: score > 0 ? score : null,
      coverImage: expandCover(coverPath),
      relationType,
      relatedToTitle: meta.fromTitle,
      isCurrent: false,
      inMainOrder: mainMalIds.has(malId),
    };

    const isMovie = format === 'MOVIE' || meta.explicitKinds.has('movie');
    const isOva = format === 'OVA' || meta.explicitKinds.has('ova');
    const isOna = format === 'ONA' || meta.explicitKinds.has('ona');
    const isSpecial =
      format === 'SPECIAL' || format === 'TV_SPECIAL' || meta.explicitKinds.has('special');
    const isSide =
      meta.relCodes.has('ss') ||
      meta.relCodes.has('so') ||
      meta.relCodes.has('ps') ||
      meta.relCodes.has('fs');
    const isAlt = meta.relCodes.has('av') || meta.relCodes.has('as');
    const isRecapOrExtra =
      meta.relCodes.has('sm') ||
      meta.relCodes.has('o') ||
      meta.relCodes.has('c') ||
      format === 'MUSIC' ||
      format === 'CM' ||
      format === 'PV';

    if (isMovie) clixMovies.push(item);
    if (isOva) clixOvas.push(item);
    if (isOna) clixOnas.push(item);
    if (isSpecial) clixSpecials.push(item);
    if (isSide) clixSideStories.push(item);
    if (isAlt) clixAlternatives.push(item);
    if (isRecapOrExtra) clixSummaries.push(item);
  }

  // Merge AniList-discovered companion items with 100% Clix items (preferring AniList covers when present)
  const movies = mergeItemLists(
    baseCompanions.concat(baseAlternatives, baseSummaries).filter((i) => i.format === 'MOVIE'),
    clixMovies
  );
  const ovas = mergeItemLists(
    baseCompanions.concat(baseAlternatives, baseSummaries).filter((i) => i.format === 'OVA'),
    clixOvas
  );
  const onas = mergeItemLists(
    baseCompanions.concat(baseAlternatives, baseSummaries).filter((i) => i.format === 'ONA'),
    clixOnas
  );
  const specials = mergeItemLists(
    baseCompanions
      .concat(baseAlternatives, baseSummaries)
      .filter((i) => i.format === 'SPECIAL' || i.format === 'TV_SPECIAL'),
    clixSpecials
  );
  const sideStories = mergeItemLists(baseCompanions, clixSideStories);
  const alternatives = mergeItemLists(baseAlternatives, clixAlternatives);
  const summaries = mergeItemLists(baseSummaries, clixSummaries);

  return {
    ...base,
    anchorMalId: anchorMalId > 0 ? anchorMalId : base.anchorMalId ?? null,
    movies,
    ovas,
    onas,
    specials,
    sideStories,
    alternatives,
    summaries,
    companions: sideStories,
  };
}

type Release = import('../types/anilist').NewReleaseItem;

// Calendar rows lack MAL IDs. Only accept unambiguous full titles, including season suffixes.
export function releaseMatcher(index: Pick<ClixIndexPayload, 'n'>) {
  const normalize = (title: string) => title.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  const titles = new Map<string, number>();
  for (const [key, row] of Object.entries(index.n)) {
    const id = Number(key);
    for (const title of [row[1], row[2]]) {
      if (!title) continue;
      const name = normalize(title);
      if (name) titles.set(name, (titles.get(name) ?? id) === id ? id : 0);
    }
  }
  return (item: Release): Release => {
    if (item.anime?.id || item.broadcastSource !== 'animeschedule') return item;
    const id = titles.get(normalize(item.animeTitle));
    if (!id) return item;
    const [ani, en, ro, format, , count, , year, score, cover] = index.n[id];
    if (count && item.episodeNumber && count < item.episodeNumber) return item;
    return { ...item, anime: {
      id, anilistId: ani || null, title: en || ro, romajiTitle: ro || en,
      format: format || item.format || 'TV', seasonYear: year || null,
      coverImage: expandCover(cover), bannerImage: null, coverColor: null,
      averageScore: score || null, studios: []
    }};
  };
}
