/* YouTube Subscription Organizer - the organizer as its own page (the same organizer as on YouTube). */
(function () {
  'use strict';
  const B = globalThis.browser && globalThis.browser.runtime ? globalThis.browser : globalThis.chrome;
  const T = globalThis.YSOTree, S = globalThis.YSOStore, V = globalThis.YSOTreeView, O = globalThis.YSOOrganizer;
  const $ = (id) => document.getElementById(id);

  let model = { tree: T.emptyState(), channels: {}, subs: { ids: [], complete: false, at: 0 }, syncInfo: null };

  function toast(text, undo) {
    const t = $('toast');
    t.textContent = '';
    t.append(document.createTextNode(text));
    if (undo) t.append(V.el('button', { type: 'button', onclick: () => { t.classList.remove('show'); undo(); } }, 'Undo'));
    t.classList.add('show');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => t.classList.remove('show'), undo ? 7000 : 4000);
  }

  async function change(fn, label) {
    const before = model.tree;
    const tree = structuredClone(before);
    if (fn(tree) === false) return;
    model.tree = tree;
    org.update();
    await S.saveTree(tree);
    if (label) toast(label, () => change((t) => {
      const old = structuredClone(before);
      for (const k of Object.keys(t)) delete t[k];
      Object.assign(t, old, { at: Date.now() });
    }));
  }

  /** "About" data for auto-sort: what's saved, plus the rest read through a YouTube tab. */
  async function fetchAbout(ids, progress) {
    const have = await S.loadAbout(ids);
    if (!have.missing.length) return have.about;
    progress(ids.length - have.missing.length, ids.length);
    const timer = setInterval(async () => {
      const now = await S.loadAbout(ids);
      progress(ids.length - now.missing.length, ids.length);
    }, 1000);
    try { await B.runtime.sendMessage({ type: 'yso-about', ids: have.missing }); } finally { clearInterval(timer); }
    return (await S.loadAbout(ids)).about;
  }

  const org = O.create($('app'), {
    getModel: () => model,
    version: B.runtime.getManifest ? B.runtime.getManifest().version : '',
    reportExtra: async () => ['Opened from: the organizer page (not a YouTube tab)'],
    change,
    refresh: async () => {
      const r = await B.runtime.sendMessage({ type: 'yso-refresh-subs' });
      await load();
      return r;
    },
    saveChannels: async (channels) => {
      const got = (await B.storage.local.get(S.K.channels))[S.K.channels] || {};
      await B.storage.local.set({ [S.K.channels]: Object.assign({}, channels, got) });
    },
    openChannel(id, newTab) {
      const c = model.channels[id];
      const url = 'https://www.youtube.com/' + (c && c.h ? c.h : 'channel/' + id);
      if (newTab) window.open(url, '_blank', 'noopener'); else location.href = url;
    },
    fetchAbout,
    notify: toast
  });

  // Ctrl+Z anywhere on this page, not only inside the organizer.
  document.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.key.toLowerCase() !== 'z') return;
    if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
    if (org.element.contains(e.target)) return; // the organizer handles its own
    e.preventDefault();
    org.undoLast();
  });

  async function load() {
    const got = await S.load();
    model = { tree: got.tree, channels: got.channels, subs: got.subs, syncInfo: got.syncInfo, broken: got.broken };
    org.update();
  }

  S.onChange(() => load());
  load();
})();
