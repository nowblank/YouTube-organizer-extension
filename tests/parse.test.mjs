import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { ch, channelRenderer, firstPage, nextPage, guide } from './fixtures/make.mjs';
const P = createRequire(import.meta.url)('../lib/ytparse.js');

test('reads channels from the All subscriptions page', () => {
  const data = firstPage([channelRenderer(1, 'Tech Bench', 'TechBench'), channelRenderer(2, 'Pixel Play', 'pixel.play')], 'TOKEN1');
  const list = P.extractChannels(data);
  assert.deepEqual(list.map((c) => [c.id, c.t, c.h]), [[ch(1), 'Tech Bench', '@techbench'], [ch(2), 'Pixel Play', '@pixel.play']]);
  assert.equal(list[0].a, 'https://yt3.googleusercontent.com/av1=s176');
  assert.equal(P.findContinuation(data), 'TOKEN1');
});

test('reads the next pages and knows the last one', () => {
  const page = nextPage([channelRenderer(3, 'Studio Official', 'studio')], 'TOKEN2');
  assert.deepEqual(P.extractChannels(page).map((c) => c.id), [ch(3)]);
  assert.equal(P.findContinuation(page), 'TOKEN2');
  assert.equal(P.findContinuation(nextPage([channelRenderer(4, 'Last', 'last')], null)), '');
});

test('the sidebar list skips Home and Your channel, and includes the hidden part', () => {
  const g = guide([[1, 'Tech Bench', 'TechBench'], [2, 'Pixel Play', 'pixelplay'], [3, 'Hidden One', 'hidden']]);
  assert.deepEqual(P.extractChannels(g, { guideOnly: true }).map((c) => c.id), [ch(1), ch(2), ch(3)]);
});

test('odd shapes are skipped, not fatal', () => {
  assert.deepEqual(P.extractChannels(null), []);
  assert.deepEqual(P.extractChannels({ channelRenderer: { channelId: 'nope', title: 'x' } }), []);
  const loop = {}; loop.self = loop;
  assert.deepEqual(P.extractChannels(loop), []);
  // runs-style titles
  const r = channelRenderer(5, 'x', 'five'); r.channelRenderer.title = { runs: [{ text: 'Five ' }, { text: 'Ways' }] };
  assert.equal(P.extractChannels(r)[0].t, 'Five Ways');
});

test('picture addresses are only taken from YouTube\'s picture servers', () => {
  const r = channelRenderer(6, 'Six', 'six');
  r.channelRenderer.thumbnail.thumbnails = [{ url: 'https://evil.example/x.png', width: 88 }];
  assert.equal(P.extractChannels(r)[0].a, '');
});

test('channel links of every kind', () => {
  assert.deepEqual(P.channelFromUrl('https://www.youtube.com/@TechBench/videos'), { handle: '@techbench' });
  assert.deepEqual(P.channelFromUrl('/@%E0%A4%B9%E0%A4%BF%E0%A4%A8%E0%A5%8D%E0%A4%A6%E0%A5%80'), { handle: '@हिन्दी' });
  assert.deepEqual(P.channelFromUrl('https://youtube.com/channel/' + ch(1) + '/featured'), { id: ch(1) });
  assert.deepEqual(P.channelFromUrl('https://m.youtube.com/c/SomeName'), { legacy: 'somename' });
  assert.deepEqual(P.channelFromUrl('/user/OldName'), { legacy: 'oldname' });
  assert.equal(P.channelFromUrl('https://www.youtube.com/watch?v=abc'), null);
  assert.equal(P.channelFromUrl('https://evil.example/@TechBench'), null);
  assert.equal(P.channelFromUrl('not a url at all ::'), null);
});

test('links and names are matched to your saved channels', () => {
  const channels = {
    [ch(1)]: { t: 'Tech Bench', h: '@techbench' },
    [ch(2)]: { t: 'Same Name', h: '@same1' },
    [ch(3)]: { t: 'Same Name', h: '@same2' }
  };
  const r = P.makeResolver(channels);
  assert.equal(r({ handle: '@techbench' }), ch(1));
  assert.equal(r({ id: ch(2) }), ch(2));
  assert.equal(r({ legacy: 'techbench' }), ch(1));
  assert.equal(r({ name: ' tech bench ' }), ch(1));
  assert.equal(r({ name: 'Same Name' }), '', 'two channels with one name: no guess');
  assert.equal(r({ handle: '@unknown' }), '');
  assert.equal(r(null), '');
});
