/* =============================================================
   VOICEMAIL — messages from listeners, live or not.

   What protects the station is not a scanner, it is that nothing a
   listener sends is ever kept, served, or opened by anything but a
   sandboxed audio decoder:

     1. in      audio only, judged by its bytes; size and rate limits
     2. hold    quarantine/, random name, no extension, never served
     3. scan    ClamAV, if the host has it installed (optional)
     4. rebuild the studio decodes it in an isolated, sandboxed frame
                on another origin, gets back plain samples, and
                writes a brand-new MP3 from them. That file is kept;
                the original is deleted. Anything that will not
                decode as audio is thrown away.

   A polyglot, a malformed header aimed at a decoder, a script
   wearing an .mp3 name: none of it survives being turned into
   numbers and back. Tags and location data go with it.
   ============================================================= */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { config, DATA } from './config.js';

const DIR = path.join(DATA, 'voicemail');
const QUAR = path.join(DIR, 'quarantine');
fs.mkdirSync(QUAR, { recursive: true });
const INDEX = path.join(DIR, 'index.json');

let items = [];      // { id, name, note, at, status: pending|ready, seconds, star, heard, bytes, fmt, file }
try { items = JSON.parse(fs.readFileSync(INDEX, 'utf8')); } catch { items = []; }
// A pending message with no raw file behind it cannot be processed.
items = items.filter(v => v.status !== 'pending' || fs.existsSync(path.join(QUAR, v.id)));
// Older messages were saved as <id>.mp3: give them their readable names.
{
    let moved = false;
    for (const v of items) {
        if (v.status !== 'ready' || v.file) continue;
        const old = path.join(DIR, v.id + '.mp3');
        if (!fs.existsSync(old)) continue;
        v.file = niceName(v);
        try { fs.renameSync(old, path.join(DIR, v.file)); moved = true; } catch { delete v.file; }
    }
    if (moved) persist();
}

/** "vm - Nightowl - A question for the show - 2026-09-30 21-05.mp3" — safe on every OS. */
function niceName(v) {
    const part = (x, n) => String(x || '').replace(/[\\/:*?"<>|\u0000-\u001F]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n).replace(/[. ]+$/, '');
    const d = new Date(v.at), p = (n) => String(n).padStart(2, '0');
    const when = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}-${p(d.getMinutes())}`;
    const base = `vm - ${part(v.name, 40) || 'Anonymous'} - ${part(v.note, 60) || 'no subject'} - ${when}`;
    let name = base + '.mp3', i = 2;
    while (items.some(x => x !== v && x.file === name) || (fs.existsSync(path.join(DIR, name)) && v.file !== name)) name = `${base} (${i++}).mp3`;
    return name;
}

function fileOf(v) { return path.join(DIR, v.file || v.id + '.mp3'); }

function persist() {
    const tmp = INDEX + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(items, null, 1));
    fs.renameSync(tmp, INDEX);
}

export function settings() {
    const v = config.voicemail || {};
    return {
        enabled: v.enabled !== false,
        maxSeconds: v.maxSeconds || 300,
        // (25 MB was the old default, saved into station configs as it was: that means the new one.)
        maxBytes: v.maxBytes && v.maxBytes !== 25 * 1024 * 1024 ? v.maxBytes : 50 * 1024 * 1024,
        perHour: v.perHour || 3,
        perDay: v.perDay || 200
    };
}

/* ---------- limits: a keyed hash, never the address itself ---------- */
const recent = new Map();     // hash -> [timestamps]
let day = { date: '', count: 0 };

function who(ip) { return crypto.createHmac('sha256', config.secret).update('vm|' + ip).digest('hex').slice(0, 20); }

export function allowed(ip) {
    const s = settings();
    const today = new Date().toISOString().slice(0, 10);
    if (day.date !== today) day = { date: today, count: 0 };
    if (day.count >= s.perDay) return 'The voicemail box is full for today. Try again tomorrow.';
    const k = who(ip), now = Date.now();
    const list = (recent.get(k) || []).filter(t => now - t < 3600e3);
    recent.set(k, list);
    if (list.length >= s.perHour) return 'You have left a few messages already — try again in an hour.';
    return '';
}

function counted(ip) {
    const k = who(ip);
    recent.set(k, (recent.get(k) || []).concat(Date.now()));
    day.count++;
}

/* ---------- what counts as audio ---------- */
export function sniff(b) {
    const s = (a, n) => b.toString('latin1', a, a + n);
    if (b.length < 16) return null;
    if (s(0, 3) === 'ID3' || (b[0] === 0xFF && (b[1] & 0xE0) === 0xE0)) return 'mp3';
    if (s(0, 4) === 'RIFF' && s(8, 4) === 'WAVE') return 'wav';
    if (s(0, 4) === 'OggS') return 'ogg';
    if (s(0, 4) === 'fLaC') return 'flac';
    if (s(4, 4) === 'ftyp') return 'mp4';
    if (b[0] === 0x1A && b[1] === 0x45 && b[2] === 0xDF && b[3] === 0xA3) return 'webm';
    return null;
}

const clean = (s, n) => String(s || '').replace(/[\u0000-\u001F\u007F‪-‮⁦-⁩]/g, '').trim().slice(0, n);

/* ---------- optional antivirus ---------- */
function clamscan(file, tool) {
    return new Promise((resolve) => {
        const p = spawn(tool, ['--no-summary', file], { windowsHide: true });
        const t = setTimeout(() => p.kill(), 60e3);
        p.on('exit', (code) => { clearTimeout(t); resolve(code); });   // 0 clean, 1 infected, 2 error
        p.on('error', () => { clearTimeout(t); resolve(2); });
    });
}

/**
 * Take a message in. Returns { id } or throws with a message fit for
 * the person sending it.
 */
export async function receive({ body, ip, name, note, look = null, findTool }) {
    const s = settings();
    if (!s.enabled) throw Object.assign(new Error('Voicemail is closed right now.'), { code: 403 });
    const why = allowed(ip);
    if (why) throw Object.assign(new Error(why), { code: 429 });
    if (body.length > s.maxBytes) throw Object.assign(new Error('That file is too big. Record in the page, or send an MP3 or M4A.'), { code: 413 });
    const fmt = sniff(body);
    if (!fmt) throw Object.assign(new Error('That is not an audio file.'), { code: 415 });

    const id = crypto.randomBytes(9).toString('hex');
    const raw = path.join(QUAR, id);
    fs.writeFileSync(raw, body, { mode: 0o600 });

    const av = findTool('clamdscan') || findTool('clamscan');
    if (av) {
        const code = await clamscan(raw, av);
        if (code === 1) { fs.rmSync(raw, { force: true }); throw Object.assign(new Error('That file was refused.'), { code: 422 }); }
    }

    counted(ip);
    items.unshift({ id, name: clean(name, 40) || 'Anonymous', note: clean(note, 200), at: Date.now(), status: 'pending', bytes: body.length, fmt, star: false, heard: false, ...(look ? { look } : {}) });
    persist();
    return { id };
}

/** Raw bytes, for the studio's isolated decoder only. */
export function rawPath(id) {
    const v = items.find(x => x.id === id && x.status === 'pending');
    return v ? path.join(QUAR, id) : null;
}

/** The studio's rebuilt MP3 replaces the original, which is deleted. */
export function accept(id, mp3, seconds) {
    const v = items.find(x => x.id === id && x.status === 'pending');
    if (!v) throw new Error('No such message waiting.');
    if (sniff(mp3) !== 'mp3') throw new Error('Expected an MP3 from the studio.');
    v.file = niceName(v);
    fs.writeFileSync(path.join(DIR, v.file), mp3);
    fs.rmSync(path.join(QUAR, id), { force: true });
    v.status = 'ready';
    v.seconds = Math.round(Number(seconds) || 0);
    v.bytes = mp3.length;
    delete v.fmt;
    persist();
    return v;
}

/** Would not decode as audio: gone. */
export function reject(id) {
    fs.rmSync(path.join(QUAR, id), { force: true });
    items = items.filter(x => x.id !== id);
    persist();
}

export function remove(id) {
    const v = items.find(x => x.id === id);
    if (v) fs.rmSync(fileOf(v), { force: true });
    fs.rmSync(path.join(QUAR, id), { force: true });
    items = items.filter(x => x.id !== id);
    persist();
}

export function mark(id, fields) {
    const v = items.find(x => x.id === id);
    if (!v) return null;
    if ('star' in fields) v.star = !!fields.star;
    if ('heard' in fields) v.heard = !!fields.heard;
    persist();
    return v;
}

export function file(id) {
    const v = items.find(x => x.id === id && x.status === 'ready');
    return v ? fileOf(v) : null;
}

export function get(id) { return items.find(x => x.id === id) || null; }
export function list() { return items.slice(0, 500); }
export function pending() { return items.filter(v => v.status === 'pending').map(v => v.id); }
export function counts() {
    return {
        ready: items.filter(v => v.status === 'ready').length,
        unheard: items.filter(v => v.status === 'ready' && !v.heard).length,
        pending: items.filter(v => v.status === 'pending').length
    };
}
