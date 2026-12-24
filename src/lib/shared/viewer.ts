import type {EpisodeWatchProgressEntry, NewReleaseItem, AnimeScheduleCalendarItem} from '../../types/anilist';

export function episodeState(p?:EpisodeWatchProgressEntry) {
  const total=p?.totalEpisodes || null;
  const done=new Set((p?.watchedEpisodes??[]).filter(n=>Number.isInteger(n)&&n>0&&(!total||n<=total)));
  let next=1;
  while(done.has(next)) next++;
  return {watched:done.size,next:total && next>total ? null : next};
}

export function dayKey(ms:number) {
  const date=new Date(ms);
  return [date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');
}

export function weekStart(ms:number) {
  const date=new Date(ms);
  return Date.UTC(date.getUTCFullYear(),date.getUTCMonth(),date.getUTCDate()-(date.getUTCDay()+6)%7);
}

export function countdown(ms:number) {
  const n=Math.max(0,Math.ceil(ms/1000));
  return [Math.floor(n/3600),Math.floor(n/60)%60,n%60].map(v=>String(v).padStart(2,'0')).join(':');
}

export function normalizeTitle(text:string) {
  return text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
}

// Allow a single insertion, deletion, substitution or neighbouring key swap.
export function closeTitle(a:string,b:string) {
  if (a===b) return true;
  if (a.length<4 || Math.abs(a.length-b.length)>1) return false;
  let i=0;
  while(i<a.length && a[i]===b[i]) i++;
  if (a.length>b.length) return a.slice(i+1)===b.slice(i);
  if (a.length<b.length) return a.slice(i)===b.slice(i+1);
  return a.slice(i+1)===b.slice(i+1) ||
    (a[i]===b[i+1] && a[i+1]===b[i] && a.slice(i+2)===b.slice(i+2));
}

export function supplementSchedule(primary:NewReleaseItem[], calendar:AnimeScheduleCalendarItem[], now:number) {
  const keys=new Set<string>();
  for (const row of primary) {
    for (const name of [row.animeTitle,row.anime?.romajiTitle,row.anime?.title]) {
      if(name) keys.add(normalizeTitle(name)+'/'+row.episodeNumber);
    }
  }
  const extra:NewReleaseItem[]=[];
  const added=new Set<string>();
  for (const entry of calendar) {
    const at=entry.airingAt*1000;
    const ep=entry.episode;
    if (!Number.isFinite(at)||entry.isDelayed||at<now-604800000||at>now||!Number.isInteger(ep)||ep<1) continue;
    const aliases=[entry.title,entry.romajiTitle].filter(Boolean).map(name=>normalizeTitle(name)+'/'+ep);
    const id='calendar:'+entry.id+':'+ep;
    if (!aliases.length||added.has(id)||aliases.some(alias=>keys.has(alias))) continue;
    added.add(id);
    aliases.forEach(key=>keys.add(key));
    extra.push({id,animeTitle:entry.title,mainSeriesTitle:entry.title,
      episodeNumber:ep,episodeLabel:'EP '+ep,totalEpisodes:entry.totalEpisodes,episodeTitle:null,
      seasonNumber:null,partNumber:null,seasonLabel:null,partLabel:null,episodeThumbnail:entry.coverImage,
      isEpisodeStill:false,thumbnailSource:'series-art',airingAt:entry.airingAt,publishedAt:at,
      pubDate:new Date(at).toUTCString(),category:entry.format,format:entry.format,streams:entry.streams,
      broadcastSource:'animeschedule',anime:null});
  }
  return extra;
}
