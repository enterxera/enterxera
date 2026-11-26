import type { GoogleAuthUser } from './googleAuth';
import type {
  AnimeReviewItem,
  CatalogSubmissionItem,
  IndependentAnimeEntry,
  WatchlistEntry,
} from '../types/anilist';

const viteEnv =
  typeof import.meta !== 'undefined'
    ? (import.meta.env as Record<string, string | undefined>)
    : undefined;

export const ADMIN_EMAIL =
  (viteEnv?.PUBLIC_ADMIN_EMAIL && viteEnv.PUBLIC_ADMIN_EMAIL.trim()) ||
  'masterdushangana@gmail.com';

const STORAGE_WATCHLIST_PREFIX = 'enterxera_user_watchlist_v1:';
const STORAGE_NOTES_PREFIX = 'enterxera_user_notes_v1:';
const STORAGE_REVIEWS_KEY = 'enterxera_community_reviews_v1';
const STORAGE_ENTRIES_KEY = 'enterxera_independent_catalog_v1';
const STORAGE_SUBMISSIONS_KEY = 'enterxera_catalog_submissions_v1';

const changeBus = typeof window !== 'undefined' ? new EventTarget() : null;

function notifyChannel(channel: string) {
  changeBus?.dispatchEvent(new CustomEvent(channel));
}

function subscribeChannel(channel: string, onTrigger: () => void): () => void {
  onTrigger();
  if (!changeBus || typeof window === 'undefined') return () => {};

  const handleLocal = () => onTrigger();
  const handleStorage = () => onTrigger();

  changeBus.addEventListener(channel, handleLocal);
  window.addEventListener('storage', handleStorage);

  return () => {
    changeBus.removeEventListener(channel, handleLocal);
    window.removeEventListener('storage', handleStorage);
  };
}

function readJson<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson<T>(key: string, value: T): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors
  }
}

function sanitizeSafeUrl(raw: string | null | undefined, maxLen = 600): string {
  const trimmed = (raw ?? '').trim().slice(0, maxLen);
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return '';
}

function sanitizeText(raw: string | null | undefined, maxLen: number): string {
  return (raw ?? '').trim().slice(0, maxLen);
}

function sanitizeStringArray(items: string[], maxItems: number, maxItemLen: number): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const clean = item.trim().slice(0, maxItemLen);
    if (!clean || seen.has(clean.toLowerCase())) continue;
    seen.add(clean.toLowerCase());
    out.push(clean);
    if (out.length >= maxItems) break;
  }
  return out;
}

export function slugifyEntryId(title: string, malId?: number): string {
  if (malId && Number.isInteger(malId) && malId > 0) {
    return `mal_${malId}`;
  }
  const base = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  const suffix = Math.random().toString(36).slice(2, 8);
  return `${base || 'anime'}-${suffix}`;
}

// --- Watchlist ---

function getWatchlistKey(uid: string): string {
  return `${STORAGE_WATCHLIST_PREFIX}${uid}`;
}

export function subscribeCloudWatchlist(
  uid: string,
  onData: (items: WatchlistEntry[]) => void
): () => void {
  const key = getWatchlistKey(uid);
  return subscribeChannel(`watchlist:${uid}`, () => {
    const items = readJson<WatchlistEntry[]>(key, []);
    items.sort((a, b) => Date.parse(b.addedAt || '0') - Date.parse(a.addedAt || '0'));
    onData(items);
  });
}

export async function upsertCloudWatchlistEntry(uid: string, entry: WatchlistEntry): Promise<void> {
  const animeId = Math.trunc(entry.id);
  if (!Number.isInteger(animeId) || animeId <= 0) return;

  const key = getWatchlistKey(uid);
  const current = readJson<WatchlistEntry[]>(key, []);
  const sanitized: WatchlistEntry = {
    id: animeId,
    title: sanitizeText(entry.title, 240) || `Anime #${animeId}`,
    coverImage: sanitizeSafeUrl(entry.coverImage, 600) || null,
    format: sanitizeText(entry.format || 'TV', 40) || 'TV',
    averageScore:
      typeof entry.averageScore === 'number' && Number.isFinite(entry.averageScore)
        ? Math.max(0, Math.min(100, entry.averageScore))
        : null,
    status: entry.status,
    addedAt: sanitizeText(entry.addedAt || new Date().toISOString(), 64),
  };

  const idx = current.findIndex((item) => item.id === animeId);
  if (idx >= 0) {
    current[idx] = { ...current[idx], ...sanitized, addedAt: current[idx].addedAt || sanitized.addedAt };
  } else {
    current.unshift(sanitized);
  }
  writeJson(key, current);
  notifyChannel(`watchlist:${uid}`);
}

export async function removeCloudWatchlistEntry(uid: string, animeId: number): Promise<void> {
  const cleanId = Math.trunc(animeId);
  if (!Number.isInteger(cleanId) || cleanId <= 0) return;
  const key = getWatchlistKey(uid);
  const next = readJson<WatchlistEntry[]>(key, []).filter((item) => item.id !== cleanId);
  writeJson(key, next);
  notifyChannel(`watchlist:${uid}`);
}

export async function mergeLocalWatchlistToCloud(
  uid: string,
  localEntries: WatchlistEntry[]
): Promise<void> {
  if (localEntries.length === 0) return;
  const key = getWatchlistKey(uid);
  const existing = readJson<WatchlistEntry[]>(key, []);
  const existingIds = new Set(existing.map((item) => item.id));
  const pending = localEntries.filter(
    (item) => Number.isInteger(item.id) && item.id > 0 && !existingIds.has(item.id)
  );
  if (pending.length === 0) return;

  const merged = [...pending, ...existing];
  writeJson(key, merged);
  notifyChannel(`watchlist:${uid}`);
}

// --- Personal Series Notes ---

function getNotesKey(uid: string): string {
  return `${STORAGE_NOTES_PREFIX}${uid}`;
}

export async function loadCloudSeriesNote(uid: string, animeId: number): Promise<string | null> {
  const cleanId = Math.trunc(animeId);
  if (!Number.isInteger(cleanId) || cleanId <= 0) return null;
  const map = readJson<Record<string, string>>(getNotesKey(uid), {});
  return typeof map[String(cleanId)] === 'string' ? map[String(cleanId)] : null;
}

export async function saveCloudSeriesNote(
  uid: string,
  animeId: number,
  noteText: string
): Promise<void> {
  const cleanId = Math.trunc(animeId);
  if (!Number.isInteger(cleanId) || cleanId <= 0) return;
  const key = getNotesKey(uid);
  const map = readJson<Record<string, string>>(key, {});
  const cleanNote = noteText.trim().slice(0, 2000);
  if (!cleanNote) {
    delete map[String(cleanId)];
  } else {
    map[String(cleanId)] = cleanNote;
  }
  writeJson(key, map);
}

// --- Reviews ---

export function subscribeAnimeReviews(
  animeId: number,
  onData: (reviews: AnimeReviewItem[]) => void
): () => void {
  const cleanId = Math.trunc(animeId);
  return subscribeChannel('reviews', () => {
    const all = readJson<AnimeReviewItem[]>(STORAGE_REVIEWS_KEY, []);
    const list = all
      .filter((r) => r.animeId === cleanId)
      .sort((a, b) => b.updatedAtMs - a.updatedAtMs);
    onData(list);
  });
}

export async function saveAnimeReview(
  user: GoogleAuthUser,
  payload: { animeId: number; rating: number; title: string; body: string }
): Promise<void> {
  const animeId = Math.trunc(payload.animeId);
  const reviewId = `${animeId}_${user.uid}`;

  const rating = Math.max(1, Math.min(10, Math.round(payload.rating)));
  const title = sanitizeText(payload.title, 140);
  const body = sanitizeText(payload.body, 3000);
  if (title.length < 3) throw new Error('Review headline must be at least 3 characters.');
  if (body.length < 20) throw new Error('Review must be at least 20 characters.');

  const all = readJson<AnimeReviewItem[]>(STORAGE_REVIEWS_KEY, []);
  const now = Date.now();
  const authorName = sanitizeText(user.displayName || user.email?.split('@')[0] || 'Member', 80);
  const authorPhoto = sanitizeSafeUrl(user.photoURL, 600);

  const idx = all.findIndex((r) => r.id === reviewId);
  if (idx >= 0) {
    all[idx] = {
      ...all[idx],
      authorName,
      authorPhoto,
      rating,
      title,
      body,
      updatedAtMs: now,
    };
  } else {
    all.unshift({
      id: reviewId,
      animeId,
      authorUid: user.uid,
      authorName,
      authorPhoto,
      rating,
      title,
      body,
      createdAtMs: now,
      updatedAtMs: now,
    });
  }

  writeJson(STORAGE_REVIEWS_KEY, all);
  notifyChannel('reviews');
}

export async function deleteAnimeReview(animeId: number, authorUid: string): Promise<void> {
  const reviewId = `${Math.trunc(animeId)}_${authorUid}`;
  const all = readJson<AnimeReviewItem[]>(STORAGE_REVIEWS_KEY, []);
  writeJson(
    STORAGE_REVIEWS_KEY,
    all.filter((r) => r.id !== reviewId)
  );
  notifyChannel('reviews');
}

// --- Independent Catalog & Submissions ---

export interface SubmissionPayloadInput {
  targetEntryId?: string;
  malId: number;
  wikidataQid: string;
  title: string;
  romajiTitle: string;
  nativeTitle: string;
  format: IndependentAnimeEntry['format'];
  status: IndependentAnimeEntry['status'];
  seasonYear: number;
  episodes: number;
  duration: number;
  studios: string[];
  genres: string[];
  coverImage: string;
  bannerImage: string;
  officialSiteUrl: string;
  trailerYoutubeId: string;
  editorialSynopsis: string;
}

function normalizeEntryFields(input: SubmissionPayloadInput) {
  const title = sanitizeText(input.title, 240);
  if (!title) throw new Error('Anime title is required.');
  const synopsis = sanitizeText(input.editorialSynopsis, 4000);
  if (synopsis.length < 20) {
    throw new Error('Original editorial synopsis must be at least 20 characters.');
  }
  const youtubeRaw = sanitizeText(input.trailerYoutubeId, 32).replace(/[^a-zA-Z0-9_-]/g, '');
  const malId = Number.isFinite(input.malId) && input.malId > 0 ? Math.trunc(input.malId) : 0;
  const seasonYearRaw = Math.trunc(input.seasonYear || new Date().getFullYear());
  const seasonYear = Math.max(1950, Math.min(2035, seasonYearRaw));
  const episodes = Math.max(0, Math.min(5000, Math.trunc(input.episodes || 0)));
  const duration = Math.max(0, Math.min(600, Math.trunc(input.duration || 24)));

  return {
    malId,
    wikidataQid: sanitizeText(input.wikidataQid, 32),
    title,
    romajiTitle: sanitizeText(input.romajiTitle, 240),
    nativeTitle: sanitizeText(input.nativeTitle, 240),
    format: input.format,
    status: input.status,
    seasonYear,
    episodes,
    duration,
    studios: sanitizeStringArray(input.studios, 10, 100),
    genres: sanitizeStringArray(input.genres, 12, 60),
    coverImage: sanitizeSafeUrl(input.coverImage, 600),
    bannerImage: sanitizeSafeUrl(input.bannerImage, 600),
    officialSiteUrl: sanitizeSafeUrl(input.officialSiteUrl, 600),
    trailerYoutubeId: youtubeRaw,
    editorialSynopsis: synopsis,
  };
}

export function subscribeIndependentCatalog(
  onData: (entries: IndependentAnimeEntry[]) => void
): () => void {
  return subscribeChannel('catalog', () => {
    const items = readJson<IndependentAnimeEntry[]>(STORAGE_ENTRIES_KEY, []);
    items.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
    onData(items);
  });
}

export function subscribeUserSubmissions(
  uid: string,
  onData: (items: CatalogSubmissionItem[]) => void
): () => void {
  return subscribeChannel('submissions', () => {
    const all = readJson<CatalogSubmissionItem[]>(STORAGE_SUBMISSIONS_KEY, []);
    const items = all
      .filter((item) => item.submitterUid === uid)
      .sort((a, b) => b.updatedAtMs - a.updatedAtMs);
    onData(items);
  });
}

export function subscribeAllSubmissionsAdmin(
  onData: (items: CatalogSubmissionItem[]) => void
): () => void {
  return subscribeChannel('submissions', () => {
    const items = readJson<CatalogSubmissionItem[]>(STORAGE_SUBMISSIONS_KEY, []);
    items.sort((a, b) => {
      if (a.moderationStatus === 'pending' && b.moderationStatus !== 'pending') return -1;
      if (a.moderationStatus !== 'pending' && b.moderationStatus === 'pending') return 1;
      return b.updatedAtMs - a.updatedAtMs;
    });
    onData(items);
  });
}

export async function submitCatalogEntry(
  user: GoogleAuthUser,
  input: SubmissionPayloadInput
): Promise<string> {
  const fields = normalizeEntryFields(input);
  const subId = `sub_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const submitterName = sanitizeText(user.displayName || user.email?.split('@')[0] || 'Member', 80);
  const now = Date.now();

  const all = readJson<CatalogSubmissionItem[]>(STORAGE_SUBMISSIONS_KEY, []);
  all.unshift({
    id: subId,
    targetEntryId: sanitizeText(input.targetEntryId, 128).replace(/[^a-zA-Z0-9_-]/g, ''),
    ...fields,
    submitterUid: user.uid,
    submitterName,
    moderationStatus: 'pending',
    moderationNote: '',
    createdAtMs: now,
    updatedAtMs: now,
  });

  writeJson(STORAGE_SUBMISSIONS_KEY, all);
  notifyChannel('submissions');
  return subId;
}

export async function moderateSubmission(
  adminUser: GoogleAuthUser,
  submission: CatalogSubmissionItem,
  decision: 'approved' | 'rejected',
  note = ''
): Promise<void> {
  const cleanNote = sanitizeText(note, 500);
  const now = Date.now();
  const allSubs = readJson<CatalogSubmissionItem[]>(STORAGE_SUBMISSIONS_KEY, []);

  if (decision === 'rejected') {
    const nextSubs = allSubs.map((s) =>
      s.id === submission.id
        ? {
            ...s,
            moderationStatus: 'rejected' as const,
            moderationNote: cleanNote || 'Submission declined by editorial moderator.',
            updatedAtMs: now,
          }
        : s
    );
    writeJson(STORAGE_SUBMISSIONS_KEY, nextSubs);
    notifyChannel('submissions');
    return;
  }

  const entryId =
    submission.targetEntryId && /^[a-z0-9_-]+$/.test(submission.targetEntryId)
      ? submission.targetEntryId
      : slugifyEntryId(submission.title, submission.malId);

  const nextSubs = allSubs.map((s) =>
    s.id === submission.id
      ? {
          ...s,
          moderationStatus: 'approved' as const,
          moderationNote: cleanNote || 'Verified and published to EnterXEra catalog.',
          targetEntryId: entryId,
          updatedAtMs: now,
        }
      : s
  );
  writeJson(STORAGE_SUBMISSIONS_KEY, nextSubs);

  const entries = readJson<IndependentAnimeEntry[]>(STORAGE_ENTRIES_KEY, []);
  const idx = entries.findIndex((e) => e.id === entryId);
  const entryPayload: IndependentAnimeEntry = {
    id: entryId,
    slug: entryId,
    malId: submission.malId,
    wikidataQid: submission.wikidataQid,
    title: submission.title,
    romajiTitle: submission.romajiTitle,
    nativeTitle: submission.nativeTitle,
    format: submission.format,
    status: submission.status,
    seasonYear: submission.seasonYear,
    episodes: submission.episodes,
    duration: submission.duration,
    studios: submission.studios,
    genres: submission.genres,
    coverImage: submission.coverImage,
    bannerImage: submission.bannerImage,
    officialSiteUrl: submission.officialSiteUrl,
    trailerYoutubeId: submission.trailerYoutubeId,
    editorialSynopsis: submission.editorialSynopsis,
    submittedByUid: idx >= 0 ? entries[idx].submittedByUid : submission.submitterUid,
    approvedByUid: adminUser.uid,
    createdAtMs: idx >= 0 ? entries[idx].createdAtMs : now,
    updatedAtMs: now,
  };

  if (idx >= 0) {
    entries[idx] = entryPayload;
  } else {
    entries.unshift(entryPayload);
  }
  writeJson(STORAGE_ENTRIES_KEY, entries);
  notifyChannel('submissions');
  notifyChannel('catalog');
}

export async function publishAdminAnimeEntry(
  adminUser: GoogleAuthUser,
  input: SubmissionPayloadInput,
  existingEntryId?: string
): Promise<string> {
  const fields = normalizeEntryFields(input);
  const entryId =
    existingEntryId && /^[a-z0-9_-]+$/.test(existingEntryId)
      ? existingEntryId
      : slugifyEntryId(fields.title, fields.malId);

  const entries = readJson<IndependentAnimeEntry[]>(STORAGE_ENTRIES_KEY, []);
  const idx = entries.findIndex((e) => e.id === entryId);
  const now = Date.now();

  const entryPayload: IndependentAnimeEntry = {
    id: entryId,
    slug: entryId,
    ...fields,
    submittedByUid: idx >= 0 ? entries[idx].submittedByUid : adminUser.uid,
    approvedByUid: adminUser.uid,
    createdAtMs: idx >= 0 ? entries[idx].createdAtMs : now,
    updatedAtMs: now,
  };

  if (idx >= 0) {
    entries[idx] = entryPayload;
  } else {
    entries.unshift(entryPayload);
  }
  writeJson(STORAGE_ENTRIES_KEY, entries);
  notifyChannel('catalog');
  return entryId;
}

export async function deleteAdminAnimeEntry(entryId: string): Promise<void> {
  const entries = readJson<IndependentAnimeEntry[]>(STORAGE_ENTRIES_KEY, []);
  writeJson(
    STORAGE_ENTRIES_KEY,
    entries.filter((e) => e.id !== entryId)
  );
  notifyChannel('catalog');
}
