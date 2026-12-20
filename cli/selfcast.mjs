#!/usr/bin/env node
/* =============================================================
   selfcast — the command.

     selfcast setup            set up a station (a server, or this computer)
     selfcast update [server]  bring a station to this version (keeps its settings and data)
     selfcast studio [server]  open a server's studio through SSH
                               (stations without their own domain)
     selfcast start            run the station on this computer
   ============================================================= */

import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { remembered, openBrowser, sshArgs, sshBin } from './util.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const [cmd, ...rest] = process.argv.slice(2);

const fail = (e) => { console.error('\n  ' + (e && e.message ? e.message : e)); process.exit(1); };

if (Number(process.versions.node.split('.')[0]) < 22) fail(`SelfCast Studio needs Node.js 22 or newer (this is ${process.version}): https://nodejs.org`);

if (cmd === 'setup') {
    const { main } = await import('./setup.mjs');
    main().catch(fail);
} else if (cmd === 'update') {
    const { main } = await import('./update.mjs');
    main(rest).catch(fail);
} else if (cmd === 'studio') {
    studio(rest[0]);
} else if (cmd === 'start') {
    const last = remembered();
    const dir = last.where === 'pc' && last.folder ? last.folder : ROOT;
    spawn(process.execPath, ['engine/main.js', ...rest], { cwd: dir, stdio: 'inherit' }).on('exit', (c) => process.exit(c || 0));
} else {
    console.log(`
  selfcast setup            set up a station: on a server (SSH) or on this computer
  selfcast update [server]  bring a station to this version (or: studio → Settings → Updates)
  selfcast studio [server]  open a server's studio through SSH, like: selfcast studio root@203.0.113.7
  selfcast start            run the station on this computer
`);
    process.exit(cmd && cmd !== 'help' && cmd !== '--help' ? 1 : 0);
}

/** The studio listens on the server itself only; an SSH tunnel brings it here. */
function studio(target) {
    const last = remembered();
    if (!target && last.domain) {
        console.log(`  The studio is on the web: https://${last.domain}:8443`);
        return openBrowser(`https://${last.domain}:8443`);
    }
    target = target || last.target;
    if (!target) fail('Which server? Like: selfcast studio root@203.0.113.7');
    const port = 7790;          // this computer's end of the tunnel (7700 may be a station here)
    console.log(`  Opening the studio of ${target} at http://127.0.0.1:${port}  (Ctrl+C closes it)`);
    const p = spawn(sshBin(), ['-N', '-o', 'ExitOnForwardFailure=yes', '-L', `${port}:127.0.0.1:7700`, ...sshArgs(target)], { stdio: 'inherit' });
    const t = setTimeout(() => openBrowser(`http://127.0.0.1:${port}`), 2500);
    p.on('exit', (c) => { clearTimeout(t); process.exit(c || 0); });
}
