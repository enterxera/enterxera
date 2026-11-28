import type { AnimeAwardItem } from '../../types/anilist';

const WIKI_API = 'https://en.wikipedia.org/w/api.php';
const WIKI_USER_AGENT = 'EnterXEraAnime/1.0 (https://enterxera.xyz)';
const AWARDS_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const AWARDS_RETRY_COOLDOWN_MS = 15 * 60 * 1000;
const DISK_CACHE_FILENAME = 'anime-awards-index-v2.json';
const EDGE_CACHE_KEY = 'https://edge-cache.enterxera.internal/anime_awards_index_v2';

export interface IndexedAwardRecord {
  ceremony: string;
  edition: number | null;
  year: number;
  category: string;
  result: 'winner' | 'nominee';
  workTitle: string;
  baseTitle: string;
  seasonNum: number | null;
  isFinalSeason: boolean;
  normFull: string;
  normBase: string;
  normNoMovie: string;
  compactFull: string;
  compactBase: string;
  detail: string | null;
}

interface AwardsIndexCachePayload {
  version: number;
  fetchedAt: number;
  records: IndexedAwardRecord[];
}

interface AwardsIndexState {
  fetchedAt: number;
  expiresAt: number;
  records: IndexedAwardRecord[];
  byCompactKey: Map<string, IndexedAwardRecord[]>;
  fromCache: 'network' | 'disk' | 'edge' | 'stale-fallback';
}

export interface LookupAnimeAwardsInput {
  title: string;
  romajiTitle?: string | null;
  synonyms?: string[] | null;
  seasonYear?: number | null;
  format?: string | null;
  status?: string | null;
}

let memoryIndex: AwardsIndexState | null = null;
let inflightBuild: Promise<AwardsIndexState | null> | null = null;
let diskChecked = false;

function isNodeRuntime(): boolean {
  const proc = (globalThis as { process?: { versions?: { node?: string } } }).process;
  return Boolean(proc?.versions?.node);
}

function getEdgeCache(): Cache | null {
  try {
    return (globalThis as unknown as { caches?: { default?: Cache } }).caches?.default ?? null;
  } catch {
    return null;
  }
}

function toOrdinalSuffix(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  switch (n % 10) {
    case 1:
      return `${n}st`;
    case 2:
      return `${n}nd`;
    case 3:
      return `${n}rd`;
    default:
      return `${n}th`;
  }
}

function buildWikipediaTitlesList(): string[] {
  const currentYear = new Date().getUTCFullYear();
  const maxEdition = Math.max(10, Math.min(25, currentYear - 2016 + 1));
  const titles: string[] = [];
  for (let ed = 1; ed <= maxEdition; ed++) {
    titles.push(`${toOrdinalSuffix(ed)}_Crunchyroll_Anime_Awards`);
  }
  titles.push('Japan_Academy_Film_Prize_for_Animation_of_the_Year');
  return titles;
}

function stripWikiMarkup(raw: string): string {
  let s = raw;
  s = s.replace(/<ref[^>]*>[\s\S]*?<\/ref>/gi, '');
  s = s.replace(/<ref[^/]*\/>/gi, '');
  s = s.replace(/\{\{ill\|([^|}]+)(?:\|[^}]*)?\}\}/gi, '$1');
  s = s.replace(/\{\{lang\|[^|}]+\|([^}]+)\}\}/gi, '$1');
  s = s.replace(/\{\{[^}]*\}\}/g, '');
  s = s.replace(/\[\[(?:[^|\]]+\|)?([^\]]+)\]\]/g, '$1');
  s = s.replace(/'''?/g, '');
  s = s.replace(/\s*\((?:voice actor|actor|actress|singer|musician|director|band|composer)\)/gi, '');
  return s.replace(/\s+/g, ' ').trim();
}

function normalizeText(raw: string): string {
  return raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractSeasonAndFinalMarkers(raw: string): {
  seasonNum: number | null;
  isFinalSeason: boolean;
  stripped: string;
} {
  let s = raw;
  let seasonNum: number | null = null;
  const isFinalSeason = /\bfinal\s+season\b/i.test(s);

  const patterns = [
    /\(\s*(?:season|series|part|cour)\s*0*(\d{1,2})\s*\)/i,
    /\b(?:season|series)\s*0*(\d{1,2})\b/i,
    /\b0*(\d{1,2})(?:st|nd|rd|th)\s+season\b/i,
  ];
  for (const re of patterns) {
    const m = s.match(re);
    if (m) {
      const n = Number(m[1]);
      if (Number.isInteger(n) && n >= 1 && n <= 20) {
        seasonNum = n;
        break;
      }
    }
  }

  const stripped = s
    .replace(/\(\s*(?:season|series)\s*\d{1,2}\s*\)/gi, ' ')
    .replace(/\b(?:season|series)\s*\d{1,2}\b/gi, ' ')
    .replace(/\b\d{1,2}(?:st|nd|rd|th)\s+season\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return { seasonNum, isFinalSeason, stripped };
}

function stripMoviePrefix(norm: string): string {
  return norm
    .replace(/\bthe movie\b/g, ' ')
    .replace(/\bmovie\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function makeIndexedRecord(input: {
  ceremony: string;
  edition: number | null;
  year: number;
  category: string;
  result: 'winner' | 'nominee';
  workTitle: string;
  seasonHint: string | null;
  detail: string | null;
}): IndexedAwardRecord | null {
  const cleanTitle = input.workTitle
    .replace(/\[\[(?:[^|\]]+\|)?([^\]]+)\]\]/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleanTitle || cleanTitle.length < 2) return null;

  const combinedForSeason = `${cleanTitle} ${input.seasonHint ?? ''}`.trim();
  const { seasonNum, isFinalSeason, stripped } = extractSeasonAndFinalMarkers(combinedForSeason);
  const baseOnly = extractSeasonAndFinalMarkers(cleanTitle).stripped;

  const normFull = normalizeText(cleanTitle);
  const normBase = normalizeText(baseOnly || stripped || cleanTitle);
  const normNoMovie = stripMoviePrefix(normBase);
  const compactFull = normFull.replace(/\s+/g, '');
  const compactBase = normBase.replace(/\s+/g, '');

  if (!compactBase || compactBase.length < 2) return null;

  return {
    ceremony: input.ceremony,
    edition: input.edition,
    year: input.year,
    category: input.category,
    result: input.result,
    workTitle: cleanTitle,
    baseTitle: baseOnly || cleanTitle,
    seasonNum,
    isFinalSeason,
    normFull,
    normBase,
    normNoMovie,
    compactFull,
    compactBase,
    detail: input.detail,
  };
}

function parseCrunchyrollAwardLine(rawLine: string): {
  isWinner: boolean;
  workTitle: string | null;
  seasonHint: string | null;
  detail: string | null;
} {
  const trimmed = rawLine.trim();
  const isSubBullet = trimmed.startsWith('**');
  const isWinner =
    !isSubBullet && (trimmed.includes('Double dagger') || /^\*\s*'''/.test(trimmed));
  const cleanLine = trimmed.replace(/^\*+\s*/, '');

  const noRefs = cleanLine
    .replace(/<ref[^>]*>[\s\S]*?<\/ref>/gi, '')
    .replace(/<ref[^/]*\/>/gi, '')
    .replace(/\{\{ill\|([^|}]+)(?:\|[^}]*)?\}\}/gi, '$1')
    .replace(/\{\{lang\|[^|}]+\|([^}]+)\}\}/gi, '$1')
    .replace(/\{\{[^}]*\}\}/g, '')
    .replace(/'''/g, '');

  const italics: Array<{ title: string; seasonHint: string | null }> = [];
  const italicRegex =
    /''([^']+(?:'(?!')[^']*)*)''(?:\s*\(([^)]*(?:season|part|cour|arc)[^)]*)\))?/gi;
  let m: RegExpExecArray | null;
  while ((m = italicRegex.exec(noRefs)) !== null) {
    const inner = m[1];
    const display = inner.replace(/\[\[(?:[^|\]]+\|)?([^\]]+)\]\]/g, '$1').trim();
    const paren = m[2] ? m[2].replace(/\[\[(?:[^|\]]+\|)?([^\]]+)\]\]/g, '$1').trim() : '';
    const linkTargets = [...inner.matchAll(/\[\[([^|\]]+)\|/g)].map((x) => x[1].trim());
    const linkSeason = linkTargets.find((t) => /\bseason\s*\d+/i.test(t)) ?? null;
    const seasonHint = paren || linkSeason || null;
    if (display) {
      italics.push({
        title: paren ? `${display} (${paren})` : display,
        seasonHint,
      });
    }
  }

  if (italics.length === 0) {
    return { isWinner, workTitle: null, seasonHint: null, detail: null };
  }

  // Last italicized work on the row is the anime work (e.g. '"Iris Out" by Kenshi Yonezu — ''Chainsaw Man...''')
  const target = italics[italics.length - 1];
  const readableDetail = stripWikiMarkup(cleanLine);

  // Extract concise detail (song/character/VA/director) when line isn't just "Title — Studio"
  let conciseDetail: string | null = null;
  const dashIdx = readableDetail.indexOf('—');
  if (dashIdx > 0) {
    const left = readableDetail.slice(0, dashIdx).trim();
    const right = readableDetail.slice(dashIdx + 1).trim();
    const leftNorm = normalizeText(left);
    const titleNorm = normalizeText(target.title);
    if (leftNorm && leftNorm !== titleNorm && !titleNorm.includes(leftNorm)) {
      conciseDetail = left;
    } else if (right && !normalizeText(right).includes(titleNorm)) {
      conciseDetail = right;
    }
  }

  return {
    isWinner,
    workTitle: target.title,
    seasonHint: target.seasonHint,
    detail: conciseDetail,
  };
}

function parseCrunchyrollPage(pageTitle: string, content: string): IndexedAwardRecord[] {
  const ordMatch = pageTitle.match(/^(\d+)/);
  const edition = ordMatch ? Number(ordMatch[1]) : null;
  const yrMatch = content.match(/\{\{start date\|(\d{4})/i);
  const year = yrMatch
    ? Number(yrMatch[1])
    : edition !== null
      ? 2016 + edition
      : 0;
  if (!year || year < 2017) return [];

  const records: IndexedAwardRecord[] = [];
  const catMatches = [
    ...content.matchAll(
      /\{\{Award category\|[^|]+\|([^\n}]+)\}\}([\s\S]*?)(?=\{\{Award category\||\n\|\})/g
    ),
  ];

  for (const cm of catMatches) {
    const category = stripWikiMarkup(cm[1]);
    if (!category) continue;
    const body = cm[2].split(/\n\|-\s*\n|\n\|\s*style=/)[0];
    const lines = body
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.startsWith('*'));

    for (const line of lines) {
      const parsed = parseCrunchyrollAwardLine(line);
      if (!parsed.workTitle) continue;
      const rec = makeIndexedRecord({
        ceremony: 'Crunchyroll Anime Awards',
        edition,
        year,
        category,
        result: parsed.isWinner ? 'winner' : 'nominee',
        workTitle: parsed.workTitle,
        seasonHint: parsed.seasonHint,
        detail: parsed.detail,
      });
      if (rec) records.push(rec);
    }
  }

  return records;
}

function parseJapanAcademyPage(content: string): IndexedAwardRecord[] {
  const tableStart = content.indexOf('{|');
  if (tableStart < 0) return [];
  const tableEnd = content.indexOf('|}', tableStart);
  const table = tableEnd > tableStart ? content.slice(tableStart, tableEnd) : content.slice(tableStart);

  const records: IndexedAwardRecord[] = [];
  const rows = table.split(/\n\|-\s*\n/);
  for (const row of rows) {
    const yearMatch = row.match(/(?:^|\n)\|\s*(?:rowspan="?\d+"?\s*\|\s*)?(\d{4})\b/);
    if (!yearMatch) continue;
    const year = Number(yearMatch[1]);
    if (!Number.isInteger(year) || year < 2007) continue;

    // Split row cells (either || or newline |)
    const afterYear = row.slice(yearMatch.index! + yearMatch[0].length);
    const cells = afterYear
      .replace(/\|\|/g, '\n|')
      .split(/\n\|/)
      .map((c) => c.trim())
      .filter(Boolean);

    const winnerCell = cells[0] ?? '';
    const nomineeCell = cells[1] ?? '';

    const extractTitles = (cell: string): string[] => {
      const cleaned = cell
        .replace(/<ref[^>]*>[\s\S]*?<\/ref>/gi, '')
        .replace(/<ref[^/]*\/>/gi, '')
        .replace(/\{\{ill\|([^|}]+)(?:\|[^}]*)?\}\}/gi, '$1');
      const out: string[] = [];
      const re = /''([^']+(?:'(?!')[^']*)*)''/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(cleaned)) !== null) {
        const title = m[1].replace(/\[\[(?:[^|\]]+\|)?([^\]]+)\]\]/g, '$1').trim();
        if (title) out.push(title);
      }
      return out;
    };

    for (const wTitle of extractTitles(winnerCell)) {
      const rec = makeIndexedRecord({
        ceremony: 'Japan Academy Film Prize',
        edition: null,
        year,
        category: 'Animation of the Year',
        result: 'winner',
        workTitle: wTitle,
        seasonHint: null,
        detail: null,
      });
      if (rec) records.push(rec);
    }

    for (const nTitle of extractTitles(nomineeCell)) {
      const rec = makeIndexedRecord({
        ceremony: 'Japan Academy Film Prize',
        edition: null,
        year,
        category: 'Excellent Animation of the Year',
        result: 'nominee',
        workTitle: nTitle,
        seasonHint: null,
        detail: null,
      });
      if (rec) records.push(rec);
    }
  }

  return records;
}

function buildStateFromRecords(
  records: IndexedAwardRecord[],
  fetchedAt: number,
  expiresAt: number,
  fromCache: AwardsIndexState['fromCache']
): AwardsIndexState {
  const byCompactKey = new Map<string, IndexedAwardRecord[]>();

  const addKey = (key: string, rec: IndexedAwardRecord) => {
    if (!key || key.length < 2) return;
    let bucket = byCompactKey.get(key);
    if (!bucket) {
      bucket = [];
      byCompactKey.set(key, bucket);
    }
    bucket.push(rec);
  };

  for (const rec of records) {
    addKey(rec.compactBase, rec);
    if (rec.compactFull !== rec.compactBase) {
      addKey(rec.compactFull, rec);
    }
    const noMovieCompact = rec.normNoMovie.replace(/\s+/g, '');
    if (noMovieCompact && noMovieCompact !== rec.compactBase) {
      addKey(noMovieCompact, rec);
    }
  }

  return {
    fetchedAt,
    expiresAt,
    records,
    byCompactKey,
    fromCache,
  };
}

async function readDiskCache(): Promise<AwardsIndexCachePayload | null> {
  if (!isNodeRuntime()) return null;
  try {
    const fs = await import('node:fs/promises');
    const path = await import('node:path');
    const filePath = path.resolve(process.cwd(), '.data', DISK_CACHE_FILENAME);
    const raw = await fs.readFile(filePath, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<AwardsIndexCachePayload>;
    if (
      parsed.version !== 1 ||
      typeof parsed.fetchedAt !== 'number' ||
      !Array.isArray(parsed.records)
    ) {
      return null;
    }
    return {
      version: 1,
      fetchedAt: parsed.fetchedAt,
      records: parsed.records as IndexedAwardRecord[],
    };
  } catch {
    return null;
  }
}

async function writeDiskCache(payload: AwardsIndexCachePayload): Promise<void> {
  if (!isNodeRuntime()) return;
  try {
    const fs = await import('node:fs/promises');
    const path = await import('node:path');
    const dir = path.resolve(process.cwd(), '.data');
    await fs.mkdir(dir, { recursive: true });
    const filePath = path.join(dir, DISK_CACHE_FILENAME);
    const tmpPath = path.join(dir, `${DISK_CACHE_FILENAME}.${Date.now()}.tmp`);
    await fs.writeFile(tmpPath, JSON.stringify(payload), 'utf-8');
    await fs.rename(tmpPath, filePath);
  } catch {
    // Non-fatal disk cache write error
  }
}

async function readEdgeCache(): Promise<AwardsIndexCachePayload | null> {
  const cache = getEdgeCache();
  if (!cache) return null;
  try {
    const hit = await cache.match(EDGE_CACHE_KEY);
    if (!hit) return null;
    const parsed = (await hit.json()) as Partial<AwardsIndexCachePayload>;
    if (
      parsed.version !== 1 ||
      typeof parsed.fetchedAt !== 'number' ||
      !Array.isArray(parsed.records)
    ) {
      return null;
    }
    return parsed as AwardsIndexCachePayload;
  } catch {
    return null;
  }
}

async function writeEdgeCache(
  payload: AwardsIndexCachePayload,
  waitUntil?: (p: Promise<unknown>) => void
): Promise<void> {
  const cache = getEdgeCache();
  if (!cache) return;
  try {
    const res = new Response(JSON.stringify(payload), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': `public, max-age=${Math.floor(AWARDS_CACHE_TTL_MS / 1000)}`,
      },
    });
    const p = cache.put(EDGE_CACHE_KEY, res).catch(() => undefined);
    if (waitUntil) waitUntil(p);
    else await p;
  } catch {
    // Ignore edge cache errors
  }
}

async function fetchAwardsFromWikipedia(): Promise<IndexedAwardRecord[]> {
  const titles = buildWikipediaTitlesList();
  const url = `${WIKI_API}?action=query&titles=${encodeURIComponent(titles.join('|'))}&prop=revisions&rvprop=content&rvslots=main&redirects=1&format=json`;

  const res = await fetch(url, {
    headers: {
      Accept: 'application/json',
      'User-Agent': WIKI_USER_AGENT,
    },
    signal: AbortSignal.timeout(12000),
  });

  if (!res.ok) {
    throw new Error(`Wikipedia awards fetch failed (HTTP ${res.status})`);
  }

  const json = (await res.json()) as {
    query?: {
      pages?: Record<
        string,
        {
          title?: string;
          missing?: string;
          revisions?: Array<{ slots?: { main?: { '*'?: string } } }>;
        }
      >;
    };
  };

  const allRecords: IndexedAwardRecord[] = [];
  for (const page of Object.values(json.query?.pages ?? {})) {
    if (!page || page.missing !== undefined || !page.title) continue;
    const content = page.revisions?.[0]?.slots?.main?.['*'];
    if (!content) continue;

    if (/Crunchyroll Anime Awards/i.test(page.title)) {
      allRecords.push(...parseCrunchyrollPage(page.title, content));
    } else if (/Japan Academy Film Prize/i.test(page.title)) {
      allRecords.push(...parseJapanAcademyPage(content));
    }
  }

  return allRecords;
}

export async function getAnimeAwardsIndex(
  waitUntil?: (p: Promise<unknown>) => void
): Promise<AwardsIndexState | null> {
  const now = Date.now();
  if (memoryIndex && now < memoryIndex.expiresAt) {
    return memoryIndex;
  }

  if (inflightBuild) {
    return inflightBuild;
  }

  inflightBuild = (async () => {
    let staleFallback: AwardsIndexCachePayload | null = null;

    if (!diskChecked || !memoryIndex) {
      diskChecked = true;
      const disk = await readDiskCache();
      if (disk && disk.records.length > 0) {
        const age = Date.now() - disk.fetchedAt;
        if (age >= 0 && age < AWARDS_CACHE_TTL_MS) {
          memoryIndex = buildStateFromRecords(
            disk.records,
            disk.fetchedAt,
            disk.fetchedAt + AWARDS_CACHE_TTL_MS,
            'disk'
          );
          return memoryIndex;
        }
        staleFallback = disk;
      }

      const edge = await readEdgeCache();
      if (edge && edge.records.length > 0) {
        const age = Date.now() - edge.fetchedAt;
        if (age >= 0 && age < AWARDS_CACHE_TTL_MS) {
          memoryIndex = buildStateFromRecords(
            edge.records,
            edge.fetchedAt,
            edge.fetchedAt + AWARDS_CACHE_TTL_MS,
            'edge'
          );
          return memoryIndex;
        }
        if (!staleFallback) staleFallback = edge;
      }
    }

    try {
      const records = await fetchAwardsFromWikipedia();
      if (records.length === 0) {
        throw new Error('Parsed zero anime award records');
      }
      const fetchedAt = Date.now();
      const payload: AwardsIndexCachePayload = {
        version: 1,
        fetchedAt,
        records,
      };
      memoryIndex = buildStateFromRecords(
        records,
        fetchedAt,
        fetchedAt + AWARDS_CACHE_TTL_MS,
        'network'
      );
      await Promise.all([writeDiskCache(payload), writeEdgeCache(payload, waitUntil)]);
      return memoryIndex;
    } catch {
      if (memoryIndex) {
        memoryIndex.expiresAt = Date.now() + AWARDS_RETRY_COOLDOWN_MS;
        memoryIndex.fromCache = 'stale-fallback';
        return memoryIndex;
      }
      if (staleFallback && staleFallback.records.length > 0) {
        memoryIndex = buildStateFromRecords(
          staleFallback.records,
          staleFallback.fetchedAt,
          Date.now() + AWARDS_RETRY_COOLDOWN_MS,
          'stale-fallback'
        );
        return memoryIndex;
      }
      return null;
    } finally {
      inflightBuild = null;
    }
  })();

  return inflightBuild;
}

interface CandidateVariant {
  compact: string;
  seasonNum: number | null;
  isFinalSeason: boolean;
  wasSeasonStripped: boolean;
}

function buildCandidateVariants(input: LookupAnimeAwardsInput): CandidateVariant[] {
  const rawTitles = [
    input.title,
    input.romajiTitle ?? '',
    ...(input.synonyms ?? []),
  ]
    .map((t) => (typeof t === 'string' ? t.trim() : ''))
    .filter((t) => t.length >= 2);

  const isMovie = (input.format ?? '').toUpperCase() === 'MOVIE';
  const variants: CandidateVariant[] = [];
  const seen = new Set<string>();

  const pushVariant = (
    text: string,
    seasonNum: number | null,
    isFinalSeason: boolean,
    wasSeasonStripped: boolean
  ) => {
    const norm = normalizeText(text);
    const compact = norm.replace(/\s+/g, '');
    if (!compact || compact.length < 2) return;
    const key = `${compact}|${seasonNum ?? ''}|${isFinalSeason ? 1 : 0}|${wasSeasonStripped ? 1 : 0}`;
    if (!seen.has(key)) {
      seen.add(key);
      variants.push({ compact, seasonNum, isFinalSeason, wasSeasonStripped });
    }
    if (isMovie) {
      const noMovCompact = stripMoviePrefix(norm).replace(/\s+/g, '');
      if (noMovCompact && noMovCompact !== compact) {
        const mk = `${noMovCompact}|${seasonNum ?? ''}|${isFinalSeason ? 1 : 0}|${wasSeasonStripped ? 1 : 0}`;
        if (!seen.has(mk)) {
          seen.add(mk);
          variants.push({ compact: noMovCompact, seasonNum, isFinalSeason, wasSeasonStripped });
        }
      }
    }
  };

  for (const raw of rawTitles) {
    const { seasonNum, isFinalSeason, stripped } = extractSeasonAndFinalMarkers(raw);
    pushVariant(raw, seasonNum, isFinalSeason, false);
    if (stripped && stripped !== raw) {
      pushVariant(stripped, seasonNum, isFinalSeason, true);
    }
    // Also handle "Title: Subtitle" when Wikipedia uses only base title + movie
    const colonIdx = raw.indexOf(':');
    if (colonIdx > 3) {
      const beforeColon = raw.slice(0, colonIdx).trim();
      if (beforeColon.length >= 4 && !/season\s*\d+/i.test(raw)) {
        // Keep base series name only for Season 1 or movie matching
        if (seasonNum === null && !isFinalSeason && isMovie) {
          pushVariant(beforeColon, null, false, false);
        }
      }
    }
  }

  return variants;
}

function matchesSeasonAndYear(
  rec: IndexedAwardRecord,
  variant: CandidateVariant,
  input: LookupAnimeAwardsInput
): boolean {
  const animeYear =
    typeof input.seasonYear === 'number' && input.seasonYear >= 1950 ? input.seasonYear : null;
  const isOngoing = (input.status ?? '').toUpperCase() === 'RELEASING';
  const isContinuingAward = /continuing series/i.test(rec.category);
  const isMovie = (input.format ?? '').toUpperCase() === 'MOVIE';

  // Season-level match guard
  if (rec.seasonNum !== null) {
    if (variant.seasonNum !== null) {
      if (rec.seasonNum !== variant.seasonNum) return false;
    } else if (rec.isFinalSeason && variant.isFinalSeason) {
      // e.g. "My Hero Academia: Final Season" (wiki says season 8 + Final Season)
    } else if (rec.compactFull !== variant.compact) {
      // Wiki entry specifies Season N (e.g. Dandadan (season 2)), but candidate is Season 1 without Season N
      return false;
    }
  } else if (variant.seasonNum !== null && variant.seasonNum > 1 && !isContinuingAward) {
    // Candidate explicitly identifies as Season 2+: only allow if an unstripped subtitle/full title matches directly.
    if (variant.wasSeasonStripped || rec.compactFull !== variant.compact) {
      return false;
    }
  }

  // Year window guard
  if (animeYear !== null && !isOngoing && !isContinuingAward) {
    if (rec.year < animeYear) return false;
    const maxLag = isMovie ? 3 : 2;
    if (rec.year - animeYear > maxLag) return false;
  } else if (animeYear !== null && rec.year < animeYear) {
    return false;
  }

  return true;
}

export async function lookupAnimeAwards(
  input: LookupAnimeAwardsInput,
  waitUntil?: (p: Promise<unknown>) => void
): Promise<AnimeAwardItem[]> {
  const index = await getAnimeAwardsIndex(waitUntil);
  if (!index) return [];

  const variants = buildCandidateVariants(input);
  if (variants.length === 0) return [];

  const deduped = new Map<string, AnimeAwardItem>();

  for (const variant of variants) {
    const hits = index.byCompactKey.get(variant.compact);
    if (!hits) continue;

    for (const rec of hits) {
      if (!matchesSeasonAndYear(rec, variant, input)) continue;
      const key = `${rec.ceremony}|${rec.year}|${rec.category}|${rec.result}`;
      if (!deduped.has(key)) {
        deduped.set(key, {
          ceremony: rec.ceremony,
          edition: rec.edition,
          year: rec.year,
          category: rec.category,
          result: rec.result,
          detail: rec.detail,
          source: 'wikipedia',
        });
      }
    }
  }

  return [...deduped.values()].sort((a, b) => {
    if (a.result !== b.result) return a.result === 'winner' ? -1 : 1;
    if (b.year !== a.year) return b.year - a.year;
    if (a.ceremony !== b.ceremony) {
      return a.ceremony === 'Crunchyroll Anime Awards' ? -1 : 1;
    }
    return a.category.localeCompare(b.category);
  });
}

export function getAnimeAwardsIndexStats() {
  if (!memoryIndex) {
    return {
      loaded: false,
      totalRecords: 0,
      uniqueTitles: 0,
      fromCache: null,
      fetchedAt: null,
    };
  }
  return {
    loaded: true,
    totalRecords: memoryIndex.records.length,
    uniqueTitles: memoryIndex.byCompactKey.size,
    fromCache: memoryIndex.fromCache,
    fetchedAt: new Date(memoryIndex.fetchedAt).toISOString(),
  };
}
