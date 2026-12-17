/* =============================================================
   THE STATION'S OWN AUTODJ — music between shows, from the
   station's music folders.

   A hosting panel (Shoutcast/yesstreaming-style) has its own
   AutoDJ that plays whenever nobody is live. A stream on the
   station's own server (Icecast) has none: without this, it goes
   silent between shows. So when `autodj.play` says so, the
   engine plays the library itself.

   It plays MP3 files as they are: no decoding, no ffmpeg. Each
   file is cut into MP3 frames (which also says how long it is),
   and the frames go out at the speed they play, a second ahead,
   through the same connection a live show uses (engine/source.js).
   Going live takes that connection over without hanging up; when
   the show ends, the music picks up again.

   Nothing to play (no MP3s yet) → no connection at all, and the
   listener page says the station is offline.
   ============================================================= */

import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';

/** Who plays between shows: 'station' (this engine) or 'panel' (the hosting panel's AutoDJ). */
export function autodjMode(config) {
    const p = config.autodj && config.autodj.play;
    if (p === 'station' || p === 'panel') return p;
    return config.source && config.source.type === 'icecast' ? 'station' : 'panel';
}

const KBPS_V1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const KBPS_V2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
const RATES = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };

/** One MPEG layer III frame header at `i`: its length in bytes and in seconds, or null. */
export function frameAt(buf, i) {
    if (i + 4 > buf.length || buf[i] !== 0xFF || (buf[i + 1] & 0xE0) !== 0xE0) return null;
    const ver = (buf[i + 1] >> 3) & 3;            // 3 MPEG-1, 2 MPEG-2, 0 MPEG-2.5
    const layer = (buf[i + 1] >> 1) & 3;          // 1 = layer III
    if (ver === 1 || layer !== 1) return null;
    const bi = buf[i + 2] >> 4, si = (buf[i + 2] >> 2) & 3, pad = (buf[i + 2] >> 1) & 1;
    if (bi === 0 || bi === 15 || si === 3) return null;
    const kbps = (ver === 3 ? KBPS_V1 : KBPS_V2)[bi], rate = RATES[ver][si];
    const samples = ver === 3 ? 1152 : 576;
    return { len: Math.floor((samples / 8) * kbps * 1000 / rate) + pad, secs: samples / rate };
}

/** Every audio frame of an MP3 file (tags left out): [{ at, len, secs }], and the total length. */
export function mp3Frames(buf) {
    let i = 0;
    // An ID3v2 tag at the start: its size is four 7-bit bytes, plus a footer if flagged.
    if (buf.length > 10 && buf.toString('latin1', 0, 3) === 'ID3') {
        i = 10 + ((buf[6] & 0x7f) << 21 | (buf[7] & 0x7f) << 14 | (buf[8] & 0x7f) << 7 | (buf[9] & 0x7f)) + (buf[5] & 0x10 ? 10 : 0);
    }
    const frames = [];
    let secs = 0;
    while (i < buf.length) {
        const f = frameAt(buf, i);
        // A frame counts once the next one is where it says (or it's the last): stray 0xFF bytes don't.
        if (f && i + f.len <= buf.length && (i + f.len === buf.length || frameAt(buf, i + f.len) || buf.toString('latin1', i + f.len, i + f.len + 3) === 'TAG')) {
            frames.push({ at: i, len: f.len, secs: f.secs });
            secs += f.secs;
            i += f.len;
        } else i++;
    }
    return { frames, secs };
}

export class StationDJ extends EventEmitter {
    /**
     * source   the stream connection (engine/source.js)
     * enabled  () => should the station play its own music now (setting on, stream set up)
     * isLive   () => is a show on (it has the connection then)
     * pick     (recentIds) => { id, file, title, artist } or null when there's nothing to play
     */
    constructor({ source, enabled, isLive, pick, log = () => {}, now = () => Date.now(), tickMs = 100, leadSecs = 1 }) {
        super();
        Object.assign(this, { source, enabled, isLive, pick, log, now, tickMs, leadSecs });
        this.track = null;          // { id, title, artist, startedAt, length, frames, buf, next }
        this.holding = false;       // we asked the source to connect
        this.recent = [];
        this.empty = false;         // looked, and there was nothing to play
        this.clock = null;          // { t0, sent, since } — pacing, restarted on every (re)connection
        this.timer = null;
    }

    start() { if (!this.timer) { this.timer = setInterval(() => this.tick(), this.tickMs); this.timer.unref?.(); } this.tick(); }

    stop() {
        clearInterval(this.timer); this.timer = null;
        this.release();
    }

    /** Is the station's music on the stream right now? */
    playing() { return !!(this.track && this.holding && this.source.state === 'live' && !this.isLive()); }

    /** What's on, for the listener page (the same shape the panel's AutoDJ gives). */
    nowInfo() {
        const t = this.track;
        if (!t || !this.playing()) return null;
        return { song: [t.artist, t.title].filter(Boolean).join(' - '), title: t.title, artist: t.artist, startedAt: t.startedAt, length: Math.round(t.length * 1000), musicId: 0, recent: this.recentInfo() };
    }
    recentInfo() { return (this.played || []).slice(0, 5); }

    /** Skip to the next song (listeners voted it off, or dead air). */
    next() { if (this.track) { this.endTrack(); this.tick(); } }

    release() {
        if (this.track) { this.track = null; this.emit('song', null); }
        if (this.holding) {
            this.holding = false;
            // A show that's on keeps the connection; otherwise hang up.
            if (!this.isLive()) this.source.stop();
        }
        this.clock = null;
    }

    load() {
        for (let tries = 0; tries < 8; tries++) {
            const t = this.pick(this.recent);
            if (!t) break;
            let buf;
            try { buf = fs.readFileSync(t.file); } catch { this.recent.push(t.id); continue; }
            const { frames, secs } = mp3Frames(buf);
            this.recent.push(t.id);
            if (!frames.length || secs < 1) { this.log('autodj', `Not an MP3 we can play: ${path.basename(t.file)}`); continue; }
            this.recent = this.recent.slice(-50);
            this.track = { id: t.id, title: t.title || path.basename(t.file), artist: t.artist || '', length: secs, frames, buf, next: 0, startedAt: null };
            this.empty = false;
            return true;
        }
        if (!this.empty) this.log('autodj', 'Nothing to play: no MP3s in the music folders.');
        this.empty = true;
        return false;
    }

    endTrack() {
        const t = this.track;
        if (t && t.startedAt != null) {
            this.played = [{ title: t.title, artist: t.artist, at: t.startedAt }, ...(this.played || [])].slice(0, 6);
        }
        this.track = null;
    }

    tick() {
        if (!this.enabled()) return this.release();
        if (this.isLive()) {
            // The show has the connection. When it ends, a fresh song starts.
            if (this.track) { this.endTrack(); this.emit('song', null); }
            this.clock = null;
            this.holding = true;
            return;
        }
        if (!this.track && !this.load()) return this.release();
        if (!this.holding || this.source.state === 'off') { this.holding = true; this.source.start().catch?.(() => {}); }
        if (this.source.state !== 'live') { this.clock = null; return; }
        const now = this.now();
        if (!this.clock || this.clock.since !== this.source.since) this.clock = { t0: now, sent: 0, since: this.source.since };
        const due = (now - this.clock.t0) / 1000 + this.leadSecs;
        const parts = [];
        while (this.clock.sent < due) {
            let t = this.track;
            if (!t) { if (!this.load()) break; t = this.track; }
            if (t.startedAt == null) {
                // It starts being heard when its first frame is due, not a second early.
                t.startedAt = Math.round(this.clock.t0 + Math.max(0, this.clock.sent) * 1000);
                this.source.updateMeta([t.artist, t.title].filter(Boolean).join(' - '));
                this.log('autodj', `Playing ${[t.artist, t.title].filter(Boolean).join(' - ')}`);
                this.emit('song', this.nowInfo() || { title: t.title, artist: t.artist, startedAt: t.startedAt });
            }
            const f = t.frames[t.next++];
            parts.push(t.buf.subarray(f.at, f.at + f.len));
            this.clock.sent += f.secs;
            if (t.next >= t.frames.length) this.endTrack();
        }
        if (parts.length) this.source.write(Buffer.concat(parts));
    }
}
