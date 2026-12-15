/* =============================================================
   RECORDER
   Writes the programme exactly as it goes out, byte for byte,
   plus a marker file in Audacity's label format so "clip that"
   presses land on the timeline when the file is opened for
   editing. Times come from bytes written, not the wall clock,
   so a marker sits where it was heard even if the studio tab
   hiccupped.

   Recording is independent of going live: record a rehearsal,
   or keep recording through a dropped connection.

   While live, what the deck plays (songs, requests, voicemail) and
   when Tracks plays are noted on the same clock, for turning the
   show into a video. Next to the MP3 go
     <show>.songs.json   every item: start/end seconds, title,
                         artist, album, who asked for it, wall clock
     <show>.songs.txt    "0:19:21 Title — Artist", chapter-style
     <show>.labels.txt   the same as regions, for Audacity
   ============================================================= */

import fs from 'node:fs';
import path from 'node:path';
import { DATA } from './config.js';

const DIR = path.join(DATA, 'recordings');

function stamp(d = new Date()) {
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

/** Whole file or nothing: written aside, then swapped in, so a reader never sees half of one. */
function put(file, text) {
    try { fs.writeFileSync(file + '.tmp', text); fs.renameSync(file + '.tmp', file); } catch {}
}

/** 1234.5 -> "0:20:34", the way the chapter lists are written. */
function clock(t) {
    t = Math.max(0, Math.floor(t));
    const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), x = t % 60;
    return `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}`;
}

function slug(s) {
    return String(s || 'show').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'show';
}

export class Recorder {
    constructor() {
        this.out = null;
        this.file = '';
        this.bytes = 0;
        this.bitrate = 128;
        this.since = 0;
        this.markers = [];
        this.songs = [];
        this.open = new Map();      // source ('deck', 'tracks') -> the item now playing
    }

    get active() { return !!this.out; }

    seconds() { return (this.bytes * 8) / (this.bitrate * 1000); }

    start(showName, bitrate) {
        if (this.out) return this.status();
        this.bitrate = bitrate || 128;
        this.file = path.join(DIR, `${stamp()}_${slug(showName)}.mp3`);
        this.out = fs.createWriteStream(this.file);
        this.bytes = 0;
        this.since = Date.now();
        this.markers = [];
        this.songs = [];
        this.open = new Map();
        return this.status();
    }

    write(chunk) {
        if (!this.out) return;
        this.out.write(chunk);
        this.bytes += chunk.length;
    }

    mark(label) {
        if (!this.out) return null;
        const t = this.seconds();
        const m = { t, label: String(label || `Marker ${this.markers.length + 1}`).slice(0, 80) };
        this.markers.push(m);
        this.flushMarkers();
        return m;
    }

    /** Something started playing from `src`. Ends whatever that source was playing. */
    songStart(src, meta) {
        if (!this.out) return null;
        this.songEnd(src);
        const clean = (v, n) => String(v || '').replace(/[\t\r\n]+/g, ' ').trim().slice(0, n);
        const s = {
            start: +this.seconds().toFixed(2), end: null, source: src,
            kind: ['song', 'request', 'voicemail', 'tracks'].includes(meta.kind) ? meta.kind : 'song',
            title: clean(meta.title, 200) || 'Untitled', artist: clean(meta.artist, 200), album: clean(meta.album, 200),
            requestedBy: clean(meta.requestedBy, 40), continued: !!meta.continued, at: new Date().toISOString()
        };
        this.songs.push(s);
        this.open.set(src, s);
        this.flushMarkers();
        return s;
    }

    songEnd(src) {
        const s = this.open.get(src);
        if (!s) return;
        this.open.delete(src);
        s.end = +this.seconds().toFixed(2);
        // A blip (skipped straight past) is not a song.
        if (s.end - s.start < 1) this.songs.splice(this.songs.indexOf(s), 1);
        this.flushMarkers();
    }

    flushMarkers() {
        const now = +this.seconds().toFixed(2);
        const end = (s) => (s.end == null ? now : s.end);
        const name = (s) => `${s.kind === 'voicemail' ? 'Voicemail: ' : s.kind === 'tracks' ? 'Tracks: ' : '♪ '}${s.title}`
            + `${s.artist && s.kind !== 'tracks' && s.kind !== 'voicemail' ? ' — ' + s.artist : ''}`
            + `${s.requestedBy ? ` (requested by ${s.requestedBy})` : ''}${s.continued ? ' (continued)' : ''}`;
        const labels = [
            ...this.markers.map(m => [m.t, m.t, m.label]),
            ...this.songs.map(s => [s.start, end(s), name(s)])
        ].sort((a, b) => a[0] - b[0]);
        const base = this.file.replace(/\.mp3$/, '');
        if (labels.length) put(base + '.labels.txt', labels.map(([a, b, l]) => `${a.toFixed(3)}\t${b.toFixed(3)}\t${String(l).replace(/[\t\r\n]/g, ' ')}`).join('\n') + '\n');
        if (!this.songs.length) return;
        const json = {
            recording: path.basename(this.file), startedAt: new Date(this.since).toISOString(),
            note: 'Times are seconds into the recording. end is null while it is still playing.',
            songs: this.songs
        };
        put(base + '.songs.json', JSON.stringify(json, null, 1));
        put(base + '.songs.txt', this.songs.map(s => `${clock(s.start)} ${name(s).replace(/^♪ /, '')}`).join('\n') + '\n');
    }

    stop() {
        if (!this.out) return this.status();
        for (const src of [...this.open.keys()]) this.songEnd(src);
        this.out.end();
        this.out = null;
        if (this.markers.length || this.songs.length) this.flushMarkers();
        return this.status();
    }

    status() {
        return {
            active: !!this.out,
            file: this.file ? path.basename(this.file) : '',
            seconds: this.out ? this.seconds() : 0,
            markers: this.markers.length,
            songs: this.songs.length
        };
    }
}

export const CALLS_DIR = path.join(DIR, 'calls');
fs.mkdirSync(CALLS_DIR, { recursive: true });

export function listRecordings() {
    const shows = fs.readdirSync(DIR)
        .filter(f => f.endsWith('.mp3'))
        .map(f => {
            const st = fs.statSync(path.join(DIR, f));
            return {
                file: f, size: st.size, mtime: st.mtimeMs,
                labels: fs.existsSync(path.join(DIR, f.replace(/\.mp3$/, '.labels.txt'))),
                songs: fs.existsSync(path.join(DIR, f.replace(/\.mp3$/, '.songs.json')))
            };
        });
    const calls = fs.readdirSync(CALLS_DIR)
        .filter(f => /\.(mp3|webm)$/.test(f))
        .map(f => { const st = fs.statSync(path.join(CALLS_DIR, f)); return { file: 'calls/' + f, size: st.size, mtime: st.mtimeMs, call: true }; });
    return shows.concat(calls).sort((a, b) => b.mtime - a.mtime);
}

/** One call, kept apart from the show: "2026-09-30_2105_call_Nightowl_4m12s.mp3". */
export function saveCall({ body, name, at, seconds, ext }) {
    const d = new Date(Number(at) || Date.now());
    const sec = Math.max(0, Number(seconds) || 0);
    const who = String(name || 'caller').replace(/[^\p{L}\p{N} ._-]+/gu, '').replace(/\.{2,}/g, '.').replace(/^[.\s]+|[.\s]+$/g, '')
        .trim().replace(/\s+/g, '-').slice(0, 40) || 'caller';
    const base = `${stamp(d).slice(0, 15)}_call_${who}_${Math.floor(sec / 60)}m${String(Math.floor(sec % 60)).padStart(2, '0')}s`;
    let file = path.join(CALLS_DIR, `${base}.${ext}`), i = 2;
    while (fs.existsSync(file)) file = path.join(CALLS_DIR, `${base}-${i++}.${ext}`);
    fs.writeFileSync(file, body);
    return path.basename(file);
}

export const RECORDINGS_DIR = DIR;
