// A stand-in for the browser's extension APIs (storage, runtime), enough for the tests.
export function fakeBrowser({ syncItemLimit = 8192 } = {}) {
  const listeners = [];
  const fire = (changes, area) => setTimeout(() => listeners.forEach((l) => l(changes, area)), 0);
  function area(name, limit) {
    const data = {};
    return {
      data,
      async get(keys) {
        if (keys == null) return structuredClone(data);
        const list = typeof keys === 'string' ? [keys] : Array.isArray(keys) ? keys : Object.keys(keys);
        const out = {};
        for (const k of list) if (k in data) out[k] = structuredClone(data[k]);
        return out;
      },
      async set(items) {
        const changes = {};
        for (const [k, v] of Object.entries(items)) {
          if (limit && k.length + JSON.stringify(v).length > limit) throw new Error('QUOTA_BYTES_PER_ITEM quota exceeded');
          changes[k] = { oldValue: data[k], newValue: v };
          data[k] = structuredClone(v);
        }
        fire(changes, name);
      },
      async remove(keys) {
        const changes = {};
        for (const k of [].concat(keys)) { changes[k] = { oldValue: data[k] }; delete data[k]; }
        fire(changes, name);
      }
    };
  }
  const messageListeners = [];
  const sent = [];
  return {
    storage: { local: area('local'), sync: area('sync', syncItemLimit), onChanged: { addListener: (f) => listeners.push(f) } },
    runtime: {
      id: 'test-extension',
      getManifest: () => ({ version: '0.4.0' }),
      getURL: (p) => 'chrome-extension://test/' + p,
      sendMessage: async (m) => { sent.push(m); return { ok: true }; },
      onMessage: { addListener: (f) => messageListeners.push(f) }
    },
    tabs: { create: async () => ({}) },
    sent,
    messageListeners
  };
}
