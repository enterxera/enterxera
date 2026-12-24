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
