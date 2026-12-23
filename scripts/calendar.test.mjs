import test from 'node:test';
import assert from 'node:assert/strict';
import {calendarDays,calendarWeeks,broadcastStatus,airingProgress} from '../src/lib/shared/calendarDays.ts';
test('airing meter follows the clock and only completes at airtime',()=>{
  const item={airingAt:200000};
  const at=item.airingAt*1000;
  assert.equal(airingProgress(item,at-90000000),0);
  assert.equal(airingProgress(item,at-43200000),50);
  assert.ok(airingProgress(item,at-1)<100);
  assert.equal(airingProgress(item,at),100);
  assert.equal(airingProgress(item,at+1000),100);
  assert.equal(airingProgress({...item,isDelayed:true},at),null);
  assert.equal(airingProgress({airingAt:0},at),null);
});
test('seven distinct local dates across year and daylight changes',()=>{
  for (const day of ['2026-12-30','2026-03-07','2026-10-31']) {
    const dates=calendarDays(new Date(day+'T23:59:59').getTime()).map(s=>new Date(s*1000));
    assert.equal(new Set(dates.map(d=>d.toDateString())).size,7);
    assert.ok(dates.every(d=>d.getHours()===12));
  }
});
test('week requests cover ISO year rollover',()=>{
  assert.deepEqual(calendarWeeks(Date.parse('2026-12-31T23:00Z')),['year=2026&week=53','year=2027&week=1']);
});
test('delayed slots never count as aired or upcoming',()=>{
  assert.equal(broadcastStatus({airingAt:1,isDelayed:true},2000),'Delayed');
  assert.equal(broadcastStatus({airingAt:2},2000),'Aired');
  assert.equal(broadcastStatus({airingAt:3},2000),'Upcoming');
});
