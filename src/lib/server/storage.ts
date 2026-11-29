import type {
  AnimeReviewItem,
  CatalogSubmissionItem,
  EpisodeWatchProgressEntry,
  IndependentAnimeEntry,
  WatchStatus,
  WatchlistEntry,
} from '../../types/anilist';
import type { D1DatabaseLike, R2BucketLike } from './cfTypes';

export interface StorageEnv {
  DB?: D1DatabaseLike;
  MEDIA_BUCKET?: R2BucketLike;
}

export interface MediaAssetRecord {
  r2Key: string;
  contentType: string;
  sizeBytes: number;
  assetKind: 'poster' | 'banner' | 'avatar';
  entryId: string;
  uploadedByUid: string;
  sourceUrl: string;
  createdAtMs: number;
}

export interface StorageStatusInfo {
  d1Backend: 'cloudflare-d1' | 'node-local-d1';
  r2Backend: 'cloudflare-r2' | 'node-local-r2';
  entriesCount: number;
  submissionsCount: number;
  mediaAssetsCount: number;
}

interface LocalD1Snapshot {
  entries: IndependentAnimeEntry[];
  submissions: CatalogSubmissionItem[];
  reviews: AnimeReviewItem[];
  mediaAssets: MediaAssetRecord[];
  userWatchlists?: Record<string, WatchlistEntry[]>;
  userNotes?: Record<string, Record<string, string>>;
  userProgress?: Record<string, Record<string, EpisodeWatchProgressEntry>>;
  seeded?: boolean;
}

const ALLOWED_FORMATS = new Set(['TV', 'MOVIE', 'OVA', 'ONA', 'SPECIAL', 'TV_SHORT']);
const ALLOWED_STATUSES = new Set(['RELEASING', 'FINISHED', 'NOT_YET_RELEASED', 'CANCELLED']);
const ALLOWED_IMAGE_MIME = new Map<string, string>([
  ['image/jpeg', 'jpg'],
  ['image/jpg', 'jpg'],
  ['image/png', 'png'],
  ['image/webp', 'webp'],
  ['image/avif', 'avif'],
]);

const MAX_R2_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB

let d1SchemaReady = false;
let d1SeedChecked = false;
let localMemoryStore: LocalD1Snapshot | null = null;
const localMemoryR2 = new Map<string, { contentType: string; data: Uint8Array; customMetadata?: Record<string, string> }>();

const SEED_ENTRIES: IndependentAnimeEntry[] = [
  {
    id: 'mal_52991',
    slug: 'mal_52991',
    malId: 52991,
    wikidataQid: 'Q114242345',
    title: "Frieren: Beyond Journey's End",
    romajiTitle: 'Sousou no Frieren',
    nativeTitle: '葬送のフリーレン',
    format: 'TV',
    status: 'FINISHED',
    seasonYear: 2023,
    episodes: 28,
    duration: 24,
    studios: ['Madhouse'],
    genres: ['Adventure', 'Drama', 'Fantasy'],
    coverImage: '',
    coverImageR2Key: '',
    bannerImage: '',
    bannerImageR2Key: '',
    officialSiteUrl: 'https://frieren-anime.jp/',
    trailerYoutubeId: 'ZEkwEDGD6_k',
    editorialSynopsis:
      'Set in the quiet decades after a legendary ten-year quest defeats the Demon King, this reflective fantasy follows an elven mage confronting the fleeting lifespans of her mortal companions. Madhouse pairs painterly seasonal landscapes with unhurried character study across a two-cour pilgrimage north.',
    submittedByUid: 'system-editorial',
    approvedByUid: 'system-editorial',
    createdAtMs: 1730000000000,
    updatedAtMs: 1730000000000,
  },
  {
    id: 'mal_57334',
    slug: 'mal_57334',
    malId: 57334,
    wikidataQid: 'Q123564840',
    title: 'DAN DA DAN',
    romajiTitle: 'Dandadan',
    nativeTitle: 'ダンダダン',
    format: 'TV',
    status: 'FINISHED',
    seasonYear: 2024,
    episodes: 12,
    duration: 24,
    studios: ['Science SARU'],
    genres: ['Action', 'Comedy', 'Sci-Fi', 'Supernatural'],
    coverImage: '',
    coverImageR2Key: '',
    bannerImage: '',
    bannerImageR2Key: '',
    officialSiteUrl: 'https://anime-dandadan.com/',
    trailerYoutubeId: '0XJxfbN36Uw',
    editorialSynopsis:
      'A kinetic occult-meets-extraterrestrial action comedy directed with Science SARU’s elastic animation flair. Two high-school skeptics test their rival beliefs in ghosts and aliens, triggering a chaotic series of supernatural encounters anchored by sharp comedic chemistry.',
    submittedByUid: 'system-editorial',
    approvedByUid: 'system-editorial',
    createdAtMs: 1730000100000,
    updatedAtMs: 1730000100000,
  },
  {
    id: 'mal_52299',
    slug: 'mal_52299',
    malId: 52299,
    wikidataQid: 'Q112894609',
    title: 'Solo Leveling',
    romajiTitle: 'Ore dake Level Up na Ken',
    nativeTitle: '俺だけレベルアップな件',
    format: 'TV',
    status: 'FINISHED',
    seasonYear: 2024,
    episodes: 12,
    duration: 24,
    studios: ['A-1 Pictures'],
    genres: ['Action', 'Adventure', 'Fantasy'],
    coverImage: '',
    coverImageR2Key: '',
    bannerImage: '',
    bannerImageR2Key: '',
    officialSiteUrl: 'https://sololeveling-anime.net/',
    trailerYoutubeId: 'bssSj4cKsrI',
    editorialSynopsis:
      'In a world where dimensional gates connect Earth to monster-filled dungeons, an E-rank hunter awakens a unique RPG-style progression interface after surviving a lethal double dungeon. A-1 Pictures emphasizes crisp shadow choreography and escalating dungeon stakes.',
    submittedByUid: 'system-editorial',
    approvedByUid: 'system-editorial',
    createdAtMs: 1730000200000,
    updatedAtMs: 1730000200000,
  },
];

function isNodeRuntime(): boolean {
  const proc = (globalThis as { process?: { versions?: { node?: string } } }).process;
  return Boolean(proc?.versions?.node);
}

async function getNodeFsAndPath() {
  const fsMod = await import('node:fs/promises');
  const pathMod = await import('node:path');
  return { fs: fsMod, path: pathMod };
}

async function getLocalDataDir(): Promise<string> {
  const { fs, path } = await getNodeFsAndPath();
  const dir = path.resolve(process.cwd(), '.data');
  await fs.mkdir(dir, { recursive: true });
  return dir;
}

async function readLocalD1(): Promise<LocalD1Snapshot> {
  if (!isNodeRuntime()) {
    if (!localMemoryStore) {
      localMemoryStore = {
        entries: [...SEED_ENTRIES],
        submissions: [],
        reviews: [],
        mediaAssets: [],
        userWatchlists: {},
        userNotes: {},
        seeded: true,
      };
    }
    return localMemoryStore;
  }

  const { fs, path } = await getNodeFsAndPath();
  const dir = await getLocalDataDir();
  const filePath = path.join(dir, 'enterxera-d1.json');

  try {
    const raw = await fs.readFile(filePath, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<LocalD1Snapshot>;
    const snapshot: LocalD1Snapshot = {
      entries: Array.isArray(parsed.entries) ? parsed.entries : [],
      submissions: Array.isArray(parsed.submissions) ? parsed.submissions : [],
      reviews: Array.isArray(parsed.reviews) ? parsed.reviews : [],
      mediaAssets: Array.isArray(parsed.mediaAssets) ? parsed.mediaAssets : [],
      userWatchlists:
        parsed.userWatchlists && typeof parsed.userWatchlists === 'object'
          ? parsed.userWatchlists
          : {},
      userNotes:
        parsed.userNotes && typeof parsed.userNotes === 'object' ? parsed.userNotes : {},
      seeded: parsed.seeded ?? false,
    };
    if (!snapshot.seeded && snapshot.entries.length === 0) {
      snapshot.entries = [...SEED_ENTRIES];
      snapshot.seeded = true;
      await writeLocalD1(snapshot);
    }
    localMemoryStore = snapshot;
    return snapshot;
  } catch {
    const initial: LocalD1Snapshot = {
      entries: [...SEED_ENTRIES],
      submissions: [],
      reviews: [],
      mediaAssets: [],
      userWatchlists: {},
      userNotes: {},
      seeded: true,
    };
    localMemoryStore = initial;
    await writeLocalD1(initial);
    return initial;
  }
}

async function writeLocalD1(snapshot: LocalD1Snapshot): Promise<void> {
  localMemoryStore = snapshot;
  if (!isNodeRuntime()) return;

  const { fs, path } = await getNodeFsAndPath();
  const dir = await getLocalDataDir();
  const filePath = path.join(dir, 'enterxera-d1.json');
  const tmpPath = path.join(dir, `enterxera-d1.${Date.now()}.tmp`);
  await fs.writeFile(tmpPath, JSON.stringify(snapshot, null, 2), 'utf-8');
  await fs.rename(tmpPath, filePath);
}

async function ensureD1Schema(db: D1DatabaseLike): Promise<void> {
  if (!d1SchemaReady) {
    const statements = [
      `CREATE TABLE IF NOT EXISTS anime_entries (
        id TEXT PRIMARY KEY,
        slug TEXT NOT NULL UNIQUE,
        mal_id INTEGER DEFAULT 0,
        wikidata_qid TEXT DEFAULT '',
        title TEXT NOT NULL,
        romaji_title TEXT DEFAULT '',
        native_title TEXT DEFAULT '',
        format TEXT NOT NULL,
        status TEXT NOT NULL,
        season_year INTEGER,
        episodes INTEGER DEFAULT 0,
        duration INTEGER DEFAULT 24,
        studios_json TEXT DEFAULT '[]',
        genres_json TEXT DEFAULT '[]',
        cover_image_r2_key TEXT DEFAULT '',
        cover_image_url TEXT DEFAULT '',
        banner_image_r2_key TEXT DEFAULT '',
        banner_image_url TEXT DEFAULT '',
        official_site_url TEXT DEFAULT '',
        trailer_youtube_id TEXT DEFAULT '',
        editorial_synopsis TEXT NOT NULL,
        submitted_by_uid TEXT NOT NULL,
        approved_by_uid TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS catalog_submissions (
        id TEXT PRIMARY KEY,
        target_entry_id TEXT DEFAULT '',
        mal_id INTEGER DEFAULT 0,
        wikidata_qid TEXT DEFAULT '',
        title TEXT NOT NULL,
        romaji_title TEXT DEFAULT '',
        native_title TEXT DEFAULT '',
        format TEXT NOT NULL,
        status TEXT NOT NULL,
        season_year INTEGER,
        episodes INTEGER DEFAULT 0,
        duration INTEGER DEFAULT 24,
        studios_json TEXT DEFAULT '[]',
        genres_json TEXT DEFAULT '[]',
        cover_image_r2_key TEXT DEFAULT '',
        cover_image_url TEXT DEFAULT '',
        banner_image_r2_key TEXT DEFAULT '',
        banner_image_url TEXT DEFAULT '',
        official_site_url TEXT DEFAULT '',
        trailer_youtube_id TEXT DEFAULT '',
        editorial_synopsis TEXT NOT NULL,
        submitter_uid TEXT NOT NULL,
        submitter_name TEXT NOT NULL,
        moderation_status TEXT NOT NULL DEFAULT 'pending',
        moderation_note TEXT DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS anime_reviews (
        id TEXT PRIMARY KEY,
        anime_id INTEGER NOT NULL,
        author_uid TEXT NOT NULL,
        author_name TEXT NOT NULL,
        author_photo TEXT DEFAULT '',
        rating INTEGER NOT NULL,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS media_assets (
        r2_key TEXT PRIMARY KEY,
        content_type TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        asset_kind TEXT NOT NULL DEFAULT 'poster',
        entry_id TEXT DEFAULT '',
        uploaded_by_uid TEXT NOT NULL,
        source_url TEXT DEFAULT '',
        created_at TEXT NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS user_watchlists (
        user_uid TEXT NOT NULL,
        anime_id INTEGER NOT NULL,
        title TEXT NOT NULL,
        cover_image TEXT DEFAULT '',
        format TEXT DEFAULT 'TV',
        average_score REAL,
        status TEXT NOT NULL,
        added_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (user_uid, anime_id)
      )`,
      `CREATE TABLE IF NOT EXISTS user_notes (
        user_uid TEXT NOT NULL,
        anime_id INTEGER NOT NULL,
        note_text TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (user_uid, anime_id)
      )`,
      `CREATE TABLE IF NOT EXISTS user_episode_progress (
        user_uid TEXT NOT NULL,
        anime_id INTEGER NOT NULL,
        watched_json TEXT NOT NULL DEFAULT '[]',
        total_episodes INTEGER,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (user_uid, anime_id)
      )`,
    ];
    for (const sql of statements) {
      await db.prepare(sql).run();
    }
    d1SchemaReady = true;
  }

  if (!d1SeedChecked) {
    d1SeedChecked = true;
    const countRow = await db
      .prepare('SELECT COUNT(*) AS cnt FROM anime_entries')
      .first<{ cnt: number }>();
    if ((countRow?.cnt ?? 0) === 0) {
      for (const seed of SEED_ENTRIES) {
        await upsertD1AnimeEntry(db, seed);
      }
    }
  }
}

function parseJsonStringArray(raw: unknown): string[] {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String).filter(Boolean) : [];
  } catch {
    return [];
  }
}

function parseIsoMs(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string') {
    const parsed = Date.parse(raw);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function mapD1RowToEntry(row: Record<string, unknown>): IndependentAnimeEntry {
  const coverKey = String(row.cover_image_r2_key ?? '');
  const bannerKey = String(row.banner_image_r2_key ?? '');
  const coverUrl = String(row.cover_image_url ?? '') || (coverKey ? `/api/media/${coverKey}` : '');
  const bannerUrl = String(row.banner_image_url ?? '') || (bannerKey ? `/api/media/${bannerKey}` : '');

  return {
    id: String(row.id ?? ''),
    slug: String(row.slug ?? row.id ?? ''),
    malId: Number(row.mal_id ?? 0),
    wikidataQid: String(row.wikidata_qid ?? ''),
    title: String(row.title ?? ''),
    romajiTitle: String(row.romaji_title ?? ''),
    nativeTitle: String(row.native_title ?? ''),
    format: (ALLOWED_FORMATS.has(String(row.format))
      ? String(row.format)
      : 'TV') as IndependentAnimeEntry['format'],
    status: (ALLOWED_STATUSES.has(String(row.status))
      ? String(row.status)
      : 'FINISHED') as IndependentAnimeEntry['status'],
    seasonYear: Number(row.season_year ?? new Date().getFullYear()),
    episodes: Number(row.episodes ?? 0),
    duration: Number(row.duration ?? 24),
    studios: parseJsonStringArray(row.studios_json),
    genres: parseJsonStringArray(row.genres_json),
    coverImage: coverUrl,
    coverImageR2Key: coverKey,
    bannerImage: bannerUrl,
    bannerImageR2Key: bannerKey,
    officialSiteUrl: String(row.official_site_url ?? ''),
    trailerYoutubeId: String(row.trailer_youtube_id ?? ''),
    editorialSynopsis: String(row.editorial_synopsis ?? ''),
    submittedByUid: String(row.submitted_by_uid ?? ''),
    approvedByUid: String(row.approved_by_uid ?? ''),
    createdAtMs: parseIsoMs(row.created_at),
    updatedAtMs: parseIsoMs(row.updated_at),
  };
}

function mapD1RowToSubmission(row: Record<string, unknown>): CatalogSubmissionItem {
  const coverKey = String(row.cover_image_r2_key ?? '');
  const bannerKey = String(row.banner_image_r2_key ?? '');
  const coverUrl = String(row.cover_image_url ?? '') || (coverKey ? `/api/media/${coverKey}` : '');
  const bannerUrl = String(row.banner_image_url ?? '') || (bannerKey ? `/api/media/${bannerKey}` : '');

  return {
    id: String(row.id ?? ''),
    targetEntryId: String(row.target_entry_id ?? ''),
    malId: Number(row.mal_id ?? 0),
    wikidataQid: String(row.wikidata_qid ?? ''),
    title: String(row.title ?? ''),
    romajiTitle: String(row.romaji_title ?? ''),
    nativeTitle: String(row.native_title ?? ''),
    format: (ALLOWED_FORMATS.has(String(row.format))
      ? String(row.format)
      : 'TV') as CatalogSubmissionItem['format'],
    status: (ALLOWED_STATUSES.has(String(row.status))
      ? String(row.status)
      : 'FINISHED') as CatalogSubmissionItem['status'],
    seasonYear: Number(row.season_year ?? new Date().getFullYear()),
    episodes: Number(row.episodes ?? 0),
    duration: Number(row.duration ?? 24),
    studios: parseJsonStringArray(row.studios_json),
    genres: parseJsonStringArray(row.genres_json),
    coverImage: coverUrl,
    coverImageR2Key: coverKey,
    bannerImage: bannerUrl,
    bannerImageR2Key: bannerKey,
    officialSiteUrl: String(row.official_site_url ?? ''),
    trailerYoutubeId: String(row.trailer_youtube_id ?? ''),
    editorialSynopsis: String(row.editorial_synopsis ?? ''),
    submitterUid: String(row.submitter_uid ?? ''),
    submitterName: String(row.submitter_name ?? 'Member'),
    moderationStatus: String(
      row.moderation_status ?? 'pending'
    ) as CatalogSubmissionItem['moderationStatus'],
    moderationNote: String(row.moderation_note ?? ''),
    createdAtMs: parseIsoMs(row.created_at),
    updatedAtMs: parseIsoMs(row.updated_at),
  };
}

function mapD1RowToReview(row: Record<string, unknown>): AnimeReviewItem {
  return {
    id: String(row.id ?? ''),
    animeId: Number(row.anime_id ?? 0),
    authorUid: String(row.author_uid ?? ''),
    authorName: String(row.author_name ?? 'Member'),
    authorPhoto: String(row.author_photo ?? ''),
    rating: Number(row.rating ?? 8),
    title: String(row.title ?? ''),
    body: String(row.body ?? ''),
    createdAtMs: parseIsoMs(row.created_at),
    updatedAtMs: parseIsoMs(row.updated_at),
  };
}

function sanitizeSafeUrlOrMediaPath(raw: unknown, maxLen = 600): string {
  const trimmed = typeof raw === 'string' ? raw.trim().slice(0, maxLen) : '';
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^\/api\/media\/[a-zA-Z0-9/_.-]+$/.test(trimmed) && !trimmed.includes('..')) {
    return trimmed;
  }
  return '';
}

function sanitizeCleanText(raw: unknown, maxLen: number): string {
  return typeof raw === 'string'
    ? raw.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '').trim().slice(0, maxLen)
    : '';
}

function sanitizeList(raw: unknown, maxItems: number, maxItemLen: number): string[] {
  const arr = Array.isArray(raw) ? raw : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of arr) {
    const clean = sanitizeCleanText(item, maxItemLen);
    if (!clean || seen.has(clean.toLowerCase())) continue;
    seen.add(clean.toLowerCase());
    out.push(clean);
    if (out.length >= maxItems) break;
  }
  return out;
}

export function sanitizeR2Key(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const clean = raw.trim().replace(/^\/+/, '');
  if (!clean || clean.length > 220) return '';
  if (!/^[a-zA-Z0-9/_.-]+$/.test(clean) || clean.includes('..') || clean.includes('//')) {
    return '';
  }
  return clean;
}

export function slugifyCatalogId(title: string, malId?: number): string {
  if (malId && Number.isInteger(malId) && malId > 0) {
    return `mal_${malId}`;
  }
  const base = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 72);
  const suffix = Math.random().toString(36).slice(2, 8);
  return `${base || 'anime'}-${suffix}`;
}

export function normalizeEntryInput(
  raw: Record<string, unknown>
): Omit<IndependentAnimeEntry, 'id' | 'slug' | 'submittedByUid' | 'approvedByUid' | 'createdAtMs' | 'updatedAtMs'> {
  const title = sanitizeCleanText(raw.title, 240);
  if (!title) throw new Error('Anime title is required.');

  const editorialSynopsis = sanitizeCleanText(raw.editorialSynopsis, 4000);
  if (editorialSynopsis.length < 20) {
    throw new Error('Original editorial synopsis must be at least 20 characters.');
  }

  const formatRaw = sanitizeCleanText(raw.format, 20).toUpperCase();
  const format = (ALLOWED_FORMATS.has(formatRaw) ? formatRaw : 'TV') as IndependentAnimeEntry['format'];

  const statusRaw = sanitizeCleanText(raw.status, 30).toUpperCase();
  const status = (ALLOWED_STATUSES.has(statusRaw) ? statusRaw : 'FINISHED') as IndependentAnimeEntry['status'];

  const malIdRaw = Number(raw.malId ?? 0);
  const malId = Number.isInteger(malIdRaw) && malIdRaw > 0 ? malIdRaw : 0;

  const yearRaw = Math.trunc(Number(raw.seasonYear) || new Date().getFullYear());
  const seasonYear = Math.max(1950, Math.min(2035, yearRaw));
  const episodes = Math.max(0, Math.min(5000, Math.trunc(Number(raw.episodes) || 0)));
  const duration = Math.max(0, Math.min(600, Math.trunc(Number(raw.duration) || 24)));

  const coverImageR2Key = sanitizeR2Key(raw.coverImageR2Key);
  const bannerImageR2Key = sanitizeR2Key(raw.bannerImageR2Key);
  const coverImage =
    sanitizeSafeUrlOrMediaPath(raw.coverImage, 600) ||
    (coverImageR2Key ? `/api/media/${coverImageR2Key}` : '');
  const bannerImage =
    sanitizeSafeUrlOrMediaPath(raw.bannerImage, 600) ||
    (bannerImageR2Key ? `/api/media/${bannerImageR2Key}` : '');

  return {
    malId,
    wikidataQid: sanitizeCleanText(raw.wikidataQid, 32),
    title,
    romajiTitle: sanitizeCleanText(raw.romajiTitle, 240),
    nativeTitle: sanitizeCleanText(raw.nativeTitle, 240),
    format,
    status,
    seasonYear,
    episodes,
    duration,
    studios: sanitizeList(raw.studios, 10, 100),
    genres: sanitizeList(raw.genres, 12, 60),
    coverImage,
    coverImageR2Key,
    bannerImage,
    bannerImageR2Key,
    officialSiteUrl: sanitizeSafeUrlOrMediaPath(raw.officialSiteUrl, 600),
    trailerYoutubeId: sanitizeCleanText(raw.trailerYoutubeId, 32).replace(/[^a-zA-Z0-9_-]/g, ''),
    editorialSynopsis,
  };
}

async function upsertD1AnimeEntry(db: D1DatabaseLike, entry: IndependentAnimeEntry): Promise<void> {
  const createdIso = new Date(entry.createdAtMs || Date.now()).toISOString();
  const updatedIso = new Date(entry.updatedAtMs || Date.now()).toISOString();

  await db
    .prepare(
      `INSERT INTO anime_entries (
        id, slug, mal_id, wikidata_qid, title, romaji_title, native_title,
        format, status, season_year, episodes, duration, studios_json, genres_json,
        cover_image_r2_key, cover_image_url, banner_image_r2_key, banner_image_url,
        official_site_url, trailer_youtube_id, editorial_synopsis,
        submitted_by_uid, approved_by_uid, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        slug = excluded.slug,
        mal_id = excluded.mal_id,
        wikidata_qid = excluded.wikidata_qid,
        title = excluded.title,
        romaji_title = excluded.romaji_title,
        native_title = excluded.native_title,
        format = excluded.format,
        status = excluded.status,
        season_year = excluded.season_year,
        episodes = excluded.episodes,
        duration = excluded.duration,
        studios_json = excluded.studios_json,
        genres_json = excluded.genres_json,
        cover_image_r2_key = excluded.cover_image_r2_key,
        cover_image_url = excluded.cover_image_url,
        banner_image_r2_key = excluded.banner_image_r2_key,
        banner_image_url = excluded.banner_image_url,
        official_site_url = excluded.official_site_url,
        trailer_youtube_id = excluded.trailer_youtube_id,
        editorial_synopsis = excluded.editorial_synopsis,
        approved_by_uid = excluded.approved_by_uid,
        updated_at = excluded.updated_at`
    )
    .bind(
      entry.id,
      entry.slug,
      entry.malId,
      entry.wikidataQid,
      entry.title,
      entry.romajiTitle,
      entry.nativeTitle,
      entry.format,
      entry.status,
      entry.seasonYear,
      entry.episodes,
      entry.duration,
      JSON.stringify(entry.studios),
      JSON.stringify(entry.genres),
      entry.coverImageR2Key ?? '',
      entry.coverImage,
      entry.bannerImageR2Key ?? '',
      entry.bannerImage,
      entry.officialSiteUrl,
      entry.trailerYoutubeId,
      entry.editorialSynopsis,
      entry.submittedByUid,
      entry.approvedByUid,
      createdIso,
      updatedIso
    )
    .run();
}

export async function getStorageStatus(env: StorageEnv): Promise<StorageStatusInfo> {
  if (env.DB) {
    await ensureD1Schema(env.DB);
    const [eRow, sRow, mRow] = await Promise.all([
      env.DB.prepare('SELECT COUNT(*) AS cnt FROM anime_entries').first<{ cnt: number }>(),
      env.DB.prepare('SELECT COUNT(*) AS cnt FROM catalog_submissions').first<{ cnt: number }>(),
      env.DB.prepare('SELECT COUNT(*) AS cnt FROM media_assets').first<{ cnt: number }>(),
    ]);
    return {
      d1Backend: 'cloudflare-d1',
      r2Backend: env.MEDIA_BUCKET ? 'cloudflare-r2' : 'node-local-r2',
      entriesCount: Number(eRow?.cnt ?? 0),
      submissionsCount: Number(sRow?.cnt ?? 0),
      mediaAssetsCount: Number(mRow?.cnt ?? 0),
    };
  }

  const snap = await readLocalD1();
  return {
    d1Backend: 'node-local-d1',
    r2Backend: env.MEDIA_BUCKET ? 'cloudflare-r2' : 'node-local-r2',
    entriesCount: snap.entries.length,
    submissionsCount: snap.submissions.length,
    mediaAssetsCount: snap.mediaAssets.length,
  };
}

export async function listCatalogEntries(
  env: StorageEnv,
  filters: { q?: string; format?: string; year?: number; limit?: number } = {}
): Promise<IndependentAnimeEntry[]> {
  const limit = Math.max(1, Math.min(200, filters.limit ?? 100));
  const q = (filters.q ?? '').trim().toLowerCase();
  const fmt = (filters.format ?? '').trim().toUpperCase();
  const year = filters.year && Number.isInteger(filters.year) ? filters.year : null;

  let entries: IndependentAnimeEntry[];
  if (env.DB) {
    await ensureD1Schema(env.DB);
    const res = await env.DB.prepare(
      'SELECT * FROM anime_entries ORDER BY updated_at DESC LIMIT ?'
    )
      .bind(limit)
      .all<Record<string, unknown>>();
    entries = (res.results ?? []).map(mapD1RowToEntry);
  } else {
    const snap = await readLocalD1();
    entries = [...snap.entries].sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  }

  return entries
    .filter((e) => {
      if (fmt && ALLOWED_FORMATS.has(fmt) && e.format !== fmt) return false;
      if (year && e.seasonYear !== year) return false;
      if (q) {
        const hay = `${e.title} ${e.romajiTitle} ${e.nativeTitle} ${e.wikidataQid} ${e.malId || ''} ${e.studios.join(' ')} ${e.genres.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .slice(0, limit);
}

export async function getCatalogEntry(
  env: StorageEnv,
  idOrSlug: string
): Promise<IndependentAnimeEntry | null> {
  const clean = idOrSlug.trim();
  if (!clean || !/^[a-zA-Z0-9_-]{1,128}$/.test(clean)) return null;
  const numericMal = /^\d+$/.test(clean) ? Number(clean) : 0;

  if (env.DB) {
    await ensureD1Schema(env.DB);
    const row = numericMal > 0
      ? await env.DB.prepare(
          'SELECT * FROM anime_entries WHERE id = ? OR slug = ? OR mal_id = ? LIMIT 1'
        )
          .bind(clean, clean, numericMal)
          .first<Record<string, unknown>>()
      : await env.DB.prepare('SELECT * FROM anime_entries WHERE id = ? OR slug = ? LIMIT 1')
          .bind(clean, clean)
          .first<Record<string, unknown>>();
    return row ? mapD1RowToEntry(row) : null;
  }

  const snap = await readLocalD1();
  return (
    snap.entries.find(
      (e) =>
        e.id === clean ||
        e.slug === clean ||
        (numericMal > 0 && e.malId === numericMal)
    ) ?? null
  );
}

export async function saveCatalogEntry(
  env: StorageEnv,
  entry: IndependentAnimeEntry
): Promise<IndependentAnimeEntry> {
  if (env.DB) {
    await ensureD1Schema(env.DB);
    const existing = await getCatalogEntry(env, entry.id);
    const finalEntry: IndependentAnimeEntry = {
      ...entry,
      submittedByUid: existing?.submittedByUid || entry.submittedByUid,
      createdAtMs: existing?.createdAtMs || entry.createdAtMs || Date.now(),
      updatedAtMs: Date.now(),
    };
    await upsertD1AnimeEntry(env.DB, finalEntry);
    return finalEntry;
  }

  const snap = await readLocalD1();
  const idx = snap.entries.findIndex((e) => e.id === entry.id);
  const now = Date.now();
  const finalEntry: IndependentAnimeEntry =
    idx >= 0
      ? {
          ...entry,
          submittedByUid: snap.entries[idx].submittedByUid || entry.submittedByUid,
          createdAtMs: snap.entries[idx].createdAtMs || entry.createdAtMs || now,
          updatedAtMs: now,
        }
      : { ...entry, createdAtMs: entry.createdAtMs || now, updatedAtMs: now };

  if (idx >= 0) {
    snap.entries[idx] = finalEntry;
  } else {
    snap.entries.unshift(finalEntry);
  }
  await writeLocalD1(snap);
  return finalEntry;
}

export async function deleteCatalogEntry(env: StorageEnv, entryId: string): Promise<boolean> {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(entryId)) return false;

  if (env.DB) {
    await ensureD1Schema(env.DB);
    const res = await env.DB.prepare('DELETE FROM anime_entries WHERE id = ? OR slug = ?')
      .bind(entryId, entryId)
      .run();
    return Number(res.meta?.changes ?? 0) > 0;
  }

  const snap = await readLocalD1();
  const prevLen = snap.entries.length;
  snap.entries = snap.entries.filter((e) => e.id !== entryId && e.slug !== entryId);
  if (snap.entries.length !== prevLen) {
    await writeLocalD1(snap);
    return true;
  }
  return false;
}

export async function listSubmissions(
  env: StorageEnv,
  options: { uid?: string; isAdmin?: boolean }
): Promise<CatalogSubmissionItem[]> {
  if (env.DB) {
    await ensureD1Schema(env.DB);
    const res = options.isAdmin
      ? await env.DB.prepare(
          'SELECT * FROM catalog_submissions ORDER BY updated_at DESC LIMIT 100'
        ).all<Record<string, unknown>>()
      : await env.DB.prepare(
          'SELECT * FROM catalog_submissions WHERE submitter_uid = ? ORDER BY updated_at DESC LIMIT 60'
        )
          .bind(options.uid ?? '')
          .all<Record<string, unknown>>();
    return (res.results ?? []).map(mapD1RowToSubmission);
  }

  const snap = await readLocalD1();
  const list = options.isAdmin
    ? [...snap.submissions]
    : snap.submissions.filter((s) => s.submitterUid === options.uid);
  return list.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
}

export async function createOrSyncSubmission(
  env: StorageEnv,
  sub: CatalogSubmissionItem
): Promise<CatalogSubmissionItem> {
  if (env.DB) {
    await ensureD1Schema(env.DB);
    const createdIso = new Date(sub.createdAtMs || Date.now()).toISOString();
    const updatedIso = new Date(sub.updatedAtMs || Date.now()).toISOString();
    await env.DB.prepare(
      `INSERT INTO catalog_submissions (
        id, target_entry_id, mal_id, wikidata_qid, title, romaji_title, native_title,
        format, status, season_year, episodes, duration, studios_json, genres_json,
        cover_image_r2_key, cover_image_url, banner_image_r2_key, banner_image_url,
        official_site_url, trailer_youtube_id, editorial_synopsis,
        submitter_uid, submitter_name, moderation_status, moderation_note, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        target_entry_id = excluded.target_entry_id,
        moderation_status = excluded.moderation_status,
        moderation_note = excluded.moderation_note,
        updated_at = excluded.updated_at`
    )
      .bind(
        sub.id,
        sub.targetEntryId,
        sub.malId,
        sub.wikidataQid,
        sub.title,
        sub.romajiTitle,
        sub.nativeTitle,
        sub.format,
        sub.status,
        sub.seasonYear,
        sub.episodes,
        sub.duration,
        JSON.stringify(sub.studios),
        JSON.stringify(sub.genres),
        sub.coverImageR2Key ?? '',
        sub.coverImage,
        sub.bannerImageR2Key ?? '',
        sub.bannerImage,
        sub.officialSiteUrl,
        sub.trailerYoutubeId,
        sub.editorialSynopsis,
        sub.submitterUid,
        sub.submitterName,
        sub.moderationStatus,
        sub.moderationNote,
        createdIso,
        updatedIso
      )
      .run();
    return sub;
  }

  const snap = await readLocalD1();
  const idx = snap.submissions.findIndex((s) => s.id === sub.id);
  if (idx >= 0) {
    snap.submissions[idx] = sub;
  } else {
    snap.submissions.unshift(sub);
  }
  await writeLocalD1(snap);
  return sub;
}

export async function moderateD1Submission(
  env: StorageEnv,
  submissionId: string,
  adminUid: string,
  decision: 'approved' | 'rejected',
  note: string,
  fallbackSubmission?: CatalogSubmissionItem
): Promise<{ submission: CatalogSubmissionItem; entry?: IndependentAnimeEntry } | null> {
  const cleanNote = sanitizeCleanText(note, 500);
  const now = Date.now();

  let sub: CatalogSubmissionItem | null = null;
  if (env.DB) {
    await ensureD1Schema(env.DB);
    const row = await env.DB.prepare('SELECT * FROM catalog_submissions WHERE id = ? LIMIT 1')
      .bind(submissionId)
      .first<Record<string, unknown>>();
    sub = row ? mapD1RowToSubmission(row) : fallbackSubmission ?? null;
  } else {
    const snap = await readLocalD1();
    sub = snap.submissions.find((s) => s.id === submissionId) ?? fallbackSubmission ?? null;
  }

  if (!sub) return null;

  if (decision === 'rejected') {
    const rejectedSub: CatalogSubmissionItem = {
      ...sub,
      moderationStatus: 'rejected',
      moderationNote: cleanNote || 'Submission declined by editorial moderator.',
      updatedAtMs: now,
    };
    await createOrSyncSubmission(env, rejectedSub);
    return { submission: rejectedSub };
  }

  const entryId =
    sub.targetEntryId && /^[a-z0-9_-]+$/.test(sub.targetEntryId)
      ? sub.targetEntryId
      : slugifyCatalogId(sub.title, sub.malId);

  const approvedSub: CatalogSubmissionItem = {
    ...sub,
    targetEntryId: entryId,
    moderationStatus: 'approved',
    moderationNote: cleanNote || 'Verified and published to EnterXEra catalog.',
    updatedAtMs: now,
  };
  await createOrSyncSubmission(env, approvedSub);

  const entry = await saveCatalogEntry(env, {
    id: entryId,
    slug: entryId,
    malId: sub.malId,
    wikidataQid: sub.wikidataQid,
    title: sub.title,
    romajiTitle: sub.romajiTitle,
    nativeTitle: sub.nativeTitle,
    format: sub.format,
    status: sub.status,
    seasonYear: sub.seasonYear,
    episodes: sub.episodes,
    duration: sub.duration,
    studios: sub.studios,
    genres: sub.genres,
    coverImage: sub.coverImage,
    coverImageR2Key: sub.coverImageR2Key ?? '',
    bannerImage: sub.bannerImage,
    bannerImageR2Key: sub.bannerImageR2Key ?? '',
    officialSiteUrl: sub.officialSiteUrl,
    trailerYoutubeId: sub.trailerYoutubeId,
    editorialSynopsis: sub.editorialSynopsis,
    submittedByUid: sub.submitterUid,
    approvedByUid: adminUid,
    createdAtMs: sub.createdAtMs || now,
    updatedAtMs: now,
  });

  return { submission: approvedSub, entry };
}

export async function listReviewsForAnime(
  env: StorageEnv,
  animeId: number
): Promise<AnimeReviewItem[]> {
  if (!Number.isInteger(animeId) || animeId <= 0) return [];
  if (env.DB) {
    await ensureD1Schema(env.DB);
    const res = await env.DB.prepare(
      'SELECT * FROM anime_reviews WHERE anime_id = ? ORDER BY updated_at DESC LIMIT 60'
    )
      .bind(animeId)
      .all<Record<string, unknown>>();
    return (res.results ?? []).map(mapD1RowToReview);
  }
  const snap = await readLocalD1();
  return snap.reviews
    .filter((r) => r.animeId === animeId)
    .sort((a, b) => b.updatedAtMs - a.updatedAtMs);
}

export async function upsertReviewInD1(
  env: StorageEnv,
  review: AnimeReviewItem
): Promise<AnimeReviewItem> {
  if (env.DB) {
    await ensureD1Schema(env.DB);
    const createdIso = new Date(review.createdAtMs || Date.now()).toISOString();
    const updatedIso = new Date(review.updatedAtMs || Date.now()).toISOString();
    await env.DB.prepare(
      `INSERT INTO anime_reviews (
        id, anime_id, author_uid, author_name, author_photo, rating, title, body, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        author_name = excluded.author_name,
        author_photo = excluded.author_photo,
        rating = excluded.rating,
        title = excluded.title,
        body = excluded.body,
        updated_at = excluded.updated_at`
    )
      .bind(
        review.id,
        review.animeId,
        review.authorUid,
        review.authorName,
        review.authorPhoto,
        review.rating,
        review.title,
        review.body,
        createdIso,
        updatedIso
      )
      .run();
    return review;
  }

  const snap = await readLocalD1();
  const idx = snap.reviews.findIndex((r) => r.id === review.id);
  if (idx >= 0) {
    snap.reviews[idx] = { ...review, createdAtMs: snap.reviews[idx].createdAtMs || review.createdAtMs };
  } else {
    snap.reviews.unshift(review);
  }
  await writeLocalD1(snap);
  return review;
}

export async function deleteReviewInD1(env: StorageEnv, reviewId: string): Promise<void> {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(reviewId)) return;
  if (env.DB) {
    await ensureD1Schema(env.DB);
    await env.DB.prepare('DELETE FROM anime_reviews WHERE id = ?').bind(reviewId).run();
    return;
  }
  const snap = await readLocalD1();
  snap.reviews = snap.reviews.filter((r) => r.id !== reviewId);
  await writeLocalD1(snap);
}

const VALID_WATCH_STATUSES = new Set<WatchStatus>([
  'Watching',
  'Completed',
  'Plan to Watch',
]);

function sanitizeWatchlistEntry(raw: Partial<WatchlistEntry>): WatchlistEntry | null {
  const animeId = Math.trunc(Number(raw.id));
  if (!Number.isInteger(animeId) || animeId <= 0) return null;
  const status =
    typeof raw.status === 'string' && VALID_WATCH_STATUSES.has(raw.status as WatchStatus)
      ? (raw.status as WatchStatus)
      : 'Plan to Watch';
  const coverImage =
    typeof raw.coverImage === 'string' && /^https?:\/\//i.test(raw.coverImage.trim())
      ? raw.coverImage.trim().slice(0, 600)
      : null;
  const scoreRaw =
    typeof raw.averageScore === 'number' && Number.isFinite(raw.averageScore)
      ? Math.max(0, Math.min(100, raw.averageScore))
      : null;

  return {
    id: animeId,
    title: sanitizeCleanText(raw.title, 240) || `Anime #${animeId}`,
    coverImage,
    format: sanitizeCleanText(raw.format, 40) || 'TV',
    averageScore: scoreRaw,
    status,
    addedAt: sanitizeCleanText(raw.addedAt, 64) || new Date().toISOString(),
  };
}

function mapD1RowToWatchlistEntry(row: Record<string, unknown>): WatchlistEntry {
  const status =
    typeof row.status === 'string' && VALID_WATCH_STATUSES.has(row.status as WatchStatus)
      ? (row.status as WatchStatus)
      : 'Plan to Watch';
  const coverRaw = String(row.cover_image ?? '').trim();
  return {
    id: Math.trunc(Number(row.anime_id ?? 0)),
    title: String(row.title ?? ''),
    coverImage: coverRaw || null,
    format: String(row.format ?? 'TV') || 'TV',
    averageScore:
      row.average_score !== null && row.average_score !== undefined && Number.isFinite(Number(row.average_score))
        ? Number(row.average_score)
        : null,
    status,
    addedAt: String(row.added_at ?? new Date().toISOString()),
  };
}

export async function listUserWatchlist(
  env: StorageEnv,
  userUid: string
): Promise<WatchlistEntry[]> {
  if (!userUid) return [];
  if (env.DB) {
    await ensureD1Schema(env.DB);
    const res = await env.DB.prepare(
      'SELECT * FROM user_watchlists WHERE user_uid = ? ORDER BY added_at DESC, updated_at DESC LIMIT 500'
    )
      .bind(userUid)
      .all<Record<string, unknown>>();
    return (res.results ?? []).map(mapD1RowToWatchlistEntry).filter((x) => x.id > 0);
  }
  const snap = await readLocalD1();
  const list = snap.userWatchlists?.[userUid] ?? [];
  return [...list].sort((a, b) => Date.parse(b.addedAt || '0') - Date.parse(a.addedAt || '0'));
}

export async function upsertUserWatchlistItem(
  env: StorageEnv,
  userUid: string,
  rawEntry: Partial<WatchlistEntry>
): Promise<WatchlistEntry | null> {
  if (!userUid) return null;
  const entry = sanitizeWatchlistEntry(rawEntry);
  if (!entry) return null;

  const nowIso = new Date().toISOString();
  if (env.DB) {
    await ensureD1Schema(env.DB);
    await env.DB.prepare(
      `INSERT INTO user_watchlists (
        user_uid, anime_id, title, cover_image, format, average_score, status, added_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_uid, anime_id) DO UPDATE SET
        title = excluded.title,
        cover_image = CASE WHEN excluded.cover_image != '' THEN excluded.cover_image ELSE user_watchlists.cover_image END,
        format = excluded.format,
        average_score = COALESCE(excluded.average_score, user_watchlists.average_score),
        status = excluded.status,
        updated_at = excluded.updated_at`
    )
      .bind(
        userUid,
        entry.id,
        entry.title,
        entry.coverImage ?? '',
        entry.format,
        entry.averageScore,
        entry.status,
        entry.addedAt,
        nowIso
      )
      .run();
    return entry;
  }

  const snap = await readLocalD1();
  if (!snap.userWatchlists) snap.userWatchlists = {};
  const list = [...(snap.userWatchlists[userUid] ?? [])];
  const idx = list.findIndex((item) => item.id === entry.id);
  if (idx >= 0) {
    list[idx] = {
      ...list[idx],
      ...entry,
      coverImage: entry.coverImage ?? list[idx].coverImage,
      addedAt: list[idx].addedAt || entry.addedAt,
    };
  } else {
    list.unshift(entry);
  }
  snap.userWatchlists[userUid] = list.slice(0, 500);
  await writeLocalD1(snap);
  return entry;
}

export async function mergeUserWatchlistItems(
  env: StorageEnv,
  userUid: string,
  rawEntries: Array<Partial<WatchlistEntry>>
): Promise<WatchlistEntry[]> {
  if (!userUid) return [];
  const validEntries = rawEntries
    .slice(0, 300)
    .map(sanitizeWatchlistEntry)
    .filter((item): item is WatchlistEntry => Boolean(item));

  if (validEntries.length === 0) {
    return listUserWatchlist(env, userUid);
  }

  const existing = await listUserWatchlist(env, userUid);
  const existingIds = new Set(existing.map((e) => e.id));
  const pending = validEntries.filter((e) => !existingIds.has(e.id));

  for (const item of pending) {
    await upsertUserWatchlistItem(env, userUid, item);
  }

  return listUserWatchlist(env, userUid);
}

export async function deleteUserWatchlistItem(
  env: StorageEnv,
  userUid: string,
  animeId: number
): Promise<void> {
  const cleanId = Math.trunc(animeId);
  if (!userUid || !Number.isInteger(cleanId) || cleanId <= 0) return;

  if (env.DB) {
    await ensureD1Schema(env.DB);
    await env.DB.prepare('DELETE FROM user_watchlists WHERE user_uid = ? AND anime_id = ?')
      .bind(userUid, cleanId)
      .run();
    return;
  }

  const snap = await readLocalD1();
  if (!snap.userWatchlists) return;
  snap.userWatchlists[userUid] = (snap.userWatchlists[userUid] ?? []).filter(
    (item) => item.id !== cleanId
  );
  await writeLocalD1(snap);
}

export async function getUserSeriesNote(
  env: StorageEnv,
  userUid: string,
  animeId: number
): Promise<string | null> {
  const cleanId = Math.trunc(animeId);
  if (!userUid || !Number.isInteger(cleanId) || cleanId <= 0) return null;

  if (env.DB) {
    await ensureD1Schema(env.DB);
    const row = await env.DB.prepare(
      'SELECT note_text FROM user_notes WHERE user_uid = ? AND anime_id = ? LIMIT 1'
    )
      .bind(userUid, cleanId)
      .first<{ note_text?: string }>();
    return typeof row?.note_text === 'string' ? row.note_text : null;
  }

  const snap = await readLocalD1();
  const note = snap.userNotes?.[userUid]?.[String(cleanId)];
  return typeof note === 'string' ? note : null;
}

export async function upsertUserSeriesNote(
  env: StorageEnv,
  userUid: string,
  animeId: number,
  noteText: string
): Promise<string> {
  const cleanId = Math.trunc(animeId);
  if (!userUid || !Number.isInteger(cleanId) || cleanId <= 0) return '';
  const cleanNote = sanitizeCleanText(noteText, 2000);
  const nowIso = new Date().toISOString();

  if (env.DB) {
    await ensureD1Schema(env.DB);
    if (!cleanNote) {
      await env.DB.prepare('DELETE FROM user_notes WHERE user_uid = ? AND anime_id = ?')
        .bind(userUid, cleanId)
        .run();
      return '';
    }
    await env.DB.prepare(
      `INSERT INTO user_notes (user_uid, anime_id, note_text, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(user_uid, anime_id) DO UPDATE SET
         note_text = excluded.note_text,
         updated_at = excluded.updated_at`
    )
      .bind(userUid, cleanId, cleanNote, nowIso)
      .run();
    return cleanNote;
  }

  const snap = await readLocalD1();
  if (!snap.userNotes) snap.userNotes = {};
  if (!snap.userNotes[userUid]) snap.userNotes[userUid] = {};
  if (!cleanNote) {
    delete snap.userNotes[userUid][String(cleanId)];
  } else {
    snap.userNotes[userUid][String(cleanId)] = cleanNote;
  }
  await writeLocalD1(snap);
  return cleanNote;
}

function sanitizeEpisodeNumbers(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<number>();
  for (const v of raw.slice(0, 3500)) {
    const num = Math.trunc(Number(v));
    if (Number.isInteger(num) && num >= 1 && num <= 5000) {
      seen.add(num);
    }
  }
  return [...seen].sort((a, b) => a - b);
}

export async function listUserEpisodeProgress(
  env: StorageEnv,
  userUid: string
): Promise<Record<string, EpisodeWatchProgressEntry>> {
  if (!userUid) return {};
  if (env.DB) {
    await ensureD1Schema(env.DB);
    const res = await env.DB.prepare(
      'SELECT anime_id, watched_json, total_episodes, updated_at FROM user_episode_progress WHERE user_uid = ? LIMIT 600'
    )
      .bind(userUid)
      .all<Record<string, unknown>>();
    const out: Record<string, EpisodeWatchProgressEntry> = {};
    for (const row of res.results ?? []) {
      const animeId = Math.trunc(Number(row.anime_id ?? 0));
      if (!Number.isInteger(animeId) || animeId <= 0) continue;
      let watchedEpisodes: number[] = [];
      try {
        watchedEpisodes = sanitizeEpisodeNumbers(JSON.parse(String(row.watched_json ?? '[]')));
      } catch {
        watchedEpisodes = [];
      }
      const totalRaw = Number(row.total_episodes);
      out[String(animeId)] = {
        animeId,
        watchedEpisodes,
        totalEpisodes: Number.isFinite(totalRaw) && totalRaw > 0 ? Math.trunc(totalRaw) : null,
        updatedAt: String(row.updated_at ?? new Date().toISOString()),
      };
    }
    return out;
  }

  const snap = await readLocalD1();
  return { ...(snap.userProgress?.[userUid] ?? {}) };
}

export async function upsertUserEpisodeProgress(
  env: StorageEnv,
  userUid: string,
  animeId: number,
  watchedEpisodesRaw: unknown,
  totalEpisodesRaw?: unknown
): Promise<EpisodeWatchProgressEntry | null> {
  const cleanId = Math.trunc(animeId);
  if (!userUid || !Number.isInteger(cleanId) || cleanId <= 0) return null;

  const watchedEpisodes = sanitizeEpisodeNumbers(watchedEpisodesRaw);
  const totalNum = Number(totalEpisodesRaw);
  const totalEpisodes = Number.isFinite(totalNum) && totalNum > 0 ? Math.trunc(totalNum) : null;
  const nowIso = new Date().toISOString();

  if (env.DB) {
    await ensureD1Schema(env.DB);
    if (watchedEpisodes.length === 0) {
      await env.DB.prepare('DELETE FROM user_episode_progress WHERE user_uid = ? AND anime_id = ?')
        .bind(userUid, cleanId)
        .run();
      return { animeId: cleanId, watchedEpisodes: [], totalEpisodes, updatedAt: nowIso };
    }
    await env.DB.prepare(
      `INSERT INTO user_episode_progress (user_uid, anime_id, watched_json, total_episodes, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(user_uid, anime_id) DO UPDATE SET
         watched_json = excluded.watched_json,
         total_episodes = COALESCE(excluded.total_episodes, user_episode_progress.total_episodes),
         updated_at = excluded.updated_at`
    )
      .bind(userUid, cleanId, JSON.stringify(watchedEpisodes), totalEpisodes, nowIso)
      .run();
    return { animeId: cleanId, watchedEpisodes, totalEpisodes, updatedAt: nowIso };
  }

  const snap = await readLocalD1();
  if (!snap.userProgress) snap.userProgress = {};
  if (!snap.userProgress[userUid]) snap.userProgress[userUid] = {};
  const entry: EpisodeWatchProgressEntry = {
    animeId: cleanId,
    watchedEpisodes,
    totalEpisodes:
      totalEpisodes ?? snap.userProgress[userUid][String(cleanId)]?.totalEpisodes ?? null,
    updatedAt: nowIso,
  };
  if (watchedEpisodes.length === 0) {
    delete snap.userProgress[userUid][String(cleanId)];
  } else {
    snap.userProgress[userUid][String(cleanId)] = entry;
  }
  await writeLocalD1(snap);
  return entry;
}

export async function listCatalogMalIds(env: StorageEnv, limit = 150): Promise<number[]> {
  try {
    const entries = await listCatalogEntries(env);
    return entries
      .map((e) => Math.trunc(Number(e.malId)))
      .filter((id) => Number.isInteger(id) && id > 0)
      .slice(0, Math.max(1, limit));
  } catch {
    return [];
  }
}

function isBlockedPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === '[::1]' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    return true;
  }
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const [a, b] = [Number(ipv4Match[1]), Number(ipv4Match[2])];
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
  }
  return false;
}

export async function fetchRemoteImageForR2(
  sourceUrl: string
): Promise<{ contentType: string; bytes: Uint8Array; ext: string }> {
  let parsed: URL;
  try {
    parsed = new URL(sourceUrl.trim());
  } catch {
    throw new Error('Invalid image URL.');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('Only HTTPS image URLs can be archived to R2.');
  }
  if (isBlockedPrivateHost(parsed.hostname)) {
    throw new Error('Private or internal network URLs are not permitted.');
  }

  const res = await fetch(parsed.toString(), {
    headers: {
      'User-Agent': 'EnterXEraMediaArchiver/1.0 (+https://enterxera.xyz)',
      Accept: 'image/webp,image/avif,image/png,image/jpeg,*/*;q=0.8',
    },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) {
    throw new Error(`Unable to fetch remote image (HTTP ${res.status}).`);
  }

  const rawType = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  const ext = ALLOWED_IMAGE_MIME.get(rawType);
  if (!ext) {
    throw new Error('Unsupported image format. Allowed: JPEG, PNG, WebP, AVIF.');
  }

  const buf = await res.arrayBuffer();
  if (buf.byteLength === 0 || buf.byteLength > MAX_R2_UPLOAD_BYTES) {
    throw new Error('Image exceeds the 5 MB R2 storage limit.');
  }

  return {
    contentType: rawType === 'image/jpg' ? 'image/jpeg' : rawType,
    bytes: new Uint8Array(buf),
    ext,
  };
}

export function validateUploadMime(rawMime: string, sizeBytes: number): string {
  const normalized = rawMime.split(';')[0].trim().toLowerCase();
  const ext = ALLOWED_IMAGE_MIME.get(normalized);
  if (!ext) {
    throw new Error('Unsupported image format. Upload JPEG, PNG, WebP, or AVIF.');
  }
  if (sizeBytes <= 0 || sizeBytes > MAX_R2_UPLOAD_BYTES) {
    throw new Error('Image file must be between 1 byte and 5 MB.');
  }
  return ext;
}

export async function putMediaInR2(
  env: StorageEnv,
  params: {
    key: string;
    bytes: Uint8Array;
    contentType: string;
    assetKind: 'poster' | 'banner' | 'avatar';
    entryId?: string;
    uploadedByUid: string;
    sourceUrl?: string;
  }
): Promise<MediaAssetRecord> {
  const cleanKey = sanitizeR2Key(params.key);
  if (!cleanKey) {
    throw new Error('Invalid R2 object key.');
  }

  if (env.MEDIA_BUCKET) {
    await env.MEDIA_BUCKET.put(cleanKey, params.bytes, {
      httpMetadata: {
        contentType: params.contentType,
        cacheControl: 'public, max-age=31536000, immutable',
      },
      customMetadata: {
        uploadedBy: params.uploadedByUid,
        assetKind: params.assetKind,
      },
    });
  } else if (isNodeRuntime()) {
    const { fs, path } = await getNodeFsAndPath();
    const baseDir = path.resolve(await getLocalDataDir(), 'r2-media');
    await fs.mkdir(baseDir, { recursive: true });
    const targetPath = path.resolve(baseDir, cleanKey);
    if (!targetPath.startsWith(baseDir + path.sep)) {
      throw new Error('Invalid storage path.');
    }
    await fs.mkdir(path.dirname(targetPath), { recursive: true });
    await fs.writeFile(targetPath, params.bytes);
    await fs.writeFile(
      `${targetPath}.meta.json`,
      JSON.stringify({
        contentType: params.contentType,
        uploadedByUid: params.uploadedByUid,
        assetKind: params.assetKind,
      }),
      'utf-8'
    );
  } else {
    localMemoryR2.set(cleanKey, {
      contentType: params.contentType,
      data: params.bytes,
      customMetadata: { uploadedBy: params.uploadedByUid },
    });
  }

  const record: MediaAssetRecord = {
    r2Key: cleanKey,
    contentType: params.contentType,
    sizeBytes: params.bytes.byteLength,
    assetKind: params.assetKind,
    entryId: sanitizeCleanText(params.entryId, 128),
    uploadedByUid: params.uploadedByUid,
    sourceUrl: sanitizeSafeUrlOrMediaPath(params.sourceUrl, 600),
    createdAtMs: Date.now(),
  };

  if (env.DB) {
    await ensureD1Schema(env.DB);
    await env.DB.prepare(
      `INSERT INTO media_assets (
        r2_key, content_type, size_bytes, asset_kind, entry_id, uploaded_by_uid, source_url, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(r2_key) DO UPDATE SET
        content_type = excluded.content_type,
        size_bytes = excluded.size_bytes,
        entry_id = excluded.entry_id`
    )
      .bind(
        record.r2Key,
        record.contentType,
        record.sizeBytes,
        record.assetKind,
        record.entryId,
        record.uploadedByUid,
        record.sourceUrl,
        new Date(record.createdAtMs).toISOString()
      )
      .run();
  } else {
    const snap = await readLocalD1();
    const idx = snap.mediaAssets.findIndex((m) => m.r2Key === record.r2Key);
    if (idx >= 0) snap.mediaAssets[idx] = record;
    else snap.mediaAssets.unshift(record);
    await writeLocalD1(snap);
  }

  return record;
}

export async function getMediaFromR2(
  env: StorageEnv,
  rawKey: string
): Promise<{ contentType: string; bytes: Uint8Array; etag?: string } | null> {
  const cleanKey = sanitizeR2Key(rawKey);
  if (!cleanKey) return null;

  if (env.MEDIA_BUCKET) {
    const obj = await env.MEDIA_BUCKET.get(cleanKey);
    if (!obj) return null;
    const arr = await obj.arrayBuffer();
    return {
      contentType: obj.httpMetadata?.contentType || 'application/octet-stream',
      bytes: new Uint8Array(arr),
      etag: obj.httpEtag || obj.etag,
    };
  }

  if (isNodeRuntime()) {
    const { fs, path } = await getNodeFsAndPath();
    const baseDir = path.resolve(await getLocalDataDir(), 'r2-media');
    const targetPath = path.resolve(baseDir, cleanKey);
    if (!targetPath.startsWith(baseDir + path.sep)) return null;
    try {
      const data = await fs.readFile(targetPath);
      let contentType = 'image/webp';
      try {
        const metaRaw = await fs.readFile(`${targetPath}.meta.json`, 'utf-8');
        const meta = JSON.parse(metaRaw) as { contentType?: string };
        if (meta.contentType) contentType = meta.contentType;
      } catch {
        if (cleanKey.endsWith('.jpg') || cleanKey.endsWith('.jpeg')) contentType = 'image/jpeg';
        else if (cleanKey.endsWith('.png')) contentType = 'image/png';
        else if (cleanKey.endsWith('.avif')) contentType = 'image/avif';
      }
      return { contentType, bytes: new Uint8Array(data) };
    } catch {
      return null;
    }
  }

  const mem = localMemoryR2.get(cleanKey);
  return mem ? { contentType: mem.contentType, bytes: mem.data } : null;
}

export async function deleteMediaFromR2(
  env: StorageEnv,
  rawKey: string,
  requesterUid: string,
  isAdmin: boolean
): Promise<boolean> {
  const cleanKey = sanitizeR2Key(rawKey);
  if (!cleanKey) return false;

  if (env.DB) {
    await ensureD1Schema(env.DB);
    const meta = await env.DB.prepare(
      'SELECT uploaded_by_uid FROM media_assets WHERE r2_key = ? LIMIT 1'
    )
      .bind(cleanKey)
      .first<{ uploaded_by_uid?: string }>();
    if (!isAdmin && meta?.uploaded_by_uid && meta.uploaded_by_uid !== requesterUid) {
      throw new Error('Forbidden: you can only delete media you uploaded.');
    }
    await env.DB.prepare('DELETE FROM media_assets WHERE r2_key = ?').bind(cleanKey).run();
  } else {
    const snap = await readLocalD1();
    const meta = snap.mediaAssets.find((m) => m.r2Key === cleanKey);
    if (!isAdmin && meta && meta.uploadedByUid !== requesterUid) {
      throw new Error('Forbidden: you can only delete media you uploaded.');
    }
    snap.mediaAssets = snap.mediaAssets.filter((m) => m.r2Key !== cleanKey);
    await writeLocalD1(snap);
  }

  if (env.MEDIA_BUCKET) {
    await env.MEDIA_BUCKET.delete(cleanKey);
    return true;
  }

  if (isNodeRuntime()) {
    const { fs, path } = await getNodeFsAndPath();
    const baseDir = path.resolve(await getLocalDataDir(), 'r2-media');
    const targetPath = path.resolve(baseDir, cleanKey);
    if (!targetPath.startsWith(baseDir + path.sep)) return false;
    await fs.rm(targetPath, { force: true });
    await fs.rm(`${targetPath}.meta.json`, { force: true });
    return true;
  }

  return localMemoryR2.delete(cleanKey);
}
