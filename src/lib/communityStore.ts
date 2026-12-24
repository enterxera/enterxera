import {updateLog,type Log} from './shared/plus';
import {dayKey} from './shared/viewer';
import {
  ensureGoogleAuthToken,
  getGoogleAuthToken,
  subscribeGoogleToken,
  type GoogleAuthUser,
} from './googleAuth';
import type { AnimeReviewItem, EpisodeWatchProgressEntry, WatchlistEntry } from '../types/anilist';

const viteEnv =
  typeof import.meta !== 'undefined'
    ? (import.meta.env as Record<string, string | undefined>)
    : undefined;

export const ADMIN_EMAIL =
  (viteEnv?.PUBLIC_ADMIN_EMAIL && viteEnv.PUBLIC_ADMIN_EMAIL.trim()) ||
  'masterdushangana@gmail.com';

const STORAGE_WATCHLIST_PREFIX = 'enterxera_user_watchlist_v1:';
const STORAGE_NOTES_PREFIX = 'enterxera_user_notes_v1:';
const STORAGE_PROGRESS_PREFIX = 'enterxera_user_ep_progress_v1:';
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

async function getOptionalToken(): Promise<string | null> {
  const existing = getGoogleAuthToken();
  if (existing) return existing;
  try {
    return await ensureGoogleAuthToken(false);
  } catch {
    return null;
  }
}

// --- Watchlist (Local cache + D1 Cloud Sync) ---

function getWatchlistKey(uid: string): string {
  return `${STORAGE_WATCHLIST_PREFIX}${uid}`;
}

function sortWatchlist(items: WatchlistEntry[]): WatchlistEntry[] {
  return [...items].sort(
    (a, b) => Date.parse(b.addedAt || '0') - Date.parse(a.addedAt || '0')
  );
}

async function pullCloudWatchlist(uid: string, token: string): Promise<void> {
  if (typeof window === 'undefined' || !uid || !token) return;
  try {
    const key = getWatchlistKey(uid);
    const localItems = readJson<WatchlistEntry[]>(key, []);
    const res = await fetch('/api/user/watchlist', {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
      cache: 'no-store',
    });
    if (!res.ok) return;
    const data = (await res.json()) as { items?: WatchlistEntry[] };
    const serverItems = Array.isArray(data.items) ? data.items : [];

    // Push any local-only items up so offline additions aren't lost
    const serverIds = new Set(serverItems.map((i) => i.id));
    const localOnly = localItems.filter((i) => !serverIds.has(i.id));
    if (localOnly.length > 0) {
      const mergeRes = await fetch('/api/user/watchlist', {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ entries: localOnly }),
      });
      if (mergeRes.ok) {
        const mergedData = (await mergeRes.json()) as { items?: WatchlistEntry[] };
        if (Array.isArray(mergedData.items)) {
          writeJson(key, sortWatchlist(mergedData.items));
          notifyChannel(`watchlist:${uid}`);
          return;
        }
      }
    }

    writeJson(key, sortWatchlist(serverItems));
    notifyChannel(`watchlist:${uid}`);
  } catch {
    // Keep local cache if network unavailable
  }
}

export function subscribeCloudWatchlist(
  uid: string,
  onData: (items: WatchlistEntry[]) => void
): () => void {
  const key = getWatchlistKey(uid);
  const unsubChannel = subscribeChannel(`watchlist:${uid}`, () => {
    const items = readJson<WatchlistEntry[]>(key, []);
    onData(sortWatchlist(items));
  });

  const existingToken = getGoogleAuthToken();
  if (existingToken) {
    void pullCloudWatchlist(uid, existingToken);
  }

  const unsubToken = subscribeGoogleToken((token) => {
    void pullCloudWatchlist(uid, token);
  });

  return () => {
    unsubChannel();
    unsubToken();
  };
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
    current[idx] = {
      ...current[idx],
      ...sanitized,
      addedAt: current[idx].addedAt || sanitized.addedAt,
    };
  } else {
    current.unshift(sanitized);
  }
  writeJson(key, current);
  notifyChannel(`watchlist:${uid}`);

  const token = await getOptionalToken();
  if (token) {
    try {
      await fetch('/api/user/watchlist', {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ entry: sanitized }),
      });
    } catch {
      // Optimistic local state remains intact
    }
  }
}

export async function removeCloudWatchlistEntry(uid: string, animeId: number): Promise<void> {
  const cleanId = Math.trunc(animeId);
  if (!Number.isInteger(cleanId) || cleanId <= 0) return;
  const key = getWatchlistKey(uid);
  const next = readJson<WatchlistEntry[]>(key, []).filter((item) => item.id !== cleanId);
  writeJson(key, next);
  notifyChannel(`watchlist:${uid}`);

  const token = await getOptionalToken();
  if (token) {
    try {
      await fetch(`/api/user/watchlist/${cleanId}`, {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
    } catch {
      // Optimistic local state remains intact
    }
  }
}

export async function mergeLocalWatchlistToCloud(
  uid: string,
  localEntries: WatchlistEntry[]
): Promise<void> {
  const key = getWatchlistKey(uid);
  const existing = readJson<WatchlistEntry[]>(key, []);
  const existingIds = new Set(existing.map((item) => item.id));
  const pending = localEntries.filter(
    (item) => Number.isInteger(item.id) && item.id > 0 && !existingIds.has(item.id)
  );

  if (pending.length > 0) {
    const merged = sortWatchlist([...pending, ...existing]);
    writeJson(key, merged);
    notifyChannel(`watchlist:${uid}`);
  }

  const token = getGoogleAuthToken();
  if (token && pending.length > 0) {
    try {
      const res = await fetch('/api/user/watchlist', {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ entries: pending }),
      });
      if (res.ok) {
        const data = (await res.json()) as { items?: WatchlistEntry[] };
        if (Array.isArray(data.items)) {
          writeJson(key, sortWatchlist(data.items));
          notifyChannel(`watchlist:${uid}`);
        }
      }
    } catch {
      // Ignore transient network errors
    }
  }
}

// --- Personal Series Notes (Local cache + D1 Cloud Sync) ---

function getNotesKey(uid: string): string {
  return `${STORAGE_NOTES_PREFIX}${uid}`;
}

export async function loadCloudSeriesNote(uid: string, animeId: number): Promise<string | null> {
  const cleanId = Math.trunc(animeId);
  if (!Number.isInteger(cleanId) || cleanId <= 0) return null;

  const key = getNotesKey(uid);
  const map = readJson<Record<string, string>>(key, {});
  const localNote = typeof map[String(cleanId)] === 'string' ? map[String(cleanId)] : null;

  const token = getGoogleAuthToken();
  if (!token) return localNote;

  try {
    const res = await fetch(`/api/user/notes?animeId=${cleanId}`, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
      cache: 'no-store',
    });
    if (!res.ok) return localNote;
    const data = (await res.json()) as { note?: string | null };
    if (typeof data.note === 'string') {
      map[String(cleanId)] = data.note;
      writeJson(key, map);
      return data.note;
    }
    return localNote;
  } catch {
    return localNote;
  }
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

  const token = await getOptionalToken();
  if (token) {
    try {
      await fetch('/api/user/notes', {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ animeId: cleanId, note: cleanNote }),
      });
    } catch {
      // Local backup remains saved
    }
  }
}

// --- Episode Watch Progress (Local cache for guest & signed-in + D1 Cloud Sync) ---

function getProgressKey(uid: string): string {
  return `${STORAGE_PROGRESS_PREFIX}${uid || 'guest'}`;
}

function normalizeEpNumbers(arr: number[]): number[] {
  const seen = new Set<number>();
  for (const n of arr) {
    const clean = Math.trunc(Number(n));
    if (Number.isInteger(clean) && clean >= 1 && clean <= 5000) {
      seen.add(clean);
    }
  }
  return [...seen].sort((a, b) => a - b);
}

async function pullCloudEpisodeProgress(uid: string, token: string): Promise<void> {
  if (typeof window === 'undefined' || !uid || uid === 'guest' || !token) return;
  try {
    const key = getProgressKey(uid);
    const guestMap = readJson<Record<string, EpisodeWatchProgressEntry>>(getProgressKey('guest'), {});
    const localMap = readJson<Record<string, EpisodeWatchProgressEntry>>(key, {});
    const res = await fetch('/api/user/progress', {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
      cache: 'no-store',
    });
    if (!res.ok) return;
    const data = (await res.json()) as { items?: Record<string, EpisodeWatchProgressEntry> };
    const serverMap = data.items && typeof data.items === 'object' ? data.items : {};

    const merged: Record<string, EpisodeWatchProgressEntry> = { ...serverMap };
    const pushUpdates: Array<{ animeId: number; watchedEpisodes: number[]; totalEpisodes: number | null }> = [];

    for (const [idStr, localEntry] of [...Object.entries(guestMap), ...Object.entries(localMap)]) {
      const animeId = Math.trunc(Number(idStr));
      if (!Number.isInteger(animeId) || animeId <= 0) continue;
      const serverEntry = merged[idStr];
      const combinedEps = normalizeEpNumbers([
        ...(serverEntry?.watchedEpisodes ?? []),
        ...(localEntry.watchedEpisodes ?? []),
      ]);
      if (combinedEps.length > (serverEntry?.watchedEpisodes.length ?? 0)) {
        const entry: EpisodeWatchProgressEntry = {
          animeId,
          watchedEpisodes: combinedEps,
          totalEpisodes: localEntry.totalEpisodes ?? serverEntry?.totalEpisodes ?? null,
          updatedAt: new Date().toISOString(),
        };
        merged[idStr] = entry;
        pushUpdates.push({
          animeId,
          watchedEpisodes: combinedEps,
          totalEpisodes: entry.totalEpisodes,
        });
      }
    }

    writeJson(key, merged);
    notifyChannel(`progress:${uid}`);

    if (pushUpdates.length > 0) {
      for (const up of pushUpdates.slice(0, 20)) {
        await fetch('/api/user/progress', {
          method: 'PUT',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(up),
        }).catch(() => undefined);
      }
    }
  } catch {
    // Keep local cache if offline
  }
}

export function subscribeEpisodeProgress(
  uid: string | null | undefined,
  onData: (progressMap: Record<string, EpisodeWatchProgressEntry>) => void
): () => void {
  const effectiveUid = uid || 'guest';
  const key = getProgressKey(effectiveUid);
  const unsubChannel = subscribeChannel(`progress:${effectiveUid}`, () => {
    const map = readJson<Record<string, EpisodeWatchProgressEntry>>(key, {});
    onData(map);
  });

  if (effectiveUid !== 'guest') {
    const existingToken = getGoogleAuthToken();
    if (existingToken) {
      void pullCloudEpisodeProgress(effectiveUid, existingToken);
    }
    const unsubToken = subscribeGoogleToken((token) => {
      void pullCloudEpisodeProgress(effectiveUid, token);
    });
    return () => {
      unsubChannel();
      unsubToken();
    };
  }

  return unsubChannel;
}

export async function saveEpisodeWatchProgress(
  uid: string | null | undefined,
  animeId: number,
  watchedEpisodesRaw: number[],
  totalEpisodes?: number | null
): Promise<EpisodeWatchProgressEntry> {
  const effectiveUid = uid || 'guest';
  const cleanId = Math.trunc(animeId);
  const watchedEpisodes = normalizeEpNumbers(watchedEpisodesRaw);
  const entry: EpisodeWatchProgressEntry = {
    animeId: cleanId,
    watchedEpisodes,
    totalEpisodes:
      typeof totalEpisodes === 'number' && Number.isFinite(totalEpisodes) && totalEpisodes > 0
        ? Math.trunc(totalEpisodes)
        : null,
    updatedAt: new Date().toISOString(),
  };

  if (Number.isInteger(cleanId) && cleanId > 0) {
    const key = getProgressKey(effectiveUid);
    const map = readJson<Record<string, EpisodeWatchProgressEntry>>(key, {});
    const logKey='exe:activity:'+effectiveUid;
    const log=readJson<Log>(logKey,{});
    writeJson(logKey,updateLog(log,cleanId,map[String(cleanId)]?.watchedEpisodes??[],watchedEpisodes,dayKey(Date.now())));
    if (watchedEpisodes.length === 0) {
      delete map[String(cleanId)];
    } else {
      map[String(cleanId)] = {
        ...entry,
        totalEpisodes: entry.totalEpisodes ?? map[String(cleanId)]?.totalEpisodes ?? null,
      };
    }
    writeJson(key, map);
    notifyChannel(`progress:${effectiveUid}`);

    if (effectiveUid !== 'guest') {
      const token = await getOptionalToken();
      if (token) {
        try {
          await fetch('/api/user/progress', {
            method: 'PUT',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              animeId: cleanId,
              watchedEpisodes,
              totalEpisodes: entry.totalEpisodes,
            }),
          });
        } catch {
          // Local backup remains saved
        }
      }
    }
  }

  return entry;
}

// --- Public Community Reviews (D1 Database via /api/reviews + Local Cache) ---

function getCachedReviewsForAnime(animeId: number): AnimeReviewItem[] {
  const all = readJson<AnimeReviewItem[]>(STORAGE_REVIEWS_KEY, []);
  return all
    .filter((r) => r.animeId === animeId)
    .sort((a, b) => b.updatedAtMs - a.updatedAtMs);
}

function setCachedReviewsForAnime(animeId: number, nextForAnime: AnimeReviewItem[]): void {
  const all = readJson<AnimeReviewItem[]>(STORAGE_REVIEWS_KEY, []);
  const others = all.filter((r) => r.animeId !== animeId);
  const combined = [...nextForAnime, ...others].slice(0, 300);
  writeJson(STORAGE_REVIEWS_KEY, combined);
}

async function fetchReviewsFromServer(animeId: number): Promise<AnimeReviewItem[] | null> {
  if (typeof window === 'undefined') return null;
  try {
    const res = await fetch(`/api/reviews?animeId=${animeId}`, {
      headers: { Accept: 'application/json' },
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { items?: AnimeReviewItem[] };
    if (!Array.isArray(data.items)) return null;
    const sorted = [...data.items].sort((a, b) => b.updatedAtMs - a.updatedAtMs);
    setCachedReviewsForAnime(animeId, sorted);
    return sorted;
  } catch {
    return null;
  }
}

export function subscribeAnimeReviews(
  animeId: number,
  onData: (reviews: AnimeReviewItem[]) => void
): () => void {
  const cleanId = Math.trunc(animeId);
  if (!Number.isInteger(cleanId) || cleanId <= 0) {
    onData([]);
    return () => {};
  }

  let disposed = false;

  const emitCached = () => {
    if (!disposed) {
      onData(getCachedReviewsForAnime(cleanId));
    }
  };

  const unsubChannel = subscribeChannel('reviews', emitCached);

  void fetchReviewsFromServer(cleanId).then((serverItems) => {
    if (!disposed && serverItems !== null) {
      onData(serverItems);
    }
  });

  return () => {
    disposed = true;
    unsubChannel();
  };
}

export async function saveAnimeReview(
  user: GoogleAuthUser,
  payload: { animeId: number; rating: number; title: string; body: string }
): Promise<void> {
  const animeId = Math.trunc(payload.animeId);
  const rating = Math.max(1, Math.min(10, Math.round(payload.rating)));
  const title = sanitizeText(payload.title, 140);
  const body = sanitizeText(payload.body, 3000);
  if (title.length < 3) throw new Error('Review headline must be at least 3 characters.');
  if (body.length < 20) throw new Error('Review must be at least 20 characters.');

  const token = await ensureGoogleAuthToken(true);
  if (!token) {
    throw new Error('Please verify your Google sign-in to publish a review.');
  }

  const res = await fetch('/api/reviews', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ animeId, rating, title, body }),
  });

  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    error?: string;
    item?: AnimeReviewItem;
  };

  if (!res.ok || !data.ok || !data.item) {
    throw new Error(data.error || 'Unable to publish review right now.');
  }

  const existing = getCachedReviewsForAnime(animeId).filter((r) => r.id !== data.item!.id);
  setCachedReviewsForAnime(animeId, [data.item, ...existing]);
  notifyChannel('reviews');
}

export async function deleteAnimeReview(animeId: number, authorUid: string): Promise<void> {
  const cleanId = Math.trunc(animeId);
  const reviewId = `${cleanId}_${authorUid}`;

  const token = await ensureGoogleAuthToken(true);
  if (!token) {
    throw new Error('Please verify your Google sign-in to delete this review.');
  }

  const res = await fetch(`/api/reviews/${encodeURIComponent(reviewId)}`, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });

  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error || 'Unable to delete review right now.');
  }

  const next = getCachedReviewsForAnime(cleanId).filter((r) => r.id !== reviewId);
  setCachedReviewsForAnime(cleanId, next);
  notifyChannel('reviews');
}
