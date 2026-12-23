// The extension on a stand-in YouTube page: reading subscriptions, the sidebar, drag and drop, the feed filter.
// Needs jsdom (npm install). Made-up channels only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ch, channelRenderer, firstPage, nextPage, guide } from './fixtures/make.mjs';
import { loadYouTube, videoItem, wait, drag, dataTransfer } from './fixtures/youtube-page.mjs';

// Values made inside the page come from another JavaScript world, so compare them as plain data.
const eq = (a, b, m) => assert.deepEqual(JSON.parse(JSON.stringify(a)), b, m);

const PAGES = [
  firstPage([channelRenderer(1, 'Tech Bench', 'TechBench'), channelRenderer(2, 'Pixel Play', 'PixelPlay')], 'TOK'),
  nextPage([channelRenderer(3, 'Studio Official', 'StudioOfficial')], null)
];
const ITEMS = [videoItem('TechBench', 'GPU review'), videoItem('PixelPlay', 'Lets play'), videoItem('StudioOfficial', 'Trailer'), videoItem('NotSubscribed', 'Other')];

async function ready(opts) {
  const yt = loadYouTube(Object.assign({ pages: PAGES, items: ITEMS }, opts));
  const r = await yt.w.__ysoTest.refreshSubs();
  await wait(300);
  return Object.assign(yt, { result: r });
}

const shadowOf = (w) => w.document.getElementById('yso-sidebar').shadowRoot;
const rows = (w) => [...shadowOf(w).querySelectorAll('.row')];
const rowNamed = (w, name) => rows(w).find((r) => (r.querySelector('.name') || {}).textContent === name);

test('reads every page of your subscriptions, signed in as you', async () => {
  const { w, b, calls, sha1, result } = await ready();
  eq(result, { ok: true, count: 3, complete: true });
  eq(calls.map((c) => c.body.browseId || c.body.continuation), ['FEchannels', 'TOK']);
  assert.match(calls[0].url, /^\/youtubei\/v1\/browse\?prettyPrint=false&key=KEY$/);
  const auth = calls[0].opts.headers.Authorization;
  const m = /^SAPISIDHASH (\d+)_([0-9a-f]{40})$/.exec(auth);
  assert.ok(m, auth);
  assert.equal(m[2], sha1(m[1] + ' abc123/xyz https://www.youtube.com'));
  assert.equal(calls[0].opts.credentials, 'same-origin');
  const subs = b.storage.local.data.yso_subs;
  eq(subs.ids, [ch(1), ch(2), ch(3)]);
  assert.equal(b.storage.local.data.yso_channels[ch(3)].h, '@studioofficial');
  w.close();
});

test('falls back to the sidebar list when the All subscriptions page gives nothing', async () => {
  const { w, result } = await ready({ pages: [firstPage([], null), guide([[7, 'Seven', 'seven'], [8, 'Eight', 'eight'], [9, 'Nine', 'nine']])] });
  assert.equal(result.ok, true);
  assert.equal(result.count, 3);
  w.close();
});

test('signed out: says so, changes nothing', async () => {
  const yt = loadYouTube({ pages: PAGES, items: ITEMS });
  yt.cfg.LOGGED_IN = false;
  const r = await yt.w.__ysoTest.refreshSubs();
  eq(r, { ok: false, error: 'signed-out' });
  assert.equal(yt.calls.length, 0);
  yt.w.close();
});

test('the Folders section sits in YouTube\'s sidebar with Ungrouped on top', async () => {
  const { w } = await ready();
  const host = w.document.getElementById('yso-sidebar');
  assert.ok(host, 'section added');
  assert.equal(host.previousElementSibling.id, 'main-section');
  const ung = rowNamed(w, 'Ungrouped');
  assert.equal(ung.querySelector('.count').textContent, '3');
  eq(rows(w).filter((r) => r.dataset.kind === 'channel').map((r) => r.querySelector('.name').textContent),
    ['Pixel Play', 'Studio Official', 'Tech Bench']);
  // YouTube re-draws its sidebar: the section comes back.
  host.remove();
  await wait(400);
  assert.ok(w.document.getElementById('yso-sidebar'));
  w.close();
});

test('drag and drop: channels into folders, folders into folders, never into themselves', async () => {
  const { w } = await ready();
  const T = w.YSOTree;
  let gaming, reviews;
  await w.__ysoTest.change((t) => { gaming = T.addFolder(t, 'Gaming'); reviews = T.addFolder(t, 'Reviews'); });
  await wait(50);

  // A channel from Ungrouped onto Gaming.
  let dt = dataTransfer();
  const tech = rows(w).find((r) => r.dataset.id === ch(1));
  drag(w, 'dragstart', tech, dt);
  const over = drag(w, 'dragover', rowNamed(w, 'Gaming'), dt);
  assert.ok(over.defaultPrevented, 'Gaming accepts the channel');
  drag(w, 'drop', rowNamed(w, 'Gaming'), dt);
  await wait(50);
  eq(w.__ysoTest.model().tree.folders[gaming].chans, [ch(1)]);
  assert.equal(rowNamed(w, 'Ungrouped').querySelector('.count').textContent, '2');

  // Reviews into Gaming.
  dt = dataTransfer();
  drag(w, 'dragstart', rowNamed(w, 'Reviews'), dt);
  drag(w, 'drop', rowNamed(w, 'Gaming'), dt);
  await wait(50);
  let tree = w.__ysoTest.model().tree;
  assert.equal(tree.folders[reviews].parent, gaming);
  assert.equal(rowNamed(w, 'Gaming').querySelector('.count').textContent, '1');

  // Gaming into its own sub folder: refused.
  dt = dataTransfer();
  drag(w, 'dragstart', rowNamed(w, 'Gaming'), dt);
  const no = drag(w, 'dragover', rowNamed(w, 'Reviews'), dt);
  assert.equal(no.defaultPrevented, false);
  drag(w, 'drop', rowNamed(w, 'Reviews'), dt);
  drag(w, 'dragend', rowNamed(w, 'Gaming'), dt);
  await wait(50);
  tree = w.__ysoTest.model().tree;
  assert.equal(tree.folders[gaming].parent, null);

  // A channel moved again leaves its old folder (one place only), and back out to Ungrouped.
  dt = dataTransfer();
  drag(w, 'dragstart', rows(w).find((r) => r.dataset.id === ch(1)), dt);
  drag(w, 'drop', rowNamed(w, 'Reviews'), dt);
  await wait(50);
  tree = w.__ysoTest.model().tree;
  eq(tree.folders[gaming].chans, []);
  eq(tree.folders[reviews].chans, [ch(1)]);
  dt = dataTransfer();
  drag(w, 'dragstart', rows(w).find((r) => r.dataset.id === ch(1)), dt);
  drag(w, 'drop', rowNamed(w, 'Ungrouped'), dt);
  await wait(50);
  eq(w.__ysoTest.model().tree.folders[reviews].chans, []);
  w.close();
});

test('a channel\'s name dragged from the YouTube page lands in the folder', async () => {
  const { w } = await ready();
  const T = w.YSOTree;
  let official;
  await w.__ysoTest.change((t) => { official = T.addFolder(t, 'Official channels'); });
  await wait(50);
  const dt = dataTransfer({ 'text/uri-list': 'https://www.youtube.com/@StudioOfficial', 'text/plain': 'https://www.youtube.com/@StudioOfficial' });
  assert.ok(drag(w, 'dragover', rowNamed(w, 'Official channels'), dt).defaultPrevented);
  drag(w, 'drop', rowNamed(w, 'Official channels'), dt);
  await wait(100);
  eq(w.__ysoTest.model().tree.folders[official].chans, [ch(3)]);
  // A video link is not a channel: nothing moves, a message explains.
  drag(w, 'drop', rowNamed(w, 'Official channels'), dataTransfer({ 'text/uri-list': 'https://www.youtube.com/watch?v=x' }));
  await wait(100);
  assert.match(w.document.getElementById('yso-toast').textContent, /not a channel/);
  w.close();
});

test('the Subscriptions feed shows only the chosen folder (sub folders included)', async () => {
  const { w, b } = await ready();
  const T = w.YSOTree;
  let gaming, reviews;
  await w.__ysoTest.change((t) => {
    gaming = T.addFolder(t, 'Gaming');
    reviews = T.addFolder(t, 'Reviews', gaming);
    T.moveChannel(t, ch(2), gaming);
    T.moveChannel(t, ch(1), reviews);
  });
  await wait(400);
  const bar = w.document.getElementById('yso-feedbar');
  assert.ok(bar, 'folder picker above the feed');
  const select = bar.shadowRoot.querySelector('select');
  eq([...select.options].map((o) => o.textContent.trim()), ['All subscriptions', 'Ungrouped', 'Gaming', 'Reviews']);

  const visible = () => [...w.document.querySelectorAll('ytd-rich-item-renderer')].filter((i) => !i.hasAttribute('data-yso-hidden')).map((i) => i.querySelector('h3').textContent);
  assert.equal(visible().length, 4);

  // Clicking the folder in the sidebar filters the feed.
  rowNamed(w, 'Gaming').querySelector('.name').click();
  await wait(50);
  eq(visible(), ['GPU review', 'Lets play']);
  assert.ok(w.document.querySelector('ytd-rich-section-renderer').hasAttribute('data-yso-hidden'), 'Shorts shelf hidden while filtering');
  assert.equal(b.storage.local.data.yso_feed_filter, gaming);

  select.value = reviews;
  select.dispatchEvent(new w.Event('change'));
  await wait(50);
  eq(visible(), ['GPU review']);

  select.value = T.UNGROUPED;
  select.dispatchEvent(new w.Event('change'));
  await wait(50);
  eq(visible(), ['Trailer']);

  // Videos YouTube loads later are filtered too.
  w.document.querySelector('#contents').insertAdjacentHTML('beforeend', '<ytd-rich-item-renderer><a href="/@TechBench">x</a><h3>Later</h3></ytd-rich-item-renderer>');
  await wait(400);
  eq(visible(), ['Trailer']);

  bar.shadowRoot.querySelector('.clear').click();
  await wait(50);
  assert.equal(visible().length, 5);
  w.close();
});

test('renaming, new sub folders and deleting from the sidebar', async () => {
  const { w } = await ready();
  shadowOf(w).querySelector('.new').click();
  await wait(50);
  const input = shadowOf(w).querySelector('input.rename');
  assert.ok(input, 'a new folder starts with its name ready to type');
  input.value = 'Hardware';
  input.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter' }));
  await wait(50);
  assert.ok(rowNamed(w, 'Hardware'));
  rowNamed(w, 'Hardware').querySelector('.act[title^="New folder inside"]').click();
  await wait(50);
  const sub = shadowOf(w).querySelector('input.rename');
  sub.value = 'Laptops';
  sub.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter' }));
  await wait(50);
  const tree = w.__ysoTest.model().tree;
  const laptops = Object.keys(tree.folders).find((k) => tree.folders[k].name === 'Laptops');
  assert.equal(tree.folders[tree.folders[laptops].parent].name, 'Hardware');
  rowNamed(w, 'Hardware').querySelector('.act[title="Delete folder"]').click();
  await wait(50);
  eq(Object.values(w.__ysoTest.model().tree.folders).map((f) => [f.name, f.parent]), [['Laptops', null]]);
  w.close();
});
