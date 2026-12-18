/* =============================================================
   HUB — everyone who is connected, and what they may do.

   Split of responsibility, kept strict so there is only ever
   one source of truth for anything:

     engine (this file)  who is here, who is on air, who is in
                         the queue, chat, live/record state
     studio (browser)    every sound: channels, levels, music,
                         soundboard, effects, mix-minus

   Consoles never talk to the studio directly. They send a
   command here; people-commands are handled here and
   sound-commands are forwarded to the studio. The studio
   reports its state back and the hub fans it out. The studio's
   own on-screen console goes through the same path, so the
   remote console and the local one cannot drift apart.

   Wire format: JSON { t: type, ... } both ways.
   ============================================================= */

import crypto from 'node:crypto';
import { LOOKS } from './setup.js';
import fs from 'node:fs';
import path from 'node:path';
import { config, save, publicConfig, DATA, hallName, tvName } from './config.js';

/* If the engine stops mid-show (a crash, a restart, a closed window),
   it should come back on air by itself. What it was doing is kept
   here; a restart within RESUME_MS picks it up again as soon as the
   studio reconnects. */
const SESSION_FILE = path.join(DATA, 'session.json');
const RESUME_MS = 10 * 60e3;
import { readSession, redeemPass, createPass, listPasses, revokePass } from './auth.js';
import * as lib from './library.js';
import * as vm from './voicemail.js';
import { log, logChat, readChatLogs } from './log.js';
import * as push from './push.js';
import * as emotes from './emotes.js';
import { iceServers } from './turn.js';
import { TvRequests } from './tv-requests.js';
import { Hall, NAME_COLORS, FX, FX_MODES, cleanLook, roomDelay } from './hall.js';
import { chatCommand, mentionedAway, IGNORE_MAX } from './chat-commands.js';
import { autodjMode } from './autodj.js';
import { listing, cleanOrigin } from './network.js';
const AUTO_AFK_MS = 10 * 60e3;         // this long idle in the Hall: marked away (/afk)

/* Pinned messages: a few notes kept at the top of the chat, written or
   picked by the host, lightly formatted. They outlast restarts. */
const PINS_FILE = path.join(DATA, 'pins.json');
const MAX_PINS = 5;
const PIN_LEN = 600;
function loadPins() {
    try { const p = JSON.parse(fs.readFileSync(PINS_FILE, 'utf8')); return Array.isArray(p) ? p.slice(0, MAX_PINS) : []; } catch { return []; }
}

const HISTORY = 1000;                       // chat kept (and saved, so a restart keeps it)
const STUDIO_CHAT = 300, PAGE_CHAT = 150;   // how much of it a console and a listener page start with (pages show 150)
const CHAT_FILE = path.join(DATA, 'chat-history.json');
const COLORS_FILE = path.join(DATA, 'name-colors.json');     // name → the colour they last chatted in
// Someone who never picked a colour still gets one of their own (from their name), so a name never looks like the words after it.
const AUTO_COLORS = NAME_COLORS.filter(c => c !== '#ffffff' && c !== '#c0c0c0');
const autoColor = (name) => { let h = 0; for (const ch of String(name)) h = (h * 31 + ch.codePointAt(0)) >>> 0; return AUTO_COLORS[h % AUTO_COLORS.length]; };
const LANE_COLORS = { host: '#ffb347', cohost: '#b18cff', caller: '#5ee8a0', listener: '' };

export function cleanName(raw, fallback = 'anon') {
    let out = '';
    for (const ch of String(raw || '')) {
        const c = ch.codePointAt(0);
        if (c < 0x20 || c === 0x7F || (c >= 0x80 && c <= 0x9F)) continue;
        if ((c >= 0x200B && c <= 0x200F) || (c >= 0x202A && c <= 0x202E) || (c >= 0x2066 && c <= 0x2069)) continue;
        if (c === 0x2028 || c === 0x2029 || c === 0xFEFF) continue;
        out += ch;
    }
    return out.trim().replace(/\s+/g, ' ').slice(0, 32) || fallback;
}

/** The LED sign as listeners get it: what it says and how, not who set it. */
export function publicBanner() {
    const b = config.banner || {};
    return { on: !!b.on, items: b.items || [], color: b.color || 'amber', speed: b.speed || 'normal', font: b.font || 'block', effect: b.effect || 'none', caps: b.caps !== false };
}

/** Current Events as listeners get them: [{title, url, note}], not who set them. */
export function publicEvents() {
    const e = config.events || {};
    return (e.items || []).map(x => ({ title: x.title, url: x.url, note: x.note || '' }));
}

/** One Current Events link from the studio, tidied; null if it isn't one. */
function cleanEvent(x) {
    if (!x || typeof x !== 'object') return null;
    const url = cleanText(x.url, 500);
    if (!/^https?:\/\/[^\s]+$/i.test(url)) return null;
    let host = '';
    try { host = new URL(url).hostname.replace(/^www\./, ''); } catch { return null; }
    return { title: cleanText(x.title, 100) || host, url, note: cleanText(x.note, 160) };
}

function cleanText(raw, max) {
    return String(raw || '').replace(/[\u0000-\u0008\u000B-\u001F\u007F‪-‮⁦-⁩]/g, '').trim().slice(0, max);
}

/** The go-live countdown, in seconds (0 = straight on air). */
function introSecs() {
    const i = config.hall.intro;
    if (!i || i.on === false) return i ? 0 : 8;
    return Math.max(3, Math.min(30, Math.round(Number(i.secs)) || 8));
}

export class Hub {
    constructor({ source, recorder, onStation, art }) {
        this.art = art;
        this.source = source;
        this.recorder = recorder;
        this.onStation = onStation || (() => {});
        this.clients = new Map();       // id -> client
        this.studio = null;
        this.studioState = {};
        this.chat = [];
        // The chat so far: saved by this engine, or (the first time) read back from the day files in data/logs.
        try { const kept = JSON.parse(fs.readFileSync(CHAT_FILE, 'utf8')); if (Array.isArray(kept)) this.chat = kept.slice(-HISTORY); }
        catch { this.chat = readChatLogs(HISTORY); }
        // Everyone's colour, remembered by name: for the lines read back from the day files (which have none) too.
        this.nameColors = {};
        try { this.nameColors = JSON.parse(fs.readFileSync(COLORS_FILE, 'utf8')) || {}; } catch { /* none yet */ }
        // Room for more than was saved: the older lines from the day files go in front (up to the first one kept).
        if (this.chat.length && this.chat.length < HISTORY) {
            const first = this.chat[0].ts || 0;
            const older = readChatLogs(HISTORY).filter(m => m.ts < first - 1000);
            this.chat = older.slice(-(HISTORY - this.chat.length)).concat(this.chat);
        }
        for (const m of this.chat) if (m.name && m.color && !this.nameColors[m.name] && m.role === 'listener') this.nameColors[m.name] = m.color;
        for (const m of this.chat) if (m.name && !m.color && m.role !== 'system') m.color = LANE_COLORS[m.role] || this.colorFor(m.name);
        this.chatSaveT = null;
        this.live = { on: false, by: '', since: 0, show: '' };
        this.autodj = { song: '', listeners: null };
        this.resume = null;
        this.build = '';            // set by main.js; pages compare it to spot stale code
        // The Hall (engine/hall.js). main.js sets isBusy from its event-loop watch.
        this.isBusy = () => false;
        this.voiceAt = 0;
        this.hall = new Hall({
            send: (c, o) => this.send(c, o), busy: () => this.isBusy(),
            open: () => config.hall.on !== false, cap: () => config.hall.cap || 40,
            changed: () => this.pushControl(),
            bans: config.hall.bans, saveBans: (b) => { config.hall.bans = b; save(); },
            emote: (k) => Object.hasOwn(emotes.list(), k),      // a station emote can be held
            afkBack: (c) => this.setAfk(c, null),                // away (/afk) and walking about in the room: back
            name: hallName                                       // the station's name for the room (station.hallName)
        });
        // the video channel requests: listeners' YouTube videos on the stage screen (engine/tv-requests.js).
        this.tvReq = new TvRequests({
            config, save, say: (text, c) => (c && c.name ? this.onChat(c, { text }, 'request') : this.systemChat(text)), all: (o) => this.each(x => this.send(x, o)), sendTo: (c, o) => this.send(c, o),
            showLive: () => !!this.live.on, tvLive: () => { const t = this.tvPublic && this.tvPublic(); return !!(t && t.live && !t.replay); },
            changed: () => this.pushControl(), viewers: () => this.hall.count,
            name: tvName,
            apiKey: () => process.env.YOUTUBE_API_KEY || (config.tvReq && config.tvReq.apiKey) || ''      // (a secret: only ever sent to YouTube's API)
        });
        if (!process.env.LT_NO_TVREQ_TICK) this.tvReq.run();
        const airT = setInterval(() => { this.hallAir(); this.hallBooth(); this.autoAway(); }, 1000);
        if (airT.unref) airT.unref();
        try {
            const saved = JSON.parse(fs.readFileSync(SESSION_FILE, 'utf8'));
            if (Date.now() - saved.at < RESUME_MS && (saved.live.on || saved.rec)) this.resume = saved;
        } catch { /* nothing to resume */ }
        if (this.resume) {
            this.live = this.resume.live;
            console.log(`  Resuming: ${this.live.on ? 'live' : ''}${this.resume.rec ? ' + recording' : ''} — waiting for the studio.`);
        }
        this.levelsAt = 0;
        // For the Hall's speaker boxes: when the host, each caller (by id) and a voicemail last made a sound.
        this.talkAt = { host: 0, vm: 0, peers: new Map() };
        this.vmOnAir = null;                // { n, l } while a voicemail plays on the deck
        this.playing = new Map();       // source -> what the studio says is playing now
        this.pins = loadPins();

        let streamWas = '';
        source.on('status', (st) => {
            if (st && st.state !== streamWas) {
                streamWas = st.state;
                log('stream', { live: 'Connected to the server - on air', connecting: 'Connecting to the server...', retrying: 'Connection to the server lost - retrying', off: 'Disconnected from the server' }[st.state] || st.state, { error: st.error });
            }
            this.pushAll();
        });
    }

    /* =========================================================
       CONNECTIONS
       ========================================================= */

    /** `trusted` is true only for sockets on the 127.0.0.1 studio port. */
    connect(ws, { trusted, session, claim = 0, build = '', addr = '' }) {
        const id = crypto.randomUUID();
        const c = {
            id, ws, role: 'listener', name: '', color: '', dj: null,
            // Their address, hashed: only to keep someone banned out of the Hall.
            addr: addr ? crypto.createHash('sha256').update(String(config.secret || '') + '|hall|' + addr).digest('hex').slice(0, 24) : '',
            call: null, muted: false, joinedAt: Date.now(), lastChat: 0, chatTimes: []
        };

        if (trusted) {
            // Two studio windows would mean two mixers. The one the host
            // opened most recently (its `claim`) wins, whichever happens to
            // reconnect first after a restart. The other is told plainly and
            // goes quiet; it can take the studio back with one click.
            if (this.studio && this.studio.claim > claim) {
                this.send({ ws }, { t: 'bye', reason: 'other-window' });
                ws.close();
                return null;
            }
            c.role = 'studio';
            c.name = hostName();
            c.claim = claim;
            if (this.studio) {
                this.send(this.studio, { t: 'bye', reason: 'other-window' });
                this.studio.ws.close();
            }
            this.studio = c;
            log('studio', 'Studio window connected');
            clearTimeout(this.studioGrace);
            // What an earlier studio heard no longer counts; this one listens afresh.
            for (const x of this.clients.values()) if (x.call) x.call.awayHeard = false;
        } else if (session) {
            const dj = readSession(session);
            if (dj) { c.role = 'dj'; c.dj = dj; c.name = dj.name; c.color = dj.color; }
        }

        this.clients.set(id, c);
        ws.on('message', (raw, isBinary) => {
            if (isBinary) return;
            let m;
            try { m = JSON.parse(raw); } catch { return; }
            try { this.onMessage(c, m); } catch (e) { log('error', e.message, { from: c.role, msg: m.t === 'cmd' ? m.c : m.t }); this.send(c, { t: 'error', message: e.message }); }
        });
        ws.on('close', () => this.disconnect(c));
        ws.on('error', () => {});

        this.send(c, { t: 'welcome', id, role: c.role, name: c.name, chat: this.isControl(c) ? this.visibleChat(STUDIO_CHAT, true) : this.visibleChat(), pins: this.pins, build: this.build, hall: this.hallVersion ? this.hallVersion() : '' });
        if (this.isControl(c)) this.sendControl(c);
        else this.send(c, { t: 'status', ...this.publicStatus() });
        // The studio answers every call: it needs the call relay too (engine/turn.js).
        if (c.role === 'studio') this.send(c, { t: 'ice', servers: iceServers('studio') });
        if (c.role === 'studio') {
            if (this.resume) {
                const r = this.resume;
                this.resume = null;
                if (r.rec) { this.recorder.start(r.recShow || config.station.name, this.kbps()); this.songsIntoRecording(); }
                if (this.live.on) {
                    this.source.format = this.live.fmt || null;
                    this.source.start();
                    this.systemChat(`${this.live.by} is back on air.`);
                }
                this.send(c, { t: 'resumed', live: this.live.on, rec: !!r.rec });
            }
            this.pushRoster();
            this.send(c, { t: 'encoder', on: this.encoderWanted() });
            if (vm.pending().length) this.send(c, { t: 'vm-process' });
        }
        return c;
    }

    disconnect(c) {
        // Someone on a call lost their connection — a phone switching apps,
        // a train tunnel. Hold their place for a minute; if they come back
        // with their resume token the call carries on where it was.
        if (c.call && c !== this.studio && !c.gone) {
            c.gone = true;
            log('call', `${c.name} lost their connection - holding their place for a minute`);
            clearTimeout(c.graceTimer);
            c.graceTimer = setTimeout(() => this.forget(c), Number(process.env.LT_CALL_GRACE_MS) || 60000);
            this.pushRoster();
            this.pushAll();
            return;
        }
        this.forget(c);
    }

    forget(c) {
        clearTimeout(c.graceTimer);
        if (!this.clients.has(c.id)) return;
        this.clients.delete(c.id);
        if (c.call && c.gone) log('call', `${c.name} did not come back - call ended`);
        this.hall.leave(c);
        if (c === this.studio) {
            this.studio = null;
            log('studio', 'Studio window disconnected');
            // No studio, no music: whatever was playing has stopped.
            for (const src of [...this.playing.keys()]) this.onSong(src, null);
            // Calls are browser-to-browser, so a blip on this socket does
            // not cut anyone's audio. Only if the studio stays gone do the
            // callers get told — there is nobody left to hear them.
            clearTimeout(this.studioGrace);
            this.studioGrace = setTimeout(() => {
                if (this.studio) return;
                this.studioState = {};
                log('studio', 'Studio stayed closed - calls ended');
                for (const x of this.clients.values()) if (x.call) this.endCall(x, 'The studio closed.');
            }, Number(process.env.LT_STUDIO_GRACE_MS) || 15000);
        }
        if (c.call) {
            this.toStudio({ t: 'peer-gone', id: c.id });
            c.call = null;
            this.pushRoster();
        }
        this.pushAll();
    }

    isControl(c) { return c.role === 'studio' || c.role === 'dj'; }

    send(c, obj) {
        if (c && c.ws.readyState === 1) {
            try { c.ws.send(JSON.stringify(obj)); } catch {}
        }
    }

    toStudio(obj) { if (this.studio) this.send(this.studio, obj); }

    each(fn) { for (const c of this.clients.values()) fn(c); }

    /* =========================================================
       STATE OUT
       ========================================================= */

    encoderWanted() { return this.live.on || this.recorder.active; }

    /** The show's MP3 bitrate: its own when it went live with one (the phone app), else the station's. */
    kbps() { return (this.live.fmt && this.live.fmt.bitrate) || config.source.bitrate; }

    saveSession() {
        const st = { at: Date.now(), live: this.live, rec: this.recorder.active, recShow: this.live.show };
        try { fs.writeFileSync(SESSION_FILE, JSON.stringify(st)); } catch {}
    }

    publicStatus() {
        const st = config.station;
        let np = this.studioState.nowPlaying || null;
        if (np && np.id) np = { ...np, art: this.artPath(np.id) };
        return {
            live: this.live.on && this.source.state === 'live',
            dj: this.live.on ? this.live.by : '',
            show: this.live.on ? this.live.show : '',
            since: this.live.since,
            nowPlaying: this.live.on ? np : null,
            autodj: this.autodj,
            // Nobody live and nothing to play: the listener page says the station is offline.
            offAir: !this.live.on && !!(this.offAirNow && this.offAirNow()),
            // The end of a show sent listeners to another station: "Head over to X?" for 15 minutes.
            handoff: !this.live.on && this.handoff && Date.now() - this.handoff.at < 15 * 60e3 ? { name: this.handoff.name, url: this.handoff.url } : null,
            // The booth is part of a live show; during AutoDJ there is nobody to answer.
            callsOpen: !!(config.calls.open && this.studio && this.live.on),
            listeners: this.listenerCount(),
            requests: this.requestMode(),
            // Offered whenever this engine is reachable — live or not.
            voicemail: vm.settings().enabled,
            station: {
                name: st.name, tagline: st.tagline, accent: st.accent, autoAccent: st.autoAccent, look: st.look || 'classic', listenUrl: st.listenUrl,
                chattable: st.chattable || '', hallName: hallName(), tvName: tvName(),
                banner: publicBanner(),
                events: publicEvents(),
                tv: this.tvPublic ? this.tvPublic() : null,
                autodj: autodjMode(config),
                genre: st.genre || '',
                network: listing(config),        // the network directory lists the station only when this says 'public'
                // Off air, listener pages talk to the hosting panel directly.
                panel: config.source.panelApi ? { api: config.source.panelApi, server: config.source.panelServer || 1, requests: !!config.requests.autodj } : null
            },
            emotes: emotes.list(),              // :name: → picture, for chat
            // The last five songs the studio played, while live.
            history: this.live.on ? ((this.studioState.deck && this.studioState.deck.history) || [])
                .filter((h, i) => !(i === 0 && np && h.id === np.id))        // the song on now is not "just played"
                .slice(0, 5)
                .map(h => ({ title: h.title, artist: h.artist, requestedBy: h.requestedBy || '', at: h.at, art: this.artPath(h.id) })) : null,
            onAir: this.people().filter(p => p.state === 'onair').map(p => ({ name: p.name, lane: p.lane, color: p.color })),
            // The latest "we're live" alert for an hour, so an extension that
            // checks in now and then still hears about it.
            skip: this.skipStatus ? this.skipStatus() : { on: false },     // a vote to skip the AutoDJ song
            ping: this.lastPing && Date.now() - this.lastPing.at < 3600e3 ? { id: this.lastPing.id, at: this.lastPing.at, title: this.lastPing.title, body: this.lastPing.body } : null
        };
    }

    controlState() {
        return {
            live: this.live,
            intro: this.intro ? { secs: this.intro.secs, left: Math.max(0, this.intro.until - Date.now()) } : null,
            source: this.source.status(),
            offAir: !this.live.on && !!(this.offAirNow && this.offAirNow()),
            rec: this.recorder.status(),
            studioOnline: !!this.studio,
            people: this.people(),
            passes: listPasses(),
            consoles: [...this.clients.values()].filter(c => this.isControl(c)).map(c => ({ id: c.id, name: c.name, role: c.role })),
            listenersHere: this.pageListeners(),
            voicemail: vm.counts(),
            ports: config.ports,
            listeners: this.listenerCount(),
            config: publicConfig(),
            emotes: emotes.list(),
            studio: this.studioState,
            autodj: this.autodj,
            tvReq: this.tvReq.studioState(),
            hall: { on: config.hall.on !== false, cap: config.hall.cap || 40, count: this.hall.count, screen: config.hall.screen === 'tv' ? 'tv' : 'song', tvLive: !!(this.tvPublic && (this.tvPublic() || {}).live), people: this.hall.list(), bans: this.hall.banList(),
                fx: { mode: 'auto', ...(config.hall.fx || {}) }, fxNow: this.hall.air.fx, tag: this.hall.air.tag, delay: roomDelay(config.hall.delay), dodge: this.hall.dodge.publicState().state, kart: this.hall.kart ? this.hall.kart.publicState().state : '', intro: { on: introSecs() > 0, secs: (config.hall.intro && config.hall.intro.secs) || 8 } },
            alerts: { apps: [...this.clients.values()].filter(x => x.app).length, ntfy: push.ntfySettings().topic, last: this.lastPing || null }
        };
    }

    /**
     * '/art/<id>' once a song is known to have a picture; '' until then.
     * The first ask starts the lookup and pushes again when it lands, so
     * the cover appears a moment after the song does.
     */
    artPath(id) {
        if (!id || !this.art) return '';
        const k = this.art.known(id);
        if (k === undefined) this.art.resolve(id).then((has) => { if (has) this.pushAll(); }).catch(() => {});
        return k ? '/art/' + id : '';
    }

    pageListeners() { return [...this.clients.values()].filter(c => !this.isControl(c)).length; }

    /** The server's own count when the panel reports one; otherwise who is on the page. */
    listenerCount() {
        return typeof this.autodj.listeners === 'number' ? this.autodj.listeners : this.pageListeners();
    }

    /** 'library' when listeners can pick from the music; 'text' when only free text works. */
    requestMode() {
        const r = config.requests;
        if (!r.enabled) return 'off';
        return r.fromLibrary && lib.info().count ? 'library' : 'text';
    }

    sendControl(c) { this.send(c, { t: 'control', state: this.controlState() }); }

    /** What the Hall's stage shows: live, someone talking on air, music playing. */
    hallAir() {
        const live = !!this.live.on;
        this.hall.setAir({
            live,
            talking: live && Date.now() - this.voiceAt < 900,
            // Live: a song the studio announced, or its deck saying it plays (after a blip on the studio's socket
            // the songs are forgotten until the next one starts; the deck's state comes straight back).
            music: live ? this.playing.size > 0 || !!(this.studio && this.studioState && this.studioState.deck && this.studioState.deck.playing)
                : !!(this.autodj && (this.autodj.song || this.autodj.title)),
            screen: config.hall.screen,
            fx: config.hall.fx || {},
            tag: config.hall.tag || hostName(),      // the name on the host's frame (default: the studio's name)
            delay: config.hall.delay,
            intro: this.intro ? { secs: this.intro.secs, until: this.intro.until } : null
        });
    }

    /**
     * The Hall's speaker boxes, while live: the host bottom-left and each caller on air
     * bottom-right (or a voicemail being played), mouths going while they make a sound.
     */
    hallBooth() {
        const n = Date.now(), recent = (at) => n - (at || 0) < 450;
        const live = !!this.live.on;
        const calls = live ? [...this.clients.values()].filter(c => c.call && c.call.lane === 'caller' && c.call.state === 'onair')
            .sort((a, b) => a.call.since - b.call.since)
            .map(c => ({ k: c.id, n: c.name || 'Anonymous', l: c.call.look, talk: !c.muted && recent(this.talkAt.peers.get(String(c.id))) })) : [];
        const vm = live && this.vmOnAir ? { ...this.vmOnAir, talk: recent(this.talkAt.vm) } : null;
        if (this.talkAt.peers.size > 200) this.talkAt.peers.clear();
        this.hall.setBooth({ host: calls.length > 0 && recent(this.talkAt.host), calls, vm });
    }

    /** Just the studio and DJs (the Hall's list changed). */
    pushControl() {
        clearTimeout(this.controlTimer);
        this.controlTimer = setTimeout(() => {
            const ctl = { t: 'control', state: this.controlState() };
            this.each(c => { if (this.isControl(c)) this.send(c, ctl); });
        }, 250);
    }

    /** Push everything to everyone. Cheap: a handful of sockets and small JSON. */
    pushAll() {
        this.hallAir();
        clearTimeout(this.pushTimer);
        this.pushTimer = setTimeout(() => {
            const pub = { t: 'status', ...this.publicStatus() };
            const ctl = { t: 'control', state: this.controlState() };
            this.each(c => this.send(c, this.isControl(c) ? ctl : pub));
            this.pushCallers();
        }, 30);
    }

    people() {
        const list = [...this.clients.values()].filter(c => c.call);
        return list.map(c => ({
            id: c.id, name: c.name, lane: c.call.lane, state: c.call.state,
            color: c.color || LANE_COLORS[c.call.lane], muted: c.muted, selfMuted: !!c.call.selfMuted,
            topic: c.call.topic || '', since: c.call.since, prio: c.call.prio || 0,
            away: !!(c.call.awayPhone || c.call.awayHeard), reconnecting: !!c.gone
        })).sort((a, b) => (b.prio - a.prio) || (a.since - b.since));
    }

    /** The studio needs the roster to route audio. */
    pushRoster() {
        this.toStudio({ t: 'roster', people: this.people() });
    }

    /** Each caller learns their own place and nothing about anyone else. */
    pushCallers() {
        const queue = this.people().filter(p => p.state === 'queued');
        for (const c of this.clients.values()) {
            if (!c.call) continue;
            const pos = queue.findIndex(p => p.id === c.id);
            // ice: the call relay, for when the phone and the studio can't reach each other directly.
            this.send(c, { t: 'call', state: c.call.state, position: pos >= 0 ? pos + 1 : 0, muted: c.muted, lane: c.call.lane, token: c.resumeToken, ice: iceServers(c.id) });
        }
    }

    /* =========================================================
       MESSAGES IN
       ========================================================= */

    onMessage(c, m) {
        switch (m.t) {
            case 'hello':      return this.hello(c, m);
            case 'app':        c.app = true; return;      // a client app that shows each 📣 Ping itself
            case 'chat':       return this.onChat(c, m);
            case 'ignore':     // the listener page's /ignore list, sent when it connects (engine/chat-commands.js)
                c.ignore = new Set((Array.isArray(m.names) ? m.names : []).map(n => String(n).toLowerCase().slice(0, 32)).filter(Boolean).slice(0, IGNORE_MAX));
                return;
            case 'request': return this.onRequest(c, m);
            case 'call':       return this.startCall(c, m);
            case 'hangup':     return c.call && this.endCall(c, 'You hung up.');
            case 'resume': return this.resumeCall(c, m);
            case 'away':
                // The phone says it paused their mic (switched apps, locked the screen).
                return c.call && this.setAway(c, 'awayPhone', !!m.away);
            case 'peer-away': {
                // The studio hears their audio stop — works even when the phone says nothing.
                if (c !== this.studio) return;
                const t = this.clients.get(m.id);
                return t && t.call && this.setAway(t, 'awayHeard', !!m.away);
            }
            case 'self-mute':
                if (c.call) { c.call.selfMuted = !!m.muted; this.pushRoster(); this.pushAll(); }
                return;
            case 'rtc':
                // Participant -> studio, or studio -> participant.
                if (c === this.studio) {
                    const to = this.clients.get(m.to);
                    if (to && to.call) this.send(to, { t: 'rtc', data: m.data });
                } else if (c.call) {
                    this.toStudio({ t: 'rtc', from: c.id, data: m.data });
                }
                return;
            case 'studio-peers': {
                // The studio (re)connected and says which calls it still
                // holds audio for. Everyone else re-dials their audio.
                if (c !== this.studio) return;
                const have = new Set(m.ids || []);
                for (const x of this.clients.values()) if (x.call && !have.has(x.id)) this.send(x, { t: 'rtc-restart' });
                return;
            }
            case 'host-as':
                // The phone studio's own name for this connection ('' = the station's host name).
                if (c !== this.studio) return;
                c.hostAs = cleanName(m.name, '');
                c.name = c.hostAs || hostName();
                return;
            case 'studio-state':
                if (c !== this.studio) return;
                this.studioState = m.state || {};
                if (this.live.on && m.state && m.state.nowPlaying) this.maybeMeta(m.state.nowPlaying);
                return this.pushAll();
            case 'levels':
                if (c !== this.studio) return;
                // Someone talking on air (the same test as the music ducking): the Hall's host talks.
                if (m.l && Number(m.l.voice) > 0.06) { const was = Date.now() - this.voiceAt < 900; this.voiceAt = Date.now(); if (!was) this.hallAir(); }
                if (m.l) {
                    const n = Date.now();
                    if (Number(m.l.host) > 0.06) this.talkAt.host = n;
                    if (Number(m.l.vm) > 0.04) this.talkAt.vm = n;
                    for (const [k, v] of Object.entries(m.l)) if (k.startsWith('peer-') && Number(v) > 0.05) this.talkAt.peers.set(k.slice(5), n);
                    this.hallBooth();
                }
                // Meters for remote consoles, capped at ~8 fps.
                if (Date.now() - this.levelsAt < 120) return;
                this.levelsAt = Date.now();
                return this.each(x => { if (x.role === 'dj') this.send(x, { t: 'levels', l: m.l }); });
            case 'song':
                // The studio's deck (or Tracks) started or stopped something.
                if (c !== this.studio) return;
                return this.onSong(String(m.src || 'deck').slice(0, 10), m.ev === 'start' ? (m.meta || {}) : null);
            case 'log':
                // Things only the studio can see: devices, dead air, clipping.
                if (c !== this.studio) return;
                return log(cleanText(m.kind, 10) || 'studio', cleanText(m.text, 400));
            case 'cmd':
                if (!this.isControl(c)) return this.send(c, { t: 'error', message: 'Not allowed.' });
                return this.command(c, String(m.c || ''), m.a || {});
            default:
                if (typeof m.t === 'string' && m.t.startsWith('hall-tv-')) return void this.tvReq.onMessage(c, m);     // the video channel requests (any page)
                if (typeof m.t === 'string' && m.t.startsWith('hall-') && !this.isControl(c)) return this.hall.on(c, m, c.name);
        }
    }

    hello(c, m) {
        if (!this.isControl(c)) c.name = cleanName(m.name, 'listener');
        // A listener's own name colour, from the palette (co-hosts and the studio keep theirs).
        if (!this.isControl(c) && c.role !== 'cohost' && 'color' in m) {
            c.color = NAME_COLORS.includes(m.color) ? m.color : '';
            // "The usual" (no colour): forget the one remembered for that name; they're back to their own.
            if (!c.color && this.nameColors[c.name]) { delete this.nameColors[c.name]; this.saveColors(); }
        }
        this.hall.renamed(c, c.name, c.color || '');
        if (m.pass) {
            const p = redeemPass(m.pass);
            if (!p) return this.send(c, { t: 'error', message: 'That code has expired or was already used.' });
            c.role = 'cohost';
            c.name = cleanName(m.name || p.name, p.name);
            c.color = LANE_COLORS.cohost;
            this.send(c, { t: 'welcome', id: c.id, role: c.role, name: c.name, chat: this.visibleChat(), pins: this.pins });
            this.systemChat(`${c.name} checked in as a co-host.`);
        }
        this.send(c, { t: 'named', name: c.name, role: c.role });
        this.pushAll();
    }

    startCall(c, m) {
        if (c.call) return;
        if (!this.studio) return this.send(c, { t: 'call', state: 'closed', reason: 'The studio is not open right now.' });
        let lane = 'caller';
        if (c.role === 'dj') lane = 'host';
        else if (c.role === 'cohost') lane = 'cohost';
        else if (!config.calls.open) return this.send(c, { t: 'call', state: 'closed', reason: 'Calls are closed right now.' });
        const waiting = [...this.clients.values()].filter(x => x.call && x.call.lane === 'caller').length;
        if (lane === 'caller' && waiting >= config.calls.maxQueue) {
            return this.send(c, { t: 'call', state: 'closed', reason: 'The line is full. Try again in a bit.' });
        }
        if (m.name && lane === 'caller') c.name = cleanName(m.name, c.name || 'caller');
        c.call = {
            lane,
            // A remote DJ is a host: straight on air. Co-hosts wait backstage
            // (hearing the show) until someone brings them up.
            state: lane === 'host' ? 'onair' : lane === 'cohost' ? 'backstage' : 'queued',
            since: Date.now(),
            topic: cleanText(m.topic, 140),
            prio: lane === 'cohost' ? 1 : 0,
            // Their look for the Hall's speaker box: as they are in the room, or as their page says; none → Anonymous.
            look: this.hall.lookOf(c) || (m.look && typeof m.look === 'object' ? cleanLook(m.look) : null)
        };
        c.muted = false;
        c.resumeToken = crypto.randomBytes(16).toString('hex');
        this.toStudio({ t: 'ice', servers: iceServers('studio') });     // fresh relay passwords for answering it
        log('call', `${c.name || 'Someone'} called in as ${lane === 'caller' ? 'a caller' : lane === 'cohost' ? 'a co-host' : 'a DJ'}`, { topic: c.call.topic });
        this.pushRoster();
        this.pushAll();
    }

    /**
     * Two witnesses to a caller leaving: the phone (fast when it gets the
     * word out) and the studio hearing their audio stop (works when it
     * does not). Either one shows the host "switched away".
     */
    setAway(c, which, away) {
        if (!!c.call[which] === away) return;
        c.call[which] = away;
        // Coming back is certain from either side; clear both.
        if (!away) { c.call.awayPhone = false; c.call.awayHeard = false; }
        log('call', `${c.name} ${away ? 'switched away (mic paused)' : 'is back'}`, { noticed: away ? (which === 'awayPhone' ? 'phone' : 'studio') : undefined });
        this.pushRoster();
        this.pushAll();
    }

    /** From a page that is being hidden, by beacon: token identifies the call. */
    awayByToken(token, away) {
        const c = [...this.clients.values()].find(x => x.call && x.resumeToken && x.resumeToken === String(token || ''));
        if (c) this.setAway(c, 'awayPhone', !!away);
        return !!c;
    }

    /** A voicemail landed in quarantine: the studio cleans it, consoles hear of it. */
    onVoicemail() {
        log('vm', 'A voicemail arrived');
        this.toStudio({ t: 'vm-process' });
        this.pushAll();
    }

    /** A caller came back on a new connection. Move their call onto it. */
    resumeCall(c, m) {
        const old = [...this.clients.values()].find(x => x !== c && x.call && x.resumeToken && x.resumeToken === String(m.token || ''));
        if (!old) return this.send(c, { t: 'call', state: 'ended', reason: 'The call dropped while you were away. You can call again.' });
        if (c.call) return;
        clearTimeout(old.graceTimer);
        log('call', `${old.name} reconnected - call carries on`);
        c.name = old.name;
        c.color = old.color;
        if (old.role === 'cohost') c.role = 'cohost';
        c.call = { ...old.call, awayPhone: false, awayHeard: false };
        c.muted = old.muted;
        c.resumeToken = old.resumeToken;
        // The studio held audio for the old connection; it re-dials on the new one.
        this.clients.delete(old.id);
        if (old.ws && old.ws.readyState === 1) try { old.ws.close(); } catch {}
        this.toStudio({ t: 'peer-gone', id: old.id });
        this.send(c, { t: 'resumed-call' });
        this.pushRoster();
        this.pushAll();
    }

    endCall(c, reason) {
        if (!c.call) return;
        log('call', `${c.name}'s call ended`, { why: reason, lasted: Math.round((Date.now() - c.call.since) / 1000) + 's' });
        c.call = null;
        c.muted = false;
        this.send(c, { t: 'call', state: 'ended', reason });
        this.toStudio({ t: 'peer-gone', id: c.id });
        this.pushRoster();
        this.pushAll();
    }

    /* =========================================================
       COMMANDS — from the studio page or a logged-in DJ
       ========================================================= */

    command(c, cmd, a) {
        const admin = c.role === 'studio';
        if (admin) c.name = c.hostAs || hostName();
        const who = c.name || 'Host';

        // Sound commands belong to the studio.
        if (/^(mix|deck|queue|sfx|fx|input|vm)\./.test(cmd)) {
            if (!this.studio) return this.send(c, { t: 'error', message: 'The studio is not open on the host PC.' });
            return this.toStudio({ t: 'cmd', c: cmd, a, by: who });
        }

        const target = a.id ? this.clients.get(a.id) : null;

        switch (cmd) {
            case 'live.start': {
                if (!this.studio) throw new Error('Open the studio on the host PC first.');
                if (this.intro) break;                                       // already counting down
                // The show's entrance: a countdown first (the desk appears in the room), live at zero.
                const secs = introSecs();
                if (secs && !this.live.on && !a.now) {
                    const by = cleanName(a.dj || who, who);
                    this.intro = { secs, until: Date.now() + secs * 1000, by };
                    this.introTimer = setTimeout(() => {
                        this.intro = null;
                        if (!this.studio) { log('live', 'Countdown over, but the studio closed - not going live'); this.hallAir(); this.pushAll(); return; }
                        try { this.command(c, 'live.start', { ...a, dj: by, now: true }); } catch (e) { log('live', 'Could not go live after the countdown: ' + e.message); }
                    }, secs * 1000);
                    log('live', `Countdown to live: ${secs} s - ${by}`);
                    this.hallAir();
                    this.pushAll();
                    break;
                }
                this.live = { on: true, by: cleanName(a.dj || who, who), since: Date.now(), show: cleanText(a.show, 80) };
                this.handoff = null;
                // A studio that encodes its own way (the phone app: 96 kbps mono) says so; the
                // stream's headers and the recording's clock must match what it sends.
                if ([64, 96, 128, 160, 192].includes(Number(a.kbps))) this.live.fmt = { bitrate: Number(a.kbps), channels: Number(a.channels) === 1 ? 1 : 2 };
                this.source.format = this.live.fmt || null;
                this.source.start();
                // Every show is recorded, from its first second.
                if (!this.recorder.active) this.recorder.start(this.live.show || config.station.name, this.kbps());
                this.songsIntoRecording();
                this.toStudio({ t: 'encoder', on: true });
                this.systemChat(`${this.live.by} is live${this.live.show ? ' — ' + this.live.show : ''}.`);
                log('live', `GO LIVE - ${this.live.by}${this.live.show ? ' - ' + this.live.show : ''}`, { recording: this.recorder.status().file });
                this.saveSession();
                this.onStation('live', this.live);
                break;
            }
            case 'live.cancel':
            case 'live.stop':
                if (this.intro) {
                    // During the countdown: nothing went out yet, so just don't.
                    clearTimeout(this.introTimer); this.intro = null;
                    log('live', 'Countdown cancelled', { by: who });
                    this.hallAir(); this.pushAll();
                    break;
                }
                if (cmd === 'live.cancel') break;
                this.live = { on: false, by: '', since: 0, show: '' };
                // Hand-off: the show ends by pointing listeners at another station (picked from the network).
                this.handoff = a.handoff && cleanOrigin(a.handoff.url) ? { name: cleanText(a.handoff.name, 60) || cleanOrigin(a.handoff.url), url: cleanOrigin(a.handoff.url), at: Date.now() } : null;
                // The station's own AutoDJ carries on over the same connection (engine/autodj.js).
                if (!(this.keepSource && this.keepSource())) this.source.stop();
                this.source.format = null;
                // …and ends with it.
                this.recorder.stop();
                this.toStudio({ t: 'encoder', on: this.encoderWanted() });
                this.systemChat(this.handoff ? `That's the show. Head over to ${this.handoff.name}: ${this.handoff.url}` : 'Back to AutoDJ.');
                log('live', 'END SHOW - back to AutoDJ', { by: who });
                this.saveSession();
                this.onStation('offline', {});
                break;
            case 'rec.start':
                this.recorder.start(a.show || this.live.show || config.station.name, this.kbps());
                this.toStudio({ t: 'encoder', on: true });
                this.saveSession();
                break;
            case 'rec.stop':
                this.recorder.stop();
                this.toStudio({ t: 'encoder', on: this.encoderWanted() });
                this.saveSession();
                break;
            case 'rec.mark':
                this.recorder.mark(a.label || `Clip (${who})`);
                break;
            case 'meta.set':
                this.source.updateMeta(cleanText(a.song, 120));
                break;

            /* ---- people ---- */
            case 'calls.open':
                config.calls.open = !!a.open; save();
                if (!a.open) {
                    for (const x of this.clients.values()) if (x.call && x.call.lane === 'caller' && x.call.state === 'queued') this.endCall(x, 'Calls are closed for now.');
                }
                break;
            case 'call.state': {
                if (!target || !target.call) return;
                const st = String(a.state);
                if (!['queued', 'screen', 'onair', 'backstage'].includes(st)) return;
                if (st === 'onair' && target.call.lane === 'caller' && a.swap) {
                    // "Swap in": this caller replaces whoever is on air now.
                    // Plain "On air" adds them, so callers can talk to each
                    // other and the hosts. Co-hosts are never bumped.
                    for (const x of this.clients.values()) {
                        if (x !== target && x.call && x.call.lane === 'caller' && x.call.state === 'onair') x.call.state = 'queued';
                    }
                }
                if (st === 'screen') {
                    for (const x of this.clients.values()) {
                        if (x !== target && x.call && x.call.state === 'screen') x.call.state = x.call.lane === 'caller' ? 'queued' : 'backstage';
                    }
                }
                target.call.state = st;
                log('call', `${target.name} -> ${{ onair: 'on air', screen: 'screening', backstage: 'backstage', queued: 'back in the queue' }[st]}`, { by: who });
                break;
            }
            case 'call.front':
                if (target && target.call) target.call.prio = Date.now();
                break;
            case 'call.promote':
                // Upgrade a caller to the co-host lane on the spot.
                if (target && target.call) {
                    target.call.lane = 'cohost';
                    target.role = target.role === 'dj' ? 'dj' : 'cohost';
                    target.color = LANE_COLORS.cohost;
                    if (target.call.state === 'queued') target.call.state = 'backstage';
                    log('call', `${target.name} is now a co-host (${target.call.state})`, { by: who });
                }
                break;
            case 'call.mute':
                if (target && target.call) { target.muted = !!a.muted; log('call', `${target.name} ${target.muted ? 'muted' : 'unmuted'} by the host`); }
                break;
            case 'call.drop':
                if (target) this.endCall(target, 'The host ended the call.');
                break;
            case 'pass.create': {
                const p = createPass({ name: a.name, hours: Number(a.hours) || 6, uses: Number(a.uses) || 1 });
                this.send(c, { t: 'pass', pass: p });
                break;
            }
            case 'pass.revoke':
                revokePass(String(a.code));
                break;

            /* ---- chat moderation ---- */
            case 'chat.hide': {
                const msg = this.chat.find(x => x.id === a.mid);
                if (msg) { msg.hidden = true; this.saveChat(); this.each(x => this.send(x, { t: 'chat-hide', id: msg.id })); }
                return;
            }
            case 'tv.set': {
                // The video stream: switched on, which channel, how to find the show, or by hand.
                const t = config.tv = config.tv || {};
                if ('on' in a) t.on = !!a.on;
                if (typeof a.channel === 'string') t.channel = cleanText(a.channel, 120);
                if (typeof a.match === 'string') t.match = cleanText(a.match, 80);
                if (['auto', 'live', 'off'].includes(a.mode)) t.mode = a.mode;
                if (typeof a.url === 'string') t.url = cleanText(a.url, 300);
                save();
                log('tv', `TV ${t.on ? t.mode : 'off'} by ${who}${t.mode === 'live' ? ' ' + t.url : ''}`);
                this.onStation('tv', {});
                break;
            }
            case 'banner.set': {
                // Host and guest DJs alike: one message per item, shown in turn.
                const b = config.banner = config.banner || {};
                if (Array.isArray(a.items)) b.items = a.items.map(x => cleanText(x, 140)).filter(Boolean).slice(0, 10);
                if ('on' in a) b.on = !!a.on;
                if (['amber', 'red', 'green', 'cyan', 'pink', 'white', 'rainbow'].includes(a.color)) b.color = a.color;
                if (['slow', 'normal', 'fast'].includes(a.speed)) b.speed = a.speed;
                if (['block', 'thin', 'round', 'serif', 'typewriter', 'fun'].includes(a.font)) b.font = a.font;
                if (['none', 'laser', 'sparkle', 'fire', 'warp'].includes(a.effect)) b.effect = a.effect;
                if ('caps' in a) b.caps = !!a.caps;
                b.by = who; b.at = Date.now();
                save();
                log('banner', `BANNER ${b.on ? 'on' : 'off'} by ${who}: ${(b.items || []).join(' | ')}`);
                this.onStation('config', {});           // the listener site gets it too
                break;
            }
            case 'events.set': {
                // Current Events: links to projects and threads (host and guest DJs alike, as the banner).
                const e = config.events = config.events || {};
                if (Array.isArray(a.items)) e.items = a.items.map(cleanEvent).filter(Boolean).slice(0, 20);
                e.by = who; e.at = Date.now();
                save();
                log('events', `CURRENT EVENTS by ${who}: ${(e.items || []).map(x => x.title).join(' | ') || '(none)'}`);
                this.onStation('config', {});           // the listener site gets them too
                break;
            }
            case 'hall.set': {
                const h = config.hall;
                if ('on' in a) h.on = !!a.on;
                if ('cap' in a) h.cap = Math.max(2, Math.min(100, Math.round(Number(a.cap)) || 40));
                if ('screen' in a) h.screen = a.screen === 'tv' ? 'tv' : 'song';
                if ('tag' in a) h.tag = String(a.tag || '').replace(/\s+/g, ' ').trim().slice(0, 40);
                if ('delay' in a) h.delay = roomDelay(a.delay);
                if (a.intro && typeof a.intro === 'object') h.intro = { on: !!a.intro.on, secs: Math.max(3, Math.min(30, Math.round(Number(a.intro.secs)) || 8)) };
                if (a.fx && typeof a.fx === 'object') {
                    // The stage effects: how wild (a mode), which ones, and whether listeners get bursts.
                    const fx = h.fx = { ...(h.fx || {}) };
                    if (a.fx.mode === 'auto' || a.fx.mode in FX_MODES) fx.mode = a.fx.mode;
                    for (const k of [...FX, 'crowd']) if (k in a.fx) fx[k] = !!a.fx[k];
                }
                save();
                this.hallAir();
                if (h.on === false) this.hall.closeAll(`The host closed ${hallName()} for now.`);
                log('hall', `${hallName()} is ${h.on === false ? 'closed' : 'open'} (up to ${h.cap || 40}) - by ${who}`);
                break;
            }
            case 'hall.kart': {
                // Super Nice Kart: the station's own lobby (everyone in the room invited; `laps` laps; it starts by itself), or closing it.
                if (!this.hall.kart) throw new Error('Kart racing isn’t ready in this engine yet.');
                if (a.on) {
                    if (config.hall.on === false) throw new Error(`${hallName()} is closed.`);
                    const why = this.hall.kart.station(a.laps, a.track);
                    if (why) throw new Error(why);
                    log('hall', `Kart race - by ${who}`);
                } else this.hall.kart.closeStation();
                this.pushControl();
                break;
            }
            case 'hall.dodgeball': {
                // The arena game: the host starts it (everyone in the room is asked to play) or ends it.
                if (a.on) {
                    if (config.hall.on === false) throw new Error(`${hallName()} is closed.`);
                    const why = this.hall.dodge.start();
                    if (why) throw new Error(why);
                    log('hall', `Dodgeball - by ${who}`);
                } else this.hall.dodge.stop();
                this.pushControl();
                break;
            }
            case 'tvreq.set': this.tvReq.set(a); log('tv', `${tvName()} requests ${this.tvReq.settings.on ? 'on' : 'off'} (up to ${Math.round(this.tvReq.settings.maxSec / 60)} min, ${this.tvReq.settings.perPerson} each) - by ${who}`); break;
            case 'tvreq.play': { const it = this.tvReq.play(String(a.id || '')); log('tv', `Request played: ${it.title} - by ${who}`); break; }
            case 'tvreq.remove': this.tvReq.remove(String(a.id || '')); break;
            case 'tvreq.skip': this.tvReq.skip(); break;
            case 'tvreq.add':
                // (Looked up first: an answer comes back as an error if it can't play.)
                this.tvReq.add(String(a.url || ''), who).then((it) => log('tv', `On ${tvName()}: ${it.title}${it.live ? ' (live)' : ''} - by ${who}`), (e) => this.send(c, { t: 'error', message: e.message }));
                break;
            case 'hall.cam': {
                // The 2.5D camera: everyone's view goes to the stage (or out into space) for a few seconds.
                if (this.hall.cam(String(a.shot || ''))) log('hall', `Camera: ${a.shot} - by ${who}`);
                break;
            }
            case 'hall.fx': {
                // A burst of an effect, now, for everyone in the room.
                if (this.hall.burst(String(a.k || ''))) log('hall', `Stage effect: ${a.k} - by ${who}`);
                break;
            }
            case 'hall.kick': {
                const n = this.hall.kick(String(a.h || ''));
                if (n) log('hall', `${n} was asked to leave ${hallName()} - by ${who}`);
                return this.pushControl();
            }
            case 'hall.ban': {
                const hours = Math.max(1, Math.min(24 * 30, Number(a.hours) || 24));
                const n = this.hall.ban(String(a.h || ''), hours);
                if (n) log('hall', `${n} was banned from ${hallName()} for ${hours} h - by ${who}`);
                return this.pushControl();
            }
            case 'hall.unban':
                this.hall.unban(String(a.a || ''));
                return this.pushControl();
            case 'chat.share': {
                // History read back from the day files (`old`) is the studio's until the host has looked it over:
                // this lets listeners have it too, from `since` (ms) on — whatever the host hid stays hidden.
                const since = Number(a.since) || 0;
                let n = 0;
                for (const m of this.chat) if (m.old && m.ts >= since) { delete m.old; if (!m.hidden) n++; }
                this.saveChat();
                log('chat', `Older chat shown to listeners: ${n} messages - by ${who}`);
                return this.send(c, { t: 'notice', text: n ? `${n} older messages now show for listeners (they see them when they next open the page).` : 'Nothing older to share.' });
            }
            case 'chat.slow':
                config.chat.slowModeSec = Math.max(0, Math.min(300, Number(a.sec) || 0)); save();
                this.systemChat(config.chat.slowModeSec ? `Slow mode: one message every ${config.chat.slowModeSec}s.` : 'Slow mode off.');
                break;
            case 'chat.pin': {
                // Pin something said in chat. (No message: clear them all.)
                if (!a.mid) { this.pins = []; return this.pushPins(); }
                const m = this.chat.find(x => x.id === a.mid);
                if (!m) throw new Error('That message is gone.');
                return this.addPin(m.name, m.text);
            }
            case 'push.send': {
                // Alerts are sent by hand, every time: the host decides when people get pinged.
                const st = config.station;
                const title = cleanText(a.title, 80) || `${st.name || 'The station'} is live`;
                const body = cleanText(a.body, 200) || `${who} is on air now — tap to listen.`;
                const url = /^https?:\/\//.test(config.alerts && config.alerts.url || '') ? config.alerts.url : (/^https?:\/\//.test(st.url || '') ? st.url : '');
                push.ping({ title, body, url }).then((r) => {
                    this.lastPing = { id: crypto.randomBytes(5).toString('hex'), title, body, url, by: who, ...r };
                    this.send(c, { t: 'notice', text: r.ntfy ? 'Ping sent to ntfy.'
                        : r.ntfy === false ? `Ping sent, but ntfy failed: ${r.ntfyError}`
                        : 'Ping sent. Set an ntfy topic (Settings → Alerts) so people get it on their phones.' });
                    this.pushAll();
                }).catch((e) => this.send(c, { t: 'error', message: e.message }));
                return;
            }
            case 'chat.pinAdd':
                return this.addPin(cleanText(a.name, 32) || who, a.text);
            case 'chat.pinEdit': {
                const p = this.pins.find(x => x.id === a.pid);
                if (!p) throw new Error('That pin is gone.');
                const text = cleanText(a.text, PIN_LEN);
                if (!text) throw new Error('A pin needs some text.');
                p.text = text;
                if ('name' in a) p.name = cleanName(a.name, '');
                p.edited = Date.now();
                return this.pushPins();
            }
            case 'chat.unpin':
                this.pins = a.pid ? this.pins.filter(x => x.id !== a.pid) : [];
                return this.pushPins();
            case 'chat.pinMove': {
                const i = this.pins.findIndex(x => x.id === a.pid), j = i + (Number(a.dir) < 0 ? -1 : 1);
                if (i < 0 || j < 0 || j >= this.pins.length) return;
                const tmp = this.pins[i]; this.pins[i] = this.pins[j]; this.pins[j] = tmp;
                return this.pushPins();
            }

            /* ---- station settings (studio only for the source) ---- */
            case 'station.update':
                if (a.station) Object.assign(config.station, pick(a.station, ['name', 'tagline', 'url', 'genre', 'listenUrl', 'accent', 'autoAccent', 'hostName', 'chattable', 'hallName', 'tvName', 'look']));
                if (!LOOKS.some(l => l.id === config.station.look)) config.station.look = 'classic';
                if (a.chat && a.chat.toChattable) {
                    const t = a.chat.toChattable;
                    config.chat.toChattable = config.chat.toChattable || { on: false, everySec: 60 };
                    if ('on' in t) config.chat.toChattable.on = !!t.on;
                }
                if (a.alerts) {
                    const v = a.alerts;
                    config.alerts = config.alerts || {};
                    if ('ntfyTopic' in v) config.alerts.ntfyTopic = String(v.ntfyTopic || '').trim().replace(/^https?:\/\/[^/]+\//, '').slice(0, 64);
                    if ('ntfyServer' in v) config.alerts.ntfyServer = /^https?:\/\/[^\s]+$/.test(String(v.ntfyServer || '').trim()) ? String(v.ntfyServer).trim().replace(/\/+$/, '') : 'https://ntfy.sh';
                    if ('url' in v) config.alerts.url = /^https?:\/\/[^\s]+$/.test(String(v.url || '').trim()) ? String(v.url).trim() : '';
                }
                if (a.voicemail) {
                    const v = a.voicemail;
                    if ('enabled' in v) config.voicemail.enabled = !!v.enabled;
                    if ('perHour' in v) config.voicemail.perHour = Math.max(1, Math.min(30, Number(v.perHour) || 3));
                }
                if (a.network && typeof a.network === 'object') {
                    config.network = config.network || { listing: 'private', directory: '' };
                    if (['public', 'unlisted', 'private'].includes(a.network.listing)) config.network.listing = a.network.listing;
                    if ('directory' in a.network) {
                        const d = cleanOrigin(a.network.directory);
                        // Another directory is another board: the old board's key is no use there.
                        if (d !== config.network.directory) { delete config.network.boardKey; delete config.network.boardAt; }
                        config.network.directory = d;
                    }
                    if (this.onNetwork) this.onNetwork();
                }
                if (a.autodj && ['auto', 'station', 'panel'].includes(a.autodj.play)) config.autodj = { ...(config.autodj || {}), play: a.autodj.play };
                if (a.skips && 'on' in a.skips) config.skips.on = !!a.skips.on;
                if (a.skips && a.skips.silence && typeof a.skips.silence === 'object') {
                    const s = config.skips.silence = config.skips.silence || {};
                    if ('on' in a.skips.silence) s.on = !!a.skips.silence.on;
                    if ('seconds' in a.skips.silence) s.seconds = Math.max(5, Math.min(60, Math.round(Number(a.skips.silence.seconds)) || 11));
                }
                if (a.requests) {
                    const q = a.requests;
                    if ('enabled' in q) config.requests.enabled = !!q.enabled;
                    if ('fromLibrary' in q) config.requests.fromLibrary = !!q.fromLibrary;
                    if ('freeText' in q) config.requests.freeText = !!q.freeText;
                    if ('autodj' in q) config.requests.autodj = !!q.autodj;
                    if ('maxPerListener' in q) config.requests.maxPerListener = Math.max(1, Math.min(10, Number(q.maxPerListener) || 3));
                }
                if (a.source) {
                    if (!admin) throw new Error('Server settings can only be changed at the host PC.');
                    const s = pick(a.source, ['type', 'host', 'port', 'mount', 'sid', 'user', 'password', 'bitrate', 'public', 'panelApi', 'panelServer', 'panelUser', 'panelPassword']);
                    if (s.password === '') delete s.password;      // blank means "keep"
                    if (s.panelPassword === '') delete s.panelPassword;
                    if ('host' in s || 'port' in s || 'type' in s || 'user' in s || 'password' in s) {
                        config.source.sourcePort = null; config.source.loginStyle = null;
                    }
                    Object.assign(config.source, s);
                    config.source.port = Number(config.source.port) || 8000;
                    config.source.bitrate = [64, 96, 128, 192, 256, 320].includes(Number(config.source.bitrate)) ? Number(config.source.bitrate) : 128;
                }
                save();
                this.onStation('config', {});
                break;
            default:
                return this.onStation('cmd', { c, cmd, a });
        }
        this.pushRoster();
        this.pushAll();
    }

    /* =========================================================
       REQUESTS
       A song from the station's own library goes straight to the
       bottom of the queue. Anything else becomes a slot in the
       queue that the host can fill with an upload or a link.
       Either way the room sees the request in chat.
       ========================================================= */

    onRequest(c, m) {
        const r = config.requests;
        if (!r.enabled) return this.send(c, { t: 'error', message: 'Requests are closed right now.' });
        if (!c.name && !this.isControl(c)) return this.send(c, { t: 'error', message: 'Pick a name first.' });
        if (!this.studio) return this.send(c, { t: 'error', message: 'The studio is closed — try again during a show.' });
        const queue = (this.studioState.deck && this.studioState.deck.queue) || [];
        const mine = queue.filter(q => q.requestedBy === c.name).length;
        if (!this.isControl(c) && mine >= r.maxPerListener) {
            return this.send(c, { t: 'error', message: `You already have ${mine} requests waiting. Let those play first.` });
        }
        const note = cleanText(m.note, 120);
        const reqId = crypto.randomBytes(5).toString('hex');
        const by = c.name || 'Host';

        if (m.id) {
            const t = lib.track(String(m.id));
            if (!t || !r.fromLibrary) return this.send(c, { t: 'error', message: 'That song is not in the library.' });
            const playing = this.studioState.deck && this.studioState.deck.track;
            if (playing && playing.id === t.id) {
                return this.send(c, { t: 'error', message: 'That one is playing right now.' });
            }
            if (queue.some(q => q.id === t.id)) {
                // Already waiting: asking for it again moves it to the top.
                this.onChat(c, { text: `🎵 ${[t.artist, t.title].filter(Boolean).join(' — ')} (moved to the top)${note ? ' — ' + note : ''}` }, 'request',
                    { req: { reqId, id: t.id, queued: true } });
                this.toStudio({ t: 'cmd', c: 'queue.bump', a: { id: t.id, by, reqId }, by });
                return this.send(c, { t: 'requested', queued: true, title: t.title, bumped: true });
            }
            this.onChat(c, { text: `🎵 ${[t.artist, t.title].filter(Boolean).join(' — ')} (queued)${note ? ' — ' + note : ''}` }, 'request',
                { req: { reqId, id: t.id, queued: true } });
            this.toStudio({ t: 'cmd', c: 'queue.request', a: { id: t.id, by, reqId }, by });
            return this.send(c, { t: 'requested', queued: true, title: t.title });
        }

        if (!r.freeText) return this.send(c, { t: 'error', message: 'Pick a song from the station library.' });
        const song = cleanText(m.song, 120);
        if (!song) return;
        this.onChat(c, { text: `🎵 ${song} (asked for)${note ? ' — ' + note : ''}` }, 'request',
            { req: { reqId, slot: true, song } });
        this.toStudio({ t: 'cmd', c: 'queue.requestSlot', a: { text: song + (note ? ' — ' + note : ''), by, reqId }, by });
        this.send(c, { t: 'requested', queued: false, title: song });
    }

    /* =========================================================
       CHAT
       ========================================================= */

    /** The chat someone joining sees: a console gets more, and the lines read back from the day files (`old`). */
    visibleChat(n = PAGE_CHAT, console = false) { return this.chat.filter(m => !m.hidden && (console || !m.old)).slice(-n); }
    /** A listener's colour: the one they picked last time, or their own from their name. */
    colorFor(name) { return this.nameColors[name] || autoColor(name); }
    saveColors() {
        const tmp = COLORS_FILE + '.tmp';
        fs.promises.writeFile(tmp, JSON.stringify(this.nameColors)).then(() => fs.promises.rename(tmp, COLORS_FILE)).catch(() => {});
    }
    /** The chat on disk, a moment after it changes (so a restart doesn't lose it). */
    saveChat() {
        if (this.chatSaveT) return;
        this.chatSaveT = setTimeout(() => {
            this.chatSaveT = null;
            const tmp = CHAT_FILE + '.tmp';
            fs.promises.writeFile(tmp, JSON.stringify(this.chat)).then(() => fs.promises.rename(tmp, CHAT_FILE)).catch(() => {});
        }, 2000);
        if (this.chatSaveT.unref) this.chatSaveT.unref();
    }

    onChat(c, m, as, extra) {
        const text = cleanText(m.text, config.chat.maxLen);
        if (!text) return;
        const now = Date.now();
        if (!this.isControl(c)) {
            if (!c.name) return this.send(c, { t: 'error', message: 'Pick a name first.' });
            if (!extra && text[0] === '/' && chatCommand(this, c, text)) return;  // /nick, /afk… (engine/chat-commands.js)
            if (c.afk) this.setAfk(c, null);                                      // said something: back
            const slow = config.chat.slowModeSec * 1000;
            if (slow && now - c.lastChat < slow) return this.send(c, { t: 'error', message: `Slow mode is on — wait ${Math.ceil((slow - (now - c.lastChat)) / 1000)}s.` });
            c.chatTimes = c.chatTimes.filter(t => now - t < 10000);
            if (c.chatTimes.length >= 5) return this.send(c, { t: 'error', message: 'Easy — a few seconds between messages.' });
            c.chatTimes.push(now);
        }
        c.lastChat = now;
        const role = as || (c.role === 'studio' ? 'host' : c.role === 'dj' ? 'host' : c.call ? c.call.lane : c.role);
        const name = c.role === 'studio' ? c.hostAs || hostName() : c.name || 'Host';
        const hid = this.hall.idOf(c);         // said in the Hall: the bubble comes out of their character
        if (c.color && role === 'listener' && this.nameColors[name] !== c.color) { this.nameColors[name] = c.color; this.saveColors(); }
        this.addChat({ name, role, color: c.color || LANE_COLORS[role] || this.colorFor(name), text, ...(hid ? { hid } : {}), ...(extra || {}) });
        // Mentioned someone who's away: you hear so (only you).
        const away = [];
        this.each(x => { if (x !== c && x.afk && x.name) away.push({ name: x.name, afk: x.afk }); });
        for (const p of mentionedAway(text, away).slice(0, 3)) {
            const mins = Math.round((now - p.afk.at) / 60000);
            this.tell(c, `💤 ${p.name} is away${p.afk.why ? ': ' + p.afk.why : ''} (${mins < 1 ? 'just now' : mins + ' min'}).`);
        }
    }

    /** A line from c (a /me, a /roll): extra marks it. */
    say(c, text, extra) { this.onChat(c, { text }, undefined, extra); }
    /** /np */
    nowPlayingLine() {
        const np = this.live.on ? this.studioState.nowPlaying : null;
        if (np && (np.title || np.artist)) {
            return '🎵 Now playing: ' + [np.artist, np.title].filter(Boolean).join(' — ') + (np.requestedBy ? ` (requested by ${np.requestedBy})` : '') + (this.live.by ? ` · live with ${this.live.by}` : '');
        }
        const s = this.autodj && (this.autodj.song || this.autodj.title);
        return s ? `🎵 Now playing: ${s} (AutoDJ)` : 'Nothing’s playing right now.';
    }
    /** /who */
    whoLine() {
        const names = new Set();
        this.each(x => { if (!this.isControl(x) && x.name) names.add(x.name + (x.afk ? ' 💤' : '')); });
        const room = this.hall.list().map(p => p.n), list = (a) => a.slice(0, 20).join(', ') + (a.length > 20 ? ` +${a.length - 20} more` : '');
        return `👥 ${this.listenerCount()} listening` + (names.size ? ` · in chat: ${list([...names])}` : '') + (room.length ? ` · in ${hallName()}: ${list(room)}` : '');
    }
    /** /ignore: whose lines c doesn't get (their page keeps the list and sends it back when it connects: 'ignore'). */
    setIgnore(c, names) {
        c.ignore = new Set(names.map(n => String(n).toLowerCase()).slice(0, IGNORE_MAX));
        this.send(c, { t: 'ignore', names: [...c.ignore] });
    }
    /** What the station calls the Hall (station.hallName). */
    roomName() { return hallName(); }

    /** /wave, /dance…: in the Hall, if they're there. */
    roomEmote(c, e) {
        if (!this.hall.idOf(c)) return false;
        this.hall.on(c, { t: 'hall-emote', e }, c.name);
        return true;
    }
    /** Idle in the Hall for AUTO_AFK_MS: the away flag goes up by itself. */
    autoAway() {
        const now = Date.now();
        for (const [c, p] of this.hall.people) {
            if (c.afk || this.isControl(c) || now - Math.max(p.activeAt || now, c.lastChat || 0) < AUTO_AFK_MS) continue;
            this.setAfk(c, { why: 'idle', at: now, auto: true });
        }
    }

    /** A chat line only c sees (not kept): replies to chat commands. */
    tell(c, text) {
        this.send(c, { t: 'chat', msg: { id: crypto.randomBytes(6).toString('hex'), ts: Date.now(), name: '', role: 'system', text, mine: true } });
    }
    /** /nick: a listener's new name (their page keeps it: 'named'). Returns false when it won't do, 'same' when it's theirs already. */
    rename(c, raw) {
        const name = cleanName(raw, '');
        if (!name || /^(host|studio|system)$/i.test(name)) return false;
        if (name === c.name) return 'same';
        const old = c.name;
        c.name = name;
        this.hall.renamed(c, name, c.color || '');
        this.send(c, { t: 'named', name, role: c.role, nick: true });
        if (c.call) this.pushRoster();
        this.systemChat(`${old} is now known as ${name}.`);
        return true;
    }
    /** /afk (afk: { why, at }) or back (null): the flag over them in the Hall. */
    setAfk(c, afk) {
        if (!afk && !c.afk) return;
        c.afk = afk;
        this.hall.setAfk(c, afk);
        if (!afk) this.tell(c, 'Welcome back!');
    }

    /** A heads-up for the host and DJs only — never the public chat. */
    systemToConsoles(text) {
        this.each(x => { if (this.isControl(x)) this.send(x, { t: 'notice', text }); });
    }

    systemChat(text) { this.addChat({ name: '', role: 'system', color: '', text }); }

    /* What plays while live goes into the show recording's notes. */
    onSong(src, meta) {
        // A voicemail on the deck: whose it is, for the Hall's speaker box.
        if (src === 'deck') {
            const v = meta && meta.kind === 'voicemail' && meta.vmId ? vm.get(String(meta.vmId)) : null;
            this.vmOnAir = meta && meta.kind === 'voicemail' ? { n: (v && v.name) || 'Anonymous', l: (v && v.look) || null } : null;
            this.hallBooth();
        }
        if (meta) {
            this.playing.set(src, meta);
            log('song', `${meta.kind === 'voicemail' ? 'Voicemail' : meta.kind === 'tracks' ? 'Tracks' : '♪'} ${meta.title || ''}${meta.artist && meta.kind !== 'tracks' ? ' — ' + meta.artist : ''}${meta.requestedBy ? ` (requested by ${meta.requestedBy})` : ''}`);
            if (this.live.on) this.recorder.songStart(src, meta);
        } else {
            this.playing.delete(src);
            this.recorder.songEnd(src);
        }
    }

    /** A recording just began (going live, or a resume): note what is already playing. */
    songsIntoRecording() {
        if (!this.live.on) return;
        for (const [src, meta] of this.playing) this.recorder.songStart(src, { ...meta, continued: true });
    }

    addPin(name, raw) {
        const text = cleanText(raw, PIN_LEN);
        if (!text) throw new Error('A pin needs some text.');
        if (this.pins.length >= MAX_PINS) throw new Error(`Up to ${MAX_PINS} pins - unpin one first.`);
        this.pins.push({ id: crypto.randomBytes(5).toString('hex'), name: cleanName(name, ''), text, at: Date.now() });
        this.pushPins();
    }

    pushPins() {
        try { fs.writeFileSync(PINS_FILE, JSON.stringify(this.pins, null, 1)); } catch {}
        // `chat-pin` keeps listener pages from before multi-pin showing the first one.
        this.each(x => { this.send(x, { t: 'chat-pins', pins: this.pins }); this.send(x, { t: 'chat-pin', msg: this.pins[0] || null }); });
    }

    addChat(msg) {
        msg.id = crypto.randomBytes(6).toString('hex');
        msg.ts = Date.now();
        this.chat.push(msg);
        logChat(msg);
        if (this.chat.length > HISTORY) this.chat.shift();
        this.saveChat();
        const who = String(msg.name || '').toLowerCase();
        this.each(x => { if (!(who && x.ignore && x.ignore.has(who))) this.send(x, { t: 'chat', msg }); });     // (not to anyone who /ignored them)
        if (msg.role !== 'system') this.hall.said(msg.text);      // ayy lmao (engine/hall-ayy.js)
    }

    /* =========================================================
       METADATA
       ========================================================= */

    maybeMeta(np) {
        const text = [np.artist, np.title].filter(Boolean).join(' - ');
        if (text && text !== this.lastMeta) {
            this.lastMeta = text;
            this.source.updateMeta(text);
        }
    }
}

function hostName() { return config.station.hostName || 'Host'; }

function pick(obj, keys) {
    const out = {};
    for (const k of keys) if (obj[k] !== undefined) out[k] = typeof obj[k] === 'string' ? obj[k].trim().slice(0, 300) : obj[k];
    return out;
}
