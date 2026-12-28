// Your groups inside YouTube's own Subscriptions list in the left sidebar, updating live.
// Made-up channels on a stand-in page; the real signed-in sidebar has not been tried.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ch, channelRenderer, firstPage } from './fixtures/make.mjs';
import { loadYouTube, wait } from './fixtures/youtube-page.mjs';

const SUBS = [[1, 'Bench Lab', 'BenchLab'], [2, 'Silicon Weekly', 'SiliconWeekly'], [3, 'Pixel Quest', 'PixelQuest'], [4, 'Controller Club', 'ControllerClub']];
const GUIDE = [[1, 'Bench Lab', 'BenchLab', { n: 1 }], [3, 'Pixel Quest', 'PixelQuest', { l: 1 }], [2, 'Silicon Weekly', 'SiliconWeekly'], [4, 'Controller Club', 'ControllerClub']];

async function ready(opts) {
  const yt = loadYouTube(Object.assign({ pages: () => firstPage(SUBS.map(([n, t, h]) => channelRenderer(n, t, h)), null), subsSection: GUIDE }, opts));
  await yt.w.__ysoTest.refreshSubs();
  await wait(700);
  return yt;
}
const side = (w) => w.document.getElementById('yso-sidebar');
const names = (w) => [...side(w).shadowRoot.querySelectorAll('.row .name')].map((n) => n.textContent);
const ytRows = (w) => [...w.document.querySelectorAll('#subs-section ytd-guide-entry-renderer, #subs-section ytd-guide-collapsible-entry-renderer')];
const shown = (w, el) => !el.closest('[data-yso-grouped]');

test('your groups appear inside YouTube\'s Subscriptions list, in place of its flat list', async () => {
  const { w } = await ready();
  const host = side(w);
  const sec = w.document.getElementById('subs-section');
  assert.ok(sec.contains(host), 'inside the Subscriptions section');
  assert.equal(host.nextElementSibling.id, 'items', 'under its title, above its rows');
  assert.equal(w.document.querySelectorAll('#yso-sidebar').length, 1, 'listed once, no second section');
  assert.equal(sec.getAttribute('data-yso-subs'), '1', 'found by YouTube\'s own page data');
  // YouTube's own channel rows and its "Show more" are hidden; the title stays.
  for (const row of ytRows(w)) assert.equal(shown(w, row), false);
  assert.ok(shown(w, sec.querySelector('h3')));
  // Explore (YouTube's own Music and Gaming channels) is left alone.
  assert.equal(w.document.querySelectorAll('#explore-section [data-yso-grouped]').length, 0);
  assert.equal(host.shadowRoot.querySelector('.title').textContent, 'Your groups');
  assert.equal(host.shadowRoot.querySelector('.all').hidden, false, 'an All subscriptions link in place of YouTube\'s');
  w.close();
});

test('it keeps YouTube\'s dot for new videos and its live badge', async () => {
  const { w, setSubsData } = await ready();
  const root = side(w).shadowRoot;
  const row = (id) => root.querySelector('.row.channel[data-id="' + id + '"]');
  assert.ok(row(ch(1)).querySelector('.dot'), 'new videos');
  assert.ok(row(ch(3)).querySelector('.live'), 'live');
  assert.equal(row(ch(2)).querySelector('.dot, .live'), null);
  // YouTube's list changes (the stream ended, new videos elsewhere): the groups follow.
  setSubsData([[1, 'Bench Lab', 'BenchLab'], [3, 'Pixel Quest', 'PixelQuest'], [2, 'Silicon Weekly', 'SiliconWeekly', { n: 1 }], [4, 'Controller Club', 'ControllerClub']]);
  w.postMessage({ yso: 'to-page', type: 'guide-state' }, 'https://www.youtube.com');
  await wait(100);
  assert.equal(row(ch(3)).querySelector('.live'), null);
  assert.equal(row(ch(1)).querySelector('.dot'), null);
  assert.ok(row(ch(2)).querySelector('.dot'));
  w.close();
});

test('any change shows in the Subscriptions list at once, without a reload', async () => {
  const { w } = await ready();
  const T = w.YSOTree;
  let gaming;
  await w.__ysoTest.change((t) => { gaming = T.addFolder(t, 'Gaming'); T.moveChannels(t, [ch(3), ch(4)], gaming); });
  const n = names(w);
  assert.ok(n.indexOf('Gaming') >= 0 && n.indexOf('Pixel Quest') > n.indexOf('Gaming'), 'the new group with its channels');
  // Closing the group's arrow, renaming: shown straight away.
  await w.__ysoTest.change((t) => T.renameFolder(t, gaming, 'Games'));
  assert.ok(names(w).includes('Games') && !names(w).includes('Gaming'));
  await w.__ysoTest.change((t) => T.setOpen(t, gaming, false));
  assert.equal(names(w).includes('Pixel Quest'), false);
  w.close();
});

test('folding "Your groups" gives YouTube\'s own list back, unfolding hides it again', async () => {
  const { w } = await ready();
  side(w).shadowRoot.querySelector('.hbtn.arrow').click();
  await wait(50);
  for (const row of ytRows(w)) assert.ok(shown(w, row));
  side(w).shadowRoot.querySelector('.hbtn.arrow').click();
  await wait(50);
  for (const row of ytRows(w)) assert.equal(shown(w, row), false);
  w.close();
});

test('without YouTube\'s page data it still finds the list by your channels\' links', async () => {
  const { w } = await ready({ subsData: false });
  const sec = w.document.getElementById('subs-section');
  assert.ok(sec.contains(side(w)));
  assert.equal(shown(w, sec.querySelector('ytd-guide-entry-renderer[data-n="1"]')), false);
  assert.equal(w.document.querySelectorAll('#explore-section [data-yso-grouped]').length, 0);
  w.close();
});

test('if your subscriptions can\'t be read, YouTube\'s own list stays as it is', async () => {
  const yt = loadYouTube({ pages: [], subsSection: GUIDE });
  await yt.w.__ysoTest.refreshSubs();
  await wait(700);
  const { w } = yt;
  assert.equal(w.document.querySelectorAll('[data-yso-grouped]').length, 0);
  assert.equal(w.document.getElementById('subs-section').contains(side(w)), false, 'a Folders section of its own instead');
  w.close();
});

test('if YouTube redraws its list, the groups go back in place and its rows stay hidden', async () => {
  const { w } = await ready();
  const items = w.document.querySelector('#subs-section #items');
  const fresh = w.document.createElement('ytd-guide-entry-renderer');
  fresh.innerHTML = '<a id="endpoint" href="/@BenchLab">Bench Lab</a>';
  items.prepend(fresh);
  side(w).remove();
  await wait(500);
  assert.ok(w.document.getElementById('subs-section').contains(side(w)));
  assert.equal(shown(w, fresh), false);
  w.close();
});
