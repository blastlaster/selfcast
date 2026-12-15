/* =============================================================
   TUNNEL — how the rest of the world reaches this PC.

   Cloudflare's `cloudflared` opens an outbound connection and
   gives the public port an HTTPS address. No router settings,
   no home IP handed out, and HTTPS is what browsers demand
   before they will lend anyone a microphone.

     quick  no account; the address changes every start
     named  a free Cloudflare account + token; permanent address

   The binary is not bundled. The studio offers a one-click
   fetch from Cloudflare's own GitHub releases, or it uses one
   already on PATH.
   ============================================================= */

import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';
import { spawn, execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { ROOT } from './config.js';

const BIN_DIR = path.join(ROOT, 'bin');
const EXE = process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared';

function release() {
    const arch = process.arch === 'arm64' ? 'arm64' : process.arch === 'arm' ? 'arm' : 'amd64';
    const base = 'https://github.com/cloudflare/cloudflared/releases/latest/download/';
    if (process.platform === 'win32') return base + `cloudflared-windows-${arch === 'arm64' ? 'amd64' : arch}.exe`;
    if (process.platform === 'darwin') return base + `cloudflared-darwin-${arch}.tgz`;
    return base + `cloudflared-linux-${arch}`;
}

/** A helper program in bin/ or on PATH, or null. */
export function findTool(name) {
    const local = path.join(BIN_DIR, process.platform === 'win32' ? name + '.exe' : name);
    if (fs.existsSync(local)) return local;
    try {
        const cmd = process.platform === 'win32' ? 'where' : 'which';
        const out = execFileSync(cmd, [name], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().split(/\r?\n/)[0].trim();
        if (out) return out;
    } catch {}
    return null;
}

export function findBinary() { return findTool('cloudflared'); }

function download(url, dest, redirects = 0) {
    return new Promise((resolve, reject) => {
        https.get(url, { headers: { 'User-Agent': 'LiveTool' } }, (res) => {
            if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects < 6) {
                res.resume();
                return resolve(download(res.headers.location, dest, redirects + 1));
            }
            if (res.statusCode !== 200) { res.resume(); return reject(new Error(`Download failed (${res.statusCode}).`)); }
            const out = fs.createWriteStream(dest);
            res.pipe(out);
            out.on('finish', () => out.close(resolve));
            out.on('error', reject);
        }).on('error', reject);
    });
}

export async function install() {
    fs.mkdirSync(BIN_DIR, { recursive: true });
    const url = release();
    if (url.endsWith('.tgz')) {
        const tgz = path.join(BIN_DIR, 'cloudflared.tgz');
        await download(url, tgz);
        execFileSync('tar', ['-xzf', tgz, '-C', BIN_DIR]);
        fs.unlinkSync(tgz);
    } else {
        await download(url, path.join(BIN_DIR, EXE));
    }
    if (process.platform !== 'win32') fs.chmodSync(path.join(BIN_DIR, EXE), 0o755);
    return findBinary();
}

export class Tunnel extends EventEmitter {
    constructor() {
        super();
        this.proc = null;
        this.url = '';
        this.state = 'off';      // off | missing | starting | up | error
        this.error = '';
        this.wanted = null;
    }

    status() { return { state: this.state, url: this.url, error: this.error, binary: !!findBinary() }; }

    set(state, extra = {}) {
        Object.assign(this, { state, error: '' }, extra);
        this.emit('status', this.status());
    }

    start({ mode, token, publicUrl }, port) {
        this.stop();
        this.wanted = { mode, token, publicUrl, port };
        if (mode === 'off') return this.set('off', { url: '' });
        const bin = findBinary();
        if (!bin) return this.set('missing', { url: '' });
        if (mode === 'named' && !token) return this.set('error', { error: 'Named tunnel needs a token.' });

        const args = mode === 'named'
            ? ['tunnel', '--no-autoupdate', 'run', '--token', token]
            : ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${port}`];
        this.set('starting', { url: mode === 'named' ? publicUrl : '' });

        const p = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
        this.proc = p;
        const scan = (d) => {
            const s = d.toString();
            const m = s.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
            if (m && mode === 'quick') this.set('up', { url: m[0] });
            if (mode === 'named' && /Registered tunnel connection/i.test(s) && this.state !== 'up') this.set('up', { url: publicUrl });
        };
        p.stdout.on('data', scan);
        p.stderr.on('data', scan);
        p.on('exit', (code) => {
            if (this.proc !== p) return;
            this.proc = null;
            this.set('error', { error: `Tunnel stopped (code ${code}). Restarting…` });
            // Keep the door open: restart unless someone turned it off.
            setTimeout(() => { if (this.wanted && !this.proc) this.start(this.wanted, this.wanted.port); }, 5000);
        });
    }

    stop() {
        this.wanted = null;
        const p = this.proc;
        this.proc = null;
        if (p) p.kill();
        if (this.state !== 'missing') this.set('off', { url: '' });
    }
}
