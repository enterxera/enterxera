import { initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  getAuth,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Timestamp,
  type Unsubscribe,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import type {
  AnimeReviewItem,
  CatalogSubmissionItem,
  IndependentAnimeEntry,
  UserPublicProfile,
  WatchStatus,
  WatchlistEntry,
} from '../types/anilist';

export const ADMIN_EMAIL = 'masterdushangana@gmail.com';

export const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: Array<{
      providerId?: string | null;
      email?: string | null;
    }>;
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

if (typeof window !== 'undefined') {
  void testConnection();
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

function timestampToMs(val: unknown): number {
  if (!val) return 0;
  if (typeof (val as Timestamp).toMillis === 'function') {
    return (val as Timestamp).toMillis();
  }
  if (typeof val === 'string') {
    const parsed = Date.parse(val);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

export function isBootstrappedAdminUser(user: User | null): boolean {
  return Boolean(
    user &&
      user.emailVerified &&
      user.email?.toLowerCase() === ADMIN_EMAIL.toLowerCase()
  );
}

export async function checkIsAdminUser(user: User | null): Promise<boolean> {
  if (!user || !user.emailVerified) return false;
  if (isBootstrappedAdminUser(user)) return true;
  const path = `admins/${user.uid}`;
  try {
    const snap = await getDoc(doc(db, 'admins', user.uid));
    return snap.exists();
  } catch {
    return false;
  }
}

export async function signInWithGoogle(): Promise<User> {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const cred = await signInWithPopup(auth, provider);
  await syncUserProfileDocuments(cred.user);
  return cred.user;
}

export async function signOutUser(): Promise<void> {
  await signOut(auth);
}

export async function syncUserProfileDocuments(user: User): Promise<UserPublicProfile> {
  const uid = user.uid;
  const displayName = sanitizeText(user.displayName || user.email?.split('@')[0] || 'Anime Fan', 80);
  const photoURL = sanitizeSafeUrl(user.photoURL, 600);
  const isBootstrap = isBootstrappedAdminUser(user);

  const publicRef = doc(db, 'users', uid);
  const privateRef = doc(db, 'users', uid, 'private', 'info');

  let existingRole: UserPublicProfile['role'] = isBootstrap ? 'admin' : 'member';
  try {
    const existingSnap = await getDoc(publicRef);
    if (!existingSnap.exists()) {
      await setDoc(publicRef, {
        uid,
        displayName,
        photoURL,
        role: existingRole,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const data = existingSnap.data() as { role?: UserPublicProfile['role'] };
      existingRole = data.role ?? existingRole;
      await updateDoc(publicRef, {
        displayName,
        photoURL,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${uid}`);
  }

  if (user.email) {
    try {
      const privSnap = await getDoc(privateRef);
      if (!privSnap.exists()) {
        await setDoc(privateRef, {
          email: sanitizeText(user.email, 254),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        await updateDoc(privateRef, {
          email: sanitizeText(user.email, 254),
          updatedAt: serverTimestamp(),
        });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `users/${uid}/private/info`);
    }
  }

  return {
    uid,
    displayName,
    photoURL,
    role: existingRole,
  };
}

export function subscribeCloudWatchlist(
  uid: string,
  onData: (items: WatchlistEntry[]) => void
): Unsubscribe {
  const path = `users/${uid}/watchlist`;
  return onSnapshot(
    collection(db, path),
    (snapshot) => {
      const items: WatchlistEntry[] = snapshot.docs.map((d) => {
        const data = d.data() as {
          animeId: number;
          title: string;
          coverImage: string;
          format: string;
          averageScore: number | null;
          status: WatchStatus;
          addedAt: string;
        };
        return {
          id: data.animeId,
          title: data.title,
          coverImage: data.coverImage || null,
          format: data.format,
          averageScore: data.averageScore ?? null,
          status: data.status,
          addedAt: data.addedAt,
        };
      });
      items.sort((a, b) => Date.parse(b.addedAt || '0') - Date.parse(a.addedAt || '0'));
      onData(items);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export async function upsertCloudWatchlistEntry(uid: string, entry: WatchlistEntry): Promise<void> {
  const animeId = Math.trunc(entry.id);
  if (!Number.isInteger(animeId) || animeId <= 0) return;
  const path = `users/${uid}/watchlist/${animeId}`;
  const docRef = doc(db, 'users', uid, 'watchlist', String(animeId));

  try {
    const existing = await getDoc(docRef);
    const payload = {
      animeId,
      title: sanitizeText(entry.title, 240) || `Anime #${animeId}`,
      coverImage: sanitizeSafeUrl(entry.coverImage, 600),
      format: sanitizeText(entry.format || 'TV', 40) || 'TV',
      averageScore:
        typeof entry.averageScore === 'number' && Number.isFinite(entry.averageScore)
          ? Math.max(0, Math.min(100, entry.averageScore))
          : null,
      status: entry.status,
      updatedAt: serverTimestamp(),
    };

    if (!existing.exists()) {
      await setDoc(docRef, {
        ...payload,
        addedAt: sanitizeText(entry.addedAt || new Date().toISOString(), 64),
      });
    } else {
      await updateDoc(docRef, payload);
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function removeCloudWatchlistEntry(uid: string, animeId: number): Promise<void> {
  const cleanId = Math.trunc(animeId);
  if (!Number.isInteger(cleanId) || cleanId <= 0) return;
  const path = `users/${uid}/watchlist/${cleanId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'watchlist', String(cleanId)));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function mergeLocalWatchlistToCloud(
  uid: string,
  localEntries: WatchlistEntry[]
): Promise<void> {
  if (localEntries.length === 0) return;
  const path = `users/${uid}/watchlist`;
  try {
    const existingSnap = await getDocs(collection(db, path));
    const existingIds = new Set(existingSnap.docs.map((d) => d.id));
    const pending = localEntries.filter(
      (item) => Number.isInteger(item.id) && item.id > 0 && !existingIds.has(String(item.id))
    );
    if (pending.length === 0) return;

    const batch = writeBatch(db);
    for (const entry of pending.slice(0, 50)) {
      const docRef = doc(db, 'users', uid, 'watchlist', String(entry.id));
      batch.set(docRef, {
        animeId: entry.id,
        title: sanitizeText(entry.title, 240) || `Anime #${entry.id}`,
        coverImage: sanitizeSafeUrl(entry.coverImage, 600),
        format: sanitizeText(entry.format || 'TV', 40) || 'TV',
        averageScore:
          typeof entry.averageScore === 'number' && Number.isFinite(entry.averageScore)
            ? Math.max(0, Math.min(100, entry.averageScore))
            : null,
        status: entry.status,
        addedAt: sanitizeText(entry.addedAt || new Date().toISOString(), 64),
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function loadCloudSeriesNote(uid: string, animeId: number): Promise<string | null> {
  const cleanId = Math.trunc(animeId);
  if (!Number.isInteger(cleanId) || cleanId <= 0) return null;
  const path = `users/${uid}/notes/${cleanId}`;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'notes', String(cleanId)));
    if (!snap.exists()) return null;
    const data = snap.data() as { note?: string };
    return typeof data.note === 'string' ? data.note : null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function saveCloudSeriesNote(
  uid: string,
  animeId: number,
  noteText: string
): Promise<void> {
  const cleanId = Math.trunc(animeId);
  if (!Number.isInteger(cleanId) || cleanId <= 0) return;
  const path = `users/${uid}/notes/${cleanId}`;
  const ref = doc(db, 'users', uid, 'notes', String(cleanId));
  const cleanNote = noteText.trim().slice(0, 2000);

  try {
    if (!cleanNote) {
      await deleteDoc(ref);
      return;
    }
    const existing = await getDoc(ref);
    if (!existing.exists()) {
      await setDoc(ref, {
        animeId: cleanId,
        note: cleanNote,
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        note: cleanNote,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export function subscribeAnimeReviews(
  animeId: number,
  onData: (reviews: AnimeReviewItem[]) => void
): Unsubscribe {
  const cleanId = Math.trunc(animeId);
  const path = 'reviews';
  const q = query(collection(db, path), where('animeId', '==', cleanId), limit(60));
  return onSnapshot(
    q,
    (snapshot) => {
      const list: AnimeReviewItem[] = snapshot.docs.map((d) => {
        const data = d.data() as Record<string, unknown>;
        return {
          id: d.id,
          animeId: Number(data.animeId ?? cleanId),
          authorUid: String(data.authorUid ?? ''),
          authorName: String(data.authorName ?? 'Member'),
          authorPhoto: String(data.authorPhoto ?? ''),
          rating: Number(data.rating ?? 8),
          title: String(data.title ?? ''),
          body: String(data.body ?? ''),
          createdAtMs: timestampToMs(data.createdAt),
          updatedAtMs: timestampToMs(data.updatedAt),
        };
      });
      list.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
      onData(list);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export async function saveAnimeReview(
  user: User,
  payload: { animeId: number; rating: number; title: string; body: string }
): Promise<void> {
  const animeId = Math.trunc(payload.animeId);
  const reviewId = `${animeId}_${user.uid}`;
  const path = `reviews/${reviewId}`;
  const ref = doc(db, 'reviews', reviewId);

  const rating = Math.max(1, Math.min(10, Math.round(payload.rating)));
  const title = sanitizeText(payload.title, 140);
  const body = sanitizeText(payload.body, 3000);
  if (title.length < 3) throw new Error('Review headline must be at least 3 characters.');
  if (body.length < 20) throw new Error('Review must be at least 20 characters.');

  try {
    const existing = await getDoc(ref);
    const authorName = sanitizeText(user.displayName || user.email?.split('@')[0] || 'Member', 80);
    const authorPhoto = sanitizeSafeUrl(user.photoURL, 600);

    if (!existing.exists()) {
      await setDoc(ref, {
        animeId,
        authorUid: user.uid,
        authorName,
        authorPhoto,
        rating,
        title,
        body,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        authorName,
        authorPhoto,
        rating,
        title,
        body,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteAnimeReview(animeId: number, authorUid: string): Promise<void> {
  const reviewId = `${Math.trunc(animeId)}_${authorUid}`;
  const path = `reviews/${reviewId}`;
  try {
    await deleteDoc(doc(db, 'reviews', reviewId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

function mapAnimeEntryDoc(id: string, data: Record<string, unknown>): IndependentAnimeEntry {
  return {
    id,
    slug: String(data.slug ?? id),
    malId: Number(data.malId ?? 0),
    wikidataQid: String(data.wikidataQid ?? ''),
    title: String(data.title ?? ''),
    romajiTitle: String(data.romajiTitle ?? ''),
    nativeTitle: String(data.nativeTitle ?? ''),
    format: String(data.format ?? 'TV') as IndependentAnimeEntry['format'],
    status: String(data.status ?? 'FINISHED') as IndependentAnimeEntry['status'],
    seasonYear: Number(data.seasonYear ?? new Date().getFullYear()),
    episodes: Number(data.episodes ?? 0),
    duration: Number(data.duration ?? 24),
    studios: Array.isArray(data.studios) ? data.studios.map(String) : [],
    genres: Array.isArray(data.genres) ? data.genres.map(String) : [],
    coverImage: String(data.coverImage ?? ''),
    bannerImage: String(data.bannerImage ?? ''),
    officialSiteUrl: String(data.officialSiteUrl ?? ''),
    trailerYoutubeId: String(data.trailerYoutubeId ?? ''),
    editorialSynopsis: String(data.editorialSynopsis ?? ''),
    submittedByUid: String(data.submittedByUid ?? ''),
    approvedByUid: String(data.approvedByUid ?? ''),
    createdAtMs: timestampToMs(data.createdAt),
    updatedAtMs: timestampToMs(data.updatedAt),
  };
}

function mapSubmissionDoc(id: string, data: Record<string, unknown>): CatalogSubmissionItem {
  return {
    id,
    targetEntryId: String(data.targetEntryId ?? ''),
    malId: Number(data.malId ?? 0),
    wikidataQid: String(data.wikidataQid ?? ''),
    title: String(data.title ?? ''),
    romajiTitle: String(data.romajiTitle ?? ''),
    nativeTitle: String(data.nativeTitle ?? ''),
    format: String(data.format ?? 'TV') as CatalogSubmissionItem['format'],
    status: String(data.status ?? 'FINISHED') as CatalogSubmissionItem['status'],
    seasonYear: Number(data.seasonYear ?? new Date().getFullYear()),
    episodes: Number(data.episodes ?? 0),
    duration: Number(data.duration ?? 24),
    studios: Array.isArray(data.studios) ? data.studios.map(String) : [],
    genres: Array.isArray(data.genres) ? data.genres.map(String) : [],
    coverImage: String(data.coverImage ?? ''),
    bannerImage: String(data.bannerImage ?? ''),
    officialSiteUrl: String(data.officialSiteUrl ?? ''),
    trailerYoutubeId: String(data.trailerYoutubeId ?? ''),
    editorialSynopsis: String(data.editorialSynopsis ?? ''),
    submitterUid: String(data.submitterUid ?? ''),
    submitterName: String(data.submitterName ?? 'Member'),
    moderationStatus: String(
      data.moderationStatus ?? 'pending'
    ) as CatalogSubmissionItem['moderationStatus'],
    moderationNote: String(data.moderationNote ?? ''),
    createdAtMs: timestampToMs(data.createdAt),
    updatedAtMs: timestampToMs(data.updatedAt),
  };
}

export function subscribeIndependentCatalog(
  onData: (entries: IndependentAnimeEntry[]) => void
): Unsubscribe {
  const path = 'anime_entries';
  const q = query(collection(db, path), limit(100));
  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs.map((d) =>
        mapAnimeEntryDoc(d.id, d.data() as Record<string, unknown>)
      );
      items.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
      onData(items);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export function subscribeUserSubmissions(
  uid: string,
  onData: (items: CatalogSubmissionItem[]) => void
): Unsubscribe {
  const path = 'submissions';
  const q = query(collection(db, path), where('submitterUid', '==', uid), limit(50));
  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs.map((d) =>
        mapSubmissionDoc(d.id, d.data() as Record<string, unknown>)
      );
      items.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
      onData(items);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export function subscribeAllSubmissionsAdmin(
  onData: (items: CatalogSubmissionItem[]) => void
): Unsubscribe {
  const path = 'submissions';
  const q = query(collection(db, path), limit(80));
  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs.map((d) =>
        mapSubmissionDoc(d.id, d.data() as Record<string, unknown>)
      );
      items.sort((a, b) => {
        if (a.moderationStatus === 'pending' && b.moderationStatus !== 'pending') return -1;
        if (a.moderationStatus !== 'pending' && b.moderationStatus === 'pending') return 1;
        return b.updatedAtMs - a.updatedAtMs;
      });
      onData(items);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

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

export async function submitCatalogEntry(
  user: User,
  input: SubmissionPayloadInput
): Promise<string> {
  const fields = normalizeEntryFields(input);
  const subId = `sub_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const path = `submissions/${subId}`;
  const submitterName = sanitizeText(user.displayName || user.email?.split('@')[0] || 'Member', 80);

  try {
    await setDoc(doc(db, 'submissions', subId), {
      targetEntryId: sanitizeText(input.targetEntryId, 128).replace(/[^a-zA-Z0-9_-]/g, ''),
      ...fields,
      submitterUid: user.uid,
      submitterName,
      moderationStatus: 'pending',
      moderationNote: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return subId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function moderateSubmission(
  adminUser: User,
  submission: CatalogSubmissionItem,
  decision: 'approved' | 'rejected',
  note = ''
): Promise<void> {
  const cleanNote = sanitizeText(note, 500);
  const subRef = doc(db, 'submissions', submission.id);

  if (decision === 'rejected') {
    try {
      await updateDoc(subRef, {
        moderationStatus: 'rejected',
        moderationNote: cleanNote || 'Submission declined by editorial moderator.',
        targetEntryId: submission.targetEntryId || '',
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `submissions/${submission.id}`);
    }
    return;
  }

  const entryId =
    submission.targetEntryId && /^[a-z0-9_-]+$/.test(submission.targetEntryId)
      ? submission.targetEntryId
      : slugifyEntryId(submission.title, submission.malId);

  const entryRef = doc(db, 'anime_entries', entryId);

  try {
    const existingEntry = await getDoc(entryRef);
    const batch = writeBatch(db);

    batch.update(subRef, {
      moderationStatus: 'approved',
      moderationNote: cleanNote || 'Verified and published to EnterXEra catalog.',
      targetEntryId: entryId,
      updatedAt: serverTimestamp(),
    });

    const commonEntryPayload = {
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
      approvedByUid: adminUser.uid,
      updatedAt: serverTimestamp(),
    };

    if (!existingEntry.exists()) {
      batch.set(entryRef, {
        ...commonEntryPayload,
        submittedByUid: submission.submitterUid,
        createdAt: serverTimestamp(),
      });
    } else {
      batch.update(entryRef, commonEntryPayload);
    }

    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `anime_entries/${entryId}`);
  }
}

export async function publishAdminAnimeEntry(
  adminUser: User,
  input: SubmissionPayloadInput,
  existingEntryId?: string
): Promise<string> {
  const fields = normalizeEntryFields(input);
  const entryId =
    existingEntryId && /^[a-z0-9_-]+$/.test(existingEntryId)
      ? existingEntryId
      : slugifyEntryId(fields.title, fields.malId);
  const entryRef = doc(db, 'anime_entries', entryId);

  try {
    const existing = await getDoc(entryRef);
    const payload = {
      slug: entryId,
      ...fields,
      approvedByUid: adminUser.uid,
      updatedAt: serverTimestamp(),
    };

    if (!existing.exists()) {
      await setDoc(entryRef, {
        ...payload,
        submittedByUid: adminUser.uid,
        createdAt: serverTimestamp(),
      });
    } else {
      await updateDoc(entryRef, payload);
    }
    return entryId;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `anime_entries/${entryId}`);
  }
}

export async function deleteAdminAnimeEntry(entryId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'anime_entries', entryId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `anime_entries/${entryId}`);
  }
}
