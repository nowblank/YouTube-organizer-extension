#!/usr/bin/env node
/*
 * YouTube Subscription Organizer - makes a ready-to-install copy for each browser.
 *
 *   node tools/build.mjs
 *
 * The files in the repository are the version for Chrome, Edge, Brave, Opera and Vivaldi.
 * This script copies them into dist/<browser>/ with the manifest adjusted for that browser,
 * and zips each copy into packages/ as youtube-subscription-organizer-<browser>.zip. It needs only Node.js 18 or later; nothing to install.
 * The zips come out byte-for-byte the same for the same files, so a rebuild with no code
 * changes shows no change in git.
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const PACKAGES = path.join(ROOT, 'packages');
const NAME = 'youtube-subscription-organizer';

// Everything the extension itself is made of. Nothing else goes into a package.
const INCLUDE = ['manifest.json', 'background.js', 'lib', 'content', 'ui', 'manager', 'popup', 'icons'];

// Chrome, Edge, Brave, Opera and Vivaldi all run the manifest as it is in the repository.
// Each still gets its own zip, named after the browser, so people pick the one with their browser's name.
const same = (m) => m;
const TARGETS = {
  chrome: same,
  edge: same,
  brave: same,
  opera: same,
  vivaldi: same,

  // Firefox 140 or later. Firefox runs the background as a page, not a service worker.
  firefox: (m) => {
    delete m.minimum_chrome_version;
    m.background = { scripts: ['lib/tree.js', 'lib/ytparse.js', 'lib/store.js', 'background.js'] };
    m.browser_specific_settings = {
      gecko: {
        id: NAME + '@nowblank',
        strict_min_version: '140.0',
        // Nothing is sent anywhere: the extension only talks to youtube.com, as you.
        data_collection_permissions: { required: ['none'] }
      }
    };
    return m;
  }
};

async function listFiles(rel) {
  const abs = path.join(ROOT, rel);
  const st = await fs.stat(abs);
  if (st.isFile()) return [rel];
  const out = [];
  for (const name of (await fs.readdir(abs)).sort()) {
    if (name.startsWith('.')) continue;
    out.push(...(await listFiles(path.posix.join(rel, name))));
  }
  return out;
}

// --- A small zip writer (deflate, fixed dates) ---------------------------------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function zip(entries) {
  const DOS_TIME = 0, DOS_DATE = (0 << 9) | (1 << 5) | 1; // 1 January 1980
  const locals = [], centrals = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const packed = zlib.deflateRawSync(data, { level: 9 });
    const useDeflate = packed.length < data.length;
    const body = useDeflate ? packed : data;
    const crc = crc32(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // names are UTF-8
    local.writeUInt16LE(useDeflate ? 8 : 0, 8);
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, nameBuf, body);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(0x0314, 4); // made on Unix, zip 2.0
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(useDeflate ? 8 : 0, 10);
    central.writeUInt16LE(DOS_TIME, 12);
    central.writeUInt16LE(DOS_DATE, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(((0o100644 << 16) >>> 0), 38); // plain file, rw-r--r--
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);

    offset += local.length + nameBuf.length + body.length;
  }
  const centralSize = centrals.reduce((n, b) => n + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...centrals, end]);
}

// --- Build ---------------------------------------------------------------------
async function main() {
  const base = JSON.parse(await fs.readFile(path.join(ROOT, 'manifest.json'), 'utf8'));
  const files = [];
  for (const rel of INCLUDE) files.push(...(await listFiles(rel)));
  await fs.rm(DIST, { recursive: true, force: true });
  await fs.mkdir(PACKAGES, { recursive: true });
  // Remove zips for browsers no longer built (for example the old single "chromium" zip).
  for (const name of await fs.readdir(PACKAGES)) {
    const m = new RegExp('^' + NAME + '-(.+)\\.zip$').exec(name);
    if (m && !(m[1] in TARGETS)) await fs.rm(path.join(PACKAGES, name));
  }
  for (const [target, adjust] of Object.entries(TARGETS)) {
    const manifest = adjust(structuredClone(base));
    const entries = [];
    for (const rel of files) {
      const data = rel === 'manifest.json'
        ? Buffer.from(JSON.stringify(manifest, null, 2) + '\n', 'utf8')
        : await fs.readFile(path.join(ROOT, rel));
      entries.push({ name: rel, data });
      const out = path.join(DIST, target, rel);
      await fs.mkdir(path.dirname(out), { recursive: true });
      await fs.writeFile(out, data);
    }
    const zipPath = path.join(PACKAGES, NAME + '-' + target + '.zip');
    await fs.writeFile(zipPath, zip(entries));
    console.log('Built ' + path.relative(ROOT, zipPath) + ' (' + entries.length + ' files, version ' + base.version + ')');
  }
}

main().catch((e) => { console.error(e.message || e); process.exit(1); });
