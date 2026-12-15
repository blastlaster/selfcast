/* =============================================================
   APPLY — writes the installer's answers into the station's own
   settings (data/config.json). Runs where the station lives: on
   this computer, or on the server over SSH. The answers arrive
   as JSON on stdin, so passwords never appear on a command line.
   The engine must not be running (it would write over this).

   { tunnel: { mode, publicUrl }, studio: { url },
     stream: { kind: 'existing', type, host, port, mount, sid, user, password, listenUrl }
           | { kind: 'icecast', listenUrl }     (data/icecast.json, from server/setup.sh)
           | { kind: 'skip' },
     admin: { user, password },
     cloudflared: true }                        (download it if it isn't here yet)
   ============================================================= */

import fs from 'node:fs';
import path from 'node:path';
import { config, save, DATA } from '../engine/config.js';
import { setDj } from '../engine/auth.js';
import { findBinary, install as installCloudflared } from '../engine/tunnel.js';

const read = async () => {
    let s = '';
    for await (const c of process.stdin) s += c;
    return JSON.parse(s);
};

const a = await read();
const done = [];

if (a.tunnel) {
    config.tunnel.mode = ['off', 'quick', 'named'].includes(a.tunnel.mode) ? a.tunnel.mode : 'quick';
    config.tunnel.publicUrl = String(a.tunnel.publicUrl || '').trim().replace(/\/+$/, '');
    done.push(`web address: ${config.tunnel.mode === 'off' ? config.tunnel.publicUrl || 'none' : 'tunnel'}`);
}

if (a.studio) {
    config.studio = { ...(config.studio || {}), url: String(a.studio.url || '').trim().replace(/\/+$/, '') };
    if (config.studio.url) done.push(`studio on the web: ${config.studio.url}`);
}

const s = a.stream || { kind: 'skip' };
if (s.kind === 'existing') {
    const type = ['shoutcast1', 'shoutcast2', 'icecast'].includes(s.type) ? s.type : 'shoutcast1';
    Object.assign(config.source, {
        type, host: String(s.host || '').trim(), port: Number(s.port) || 8000,
        mount: type === 'icecast' ? '/' + String(s.mount || 'live').replace(/^\/+/, '') : config.source.mount,
        sid: Number(s.sid) || 1, user: String(s.user || ''), sourcePort: null, loginStyle: null
    });
    if (s.password) config.source.password = String(s.password);
    if (s.listenUrl) config.station.listenUrl = String(s.listenUrl).trim();
    done.push(`stream: ${type} at ${config.source.host}:${config.source.port}`);
} else if (s.kind === 'icecast') {
    const ice = JSON.parse(fs.readFileSync(path.join(DATA, 'icecast.json'), 'utf8'));
    Object.assign(config.source, {
        type: 'icecast', host: '127.0.0.1', port: ice.port || 8000, mount: ice.mount || '/stream',
        user: 'source', password: ice.sourcePassword, sourcePort: null, loginStyle: null
    });
    config.station.listenUrl = String(s.listenUrl || '').trim();
    done.push(`stream: Icecast on this server (${config.station.listenUrl})`);
}

if (a.admin && a.admin.user && a.admin.password) {
    const dj = setDj({ user: a.admin.user, password: a.admin.password, name: a.admin.user });
    done.push(`admin login: ${dj.user}`);
}

save();

if (a.cloudflared && !findBinary()) {
    try { await installCloudflared(); done.push('cloudflared downloaded'); }
    catch (e) { done.push('cloudflared: not downloaded (' + e.message + '); the studio offers it again in Settings → Tunnel'); }
}

for (const d of done) console.log('  ✓ ' + d);
