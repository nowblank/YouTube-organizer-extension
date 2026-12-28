/*
 * YouTube Subscription Organizer - saving.
 *
 * The folder tree is saved on this computer (storage.local) and, when it fits, also in the
 * browser's sync storage so it follows you to other computers signed in to the same browser
 * account. Sync storage allows about 100 KB in pieces of 8 KB, so the tree is cut into pieces.
 * The newest copy wins.
 *
 * The channel list (names, @handles, pictures) is only kept on this computer: it is read again
 * from YouTube on each computer.
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.YSOStore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  const K = {
    tree: 'yso_tree',
    channels: 'yso_channels',
    subs: 'yso_subs',          // { ids: [...], complete: bool, at: ms, error: '' }
    filter: 'yso_feed_filter', // folder id the Subscriptions feed is filtered to, or ''
    ui: 'yso_ui',              // { sidebarOpen: bool }
    about: 'yso_about',        // { channelId: { d, k, v: [titles], at } } what channels say about themselves (auto-sort)
    syncInfo: 'yso_sync_info', // { ok: bool, bytes: n, at: ms }
    syncCount: 'yso_sync_n',
    syncPart: 'yso_sync_'
  };
  const PART_CHARS = 7000;
  const SYNC_LIMIT = 90000;

  function api() {
    const b = root.browser && root.browser.storage ? root.browser : root.chrome;
    if (!b || !b.storage) throw new Error('Browser storage is not available here.');
    return b;
  }

  function Tree() { return root.YSOTree || (typeof require === 'function' ? require('./tree.js') : null); }

  function splitParts(str) {
    const parts = [];
    for (let i = 0; i < str.length; i += PART_CHARS) parts.push(str.slice(i, i + PART_CHARS));
    return parts;
  }

  async function readSyncTree(b) {
    try {
      const head = await b.storage.sync.get(K.syncCount);
      const n = Number(head[K.syncCount]) || 0;
      if (!n) return null;
      const keys = Array.from({ length: n }, (_, i) => K.syncPart + i);
      const got = await b.storage.sync.get(keys);
      const str = keys.map((k) => (typeof got[k] === 'string' ? got[k] : null));
      if (str.includes(null)) return null; // half-written by another computer; try again later
      return Tree().normalize(JSON.parse(str.join('')));
    } catch (e) {
      return null;
    }
  }

  async function writeSyncTree(b, tree) {
    const str = JSON.stringify(tree);
    const info = { ok: false, bytes: str.length, at: Date.now() };
    if (!b.storage.sync || str.length > SYNC_LIMIT) {
      await b.storage.local.set({ [K.syncInfo]: info });
      return info;
    }
    try {
      const parts = splitParts(str);
      const old = Number((await b.storage.sync.get(K.syncCount))[K.syncCount]) || 0;
      const items = { [K.syncCount]: parts.length };
      parts.forEach((p, i) => { items[K.syncPart + i] = p; });
      await b.storage.sync.set(items);
      if (old > parts.length) {
        await b.storage.sync.remove(Array.from({ length: old - parts.length }, (_, i) => K.syncPart + (parts.length + i)));
      }
      info.ok = true;
    } catch (e) {
      info.error = String(e && e.message || e);
    }
    await b.storage.local.set({ [K.syncInfo]: info });
    return info;
  }

  /** Everything the pages need: { tree, channels, subs, filter, syncInfo }. */
  async function load() {
    const b = api();
    const got = await b.storage.local.get([K.tree, K.channels, K.subs, K.filter, K.syncInfo, K.ui]);
    let tree;
    try { tree = got[K.tree] ? Tree().normalize(got[K.tree]) : Tree().emptyState(); } catch (e) { tree = Tree().emptyState(); }
    const synced = await readSyncTree(b);
    if (synced && synced.at > tree.at) {
      tree = synced;
      await b.storage.local.set({ [K.tree]: tree });
    }
    return {
      tree,
      channels: got[K.channels] || {},
      subs: got[K.subs] || { ids: [], complete: false, at: 0 },
      filter: got[K.filter] || '',
      ui: Object.assign({ sidebarOpen: true }, got[K.ui] || {}),
      syncInfo: got[K.syncInfo] || null
    };
  }

  let syncTimer = null;
  /** Saves the tree here at once, and to sync storage shortly after (several quick changes = one write). */
  async function saveTree(tree) {
    const b = api();
    await b.storage.local.set({ [K.tree]: tree });
    if (syncTimer) clearTimeout(syncTimer);
    syncTimer = setTimeout(() => { syncTimer = null; writeSyncTree(b, tree); }, 1500);
  }

  /**
   * Saves the subscription list just read. When YouTube stopped answering part way (`complete`
   * false), channels read before are kept, so nobody drops out of Ungrouped because of one bad read.
   */
  async function saveChannels(list, complete) {
    const b = api();
    const got = await b.storage.local.get([K.channels, K.subs]);
    const channels = got[K.channels] || {};
    for (const c of list) channels[c.id] = { t: c.t, h: c.h || '', a: c.a || (channels[c.id] && channels[c.id].a) || '' };
    let ids = list.map((c) => c.id);
    if (!complete && got[K.subs] && Array.isArray(got[K.subs].ids)) {
      const seen = new Set(ids);
      ids = ids.concat(got[K.subs].ids.filter((id) => !seen.has(id)));
    }
    const subs = { ids, complete: !!complete, at: Date.now(), error: '' };
    await b.storage.local.set({ [K.channels]: channels, [K.subs]: subs });
    return { channels, subs };
  }

  async function saveSubsError(error) {
    const b = api();
    const got = await b.storage.local.get(K.subs);
    const subs = Object.assign({ ids: [], complete: false, at: 0 }, got[K.subs] || {}, { error: String(error || ''), errorAt: Date.now() });
    await b.storage.local.set({ [K.subs]: subs });
  }

  async function saveUi(ui) {
    await api().storage.local.set({ [K.ui]: ui });
  }

  /** Saves the tree here and to sync storage at once (for the background, which may stop any moment). */
  async function saveTreeNow(tree) {
    const b = api();
    await b.storage.local.set({ [K.tree]: tree });
    await writeSyncTree(b, tree);
  }

  const ABOUT_MAX_AGE = 30 * 24 * 60 * 60 * 1000;

  /** Saved "about" data for these channels, and which ones are missing or older than 30 days. */
  async function loadAbout(ids) {
    const got = (await api().storage.local.get(K.about))[K.about] || {};
    const now = Date.now();
    const about = {}, missing = [];
    for (const id of ids) {
      const a = got[id];
      if (a && now - (a.at || 0) < ABOUT_MAX_AGE) about[id] = a; else missing.push(id);
    }
    return { about, missing };
  }

  async function saveAbout(found) {
    const b = api();
    const got = (await b.storage.local.get(K.about))[K.about] || {};
    const now = Date.now();
    for (const [id, a] of Object.entries(found)) got[id] = Object.assign({}, a, { at: now });
    await b.storage.local.set({ [K.about]: got });
  }

  async function saveFilter(folderId) {
    await api().storage.local.set({ [K.filter]: folderId || '' });
  }

  /** Calls `fn(changedKeys)` when anything the organizer saves changes, here or from another computer. */
  function onChange(fn) {
    const b = api();
    b.storage.onChanged.addListener((changes, area) => {
      const keys = Object.keys(changes);
      if (area === 'local' && keys.some((k) => k.startsWith('yso_') && k !== K.syncInfo && k !== K.about)) fn(keys);
      if (area === 'sync' && keys.includes(K.syncCount) || area === 'sync' && keys.some((k) => k.startsWith(K.syncPart))) fn(['sync']);
    });
  }

  return { K, load, loadAbout, saveAbout, saveTree, saveTreeNow, saveChannels, saveSubsError, saveFilter, saveUi, onChange, splitParts, readSyncTree, writeSyncTree };
});
