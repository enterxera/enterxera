import type { GoogleAuthUser } from './googleAuth';
import type { AnimeReviewItem, WatchlistEntry } from '../types/anilist';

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
