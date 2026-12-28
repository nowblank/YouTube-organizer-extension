/*
 * YouTube Subscription Organizer - the full organizer: search, new folders, many channels at once,
 * reading your subscriptions again, backups, and the folder tree with drag and drop.
 *
 * Used in two places: as a panel on YouTube itself (content/content.js) and as the organizer page
 * (manager/). The page it sits on owns the data; the organizer asks it for the latest and hands
 * every change back, so the sidebar, the panel and every other YouTube tab show the same thing.
 *
 *   const org = YSOOrganizer.create(container, {
 *     getModel: () => ({ tree, channels, subs, syncInfo }),
 *     change: (fn, label) => Promise,       // change the tree and save it; label offers Undo
 *     refresh: () => Promise<{ ok, count, error }>,   // read the subscriptions again
 *     saveChannels: (channels) => Promise,  // names from a backup for channels not read yet
 *     openChannel: (id, newTab) => void,
 *     resolveDrop: (drop) => Promise<id>,   // things dragged in from the YouTube page
 *     fetchAbout: (ids, progress) => Promise<{ id: { d, k, v } }>,  // for auto-sort
 *     notify: (text, undo) => void,
 *     onClose: () => void                   // optional: shows a close button (the panel on YouTube)
 *   });
 *   org.update();   // after the data changed
 */
(function (root) {
  'use strict';
  const T = root.YSOTree;
  const A = root.YSOAutosort;
  const V = root.YSOTreeView;
  const el = V.el;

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

  function browserName() {
    const ua = (root.navigator && root.navigator.userAgent) || '';
    const m = ua.match(/(Firefox|Edg|OPR|Vivaldi|Chrome)\/(\d+)/);
    const names = { Edg: 'Edge', OPR: 'Opera' };
    const brave = root.navigator && root.navigator.brave ? 'Brave ' : '';
    return m ? brave + (names[m[1]] || m[1]) + ' ' + m[2] : 'unknown';
  }

  function replaceTree(t, old) {
    const copy = structuredClone(old);
    for (const k of Object.keys(t)) delete t[k];
    Object.assign(t, copy, { at: Date.now() });
  }

  function create(container, opts) {
    const doc = container.ownerDocument || root.document;
    const notify = (text, undo) => opts.notify && opts.notify(text, undo);
    const wrap = el('div', { class: 'yso-org' });

    // Header: name, status, tools.
    const status = el('p', { class: 'muted status', id: 'status', text: 'Loading\u2026' });
    const refreshBtn = el('button', { type: 'button', id: 'refresh' }, 'Read my subscriptions again');
    const exportBtn = el('button', { type: 'button', id: 'export' }, 'Save a backup');
    const importInput = el('input', { type: 'file', id: 'import', accept: '.json,application/json', hidden: true });
    const importBtn = el('button', { type: 'button', id: 'importbtn', onclick: () => importInput.click() }, 'Load a backup');
    const head = el('div', { class: 'org-head' },
      el('div', { class: 'brand' },
        el('div', null, el('h1', { text: 'Subscription folders' }), status)
      ),
      opts.onClose ? el('button', { type: 'button', class: 'close', title: 'Close (Esc)', 'aria-label': 'Close the organizer', onclick: () => opts.onClose() }, '\u2715') : null
    );
    const sortBtn = el('button', { type: 'button', id: 'autosort', class: 'accent' }, 'Auto-sort');
    const tools = el('div', { class: 'tools' }, sortBtn, refreshBtn, exportBtn, importBtn, importInput);
    const review = el('div', { id: 'review', class: 'review', hidden: true });

    // Search and new folder.
    const search = el('input', { id: 'search', type: 'search', placeholder: 'Find a channel or folder', 'aria-label': 'Find a channel or folder' });
    const newBtn = el('button', { id: 'new', type: 'button', class: 'primary' }, 'New folder');

    // Many channels at once.
    const selcount = el('span', { id: 'selcount' });
    const moveto = el('select', { id: 'moveto', 'aria-label': 'Move the selected channels to' });
    const selclear = el('button', { id: 'selclear', type: 'button' }, 'Clear selection');
    const selection = el('div', { id: 'selection', class: 'selection', hidden: true }, selcount, el('label', null, 'Move to ', moveto), selclear);

    const treeBox = el('div', { id: 'tree', class: 'tree-wrap' });
    const gone = el('p', { id: 'gone', class: 'muted small', hidden: true });
    const sync = el('p', { id: 'sync', class: 'muted small' });
    const help = el('details', { class: 'help' },
      el('summary', { text: 'How it works' }),
      el('ul', null,
        el('li', null, el('strong', { text: 'Drag anything: ' }), 'channels into folders, folders into other folders, and both up and down to change the order. Drop on the middle of a folder to go inside it, on its top or bottom edge to go above or below it.'),
        el('li', null, el('strong', { text: 'From YouTube: ' }), 'drag a video, or a channel\'s name or picture, onto a folder here or in the sidebar. Or right-click it and choose Move channel to folder.'),
        el('li', null, el('strong', { text: 'Many at once: ' }), 'Ctrl-click (Cmd on a Mac) or Shift-click channels, then drag one of them, or use Move to.'),
        el('li', null, el('strong', { text: 'One place each: ' }), 'a channel lives in one folder. Dragging it somewhere else moves it. New subscriptions land in Ungrouped.'),
        el('li', null, el('strong', { text: 'Undo: ' }), 'every move and delete offers Undo for a few seconds, and Ctrl+Z (Cmd+Z) works while this is open.'),
        el('li', null, el('strong', { text: 'Folder buttons: ' }), 'point at a folder to add a folder inside it, rename it, sort it A to Z or delete it. Deleting never unsubscribes.'),
        el('li', null, el('strong', { text: 'Keyboard: ' }), 'Tab to the list, then the arrow keys move between rows and open or close folders. Enter opens, Space selects, F2 renames, Delete puts a channel back in Ungrouped, and Alt with the up or down arrow moves a channel or folder up or down.')
      ),
      sync
    );

    // Safety: earlier copies of your folders, and a problem report to pass on.
    const copiesList = el('div', { id: 'copies' });
    const reportBtn = el('button', { type: 'button', id: 'report' }, 'Copy a problem report');
    const reportBox = el('textarea', { id: 'reportbox', readonly: '', rows: '8', hidden: true, 'aria-label': 'Problem report' });
    const safety = el('details', { class: 'help', id: 'safety' },
      el('summary', { text: 'Earlier copies and problem reports' }),
      el('p', { class: 'muted small', text: 'A copy of your folders is kept before changes, at most one an hour, and before auto-sort or loading a backup. Put one back if something went wrong; Undo works after that too.' }),
      copiesList,
      el('p', { class: 'muted small', text: 'If something doesn\'t work, copy a problem report and pass it on. It says what the organizer saw (counts, versions, what went wrong), without channel names, folder names or anything about your account.' }),
      el('div', { class: 'tools' }, reportBtn),
      reportBox
    );
    const welcome = el('div', { id: 'welcome', class: 'welcome', hidden: true },
      el('strong', { text: 'Start here: ' }),
      'make a folder with New folder and drag channels into it, or press Auto-sort to get a suggested folder for each channel. You check the list before anything moves.');
    const brokenNote = el('p', { id: 'broken', class: 'warn small', hidden: true,
      text: 'Your saved folders could not be read, so the newest earlier copy is shown (if there was one). The unreadable data is kept as it was.' });

    const main = el('div', { class: 'main' }, brokenNote, welcome, el('div', { class: 'bar' }, search, newBtn), selection, treeBox, gone, help, safety);
    wrap.append(head, tools, review, main);
    container.append(wrap);

    // Undo history for Ctrl+Z: every labelled change can be taken back, newest first.
    const history = [];
    const S = root.YSOStore;
    async function change(fn, label, big) {
      // Before a big change (auto-sort, a backup, putting a copy back): a copy of how it was.
      if (big && S) { try { await S.keepCopy(opts.getModel().tree, true); } catch (e) { /* still go on */ } }
      if (label) {
        history.push(opts.getModel().tree);
        if (history.length > 30) history.shift();
      }
      return opts.change(fn, label);
    }
    function undoLast() {
      const prev = history.pop();
      if (!prev) { notify('Nothing to undo.'); return; }
      opts.change((t) => replaceTree(t, prev));
      notify('Undone.');
    }

    const view = V.create(treeBox, {
      compact: false,
      ungroupedLimit: 300,
      clickOpensChannel: false,
      change,
      openChannel: (id, newTab) => opts.openChannel && opts.openChannel(id, newTab),
      resolveDrop: opts.resolveDrop || (async () => { notify('Drag channels in from a YouTube tab.'); return ''; }),
      notify,
      selectionChange: showSelection,
      emptyHint: 'No subscriptions yet. Open YouTube signed in, or press "Read my subscriptions again".'
    });

    function showSelection(ids) {
      selection.hidden = !ids.length;
      selcount.textContent = ids.length + (ids.length === 1 ? ' channel selected' : ' channels selected');
      const tree = opts.getModel().tree;
      moveto.textContent = '';
      moveto.append(el('option', { value: '', text: 'Choose a folder\u2026' }));
      moveto.append(el('option', { value: T.UNGROUPED, text: 'Ungrouped' }));
      for (const f of T.flatten(tree)) moveto.append(el('option', { value: f.id, text: '\u2003'.repeat(f.depth) + f.name }));
    }

    function update() {
      const model = opts.getModel();
      view.update({ tree: model.tree, channels: model.channels, subs: model.subs });
      const ids = model.subs.ids || [];
      const n = ids.length;
      const folders = Object.keys(model.tree.folders).length;
      const ung = T.ungrouped(model.tree, ids).length;
      let text = n + (n === 1 ? ' subscription' : ' subscriptions') + ' in ' + folders + (folders === 1 ? ' folder' : ' folders') +
        (ung ? ', ' + ung + ' ungrouped' : '') + '. Read from YouTube ' + ago(model.subs.at) + '.';
      if (model.subs.at && !model.subs.complete) text += ' The list may be incomplete.';
      if (model.subs.error && (model.subs.errorAt || 0) > (model.subs.at || 0)) text += ' Last try: ' + problemText(model.subs.error);
      status.textContent = text;

      const subs = new Set(ids);
      const goneIds = model.subs.complete ? [...T.channelIndex(model.tree).keys()].filter((c) => !subs.has(c)) : [];
      gone.hidden = !goneIds.length;
      gone.textContent = '';
      if (goneIds.length) {
        gone.append(goneIds.length + (goneIds.length === 1 ? ' channel in your folders is' : ' channels in your folders are') + ' no longer in your subscriptions (crossed out). ',
          el('button', { type: 'button', onclick: () => change((t) => T.removeUnsubscribed(t, subs), 'Took unsubscribed channels out of your folders', true) }, 'Take them out of the folders'));
      }
      welcome.hidden = !(n && !folders);
      brokenNote.hidden = !model.broken;
      if (safety.open) showCopies();
      const si = model.syncInfo;
      sync.textContent = !si ? 'Your folders are saved in this browser.'
        : si.ok ? 'Your folders are saved in this browser and synced to other computers signed in to the same browser account.'
        : 'Your folders are saved in this browser. They are too big to sync to other computers, so save a backup to move them.';
    }

    async function showCopies() {
      copiesList.textContent = '';
      if (!S) return;
      let copies = [];
      try { copies = await S.loadCopies(); } catch (e) { /* none */ }
      if (!copies.length) { copiesList.append(el('p', { class: 'muted small', text: 'No earlier copies yet.' })); return; }
      const ul = el('ul', { class: 'copies' });
      for (const c of copies) {
        const nf = Object.keys(c.tree.folders).length;
        const nc = [...T.channelIndex(c.tree).keys()].length;
        const when = new Date(c.at).toLocaleString();
        ul.append(el('li', null,
          el('span', { text: when + ': ' + nf + (nf === 1 ? ' folder, ' : ' folders, ') + nc + (nc === 1 ? ' channel in folders' : ' channels in folders') }),
          el('button', { type: 'button', class: 'putback', onclick: () => {
            if (!root.confirm('Put back your folders as they were on ' + when + '? Your folders now are kept as an earlier copy, and Undo works too.')) return;
            change((t) => replaceTree(t, c.tree), 'Put back your folders from ' + when, true);
          } }, 'Put back')));
      }
      copiesList.append(ul);
    }
    safety.addEventListener('toggle', () => { if (safety.open) showCopies(); });

    /** A plain-text report of what the organizer saw, with nothing personal in it. */
    async function buildReport() {
      const model = opts.getModel();
      const ids = model.subs.ids || [];
      const tree = model.tree;
      const depth = T.flatten(tree).reduce((d, f) => Math.max(d, f.depth + 1), 0);
      const inFolders = [...T.channelIndex(tree).keys()].length;
      const scrub = S ? S.scrub : (x) => String(x);
      const lines = [
        'YouTube Subscription Organizer problem report',
        'Version: ' + (opts.version || '?') + '   Browser: ' + browserName(),
        'Made: ' + new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC',
        'Subscriptions: ' + ids.length + ' read ' + ago(model.subs.at) + (model.subs.complete ? ' (complete list)' : ' (may be incomplete)') +
          (model.subs.error ? '; last problem: ' + scrub(model.subs.error) + ' ' + ago(model.subs.errorAt) : ''),
        'Folders: ' + Object.keys(tree.folders).length + ', up to ' + depth + ' levels; channels in folders: ' + inFolders + '; ungrouped: ' + T.ungrouped(tree, ids).length,
        'Sync: ' + (!model.syncInfo ? 'not tried yet' : model.syncInfo.ok ? 'working (' + model.syncInfo.bytes + ' characters)' : 'off (' + model.syncInfo.bytes + ' characters' + (model.syncInfo.error ? ', ' + scrub(model.syncInfo.error) : '') + ')'),
        'Saved folders readable: ' + (model.broken ? 'no, an earlier copy is used' : 'yes')
      ];
      if (opts.reportExtra) { try { for (const l of await opts.reportExtra()) lines.push(scrub(l)); } catch (e) { lines.push('Page: could not be checked'); } }
      let events = [];
      try { events = S ? await S.loadLog() : []; } catch (e) { /* none */ }
      lines.push('Recent events (newest last):');
      if (!events.length) lines.push('  none');
      for (const ev of events.slice(-20)) lines.push('  ' + ago(ev.at) + ': ' + ev.k + ': ' + ev.m + (ev.n > 1 ? ' (' + ev.n + ' times)' : ''));
      lines.push('No channel names, folder names or account details are in this report.');
      return lines.join('\n');
    }
    reportBtn.addEventListener('click', async () => {
      const text = await buildReport();
      reportBox.value = text;
      reportBox.hidden = false;
      let copied = false;
      try { await root.navigator.clipboard.writeText(text); copied = true; } catch (e) { /* select it instead */ }
      if (!copied) { reportBox.focus(); reportBox.select(); }
      notify(copied ? 'Problem report copied. Paste it wherever you want to pass it on.' : 'The report is selected below: press Ctrl+C (Cmd+C) to copy it.');
    });

    search.addEventListener('input', () => view.setFilter(search.value));
    newBtn.addEventListener('click', () => view.newFolder(null));
    selclear.addEventListener('click', () => view.clearSelection());
    moveto.addEventListener('change', () => {
      const dest = moveto.value;
      if (!dest) return;
      const ids = view.selected();
      const tree = opts.getModel().tree;
      const where = dest === T.UNGROUPED ? 'Ungrouped' : '"' + tree.folders[dest].name + '"';
      change((t) => T.moveChannels(t, ids, dest, null), 'Moved ' + ids.length + (ids.length === 1 ? ' channel' : ' channels') + ' to ' + where)
        .then(() => view.clearSelection());
    });

    refreshBtn.addEventListener('click', async () => {
      refreshBtn.disabled = true;
      refreshBtn.textContent = 'Reading\u2026';
      try {
        const r = await opts.refresh();
        notify(r && r.ok ? 'Found ' + r.count + ' subscriptions.' : problemText(r ? r.error : 'no answer'));
      } finally {
        refreshBtn.disabled = false;
        refreshBtn.textContent = 'Read my subscriptions again';
        update();
      }
    });

    exportBtn.addEventListener('click', () => {
      const model = opts.getModel();
      const data = JSON.stringify(T.toBackup(model.tree, model.channels), null, 2);
      const url = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
      const a = el('a', { href: url, download: 'youtube-folders-' + new Date().toISOString().slice(0, 10) + '.json' });
      (doc.body || doc.documentElement).append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    });

    importInput.addEventListener('change', async () => {
      const file = importInput.files && importInput.files[0];
      importInput.value = '';
      if (!file) return;
      try {
        const { tree, channels } = T.fromBackup(JSON.parse(await file.text()));
        const n = Object.keys(tree.folders).length;
        if (!root.confirm('Replace your folders with the ' + n + (n === 1 ? ' folder' : ' folders') + ' in this backup? Your subscriptions are not changed.')) return;
        if (opts.saveChannels) await opts.saveChannels(channels);
        await change((t) => replaceTree(t, tree), 'Loaded the backup', true);
      } catch (err) {
        notify('That file could not be loaded: ' + (err && err.message || err));
      }
    });

    // Keys while the organizer has focus: Ctrl+Z undoes, Esc closes the panel.
    wrap.addEventListener('keydown', (e) => {
      const typing = e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z' && !typing) {
        e.preventDefault();
        e.stopPropagation();
        undoLast();
      } else if (e.key === 'Escape' && opts.onClose && !typing) {
        e.stopPropagation();
        opts.onClose();
      }
      // Keep YouTube's own keyboard shortcuts (k, j, f, /...) from firing while typing here.
      e.stopPropagation();
    });
    wrap.addEventListener('keyup', (e) => e.stopPropagation());
    wrap.addEventListener('keypress', (e) => e.stopPropagation());

    // --- Auto-sort: suggest a folder for each channel, you check, then one move -------------

    let sorting = false;
    function endReview() {
      sorting = false;
      review.hidden = true;
      review.textContent = '';
      main.hidden = false;
      sortBtn.disabled = false;
    }

    async function startAutosort(recheckAll) {
      if (sorting) return;
      sorting = true;
      sortBtn.disabled = true;
      main.hidden = true;
      review.hidden = false;
      review.textContent = '';
      const model = opts.getModel();
      const subIds = model.subs.ids || [];
      const ids = recheckAll ? subIds.slice() : T.ungrouped(model.tree, subIds);
      const progress = el('p', { class: 'progress', text: 'Reading what ' + ids.length + (ids.length === 1 ? ' channel is' : ' channels are') + ' about\u2026' });
      review.append(
        el('div', { class: 'review-head' },
          el('h2', { text: 'Auto-sort' + (recheckAll ? ' all channels' : ' Ungrouped') }),
          el('button', { type: 'button', onclick: endReview }, 'Cancel')
        ),
        progress
      );
      if (!ids.length) {
        progress.textContent = 'Ungrouped is empty, so there is nothing to sort.';
        review.append(el('button', { type: 'button', onclick: () => { endReview(); startAutosort(true); } }, 'Look again at channels already in folders'));
        return;
      }
      let about = {};
      try {
        about = opts.fetchAbout ? await opts.fetchAbout(ids, (done, total) => {
          progress.textContent = 'Reading what your channels are about\u2026 ' + done + ' of ' + total;
        }) : {};
      } catch (e) {
        about = {};
      }
      if (!sorting) return; // cancelled meanwhile
      const latest = opts.getModel();
      const found = Object.keys(about || {}).length;
      const result = A.suggest({ tree: latest.tree, channels: latest.channels, about, ids });
      // A channel already in the folder it would go to is left out.
      const keep = (s) => !(s.to && s.to.folder && T.folderOf(latest.tree, s.id) === s.to.folder);
      showReview(result.suggestions.filter(keep), result.unsure, found, ids.length, recheckAll);
    }

    function showReview(suggestions, unsure, found, total, recheckAll) {
      const model = opts.getModel();
      const tree = model.tree;
      const nameOf = (id) => (model.channels[id] && model.channels[id].t) || id;
      // Every place a channel could go, for the pickers.
      const places = [{ value: '', label: 'Leave where it is' }];
      for (const f of T.flatten(tree)) places.push({ value: 'f:' + f.id, label: '\u2003'.repeat(f.depth) + f.name });
      for (const c of A.CATEGORIES) {
        if (T.flatten(tree).some((f) => tree.folders[f.id].name.toLowerCase() === c.name.toLowerCase())) continue;
        places.push({ value: 'c:' + c.key, label: 'New folder: ' + c.name });
      }
      const valueOf = (to) => !to ? '' : to.folder ? 'f:' + to.folder : 'c:' + to.create;
      const toOf = (v) => {
        if (!v) return null;
        if (v.startsWith('f:')) return { folder: v.slice(2) };
        const c = A.CATEGORIES.find((x) => x.key === v.slice(2));
        return c ? { create: c.key, name: c.name } : null;
      };
      const labelOf = (to) => (places.find((p) => p.value === valueOf(to)) || { label: '' }).label.trim();

      const rows = [];
      const count = el('span');
      const applyBtn = el('button', { type: 'button', class: 'primary' });
      const recount = () => {
        const n = rows.filter((r) => r.box.checked && r.pick.value).length;
        applyBtn.textContent = 'Move ' + n + (n === 1 ? ' channel' : ' channels');
        applyBtn.disabled = !n;
        count.textContent = '';
      };
      const row = (item, checked) => {
        const box = el('input', { type: 'checkbox', 'aria-label': 'Move ' + nameOf(item.id) });
        box.checked = checked;
        const pick = el('select', { 'aria-label': 'Folder for ' + nameOf(item.id) });
        for (const p of places) pick.append(el('option', { value: p.value, text: p.label }));
        pick.value = valueOf(item.to);
        pick.addEventListener('change', () => { box.checked = !!pick.value; recount(); });
        box.addEventListener('change', recount);
        rows.push({ id: item.id, box, pick });
        return el('label', { class: 'srow' }, box,
          el('span', { class: 'sname', text: nameOf(item.id) }),
          item.why && item.why.length ? el('span', { class: 'why', text: item.why.join(', ') }) : null,
          pick);
      };

      // Group the confident ones by where they'd go.
      const groups = new Map();
      for (const s of suggestions) {
        const k = valueOf(s.to);
        if (!groups.has(k)) groups.set(k, []);
        groups.get(k).push(s);
      }
      const list = el('div', { class: 'slist' });
      for (const [, items] of groups) {
        const isNew = !!items[0].to.create;
        list.append(el('h3', null, (isNew ? 'New folder: ' + items[0].to.name : labelOf(items[0].to)) + ' (' + items.length + ')'));
        for (const it of items) list.append(row(it, true));
      }
      if (unsure.length) {
        list.append(el('h3', { class: 'unsure' }, 'Not sure, so these stay where they are (' + unsure.length + ')'));
        list.append(el('p', { class: 'muted small', text: 'The best guess is picked for each. Tick the ones you agree with, or pick another folder.' }));
        for (const u of unsure) list.append(row({ id: u.id, to: u.to, why: [] }, false));
      }

      const note = found < total
        ? 'I could read what ' + found + ' of ' + total + ' channels are about; the others were sorted by their names only, so fewer of them are placed.'
        : 'Suggestions come from each channel\'s name, description and recent video titles, compared with what\'s already in your folders.';
      applyBtn.addEventListener('click', () => {
        const moves = rows.filter((r) => r.box.checked && r.pick.value).map((r) => ({ id: r.id, to: toOf(r.pick.value) }));
        endReview();
        change((t) => { A.apply(t, moves); }, 'Auto-sorted ' + moves.length + (moves.length === 1 ? ' channel' : ' channels'), true);
      });
      const all = el('div', { class: 'review-actions' },
        el('button', { type: 'button', onclick: () => { for (const r of rows) r.box.checked = !!r.pick.value; recount(); } }, 'Tick all'),
        el('button', { type: 'button', onclick: () => { for (const r of rows) r.box.checked = false; recount(); } }, 'Untick all'),
        recheckAll ? null : el('button', { type: 'button', onclick: () => { endReview(); startAutosort(true); } }, 'Also look at channels already in folders')
      );
      review.textContent = '';
      review.append(
        el('div', { class: 'review-head' }, el('h2', { text: 'Auto-sort: check before anything moves' }), el('button', { type: 'button', onclick: endReview }, 'Cancel')),
        el('p', { class: 'muted small', text: suggestions.length + ' suggested, ' + unsure.length + ' not sure. ' + note }),
        all,
        list,
        el('div', { class: 'review-foot' }, applyBtn, count, el('span', { class: 'muted small', text: 'One Undo takes the whole sort back.' }))
      );
      recount();
    }

    sortBtn.addEventListener('click', () => startAutosort(false));

    update();
    return { update: () => { if (!sorting) update(); }, undoLast, element: wrap, focus: () => search.focus(), view, autosort: startAutosort };
  }

  root.YSOOrganizer = { create, problemText };
})(typeof globalThis !== 'undefined' ? globalThis : this);
