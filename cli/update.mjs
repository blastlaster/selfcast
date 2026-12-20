/* =============================================================
   UPDATE — `selfcast update`: bring a station to this version.

   Run it from the new version (a release's code; a station can
   also update itself: Settings → Updates, engine/updater.js):
   the station's code is replaced with this copy's, and nothing
   else is touched: its settings, data folder, music and
   recordings stay as they are. Then it restarts.

     selfcast update                 the station set up last (on a server or this computer)
     selfcast update root@203.0.113.7
     selfcast update --here          the station in this computer's folder

   Old code goes away with the update (a file a newer version no
   longer has isn't left behind): the new code is unpacked next to
   the station first, and only swapped in once it's all there.
   ============================================================= */

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { say, title, hint, warn, yes, close } from './ask.mjs';
import { remembered, remember } from './util.mjs';
import { PKG, APP, SHIP, run, pack, portBusy } from './setup.mjs';

const version = (dir) => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).version || '?'; } catch { return '?'; } };

export async function main(args = []) {
    try { await update(args); } finally { close(); }
}

async function update(args) {
    const last = remembered();
    const target = args.find((a) => /@/.test(a)) || (args.includes('--here') ? null : last.where === 'ssh' ? last.target : null);
    const here = !target && (args.includes('--here') || last.where === 'pc');
    const to = version(PKG);
    if (target) return onServer(target, to, last);
    if (here) return onThisComputer(last.folder || PKG, to);
    throw new Error('Which station? Like: selfcast update root@203.0.113.7  (or --here for one on this computer)');
}

/* ---------- on a server ---------- */

async function onServer(target, to, last) {
    const now = await run(target, `cat ${APP}/package.json 2>/dev/null`, { quiet: true, timeout: 30000 });
    if (now.code !== 0) {
        throw new Error(/Permission denied/i.test(now.err) ? 'The server refused the login (it needs your SSH key).'
            : `No station at ${APP} on ${target}. (Set one up with selfcast setup.)`);
    }
    let from = '?';
    try { from = JSON.parse(now.out).version || '?'; } catch {}
    title(`Updating the station on ${target}: ${from} → ${to}`);

    const NEW = `${APP}/.update`;
    const file = pack();
    try {
        await step('Copying the new version', target, `rm -rf ${NEW} && mkdir -p ${NEW} && tar -xzf - -C ${NEW} --no-same-owner`, { input: fs.createReadStream(file) });
    } finally { fs.rmSync(file, { force: true }); }
    await step('Its packages', target, `chown -R selfcast:selfcast ${NEW} && sudo -u selfcast -H bash -c "cd '${NEW}' && npm ci --omit=dev --no-audit --no-fund --loglevel=error"`);
    // Only now does the running station change: every shipped item swapped at once, then a restart.
    const swap = [...SHIP, 'node_modules'].map((f) => `rm -rf '${APP}/${f}.old'; [ -e '${APP}/${f}' ] && mv '${APP}/${f}' '${APP}/${f}.old'; [ -e '${NEW}/${f}' ] && mv '${NEW}/${f}' '${APP}/${f}'`).join('; ');
    await step('Switching to it and restarting', target,
        `${swap}; install -m 644 ${APP}/server/selfcast.service /etc/systemd/system/selfcast.service && systemctl daemon-reload && systemctl restart selfcast && ` +
        `for i in $(seq 1 30); do curl -fs -o /dev/null http://127.0.0.1:7701/api/status && break; sleep 1; done; ` +
        `if curl -fs -o /dev/null http://127.0.0.1:7701/api/status; then rm -rf ${NEW} ${[...SHIP, 'node_modules'].map((f) => `'${APP}/${f}.old'`).join(' ')}; exit 0; fi; ` +
        // It didn't come back: put the old version back as it was.
        `${[...SHIP, 'node_modules'].map((f) => `[ -e '${APP}/${f}.old' ] && rm -rf '${APP}/${f}' && mv '${APP}/${f}.old' '${APP}/${f}'`).join('; ')}; systemctl restart selfcast; journalctl -u selfcast -n 20 --no-pager; exit 1`);
    remember({ ...last, where: 'ssh', target });
    title(`Updated to ${to}`);
    say('  Settings, music, recordings and chat are as they were.');
    hint('  If the release notes say the server itself changed, run selfcast setup again: it keeps everything too.');
}

async function step(name, target, command, opts) {
    title('· ' + name);
    const r = await run(target, command, opts);
    if (r.code !== 0) {
        throw new Error(`${name} didn't work${r.err ? ': ' + r.err.trim().split('\n').pop() : ''}. ` +
            (/Switching/.test(name) ? 'The station went back to the version it had.' : 'The station is untouched and still running the version it had.'));
    }
    return r;
}

/* ---------- on this computer ---------- */

async function onThisComputer(dir, to) {
    if (path.resolve(dir) === path.resolve(PKG)) {
        say(`  The station runs from this copy (${dir}): it's already ${to}.`);
        hint('  (A git checkout updates with git pull, then npm install.)');
        return;
    }
    if (!fs.existsSync(path.join(dir, 'engine', 'main.js'))) throw new Error(`No station in ${dir}.`);
    const from = version(dir);
    title(`Updating the station in ${dir}: ${from} → ${to}`);
    const running = await portBusy(7700);
    if (running && !(await yes('The station is running. Update it anyway? (Restart it afterwards to use the new version.)', true))) return;

    const lock = (d) => { try { return fs.readFileSync(path.join(d, 'package-lock.json'), 'utf8'); } catch { return ''; } };
    const sameDeps = lock(dir) === lock(PKG) && fs.existsSync(path.join(dir, 'node_modules', 'ws'));
    for (const f of SHIP) {
        const src = path.join(PKG, f), dst = path.join(dir, f);
        if (!fs.existsSync(src)) continue;
        fs.rmSync(dst, { recursive: true, force: true });
        fs.cpSync(src, dst, { recursive: true, force: true });
    }
    if (!sameDeps) {
    title('· Its packages');
    const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    const r = spawnSync(npm, ['install', '--omit=dev', '--no-audit', '--no-fund'], { cwd: dir, stdio: 'inherit', shell: process.platform === 'win32' });
    if (r.status !== 0) throw new Error('npm install didn\'t work; see above. Run selfcast update again once it\'s fixed.');
    }
    title(`Updated to ${to}`);
    say('  Settings, music, recordings and chat are as they were.');
    if (running) warn('  Restart the station to use the new version: close its window, then start it again.');
}
