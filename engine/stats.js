/* =============================================================
   STATS — what the broadcast server says about itself.
   When nobody is live this is where the listener page gets the
   AutoDJ song and the listener count. Shoutcast v1 answers on
   /7.html, v2 on /stats, Icecast on /status-json.xsl. Every one
   of these is optional: if the panel hides them, the fields
   stay empty and nothing else notices.
   ============================================================= */

import http from 'node:http';
import https from 'node:https';

function get(url, timeout = 6000) {
    return new Promise((resolve, reject) => {
        const lib = url.startsWith('https:') ? https : http;
        const req = lib.get(url, { headers: { 'User-Agent': 'Mozilla/5.0 (LiveTool stats)' }, timeout }, (res) => {
            if (res.statusCode !== 200) { res.resume(); return reject(new Error(String(res.statusCode))); }
            let body = '';
            res.setEncoding('utf8');
            res.on('data', (d) => { body += d; if (body.length > 256e3) req.destroy(); });
            res.on('end', () => resolve(body));
        });
        req.on('error', reject);
        req.on('timeout', () => req.destroy(new Error('timeout')));
    });
}

const decode = (s) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");

/**
 * Hosting panels with a public widget API (yesstreaming-style panels) say
 * more, and say it reliably: the AutoDJ song with artist and title,
 * when it started, how long it is, and listeners across channels.
 */
async function fetchPanel(src) {
    const api = String(src.panelApi).replace(/\/+$/, '');
    const sid = Number(src.panelServer) || 1;
    const [hist, chans] = await Promise.all([
        get(`${api}/history/?limit=6&offset=0&server=${sid}`).then(JSON.parse).catch(() => null),
        get(`${api}/channels/?server=${sid}`).then(JSON.parse).catch(() => null)
    ]);
    const rows = (hist && hist.results) || [];
    const t = rows[0];
    const listeners = Array.isArray(chans) ? chans.reduce((n, c) => n + (Number(c.listeners_current) || 0), 0) : null;
    if (!t && listeners == null) return null;
    return {
        song: t ? [panelSong(t).artist, panelSong(t).title].filter(Boolean).join(' — ') : '',
        artist: t ? panelSong(t).artist : '',
        title: t ? panelSong(t).title : '',
        requestedBy: t ? panelSong(t).requestedBy : '',
        note: t ? panelSong(t).note : '',
        startedAt: t ? t.ts : 0,
        length: t ? t.length : 0,
        musicId: t ? t.all_music_id || 0 : 0,      // what listeners vote on
        dj: t ? t.dj_name || '' : '',
        img: t ? t.img_medium_url || t.img_url || '' : '',
        recent: rows.slice(1, 6).map(panelSong),
        listeners
    };
}

/**
 * One history row as the pages want it. Station IDs and some uploads
 * carry no tags, only raw metadata shaped "DJ: artist - title - album",
 * so fall back to picking that apart.
 */
export function panelSong(r) {
    let meta = String(r.metadata || '');
    if (r.dj_name && meta.startsWith(r.dj_name + ':')) meta = meta.slice(r.dj_name.length + 1);
    const parts = meta.split(' - ').map(x => x.trim());
    const req = splitRequest(r.title || parts[1] || parts[2] || parts[0] || 'Unknown');
    return {
        title: req.title,
        artist: r.author || (parts.length > 1 ? parts[0] : ''),
        requestedBy: req.by,
        note: req.note,
        at: r.ts || 0,
        length: r.length || 0,
        img: r.img_medium_url || r.img_url || ''
    };
}

/**
 * The panel appends "[Requested by NAME: MESSAGE]" to a requested
 * song's title — with a dangling colon when there is no message.
 * Pull it back out so pages can show the title clean and credit
 * the listener their own way.
 */
export function splitRequest(title) {
    const m = String(title || '').match(/^(.*?)\s*\[Requested by ([^\]:]*?)\s*(?::\s*([^\]]*?))?\s*\]\s*$/i);
    if (!m) return { title: String(title || ''), by: '', note: '' };
    return { title: m[1] || String(title), by: m[2].trim(), note: (m[3] || '').trim() };
}

export async function fetchStats(src) {
    if (src.panelApi) {
        const p = await fetchPanel(src);
        if (p) return p;
    }
    if (!src.host) return null;
    const base = `http://${src.host}:${src.port}`;
    try {
        if (src.type === 'icecast') {
            const j = JSON.parse(await get(`${base}/status-json.xsl`));
            let s = j.icestats && j.icestats.source;
            if (Array.isArray(s)) s = s.find(x => String(x.listenurl || '').endsWith(src.mount)) || s[0];
            return s ? { song: s.title || s.yp_currently_playing || '', listeners: s.listeners ?? null } : null;
        }
        if (src.type === 'shoutcast2') {
            const j = JSON.parse(await get(`${base}/stats?sid=${src.sid || 1}&json=1`));
            return { song: j.songtitle || '', listeners: j.currentlisteners ?? null };
        }
        // v1: <body>current,status,peak,max,unique,bitrate,song</body>
        const html = await get(`${base}/7.html`);
        const m = html.match(/<body>(.*?)<\/body>/is);
        if (!m) return null;
        const parts = m[1].split(',');
        return { song: decode(parts.slice(6).join(',').trim()), listeners: Number(parts[0]) || 0 };
    } catch {
        return null;
    }
}
