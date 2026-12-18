/* The network, station side (directory/server.mjs is the other side).

   Each station picks how it is listed (Settings → Network):
     private   never contacts the directory (the default)
     unlisted  not in the list; anyone with the address can still listen
     public    in the list, with live status, what's on and the listener count

   A public station nudges the directory about once a minute. The directory
   never takes the station's word for anything: it reads the station's own
   /api/status from the station's own address, and lists it only if that says
   "public". So nobody can list a fake station, or someone else's. */

export const LISTINGS = ['private', 'unlisted', 'public'];

export function listing(config) {
    const l = config.network && config.network.listing;
    return LISTINGS.includes(l) ? l : 'private';
}

/** An address the directory can be at, or the station can hand listeners off to: http(s), no login, no path. */
export function cleanOrigin(u) {
    try {
        const url = new URL(String(u || '').trim());
        if (!/^https?:$/.test(url.protocol) || url.username || url.password) return '';
        return url.origin;
    } catch { return ''; }
}

export class NetworkCheckin {
    /**
     * @param {object} o
     * @param {object} o.config      the engine's settings (read each time, so changes apply at once)
     * @param {() => string} o.publicUrl  where listeners reach this station ('' = nowhere yet)
     * @param {Function} [o.fetch]
     * @param {Function} [o.log]
     * @param {number} [o.everyMs]
     */
    constructor({ config, publicUrl, fetch = globalThis.fetch, log = () => {}, everyMs = 60e3 }) {
        Object.assign(this, { config, publicUrl, fetch, log, everyMs });
        this.timer = null;
        this.state = { at: 0, ok: false, listed: false, error: '' };
    }

    directory() { return cleanOrigin(this.config.network && this.config.network.directory); }

    /** Why the station isn't checking in, or '' when it is. */
    waiting() {
        if (listing(this.config) !== 'public') return 'not public';
        if (!this.directory()) return 'no directory address set';
        if (!cleanOrigin(this.publicUrl())) return 'the station has no public address yet';
        return '';
    }

    start() {
        if (this.timer) return;
        const run = () => this.checkin().catch(() => {});
        this.timer = setInterval(run, this.everyMs);
        this.timer.unref && this.timer.unref();
        setTimeout(run, 3000).unref?.();
    }

    stop() { clearInterval(this.timer); this.timer = null; }

    /** Now, e.g. right after the settings change or a show starts. */
    async checkin() {
        const why = this.waiting();
        if (why) { this.state = { at: 0, ok: false, listed: false, error: why === 'not public' ? '' : why }; return this.state; }
        const was = this.state.listed;
        try {
            const r = await this.fetch(this.directory() + '/api/checkin', {
                method: 'POST', headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ url: cleanOrigin(this.publicUrl()) }),
                signal: AbortSignal.timeout(15e3)
            });
            const j = await r.json().catch(() => ({}));
            this.state = { at: Date.now(), ok: r.ok, listed: !!j.listed, error: r.ok ? (j.listed ? '' : j.reason || 'not listed') : (j.error || 'HTTP ' + r.status) };
        } catch (e) {
            this.state = { at: Date.now(), ok: false, listed: was, error: 'the directory did not answer (' + (e.name === 'TimeoutError' ? 'timed out' : e.message) + ')' };
        }
        if (this.state.listed !== was) this.log('network', this.state.listed ? 'Listed in the network directory' : 'Not listed in the network directory: ' + this.state.error);
        return this.state;
    }

    /* ---------- the creators' board (directory/board.mjs, at <directory>/board) ---------- */

    /** The one-time code the board reads back from /api/board-proof while this station joins. */
    proof() { return this.joining && this.joining.exp > Date.now() ? { nonce: this.joining.nonce } : null; }

    async boardCall(path, body) {
        const dir = this.directory();
        if (!dir) throw new Error('no directory address set (Settings → Network)');
        const r = await this.fetch(dir + '/board/api/' + path, {
            method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(20e3)
        });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || 'the board answered HTTP ' + r.status);
        return j;
    }

    /** Join (or join again, for a new key): the board sends a code, reads it back from this station's own address, and answers with the key. */
    async joinBoard() {
        const url = cleanOrigin(this.publicUrl());
        if (!url) throw new Error('the station has no public address yet (it needs one so the board can check it is yours)');
        const { nonce } = await this.boardCall('join', { url });
        this.joining = { nonce, exp: Date.now() + 5 * 60e3 };
        try {
            const { key, member } = await this.boardCall('join/verify', { url });
            this.config.network.boardKey = key;
            this.config.network.boardAt = this.directory();
            return member;
        } finally { this.joining = null; }
    }

    /** A sign-in link for the studio's "Open the board": works once, for two minutes. */
    async boardLink() {
        const key = this.config.network && this.config.network.boardAt === this.directory() && this.config.network.boardKey;
        if (!key) throw new Error('join the board first');
        const { token } = await this.boardCall('link', { key });
        return this.directory() + '/board#login=' + token;
    }

    boardJoined() { return !!(this.config.network && this.config.network.boardKey && this.config.network.boardAt === this.directory()); }

    /** The directory's public list (for the studio's hand-off picker). */
    async stations() {
        const dir = this.directory();
        if (!dir) throw new Error('no directory address set (Settings → Network)');
        const r = await this.fetch(dir + '/api/stations', { signal: AbortSignal.timeout(10e3) });
        if (!r.ok) throw new Error('the directory answered HTTP ' + r.status);
        const j = await r.json();
        return Array.isArray(j.stations) ? j.stations : [];
    }
}
