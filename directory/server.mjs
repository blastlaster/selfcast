#!/usr/bin/env node
/* SelfCast network directory: the phone book of public stations.

   It holds a list and nothing else: no audio, no chat, no accounts. Listening,
   chat and calls always go straight to each station's own server.

   A station asks to be listed by POSTing its address to /api/checkin. The
   directory then reads that address's own /api/status and lists the station
   only if the station itself says it is public. It re-reads every listed
   station every few minutes, so a station that stops or turns private drops
   to "offline" and then out of the list.

   Run:  node directory/server.mjs     (listens on 127.0.0.1:7800; put Caddy or
         nginx in front for HTTPS: see directory/README.md)

   Settings (environment):
     DIRECTORY_PORT        default 7800
     DIRECTORY_HOST        default 127.0.0.1
     DIRECTORY_DATA        folder for stations.json, reports.jsonl, blocked.txt
                           (default ./directory-data)
     DIRECTORY_NAME        shown on the page (default "SelfCast network")
     DIRECTORY_ALLOW_LOCAL=1  allow stations on this machine or a private
                           network (testing only)
     DIRECTORY_TRUST_PROXY=1  take the visitor's address from X-Forwarded-For
                           (set it when behind Caddy/nginx)
*/
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import dns from 'node:dns/promises';
import net from 'node:net';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const env = process.env;
const NAME = env.DIRECTORY_NAME || 'SelfCast network';
const RECHECK_MS = Number(env.DIRECTORY_RECHECK_MS) || 3 * 60e3;   // re-read each station this often
const DROP_AFTER_MS = 3 * 24 * 3600e3;                            // unreachable this long: out of the list
const OFFLINE_AFTER_MS = 10 * 60e3;                               // no good read this long: shown offline

/* ---------- addresses ---------- */

/** Private, loopback, link-local and other non-public ranges. */
export function privateAddress(ip) {
    if (net.isIPv4(ip)) {
        const [a, b] = ip.split('.').map(Number);
        return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) ||
            (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
    }
    const v = ip.toLowerCase();
    if (v.startsWith('::ffff:')) return privateAddress(v.slice(7));
    return v === '::' || v === '::1' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe8') || v.startsWith('fe9') ||
        v.startsWith('fea') || v.startsWith('feb') || v.startsWith('ff');
}

/** A station's address as the directory keeps it: https (or http when testing locally), origin only. */
export function stationOrigin(u, { allowLocal = false } = {}) {
    let url;
    try { url = new URL(String(u || '').trim()); } catch { return ''; }
    if (url.username || url.password) return '';
    if (url.protocol !== 'https:' && !(allowLocal && url.protocol === 'http:')) return '';
    return url.origin;
}

/* ---------- the directory ---------- */

export class Directory {
    constructor({ dataDir, fetch = globalThis.fetch, lookup = (h) => dns.lookup(h, { all: true }), allowLocal = false, now = Date.now }) {
        Object.assign(this, { dataDir, fetch, lookup, allowLocal, now });
        fs.mkdirSync(dataDir, { recursive: true });
        this.file = path.join(dataDir, 'stations.json');
        this.stations = new Map();
        try { for (const s of JSON.parse(fs.readFileSync(this.file, 'utf8'))) this.stations.set(s.url, s); } catch {}
        this.blockedAt = 0; this.blocked = new Set();
        this.busy = new Map();       // url → the read under way (one at a time per station)
    }

    save() {
        const tmp = this.file + '.tmp';
        fs.writeFileSync(tmp, JSON.stringify([...this.stations.values()], null, 1));
        fs.renameSync(tmp, this.file);
    }

    /** blocked.txt: one host per line (# for notes). Read again whenever it changes. */
    isBlocked(origin) {
        const f = path.join(this.dataDir, 'blocked.txt');
        try {
            const m = fs.statSync(f).mtimeMs;
            if (m !== this.blockedAt) {
                this.blockedAt = m;
                this.blocked = new Set(fs.readFileSync(f, 'utf8').split(/\r?\n/).map(l => l.replace(/#.*/, '').trim().toLowerCase()).filter(Boolean));
            }
        } catch { this.blocked = new Set(); this.blockedAt = 0; }
        try { return this.blocked.has(new URL(origin).hostname.toLowerCase()); } catch { return true; }
    }

    async safeHost(origin) {
        if (this.allowLocal) return true;
        const host = new URL(origin).hostname.replace(/^\[|\]$/g, '');
        if (/^localhost$/i.test(host) || /\.(localhost|local|internal|lan|home)$/i.test(host)) return false;
        const addrs = net.isIP(host) ? [{ address: host }] : await this.lookup(host).catch(() => []);
        return addrs.length > 0 && !addrs.some(a => privateAddress(a.address));
    }

    /** Read the station's own status and list (or unlist) it. → { listed, reason } */
    async verify(origin) {
        if (this.busy.has(origin)) return this.busy.get(origin);
        const p = this._verify(origin).finally(() => this.busy.delete(origin));
        this.busy.set(origin, p);
        return p;
    }

    async _verify(origin) {
        if (this.isBlocked(origin)) { this.remove(origin); return { listed: false, reason: 'this station is not allowed in the directory' }; }
        if (!(await this.safeHost(origin))) return { listed: false, reason: 'that address is not on the public internet' };
        const known = this.stations.get(origin);
        let st;
        try {
            const r = await this.fetch(origin + '/api/status', { redirect: 'error', signal: AbortSignal.timeout(10e3), headers: { accept: 'application/json' } });
            if (!r.ok) throw new Error('HTTP ' + r.status);
            const text = await r.text();
            if (text.length > 512e3) throw new Error('answer too large');
            st = JSON.parse(text);
        } catch (e) {
            if (known) { known.fails = (known.fails || 0) + 1; known.error = String(e.message || e).slice(0, 120); this.save(); }
            return { listed: !!known, reason: 'could not read ' + origin + '/api/status (' + String(e.message || e).slice(0, 80) + ')' };
        }
        const s = st && st.station;
        if (!s || typeof s.name !== 'string') { this.remove(origin); return { listed: false, reason: 'that address is not a SelfCast station' }; }
        if (s.network !== 'public') { this.remove(origin); return { listed: false, reason: 'the station is not set to Public (Settings → Network)' }; }
        const str = (v, n) => (typeof v === 'string' ? v : '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
        const hex = (v) => (/^#[0-9a-f]{3,8}$/i.test(v || '') ? v : '');
        const t = this.now();
        this.stations.set(origin, {
            url: origin,
            name: str(s.name, 60) || origin,
            tagline: str(s.tagline, 140),
            genre: str(s.genre, 40),
            accent: hex(s.accent),
            listenUrl: stationOrigin(s.listenUrl) ? str(s.listenUrl, 300) : '',
            live: !!st.live,
            dj: st.live ? str(st.dj, 60) : '',
            show: st.live ? str(st.show, 100) : '',
            song: !st.live && st.autodj ? str(st.autodj.song, 140) : '',
            offAir: !st.live && !!st.offAir,
            listeners: Number.isFinite(st.listeners) ? Math.max(0, Math.min(1e6, Math.round(st.listeners))) : null,
            firstSeen: known ? known.firstSeen : t,
            checkedAt: t,
            fails: 0
        });
        this.save();
        return { listed: true };
    }

    remove(origin) { if (this.stations.delete(origin)) this.save(); }

    /** Re-read stations not read lately; drop ones gone for days. */
    async sweep() {
        const t = this.now();
        for (const s of [...this.stations.values()]) {
            if (t - s.checkedAt > DROP_AFTER_MS) { this.remove(s.url); continue; }
            if (t - s.checkedAt > RECHECK_MS - 5e3) await this.verify(s.url).catch(() => {});
        }
    }

    /** The public list: live first, then AutoDJ, then offline; busiest first within each. */
    list() {
        const t = this.now();
        const rank = (s) => (s.state === 'live' ? 0 : s.state === 'autodj' ? 1 : 2);
        return [...this.stations.values()]
            .filter(s => !this.isBlocked(s.url))
            .map(s => {
                const stale = t - s.checkedAt > OFFLINE_AFTER_MS;
                const state = stale || s.offAir ? 'offline' : s.live ? 'live' : 'autodj';
                return {
                    url: s.url, name: s.name, tagline: s.tagline, genre: s.genre, accent: s.accent, listenUrl: s.listenUrl,
                    state, dj: state === 'live' ? s.dj : '', show: state === 'live' ? s.show : '', song: state === 'autodj' ? s.song : '',
                    listeners: state === 'offline' ? null : s.listeners, checkedAt: s.checkedAt
                };
            })
            .sort((a, b) => rank(a) - rank(b) || (b.listeners || 0) - (a.listeners || 0) || a.name.localeCompare(b.name));
    }

    report(origin, reason, who) {
        const line = JSON.stringify({ at: new Date(this.now()).toISOString(), url: origin, reason: String(reason || '').slice(0, 500), from: who });
        fs.appendFileSync(path.join(this.dataDir, 'reports.jsonl'), line + '\n');
    }
}

/* ---------- limits ---------- */

/** At most `n` per `ms` for each key. */
export function limiter(n, ms) {
    const hits = new Map();
    return (key, t = Date.now()) => {
        const h = (hits.get(key) || []).filter(x => t - x < ms);
        if (h.length >= n) { hits.set(key, h); return false; }
        h.push(t); hits.set(key, h);
        if (hits.size > 5000) for (const [k, v] of hits) if (!v.some(x => t - x < ms)) hits.delete(k);
        return true;
    };
}

/* ---------- web ---------- */

const PAGE = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'page.html'), 'utf8');
const RULES = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'rules.html'), 'utf8');

export function createServer(dir, { trustProxy = false } = {}) {
    const perIp = limiter(30, 60e3), perStation = limiter(3, 60e3), reports = limiter(5, 3600e3);
    const ipOf = (req) => (trustProxy && String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()) || req.socket.remoteAddress || '';
    const send = (res, code, body, type = 'application/json; charset=utf-8', extra = {}) => {
        res.writeHead(code, { 'content-type': type, 'x-content-type-options': 'nosniff', 'cache-control': 'no-store', ...extra });
        res.end(typeof body === 'string' ? body : JSON.stringify(body));
    };
    const readBody = (req) => new Promise((ok, fail) => {
        let b = '';
        req.on('data', d => { b += d; if (b.length > 4096) { fail(new Error('too large')); req.destroy(); } });
        req.on('end', () => { try { ok(JSON.parse(b || '{}')); } catch { fail(new Error('not JSON')); } });
        req.on('error', fail);
    });
    const html = { 'content-security-policy': "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" };

    return http.createServer(async (req, res) => {
        const u = new URL(req.url, 'http://x');
        const p = u.pathname, m = req.method;
        try {
            if (m === 'OPTIONS') return send(res, 204, '', 'text/plain', { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET', 'access-control-max-age': '86400' });
            if (p === '/api/stations' && m === 'GET')
                return send(res, 200, { name: NAME, stations: dir.list() }, undefined, { 'access-control-allow-origin': '*', 'cache-control': 'public, max-age=30' });
            if (p === '/api/checkin' && m === 'POST') {
                const ip = ipOf(req);
                if (!perIp(ip)) return send(res, 429, { error: 'too many check-ins from this address; try again in a minute' });
                const b = await readBody(req);
                const origin = stationOrigin(b.url, { allowLocal: dir.allowLocal });
                if (!origin) return send(res, 400, { error: 'the station address must be https://… (no login, no path)' });
                if (!perStation(origin)) return send(res, 429, { error: 'this station checked in a moment ago' });
                return send(res, 200, await dir.verify(origin));
            }
            if (p === '/api/report' && m === 'POST') {
                const ip = ipOf(req);
                if (!reports(ip)) return send(res, 429, { error: 'thanks, we have your reports; try again later' });
                const b = await readBody(req);
                const origin = stationOrigin(b.url, { allowLocal: true });
                if (!origin || !dir.stations.has(origin)) return send(res, 400, { error: 'that station is not in the list' });
                const reason = String(b.reason || '').trim();
                if (reason.length < 3) return send(res, 400, { error: 'say what is wrong' });
                dir.report(origin, reason, crypto.createHash('sha256').update(ip + NAME).digest('hex').slice(0, 12));
                return send(res, 200, { ok: true });
            }
            if (p === '/health') return send(res, 200, { ok: true, stations: dir.stations.size });
            if (p === '/rules' && m === 'GET') return send(res, 200, RULES.replaceAll('{{NAME}}', esc(NAME)), 'text/html; charset=utf-8', html);
            if (p === '/' && m === 'GET') return send(res, 200, PAGE.replaceAll('{{NAME}}', esc(NAME)), 'text/html; charset=utf-8', html);
            return send(res, 404, { error: 'not found' });
        } catch (e) {
            return send(res, 400, { error: String(e.message || e).slice(0, 100) });
        }
    });
}

const esc = (s) => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ---------- run ---------- */

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const dir = new Directory({ dataDir: path.resolve(env.DIRECTORY_DATA || 'directory-data'), allowLocal: env.DIRECTORY_ALLOW_LOCAL === '1' });
    const port = Number(env.DIRECTORY_PORT) || 7800, host = env.DIRECTORY_HOST || '127.0.0.1';
    createServer(dir, { trustProxy: env.DIRECTORY_TRUST_PROXY === '1' }).listen(port, host, () =>
        console.log(`${NAME} directory on http://${host}:${port} · data in ${dir.dataDir} · ${dir.stations.size} station(s)`));
    const tick = () => dir.sweep().catch(e => console.error('sweep:', e.message));
    setInterval(tick, 60e3);
    setTimeout(tick, 5e3);
}
