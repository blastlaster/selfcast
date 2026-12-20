/* =============================================================
   UPDATES — Settings → Updates: the station finds new releases on
   GitHub (the repo in package.json) and installs one itself.

   Installing: the release's code is downloaded and unpacked next to
   the station (.incoming), its packages installed if they changed,
   then each part of the code is swapped in at once (the old one kept
   in .previous) and the engine exits with 75 to be started again:
   systemd does that on a server, start-station.cmd/.sh on a PC.
   Settings, music, recordings and chat (data/, music/) are never
   touched.

   If the new version doesn't start: on a server, the guard that runs
   before each start (data/update-guard.sh, see selfcast.service)
   puts the old code back after three tries. Once the new version
   has run for a minute, .previous is deleted.
   ============================================================= */

import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

/** What a release replaces: the same parts `selfcast update` copies (cli/setup.mjs SHIP). */
export const PARTS = ['engine', 'web', 'cli', 'server', 'package.json', 'package-lock.json', 'LICENSE', 'README.md'];
export const RESTART_CODE = 75;
const DAY = 86400000;

const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const readText = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };

/** "owner/name" from package.json's repository (a GitHub address or github:owner/name). */
export function repoOf(pkg) {
    const r = pkg && pkg.repository;
    const s = typeof r === 'string' ? r : r && r.url;
    const m = String(s || '').match(/(?:github\.com[/:]|^github:)([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/);
    return m ? m[1] : '';
}

/** 1 if a is newer than b, -1 if older, 0 if the same ("v0.2.0" and "0.2.0" are the same). */
export function compare(a, b) {
    const p = (v) => String(v).replace(/^v/, '').split(/[.+-]/).slice(0, 3).map((x) => parseInt(x, 10) || 0);
    const x = p(a), y = p(b);
    for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i] ? 1 : -1;
    return 0;
}

function run(cmd, args, cwd) {
    return new Promise((resolve) => {
        let err = '';
        const p = spawn(cmd, args, { cwd, shell: process.platform === 'win32', windowsHide: true });
        p.stderr.on('data', (d) => { err = (err + d).slice(-2000); });
        p.stdout.on('data', () => {});
        p.on('error', (e) => resolve({ code: -1, err: e.message }));
        p.on('close', (code) => resolve({ code, err }));
    });
}

export class Updater {
    /**
     * @param root   the station's code folder
     * @param data   its data folder
     * @param api    GitHub's API (tests point it elsewhere)
     * @param isBusy () => a reason not to install now ('' when it's fine), for automatic updates
     */
    constructor({ root, data, config, log = () => {}, api = 'https://api.github.com', isBusy = () => '', exit = (code) => process.exit(code) }) {
        Object.assign(this, { root, data, config, log, api, isBusy, exit });
        this.pkg = readJson(path.join(root, 'package.json')) || {};
        this.repo = process.env.SELFCAST_UPDATE_REPO || repoOf(this.pkg);
        this.latest = null;          // { version, name, notes, url, tarball, at }
        this.checking = null;
        this.state = { busy: '', error: '', step: '' };
        this.rolledBack = readText(path.join(data, 'update-rolled-back')).trim();
        this.timer = null;
    }

    get version() { return this.pkg.version || '0.0.0'; }
    get auto() { return !!(this.config.updates && this.config.updates.auto); }

    /** Why this copy can't update itself ('' when it can). */
    blocked() {
        if (!this.repo) return 'package.json names no GitHub repository';
        if (fs.existsSync(path.join(this.root, '.git'))) return 'this is a git checkout: update it with git pull, then npm install';
        return '';
    }

    status() {
        const l = this.latest;
        return {
            version: this.version, repo: this.repo, blocked: this.blocked(), auto: this.auto,
            latest: l ? { version: l.version, name: l.name, notes: l.notes, url: l.url, checked: l.at } : null,
            available: !!(l && compare(l.version, this.version) > 0),
            ...this.state, rolledBack: this.rolledBack
        };
    }

    /** The newest release on GitHub (asked at most every 10 minutes unless forced). */
    async check(force = false) {
        if (!this.repo) return null;
        if (!force && this.latest && Date.now() - this.latest.at < 600000) return this.latest;
        if (this.checking) return this.checking;
        this.checking = (async () => {
            try {
                const r = await fetch(`${this.api}/repos/${this.repo}/releases/latest`, {
                    headers: { accept: 'application/vnd.github+json', 'user-agent': 'SelfCast-Studio' },
                    signal: AbortSignal.timeout(15000)
                });
                if (r.status === 404) throw Object.assign(new Error('No release has been published yet.'), { plain: true });
                if (!r.ok) throw new Error(`GitHub answered ${r.status}`);
                const j = await r.json();
                this.latest = {
                    version: String(j.tag_name || '').replace(/^v/, ''), name: j.name || j.tag_name || '',
                    notes: String(j.body || '').slice(0, 4000), url: j.html_url || '', tarball: j.tarball_url || '', at: Date.now()
                };
                this.state.error = '';
                return this.latest;
            } catch (e) {
                this.state.error = e.plain ? e.message : 'Couldn\'t check for updates: ' + (e.name === 'TimeoutError' ? 'GitHub didn\'t answer' : e.message);
                throw new Error(this.state.error);
            } finally { this.checking = null; }
        })();
        return this.checking;
    }

    /** Check now and then; with automatic updates on, install when nobody is on the air. */
    start() {
        this.settle();
        const tick = async () => {
            try {
                await this.check(true);
                const why = this.isBusy();
                if (this.auto && this.status().available && !this.blocked() && !why && !this.state.busy) {
                    this.log('update', `installing ${this.latest.version} automatically`);
                    await this.install();
                }
            } catch {}
        };
        setTimeout(tick, 30000).unref();
        this.timer = setInterval(tick, DAY / 4);
        this.timer.unref();
    }

    stop() { clearInterval(this.timer); }

    /** After a start: once this version has run for a minute, the old code goes. */
    settle() {
        const prev = path.join(this.root, '.previous');
        if (!fs.existsSync(prev)) return;
        setTimeout(() => {
            fs.rmSync(prev, { recursive: true, force: true });
            fs.rmSync(path.join(this.data, 'update-tries'), { force: true });
            this.log('update', `running ${this.version}; the previous version was removed`);
        }, 60000).unref();
    }

    /** Download the newest release, put it in place, restart. */
    async install() {
        if (this.state.busy) throw new Error('An update is already being installed.');
        const why = this.blocked();
        if (why) throw new Error('This station can\'t update itself: ' + why + '.');
        const rel = await this.check(true);
        if (!rel || compare(rel.version, this.version) <= 0) throw new Error(`Already on the newest version (${this.version}).`);
        const step = (s) => { this.state.step = s; this.log('update', s); };
        this.state.busy = rel.version; this.state.error = '';
        const IN = path.join(this.root, '.incoming'), PREV = path.join(this.root, '.previous');
        const file = path.join(this.root, '.incoming.tar.gz');
        try {
            step(`Downloading ${rel.version}`);
            const tarball = rel.tarball || `${this.api}/repos/${this.repo}/tarball/v${rel.version}`;
            const r = await fetch(tarball, { headers: { 'user-agent': 'SelfCast-Studio' }, signal: AbortSignal.timeout(180000) });
            if (!r.ok) throw new Error(`the download failed (${r.status})`);
            fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()));

            step('Unpacking');
            fs.rmSync(IN, { recursive: true, force: true });
            fs.mkdirSync(IN, { recursive: true });
            // Relative paths: GNU tar would read C:\… as a remote host.
            const x = await run('tar', ['-xzf', path.basename(file), '-C', path.basename(IN), '--strip-components=1'], this.root);
            if (x.code !== 0) throw new Error('unpacking failed: ' + x.err.trim().split('\n').pop());
            const got = readJson(path.join(IN, 'package.json'));
            if (!got || !fs.existsSync(path.join(IN, 'engine', 'main.js'))) throw new Error('the download isn\'t a SelfCast Studio release');
            if (compare(got.version, rel.version) !== 0) throw new Error(`the release says ${rel.version} but its code says ${got.version}`);

            const sameDeps = readText(path.join(IN, 'package-lock.json')) === readText(path.join(this.root, 'package-lock.json'))
                && fs.existsSync(path.join(this.root, 'node_modules'));
            if (!sameDeps) {
                step('Installing its packages');
                const n = await run(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['ci', '--omit=dev', '--no-audit', '--no-fund', '--loglevel=error'], IN);
                if (n.code !== 0) throw new Error('installing its packages failed: ' + n.err.trim().split('\n').pop());
            }

            step('Switching to it');
            fs.rmSync(PREV, { recursive: true, force: true });
            fs.mkdirSync(PREV);
            const parts = sameDeps ? PARTS : [...PARTS, 'node_modules'];
            const moved = [];
            try {
                for (const p of parts) {
                    const cur = path.join(this.root, p), next = path.join(IN, p);
                    if (fs.existsSync(cur)) fs.renameSync(cur, path.join(PREV, p));
                    moved.push(p);
                    if (fs.existsSync(next)) fs.renameSync(next, cur);
                }
            } catch (e) {
                // Halfway: put back what was moved, so the station stays as it was.
                for (const p of moved.reverse()) {
                    const cur = path.join(this.root, p), old = path.join(PREV, p);
                    if (fs.existsSync(old)) { fs.rmSync(cur, { recursive: true, force: true }); fs.renameSync(old, cur); }
                }
                fs.rmSync(PREV, { recursive: true, force: true });
                throw new Error('switching failed: ' + e.message);
            }
            this.writeGuard();
            fs.rmSync(path.join(this.data, 'update-tries'), { force: true });
            fs.rmSync(path.join(this.data, 'update-rolled-back'), { force: true });
            step(`Restarting on ${rel.version}`);
            this.log('update', `${this.version} → ${rel.version}: restarting`);
            setTimeout(() => this.exit(RESTART_CODE), 1500);
            return { version: rel.version };
        } catch (e) {
            this.state.busy = ''; this.state.step = '';
            this.state.error = 'The update didn\'t work: ' + e.message + '. The station is still on ' + this.version + '.';
            this.log('update', this.state.error);
            throw new Error(this.state.error);
        } finally {
            fs.rmSync(file, { force: true });
            fs.rmSync(IN, { recursive: true, force: true });
        }
    }

    /** The guard selfcast.service runs before each start (ExecStartPre): three failed starts → the old code back. */
    writeGuard() {
        const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
        fs.writeFileSync(path.join(this.data, 'update-guard.sh'), `#!/bin/sh
# Written by engine/updater.js. Runs before each start of the station.
cd ${q(this.root)} || exit 0
[ -d .previous ] || exit 0
n=$(cat ${q(path.join(this.data, 'update-tries'))} 2>/dev/null || echo 0); n=$((n+1))
echo $n > ${q(path.join(this.data, 'update-tries'))}
[ "$n" -le 3 ] && exit 0
# The new version didn't start three times: back to the old one.
for f in .previous/* .previous/.[!.]*; do [ -e "$f" ] || continue; b=$(basename "$f"); rm -rf "./$b"; mv "$f" "./$b"; done
rm -rf .previous ${q(path.join(this.data, 'update-tries'))}
echo "${this.version}" > ${q(path.join(this.data, 'update-rolled-back'))}
exit 0
`, { mode: 0o755 });
    }
}
