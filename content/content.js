/*
 * YouTube Subscription Organizer - what you see on YouTube.
 *
 *  - Your groups inside YouTube's own Subscriptions list in the left sidebar: folders and sub
 *    folders with their channels in place of YouTube's flat list, with YouTube's dot for new
 *    videos and its live badge, and drag and drop (also of channel names and pictures from
 *    anywhere on the page). If that list can't be found or used, a "Folders" section of its own.
 *  - A folder picker above the Subscriptions feed that shows only that folder's videos
 *    (a folder includes its sub folders).
 *  - The full organizer as a panel on the page (the folder button in YouTube's top bar), so
 *    everything can be done without leaving YouTube; every change shows at once everywhere.
 *  - Keeps the list of your subscriptions up to date (through content/bridge.js).
 */
(function () {
  'use strict';
  // When the extension is updated or reinstalled, the copy that was running in an open tab stops
  // working. A new copy then takes over: it removes the old one's sections and starts fresh.
  try { if (window.__ysoContent && window.__ysoContent()) return; } catch (e) { /* old copy is gone */ }
  for (const id of ['yso-sidebar', 'yso-feedbar', 'yso-panel', 'yso-topbtn', 'yso-toast']) {
    const old = document.getElementById(id);
    if (old) old.remove();
  }
  const alive = () => { try { return !!(B.runtime && B.runtime.id); } catch (e) { return false; } };
  window.__ysoContent = alive;

  const B = globalThis.browser && globalThis.browser.runtime ? globalThis.browser : globalThis.chrome;
  const T = globalThis.YSOTree;
  const P = globalThis.YSOParse;
  const S = globalThis.YSOStore;
  const V = globalThis.YSOTreeView;
  const O = globalThis.YSOOrganizer;
  const UNG = T.UNGROUPED;
  const REFRESH_EVERY = 6 * 60 * 60 * 1000;

  let model = { tree: T.emptyState(), channels: {}, subs: { ids: [], complete: false, at: 0 }, filter: '', ui: { sidebarOpen: true } };
  let resolver = P.makeResolver({});
  let sidebar = null;   // { host, view }
  let bar = null;       // { host, select, info, clear }
  let panel = null;     // { host, org } the organizer on the page
  let topBtn = null;    // the folder button in YouTube's top bar
  let refreshing = null;
  let guideState = {};  // channel id -> { n: new videos, l: live }, from YouTube's own sidebar list
  let inSubs = null;    // YouTube's Subscriptions section, when the groups are shown inside it
  let inSubsFailed = false;
  let notFoundLogged = false;
  let feedUnreadable = false; // the feed's videos couldn't be matched to channels: show them all

  // --- Loading and saving --------------------------------------------------------

  async function reload() {
    try {
      const got = await S.load();
      model = { tree: got.tree, channels: got.channels, subs: got.subs, filter: got.filter, ui: got.ui, syncInfo: got.syncInfo, broken: got.broken };
      resolver = P.makeResolver(model.channels);
      resolverVersion++;
      refreshViews();
    } catch (e) {
      // The extension was updated or removed while this tab was open: stop quietly.
      if (/context invalidated/i.test(String(e && e.message))) stopAll();
    }
  }

  async function change(fn, label) {
    const before = model.tree;
    const tree = structuredClone(before);
    const result = fn(tree);
    if (result === false) return;
    model.tree = tree;
    refreshViews();
    await S.saveTree(tree);
    if (label) notify(label, () => change((t) => {
      // Undo: put the tree back as it was, as a new change so it syncs like any other.
      const old = structuredClone(before);
      for (const k of Object.keys(t)) delete t[k];
      Object.assign(t, old, { at: Date.now() });
    }));
  }

  function refreshViews() {
    if (sidebar) {
      try {
        sidebar.view.update({ tree: model.tree, channels: model.channels, subs: model.subs, activeFolder: onSubsFeed() ? model.filter : '' });
        sidebar.setOpen(model.ui.sidebarOpen !== false);
      } catch (e) {
        // Never leave you without your subscriptions: give YouTube's own list back.
        S.log('sidebar', 'groups could not be shown (' + (e && e.message || e) + ')');
        if (inSubs) { inSubsFailed = true; leaveSubs(); placeSidebar(); }
      }
      hideYouTubeRows();
    }
    if (bar) fillBar();
    if (panel && panel.host.isConnected && !panel.host.hidden) panel.org.update();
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
      resolverVersion++;
        refreshViews();
        const how = res.how === 'loose' ? ' by the looser reading' : res.how === 'sidebar' ? ' from YouTube\'s sidebar only' : '';
        S.log('read', 'found ' + res.channels.length + ' subscriptions' + how + (res.complete ? '' : ' (may not be all)'));
        return { ok: true, count: res.channels.length, complete: res.complete };
      }
      S.log('read', 'could not read subscriptions: ' + res.error);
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
  /** A short message at the bottom of the page, with an Undo button when `undo` is given. */
  function notify(text, undo) {
    if (!toastHost || !toastHost.isConnected) {
      toastHost = document.createElement('div');
      toastHost.id = 'yso-toast';
      toastHost.setAttribute('role', 'status');
      document.documentElement.append(toastHost);
    }
    toastHost.textContent = '';
    toastHost.append(document.createTextNode(text));
    if (undo) {
      const b = document.createElement('button');
      b.textContent = 'Undo';
      b.addEventListener('click', () => { toastHost.classList.remove('show'); undo(); });
      toastHost.append(b);
    }
    toastHost.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastHost.classList.remove('show'), undo ? 7000 : 4500);
  }

  // --- Links dragged onto a folder ------------------------------------------------

  async function resolveDrop(drop) {
    if (typeof drop === 'string') drop = { url: drop };
    const keys = [];
    if (drop.key) keys.push(drop.key);
    keys.push(...P.keysFromDrop(drop.url || '', drop.html || ''));
    if (!keys.length) {
      notify('Drag a video, or a channel\'s name or picture, onto a folder. That is not a channel.');
      return '';
    }
    const find = () => {
      const subs = model.subs.ids || [];
      for (const k of keys) {
        const id = resolver(k);
        if (id && subs.includes(id)) return id;
      }
      return '';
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

  // --- Which channel a piece of YouTube's page belongs to ---------------------------

  // Things on YouTube's pages that belong to one channel: video cards, the channel under a video,
  // a channel page's header, search results for channels.
  const CARD_SEL = [
    'ytd-rich-item-renderer', 'ytd-video-renderer', 'ytd-grid-video-renderer', 'ytd-compact-video-renderer',
    'ytd-playlist-video-renderer', 'ytd-playlist-panel-video-renderer', 'ytd-channel-renderer', 'ytd-grid-channel-renderer',
    'yt-lockup-view-model', 'ytd-reel-item-renderer', 'ytd-video-owner-renderer', 'ytd-watch-metadata',
    'ytd-c4-tabbed-header-renderer', 'yt-page-header-renderer', 'ytd-guide-entry-renderer'
  ].join(', ');

  function linkKey(a) {
    return a && a.getAttribute ? P.channelFromUrl(a.getAttribute('href')) : null;
  }

  /** The channel of whatever was dragged or right-clicked, as a key for the resolver, or null. */
  function channelKeyNear(node) {
    let el = node && node.nodeType === 1 ? node : node && node.parentElement;
    if (!el || (sidebar && sidebar.host.contains(el))) return null;
    const a = el.closest('a[href]');
    const direct = linkKey(a);
    if (direct) return direct;
    const card = el.closest(CARD_SEL);
    if (card) {
      for (const l of card.querySelectorAll(LINK_SEL)) { const k = linkKey(l); if (k) return k; }
      const name = card.querySelector(NAME_SEL);
      if (name && name.textContent.trim()) return { name: name.textContent.trim() };
    }
    // A channel's own page: the page itself says whose it is.
    if (el.closest('ytd-browse[page-subtype="channels"], #channel-header, yt-page-header-renderer')) return P.channelFromUrl(location.href);
    return null;
  }

  let lastContextKey = null;

  function watchPage() {
    // Dragging a video card (its picture, title, anything on it) carries the card's channel.
    document.addEventListener('dragstart', (e) => {
      if (!e.dataTransfer) return;
      const key = channelKeyNear(e.target);
      if (key) { try { e.dataTransfer.setData('application/x-yso-channel', JSON.stringify(key)); } catch (err) { /* read-only in some browsers */ } }
    }, true);
    // For "Move channel to folder" in the right-click menu.
    document.addEventListener('contextmenu', (e) => { lastContextKey = channelKeyNear(e.target); }, true);
    // Subscribing or unsubscribing: read the list again shortly after, so Ungrouped is up to date.
    let soon = null;
    document.addEventListener('click', (e) => {
      const target = e.target && e.target.closest ? e.target : null;
      if (!target) return;
      const sub = target.closest('ytd-subscribe-button-renderer, yt-subscribe-button-view-model, #subscribe-button');
      const btn = target.closest('button, [role="button"], tp-yt-paper-item, yt-list-item-view-model');
      const unsub = btn && /unsubscribe/i.test(btn.textContent || '');
      if (!sub && !unsub) return;
      clearTimeout(soon);
      soon = setTimeout(() => refreshSubs(), 4000);
    }, true);
  }

  /** Moves a channel into a folder from the right-click menu (the background asks). */
  async function moveFromMenu(key, folderId) {
    key = key || lastContextKey;
    if (!key) {
      notify('Right-click a video, or a channel\'s name or picture, to move that channel.');
      return { ok: false, error: 'no-channel' };
    }
    let id = '';
    const look = () => { const r = resolver(key); return r && (model.subs.ids || []).includes(r) ? r : ''; };
    id = look();
    if (!id) { await refreshSubs(); id = look(); }
    if (!id) {
      notify('That channel is not one of your subscriptions. Subscribe to it first.');
      return { ok: false, error: 'not-subscribed' };
    }
    const where = folderId && model.tree.folders[folderId] ? '"' + model.tree.folders[folderId].name + '"' : 'Ungrouped';
    const name = (model.channels[id] && model.channels[id].t) || 'the channel';
    await change((t) => T.moveChannel(t, id, folderId, null), 'Moved "' + name + '" to ' + where);
    return { ok: true, id };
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
    const title = el('span', { class: 'title', text: 'Folders' });
    const toggle = el('button', { class: 'hbtn arrow', 'aria-label': 'Show or hide your folders', title: 'Show or hide your folders', onclick: () => {
      model.ui = Object.assign({}, model.ui, { sidebarOpen: model.ui.sidebarOpen === false });
      S.saveUi(model.ui);
      refreshViews();
    } }, '\u25B8');
    const head = el('div', { class: 'head' },
      toggle,
      title,
      el('button', { class: 'hbtn', title: 'Read my subscriptions again', 'aria-label': 'Read my subscriptions again', onclick: async () => {
        notify('Reading your subscriptions\u2026');
        const r = await refreshSubs();
        notify(r.ok ? 'Found ' + r.count + ' subscriptions.' : problemText(r.error));
      } }, '\u21BB'),
      el('button', { class: 'hbtn', title: 'Open the organizer here (search, many at once, auto-sort)', 'aria-label': 'Open the organizer', onclick: () => togglePanel(true) }, icon('open'))
    );
    const body = el('div', { class: 'body' });
    const all = el('a', { class: 'all', href: '/feed/channels', text: 'All subscriptions', onclick: (e) => {
      if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey) return;
      e.preventDefault();
      go('/feed/channels', 'FEchannels');
    } });
    wrap.append(head, body, all);
    shadow.append(wrap);
    const view = V.create(body, {
      compact: true,
      clickOpensChannel: true,
      change,
      folderClick: showFolderFeed,
      openChannel,
      resolveDrop,
      notify,
      ungroupedLimit: 25,
      channelBadge: (id) => guideState[id],
      emptyHint: 'Reading your subscriptions\u2026'
    });
    const setOpen = (open) => {
      toggle.classList.toggle('open', open);
      toggle.setAttribute('aria-expanded', String(open));
      body.hidden = !open;
      all.hidden = !open || !wrap.classList.contains('in-subs');
    };
    // Inside YouTube's Subscriptions list, or a section of its own.
    const setInSubs = (yes) => {
      wrap.classList.toggle('in-subs', yes);
      title.textContent = yes ? 'Your groups' : 'Folders';
      const t = yes ? 'Show your groups, or YouTube\'s own list' : 'Show or hide your folders';
      toggle.title = t;
      toggle.setAttribute('aria-label', t);
      all.hidden = !yes || body.hidden;
    };
    return { host, view, setOpen, setInSubs };
  }

  const CHANNEL_HREF = /^\/(@|channel\/|c\/|user\/)/;
  const ROW_SEL = 'ytd-guide-entry-renderer, ytd-guide-collapsible-entry-renderer';

  /** Which subscribed channel a row of YouTube's sidebar list is, or ''. */
  function rowChannel(row) {
    const marked = row.getAttribute('data-yso-id');
    if (marked) return marked;
    const a = row.querySelector('a[href]');
    const key = a && CHANNEL_HREF.test(a.getAttribute('href') || '') ? linkKey(a) : null;
    return key ? resolver(key) || '' : '';
  }

  /** YouTube's own Subscriptions section in the sidebar, or null. */
  function findSubsSection(sections) {
    const marked = sections.querySelector('ytd-guide-section-renderer[data-yso-subs]');
    if (marked) return marked;
    // Without the mark (YouTube changed its page data): the section whose channel rows are your
    // subscriptions, and not, say, "Explore" with YouTube's own Music or Gaming channels.
    const mine = new Set(model.subs.ids || []);
    let best = null, bestHits = 0;
    for (const sec of sections.querySelectorAll(':scope > ytd-guide-section-renderer')) {
      let links = 0, hits = 0;
      for (const row of sec.querySelectorAll('ytd-guide-entry-renderer')) {
        if (sidebar && sidebar.host.contains(row)) continue;
        const a = row.querySelector('a[href]');
        if (!a || !CHANNEL_HREF.test(a.getAttribute('href') || '')) continue;
        links++;
        if (mine.has(rowChannel(row))) hits++;
      }
      if (hits >= Math.min(2, mine.size) && hits * 2 >= links && hits > bestHits) { best = sec; bestHits = hits; }
    }
    return best;
  }

  /** Hides YouTube's flat list of channels while your groups are shown in its place. */
  function hideYouTubeRows() {
    const grouped = inSubs && inSubs.isConnected && model.ui.sidebarOpen !== false;
    if (grouped) {
      for (const row of inSubs.querySelectorAll(ROW_SEL)) {
        if (sidebar.host.contains(row) || row.parentElement.closest('ytd-guide-collapsible-entry-renderer')) continue;
        // "Show more" holds the rest of the channels: your groups already list them all.
        const hide = row.matches('ytd-guide-collapsible-entry-renderer') || !!rowChannel(row);
        if (hide && !row.hasAttribute('data-yso-grouped')) row.setAttribute('data-yso-grouped', '');
        if (!hide && row.hasAttribute('data-yso-grouped')) row.removeAttribute('data-yso-grouped');
      }
    }
    for (const row of document.querySelectorAll('[data-yso-grouped]')) {
      if (!grouped || !inSubs.contains(row)) row.removeAttribute('data-yso-grouped');
    }
  }

  function leaveSubs() {
    inSubs = null;
    for (const row of document.querySelectorAll('[data-yso-grouped]')) row.removeAttribute('data-yso-grouped');
    if (sidebar) sidebar.setInSubs(false);
  }

  function placeSidebar() {
    // The full sidebar, whether it is open beside the page or slides in from the left.
    const sections = document.querySelector('ytd-app ytd-guide-renderer #sections, ytd-app #guide-content #sections, tp-yt-app-drawer #sections');
    if (!sections) return;
    if (!sidebar) sidebar = buildSidebar();
    const subs = !inSubsFailed && (model.subs.ids || []).length ? findSubsSection(sections) : null;
    if (subs) {
      // In YouTube's Subscriptions list: under its title, in place of its rows.
      const items = subs.querySelector(':scope > #items, #items');
      const parent = items ? items.parentNode : subs;
      const moved = sidebar.host.parentNode !== parent || (items ? sidebar.host.nextSibling !== items : false);
      if (moved) parent.insertBefore(sidebar.host, items || null);
      if (inSubs !== subs) {
        if (!inSubs) S.log('sidebar', 'groups shown in YouTube\'s Subscriptions list (' + (subs.hasAttribute('data-yso-subs') ? 'found by page data' : 'found by links') + ')');
        inSubs = subs;
        sidebar.setInSubs(true);
      }
      if (moved) refreshViews(); else hideYouTubeRows();
      return;
    }
    if (inSubs) leaveSubs();
    if ((model.subs.ids || []).length && !notFoundLogged) {
      notFoundLogged = true;
      S.log('sidebar', inSubsFailed ? 'showing a Folders section of its own after a problem' : 'YouTube\'s Subscriptions list not found; showing a Folders section of its own');
    }
    if (sidebar.host.parentNode === sections) return;
    const first = sections.querySelector(':scope > ytd-guide-section-renderer');
    if (first && first.nextSibling) sections.insertBefore(sidebar.host, first.nextSibling);
    else sections.append(sidebar.host);
    refreshViews();
  }

  // --- The organizer on the page --------------------------------------------------

  /** What channels say about themselves, for auto-sort: saved copies, the rest read now. */
  async function fetchAbout(ids, progress) {
    const have = await S.loadAbout(ids);
    const about = Object.assign({}, have.about);
    const todo = have.missing;
    const total = ids.length;
    let done = total - todo.length;
    if (progress) progress(done, total);
    for (let i = 0; i < todo.length; i += 15) {
      const batch = todo.slice(i, i + 15);
      const res = await askPage('about', { ids: batch }, 90000);
      if (res && res.ok && res.about) {
        Object.assign(about, res.about);
        await S.saveAbout(res.about);
      }
      done += batch.length;
      if (progress) progress(Math.min(done, total), total);
    }
    return about;
  }

  async function saveChannels(channels) {
    const got = (await B.storage.local.get(S.K.channels))[S.K.channels] || {};
    await B.storage.local.set({ [S.K.channels]: Object.assign({}, channels, got) });
  }

  function buildPanel() {
    const host = document.createElement('div');
    host.id = 'yso-panel';
    host.hidden = true;
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.append(cssLink('ui/tree-view.css'), cssLink('ui/organizer.css'), cssLink('content/sidebar.css'));
    const box = V.el('div', { class: 'yso-panel', role: 'dialog', 'aria-label': 'Subscription folders' });
    shadow.append(box);
    const org = O.create(box, {
      getModel: () => model,
      change,
      refresh: refreshSubs,
      saveChannels,
      openChannel,
      resolveDrop,
      fetchAbout,
      notify,
      version: B.runtime.getManifest ? B.runtime.getManifest().version : '',
      reportExtra,
      onClose: () => togglePanel(false)
    });
    document.documentElement.append(host);
    return { host, org };
  }

  /** What this YouTube page looked like to the organizer, for the problem report. */
  async function reportExtra() {
    const p = location.pathname;
    const page = p === '/feed/subscriptions' ? 'Subscriptions feed' : p === '/' ? 'home' : p === '/watch' ? 'a video'
      : p.startsWith('/@') || p.startsWith('/channel/') ? 'a channel' : p === '/results' ? 'search' : p.startsWith('/feed/') ? 'a feed page' : 'another page';
    const sections = document.querySelector('ytd-app ytd-guide-renderer #sections, ytd-app #guide-content #sections, tp-yt-app-drawer #sections');
    const ping = await askPage('ping', null, 1500);
    return [
      'Page: ' + page + (document.documentElement.hasAttribute('dark') ? ', dark theme' : ', light theme'),
      'Page helper: ' + (ping.ok ? 'answering (version ' + ping.version + ')' : 'not answering'),
      'YouTube sidebar: ' + (sections ? 'found' : 'not found (closed or changed)') + '; Subscriptions list: ' +
        (inSubs ? (inSubs.hasAttribute('data-yso-subs') ? 'found by page data' : 'found by links') : inSubsFailed ? 'given back after a problem' : 'not used') +
        '; YouTube rows hidden: ' + document.querySelectorAll('[data-yso-grouped]').length +
        '; groups folded: ' + (model.ui.sidebarOpen === false ? 'yes' : 'no'),
      'New-video and live signs: ' + Object.keys(guideState).length + ' channels',
      'Feed filter: ' + (model.filter ? 'on' : 'off') + (feedUnreadable ? ', videos could not be matched to channels' : '')
    ];
  }

  /** Opens or closes the organizer on the page. */
  function togglePanel(open) {
    if (!panel || !panel.host.isConnected) panel = buildPanel();
    const show = open == null ? panel.host.hidden : !!open;
    panel.host.hidden = !show;
    if (topBtn) topBtn.btn.setAttribute('aria-pressed', String(show));
    if (show) { panel.org.update(); panel.org.focus(); }
  }

  /** A folder button in YouTube's top bar, there even when the left sidebar is closed or narrow. */
  function placeTopButton() {
    const end = document.querySelector('ytd-masthead #end, #masthead #end');
    if (!end) return;
    if (!topBtn) {
      const host = document.createElement('div');
      host.id = 'yso-topbtn';
      const shadow = host.attachShadow({ mode: 'open' });
      shadow.append(cssLink('content/sidebar.css'));
      const btn = V.el('button', { class: 'topbtn', title: 'Subscription folders', 'aria-label': 'Subscription folders', 'aria-pressed': 'false', onclick: () => togglePanel() }, V.icon('folder'));
      // Dropping a video or channel on the button opens the organizer, ready to drop it on a folder.
      btn.addEventListener('dragenter', () => togglePanel(true));
      shadow.append(btn);
      topBtn = { host, btn };
    }
    if (topBtn.host.parentNode !== end) end.insertBefore(topBtn.host, end.firstChild);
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

  /**
   * The channel id of one video in the feed, or ''. YouTube reuses these elements for other
   * videos as you scroll, so the answer is kept only while the item's first link stays the same.
   */
  let resolverVersion = 0;
  function channelOfItem(item) {
    const first = item.querySelector('a[href]');
    const sig = (first ? first.getAttribute('href') : '') + '|' + resolverVersion;
    if (item.__ysoSig === sig) return item.__ysoId;
    let id = '';
    for (const a of item.querySelectorAll(LINK_SEL)) {
      id = resolver(P.channelFromUrl(a.getAttribute('href')));
      if (id) break;
    }
    if (!id) {
      const name = item.querySelector(NAME_SEL);
      if (name) id = resolver({ name: name.textContent });
    }
    if (!id) {
      const img = item.querySelector('img[src*="yt3."]');
      if (img) id = resolver({ avatar: P.avatarKey(img.getAttribute('src')) });
    }
    item.__ysoSig = sig;
    item.__ysoId = id;
    return id;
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
    let shown = 0, total = 0, known = 0;
    const items = allowed ? [...scope.querySelectorAll(ITEM_SEL)] : [];
    if (allowed) {
      // If YouTube changed its page so that no video can be matched to a channel, hiding would
      // hide everything: show all of them instead, and say so.
      let looked = 0;
      for (const item of items) {
        if (item.matches('ytd-rich-section-renderer, ytd-reel-shelf-renderer') || (item.parentElement && item.parentElement.closest(ITEM_SEL))) continue;
        looked++;
        if (channelOfItem(item)) known++;
      }
      const unreadable = looked >= 6 && !known;
      if (unreadable && !feedUnreadable) S.log('feed', 'could not tell which channel ' + looked + ' videos are from; showing all');
      feedUnreadable = unreadable;
    }
    if (allowed && feedUnreadable) {
      for (const item of items) if (item.hasAttribute('data-yso-hidden')) item.removeAttribute('data-yso-hidden');
      if (bar) bar.info.textContent = 'This page has changed in a way the organizer can\'t read yet, so all videos are shown.';
      return;
    }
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
      if (!alive()) { stopAll(); return; }
      placeSidebar();
      placeTopButton();
      placeBar();
      if (onSubsFeed()) applyFilter();
    }, 200);
  }

  const observer = new MutationObserver(schedule);
  function stopAll() {
    observer.disconnect();
    // A newer copy has taken over this tab: its marks on YouTube's page are not ours to clear.
    const replaced = window.__ysoContent !== alive;
    if (sidebar) sidebar.host.remove();
    if (bar) bar.host.remove();
    if (panel) panel.host.remove();
    if (topBtn) topBtn.host.remove();
    if (replaced) return;
    document.querySelectorAll('[data-yso-hidden]').forEach((n) => n.removeAttribute('data-yso-hidden'));
    document.querySelectorAll('[data-yso-grouped]').forEach((n) => n.removeAttribute('data-yso-grouped'));
  }

  function start() {
    watchPage();
    // What YouTube's own sidebar list shows: a dot for new videos, a live badge.
    window.addEventListener('message', (ev) => {
      const m = ev.data;
      if (ev.source !== window || !m || m.yso !== 'from-page' || m.type !== 'guide-state') return;
      guideState = m.state && typeof m.state === 'object' ? m.state : {};
      schedule();
      if (sidebar) refreshViews();
    });
    window.postMessage({ yso: 'to-page', type: 'guide-state' }, location.origin);
    observer.observe(document.documentElement, { childList: true, subtree: true });
    document.addEventListener('yt-navigate-finish', () => { schedule(); refreshViews(); });
    S.onChange(() => reload());
    B.runtime.onMessage.addListener((msg, sender, respond) => {
      if (msg && msg.type === 'yso-refresh') { refreshSubs().then(respond); return true; }
      if (msg && msg.type === 'yso-ping') { respond({ ok: true }); return false; }
      if (msg && msg.type === 'yso-move-from-menu') { moveFromMenu(msg.key, msg.folder).then(respond); return true; }
      if (msg && msg.type === 'yso-toggle-panel') { togglePanel(msg.open); respond({ ok: true }); return false; }
      if (msg && msg.type === 'yso-about') { fetchAbout(msg.ids || []).then(() => respond({ ok: true })); return true; }
      return false;
    });
    reload().then(() => {
      schedule();
      const age = Date.now() - (model.subs.at || 0);
      if (age > REFRESH_EVERY || !(model.subs.ids || []).length || location.pathname === '/feed/channels') {
        // Skip it if the list was read meanwhile (for example by the organizer page).
        setTimeout(() => { if (Date.now() - (model.subs.at || 0) > 60000) refreshSubs(); }, 2500);
      }
    });
  }

  // For the automated tests.
  window.__ysoTest = { guideState: () => guideState, inSubs: () => inSubs, refreshSubs, applyFilter, reload, resolveDrop, moveFromMenu, togglePanel, fetchAbout, panel: () => panel, model: () => model, change };

  start();
})();
