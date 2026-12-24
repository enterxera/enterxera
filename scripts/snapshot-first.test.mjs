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
