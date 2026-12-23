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
for (const field of ['data','response']) {
  test('ranks Workers AI embeddings from ' + field, async () => {
    const AI = {run: async (model, {text}) => {
      assert.equal(model, '@cf/baai/bge-m3');
      assert.equal(text[0], 'detectives');
      return {[field]:text.map((label,i) => !i || label.startsWith('Mystery:') ? [1,0] :
        label.startsWith('Action:') ? [2,1] : label.startsWith('Thriller:') ? [1,1] : [0,1])};
    }};
    const res = await request('detectives', {AI, DISCOVERY_LIMIT:allowed});
    assert.deepEqual(await res.json(), {mode:'ai',genres:['Mystery','Action','Thriller']});
  });
}
test('rejects invalid and excessive requests before inference', async () => {
  const env = {AI:{}, DISCOVERY_LIMIT:{limit:async()=>({success:false})}};
  for (const query of ['', 'x'.repeat(241), null]) assert.equal((await request(query, env)).status,400);
  assert.equal((await request('test', env)).status,429);
});
test('returns explicit keyword matches for each unavailable dependency', async () => {
  for (const [env,reason] of [
    [{},'ai_binding_missing'],
    [{AI:{}},'limiter_missing'],
    [{AI:{run:async()=>({response:[]})},DISCOVERY_LIMIT:allowed},'embedding_format'],
    [{AI:{run:async()=>{throw Error()}},DISCOVERY_LIMIT:allowed},'inference']
  ]) {
    const res=await request('detectives',env);
    assert.equal(res.status,200);
    assert.deepEqual(await res.json(),{mode:'keywords',reason,genres:['Mystery']});
  }
});
