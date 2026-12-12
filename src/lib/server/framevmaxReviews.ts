export interface FrameVMaxEpisodeReview {
  episode: number;
  youtubeId: string;
  url: string;
  quality: string;
}

export interface FrameVMaxAnimeReviews {
  malId: number;
  title: string;
  episodes: FrameVMaxEpisodeReview[];
}

const PUBLIC_MAPPINGS_URL =
  'https://raw.githubusercontent.com/enterxera/Review-Runner-Public/main/review_mappings.json';

const CACHE_TTL_MS = 2 * 60 * 1000;
let cachedData: Record<string, any> | null = null;
let cachedAt = 0;

async function fetchMappings(): Promise<Record<string, any>> {
  const now = Date.now();
  if (cachedData && now - cachedAt < CACHE_TTL_MS) {
    return cachedData;
  }
  try {
    const bucket = Math.floor(now / 60_000);
    const res = await fetch(`${PUBLIC_MAPPINGS_URL}?v=${bucket}`, {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      return cachedData || {};
    }
    const json = (await res.json()) as Record<string, any>;
    if (json && typeof json === 'object') {
      cachedData = json;
      cachedAt = now;
      return json;
    }
  } catch {
    // fallback to stale cache or empty object
  }
  return cachedData || {};
}

export async function getFrameVMaxReviewsForMalId(
  malId: number,
): Promise<FrameVMaxAnimeReviews> {
  const empty: FrameVMaxAnimeReviews = { malId, title: '', episodes: [] };
  if (!Number.isInteger(malId) || malId <= 0) return empty;

  const data = await fetchMappings();
  const entry = data[String(malId)];
  if (!entry || typeof entry !== 'object') return empty;

  const epMap =
    entry.episodes && typeof entry.episodes === 'object' ? entry.episodes : entry;
  const episodes: FrameVMaxEpisodeReview[] = [];

  for (const [epKey, val] of Object.entries(epMap)) {
    const epNum = Number(epKey);
    if (!Number.isFinite(epNum) || epNum <= 0 || !val || typeof val !== 'object') {
      continue;
    }
    const ytId = String((val as any).youtubeId || '').trim();
    if (!ytId) continue;
    episodes.push({
      episode: epNum,
      youtubeId: ytId,
      url: String((val as any).url || `https://youtu.be/${ytId}`),
      quality: String((val as any).quality || '1080p'),
    });
  }

  episodes.sort((a, b) => a.episode - b.episode);
  return {
    malId,
    title: String(entry.title || ''),
    episodes,
  };
}

export async function listFrameVMaxReviewedMalIds(): Promise<number[]> {
  const data = await fetchMappings();
  const ids: number[] = [];
  for (const key of Object.keys(data)) {
    const id = Math.trunc(Number(key));
    if (Number.isInteger(id) && id > 0) ids.push(id);
  }
  return ids;
}
