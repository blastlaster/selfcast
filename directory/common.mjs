/* Shared by the directory and the creators' board. */
import net from 'node:net';


/** Private, loopback, link-local and other non-public ranges. */
export function privateAddress(ip) {
    if (net.isIPv4(ip)) {
        const [a, b] = ip.split('.').map(Number);
        return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) ||
            (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
    }
    const v = ip.toLowerCase();
    if (v.startsWith('::ffff:')) return privateAddress(v.slice(7));
    return v === '::' || v === '::1' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe8') || v.startsWith('fe9') ||
        v.startsWith('fea') || v.startsWith('feb') || v.startsWith('ff');
}

/** A station's address as the directory keeps it: https (or http when testing locally), origin only. */
export function stationOrigin(u, { allowLocal = false } = {}) {
    let url;
    try { url = new URL(String(u || '').trim()); } catch { return ''; }
    if (url.username || url.password) return '';
    if (url.protocol !== 'https:' && !(allowLocal && url.protocol === 'http:')) return '';
    return url.origin;
}

/** True when the address's host is on the public internet (not this machine, not a private network). */
export async function publicHost(origin, lookup) {
    const host = new URL(origin).hostname.replace(/^\[|\]$/g, '');
    if (/^localhost$/i.test(host) || /\.(localhost|local|internal|lan|home)$/i.test(host)) return false;
    const addrs = net.isIP(host) ? [{ address: host }] : await lookup(host).catch(() => []);
    return addrs.length > 0 && !addrs.some(a => privateAddress(a.address));
}


/** At most `n` per `ms` for each key. */
export function limiter(n, ms) {
    const hits = new Map();
    return (key, t = Date.now()) => {
        const h = (hits.get(key) || []).filter(x => t - x < ms);
        if (h.length >= n) { hits.set(key, h); return false; }
        h.push(t); hits.set(key, h);
        if (hits.size > 5000) for (const [k, v] of hits) if (!v.some(x => t - x < ms)) hits.delete(k);
        return true;
    };
}

