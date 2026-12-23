/*
 * YouTube Subscription Organizer - the folder tree.
 *
 * Pure logic, no browser APIs: used by the YouTube page, the organizer page and the tests.
 *
 * The saved tree looks like this:
 *   {
 *     v: 1,
 *     at: 1734870000000,                 // when it was last changed (newest copy wins when syncing)
 *     top: ['f1', 'f2'],                  // top-level folders, in order
 *     folders: {
 *       f1: { name: 'Gaming', parent: null, kids: ['f3'], chans: ['UC...', 'UC...'], open: true },
 *       f3: { name: 'Reviews', parent: 'f1', kids: [], chans: [], open: false }
 *     },
 *     ungroupedOpen: true
 *   }
 *
 * Rules the functions keep:
 *   - a channel is in at most one folder (subscriptions in no folder are "Ungrouped");
 *   - a folder is never inside itself, directly or further down;
 *   - every folder is listed exactly once, either in `top` or in its parent's `kids`.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.YSOTree = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const VERSION = 1;
  const UNGROUPED = '__ungrouped__';
  const MAX_NAME = 80;

  function emptyState() {
    return { v: VERSION, at: 0, top: [], folders: {}, ungroupedOpen: true };
  }

  function now() { return Date.now(); }

  function newId(state) {
    let id;
    do { id = 'f' + Math.random().toString(36).slice(2, 9); } while (state.folders[id]);
    return id;
  }

  function cleanName(name) {
    const s = String(name == null ? '' : name).replace(/\s+/g, ' ').trim().slice(0, MAX_NAME);
    return s || 'New folder';
  }

  function touch(state) { state.at = now(); return state; }

  /** The list a folder sits in: `top` for top-level folders, otherwise the parent's `kids`. */
  function siblingsOf(state, id) {
    const f = state.folders[id];
    if (!f) return null;
    return f.parent ? state.folders[f.parent].kids : state.top;
  }

  function insertBefore(list, item, beforeId) {
    const i = beforeId == null ? -1 : list.indexOf(beforeId);
    if (i < 0) list.push(item); else list.splice(i, 0, item);
  }

  function removeFrom(list, item) {
    const i = list.indexOf(item);
    if (i >= 0) list.splice(i, 1);
    return i >= 0;
  }

  /** Map of channel id -> folder id, for every channel that is in a folder. */
  function channelIndex(state) {
    const map = new Map();
    for (const [fid, f] of Object.entries(state.folders)) {
      for (const c of f.chans) map.set(c, fid);
    }
    return map;
  }

  function folderOf(state, channelId) {
    for (const [fid, f] of Object.entries(state.folders)) {
      if (f.chans.includes(channelId)) return fid;
    }
    return null;
  }

  /** True when `id` is `ancestorId` or somewhere inside it. */
  function isInside(state, id, ancestorId) {
    let cur = id;
    const seen = new Set();
    while (cur && !seen.has(cur)) {
      if (cur === ancestorId) return true;
      seen.add(cur);
      cur = state.folders[cur] ? state.folders[cur].parent : null;
    }
    return false;
  }

  /** Folder ids from the top down to `id`. */
  function pathOf(state, id) {
    const out = [];
    let cur = id;
    const seen = new Set();
    while (cur && state.folders[cur] && !seen.has(cur)) {
      seen.add(cur);
      out.unshift(cur);
      cur = state.folders[cur].parent;
    }
    return out;
  }

  /** `id` and every folder below it, top first. */
  function descendants(state, id) {
    const out = [];
    const walk = (fid) => {
      const f = state.folders[fid];
      if (!f) return;
      out.push(fid);
      for (const k of f.kids) walk(k);
    };
    walk(id);
    return out;
  }

  /** Every channel in a folder and its sub folders. */
  function channelsUnder(state, id) {
    const set = new Set();
    for (const fid of descendants(state, id)) for (const c of state.folders[fid].chans) set.add(c);
    return set;
  }

  /** Every folder in display order with its depth, for menus. */
  function flatten(state) {
    const out = [];
    const walk = (fid, depth) => {
      const f = state.folders[fid];
      if (!f) return;
      out.push({ id: fid, name: f.name, depth });
      for (const k of f.kids) walk(k, depth + 1);
    };
    for (const fid of state.top) walk(fid, 0);
    return out;
  }

  /**
   * Channel counts for every folder, sub folders included.
   * `subscribed` (optional Set) limits the count to channels still subscribed.
   */
  function counts(state, subscribed) {
    const out = {};
    const walk = (fid) => {
      const f = state.folders[fid];
      if (!f) return 0;
      let n = subscribed ? f.chans.filter((c) => subscribed.has(c)).length : f.chans.length;
      for (const k of f.kids) n += walk(k);
      out[fid] = n;
      return n;
    };
    for (const fid of state.top) walk(fid);
    return out;
  }

  /** Subscriptions that are in no folder, in the order given. */
  function ungrouped(state, subscribedIds) {
    const index = channelIndex(state);
    return subscribedIds.filter((c) => !index.has(c));
  }

  // --- Changes -------------------------------------------------------------------

  function addFolder(state, name, parentId, beforeId) {
    const parent = parentId && state.folders[parentId] ? parentId : null;
    const id = newId(state);
    state.folders[id] = { name: cleanName(name), parent, kids: [], chans: [], open: true };
    insertBefore(parent ? state.folders[parent].kids : state.top, id, beforeId);
    if (parent) state.folders[parent].open = true;
    touch(state);
    return id;
  }

  function renameFolder(state, id, name) {
    if (!state.folders[id]) return false;
    state.folders[id].name = cleanName(name);
    touch(state);
    return true;
  }

  function setOpen(state, id, open) {
    if (id === UNGROUPED) { state.ungroupedOpen = !!open; touch(state); return true; }
    if (!state.folders[id]) return false;
    state.folders[id].open = !!open;
    touch(state);
    return true;
  }

  /**
   * Deletes a folder. Its channels and sub folders move up to where the folder was
   * (channels of a top-level folder become Ungrouped), so nothing is lost.
   */
  function deleteFolder(state, id) {
    const f = state.folders[id];
    if (!f) return false;
    const list = siblingsOf(state, id);
    const at = list.indexOf(id);
    list.splice(at, 1, ...f.kids);
    for (const k of f.kids) state.folders[k].parent = f.parent;
    if (f.parent) state.folders[f.parent].chans.push(...f.chans);
    delete state.folders[id];
    touch(state);
    return true;
  }

  /**
   * Moves a folder into `parentId` (null = top level), placed before `beforeId`
   * (a folder in the same list) or at the end. Refuses to put a folder inside itself.
   */
  function moveFolder(state, id, parentId, beforeId) {
    const f = state.folders[id];
    if (!f) return false;
    const parent = parentId && state.folders[parentId] ? parentId : null;
    if (parent && isInside(state, parent, id)) return false;
    if (beforeId === id) return false;
    removeFrom(siblingsOf(state, id), id);
    f.parent = parent;
    insertBefore(parent ? state.folders[parent].kids : state.top, id, beforeId);
    if (parent) state.folders[parent].open = true;
    touch(state);
    return true;
  }

  /**
   * Moves channels into `folderId` (null or UNGROUPED = out of every folder), placed before
   * `beforeId` (a channel in that folder) or at the end. A channel is only ever in one folder,
   * so it is taken out of wherever it was.
   */
  function moveChannels(state, ids, folderId, beforeId) {
    const target = folderId && folderId !== UNGROUPED && state.folders[folderId] ? folderId : null;
    const list = ids.filter((c, i) => typeof c === 'string' && c && ids.indexOf(c) === i);
    if (!list.length) return false;
    if (beforeId != null && list.includes(beforeId)) {
      // Dropping a group next to one of its own members: keep the spot of the first one after it.
      const dest = target ? state.folders[target].chans : [];
      const after = dest.slice(dest.indexOf(beforeId)).find((c) => !list.includes(c));
      beforeId = after == null ? null : after;
    }
    for (const f of Object.values(state.folders)) {
      if (f.chans.some((c) => list.includes(c))) f.chans = f.chans.filter((c) => !list.includes(c));
    }
    if (target) {
      const dest = state.folders[target].chans;
      const i = beforeId == null ? -1 : dest.indexOf(beforeId);
      if (i < 0) dest.push(...list); else dest.splice(i, 0, ...list);
    }
    touch(state);
    return true;
  }

  function moveChannel(state, id, folderId, beforeId) {
    return moveChannels(state, [id], folderId, beforeId);
  }

  /** Sorts a folder's channels A to Z by the name `titleOf(id)` gives. */
  function sortChannels(state, folderId, titleOf) {
    const f = state.folders[folderId];
    if (!f) return false;
    const coll = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });
    f.chans.sort((a, b) => coll.compare(titleOf(a) || a, titleOf(b) || b));
    touch(state);
    return true;
  }

  /** Takes out of every folder the channels that are no longer subscribed. Returns how many. */
  function removeUnsubscribed(state, subscribed) {
    let n = 0;
    for (const f of Object.values(state.folders)) {
      const keep = f.chans.filter((c) => subscribed.has(c));
      n += f.chans.length - keep.length;
      f.chans = keep;
    }
    if (n) touch(state);
    return n;
  }

  // --- Checking and repairing --------------------------------------------------------

  /**
   * Returns a clean copy of any saved or imported tree: unknown fields dropped, broken links
   * fixed, each channel kept only in the first folder it appears in, loops broken.
   * Throws only if `input` is not a tree at all.
   */
  function normalize(input) {
    if (!input || typeof input !== 'object' || typeof input.folders !== 'object' || input.folders === null) {
      throw new Error('This is not an organizer backup.');
    }
    const out = emptyState();
    out.at = Number(input.at) || 0;
    out.ungroupedOpen = input.ungroupedOpen !== false;
    const src = input.folders;
    const ids = Object.keys(src).filter((id) => /^[\w-]{1,40}$/.test(id) && src[id] && typeof src[id] === 'object');
    for (const id of ids) {
      out.folders[id] = { name: cleanName(src[id].name), parent: null, kids: [], chans: [], open: src[id].open !== false };
    }
    // Channels: first folder wins.
    const owner = new Set();
    for (const id of ids) {
      const chans = Array.isArray(src[id].chans) ? src[id].chans : [];
      for (const c of chans) {
        if (typeof c !== 'string' || !c || c.length > 64 || owner.has(c)) continue;
        owner.add(c);
        out.folders[id].chans.push(c);
      }
    }
    // Parents: walk from the declared order (top, then kids lists) so order is kept.
    const placed = new Set();
    const place = (id, parent, depth) => {
      if (!out.folders[id] || placed.has(id) || depth > 200) return;
      placed.add(id);
      out.folders[id].parent = parent;
      if (parent) out.folders[parent].kids.push(id); else out.top.push(id);
      const kids = Array.isArray(src[id].kids) ? src[id].kids : [];
      for (const k of kids) place(k, id, depth + 1);
    };
    for (const id of Array.isArray(input.top) ? input.top : []) place(id, null, 0);
    // Folders only reachable through a `parent` field, or not listed anywhere.
    let changed = true;
    while (changed) {
      changed = false;
      for (const id of ids) {
        if (placed.has(id)) continue;
        const p = src[id].parent;
        if (p && out.folders[p] && placed.has(p)) { place(id, p, 0); changed = true; }
      }
    }
    for (const id of ids) if (!placed.has(id)) place(id, null, 0);
    return out;
  }

  /** The tree as a backup file's contents. */
  function toBackup(state, channels) {
    const used = channelIndex(state);
    const names = {};
    if (channels) for (const c of used.keys()) if (channels[c]) names[c] = { t: channels[c].t, h: channels[c].h || '' };
    return { app: 'youtube-subscription-organizer', backup: 1, saved: new Date(now()).toISOString(), tree: state, channels: names };
  }

  /** Reads a backup file's contents. Returns { tree, channels }. */
  function fromBackup(data) {
    if (data && data.app === 'youtube-subscription-organizer' && data.tree) {
      const channels = {};
      if (data.channels && typeof data.channels === 'object') {
        for (const [id, c] of Object.entries(data.channels)) {
          if (/^UC[\w-]{22}$/.test(id) && c && typeof c.t === 'string') channels[id] = { t: c.t.slice(0, 200), h: String(c.h || '').slice(0, 120), a: '' };
        }
      }
      return { tree: normalize(data.tree), channels };
    }
    return { tree: normalize(data), channels: {} };
  }

  return {
    VERSION, UNGROUPED, emptyState, normalize, channelIndex, folderOf, isInside, pathOf, descendants,
    channelsUnder, flatten, counts, ungrouped, addFolder, renameFolder, setOpen, deleteFolder,
    moveFolder, moveChannels, moveChannel, sortChannels, removeUnsubscribed, toBackup, fromBackup, cleanName
  };
});
