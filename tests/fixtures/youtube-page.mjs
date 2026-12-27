// A stand-in YouTube page (jsdom) with the extension's scripts loaded into it.
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import { webcrypto, createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fakeBrowser } from './fake-browser.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (p) => readFileSync(path.join(ROOT, p), 'utf8');

export function videoItem(handle, title) {
  const v = title.replace(/\W/g, '');
  return `<ytd-rich-item-renderer><a id="thumbnail" href="/watch?v=${v}"><img class="thumb" src="https://i.ytimg.com/vi/${v}/hq.jpg"></a>
    <div id="details"><a id="avatar-link" href="/@${handle}"><img></a>
    <h3><a href="/watch?v=${title.replace(/\W/g, '')}">${title}</a></h3>
    <ytd-channel-name><div id="text"><a href="/@${handle}">${handle}</a></div></ytd-channel-name></div></ytd-rich-item-renderer>`;
}

export function loadYouTube({ path: pagePath = '/feed/subscriptions', items = [], pages, browser, before, guideInDrawer = false } = {}) {
  const html = `<!doctype html><html><head></head><body><ytd-app>
    <ytd-masthead id="masthead"><div id="start"></div><div id="center"></div><div id="end"><div id="buttons"></div></div></ytd-masthead>
    ${guideInDrawer ? '<tp-yt-app-drawer><div id="guide-content">' : ''}<ytd-guide-renderer><div id="sections">
      <ytd-guide-section-renderer id="main-section"><ytd-guide-entry-renderer><a id="endpoint" href="/feed/subscriptions">Subscriptions</a></ytd-guide-entry-renderer></ytd-guide-section-renderer>
      <ytd-guide-section-renderer id="you-section">You</ytd-guide-section-renderer>
    </div></ytd-guide-renderer>${guideInDrawer ? '</div></tp-yt-app-drawer>' : ''}
    <ytd-browse page-subtype="subscriptions"><div id="primary"><ytd-rich-grid-renderer><div id="contents">
      ${items.join('\n')}
      <ytd-rich-section-renderer><ytd-reel-shelf-renderer>Shorts</ytd-reel-shelf-renderer></ytd-rich-section-renderer>
    </div></ytd-rich-grid-renderer></div></ytd-browse>
  </ytd-app></body></html>`;
  const dom = new JSDOM(html, { url: 'https://www.youtube.com' + pagePath, runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window;
  const b = browser || fakeBrowser();
  w.chrome = b;
  w.structuredClone = structuredClone;
  Object.defineProperty(w, 'crypto', { value: webcrypto });
  w.TextEncoder = TextEncoder;
  w.confirm = () => true;
  // jsdom leaves out the sender of window messages, which real browsers fill in.
  w.postMessage = (data) => setTimeout(() => {
    const ev = new w.MessageEvent('message', { data, origin: 'https://www.youtube.com' });
    Object.defineProperty(ev, 'source', { value: w });
    w.dispatchEvent(ev);
  }, 0);
  w.document.cookie = 'SAPISID=abc123/xyz';
  // YouTube's page settings and its private API, answering with `pages` in turn.
  const calls = [];
  const cfg = { INNERTUBE_CONTEXT: { client: { clientName: 'WEB', clientVersion: '2.2026', visitorData: 'VIS' } }, INNERTUBE_API_KEY: 'KEY', LOGGED_IN: true, SESSION_INDEX: 0, INNERTUBE_CONTEXT_CLIENT_NAME: 1, INNERTUBE_CLIENT_VERSION: '2.2026' };
  w.ytcfg = { get: (k) => cfg[k] };
  const queue = Array.isArray(pages) ? [...pages] : [];
  const answer = typeof pages === 'function' ? pages : null;
  w.fetch = async (url, opts) => {
    const body = JSON.parse(opts.body);
    calls.push({ url, opts, body });
    const next = answer ? answer(body) : queue.shift();
    if (!next) return { ok: false, status: 500, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => next };
  };
  if (before) before(w);
  // MAIN-world scripts, then the content scripts (in a real browser these are two separate worlds).
  for (const f of ['lib/ytparse.js', 'content/bridge.js', 'lib/tree.js', 'lib/store.js', 'lib/autosort.js', 'ui/tree-view.js', 'ui/organizer.js', 'content/content.js']) w.eval(read(f));
  return { dom, w, b, calls, cfg, sha1: (s) => createHash('sha1').update(s).digest('hex') };
}

export const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** Fires a drag event with a stand-in for the browser's dataTransfer. */
export function drag(w, type, target, dt, clientY = 0) {
  const ev = new w.Event(type, { bubbles: true, cancelable: true, composed: true });
  Object.defineProperty(ev, 'dataTransfer', { value: dt });
  Object.defineProperty(ev, 'clientY', { value: clientY });
  target.dispatchEvent(ev);
  return ev;
}

export function dataTransfer(initial) {
  const data = Object.assign({}, initial || {});
  return {
    get types() { return Object.keys(data); },
    setData: (k, v) => { data[k] = v; },
    getData: (k) => data[k] || '',
    effectAllowed: 'all', dropEffect: 'none'
  };
}
