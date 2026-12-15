/* =============================================================
   AUTH
   Three kinds of trust, from most to least:

   studio   — the page open on the host PC. Only reachable on
              127.0.0.1, on a port the tunnel never exposes, so
              "you are sitting at the machine" is the credential.
   dj       — a named account with a password, for going live
              from anywhere.
   pass     — a short code (and QR) the host hands a guest or
              co-host. It expires, and it only ever grants the
              co-host lane, never the controls.

   Everyone else is a listener and needs nothing at all.
   ============================================================= */

import crypto from 'node:crypto';
import { config, save } from './config.js';

const SESSION_HOURS = 24 * 14;

/* ---------- DJ accounts ---------- */

function hash(password, salt) {
    return crypto.scryptSync(String(password), salt, 32).toString('hex');
}

export function setDj({ user, password, name, color }) {
    user = String(user || '').trim().toLowerCase();
    if (!/^[a-z0-9_.-]{2,32}$/.test(user)) throw new Error('Username: 2–32 letters, numbers, _ . -');
    let dj = config.djs.find(d => d.user === user);
    if (!dj) {
        if (!password || String(password).length < 6) throw new Error('Password needs at least 6 characters.');
        dj = { user, name: name || user, color: color || '#ffb347' };
        config.djs.push(dj);
    }
    if (password) {
        if (String(password).length < 6) throw new Error('Password needs at least 6 characters.');
        dj.salt = crypto.randomBytes(16).toString('hex');
        dj.hash = hash(password, dj.salt);
    }
    if (name) dj.name = String(name).slice(0, 40);
    if (color && /^#[0-9a-f]{6}$/i.test(color)) dj.color = color;
    save();
    return { user: dj.user, name: dj.name, color: dj.color };
}

export function removeDj(user) {
    config.djs = config.djs.filter(d => d.user !== user);
    save();
}

export function checkDj(user, password) {
    const dj = config.djs.find(d => d.user === String(user || '').trim().toLowerCase());
    if (!dj || !dj.hash) {
        hash(password || 'x', 'timing-pad');        // same cost either way
        return null;
    }
    const a = Buffer.from(hash(password, dj.salt), 'hex');
    const b = Buffer.from(dj.hash, 'hex');
    return crypto.timingSafeEqual(a, b) ? dj : null;
}

/* ---------- sessions: user.expiry.signature ---------- */

function sign(s) {
    return crypto.createHmac('sha256', config.secret).update(s).digest('base64url');
}

export function issueSession(user) {
    const body = Buffer.from(JSON.stringify({ u: user, x: Date.now() + SESSION_HOURS * 3600e3 })).toString('base64url');
    return body + '.' + sign(body);
}

export function readSession(token) {
    const [body, sig] = String(token || '').split('.');
    if (!body || !sig) return null;
    const want = sign(body);
    if (want.length !== sig.length || !crypto.timingSafeEqual(Buffer.from(want), Buffer.from(sig))) return null;
    try {
        const { u, x } = JSON.parse(Buffer.from(body, 'base64url').toString());
        if (Date.now() > x) return null;
        return config.djs.find(d => d.user === u) || null;
    } catch { return null; }
}

/* ---------- guest / co-host passes ----------
   Six digits so it can be read aloud on air or over a phone,
   plus the same code in a QR for the person sitting next to
   you. In memory only: a restart voids every pass, which is
   the safe direction to fail. */

const passes = new Map();   // code -> { name, role, expires, uses }

export function createPass({ name, hours = 6, uses = 1 } = {}) {
    let code;
    do { code = String(crypto.randomInt(0, 1e6)).padStart(6, '0'); } while (passes.has(code));
    const pass = {
        code,
        name: String(name || 'Guest').slice(0, 32),
        role: 'cohost',
        expires: Date.now() + Math.min(Math.max(hours, 0.25), 72) * 3600e3,
        uses: Math.min(Math.max(uses | 0, 1), 50)
    };
    passes.set(code, pass);
    return pass;
}

export function redeemPass(code) {
    const p = passes.get(String(code || '').replace(/\D/g, ''));
    if (!p) return null;
    if (Date.now() > p.expires || p.uses < 1) { passes.delete(p.code); return null; }
    p.uses -= 1;
    if (p.uses < 1) passes.delete(p.code);
    return p;
}

export function listPasses() {
    const now = Date.now();
    for (const [c, p] of passes) if (now > p.expires) passes.delete(c);
    return [...passes.values()];
}

export function revokePass(code) { passes.delete(code); }

/* ---------- login throttle ----------
   Per address, in memory. Enough to make guessing a DJ
   password over the tunnel slow without locking anyone out
   for long. */

const attempts = new Map();

export function loginAllowed(key) {
    const now = Date.now();
    const a = attempts.get(key) || { n: 0, until: 0 };
    return now >= a.until;
}

export function loginFailed(key) {
    const a = attempts.get(key) || { n: 0, until: 0 };
    a.n += 1;
    if (a.n >= 5) { a.until = Date.now() + Math.min(60e3 * 2 ** (a.n - 5), 30 * 60e3); }
    attempts.set(key, a);
}

export function loginOk(key) { attempts.delete(key); }
