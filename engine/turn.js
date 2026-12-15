/* =============================================================
   TURN — the call relay.

   Calls go straight between a guest's phone and the studio when
   they can find each other. When they can't (mobile data, a router
   that won't loop back, guest Wi-Fi), the audio goes through the
   relay on the server instead: coturn, set up by
   server/turn-setup.sh, which writes data/turn.json:

       { "urls": ["turn:203.0.113.7:3478?transport=udp", ...], "secret": "…" }

   The secret never leaves the engine. Each call gets a username
   that expires and a password made from it (coturn's
   use-auth-secret), so a password copied out of a page stops
   working within hours. No turn.json: calls work as before,
   direct only.
   ============================================================= */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DATA } from './config.js';

const FILE = path.join(DATA, 'turn.json');
const TTL_S = 12 * 3600;

let cfg = null, cfgAt = 0;
function load() {
    // Read again now and then, so setting up the relay needs no restart.
    if (Date.now() - cfgAt < 60000) return cfg;
    cfgAt = Date.now();
    try {
        const j = JSON.parse(fs.readFileSync(FILE, 'utf8'));
        cfg = j && Array.isArray(j.urls) && j.urls.length && j.secret ? j : null;
    } catch { cfg = null; }
    return cfg;
}

/** RTCPeerConnection iceServers entries for the relay ([] when there is none). */
export function iceServers(who = 'guest') {
    const c = load();
    if (!c) return [];
    const username = `${Math.floor(Date.now() / 1000) + TTL_S}:${String(who).replace(/[^a-z0-9_-]/gi, '').slice(0, 24) || 'guest'}`;
    const credential = crypto.createHmac('sha1', c.secret).update(username).digest('base64');
    return [{ urls: c.urls, username, credential }];
}
