import test from 'node:test';
import assert from 'node:assert/strict';
import {parseConsent} from '../src/lib/shared/consent.ts';

const choice = {essential:true, consentGiven:true, analytics:false, marketing:false, timestamp:123};
test('retains existing explicit choices including reject all',()=>{
  for(const analytics of [true,false]) for(const marketing of [true,false]){
    const saved = {...choice,analytics,marketing};
    assert.deepEqual(parseConsent(JSON.stringify(saved)),saved);
  }
});
test('missing or malformed records never enable optional categories',()=>{
  for(const value of [null,'{','{}','false',...[
    {analytics:'false'},{marketing:null},{consentGiven:false},{timestamp:-1},{essential:false}
  ].map(change=>JSON.stringify({...choice,...change}))]) assert.equal(parseConsent(value),null);
});
