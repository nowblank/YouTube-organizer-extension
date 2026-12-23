/*
 * YouTube Subscription Organizer - what you see on YouTube.
 *
 *  - "Folders" in YouTube's left sidebar: your folders and sub folders with their channels,
 *    with drag and drop (also of channel names and pictures from anywhere on the page).
 *  - A folder picker above the Subscriptions feed that shows only that folder's videos
 *    (a folder includes its sub folders).
 *  - Keeps the list of your subscriptions up to date (through content/bridge.js).
 */
(function () {
  'use strict';
  if (window.__ysoContent) return;
  window.__ysoContent = true;

  const B = globalThis.browser && globalThis.browser.runtime ? globalThis.browser : globalThis.chrome;
  const T = globalThis.YSOTree;
  const P = globalThis.YSOParse;
  const S = globalThis.YSOStore;
  const V = globalThis.YSOTreeView;
  const UNG = T.UNGROUPED;
  const REFRESH_EVERY = 6 * 60 * 60 * 1000;

  let model = { tree: T.emptyState(), channels: {}, subs: { ids: [], complete: false, at: 0 }, filter: '' };
  let resolver = P.makeResolver({});
  let sidebar = null;   // { host, view }
  let bar = null;       // { host, select, info, clear }
  let refreshing = null;

  // --- Loading and saving --------------------------------------------------------

  async function reload() {
    try {
      const got = await S.load();
      model = { tree: got.tree, channels: got.channels, subs: got.subs, filter: got.filter };
      resolver = P.makeResolver(model.channels);
      refreshViews();
    } catch (e) {
      // The extension was updated or removed while this tab was open: stop quietly.
      if (/context invalidated/i.test(String(e && e.message))) stopAll();
    }
  }

  async function change(fn) {
    const tree = structuredClone(model.tree);
    const result = fn(tree);
    if (result === false) return;
    model.tree = tree;
    refreshViews();
    await S.saveTree(tree);
  }

  function refreshViews() {
    if (sidebar) sidebar.view.update({ tree: model.tree, channels: model.channels, subs: model.subs, activeFolder: onSubsFeed() ? model.filter : '' });
    if (bar) fillBar();
    applyFilter();
  }

  // --- Reading your subscriptions -------------------------------------------------

  function askPage(type, extra, timeoutMs) {
    return new Promise((resolve) => {
      const req = Math.random().toString(36).slice(2);
      const done = (v) => { window.removeEventListener('message', onMsg); clearTimeout(timer); resolve(v); };
      const onMsg = (ev) => {
        const m = ev.data;
        if (ev.source === window && m && m.yso === 'from-page' && m.req === req) done(m);
      };
      const timer = setTimeout(() => done({ ok: false, error: 'timeout' }), timeoutMs || 60000);
      window.addEventListener('message', onMsg);
      window.postMessage(Object.assign({ yso: 'to-page', type, req }, extra || {}), location.origin);
    });
  }

  /** Reads your subscription list from YouTube and saves it. Waits for YouTube's page to be ready. */
  function refreshSubs() {
    if (refreshing) return refreshing;
    refreshing = (async () => {
      let res;
      for (let attempt = 0; attempt < 8; attempt++) {
        res = await askPage('subs', null, 90000);
        if (res.ok || res.error !== 'not-ready') break;
        await new Promise((r) => setTimeout(r, 1500));
      }
      if (res.ok) {
        const saved = await S.saveChannels(res.channels, res.complete);
        model.channels = saved.channels;
        model.subs = saved.subs;
        resolver = P.makeResolver(model.channels);
        refreshViews();
        return { ok: true, count: res.channels.length, complete: res.complete };
      }
      await S.saveSubsError(res.error);
      return { ok: false, error: res.error };
    })().finally(() => { refreshing = null; });
    return refreshing;
  }

  // --- Moving around YouTube without reloading the page --------------------------

  function channelUrl(id) {
    const c = model.channels[id];
    return 'https://www.youtube.com/' + (c && c.h ? encodeURIComponent(c.h.slice(1)).replace(/^/, '@') : 'channel/' + id);
  }

  function go(url, browseId) {
    const before = location.href;
    const path = new URL(url, location.origin).pathname;
    // YouTube's own sidebar link, if there is one, keeps YouTube's fast page changes.
    const own = document.querySelector('ytd-guide-entry-renderer a[href="' + path + '"], ytd-mini-guide-entry-renderer a[href="' + path + '"]');
    if (own) { own.click(); return; }
    askPage('navigate', { url: path, browseId }, 1500);
    setTimeout(() => { if (location.href === before) location.assign(url); }, 1200);
  }

  function openChannel(id, newTab) {
    const url = channelUrl(id);
    if (newTab) window.open(url, '_blank', 'noopener');
    else go(url, id);
  }

  function onSubsFeed() { return location.pathname === '/feed/subscriptions'; }

  function showFolderFeed(fid) {
    S.saveFilter(fid);
    model.filter = fid;
    if (onSubsFeed()) refreshViews();
    else go('https://www.youtube.com/feed/subscriptions', 'FEsubscriptions');
  }

  // --- Messages -------------------------------------------------------------------

  let toastHost = null;
  let toastTimer = null;
  function notify(text) {
    if (!toastHost || !toastHost.isConnected) {
      toastHost = document.createElement('div');
      toastHost.id = 'yso-toast';
      document.documentElement.append(toastHost);
    }
    toastHost.textContent = text;
    toastHost.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastHost.classList.remove('show'), 4500);
  }

  // --- Links dragged onto a folder ------------------------------------------------

  async function resolveDrop(raw) {
    const key = P.channelFromUrl(raw);
    if (!key) {
      notify('Drag a channel\'s name or picture onto a folder. That link is not a channel.');
      return '';
    }
    const find = () => {
      const id = resolver(key);
      return id && (model.subs.ids || []).includes(id) ? id : '';
    };
    let id = find();
    if (!id) {
      notify('Checking your subscriptions\u2026');
      await refreshSubs();
      id = find();
    }
    if (!id) {
      notify('That channel is not one of your subscriptions. Subscribe to it first, then drag it again.');
      return '';
    }
    return id;
  }

  // --- The sidebar ----------------------------------------------------------------

  function cssLink(path) {
    const l = document.createElement('link');
    l.rel = 'stylesheet';
    l.href = B.runtime.getURL(path);
    return l;
  }

  function buildSidebar() {
    const host = document.createElement('div');
    host.id = 'yso-sidebar';
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.append(cssLink('ui/tree-view.css'), cssLink('content/sidebar.css'));
    const { el, icon } = V;
    const wrap = el('div', { class: 'yso-side' });
    const head = el('div', { class: 'head' },
      el('span', { class: 'title', text: 'Folders' }),
      el('button', { class: 'hbtn', title: 'Read my subscriptions again', 'aria-label': 'Read my subscriptions again', onclick: async () => {
        notify('Reading your subscriptions\u2026');
        const r = await refreshSubs();
        notify(r.ok ? 'Found ' + r.count + ' subscriptions.' : problemText(r.error));
      } }, '\u21BB'),
      el('button', { class: 'hbtn', title: 'Open the organizer page', 'aria-label': 'Open the organizer page', onclick: () => B.runtime.sendMessage({ type: 'yso-open-manager' }) }, icon('open'))
    );
    const body = el('div', { class: 'body' });
    wrap.append(head, body);
    shadow.append(wrap);
    const view = V.create(body, {
      compact: true,
      clickOpensChannel: true,
      change,
      folderClick: showFolderFeed,
      openChannel,
      resolveDrop,
      notify,
      emptyHint: 'Reading your subscriptions\u2026'
    });
    return { host, view };
  }

  function placeSidebar() {
    const sections = document.querySelector('ytd-app ytd-guide-renderer #sections');
    if (!sections) return;
    if (!sidebar) sidebar = buildSidebar();
    if (sidebar.host.parentNode === sections) return;
    const first = sections.querySelector(':scope > ytd-guide-section-renderer');
    if (first && first.nextSibling) sections.insertBefore(sidebar.host, first.nextSibling);
    else sections.append(sidebar.host);
    refreshViews();
  }

  function problemText(error) {
    if (error === 'signed-out') return 'Sign in to YouTube so the organizer can read your subscriptions.';
    if (error === 'timeout') return 'YouTube took too long to answer. Try again in a moment.';
    if (error === 'none-found') return 'No subscriptions were found. If you have some, YouTube may have changed its page.';
    return 'Could not read your subscriptions (' + error + ').';
  }

  // --- The Subscriptions feed filter ----------------------------------------------

  function feedRoot() {
    return document.querySelector('ytd-browse[page-subtype="subscriptions"]:not([hidden])');
  }

  function buildBar() {
    const host = document.createElement('div');
    host.id = 'yso-feedbar';
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.append(cssLink('content/sidebar.css'));
    const { el } = V;
    const select = el('select', { 'aria-label': 'Show videos from folder' });
    select.addEventListener('change', () => { S.saveFilter(select.value); model.filter = select.value; refreshViews(); });
    const clear = el('button', { class: 'clear', onclick: () => { S.saveFilter(''); model.filter = ''; refreshViews(); } }, 'Show all');
    const info = el('span', { class: 'info' });
    shadow.append(el('div', { class: 'yso-bar' }, el('span', { class: 'label', text: 'Folder' }), select, clear, info));
    return { host, select, info, clear };
  }

  function fillBar() {
    const { el } = V;
    const s = bar.select;
    s.textContent = '';
    s.append(el('option', { value: '', text: 'All subscriptions' }));
    s.append(el('option', { value: UNG, text: 'Ungrouped' }));
    for (const f of T.flatten(model.tree)) s.append(el('option', { value: f.id, text: '\u2003'.repeat(f.depth) + f.name }));
    const valid = model.filter === UNG || model.tree.folders[model.filter];
    s.value = valid ? model.filter : '';
    bar.clear.hidden = !s.value;
  }

  function placeBar() {
    const root = onSubsFeed() ? feedRoot() : null;
    if (!root) { if (bar && bar.host.isConnected) bar.host.remove(); return; }
    if (!bar) bar = buildBar();
    const grid = root.querySelector('ytd-rich-grid-renderer, ytd-section-list-renderer');
    const parent = grid ? grid.parentNode : root.querySelector('#primary');
    if (!parent) return;
    if (bar.host.parentNode !== parent || bar.host.nextSibling !== grid) {
      parent.insertBefore(bar.host, grid || parent.firstChild);
      fillBar();
    }
  }

  const ITEM_SEL = 'ytd-rich-item-renderer, ytd-grid-video-renderer, ytd-video-renderer, ytd-rich-section-renderer, ytd-reel-shelf-renderer';
  const LINK_SEL = 'a[href^="/@"], a[href^="/channel/"], a[href^="/c/"], a[href^="/user/"], a[href*="youtube.com/@"], a[href*="youtube.com/channel/"]';
  const NAME_SEL = 'ytd-channel-name #text, #channel-name #text, .ytd-channel-name a';

  /** The channel id of one video in the feed, or ''. */
  function channelOfItem(item) {
    for (const a of item.querySelectorAll(LINK_SEL)) {
      const id = resolver(P.channelFromUrl(a.getAttribute('href')));
      if (id) return id;
    }
    const name = item.querySelector(NAME_SEL);
    if (name) return resolver({ name: name.textContent });
    return '';
  }

  function allowedSet() {
    const f = model.filter;
    if (!f) return null;
    if (f === UNG) return new Set(T.ungrouped(model.tree, model.subs.ids || []));
    if (!model.tree.folders[f]) return null;
    return T.channelsUnder(model.tree, f);
  }

  function applyFilter() {
    const root = feedRoot();
    const allowed = onSubsFeed() ? allowedSet() : null;
    const scope = root || document;
    let shown = 0, total = 0;
    for (const item of scope.querySelectorAll(ITEM_SEL)) {
      if (!allowed) { if (item.hasAttribute('data-yso-hidden')) item.removeAttribute('data-yso-hidden'); continue; }
      if (item.matches('ytd-rich-section-renderer, ytd-reel-shelf-renderer')) { item.setAttribute('data-yso-hidden', ''); continue; }
      if (item.parentElement && item.parentElement.closest(ITEM_SEL)) continue; // inside a shelf
      total++;
      const id = channelOfItem(item);
      if (id && allowed.has(id)) { item.removeAttribute('data-yso-hidden'); shown++; }
      else item.setAttribute('data-yso-hidden', '');
    }
    if (bar) bar.info.textContent = allowed ? (total ? shown + ' of ' + total + ' videos loaded so far' : '') : '';
  }

  // --- Keeping everything in place as YouTube changes the page ---------------------

  let tick = null;
  function schedule() {
    if (tick) return;
    tick = setTimeout(() => {
      tick = null;
      placeSidebar();
      placeBar();
      if (onSubsFeed()) applyFilter();
    }, 200);
  }

  const observer = new MutationObserver(schedule);
  function stopAll() {
    observer.disconnect();
    if (sidebar) sidebar.host.remove();
    if (bar) bar.host.remove();
    document.querySelectorAll('[data-yso-hidden]').forEach((n) => n.removeAttribute('data-yso-hidden'));
  }

  function start() {
    observer.observe(document.documentElement, { childList: true, subtree: true });
    document.addEventListener('yt-navigate-finish', () => { schedule(); refreshViews(); });
    S.onChange(() => reload());
    B.runtime.onMessage.addListener((msg, sender, respond) => {
      if (msg && msg.type === 'yso-refresh') { refreshSubs().then(respond); return true; }
      if (msg && msg.type === 'yso-ping') { respond({ ok: true }); return false; }
      return false;
    });
    reload().then(() => {
      schedule();
      const age = Date.now() - (model.subs.at || 0);
      if (age > REFRESH_EVERY || !(model.subs.ids || []).length || location.pathname === '/feed/channels') {
        setTimeout(() => refreshSubs(), 2500);
      }
    });
  }

  // For the automated tests.
  window.__ysoTest = { refreshSubs, applyFilter, reload, resolveDrop, model: () => model, change };

  start();
})();
