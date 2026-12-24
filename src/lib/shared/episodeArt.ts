import type { NewReleaseItem } from '../../types/anilist';

const tmdbSize = /^https:\/\/image\.tmdb\.org\/t\/p\/(?:original|[wh]\d+)\//;
const original = 'https://image.tmdb.org/t/p/original/';

export function buildTmdbStillUrl(path?: string | null) {
  const file = path?.trim().replace(/^\/+/, '');
  return file ? original + file : null;
}

// Upgrade existing snapshots before the browser starts downloading the thumbnail.
export function tmdbStill(src?: string | null) {
  if (!src) return null;
  const direct = src.startsWith('/api/img?')
    ? new URLSearchParams(src.slice(src.indexOf('?'))).get('url') : src;
  return direct && tmdbSize.test(direct) ? direct.replace(tmdbSize, original) : null;
}

export function hasTmdbStill(item: NewReleaseItem) {
  return item.isEpisodeStill && !!tmdbStill(item.episodeThumbnail);
}

type Patch = Pick<NewReleaseItem, 'episodeTitle' | 'episodeThumbnail' | 'isEpisodeStill' | 'thumbnailSource'>;
export function applyEpisodeArt(item: NewReleaseItem, patch: Patch): NewReleaseItem {
  const episodeTitle = patch.episodeTitle ?? item.episodeTitle;
  if (!patch.episodeThumbnail || (item.isEpisodeStill && item.episodeThumbnail &&
      (!patch.isEpisodeStill || (hasTmdbStill(item) && !tmdbStill(patch.episodeThumbnail))))) {
    return { ...item, episodeTitle };
  }
  return { ...item, episodeTitle, episodeThumbnail: tmdbStill(patch.episodeThumbnail) ?? patch.episodeThumbnail,
    isEpisodeStill: patch.isEpisodeStill, thumbnailSource: patch.thumbnailSource ?? null };
}

// Size aliases and cache-busting queries refer to the same TMDB file.
export function stillIdentity(src?: string | null) {
  return tmdbStill(src)?.split(/[?#]/)[0] ?? src;
}

export function repeatedStills(episodes: ReadonlyArray<{thumbnail?:string|null; isUpcoming?:boolean|null}>) {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const ep of episodes) {
    const url = stillIdentity(ep.thumbnail);
    if (!url) continue;
    if (seen.has(url)) repeated.add(url);
    seen.add(url);
  }
  return repeated;
}

export function episodeCardImage(src: string | null, hidden: boolean,
    repeated: Set<string>, failed: Record<string, boolean>) {
  const url = tmdbStill(src) ?? src;
  if (hidden || !url || failed[url] || repeated.has(stillIdentity(url)!)) return null;
  return url;
}
