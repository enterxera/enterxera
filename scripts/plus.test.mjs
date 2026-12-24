import test from 'node:test';
import assert from 'node:assert/strict';
import {parsePreferences,defaults,updateLog,wrapped,choose,providerGroups} from '../src/lib/shared/plus.ts';
test('preferences survive corruption without switching regions or turning on options',()=>{
  assert.deepEqual(parsePreferences('{'),defaults);
  assert.deepEqual(parsePreferences('{"theme":"black","lang":"si","region":"US","shield":true}'),{theme:'black',lang:'si',region:'US',shield:true});
});
test('wrapped keeps actual mark dates across months and removes undone marks',()=>{
  const log=updateLog({},9,[],[1,2,2],'2026-12-31');
  updateLog(log,9,[1,2],[2,3],'2027-01-01');
  updateLog(log,10,[],[1],'2027-01-02');
  assert.equal(wrapped(log,'2026').episodes,1);
  assert.equal(wrapped(log,'2027-01').series,2);
  assert.equal(wrapped(log,'2027-02').episodes,0);
});
test('roulette avoids the previous result when possible',()=>{
  assert.equal(choose([{id:1},{id:2}],1,()=>0).id,2);
  assert.equal(choose([],1),null);
});
test('regional offers distinguish subscription, free and paid listings',()=>{
  const p={provider_name:'Example'};
  assert.deepEqual(providerGroups({flatrate:[p,p],rent:[p],free:[],ads:[null]}),{Subscription:['Example'],rent:['Example']});
});
