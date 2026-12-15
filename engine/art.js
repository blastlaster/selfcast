/* =============================================================
   ART — a picture for every song that has one somewhere.

   Looked for in the order a record collector would:
     1. the cover embedded in the file (ID3 APIC/PIC, FLAC PICTURE)
     2. an image beside it: cover.jpg, folder.jpg, front.png…
     3. the same song in the hosting panel's library, whose artwork
        AutoDJ already shows — matched by title (and artist)

   Results are remembered, misses included, so a song is only ever
   looked up once per run. Only real images leave this module:
   bytes are checked for JPEG/PNG/WebP/GIF before being served.
   ============================================================= */

import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';
import http from 'node:http';
import { config } from './config.js';
import * as lib from './library.js';

const MAX_ART = 8 * 1024 * 1024;
const cache = new Map();        // track id -> { local } | { url } | null
const pending = new Map();      // track id -> Promise
const dirCache = new Map();     // folder -> image path | null

function imageMime(b) {
    if (!b || b.length < 12) return null;
    if (b[0] === 0xFF && b[1] === 0xD8) return 'image/jpeg';
    if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4E && b[3] === 0x47) return 'image/png';
    if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
    if (b.toString('latin1', 0, 4) === 'GIF8') return 'image/gif';
    return null;
}

const syncsafe = (b, o) => (b[o] << 21) | (b[o + 1] << 14) | (b[o + 2] << 7) | b[o + 3];

/** Skip a text string in the given ID3 encoding; returns the offset after its terminator. */
function skipString(buf, o, enc) {
    if (enc === 1 || enc === 2) {
        while (o + 1 < buf.length && !(buf[o] === 0 && buf[o + 1] === 0)) o += 2;
        return o + 2;
    }
    while (o < buf.length && buf[o] !== 0) o++;
    return o + 1;
}

function readId3Art(fd) {
    const head = Buffer.alloc(10);
    fs.readSync(fd, head, 0, 10, 0);
    if (head.toString('latin1', 0, 3) !== 'ID3') return null;
    const ver = head[3];
    const size = Math.min(syncsafe(head, 6), MAX_ART + 1024 * 1024);
    const body = Buffer.alloc(size);
    fs.readSync(fd, body, 0, size, 10);
    let o = 0, best = null;
    while (o < body.length - 10) {
        let id, len, hdr;
        if (ver === 2) {
            id = body.toString('latin1', o, o + 3);
            len = (body[o + 3] << 16) | (body[o + 4] << 8) | body[o + 5];
            hdr = 6;
        } else {
            id = body.toString('latin1', o, o + 4);
            len = ver === 4 ? syncsafe(body, o + 4) : body.readUInt32BE(o + 4);
            hdr = 10;
        }
        if (!/^[A-Z0-9]{3,4}$/.test(id) || len <= 0 || o + hdr + len > body.length) break;
        const f = body.subarray(o + hdr, o + hdr + len);
        if (id === 'APIC' || id === 'PIC') {
            const enc = f[0];
            let p = 1;
            if (id === 'APIC') { while (p < f.length && f[p] !== 0) p++; p++; } else p += 3;   // mime / 3-char format
            const type = f[p]; p++;
            p = skipString(f, p, enc);
            const data = f.subarray(p);
            // Prefer the front cover (type 3); otherwise take the first picture.
            if (imageMime(data) && (!best || type === 3)) best = Buffer.from(data);
            if (best && type === 3) break;
        }
        o += hdr + len;
    }
    return best;
}

function readFlacArt(fd) {
    const head = Buffer.alloc(4);
    fs.readSync(fd, head, 0, 4, 0);
    if (head.toString('latin1') !== 'fLaC') return null;
    let pos = 4;
    for (let i = 0; i < 64; i++) {
        const bh = Buffer.alloc(4);
        if (fs.readSync(fd, bh, 0, 4, pos) < 4) return null;
        const last = bh[0] & 0x80, type = bh[0] & 0x7F, len = (bh[1] << 16) | (bh[2] << 8) | bh[3];
        if (type === 6 && len < MAX_ART + 4096) {
            const b = Buffer.alloc(len);
            fs.readSync(fd, b, 0, len, pos + 4);
            let p = 4;
            p += 4 + b.readUInt32BE(p);                 // mime
            p += 4 + b.readUInt32BE(p);                 // description
            p += 16;                                    // width, height, depth, colours
            const dl = b.readUInt32BE(p); p += 4;
            const data = b.subarray(p, p + dl);
            if (imageMime(data)) return Buffer.from(data);
        }
        pos += 4 + len;
        if (last) return null;
    }
    return null;
}

function embedded(file) {
    let fd;
    try {
        fd = fs.openSync(file, 'r');
        return readId3Art(fd) || readFlacArt(fd);
    } catch { return null; }
    finally { if (fd !== undefined) try { fs.closeSync(fd); } catch {} }
}

const COVER_NAMES = /^(cover|folder|front|album|albumart[^.]*)\.(jpe?g|png|webp|gif)$/i;
function beside(file) {
    const dir = path.dirname(file);
    if (!dirCache.has(dir)) {
        let pick = null;
        try {
            const imgs = fs.readdirSync(dir).filter(f => /\.(jpe?g|png|webp|gif)$/i.test(f));
            pick = imgs.find(f => COVER_NAMES.test(f)) || (imgs.length === 1 ? imgs[0] : null);
        } catch {}
        dirCache.set(dir, pick ? path.join(dir, pick) : null);
    }
    const img = dirCache.get(dir);
    if (!img) return null;
    try {
        const st = fs.statSync(img);
        if (st.size > MAX_ART) return null;
        const b = fs.readFileSync(img);
        return imageMime(b) ? b : null;
    } catch { return null; }
}

function getJSON(url) {
    return new Promise((resolve) => {
        const lib2 = url.startsWith('https:') ? https : http;
        const req = lib2.get(url, { headers: { 'User-Agent': 'Mozilla/5.0 (LiveTool art)' }, timeout: 6000 }, (res) => {
            if (res.statusCode !== 200) { res.resume(); return resolve(null); }
            let s = '';
            res.setEncoding('utf8');
            res.on('data', d => { s += d; if (s.length > 512e3) req.destroy(); });
            res.on('end', () => { try { resolve(JSON.parse(s)); } catch { resolve(null); } });
        });
        req.on('error', () => resolve(null));
        req.on('timeout', () => req.destroy());
    });
}

const norm = (s) => String(s || '').toLowerCase().replace(/\[[^\]]*\]|\([^)]*\)/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** The same song in the hosting panel's library, if it has artwork there. */
async function fromPanel(t) {
    const api = String(config.source.panelApi || '').replace(/\/+$/, '');
    if (!api || !t.title) return null;
    const sid = config.source.panelServer || 1;
    const j = await getJSON(`${api}/music/?limit=10&offset=0&search_q=${encodeURIComponent(t.title)}&server=${sid}`);
    const rows = (j && j.results) || [];
    const title = norm(t.title), artist = norm(t.artist);
    const hit = rows.find(r => norm(r.title) === title && (!artist || norm(r.author) === artist))
        || rows.find(r => norm(r.title) === title);
    const url = hit && (hit.image_medium || hit.tag_image || hit.image_large);
    return url && /^https?:\/\//.test(url) ? url : null;
}

async function find(id) {
    const t = lib.track(id);
    if (!t) return null;
    const pic = embedded(t.file) || beside(t.file);
    if (pic) return { buf: pic, mime: imageMime(pic) };
    const url = await fromPanel(t).catch(() => null);
    return url ? { url } : null;
}

/* Answers are remembered for every song; the pictures themselves only
   for the last few, so a big library does not end up held in memory. */
const bufs = new Map();          // track id -> { buf, mime }, most recent last
function keep(id, r) {
    bufs.delete(id);
    bufs.set(id, r);
    if (bufs.size > 40) bufs.delete(bufs.keys().next().value);
}

/** Look a song's art up (once). Resolves to true / false. */
export function resolve(id) {
    if (cache.has(id)) return Promise.resolve(!!cache.get(id));
    if (pending.has(id)) return pending.get(id);
    const p = find(id).then((r) => {
        pending.delete(id);
        if (r && r.buf) { keep(id, r); cache.set(id, { local: true }); }
        else cache.set(id, r);
        if (cache.size > 20000) cache.delete(cache.keys().next().value);
        return !!r;
    });
    pending.set(id, p);
    return p;
}

/** Synchronous peek: true / false once known, undefined while unknown. */
export function known(id) { return cache.has(id) ? !!cache.get(id) : undefined; }

/** What to serve: { buf, mime } or { url } or null. */
export async function get(id) {
    await resolve(id);
    const c = cache.get(id);
    if (!c) return null;
    if (c.url) return c;
    if (bufs.has(id)) { const r = bufs.get(id); keep(id, r); return r; }
    const r = await find(id);
    if (r && r.buf) { keep(id, r); return r; }
    return null;
}
