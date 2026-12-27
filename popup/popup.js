/* YouTube Subscription Organizer - the toolbar window. */
(async function () {
  'use strict';
  const B = globalThis.browser && globalThis.browser.runtime ? globalThis.browser : globalThis.chrome;
  const T = globalThis.YSOTree, S = globalThis.YSOStore;
  const $ = (id) => document.getElementById(id);

  async function show() {
    const got = await S.load();
    const n = (got.subs.ids || []).length;
    const f = Object.keys(got.tree.folders).length;
    const u = T.ungrouped(got.tree, got.subs.ids || []).length;
    $('status').textContent = n
      ? n + ' subscriptions, ' + f + (f === 1 ? ' folder' : ' folders') + (u ? ', ' + u + ' not in a folder yet.' : '.')
      : 'Open YouTube signed in, and your subscriptions will be read.';
  }

  $('manager').addEventListener('click', async () => { await B.runtime.sendMessage({ type: 'yso-open-organizer' }); window.close(); });
  $('feed').addEventListener('click', async () => { await B.tabs.create({ url: 'https://www.youtube.com/feed/subscriptions' }); window.close(); });
  $('refresh').addEventListener('click', async () => {
    const btn = $('refresh');
    btn.disabled = true;
    btn.textContent = 'Reading\u2026';
    const r = await B.runtime.sendMessage({ type: 'yso-refresh-subs' });
    btn.disabled = false;
    btn.textContent = 'Read my subscriptions again';
    if (r && r.ok) await show();
    else $('status').textContent = 'Could not read your subscriptions' + (r && r.error === 'signed-out' ? ': sign in to YouTube first.' : '. Try again with a YouTube tab open.');
  });
  show();
})();
