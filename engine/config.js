/* =============================================================
   CONFIG
   Everything the station knows about itself lives in one JSON
   file under data/. The source password lives here too, and
   nowhere else: it is never sent to a browser, not even the
   studio. The console only ever learns whether one is set.
   ============================================================= */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DATA = process.env.LT_DATA || path.join(ROOT, 'data');

for (const d of ['', 'recordings', 'sfx', 'files', 'playlists']) {
    fs.mkdirSync(path.join(DATA, d), { recursive: true });
}

const FILE = path.join(DATA, 'config.json');

const DEFAULTS = {
    station: {
        name: 'My Station',
        hostName: 'Host',        // how the studio appears in chat and on the live light
        tagline: '',
        url: '',
        genre: 'Various',
        // What listeners play. The engine never serves the stream
        // itself; the broadcast server (and its bandwidth) does.
        listenUrl: '',
        // Chattable room listeners use while nobody is live (optional; a room name on chattable.net).
        chattable: '',
        // The Hall's name: the room listeners walk around in (engine/hall.js).
        hallName: 'The Hall',
        // The video channel's name (engine/tv.js); empty: the station's name + " TV".
        tvName: '',
        accent: '#ff3d6e',       // live light
        autoAccent: '#4ecdff',   // AutoDJ light
        // The listener page's look (engine/setup.js LOOKS): classic | teletext | msdos | win95 | amber | comic.
        look: 'classic'
    },
    // The studio's first-run page (web/js/first-run.js) shows until it is finished or skipped.
    setup: { done: false, at: 0 },
    // Where listeners find the station: own (the engine's listener page), existing
    // (the creator's own site, station.url, with a link or an embed), neocities (publish.neocities).
    site: { mode: 'own' },
    // The network of stations: public (listed), unlisted (by link only), private (never contacts the
    // directory). directory: the network directory's address (engine/network.js, directory/server.mjs).
    network: { listing: 'private', directory: '' },
    updates: { auto: false },
    source: {
        type: 'shoutcast1',      // shoutcast1 | shoutcast2 | icecast
        host: '',
        port: 8000,
        // Filled in by "Test connection": which port and login shape worked.
        sourcePort: null,
        loginStyle: null,        // 'userpass' | 'pass'
        mount: '/live',          // icecast only
        sid: 1,                  // shoutcast2 only
        user: '',                // DJ name / icecast user
        password: '',            // never leaves this file
        // Optional: the hosting panel's public API, for the AutoDJ song and
        // listener count (a yesstreaming-style panel, e.g. https://panel.example.com:3650/api/v2).
        panelApi: '',
        panelServer: 1,
        // Who the station's albums are by, in the request picker (each song keeps its own artist).
        albumArtist: '',
        // Optional: a panel login, so listeners can vote a song off (engine/skip.js). Never leaves this file.
        panelUser: '',
        panelPassword: '',
        bitrate: 128,
        channels: 2,
        sampleRate: 44100,
        public: true
    },
    music: {
        folders: []              // absolute paths the library scans
    },
    // The studio's address on the web, when the station runs on a server with its own
    // domain (e.g. https://radio.example.com:8443). The server's web server (Caddy, set up
    // by the installer) asks for the admin password before anything reaches the studio.
    // Empty: the studio answers on this machine (127.0.0.1) only.
    studio: { url: '' },
    ports: {
        studio: 7700,            // 127.0.0.1 only — the mixer and admin
        public: 7701             // what the tunnel exposes
    },
    tunnel: {
        mode: 'quick',           // off | quick | named
        token: '',               // named tunnel token (permanent address)
        publicUrl: ''            // named tunnel hostname, e.g. https://live.example.org
    },
    calls: {
        open: false,             // calling is opt-in per show
        maxQueue: 25
    },
    // Who plays music between shows: 'station' (this engine, from the music folders),
    // 'panel' (the hosting panel's own AutoDJ), or 'auto' (the station for Icecast, else the panel).
    autodj: { play: 'auto' },
    requests: {
        enabled: true,
        fromLibrary: true,       // listeners search the music and tap a song
        freeText: true,          // anything not found becomes a slot in the queue
        autodj: true,            // off air, requests go to the hosting panel's AutoDJ
        maxPerListener: 3
    },
    voicemail: {
        enabled: true,
        maxSeconds: 300,         // five minutes
        maxBytes: 50 * 1024 * 1024,
        perHour: 3,              // per listener
        perDay: 200              // for the whole station
    },
    // The LED sign along the top of the listener pages: news, jokes, notices.
    // Set from the studio or a DJ console; published with the station, so it
    // stays up while the PC is off.
    // The station's YouTube video stream (its name: station.tvName): listener pages show a
    // "Stream" button while it is live. `match`: only streams whose title has this (empty: any). See engine/tv.js.
    tv: { on: false, channel: '', match: '', mode: 'auto', url: '' },
    banner: { on: false, items: [], color: 'amber', speed: 'normal', font: 'block', effect: 'none', caps: true, by: '', at: 0 },
    // Current Events: links to projects and threads, in the listener pages' 📰 window.
    // Set from the studio; published with the station, so it stays up while the PC is off.
    events: { items: [], by: '', at: 0 },
    publish: {
        // Keeps a static listener site (Neocities) pointed at this PC.
        neocities: { key: '', auto: true, dir: 'selfcast', site: '' }
    },
    chat: {
        slowModeSec: 0,
        maxLen: 400,
        // During a show, the studio copies the live chat into the station's
        // Chattable room, one bundled post a minute.
        toChattable: { on: false, everySec: 60 }
    },
    // The Hall: the listeners' room to walk around in (engine/hall.js).
    hall: { on: true, cap: 40, screen: 'song', bans: [], fx: { mode: 'auto' }, tag: '', intro: { on: true, secs: 8 }, delay: 0 },
    // Listeners vote to skip an AutoDJ song: more than half of those listening skips it (needs the panel login).
    // Dead air on the AutoDJ (more than `seconds` of total silence) presses Next Track (engine/silence.js).
    skips: { on: false, silence: { on: true, seconds: 11 } },
    djs: [],                     // { user, hash, salt, name, color }
    secret: ''                   // signs sessions and passes
};

function merge(base, over) {
    if (Array.isArray(base)) return Array.isArray(over) ? over : base;
    if (base && typeof base === 'object') {
        const out = { ...base };
        for (const k of Object.keys(over || {})) {
            out[k] = k in base ? merge(base[k], over[k]) : over[k];
        }
        return out;
    }
    return over === undefined ? base : over;
}

function load() {
    let raw = {};
    try { raw = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { /* first run */ }
    const cfg = merge(DEFAULTS, raw);
    if (!cfg.secret) cfg.secret = crypto.randomBytes(32).toString('hex');
    return cfg;
}

export const config = load();

/** The Hall's name, as the station calls it ("The Hall" if unset). */
export const hallName = () => String(config.station.hallName || '').replace(/\s+/g, ' ').trim().slice(0, 40) || 'The Hall';
/** The video channel's name ("<station> TV" if unset). */
export const tvName = () => String(config.station.tvName || '').replace(/\s+/g, ' ').trim().slice(0, 40) || `${config.station.name || 'Station'} TV`;

export function save() {
    const tmp = FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(config, null, 2), { mode: 0o600 });      // passwords inside: the owner only
    fs.renameSync(tmp, FILE);
}
save();

/** What a logged-in console may see: no secrets, no hashes. */
export function publicConfig() {
    const { password, panelPassword, ...src } = config.source;
    return {
        station: config.station,
        source: { ...src, hasPassword: !!password, hasPanelPassword: !!panelPassword },
        skips: config.skips,
        autodj: config.autodj,
        music: config.music,
        tunnel: { mode: config.tunnel.mode, publicUrl: config.tunnel.publicUrl, hasToken: !!config.tunnel.token },
        calls: config.calls,
        requests: config.requests,
        voicemail: config.voicemail,
        alerts: { ntfyTopic: (config.alerts && config.alerts.ntfyTopic) || '', ntfyServer: (config.alerts && config.alerts.ntfyServer) || 'https://ntfy.sh', url: (config.alerts && config.alerts.url) || '' },
        publish: { neocities: { hasKey: !!config.publish.neocities.key, auto: config.publish.neocities.auto !== false, dir: config.publish.neocities.dir, site: config.publish.neocities.site } },
        chat: config.chat,
        banner: config.banner,
        events: config.events,
        tv: config.tv,
        site: config.site,
        network: { listing: (config.network && config.network.listing) || 'private', directory: (config.network && config.network.directory) || '', boardJoined: !!(config.network && config.network.boardKey) },
        setup: { done: !!config.setup.done },
        djs: config.djs.map(d => ({ user: d.user, name: d.name, color: d.color }))
    };
}
