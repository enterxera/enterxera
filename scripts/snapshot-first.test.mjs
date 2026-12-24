import test from 'node:test';
import assert from 'node:assert/strict';
import {handleApiRequest} from '../src/lib/server/apiRouter.ts';

const snapshot = (id) => ({malId:id,detail:{id,title:'Saved series',streamingEpisodes:[
  {title:'Episode 2 - Second',thumbnail:'https://image.tmdb.org/t/p/w300/b.jpg'},
  {title:'Episode 1 - First',thumbnail:'https://image.tmdb.org/t/p/original/a.jpg'}
]}});
test('release batch reads main JSON once and uses the numbered stills without live enrichment', async t=>{
  const calls=[];
  t.mock.method(globalThis,'fetch', async url=>{
    calls.push(String(url));
    return Response.json(snapshot(987651));
  });
  const requests=[1,2].map(episodeNumber=>({animeId:987651,episodeNumber,streamingEpisodes:[]}));
  const res=await handleApiRequest(new Request('https://example.com/api/enrich/release-episodes',{
    method:'POST',body:JSON.stringify({requests})
  }),{GITHUB_DATA_REPO:'example/saved',GITHUB_DATA_BRANCH:'main',GITHUB_DATA_PATH_PREFIX:'anime',TMDB_API_KEY:'mock'});
  const body=await res.json();
  assert.deepEqual(calls,['https://raw.githubusercontent.com/example/saved/main/anime/987651.json']);
  assert.equal(body.needsLiveArt,false);
  assert.deepEqual(body.enrichments.map(e=>[e.episodeTitle,e.episodeThumbnail]),[
    ['First','https://image.tmdb.org/t/p/original/a.jpg'],
    ['Second','https://image.tmdb.org/t/p/original/b.jpg']
  ]);
});

test('season guide loads from the saved JSON before calling catalog services', async t=>{
  const {fetchSeasonEpisodesFromBrowser}=await import('../src/lib/anilistClient.ts');
  const calls=[];
  t.mock.method(globalThis,'fetch',async url=>{
    calls.push(String(url));
    return Response.json(snapshot(987652));
  });
  const data=await fetchSeasonEpisodesFromBrowser(987652);
  assert.deepEqual(calls,['/api/snapshots/987652?optional=1']);
  assert.equal(data.episodes.length,2);
  assert.equal(data.title,'Saved series');
});

test('cached main metadata is rendered before the server snapshot returns', async t=>{
  const {loadSeriesDossierWithSnapshot}=await import('../src/lib/anilistClient.ts');
  const id=987653;
  const events=[];
  let cancel=false;
  globalThis.window={localStorage:{getItem:key=>key.endsWith(':'+id)
    ? JSON.stringify({savedAt:Date.now(),value:snapshot(id)}) : null,setItem(){}}};
  t.after(()=>{delete globalThis.window});
  t.mock.method(globalThis,'fetch',async url=>{
    events.push(String(url));
    cancel=true;
    return new Response(null,{status:204});
  });
  await loadSeriesDossierWithSnapshot(id,{
    isCancelled:()=>cancel,
    onDetail:(detail,meta)=>events.push([detail.title,meta.fromSnapshot]),
    onWatchOrder:()=>{}
  });
  assert.deepEqual(events,[['Saved series',true],'/api/snapshots/987653?optional=1']);
});

test('saved season repairs duplicate images by episode number and keeps valid art', async t=>{
  const {repairSeasonStills,fetchSeasonEpisodesFromBrowser}=await import('../src/lib/anilistClient.ts');
  const base='https://image.tmdb.org/t/p/original/';
  const data={id:987655,title:'Example',format:'TV',status:'FINISHED',episodes:[
    {title:'Episode 2',thumbnail:base+'repeat.jpg',isUpcoming:true},
    {title:'Episode 1',thumbnail:base+'repeat.jpg?v=1'},
    {title:'Episode 3',thumbnail:base+'third.jpg'}
  ]};
  globalThis.window={};
  t.after(()=>{delete globalThis.window});
  const calls=[];
  t.mock.method(globalThis,'fetch',async (url,opts)=>{
    calls.push([url,JSON.parse(opts.body).missingEpisodes]);
    return Response.json({recovered:{1:{thumbnail:base+'first.jpg'},2:{thumbnail:base+'second.jpg'}}});
  });
  const repaired=await repairSeasonStills(data);
  assert.deepEqual(calls,[['/api/enrich/missing-stills',[2,1]]]);
  assert.deepEqual(repaired.episodes.map(e=>e.thumbnail),['second.jpg','first.jpg','third.jpg'].map(x=>base+x));
  assert.equal(await fetchSeasonEpisodesFromBrowser(data.id),repaired);
});

test('saved individual thumbnails survive a later response with a repeated image',async()=>{
  const {sanitizeSnapshotPayload,mergeAnimeSnapshots}=await import('../src/lib/shared/animeSnapshot.ts');
  const prev=sanitizeSnapshotPayload(snapshot(987656));
  const bad=snapshot(987656);
  for(const ep of bad.detail.streamingEpisodes)ep.thumbnail='https://image.tmdb.org/t/p/original/poster.jpg';
  const next=sanitizeSnapshotPayload(bad);
  assert.equal(next.completeness.episodeStillsCount,0);
  const merged=mergeAnimeSnapshots(prev,next);
  assert.deepEqual(merged.detail.streamingEpisodes.map(e=>e.thumbnail),prev.detail.streamingEpisodes.map(e=>e.thumbnail));
});
