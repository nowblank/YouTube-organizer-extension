// The organizer page in a stand-in browser (jsdom). Made-up channels only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fakeBrowser } from './fixtures/fake-browser.mjs';
import { wait, drag, dataTransfer } from './fixtures/youtube-page.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ch = (n) => 'UC' + String(n).padStart(22, 'x');
const eq = (a, b, m) => assert.deepEqual(JSON.parse(JSON.stringify(a)), b, m);

async function openManager(setup) {
  const html = readFileSync(path.join(ROOT, 'manager/manager.html'), 'utf8').replace(/<script[^>]*><\/script>/g, '');
  const dom = new JSDOM(html, { url: 'chrome-extension://test/manager/manager.html', runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window;
  const b = fakeBrowser();
  w.chrome = b;
  w.structuredClone = structuredClone;
  w.confirm = () => true;
  await setup(b);
  for (const f of ['lib/tree.js', 'lib/ytparse.js', 'lib/store.js', 'lib/autosort.js', 'ui/tree-view.js', 'ui/organizer.js', 'manager/manager.js']) w.eval(readFileSync(path.join(ROOT, f), 'utf8'));
  await wait(100);
  return { w, b, $: (id) => w.document.getElementById(id) };
}

async function withSubs(b) {
  const names = ['Alpha Gaming', 'Beta Hardware', 'Gamma Official', 'Delta Gaming'];
  await b.storage.local.set({
    yso_channels: Object.fromEntries(names.map((t, i) => [ch(i + 1), { t, h: '@' + t.toLowerCase().replace(' ', ''), a: '' }])),
    yso_subs: { ids: names.map((_, i) => ch(i + 1)), complete: true, at: Date.now() - 5 * 60000 }
  });
}

test('shows how many subscriptions there are and when they were read', async () => {
  const { w, $ } = await openManager(withSubs);
  assert.match($('status').textContent, /^4 subscriptions in 0 folders, 4 ungrouped\. Read from YouTube 5 minutes ago\./);
  w.close();
});

test('select several channels and move them in one go', async () => {
  const { w, $ } = await openManager(withSubs);
  $('new').click();
  await wait(50);
  const input = w.document.querySelector('input.rename');
  input.value = 'Gaming';
  input.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter' }));
  await wait(50);
  const row = (id) => w.document.querySelector('.row[data-id="' + id + '"]');
  row(ch(1)).dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  row(ch(4)).dispatchEvent(new w.MouseEvent('click', { bubbles: true, ctrlKey: true }));
  await wait(20);
  assert.equal($('selcount').textContent, '2 channels selected');
  const moveto = $('moveto');
  const gaming = [...moveto.options].find((o) => o.textContent.trim() === 'Gaming').value;
  moveto.value = gaming;
  moveto.dispatchEvent(new w.Event('change'));
  await wait(100);
  const saved = JSON.parse(JSON.stringify((await w.chrome.storage.local.get('yso_tree')).yso_tree));
  eq(saved.folders[gaming].chans.sort(), [ch(1), ch(4)]);
  assert.equal($('selection').hidden, true);
  w.close();
});

test('dragging a selection moves all of it', async () => {
  const { w } = await openManager(withSubs);
  let off;
  // Make a folder through the page's own button, then drag two selected channels onto it.
  w.document.getElementById('new').click();
  await wait(50);
  const input = w.document.querySelector('input.rename');
  input.value = 'Official';
  input.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter' }));
  await wait(50);
  const row = (id) => w.document.querySelector('.row[data-id="' + id + '"]');
  row(ch(2)).dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  row(ch(3)).dispatchEvent(new w.MouseEvent('click', { bubbles: true, shiftKey: true }));
  const folder = [...w.document.querySelectorAll('.row.folder')].find((r) => r.querySelector('.name') && r.querySelector('.name').textContent === 'Official');
  off = folder.dataset.id;
  const dt = dataTransfer();
  drag(w, 'dragstart', row(ch(3)), dt);
  drag(w, 'drop', folder, dt);
  await wait(100);
  const saved = (await w.chrome.storage.local.get('yso_tree')).yso_tree;
  // Ungrouped is A to Z, so Beta to Gamma takes in Delta too, in the order shown.
  eq(saved.folders[off].chans, [ch(2), ch(4), ch(3)]);
  w.close();
});

test('search shows matching channels with their folders', async () => {
  const { w, $ } = await openManager(withSubs);
  $('search').value = 'gaming';
  $('search').dispatchEvent(new w.Event('input'));
  const names = [...w.document.querySelectorAll('.row.channel .name')].map((n) => n.textContent);
  eq(names, ['Alpha Gaming', 'Delta Gaming']);
  w.close();
});
