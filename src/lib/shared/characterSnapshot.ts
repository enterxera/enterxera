import type {
  CharacterDetail,
  CharacterLoreEnrichment,
  CharacterMediaAppearance,
  CharacterVoiceActorEntry,
} from '../../types/anilist';
import type { SnapshotPublicConfig } from './animeSnapshot';

export const CHARACTER_SNAPSHOT_SCHEMA_VERSION = 1;

export interface CharacterSnapshotCompleteness {
  hasDescription: boolean;
  descriptionLength: number;
  hasImage: boolean;
  appearancesCount: number;
  voiceActorsCount: number;
  hasLore: boolean;
  abilitiesCount: number;
  hasQid: boolean;
}

export interface CharacterPageSnapshot {
  schemaVersion: number;
  characterId: number;
  malCharacterId: number | null;
  isComplete: boolean;
  contentHash: string;
  createdAt: string;
  updatedAt: string;
  completeness: CharacterSnapshotCompleteness;
  detail: CharacterDetail;
  lore: CharacterLoreEnrichment | null;
}

export interface CharacterSnapshotSaveResult {
  ok: boolean;
  characterId: number;
  saved: boolean;
  updated: boolean;
  reason: 'created' | 'updated' | 'unchanged' | 'not-upgradable' | 'rate-limited' | 'invalid';
  contentHash: string;
  githubCommitted: boolean;
  localSaved: boolean;
  error?: string;
}

const CHARACTER_COMPLETE_RECHECK_INTERVAL_MS = 14 * 24 * 60 * 60 * 1000;
const CHARACTER_INCOMPLETE_RECHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;

function stripControlChars(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '').trim().slice(0, maxLen);
}

function sanitizeUrlValue(raw: unknown, maxLen = 700): string | null {
  const clean = stripControlChars(raw, maxLen);
  if (!clean) return null;
  if (/^\/api\/(?:img\?url=https%3A%2F%2F|studio-logo\/\d+)/i.test(clean)) {
    return clean;
  }
  try {
    const parsed = new URL(clean);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}

function finiteNumberOrNull(raw: unknown, min = -Infinity, max = Infinity): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return null;
  if (raw < min || raw > max) return null;
  return raw;
}

function sanitizeStringArray(raw: unknown, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const clean = stripControlChars(item, maxLen);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= maxItems) break;
  }
  return out;
}

function sanitizeVoiceActors(raw: unknown): CharacterVoiceActorEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: CharacterVoiceActorEntry[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const id = finiteNumberOrNull(r.id, 1, 50_000_000);
    const name = stripControlChars(r.name, 160);
    if (!id || !name) continue;
    const language = stripControlChars(r.language, 60) || 'Japanese';
    const key = `${Math.trunc(id)}:${language.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      id: Math.trunc(id),
      name,
      nativeName: stripControlChars(r.nativeName, 160) || null,
      language,
      image: sanitizeUrlValue(r.image),
      siteUrl: sanitizeUrlValue(r.siteUrl),
      mediaTitles: sanitizeStringArray(r.mediaTitles, 30, 200),
    });
    if (out.length >= 60) break;
  }
  return out;
}

function sanitizeAppearance(raw: unknown): CharacterMediaAppearance | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const anilistId = finiteNumberOrNull(r.anilistId, 1, 50_000_000);
  const title = stripControlChars(r.title, 300);
  if (!anilistId || !title) return null;
  const malId = finiteNumberOrNull(r.malId, 1, 10_000_000);
  const id = finiteNumberOrNull(r.id, 1, 50_000_000) ?? malId ?? anilistId;
  const type = r.type === 'MANGA' ? 'MANGA' : 'ANIME';

  const vasRaw = Array.isArray(r.voiceActors) ? r.voiceActors : [];
  const voiceActors: CharacterMediaAppearance['voiceActors'] = [];
  for (const va of vasRaw) {
    if (!va || typeof va !== 'object') continue;
    const vr = va as Record<string, unknown>;
    const vaId = finiteNumberOrNull(vr.id, 1, 50_000_000);
    const vaName = stripControlChars(vr.name, 160);
    if (!vaId || !vaName) continue;
    voiceActors.push({
      id: Math.trunc(vaId),
      name: vaName,
      nativeName: stripControlChars(vr.nativeName, 160) || null,
      language: stripControlChars(vr.language, 60) || 'Japanese',
      image: sanitizeUrlValue(vr.image),
      siteUrl: sanitizeUrlValue(vr.siteUrl),
    });
    if (voiceActors.length >= 16) break;
  }

  return {
    id: Math.trunc(id),
    anilistId: Math.trunc(anilistId),
    malId: malId ? Math.trunc(malId) : null,
    type,
    title,
    romajiTitle: stripControlChars(r.romajiTitle, 300) || title,
    nativeTitle: stripControlChars(r.nativeTitle, 300) || null,
    format: stripControlChars(r.format, 40) || null,
    status: stripControlChars(r.status, 40) || null,
    seasonYear: finiteNumberOrNull(r.seasonYear, 1917, 2100),
    averageScore: finiteNumberOrNull(r.averageScore, 0, 100),
    coverImage: sanitizeUrlValue(r.coverImage),
    coverColor: stripControlChars(r.coverColor, 20) || null,
    characterRole: stripControlChars(r.characterRole, 40) || null,
    popularity: finiteNumberOrNull(r.popularity, 0, 100_000_000) ?? 0,
    siteUrl:
      sanitizeUrlValue(r.siteUrl) ||
      `https://anilist.co/${type.toLowerCase()}/${Math.trunc(anilistId)}`,
    voiceActors,
  };
}

function sanitizeAppearanceList(raw: unknown): CharacterMediaAppearance[] {
  if (!Array.isArray(raw)) return [];
  const out: CharacterMediaAppearance[] = [];
  const seen = new Set<number>();
  for (const item of raw) {
    const clean = sanitizeAppearance(item);
    if (!clean || seen.has(clean.anilistId)) continue;
    seen.add(clean.anilistId);
    out.push(clean);
    if (out.length >= 40) break;
  }
  return out;
}

function sanitizeUrlList(raw: unknown, maxItems = 12): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const clean = sanitizeUrlValue(item);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= maxItems) break;
  }
  return out;
}

export function sanitizeCharacterLore(
  raw: unknown,
  fallbackCharacterId: number
): CharacterLoreEnrichment | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const charId = finiteNumberOrNull(r.characterId, 1, 50_000_000) ?? fallbackCharacterId;
  const qidRaw = stripControlChars(r.qid, 32);
  const qid = /^Q\d+$/.test(qidRaw) ? qidRaw : null;
  const malCharacterId = finiteNumberOrNull(r.malCharacterId, 1, 10_000_000);
  const malFavorites = finiteNumberOrNull(r.malFavorites, 0, 10_000_000);

  return {
    characterId: Math.trunc(charId),
    qid,
    malCharacterId: malCharacterId ? Math.trunc(malCharacterId) : null,
    abilities: sanitizeStringArray(r.abilities, 40, 140),
    equipment: sanitizeStringArray(r.equipment, 16, 120),
    occupations: sanitizeStringArray(r.occupations, 15, 100),
    affiliations: sanitizeStringArray(r.affiliations, 20, 140),
    ranks: sanitizeStringArray(r.ranks, 15, 100),
    clans: sanitizeStringArray(r.clans, 10, 120),
    creators: sanitizeStringArray(r.creators, 8, 120),
    mentors: sanitizeStringArray(r.mentors, 12, 120),
    students: sanitizeStringArray(r.students, 12, 120),
    eyeColor: stripControlChars(r.eyeColor, 60) || null,
    hairColor: stripControlChars(r.hairColor, 60) || null,
    height: stripControlChars(r.height, 40) || null,
    weight: stripControlChars(r.weight, 40) || null,
    originPlace: stripControlChars(r.originPlace, 120) || null,
    universe: stripControlChars(r.universe, 140) || null,
    wikipediaTitle: stripControlChars(r.wikipediaTitle, 200) || null,
    malFavorites: malFavorites !== null ? Math.trunc(malFavorites) : null,
    galleryImages: sanitizeUrlList(r.galleryImages, 10),
  };
}

export function sanitizeCharacterDetail(
  raw: unknown,
  fallbackCharacterId: number
): CharacterDetail | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const id = finiteNumberOrNull(r.id, 1, 50_000_000) ?? fallbackCharacterId;
  const name = stripControlChars(r.name, 200);
  if (!id || !name) return null;

  const animeAppearances = sanitizeAppearanceList(r.animeAppearances);
  const mangaAppearances = sanitizeAppearanceList(r.mangaAppearances);
  const flagshipRaw = r.flagshipMedia ? sanitizeAppearance(r.flagshipMedia) : null;
  const flagshipMedia =
    flagshipRaw ??
    animeAppearances.find((a) => a.malId !== null) ??
    animeAppearances[0] ??
    mangaAppearances[0] ??
    null;

  const dobRaw = r.dateOfBirth as Record<string, unknown> | null | undefined;
  let dateOfBirth: CharacterDetail['dateOfBirth'] = null;
  if (dobRaw && typeof dobRaw === 'object') {
    const year = finiteNumberOrNull(dobRaw.year, 1, 3000);
    const month = finiteNumberOrNull(dobRaw.month, 1, 12);
    const day = finiteNumberOrNull(dobRaw.day, 1, 31);
    if (year !== null || month !== null || day !== null) {
      dateOfBirth = {
        year: year ? Math.trunc(year) : null,
        month: month ? Math.trunc(month) : null,
        day: day ? Math.trunc(day) : null,
      };
    }
  }

  return {
    id: Math.trunc(id),
    name,
    nativeName: stripControlChars(r.nativeName, 200) || null,
    alternativeNames: sanitizeStringArray(r.alternativeNames, 20, 140),
    spoilerAliases: sanitizeStringArray(r.spoilerAliases, 20, 140),
    image: sanitizeUrlValue(r.image),
    imageMedium: sanitizeUrlValue(r.imageMedium),
    description: stripControlChars(r.description, 24000),
    gender: stripControlChars(r.gender, 40) || null,
    age: stripControlChars(r.age, 80) || null,
    bloodType: stripControlChars(r.bloodType, 20) || null,
    dateOfBirth,
    favourites: Math.trunc(finiteNumberOrNull(r.favourites, 0, 100_000_000) ?? 0),
    siteUrl: sanitizeUrlValue(r.siteUrl) || `https://anilist.co/character/${Math.trunc(id)}`,
    animeAppearances,
    mangaAppearances,
    voiceActors: sanitizeVoiceActors(r.voiceActors),
    flagshipMedia,
  };
}

function stableFnv1aHash(text: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= (ch << 1) ^ (i & 0xff);
    h2 = Math.imul(h2, 0x01000193);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

export function computeCharacterCompleteness(
  detail: CharacterDetail,
  lore: CharacterLoreEnrichment | null
): CharacterSnapshotCompleteness {
  const cleanDesc = (detail.description || '').trim();
  return {
    hasDescription: cleanDesc.length > 0,
    descriptionLength: cleanDesc.length,
    hasImage: Boolean(detail.image || detail.imageMedium),
    appearancesCount: detail.animeAppearances.length + detail.mangaAppearances.length,
    voiceActorsCount: detail.voiceActors.length,
    hasLore: Boolean(lore),
    abilitiesCount: lore?.abilities.length ?? 0,
    hasQid: Boolean(lore?.qid),
  };
}

export function computeCharacterSnapshotHash(
  payload: Omit<CharacterPageSnapshot, 'contentHash' | 'createdAt' | 'updatedAt'>
): string {
  const stable = JSON.stringify({
    schemaVersion: payload.schemaVersion,
    characterId: payload.characterId,
    malCharacterId: payload.malCharacterId,
    isComplete: payload.isComplete,
    completeness: payload.completeness,
    detail: payload.detail,
    lore: payload.lore,
  });
  return stableFnv1aHash(stable);
}

export function buildCharacterSnapshot(input: {
  characterId: number;
  detail: CharacterDetail;
  lore?: CharacterLoreEnrichment | null;
  isComplete?: boolean;
  createdAt?: string;
  updatedAt?: string;
}): CharacterPageSnapshot {
  const nowIso = new Date().toISOString();
  const lore = input.lore ?? null;
  const completeness = computeCharacterCompleteness(input.detail, lore);
  const base: Omit<CharacterPageSnapshot, 'contentHash'> = {
    schemaVersion: CHARACTER_SNAPSHOT_SCHEMA_VERSION,
    characterId: input.characterId,
    malCharacterId: lore?.malCharacterId ?? null,
    isComplete: input.isComplete ?? Boolean(lore),
    createdAt: input.createdAt || nowIso,
    updatedAt: input.updatedAt || nowIso,
    completeness,
    detail: input.detail,
    lore,
  };

  return {
    ...base,
    contentHash: computeCharacterSnapshotHash(base),
  };
}

export function sanitizeCharacterSnapshotPayload(raw: unknown): CharacterPageSnapshot | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const detailRaw = obj.detail as Record<string, unknown> | undefined;
  const characterId = Math.trunc(Number(obj.characterId ?? detailRaw?.id ?? 0));
  if (!Number.isInteger(characterId) || characterId <= 0 || characterId > 50_000_000) {
    return null;
  }

  const detail = sanitizeCharacterDetail(detailRaw, characterId);
  if (!detail) return null;

  const lore = obj.lore ? sanitizeCharacterLore(obj.lore, characterId) : null;

  const createdIso =
    typeof obj.createdAt === 'string' && Number.isFinite(Date.parse(obj.createdAt))
      ? new Date(Date.parse(obj.createdAt)).toISOString()
      : new Date().toISOString();
  const updatedIso =
    typeof obj.updatedAt === 'string' && Number.isFinite(Date.parse(obj.updatedAt))
      ? new Date(Date.parse(obj.updatedAt)).toISOString()
      : new Date().toISOString();

  return buildCharacterSnapshot({
    characterId,
    detail,
    lore,
    isComplete: obj.isComplete !== undefined ? Boolean(obj.isComplete) : Boolean(lore),
    createdAt: createdIso,
    updatedAt: updatedIso,
  });
}

function mergeStringLists(primary: string[], secondary: string[], maxLen: number): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of [...primary, ...secondary]) {
    const key = item.trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(item.trim());
    if (out.length >= maxLen) break;
  }
  return out;
}

export function mergeCharacterSnapshots(
  existing: CharacterPageSnapshot | null,
  incoming: CharacterPageSnapshot
): CharacterPageSnapshot {
  if (!existing) return incoming;

  const existingDesc = (existing.detail.description || '').trim();
  const incomingDesc = (incoming.detail.description || '').trim();

  const mergedDetail: CharacterDetail = {
    ...incoming.detail,
    nativeName: incoming.detail.nativeName || existing.detail.nativeName || null,
    alternativeNames: mergeStringLists(
      incoming.detail.alternativeNames,
      existing.detail.alternativeNames,
      20
    ),
    spoilerAliases: mergeStringLists(
      incoming.detail.spoilerAliases,
      existing.detail.spoilerAliases,
      20
    ),
    image: incoming.detail.image || existing.detail.image || null,
    imageMedium: incoming.detail.imageMedium || existing.detail.imageMedium || null,
    description:
      incomingDesc.length >= existingDesc.length ? incoming.detail.description : existing.detail.description,
    gender: incoming.detail.gender || existing.detail.gender || null,
    age: incoming.detail.age || existing.detail.age || null,
    bloodType: incoming.detail.bloodType || existing.detail.bloodType || null,
    dateOfBirth: incoming.detail.dateOfBirth || existing.detail.dateOfBirth || null,
    favourites: Math.max(incoming.detail.favourites, existing.detail.favourites),
    animeAppearances:
      incoming.detail.animeAppearances.length >= existing.detail.animeAppearances.length
        ? incoming.detail.animeAppearances
        : existing.detail.animeAppearances,
    mangaAppearances:
      incoming.detail.mangaAppearances.length >= existing.detail.mangaAppearances.length
        ? incoming.detail.mangaAppearances
        : existing.detail.mangaAppearances,
    voiceActors:
      incoming.detail.voiceActors.length >= existing.detail.voiceActors.length
        ? incoming.detail.voiceActors
        : existing.detail.voiceActors,
    flagshipMedia: incoming.detail.flagshipMedia || existing.detail.flagshipMedia || null,
  };

  let mergedLore: CharacterLoreEnrichment | null = incoming.lore ?? existing.lore;
  if (existing.lore && incoming.lore) {
    const prev = existing.lore;
    const next = incoming.lore;
    mergedLore = {
      characterId: incoming.characterId,
      qid: next.qid || prev.qid || null,
      malCharacterId: next.malCharacterId ?? prev.malCharacterId ?? null,
      abilities: mergeStringLists(next.abilities, prev.abilities, 40),
      equipment: mergeStringLists(next.equipment ?? [], prev.equipment ?? [], 16),
      occupations: mergeStringLists(next.occupations, prev.occupations, 15),
      affiliations: mergeStringLists(next.affiliations, prev.affiliations, 20),
      ranks: mergeStringLists(next.ranks, prev.ranks, 15),
      clans: mergeStringLists(next.clans, prev.clans, 10),
      creators: mergeStringLists(next.creators, prev.creators, 8),
      mentors: mergeStringLists(next.mentors, prev.mentors, 12),
      students: mergeStringLists(next.students, prev.students, 12),
      eyeColor: next.eyeColor || prev.eyeColor || null,
      hairColor: next.hairColor || prev.hairColor || null,
      height: next.height || prev.height || null,
      weight: next.weight || prev.weight || null,
      originPlace: next.originPlace || prev.originPlace || null,
      universe: next.universe || prev.universe || null,
      wikipediaTitle: next.wikipediaTitle || prev.wikipediaTitle || null,
      malFavorites:
        next.malFavorites !== null && prev.malFavorites !== null
          ? Math.max(next.malFavorites, prev.malFavorites)
          : next.malFavorites ?? prev.malFavorites ?? null,
      galleryImages: mergeStringLists(next.galleryImages ?? [], prev.galleryImages ?? [], 10),
    };
  }

  return buildCharacterSnapshot({
    characterId: incoming.characterId,
    detail: mergedDetail,
    lore: mergedLore,
    isComplete: existing.isComplete || incoming.isComplete || Boolean(mergedLore),
    createdAt: existing.createdAt,
    updatedAt: new Date().toISOString(),
  });
}

export function shouldUpgradeCharacterSnapshot(
  existing: CharacterPageSnapshot | null,
  candidate: CharacterPageSnapshot
): {
  shouldSave: boolean;
  reason: CharacterSnapshotSaveResult['reason'];
  isUpgrade: boolean;
} {
  if (!existing) {
    return { shouldSave: true, reason: 'created', isUpgrade: true };
  }

  if (existing.contentHash === candidate.contentHash) {
    return { shouldSave: false, reason: 'unchanged', isUpgrade: false };
  }

  const prev = existing.completeness;
  const next = candidate.completeness;

  if (prev.hasLore && !next.hasLore) {
    return { shouldSave: false, reason: 'not-upgradable', isUpgrade: false };
  }
  if (prev.abilitiesCount > next.abilitiesCount) {
    return { shouldSave: false, reason: 'not-upgradable', isUpgrade: false };
  }
  if (prev.descriptionLength > 0 && next.descriptionLength === 0) {
    return { shouldSave: false, reason: 'not-upgradable', isUpgrade: false };
  }
  if (prev.appearancesCount > next.appearancesCount) {
    return { shouldSave: false, reason: 'not-upgradable', isUpgrade: false };
  }

  return { shouldSave: true, reason: 'updated', isUpgrade: true };
}

export function shouldCheckCharacterSnapshotFreshness(
  snapshot: CharacterPageSnapshot,
  nowMs = Date.now()
): boolean {
  if (snapshot.schemaVersion < CHARACTER_SNAPSHOT_SCHEMA_VERSION) {
    return true;
  }

  const updatedMs = Date.parse(snapshot.updatedAt);
  const ageMs = Number.isFinite(updatedMs) ? Math.max(0, nowMs - updatedMs) : Infinity;

  if (!snapshot.isComplete || !snapshot.completeness.hasLore) {
    return ageMs >= CHARACTER_INCOMPLETE_RECHECK_INTERVAL_MS;
  }

  // Upgrade older v1 character snapshots once when equipment/galleryImages aren't indexed yet
  if (
    snapshot.lore &&
    (!Array.isArray((snapshot.lore as unknown as Record<string, unknown>).equipment) ||
      !Array.isArray((snapshot.lore as unknown as Record<string, unknown>).galleryImages))
  ) {
    return true;
  }

  return ageMs >= CHARACTER_COMPLETE_RECHECK_INTERVAL_MS;
}

export function buildPublicCharacterSnapshotUrl(
  config: SnapshotPublicConfig | null | undefined,
  characterId: number
): string | null {
  if (!config?.publicCharacterReadBaseUrl) return null;
  const cleanBase = config.publicCharacterReadBaseUrl.replace(/\/+$/, '');
  return `${cleanBase}/${characterId}.json`;
}
