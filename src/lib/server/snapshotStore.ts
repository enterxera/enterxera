import {
  mergeAnimeSnapshots,
  sanitizeSnapshotPayload,
  shouldUpgradeSnapshot,
  type AnimePageSnapshot,
  type SnapshotPublicConfig,
  type SnapshotSaveResult,
} from '../shared/animeSnapshot';
import {
  mergeCharacterSnapshots,
  sanitizeCharacterSnapshotPayload,
  shouldUpgradeCharacterSnapshot,
  type CharacterPageSnapshot,
  type CharacterSnapshotSaveResult,
} from '../shared/characterSnapshot';
import type { D1DatabaseLike, R2BucketLike } from './cfTypes';

export interface SnapshotEnv {
  GITHUB_DATA_REPO?: string;
  GITHUB_DATA_BRANCH?: string;
  GITHUB_DATA_TOKEN?: string;
  GITHUB_DATA_PATH_PREFIX?: string;
  PUBLIC_GITHUB_DATA_REPO?: string;
  PUBLIC_GITHUB_DATA_BRANCH?: string;
  PUBLIC_GITHUB_DATA_PATH_PREFIX?: string;
  PUBLIC_GITHUB_DATA_URL?: string;
  DB?: D1DatabaseLike;
  MEDIA_BUCKET?: R2BucketLike;
}

interface ResolvedGithubConfig {
  repo: string | null;
  branch: string;
  pathPrefix: string;
  token: string | null;
  publicReadBaseUrl: string | null;
}

const MEMORY_SNAPSHOT_LIMIT = 400;
const memorySnapshots = new Map<number, { snapshot: AnimePageSnapshot; cachedAt: number }>();
const writeQueueByMalId = new Map<number, Promise<void>>();
const MEMORY_READ_TTL_MS = 10 * 60 * 1000;

function isNodeRuntime(): boolean {
  const proc = (globalThis as { process?: { versions?: { node?: string } } }).process;
  return Boolean(proc?.versions?.node);
}

function readEnvVal(env: SnapshotEnv, key: keyof SnapshotEnv): string {
  const fromArg = env[key];
  if (typeof fromArg === 'string' && fromArg.trim()) return fromArg.trim();
  const procEnv = (globalThis as { process?: { env?: Record<string, string | undefined> } })
    .process?.env;
  const fromProc = procEnv?.[key as string];
  return typeof fromProc === 'string' && fromProc.trim() ? fromProc.trim() : '';
}

function validateRepoSlug(raw: string): string | null {
  const clean = raw.trim().replace(/^\/+|\/+$/g, '');
  if (!clean) return null;
  if (!/^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+$/.test(clean) || clean.includes('..')) {
    return null;
  }
  return clean;
}

function validateGitRefOrPath(raw: string, fallback: string): string {
  const clean = raw.trim().replace(/^\/+|\/+$/g, '');
  if (!clean) return fallback;
  if (!/^[a-zA-Z0-9._/-]+$/.test(clean) || clean.includes('..') || clean.includes('//')) {
    return fallback;
  }
  return clean;
}

function validatePublicBaseUrl(raw: string): string | null {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host.endsWith('.local') ||
      host.endsWith('.internal')
    ) {
      return null;
    }
    return parsed.toString().replace(/\/+$/, '');
  } catch {
    return null;
  }
}

function resolveGithubConfig(env: SnapshotEnv): ResolvedGithubConfig {
  const rawRepo =
    readEnvVal(env, 'GITHUB_DATA_REPO') || readEnvVal(env, 'PUBLIC_GITHUB_DATA_REPO');
  const repo = validateRepoSlug(rawRepo);
  const branch = validateGitRefOrPath(
    readEnvVal(env, 'GITHUB_DATA_BRANCH') || readEnvVal(env, 'PUBLIC_GITHUB_DATA_BRANCH'),
    'main'
  );
  const pathPrefix = validateGitRefOrPath(
    readEnvVal(env, 'GITHUB_DATA_PATH_PREFIX') ||
      readEnvVal(env, 'PUBLIC_GITHUB_DATA_PATH_PREFIX'),
    'anime'
  );
  const token = readEnvVal(env, 'GITHUB_DATA_TOKEN') || null;
  const customBase = validatePublicBaseUrl(readEnvVal(env, 'PUBLIC_GITHUB_DATA_URL'));
  const derivedRawBase = repo
    ? `https://raw.githubusercontent.com/${repo}/${branch}/${pathPrefix}`
    : null;

  return {
    repo,
    branch,
    pathPrefix,
    token,
    publicReadBaseUrl: customBase || derivedRawBase,
  };
}

function deriveCharacterReadBaseUrl(cfg: ResolvedGithubConfig): string | null {
  if (cfg.repo) {
    return `https://raw.githubusercontent.com/${cfg.repo}/${cfg.branch}/characters`;
  }
  if (cfg.publicReadBaseUrl) {
    if (/\/anime$/i.test(cfg.publicReadBaseUrl)) {
      return cfg.publicReadBaseUrl.replace(/\/anime$/i, '/characters');
    }
    return `${cfg.publicReadBaseUrl}/characters`;
  }
  return null;
}

export function getSnapshotPublicConfig(env: SnapshotEnv = {}): SnapshotPublicConfig {
  const cfg = resolveGithubConfig(env);
  const nodeAvailable = isNodeRuntime();
  return {
    enabled: true,
    publicReadBaseUrl: cfg.publicReadBaseUrl,
    publicCharacterReadBaseUrl: deriveCharacterReadBaseUrl(cfg),
    repo: cfg.repo,
    branch: cfg.branch,
    pathPrefix: cfg.pathPrefix,
    autoSaveSupported: Boolean((cfg.repo && cfg.token) || nodeAvailable),
    githubWriteConfigured: Boolean(cfg.repo && cfg.token),
  };
}

function getMemorySnapshot(malId: number): AnimePageSnapshot | null {
  const entry = memorySnapshots.get(malId);
  if (!entry) return null;
  if (Date.now() - entry.cachedAt > MEMORY_READ_TTL_MS) {
    memorySnapshots.delete(malId);
    return null;
  }
  return entry.snapshot;
}

function setMemorySnapshot(snapshot: AnimePageSnapshot): void {
  if (memorySnapshots.has(snapshot.malId)) {
    memorySnapshots.delete(snapshot.malId);
  } else if (memorySnapshots.size >= MEMORY_SNAPSHOT_LIMIT) {
    const oldest = memorySnapshots.keys().next().value;
    if (oldest !== undefined) memorySnapshots.delete(oldest);
  }
  memorySnapshots.set(snapshot.malId, { snapshot, cachedAt: Date.now() });
}

function utf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function base64ToUtf8(b64: string): string {
  const clean = b64.replace(/\s+/g, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

async function getNodeSnapshotDir() {
  const fs = await import('node:fs/promises');
  const path = await import('node:path');
  const dir = path.resolve(process.cwd(), '.data', 'anime-snapshots');
  await fs.mkdir(dir, { recursive: true });
  return { fs, path, dir };
}

async function readLocalDiskSnapshot(malId: number): Promise<AnimePageSnapshot | null> {
  if (!isNodeRuntime()) return null;
  if (!Number.isInteger(malId) || malId <= 0 || malId > 10_000_000) return null;

  try {
    const { fs, path, dir } = await getNodeSnapshotDir();
    const targetPath = path.resolve(dir, `${malId}.json`);
    if (!targetPath.startsWith(dir + path.sep)) return null;
    const raw = await fs.readFile(targetPath, 'utf-8');
    return sanitizeSnapshotPayload(JSON.parse(raw));
  } catch {
    return null;
  }
}

async function writeLocalDiskSnapshot(snapshot: AnimePageSnapshot): Promise<boolean> {
  if (!isNodeRuntime()) return false;
  if (!Number.isInteger(snapshot.malId) || snapshot.malId <= 0 || snapshot.malId > 10_000_000) {
    return false;
  }

  try {
    const { fs, path, dir } = await getNodeSnapshotDir();
    const targetPath = path.resolve(dir, `${snapshot.malId}.json`);
    if (!targetPath.startsWith(dir + path.sep)) return false;
    const tmpPath = path.resolve(dir, `${snapshot.malId}.${Date.now()}.tmp`);
    if (!tmpPath.startsWith(dir + path.sep)) return false;
    await fs.writeFile(tmpPath, JSON.stringify(snapshot, null, 2), 'utf-8');
    await fs.rename(tmpPath, targetPath);
    return true;
  } catch {
    return false;
  }
}

interface GithubFileLookup {
  sha: string | null;
  snapshot: AnimePageSnapshot | null;
}

async function readGithubSnapshotViaApi(
  cfg: ResolvedGithubConfig,
  malId: number
): Promise<GithubFileLookup> {
  if (!cfg.repo) return { sha: null, snapshot: null };

  const filePath = `${cfg.pathPrefix}/${malId}.json`;
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'EnterXEra-Anime-Snapshot-Sync/1.0',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (cfg.token) {
    headers['Authorization'] = `Bearer ${cfg.token}`;
  }

  try {
    const res = await fetch(
      `https://api.github.com/repos/${cfg.repo}/contents/${filePath}?ref=${encodeURIComponent(cfg.branch)}`,
      {
        headers,
        signal: AbortSignal.timeout(6000),
      }
    );
    if (res.status === 404) {
      return { sha: null, snapshot: null };
    }
    if (!res.ok) {
      return { sha: null, snapshot: null };
    }
    const meta = (await res.json()) as {
      sha?: string;
      content?: string;
      encoding?: string;
      download_url?: string | null;
    };
    const sha = typeof meta.sha === 'string' ? meta.sha : null;

    if (typeof meta.content === 'string' && meta.encoding === 'base64') {
      try {
        const decoded = base64ToUtf8(meta.content);
        return { sha, snapshot: sanitizeSnapshotPayload(JSON.parse(decoded)) };
      } catch {
        // Fall through to download_url
      }
    }

    if (meta.download_url && /^https:\/\/raw\.githubusercontent\.com\//i.test(meta.download_url)) {
      const rawRes = await fetch(meta.download_url, { signal: AbortSignal.timeout(9000) });
      if (rawRes.ok) {
        return { sha, snapshot: sanitizeSnapshotPayload(await rawRes.json()) };
      }
    }

    return { sha, snapshot: null };
  } catch {
    return { sha: null, snapshot: null };
  }
}

async function readGithubSnapshotRaw(
  cfg: ResolvedGithubConfig,
  malId: number
): Promise<AnimePageSnapshot | null> {
  if (!cfg.publicReadBaseUrl) return null;
  const rawUrl = `${cfg.publicReadBaseUrl}/${malId}.json`;
  try {
    const res = await fetch(rawUrl, { signal: AbortSignal.timeout(4500) });
    if (!res.ok) return null;
    const parsed = await res.json();
    return sanitizeSnapshotPayload(parsed);
  } catch {
    return null;
  }
}

async function commitSnapshotToGithub(
  cfg: ResolvedGithubConfig,
  snapshot: AnimePageSnapshot,
  existingSha: string | null,
  action: 'add' | 'update'
): Promise<boolean> {
  if (!cfg.repo || !cfg.token) return false;
  const filePath = `${cfg.pathPrefix}/${snapshot.malId}.json`;
  const endpoint = `https://api.github.com/repos/${cfg.repo}/contents/${filePath}`;

  const headers = {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${cfg.token}`,
    'Content-Type': 'application/json',
    'User-Agent': 'EnterXEra-Anime-Snapshot-Sync/1.0',
    'X-GitHub-Api-Version': '2022-11-28',
  };

  const payloadStr = JSON.stringify(snapshot, null, 2);
  const bodyObj: Record<string, unknown> = {
    message: `chore(snapshot): ${action} anime/${snapshot.malId}.json (${snapshot.detail.title.slice(0, 60)}) [skip ci]`,
    content: utf8ToBase64(payloadStr),
    branch: cfg.branch,
  };
  if (existingSha) {
    bodyObj.sha = existingSha;
  }

  const res = await fetch(endpoint, {
    method: 'PUT',
    headers,
    body: JSON.stringify(bodyObj),
    signal: AbortSignal.timeout(9000),
  });

  if (res.ok) {
    return true;
  }

  // Handle concurrent commit SHA conflict once by re-fetching latest SHA & merging
  if (res.status === 409 || res.status === 422) {
    const latest = await readGithubSnapshotViaApi(cfg, snapshot.malId);
    if (!latest.sha) return false;
    const reMerged = latest.snapshot
      ? mergeAnimeSnapshots(latest.snapshot, snapshot)
      : snapshot;
    const check = shouldUpgradeSnapshot(latest.snapshot, reMerged);
    if (!check.shouldSave) return false;

    const retryBody = {
      message: `chore(snapshot): update anime/${snapshot.malId}.json (${reMerged.detail.title.slice(0, 60)}) [skip ci]`,
      content: utf8ToBase64(JSON.stringify(reMerged, null, 2)),
      branch: cfg.branch,
      sha: latest.sha,
    };
    const retryRes = await fetch(endpoint, {
      method: 'PUT',
      headers,
      body: JSON.stringify(retryBody),
      signal: AbortSignal.timeout(9000),
    });
    if (retryRes.ok) {
      setMemorySnapshot(reMerged);
      await writeLocalDiskSnapshot(reMerged);
      return true;
    }
  }

  return false;
}

export async function readSnapshotForServer(
  env: SnapshotEnv,
  malId: number
): Promise<{ snapshot: AnimePageSnapshot; source: 'memory' | 'local' | 'github' } | null> {
  if (!Number.isInteger(malId) || malId <= 0 || malId > 10_000_000) return null;

  const mem = getMemorySnapshot(malId);
  if (mem) {
    return { snapshot: mem, source: 'memory' };
  }

  const disk = await readLocalDiskSnapshot(malId);
  if (disk) {
    setMemorySnapshot(disk);
    return { snapshot: disk, source: 'local' };
  }

  const cfg = resolveGithubConfig(env);
  const rawHit = await readGithubSnapshotRaw(cfg, malId);
  if (rawHit) {
    setMemorySnapshot(rawHit);
    return { snapshot: rawHit, source: 'github' };
  }

  if (cfg.repo && cfg.token) {
    const apiHit = await readGithubSnapshotViaApi(cfg, malId);
    if (apiHit.snapshot) {
      setMemorySnapshot(apiHit.snapshot);
      return { snapshot: apiHit.snapshot, source: 'github' };
    }
  }

  return null;
}

async function runSerializedForMalId<T>(malId: number, task: () => Promise<T>): Promise<T> {
  const prev = writeQueueByMalId.get(malId) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  writeQueueByMalId.set(malId, gate);

  try {
    await prev.catch(() => undefined);
    return await task();
  } finally {
    release();
    if (writeQueueByMalId.get(malId) === gate) {
      writeQueueByMalId.delete(malId);
    }
  }
}

export async function saveSnapshotIfChanged(
  env: SnapshotEnv,
  rawPayload: unknown
): Promise<SnapshotSaveResult> {
  const incoming = sanitizeSnapshotPayload(rawPayload);
  if (!incoming) {
    return {
      ok: false,
      malId: 0,
      saved: false,
      updated: false,
      reason: 'invalid',
      contentHash: '',
      githubCommitted: false,
      localSaved: false,
      error: 'Invalid anime snapshot payload',
    };
  }

  return runSerializedForMalId(incoming.malId, async () => {
    const cfg = resolveGithubConfig(env);

    // Load current persisted snapshot (local disk + memory + GitHub if configured)
    let existing: AnimePageSnapshot | null =
      getMemorySnapshot(incoming.malId) ?? (await readLocalDiskSnapshot(incoming.malId));
    let remoteSha: string | null = null;

    if (cfg.repo && cfg.token) {
      const gh = await readGithubSnapshotViaApi(cfg, incoming.malId);
      remoteSha = gh.sha;
      if (gh.snapshot) {
        existing = existing ? mergeAnimeSnapshots(existing, gh.snapshot) : gh.snapshot;
      }
    } else if (!existing && cfg.publicReadBaseUrl) {
      existing = await readGithubSnapshotRaw(cfg, incoming.malId);
    }

    const candidate = mergeAnimeSnapshots(existing, incoming);
    const diff = shouldUpgradeSnapshot(existing, candidate);

    if (!diff.shouldSave) {
      if (existing) {
        setMemorySnapshot(existing);
      }
      return {
        ok: true,
        malId: candidate.malId,
        saved: false,
        updated: false,
        reason: diff.reason,
        contentHash: existing?.contentHash ?? candidate.contentHash,
        githubCommitted: false,
        localSaved: false,
      };
    }

    const localSaved = await writeLocalDiskSnapshot(candidate);
    let githubCommitted = false;
    if (cfg.repo && cfg.token) {
      githubCommitted = await commitSnapshotToGithub(
        cfg,
        candidate,
        remoteSha,
        existing ? 'update' : 'add'
      );
    }

    if (localSaved || githubCommitted) {
      setMemorySnapshot(candidate);
    }

    return {
      ok: true,
      malId: candidate.malId,
      saved: localSaved || githubCommitted,
      updated: Boolean(existing),
      reason: diff.reason,
      contentHash: candidate.contentHash,
      githubCommitted,
      localSaved,
    };
  });
}

export async function getSnapshotServerStatus(env: SnapshotEnv = {}) {
  const cfg = resolveGithubConfig(env);
  let localCount = 0;
  if (isNodeRuntime()) {
    try {
      const { fs, dir } = await getNodeSnapshotDir();
      const files = await fs.readdir(dir);
      localCount = files.filter((f) => /^\d+\.json$/.test(f)).length;
    } catch {
      localCount = 0;
    }
  }

  return {
    publicReadBaseUrl: cfg.publicReadBaseUrl,
    publicCharacterReadBaseUrl: deriveCharacterReadBaseUrl(cfg),
    githubRepo: cfg.repo,
    githubBranch: cfg.branch,
    githubPathPrefix: cfg.pathPrefix,
    githubWriteConfigured: Boolean(cfg.repo && cfg.token),
    localCacheAvailable: isNodeRuntime(),
    localSnapshotCount: localCount,
    memorySnapshotCount: memorySnapshots.size,
  };
}

// ---------------------------------------------------------------------------
// Character Snapshot Storage (characters/${characterId}.json in same repo + .data)
// ---------------------------------------------------------------------------

const memoryCharacterSnapshots = new Map<
  number,
  { snapshot: CharacterPageSnapshot; cachedAt: number }
>();
const writeQueueByCharacterId = new Map<number, Promise<void>>();

function getMemoryCharacterSnapshot(characterId: number): CharacterPageSnapshot | null {
  const entry = memoryCharacterSnapshots.get(characterId);
  if (!entry) return null;
  if (Date.now() - entry.cachedAt > MEMORY_READ_TTL_MS) {
    memoryCharacterSnapshots.delete(characterId);
    return null;
  }
  return entry.snapshot;
}

function setMemoryCharacterSnapshot(snapshot: CharacterPageSnapshot): void {
  if (memoryCharacterSnapshots.has(snapshot.characterId)) {
    memoryCharacterSnapshots.delete(snapshot.characterId);
  } else if (memoryCharacterSnapshots.size >= MEMORY_SNAPSHOT_LIMIT) {
    const oldest = memoryCharacterSnapshots.keys().next().value;
    if (oldest !== undefined) memoryCharacterSnapshots.delete(oldest);
  }
  memoryCharacterSnapshots.set(snapshot.characterId, {
    snapshot,
    cachedAt: Date.now(),
  });
}

async function getNodeCharacterSnapshotDir() {
  const fs = await import('node:fs/promises');
  const path = await import('node:path');
  const dir = path.resolve(process.cwd(), '.data', 'character-snapshots');
  await fs.mkdir(dir, { recursive: true });
  return { fs, path, dir };
}

async function readLocalDiskCharacterSnapshot(
  characterId: number
): Promise<CharacterPageSnapshot | null> {
  if (!isNodeRuntime()) return null;
  if (!Number.isInteger(characterId) || characterId <= 0 || characterId > 50_000_000) {
    return null;
  }

  try {
    const { fs, path, dir } = await getNodeCharacterSnapshotDir();
    const targetPath = path.resolve(dir, `${characterId}.json`);
    if (!targetPath.startsWith(dir + path.sep)) return null;
    const raw = await fs.readFile(targetPath, 'utf-8');
    return sanitizeCharacterSnapshotPayload(JSON.parse(raw));
  } catch {
    return null;
  }
}

async function writeLocalDiskCharacterSnapshot(
  snapshot: CharacterPageSnapshot
): Promise<boolean> {
  if (!isNodeRuntime()) return false;
  if (
    !Number.isInteger(snapshot.characterId) ||
    snapshot.characterId <= 0 ||
    snapshot.characterId > 50_000_000
  ) {
    return false;
  }

  try {
    const { fs, path, dir } = await getNodeCharacterSnapshotDir();
    const targetPath = path.resolve(dir, `${snapshot.characterId}.json`);
    if (!targetPath.startsWith(dir + path.sep)) return false;
    const tmpPath = path.resolve(dir, `${snapshot.characterId}.${Date.now()}.tmp`);
    if (!tmpPath.startsWith(dir + path.sep)) return false;
    await fs.writeFile(tmpPath, JSON.stringify(snapshot, null, 2), 'utf-8');
    await fs.rename(tmpPath, targetPath);
    return true;
  } catch {
    return false;
  }
}

async function readGithubCharacterSnapshotViaApi(
  cfg: ResolvedGithubConfig,
  characterId: number
): Promise<{ sha: string | null; snapshot: CharacterPageSnapshot | null }> {
  if (!cfg.repo) return { sha: null, snapshot: null };

  const filePath = `characters/${characterId}.json`;
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'EnterXEra-Anime-Snapshot-Sync/1.0',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (cfg.token) {
    headers['Authorization'] = `Bearer ${cfg.token}`;
  }

  try {
    const res = await fetch(
      `https://api.github.com/repos/${cfg.repo}/contents/${filePath}?ref=${encodeURIComponent(cfg.branch)}`,
      {
        headers,
        signal: AbortSignal.timeout(6000),
      }
    );
    if (!res.ok) return { sha: null, snapshot: null };

    const meta = (await res.json()) as {
      sha?: string;
      content?: string;
      encoding?: string;
      download_url?: string | null;
    };
    const sha = typeof meta.sha === 'string' ? meta.sha : null;

    if (typeof meta.content === 'string' && meta.encoding === 'base64') {
      try {
        const decoded = base64ToUtf8(meta.content);
        return { sha, snapshot: sanitizeCharacterSnapshotPayload(JSON.parse(decoded)) };
      } catch {
        // Fall through to download_url
      }
    }

    if (meta.download_url && /^https:\/\/raw\.githubusercontent\.com\//i.test(meta.download_url)) {
      const rawRes = await fetch(meta.download_url, { signal: AbortSignal.timeout(9000) });
      if (rawRes.ok) {
        return { sha, snapshot: sanitizeCharacterSnapshotPayload(await rawRes.json()) };
      }
    }

    return { sha, snapshot: null };
  } catch {
    return { sha: null, snapshot: null };
  }
}

async function readGithubCharacterSnapshotRaw(
  cfg: ResolvedGithubConfig,
  characterId: number
): Promise<CharacterPageSnapshot | null> {
  const baseUrl = deriveCharacterReadBaseUrl(cfg);
  if (!baseUrl) return null;
  try {
    const res = await fetch(`${baseUrl}/${characterId}.json`, {
      signal: AbortSignal.timeout(4500),
    });
    if (!res.ok) return null;
    return sanitizeCharacterSnapshotPayload(await res.json());
  } catch {
    return null;
  }
}

async function commitCharacterSnapshotToGithub(
  cfg: ResolvedGithubConfig,
  snapshot: CharacterPageSnapshot,
  existingSha: string | null,
  action: 'add' | 'update'
): Promise<boolean> {
  if (!cfg.repo || !cfg.token) return false;
  const filePath = `characters/${snapshot.characterId}.json`;
  const endpoint = `https://api.github.com/repos/${cfg.repo}/contents/${filePath}`;

  const headers = {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${cfg.token}`,
    'Content-Type': 'application/json',
    'User-Agent': 'EnterXEra-Anime-Snapshot-Sync/1.0',
    'X-GitHub-Api-Version': '2022-11-28',
  };

  const payloadStr = JSON.stringify(snapshot, null, 2);
  const bodyObj: Record<string, unknown> = {
    message: `chore(snapshot): ${action} characters/${snapshot.characterId}.json (${snapshot.detail.name.slice(0, 60)}) [skip ci]`,
    content: utf8ToBase64(payloadStr),
    branch: cfg.branch,
  };
  if (existingSha) {
    bodyObj.sha = existingSha;
  }

  const res = await fetch(endpoint, {
    method: 'PUT',
    headers,
    body: JSON.stringify(bodyObj),
    signal: AbortSignal.timeout(9000),
  });

  if (res.ok) {
    return true;
  }

  if (res.status === 409 || res.status === 422) {
    const latest = await readGithubCharacterSnapshotViaApi(cfg, snapshot.characterId);
    if (!latest.sha) return false;
    const reMerged = latest.snapshot
      ? mergeCharacterSnapshots(latest.snapshot, snapshot)
      : snapshot;
    const check = shouldUpgradeCharacterSnapshot(latest.snapshot, reMerged);
    if (!check.shouldSave) return false;

    const retryBody = {
      message: `chore(snapshot): update characters/${snapshot.characterId}.json (${reMerged.detail.name.slice(0, 60)}) [skip ci]`,
      content: utf8ToBase64(JSON.stringify(reMerged, null, 2)),
      branch: cfg.branch,
      sha: latest.sha,
    };
    const retryRes = await fetch(endpoint, {
      method: 'PUT',
      headers,
      body: JSON.stringify(retryBody),
      signal: AbortSignal.timeout(9000),
    });
    if (retryRes.ok) {
      setMemoryCharacterSnapshot(reMerged);
      await writeLocalDiskCharacterSnapshot(reMerged);
      return true;
    }
  }

  return false;
}

export async function readCharacterSnapshotForServer(
  env: SnapshotEnv,
  characterId: number
): Promise<{ snapshot: CharacterPageSnapshot; source: 'memory' | 'local' | 'github' } | null> {
  if (!Number.isInteger(characterId) || characterId <= 0 || characterId > 50_000_000) {
    return null;
  }

  const mem = getMemoryCharacterSnapshot(characterId);
  if (mem) {
    return { snapshot: mem, source: 'memory' };
  }

  const disk = await readLocalDiskCharacterSnapshot(characterId);
  if (disk) {
    setMemoryCharacterSnapshot(disk);
    return { snapshot: disk, source: 'local' };
  }

  const cfg = resolveGithubConfig(env);
  const rawHit = await readGithubCharacterSnapshotRaw(cfg, characterId);
  if (rawHit) {
    setMemoryCharacterSnapshot(rawHit);
    return { snapshot: rawHit, source: 'github' };
  }

  if (cfg.repo && cfg.token) {
    const apiHit = await readGithubCharacterSnapshotViaApi(cfg, characterId);
    if (apiHit.snapshot) {
      setMemoryCharacterSnapshot(apiHit.snapshot);
      return { snapshot: apiHit.snapshot, source: 'github' };
    }
  }

  return null;
}

async function runSerializedForCharacterId<T>(
  characterId: number,
  task: () => Promise<T>
): Promise<T> {
  const prev = writeQueueByCharacterId.get(characterId) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  writeQueueByCharacterId.set(characterId, gate);

  try {
    await prev.catch(() => undefined);
    return await task();
  } finally {
    release();
    if (writeQueueByCharacterId.get(characterId) === gate) {
      writeQueueByCharacterId.delete(characterId);
    }
  }
}

export async function saveCharacterSnapshotIfChanged(
  env: SnapshotEnv,
  rawPayload: unknown
): Promise<CharacterSnapshotSaveResult> {
  const incoming = sanitizeCharacterSnapshotPayload(rawPayload);
  if (!incoming) {
    return {
      ok: false,
      characterId: 0,
      saved: false,
      updated: false,
      reason: 'invalid',
      contentHash: '',
      githubCommitted: false,
      localSaved: false,
      error: 'Invalid character snapshot payload',
    };
  }

  return runSerializedForCharacterId(incoming.characterId, async () => {
    const cfg = resolveGithubConfig(env);

    let existing: CharacterPageSnapshot | null =
      getMemoryCharacterSnapshot(incoming.characterId) ??
      (await readLocalDiskCharacterSnapshot(incoming.characterId));
    let remoteSha: string | null = null;

    if (cfg.repo && cfg.token) {
      const gh = await readGithubCharacterSnapshotViaApi(cfg, incoming.characterId);
      remoteSha = gh.sha;
      if (gh.snapshot) {
        existing = existing ? mergeCharacterSnapshots(existing, gh.snapshot) : gh.snapshot;
      }
    } else if (!existing) {
      existing = await readGithubCharacterSnapshotRaw(cfg, incoming.characterId);
    }

    const candidate = mergeCharacterSnapshots(existing, incoming);
    const diff = shouldUpgradeCharacterSnapshot(existing, candidate);

    if (!diff.shouldSave) {
      if (existing) {
        setMemoryCharacterSnapshot(existing);
      }
      return {
        ok: true,
        characterId: candidate.characterId,
        saved: false,
        updated: false,
        reason: diff.reason,
        contentHash: existing?.contentHash ?? candidate.contentHash,
        githubCommitted: false,
        localSaved: false,
      };
    }

    const localSaved = await writeLocalDiskCharacterSnapshot(candidate);
    let githubCommitted = false;
    if (cfg.repo && cfg.token) {
      githubCommitted = await commitCharacterSnapshotToGithub(
        cfg,
        candidate,
        remoteSha,
        existing ? 'update' : 'add'
      );
    }

    if (localSaved || githubCommitted) {
      setMemoryCharacterSnapshot(candidate);
    }

    return {
      ok: true,
      characterId: candidate.characterId,
      saved: localSaved || githubCommitted,
      updated: Boolean(existing),
      reason: diff.reason,
      contentHash: candidate.contentHash,
      githubCommitted,
      localSaved,
    };
  });
}
