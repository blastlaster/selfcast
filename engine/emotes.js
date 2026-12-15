/* =============================================================
   EMOTES — the station's own picture emoji for chat.

   Typed as :name: anywhere in the station chat, they show as the
   picture (web/js/rtc-client.js draws them). The same codes work
   in the Chattable room when its owner has added them there, so
   the copy the studio sends to Chattable reads the same.

   The pictures are kept here, in data/emotes/, and served from
   /emotes/ — a link that dies later doesn't take an emote with it.
   ============================================================= */

import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { DATA } from './config.js';
import { log } from './log.js';

export const DIR = path.join(DATA, 'emotes');
const INDEX = path.join(DIR, 'index.json');
const MAX_BYTES = 2 * 1024 * 1024;
export const NAME = /^[a-z0-9_]{2,30}$/;
export const FILE = /^[a-z0-9_]{2,30}-[0-9a-f]{8}\.(png|gif|jpg|webp)$/;

/* The stock emotes (engine/emotes-stock/*.png, drawn by make.mjs there),
   brought in once on the first start so the chat has some from day one.
   Each station adds its own in the studio. */
const STOCK = path.join(path.dirname(fileURLToPath(import.meta.url)), 'emotes-stock');

let index = {};          // name → { file, at }
try { index = JSON.parse(fs.readFileSync(INDEX, 'utf8')) || {}; } catch { index = null; }

function saveIndex() {
    fs.mkdirSync(DIR, { recursive: true });
    fs.writeFileSync(INDEX, JSON.stringify(index, null, 1));
}

/** name → '/emotes/<file>', for pages to draw. */
export function list() {
    const out = {};
    for (const n of Object.keys(index || {}).sort()) out[n] = '/emotes/' + index[n].file;
    return out;
}

/** What kind of picture the bytes are, from their first few ('' = not one we take). */
function kind(buf) {
    if (buf.length < 12) return '';
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png';
    if (buf.toString('ascii', 0, 4) === 'GIF8') return 'gif';
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
    if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp';
    return '';
}

function download(url, hops = 0) {
    return new Promise((resolve, reject) => {
        let u;
        try { u = new URL(url); } catch { return reject(new Error('That link doesn’t look right.')); }
        if (!/^https?:$/.test(u.protocol)) return reject(new Error('Links must start with https:// or http://'));
        const lib = u.protocol === 'https:' ? https : http;
        const req = lib.get(u, { headers: { 'User-Agent': 'Mozilla/5.0 (SelfCast Studio emotes)' }, timeout: 15000 }, (res) => {
            if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && hops < 4) {
                res.resume();
                return download(new URL(res.headers.location, u).toString(), hops + 1).then(resolve, reject);
            }
            if (res.statusCode !== 200) { res.resume(); return reject(new Error(`The link answered ${res.statusCode}.`)); }
            const parts = []; let n = 0;
            res.on('data', (d) => { n += d.length; if (n > MAX_BYTES) { req.destroy(new Error('That picture is over 2 MB.')); return; } parts.push(d); });
            res.on('end', () => resolve(Buffer.concat(parts)));
            res.on('error', reject);
        });
        req.on('error', reject);
        req.on('timeout', () => req.destroy(new Error('The link took too long to answer.')));
    });
}

/**
 * Add (or replace) :name: with a picture: { url } to fetch one, or
 * { data } as a data: URL or base64 from an upload.
 */
export async function add(name, { url, data } = {}) {
    name = String(name || '').trim().replace(/^:+|:+$/g, '').toLowerCase();
    if (!NAME.test(name)) throw new Error('Names are 2–30 letters, numbers or _ (no spaces).');
    let buf;
    if (data) buf = Buffer.from(String(data).replace(/^data:[^,]*,/, ''), 'base64');
    else if (url) buf = await download(String(url).trim());
    else throw new Error('Give it a picture: a link or a file.');
    if (buf.length > MAX_BYTES) throw new Error('That picture is over 2 MB.');
    const ext = kind(buf);
    if (!ext) throw new Error('That isn’t a PNG, GIF, JPG or WebP picture.');
    const file = `${name}-${crypto.createHash('sha1').update(buf).digest('hex').slice(0, 8)}.${ext}`;
    fs.mkdirSync(DIR, { recursive: true });
    fs.writeFileSync(path.join(DIR, file), buf);
    index = index || {};
    const old = index[name];
    index[name] = { file, at: Date.now() };
    saveIndex();
    if (old && old.file !== file) fs.rm(path.join(DIR, old.file), { force: true }, () => {});
    return name;
}

export function remove(name) {
    const e = index && index[name];
    if (!e) return false;
    delete index[name];
    saveIndex();
    fs.rm(path.join(DIR, e.file), { force: true }, () => {});
    return true;
}

export function rename(from, to) {
    to = String(to || '').trim().replace(/^:+|:+$/g, '').toLowerCase();
    if (!index || !index[from]) throw new Error('No such emote.');
    if (!NAME.test(to)) throw new Error('Names are 2–30 letters, numbers or _ (no spaces).');
    if (to === from) return to;
    if (index[to]) throw new Error(`:${to}: is taken.`);
    index[to] = index[from];
    delete index[from];
    saveIndex();
    return to;
}

/** First start only: bring in the starting set. Calls changed() when it's done. */
export async function seed(changed) {
    if (index) return;                     // seeded before (even if they were all removed since)
    index = {};
    saveIndex();
    let files = [];
    try { files = fs.readdirSync(STOCK).filter(f => /^[a-z0-9_]{2,30}\.png$/.test(f)).sort(); } catch { /* none shipped */ }
    let ok = 0;
    for (const f of files) {
        try { await add(f.slice(0, -4), { data: fs.readFileSync(path.join(STOCK, f)).toString('base64') }); ok++; } catch (e) { log('emotes', `Couldn’t add :${f.slice(0, -4)}: — ${e.message}`); }
    }
    log('emotes', `Added ${ok} stock chat emotes.`);
    if (ok) changed();
}
