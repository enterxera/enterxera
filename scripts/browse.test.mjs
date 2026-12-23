import {buildSync} from 'esbuild';
import assert from 'node:assert/strict';
import test from 'node:test';

const {outputFiles} = buildSync({
  entryPoints:['src/lib/anilistClient.ts'], bundle:true, write:false, format:'cjs', platform:'node'
});
const mod = {exports:{}};
new Function('module','exports', outputFiles[0].text)(mod, mod.exports);
const {fetchCatalogFromBrowser} = mod.exports;

test('browse combines filters and separates pages, status and year in cache', async t => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url,'https://graphql.anilist.co');
    const {variables} = JSON.parse(options.body);
    calls.push(variables);
    return Response.json({data:{Page:{media:[], pageInfo:{currentPage:variables.page,hasNextPage:false,total:0}}}});
  });
  const opts = {q:'test',year:2025,status:'FINISHED',genre:'Mecha',format:'MOVIE',platform:'Netflix',sort:'SCORE_DESC'};
  await fetchCatalogFromBrowser(opts);
  await fetchCatalogFromBrowser(opts);
  await fetchCatalogFromBrowser({...opts,year:2026});
  await fetchCatalogFromBrowser({...opts,status:'RELEASING'});
  await fetchCatalogFromBrowser({...opts,page:2});
  assert.equal(calls.length,4);
  assert.deepEqual(calls[0],{search:'test',year:2025,status:'FINISHED',tag:'Mecha',format:'MOVIE',licensedBy:['Netflix'],sort:['SCORE_DESC'],page:1,perPage:20});
  assert.equal(calls[3].page,2);
});

test('cancelled catalog search never starts a network request',async t=>{
  const fetch = t.mock.method(globalThis,'fetch',()=>{throw Error('unexpected request')});
  await assert.rejects(fetchCatalogFromBrowser({q:'cancel',signal:AbortSignal.abort()}),{name:'AbortError'});
  assert.equal(fetch.mock.callCount(),0);
});
