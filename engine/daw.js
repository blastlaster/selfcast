/* =============================================================
   TRACKS — the studio's multitrack projects, kept on this PC.

   data/daw/<project id>/
       project.json     tracks, clips and settings (small)
       audio/<file>     every take and import, written once, never
                        changed: editing only moves pointers to them
       exports/         mixes and stems

   Only the studio (the host PC) can reach any of this.
   ============================================================= */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { DATA } from './config.js';
import { sniff } from './voicemail.js';

export const DAW_DIR = path.join(DATA, 'daw');
fs.mkdirSync(DAW_DIR, { recursive: true });

const MAX_AUDIO = 700 * 1024 * 1024;      // a long stereo take, with room
const MAX_PROJECT_JSON = 4 * 1024 * 1024;
const ID = /^[a-f0-9]{12}$/;
const FILE = /^[a-f0-9]{16}\.(wav|mp3|ogg|flac|m4a|webm)$/;

const dirOf = (id) => {
    if (!ID.test(String(id))) throw Object.assign(new Error('Unknown project.'), { code: 404 });
    return path.join(DAW_DIR, id);
};
const projFile = (id) => path.join(dirOf(id), 'project.json');

function writeJson(file, obj) {
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(obj, null, 1));
    fs.renameSync(tmp, file);
}

export function list() {
    return fs.readdirSync(DAW_DIR).filter(d => ID.test(d)).map(id => {
        try {
            const p = JSON.parse(fs.readFileSync(projFile(id), 'utf8'));
            return { id, name: p.name, updated: p.updated || 0, tracks: (p.tracks || []).length, clips: (p.clips || []).length };
        } catch { return null; }
    }).filter(Boolean).sort((a, b) => b.updated - a.updated);
}

export function create(name) {
    const id = crypto.randomBytes(6).toString('hex');
    fs.mkdirSync(path.join(DAW_DIR, id, 'audio'), { recursive: true });
    const p = { id, name: cleanName(name) || 'Untitled', rate: 44100, tracks: [], clips: [], files: {}, updated: Date.now() };
    writeJson(projFile(id), p);
    return p;
}

export function get(id) {
    try { return JSON.parse(fs.readFileSync(projFile(id), 'utf8')); }
    catch (e) { if (e.code === 404) throw e; throw Object.assign(new Error('Unknown project.'), { code: 404 }); }
}

/** The studio sends the whole project; keep its shape honest. */
export function save(id, body) {
    const old = get(id);
    if (Buffer.byteLength(JSON.stringify(body || {})) > MAX_PROJECT_JSON) throw Object.assign(new Error('Project too large.'), { code: 413 });
    const files = {};
    for (const [f, meta] of Object.entries(body.files || {})) if (FILE.test(f)) files[f] = { name: cleanName(meta && meta.name), ch: Number(meta && meta.ch) || 1, dur: Number(meta && meta.dur) || 0 };
    const num = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);
    const p = {
        id, name: cleanName(body.name) || old.name, rate: 44100, updated: Date.now(),
        tracks: (body.tracks || []).slice(0, 64).map(t => ({
            id: String(t.id).slice(0, 24), name: cleanName(t.name) || 'Track',
            vol: Math.max(0, Math.min(2, num(t.vol, 1))), pan: Math.max(-1, Math.min(1, num(t.pan))),
            mute: !!t.mute, solo: !!t.solo, input: String(t.input || '').slice(0, 64), inputName: cleanName(t.inputName),
            eq: cleanEq(t.eq), fx: cleanFx(t.fx)
        })),
        master: cleanMaster(body.master),
        clips: (body.clips || []).slice(0, 2000).filter(c => FILE.test(c.file)).map(c => ({
            id: String(c.id).slice(0, 24), track: String(c.track).slice(0, 24), file: c.file, name: cleanName(c.name),
            start: Math.max(0, num(c.start)), offset: Math.max(0, num(c.offset)), dur: Math.max(0.01, num(c.dur, 0.01))
        })),
        files
    };
    writeJson(projFile(id), p);
    return { ok: true, updated: p.updated };
}

export function remove(id) {
    fs.rmSync(dirOf(id), { recursive: true, force: true });
}

/** A take or an import, streamed to disk; refused unless it is audio. */
export function saveAudio(id, req) {
    get(id);
    const dir = path.join(dirOf(id), 'audio');
    fs.mkdirSync(dir, { recursive: true });
    const tmp = path.join(dir, 'upload-' + crypto.randomBytes(6).toString('hex'));
    return new Promise((resolve, reject) => {
        let n = 0, head = Buffer.alloc(0), failed = false;
        const out = fs.createWriteStream(tmp);
        const fail = (e) => { if (failed) return; failed = true; out.destroy(); fs.rm(tmp, { force: true }, () => {}); reject(e); };
        req.on('data', (d) => {
            n += d.length;
            if (head.length < 16) head = Buffer.concat([head, d]).subarray(0, 16);
            if (n > MAX_AUDIO) { fail(Object.assign(new Error('That file is too big.'), { code: 413 })); req.destroy(); return; }
            out.write(d);
        });
        req.on('error', fail);
        req.on('end', () => out.end(() => {
            if (failed) return;
            const kind = sniff(head);
            const ext = { wav: 'wav', mp3: 'mp3', ogg: 'ogg', flac: 'flac', mp4: 'm4a', webm: 'webm' }[kind];
            if (!ext) { fs.rm(tmp, { force: true }, () => {}); return reject(Object.assign(new Error('That is not an audio file.'), { code: 415 })); }
            const file = crypto.randomBytes(8).toString('hex') + '.' + ext;
            fs.renameSync(tmp, path.join(dir, file));
            resolve({ file, bytes: n });
        }));
    });
}

export function audioPath(id, file) {
    if (!FILE.test(String(file))) return null;
    const f = path.join(dirOf(id), 'audio', file);
    return fs.existsSync(f) ? f : null;
}

/** A mix or a stem, kept in the project's exports folder. */
export async function saveExport(id, req, name) {
    get(id);
    const dir = path.join(dirOf(id), 'exports');
    fs.mkdirSync(dir, { recursive: true });
    const r = await saveAudio(id, req);
    const base = cleanName(name).replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'export';
    const ext = path.extname(r.file);
    let file = base + ext, i = 2;
    while (fs.existsSync(path.join(dir, file))) file = `${base} (${i++})${ext}`;
    fs.renameSync(path.join(dirOf(id), 'audio', r.file), path.join(dir, file));
    return { file, dir };
}

/** Open the project's exports folder on the host PC. */
export function reveal(id) {
    const dir = path.join(dirOf(id), 'exports');
    fs.mkdirSync(dir, { recursive: true });
    const cmd = process.platform === 'win32' ? 'explorer' : process.platform === 'darwin' ? 'open' : 'xdg-open';
    spawn(cmd, [dir], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref();
    return dir;
}

const clamp = (v, lo, hi, d) => { const n = Number(v); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d; };
function cleanEq(e) {
    e = e || {};
    return { low: clamp(e.low, -12, 12, 0), mid: clamp(e.mid, -12, 12, 0), high: clamp(e.high, -12, 12, 0), limit: !!e.limit };
}
function cleanFx(f) {
    f = f || {};
    return { on: f.on !== false, echo: clamp(f.echo, 0, 1, 0), reverb: clamp(f.reverb, 0, 1, 0), tele: !!f.tele, robot: !!f.robot, delayMs: clamp(f.delayMs, 60, 1500, 320) };
}
function cleanMaster(m) {
    m = m || {};
    return {
        on: !!m.on, preset: String(m.preset || 'custom').slice(0, 20),
        low: clamp(m.low, -12, 12, 0), mid: clamp(m.mid, -12, 12, 0), high: clamp(m.high, -12, 12, 0),
        threshold: clamp(m.threshold, -60, 0, -18), ratio: clamp(m.ratio, 1, 20, 2), attack: clamp(m.attack, 0.001, 0.2, 0.02),
        release: clamp(m.release, 0.02, 1, 0.25), makeup: clamp(m.makeup, 0, 18, 0), ceiling: clamp(m.ceiling, -6, 0, -1),
        target: [-14, -16, -23].includes(Number(m.target)) ? Number(m.target) : null
    };
}

/** A finished mix into the library ("made in tracks" folder). */
export async function toLibrary(id, req, name, MADE_DIR) {
    get(id);
    const r = await saveAudio(id, req);
    const base = cleanName(name).replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Untitled mix';
    const ext = path.extname(r.file);
    let file = base + ext, i = 2;
    while (fs.existsSync(path.join(MADE_DIR, file))) file = `${base} (${i++})${ext}`;
    fs.copyFileSync(path.join(dirOf(id), 'audio', r.file), path.join(MADE_DIR, file));
    fs.rmSync(path.join(dirOf(id), 'audio', r.file), { force: true });
    return path.join(MADE_DIR, file);
}

function cleanName(s) {
    return String(s || '').replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, 80);
}
