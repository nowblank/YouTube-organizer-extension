// Version 0.4: keeping your folders safe (updating from older versions, earlier copies, unreadable
// saved data), the problem report, the keyboard, a looser reading of the subscription list,
// never hiding the whole feed, and speed with many channels. Made-up channels only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fakeBrowser } from './fixtures/fake-browser.mjs';
import { ch, channelRenderer, firstPage } from './fixtures/make.mjs';
import { loadYouTube, videoItem, wait } from './fixtures/youtube-page.mjs';

const require = createRequire(import.meta.url);
const T = require('../lib/tree.js');
const P = require('../lib/ytparse.js');

function withChrome(b, fn) {
  const before = globalThis.chrome;
  globalThis.chrome = b;
  return Promise.resolve(fn()).finally(() => { globalThis.chrome = before; });
}
function freshRequire(path, tree) {
  delete require.cache[require.resolve(path)];
  const prev = globalThis.YSOTree;
  globalThis.YSOTree = tree;
  try { return require(path); } finally { globalThis.YSOTree = prev; }
}

for (const old of ['0.1', '0.2', '0.3']) {
  test('updating from version ' + old + ' keeps every folder, sub folder and channel', async () => {
    const b = fakeBrowser();
    const OT = freshRequire('./fixtures/old/' + old + '/tree.js');
    const OS = freshRequire('./fixtures/old/' + old + '/store.js', OT);
    const t = OT.emptyState();
    const hw = OT.addFolder(t, 'Hardware youtubers');
    const gpu = OT.addFolder(t, 'GPUs', hw);
    const deep = OT.addFolder(t, 'Deep', gpu);
    OT.moveChannels(t, [ch(1), ch(2)], gpu);
    OT.moveChannels(t, [ch(3)], deep);
    OT.setOpen(t, gpu, false);
    const prevTree = globalThis.YSOTree;
    globalThis.YSOTree = OT;
    await withChrome(b, () => (OS.saveTreeNow || OS.saveTree)(t));
    globalThis.YSOTree = prevTree;
    globalThis.YSOTree = T;
    const S = freshRequire('../lib/store.js', T);
    const got = await withChrome(b, () => S.load());
    assert.deepEqual(got.tree.top, [hw]);
    assert.deepEqual(got.tree.folders[gpu].chans, [ch(1), ch(2)]);
    assert.equal(got.tree.folders[deep].parent, gpu);
    assert.equal(got.tree.folders[gpu].open, false);
    assert.equal(got.broken, false);
  });
}

test('a copy of your folders is kept before changes, at most one an hour, and can be put back', async () => {
  const b = fakeBrowser();
  const S = freshRequire('../lib/store.js', T);
  await withChrome(b, async () => {
    const t = T.emptyState();
    const f = T.addFolder(t, 'Gaming');
    T.moveChannels(t, [ch(1)], f);
    await S.saveTreeNow(t);
    const t2 = structuredClone(t);
    T.deleteFolder(t2, f);
    await S.saveTreeNow(t2);           // a copy of "Gaming" is kept first
    const t3 = structuredClone(t2);
    T.addFolder(t3, 'Music');
    await S.saveTreeNow(t3);           // within the hour: no second copy
    let copies = await S.loadCopies();
    assert.equal(copies.length, 1);
    assert.equal(Object.values(copies[0].tree.folders)[0].name, 'Gaming');
    assert.equal(await S.keepCopy(t3, true), true, 'a big change always gets a copy');
    copies = await S.loadCopies();
    assert.equal(copies.length, 2);
    for (let i = 0; i < 20; i++) { const x = structuredClone(t3); T.addFolder(x, 'n' + i); await S.keepCopy(x, true); }
    assert.equal((await S.loadCopies()).length, 12, 'only the last 12 are kept');
  });
});

test('saved folders that can\'t be read are never written over, and the newest copy is used', async () => {
  const b = fakeBrowser();
  const S = freshRequire('../lib/store.js', T);
  await withChrome(b, async () => {
    const t = T.emptyState();
    T.addFolder(t, 'Official channels');
    await S.keepCopy(t, true);
    b.storage.local.data.yso_tree = 'not a tree';
    const got = await S.load();
    assert.equal(got.broken, true);
    assert.equal(Object.values(got.tree.folders)[0].name, 'Official channels');
    assert.equal(b.storage.local.data.yso_broken.data, 'not a tree', 'the unreadable data is kept');
  });
});

test('newer folders from another computer: a copy of these is kept first', async () => {
  const b = fakeBrowser();
  const S = freshRequire('../lib/store.js', T);
  await withChrome(b, async () => {
    const here = T.emptyState();
    T.addFolder(here, 'Mine here');
    here.at = 1000;
    b.storage.local.data.yso_tree = here;
    const there = T.emptyState();
    T.addFolder(there, 'From the other computer');
    there.at = 5000;
    await S.writeSyncTree(b, there);
    const got = await S.load();
    assert.equal(Object.values(got.tree.folders)[0].name, 'From the other computer');
    const copies = await S.loadCopies();
    assert.equal(Object.values(copies[0].tree.folders)[0].name, 'Mine here');
  });
});

test('the problem report text has no names, handles, ids or links in it', () => {
  const S = freshRequire('../lib/store.js', T);
  const out = S.scrub('fetch https://www.youtube.com/@SecretChannel failed for UCabcdefghijklmnopqrstuv and me@example.com');
  assert.doesNotMatch(out, /SecretChannel|UCabc|example\.com|https/);
});

const SUBS = [[1, 'Bench Lab', 'BenchLab'], [2, 'Silicon Weekly', 'SiliconWeekly'], [3, 'Pixel Quest', 'PixelQuest']];
async function page(opts) {
  const yt = loadYouTube(Object.assign({ pages: () => firstPage(SUBS.map(([n, t, h]) => channelRenderer(n, t, h)), null) }, opts));
  await yt.w.__ysoTest.refreshSubs();
  await wait(400);
  return yt;
}

test('the problem report on the page: counts and what it saw, no channel or folder names', async () => {
  const { w } = await page();
  const T2 = w.YSOTree;
  await w.__ysoTest.change((t) => { const f = T2.addFolder(t, 'My secret folder'); T2.moveChannels(t, [ch(1)], f); });
  w.__ysoTest.togglePanel(true);
  const root = w.document.getElementById('yso-panel').shadowRoot;
  root.getElementById('report').click();
  await wait(1800);
  const text = root.getElementById('reportbox').value;
  assert.match(text, /Version: 0\.4\.0/);
  assert.match(text, /Subscriptions: 3 read/);
  assert.match(text, /Folders: 1, up to 1 levels; channels in folders: 1; ungrouped: 2/);
  assert.match(text, /Page helper: answering/);
  assert.match(text, /found 3 subscriptions/);
  assert.doesNotMatch(text, /secret|Bench|Silicon|Pixel|UCx/i);
  w.close();
});

test('earlier copies are listed in the organizer and one can be put back', async () => {
  const { w } = await page();
  const T2 = w.YSOTree;
  let f;
  await w.__ysoTest.change((t) => { f = T2.addFolder(t, 'Tech'); T2.moveChannels(t, [ch(1), ch(2)], f); });
  await w.__ysoTest.change((t) => T2.deleteFolder(t, f));
  w.__ysoTest.togglePanel(true);
  const root = w.document.getElementById('yso-panel').shadowRoot;
  const safety = root.getElementById('safety');
  safety.open = true;
  safety.dispatchEvent(new w.Event('toggle'));
  await wait(100);
  const items = root.querySelectorAll('#copies li');
  assert.equal(items.length, 1);
  assert.match(items[0].textContent, /1 folder, 2 channels in folders/);
  items[0].querySelector('.putback').click();
  await wait(200);
  assert.equal(Object.values(w.__ysoTest.model().tree.folders)[0].name, 'Tech');
  w.close();
});

test('first run: the organizer says where to start', async () => {
  const { w } = await page();
  w.__ysoTest.togglePanel(true);
  const root = w.document.getElementById('yso-panel').shadowRoot;
  assert.equal(root.getElementById('welcome').hidden, false);
  await w.__ysoTest.change((t) => w.YSOTree.addFolder(t, 'Music'));
  assert.equal(root.getElementById('welcome').hidden, true);
  w.close();
});

test('the keyboard: arrows move, Right opens, Alt+Down moves a folder, Delete puts a channel back', async () => {
  const { w } = await page();
  const T2 = w.YSOTree;
  let a, bb;
  await w.__ysoTest.change((t) => { a = T2.addFolder(t, 'A'); bb = T2.addFolder(t, 'B'); T2.moveChannels(t, [ch(1)], a); T2.setOpen(t, a, false); });
  w.__ysoTest.togglePanel(true);
  const root = w.document.getElementById('yso-panel').shadowRoot;
  const key = (k, extra) => root.activeElement.dispatchEvent(new w.KeyboardEvent('keydown', Object.assign({ key: k, bubbles: true, composed: true }, extra)));
  const rows = () => [...root.querySelectorAll('#tree .row[data-kind]')].filter((r) => r.dataset.kind !== 'end');
  assert.equal(rows().filter((r) => r.tabIndex === 0).length, 1, 'one row to Tab to');
  rows()[0].focus();
  assert.equal(root.activeElement.dataset.kind, 'ungrouped');
  key('End');
  assert.equal(root.activeElement.dataset.id, bb);
  key('ArrowUp');
  assert.equal(root.activeElement.dataset.id, a);
  key('ArrowRight');
  await wait(50);
  assert.equal(w.__ysoTest.model().tree.folders[a].open, true, 'opened');
  assert.equal(root.activeElement.dataset.id, a, 'still on the same folder after it redraws');
  key('ArrowDown');
  assert.equal(root.activeElement.dataset.id, ch(1));
  key('Delete');
  await wait(50);
  assert.equal(T2.folderOf(w.__ysoTest.model().tree, ch(1)), null, 'back in Ungrouped');
  rows().find((r) => r.dataset.id === a).focus();
  key('ArrowDown', { altKey: true });
  await wait(50);
  assert.equal(JSON.stringify(w.__ysoTest.model().tree.top), JSON.stringify([bb, a]));
  w.close();
});

test('a looser reading finds the subscriptions when YouTube draws the list differently', () => {
  const vm = (n, title, handle) => ({ listItemViewModel: {
    title: { content: title }, subtitle: { content: '@' + handle },
    avatar: { avatarViewModel: { image: { sources: [{ url: 'https://yt3.googleusercontent.com/x' + n, width: 88 }] } } },
    rendererContext: { commandContext: { onTap: { innertubeCommand: { browseEndpoint: { browseId: ch(n), canonicalBaseUrl: '/@' + handle } } } } } } });
  const data = { contents: { sectionListRenderer: { contents: [{ itemSectionRenderer: { contents: [vm(1, 'Bench Lab', 'BenchLab'), vm(2, 'Pixel Quest', 'PixelQuest')] } }] } } };
  assert.deepEqual(P.extractChannels(data), [], 'the strict reading knows none of it');
  const got = P.extractChannelsLoose(data);
  assert.deepEqual(got.map((c) => [c.id, c.t, c.h]), [[ch(1), 'Bench Lab', '@benchlab'], [ch(2), 'Pixel Quest', '@pixelquest']]);
  assert.match(got[0].a, /googleusercontent/);
});

test('the feed filter never hides every video when YouTube changes how videos link to channels', async () => {
  const odd = (i) => `<ytd-rich-item-renderer><a id="thumbnail" href="/watch?v=v${i}"></a><span>Video ${i}</span></ytd-rich-item-renderer>`;
  const { w } = await page({ items: Array.from({ length: 8 }, (_, i) => odd(i)) });
  const T2 = w.YSOTree;
  let f;
  await w.__ysoTest.change((t) => { f = T2.addFolder(t, 'Tech'); T2.moveChannels(t, [ch(1)], f); });
  w.YSOStore.saveFilter(f);
  await wait(400);
  w.__ysoTest.applyFilter();
  assert.equal(w.document.querySelectorAll('ytd-rich-item-renderer[data-yso-hidden]').length, 0);
  w.close();
});

test('speed: 1,500 subscriptions in 60 folders draw quickly', async () => {
  const many = Array.from({ length: 1500 }, (_, i) => [i + 1, 'Channel ' + (i + 1), 'Chan' + (i + 1)]);
  const { w } = loadYouTube({ pages: () => firstPage(many.map(([n, t, h]) => channelRenderer(n, t, h)), null) });
  await w.__ysoTest.refreshSubs();
  await wait(300);
  const T2 = w.YSOTree;
  await w.__ysoTest.change((t) => {
    for (let i = 0; i < 60; i++) { const f = T2.addFolder(t, 'Folder ' + i); T2.moveChannels(t, many.slice(i * 20, i * 20 + 20).map(([n]) => ch(n)), f); }
  });
  // The whole list, every folder open, as the organizer draws it. (The test page itself is far
  // slower than a browser at drawing inside the extension's own sections, so it is timed alone.)
  const box = w.document.createElement('div');
  w.document.body.append(box);
  const view = w.YSOTreeView.create(box, { change: () => {}, openChannel: () => {} });
  const started = Date.now();
  view.update(w.__ysoTest.model());
  const ms = Date.now() - started;
  assert.equal(box.querySelectorAll('.row.channel').length, 1500);
  assert.ok(ms < 1500, 'took ' + ms + ' ms');
  // Auto-sort's matching for all 1,500.
  const A = w.YSOAutosort;
  const t0 = Date.now();
  A.suggest({ tree: w.__ysoTest.model().tree, channels: w.__ysoTest.model().channels, about: {}, ids: many.map(([n]) => ch(n)) });
  assert.ok(Date.now() - t0 < 3000, 'auto-sort took ' + (Date.now() - t0) + ' ms');
  w.close();
});
