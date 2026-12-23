// Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const T = createRequire(import.meta.url)('../lib/tree.js');

const ch = (n) => 'UC' + String(n).padStart(22, 'x');

function sample() {
  const t = T.emptyState();
  const gaming = T.addFolder(t, 'Gaming');
  const reviews = T.addFolder(t, 'Reviews', gaming);
  const hw = T.addFolder(t, 'Hardware reviews', reviews);
  const official = T.addFolder(t, 'Official channels');
  T.moveChannels(t, [ch(1), ch(2)], gaming);
  T.moveChannels(t, [ch(3)], reviews);
  T.moveChannels(t, [ch(4), ch(5)], hw);
  T.moveChannels(t, [ch(6)], official);
  return { t, gaming, reviews, hw, official };
}

test('folders nest as deep as you like, in order', () => {
  const { t, gaming, reviews, hw, official } = sample();
  assert.deepEqual(t.top, [gaming, official]);
  assert.deepEqual(t.folders[gaming].kids, [reviews]);
  assert.deepEqual(t.folders[reviews].kids, [hw]);
  assert.deepEqual(T.flatten(t).map((f) => [f.name, f.depth]),
    [['Gaming', 0], ['Reviews', 1], ['Hardware reviews', 2], ['Official channels', 0]]);
  let parent = hw;
  for (let i = 0; i < 30; i++) parent = T.addFolder(t, 'Level ' + i, parent);
  assert.equal(T.pathOf(t, parent).length, 33);
});

test('counts include sub folders', () => {
  const { t, gaming, reviews, hw, official } = sample();
  const c = T.counts(t);
  assert.equal(c[hw], 2); assert.equal(c[reviews], 3); assert.equal(c[gaming], 5); assert.equal(c[official], 1);
  assert.deepEqual([...T.channelsUnder(t, gaming)].sort(), [ch(1), ch(2), ch(3), ch(4), ch(5)].sort());
  // Only subscribed channels counted when a list is given.
  assert.equal(T.counts(t, new Set([ch(1), ch(4)]))[gaming], 2);
});

test('a channel is only ever in one folder: moving it takes it out of the old one', () => {
  const { t, gaming, official } = sample();
  T.moveChannel(t, ch(1), official);
  assert.ok(!t.folders[gaming].chans.includes(ch(1)));
  assert.deepEqual(t.folders[official].chans, [ch(6), ch(1)]);
  T.moveChannel(t, ch(1), T.UNGROUPED);
  assert.equal(T.folderOf(t, ch(1)), null);
  const all = Object.values(t.folders).flatMap((f) => f.chans);
  assert.equal(all.length, new Set(all).size);
});

test('channels can be put in any order inside a folder', () => {
  const { t, gaming } = sample();
  T.moveChannel(t, ch(9), gaming, ch(1));
  assert.deepEqual(t.folders[gaming].chans, [ch(9), ch(1), ch(2)]);
  T.moveChannel(t, ch(9), gaming, null);
  assert.deepEqual(t.folders[gaming].chans, [ch(1), ch(2), ch(9)]);
  T.moveChannel(t, ch(2), gaming, ch(1));
  assert.deepEqual(t.folders[gaming].chans, [ch(2), ch(1), ch(9)]);
  // A group dropped next to one of its own members stays together in that spot.
  T.moveChannels(t, [ch(1), ch(9)], gaming, ch(1));
  assert.deepEqual(t.folders[gaming].chans, [ch(2), ch(1), ch(9)]);
});

test('ungrouped is every subscription in no folder', () => {
  const { t } = sample();
  assert.deepEqual(T.ungrouped(t, [ch(1), ch(7), ch(4), ch(8)]), [ch(7), ch(8)]);
});

test('folders move into folders, but never into themselves', () => {
  const { t, gaming, reviews, hw, official } = sample();
  assert.equal(T.moveFolder(t, gaming, hw), false, 'not into its own sub folder');
  assert.equal(T.moveFolder(t, gaming, gaming), false);
  assert.ok(T.moveFolder(t, official, hw));
  assert.deepEqual(t.top, [gaming]);
  assert.equal(t.folders[official].parent, hw);
  assert.ok(T.moveFolder(t, hw, null, gaming));
  assert.deepEqual(t.top, [hw, gaming]);
  assert.deepEqual(t.folders[reviews].kids, []);
  assert.ok(T.moveFolder(t, gaming, null, hw));
  assert.deepEqual(t.top, [gaming, hw]);
});

test('deleting a folder keeps its channels and sub folders', () => {
  const { t, gaming, reviews, hw } = sample();
  T.deleteFolder(t, reviews);
  assert.deepEqual(t.folders[gaming].kids, [hw]);
  assert.equal(t.folders[hw].parent, gaming);
  assert.ok(t.folders[gaming].chans.includes(ch(3)));
  T.deleteFolder(t, gaming);
  assert.deepEqual(t.top[0], hw);
  assert.equal(T.folderOf(t, ch(1)), null, 'top folder channels become Ungrouped');
  assert.equal(T.folderOf(t, ch(4)), hw);
});

test('rename keeps names tidy', () => {
  const { t, gaming } = sample();
  T.renameFolder(t, gaming, '   Let\'s   plays  ');
  assert.equal(t.folders[gaming].name, 'Let\'s plays');
  T.renameFolder(t, gaming, '   ');
  assert.equal(t.folders[gaming].name, 'New folder');
});

test('sort A to Z and remove unsubscribed', () => {
  const { t, gaming } = sample();
  const names = { [ch(1)]: 'zed', [ch(2)]: 'Alpha' };
  T.sortChannels(t, gaming, (id) => names[id]);
  assert.deepEqual(t.folders[gaming].chans, [ch(2), ch(1)]);
  assert.equal(T.removeUnsubscribed(t, new Set([ch(1)])), 5);
  assert.deepEqual(t.folders[gaming].chans, [ch(1)]);
});

test('broken or hand-edited saves are repaired', () => {
  const bad = {
    top: ['a', 'a', 'zz'],
    folders: {
      a: { name: 'A', kids: ['b'], chans: [ch(1), ch(1), 5] },
      b: { name: 'B', kids: ['a'], chans: [ch(1), ch(2)] },  // loop back to a, channel 1 twice
      c: { name: 'C', parent: 'b', kids: [], chans: [] },    // only reachable by parent
      d: { name: '', kids: [], chans: [] },                   // not listed anywhere
      'bad id!': { name: 'x' }
    }
  };
  const t = T.normalize(bad);
  assert.deepEqual(t.top, ['a', 'd']);
  assert.deepEqual(t.folders.a.kids, ['b']);
  assert.deepEqual(t.folders.b.kids, ['c']);
  assert.deepEqual(t.folders.a.chans, [ch(1)]);
  assert.deepEqual(t.folders.b.chans, [ch(2)]);
  assert.equal(t.folders.d.name, 'New folder');
  assert.ok(!t.folders['bad id!']);
  assert.throws(() => T.normalize(null));
  assert.throws(() => T.normalize({ hello: 1 }));
});

test('backups round trip', () => {
  const { t } = sample();
  const channels = { [ch(1)]: { t: 'One', h: '@one', a: 'https://yt3.ggpht.com/x' } };
  const data = JSON.parse(JSON.stringify(T.toBackup(t, channels)));
  const back = T.fromBackup(data);
  assert.deepEqual(back.tree.top, t.top);
  assert.deepEqual(back.tree.folders, t.folders);
  assert.equal(back.channels[ch(1)].t, 'One');
  assert.equal(back.channels[ch(1)].a, '', 'pictures are not taken from a backup');
  // A bare tree works too.
  assert.deepEqual(T.fromBackup(JSON.parse(JSON.stringify(t))).tree.top, t.top);
});
