/* =============================================================
   PUBLISH — keeps a listener site in step with this PC.

   A page on a static host (Neocities, for one) cannot know where
   the station is: a quick tunnel gets a new address every start.
   So the engine tells it. Each time the address changes — and on
   every start — it uploads a small folder to the site:

     selfcast/station.json   where the studio is right now ('' = off)
     selfcast/listen.js      the listener tools, matching this engine
     selfcast/rtc-client.js  the call-in half of them
     selfcast/index.html     the plain listener page, ready to link

   Pages read station.json when they open (and again whenever they
   lose the studio), so they always find the current address. Only
   files that changed are sent. The API key lives in config.json
   next to the stream password, and like it never reaches a browser.
   ============================================================= */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { config, save, DATA } from './config.js';

const API = (process.env.LT_NEOCITIES_API || 'https://neocities.org/api').replace(/\/+$/, '');
const STATE = path.join(DATA, 'publish.json');

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

export function settings() {
    const n = (config.publish && config.publish.neocities) || {};
    return {
        key: n.key || '',
        auto: n.auto !== false,
        dir: cleanDir(n.dir || 'selfcast'),
        site: n.site || ''
    };
}

/** "selfcast", "radio/live" — never a path that climbs out or starts with a dot. */
export function cleanDir(d) {
    return String(d || '').split(/[\\/]+/).map(s => s.trim().replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, ''))
        .filter(Boolean).join('/').slice(0, 60) || 'selfcast';
}

export class Publisher extends EventEmitter {
    /** files(engineUrl) → [{ name, body }] — names are relative to the folder. */
    constructor(files) {
        super();
        this.files = files;
        this.state = 'off';          // off | idle | busy | ok | error
        this.error = '';
        this.at = 0;
        this.engine = null;          // the address last published
        this.timer = null;
        this.running = null;
        this.again = false;
        try { this.sent = JSON.parse(fs.readFileSync(STATE, 'utf8')).sent || {}; } catch { this.sent = {}; }
        this.state = settings().key ? 'idle' : 'off';
    }

    status() {
        const s = settings();
        return { on: !!s.key, auto: s.auto, dir: s.dir, site: s.site, state: this.state, error: this.error, at: this.at, engine: this.engine };
    }

    set(state, extra = {}) {
        Object.assign(this, { state }, extra);
        this.emit('status', this.status());
    }

    /** Ask for a publish soon; repeated asks within the wait become one. */
    soon(engine, wait = 3000) {
        this.want = engine;
        if (!settings().key || !settings().auto) return;
        clearTimeout(this.timer);
        this.timer = setTimeout(() => this.publish(this.want).catch(() => {}), wait);
    }

    async publish(engine, { force = false } = {}) {
        if (engine !== undefined) this.want = engine;
        if (this.running) { this.again = true; return this.running; }
        this.running = this.run(force).finally(() => {
            this.running = null;
            if (this.again) { this.again = false; this.publish(); }
        });
        return this.running;
    }

    async run(force) {
        const s = settings();
        if (!s.key) { this.set('off'); return { sent: 0 }; }
        const engine = this.want || '';
        this.set('busy');
        try {
            // `root` files go to the top of the site (the alerts helper must cover every page).
            const all = this.files(engine).map(f => ({ path: f.root ? f.name : `${s.dir}/${f.name}`, body: Buffer.from(f.body) }));
            const changed = all.filter(f => force || this.sent[f.path] !== sha(f.body));
            if (changed.length) await upload(s.key, changed);
            for (const f of changed) this.sent[f.path] = sha(f.body);
            fs.writeFileSync(STATE, JSON.stringify({ sent: this.sent }, null, 1));
            this.set('ok', { error: '', at: Date.now(), engine });
            return { sent: changed.length };
        } catch (e) {
            this.set('error', { error: e.message });
            throw e;
        }
    }

    /** On the way out: tell the pages the studio is gone. Gives up after a moment. */
    async goodbye(ms = 2500) {
        const s = settings();
        if (!s.key || !s.auto) return;
        clearTimeout(this.timer);
        this.want = '';
        await Promise.race([this.publish('').catch(() => {}), new Promise(r => setTimeout(r, ms))]);
    }
}

async function call(key, method, url, body) {
    const r = await fetch(API + url, {
        method, body,
        headers: { Authorization: 'Bearer ' + key },
        signal: AbortSignal.timeout(30000)
    });
    let j = {};
    try { j = await r.json(); } catch {}
    if (!r.ok || j.result !== 'success') {
        if (r.status === 401 || j.error_type === 'invalid_auth') throw new Error('Neocities did not accept the API key.');
        throw new Error(j.message || `Neocities answered ${r.status}.`);
    }
    return j;
}

async function upload(key, files) {
    const form = new FormData();
    for (const f of files) form.append(f.path, new Blob([f.body]), path.basename(f.path));
    return call(key, 'POST', '/upload', form);
}

/** Checks a key and returns the site name it belongs to. */
export async function checkKey(key) {
    const j = await call(key, 'GET', '/info');
    return (j.info && j.info.sitename) || '';
}

export function saveSettings({ key, auto, dir, site }) {
    config.publish = config.publish || {};
    const n = config.publish.neocities = config.publish.neocities || {};
    if (key !== undefined) n.key = String(key).trim();
    if (auto !== undefined) n.auto = !!auto;
    if (dir !== undefined) n.dir = cleanDir(dir);
    if (site !== undefined) n.site = String(site || '');
    save();
}
