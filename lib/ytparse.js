/*
 * YouTube Subscription Organizer - reading what YouTube sends.
 *
 * YouTube has no public way for an extension to list your subscriptions, so the extension reads
 * the same data YouTube's own "All subscriptions" page (/feed/channels) and sidebar use. That data
 * changes shape from time to time, so everything here looks for several known shapes and skips
 * what it doesn't recognise instead of failing.
 *
 * Pure logic, no browser APIs.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.YSOParse = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const CHANNEL_ID = /^UC[\w-]{22}$/;

  function text(t) {
    if (!t) return '';
    if (typeof t === 'string') return t;
    if (typeof t.simpleText === 'string') return t.simpleText;
    if (Array.isArray(t.runs)) return t.runs.map((r) => r.text || '').join('');
    if (typeof t.content === 'string') return t.content;
    return '';
  }

  function bestThumb(th) {
    const list = (th && (th.thumbnails || (th.image && th.image.sources) || th.sources)) || [];
    if (!list.length) return '';
    const pick = list.reduce((a, b) => ((b.width || 0) > (a.width || 0) && (b.width || 0) <= 176 ? b : a), list[0]);
    let url = pick.url || '';
    if (url.startsWith('//')) url = 'https:' + url;
    return /^https:\/\/[\w.-]*(ggpht|googleusercontent|ytimg)\.com\//.test(url) ? url : '';
  }

  /** "@Name" from "/@Name" or "https://www.youtube.com/@Name/videos"; lower case, decoded. */
  function handleFrom(s) {
    if (!s) return '';
    const m = /(?:^|\/)@([^/?#\s]+)/.exec(String(s));
    if (!m) return '';
    let h = m[1];
    try { h = decodeURIComponent(h); } catch (e) { /* keep as is */ }
    return '@' + h.toLowerCase();
  }

  function addChannel(out, id, title, handle, avatar) {
    if (!CHANNEL_ID.test(id || '')) return;
    title = String(title || '').trim();
    const prev = out.get(id);
    if (prev) {
      if (!prev.t && title) prev.t = title;
      if (!prev.h && handle) prev.h = handle;
      if (!prev.a && avatar) prev.a = avatar;
      return;
    }
    out.set(id, { id, t: title || id, h: handle || '', a: avatar || '' });
  }

  function fromChannelRenderer(r, out) {
    const ep = (r.navigationEndpoint && r.navigationEndpoint.browseEndpoint) || {};
    const handle = handleFrom(ep.canonicalBaseUrl) || handleFrom(text(r.subscriberCountText)) || handleFrom(text(r.videoCountText));
    addChannel(out, r.channelId || ep.browseId, text(r.title), handle, bestThumb(r.thumbnail));
  }

  function fromGuideEntry(r, out) {
    const ep = (r.navigationEndpoint && r.navigationEndpoint.browseEndpoint) || {};
    if (!CHANNEL_ID.test(ep.browseId || '')) return;
    addChannel(out, ep.browseId, r.formattedTitle ? text(r.formattedTitle) : (r.title || ''), handleFrom(ep.canonicalBaseUrl), bestThumb(r.thumbnail));
  }

  /**
   * Every subscribed channel in a /feed/channels page, continuation or sidebar ("guide") reply,
   * in the order YouTube lists them. Returns [{ id, t: title, h: '@handle', a: avatar url }].
   *
   * With `guideOnly`, only the sidebar's Subscriptions section is read, so the "Home",
   * "Your channel" and similar entries are not taken for subscriptions.
   */
  function extractChannels(data, opts) {
    const out = new Map();
    const guideOnly = !!(opts && opts.guideOnly);
    const walk = (node, inSubs, depth) => {
      if (!node || typeof node !== 'object' || depth > 60) return;
      if (Array.isArray(node)) { for (const n of node) walk(n, inSubs, depth + 1); return; }
      if (!guideOnly) {
        if (node.channelRenderer) fromChannelRenderer(node.channelRenderer, out);
        if (node.gridChannelRenderer) fromChannelRenderer(node.gridChannelRenderer, out);
      }
      if (node.guideSubscriptionsSectionRenderer) {
        walk(node.guideSubscriptionsSectionRenderer, true, depth + 1);
        return;
      }
      if (inSubs && node.guideEntryRenderer) fromGuideEntry(node.guideEntryRenderer, out);
      for (const [k, v] of Object.entries(node)) {
        if (v && typeof v === 'object' && k !== 'channelRenderer' && k !== 'gridChannelRenderer') walk(v, inSubs, depth + 1);
      }
    };
    walk(data, false, 0);
    return [...out.values()];
  }

  /**
   * A looser reading of a /feed/channels reply, for when YouTube draws the list with pieces the
   * strict reading doesn't know (it has done this before). Every piece of the page that points to
   * exactly one channel counts as that channel, with the first title, @handle and picture in it.
   */
  function extractChannelsLoose(data) {
    const out = new Map();
    const idsIn = (node, set, depth) => {
      if (!node || typeof node !== 'object' || depth > 14 || set.size > 1) return set;
      if (Array.isArray(node)) { for (const n of node) idsIn(n, set, depth + 1); return set; }
      const be = node.browseEndpoint;
      if (be && CHANNEL_ID.test(be.browseId || '')) set.add(be.browseId);
      if (CHANNEL_ID.test(node.channelId || '')) set.add(node.channelId);
      for (const v of Object.values(node)) if (v && typeof v === 'object') idsIn(v, set, depth + 1);
      return set;
    };
    const first = (node, test, depth) => {
      if (!node || typeof node !== 'object' || depth > 14) return undefined;
      if (Array.isArray(node)) { for (const n of node) { const r = first(n, test, depth + 1); if (r !== undefined) return r; } return undefined; }
      for (const [k, v] of Object.entries(node)) { const r = test(k, v, node); if (r !== undefined) return r; }
      for (const v of Object.values(node)) if (v && typeof v === 'object') { const r = first(v, test, depth + 1); if (r !== undefined) return r; }
      return undefined;
    };
    const item = (node, id) => {
      const title = first(node, (k, v) => (k === 'title' ? (typeof v === 'string' ? v : text(v) || (v && typeof v.content === 'string' ? v.content : '')) || undefined : undefined), 0);
      const handle = first(node, (k, v) => (k === 'canonicalBaseUrl' && typeof v === 'string' && handleFrom(v)) ||
        (typeof v === 'string' && /^@[^\s/]+$/.test(v.trim()) ? handleFrom('/' + v.trim()) : undefined) ||
        (v && typeof v === 'object' && typeof v.content === 'string' && /^@[^\s/]+$/.test(v.content.trim()) ? handleFrom('/' + v.content.trim()) : undefined), 0);
      const avatar = first(node, (k, v) => (/^(thumbnail|avatar|image)$/.test(k) && v && typeof v === 'object' ? bestThumb(v) || undefined : undefined), 0);
      addChannel(out, id, title, handle || '', avatar || '');
    };
    const walk = (node, depth) => {
      if (!node || typeof node !== 'object' || depth > 60) return;
      if (Array.isArray(node)) { for (const n of node) walk(n, depth + 1); return; }
      for (const [k, v] of Object.entries(node)) {
        if (!v || typeof v !== 'object') continue;
        if (!Array.isArray(v) && /(ViewModel|Renderer)$/.test(k) && !/continuation|header|menu|topbar/i.test(k)) {
          const ids = idsIn(v, new Set(), 0);
          if (ids.size === 1) { item(v, [...ids][0]); continue; }
          if (!ids.size) continue;
        }
        walk(v, depth + 1);
      }
    };
    walk(data, 0);
    return [...out.values()];
  }

  /** The token for the next page of a /feed/channels reply, or ''. */
  function findContinuation(data) {
    let found = '';
    const walk = (node, depth) => {
      if (found || !node || typeof node !== 'object' || depth > 60) return;
      if (Array.isArray(node)) { for (const n of node) walk(n, depth + 1); return; }
      const cmd = node.continuationItemRenderer && node.continuationItemRenderer.continuationEndpoint &&
        node.continuationItemRenderer.continuationEndpoint.continuationCommand;
      if (cmd && typeof cmd.token === 'string') { found = cmd.token; return; }
      if (node.nextContinuationData && typeof node.nextContinuationData.continuation === 'string') {
        found = node.nextContinuationData.continuation;
        return;
      }
      for (const v of Object.values(node)) if (v && typeof v === 'object') walk(v, depth + 1);
    };
    walk(data, 0);
    return found;
  }

  /**
   * Which channel a link points to: { id } for /channel/UC..., { handle } for /@name,
   * { legacy } for /c/name and /user/name, or null for anything else (videos, playlists...).
   */
  function channelFromUrl(href) {
    if (!href) return null;
    let url;
    try { url = new URL(String(href).trim().split(/\s+/)[0], 'https://www.youtube.com'); } catch (e) { return null; }
    if (!/(^|\.)youtube\.com$/.test(url.hostname)) return null;
    const p = url.pathname;
    let m = /^\/channel\/(UC[\w-]{22})(?:\/|$)/.exec(p);
    if (m) return { id: m[1] };
    m = /^\/@([^/]+)/.exec(p);
    if (m) return { handle: handleFrom(p) };
    m = /^\/(?:c|user)\/([^/]+)/.exec(p);
    if (m) {
      let n = m[1];
      try { n = decodeURIComponent(n); } catch (e) { /* keep */ }
      return { legacy: n.toLowerCase() };
    }
    return null;
  }

  /**
   * A finder from the saved channel list: resolve({ id | handle | legacy | name }) -> channel id or ''.
   */
  /** A channel picture's address without its size part, so the same picture matches at any size. */
  function avatarKey(url) {
    const m = /^(?:https?:)?\/\/(yt3\.(?:ggpht|googleusercontent)\.com\/[^=?#\s]+)/.exec(String(url || ''));
    return m ? m[1].replace('googleusercontent', 'ggpht') : '';
  }

  /**
   * What a drag from a YouTube page carried, as channel keys to try in order:
   * links in its address or HTML (a channel's name, a "Go to channel" picture) and pictures.
   */
  function keysFromDrop(url, html) {
    const keys = [];
    const k = channelFromUrl(url);
    if (k) keys.push(k);
    const src = String(html || '').slice(0, 20000);
    for (const m of src.matchAll(/href\s*=\s*["']([^"']+)["']/gi)) {
      const hk = channelFromUrl(m[1].replace(/&amp;/g, '&'));
      if (hk) keys.push(hk);
    }
    for (const m of src.matchAll(/src\s*=\s*["']([^"']+)["']/gi)) {
      const a = avatarKey(m[1]);
      if (a) keys.push({ avatar: a });
    }
    if (!keys.length && avatarKey(url)) keys.push({ avatar: avatarKey(url) });
    return keys;
  }

  function makeResolver(channels) {
    const byHandle = new Map();
    const byName = new Map();
    const byAvatar = new Map();
    for (const [id, c] of Object.entries(channels || {})) {
      if (c.a && avatarKey(c.a)) byAvatar.set(avatarKey(c.a), id);
      if (c.h) byHandle.set(c.h.toLowerCase(), id);
      if (c.t) {
        const k = c.t.trim().toLowerCase();
        byName.set(k, byName.has(k) && byName.get(k) !== id ? '' : id); // two channels, same name: unsure
      }
    }
    return function resolve(key) {
      if (!key) return '';
      if (key.id && channels[key.id]) return key.id;
      if (key.id && CHANNEL_ID.test(key.id)) return key.id;
      if (key.handle && byHandle.has(key.handle)) return byHandle.get(key.handle);
      if (key.legacy) {
        if (byHandle.has('@' + key.legacy)) return byHandle.get('@' + key.legacy);
        if (byName.get(key.legacy)) return byName.get(key.legacy);
      }
      if (key.avatar && byAvatar.has(key.avatar)) return byAvatar.get(key.avatar);
      if (key.name) return byName.get(String(key.name).trim().toLowerCase()) || '';
      return '';
    };
  }

  /**
   * What a channel says about itself, from YouTube's reply for its page: description, keywords,
   * and the titles of up to 15 recent videos. Used by auto-sort. Kept short on purpose.
   */
  function extractAbout(data) {
    const out = { d: '', k: '', v: [] };
    const meta = data && data.metadata && data.metadata.channelMetadataRenderer;
    if (meta) {
      out.d = String(meta.description || '').slice(0, 600);
      out.k = String(meta.keywords || '').slice(0, 300);
    }
    const titles = [];
    const walk = (node, depth) => {
      if (!node || typeof node !== 'object' || depth > 60 || titles.length >= 15) return;
      if (Array.isArray(node)) { for (const n of node) walk(n, depth + 1); return; }
      const r = node.videoRenderer || node.gridVideoRenderer || node.compactVideoRenderer;
      if (r && r.title) titles.push(text(r.title));
      else if (node.reelItemRenderer && node.reelItemRenderer.headline) titles.push(text(node.reelItemRenderer.headline));
      else if (node.lockupViewModel) {
        const m = node.lockupViewModel.metadata && node.lockupViewModel.metadata.lockupMetadataViewModel;
        if (m && m.title) titles.push(text(m.title));
      } else if (node.shortsLockupViewModel) {
        const o = node.shortsLockupViewModel.overlayMetadata;
        if (o && o.primaryText) titles.push(text(o.primaryText));
      }
      for (const v of Object.values(node)) if (v && typeof v === 'object') walk(v, depth + 1);
    };
    walk(data && data.contents, 0);
    out.v = [...new Set(titles.map((t) => t.trim()).filter(Boolean))].slice(0, 15).map((t) => t.slice(0, 150));
    return out;
  }

  return { CHANNEL_ID, text, handleFrom, extractChannels, extractChannelsLoose, findContinuation, channelFromUrl, makeResolver, avatarKey, keysFromDrop, extractAbout };
});
