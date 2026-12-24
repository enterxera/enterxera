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

export function repeatedStills(episodes: ReadonlyArray<{thumbnail?:string|null; isUpcoming?:boolean|null}>) {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const ep of episodes) {
    const url = tmdbStill(ep.thumbnail) ?? ep.thumbnail;
    if (!url || ep.isUpcoming) continue;
    if (seen.has(url)) repeated.add(url);
    seen.add(url);
  }
  return repeated;
}
