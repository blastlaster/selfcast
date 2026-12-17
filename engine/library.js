/* =============================================================
   LIBRARY
   Music lives where it already lives. The engine is pointed at
   folders on the host PC and indexes what it finds; nothing is
   copied or imported. Tags are read from ID3v2/ID3v1 when the
   file has them and from the filename ("Artist - Title") when
   it does not — good enough for a DJ to find a record fast.

   Playlists are plain JSON under data/playlists, one per file,
   so they can be backed up or handed to another DJ.
   ============================================================= */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config, DATA } from './config.js';

export const AUDIO_EXT = new Set(['.mp3', '.m4a', '.aac', '.ogg', '.oga', '.opus', '.wav', '.flac', '.webm']);
const PL_DIR = path.join(DATA, 'playlists');
// Songs brought in to fill listener requests. Always part of the library.
export const REQ_DIR = path.join(DATA, 'requests');
fs.mkdirSync(REQ_DIR, { recursive: true });
/** Mixes sent from Tracks: part of the library like any folder. */
export const MADE_DIR = path.join(DATA, 'made in tracks');
fs.mkdirSync(MADE_DIR, { recursive: true });

let tracks = new Map();   // id -> { id, file, title, artist, album, dur }
let scanning = false;
let scannedAt = 0;
/* What each file's tags said, kept between starts (file -> [size, mtime, title, artist, album]):
   a restart reads only what's new or changed. */
const TAG_CACHE = path.join(DATA, 'library-tags.json');
let tagCache = null;
function loadTagCache() {
    if (tagCache) return tagCache;
    try { tagCache = new Map(Object.entries(JSON.parse(fs.readFileSync(TAG_CACHE, 'utf8')))); } catch { tagCache = new Map(); }
    return tagCache;
}

const idFor = (file) => crypto.createHash('sha1').update(file).digest('hex').slice(0, 16);

/* ---------- minimal tag reading ---------- */

function syncsafe(b, o) { return (b[o] << 21) | (b[o + 1] << 14) | (b[o + 2] << 7) | b[o + 3]; }

function decodeText(buf) {
    if (!buf.length) return '';
    const enc = buf[0];
    let body = buf.subarray(1);
    let s;
    if (enc === 1 || enc === 2) {
        // UTF-16 with or without BOM
        let le = enc === 1;
        if (body[0] === 0xFF && body[1] === 0xFE) { le = true; body = body.subarray(2); }
        else if (body[0] === 0xFE && body[1] === 0xFF) { le = false; body = body.subarray(2); }
        if (!le) { body = Buffer.from(body.subarray(0, body.length & ~1)); body.swap16(); }
        s = body.toString('utf16le');
    } else if (enc === 3) s = body.toString('utf8');
    else s = body.toString('latin1');
    return s.replace(/\u0000.*$/s, '').trim();
}

function readTags(file) {
    const tags = {};
    let fd;
    try {
        fd = fs.openSync(file, 'r');
        const head = Buffer.alloc(10);
        fs.readSync(fd, head, 0, 10, 0);
        if (head.toString('latin1', 0, 3) === 'ID3') {
            // Frame by frame, reading only the three we want: the tag can hold megabytes of cover
            // art, and reading all of it for every song stalled the engine for seconds at a start.
            const ver = head[3], size = syncsafe(head, 6), hdr = ver === 2 ? 6 : 10, fh = Buffer.alloc(10);
            const want = ver === 2 ? { TT2: 'title', TP1: 'artist', TAL: 'album' } : { TIT2: 'title', TPE1: 'artist', TALB: 'album' };
            let o = 0, found = 0;
            while (o < size - hdr && found < 3) {
                if (fs.readSync(fd, fh, 0, hdr, 10 + o) < hdr) break;
                let id, len;
                if (ver === 2) { id = fh.toString('latin1', 0, 3); len = (fh[3] << 16) | (fh[4] << 8) | fh[5]; }
                else { id = fh.toString('latin1', 0, 4); len = ver === 4 ? syncsafe(fh, 4) : fh.readUInt32BE(4); }
                if (!/^[A-Z0-9]{3,4}$/.test(id) || len <= 0 || o + hdr + len > size) break;
                if (want[id] && len < 64 * 1024) {
                    const body = Buffer.alloc(len);
                    fs.readSync(fd, body, 0, len, 10 + o + hdr);
                    tags[want[id]] = decodeText(body);
                    found++;
                }
                o += hdr + len;
            }
        } else {
            const st = fs.fstatSync(fd);
            if (st.size > 128) {
                const t = Buffer.alloc(128);
                fs.readSync(fd, t, 0, 128, st.size - 128);
                if (t.toString('latin1', 0, 3) === 'TAG') {
                    const f = (a, b) => t.toString('latin1', a, b).replace(/\u0000.*$/s, '').trim();
                    tags.title = f(3, 33); tags.artist = f(33, 63); tags.album = f(63, 93);
                }
            }
        }
    } catch { /* unreadable tags are ordinary */ }
    finally { if (fd !== undefined) try { fs.closeSync(fd); } catch {} }
    return tags;
}

function fromName(file) {
    const base = path.basename(file, path.extname(file)).replace(/^\d+[\s._-]+/, '');
    const m = base.split(/\s+-\s+/);
    return m.length >= 2 ? { artist: m[0].trim(), title: m.slice(1).join(' - ').trim() } : { title: base.trim() };
}

/* ---------- scanning ---------- */

async function walk(dir, out, depth = 0) {
    if (depth > 12) return;
    let ents;
    try { ents = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
        if (e.name.startsWith('.')) continue;
        const p = path.join(dir, e.name);
        if (e.isDirectory()) await walk(p, out, depth + 1);
        else if (AUDIO_EXT.has(path.extname(e.name).toLowerCase())) out.push(p);
    }
}

export async function scan() {
    if (scanning) return { scanning: true, count: tracks.size };
    scanning = true;
    try {
        const files = [];
        for (const f of [...config.music.folders, REQ_DIR, MADE_DIR]) await walk(f, files);
        const next = new Map(), cache = loadTagCache(), kept = new Map();
        let sliceAt = Date.now(), changed = false;
        for (const file of files) {
            // A break every 20 ms or so, so a big library never holds up the show.
            if (Date.now() - sliceAt > 20) { await new Promise(r => setImmediate(r)); sliceAt = Date.now(); }
            const id = idFor(file);
            if (next.has(id)) continue;                          // (folders inside folders: once is enough)
            const prev = tracks.get(id);
            let st = null;
            try { st = await fs.promises.stat(file); } catch { continue; }
            const c = cache.get(file);
            if (c && c[0] === st.size && c[1] === Math.round(st.mtimeMs)) {
                kept.set(file, c);
                next.set(id, prev || { id, file, title: c[2], artist: c[3], album: c[4] });
                continue;
            }
            const t = prev || index(file);
            next.set(id, t);
            kept.set(file, [st.size, Math.round(st.mtimeMs), t.title, t.artist, t.album]);
            changed = true;
        }
        tracks = next;
        scannedAt = Date.now();
        if (changed || kept.size !== cache.size) {
            tagCache = kept;
            fs.promises.writeFile(TAG_CACHE, JSON.stringify(Object.fromEntries(kept))).catch(() => {});
        }
    } finally { scanning = false; }
    return { scanning: false, count: tracks.size };
}

function index(file) {
    const t = { ...fromName(file), ...Object.fromEntries(Object.entries(readTags(file)).filter(([, v]) => v)) };
    return { id: idFor(file), file, title: t.title || path.basename(file), artist: t.artist || '', album: t.album || '' };
}

/** Add one file without a rescan (a filled request). */
export function addFile(file) {
    const t = index(file);
    tracks.set(t.id, t);
    return t;
}

/**
 * Every folder that holds music, with how many tracks sit in it and
 * everything below it — so "add this folder" means the whole branch.
 */
export function dirs() {
    const count = new Map();
    const roots = config.music.folders.map(f => path.resolve(f));
    for (const t of tracks.values()) {
        const root = roots.find(r => t.file.startsWith(r + path.sep));
        if (!root) continue;
        let d = path.dirname(t.file);
        while (d.length >= root.length) {
            count.set(d, (count.get(d) || 0) + 1);
            if (d === root) break;
            d = path.dirname(d);
        }
    }
    return [...count.entries()].map(([dir, n]) => {
        const root = roots.find(r => dir === r || dir.startsWith(r + path.sep));
        const rel = path.relative(path.dirname(root), dir);
        return { dir, label: rel || dir, count: n };
    }).sort((a, b) => a.label.localeCompare(b.label));
}

export function inDir(dir, limit = 2000) {
    const d = path.resolve(String(dir || ''));
    return [...tracks.values()]
        .filter(t => t.file === d || t.file.startsWith(d + path.sep))
        .sort((a, b) => a.file.localeCompare(b.file, undefined, { numeric: true }))
        .slice(0, limit)
        .map(publicTrack);
}

export function info() { return { count: tracks.size, scanning, scannedAt, folders: config.music.folders }; }

export function track(id) { return tracks.get(id) || null; }

export function publicTrack(t) {
    return t && { id: t.id, title: t.title, artist: t.artist, album: t.album };
}

export function search(q, limit = 100) {
    q = String(q || '').toLowerCase().trim();
    const words = q.split(/\s+/).filter(Boolean);
    const out = [];
    for (const t of tracks.values()) {
        const hay = `${t.title} ${t.artist} ${t.album}`.toLowerCase();
        if (words.every(w => hay.includes(w))) out.push(publicTrack(t));
        if (out.length >= limit) break;
    }
    return out;
}

const STOP = new Set(['the', 'a', 'an', 'and', 'of', 'to', 'by', 'in', 'on', 'for', 'me', 'my', 'you', 'please', 'pls',
    'play', 'playing', 'song', 'track', 'can', 'could', 'would', 'some', 'that', 'this', 'one', 'any', 'anything',
    'from', 'with', 'next', 'up', 'put', 'queue', 'request', 'requested', 'queued', 'asked', 'is', 'it', 'i', 'we']);

/**
 * Find songs from loose words, the way people type in chat:
 * "can you play that roygbiv song by boards" still finds it.
 * Every word that appears counts; title hits count double.
 */
export function match(q, limit = 8) {
    const words = String(q || '').toLowerCase()
        .replace(/https?:\/\/\S+/g, ' ')
        .split(/[^\p{L}\p{N}']+/u)
        .filter(w => w.length > 1 && !STOP.has(w));
    if (!words.length) return [];
    const scored = [];
    for (const t of tracks.values()) {
        const title = t.title.toLowerCase(), rest = `${t.artist} ${t.album}`.toLowerCase();
        let score = 0;
        for (const w of words) {
            if (title.includes(w)) score += 2;
            else if (rest.includes(w)) score += 1;
        }
        if (score) scored.push([score, t]);
    }
    scored.sort((a, b) => b[0] - a[0] || a[1].title.localeCompare(b[1].title));
    return scored.slice(0, limit).map(([score, t]) => ({ ...publicTrack(t), score, of: words.length * 2 }));
}

/** Random picks for keeping the music going, avoiding what just played. */
export function random(n = 10, exclude = []) {
    const skip = new Set(exclude);
    const pool = [...tracks.values()].filter(t => !skip.has(t.id));
    // Fewer fresh songs than asked for: return just those rather than
    // repeating something recent. Only a tiny library ever repeats.
    const src = pool.length ? pool : [...tracks.values()];
    const out = [];
    const used = new Set();
    for (let i = 0; i < n * 4 && out.length < n && used.size < src.length; i++) {
        const t = src[Math.floor(Math.random() * src.length)];
        if (used.has(t.id)) continue;
        used.add(t.id);
        out.push(publicTrack(t));
    }
    return out;
}

/** One random track's file for the station's AutoDJ, of the given types, avoiding what just played. */
export function randomFile(exclude = [], exts = null) {
    const skip = new Set(exclude);
    const ok = (t) => !exts || exts.includes(path.extname(t.file).toLowerCase());
    let pool = [...tracks.values()].filter(t => ok(t) && !skip.has(t.id));
    if (!pool.length) pool = [...tracks.values()].filter(ok);
    if (!pool.length) return null;
    const t = pool[Math.floor(Math.random() * pool.length)];
    return { id: t.id, file: t.file, title: t.title, artist: t.artist };
}

/* ---------- playlists ---------- */

const plFile = (id) => path.join(PL_DIR, id.replace(/[^a-z0-9-]/gi, '') + '.json');

export function listPlaylists() {
    return fs.readdirSync(PL_DIR).filter(f => f.endsWith('.json')).map(f => {
        try {
            const p = JSON.parse(fs.readFileSync(path.join(PL_DIR, f), 'utf8'));
            return { id: p.id, name: p.name, count: p.tracks.length };
        } catch { return null; }
    }).filter(Boolean).sort((a, b) => a.name.localeCompare(b.name));
}

export function getPlaylist(id) {
    try {
        const p = JSON.parse(fs.readFileSync(plFile(id), 'utf8'));
        return { ...p, tracks: p.tracks.map(tid => publicTrack(track(tid)) || { id: tid, title: '(missing file)', artist: '', missing: true }) };
    } catch { return null; }
}

export function savePlaylist({ id, name, tracks: ids }) {
    id = id || crypto.randomBytes(6).toString('hex');
    const p = { id, name: String(name || 'Untitled').slice(0, 60), tracks: (ids || []).filter(x => typeof x === 'string').slice(0, 2000) };
    fs.writeFileSync(plFile(id), JSON.stringify(p, null, 2));
    return { id: p.id, name: p.name, count: p.tracks.length };
}

export function deletePlaylist(id) {
    try { fs.unlinkSync(plFile(id)); } catch {}
}
