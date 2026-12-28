// Version 0.3: the organizer on the YouTube page, updating live; starting in open tabs and after
// updates; auto-sort from the page. Made-up channels only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { ch, channelRenderer, firstPage } from './fixtures/make.mjs';
import { loadYouTube, videoItem, wait } from './fixtures/youtube-page.mjs';
import { fakeBrowser } from './fixtures/fake-browser.mjs';

const require = createRequire(import.meta.url);
const P = require('../lib/ytparse.js');
const eq = (a, b, m) => assert.deepEqual(JSON.parse(JSON.stringify(a)), b, m);

const SUBS = [
  [1, 'Bench Lab', 'BenchLab', 'pc hardware gpu reviews', 'GPU, CPU and motherboard reviews with real benchmarks.', ['RTX 5080 benchmark', 'Best budget CPU', 'Motherboard problem']],
  [2, 'Silicon Weekly', 'SiliconWeekly', 'tech news hardware laptops', 'Chips, laptops and the tech industry.', ['Intel changed everything', 'Laptop to buy', 'Ryzen teardown']],
  [3, 'Pixel Quest', 'PixelQuest', 'gaming lets play', 'Let\'s plays, walkthroughs and speedruns.', ['Elden Ring boss fight', 'Minecraft survival day 100', 'Speedrun attempt']],
  [4, 'Controller Club', 'ControllerClub', 'video games news', 'Video game news from PlayStation, Xbox and Nintendo.', ['Zelda review', 'Indie games of the year', 'Xbox showcase']],
  [5, 'Random Thoughts', 'RandomThoughts', '', 'Hi, I post sometimes.', ['My week', 'Update']]
];

function channelPage(row) {
  const [, , , k, d, v] = row;
  return {
    metadata: { channelMetadataRenderer: { description: d, keywords: k } },
    contents: { twoColumnBrowseResultsRenderer: { tabs: [{ tabRenderer: { content: { richGridRenderer: { contents: v.map((t) => ({ richItemRenderer: { content: { videoRenderer: { title: { runs: [{ text: t }] } } } } })) } } } }] } }
  };
}

function answers(body) {
  if (body.browseId === 'FEchannels') return firstPage(SUBS.map(([n, t, h]) => channelRenderer(n, t, h)), null);
  const row = SUBS.find(([n]) => ch(n) === body.browseId);
  return row ? channelPage(row) : null;
}

async function ready(opts) {
  const yt = loadYouTube(Object.assign({ pages: answers, items: [videoItem('BenchLab', 'GPU test'), videoItem('PixelQuest', 'Boss fight')] }, opts));
  await yt.w.__ysoTest.refreshSubs();
  await wait(300);
  return yt;
}
const panelRoot = (w) => w.document.getElementById('yso-panel').shadowRoot;
const sideRoot = (w) => w.document.getElementById('yso-sidebar').shadowRoot;

test('a folder button in YouTube\'s top bar opens the full organizer on the page', async () => {
  const { w } = await ready();
  const host = w.document.getElementById('yso-topbtn');
  assert.ok(host, 'button added');
  assert.equal(host.parentNode.id, 'end');
  host.shadowRoot.querySelector('button').click();
  const panel = w.document.getElementById('yso-panel');
  assert.equal(panel.hidden, false);
  const root = panelRoot(w);
  assert.match(root.getElementById('status').textContent, /^5 subscriptions in 0 folders, 5 ungrouped/);
  assert.ok(root.getElementById('autosort'));
  // Esc closes it.
  root.getElementById('tree').dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(panel.hidden, true);
  w.close();
});

test('changes show at once everywhere: panel, sidebar, and changes made in another tab', async () => {
  const { w, b } = await ready();
  w.__ysoTest.togglePanel(true);
  const root = panelRoot(w);
  root.getElementById('new').click();
  await wait(50);
  const input = root.querySelector('input.rename');
  input.value = 'Hardware';
  input.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter' }));
  await wait(50);
  const names = (r) => [...r.querySelectorAll('.row.folder .name')].map((n) => n.textContent);
  assert.ok(names(sideRoot(w)).includes('Hardware'), 'sidebar shows the new folder at once');
  // Another tab (or the organizer page) adds a folder: this page follows without reloading.
  const T = w.YSOTree;
  const tree = structuredClone(JSON.parse(JSON.stringify(w.__ysoTest.model().tree)));
  T.addFolder(tree, 'From another tab');
  tree.at = Date.now();
  await b.storage.local.set({ yso_tree: tree });
  await wait(100);
  assert.ok(names(sideRoot(w)).includes('From another tab'));
  assert.ok(names(root).includes('From another tab'));
  w.close();
});

test('auto-sort from the page: suggests, you check, one move, one Undo', async () => {
  const { w, b, calls } = await ready();
  w.__ysoTest.togglePanel(true);
  const root = panelRoot(w);
  root.getElementById('autosort').click();
  for (let i = 0; i < 40 && !root.querySelector('.srow'); i++) await wait(50);
  const rows = [...root.querySelectorAll('.srow')];
  assert.equal(rows.length, 5, 'every Ungrouped channel listed');
  assert.ok(calls.filter((c) => /^UC/.test(c.body.browseId || '')).length === 5, 'read what each channel is about');
  const picked = Object.fromEntries(rows.map((r) => [r.querySelector('.sname').textContent, [r.querySelector('input').checked, r.querySelector('select').selectedOptions[0].textContent]]));
  eq(picked['Bench Lab'], [true, 'New folder: Tech & hardware']);
  eq(picked['Pixel Quest'], [true, 'New folder: Gaming']);
  assert.equal(picked['Random Thoughts'][0], false, 'unclear channel not ticked');
  // Saved for next time, so a second sort doesn't read them again.
  assert.equal(Object.keys(b.storage.local.data.yso_about).length, 5);
  const apply = [...root.querySelectorAll('.review-foot button')][0];
  assert.equal(apply.textContent, 'Move 4 channels');
  apply.click();
  await wait(100);
  const tree = w.__ysoTest.model().tree;
  const folders = w.YSOTree.flatten(tree).map((f) => [f.name, tree.folders[f.id].chans.length]);
  eq(folders, [['Tech & hardware', 2], ['Gaming', 2]]);
  // One Undo takes the whole sort back.
  const toast = w.document.getElementById('yso-toast');
  assert.match(toast.textContent, /Auto-sorted 4 channels/);
  toast.querySelector('button').click();
  await wait(100);
  eq(Object.keys(w.__ysoTest.model().tree.folders), []);
  w.close();
});

test('after an update, the new copy takes over from the old one in an open tab', async () => {
  const { w } = await ready({
    before: (win) => {
      // What an old copy leaves behind: its sidebar section, and a check that says it has stopped.
      const old = win.document.createElement('div');
      old.id = 'yso-sidebar';
      old.className = 'old-copy';
      win.document.body.append(old);
      win.__ysoContent = () => false;
    }
  });
  const all = w.document.querySelectorAll('#yso-sidebar');
  assert.equal(all.length, 1);
  assert.notEqual(all[0].className, 'old-copy');
  assert.ok(all[0].shadowRoot.querySelector('.row'));
  w.close();
});

test('the Folders section also goes into the sidebar YouTube slides in on narrow windows', async () => {
  const { w } = await ready({ guideInDrawer: true });
  const host = w.document.getElementById('yso-sidebar');
  assert.ok(host && host.closest('tp-yt-app-drawer'));
  w.close();
});

test('installing or updating starts the extension in YouTube tabs that were already open', async () => {
  const b = fakeBrowser();
  const ran = [];
  b.scripting = { executeScript: async (o) => { ran.push(o); }, insertCSS: async (o) => { ran.push(o); } };
  b.tabs.query = async ({ url }) => (url === 'https://www.youtube.com/*' ? [{ id: 7, url: 'https://www.youtube.com/' }] : []);
  b.runtime.getManifest = () => JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));
  let installed;
  b.runtime.onInstalled = { addListener: (f) => { installed = f; } };
  b.runtime.onStartup = { addListener: () => {} };
  b.contextMenus = { removeAll: async () => {}, create: () => {}, onClicked: { addListener: () => {} } };
  b.commands = { onCommand: { addListener: () => {} } };
  const ctx = { chrome: b, setTimeout, clearTimeout, console };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  for (const f of ['lib/tree.js', 'lib/ytparse.js', 'lib/store.js', 'background.js']) vm.runInContext(readFileSync(new URL('../' + f, import.meta.url), 'utf8'), ctx);
  installed({ reason: 'update' });
  await wait(50);
  const worlds = ran.filter((r) => r.files && r.world).map((r) => [r.world, r.files[r.files.length - 1]]);
  eq(worlds, [['MAIN', 'content/bridge.js'], ['ISOLATED', 'content/content.js']]);
  assert.ok(ran.some((r) => r.files && r.files.includes('content/content.css') && !r.world), 'page styles added too');
});

test('reads a channel\'s description, keywords and recent video titles', () => {
  const a = P.extractAbout(channelPage(SUBS[0]));
  eq(a, { d: SUBS[0][4], k: SUBS[0][3], v: SUBS[0][5] });
  eq(P.extractAbout(null), { d: '', k: '', v: [] });
});
