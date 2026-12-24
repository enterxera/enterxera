import test from 'node:test';
import assert from 'node:assert/strict';
import { episodeImage } from '../src/lib/utils/imgAction.ts';

function mount(src, complete = false) {
  const img = Object.assign(new EventTarget(), {
    src, complete, naturalWidth: 0,
    getAttribute(key) { return this[key]; }
  });
  let failures = 0;
  const action = episodeImage(img, () => failures++);
  return { img, action, error: () => img.dispatchEvent(new Event('error')), failures: () => failures };
}

test('old TMDB snapshots retry still size, original and proxy, then fail once', () => {
  const base = 'https://image.tmdb.org/t/p/';
  const { img, error, failures, action } = mount(base + 'w500/a.jpg');
  for (const expected of [base + 'w300/a.jpg', base + 'original/a.jpg',
    '/api/img?url=' + encodeURIComponent(base + 'w300/a.jpg')]) {
    error();
    assert.equal(img.src, expected);
    assert.equal(failures(), 0);
  }
  error();
  error();
  assert.equal(failures(), 1);
  action.destroy();
});

test('recover pre-hydration failures and stop after unmount', async () => {
  const src = 'https://artworks.thetvdb.com/a.jpg';
  const { img, error, failures, action } = mount(src, true);
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(img.src, '/api/img?url=' + encodeURIComponent(src));
  action.destroy();
  error();
  assert.equal(failures(), 0);
});

test('failed proxy can recover directly without looping', () => {
  const src = 'https://artworks.thetvdb.com/a.jpg';
  const { img, error, failures, action } = mount('/api/img?url=' + encodeURIComponent(src));
  error();
  assert.equal(img.src, src);
  error();
  assert.equal(failures(), 1);
  action.destroy();
});
