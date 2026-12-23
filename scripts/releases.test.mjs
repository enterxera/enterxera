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
