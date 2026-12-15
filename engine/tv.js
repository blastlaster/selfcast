/* =============================================================
   TV — the station's YouTube video stream (its name: the station's tvName setting).

   Listener pages show a "Stream" button only while it is live.
   Two ways to know:

     auto     every minute, read the channel's Live tab (the list
              of everything live on it right now) and pick the
              stream whose title holds a chosen word, so a 24/7
              radio stream on the same channel is not mistaken for
              the show. No API key, no Google account.
     manual   the host says "live now, here is the link", or "off".

   The answer goes to listener pages with the station's status and
   into the published station.json, like everything else.
   ============================================================= */

import { EventEmitter } from 'node:events';
import { config, tvName } from './config.js';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36';

export function tvSettings() {
    const t = config.tv || {};
    return {
        on: !!t.on,
        channel: String(t.channel || ''),
        match: t.match == null ? '' : String(t.match),
        mode: ['auto', 'live', 'off'].includes(t.mode) ? t.mode : 'auto',
        url: String(t.url || '')
    };
}

/** A YouTube video id from a link (watch, youtu.be, live, embed, shorts) or a bare id. */
export function videoIdOf(s) {
    s = String(s || '').trim();
    if (/^[\w-]{11}$/.test(s)) return s;
    let u;
    try { u = new URL(/^https?:/i.test(s) ? s : 'https://' + s); } catch { return ''; }
    if (!/(^|\.)(youtube\.com|youtube-nocookie\.com|youtu\.be)$/i.test(u.hostname)) return '';
    const v = u.searchParams.get('v');
    if (v && /^[\w-]{11}$/.test(v)) return v;
    const m = /^\/(?:live|embed|shorts|v)?\/?([\w-]{11})(?:[/?]|$)/.exec(u.pathname);
    return m ? m[1] : '';
}

/** "@yourchannel", "UC…", or a channel link → the channel's path on youtube.com. */
export function channelPath(ch) {
    ch = String(ch || '').trim();
    if (!ch) return '';
    if (/^https?:\/\//i.test(ch)) {
        try {
            const u = new URL(ch);
            if (!/(^|\.)youtube\.com$/i.test(u.hostname)) return '';
            const m = /^\/(@[\w.-]+|channel\/UC[\w-]+|c\/[\w.-]+|user\/[\w.-]+)/.exec(u.pathname);
            return m ? '/' + m[1] : '';
        } catch { return ''; }
    }
    if (/^@[\w.-]+$/.test(ch)) return '/' + ch;
    if (/^UC[\w-]{20,}$/.test(ch)) return '/channel/' + ch;
    if (/^[\w.-]+$/.test(ch)) return '/@' + ch;
    return '';
}

/** Everything live on a channel right now, from its Live tab: [{ videoId, title }]. */
export function liveFromPage(html) {
    const m = /var ytInitialData = (\{.*?\});<\/script>/s.exec(html);
    if (!m) return [];
    let data;
    try { data = JSON.parse(m[1]); } catch { return []; }
    const out = [], seen = new Set();
    (function walk(o) {
        if (!o || typeof o !== 'object') return;
        if (Array.isArray(o)) { o.forEach(walk); return; }
        const lv = o.lockupViewModel;                 // YouTube's current layout
        if (lv && lv.contentId && !seen.has(lv.contentId)) {
            const s = JSON.stringify(lv);
            if (/THUMBNAIL_OVERLAY_BADGE_STYLE_LIVE|BADGE_STYLE_TYPE_LIVE_NOW/.test(s)) {
                const meta = lv.metadata && lv.metadata.lockupMetadataViewModel;
                seen.add(lv.contentId);
                out.push({ videoId: lv.contentId, title: (meta && meta.title && meta.title.content) || '' });
            }
        }
        const vr = o.videoRenderer;                    // the older one
        if (vr && vr.videoId && !seen.has(vr.videoId)) {
            const s = JSON.stringify(vr.badges || []) + JSON.stringify(vr.thumbnailOverlays || []);
            if (/LIVE_NOW|"style":"LIVE"/.test(s)) {
                seen.add(vr.videoId);
                out.push({ videoId: vr.videoId, title: (vr.title && vr.title.runs && vr.title.runs.map(r => r.text).join('')) || '' });
            }
        }
        for (const k in o) walk(o[k]);
    })(data);
    return out;
}

/** The live stream that is the show: the first whose title holds one of the words (comma-separated). */
export function pickShow(list, match) {
    const words = String(match || '').split(',').map(w => w.trim().toLowerCase()).filter(Boolean);
    if (!words.length) return list[0] || null;
    return list.find(v => words.some(w => v.title.toLowerCase().includes(w))) || null;
}

export async function findLive(channel, match) {
    const p = channelPath(channel);
    if (!p) throw new Error('Set the YouTube channel (like @yourchannel).');
    const r = await fetch('https://www.youtube.com' + p + '/streams', {
        headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9', Cookie: 'CONSENT=YES+1' },
        signal: AbortSignal.timeout(15000)
    });
    if (!r.ok) throw new Error(`YouTube answered ${r.status} for that channel.`);
    return pickShow(liveFromPage(await r.text()), match);
}

/** Is this video live right now? (false for a replay of a finished stream or a plain upload) */
export function liveNowFromPage(html) {
    const m = /"isLiveNow"\s*:\s*(true|false)/.exec(html);
    if (m) return m[1] === 'true';
    return /"videoDetails"\s*:\s*\{[^{}]*"isLive"\s*:\s*true/.test(html);
}

export async function isLiveNow(videoId) {
    const r = await fetch('https://www.youtube.com/watch?v=' + encodeURIComponent(videoId), {
        headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9', Cookie: 'CONSENT=YES+1' },
        signal: AbortSignal.timeout(15000)
    });
    if (!r.ok) throw new Error(`YouTube answered ${r.status} for that video.`);
    return liveNowFromPage(await r.text());
}

export class TvWatch extends EventEmitter {
    constructor(every = 60000) {
        super();
        this.every = every;
        this.timer = null;
        this.state = { live: false, videoId: '', title: '', replay: false, via: 'off', at: 0, error: '' };
        this.liveLook = { id: '', liveNow: true, at: 0 };   // manual link: is it live now? (looked up every few minutes)
        this.lookLive = isLiveNow;
    }

    /** What listener pages get: nothing at all unless it is switched on. */
    publicState() {
        const s = tvSettings();
        if (!s.on) return null;
        return { live: this.state.live, videoId: this.state.live ? this.state.videoId : '', title: this.state.live ? this.state.title : '', replay: this.state.live && !!this.state.replay };
    }

    set(next) {
        const was = JSON.stringify([this.state.live, this.state.videoId, this.state.title, !!this.state.replay]);
        this.state = { ...this.state, ...next, at: Date.now() };
        if (JSON.stringify([this.state.live, this.state.videoId, this.state.title, !!this.state.replay]) !== was) this.emit('change', this.state);
        this.emit('status', this.state);
    }

    async check() {
        const s = tvSettings();
        if (!s.on || s.mode === 'off') return this.set({ live: false, videoId: '', title: '', replay: false, via: s.on ? 'manual' : 'off', error: '' });
        if (s.mode === 'live') {
            const id = videoIdOf(s.url);
            if (!id) return this.set({ live: false, videoId: '', title: '', replay: false, via: 'manual', error: 'That is not a YouTube link.' });
            return this.set({ live: true, videoId: id, title: '', replay: !(await this.liveNow(id)), via: 'manual', error: '' });
        }
        try {
            const v = await findLive(s.channel, s.match);   // from the channel's Live tab: live, not a replay
            this.set(v ? { live: true, videoId: v.videoId, title: v.title, replay: false, via: 'auto', error: '' } : { live: false, videoId: '', title: '', replay: false, via: 'auto', error: '' });
        } catch (e) {
            // A failed look is not "the stream ended": keep what we knew, and say why.
            this.set({ via: 'auto', error: e.message });
        }
    }

    /** A manual link: is it live now? Looked up again every 5 minutes (a scheduled stream can start,
     *  a live one can end); a failed look keeps the last answer for that video, or says live. */
    async liveNow(id) {
        const c = this.liveLook;
        if (c.id === id && Date.now() - c.at < 5 * 60000) return c.liveNow;
        let liveNow = c.id === id ? c.liveNow : true;
        try { liveNow = await this.lookLive(id); } catch {}
        this.liveLook = { id, liveNow, at: Date.now() };
        return liveNow;
    }

    start() {
        if (this.timer) return;
        const tick = () => this.check().catch(() => {});
        tick();
        this.timer = setInterval(tick, this.every);
        this.timer.unref?.();
    }

    stop() { clearInterval(this.timer); this.timer = null; }

    /** Settings changed: look again now. */
    poke() { this.check().catch(() => {}); }

    /** The PC is going away: nobody will watch YouTube for the pages, so say off. */
    off() { this.state = { ...this.state, live: false, videoId: '', title: '', replay: false }; }
}
