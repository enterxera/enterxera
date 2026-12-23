import {test} from 'node:test';
import assert from 'node:assert/strict';
import {WATCHLIST_KEY,readWatchlist,matchAirings,deliverOnce,HOUR} from '../src/lib/shared/airingAlerts.ts';

const now = Date.parse('2026-12-23T12:00Z');
const entries = ['Watching','Plan to Watch','Completed'].map((status,i)=>({
  id:i+1,title:'Test '+i,status,addedAt:new Date(now-2*HOUR).toISOString()
}));
const ep=(id,delta=0)=>({anime:{id},episodeNumber:4,publishedAt:now+delta});
function storage(){
  const values=new Map([['enterxera_watchlist_mal_v2',JSON.stringify(entries)]]);
  return {getItem:key=>values.get(key)??null,setItem:(key,val)=>values.set(key,val)};
}
test('uses actual MAL watchlist and excludes completed titles',()=>{
  assert.equal(WATCHLIST_KEY,'enterxera_watchlist_mal_v2');
  const list=readWatchlist(storage());
  assert.deepEqual(list.map(x=>x.id),[1,2]);
  assert.deepEqual(matchAirings(list,[ep(1),ep(2),ep(3),ep(4),ep(1)],now,0).map(x=>x.key),['1-ep-4','2-ep-4']);
});
test('missed window, opt-in and added-at boundaries',()=>{
  assert.equal(matchAirings(entries,[ep(1,-HOUR-1)],now,0).length,0);
  assert.equal(matchAirings(entries,[ep(1,-HOUR)],now,0).length,1);
  assert.equal(matchAirings(entries,[ep(1,-5)],now,now).length,0);
  assert.equal(matchAirings([{...entries[0],addedAt:new Date(now).toISOString()}],[ep(1,-5)],now,0).length,0);
});
test('never early, retries failure, and ignores repeated successful episode',async()=>{
  const db=storage();
  const [item]=matchAirings(entries,[ep(1,100)],now,0);
  let sent=0;
  const send=async()=>{sent++};
  await deliverOnce(db,item,now,send);
  assert.equal(sent,0);
  await assert.rejects(deliverOnce(db,item,now+100,async()=>{throw Error('offline')}));
  await deliverOnce(db,item,now+100,send);
  await deliverOnce(db,item,now+200,send);
  assert.equal(sent,1);
});
test('serialized tabs use shared successful delivery history',async()=>{
  const db=storage();
  const [item]=matchAirings(entries,[ep(2)],now,0);
  let count=0, lock=Promise.resolve();
  const tab=()=>lock=lock.then(()=>deliverOnce(db,item,now,async()=>{count++}));
  await Promise.all([tab(),tab()]);
  assert.equal(count,1);
});

test('notification click focuses only the exact anime or opens its local route',async()=>{
  const {readFileSync}=await import('node:fs');
  const {runInNewContext}=await import('node:vm');
  let click;
  const origin='https://anime.enterxera.xyz';
  const self={
    location:{origin},
    addEventListener:(kind,handler)=>{if(kind==='notificationclick')click=handler},
    clients:{
      matchAll:async()=>[{url:origin+'/anime/123',focus:()=> 'focused'}],
      openWindow:url=>url
    }
  };
  runInNewContext(readFileSync(new URL('../static/sw.js',import.meta.url),'utf8'),{self,URL});
  function open(url){
    let task;
    click({notification:{data:{url},close(){}},waitUntil:p=>task=p});
    return task;
  }
  assert.equal(await open('/anime/12'),origin+'/anime/12');
  assert.equal(await open('/anime/123'),'focused');
  assert.equal(await open('https://invalid.example'),origin+'/');
});
