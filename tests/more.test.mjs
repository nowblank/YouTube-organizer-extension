// Version 0.2 additions on the stand-in YouTube page: dragging whole video cards, the right-click
// menu, Undo, a shorter Ungrouped list, hiding the section, and safer partial reads. Made-up channels only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { ch, channelRenderer, firstPage, nextPage } from './fixtures/make.mjs';
import { loadYouTube, videoItem, wait, drag, dataTransfer } from './fixtures/youtube-page.mjs';
import { fakeBrowser } from './fixtures/fake-browser.mjs';

const require = createRequire(import.meta.url);
const eq = (a, b, m) => assert.deepEqual(JSON.parse(JSON.stringify(a)), b, m);
const PAGES = [
  firstPage([channelRenderer(1, 'Tech Bench', 'TechBench'), channelRenderer(2, 'Pixel Play', 'PixelPlay')], 'TOK'),
  nextPage([channelRenderer(3, 'Studio Official', 'StudioOfficial')], null)
];
const ITEMS = [videoItem('TechBench', 'GPU review'), videoItem('PixelPlay', 'Lets play'), videoItem('StudioOfficial', 'Trailer')];

async function ready(opts) {
  const yt = loadYouTube(Object.assign({ pages: PAGES, items: ITEMS }, opts));
  await yt.w.__ysoTest.refreshSubs();
  await wait(300);
  return yt;
}
const shadowOf = (w) => w.document.getElementById('yso-sidebar').shadowRoot;
const rowNamed = (w, name) => [...shadowOf(w).querySelectorAll('.row')].find((r) => (r.querySelector('.name') || {}).textContent === name);

async function folder(w, name) {
  let id;
  await w.__ysoTest.change((t) => { id = w.YSOTree.addFolder(t, name); });
  await wait(50);
  return id;
}

test('dragging a whole video card (its picture or title) moves that video\'s channel', async () => {
  const { w } = await ready();
  const gaming = await folder(w, 'Gaming');
  const thumb = [...w.document.querySelectorAll('a#thumbnail')][1]; // "Lets play" by Pixel Play
  const dt = dataTransfer({ 'text/uri-list': 'https://www.youtube.com/watch?v=Letsplay' });
  drag(w, 'dragstart', thumb, dt);
  assert.ok(dt.types.includes('application/x-yso-channel'), 'the card\'s channel is added to the drag');
  assert.ok(drag(w, 'dragover', rowNamed(w, 'Gaming'), dt).defaultPrevented);
  drag(w, 'drop', rowNamed(w, 'Gaming'), dt);
  await wait(100);
  eq(w.__ysoTest.model().tree.folders[gaming].chans, [ch(2)]);
  w.close();
});

test('a channel picture dragged on its own is matched by the picture', async () => {
  const { w } = await ready();
  const off = await folder(w, 'Official');
  const dt = dataTransfer({ 'text/html': '<img src="https://yt3.ggpht.com/av3=s48-c-k">' });
  drag(w, 'drop', rowNamed(w, 'Official'), dt);
  await wait(100);
  eq(w.__ysoTest.model().tree.folders[off].chans, [ch(3)]);
  w.close();
});

test('Undo puts a move back', async () => {
  const { w } = await ready();
  const gaming = await folder(w, 'Gaming');
  const dt = dataTransfer();
  drag(w, 'dragstart', [...shadowOf(w).querySelectorAll('.row.channel')].find((r) => r.dataset.id === ch(1)), dt);
  drag(w, 'drop', rowNamed(w, 'Gaming'), dt);
  await wait(100);
  eq(w.__ysoTest.model().tree.folders[gaming].chans, [ch(1)]);
  const toast = w.document.getElementById('yso-toast');
  assert.match(toast.textContent, /Moved "Tech Bench" to "Gaming"/);
  toast.querySelector('button').click();
  await wait(100);
  eq(w.__ysoTest.model().tree.folders[gaming].chans, []);
  w.close();
});

test('right-click a video and move its channel from the menu', async () => {
  const { w } = await ready();
  const official = await folder(w, 'Official');
  const title = [...w.document.querySelectorAll('h3 a')].find((a) => a.textContent === 'Trailer');
  title.dispatchEvent(new w.MouseEvent('contextmenu', { bubbles: true }));
  const r = await w.__ysoTest.moveFromMenu(null, official);
  eq(r, { ok: true, id: ch(3) });
  eq(w.__ysoTest.model().tree.folders[official].chans, [ch(3)]);
  // A channel link passed straight from the menu works too, and Ungrouped takes it back out.
  await w.__ysoTest.moveFromMenu({ handle: '@studioofficial' }, null);
  eq(w.__ysoTest.model().tree.folders[official].chans, []);
  w.close();
});

test('a long Ungrouped list shows 25 in the sidebar until you ask for all', async () => {
  const many = Array.from({ length: 30 }, (_, i) => channelRenderer(100 + i, 'Channel ' + String(i).padStart(2, '0'), 'c' + i));
  const { w } = await ready({ pages: [firstPage(many, null)] });
  const channels = () => shadowOf(w).querySelectorAll('.row.channel').length;
  assert.equal(channels(), 25);
  const more = shadowOf(w).querySelector('.row.more button');
  assert.equal(more.textContent, 'Show all 30');
  more.click();
  assert.equal(channels(), 30);
  w.close();
});

test('the Folders section can be folded away, and stays that way', async () => {
  const { w, b } = await ready();
  const toggle = shadowOf(w).querySelector('.head .arrow');
  assert.equal(shadowOf(w).querySelector('.body').hidden, false);
  toggle.click();
  await wait(50);
  assert.equal(shadowOf(w).querySelector('.body').hidden, true);
  assert.equal(b.storage.local.data.yso_ui.sidebarOpen, false);
  w.close();
});

test('subscribing on YouTube reads the list again soon after', async () => {
  const { w, calls } = await ready({ pages: [...PAGES, firstPage([channelRenderer(9, 'New One', 'newone')], null)] });
  const btn = w.document.createElement('ytd-subscribe-button-renderer');
  btn.innerHTML = '<button>Subscribe</button>';
  w.document.body.append(btn);
  const before = calls.length;
  btn.querySelector('button').click();
  await wait(4300);
  assert.equal(calls.length, before + 1);
  assert.ok(w.__ysoTest.model().subs.ids.includes(ch(9)));
  w.close();
});

test('videos YouTube re-uses for other videos are checked again', async () => {
  const { w } = await ready();
  const gaming = await folder(w, 'Gaming');
  await w.__ysoTest.change((t) => w.YSOTree.moveChannel(t, ch(1), gaming));
  w.document.defaultView.chrome.storage.local.set({ yso_feed_filter: gaming });
  await wait(400);
  const items = [...w.document.querySelectorAll('ytd-rich-item-renderer')];
  assert.equal(items[0].hasAttribute('data-yso-hidden'), false);
  assert.equal(items[1].hasAttribute('data-yso-hidden'), true);
  // YouTube puts a Tech Bench video into the second card.
  for (const a of items[1].querySelectorAll('a')) a.setAttribute('href', a.getAttribute('href').replace('PixelPlay', 'TechBench').replace('Letsplay', 'Other'));
  w.__ysoTest.applyFilter();
  assert.equal(items[1].hasAttribute('data-yso-hidden'), false);
  w.close();
});

test('a read that stops part way keeps the channels read before', async () => {
  const b = fakeBrowser();
  globalThis.chrome = b;
  globalThis.YSOTree = require('../lib/tree.js');
  const S = require('../lib/store.js');
  await S.saveChannels([{ id: ch(1), t: 'A' }, { id: ch(2), t: 'B' }], true);
  const r = await S.saveChannels([{ id: ch(2), t: 'B' }], false);
  eq(r.subs.ids, [ch(2), ch(1)]);
  const full = await S.saveChannels([{ id: ch(2), t: 'B' }], true);
  eq(full.subs.ids, [ch(2)], 'a complete read is taken as it is');
});

test('the right-click menu lists every folder, sub folders as sub menus', async () => {
  const b = fakeBrowser();
  const created = [];
  b.contextMenus = { removeAll: async () => { created.length = 0; }, create: (o) => created.push(o), onClicked: { addListener: () => {} } };
  b.runtime.onInstalled = { addListener: () => {} };
  b.runtime.onStartup = { addListener: () => {} };
  const T = require('../lib/tree.js');
  const t = T.emptyState();
  const g = T.addFolder(t, 'Gaming & fun');
  const r = T.addFolder(t, 'Reviews', g);
  T.addFolder(t, 'Official');
  await b.storage.local.set({ yso_tree: t });
  const ctx = { chrome: b, setTimeout, clearTimeout, console };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  for (const f of ['lib/tree.js', 'lib/ytparse.js', 'lib/store.js', 'background.js']) vm.runInContext(readFileSync(new URL('../' + f, import.meta.url), 'utf8'), ctx);
  await ctx.buildMenus();
  const titles = created.map((c) => [c.title || c.type, c.parentId || '']);
  eq(titles, [
    ['Move channel to folder', ''],
    ['Ungrouped', 'yso-root'],
    ['separator', 'yso-root'],
    ['Gaming && fun', 'yso-root'],
    ['Into "Gaming && fun"', 'yso-f:' + g],
    ['Reviews', 'yso-f:' + g],
    ['Official', 'yso-root']
  ]);
  assert.ok(created.find((c) => c.id === 'yso-to:' + r));
});
