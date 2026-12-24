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

test('old TMDB snapshots retry original and its proxy before smaller versions, then fail once', () => {
  const base = 'https://image.tmdb.org/t/p/';
  const { img, error, failures, action } = mount(base + 'w500/a.jpg');
  for (const expected of [base + 'original/a.jpg', '/api/img?url=' + encodeURIComponent(base + 'original/a.jpg'), base + 'w300/a.jpg',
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

import { buildTmdbStillUrl, tmdbStill, hasTmdbStill, applyEpisodeArt } from '../src/lib/shared/episodeArt.ts';

test('new and cached episode stills request the original file', () => {
  const full = 'https://image.tmdb.org/t/p/original/episode.jpg';
  assert.equal(buildTmdbStillUrl('/episode.jpg'), full);
  assert.equal(buildTmdbStillUrl('episode.jpg'), full);
  assert.equal(buildTmdbStillUrl(null), null);
  for (const size of ['w300', 'w500', 'original']) {
    const src = full.replace('original', size);
    assert.equal(tmdbStill(src), full);
    assert.equal(tmdbStill('/api/img?url=' + encodeURIComponent(src)), full);
  }
  const mounted = mount(full);
  mounted.error();
  assert.equal(mounted.img.src, '/api/img?url=' + encodeURIComponent(full));
  mounted.action.destroy();
});

test('AniList stills allow TMDB upgrades and survive failed lookups', () => {
  const item = {isEpisodeStill:true, episodeThumbnail:'https://example.org/a.jpg', thumbnailSource:'anilist'};
  assert.equal(hasTmdbStill(item), false);
  const poster = {isEpisodeStill:false,episodeThumbnail:'poster.jpg',thumbnailSource:'series-art'};
  assert.equal(applyEpisodeArt(item,poster).episodeThumbnail,item.episodeThumbnail);
  const upgraded = applyEpisodeArt(item, {isEpisodeStill:true,episodeThumbnail:buildTmdbStillUrl('/ep.jpg'),thumbnailSource:'tmdb'});
  assert.equal(hasTmdbStill(upgraded), true);
  assert.equal(applyEpisodeArt(upgraded,item).thumbnailSource,'tmdb');
});

test('repeated snapshot images are flagged across TMDB sizes', async () => {
  const {repeatedStills} = await import('../src/lib/shared/episodeArt.ts');
  const first = buildTmdbStillUrl('one.jpg');
  assert.deepEqual([...repeatedStills([{thumbnail:first},{thumbnail:first.replace('original','w300')},
    {thumbnail:buildTmdbStillUrl('two.jpg')}])],[first]);
});

test('detail cards preserve spoiler protection without repeating the series poster', async () => {
  const {episodeCardImage,repeatedStills} = await import('../src/lib/shared/episodeArt.ts');
  const a = buildTmdbStillUrl('first.jpg');
  const b = buildTmdbStillUrl('second.jpg');
  const duplicate = repeatedStills([{thumbnail:a},{thumbnail:a+'?v=2',isUpcoming:true}]);
  assert.equal(episodeCardImage(a,true,new Set(),{}),null);
  assert.equal(episodeCardImage(a,false,duplicate,{}),null);
  assert.equal(episodeCardImage(b,false,duplicate,{}),b);
  assert.equal(episodeCardImage(b,false,duplicate,{[b]:true}),null);
});

test('existing spoiler shield settings keep text hidden and allow distinct episode art', async () => {
  const {parsePreferences} = await import('../src/lib/shared/plus.ts');
  const {episodeCardImage} = await import('../src/lib/shared/episodeArt.ts');
  const settings = parsePreferences('{"shield":true}');
  assert.equal(settings.shield,true);
  const urls = ['first.jpg','second.jpg'].map(buildTmdbStillUrl);
  assert.deepEqual(urls.map(src=>episodeCardImage(src,settings.hideThumbnails===true,new Set(),{})),urls);
  const hidden = parsePreferences('{"shield":false,"hideThumbnails":true}');
  assert.equal(episodeCardImage(urls[0],hidden.hideThumbnails,new Set(),{}),null);
});
