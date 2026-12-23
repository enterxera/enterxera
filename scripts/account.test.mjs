import {test} from 'node:test';
import assert from 'node:assert/strict';
import {accountSummary} from '../src/lib/shared/accountSummary.ts';

const entries=['Watching','Watching','Plan to Watch','Completed'].map((status,i)=>({id:i+1,status,title:'Title '+i}));
const record=(day,watchedEpisodes,totalEpisodes=12)=>({updatedAt:'2026-12-0'+day,watchedEpisodes,totalEpisodes});

test('profile counts are based on saved statuses even with no history',()=>{
  const result=accountSummary(entries,{});
  assert.deepEqual(result.counts,{Watching:2,Completed:1,'Plan to Watch':1});
  assert.equal(result.latest,null);
});
test('continue watching uses most recent unfinished show and unique valid episodes',()=>{
  const result=accountSummary(entries,{1:record(1,[1]),2:record(2,[1,1,2,0,13]),3:record(3,[5]),4:record(4,[1])});
  assert.equal(result.latest.item.id,2);
  assert.equal(result.latest.watched,2);
});
test('completed progress and titles outside this account are excluded',()=>{
  const result=accountSummary(entries,{1:record(1,[2],null),2:record(2,[1,2],2),8:record(4,[1])});
  assert.equal(result.latest.item.id,1);
  assert.equal(result.latest.total,null);
  assert.equal(accountSummary([], {1:record(1,[1])}).latest,null);
});
