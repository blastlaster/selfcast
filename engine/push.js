/* =============================================================
   ALERTS — "we're live, tap to listen", sent by the host.

   The host's 📣 Ping goes out by hand, every time. It reaches:

   STATUS     the station's status carries it for an hour (hub
              `lastPing` → publicStatus.ping), for any page or client
              that wants to show it.

   NTFY       a free notification app (ntfy.sh). People subscribe to
              the station's topic in the ntfy app; one POST reaches them.

   (Web Push sign-ups from the listener page were retired: the pages
   switch old sign-ups off, and nothing here keeps a list any more.)
   ============================================================= */

import { config } from './config.js';
import { log } from './log.js';

/* ---------- ntfy ---------- */
export function ntfySettings() {
    const a = config.alerts || {};
    return { server: String(a.ntfyServer || 'https://ntfy.sh').replace(/\/+$/, ''), topic: String(a.ntfyTopic || '').trim() };
}

async function sendNtfy({ title, body, url }) {
    const { server, topic } = ntfySettings();
    if (!topic) return null;
    if (!/^[\w-]{1,64}$/.test(topic)) throw new Error('The ntfy topic can only use letters, numbers, - and _.');
    if (!/^https?:\/\//.test(server)) throw new Error('The ntfy server must be a web address.');
    // Headers must be plain ASCII; ntfy reads RFC 2047 for anything else.
    const h = (v) => (/^[\x20-\x7e]*$/.test(v) ? v : `=?UTF-8?B?${Buffer.from(v).toString('base64')}?=`);
    const res = await fetch(`${server}/${topic}`, {
        method: 'POST', body,
        headers: { Title: h(title), Click: url || '', Tags: 'radio,red_circle', Priority: 'high' },
        signal: AbortSignal.timeout(15000)
    });
    if (!res.ok) throw new Error(`ntfy answered ${res.status}`);
    return true;
}

/* ---------- send ---------- */
let lastSent = 0;
export const COOLDOWN_MS = Number(process.env.LT_PING_COOLDOWN_MS) || 60000;

export async function ping({ title, body, url }) {
    const wait = lastSent + COOLDOWN_MS - Date.now();
    if (wait > 0) throw new Error(`You just sent one. Wait ${Math.ceil(wait / 1000)} s so nobody gets two in a row.`);
    lastSent = Date.now();
    let ntfy = null, ntfyError = '';
    try { ntfy = await sendNtfy({ title, body, url }); } catch (e) { ntfy = false; ntfyError = e.message; }
    log('alert', `Pinged listeners: ${title}`, { ntfy: ntfy === null ? 'off' : ntfy ? 'sent' : ntfyError });
    return { ntfy, ntfyError, at: Date.now() };
}
