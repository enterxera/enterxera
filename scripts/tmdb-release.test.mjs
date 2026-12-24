import test from 'node:test';
import assert from 'node:assert/strict';
import { handleApiRequest } from '../src/lib/server/apiRouter.ts';

test('a calendar card without MAL ID searches TMDB even after a cached fallback', async t => {
  const calls = [];
  const item = {animeId:0, title:'Example Calendar Show', format:'TV', resolvedSeasonNum:1,
    episodeNumber:39, streamingEpisodes:[], coverImage:'cover.jpg', bannerImage:null};
  async function resolve(env) {
    const req = new Request('https://example.com/api/enrich/release-episodes',{
      method:'POST',body:JSON.stringify({requests:[item]})
    });
    return (await handleApiRequest(req,env)).json();
  }
  t.mock.method(globalThis,'fetch',async url=>{
    const path = new URL(url).pathname;
    calls.push(path);
    if(path==='/3/search/tv') return Response.json({results:[{id:123456,name:item.title,genre_ids:[16]}]});
    if(path==='/3/tv/123456') return Response.json({seasons:[{season_number:1,episode_count:60}]});
    if(path==='/3/tv/123456/season/1') return Response.json({episodes:[
      {episode_number:39,season_number:1,name:'The Journey',still_path:'/ep39.jpg'}
    ]});
    throw Error(path);
  });
  const first = await resolve({});
  assert.equal(first.tmdbConfigured,false);
  const second = await resolve({TMDB_API_KEY:'mock-only'});
  assert.deepEqual(calls,['/3/search/tv','/3/tv/123456','/3/tv/123456/season/1']);
  assert.equal(second.enrichments[0].thumbnailSource,'tmdb');
  assert.equal(second.enrichments[0].episodeThumbnail,'https://image.tmdb.org/t/p/original/ep39.jpg');
});

test('AniList mapping selects separate original stills for consecutive episodes despite a delayed release', async t => {
  const {mkdtempSync, rmSync} = await import('node:fs');
  const {tmpdir} = await import('node:os');
  const {join} = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(),'enterxera-mapping-'));
  const cwd = process.cwd();
  process.chdir(dir);
  t.after(()=>{process.chdir(cwd);rmSync(dir,{recursive:true,force:true})});
  const calls = [];
  t.mock.method(globalThis,'fetch',async url=>{
    const path = new URL(url).pathname;
    calls.push(path);
    if (path.endsWith('/anime_merged.json')) return Response.json([
      {anilist_id:88442,themoviedb_id:'567891',tmdb_season:2,format:'TV'}
    ]);
    if (path==='/3/tv/567891') return Response.json({seasons:[{season_number:2,episode_count:12}]});
    if (path==='/3/tv/567891/season/2') return Response.json({episodes:[
      {season_number:2,episode_number:1,air_date:'2026-01-01',still_path:'/first.jpg'},
      {season_number:2,episode_number:2,air_date:'2026-01-08',still_path:'/second.jpg'}
    ]});
    throw Error(path);
  });
  const requests = [1,2].map(episodeNumber=>({animeId:0,anilistId:88442,title:'Mapped Test',
    publishedAt:Date.parse('2026-01-08'),resolvedSeasonNum:1,episodeNumber,streamingEpisodes:[]}));
  const res = await handleApiRequest(new Request('https://example.com/api/enrich/release-episodes',{
    method:'POST',body:JSON.stringify({requests})
  }),{TMDB_API_KEY:'mock-only'});
  const {enrichments} = await res.json();
  assert.ok(calls.some(path=>path.endsWith('/anime_merged.json')));
  assert.ok(!calls.some(path=>path.includes('/search/')));
  assert.deepEqual(enrichments.map(row=>row.episodeThumbnail),[
    'https://image.tmdb.org/t/p/original/first.jpg',
    'https://image.tmdb.org/t/p/original/second.jpg'
  ]);
});
