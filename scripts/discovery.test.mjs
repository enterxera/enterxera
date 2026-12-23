import assert from 'node:assert/strict';
import test from 'node:test';
import { POST } from '../src/routes/api/discover/+server.ts';

const url = new URL('https://example.com/api/discover');
function request(query, env) {
  const body = JSON.stringify({query});
  return POST({
    platform: {env}, url, getClientAddress: () => 'test',
    request: new Request(url, {
      method: 'POST', body,
      headers: {origin: url.origin, 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(body))}
    })
  });
}
const allowed = {limit: async () => ({success:true})};
test('returns only ranked known genres', async () => {
  const AI = {run: async (model, {query, contexts}) => {
    assert.equal(model, '@cf/baai/bge-m3');
    assert.equal(query, 'detectives');
    const id = contexts.findIndex(c=>c.text.startsWith('Mystery'));
    return {response:[{id:0,score:0.2},{id,score:0.9},{id:999,score:1}]};
  }};
  const res = await request('detectives', {AI, DISCOVERY_LIMIT:allowed});
  assert.deepEqual(await res.json(), {genres:['Mystery','Action']});
});
test('rejects invalid and excessive requests before inference', async () => {
  const env = {AI:{}, DISCOVERY_LIMIT:{limit:async()=>({success:false})}};
  for (const query of ['', 'x'.repeat(241), null]) assert.equal((await request(query, env)).status,400);
  assert.equal((await request('test', env)).status,429);
});
test('signals fallback for absent bindings and malformed model replies', async () => {
  assert.equal((await request('test', {})).status,503);
  const AI = {run:async()=>({response:[]})};
  assert.equal((await request('test',{AI,DISCOVERY_LIMIT:allowed})).status,503);
});
