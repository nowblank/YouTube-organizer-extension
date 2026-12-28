/*
 * YouTube Subscription Organizer - the folder tree you see and drag things around in.
 *
 * Used twice: in YouTube's left sidebar (content/content.js) and on the organizer page
 * (manager/). Builds plain DOM (no innerHTML, which YouTube's page does not allow).
 *
 *   const view = YSOTreeView.create(containerElement, options);
 *   view.update({ tree, channels, subs });   // after every load or change
 *
 * Options:
 *   compact            smaller rows (sidebar)
 *   clickOpensChannel  a plain click on a channel opens it (sidebar); otherwise it selects it
 *   change(fn, label)  run fn(tree) to change the tree, then save it (returns a promise).
 *                      `label` (optional) describes a move or delete, so the page can offer Undo.
 *   folderClick(id)    a folder's name was clicked (id may be YSOTree.UNGROUPED)
 *   openChannel(id, newTab)
 *   resolveDrop(drop) -> Promise<channel id or ''>  for things dragged in from YouTube;
 *                      drop = { key, url, html } (key: the channel of the video card that was dragged)
 *   ungroupedLimit     show at most this many Ungrouped channels until "Show all" is pressed
 *   channelBadge(id)   -> { n, l } or nothing: show a dot for new videos (n) or a live badge (l)
 *   notify(text)       short message to show
 *   activeFolder       folder to highlight (the one the feed is filtered to)
 *   emptyHint          text when there are no folders and no subscriptions yet
 */
(function (root) {
  'use strict';
  const T = root.YSOTree;
  const UNG = T.UNGROUPED;
  const MIME = 'application/x-yso';
  const CARD_MIME = 'application/x-yso-channel'; // set by content.js when a YouTube video card is dragged

  function el(tag, attrs, ...kids) {
    const n = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v == null || v === false) continue;
        if (k === 'class') n.className = v;
        else if (k === 'text') n.textContent = v;
        else if (k === 'style') n.setAttribute('style', v);
        else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
        else n.setAttribute(k, v === true ? '' : v);
      }
    }
    for (const k of kids) if (k != null) n.append(k);
    return n;
  }

  // Simple line icons drawn with SVG elements.
  const SVGNS = 'http://www.w3.org/2000/svg';
  function icon(name) {
    const paths = {
      folder: 'M3 6.5A1.5 1.5 0 0 1 4.5 5h4l2 2h9A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z',
      inbox: 'M4 13l2.5-7h11L20 13v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1zM4 13h4.5l1 2h5l1-2H20',
      plus: 'M12 5v14M5 12h14',
      pen: 'M4 20h4L19 9l-4-4L4 16zM14 6l4 4',
      trash: 'M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12',
      sort: 'M7 4v16M4 17l3 3 3-3M14 6h6M14 11h5M14 16h4',
      open: 'M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5'
    };
    const svg = document.createElementNS(SVGNS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('class', 'ic');
    const p = document.createElementNS(SVGNS, 'path');
    p.setAttribute('d', paths[name] || '');
    svg.append(p);
    return svg;
  }

  function create(container, opts) {
    opts = Object.assign({ compact: false, clickOpensChannel: false, emptyHint: '' }, opts || {});
    let model = { tree: T.emptyState(), channels: {}, subs: { ids: [], complete: false } };
    let filterText = '';
    let selected = new Set();
    let lastClicked = null;
    let renaming = null;
    let dragging = null;     // { kind: 'folder', id } | { kind: 'channels', ids }
    let hoverTimer = null;
    let visibleChannels = []; // order shown, for shift-click ranges
    let showAllUngrouped = false;
    let focusKey = '';       // the row the keyboard is on: 'folder:id', 'ungrouped:...', 'channel:id'

    const list = el('div', { class: 'yso-tree' + (opts.compact ? ' compact' : ''), role: 'tree' });
    container.append(list);

    const titleOf = (id) => (model.channels[id] && model.channels[id].t) || '';
    const subsSet = () => new Set(model.subs.ids || []);

    function change(fn, label) {
      return Promise.resolve(opts.change(fn, label)).catch((e) => opts.notify && opts.notify(String(e && e.message || e)));
    }

    const folderName = (id) => (id && model.tree.folders[id] ? '"' + model.tree.folders[id].name + '"' : 'Ungrouped');
    const howMany = (n) => n + (n === 1 ? ' channel' : ' channels');

    // --- Rows ----------------------------------------------------------------------

    function arrow(open, onclick, label) {
      return el('button', { class: 'arrow' + (open ? ' open' : ''), title: open ? 'Close ' + label : 'Open ' + label, 'aria-label': open ? 'Close ' + label : 'Open ' + label, onclick }, '\u25B8');
    }

    function actionButton(name, title, fn) {
      return el('button', { class: 'act', title, 'aria-label': title, onclick: (e) => { e.stopPropagation(); fn(); } }, icon(name));
    }

    function folderRow(fid, depth, count, matchSearch) {
      const f = model.tree.folders[fid];
      const open = f.open || !!filterText;
      const row = el('div', {
        class: 'row folder' + (opts.activeFolder === fid ? ' active' : ''),
        role: 'treeitem', 'aria-expanded': String(open), draggable: renaming === fid ? 'false' : 'true',
        'data-kind': 'folder', 'data-id': fid, style: '--depth:' + depth
      });
      row.append(arrow(open, (e) => { e.stopPropagation(); change((t) => T.setOpen(t, fid, !f.open)); }, f.name));
      row.append(icon('folder'));
      if (renaming === fid) {
        const input = el('input', { class: 'rename', value: f.name, maxlength: '80', 'aria-label': 'Folder name' });
        let done = false;
        const finish = (save) => {
          if (done) return;
          done = true;
          renaming = null;
          const name = input.value;
          if (save) change((t) => T.renameFolder(t, fid, name)); else render();
        };
        input.addEventListener('keydown', (e) => {
          e.stopPropagation();
          if (e.key === 'Enter') finish(true);
          if (e.key === 'Escape') finish(false);
        });
        input.addEventListener('blur', () => finish(true));
        input.addEventListener('click', (e) => e.stopPropagation());
        row.append(input);
        setTimeout(() => { input.focus(); input.select(); }, 0);
      } else {
        row.append(el('span', { class: 'name' + (matchSearch ? ' hit' : ''), text: f.name, title: f.name }));
      }
      row.append(el('span', { class: 'count', text: String(count), title: count + (count === 1 ? ' channel' : ' channels') }));
      row.append(el('span', { class: 'acts' },
        actionButton('plus', 'New folder inside "' + f.name + '"', () => newFolder(fid)),
        actionButton('pen', 'Rename', () => { renaming = fid; render(); }),
        opts.compact ? null : actionButton('sort', 'Sort channels A to Z', () => change((t) => T.sortChannels(t, fid, titleOf))),
        actionButton('trash', 'Delete folder', () => deleteFolder(fid))
      ));
      row.addEventListener('click', () => { if (renaming !== fid && opts.folderClick) opts.folderClick(fid); });
      row.addEventListener('dblclick', (e) => { if (!opts.compact) { e.preventDefault(); renaming = fid; render(); } });
      return row;
    }

    function ungroupedRow(count) {
      const open = model.tree.ungroupedOpen || !!filterText;
      const row = el('div', {
        class: 'row folder ungrouped' + (opts.activeFolder === UNG ? ' active' : ''),
        role: 'treeitem', 'aria-expanded': String(open), 'data-kind': 'ungrouped', 'data-id': UNG, style: '--depth:0'
      });
      row.append(arrow(open, (e) => { e.stopPropagation(); change((t) => T.setOpen(t, UNG, !t.ungroupedOpen)); }, 'Ungrouped'));
      row.append(icon('inbox'));
      row.append(el('span', { class: 'name', text: 'Ungrouped', title: 'Subscriptions that are not in a folder yet' }));
      row.append(el('span', { class: 'count', text: String(count) }));
      row.addEventListener('click', () => opts.folderClick && opts.folderClick(UNG));
      return row;
    }

    function channelRow(cid, depth, folderId, subscribed, complete) {
      const c = model.channels[cid] || {};
      const title = c.t || 'Channel ' + cid;
      const gone = complete && !subscribed.has(cid);
      const row = el('div', {
        class: 'row channel' + (selected.has(cid) ? ' selected' : '') + (gone ? ' gone' : ''),
        role: 'treeitem', draggable: 'true', 'data-kind': 'channel', 'data-id': cid, 'data-folder': folderId || UNG,
        style: '--depth:' + depth, title: gone ? title + ' (no longer in your subscriptions)' : title
      });
      if (c.a) row.append(el('img', { class: 'avatar', src: c.a, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', draggable: 'false' }));
      else row.append(el('span', { class: 'avatar blank', text: (title.trim()[0] || '?').toUpperCase() }));
      row.append(el('span', { class: 'name', text: title }));
      // YouTube's own signs from its sidebar list: live now, or new videos since you last looked.
      const badge = opts.channelBadge ? opts.channelBadge(cid) : null;
      if (badge && badge.l) row.append(el('span', { class: 'live', text: 'LIVE', title: 'Live now' }));
      else if (badge && badge.n) row.append(el('span', { class: 'dot', title: 'New videos', 'aria-label': 'New videos' }));
      if (!opts.clickOpensChannel) row.append(el('span', { class: 'acts' }, actionButton('open', 'Open channel in a new tab', () => opts.openChannel && opts.openChannel(cid, true))));
      row.addEventListener('click', (e) => onChannelClick(e, cid));
      row.addEventListener('auxclick', (e) => { if (e.button === 1 && opts.openChannel) { e.preventDefault(); opts.openChannel(cid, true); } });
      row.addEventListener('dblclick', () => { if (!opts.clickOpensChannel && opts.openChannel) opts.openChannel(cid, false); });
      visibleChannels.push(cid);
      return row;
    }

    function onChannelClick(e, cid) {
      if (e.ctrlKey || e.metaKey) {
        if (selected.has(cid)) selected.delete(cid); else selected.add(cid);
        lastClicked = cid;
        render();
        return;
      }
      if (e.shiftKey && lastClicked && visibleChannels.includes(lastClicked)) {
        const a = visibleChannels.indexOf(lastClicked), b = visibleChannels.indexOf(cid);
        for (const id of visibleChannels.slice(Math.min(a, b), Math.max(a, b) + 1)) selected.add(id);
        render();
        return;
      }
      if (opts.clickOpensChannel) {
        if (opts.openChannel) opts.openChannel(cid, false);
        return;
      }
      selected = new Set([cid]);
      lastClicked = cid;
      render();
    }

    function matches(s) { return String(s || '').toLowerCase().includes(filterText); }

    const keyOf = (row) => row.dataset.kind + ':' + row.dataset.id;
    const focusRows = () => [...list.querySelectorAll('.row[data-kind="folder"], .row[data-kind="ungrouped"], .row[data-kind="channel"]')];
    function hasFocus() {
      const r = list.getRootNode();
      const a = r && r.activeElement;
      return !!(a && list.contains(a));
    }

    function render() {
      const keep = hasFocus() && !renaming;
      const scroll = container.scrollTop;
      visibleChannels = [];
      const out = (list.ownerDocument || root.document).createDocumentFragment(); // drawn off the page, put in at once
      const tree = model.tree;
      const subs = subsSet();
      const complete = !!model.subs.complete;
      const counts = T.counts(tree, complete ? subs : null);
      const ungIds = T.ungrouped(tree, model.subs.ids || []).sort((a, b) => titleOf(a).localeCompare(titleOf(b), undefined, { sensitivity: 'base', numeric: true }));
      for (const id of [...selected]) if (!model.channels[id] && !T.folderOf(tree, id)) selected.delete(id);

      const showChannel = (cid) => !filterText || matches(titleOf(cid)) || matches(model.channels[cid] && model.channels[cid].h);

      // Ungrouped at the top.
      const ungShown = ungIds.filter(showChannel);
      if (ungIds.length && (!filterText || ungShown.length)) {
        out.append(ungroupedRow(ungIds.length));
        if (tree.ungroupedOpen || filterText) {
          const limit = opts.ungroupedLimit && !showAllUngrouped && !filterText ? opts.ungroupedLimit : Infinity;
          for (const cid of ungShown.slice(0, limit)) out.append(channelRow(cid, 1, null, subs, complete));
          if (ungShown.length > limit) {
            out.append(el('div', { class: 'row more', style: '--depth:1' },
              el('button', { class: 'new', onclick: () => { showAllUngrouped = true; render(); } }, el('span', { text: 'Show all ' + ungShown.length })))
            );
          }
        }
      }

      const folderHasHit = (fid) => {
        if (!filterText) return true;
        return T.descendants(tree, fid).some((d) => matches(tree.folders[d].name) || tree.folders[d].chans.some(showChannel));
      };
      const walk = (fid, depth) => {
        const f = tree.folders[fid];
        if (!f || !folderHasHit(fid)) return;
        const nameHit = !!filterText && matches(f.name);
        out.append(folderRow(fid, depth, counts[fid] || 0, nameHit));
        if (!(f.open || filterText)) return;
        for (const k of f.kids) walk(k, depth + 1);
        for (const cid of f.chans) if (nameHit || showChannel(cid)) out.append(channelRow(cid, depth + 1, fid, subs, complete));
      };
      for (const fid of tree.top) walk(fid, 0);

      const end = el('div', { class: 'row end', 'data-kind': 'end', style: '--depth:0' },
        el('button', { class: 'new', onclick: () => newFolder(null) }, icon('plus'), el('span', { text: 'New folder' })));
      out.append(end);
      if (!tree.top.length && !ungIds.length && opts.emptyHint) out.append(el('div', { class: 'hint', text: opts.emptyHint }));
      list.replaceChildren(out);
      container.scrollTop = scroll;
      // One row can be reached with Tab (the one the keyboard was on, or the first); arrows move.
      const rows = focusRows();
      const current = rows.find((r) => keyOf(r) === focusKey) || rows[0];
      for (const r of rows) r.tabIndex = r === current ? 0 : -1;
      if (keep && current) current.focus({ preventScroll: false });
      if (opts.selectionChange) opts.selectionChange([...selected]);
    }

    function focusRow(row) {
      if (!row) return;
      for (const r of focusRows()) r.tabIndex = -1;
      row.tabIndex = 0;
      focusKey = keyOf(row);
      row.focus();
      if (row.scrollIntoView) row.scrollIntoView({ block: 'nearest' });
    }

    /** Moves the item on this row one place up or down among its neighbours (keyboard drag). */
    function nudge(row, dir) {
      const id = row.dataset.id;
      if (row.dataset.kind === 'folder') {
        const f = model.tree.folders[id];
        const sibs = f.parent ? model.tree.folders[f.parent].kids : model.tree.top;
        const i = sibs.indexOf(id);
        const j = i + dir;
        if (j < 0 || j >= sibs.length) return;
        const before = dir < 0 ? sibs[j] : sibs[j + 1] || null;
        change((t) => T.moveFolder(t, id, f.parent, before), 'Moved the folder "' + f.name + '"');
      } else if (row.dataset.kind === 'channel') {
        const fid = row.dataset.folder;
        if (!model.tree.folders[fid]) return; // Ungrouped is always A to Z
        const chans = model.tree.folders[fid].chans;
        const i = chans.indexOf(id);
        const j = i + dir;
        if (j < 0 || j >= chans.length) return;
        const before = dir < 0 ? chans[j] : chans[j + 1] || null;
        change((t) => T.moveChannels(t, [id], fid, before));
      }
    }

    function onKey(e) {
      const row = e.target && e.target.closest && e.target.closest('.row');
      if (!row || !row.dataset.kind || row.dataset.kind === 'end' || e.target.tagName === 'INPUT') return false;
      const rows = focusRows();
      const i = rows.indexOf(row);
      const kind = row.dataset.kind, id = row.dataset.id;
      const isFolder = kind === 'folder' || kind === 'ungrouped';
      const open = row.getAttribute('aria-expanded') === 'true';
      if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && (e.altKey || (e.ctrlKey && e.shiftKey))) { nudge(row, e.key === 'ArrowUp' ? -1 : 1); return true; }
      switch (e.key) {
        case 'ArrowDown': focusRow(rows[i + 1]); return true;
        case 'ArrowUp': focusRow(rows[i - 1]); return true;
        case 'Home': focusRow(rows[0]); return true;
        case 'End': focusRow(rows[rows.length - 1]); return true;
        case 'ArrowRight':
          if (isFolder && !open) change((t) => T.setOpen(t, id, true));
          else if (isFolder) focusRow(rows[i + 1]);
          return true;
        case 'ArrowLeft': {
          if (isFolder && open && !filterText) { change((t) => T.setOpen(t, id, false)); return true; }
          const parent = kind === 'channel' ? row.dataset.folder : kind === 'folder' ? model.tree.folders[id].parent : null;
          if (parent) focusRow(rows.find((r) => r.dataset.id === parent && r.dataset.kind !== 'channel'));
          return true;
        }
        case 'Enter':
          if (isFolder) { if (opts.folderClick) opts.folderClick(id); else change((t) => T.setOpen(t, id, !open)); }
          else if (opts.openChannel) opts.openChannel(id, e.ctrlKey || e.metaKey);
          return true;
        case ' ':
          if (kind === 'channel') { if (selected.has(id)) selected.delete(id); else selected.add(id); lastClicked = id; render(); }
          else change((t) => T.setOpen(t, id, !open));
          return true;
        case 'F2':
          if (kind === 'folder') { renaming = id; render(); }
          return true;
        case 'Delete':
        case 'Backspace':
          if (kind === 'folder') { deleteFolder(id); return true; }
          if (kind === 'channel') {
            const ids = selected.has(id) ? [...selected] : [id];
            const inFolders = ids.filter((c) => T.folderOf(model.tree, c));
            if (inFolders.length) change((t) => T.moveChannels(t, inFolders, UNG, null), 'Moved ' + howMany(inFolders.length) + ' to Ungrouped');
            return true;
          }
          return false;
        default: return false;
      }
    }

    function newFolder(parentId) {
      let id = null;
      change((t) => { id = T.addFolder(t, 'New folder', parentId); }).then(() => { renaming = id; render(); });
    }

    function deleteFolder(fid) {
      const f = model.tree.folders[fid];
      if (!f) return;
      const n = T.channelsUnder(model.tree, fid).size;
      const where = f.parent ? 'its parent folder' : 'Ungrouped';
      const msg = 'Delete the folder "' + f.name + '"?' + (n || f.kids.length ? '\n\nIts channels and sub folders move to ' + (f.parent ? where : f.kids.length ? 'the top level and Ungrouped' : where) + ', nothing is unsubscribed.' : '');
      if (root.confirm(msg)) change((t) => T.deleteFolder(t, fid), 'Deleted the folder "' + f.name + '"');
    }

    // --- Drag and drop -----------------------------------------------------------

    function rowOf(target) {
      while (target && target !== list) {
        if (target.classList && target.classList.contains('row')) return target;
        target = target.parentNode;
      }
      return null;
    }

    function clearMarks() {
      for (const r of list.querySelectorAll('.drop-before,.drop-after,.drop-into,.drop-no')) r.classList.remove('drop-before', 'drop-after', 'drop-into', 'drop-no');
    }

    function isExternal(dt) {
      const types = Array.from((dt && dt.types) || []);
      return !types.includes(MIME) && (types.includes(CARD_MIME) || types.includes('text/uri-list') || types.includes('text/plain') || types.includes('text/x-moz-url') || types.includes('text/html'));
    }

    /** What a drop at this row and height would do, or null if it can't go there. */
    function plan(row, y, dt) {
      if (!row) return null;
      const kind = row.dataset.kind;
      const id = row.dataset.id;
      const rect = row.getBoundingClientRect();
      const frac = rect.height ? (y - rect.top) / rect.height : 0.5;
      const what = dragging || (isExternal(dt) ? { kind: 'external' } : null);
      if (!what) return null;
      const tree = model.tree;

      if (what.kind === 'folder') {
        const label = 'Moved the folder ' + folderName(what.id);
        if (kind === 'end') return { mark: 'before', row, label, run: (t) => T.moveFolder(t, what.id, null, null) };
        if (kind !== 'folder' || id === what.id) return null;
        const target = tree.folders[id];
        if (!target) return null;
        const pos = frac < 0.25 ? 'before' : frac > 0.75 ? 'after' : 'into';
        if (pos === 'into') {
          if (T.isInside(tree, id, what.id)) return null;
          return { mark: 'into', row, label, run: (t) => T.moveFolder(t, what.id, id, null) };
        }
        if (target.parent && T.isInside(tree, target.parent, what.id)) return null;
        const sibs = target.parent ? tree.folders[target.parent].kids : tree.top;
        const before = pos === 'before' ? id : sibs[sibs.indexOf(id) + 1] || null;
        if (pos === 'after' && target.open && target.kids.length) {
          // Right below an open folder means first inside it.
          if (T.isInside(tree, id, what.id)) return null;
          return { mark: 'after', row, label, run: (t) => T.moveFolder(t, what.id, id, target.kids[0] === what.id ? target.kids[1] || null : target.kids[0]) };
        }
        return { mark: pos, row, label, run: (t) => T.moveFolder(t, what.id, target.parent, before === what.id ? sibs[sibs.indexOf(what.id) + 1] || null : before) };
      }

      // Channels (ours or dragged in from YouTube).
      if (kind === 'end') return null;
      if (kind === 'folder' || kind === 'ungrouped') {
        const dest = kind === 'ungrouped' ? null : id;
        return { mark: 'into', row, dest, before: null };
      }
      if (kind === 'channel') {
        const folder = row.dataset.folder === UNG ? null : row.dataset.folder;
        if (!folder) return { mark: 'into', row: list.querySelector('.row.ungrouped') || row, dest: null, before: null };
        const chans = tree.folders[folder] ? tree.folders[folder].chans : [];
        const pos = frac < 0.5 ? 'before' : 'after';
        const before = pos === 'before' ? id : chans[chans.indexOf(id) + 1] || null;
        return { mark: pos, row, dest: folder, before };
      }
      return null;
    }

    function finishPlan(p, ids) {
      if (p.run) return change(p.run, p.label);
      const single = ids.length === 1 ? '"' + titleOf(ids[0]) + '"' : howMany(ids.length);
      return change((t) => T.moveChannels(t, ids, p.dest, p.before), 'Moved ' + (single === '""' ? howMany(1) : single) + ' to ' + folderName(p.dest)).then(() => {
        selected = new Set();
        if (p.dest && model.tree.folders[p.dest] && !model.tree.folders[p.dest].open) change((t) => T.setOpen(t, p.dest, true));
      });
    }

    list.addEventListener('dragstart', (e) => {
      const row = rowOf(e.target);
      if (!row || !e.dataTransfer) return;
      if (row.dataset.kind === 'folder') {
        dragging = { kind: 'folder', id: row.dataset.id };
      } else if (row.dataset.kind === 'channel') {
        const id = row.dataset.id;
        const ids = selected.has(id) ? [...selected] : [id];
        if (!selected.has(id)) { selected = new Set(); }
        dragging = { kind: 'channels', ids };
        e.dataTransfer.setData('text/uri-list', 'https://www.youtube.com/channel/' + id);
      } else {
        e.preventDefault();
        return;
      }
      e.dataTransfer.setData(MIME, JSON.stringify(dragging));
      e.dataTransfer.effectAllowed = 'move';
      row.classList.add('dragging');
    });

    list.addEventListener('dragend', () => {
      dragging = null;
      clearMarks();
      for (const r of list.querySelectorAll('.dragging')) r.classList.remove('dragging');
    });

    list.addEventListener('dragover', (e) => {
      const p = plan(rowOf(e.target), e.clientY, e.dataTransfer);
      clearMarks();
      if (!p) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = dragging ? 'move' : 'copy';
      p.row.classList.add('drop-' + p.mark);
      // Hovering over a closed folder opens it after a moment.
      const row = p.row;
      if (p.mark === 'into' && row.dataset.kind === 'folder' && row.getAttribute('aria-expanded') === 'false') {
        if (!hoverTimer || hoverTimer.row !== row) {
          clearTimeout(hoverTimer && hoverTimer.t);
          hoverTimer = { row, t: setTimeout(() => { hoverTimer = null; change((t) => T.setOpen(t, row.dataset.id, true)); }, 800) };
        }
      } else if (hoverTimer) { clearTimeout(hoverTimer.t); hoverTimer = null; }
    });

    list.addEventListener('dragleave', (e) => { if (!list.contains(e.relatedTarget)) clearMarks(); });

    list.addEventListener('drop', async (e) => {
      const p = plan(rowOf(e.target), e.clientY, e.dataTransfer);
      clearMarks();
      if (hoverTimer) { clearTimeout(hoverTimer.t); hoverTimer = null; }
      if (!p) return;
      e.preventDefault();
      const was = dragging;
      dragging = null;
      if (was) {
        await finishPlan(p, was.ids || []);
        return;
      }
      // Something dragged in from YouTube: a video card, a channel's name or picture, a link.
      const dt = e.dataTransfer;
      let key = null;
      try { key = JSON.parse(dt.getData(CARD_MIME) || 'null'); } catch (err) { key = null; }
      const url = (dt.getData('text/uri-list') || dt.getData('text/x-moz-url') || dt.getData('text/plain') || '').split(/\r?\n/).find((l) => l && !l.startsWith('#')) || '';
      const cid = opts.resolveDrop ? await opts.resolveDrop({ key, url: url.trim(), html: dt.getData('text/html') || '' }) : '';
      if (cid) await finishPlan(p, [cid]);
    });

    // Keyboard: arrows move between rows and open or close folders, Enter opens, Space selects,
    // F2 renames, Delete moves channels back to Ungrouped, Alt+Up/Down moves the item itself.
    list.addEventListener('keydown', (e) => {
      if (e.target && e.target.tagName === 'INPUT') return;
      if (e.key === 'Escape' && selected.size) { selected = new Set(); render(); e.stopPropagation(); return; }
      if (onKey(e)) { e.preventDefault(); e.stopPropagation(); }
    });
    list.addEventListener('focusin', (e) => {
      const row = e.target && e.target.closest && e.target.closest('.row');
      if (row && row.dataset.kind && row.dataset.kind !== 'end') focusKey = keyOf(row);
    });

    return {
      update(next) {
        model = { tree: next.tree, channels: next.channels || {}, subs: next.subs || { ids: [], complete: false } };
        if ('activeFolder' in next) opts.activeFolder = next.activeFolder;
        render();
      },
      setFilter(text) { filterText = String(text || '').trim().toLowerCase(); render(); },
      selected() { return [...selected]; },
      clearSelection() { selected = new Set(); render(); },
      newFolder,
      element: list
    };
  }

  root.YSOTreeView = { create, el, icon };
})(typeof globalThis !== 'undefined' ? globalThis : this);
