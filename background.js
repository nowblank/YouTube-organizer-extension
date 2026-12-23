/*
 * YouTube Subscription Organizer - background.
 *
 * Opens the organizer page, and reads your subscriptions again when the organizer page or the
 * toolbar window asks: it uses an open YouTube tab, or opens YouTube's "All subscriptions" page
 * in a background tab for a moment and closes it again.
 */
const B = globalThis.browser && globalThis.browser.runtime ? globalThis.browser : globalThis.chrome;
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

B.runtime.onInstalled.addListener((details) => {
  if (details && details.reason === 'install') openManager();
});
