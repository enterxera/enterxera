import assert from 'node:assert/strict';
import test from 'node:test';
import {canonicalOrigin, legacyDestination} from '../src/lib/shared/seo.ts';

test('origin honors deployment config and falls back to request host', () => {
  const host = 'https://anime.example.org';
  assert.equal(canonicalOrigin(host), host);
  assert.equal(canonicalOrigin(host, ' https://public.example.org/foo/ '), 'https://public.example.org');
  for (const invalid of ['invalid', 'javascript:alert(1)', 'https://user:pw@bad.example']) {
    assert.equal(canonicalOrigin(host, invalid), host);
  }
});

test('legacy links resolve once without losing unrelated query parameters', () => {
  const parse = path => legacyDestination(new URL(path, 'https://example.org'));
  for (const [path, target] of [
    ['/?view=releases','/releases'],
    ['/browse?anime=0048&utm_source=mail','/anime/48?utm_source=mail'],
    ['/?character=99&anime=48','/character/99'],
    ['/anime/00042','/anime/42'],
    ['/character/005','/character/5'],
    ['/?view=constructor','/'],
    ['/?view=//bad.example','/']
  ]) {
    assert.equal(parse(path),target);
    assert.equal(parse(target),null);
  }
  for (const path of ['/api/releases?anime=1','/admin?view=browse','/browse?genre=action','/anime/42']) {
    assert.equal(parse(path), null);
  }
});
