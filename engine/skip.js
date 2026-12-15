/* =============================================================
   SKIP VOTES — listeners vote an AutoDJ song off.

   When more than half of the people listening (the broadcast
   server's own count) vote to skip, this PC asks the hosting
   panel's AutoDJ for the next track — the same call as the
   panel's own "Next Track" button, signed in with the panel login
   kept in data/config.json (never sent to a browser).

   One vote per listener (the listener page's private key) per song, and a
   few at most from one address. Every skipped song is written to
   data/skipped.json with how often it was skipped, so the studio
   can see which ones to take out of the playlist.
   ============================================================= */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const PER_ADDRESS = 3;

export function createSkips({ config, dataDir, autodj, live, listeners, onChange, log = () => {}, fetch: fetchFn = fetch, now = Date.now }) {
    const FILE = path.join(dataDir, 'skipped.json');
    let flagged = {};
    try { flagged = JSON.parse(fs.readFileSync(FILE, 'utf8')) || {}; } catch { /* none yet */ }
    const saveFlags = () => { try { fs.writeFileSync(FILE, JSON.stringify(flagged, null, 1)); } catch { /* try next time */ } };

    // The song being voted on: its panel id, its votes (voter → address), and whether we already skipped it.
    let song = { id: 0, voters: new Map(), skipping: false, skipped: false, error: '' };
    const hash = (s) => crypto.createHash('sha256').update(config.secret + '|' + s).digest('hex').slice(0, 20);

    const ready = () => !!(config.skips && config.skips.on && config.source.panelApi && config.source.panelUser && config.source.panelPassword);
    const current = () => { const a = autodj(); return a && a.musicId && !live() ? a : null; };
    const needed = () => Math.floor(Math.max(1, Number(listeners()) || 1) / 2) + 1;      // more than half
    function follow() {
        const a = current();
        const id = a ? a.musicId : 0;
        if (id !== song.id) song = { id, voters: new Map(), skipping: false, skipped: false, error: '' };
        return a;
    }

    /** What every listener sees: is a vote on, and how close is it. */
    function status() {
        const a = follow();
        if (!ready() || !a) return { on: false };
        return { on: true, musicId: a.musicId, votes: song.voters.size, needed: needed(), listeners: Number(listeners()) || 0, skipped: song.skipped };
    }

    /** A listener's vote. Returns the new status, or { error }. */
    async function vote({ voter, musicId, ip }) {
        const a = follow();
        if (!ready()) return { error: 'Skipping isn’t switched on for this station.' };
        if (!a) return { error: live() ? 'Someone’s live — no skipping a live show.' : 'Nothing to skip right now.' };
        if (Number(musicId) !== a.musicId) return { error: 'That song just ended.', ...status() };
        voter = String(voter || '');
        if (!/^[\w-]{12,80}$/.test(voter)) return { error: 'Bad vote.' };
        const v = hash('v|' + voter), addr = hash('a|' + ip);
        if (song.voters.has(v)) return { already: true, ...status() };
        if ([...song.voters.values()].filter(x => x === addr).length >= PER_ADDRESS) return { error: 'Enough votes from your connection for this song.', ...status() };
        song.voters.set(v, addr);
        onChange();
        if (!song.skipping && !song.skipped && song.voters.size >= needed()) await skipNow(a);
        return status();
    }

    async function skipNow(a) {
        const id = a.musicId;
        song.skipping = true;
        try {
            await panelNext();
            if (song.id === id) song.skipped = true;
            const key = String(id);
            const f = flagged[key] || { musicId: id, title: a.title || a.song || '', artist: a.artist || '', skips: 0, first: now() };
            f.title = a.title || f.title; f.artist = a.artist || f.artist;
            f.skips++; f.last = now(); f.votes = song.voters.size; f.listeners = Number(listeners()) || 0;
            flagged[key] = f; saveFlags();
            log('skip', `Listeners skipped "${[f.artist, f.title].filter(Boolean).join(' — ')}" (${f.votes} of ${f.listeners}; skipped ${f.skips}×)`);
        } catch (e) {
            song.error = e.message;
            log('skip', 'Could not skip: ' + e.message);
        } finally {
            if (song.id === id) song.skipping = false;
            onChange();
        }
    }

    /* ---------- dead air (silence.js): the same "Next Track", for a different reason ---------- */
    const panelReady = () => !!(config.source.panelApi && config.source.panelUser && config.source.panelPassword);
    /** The silence watch listens only while this is true: an AutoDJ song on air, nobody live, a panel login. */
    const canSkipSilence = () => panelReady() && !!current();
    async function silenceSkip(secs) {
        const a = current();
        if (!a || !panelReady()) return false;
        const name = [a.artist, a.title || a.song].filter(Boolean).join(' — ') || 'Song #' + a.musicId;
        try {
            await panelNext();
            const key = String(a.musicId);
            const f = flagged[key] || { musicId: a.musicId, title: a.title || a.song || '', artist: a.artist || '', skips: 0, first: now() };
            f.title = a.title || f.title; f.artist = a.artist || f.artist;
            f.silence = (f.silence || 0) + 1; f.last = now();
            flagged[key] = f; saveFlags();
            log('skip', `Silence: skipped "${name}" after ${secs} s of dead air (silent ${f.silence}×)`);
            onChange();
            return true;
        } catch (e) {
            log('skip', `Silence: couldn't skip "${name}": ${e.message}`);
            return false;
        }
    }

    /* ---------- the hosting panel (for yesstreaming-style panels): sign in, find the AutoDJ, next track ---------- */
    let token = '';
    const api = () => String(config.source.panelApi).replace(/\/+$/, '');
    async function call(method, p, body, auth = true) {
        const r = await fetchFn(api() + '/' + p, {
            method, signal: AbortSignal.timeout(15000),
            headers: { 'Content-Type': 'application/json', ...(auth && token ? { Authorization: 'JWT ' + token } : {}) },
            body: body === undefined ? undefined : JSON.stringify(body)
        });
        const text = await r.text();
        let j = null; try { j = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
        return { status: r.status, json: j };
    }
    async function signIn() {
        const r = await call('POST', 'api-token-auth/', { username: config.source.panelUser, password: config.source.panelPassword }, false);
        const why = JSON.stringify(r.json || '');
        if (/otp_required/.test(why)) throw new Error('This panel login asks for a two-step code; skipping needs a login without one.');
        if (r.status >= 400 || !r.json || !r.json.access) throw new Error('The panel didn’t accept the login (' + r.status + ').');
        token = r.json.access;
    }
    async function authed(method, p, body) {
        if (!token) await signIn();
        let r = await call(method, p, body);
        if (r.status === 401) { await signIn(); r = await call(method, p, body); }
        return r;
    }
    async function autoDj() {
        const r = await authed('GET', 'djs/?server=' + (Number(config.source.panelServer) || 1));
        const list = Array.isArray(r.json) ? r.json : (r.json && r.json.results) || [];
        if (r.status >= 400) throw new Error('The panel answered ' + r.status + '.');
        const a = list.find(d => d.cat === 'auto');
        if (!a) throw new Error('The panel has no AutoDJ on server ' + (Number(config.source.panelServer) || 1) + '.');
        return a;
    }
    async function panelNext() {
        const a = await autoDj();
        const r = await authed('POST', 'djs/' + a.id + '/rewind/', {});
        if (r.status >= 400) throw new Error('The panel wouldn’t skip (' + r.status + ').');
    }
    /** Sign in and find the AutoDJ, without skipping anything: for the studio's "Test". */
    async function test() {
        token = '';
        const a = await autoDj();
        return { ok: true, autodj: a.name || a.username || 'AutoDJ', onAir: !!a.on_air };
    }
    const forgetLogin = () => { token = ''; };

    const list = () => Object.values(flagged).sort((x, y) => (y.skips + (y.silence || 0)) - (x.skips + (x.silence || 0)) || y.last - x.last);
    function forget(key) { delete flagged[String(key)]; saveFlags(); return list(); }

    return { status, vote, test, list, forget, forgetLogin, canSkipSilence, silenceSkip };
}
