/* =============================================================
   SHOW LOG — what happened, when, in plain words.

   One file per day in data/logs/, opened with any text editor:

     2026-10-02.log        engine events: live, calls, connection,
                           devices, dead air, errors
     2026-10-02.chat.txt   the chat, as the room saw it

   So after a show there is something to read besides the audio.
   The chat files are kept for good (the station's history: never
   deleted); the engine logs go after 60 days.
   ============================================================= */

import fs from 'node:fs';
import path from 'node:path';
import { DATA } from './config.js';

const DIR = path.join(DATA, 'logs');
fs.mkdirSync(DIR, { recursive: true });
const KEEP_DAYS = 60;

const p2 = (n) => String(n).padStart(2, '0');
const day = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const clock = (d) => `${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
const oneLine = (s) => String(s == null ? '' : s).replace(/[\r\n\t]+/g, ' ').slice(0, 600);

function append(file, line) {
    try { fs.appendFileSync(path.join(DIR, file), line + '\n'); } catch {}
}

/** log('call', 'Night Owl called in', { topic }) → "21:05:12  call     Night Owl called in  topic=..." */
export function log(kind, text, extra) {
    const d = new Date();
    const pairs = extra ? Object.entries(extra).filter(([, v]) => v !== undefined && v !== '' && v !== null) : [];
    const more = pairs.length ? '  ' + pairs.map(([k, v]) => `${k}=${oneLine(typeof v === 'object' ? JSON.stringify(v) : v)}`).join(' ') : '';
    append(`${day(d)}.log`, `${clock(d)}  ${String(kind).padEnd(8)} ${oneLine(text)}${more}`);
}

export function logChat(msg) {
    const d = new Date(msg.ts || Date.now());
    const who = msg.role === 'system' ? '*' : `${msg.name}${msg.role && msg.role !== 'listener' ? ` (${msg.role})` : ''}`;
    append(`${day(d)}.chat.txt`, `${clock(d)}  ${oneLine(who)}: ${oneLine(msg.text)}`);
}

export function listLogs() {
    try { return fs.readdirSync(DIR).filter(f => /\.(log|txt)$/.test(f)).sort().reverse(); } catch { return []; }
}

export const LOGS_DIR = DIR;

/**
 * The most recent chat, read back from the day files (for a studio that had none
 * saved yet): [{ id, ts, name, role, text }], oldest first, at most `max`.
 */
export function readChatLogs(max = 500) {
    const out = [];
    let files = [];
    try { files = fs.readdirSync(DIR).filter(f => /^\d{4}-\d{2}-\d{2}\.chat\.txt$/.test(f)).sort().reverse(); } catch { return out; }
    for (const f of files) {
        const [y, mo, dd] = f.slice(0, 10).split('-').map(Number), day = [];
        let text = '';
        try { text = fs.readFileSync(path.join(DIR, f), 'utf8'); } catch { continue; }
        text.split(/\r?\n/).forEach((line, i) => {
            const m = /^(\d\d):(\d\d):(\d\d)  (.*?): (.*)$/.exec(line);
            if (!m) return;
            let who = m[4], role = 'listener';
            const r = / \((host|cohost|caller|request|dj)\)$/.exec(who);
            if (who === '*') { role = 'system'; who = ''; } else if (r) { role = r[1]; who = who.slice(0, -r[0].length); }
            // `old`: read back from the files, which don't say what the host hid — so only the studio is shown these.
            day.push({ id: 'log' + f.slice(0, 10).replace(/-/g, '') + i, ts: new Date(y, mo - 1, dd, +m[1], +m[2], +m[3]).getTime(), name: who, role, text: m[5], old: true });
        });
        out.unshift(...day);
        if (out.length >= max) break;
    }
    return out.slice(-max);
}

// Tidy up once at start.
try {
    const cutoff = Date.now() - KEEP_DAYS * 864e5;
    for (const f of fs.readdirSync(DIR)) {
        if (f.endsWith('.chat.txt')) continue;                   // the chat stays: a record worth keeping
        const st = fs.statSync(path.join(DIR, f));
        if (st.mtimeMs < cutoff) fs.rmSync(path.join(DIR, f), { force: true });
    }
} catch {}
