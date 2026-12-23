import type { NewReleaseItem, WatchlistEntry } from '../../types/anilist';

export const WATCHLIST_KEY = 'enterxera_watchlist_mal_v2';
export const WATCHLIST_CHANGED = 'enterxera:watchlist-changed';
export const ALERT_KEY = 'enterxera_airing_alerts_v1';
const HISTORY = 'enterxera_episode_history_v2';
export const HOUR = 3600000;
export type Airing = {id:number; episode:number; title:string; at:number; key:string};

export function readWatchlist(storage: Pick<Storage,'getItem'>): WatchlistEntry[] {
  const rows = JSON.parse(storage.getItem(WATCHLIST_KEY) || '[]');
  if (!Array.isArray(rows)) throw new Error('Invalid watchlist');
  return rows.filter(row => Number.isSafeInteger(row?.id) && row.id > 0 &&
    (row.status === 'Watching' || row.status === 'Plan to Watch'));
}

export function matchAirings(list: WatchlistEntry[], feed: NewReleaseItem[], now: number, since: number) {
  const entries = new Map(list.map(row => [row.id,row]));
  const matches = new Map<string,Airing>();
  for (const item of feed) {
    const row = entries.get(item.anime?.id ?? 0);
    const episode = item.episodeNumber;
    const at = item.publishedAt || (item.airingAt ?? 0) * 1000;
    if (!row || row.status === 'Completed' || !episode || !Number.isSafeInteger(episode) || episode < 1) continue;
    if (!Number.isFinite(at) || at < Math.max(now-HOUR, since, Date.parse(row.addedAt) || 0)) continue;
    const key = row.id + '-ep-' + episode;
    if (!matches.has(key)) matches.set(key,{id:row.id,episode,title:row.title,at,key});
  }
  return [...matches.values()].sort((a,b)=>a.at-b.at);
}

export async function deliverOnce(storage: Pick<Storage,'getItem'|'setItem'>, item: Airing,
  now:number, send:()=>Promise<void>) {
  if (item.at > now || now-item.at > HOUR) return;
  const history = JSON.parse(storage.getItem(HISTORY) || '{}') as Record<string,number>;
  if (history[item.key]) return;
  for (const [key,ts] of Object.entries(history)) if (now-ts > 14*24*HOUR) delete history[key];
  await send();
  history[item.key] = now;
  storage.setItem(HISTORY,JSON.stringify(history));
}
