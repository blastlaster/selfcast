/* =============================================================
   STATION ENGINE — entry point.

   Two doors, deliberately separate:

     studio  127.0.0.1:7700   the mixer and every admin control.
                              Never tunnelled, never on the LAN.
                              Sitting at the PC is the password.
     public  127.0.0.1:7701   listeners, callers, co-hosts, and
                              DJs who log in from elsewhere. This
                              is the only port the tunnel exposes.

   Run:  node engine/main.js        (or double-click start.bat)
   ============================================================= */

import http from 'node:http';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { WebSocketServer } from 'ws';

import { config, save, ROOT, DATA, publicConfig, hallName, tvName } from './config.js';
import { checkDj, issueSession, readSession, setDj, removeDj, loginAllowed, loginFailed, loginOk } from './auth.js';
import { Source } from './source.js';
import { Recorder, listRecordings, RECORDINGS_DIR, CALLS_DIR, saveCall } from './recorder.js';
import { Hub, publicBanner, publicEvents } from './hub.js';
import { TvWatch } from './tv.js';
import * as lib from './library.js';
import { fetchStats } from './stats.js';
import { createSkips } from './skip.js';
import { createSilenceWatch } from './silence.js';
import { StationDJ, autodjMode } from './autodj.js';
import { report, REPORT_URL } from './report.js';
import { NetworkCheckin, listing } from './network.js';
import { Updater, RESTART_CODE } from './updater.js';
import { cleanLook } from './hall.js';
import * as art from './art.js';
import * as vm from './voicemail.js';
import * as daw from './daw.js';
import { Tunnel, install as installTunnel, findTool } from './tunnel.js';
import { Publisher, settings as publishSettings, saveSettings as savePublish, checkKey } from './publish.js';
import * as social from './social.js';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { log } from './log.js';
import * as emotes from './emotes.js';
import * as extras from './extras.js';
import { LibraryIndex } from './library-index.js';
import { setupState, applySetup } from './setup.js';

// Songs uploaded from the studio land here (a server's /opt/selfcast/music; a scratch engine's own data folder).
const MUSIC_HOME = process.env.LT_DATA ? path.join(DATA, 'music') : path.join(ROOT, 'music');

const WEB = path.join(ROOT, 'web');
// The Hall's browser code (web/hall); listener pages load it from here or from the published selfcast/ folder.
const HALL_UI = path.join(ROOT, 'web', 'hall');
const HALL_FILES = ['hall-art.js', 'hall.js', 'hall.css', 'hall-25d.js', 'hall-3d.js'];        // (hall-25d.js, hall-3d.js: loaded by hall.js when 2.5D or 3D is first wanted)
// The room's sounds: served from here only (the listener site on Neocities can't hold audio), at /js/<name>.
const HALL_MEDIA = [];                 // sounds the Hall plays (served beside its scripts)
/* The room's code, as a fingerprint of its files (worked out again only when one changes): the site
   loads it by this, so a new version shows up straight away, and an open page can tell it's behind. */
let hallVer = { key: '', v: '' };
function hallVersion() {
    let key = '';
    for (const f of HALL_FILES) { try { const st = fs.statSync(path.join(HALL_UI, f)); key += st.mtimeMs + ':' + st.size + ';'; } catch { /* not there */ } }
    if (key !== hallVer.key) {
        const h = crypto.createHash('sha1');
        for (const f of HALL_FILES) { try { h.update(fs.readFileSync(path.join(HALL_UI, f))); } catch { /* not there */ } }
        hallVer = { key, v: h.digest('hex').slice(0, 10) };
    }
    return hallVer.v;
}
const SFX_DIR = path.join(DATA, 'sfx');
const BANKS = path.join(SFX_DIR, 'banks.json');
const args = new Set(process.argv.slice(2));

/* A fingerprint of the web files this engine is serving. A page that
   loaded older files sees a different one on reconnect and offers to reload. */
function buildId() {
    let newest = 0, count = 0;
    const walk = (d) => {
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
            const f = path.join(d, e.name);
            if (e.isDirectory()) walk(f);
            else { count++; newest = Math.max(newest, fs.statSync(f).mtimeMs); }
        }
    };
    try { walk(WEB); } catch {}
    return Math.round(newest).toString(36) + '.' + count;
}

// A show can go out in its own format (the phone app: 96 kbps mono), set at go-live.
const source = new Source(() => ({ source: source.format ? { ...config.source, ...source.format } : config.source, station: config.station }));
const recorder = new Recorder();
const tunnel = new Tunnel();
const hub = new Hub({ source, recorder, onStation, art });

/* The station's own AutoDJ (engine/autodj.js): between shows it plays MP3s from the music
   folders into the stream, when Settings → Broadcast server says the station plays the music
   (the default for a stream on the station's own server). LT_NO_AUTODJ: off for scratch engines. */
const stationDj = new StationDJ({
    source,
    enabled: () => !process.env.LT_NO_AUTODJ && autodjMode(config) === 'station' && !!(config.source.host && config.source.password),
    isLive: () => hub.live.on,
    pick: (recent) => lib.randomFile(recent, ['.mp3']),
    log: (tag, msg) => log(tag, msg)
});
stationDj.on('song', () => { hub.autodj = { ...(stationDj.nowInfo() || {}), listeners: hub.autodj && hub.autodj.listeners }; hub.pushAll(); });
hub.keepSource = () => stationDj.holding && stationDj.enabled();
hub.offAirNow = () => autodjMode(config) === 'station' && !hub.live.on && !stationDj.playing();
hub.build = buildId();
hub.hallVersion = hallVersion;

source.on('learned', ({ port, style }) => {
    if (config.source.sourcePort !== port || config.source.loginStyle !== style) {
        config.source.sourcePort = port;
        config.source.loginStyle = style;
        save();
    }
});
tunnel.on('status', () => hub.pushAll());

/* The listener site learns each new address as soon as the tunnel has it. */
const publisher = new Publisher(publishFiles);
publisher.on('status', () => hub.pushAll());
// The station's public address: the tunnel's, or its own domain (tunnel off, publicUrl set by the installer).
const engineUrl = () => (tunnel.state === 'up' ? tunnel.url : config.tunnel.mode === 'off' ? config.tunnel.publicUrl || '' : '');

/* The network: a public station tells the directory where it is, about once a minute (engine/network.js). */
const network = new NetworkCheckin({ config, publicUrl: engineUrl, log });
// Settings → Updates: new releases from GitHub, installed by the station itself (exit 75 = start me again).
const updater = new Updater({ root: ROOT, data: DATA, config, log, isBusy: () => (hub.live.on ? 'someone is on the air' : ''), exit: (code) => shutdown(code) });
hub.onNetwork = () => network.checkin().then(() => hub.pushAll()).catch(() => {});

/* The studio answers to 127.0.0.1 / localhost, and to its web address when it has one
   (config.studio.url, behind the server's password). Anything else: refused, which
   stops DNS rebinding and other sites poking the mixer. */
const LOCAL_HOST = /^(127\.0\.0\.1|localhost)(:\d+)?$/;
const LOCAL_ORIGIN = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/;
function studioWeb() {
    try { const u = new URL(config.studio.url); return u.protocol === 'https:' ? u : null; } catch { return null; }
}
const studioHostOk = (host) => LOCAL_HOST.test(host) || (!!studioWeb() && host === studioWeb().host);
const studioOriginOk = (origin) => LOCAL_ORIGIN.test(origin) || (!!studioWeb() && origin === studioWeb().origin);
tunnel.on('status', (s) => {
    if (s.state === 'up') publisher.soon(s.url);
    else if (s.state === 'error') publisher.soon('', 20000);      // it restarts itself; give it a chance first
    else if (s.state === 'off' || s.state === 'missing') publisher.soon('', 10000);   // "Apply" stops, then restarts
});

/* Extend the control state with things only main.js knows. */
const baseControl = hub.controlState.bind(hub);
hub.controlState = () => ({ ...baseControl(), tunnel: tunnel.status(), library: lib.info(), publish: publisher.status(), tvStatus: tv.state });

/* The video stream: listener pages and the published station.json hear when it starts and stops. */
const tv = new TvWatch();
const skips = createSkips({
    config, dataDir: DATA, autodj: () => hub.autodj, live: () => hub.live.on, listeners: () => hub.listenerCount(),
    onChange: () => hub.pushAll(), log: (tag, msg) => log(tag, msg),
    // LT_SKIP_DRY: a pretend panel for previews: votes count and "skip", nothing reaches the real one.
    ...(process.env.LT_SKIP_DRY ? { fetch: async (url, o = {}) => {
        log('skip', 'Dry run: ' + (o.method || 'GET') + ' ' + String(url).replace(/^.*?\/api\/v2\//, ''));
        const body = /api-token-auth/.test(url) ? { access: 'dry' } : /djs\/\?/.test(url) ? [{ id: 1, cat: 'auto', name: 'AutoDJ' }] : {};
        return new Response(JSON.stringify(body), { status: 200 });
    } } : {})
});
hub.skipStatus = () => skips.status();
/* Dead air on the AutoDJ: listen to our own stream and press Next Track after
   too long a silence (engine/silence.js). LT_NO_SILENCE turns it off for scratch engines. */
const silence = createSilenceWatch({
    config, want: () => !process.env.LT_NO_SILENCE && skips.canSkipSilence(),
    onSilence: (secs) => skips.silenceSkip(secs), log: (tag, msg) => log(tag, msg)
});
setInterval(() => silence.tick(), 2000).unref();
const skipTries = new Map();             // address → vote times, so nobody hammers it
hub.tvPublic = () => tv.publicState();
tv.on('change', () => { hub.pushAll(); publisher.soon(engineUrl(), 2000); });
tv.on('status', () => hub.pushAll());

function onStation(kind, data) {
    if (kind === 'config') return publisher.soon(engineUrl());      // name, colours, Chattable room
    if (kind === 'tv') { tv.poke(); return publisher.soon(engineUrl()); }
    if (kind === 'live' || kind === 'offline') network.checkin().catch(() => {});   // the network list shows it within seconds
    if (kind === 'live') { social.onLive(data); return; }    // Settings → Social media: post when going live (off unless asked)
    if (kind === 'cmd') throw new Error(`Unknown command: ${data.cmd}`);
}

/* =============================================================
   HTTP helpers
   ============================================================= */

const MIME = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
    '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.gif': 'image/gif',
    '.webp': 'image/webp', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json',
    '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.ogg': 'audio/ogg', '.oga': 'audio/ogg',
    '.opus': 'audio/ogg', '.wav': 'audio/wav', '.flac': 'audio/flac', '.webm': 'audio/webm', '.txt': 'text/plain; charset=utf-8'
};

const SECURITY = {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'geolocation=(), payment=(), usb=(), interest-cohort=()'
};

function json(res, code, obj, extra = {}) {
    res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...SECURITY, ...extra });
    res.end(JSON.stringify(obj));
}

const clientIp = (req) => req.headers['cf-connecting-ip'] || req.socket.remoteAddress || '';

// The show comes first. If this process starts to lag (the mixer relay, the
// recording and calls all live here), side work (the Hall, the library scan) steps aside for a while.
const loopLag = monitorEventLoopDelay({ resolution: 20 });
loopLag.enable();
let busyUntil = 0;
setInterval(() => {
    const p99 = loopLag.percentile(99) / 1e6;
    loopLag.reset();
    if (p99 > 120) {
        if (Date.now() >= busyUntil) log('engine', `Engine busy (${Math.round(p99)} ms lag): side work paused for 15 s`);
        busyUntil = Date.now() + 15000;
    }
}, 2000).unref();
hub.isBusy = () => Date.now() < busyUntil;      // the Hall steps aside too
// The AutoDJ's requestable songs, for listeners to search as they type (and by album).
const library = new LibraryIndex({
    file: path.join(DATA, 'library-index.json'),
    panel: () => (config.source.panelApi ? { api: config.source.panelApi, server: config.source.panelServer || 1 } : null),
    busy: () => Date.now() < busyUntil,
    changed: () => publisher.soon(engineUrl(), 5000),
    by: () => config.source.albumArtist || '',
    log: (m) => log('library', m)
});
if (!process.env.LT_NO_LIBRARY_INDEX) library.start();
function readBody(req, limit) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        let n = 0;
        req.on('data', (d) => {
            n += d.length;
            if (n > limit) { reject(Object.assign(new Error('Too large.'), { code: 413 })); req.destroy(); return; }
            chunks.push(d);
        });
        req.on('end', () => resolve(Buffer.concat(chunks)));
        req.on('error', reject);
    });
}

async function readJson(req, limit = 64 * 1024) {
    const b = await readBody(req, limit);
    try { return JSON.parse(b.toString('utf8') || '{}'); } catch { throw Object.assign(new Error('Bad JSON.'), { code: 400 }); }
}

/** Serve a file with Range support (seeking in the deck needs it). */
function sendFile(req, res, file, { cache = 'no-cache', download = false, headers = {} } = {}) {
    fs.stat(file, (err, st) => {
        if (err || !st.isFile()) { res.writeHead(404, SECURITY); return res.end('Not found'); }
        const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
        const base = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': cache, ...SECURITY, ...headers };
        if (download) base['Content-Disposition'] = `attachment; filename="${path.basename(file).replace(/"/g, '')}"`;
        const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
        if (range) {
            let start = range[1] ? Number(range[1]) : st.size - Number(range[2]);
            let end = range[1] && range[2] ? Number(range[2]) : st.size - 1;
            if (start > end || end >= st.size || start < 0) {
                res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }); return res.end();
            }
            res.writeHead(206, { ...base, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': end - start + 1 });
            if (req.method === 'HEAD') return res.end();
            return fs.createReadStream(file, { start, end }).pipe(res);
        }
        res.writeHead(200, { ...base, 'Content-Length': st.size });
        if (req.method === 'HEAD') return res.end();
        fs.createReadStream(file).pipe(res);
    });
}

function staticFile(req, res, rel) {
    const file = path.normalize(path.join(WEB, rel));
    if (!file.startsWith(WEB + path.sep)) { res.writeHead(403); return res.end(); }
    sendFile(req, res, file, { cache: /\/vendor\//.test(rel) ? 'public, max-age=86400' : 'no-cache' });
}

const safeName = (f) => path.basename(String(f || '')).replace(/[^\w.\- ()]/g, '_').slice(0, 120);

/** Audio only, judged by bytes rather than the name it arrived with. */
function sniffAudio(b) {
    const s = (a, n) => b.toString('latin1', a, a + n);
    if (s(0, 3) === 'ID3' || (b[0] === 0xFF && (b[1] & 0xE0) === 0xE0)) return '.mp3';
    if (s(0, 4) === 'RIFF' && s(8, 4) === 'WAVE') return '.wav';
    if (s(0, 4) === 'OggS') return '.ogg';
    if (s(0, 4) === 'fLaC') return '.flac';
    if (s(4, 4) === 'ftyp') return '.m4a';
    if (b[0] === 0x1A && b[1] === 0x45 && b[2] === 0xDF && b[3] === 0xA3) return '.webm';
    return null;
}

function uniquePath(dir, name) {
    let file = path.join(dir, name), i = 1;
    while (fs.existsSync(file)) file = path.join(dir, name.replace(/(\.\w+)$/, `-${i++}$1`));
    return file;
}

/**
 * Bring in audio from a link to fill a listener's request.
 * A direct audio link is downloaded and checked like any upload.
 * A page (YouTube, Bandcamp, SoundCloud…) needs yt-dlp — the host's
 * own copy, on PATH or in bin/. Nothing is fetched without it.
 */
async function fetchForRequest(link) {
    let u;
    try { u = new URL(String(link || '').trim()); } catch { throw new Error('That is not a link.'); }
    if (!/^https?:$/.test(u.protocol)) throw new Error('Only http and https links.');

    const direct = /\.(mp3|m4a|aac|ogg|oga|opus|wav|flac|webm)$/i.test(u.pathname);
    if (!direct) {
        const ytdlp = findTool('yt-dlp');
        if (!ytdlp) throw new Error('Links to pages (YouTube and the like) need yt-dlp. Put yt-dlp in the bin folder or on PATH, or upload the file instead.');
        const out = await new Promise((resolve, reject) => {
            const p = spawn(ytdlp, [
                '-f', 'bestaudio[ext=m4a]/bestaudio', '--no-playlist', '--max-filesize', '80M',
                '-o', path.join(lib.REQ_DIR, '%(artist,uploader)s - %(title).80s.%(ext)s'),
                '--print', 'after_move:filepath', '--no-progress', u.href
            ], { windowsHide: true });
            let so = '', se = '';
            p.stdout.on('data', d => { so += d; });
            p.stderr.on('data', d => { se += d; });
            const timer = setTimeout(() => p.kill(), 5 * 60e3);
            p.on('exit', (code) => {
                clearTimeout(timer);
                const file = so.trim().split(/\r?\n/).pop();
                if (code === 0 && file && fs.existsSync(file)) resolve(file);
                else reject(new Error('yt-dlp could not fetch that: ' + (se.trim().split(/\r?\n/).pop() || `exit ${code}`)));
            });
        });
        return out;
    }

    const r = await fetch(u.href, { redirect: 'follow', signal: AbortSignal.timeout(120e3) });
    if (!r.ok) throw new Error(`The link answered ${r.status}.`);
    if (Number(r.headers.get('content-length')) > 80 * 1024 * 1024) throw new Error('That file is over 80 MB.');
    const body = Buffer.from(await r.arrayBuffer());
    if (body.length > 80 * 1024 * 1024) throw new Error('That file is over 80 MB.');
    const ext = sniffAudio(body);
    if (!ext) throw new Error('That link is not an audio file this can play.');
    const file = uniquePath(lib.REQ_DIR, safeName(decodeURIComponent(path.basename(u.pathname))).replace(/\.[^.]+$/, '') + ext);
    fs.writeFileSync(file, body);
    return file;
}

/** What a listener page needs to know about the station: nothing secret. */
function stationInfo() {
    const st = config.station;
    return {
        name: st.name, tagline: st.tagline, accent: st.accent, autoAccent: st.autoAccent, look: st.look || 'classic', listenUrl: st.listenUrl,
        chattable: st.chattable || '', hallName: hallName(), tvName: tvName(),
        banner: publicBanner(),
        events: publicEvents(),
        tv: tv.publicState(),
        autodj: autodjMode(config),          // 'station': this engine plays the music between shows
        genre: st.genre || '', network: listing(config),
        panel: config.source.panelApi ? { api: config.source.panelApi, server: config.source.panelServer || 1, requests: !!config.requests.autodj } : null
    };
}

/**
 * The listener page as one file. With `pointer`, it finds the studio by
 * reading that JSON file (published next to it) instead of a fixed address.
 */
function buildStandalone(engine, pointer) {
    const read = (f) => fs.readFileSync(path.join(WEB, f), 'utf8');
    const cfg = { engine, station: stationInfo() };
    if (pointer) cfg.pointer = pointer;
    const safe = (js) => js.replace(/<\/script/gi, '<\\/script');
    return read('listen.html')
        .replace(/<link rel="stylesheet" href="\/css\/listen.css">/, () => `<style>\n${read('css/listen.css')}\n</style>`)
        .replace(/<link rel="(icon|manifest)"[^>]*>\n?/g, '')
        .replace(/<script src="\/js\/rtc-client.js"><\/script>/, () => `<script>\n${safe(read('js/rtc-client.js'))}\n</script>`)
        .replace(/<script src="\/js\/led-banner.js"><\/script>/, () => `<script>\n${safe(read('js/led-banner.js'))}\n</script>`)
        .replace(/<script src="\/js\/listen.js"><\/script>/, () =>
            `<script>window.LT_STATION = ${JSON.stringify(cfg).replace(/</g, '\\u003c')};</script>\n<script>\n${safe(read('js/listen.js'))}\n</script>`);
}

/** The folder the engine keeps up to date on the listener site. */
function publishFiles(engine) {
    const read = (f) => fs.readFileSync(path.join(WEB, f));
    return [
        { name: 'station.json', body: JSON.stringify({ engine, station: stationInfo(), hall: hallVersion() }, null, 1) + '\n' },
        { name: 'listen.js', body: read('js/listen.js') },
        { name: 'rtc-client.js', body: read('js/rtc-client.js') },
        { name: 'led-banner.js', body: read('js/led-banner.js') },
        ...(typeof library !== 'undefined' && library.body ? [{ name: 'library.json', body: library.body }] : []),
        // The links and the rest, once the studio has taken them over from the hand-made file (Settings → Links).
        ...(extras.body() ? [{ name: 'extras.json', body: extras.body() }] : []),
        ...HALL_FILES.filter(f => fs.existsSync(path.join(HALL_UI, f))).map(f => ({ name: f, body: fs.readFileSync(path.join(HALL_UI, f)) })),
        { name: 'index.html', body: buildStandalone('', 'station.json') }
    ];
}

/* =============================================================
   ROUTES
   ============================================================= */

async function route(req, res, trusted) {
    const url = new URL(req.url, 'http://x');
    const p = decodeURIComponent(url.pathname);
    const m = req.method;

    // The studio port answers only to its own name (stops DNS rebinding)
    // and refuses cross-site writes (stops a web page poking the mixer).
    if (trusted) {
        const host = String(req.headers.host || '');
        if (!studioHostOk(host)) { res.writeHead(403); return res.end('Studio is local only.'); }
        if (m !== 'GET' && m !== 'HEAD') {
            const origin = req.headers.origin;
            if (origin && !studioOriginOk(origin)) { res.writeHead(403); return res.end(); }
        }
    }

    const bearer = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    const dj = trusted ? null : readSession(bearer);
    const control = trusted || !!dj;
    const deny = () => json(res, 401, { error: 'Log in first.' });
    const adminOnly = () => json(res, 403, { error: 'Only at the host PC.' });

    /* ---------- public ---------- */
    if (p === '/api/status') {
        return json(res, 200, hub.publicStatus(), { 'Access-Control-Allow-Origin': '*' });
    }
    // While this station joins the creators' board: the one-time code the board reads back (engine/network.js).
    if (p === '/api/board-proof') {
        const proof = network.proof();
        return proof ? json(res, 200, proof) : json(res, 404, { error: 'Not joining the board right now.' });
    }
    if (p === '/api/login' && m === 'POST') {
        const ip = req.headers['cf-connecting-ip'] || req.socket.remoteAddress;
        if (!loginAllowed(ip)) return json(res, 429, { error: 'Too many tries. Wait a few minutes.' });
        const { user, password } = await readJson(req);
        const d = checkDj(user, password);
        if (!d) { loginFailed(ip); return json(res, 401, { error: 'Wrong username or password.' }); }
        loginOk(ip);
        return json(res, 200, { token: issueSession(d.user), name: d.name, color: d.color });
    }

    let am;
    if ((am = p.match(/^\/emotes\/([^/]+)$/)) && (m === 'GET' || m === 'HEAD')) {
        // Chat emotes are public. The name carries the picture's hash, so it can be kept a long time.
        if (!emotes.FILE.test(am[1])) { res.writeHead(404, SECURITY); return res.end(); }
        return sendFile(req, res, path.join(emotes.DIR, am[1]), { cache: 'public, max-age=31536000, immutable',
            headers: { 'Access-Control-Allow-Origin': '*', 'Content-Security-Policy': "default-src 'none'; sandbox" } });
    }
    if ((am = p.match(/^\/art\/(\w{8,32})$/)) && (m === 'GET' || m === 'HEAD')) {
        // Cover art is public: listeners' pages (even hosted elsewhere) show it.
        const a = await art.get(am[1]);
        if (!a) { res.writeHead(404, { ...SECURITY, 'Cache-Control': 'public, max-age=600' }); return res.end(); }
        if (a.url) { res.writeHead(302, { Location: a.url, 'Cache-Control': 'public, max-age=3600', ...SECURITY }); return res.end(); }
        res.writeHead(200, {
            'Content-Type': a.mime, 'Content-Length': a.buf.length, 'Cache-Control': 'public, max-age=86400',
            'Access-Control-Allow-Origin': '*', 'Content-Security-Policy': "default-src 'none'; sandbox", ...SECURITY
        });
        return res.end(m === 'HEAD' ? undefined : a.buf);
    }
    /* ---------- a vote to skip the AutoDJ song (public; text/plain, so no preflight) ---------- */
    if (p === '/api/skip' && m === 'OPTIONS') {
        res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Max-Age': '600' });
        return res.end();
    }
    if (p === '/api/skip' && m === 'POST') {
        const cors = { 'Access-Control-Allow-Origin': '*' }, ip = clientIp(req);
        const t = (skipTries.get(ip) || []).filter(x => Date.now() - x < 60e3);
        if (t.length >= 20) return json(res, 429, { error: 'Too many tries — wait a little.' }, cors);
        t.push(Date.now()); skipTries.set(ip, t);
        if (skipTries.size > 5000) skipTries.clear();
        let b;
        try { b = JSON.parse((await readBody(req, 2048)).toString('utf8') || '{}'); } catch { return json(res, 400, { error: 'Bad request.' }, cors); }
        const r = await skips.vote({ voter: b.voter, musicId: b.musicId, ip });
        return json(res, r.error && !r.on ? 409 : 200, r, cors);
    }

    /* ---------- voicemail in (public) ---------- */
    if (p === '/api/voicemail' && m === 'OPTIONS') {
        // The standalone listener page lives on another site.
        res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '86400' });
        return res.end();
    }
    if (p === '/api/voicemail' && m === 'POST' && !control) {
        const cors = { 'Access-Control-Allow-Origin': '*' };
        if (url.searchParams.get('website')) return json(res, 200, { ok: true }, cors);      // a bot filled the hidden field
        try {
            const body = await readBody(req, vm.settings().maxBytes + 1);
            const ip = req.headers['cf-connecting-ip'] || req.socket.remoteAddress;
            // Their Hall look, from the listener page (for the speaker box when it's played on air); none → Anonymous.
            let look = null;
            try { const l = JSON.parse(url.searchParams.get('look') || 'null'); if (l && typeof l === 'object') look = cleanLook(l); } catch { /* none */ }
            await vm.receive({ body, ip, name: url.searchParams.get('name'), note: url.searchParams.get('note'), look, findTool });
            hub.onVoicemail();
            return json(res, 200, { ok: true }, cors);
        } catch (e) {
            return json(res, e.code >= 400 && e.code < 600 ? e.code : 400, { error: e.message }, cors);
        }
    }
    if (p === '/api/call/away' && m === 'POST') {
        // Sent by navigator.sendBeacon as a page is hidden — the one message
        // a phone reliably gets out before it freezes the page.
        const b = await readBody(req, 1024);
        let j = {};
        try { j = JSON.parse(b.toString('utf8')); } catch {}
        hub.awayByToken(j.token, j.away);
        res.writeHead(204, { 'Access-Control-Allow-Origin': '*', ...SECURITY });
        return res.end();
    }
    if (p === '/api/autodj-library') {
        // Every requestable AutoDJ song (titles, artists, albums): the listener pages search it as people type.
        if (!library.body) return json(res, 404, { error: 'Not ready yet.' }, { 'Access-Control-Allow-Origin': '*' });
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=600', 'Access-Control-Allow-Origin': '*', ...SECURITY });
        return res.end(library.body);
    }
    if (p === '/api/requestable') {
        // Listeners search the station's music to request from it.
        // Titles and artists only: never paths, never files.
        if (hub.requestMode() !== 'library') return json(res, 200, []);
        return json(res, 200, lib.search(url.searchParams.get('q'), 25).map(t => ({ id: t.id, title: t.title, artist: t.artist })),
            { 'Access-Control-Allow-Origin': '*' });
    }

    /* ---------- pages ---------- */
    if (m === 'GET' || m === 'HEAD') {
        if (p === '/' || p === '/index.html') return staticFile(req, res, trusted ? 'studio.html' : 'listen.html');
        if (p === '/listen' || p === '/embed') return staticFile(req, res, 'listen.html');
        if (p === '/console') return staticFile(req, res, 'console.html');
        if (p.startsWith('/js/') && (HALL_FILES.includes(p.slice(4)) || HALL_MEDIA.includes(p.slice(4)))) return sendFile(req, res, path.join(HALL_UI, p.slice(4)));
        if (p === '/studio.html' && !trusted) { res.writeHead(404); return res.end(); }
        if (/^\/(css|js|vendor|img|audio)\//.test(p) || /^\/[\w.-]+\.(html|js|webmanifest|svg|png|ico)$/.test(p)) {
            return staticFile(req, res, p.slice(1));
        }
    }

    /* ---------- control (studio or logged-in DJ) ---------- */
    if (!p.startsWith('/api/') && !p.startsWith('/media/') && !p.startsWith('/recordings/')) {
        res.writeHead(404, SECURITY); return res.end('Nothing here.');
    }
    if (!control) return deny();

    if (p === '/api/skips' && m === 'GET') return json(res, 200, { status: skips.status(), skipped: skips.list() });
    if (p === '/api/skips/forget' && m === 'POST') return json(res, 200, { skipped: skips.forget((await readJson(req)).key) });
    if (p === '/api/skips/test' && m === 'POST') {
        if (!trusted) return adminOnly();
        try { return json(res, 200, await skips.test()); } catch (e) { return json(res, 200, { ok: false, error: e.message }); }
    }
    /* Chat emotes: the host and DJs add, rename and remove them. */
    if (p === '/api/emotes' && m === 'GET') return json(res, 200, emotes.list());
    if (p === '/api/emotes' && m === 'POST') {
        const b = await readJson(req, 3 * 1024 * 1024);
        try {
            const name = await emotes.add(b.name, { url: b.url, data: b.data });
            log('emotes', `:${name}: added by ${trusted ? 'the host' : dj.name}`);
            hub.pushAll();
            return json(res, 200, { name, emotes: emotes.list() });
        } catch (e) { return json(res, 400, { error: e.message }); }
    }
    if ((am = p.match(/^\/api\/emotes\/([a-z0-9_]{2,30})$/))) {
        try {
            if (m === 'DELETE') emotes.remove(am[1]);
            else if (m === 'POST') emotes.rename(am[1], (await readJson(req)).name);
            else return json(res, 405, { error: 'DELETE or POST' });
        } catch (e) { return json(res, 400, { error: e.message }); }
        hub.pushAll();
        return json(res, 200, { emotes: emotes.list() });
    }
    // The studio's own settings (devices, monitor, switches), kept here too, so a
    // Studio opened in another browser on this machine starts the same.
    if (p === '/api/studio/prefs') {
        if (!trusted) return adminOnly();
        if (m === 'GET') { try { return json(res, 200, JSON.parse(fs.readFileSync(STUDIO_PREFS, 'utf8'))); } catch { return json(res, 200, {}); } }
        if (m !== 'POST') return json(res, 405, { error: 'GET or POST' });
        const b = await readJson(req, 256 * 1024);
        const keep = {};
        for (const [k, v] of Object.entries(b || {})) if (/^[a-zA-Z0-9_.-]{1,40}$/.test(k) && k !== 'session' && typeof v === 'string') keep[k] = v;
        try { fs.writeFileSync(STUDIO_PREFS + '.tmp', JSON.stringify(keep)); fs.renameSync(STUDIO_PREFS + '.tmp', STUDIO_PREFS); } catch (e) { return json(res, 500, { error: e.message }); }
        return json(res, 200, { ok: true });
    }
    if (p === '/api/me') return json(res, 200, { role: trusted ? 'studio' : 'dj', name: trusted ? (config.station.hostName || 'Host') : dj.name, config: publicConfig() });

    if (p === '/api/library' && m === 'GET') {
        const dir = url.searchParams.get('dir');
        return json(res, 200, { info: lib.info(), tracks: dir ? lib.inDir(dir) : lib.search(url.searchParams.get('q'), 200) });
    }
    if (p === '/api/library/dirs') return json(res, 200, lib.dirs());

    /* ---------- voicemail (DJs and the studio) ---------- */
    if (p === '/api/voicemail' && m === 'GET') return json(res, 200, { settings: vm.settings(), items: vm.list() });
    let vmm;
    if ((vmm = p.match(/^\/api\/voicemail\/file\/([a-f0-9]{18})$/))) {
        const f = vm.file(vmm[1]);
        if (!f) return json(res, 404, { error: 'Not found.' });
        // Our own MP3, but served as if it were not: never rendered, never sniffed.
        return sendFile(req, res, f, { headers: { 'Content-Security-Policy': "default-src 'none'; sandbox" } });
    }
    if ((vmm = p.match(/^\/api\/voicemail\/([a-f0-9]{18})$/)) && m === 'DELETE') { vm.remove(vmm[1]); hub.pushAll(); return json(res, 200, { ok: true }); }
    if ((vmm = p.match(/^\/api\/voicemail\/([a-f0-9]{18})\/to-pad$/)) && m === 'POST') {
        // A copy for the soundboard; the voicemail itself stays where it is.
        const v = vm.get(vmm[1]), src = vm.file(vmm[1]);
        if (!v || !src) return json(res, 404, { error: 'That voicemail is not ready.' });
        let name = safeName(`vm - ${v.name || 'Anonymous'}`) + '.mp3';
        let i = 1;
        while (fs.existsSync(path.join(SFX_DIR, name))) name = name.replace(/(-\d+)?(\.\w+)$/, `-${i++}$2`);
        fs.copyFileSync(src, path.join(SFX_DIR, name));
        return json(res, 200, { file: name, label: String(v.name || 'Voicemail').slice(0, 24) });
    }
    if ((vmm = p.match(/^\/api\/voicemail\/([a-f0-9]{18})\/mark$/)) && m === 'POST') {
        const r = vm.mark(vmm[1], await readJson(req)); hub.pushAll();
        return r ? json(res, 200, r) : json(res, 404, { error: 'Not found.' });
    }
    if (p === '/api/library/match') return json(res, 200, lib.match(url.searchParams.get('q'), 10));
    if (p === '/api/library/random' && m === 'POST') {
        const { n, exclude } = await readJson(req);
        return json(res, 200, lib.random(Math.max(1, Math.min(50, Number(n) || 10)), Array.isArray(exclude) ? exclude.slice(0, 500) : []));
    }
    if (p === '/api/requests/fill' && m === 'POST') {
        const reqId = String(url.searchParams.get('reqId') || '');
        if (!/^[a-f0-9]{10}$/.test(reqId)) return json(res, 400, { error: 'Unknown request.' });
        try {
            let file;
            if (/json/.test(req.headers['content-type'] || '')) file = await fetchForRequest((await readJson(req)).url);
            else {
                const body = await readBody(req, 80 * 1024 * 1024);
                const ext = sniffAudio(body);
                if (!ext) return json(res, 415, { error: 'That is not an audio file this can play.' });
                file = uniquePath(lib.REQ_DIR, safeName(url.searchParams.get('name') || 'request').replace(/\.[^.]+$/, '') + ext);
                fs.writeFileSync(file, body);
            }
            const t = lib.addFile(file);
            hub.toStudio({ t: 'cmd', c: 'queue.fill', a: { reqId, id: t.id } });
            return json(res, 200, { ok: true, title: t.title, artist: t.artist });
        } catch (e) { return json(res, 400, { error: e.message }); }
    }
    if (p === '/api/library/scan' && m === 'POST') return json(res, 200, await lib.scan());
    if (p === '/api/playlists' && m === 'GET') return json(res, 200, lib.listPlaylists());
    if (p === '/api/playlists' && m === 'POST') return json(res, 200, lib.savePlaylist(await readJson(req)));
    let mm;
    if ((mm = p.match(/^\/api\/playlists\/([\w-]+)$/))) {
        if (m === 'DELETE') { lib.deletePlaylist(mm[1]); return json(res, 200, { ok: true }); }
        const pl = lib.getPlaylist(mm[1]);
        return pl ? json(res, 200, pl) : json(res, 404, { error: 'No such playlist.' });
    }
    if (p === '/api/tracks' && m === 'POST') {
        // Resolve ids to display info (for queues built elsewhere).
        const { ids } = await readJson(req);
        return json(res, 200, (ids || []).slice(0, 500).map(id => lib.publicTrack(lib.track(id))).filter(Boolean));
    }

    /* soundboard */
    if (p === '/api/sfx' && m === 'GET') {
        return json(res, 200, fs.readdirSync(SFX_DIR).filter(f => lib.AUDIO_EXT.has(path.extname(f).toLowerCase())));
    }
    if (p === '/api/sfx' && m === 'POST') {
        const body = await readBody(req, 15 * 1024 * 1024);
        const ext = sniffAudio(body);
        if (!ext) return json(res, 415, { error: 'That is not an audio file this can play.' });
        let name = safeName(url.searchParams.get('name') || 'sound').replace(/\.[^.]+$/, '') + ext;
        let i = 1;
        while (fs.existsSync(path.join(SFX_DIR, name))) name = name.replace(/(-\d+)?(\.\w+)$/, `-${i++}$2`);
        fs.writeFileSync(path.join(SFX_DIR, name), body);
        return json(res, 200, { file: name });
    }
    if (p === '/api/sfx/banks' && m === 'GET') {
        try { return json(res, 200, JSON.parse(fs.readFileSync(BANKS, 'utf8'))); } catch { return json(res, 200, { banks: [] }); }
    }
    if (p === '/api/sfx/banks' && m === 'POST') {
        const b = await readJson(req);
        if (!Array.isArray(b.banks)) return json(res, 400, { error: 'Expected { banks: [...] }' });
        fs.writeFileSync(BANKS, JSON.stringify({ banks: b.banks.slice(0, 20) }, null, 2));
        hub.toStudio({ t: 'banks-changed' });
        return json(res, 200, { ok: true });
    }
    if ((mm = p.match(/^\/media\/sfx\/(.+)$/))) return sendFile(req, res, path.join(SFX_DIR, safeName(mm[1])));

    /* recordings */
    if (p === '/api/recordings') return json(res, 200, listRecordings());
    if ((mm = p.match(/^\/recordings\/calls\/(.+)$/))) return sendFile(req, res, path.join(CALLS_DIR, safeName(mm[1])), { download: true });
    if ((mm = p.match(/^\/recordings\/(.+)$/))) return sendFile(req, res, path.join(RECORDINGS_DIR, safeName(mm[1])), { download: true });

    /* ---------- studio-only ---------- */
    if (!trusted) return adminOnly();

    /* The network (Settings → Network): how this station is listed, and the hand-off picker's list. */
    if (p === '/api/network' && m === 'GET') {
        const waiting = network.waiting();
        return json(res, 200, { listing: listing(config), directory: network.directory(), address: engineUrl(), waiting: waiting === 'not public' ? '' : waiting, state: network.state, board: { joined: network.boardJoined() } });
    }
    // The creators' board: join once (the board checks this station is yours), then open it with a one-time link.
    if (p === '/api/network/board/join' && m === 'POST') {
        try { const member = await network.joinBoard(); save(); return json(res, 200, { ok: true, member }); }
        catch (e) { return json(res, 400, { error: e.message }); }
    }
    if (p === '/api/network/board/open' && m === 'POST') {
        try { return json(res, 200, { link: await network.boardLink() }); }
        catch (e) { return json(res, 400, { error: e.message }); }
    }
    /* Settings → Updates */
    if (p === '/api/updates' && m === 'GET') {
        if (url.searchParams.get('check')) await updater.check(url.searchParams.get('check') === 'now').catch(() => {});
        return json(res, 200, updater.status());
    }
    if (p === '/api/updates' && m === 'POST') {
        const b = await readJson(req).catch(() => ({}));
        if (typeof b.auto === 'boolean') { config.updates = { ...(config.updates || {}), auto: b.auto }; save(); }
        return json(res, 200, updater.status());
    }
    if (p === '/api/updates/install' && m === 'POST') {
        try { return json(res, 200, { ok: true, ...(await updater.install()) }); }
        catch (e) { return json(res, 400, { error: e.message }); }
    }
    if (p === '/api/network/stations' && m === 'GET') {
        try {
            const me = engineUrl().replace(/\/+$/, '');
            const all = await network.stations();
            return json(res, 200, { stations: all.filter(s => s.url !== me) });
        } catch (e) { return json(res, 502, { error: e.message }); }
    }

    /* Report a problem: facts and the log's last lines, secrets blanked (engine/report.js). */
    if (p === '/api/report' && m === 'GET') {
        const src = source.status(), lib0 = lib.info(), tn = tunnel.status();
        return json(res, 200, { url: REPORT_URL, text: report({
            'Stream': `${config.source.type}${config.source.host ? '' : ' (not set up)'}, ${src.state}${src.error ? ': ' + src.error : ''}`,
            'Between shows': `${autodjMode(config)}${autodjMode(config) === 'station' ? (stationDj.playing() ? ', playing' : stationDj.empty ? ', no MP3s to play' : ', not playing') : ''}`,
            'Live': hub.live.on ? 'yes' : 'no',
            'Music': `${lib0.count} tracks in ${lib0.folders.length} folder(s)`,
            'Tunnel': config.tunnel.mode === 'off' ? 'off' : `${config.tunnel.mode}, ${tn.state || '?'}`,
            'Listener site': (config.site && config.site.mode) || 'own',
            'Network': listing(config) + (listing(config) === 'public' ? ` → ${network.directory() || 'no directory set'}${network.state.listed ? ', listed' : network.state.error ? ', ' + network.state.error : ''}` : ''),
            'Listeners now': hub.listenerCount()
        }) });
    }

    /* Tracks (the multitrack recorder): projects, takes, exports. */
    if (p.startsWith('/api/daw/')) {
        try {
            if (p === '/api/daw/projects' && m === 'GET') return json(res, 200, daw.list());
            if (p === '/api/daw/projects' && m === 'POST') return json(res, 200, daw.create((await readJson(req)).name));
            if ((mm = p.match(/^\/api\/daw\/projects\/([a-f0-9]{12})$/))) {
                if (m === 'GET') return json(res, 200, daw.get(mm[1]));
                if (m === 'POST') return json(res, 200, daw.save(mm[1], await readJson(req, 4 * 1024 * 1024)));
                if (m === 'DELETE') { daw.remove(mm[1]); return json(res, 200, { ok: true }); }
            }
            if ((mm = p.match(/^\/api\/daw\/projects\/([a-f0-9]{12})\/audio$/)) && m === 'POST') return json(res, 200, await daw.saveAudio(mm[1], req));
            if ((mm = p.match(/^\/api\/daw\/projects\/([a-f0-9]{12})\/audio\/([\w.]+)$/)) && m === 'GET') {
                const f = daw.audioPath(mm[1], mm[2]);
                return f ? sendFile(req, res, f, { cache: 'private, max-age=31536000, immutable' }) : json(res, 404, { error: 'Not found.' });
            }
            if ((mm = p.match(/^\/api\/daw\/projects\/([a-f0-9]{12})\/export$/)) && m === 'POST') return json(res, 200, await daw.saveExport(mm[1], req, url.searchParams.get('name')));
            if ((mm = p.match(/^\/api\/daw\/projects\/([a-f0-9]{12})\/reveal$/)) && m === 'POST') return json(res, 200, { dir: daw.reveal(mm[1]) });
            if ((mm = p.match(/^\/api\/daw\/projects\/([a-f0-9]{12})\/library$/)) && m === 'POST') {
                const file = await daw.toLibrary(mm[1], req, url.searchParams.get('name'), lib.MADE_DIR);
                const t = lib.addFile(file);
                return json(res, 200, { id: t.id, title: t.title, artist: t.artist, file: path.basename(file) });
            }
            return json(res, 404, { error: 'Not found.' });
        } catch (e) { return json(res, e.code && e.code >= 400 && e.code < 600 ? e.code : 400, { error: e.message }); }
    }

    if ((mm = p.match(/^\/media\/track\/(\w+)$/))) {
        const t = lib.track(mm[1]);
        return t ? sendFile(req, res, t.file) : json(res, 404, { error: 'Track not found.' });
    }
    /* Voicemail cleaning: only the studio ever touches the raw bytes, and
       only to hand them to its isolated decoder. */
    if ((vmm = p.match(/^\/api\/voicemail\/raw\/([a-f0-9]{18})$/))) {
        const f = vm.rawPath(vmm[1]);
        if (!f) return json(res, 404, { error: 'Not waiting.' });
        return sendFile(req, res, f, { download: true, headers: { 'Content-Type': 'application/octet-stream', 'Content-Security-Policy': "default-src 'none'; sandbox" } });
    }
    if ((vmm = p.match(/^\/api\/voicemail\/([a-f0-9]{18})\/clean$/)) && m === 'POST') {
        try {
            const mp3 = await readBody(req, 60 * 1024 * 1024);
            const v = vm.accept(vmm[1], mp3, url.searchParams.get('seconds'));
            hub.pushAll();
            hub.systemToConsoles(`New voicemail from ${v.name}`);
            return json(res, 200, v);
        } catch (e) { return json(res, 400, { error: e.message }); }
    }
    if ((vmm = p.match(/^\/api\/voicemail\/([a-f0-9]{18})\/reject$/)) && m === 'POST') {
        vm.reject(vmm[1]); hub.pushAll(); return json(res, 200, { ok: true });
    }
    if (p === '/api/recordings/call' && m === 'POST') {
        // A finished call from the studio's own recorder.
        const body = await readBody(req, 300 * 1024 * 1024);
        const ext = url.searchParams.get('ext') === 'webm' ? 'webm' : 'mp3';
        const ok = ext === 'mp3' ? vm.sniff(body) === 'mp3' : vm.sniff(body) === 'webm';
        if (!ok) return json(res, 415, { error: 'Not the expected audio.' });
        const file = saveCall({ body, name: url.searchParams.get('name'), at: url.searchParams.get('at'), seconds: url.searchParams.get('seconds'), ext });
        hub.pushAll();
        return json(res, 200, { file });
    }
    if (p === '/api/voicemail/pending') return json(res, 200, { ids: vm.pending(), settings: vm.settings() });
    if (p === '/api/export/listener') {
        // One self-contained file to host anywhere. It works with the PC
        // off (AutoDJ info, requests and chat go straight to the hosting
        // panel and Chattable) and joins the studio whenever someone is live.
        const engine = String(url.searchParams.get('engine') || '').replace(/\/+$/, '');
        const html = buildStandalone(engine);
        res.writeHead(200, {
            'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', ...SECURITY,
            'Content-Disposition': 'attachment; filename="listen.html"'
        });
        return res.end(html);
    }
    if (p === '/api/source/test' && m === 'POST') {
        try {
            const r = await source.test();
            config.source.sourcePort = r.port; config.source.loginStyle = r.style; save();
            return json(res, 200, { ok: true, port: r.port, style: r.style });
        } catch (e) { return json(res, 200, { ok: false, error: e.message }); }
    }
    if (p === '/api/djs' && m === 'POST') {
        try { const d = setDj(await readJson(req)); hub.pushAll(); return json(res, 200, d); }
        catch (e) { return json(res, 400, { error: e.message }); }
    }
    if ((mm = p.match(/^\/api\/djs\/([\w.-]+)$/)) && m === 'DELETE') { removeDj(mm[1]); hub.pushAll(); return json(res, 200, { ok: true }); }
    // The first-run page: the station itself (engine/setup.js). At the studio only.
    if (p === '/api/setup') {
        if (!trusted) return adminOnly();
        if (m === 'GET') return json(res, 200, { ...setupState(), musicHome: MUSIC_HOME, server: !!config.studio.url, address: engineUrl(),
            // Where the studio can open the listener page to preview a look: its address, or this machine.
            preview: engineUrl() || (config.studio.url ? '' : `http://127.0.0.1:${config.ports.public}`) });
        if (m !== 'POST') return json(res, 405, { error: 'Method not allowed.' });
        let changed;
        try { changed = applySetup(await readJson(req)); } catch (e) { return json(res, 400, { error: e.message }); }
        if (changed.video) onStation('tv', {});
        else if (changed.station || changed.site || changed.chat) onStation('config', {});
        if (changed.network) hub.onNetwork();
        hub.pushAll();
        return json(res, 200, setupState());
    }
    // Songs sent from the browser (a station on a server has no folder to point at): into the
    // station's own music folder, then into the library.
    if (p === '/api/music/upload' && m === 'POST') {
        const CTRL = /[\u0000-\u001f<>:"|?*]/g;      // not in a file name on any system
        if (!trusted) return adminOnly();
        const name = String(url.searchParams.get('name') || '').normalize('NFC');
        const base = path.basename(name.replace(/\\/g, '/')).replace(CTRL, '').replace(/^\.+/, '').trim().slice(0, 180);
        if (!base || !lib.AUDIO_EXT.has(path.extname(base).toLowerCase())) return json(res, 415, { error: 'Only music files (mp3, m4a, ogg, opus, wav, flac).' });
        let body;
        try { body = await readBody(req, 400 * 1024 * 1024); } catch (e) { return json(res, e.code === 413 ? 413 : 400, { error: e.code === 413 ? 'That file is over 400 MB.' : 'Upload failed.' }); }
        // Into a subfolder ("album/song.mp3") when the browser sent a folder.
        const sub = String(url.searchParams.get('dir') || '').split(/[\\/]/).map(s => s.replace(CTRL, '').replace(/^\.+/, '').trim().slice(0, 80)).filter(Boolean).slice(0, 4);
        const dir = path.join(MUSIC_HOME, ...sub);
        if (!path.resolve(dir).startsWith(path.resolve(MUSIC_HOME) + path.sep) && path.resolve(dir) !== path.resolve(MUSIC_HOME)) return json(res, 400, { error: 'Bad folder.' });
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, base), body);
        if (!config.music.folders.includes(MUSIC_HOME)) { config.music.folders = [...config.music.folders, MUSIC_HOME]; save(); }
        if (url.searchParams.get('last') === '1') lib.scan().then(() => hub.pushAll());
        return json(res, 200, { ok: true });
    }
    if (p === '/api/music/folders' && m === 'POST') {
        const { folders } = await readJson(req);
        const ok = (folders || []).map(String).map(f => f.trim()).filter(f => f && fs.existsSync(f) && fs.statSync(f).isDirectory());
        config.music.folders = [...new Set(ok)]; save();
        lib.scan().then(() => hub.pushAll());
        return json(res, 200, { folders: config.music.folders, rejected: (folders || []).length - ok.length });
    }
    // Settings → Links: the station's extras.json, edited in the studio and published with the rest.
    if (p === '/api/extras') {
        if (!trusted) return adminOnly();
        const ps = publishSettings();
        const from = ps.site ? `https://${ps.site}.neocities.org/${ps.dir}/extras.json` : '';
        if (m === 'GET') return json(res, 200, { extras: extras.get(), from, publishing: !!ps.key });
        if (m !== 'POST') return json(res, 405, { error: 'Method not allowed.' });
        const b = await readJson(req, 256 * 1024);
        try {
            if (b.import) {
                if (!from) throw new Error('Link the Neocities site first (Settings → Keep a Neocities site up to date).');
                await extras.importFrom(from);
            } else extras.setLinks(b.links);
        } catch (e) { return json(res, 400, { error: e.message }); }
        if (!b.import && ps.key) publisher.soon(engineUrl(), 500);
        hub.pushAll();
        return json(res, 200, { extras: extras.get(), from, publishing: !!ps.key });
    }
    // Settings → Social media and 📢 Blast: the account keys are set and used only at the host PC.
    if (p === '/api/social') {
        if (!trusted) return adminOnly();
        const r = await social.api(m, m === 'POST' ? await readJson(req) : null);
        return json(res, r.code, r.body);
    }
    if (p === '/api/publish' && m === 'POST') {
        // The key unlocks the whole site: it is set and used only at the host PC.
        if (!trusted) return adminOnly();
        const b = await readJson(req);
        try {
            if (typeof b.key === 'string' && b.key.trim()) {
                const site = await checkKey(b.key.trim());
                savePublish({ key: b.key.trim(), site });
            }
            if (b.forget) savePublish({ key: '', site: '' });
            if ('auto' in b) savePublish({ auto: b.auto });
            if (typeof b.dir === 'string') savePublish({ dir: b.dir });
            let r = null;
            if (b.now && publishSettings().key) r = await publisher.publish(engineUrl(), { force: !!b.force });
            hub.pushAll();
            return json(res, 200, { ...publisher.status(), sent: r ? r.sent : 0 });
        } catch (e) {
            hub.pushAll();
            return json(res, 400, { error: e.message });
        }
    }
    if (p === '/api/tunnel' && m === 'POST') {
        const t = await readJson(req);
        if (t.install) {
            try { await installTunnel(); } catch (e) { return json(res, 500, { error: 'Could not download cloudflared: ' + e.message }); }
        }
        if (t.mode) config.tunnel.mode = ['off', 'quick', 'named'].includes(t.mode) ? t.mode : 'quick';
        if (typeof t.token === 'string' && t.token) config.tunnel.token = t.token.trim();
        if (typeof t.publicUrl === 'string') config.tunnel.publicUrl = t.publicUrl.trim().replace(/\/+$/, '');
        save();
        tunnel.start(config.tunnel, config.ports.public);
        return json(res, 200, tunnel.status());
    }

    return json(res, 404, { error: 'No such endpoint.' });
}

function handler(trusted) {
    return (req, res) => {
        route(req, res, trusted).catch((e) => {
            if (!res.headersSent) json(res, e.code >= 400 && e.code < 600 ? e.code : 500, { error: e.message });
            else res.destroy();
        });
    };
}

/* =============================================================
   SERVERS
   ============================================================= */

const studioServer = http.createServer(handler(true));
const publicServer = http.createServer(handler(false));

const studioWs = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024 });
const audioWs = new WebSocketServer({ noServer: true, maxPayload: 2 * 1024 * 1024 });
const publicWs = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });

studioServer.on('upgrade', (req, sock, head) => {
    const url = new URL(req.url, 'http://x');
    const origin = req.headers.origin || '';
    if (!studioOriginOk(origin) || !studioHostOk(String(req.headers.host || ''))) return sock.destroy();
    if (url.pathname === '/ws') studioWs.handleUpgrade(req, sock, head, (ws) => hub.connect(alive(ws), { trusted: true, claim: Number(url.searchParams.get('claim')) || 0 }));
    else if (url.pathname === '/audio') audioWs.handleUpgrade(req, sock, head, (ws) => onAudio(alive(ws)));
    else sock.destroy();
});

const perIp = new Map();
publicServer.on('upgrade', (req, sock, head) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname !== '/ws') return sock.destroy();
    // Through the tunnel every visitor arrives from 127.0.0.1, with their
    // real address in cf-connecting-ip. Without that header a loopback
    // connection is someone at this PC (testing, a second tab) — no cap.
    const cf = req.headers['cf-connecting-ip'];
    const loopback = /^(::1|127\.|::ffff:127\.)/.test(req.socket.remoteAddress || '');
    const ip = cf || req.socket.remoteAddress;
    if ((cf || !loopback) && (perIp.get(ip) || 0) >= 8) return sock.destroy();
    publicWs.handleUpgrade(req, sock, head, (ws) => {
        perIp.set(ip, (perIp.get(ip) || 0) + 1);
        ws.on('close', () => { const n = (perIp.get(ip) || 1) - 1; n ? perIp.set(ip, n) : perIp.delete(ip); });
        hub.connect(alive(ws), { trusted: false, session: url.searchParams.get('session'), addr: cf || (loopback ? '' : ip) });   // this PC itself: never banned by address
    });
});

/** Encoded MP3 from the studio. Out to the server, into the recording. */
function onAudio(ws) {
    ws.on('message', (data, isBinary) => {
        if (!isBinary) return;
        if (hub.live.on) source.write(data);
        recorder.write(data);
    });
}

/* Heartbeat: phones that sleep leave half-open sockets behind.
   handleUpgrade() does not emit 'connection', so every accepted
   socket is registered here explicitly — a socket with no pong
   listener would be judged dead and cut after one interval. */
function alive(ws) {
    ws.isAlive = true;
    ws.on('pong', () => { ws.isAlive = true; });
    return ws;
}
setInterval(() => {
    for (const wss of [studioWs, publicWs, audioWs]) {
        for (const ws of wss.clients) {
            if (ws.isAlive === false) { ws.terminate(); continue; }
            ws.isAlive = false;
            try { ws.ping(); } catch {}
        }
    }
}, Number(process.env.LT_HEARTBEAT_MS) || 30000).unref();

/* AutoDJ song and listener count, from the broadcast server. Every 20 s,
   and again around when the song is due to end (the panel says how long
   it is), so a new song shows up within a couple of seconds, not up to 20
   late. Timed from when we saw the song change, not the panel's own
   clock, which doesn't agree with ours. */
let statsTimer = null, songSeen = 0, songLen = 0, chasing = 0;
async function pollStats() {
    clearTimeout(statsTimer);
    const s = await fetchStats(config.source).catch(() => null);
    // The silence watch is a listener on the broadcast server too; it isn't anyone.
    if (s && typeof s.listeners === 'number' && silence.connected()) s.listeners = Math.max(0, s.listeners - 1);
    // The station plays its own music: the stream server only adds the listener count.
    if (s && autodjMode(config) === 'station') { const n = s.listeners; Object.keys(s).forEach(k => delete s[k]); Object.assign(s, stationDj.nowInfo() || {}, { listeners: n }); }
    const changed = s && s.song !== hub.autodj.song;
    if (s && (changed || s.listeners !== hub.autodj.listeners)) {
        hub.autodj = s;
        hub.pushAll();
    }
    if (changed) { songSeen = Date.now(); songLen = Number(s.length) || 0; chasing = 0; }
    let wait = 20000;
    if (songLen > 0) {
        const left = songSeen + songLen - Date.now();
        if (left > 3000) wait = Math.min(wait, left - 2000);
        else if (chasing++ < 15) wait = 2000;              // due now: look every 2 s for a while
    }
    statsTimer = setTimeout(pollStats, wait);
    statsTimer.unref();
}
setInterval(() => { if (hub.live.on || recorder.active) hub.saveSession(); }, 15000).unref();

/* =============================================================
   BOOT
   ============================================================= */

const STUDIO_PREFS = path.join(DATA, 'studio-prefs.json');

/** The studio opens in the browser. */
function openStudio(url) { openBrowser(url); }

function openBrowser(url) {
    const cmd = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]]
        : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
    try { spawn(cmd[0], cmd[1], { detached: true, stdio: 'ignore', windowsHide: true }).unref(); } catch {}
}

const bindPublic = args.has('--lan') ? '0.0.0.0' : '127.0.0.1';

studioServer.listen(config.ports.studio, '127.0.0.1', () => {
    publicServer.listen(config.ports.public, bindPublic, async () => {
        const studioUrl = `http://127.0.0.1:${config.ports.studio}`;
        console.log('');
        console.log('  SELFCAST STUDIO — station engine');
        console.log(`  Studio   ${studioUrl}      (this PC only)`);
        console.log(`  Public   http://127.0.0.1:${config.ports.public}      (listeners, callers, remote DJs)`);
        console.log(`  Data     ${DATA}`);
        console.log('');
        if (config.tunnel.mode !== 'off' && !args.has('--no-tunnel')) tunnel.start(config.tunnel, config.ports.public);
        tunnel.on('status', (s) => { if (s.state === 'up') console.log(`  Tunnel   ${s.url}`); });
        lib.scan().then(() => { hub.pushAll(); stationDj.start(); });
        network.start();
        if (!process.env.LT_NO_UPDATES) updater.start();
        pollStats();
        if (!process.env.LT_NO_EMOTE_SEED) emotes.seed(() => hub.pushAll()).catch(() => {});      // tests: no downloads
        tv.start();
        // Bring the listener site up to date even if the tunnel never comes up.
        publisher.soon(engineUrl(), 25000);
        if (!args.has('--no-open')) openStudio(studioUrl);
    });
});

// SIGHUP: on Windows, closing the start.bat window.
let leaving = false;
async function shutdown(code = 0) {
        if (leaving) return;
        leaving = true;
        console.log(code === RESTART_CODE ? '\n  Restarting for the update…' : '\n  Shutting down…');
        stationDj.stop();
        network.stop();
        updater.stop();
        source.stop();
        recorder.stop();
        tunnel.stop();
        silence.stop();
        // Listener pages stop looking for a studio that is not there.
        tv.off();                       // nobody will be watching YouTube for the pages now
        await publisher.goodbye();
        setTimeout(() => process.exit(code), 300);
}
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => shutdown(0));
