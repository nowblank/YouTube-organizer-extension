import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fakeBrowser } from './fixtures/fake-browser.mjs';
const require = createRequire(import.meta.url);
const T = require('../lib/tree.js');
globalThis.YSOTree = T;
const S = require('../lib/store.js');

const ch = (n) => 'UC' + String(n).padStart(22, 'x');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function bigTree(folders, perFolder) {
  const t = T.emptyState();
  let n = 0;
  for (let i = 0; i < folders; i++) {
    const f = T.addFolder(t, 'Folder number ' + i);
    T.moveChannels(t, Array.from({ length: perFolder }, () => ch(++n)), f);
  }
  return t;
}

test('the tree is saved here and synced in pieces that fit', async () => {
  const b = fakeBrowser();
  globalThis.chrome = b;
  const t = bigTree(20, 15); // 300 channels, about 9 KB: more than one sync piece
  await S.saveTree(t);
  await wait(1700);
  assert.ok(b.storage.local.data[S.K.tree]);
  assert.ok(b.storage.sync.data[S.K.syncCount] >= 2, 'cut into pieces');
  assert.equal(b.storage.local.data[S.K.syncInfo].ok, true);
  const back = await S.readSyncTree(b);
  assert.deepEqual(back.folders, t.folders);
});

test('a newer copy from another computer wins', async () => {
  const b = fakeBrowser();
  globalThis.chrome = b;
  const older = bigTree(2, 2);
  older.at = 1000;
  await b.storage.local.set({ [S.K.tree]: older });
  const newer = bigTree(3, 1);
  newer.at = 2000;
  await S.writeSyncTree(b, newer);
  const got = await S.load();
  assert.equal(Object.keys(got.tree.folders).length, 3);
});

test('fewer pieces next time: old ones are removed', async () => {
  const b = fakeBrowser();
  globalThis.chrome = b;
  await S.writeSyncTree(b, bigTree(20, 15));
  const before = b.storage.sync.data[S.K.syncCount];
  await S.writeSyncTree(b, bigTree(1, 1));
  assert.equal(b.storage.sync.data[S.K.syncCount], 1);
  assert.ok(!(S.K.syncPart + (before - 1) in b.storage.sync.data));
});

test('too big to sync: kept here, and the page can say so', async () => {
  const b = fakeBrowser();
  globalThis.chrome = b;
  const info = await S.writeSyncTree(b, bigTree(150, 20)); // 3,000 channels
  assert.equal(info.ok, false);
  assert.equal(b.storage.sync.data[S.K.syncCount], undefined);
});

test('subscriptions are saved with names, and pictures are kept when YouTube sends none', async () => {
  const b = fakeBrowser();
  globalThis.chrome = b;
  await S.saveChannels([{ id: ch(1), t: 'One', h: '@one', a: 'https://yt3.ggpht.com/1' }], true);
  const r = await S.saveChannels([{ id: ch(1), t: 'One renamed', h: '@one', a: '' }, { id: ch(2), t: 'Two', h: '' }], false);
  assert.equal(r.channels[ch(1)].t, 'One renamed');
  assert.equal(r.channels[ch(1)].a, 'https://yt3.ggpht.com/1');
  assert.deepEqual(r.subs.ids, [ch(1), ch(2)]);
  assert.equal(r.subs.complete, false);
});
