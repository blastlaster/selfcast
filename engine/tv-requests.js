/* =============================================================
   VIDEO REQUESTS — listeners ask for YouTube videos, which
   play on the video channel (the stage screen in the Hall) one after
   another, everyone at the same moment; with none waiting the
   screen goes back to the video channel's own video (replay or live).

   On only when the host switches it on (config.tvReq.on), and
   taken only while the video channel itself isn't live. Each video: up
   to maxSec long (the host can raise it in the studio), never a
   live stream (only the host adds those), playable when embedded
   (not age-restricted), perPerson waiting each. During a live
   show requests wait for the host, who plays them (or removes
   them) when they like; off air they play in turn by themselves.

   Looking videos up: with a YouTube Data API key (config.tvReq.apiKey,
   or YOUTUBE_API_KEY in the environment) through the official API —
   videos.list, 1 unit — since YouTube answers a datacenter's server
   (the station's, on DigitalOcean) with "sign in to confirm you're
   not a bot". Without one, the video's own page (fine from a home
   connection). Search: YouTube's results page first (free); if that's
   blocked or comes back empty, search.list (100 units: about 100 a day
   on the free quota) when there's a key. The key never leaves the
   engine: not logged, not in the studio's state, not sent to pages.

   Messages (any page, in the room or not):
     in   hall-tv-get · hall-tv-search {q} · hall-tv-request {vid | url} · hall-tv-bad {id, code} (its player can't play it)
     out  hall-tv-q {on, open, why, maxSec, perPerson, show, now: {id, vid, title, sec, by, live, ago} | null,
                     queue: [{id, title, sec, by}]}            (to everyone, whenever it changes)
          hall-tv-results {q, items: [{vid, title, sec, live, ch, thumb}], maxSec}
          hall-tv-requested {title, wait}                     · error {message}
   Studio (hub.js): tvreq.set {on, maxMin, perPerson} · tvreq.play {id} · tvreq.remove {id} · tvreq.skip ·
     tvreq.add {url} (the host: any length, live streams too)
   ============================================================= */
import crypto from 'node:crypto';
import { videoIdOf } from './tv.js';

export const TVREQ = {
    maxSec: 600, perPerson: 3,             // the defaults: 10 minutes, 3 waiting each
    maxSecTop: 3 * 3600,                    // the most the host can raise it to
    searchEveryMs: 1500, requestEveryMs: 3000,
    cacheMs: 5 * 60 * 1000, results: 12,
    endPadMs: 2500,                         // a moment past the end before the next (players start a little late)
    maxQueue: 60
};
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36';
const API = 'https://www.googleapis.com/youtube/v3/';
const REGION = 'US';                    // where the station's listeners mostly are: a video blocked there is turned away
/** YouTube turned the station's server away (a datacenter address): its own words aren't for listeners. */
const BOT_WALL = /not a bot|sign in to confirm|unusual traffic/i;
export const BLOCKED = 'YouTube is blocking the station’s server right now — try again later.';

export function reqSettings(config) {
    const r = config.tvReq || {};
    const clamp = (v, a, b, d) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n > 0 ? Math.max(a, Math.min(b, n)) : d; };
    return { on: !!r.on, maxSec: clamp(r.maxSec, 60, TVREQ.maxSecTop, TVREQ.maxSec), perPerson: clamp(r.perPerson, 1, 10, TVREQ.perPerson) };
}
/** "6:10:58" → 22258 (seconds); nothing → 0. */
export function parseLength(s) {
    const p = String(s || '').trim().split(':').map(Number);
    if (!p.length || p.some(n => !Number.isFinite(n))) return 0;
    return p.reduce((a, n) => a * 60 + n, 0);
}
export const mmss = (sec) => { sec = Math.max(0, Math.round(sec)); const h = Math.floor(sec / 3600), m = Math.floor(sec / 60) % 60, s = sec % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s).padStart(2, '0'); };

/** "PT1H2M3S" (ISO 8601, as the API gives lengths) → 3723. */
export function isoSeconds(s) {
    const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(String(s || ''));
    return m ? Math.round((+m[1] || 0) * 86400 + (+m[2] || 0) * 3600 + (+m[3] || 0) * 60 + (+m[4] || 0)) : 0;
}
/** The API's own answer, or its error in words (never the address asked: it carries the key). */
async function api(f, what, params, key) {
    const r = await f(API + what + '?' + new URLSearchParams({ ...params, key }).toString(), { headers: { Accept: 'application/json' } });
    let d = null; try { d = await r.json(); } catch { /* not JSON */ }
    if (!r.ok || !d) {
        const why = d && d.error && ((d.error.errors && d.error.errors[0] && d.error.errors[0].reason) || d.error.message);
        throw new Error('YouTube’s API said no (' + r.status + (why ? ', ' + String(why).slice(0, 60) : '') + ').');
    }
    return d;
}
/** videos.list for up to 50 ids: { vid → { vid, title, sec, live, embeddable, ok, why, ch, thumb } }. */
export async function apiVideos(ids, key, f = fetch) {
    const d = await api(f, 'videos', { part: 'snippet,contentDetails,status', id: ids.join(','), maxResults: '50' }, key);
    const out = {};
    for (const it of d.items || []) {
        const sn = it.snippet || {}, cd = it.contentDetails || {}, st = it.status || {}, rr = cd.regionRestriction || {};
        const regionBlocked = (rr.blocked || []).includes(REGION) || (!!rr.allowed && !rr.allowed.includes(REGION));
        const ageRestricted = !!(cd.contentRating && cd.contentRating.ytRating === 'ytAgeRestricted');
        const ok = st.privacyStatus !== 'private' && (!st.uploadStatus || st.uploadStatus === 'processed') && !regionBlocked && !ageRestricted;
        out[it.id] = {
            vid: it.id, title: String(sn.title || '').slice(0, 140), sec: isoSeconds(cd.duration), live: !!sn.liveBroadcastContent && sn.liveBroadcastContent !== 'none',
            embeddable: st.embeddable !== false, ok,
            why: ok ? '' : st.privacyStatus === 'private' ? 'it’s private' : regionBlocked ? 'not available in the ' + REGION : ageRestricted ? 'age-restricted' : 'still processing',
            ch: String(sn.channelTitle || '').slice(0, 60), thumb: (sn.thumbnails && sn.thumbnails.medium && sn.thumbnails.medium.url) || 'https://i.ytimg.com/vi/' + it.id + '/mqdefault.jpg'
        };
    }
    return out;
}
/** search.list (videos only), then their lengths: [{ vid, title, sec, live, ch, thumb }]. */
export async function apiSearch(q, key, f = fetch) {
    const d = await api(f, 'search', { part: 'snippet', type: 'video', maxResults: String(TVREQ.results), q }, key);
    const ids = (d.items || []).map(it => it.id && it.id.videoId).filter(Boolean);
    if (!ids.length) return [];
    const v = await apiVideos(ids, key, f);
    return ids.filter(id => v[id]).map(id => { const x = v[id]; return { vid: x.vid, title: x.title, sec: x.sec, live: x.live, ch: x.ch, thumb: x.thumb }; });
}
/** A video looked up the best way there is: the API with a key, else its own page; YouTube's bot wall in plain words. */
export async function lookupAny(vid, key, f = fetch) {
    if (key) {
        const v = (await apiVideos([vid], key, f))[vid];
        return v || { vid, title: '', sec: 0, live: false, embeddable: false, ok: false, why: 'it isn’t there (removed, or private)' };
    }
    const v = await lookup(vid, f);
    if (!v.ok && BOT_WALL.test(v.why)) throw new Error(BLOCKED);
    return v;
}
/** Search: YouTube's results page (free); blocked or empty, the API (with a key); blocked with none, in plain words. */
export async function searchAny(q, key, f = fetch) {
    let items = null, err = null;
    try { items = await search(q, f); if (!items.length) items = await search(q, f); } catch (e) { err = e; }
    if (items && items.length) return items;
    if (key) return apiSearch(q, key, f);
    if (err) throw new Error(BLOCKED);
    return [];
}
/** A YouTube video's own page: { vid, title, sec, live, embeddable, ok, why }. */
export async function lookup(vid, f = fetch) {
    const r = await f('https://www.youtube.com/watch?v=' + encodeURIComponent(vid) + '&hl=en', { headers: { 'User-Agent': UA, 'Accept-Language': 'en' } });
    if (!r.ok) throw new Error('YouTube didn’t answer (' + r.status + ')');
    const html = await r.text();
    const m = html.match(/ytInitialPlayerResponse\s*=\s*(\{.+?\});(?:var |<\/script>)/s);
    if (!m) throw new Error('Couldn’t read that video’s page.');
    const p = JSON.parse(m[1]), d = p.videoDetails || {}, ps = p.playabilityStatus || {};
    const lb = (p.microformat && p.microformat.playerMicroformatRenderer && p.microformat.playerMicroformatRenderer.liveBroadcastDetails) || {};
    const live = !!(lb.isLiveNow || d.isLive || d.isUpcoming || (d.isLiveContent && !Number(d.lengthSeconds)));
    return {
        vid: d.videoId || vid, title: String(d.title || '').slice(0, 140), sec: Number(d.lengthSeconds) || 0, live,
        embeddable: ps.playableInEmbed !== false, ok: ps.status === 'OK', why: ps.status === 'OK' ? '' : String(ps.reason || ps.status || '')
    };
}
/** YouTube's results page, videos only: [{ vid, title, sec, live, ch, thumb }]. */
export async function search(q, f = fetch) {
    const r = await f('https://www.youtube.com/results?search_query=' + encodeURIComponent(q) + '&sp=EgIQAQ%253D%253D&hl=en', { headers: { 'User-Agent': UA, 'Accept-Language': 'en' } });
    if (!r.ok) throw new Error('YouTube search didn’t answer (' + r.status + ')');
    const html = await r.text();
    const m = html.match(/ytInitialData\s*=\s*(\{.+?\});<\/script>/s);
    if (!m) throw new Error('Couldn’t read YouTube’s results.');
    const out = [];
    (function walk(o) {
        if (!o || typeof o !== 'object' || out.length >= TVREQ.results) return;
        if (o.videoRenderer && o.videoRenderer.videoId) {
            const v = o.videoRenderer, badges = (v.badges || []).map(b => b.metadataBadgeRenderer && b.metadataBadgeRenderer.label).join(' ');
            const sec = parseLength(v.lengthText && v.lengthText.simpleText);
            out.push({ vid: v.videoId, title: String((v.title && v.title.runs && v.title.runs.map(x => x.text).join('')) || '').slice(0, 140), sec, live: !sec || /LIVE/i.test(badges),
                ch: String((v.ownerText && v.ownerText.runs && v.ownerText.runs[0].text) || '').slice(0, 60), thumb: 'https://i.ytimg.com/vi/' + v.videoId + '/mqdefault.jpg' });
            return;
        }
        for (const k in o) walk(o[k]);
    })(JSON.parse(m[1]));
    return out;
}

export class TvRequests {
    /**
     * o: { config, save, now(), fetch, say(text, c) (the chat: as c's request, or the station's), all(msg) (every page), sendTo(c, msg),
     *      showLive() (a live show on), tvLive() (the video channel itself live), changed() (the studio's view) }
     */
    /** The video channel's name, for messages (o.name(): station.tvName). */
    get tvName() { return (this.o.name && this.o.name()) || 'TV'; }

    constructor(o) {
        this.o = o;
        this.queue = [];            // waiting: { id, vid, title, sec, by, who, live, at }
        this.now = null;            // playing: the same, and startedAt
        this.cache = new Map();     // q → { at, items }
        this.timer = null;
        this.last = '';
    }
    get settings() { return reqSettings(this.o.config); }
    /** The YouTube Data API key, if the station has one (the environment's first, then config.tvReq.apiKey). Never sent anywhere but YouTube's API. */
    key() { return String((this.o.apiKey ? this.o.apiKey() : '') || '').trim(); }
    t() { return this.o.now ? this.o.now() : Date.now(); }
    /** Taking requests right now? '' if so, else why not. */
    closed() {
        const s = this.settings;
        if (!s.on) return `${this.tvName} requests are off.`;
        if (this.o.tvLive()) return `${this.tvName} is live right now: requests open again after.`;
        return '';
    }
    publicState() {
        const s = this.settings, n = this.now, why = this.closed();
        return { t: 'hall-tv-q', on: s.on, open: !why, why, maxSec: s.maxSec, perPerson: s.perPerson, show: !!this.o.showLive(),
            now: n ? { id: n.id, vid: n.vid, title: n.title, sec: n.sec, by: n.by, live: !!n.live, ago: Math.max(0, this.t() - n.startedAt) } : null,
            queue: this.queue.map(q => ({ id: q.id, title: q.title, sec: q.sec, by: q.by })) };
    }
    studioState() { const p = this.publicState(); delete p.t; return p; }
    /** Everyone hears about it (only when something changed). */
    tell() {
        const p = this.publicState(), key = JSON.stringify({ ...p, now: p.now && { ...p.now, ago: 0 } });
        if (key === this.last) return;
        this.last = key;
        this.o.all(p);
        if (this.o.changed) this.o.changed();
    }

    async onMessage(c, m) {
        const say = (message) => this.o.sendTo(c, { t: 'error', message });
        if (m.t === 'hall-tv-get') return this.o.sendTo(c, this.publicState());
        if (m.t === 'hall-tv-search') {
            const q = String(m.q || '').replace(/\s+/g, ' ').trim().slice(0, 100), now = this.t();
            if (!q) return;
            if (!this.settings.on) return say(`${this.tvName} requests are off.`);
            if (now - (c.tvSearchAt || 0) < TVREQ.searchEveryMs) return say('One search at a time — give it a second.');
            c.tvSearchAt = now;
            try {
                const k = q.toLowerCase(), hit = this.cache.get(k);
                // (searchAny: nothing at all from YouTube's page — a consent page, a hiccup — is asked again, then the
                // API if there's a key; an empty answer is never kept.)
                const items = hit && now - hit.at < TVREQ.cacheMs ? hit.items : await searchAny(q, this.key(), this.o.fetch);
                if (items.length && (!hit || hit.items !== items)) { this.cache.set(k, { at: now, items }); if (this.cache.size > 200) this.cache.delete(this.cache.keys().next().value); }
                return this.o.sendTo(c, { t: 'hall-tv-results', q, items, maxSec: this.settings.maxSec });
            } catch (e) { return say(e.message === BLOCKED ? e.message : 'Search didn’t work: ' + e.message); }
        }
        if (m.t === 'hall-tv-request') return this.request(c, m).catch(e => say(e.message));
        if (m.t === 'hall-tv-bad') return this.bad(c, String(m.id || ''), Number(m.code) || 0);
    }
    /**
     * A viewer's player couldn't play the one that's on (YouTube's error: blocked on other sites, removed, private —
     * things its page doesn't always say). Two viewers saying so (one, if they're the only one watching) skips it.
     */
    bad(c, id, code) {
        const n = this.now;
        if (!n || n.id !== id || n.live) return;
        n.bad = n.bad || new Set();
        n.bad.add(String(c.id || c.name || ''));
        const need = Math.min(2, Math.max(1, this.o.viewers ? this.o.viewers() : 1));
        if (n.bad.size < need) return;
        this.o.say(`📺 “${n.title}” won’t play here (YouTube won’t show it on other sites) — skipped.`);
        this.o.all({ t: 'hall-tv-skipped', title: n.title, why: 'won’t play here' });
        this.skip();
    }

    /** A listener's request: checked, then waiting (or straight on, if nothing's playing and no show's on). */
    async request(c, m) {
        const why = this.closed();
        if (why) throw new Error(why);
        const s = this.settings, now = this.t();
        if (now - (c.tvReqAt || 0) < TVREQ.requestEveryMs) throw new Error('Give it a few seconds between requests.');
        const vid = videoIdOf(String(m.vid || m.url || ''));
        if (!vid) throw new Error('That isn’t a YouTube video (paste its link, or search).');
        const who = String(c.name || c.id || ''), mine = this.queue.filter(q => q.who === who).length;
        if (mine >= s.perPerson) throw new Error(`You already have ${mine} waiting — let those play first.`);
        if (this.queue.length >= TVREQ.maxQueue) throw new Error('The queue’s full right now.');
        if ((this.now && this.now.vid === vid) || this.queue.some(q => q.vid === vid)) throw new Error('That one’s already playing or waiting.');
        c.tvReqAt = now;
        const v = await lookupAny(vid, this.key(), this.o.fetch);
        if (v.live) throw new Error('Live streams can’t be requested (only the host can put one on).');
        if (!v.ok) throw new Error('That video can’t play here' + (v.why ? ' (' + v.why + ')' : '') + '.');
        if (!v.embeddable) throw new Error('That video can’t play outside YouTube (its owner turned that off).');
        if (!v.sec) throw new Error('Couldn’t tell how long that video is.');
        if (v.sec > s.maxSec) throw new Error(`That one’s ${mmss(v.sec)} — the most is ${mmss(s.maxSec)}.`);
        if (this.closed()) throw new Error(this.closed());                          // (changed while we looked)
        const item = { id: crypto.randomBytes(4).toString('hex'), vid, title: v.title || 'a video', sec: v.sec, by: c.name || 'Someone', who, live: false, at: now };
        this.queue.push(item);
        const ahead = this.queue.length - 1 + (this.now ? 1 : 0), show = this.o.showLive();
        this.o.say(`📺 “${item.title}” (${mmss(item.sec)})${show ? ' — for the host to play' : ahead ? ` — ${ahead} ahead` : ''}`, c);      // (their own line, as a song request)
        this.o.sendTo(c, { t: 'hall-tv-requested', title: item.title, wait: ahead });
        this.advance();
        this.tell();
    }

    /** What's on: the one playing carries on till its end; then the next (off air only); none: the video channel's own. */
    advance() {
        const now = this.t();
        if (this.now && !this.now.live && now >= this.now.startedAt + this.now.sec * 1000 + TVREQ.endPadMs) this.now = null;
        if (!this.now && this.queue.length && !this.o.showLive() && this.settings.on && !this.o.tvLive()) this.start(this.queue.shift());
        this.tell();
    }
    start(item) { this.now = { ...item, startedAt: this.t() }; }
    tick() { this.advance(); }
    run() { if (!this.timer) { this.timer = setInterval(() => this.tick(), 1000); this.timer.unref?.(); } }
    stop() { clearInterval(this.timer); this.timer = null; }

    /* ---------- the host (studio) ---------- */
    set(a) {
        const r = this.o.config.tvReq = { ...(this.o.config.tvReq || {}) };
        if ('on' in a) r.on = !!a.on;
        if ('maxMin' in a) r.maxSec = Math.round(Math.max(1, Math.min(TVREQ.maxSecTop / 60, Number(a.maxMin) || TVREQ.maxSec / 60)) * 60);
        if ('perPerson' in a) r.perPerson = Math.max(1, Math.min(10, Math.round(Number(a.perPerson)) || TVREQ.perPerson));
        this.o.save();
        if (!r.on) { this.queue = []; this.now = null; }
        this.advance();
    }
    play(id) {
        const i = this.queue.findIndex(q => q.id === id);
        if (i < 0) throw new Error('That request isn’t waiting any more.');
        const [item] = this.queue.splice(i, 1);
        this.start(item);
        this.tell();
        return item;
    }
    remove(id) { const n = this.queue.length; this.queue = this.queue.filter(q => q.id !== id); if (this.queue.length !== n) this.tell(); }
    skip() { if (!this.now) return; this.now = null; this.advance(); }
    /** The host's own: any length, live streams too; straight on. */
    async add(url, by = 'Host') {
        const vid = videoIdOf(String(url || ''));
        if (!vid) throw new Error('That isn’t a YouTube link.');
        const v = await lookupAny(vid, this.key(), this.o.fetch);
        if (!v.ok) throw new Error('That video can’t play here' + (v.why ? ' (' + v.why + ')' : '') + '.');
        if (!v.embeddable) throw new Error('That video can’t play outside YouTube.');
        const item = { id: crypto.randomBytes(4).toString('hex'), vid, title: v.title || 'a video', sec: v.live ? 0 : v.sec, by, who: '', live: v.live || !v.sec, at: this.t() };
        this.start(item);
        this.tell();
        return item;
    }
}
