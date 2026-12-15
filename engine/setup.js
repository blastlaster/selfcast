/* =============================================================
   FIRST RUN — the studio's welcome page (web/js/first-run.js)
   asks about the station itself: name, look, site, chat, video,
   music and the network. The installer did the machine; this is
   the rest. Every answer can be skipped and changed later in
   Settings. Music and a Neocities key go through their own
   endpoints (/api/music/…, /api/publish); everything else lands
   here, checked, in one go.
   ============================================================= */

import { config, save } from './config.js';
import { channelPath } from './tv.js';

/** The stock looks (step 4 draws them on the listener page). */
export const LOOKS = [
    { id: 'classic', name: 'Classic', hint: 'your own colours' },
    { id: 'teletext', name: 'Teletext' },
    { id: 'msdos', name: 'MS-DOS' },
    { id: 'win95', name: 'Windows 95' },
    { id: 'amber', name: 'Amber Terminal' },
    { id: 'comic', name: 'Comic Strip' }
];

/** Where listeners find the station: its own page, a site the creator already has, or Neocities. */
export const SITE_MODES = ['own', 'existing', 'neocities'];

/** The network of stations (Phase 3): listed in it, reachable by link only, or not in it at all. */
export const NETWORK = ['public', 'unlisted', 'private'];

const text = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const colour = (v) => (/^#[0-9a-f]{6}$/i.test(String(v || '').trim()) ? String(v).trim().toLowerCase() : null);
function webUrl(v) {
    const s = String(v || '').trim();
    if (!s) return '';
    let u;
    try { u = new URL(/^https?:\/\//i.test(s) ? s : 'https://' + s); } catch { throw new Error("That site address isn't a web address."); }
    if (!/^https?:$/.test(u.protocol) || !u.hostname.includes('.')) throw new Error("That site address isn't a web address.");
    return u.href.replace(/\/$/, '');
}

/** What the first-run page needs to start from. */
export function setupState() {
    const st = config.station;
    const tv = config.tv || {};
    return {
        done: !!(config.setup && config.setup.done),
        looks: LOOKS,
        station: { name: st.name, hostName: st.hostName, tagline: st.tagline, accent: st.accent, autoAccent: st.autoAccent, look: st.look },
        site: { mode: config.site.mode, url: st.url || '' },
        chat: { chattable: st.chattable || '', toChattable: !!(config.chat.toChattable && config.chat.toChattable.on) },
        video: { channel: tv.channel || '', match: tv.match || '', tvName: st.tvName || '' },
        music: { folders: config.music.folders },
        network: config.network.listing
    };
}

/**
 * Apply the page's answers. Parts left out stay as they are, so a
 * skipped question changes nothing. `done` closes the page for good
 * (it can be opened again from Settings → Station).
 * Returns what changed, for the page to report: { station, site, chat, video, network, done }.
 */
export function applySetup(a = {}) {
    const changed = {};
    const st = config.station;
    if (a.station && typeof a.station === 'object') {
        const s = a.station;
        if ('name' in s && text(s.name, 60)) st.name = text(s.name, 60);
        if ('hostName' in s && text(s.hostName, 32)) st.hostName = text(s.hostName, 32);
        if ('tagline' in s) st.tagline = text(s.tagline, 120);
        if ('accent' in s) { const c = colour(s.accent); if (!c) throw new Error('Colours are like #ff3d6e.'); st.accent = c; }
        if ('autoAccent' in s) { const c = colour(s.autoAccent); if (!c) throw new Error('Colours are like #4ecdff.'); st.autoAccent = c; }
        if ('look' in s) {
            if (!LOOKS.some(l => l.id === s.look)) throw new Error('No such look.');
            st.look = s.look;
        }
        changed.station = true;
    }
    if (a.site && typeof a.site === 'object') {
        if ('mode' in a.site) {
            if (!SITE_MODES.includes(a.site.mode)) throw new Error('No such site choice.');
            config.site.mode = a.site.mode;
        }
        if ('url' in a.site) st.url = webUrl(a.site.url);
        if (config.site.mode === 'existing' && !st.url) throw new Error("Give your site's address (or pick the station's own page).");
        changed.site = true;
    }
    if (a.chat && typeof a.chat === 'object') {
        if ('chattable' in a.chat) st.chattable = String(a.chat.chattable || '').trim().replace(/^.*[?&]chat=/, '').replace(/[^\w-].*$/, '').slice(0, 40);
        if ('toChattable' in a.chat) {
            config.chat.toChattable = config.chat.toChattable || { on: false, everySec: 60 };
            config.chat.toChattable.on = !!a.chat.toChattable && !!st.chattable;
        }
        changed.chat = true;
    }
    if (a.video && typeof a.video === 'object') {
        const t = config.tv = config.tv || {};
        if ('channel' in a.video) {
            const ch = text(a.video.channel, 120);
            if (ch && !channelPath(ch)) throw new Error('The YouTube channel is like @yourchannel or a channel link.');
            t.channel = ch;
            t.on = !!ch;
            if (ch && !t.mode) t.mode = 'auto';
        }
        if ('match' in a.video) t.match = text(a.video.match, 80);
        if ('tvName' in a.video) st.tvName = text(a.video.tvName, 40);
        changed.video = true;
    }
    if ('network' in a) {
        if (!NETWORK.includes(a.network)) throw new Error('No such network choice.');
        config.network.listing = a.network;
        changed.network = true;
    }
    if (a.done) {
        config.setup = { ...(config.setup || {}), done: true, at: Date.now() };
        changed.done = true;
    }
    if (a.again) config.setup = { ...(config.setup || {}), done: false };
    save();
    return changed;
}
