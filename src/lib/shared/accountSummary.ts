import type { EpisodeWatchProgressEntry, WatchlistEntry } from '../../types/anilist';

export function accountSummary(entries: WatchlistEntry[], progress: Record<string,EpisodeWatchProgressEntry>) {
  const counts = {Watching: 0, Completed: 0, 'Plan to Watch': 0};
  let latest: {item:WatchlistEntry; watched:number; total:number|null; time:number} | null = null;
  for (const item of entries) {
    counts[item.status]++;
    const record = progress[item.id];
    if (item.status !== 'Watching' || !record?.watchedEpisodes.length) continue;
    const time = Date.parse(record.updatedAt) || 0;
    const total = record.totalEpisodes && record.totalEpisodes > 0 ? record.totalEpisodes : null;
    const watched = new Set(record.watchedEpisodes.filter(ep=>Number.isInteger(ep) && ep>0 && (!total || ep<=total))).size;
    if (!watched || (total && watched >= total)) continue;
    if (!latest || time > latest.time) latest = {item,watched,total,time};
  }
  return {counts,latest};
}
