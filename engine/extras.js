/* =============================================================
   EXTRAS — the station's extras.json (albums, links, the board,
   the video channel), kept by the engine and published next to
   station.json, so its Links can be edited in the studio
   (Settings → Links) instead of by hand.

   The first time, it is read from the site as it is (the hand-made
   file stays the starting point); from then on the engine's copy in
   data/extras.json is the one, and every change is published.
   Only the links are edited here; the rest is kept as it came.
   ============================================================= */

import fs from 'node:fs';
import path from 'node:path';
import { DATA } from './config.js';

const FILE = path.join(DATA, 'extras.json');
const MAX_GROUPS = 20, MAX_ITEMS = 60;

let extras = null;
try { extras = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { extras = null; }

export const get = () => extras;
/** The file to publish, or null while the engine has none (the site's own stays as it is). */
export const body = () => (extras ? JSON.stringify(extras, null, 1) + '\n' : null);

function write(x) {
    extras = x;
    fs.writeFileSync(FILE + '.tmp', JSON.stringify(x, null, 1));
    fs.renameSync(FILE + '.tmp', FILE);
}

const clean = (s, n) => String(s == null ? '' : s).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
/** http(s) and mailto only: what a listener's click may open. */
function cleanUrl(u) {
    u = clean(u, 500);
    if (/^mailto:[^\s@]+@[^\s@]+$/i.test(u)) return u;
    try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.href : ''; } catch { return ''; }
}

/** [{ title, items: [{ title, url, nsfw }] }] from the studio: checked and trimmed. Throws on a bad link. */
export function cleanLinks(groups) {
    if (!Array.isArray(groups)) throw new Error('Links must be a list of groups.');
    return groups.slice(0, MAX_GROUPS).map((g, gi) => ({
        title: clean(g && g.title, 80),
        items: (Array.isArray(g && g.items) ? g.items : []).slice(0, MAX_ITEMS).map((l, li) => {
            const url = cleanUrl(l && l.url);
            if (!url) throw new Error(`Group ${gi + 1}, link ${li + 1}: not a web address (https://…) or mailto:.`);
            return { title: clean(l.title, 120) || url, url, ...(l.nsfw ? { nsfw: true } : {}) };
        })
    })).filter(g => g.title || g.items.length);
}

export function setLinks(groups) {
    write({ ...(extras || {}), links: cleanLinks(groups) });
    return extras;
}

/** The site's own extras.json, the first time (fetch is injectable for tests). */
export async function importFrom(url, fetcher = fetch) {
    const r = await fetcher(url, { signal: AbortSignal.timeout(15000), headers: { 'Cache-Control': 'no-cache' } });
    if (r.status === 404) { write({ links: [] }); return extras; }
    if (!r.ok) throw new Error(`The site answered ${r.status}.`);
    let j;
    try { j = await r.json(); } catch { throw new Error('The site’s extras.json isn’t readable.'); }
    if (!j || typeof j !== 'object' || Array.isArray(j)) throw new Error('The site’s extras.json isn’t readable.');
    write(j);
    return extras;
}
