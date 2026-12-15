/* =============================================================
   SOURCE — the connection that makes you live.

   Speaks the three protocols hosting panels actually run:
     shoutcast1  password line on port+1, "OK2", icy headers, MP3
     shoutcast2  same wire format, password carries ":#sid"
     icecast     HTTP PUT to a mount with Basic auth

   Hosting panels are inconsistent about two things: whether the
   source port is the listed port or port+1, and whether a DJ
   logs in as "djname:password" or just "password". Rather than
   make anyone learn that, test() tries every combination and
   remembers the one that answered.

   Audio arrives already encoded (the studio encodes MP3), so
   this module never touches samples. It only moves bytes, and
   when the network cannot keep up it drops them rather than
   building a backlog that would put the broadcast minutes
   behind the room.
   ============================================================= */

import net from 'node:net';
import http from 'node:http';
import { EventEmitter } from 'node:events';

const HANDSHAKE_MS = 7000;
const MAX_BACKLOG = 512 * 1024;

function candidates(src) {
    const port = Number(src.port) || 8000;
    const ports = src.sourcePort ? [src.sourcePort]
        : src.type === 'icecast' ? [port] : [port + 1, port];
    const styles = src.loginStyle ? [src.loginStyle]
        : src.type === 'icecast' ? ['userpass']
        : src.user ? ['userpass', 'pass'] : ['pass'];
    const out = [];
    for (const p of ports) for (const s of styles) out.push({ port: p, style: s });
    return out;
}

function scPassword(src, style) {
    let pw = style === 'userpass' && src.user ? `${src.user}:${src.password}` : String(src.password);
    if (src.type === 'shoutcast2') pw += `:#${src.sid || 1}`;
    return pw;
}

function icyHeaders(src, station) {
    const lines = [
        `icy-name:${station.name || 'Live'}`,
        `icy-genre:${station.genre || 'Various'}`,
        `icy-url:${station.url || ''}`,
        `icy-pub:${src.public ? 1 : 0}`,
        `icy-br:${src.bitrate || 128}`,
        'content-type:audio/mpeg'
    ];
    return lines.join('\r\n') + '\r\n\r\n';
}

/**
 * Open one source socket and complete the handshake.
 * Resolves with the connected socket or rejects with a reason
 * phrased for a human reading the console.
 */
function open(src, station, { port, style }) {
    return new Promise((resolve, reject) => {
        const sock = net.connect({ host: src.host, port });
        sock.setNoDelay(true);
        sock.setKeepAlive(true, 10000);
        let buf = '';
        let done = false;

        const fail = (why) => {
            if (done) return;
            done = true;
            sock.destroy();
            reject(new Error(why));
        };
        const timer = setTimeout(() => fail(`No answer from ${src.host}:${port}.`), HANDSHAKE_MS);

        sock.on('error', (e) => fail(e.code === 'ECONNREFUSED' ? `${src.host}:${port} refused the connection.`
            : e.code === 'ENOTFOUND' ? `Could not find ${src.host}.` : e.message));
        sock.on('close', () => fail('The server closed the connection during login.'));

        sock.on('connect', () => {
            if (src.type === 'icecast') {
                const auth = Buffer.from(`${src.user || 'source'}:${src.password}`).toString('base64');
                const mount = '/' + String(src.mount || 'live').replace(/^\/+/, '');
                sock.write([
                    `PUT ${mount} HTTP/1.1`,
                    `Host: ${src.host}:${port}`,
                    `Authorization: Basic ${auth}`,
                    'User-Agent: LiveTool/1',
                    'Content-Type: audio/mpeg',
                    `Ice-Name: ${station.name || 'Live'}`,
                    `Ice-Genre: ${station.genre || ''}`,
                    `Ice-Url: ${station.url || ''}`,
                    `Ice-Public: ${src.public ? 1 : 0}`,
                    `Ice-Audio-Info: bitrate=${src.bitrate};channels=${src.channels};samplerate=${src.sampleRate}`,
                    'Expect: 100-continue',
                    '', ''
                ].join('\r\n'));
            } else {
                sock.write(scPassword(src, style) + '\r\n');
            }
        });

        sock.on('data', function onData(chunk) {
            buf += chunk.toString('latin1');
            if (src.type === 'icecast') {
                const m = buf.match(/^HTTP\/1\.[01] (\d{3})/);
                if (!m) return;
                const code = Number(m[1]);
                if (code === 100 || code === 200) return finish();
                if (code === 401 || code === 403) return fail('Wrong username or password.');
                if (code === 409) return fail('Someone else is already live on that mount.');
                return fail(`Server said HTTP ${code}.`);
            }
            if (/^OK/.test(buf)) return finish();
            if (/invalid|denied|bad|fail/i.test(buf)) return fail('Wrong password (or wrong DJ name).');
            if (buf.includes('\n') && !/^OK/.test(buf)) return fail(`Unexpected reply: ${buf.trim().slice(0, 80)}`);

            function finish() {
                if (done) return;
                done = true;
                clearTimeout(timer);
                sock.removeAllListeners('data');
                sock.removeAllListeners('close');
                sock.removeAllListeners('error');
                if (src.type !== 'icecast') sock.write(icyHeaders(src, station));
                resolve(sock);
            }
        });
    });
}

export class Source extends EventEmitter {
    constructor(getConfig) {
        super();
        this.getConfig = getConfig;       // () => ({ source, station })
        this.sock = null;
        this.wanted = false;
        this.state = 'off';               // off | connecting | live | retrying
        this.error = '';
        this.bytes = 0;
        this.since = 0;
        this.dropped = 0;
        this.retry = 0;
        this.timer = null;
    }

    status() {
        return {
            state: this.state, error: this.error,
            since: this.since, bytes: this.bytes, dropped: this.dropped
        };
    }

    set(state, error = '') {
        this.state = state;
        this.error = error;
        this.emit('status', this.status());
    }

    /** Try every port / login shape. Returns the one that worked. */
    async test() {
        const { source, station } = this.getConfig();
        if (!source.host || !source.password) throw new Error('Fill in the server address and password first.');
        const tried = [];
        for (const c of candidates({ ...source, sourcePort: null, loginStyle: null })) {
            try {
                const s = await open(source, station, c);
                s.end();          // hang up at once; AutoDJ carries on
                return c;
            } catch (e) {
                tried.push(`port ${c.port}${c.style === 'userpass' ? ' as DJ' : ''}: ${e.message}`);
            }
        }
        throw new Error(tried.join('\n'));
    }

    async start() {
        this.wanted = true;
        if (this.sock || this.state === 'connecting') return;
        await this.connect();
    }

    async connect() {
        clearTimeout(this.timer);
        if (!this.wanted) return;
        const { source, station } = this.getConfig();
        if (!source.host || !source.password) {
            this.wanted = false;
            return this.set('off', 'No broadcast server set up yet. Open Settings → Station.');
        }
        this.set(this.retry ? 'retrying' : 'connecting');
        let lastErr = '';
        for (const c of candidates(source)) {
            try {
                const sock = await open(source, station, c);
                if (!this.wanted) { sock.end(); return; }
                this.attach(sock);
                this.emit('learned', c);
                return;
            } catch (e) { lastErr = e.message; }
        }
        this.retry += 1;
        const wait = Math.min(1000 * 2 ** Math.min(this.retry, 4), 15000);
        this.set('retrying', `${lastErr} Retrying in ${Math.round(wait / 1000)}s.`);
        this.timer = setTimeout(() => this.connect(), wait);
    }

    attach(sock) {
        this.sock = sock;
        this.retry = 0;
        this.since = Date.now();
        this.bytes = 0;
        this.set('live');
        const lost = (why) => {
            if (this.sock !== sock) return;
            this.sock = null;
            if (this.wanted) {
                this.set('retrying', why || 'Connection dropped. Reconnecting…');
                this.timer = setTimeout(() => this.connect(), 1000);
            } else {
                this.set('off');
            }
        };
        sock.on('error', (e) => lost(`Connection error: ${e.message}. Reconnecting…`));
        sock.on('close', () => lost());
        sock.on('data', () => { /* servers occasionally chatter; ignore */ });
    }

    write(chunk) {
        const s = this.sock;
        if (!s || s.destroyed) return;
        if (s.writableLength > MAX_BACKLOG) { this.dropped += chunk.length; return; }
        s.write(chunk);
        this.bytes += chunk.length;
    }

    stop() {
        this.wanted = false;
        clearTimeout(this.timer);
        this.retry = 0;
        const s = this.sock;
        this.sock = null;
        if (s) s.end();
        this.set('off');
    }

    /** Push "now playing" text. Best effort: panels vary, silence is fine. */
    updateMeta(song) {
        const { source } = this.getConfig();
        if (!source.host || !source.password || !this.sock) return;
        const port = Number(source.port);
        let path, headers = { 'User-Agent': 'Mozilla/5.0 (LiveTool)' };
        if (source.type === 'icecast') {
            const mount = '/' + String(source.mount || 'live').replace(/^\/+/, '');
            path = `/admin/metadata?mount=${encodeURIComponent(mount)}&mode=updinfo&song=${encodeURIComponent(song)}`;
            headers.Authorization = 'Basic ' + Buffer.from(`${source.user || 'source'}:${source.password}`).toString('base64');
        } else {
            const pass = scPassword(source, source.loginStyle || (source.user ? 'userpass' : 'pass'));
            path = `/admin.cgi?mode=updinfo&song=${encodeURIComponent(song)}&pass=${encodeURIComponent(pass)}`
                + (source.type === 'shoutcast2' ? `&sid=${source.sid || 1}` : '');
        }
        const req = http.get({ host: source.host, port, path, headers, timeout: 5000 }, (res) => res.resume());
        req.on('error', () => {});
        req.on('timeout', () => req.destroy());
    }
}
