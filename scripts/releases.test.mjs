import test from 'node:test';
import assert from 'node:assert/strict';
import {releaseTimeline, filterSchedule} from '../src/lib/shared/releaseTimeline.ts';

const now = 172800000;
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
