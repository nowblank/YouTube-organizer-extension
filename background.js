/*
 * YouTube Subscription Organizer - background.
 *
 * Opens the organizer page, and reads your subscriptions again when the organizer page or the
 * toolbar window asks: it uses an open YouTube tab, or opens YouTube's "All subscriptions" page
 * in a background tab for a moment and closes it again.
 *
 * Also keeps the right-click menu "Move channel to folder" on YouTube up to date with your folders.
 */
// Chrome runs this as a service worker and loads the shared code here; Firefox loads it from the manifest.
if (typeof importScripts === 'function' && !globalThis.YSOTree) importScripts('lib/tree.js', 'lib/ytparse.js', 'lib/store.js');
const B = globalThis.browser && globalThis.browser.runtime ? globalThis.browser : globalThis.chrome;
const T = globalThis.YSOTree, P = globalThis.YSOParse, S = globalThis.YSOStore;
const MANAGER = 'manager/manager.html';
const YT = 'https://www.youtube.com/*';

async function openManager() {
  const url = B.runtime.getURL(MANAGER);
  const [tab] = await B.tabs.query({ url });
  if (tab) {
    await B.tabs.update(tab.id, { active: true });
    if (tab.windowId != null && B.windows) await B.windows.update(tab.windowId, { focused: true });
  } else {
    await B.tabs.create({ url });
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function ask(tabId, msg) {
  try { return await B.tabs.sendMessage(tabId, msg); } catch (e) { return null; }
}

async function waitReady(tabId, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const r = await ask(tabId, { type: 'yso-ping' });
    if (r && r.ok) return true;
    await sleep(500);
  }
  return false;
}

let running = null;
function refreshSubs() {
  if (running) return running;
  running = (async () => {
    const tabs = await B.tabs.query({ url: YT });
    for (const t of tabs) {
      if (t.discarded) continue;
      const r = await ask(t.id, { type: 'yso-refresh' });
      if (r) return r;
    }
    // No YouTube tab that could do it: open one in the background for a moment.
    const tab = await B.tabs.create({ url: 'https://www.youtube.com/feed/channels', active: false });
    try {
      if (!(await waitReady(tab.id, 30000))) return { ok: false, error: 'timeout' };
      return (await ask(tab.id, { type: 'yso-refresh' })) || { ok: false, error: 'timeout' };
    } finally {
      B.tabs.remove(tab.id).catch(() => {});
    }
  })().finally(() => { running = null; });
  return running;
}

B.runtime.onMessage.addListener((msg, sender, respond) => {
  if (!msg || typeof msg.type !== 'string') return false;
  if (msg.type === 'yso-open-manager') { openManager().then(() => respond({ ok: true })); return true; }
  if (msg.type === 'yso-refresh-subs') { refreshSubs().then(respond, (e) => respond({ ok: false, error: String(e && e.message || e) })); return true; }
  return false;
});

// --- Right-click menu: "Move channel to folder" -------------------------------------

const MENU = B.contextMenus || B.menus;
const ROOT = 'yso-root';
const TO = 'yso-to:';

let building = null;
async function buildMenus() {
  if (!MENU) return;
  const run = async () => {
    await MENU.removeAll();
    const { tree } = await S.load();
    const base = { contexts: ['link', 'image', 'page'], documentUrlPatterns: ['https://www.youtube.com/*'] };
    MENU.create(Object.assign({ id: ROOT, title: 'Move channel to folder' }, base));
    MENU.create(Object.assign({ id: TO + T.UNGROUPED, parentId: ROOT, title: 'Ungrouped' }, base));
    if (tree.top.length) MENU.create(Object.assign({ id: 'yso-sep', parentId: ROOT, type: 'separator' }, base));
    const add = (fid, parent) => {
      const f = tree.folders[fid];
      if (!f) return;
      const title = f.name.replace(/&/g, '&&');
      if (!f.kids.length) { MENU.create(Object.assign({ id: TO + fid, parentId: parent, title }, base)); return; }
      // A folder with sub folders opens a sub menu; its first entry puts the channel in the folder itself.
      MENU.create(Object.assign({ id: 'yso-f:' + fid, parentId: parent, title }, base));
      MENU.create(Object.assign({ id: TO + fid, parentId: 'yso-f:' + fid, title: 'Into "' + title + '"' }, base));
      for (const k of f.kids) add(k, 'yso-f:' + fid);
    };
    for (const fid of tree.top) add(fid, ROOT);
  };
  building = (building || Promise.resolve()).then(run, run).catch(() => {});
  return building;
}

let menuTimer = null;
B.storage.onChanged.addListener((changes, area) => {
  if ((area === 'local' && changes[S.K.tree]) || area === 'sync') {
    clearTimeout(menuTimer);
    menuTimer = setTimeout(buildMenus, 500);
  }
});

if (MENU) {
  MENU.onClicked.addListener(async (info, tab) => {
    const id = String(info.menuItemId || '');
    if (!id.startsWith(TO) || !tab || tab.id == null) return;
    const folder = id.slice(TO.length);
    // A link to a channel says which; anything else (a video, a picture) is asked of the page,
    // which knows the card that was right-clicked.
    const key = P.channelFromUrl(info.linkUrl || '') || null;
    await ask(tab.id, { type: 'yso-move-from-menu', key, folder: folder === T.UNGROUPED ? null : folder });
  });
}

B.runtime.onInstalled.addListener((details) => {
  buildMenus();
  if (details && details.reason === 'install') openManager();
});
if (B.runtime.onStartup) B.runtime.onStartup.addListener(buildMenus);
