/* The creators' board: where station owners find, contact and work with
   each other. It runs inside the network server (server.mjs), at /board.

   Members are stations, not people with passwords. A station joins from its
   studio: the engine asks for a one-time code, serves it at its own
   /api/board-proof, and the board reads it back from the station's own
   address. That proves the request came from whoever runs that station. The
   station then gets a key it keeps in its settings, and the studio's "Open the
   board" trades the key for a one-time sign-in link.

   Levels work like the Interface's: posting earns XP (capped per day), being
   quoted earns a little, and starting threads unlocks at a level. Keepers
   (BOARD_KEEPERS) can pin, delete, ban and read reports. */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { stationOrigin, limiter, publicHost } from './common.mjs';

export const SECTIONS = [
    { id: 'collabs', name: 'Collabs', hint: 'Shows, mixes and projects to make together' },
    { id: 'guests', name: 'Guest spots & calls', hint: 'Be on someone\'s show, or have someone on yours' },
    { id: 'promo', name: 'Promo swaps', hint: 'Shout-outs, swapped promos, raids and hand-offs' },
    { id: 'help', name: 'Help & tech', hint: 'Setup, sound, servers, SelfCast questions' },
    { id: 'general', name: 'General', hint: 'Everything else' }
];

const DAY = 24 * 3600e3;
const ARCHIVE_AFTER = 30 * DAY;          // no reply this long: read-only, in the Archive
const POST_MAX = 4000, TITLE_MAX = 100, CONTACT_MAX = 160;

/** Level n needs 3·(n−1)² XP (as in the Interface). */
export const levelOf = (xp) => 1 + Math.floor(Math.sqrt(Math.max(0, xp) / 3));
export const xpFor = (level) => 3 * (level - 1) ** 2;

const rand = (n = 24) => crypto.randomBytes(n).toString('base64url');
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const idOf = (origin) => sha('member:' + origin).slice(0, 10);
const dayKey = (t) => new Date(t).toISOString().slice(0, 10);
const clean = (v, n) => String(v == null ? '' : v).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').replace(/\n{4,}/g, '\n\n\n').trim().slice(0, n);
const line = (v, n) => clean(v, n).replace(/\s+/g, ' ');

export class Board {
    /**
     * @param {object} o
     * @param {string} o.dataDir
     * @param {string[]} [o.keepers]       station addresses that moderate
     * @param {number} [o.threadLevel]     level that unlocks starting threads
     */
    constructor({ dataDir, keepers = [], threadLevel = 4, fetch = globalThis.fetch, lookup, allowLocal = false, now = Date.now }) {
        Object.assign(this, { fetch, lookup, allowLocal, now, threadLevel });
        this.dir = path.join(dataDir, 'board');
        fs.mkdirSync(this.dir, { recursive: true });
        this.keepers = new Set(keepers.map(k => stationOrigin(k, { allowLocal: true })).filter(Boolean));
        this.db = { members: {}, threads: [], next: 1, keys: {}, sessions: {} };
        try { Object.assign(this.db, JSON.parse(fs.readFileSync(path.join(this.dir, 'board.json'), 'utf8'))); } catch {}
        this.pending = new Map();           // origin → { nonce, exp } while a station proves itself
        this.links = new Map();             // one-time sign-in token → { id, exp }
        if (!this.db.threads.length) this.seed();
    }

    save() {
        const f = path.join(this.dir, 'board.json');
        fs.writeFileSync(f + '.tmp', JSON.stringify(this.db));
        fs.renameSync(f + '.tmp', f);
    }

    seed() {
        const t = this.now();
        this.db.threads.push({
            id: this.db.next++, section: 'general', title: 'Introduce your station', by: 'board', at: t, bump: t, pinned: true,
            posts: [{ no: 1, by: 'board', at: t, text: 'Welcome to the creators\' board. Say who you are, what your station plays, when you\'re live, and what you\'d like to make with other stations.' }]
        });
        this.save();
    }

    /* ---------- joining ---------- */

    async hostOk(origin) { return this.allowLocal || publicHost(origin, this.lookup); }

    /** Step 1: a station asks to join (or to get a new key). The engine serves the code at /api/board-proof. */
    async join(url) {
        const origin = stationOrigin(url, { allowLocal: this.allowLocal });
        if (!origin) throw new Error('the station address must be https://… (no login, no path)');
        if (!(await this.hostOk(origin))) throw new Error('that address is not on the public internet');
        const m = this.db.members[idOf(origin)];
        if (m && m.banned) throw new Error('this station is banned from the board');
        const nonce = rand(18);
        this.pending.set(origin, { nonce, exp: this.now() + 5 * 60e3 });
        return { nonce };
    }

    /** Step 2: read the code back from the station's own address; a match makes it a member and returns its key. */
    async verify(url) {
        const origin = stationOrigin(url, { allowLocal: this.allowLocal });
        const p = origin && this.pending.get(origin);
        if (!p || p.exp < this.now()) throw new Error('no join under way for that station; start again');
        if (!(await this.hostOk(origin))) throw new Error('that address is not on the public internet');
        let proof, status;
        try {
            proof = await this.read(origin + '/api/board-proof');
            status = await this.read(origin + '/api/status');
        } catch (e) { throw new Error('could not read the station: ' + e.message); }
        if (!proof || typeof proof.nonce !== 'string' || proof.nonce.length !== p.nonce.length ||
            !crypto.timingSafeEqual(Buffer.from(proof.nonce), Buffer.from(p.nonce))) throw new Error('the station did not show the right code');
        this.pending.delete(origin);
        const id = idOf(origin), t = this.now();
        const m = this.db.members[id] = this.db.members[id] || { id, url: origin, joined: t, xp: 0, contact: '', day: '', dayXp: 0, dayQuoteXp: 0, last: '' };
        if (m.banned) throw new Error('this station is banned from the board');
        this.refresh(m, status);
        // A new key each time: joining again (a lost key, a new computer) replaces the old one.
        for (const [k, v] of Object.entries(this.db.keys)) if (v === id) delete this.db.keys[k];
        const key = rand(32);
        this.db.keys[sha(key)] = id;
        this.save();
        return { key, member: this.publicMember(m) };
    }

    async read(url) {
        const r = await this.fetch(url, { redirect: 'error', signal: AbortSignal.timeout(10e3), headers: { accept: 'application/json' } });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const text = await r.text();
        if (text.length > 512e3) throw new Error('answer too large');
        return JSON.parse(text);
    }

    refresh(m, status) {
        const s = (status && status.station) || {};
        m.name = line(s.name, 60) || m.name || m.url;
        m.tagline = line(s.tagline, 140);
        m.genre = line(s.genre, 40);
        m.accent = /^#[0-9a-f]{3,8}$/i.test(s.accent || '') ? s.accent : '';
    }

    /** The studio's "Open the board": key → a sign-in link good for 2 minutes, once. */
    async link(key) {
        const id = this.db.keys[sha(String(key || ''))];
        const m = id && this.db.members[id];
        if (!m) throw new Error('this station is not a member (join again from Settings → Network)');
        if (m.banned) throw new Error('this station is banned from the board');
        this.read(m.url + '/api/status').then(st => { this.refresh(m, st); this.save(); }).catch(() => {});
        const t = rand(24);
        this.links.set(t, { id, exp: this.now() + 2 * 60e3 });
        return { token: t };
    }

    /** The sign-in page trades the one-time token for a session (a cookie). */
    session(token) {
        const l = this.links.get(String(token || ''));
        this.links.delete(String(token || ''));
        if (!l || l.exp < this.now()) throw new Error('that sign-in link has expired: press Open the board in your studio again');
        const s = rand(32);
        this.db.sessions[sha(s)] = { id: l.id, at: this.now() };
        // Keep the newest 10 sessions per member.
        const mine = Object.entries(this.db.sessions).filter(([, v]) => v.id === l.id).sort((a, b) => b[1].at - a[1].at);
        for (const [k] of mine.slice(10)) delete this.db.sessions[k];
        this.save();
        return s;
    }

    who(sessionCookie) {
        const s = sessionCookie && this.db.sessions[sha(sessionCookie)];
        const m = s && this.db.members[s.id];
        if (!m || m.banned) return null;
        if (this.now() - s.at > 90 * DAY) { delete this.db.sessions[sha(sessionCookie)]; return null; }
        return m;
    }

    signOut(sessionCookie) { if (sessionCookie) { delete this.db.sessions[sha(sessionCookie)]; this.save(); } }

    isKeeper(m) { return !!m && this.keepers.has(m.url); }

    /* ---------- reading ---------- */

    publicMember(m) {
        if (!m) return null;
        return { id: m.id, url: m.url, name: m.name, tagline: m.tagline || '', genre: m.genre || '', accent: m.accent || '', contact: m.contact || '',
            joined: m.joined, level: levelOf(m.xp), xp: m.xp, keeper: this.keepers.has(m.url), banned: !!m.banned };
    }

    author(by) {
        if (by === 'board') return { id: 'board', name: 'The board', keeper: true, level: 0 };
        const m = this.db.members[by];
        return m ? { id: m.id, name: m.name, url: m.url, accent: m.accent || '', level: levelOf(m.xp), keeper: this.keepers.has(m.url) } : { id: by, name: '?', level: 0 };
    }

    archived(t) { return !t.pinned && this.now() - t.bump > ARCHIVE_AFTER; }

    threads({ section, archive = false } = {}) {
        return this.db.threads
            .filter(t => !t.deleted && (!section || t.section === section) && this.archived(t) === archive)
            .sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || b.bump - a.bump)
            .map(t => ({ id: t.id, section: t.section, title: t.title, by: this.author(t.by), at: t.at, bump: t.bump, pinned: !!t.pinned,
                replies: t.posts.length - 1, last: t.posts[t.posts.length - 1].at }));
    }

    thread(id) {
        const t = this.db.threads.find(x => x.id === Number(id) && !x.deleted);
        if (!t) return null;
        return { id: t.id, section: t.section, title: t.title, at: t.at, bump: t.bump, pinned: !!t.pinned, archived: this.archived(t),
            posts: t.posts.map(p => ({ no: p.no, at: p.at, by: this.author(p.by), text: p.deleted ? '' : p.text, deleted: !!p.deleted })) };
    }

    members(q = '') {
        const s = String(q).toLowerCase().trim();
        return Object.values(this.db.members)
            .filter(m => !m.banned && (!s || [m.name, m.genre, m.tagline, m.url].some(v => String(v || '').toLowerCase().includes(s))))
            .sort((a, b) => b.xp - a.xp || a.name.localeCompare(b.name))
            .map(m => this.publicMember(m));
    }

    member(id) {
        const m = this.db.members[id];
        if (!m || m.banned) return null;
        const threads = this.db.threads.filter(t => !t.deleted && t.by === id).map(t => ({ id: t.id, title: t.title, section: t.section, at: t.at }));
        return { ...this.publicMember(m), threads };
    }

    /** Posts that quote yours, newest first. */
    repliesTo(m) {
        const mine = new Set();
        for (const t of this.db.threads) for (const p of t.posts) if (p.by === m.id) mine.add(p.no);
        const out = [];
        for (const t of this.db.threads) {
            if (t.deleted) continue;
            for (const p of t.posts) {
                if (p.by === m.id || p.deleted) continue;
                const q = quotes(p.text);
                if (q.some(n => mine.has(n))) out.push({ thread: t.id, title: t.title, no: p.no, at: p.at, by: this.author(p.by), text: p.text.slice(0, 200) });
            }
        }
        return out.sort((a, b) => b.at - a.at).slice(0, 50);
    }

    /* ---------- writing ---------- */

    canStart(m) { return this.isKeeper(m) || levelOf(m.xp) >= this.threadLevel; }

    /** XP for a post: +10 for a real one (12+ characters, not a repeat), up to 120 a day; +5 to each member quoted, up to 60 a day each. */
    earn(m, text) {
        const t = this.now(), d = dayKey(t);
        const reset = (x) => { if (x.day !== d) { x.day = d; x.dayXp = 0; x.dayQuoteXp = 0; } };
        reset(m);
        const flat = text.replace(/\s+/g, ' ').trim();
        if (flat.length >= 12 && flat !== m.last && m.dayXp < 120) { m.xp += 10; m.dayXp += 10; }
        m.last = flat;
        const quoted = new Set();
        for (const n of quotes(text)) {
            const p = this.post(n);
            if (p && p.by !== m.id && p.by !== 'board') quoted.add(p.by);
        }
        for (const id of quoted) {
            const q = this.db.members[id];
            if (!q) continue;
            reset(q);
            if (q.dayQuoteXp < 60) { q.xp += 5; q.dayQuoteXp += 5; }
        }
    }

    post(no) {
        for (const t of this.db.threads) { const p = t.posts.find(x => x.no === no); if (p) return p; }
        return null;
    }

    start(m, { section, title, text }) {
        if (!this.canStart(m)) throw new Error(`starting threads unlocks at level ${this.threadLevel} — reply in a few threads first`);
        if (!SECTIONS.some(s => s.id === section)) throw new Error('pick a section');
        title = line(title, TITLE_MAX); text = clean(text, POST_MAX);
        if (title.length < 3) throw new Error('give the thread a title');
        if (text.length < 2) throw new Error('write something');
        const t0 = this.now();
        if (!this.isKeeper(m) && this.db.threads.filter(t => t.by === m.id && t0 - t.at < DAY).length >= 2) throw new Error('two new threads a day at most');
        const no = this.db.next++;
        const t = { id: no, section, title, by: m.id, at: t0, bump: t0, posts: [{ no, by: m.id, at: t0, text }] };
        this.db.threads.push(t);
        this.earn(m, text);
        this.save();
        return { id: t.id };
    }

    reply(m, threadId, { text }) {
        const t = this.db.threads.find(x => x.id === Number(threadId) && !x.deleted);
        if (!t) throw new Error('no such thread');
        if (this.archived(t)) throw new Error('this thread is in the Archive');
        if (t.locked && !this.isKeeper(m)) throw new Error('this thread is closed');
        text = clean(text, POST_MAX);
        if (text.length < 2) throw new Error('write something');
        const no = this.db.next++, at = this.now();
        t.posts.push({ no, by: m.id, at, text });
        t.bump = at;
        this.earn(m, text);
        this.save();
        return { no };
    }

    profile(m, { contact }) {
        m.contact = line(contact, CONTACT_MAX);
        this.save();
        return this.publicMember(m);
    }

    /* ---------- moderation ---------- */

    remove(m, no) {
        for (const t of this.db.threads) {
            const p = t.posts.find(x => x.no === Number(no));
            if (!p) continue;
            if (p.by !== m.id && !this.isKeeper(m)) throw new Error('only your own posts');
            if (p === t.posts[0] && this.isKeeper(m)) t.deleted = true;      // a keeper deleting the first post removes the thread
            p.deleted = true; p.text = '';
            this.save();
            return { ok: true };
        }
        throw new Error('no such post');
    }

    keeperOnly(m) { if (!this.isKeeper(m)) throw new Error('keepers only'); }

    pin(m, threadId, on) {
        this.keeperOnly(m);
        const t = this.db.threads.find(x => x.id === Number(threadId));
        if (!t) throw new Error('no such thread');
        t.pinned = !!on; this.save();
        return { ok: true };
    }

    ban(m, memberId, on = true) {
        this.keeperOnly(m);
        const x = this.db.members[memberId];
        if (!x) throw new Error('no such member');
        if (this.keepers.has(x.url)) throw new Error('keepers can\'t be banned here');
        x.banned = !!on;
        if (on) {
            for (const [k, v] of Object.entries(this.db.sessions)) if (v.id === x.id) delete this.db.sessions[k];
            for (const [k, v] of Object.entries(this.db.keys)) if (v === x.id) delete this.db.keys[k];
        }
        this.save();
        return { ok: true };
    }

    report(m, no, reason) {
        if (!this.post(Number(no))) throw new Error('no such post');
        reason = line(reason, 500);
        if (reason.length < 3) throw new Error('say what is wrong');
        fs.appendFileSync(path.join(this.dir, 'reports.jsonl'), JSON.stringify({ at: new Date(this.now()).toISOString(), no: Number(no), reason, from: m.id }) + '\n');
        return { ok: true };
    }

    reports(m) {
        this.keeperOnly(m);
        let lines = [];
        try { lines = fs.readFileSync(path.join(this.dir, 'reports.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)); } catch {}
        const done = new Set(this.db.reportsDone || []);
        return lines.map((r, i) => ({ ...r, i })).filter(r => !done.has(r.i)).reverse().slice(0, 100).map(r => {
            const p = this.post(r.no);
            const t = p && this.db.threads.find(t => t.posts.includes(p));
            return { i: r.i, at: r.at, reason: r.reason, from: this.author(r.from), no: r.no, thread: t ? t.id : null, by: p ? this.author(p.by) : null, text: p && !p.deleted ? p.text.slice(0, 300) : '[deleted]' };
        });
    }

    dismiss(m, i) {
        this.keeperOnly(m);
        this.db.reportsDone = [...new Set([...(this.db.reportsDone || []), Number(i)])];
        this.save();
        return { ok: true };
    }
}

/** The post numbers a text quotes (>>123). */
export function quotes(text) {
    return [...String(text).matchAll(/>>(\d{1,9})\b/g)].map(m => Number(m[1]));
}

/* ---------- HTTP ---------- */

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FILES = { '/board': ['board.html', 'text/html; charset=utf-8'], '/board/': ['board.html', 'text/html; charset=utf-8'], '/board/board.js': ['board.js', 'text/javascript; charset=utf-8'], '/board/board.css': ['board.css', 'text/css; charset=utf-8'] };

/**
 * Handles /board and /board/api/… . Returns false for anything else.
 * Station-to-board calls (join, verify, link) carry no cookie; everything
 * else is a member's browser with its session cookie, and every change needs
 * the X-Board header, which other sites' pages can't send.
 */
export function boardHandler(board, { trustProxy = false, secureCookie = false, name = 'SelfCast network' } = {}) {
    const perIp = limiter(60, 60e3), joins = limiter(10, 3600e3), writes = limiter(8, 60e3), reportsLim = limiter(10, 3600e3);
    const ipOf = (req) => (trustProxy && String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()) || req.socket.remoteAddress || '';
    const send = (res, code, body, extra = {}) => {
        res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...extra });
        res.end(JSON.stringify(body));
    };
    const body = (req) => new Promise((ok, fail) => {
        let b = '';
        req.on('data', d => { b += d; if (b.length > 16384) { fail(new Error('too large')); req.destroy(); } });
        req.on('end', () => { try { ok(JSON.parse(b || '{}')); } catch { fail(new Error('not JSON')); } });
        req.on('error', fail);
    });
    const cookie = (req) => { const m = /(?:^|;\s*)sc_board=([\w-]{20,})/.exec(req.headers.cookie || ''); return m ? m[1] : ''; };
    const setCookie = (v, maxAge) => `sc_board=${v}; Path=/board; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secureCookie ? '; Secure' : ''}`;
    const csp = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

    return async (req, res, u) => {
        const p = u.pathname, m = req.method;
        if (p !== '/board' && !p.startsWith('/board/')) return false;
        try {
            if (FILES[p] && m === 'GET') {
                const [f, type] = FILES[p];
                let text = fs.readFileSync(path.join(HERE, f), 'utf8');
                if (f === 'board.html') text = text.replaceAll('{{NAME}}', name.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`));
                res.writeHead(200, { 'content-type': type, 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff', 'content-security-policy': csp, 'referrer-policy': 'no-referrer' });
                res.end(text);
                return true;
            }
            if (!p.startsWith('/board/api/')) { send(res, 404, { error: 'not found' }); return true; }
            const ip = ipOf(req);
            if (!perIp(ip)) { send(res, 429, { error: 'slow down a little' }); return true; }
            const a = p.slice('/board/api/'.length);

            // From a station's engine.
            if (m === 'POST' && (a === 'join' || a === 'join/verify' || a === 'link')) {
                if (a === 'join' && !joins(ip)) { send(res, 429, { error: 'too many joins from this address; try again later' }); return true; }
                const b = await body(req);
                const out = a === 'join' ? await board.join(b.url) : a === 'join/verify' ? await board.verify(b.url) : await board.link(b.key);
                send(res, 200, out);
                return true;
            }
            // The sign-in page.
            if (m === 'POST' && a === 'session') {
                if (req.headers['x-board'] !== '1') { send(res, 403, { error: 'missing header' }); return true; }
                const b = await body(req);
                const s = board.session(b.token);
                send(res, 200, { ok: true }, { 'set-cookie': setCookie(s, 90 * 24 * 3600) });
                return true;
            }

            const me = board.who(cookie(req));
            if (m === 'GET' && a === 'me') {
                send(res, 200, me ? { member: board.publicMember(me), canStart: board.canStart(me), threadLevel: board.threadLevel, keeper: board.isKeeper(me), sections: SECTIONS } : { member: null, sections: SECTIONS, threadLevel: board.threadLevel });
                return true;
            }
            if (!me) { send(res, 401, { error: 'sign in from your studio: Settings → Network → Open the board' }); return true; }

            if (m === 'GET') {
                let mm;
                if (a === 'threads') send(res, 200, { threads: board.threads({ section: u.searchParams.get('section') || '', archive: u.searchParams.get('archive') === '1' }) });
                else if ((mm = /^threads\/(\d+)$/.exec(a))) { const t = board.thread(mm[1]); t ? send(res, 200, t) : send(res, 404, { error: 'no such thread' }); }
                else if (a === 'members') send(res, 200, { members: board.members(u.searchParams.get('q') || '') });
                else if ((mm = /^members\/(\w+)$/.exec(a))) { const x = board.member(mm[1]); x ? send(res, 200, x) : send(res, 404, { error: 'no such member' }); }
                else if (a === 'replies') send(res, 200, { replies: board.repliesTo(me) });
                else if (a === 'reports') send(res, 200, { reports: board.reports(me) });
                else send(res, 404, { error: 'not found' });
                return true;
            }
            if (m !== 'POST') { send(res, 405, { error: 'method not allowed' }); return true; }
            if (req.headers['x-board'] !== '1') { send(res, 403, { error: 'missing header' }); return true; }
            if (a === 'signout') { board.signOut(cookie(req)); send(res, 200, { ok: true }, { 'set-cookie': setCookie('x', 0) }); return true; }
            if (!writes(me.id)) { send(res, 429, { error: 'slow down a little' }); return true; }
            const b = await body(req);
            let mm, out;
            if (a === 'threads') out = board.start(me, b);
            else if ((mm = /^threads\/(\d+)\/reply$/.exec(a))) out = board.reply(me, mm[1], b);
            else if ((mm = /^threads\/(\d+)\/pin$/.exec(a))) out = board.pin(me, mm[1], b.on);
            else if ((mm = /^posts\/(\d+)\/delete$/.exec(a))) out = board.remove(me, mm[1]);
            else if ((mm = /^posts\/(\d+)\/report$/.exec(a))) { if (!reportsLim(me.id)) throw new Error('enough reports for now'); out = board.report(me, mm[1], b.reason); }
            else if ((mm = /^members\/(\w+)\/ban$/.exec(a))) out = board.ban(me, mm[1], b.on !== false);
            else if ((mm = /^reports\/(\d+)\/dismiss$/.exec(a))) out = board.dismiss(me, mm[1]);
            else if (a === 'profile') out = board.profile(me, b);
            else { send(res, 404, { error: 'not found' }); return true; }
            send(res, 200, out);
        } catch (e) {
            send(res, 400, { error: String(e.message || e).slice(0, 200) });
        }
        return true;
    };
}
