import test from 'node:test';
import assert from 'node:assert/strict';
import {closeTitle, normalizeTitle, episodeState, countdown, dayKey, weekStart, supplementSchedule} from '../src/lib/shared/viewer.ts';
test('next episode fills gaps, excludes invalid marks and stops at the finale',()=>{
  assert.deepEqual(episodeState({watchedEpisodes:[1,1,3,0,8],totalEpisodes:3}),{watched:2,next:2});
  assert.equal(episodeState({watchedEpisodes:[1,2],totalEpisodes:2}).next,null);
  assert.equal(episodeState().next,1);
});
test('title search corrects a swapped, missing, extra or substituted letter',()=>{
  for(const input of ['Naurto','Narut','Narutto','Naruta'])assert.ok(closeTitle(normalizeTitle(input),'naruto'));
  assert.equal(closeTitle('naruto','boruto'),false);
  assert.equal(normalizeTitle('One-Piece!'),'onepiece');
});
test('weekly comparisons use a Monday boundary across New Year',()=>{
  assert.equal(weekStart(Date.UTC(2027,0,1)),Date.UTC(2026,11,28));
  assert.equal(dayKey(new Date(2026,11,31,23).getTime()),'2026-12-31');
  assert.equal(countdown(90061000),'25:01:01');
  assert.equal(countdown(-1),'00:00:00');
});
test('calendar supplements missing aired episodes only once, matching aliases',()=>{
  const now=Date.now();
  const entry={title:'Sea',romajiTitle:'Umi',episode:2,id:'a',airingAt:now/1000-100};
  const extra=supplementSchedule([{animeTitle:'Umi',episodeNumber:1}],[
    entry,entry,{...entry,episode:1},{...entry,episode:3,isDelayed:true},
    {...entry,episode:4,airingAt:now/1000+60},{...entry,episode:5,airingAt:now/1000-700000}
  ],now);
  assert.deepEqual(extra.map(e=>e.episodeNumber),[2]);
});
