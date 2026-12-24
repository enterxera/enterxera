import {supplementSchedule} from '../src/lib/shared/viewer.ts';
const base='https://anime.enterxera.xyz';
async function get(path){
  const res=await fetch(base+path,{signal:AbortSignal.timeout(25000)});
  if(!res.ok)throw Error(path+' HTTP '+res.status);
  return res.json();
}
const [health,feed,calendar]=await Promise.all([
  get('/api/health'),get('/api/releases?limit=500'),get('/api/calendar?airType=sub')
]);
if(health.status!=='operational'||!Array.isArray(feed.items)||!Array.isArray(calendar.items))throw Error('Invalid feed');
const primary=[...feed.items,...(feed.upcomingItems??[])];
const extra=supplementSchedule(primary,calendar.items,Date.now());
console.log(JSON.stringify({source:feed.via,partial:feed.partial,records:primary.length,calendar:calendar.items.length,
  additionalEpisodes:extra.map(row=>({id:row.id,episode:row.episodeNumber}))}));
if(!primary.length || !Number.isFinite(Date.parse(feed.updatedAt)) || Date.now()-Date.parse(feed.updatedAt)>3600000)throw Error('Release feed is stale or empty');
