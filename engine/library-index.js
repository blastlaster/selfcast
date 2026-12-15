/* =============================================================
   LIBRARY INDEX — the AutoDJ's requestable songs, as one small
   list listeners can search in their own browser: as they type,
   songs and albums appear at once (the hosting panel's search
   doesn't look at album names, and a round trip per keystroke
   is slow).

   Read from the panel's public API every few hours (read-only:
   nothing is ever requested from here), kept in data/, served at
   /api/autodj-library and published next to station.json as
   library.json, so it works while this PC is off too.

   Shape: { at, img, by, tracks: [[id, title, artist, album, year, seconds, hasPicture]] }
   `img` is the picture address with {id} in it; `by` is who the albums are by.
   ============================================================= */

import fs from 'node:fs';
import path from 'node:path';

const PAGE = 500, MAX_PAGES = 40;

export class LibraryIndex {
    /**
     * panel() → { api, server } or null; busy() pauses refreshes while the
     * engine is lagging; changed() is told when the list is new; by() names
     * who the albums are by.
     */
    constructor({ panel, file, fetch = globalThis.fetch, busy = () => false, changed = () => {}, log = () => {}, by = () => '', everyMs = 6 * 3600e3 }) {
        Object.assign(this, { panel, file, fetchFn: fetch, busy, changed, log, by, everyMs });
        this.data = null;
        this.body = null;
        this.refreshing = null;
        try {
            this.data = JSON.parse(fs.readFileSync(file, 'utf8'));
            this.body = Buffer.from(JSON.stringify(this.data));
        } catch { /* none yet */ }
    }

    start(retryMs = 120e3) {
        // Busy, or the panel didn't answer: try again in a couple of minutes, not hours.
        const go = () => this.refresh().catch(() => null).then((d) => {
            clearTimeout(this.retry);
            if (!d) { this.retry = setTimeout(go, retryMs); if (this.retry.unref) this.retry.unref(); }
        });
        this.first = setTimeout(go, this.data ? 60e3 : 15e3);
        this.timer = setInterval(go, this.everyMs);
        for (const t of [this.first, this.timer]) if (t.unref) t.unref();
    }
    stop() { clearTimeout(this.first); clearTimeout(this.retry); clearInterval(this.timer); }

    get count() { return this.data ? this.data.tracks.length : 0; }

    async refresh() {
        if (this.refreshing) return this.refreshing;
        const p = this.panel && this.panel();
        if (!p || !p.api) return null;
        if (this.busy()) return null;
        this.refreshing = (async () => {
            const api = String(p.api).replace(/\/+$/, ''), server = p.server || 1;
            const tracks = [];
            let img = '';
            for (let page = 0; page < MAX_PAGES; page++) {
                const url = `${api}/music/?limit=${PAGE}&offset=${page * PAGE}&server=${server}&with_tags_only=true&requestable=true&order=1`;
                const r = await this.fetchFn(url, { headers: { Accept: 'application/json' } });
                if (!r.ok) throw new Error('The music list answered ' + r.status);
                const j = await r.json();
                for (const t of j.results || []) {
                    const pic = String(t.image_medium || '');
                    if (!img && pic.includes(String(t.id))) img = pic.replace(String(t.id), '{id}');
                    tracks.push([Number(t.id), clean(t.title || t.meta || t.filename), clean(t.author), clean(t.album),
                        Number(t.year) > 0 ? Number(t.year) : 0, Math.round((Number(t.length) || 0) / 1000), pic ? 1 : 0]);
                }
                if (!j.next || !(j.results || []).length) break;
                await new Promise(res => setTimeout(res, 300));             // gently
            }
            const before = this.body ? this.body.toString() : '';
            this.data = { at: Date.now(), img, by: clean(this.by()), tracks };
            const json = JSON.stringify(this.data);
            this.body = Buffer.from(json);
            const tmp = this.file + '.tmp';
            await fs.promises.mkdir(path.dirname(this.file), { recursive: true });
            await fs.promises.writeFile(tmp, json);
            await fs.promises.rename(tmp, this.file);
            this.log(`Library index: ${tracks.length} songs, ${new Set(tracks.map(t => t[3])).size} albums`);
            if (strip(before) !== strip(json)) this.changed();
            return this.data;
        })().catch((e) => { this.log('Library index: ' + e.message); return null; })
            .finally(() => { this.refreshing = null; });
        return this.refreshing;
    }
}

const clean = (s) => String(s || '').replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, 160);
/** The same list, ignoring when it was made. */
const strip = (s) => String(s || '').replace(/"at":\d+,/, '');
