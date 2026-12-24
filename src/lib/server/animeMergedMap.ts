export const ANIME_MERGED_JSON_URL =
  'https://raw.githubusercontent.com/enterxera/Resource-ExE-03/main/data/anime_merged.json';

const MERGED_CACHE_TTL_MS = 12 * 60 * 60 * 1000;
const MERGED_RETRY_COOLDOWN_MS = 15 * 60 * 1000;
const COMPACT_CACHE_FILENAME = 'anime-merged-tmdb-v2.json';

export interface MergedAnimeTmdbMapping {
  malId: number | null;
  anilistId: number | null;
  tmdbTvId: number | null;
  tmdbMovieId: number | null;
  tmdbSeason: number | null;
  tvdbId: number | null;
  tvdbSeason: number | null;
  imdbId: string | null;
  format: string | null;
}

export interface ResolvedMergedTmdbTarget {
  tmdbId: number;
  mediaType: 'tv' | 'movie';
  tmdbSeason: number | null;
}

type CompactMappingRow = [
  number | null, // malId
  number | null, // anilistId
  number | null, // tmdbTvId
  number | null, // tmdbMovieId
  number | null, // tmdbSeason
  number | null, // tvdbId
  number | null, // tvdbSeason
  string | null, // imdbId
  string | null, // format
];

interface CompactDiskCache {
  version: number;
  fetchedAt: number;
  sourceUrl: string;
  rows: CompactMappingRow[];
}

type Audit={missingMal:number;missingAniList:number;missingTMDB:number;duplicates:number;examples:number[]};
interface MergedIndexState {
  audit: Audit;
  byMalId: Map<number, MergedAnimeTmdbMapping>;
  byAnilistId: Map<number, MergedAnimeTmdbMapping>;
  fetchedAt: number;
  expiresAt: number;
  totalEntries: number;
  tmdbMappedEntries: number;
  fromCache: 'network' | 'disk' | 'stale-fallback';
}

interface RawMergedAnimeRecord {
  mal_id?: unknown;
  anilist_id?: unknown;
  format?: unknown;
  themoviedb_id?: unknown;
  tmdb_season?: unknown;
  tvdb_id?: unknown;
  tvdb_season?: unknown;
  imdb_id?: unknown;
}

let memoryIndex: MergedIndexState | null = null;
let inflightLoad: Promise<MergedIndexState | null> | null = null;
let lastDiskChecked = false;

function isNodeRuntime(): boolean {
  const proc = (globalThis as { process?: { versions?: { node?: string } } }).process;
  return Boolean(proc?.versions?.node);
}

async function getNodeFsAndPath() {
  const fsMod = await import('node:fs/promises');
  const pathMod = await import('node:path');
  return { fs: fsMod, path: pathMod };
}

function toPositiveInt(val: unknown): number | null {
  if (typeof val === 'number') {
    return Number.isInteger(val) && val > 0 ? val : null;
  }
  if (typeof val === 'string' && /^\d+$/.test(val.trim())) {
    const n = Number(val.trim());
    return Number.isInteger(n) && n > 0 ? n : null;
  }
  return null;
}

function toNonNegativeInt(val: unknown): number | null {
  if (typeof val === 'number') {
    return Number.isInteger(val) && val >= 0 ? val : null;
  }
  if (typeof val === 'string' && /^\d+$/.test(val.trim())) {
    const n = Number(val.trim());
    return Number.isInteger(n) && n >= 0 ? n : null;
  }
  return null;
}

function parseImdbId(val: unknown): string | null {
  if (typeof val === 'string') {
    const clean = val.trim();
    return /^tt\d+$/i.test(clean) ? clean : null;
  }
  if (Array.isArray(val)) {
    for (const item of val) {
      if (typeof item === 'string') {
        const clean = item.trim();
        if (/^tt\d+$/i.test(clean)) return clean;
      }
    }
  }
  return null;
}

function parseTheMovieDbField(
  raw: unknown,
  formatHint: string | null
): { tmdbTvId: number | null; tmdbMovieId: number | null } {
  if (raw === null || raw === undefined) {
    return { tmdbTvId: null, tmdbMovieId: null };
  }
  if (typeof raw === 'number' || typeof raw === 'string') {
    const id = toPositiveInt(raw);
    if (!id) return { tmdbTvId: null, tmdbMovieId: null };
    return formatHint === 'movie'
      ? { tmdbTvId: null, tmdbMovieId: id }
      : { tmdbTvId: id, tmdbMovieId: null };
  }
  if (typeof raw === 'object') {
    const obj = raw as { tv?: unknown; movie?: unknown };
    const tmdbTvId = toPositiveInt(obj.tv);
    let tmdbMovieId = toPositiveInt(obj.movie);
    if (!tmdbMovieId && Array.isArray(obj.movie)) {
      for (const candidate of obj.movie) {
        const parsed = toPositiveInt(candidate);
        if (parsed) {
          tmdbMovieId = parsed;
          break;
        }
      }
    }
    return { tmdbTvId, tmdbMovieId };
  }
  return { tmdbTvId: null, tmdbMovieId: null };
}

function buildIndexFromRows(
  rows: CompactMappingRow[],
  fetchedAt: number,
  expiresAt: number,
  fromCache: MergedIndexState['fromCache']
): MergedIndexState {
  const byMalId = new Map<number, MergedAnimeTmdbMapping>();
  const byAnilistId = new Map<number, MergedAnimeTmdbMapping>();
  let tmdbMappedEntries = 0;

  const audit:Audit={missingMal:0,missingAniList:0,missingTMDB:0,duplicates:0,examples:[]};
  for (const row of rows) {
    const entry: MergedAnimeTmdbMapping = {
      malId: row[0],
      anilistId: row[1],
      tmdbTvId: row[2],
      tmdbMovieId: row[3],
      tmdbSeason: row[4],
      tvdbId: row[5],
      tvdbSeason: row[6],
      imdbId: row[7],
      format: row[8],
    };
    if(!entry.malId)audit.missingMal++;
    if(!entry.anilistId)audit.missingAniList++;
    if(!entry.tmdbTvId && !entry.tmdbMovieId){
      audit.missingTMDB++;
      if(entry.malId && audit.examples.length<20)audit.examples.push(entry.malId);
    }
    if((entry.malId && byMalId.has(entry.malId))||(entry.anilistId && byAnilistId.has(entry.anilistId)))audit.duplicates++;
    if (entry.tmdbTvId || entry.tmdbMovieId) {
      tmdbMappedEntries++;
    }
    if (entry.malId && !byMalId.has(entry.malId)) {
      byMalId.set(entry.malId, entry);
    }
    if (entry.anilistId && !byAnilistId.has(entry.anilistId)) {
      byAnilistId.set(entry.anilistId, entry);
    }
  }

  return {
    byMalId,
    byAnilistId,
    fetchedAt,
    expiresAt,
    audit,
    totalEntries: rows.length,
    tmdbMappedEntries,
    fromCache,
  };
}

async function readDiskCache(): Promise<CompactDiskCache | null> {
  if (!isNodeRuntime()) return null;
  try {
    const { fs, path } = await getNodeFsAndPath();
    const filePath = path.resolve(process.cwd(), '.data', COMPACT_CACHE_FILENAME);
    const raw = await fs.readFile(filePath, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<CompactDiskCache>;
    if (
      parsed.version !== 1 ||
      typeof parsed.fetchedAt !== 'number' ||
      !Array.isArray(parsed.rows)
    ) {
      return null;
    }
    return {
      version: 1,
      fetchedAt: parsed.fetchedAt,
      sourceUrl: typeof parsed.sourceUrl === 'string' ? parsed.sourceUrl : ANIME_MERGED_JSON_URL,
      rows: parsed.rows as CompactMappingRow[],
    };
  } catch {
    return null;
  }
}

async function writeDiskCache(payload: CompactDiskCache): Promise<void> {
  if (!isNodeRuntime()) return;
  try {
    const { fs, path } = await getNodeFsAndPath();
    const dir = path.resolve(process.cwd(), '.data');
    await fs.mkdir(dir, { recursive: true });
    const filePath = path.join(dir, COMPACT_CACHE_FILENAME);
    const tmpPath = path.join(dir, `${COMPACT_CACHE_FILENAME}.${Date.now()}.tmp`);
    await fs.writeFile(tmpPath, JSON.stringify(payload), 'utf-8');
    await fs.rename(tmpPath, filePath);
  } catch {
    // Non-fatal cache write failure
  }
}

async function fetchAndParseMergedJson(): Promise<CompactMappingRow[]> {
  const res = await fetch(ANIME_MERGED_JSON_URL, {
    headers: {
      Accept: 'application/json',
      'User-Agent': 'EnterXEraAnime/1.0 (+https://enterxera.xyz)',
    },
    signal: AbortSignal.timeout(25000),
  });

  if (!res.ok) {
    throw new Error(`Failed to fetch anime_merged.json (HTTP ${res.status})`);
  }

  const rawList = (await res.json()) as unknown;
  if (!Array.isArray(rawList)) {
    throw new Error('Invalid anime_merged.json payload: expected array');
  }

  const rows: CompactMappingRow[] = [];
  for (const item of rawList as RawMergedAnimeRecord[]) {
    if (!item || typeof item !== 'object') continue;
    const malId = toPositiveInt(item.mal_id);
    const anilistId = toPositiveInt(item.anilist_id);
    if (!malId && !anilistId) continue;

    const format =
      typeof item.format === 'string' && item.format.trim()
        ? item.format.trim().toLowerCase()
        : null;
    const { tmdbTvId, tmdbMovieId } = parseTheMovieDbField(item.themoviedb_id, format);
    const tmdbSeason = toNonNegativeInt(item.tmdb_season);
    const tvdbId = toPositiveInt(item.tvdb_id);
    const tvdbSeason = toNonNegativeInt(item.tvdb_season);
    const imdbId = parseImdbId(item.imdb_id);

    if (!tmdbTvId && !tmdbMovieId && tmdbSeason === null && !tvdbId && !imdbId) {
      continue;
    }

    rows.push([
      malId,
      anilistId,
      tmdbTvId,
      tmdbMovieId,
      tmdbSeason,
      tvdbId,
      tvdbSeason,
      imdbId,
      format,
    ]);
  }

  return rows;
}

async function ensureMergedIndex(): Promise<MergedIndexState | null> {
  const now = Date.now();
  if (memoryIndex && now < memoryIndex.expiresAt) {
    return memoryIndex;
  }

  if (inflightLoad) {
    return inflightLoad;
  }

  inflightLoad = (async () => {
    let staleDisk: CompactDiskCache | null = null;

    if (!lastDiskChecked || !memoryIndex) {
      lastDiskChecked = true;
      const disk = await readDiskCache();
      if (disk) {
        const ageMs = Date.now() - disk.fetchedAt;
        if (ageMs >= 0 && ageMs < MERGED_CACHE_TTL_MS && disk.rows.length > 0) {
          memoryIndex = buildIndexFromRows(
            disk.rows,
            disk.fetchedAt,
            disk.fetchedAt + MERGED_CACHE_TTL_MS,
            'disk'
          );
          return memoryIndex;
        }
        staleDisk = disk;
      }
    }

    try {
      const rows = await fetchAndParseMergedJson();
      const fetchedAt = Date.now();
      memoryIndex = buildIndexFromRows(
        rows,
        fetchedAt,
        fetchedAt + MERGED_CACHE_TTL_MS,
        'network'
      );
      await writeDiskCache({
        version: 1,
        fetchedAt,
        sourceUrl: ANIME_MERGED_JSON_URL,
        rows,
      });
      return memoryIndex;
    } catch {
      if (memoryIndex) {
        memoryIndex.expiresAt = Date.now() + MERGED_RETRY_COOLDOWN_MS;
        memoryIndex.fromCache = 'stale-fallback';
        return memoryIndex;
      }
      if (staleDisk && staleDisk.rows.length > 0) {
        memoryIndex = buildIndexFromRows(
          staleDisk.rows,
          staleDisk.fetchedAt,
          Date.now() + MERGED_RETRY_COOLDOWN_MS,
          'stale-fallback'
        );
        return memoryIndex;
      }
      return null;
    } finally {
      inflightLoad = null;
    }
  })();

  return inflightLoad;
}

export async function lookupMergedTmdbMapping(
  malId?: number | null,
  anilistId?: number | null
): Promise<MergedAnimeTmdbMapping | null> {
  const cleanMal = typeof malId === 'number' && Number.isInteger(malId) && malId > 0 ? malId : null;
  const cleanAl =
    typeof anilistId === 'number' && Number.isInteger(anilistId) && anilistId > 0
      ? anilistId
      : null;
  if (!cleanMal && !cleanAl) return null;

  const index = await ensureMergedIndex();
  if (!index) return null;

  const mal = cleanMal ? index.byMalId.get(cleanMal) : undefined;
  const al = cleanAl ? index.byAnilistId.get(cleanAl) : undefined;
  if (mal?.tmdbTvId || mal?.tmdbMovieId) return mal;
  if (al && (!cleanMal || !al.malId || al.malId === cleanMal)) return al;
  return mal ?? null;
}

export function resolveMergedTmdbTarget(
  mapping: MergedAnimeTmdbMapping | null | undefined,
  formatHint = 'TV'
): ResolvedMergedTmdbTarget | null {
  if (!mapping) return null;
  const fmt = (formatHint || mapping.format || 'TV').toUpperCase();

  if (fmt === 'MOVIE') {
    if (mapping.tmdbMovieId) {
      return {
        tmdbId: mapping.tmdbMovieId,
        mediaType: 'movie',
        tmdbSeason: null,
      };
    }
    if (mapping.tmdbTvId) {
      return {
        tmdbId: mapping.tmdbTvId,
        mediaType: 'tv',
        tmdbSeason: mapping.tmdbSeason,
      };
    }
    return null;
  }

  if (mapping.tmdbTvId) {
    return {
      tmdbId: mapping.tmdbTvId,
      mediaType: 'tv',
      tmdbSeason: mapping.tmdbSeason,
    };
  }

  if (mapping.tmdbMovieId) {
    return {
      tmdbId: mapping.tmdbMovieId,
      mediaType: 'movie',
      tmdbSeason: null,
    };
  }

  return null;
}

export async function catalogAudit(){
  const index=await ensureMergedIndex();
  if(!index)return null;
  return {...index.audit,total:index.totalEntries,updated:new Date(index.fetchedAt).toISOString(),source:index.fromCache};
}

export function getAnimeMergedMapStats() {
  if (!memoryIndex) {
    return {
      loaded: false,
      sourceUrl: ANIME_MERGED_JSON_URL,
      totalEntries: 0,
      tmdbMappedEntries: 0,
      fromCache: null,
      fetchedAt: null,
    };
  }
  return {
    loaded: true,
    sourceUrl: ANIME_MERGED_JSON_URL,
    totalEntries: memoryIndex.totalEntries,
    tmdbMappedEntries: memoryIndex.tmdbMappedEntries,
    fromCache: memoryIndex.fromCache,
    fetchedAt: new Date(memoryIndex.fetchedAt).toISOString(),
  };
}
