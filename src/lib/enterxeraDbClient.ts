const DB_BASE = 'https://cdn.jsdelivr.net/gh/enterxera/enterxera-db@main/data';

export interface EnterXeraIndexEntry {
  ex_id: number;
  title_romaji: string | null;
  title_english: string | null;
  title_native: string | null;
  format: string | null;
  category: string | null;
  status: string | null;
  episodes: number | null;
  air_date: string | null;
  poster: string;
}

export interface EnterXeraDetail extends EnterXeraIndexEntry {
  mal_id?: number | null;
  anilist_id?: number | null;
  themoviedb_id?: { tv?: number; movie?: number } | null;
  tvdb_id?: number | null;
  imdb_id?: string[] | null;
  animenewsnetwork_id?: number | null;
  duration?: string | null;
  media: {
    poster: string;
    banner: string;
    backdrop: string;
    logo: string;
  };
  [key: string]: unknown;
}

let cachedIndex: EnterXeraIndexEntry[] | null = null;
const detailCache = new Map<number, EnterXeraDetail>();

export function getMediaShard(exId: number): number {
  return Math.ceil(exId / 10000);
}

export function getMediaUrls(exId: number) {
  const shard = getMediaShard(exId);
  const base = `https://cdn.jsdelivr.net/gh/enterxera/enterxera-media-${shard}@main`;
  return {
    poster: `${base}/posters/${exId}.webp`,
    banner: `${base}/banners/${exId}.webp`,
    backdrop: `${base}/backdrops/${exId}.webp`,
    logo: `${base}/logos/${exId}.png`,
  };
}

export async function fetchEnterXeraIndex(): Promise<EnterXeraIndexEntry[]> {
  if (cachedIndex) return cachedIndex;
  const res = await fetch(`${DB_BASE}/index.json`);
  if (!res.ok) {
    throw new Error(`Failed to load EnterXera index: ${res.status}`);
  }
  cachedIndex = (await res.json()) as EnterXeraIndexEntry[];
  return cachedIndex;
}

export async function fetchEnterXeraAnime(exId: number): Promise<EnterXeraDetail> {
  const cached = detailCache.get(exId);
  if (cached) return cached;

  const res = await fetch(`${DB_BASE}/anime/${exId}.json`);
  if (!res.ok) {
    throw new Error(`Failed to load anime ${exId}: ${res.status}`);
  }
  const data = (await res.json()) as EnterXeraDetail;
  detailCache.set(exId, data);
  return data;
}
