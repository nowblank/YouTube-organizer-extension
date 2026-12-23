/* YouTube Subscription Organizer - the organizer page. */
(function () {
  'use strict';
  const B = globalThis.browser && globalThis.browser.runtime ? globalThis.browser : globalThis.chrome;
  const T = globalThis.YSOTree, S = globalThis.YSOStore, V = globalThis.YSOTreeView;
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
    draw();
    await S.saveTree(tree);
    if (label) toast(label, () => change((t) => {
      const old = structuredClone(before);
      for (const k of Object.keys(t)) delete t[k];
      Object.assign(t, old, { at: Date.now() });
    }));
  }

  // Ctrl+Z (Cmd+Z on a Mac) undoes the last move or delete, while you're not typing in a box.
  const undoStack = [];
  const changeWithHistory = (fn, label) => {
    if (label) undoStack.push(model.tree);
    if (undoStack.length > 30) undoStack.shift();
    return change(fn, label);
  };
  document.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'z' || e.shiftKey) return;
    if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
    const prev = undoStack.pop();
    if (!prev) return;
    e.preventDefault();
    change((t) => { const old = structuredClone(prev); for (const k of Object.keys(t)) delete t[k]; Object.assign(t, old, { at: Date.now() }); });
    toast('Undone.');
  });

  function ago(ms) {
    if (!ms) return 'never';
    const m = Math.round((Date.now() - ms) / 60000);
    if (m < 1) return 'just now';
    if (m < 60) return m + (m === 1 ? ' minute ago' : ' minutes ago');
    const h = Math.round(m / 60);
    if (h < 48) return h + (h === 1 ? ' hour ago' : ' hours ago');
    return Math.round(h / 24) + ' days ago';
  }

  function problemText(error) {
    if (error === 'signed-out') return 'Sign in to YouTube in this browser, then try again.';
    if (error === 'timeout') return 'YouTube took too long to answer. Try again in a moment.';
    if (error === 'none-found') return 'No subscriptions were found. If you have some, YouTube may have changed its page.';
    return 'Could not read your subscriptions (' + error + ').';
  }

  const view = V.create($('tree'), {
    compact: false,
    clickOpensChannel: false,
    change: changeWithHistory,
    openChannel(id, newTab) {
      const c = model.channels[id];
      const url = 'https://www.youtube.com/' + (c && c.h ? c.h : 'channel/' + id);
      if (newTab) window.open(url, '_blank', 'noopener'); else location.href = url;
    },
    resolveDrop: async () => { toast('Drag channels in from YouTube\'s sidebar on a YouTube tab.'); return ''; },
    notify: toast,
    selectionChange: showSelection,
    emptyHint: 'No subscriptions yet. Open YouTube signed in, or press "Read my subscriptions again".'
  });

  function showSelection(ids) {
    $('selection').hidden = !ids.length;
    $('selcount').textContent = ids.length + (ids.length === 1 ? ' channel selected' : ' channels selected');
    const s = $('moveto');
    s.textContent = '';
    s.append(V.el('option', { value: '', text: 'Choose a folder\u2026' }));
    s.append(V.el('option', { value: T.UNGROUPED, text: 'Ungrouped' }));
    for (const f of T.flatten(model.tree)) s.append(V.el('option', { value: f.id, text: '\u2003'.repeat(f.depth) + f.name }));
  }

  function draw() {
    view.update({ tree: model.tree, channels: model.channels, subs: model.subs });
    const n = (model.subs.ids || []).length;
    const folders = Object.keys(model.tree.folders).length;
    const ung = T.ungrouped(model.tree, model.subs.ids || []).length;
    let status = n + (n === 1 ? ' subscription' : ' subscriptions') + ' in ' + folders + (folders === 1 ? ' folder' : ' folders') +
      (ung ? ', ' + ung + ' ungrouped' : '') + '. Read from YouTube ' + ago(model.subs.at) + '.';
    if (model.subs.at && !model.subs.complete) status += ' The list may be incomplete.';
    if (model.subs.error && (model.subs.errorAt || 0) > (model.subs.at || 0)) status += ' Last try: ' + problemText(model.subs.error);
    $('status').textContent = status;

    const subs = new Set(model.subs.ids || []);
    const gone = model.subs.complete ? [...T.channelIndex(model.tree).keys()].filter((c) => !subs.has(c)) : [];
    const g = $('gone');
    g.hidden = !gone.length;
    g.textContent = '';
    if (gone.length) {
      g.append(gone.length + (gone.length === 1 ? ' channel in your folders is' : ' channels in your folders are') + ' no longer in your subscriptions (crossed out). ',
        V.el('button', { type: 'button', onclick: () => { change((t) => T.removeUnsubscribed(t, subs)); toast('Removed from your folders.'); } }, 'Take them out of the folders'));
    }
    const si = model.syncInfo;
    $('sync').textContent = !si ? 'Your folders are saved in this browser.'
      : si.ok ? 'Your folders are saved in this browser and synced to other computers signed in to the same browser account.'
      : 'Your folders are saved in this browser. They are too big to sync to other computers, so save a backup to move them.';
  }

  async function load() {
    const got = await S.load();
    model = { tree: got.tree, channels: got.channels, subs: got.subs, syncInfo: got.syncInfo };
    draw();
  }

  $('search').addEventListener('input', (e) => view.setFilter(e.target.value));
  $('new').addEventListener('click', () => view.newFolder(null));
  $('selclear').addEventListener('click', () => view.clearSelection());
  $('moveto').addEventListener('change', (e) => {
    const dest = e.target.value;
    if (!dest) return;
    const ids = view.selected();
    const where = dest === T.UNGROUPED ? 'Ungrouped' : '"' + model.tree.folders[dest].name + '"';
    changeWithHistory((t) => T.moveChannels(t, ids, dest, null), 'Moved ' + ids.length + (ids.length === 1 ? ' channel' : ' channels') + ' to ' + where).then(() => view.clearSelection());
  });

  $('refresh').addEventListener('click', async () => {
    const btn = $('refresh');
    btn.disabled = true;
    btn.textContent = 'Reading\u2026';
    try {
      const r = await B.runtime.sendMessage({ type: 'yso-refresh-subs' });
      toast(r && r.ok ? 'Found ' + r.count + ' subscriptions.' : problemText(r ? r.error : 'no answer'));
      await load();
    } finally {
      btn.disabled = false;
      btn.textContent = 'Read my subscriptions again';
    }
  });

  $('export').addEventListener('click', () => {
    const data = JSON.stringify(T.toBackup(model.tree, model.channels), null, 2);
    const url = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
    const a = V.el('a', { href: url, download: 'youtube-folders-' + new Date().toISOString().slice(0, 10) + '.json' });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  });

  $('import').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const { tree, channels } = T.fromBackup(JSON.parse(await file.text()));
      const n = Object.keys(tree.folders).length;
      if (!confirm('Replace your folders with the ' + n + (n === 1 ? ' folder' : ' folders') + ' in this backup? Your subscriptions are not changed.')) return;
      // Names from the backup only fill in channels this computer has not read yet.
      const merged = Object.assign({}, channels, model.channels);
      await B.storage.local.set({ [S.K.channels]: merged });
      tree.at = Date.now();
      model.channels = merged;
      model.tree = tree;
      await S.saveTree(tree);
      draw();
      toast('Backup loaded.');
    } catch (err) {
      toast('That file could not be loaded: ' + (err && err.message || err));
    }
  });

  S.onChange(() => load());
  load();
})();
