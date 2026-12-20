/* =============================================================
   SETUP — `selfcast setup`: the machine part of a new station.
   Where it runs, its web address, its stream, the admin login.
   Then the studio opens and asks about the station itself.

   Every secret is typed here and goes straight to where the
   station lives (this computer, or the server over SSH, on
   stdin): never onto a command line, into a log, or anywhere
   else.
   ============================================================= */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import dns from 'node:dns/promises';
import net from 'node:net';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ask, choose, yes, secret, say, title, hint, warn, close } from './ask.mjs';
import { remember, openBrowser, sshArgs, sshBin } from './util.mjs';

export const PKG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const APP = '/opt/selfcast';
// What goes to a server or into a station folder (no node_modules, no data).
export const SHIP = ['engine', 'web', 'cli', 'server', 'package.json', 'package-lock.json', 'LICENSE', 'README.md'];

const DOMAIN_RE = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/;
const USER_RE = /^[a-z0-9_.-]{2,32}$/;

export async function setup() {
    title('SelfCast Studio setup');
    say('  Your own radio station. This sets up the machine: where it runs, its web');
    say('  address, its stream and your login. The studio asks about the station itself');
    say('  (name, look, music) when it opens. Everything can be changed later in Settings.');
    hint('  Passwords you type here go only to your station, never anywhere else.');

    /* ---------- 1. where ---------- */
    title('1. Where will the station run?');
    const here = process.platform === 'linux' && process.getuid && process.getuid() === 0 && fs.existsSync('/etc/os-release');
    const where = await choose('', [
        { key: 'ssh', label: 'On a server I can reach with SSH', hint: 'Recommended: it stays on air when this computer is off. A small Ubuntu server is enough.' },
        { key: 'pc', label: 'On this computer', hint: 'The station is off whenever this computer is off or asleep.' },
        ...(here ? [{ key: 'here', label: 'This machine is the server', hint: 'You are logged in to it now, as root.' }] : [])
    ]);

    let target = '';
    if (where === 'ssh') {
        say('');
        hint('  Like root@203.0.113.7. Log in with an SSH key (most hosts add yours when');
        hint('  you create the server); this checks it works before going on.');
        for (;;) {
            target = await ask('SSH address', { check: (a) => (/^[A-Za-z0-9._-]+@[A-Za-z0-9.:-]+$|^[A-Za-z0-9.:-]+$/.test(a) ? '' : 'Like root@203.0.113.7') });
            if (!target.includes('@')) target = 'root@' + target;
            const r = await checkServer(target);
            if (r.ok) { say(`  ✓ Reached ${target}: ${r.os}`); break; }
            warn('  ' + r.error);
        }
    } else if (where === 'here') {
        const r = await checkServer('');
        if (!r.ok) throw new Error(r.error);
        say(`  ✓ ${r.os}`);
    }
    const server = where !== 'pc';

    /* ---------- 2. web address ---------- */
    title('2. The station\'s web address');
    let domain = '', dnsOk = false;
    const web = await choose('', server ? [
        { key: 'domain', label: 'My own domain', hint: 'Like radio.example.com, pointed at the server (an A record). HTTPS is set up for you.' },
        { key: 'tunnel', label: 'A free temporary address', hint: 'A Cloudflare tunnel: nothing to buy, but the address changes whenever the station restarts.' }
    ] : [
        { key: 'tunnel', label: 'A free temporary address', hint: 'A Cloudflare tunnel: nothing to set up, but the address changes whenever the station restarts.' },
        { key: 'none', label: 'None for now', hint: 'Only this computer can reach the station until you turn the tunnel on in Settings → Sharing & tunnel.' }
    ]);
    if (web === 'domain') {
        const bare = (x) => x.toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
        domain = bare(await ask('Domain', { check: (x) => (DOMAIN_RE.test(bare(x)) ? '' : 'Like radio.example.com') }));
        dnsOk = await checkDns(domain, where === 'ssh' ? sshHost(target) : '');
    }

    /* ---------- 3. stream ---------- */
    title('3. The stream (what listeners play)');
    const canIcecast = server && !!domain;
    let streamKind = await choose('', [
        { key: 'existing', label: 'I already have one', hint: 'A Shoutcast or Icecast host: you\'ll need its address, port and source password.' },
        { key: 'icecast', label: 'Set one up for me', hint: canIcecast ? `Icecast on your server; listeners play https://${domain}/stream.` : 'Icecast, on a server with its own domain.' },
        { key: 'skip', label: 'Later', hint: 'Set it in the studio: Settings → Broadcast server.' }
    ]);
    if (streamKind === 'icecast' && !canIcecast) {
        say('');
        if (!server) {
            warn('  A stream from this computer is capped by your home upload speed: at 128 kbps,');
            warn('  every 10 listeners take about 1.3 Mbit/s of it. A hosted Shoutcast or Icecast');
            warn('  stream (from a few dollars a month) carries any number of listeners.');
        } else {
            warn('  Icecast here needs the station\'s own domain (listeners\' players want https).');
        }
        streamKind = (await yes('Enter an existing stream instead?', false)) ? 'existing' : 'skip';
    }
    let stream = { kind: streamKind };
    if (streamKind === 'existing') stream = { kind: 'existing', ...(await askStream()) };
    else if (streamKind === 'icecast') stream = { kind: 'icecast', listenUrl: `https://${domain}/stream` };

    /* ---------- 4. admin ---------- */
    title('4. Your login');
    if (domain) say(`  For the studio on the web (https://${domain}:8443) and for going live from anywhere.`);
    else if (server) say('  For going live from anywhere (the studio itself opens through SSH: selfcast studio).');
    else say('  The studio on this computer needs none; this login is for going live from elsewhere.');
    const user = (await ask('Username', { def: 'admin', check: (a) => (USER_RE.test(a.toLowerCase()) ? '' : '2–32 of a-z 0-9 _ . -') })).toLowerCase();
    const password = await secret('Password (10 characters or more)', { min: 10, twice: true });

    /* ---------- summary ---------- */
    title('Ready');
    const listenerUrl = domain ? `https://${domain}` : web === 'tunnel' ? 'a tunnel address (shown in the studio)' : 'this computer only';
    say(`  Runs on:    ${where === 'ssh' ? target : where === 'here' ? 'this server' : 'this computer'}`);
    say(`  Address:    ${listenerUrl}`);
    say(`  Stream:     ${stream.kind === 'existing' ? `${stream.type} at ${stream.host}:${stream.port}` : stream.kind === 'icecast' ? `Icecast on the server (https://${domain}/stream)` : 'later, in Settings'}`);
    say(`  Login:      ${user}`);
    if (server) hint(`  The server gets: Node.js, the station in ${APP}, ${domain ? 'Caddy (HTTPS)' : 'cloudflared (tunnel)'}${stream.kind === 'icecast' ? ', Icecast' : ''}, a call relay and a firewall.`);
    if (!(await yes('Set it up now?', true))) { say('  Nothing was changed.'); return; }

    const answers = {
        tunnel: domain ? { mode: 'off', publicUrl: `https://${domain}` } : { mode: web === 'tunnel' ? 'quick' : 'off', publicUrl: '' },
        studio: { url: domain ? `https://${domain}:8443` : '' },
        stream,
        admin: { user, password }
    };
    if (server) await onServer(where === 'ssh' ? target : '', { domain, dnsOk, answers });
    else await onThisComputer(answers);
}

/** `selfcast setup`, start to end; the questions let go of the terminal when it's done. */
export async function main() {
    try { await setup(); } finally { close(); }
}

/* =============================================================
   THE STREAM
   ============================================================= */

async function askStream() {
    const type = await choose('Which kind of server?', [
        { key: 'shoutcast2', label: 'Shoutcast 2 (DNAS 2.x)' },
        { key: 'shoutcast1', label: 'Shoutcast 1 (DNAS 1.x)' },
        { key: 'icecast', label: 'Icecast' }
    ]);
    const bare = (x) => x.replace(/^https?:\/\//, '').replace(/[:/].*$/, '');
    const host = bare(await ask('Host (like stream.example.com)', { check: (x) => (/^[A-Za-z0-9.-]+$/.test(bare(x)) ? '' : 'Like stream.example.com') }));
    const port = Number(await ask('Port', { def: '8000', check: (a) => (/^\d{2,5}$/.test(a) && +a < 65536 ? '' : 'A port number') }));
    let mount = '', sid = 1, user = '';
    if (type === 'icecast') {
        mount = '/' + (await ask('Mount', { def: '/live' })).replace(/^\/+/, '');
        user = await ask('Source user', { def: 'source' });
    } else if (type === 'shoutcast2') {
        sid = Number(await ask('Stream ID', { def: '1', check: (a) => (/^\d+$/.test(a) ? '' : 'A number') }));
        user = await ask('DJ name (leave empty if your host gave you only a password)', { check: () => '' });
    }
    const password = await secret('Source password');
    const guess = type === 'icecast' ? `https://${host}:${port}${mount}` : `https://${host}:${port}/stream`;
    hint('  What listeners\' players open. It should start with https:// (a http:// stream');
    hint('  won\'t play on an https page); your host\'s panel shows it.');
    const listenUrl = await ask('Listen address', { def: guess, check: (a) => (/^https?:\/\/\S+$/.test(a) ? '' : 'A web address') });
    if (/^http:/.test(listenUrl)) warn('  A http:// stream won\'t play on the station\'s https page. Change it later in Settings → Station.');
    return { type, host, port, mount, sid, user, password, listenUrl };
}

/* =============================================================
   ON A SERVER (over SSH, or this machine)
   ============================================================= */

const sshHost = (target) => target.split('@').pop().replace(/:\d+$/, '');

/** A command on the server: over SSH, or here. `input` goes to its stdin (secrets travel this way). */
export function run(target, command, { input = null, quiet = false, timeout = 0 } = {}) {
    return new Promise((resolve) => {
        const p = target
            ? spawn(sshBin(), ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15', '-o', 'StrictHostKeyChecking=accept-new', ...sshArgs(target), command],
                { stdio: [input === null ? 'ignore' : 'pipe', quiet ? 'pipe' : 'inherit', quiet ? 'pipe' : 'inherit'], windowsHide: true })
            : spawn('bash', ['-c', command], { stdio: [input === null ? 'ignore' : 'pipe', quiet ? 'pipe' : 'inherit', quiet ? 'pipe' : 'inherit'] });
        let out = '', err = '';
        if (quiet) { p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (err += d)); }
        if (input !== null) { p.stdin.on('error', () => {}); input.pipe ? input.pipe(p.stdin) : p.stdin.end(input); }
        const t = timeout ? setTimeout(() => p.kill(), timeout) : null;
        p.on('error', (e) => { if (t) clearTimeout(t); resolve({ code: -1, out, err: err || e.message }); });
        p.on('close', (code) => { if (t) clearTimeout(t); resolve({ code, out, err }); });
    });
}

async function checkServer(target) {
    if (target && spawnSync(sshBin(), ['-V'], { stdio: 'ignore' }).error) {
        return { ok: false, error: 'This computer has no ssh command. On Windows: Settings → Apps → Optional features → OpenSSH Client.' };
    }
    const r = await run(target, '. /etc/os-release && echo "$ID $VERSION_ID|$PRETTY_NAME" && id -u', { quiet: true, timeout: 30000 });
    if (r.code !== 0) {
        return { ok: false, error: /Permission denied/i.test(r.err)
            ? 'The server refused the login. It needs your SSH key (most hosts let you add one when you create the server).'
            : `Couldn't reach it: ${(r.err || 'no answer').trim().split('\n').pop()}` };
    }
    const [osLine, uid] = r.out.trim().split('\n');
    const [idv, pretty] = osLine.split('|');
    if (!/^ubuntu (22\.04|24\.04|2[4-9]\.\d\d)$/.test(idv)) return { ok: false, error: `It runs ${pretty}: SelfCast Studio sets up Ubuntu 22.04 or newer.` };
    if (uid.trim() !== '0') return { ok: false, error: 'Log in as root (root@…): setting up the server installs system software.' };
    return { ok: true, os: pretty };
}

async function checkDns(domain, sshHost) {
    let want = [];
    if (sshHost) {
        want = net.isIP(sshHost) ? [sshHost] : await dns.resolve4(sshHost).catch(() => []);
    } else if (fs.existsSync('/etc/os-release')) {
        const r = spawnSync('hostname', ['-I']);
        want = String(r.stdout || '').trim().split(/\s+/);
    }
    for (;;) {
        const got = await dns.resolve4(domain).catch(() => []);
        if (got.length && (!want.length || got.some((ip) => want.includes(ip)))) { say(`  ✓ ${domain} points at ${got.join(', ')}`); return true; }
        warn(got.length ? `  ${domain} points at ${got.join(', ')}, not at the server (${want.join(', ')}).`
            : `  ${domain} doesn't point anywhere yet.`);
        say(`  At your domain's DNS, add an A record for ${domain}${want.length ? ` → ${want[0]}` : ' → the server\'s address'}.`);
        hint('  HTTPS can only be set up once it points at the server; new records can take a few minutes.');
        const go = await choose('', [
            { key: 'again', label: 'Check again' },
            { key: 'on', label: 'Go on anyway (HTTPS starts working once it points there)' }
        ]);
        if (go === 'on') return false;
    }
}

export function pack() {
    const file = path.join(os.tmpdir(), `selfcast-${process.pid}.tgz`);
    // Windows' own tar (bsdtar): Git's GNU tar reads "C:" as a remote host.
    const tar = process.platform === 'win32' && process.env.SystemRoot && fs.existsSync(path.join(process.env.SystemRoot, 'System32', 'tar.exe'))
        ? path.join(process.env.SystemRoot, 'System32', 'tar.exe') : 'tar';
    const items = SHIP.filter((f) => fs.existsSync(path.join(PKG, f)));
    const r = spawnSync(tar, ['-czf', file, '-C', PKG, ...items], { stdio: ['ignore', 'ignore', 'pipe'] });
    if (r.status !== 0) throw new Error('Couldn\'t pack the station\'s code: ' + String(r.stderr || r.error || '').trim());
    return file;
}

async function step(name, target, command, opts) {
    title('· ' + name);
    const r = await run(target, command, opts);
    if (r.code !== 0) throw new Error(`${name} didn't work${r.err ? ': ' + r.err.trim().split('\n').pop() : ''}. Fix what it says and run selfcast setup again; it carries on safely.`);
    return r;
}

async function onServer(target, { domain, dnsOk, answers }) {
    const file = pack();
    try {
        await step('Copying the station to the server', target,
            `mkdir -p ${APP} && tar -xzf - -C ${APP} --no-same-owner`,
            { input: fs.createReadStream(file) });
    } finally { fs.rmSync(file, { force: true }); }

    const env = [
        domain ? `DOMAIN=${domain}` : '',
        answers.stream.kind === 'icecast' ? 'ICECAST=1' : '',
        target ? 'KEYS_ONLY=1' : '',             // we just logged in with a key
        process.env.SELFCAST_TLS_INTERNAL ? 'TLS_INTERNAL=1' : ''     // testing: Caddy's own certificates
    ].filter(Boolean).join(' ');
    await step('Setting up the server (a few minutes)', target, `${env} bash ${APP}/server/setup.sh`);

    if (domain) {
        await step('The studio\'s password', target, `bash ${APP}/server/studio-login.sh ${answers.admin.user}`,
            { input: answers.admin.password + '\n' });
    }
    await step('Your settings', target,
        `systemctl stop selfcast 2>/dev/null; sudo -u selfcast -H node ${APP}/cli/apply.mjs`,
        { input: JSON.stringify(answers) });
    await step('Starting the station', target,
        'systemctl restart selfcast && for i in $(seq 1 30); do curl -fs -o /dev/null http://127.0.0.1:7701/api/status && exit 0; sleep 1; done; journalctl -u selfcast -n 20 --no-pager; exit 1');

    remember({ where: target ? 'ssh' : 'here', target, domain });
    title('On air');
    if (domain) {
        const ok = dnsOk && await waitHttps(`https://${domain}/api/status`);
        say(`  Listener page:  https://${domain}`);
        say(`  Studio:         https://${domain}:8443   (log in as ${answers.admin.user})`);
        if (answers.stream.kind === 'icecast') say(`  Stream:         https://${domain}/stream   (Icecast's own admin password: ${APP}/data/icecast.json on the server)`);
        if (!ok) warn(`  HTTPS isn't answering yet: it starts once ${domain} points at the server.`);
        else openBrowser(`https://${domain}:8443`);
    } else {
        const r = await run(target, 'for i in $(seq 1 40); do u=$(journalctl -u selfcast -n 200 --no-pager | grep -o "https://[a-z0-9-]*\\.trycloudflare\\.com" | tail -1); [ -n "$u" ] && echo "$u" && exit 0; sleep 1; done; exit 1',
            { quiet: true, timeout: 60000 });
        say(`  Listener page:  ${r.code === 0 ? r.out.trim() : 'the tunnel address shows in the studio once it\'s up'} (changes when the station restarts)`);
        say(`  Studio:         selfcast studio${target ? ' ' + target : ''}   (opens it through SSH)`);
    }
    say('');
    say('  The studio opens with a few questions about the station: name, look, music.');
}

export async function waitHttps(url) {
    for (let i = 0; i < 45; i++) {
        try { const r = await fetch(url, { signal: AbortSignal.timeout(4000) }); if (r.ok) return true; } catch {}
        await new Promise((r) => setTimeout(r, 2000));
    }
    return false;
}

/* =============================================================
   ON THIS COMPUTER
   ============================================================= */

async function onThisComputer(answers) {
    // Run from npx (a cache folder that comes and goes): the station gets a folder of its own.
    const fromCache = PKG.split(path.sep).includes('_npx') || !!process.env.SELFCAST_HOME;
    const dir = fromCache ? path.resolve(process.env.SELFCAST_HOME || path.join(os.homedir(), 'Selfcast')) : PKG;
    const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';

    if (!process.env.SELFCAST_NO_START && await portBusy(7700)) {
        throw new Error('Something is already using port 7700 (a station running?). Stop it, then run selfcast setup again.');
    }
    if (fromCache) {
        title(`· Copying the station to ${dir}`);
        fs.mkdirSync(dir, { recursive: true });
        for (const f of SHIP) {
            const from = path.join(PKG, f);
            if (fs.existsSync(from)) fs.cpSync(from, path.join(dir, f), { recursive: true, force: true });
        }
    }
    if (!fs.existsSync(path.join(dir, 'node_modules', 'ws'))) {
        title('· Installing its packages');
        const r = spawnSync(npm, ['install', '--omit=dev', '--no-audit', '--no-fund'], { cwd: dir, stdio: 'inherit', shell: process.platform === 'win32' });
        if (r.status !== 0) throw new Error('npm install didn\'t work; see above.');
    }

    title('· Your settings');
    const r = spawnSync(process.execPath, [path.join(dir, 'cli', 'apply.mjs')], {
        cwd: dir, input: JSON.stringify({ ...answers, cloudflared: answers.tunnel.mode === 'quick' }),
        stdio: ['pipe', 'inherit', 'inherit'], env: process.env
    });
    if (r.status !== 0) throw new Error('Saving the settings didn\'t work; see above.');

    const win = process.platform === 'win32';
    const starter = path.join(dir, win ? 'start-station.cmd' : 'start-station.sh');
    fs.writeFileSync(starter, win
        // Exit code 75: the station installed an update (Settings → Updates) and wants starting again.
        ? '@echo off\r\ntitle SelfCast Studio station\r\ncd /d "%~dp0"\r\n:run\r\nnode engine\\main.js\r\nif %errorlevel%==75 goto run\r\npause\r\n'
        : '#!/bin/sh\ncd "$(dirname "$0")"\nwhile :; do node engine/main.js; [ $? -eq 75 ] || break; done\n');
    if (!win) fs.chmodSync(starter, 0o755);
    remember({ where: 'pc', folder: dir });

    title('Ready');
    say(`  Start the station any time with ${starter}`);
    say('  Studio:  http://127.0.0.1:7700   (this computer only)');
    if (answers.tunnel.mode === 'quick') say('  Listener page: the tunnel address shows in the studio once it\'s up (it changes on each start).');
    warn('  The station is off whenever this computer is off or asleep.');
    if (process.env.SELFCAST_NO_START) return;
    if (!(await yes('Start it now?', true))) return;
    // Through the start script, so the station comes back by itself after installing an update.
    const p = win
        ? spawn('cmd.exe', ['/d', '/c', 'start', '"SelfCast Studio"', `"${starter}"`], { cwd: dir, detached: true, stdio: 'ignore', windowsVerbatimArguments: true })
        : spawn(starter, [], { cwd: dir, detached: true, stdio: 'ignore' });
    p.unref();
    say('  Starting… the studio opens in your browser.');
}

export function portBusy(port) {
    return new Promise((resolve) => {
        const s = net.connect({ port, host: '127.0.0.1' });
        s.once('connect', () => { s.destroy(); resolve(true); });
        s.once('error', () => resolve(false));
        s.setTimeout(1500, () => { s.destroy(); resolve(false); });
    });
}
