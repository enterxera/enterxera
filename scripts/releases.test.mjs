import test from 'node:test';
import assert from 'node:assert/strict';
import {releaseTimeline, filterSchedule, recoverAired} from '../src/lib/shared/releaseTimeline.ts';

const now = 172800000;
test('partial responses retain aired episodes but respect fresh reschedules',()=>{
  const previous={via:'anilist-airing',items:[ep('aired:a',-2000),ep('aired:b',-3000)]};
  const feed={via:previous.via,partial:true,items:[ep('aired:c',-1000)],upcomingItems:[ep('upcoming:a',5000)]};
  assert.deepEqual(recoverAired(feed,previous,now).items.map(i=>i.id),['aired:c','aired:b']);
  assert.equal(recoverAired({...feed,partial:false},previous,now).items.length,1);
});
test('busy weeks include page five and the exact rolling day excludes future broadcasts',async()=>{
  const data=await collectReleasePages(1728000,500,async ({page})=>({
    aired:{airingSchedules:Array.from({length:50},(_,i)=>ep(String(page*50+i),-page)),pageInfo:{hasNextPage:page<5}},
    upcoming:{airingSchedules:[]}
  }));
  assert.equal(data.partial,false);
  assert.equal(filterSchedule([...data.airedRows,ep('soon',1)],'24h','ALL','',now).length,250);
});
const ep = (id, delta) => ({id, publishedAt:now+delta, streams:[' X ','X'], animeTitle:'Blue River', episodeLabel:'EP 03'});
test('moves due broadcasts out of upcoming and drops duplicate and invalid entries',()=>{
  const {past,next} = releaseTimeline([ep('aired:1',-1)], [ep('upcoming:1',1), ep('b',30),ep('c',10),ep('d',0),ep('bad',NaN)], now);
  assert.deepEqual(past.map(x=>x.id),['d','aired:1']);
  assert.equal(past[0].isUpcoming,false);
  assert.deepEqual(next.map(x=>x.id),['c','b']);
  assert.deepEqual(next[0].streams,['X']);
});
test('search combines episode, title, platforms, MAL availability and rolling time',()=>{
  const {past} = releaseTimeline([ep('a',-86400000),ep('b',-86400001)],[],now);
  assert.equal(filterSchedule(past,'24h','X','03 BLUE',now).length,1);
  assert.equal(filterSchedule(past,'24h','ALL','',now+1).length,0);
  assert.equal(filterSchedule(past,'all','Other','',now).length,0);
  assert.equal(filterSchedule(past,'matched','ALL','',now).length,0);
});

import {collectReleasePages, OFFICIAL_RELEASES_QUERY} from '../src/lib/shared/anilistHelpers.ts';

test('collects a busy day across pages and stops requesting finished directions',async()=>{
  const page = (count,hasNextPage) => ({airingSchedules:Array.from({length:count},(_,id)=>({id})),pageInfo:{hasNextPage}});
  const calls = [];
  const data = await collectReleasePages(1234567,200,async vars=>{
    calls.push(vars);
    return vars.page===1 ? {aired:page(50,true),upcoming:page(2,false)} : {aired:page(16,false)};
  });
  assert.equal(data.airedRows.length,66);
  assert.equal(data.upcomingRows.length,2);
  assert.equal(data.partial,false);
  assert.equal(calls.length,2);
  assert.equal(calls[1].future,false);
  assert.equal(calls[0].before,calls[0].now+1);
  assert.equal(calls[0].now,calls[1].now);
  assert.equal(OFFICIAL_RELEASES_QUERY.match(/page: \$page/g)?.length,2);
});
test('preserves earlier results on rate limit and reports incomplete data',async()=>{
  const data=await collectReleasePages(1234567,200,async ({page})=>{
    if(page>1) throw Error('429');
    return {aired:{airingSchedules:[{}],pageInfo:{hasNextPage:true}},upcoming:{airingSchedules:[]}};
  });
  assert.equal(data.airedRows.length,1);
  assert.equal(data.partial,true);
});
test('four filters separate future and past, including exact cutoff and MAL matches',()=>{
  const item={...ep('verified',0),anime:{id:123,studios:['Test studio']}};
  const {past,next}=releaseTimeline([item,ep('old',-86400001),ep('boundary',-86400000),ep('next',1)],[],now);
  assert.deepEqual(past.map(x=>x.id),['verified','boundary','old']);
  assert.deepEqual(filterSchedule(past,'24h','ALL','',now).map(x=>x.id),['verified','boundary']);
  assert.deepEqual(filterSchedule(past,'matched','X','studio',now).map(x=>x.id),['verified']);
  assert.deepEqual(next.map(x=>x.id),['next']);
});

import {trackerArtwork} from '../src/lib/shared/releaseTimeline.ts';

test('tracker keeps the newest aired item even with upcoming or empty search results',()=>{
  const rows=[ep('old',-5000),ep('latest',-1),ep('future',1000)];
  const {past,next}=releaseTimeline(rows,[],now);
  assert.equal(filterSchedule(next,'upcoming','ALL','',now)[0].id,'future');
  assert.equal(filterSchedule(past,'all','ALL','no match',now).length,0);
  assert.equal(past[0].id,'latest');
  assert.equal(releaseTimeline(rows,[],now+1000).past[0].id,'future');
});
test('tracker prefers original TMDB still, then banner, without changing card URLs',()=>{
  const item={isEpisodeStill:true,episodeThumbnail:'https://image.tmdb.org/t/p/w500/test.jpg',anime:{bannerImage:'https://example.org/banner.jpg'}};
  assert.deepEqual(trackerArtwork(item),['https://image.tmdb.org/t/p/original/test.jpg',item.anime.bannerImage,item.episodeThumbnail]);
  assert.deepEqual(trackerArtwork(),[]);
  assert.equal(trackerArtwork({...item,episodeThumbnail:'https://example.org/small.jpg'})[0],item.anime.bannerImage);
});

import {trackerFit} from '../src/lib/shared/releaseTimeline.ts';
test('banner never stretches pixels even on high density and cropped screens',()=>{
  for (const [width,height,dpr,w,h] of [
    [1360,320,1,1000,240],[1360,320,2,1920,1080],[380,380,3,1600,400],
    [1360,320,1,3840,2160],[380,380,2,500,750]
  ]) {
    const fit=trackerFit(width,height,dpr,w,h);
    assert.ok(Math.max(fit.width/w,fit.height/h)*dpr <= 1.000001);
    assert.ok(fit.coverage <= 1);
  }
  assert.equal(trackerFit(1360,320,1,3840,2160).coverage,1);
  assert.equal(trackerFit(1360,320,2,1920,1080).width,960);
});

import { releaseMatcher } from '../src/lib/clixIndex.ts';

test('calendar cards recover MAL covers and become eligible for still enrichment', () => {
  const row = [207534, 'Aliens Among Immortals', 'Dao Yao Xing', 'ONA', 'FINISHED', 60, 7, 2026, 67, '1461/155329l.webp'];
  const item = {broadcastSource:'animeschedule', animeTitle:'Dao Yao Xing', episodeNumber:39, anime:null};
  const match = releaseMatcher({n:{63439:row}});
  assert.equal(match(item).anime.id, 63439);
  assert.equal(match(item).anime.coverImage, 'https://cdn.myanimelist.net/images/anime/1461/155329l.webp');
  assert.equal(match({...item, episodeNumber:61}).anime, null);
  assert.equal(match({...item, animeTitle:'Dao Yao Xing Season 2'}).anime, null);
  assert.equal(releaseMatcher({n:{63439:row, 2:row}})(item).anime, null);
  const known = {...item, anime:{id:99}};
  assert.equal(match(known), known);
});
