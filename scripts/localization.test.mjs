import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {compile} from 'svelte/compiler';
import {localize} from './localize.mjs';
import {languages,isRTL,languageName} from '../src/lib/shared/languages.ts';
import {parsePreferences} from '../src/lib/shared/plus.ts';
import {phrase} from '../src/lib/shared/phrases.ts';

test('language choices persist and invalid storage falls back safely',()=>{
  assert.equal(languages.length,new Set(languages).size);
  for (const lang of languages){
    assert.equal(parsePreferences(JSON.stringify({lang})).lang,lang);
    assert.ok(languageName(lang,'en'));
    assert.doesNotThrow(()=>new Intl.DateTimeFormat(lang));
  }
  assert.equal(parsePreferences('{"lang":"bad-code"}').lang,'en');
  assert.equal(isRTL('ar'),true);
  assert.equal(isRTL('si'),false);
  assert.equal(phrase('Home','ta'),'முகப்பு');
  assert.equal(phrase('Home','si'),'මුල් පිටුව');
});

test('rendered strings are localized, inputs, keys and handlers are untouched',()=>{
  const filename=path.resolve('src/lib/components/Fixture.svelte');
  const {code}=localize.markup({filename,content:
    '<script>let name=""; let personalNote=""; let list=[];</script><input placeholder="Search" bind:value={name}/><button onclick={()=>name="Home"} aria-label="Next">Home</button>{#each list as item (item.id)}<option value={item.id}>{item.label}</option>{/each}<p>{personalNote}</p>'});
  assert.ok(code.includes('placeholder={$uiText("Search",true)}'));
  assert.ok(code.includes('aria-label={$uiText("Next",true)}'));
  assert.ok(code.includes('{$uiText("Home",true)}'));
  assert.ok(code.includes('onclick={()=>name="Home"}'));
  assert.ok(code.includes('<option value={item.id}>'));
  assert.ok(code.includes('<p>{personalNote}</p>'));
  compile(code,{filename,generate:'client'});
  compile(code,{filename,generate:'server'});
});
