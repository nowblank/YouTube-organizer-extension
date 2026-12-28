/*
 * YouTube Subscription Organizer - the part that runs inside YouTube's own page.
 *
 * It asks YouTube for your subscription list the same way YouTube's "All subscriptions" page
 * does, using YouTube's own settings from the page and your existing sign-in. It only reads;
 * it never subscribes, unsubscribes or changes anything on your account. Nothing leaves
 * youtube.com.
 *
 * It talks to content.js with window messages:
 *   in : { yso: 'to-page', type: 'subs', req }
 *   out: { yso: 'from-page', type: 'subs', req, ok, channels, complete, error }
 */
(function () {
  'use strict';
  // A newer copy (after an update) adds what older ones can't do; an older copy left in the page
  // still answers what it knows, which does no harm.
  const BRIDGE = 5;
  if ((Number(window.__ysoBridge) || 0) >= BRIDGE) return;
  window.__ysoBridge = BRIDGE;

  const MAX_PAGES = 200;

  function cfg(key) {
    try { return window.ytcfg && typeof window.ytcfg.get === 'function' ? window.ytcfg.get(key) : undefined; } catch (e) { return undefined; }
  }

  function cookie(name) {
    const m = document.cookie.split(/;\s*/).find((c) => c.startsWith(name + '='));
    return m ? decodeURIComponent(m.slice(name.length + 1)) : '';
  }

  async function sha1Hex(str) {
    const buf = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(str));
    return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
  }

  /** The Authorization header YouTube's own page sends with signed-in requests. */
  async function authHeader() {
    const origin = location.origin;
    const ts = Math.floor(Date.now() / 1000);
    const parts = [];
    const sapisid = cookie('SAPISID') || cookie('__Secure-3PAPISID');
    if (sapisid) parts.push('SAPISIDHASH ' + ts + '_' + await sha1Hex(ts + ' ' + sapisid + ' ' + origin));
    const p1 = cookie('__Secure-1PAPISID');
    if (p1) parts.push('SAPISID1PHASH ' + ts + '_' + await sha1Hex(ts + ' ' + p1 + ' ' + origin));
    const p3 = cookie('__Secure-3PAPISID');
    if (p3) parts.push('SAPISID3PHASH ' + ts + '_' + await sha1Hex(ts + ' ' + p3 + ' ' + origin));
    return parts.join(' ');
  }

  async function call(endpoint, body) {
    const context = cfg('INNERTUBE_CONTEXT');
    if (!context) throw new Error('not-ready');
    const headers = {
      'Content-Type': 'application/json',
      'X-Goog-AuthUser': String(cfg('SESSION_INDEX') || 0),
      'X-Origin': location.origin
    };
    const clientName = cfg('INNERTUBE_CONTEXT_CLIENT_NAME');
    const clientVersion = cfg('INNERTUBE_CLIENT_VERSION');
    if (clientName) headers['X-Youtube-Client-Name'] = String(clientName);
    if (clientVersion) headers['X-Youtube-Client-Version'] = String(clientVersion);
    if (context.client && context.client.visitorData) headers['X-Goog-Visitor-Id'] = context.client.visitorData;
    const delegated = cfg('DELEGATED_SESSION_ID');
    if (delegated) headers['X-Goog-PageId'] = String(delegated);
    const auth = await authHeader();
    if (auth) headers.Authorization = auth;
    const key = cfg('INNERTUBE_API_KEY');
    const url = '/youtubei/v1/' + endpoint + '?prettyPrint=false' + (key ? '&key=' + encodeURIComponent(key) : '');
    const res = await fetch(url, { method: 'POST', credentials: 'same-origin', headers, body: JSON.stringify(Object.assign({ context }, body)) });
    if (!res.ok) throw new Error('YouTube answered ' + res.status);
    return res.json();
  }

  async function readSubscriptions() {
    const P = window.YSOParse;
    if (!P) return { ok: false, error: "parser-missing" };
    if (cfg('LOGGED_IN') === false) return { ok: false, error: 'signed-out' };
    const byId = new Map();
    let complete = false;
    let how = 'list';
    let lastError = '';
    // 1. The "All subscriptions" page, page by page.
    try {
      let data = await call('browse', { browseId: 'FEchannels' });
      let loose = false;
      for (let page = 0; page < MAX_PAGES; page++) {
        let found = loose ? [] : P.extractChannels(data);
        // YouTube drew the list with pieces the strict reading doesn't know: read it loosely.
        if (!found.length && (loose || page === 0)) { found = P.extractChannelsLoose(data); if (found.length) { loose = true; how = 'loose'; } }
        for (const c of found) if (!byId.has(c.id)) byId.set(c.id, c);
        const token = P.findContinuation(data);
        if (!token) { complete = !loose; break; } // a loose reading may miss some: don't count it as the whole list
        data = await call('browse', { continuation: token });
      }
    } catch (e) {
      lastError = String(e && e.message || e);
    }
    // 2. If that gave nothing (YouTube changed the page), the sidebar's Subscriptions list.
    if (!byId.size) {
      try {
        const guide = await call('guide', {});
        const list = P.extractChannels(guide, { guideOnly: true });
        for (const c of list) byId.set(c.id, c);
        complete = list.length > 0;
        how = 'sidebar';
      } catch (e) {
        lastError = lastError || String(e && e.message || e);
      }
    }
    if (!byId.size) return { ok: false, error: lastError || 'none-found' };
    return { ok: true, channels: [...byId.values()], complete, how };
  }

  /**
   * What each channel says about itself (description, keywords, recent video titles), for
   * auto-sort. Reads each channel's own page data, three at a time, like opening their pages.
   */
  async function readAbout(ids) {
    const P = window.YSOParse;
    const about = {};
    const failed = [];
    const list = (Array.isArray(ids) ? ids : []).filter((id) => P.CHANNEL_ID.test(id)).slice(0, 20);
    let next = 0;
    const worker = async () => {
      while (next < list.length) {
        const id = list[next++];
        try { about[id] = P.extractAbout(await call('browse', { browseId: id })); } catch (e) { failed.push(id); }
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    return { ok: true, about, failed };
  }

  /** Asks YouTube's own app to open a page without reloading (like clicking one of its links). */
  function navigate(url, browseId) {
    const app = document.querySelector('ytd-app');
    if (!app || typeof url !== 'string' || !url.startsWith('/')) return;
    const endpoint = {
      commandMetadata: { webCommandMetadata: { url, webPageType: url.startsWith('/feed/') ? 'WEB_PAGE_TYPE_BROWSE' : 'WEB_PAGE_TYPE_CHANNEL', rootVe: url.startsWith('/feed/') ? 96368 : 3611 } },
      browseEndpoint: { browseId: String(browseId || '') }
    };
    app.dispatchEvent(new CustomEvent('yt-navigate', { bubbles: true, composed: true, detail: { endpoint } }));
  }

  // --- YouTube's own Subscriptions list in the left sidebar -------------------------------
  //
  // The extension shows your groups inside that list. Only this side can see what YouTube's
  // rows hold (a dot for new videos, a live badge), so it marks the list for content.js
  // (data-yso-subs) and tells it which channels have something new or are live.

  /** The guide entries in a section's data, also those behind "Show more". */
  function guideEntries(data, out) {
    if (!data || typeof data !== 'object') return out;
    if (Array.isArray(data)) { for (const x of data) guideEntries(x, out); return out; }
    for (const [k, v] of Object.entries(data)) {
      if (k === 'guideEntryRenderer' && v && typeof v === 'object') out.push(v);
      else if (v && typeof v === 'object') guideEntries(v, out);
    }
    return out;
  }

  function entryChannel(e) {
    const ep = e && e.navigationEndpoint && e.navigationEndpoint.browseEndpoint;
    const id = ep && ep.browseId;
    return typeof id === 'string' && /^UC[\w-]{22}$/.test(id) ? id : '';
  }

  function isSubsSection(sec) {
    const d = sec.data;
    if (!d || typeof d !== 'object') return false;
    const text = JSON.stringify(d.handlerDatas || '') + JSON.stringify(d.items ? d.items.map((i) => Object.keys(i || {})[0]) : '');
    if (/SUBSCRIPTIONS/.test(text)) return true;
    const entries = guideEntries(d.items || [], []);
    return entries.some((e) => e.navigationEndpoint && e.navigationEndpoint.browseEndpoint && e.navigationEndpoint.browseEndpoint.browseId === 'FEchannels') &&
      entries.filter(entryChannel).length >= 1;
  }

  let lastGuide = '';
  function scanGuide() {
    if (window.__ysoBridge !== BRIDGE) return;
    try {
      const state = {};
      let found = false;
      for (const sec of document.querySelectorAll('ytd-guide-section-renderer')) {
        if (!isSubsSection(sec)) { if (sec.hasAttribute('data-yso-subs')) sec.removeAttribute('data-yso-subs'); continue; }
        found = true;
        if (!sec.hasAttribute('data-yso-subs')) sec.setAttribute('data-yso-subs', '1');
        for (const e of guideEntries(sec.data.items || [], [])) {
          const id = entryChannel(e);
          if (!id) continue;
          state[id] = { n: /NEW_CONTENT/.test(String(e.presentationStyle || '')) ? 1 : 0, l: e.badges && e.badges.liveBroadcasting ? 1 : 0 };
        }
        // Each row too, so content.js can tell which channel a row is without reading its link.
        for (const row of sec.querySelectorAll('ytd-guide-entry-renderer')) {
          const id = entryChannel(row.data);
          if (id && row.getAttribute('data-yso-id') !== id) row.setAttribute('data-yso-id', id);
        }
      }
      const json = found ? JSON.stringify(state) : '';
      if (json !== lastGuide) {
        lastGuide = json;
        window.postMessage({ yso: 'from-page', type: 'guide-state', found, state }, location.origin);
      }
    } catch (e) { /* YouTube changed its sidebar: content.js falls back to reading the links */ }
  }
  let guideTimer = null;
  const queueScan = () => { if (!guideTimer) guideTimer = setTimeout(() => { guideTimer = null; scanGuide(); }, 300); };
  new MutationObserver(queueScan).observe(document.documentElement, { childList: true, subtree: true });
  document.addEventListener('yt-navigate-finish', queueScan);
  setInterval(scanGuide, 30000); // new videos and live streams change without the list changing
  queueScan();

  window.addEventListener('message', async (ev) => {
    const m = ev.data;
    if (ev.source !== window || !m || m.yso !== 'to-page') return;
    if (window.__ysoBridge !== BRIDGE) return; // a newer copy (after an update) answers instead
    if (m.type === 'ping') { window.postMessage({ yso: 'from-page', type: 'ping', req: m.req, ok: true, version: BRIDGE }, location.origin); return; }
    if (m.type === 'guide-state') { lastGuide = ''; scanGuide(); return; }
    if (m.type === 'navigate') { try { navigate(m.url, m.browseId); } catch (e) { /* the content script falls back to a normal page load */ } return; }
    if (m.type !== 'subs' && m.type !== 'about') return;
    let reply;
    try { reply = m.type === 'about' ? await readAbout(m.ids) : await readSubscriptions(); } catch (e) { reply = { ok: false, error: String(e && e.message || e) }; }
    window.postMessage(Object.assign({ yso: 'from-page', type: m.type, req: m.req }, reply), location.origin);
  });
})();
