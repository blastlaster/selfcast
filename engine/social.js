/* =============================================================
   SOCIAL BLASTER — one message to every connected social account.

   The host connects each account once, in the studio (Settings →
   Social media). The keys are checked by reading the account (nothing
   is posted), then kept only in the station's data/config.json under
   `social.accounts`; the studio is told "connected as …", never the
   key. 📢 Blast sends one message to the networks the host ticks, all
   at once, and answers with a result for each: a link to the post, or
   a plain reason it failed. Optionally, going live posts by itself.

   Networks (all free to use, no app review):
     discord   a channel webhook link
     bluesky   handle + app password
     mastodon  server + access token (and Mastodon-compatible servers)
     telegram  bot token + channel/group (the bot is an admin there)
     facebook  Page ID + Page access token
     x         API key/secret + access token/secret (OAuth 1.0a)

   Testing: LT_SOCIAL_MOCK=http://127.0.0.1:port sends every network's
   requests to that address instead (same paths), so tests never post.
   ============================================================= */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config, save, DATA } from './config.js';
import { log } from './log.js';

const HISTORY_FILE = path.join(DATA, 'social-history.json');
const TIMEOUT_MS = 20000;
/** A network that took a post this recently refuses another (a double press). */
export const REPEAT_MS = Number(process.env.LT_SOCIAL_REPEAT_MS ?? 30000);
/** Going live posts by itself at most this often (a dropped connection that comes back doesn't repost). */
const autoGap = () => Number(process.env.LT_SOCIAL_AUTO_GAP_MS ?? 30 * 60000);
export const DEFAULT_TEMPLATE = '🔴 {host} is live on {station}! {show}\nListen: {url}';

/* ---------- settings ---------- */
function cfg() {
    if (!config.social || typeof config.social !== 'object') config.social = {};
    const s = config.social;
    if (!s.accounts || typeof s.accounts !== 'object') s.accounts = {};
    if (typeof s.template !== 'string') s.template = DEFAULT_TEMPLATE;
    s.autoLive = !!s.autoLive;
    return s;
}

/* ---------- text ---------- */
const seg = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const graphemes = (t) => [...seg.segment(t)].map(x => x.segment);
const URL_RE = /https?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]]/g;

/** Length as a network counts it: graphemes, with links counted as `urlLen` when given. */
export function measure(text, urlLen = 0) {
    if (!urlLen) return graphemes(text).length;
    let n = 0, last = 0;
    for (const m of text.matchAll(URL_RE)) { n += graphemes(text.slice(last, m.index)).length + urlLen; last = m.index + m[0].length; }
    return n + graphemes(text.slice(last)).length;
}

/** Shorten to `max`, keeping a link at the end whole: "long words… https://…". */
export function fit(text, max, urlLen = 0) {
    text = String(text || '').trim();
    if (measure(text, urlLen) <= max) return text;
    const urls = [...text.matchAll(URL_RE)];
    const lastUrl = urls[urls.length - 1];
    let head = text, tail = '';
    if (lastUrl && !text.slice(lastUrl.index + lastUrl[0].length).trim()) {
        head = text.slice(0, lastUrl.index);
        tail = (/\n\s*$/.test(head) ? '\n' : ' ') + lastUrl[0];
    }
    const room = max - measure(tail.trim() ? tail : '', urlLen) - 1;
    if (room <= 0) return graphemes(text).slice(0, max).join('');
    const g = graphemes(head);
    let cut = '';
    for (const ch of g) { if (measure(cut + ch, urlLen) > room) break; cut += ch; }
    return cut.replace(/\s+$/, '') + '…' + tail;
}

/** Fill {station} {host} {show} {url}; tidy what an empty one leaves behind. */
export function fill(template, vars) {
    const out = String(template || '').replace(/\{(station|host|show|url)\}/g, (_, k) => String(vars[k] || ''));
    return out.split('\n').map(l => l.replace(/[ \t]{2,}/g, ' ').replace(/\s+([!?.,:])/g, '$1').trim()).filter(l => l && !/^[^:\n]{1,24}:$/.test(l)).join('\n').trim();
}

/** What the template's words stand for right now. */
export function vars(live = {}) {
    const st = config.station || {};
    const al = config.alerts || {};
    const tn = config.tunnel || {};
    const url = [al.url, st.url, tn.publicUrl].find(u => /^https?:\/\//.test(String(u || ''))) || '';
    return { station: st.name || 'the station', host: live.by || st.hostName || 'We', show: live.show || '', url };
}

/* ---------- HTTP ---------- */
function at(u) {
    const mock = process.env.LT_SOCIAL_MOCK;
    if (!mock) return u;
    const x = new URL(u);
    return mock.replace(/\/+$/, '') + x.pathname + x.search;
}

class NetError extends Error {
    constructor(status, detail) { super(detail); this.status = status; this.detail = detail; }
}

async function call(label, url, { method = 'GET', headers = {}, json, form } = {}) {
    let body;
    if (json !== undefined) { body = JSON.stringify(json); headers = { 'Content-Type': 'application/json', ...headers }; }
    if (form) { body = new URLSearchParams(form).toString(); headers = { 'Content-Type': 'application/x-www-form-urlencoded', ...headers }; }
    let res;
    try {
        res = await fetch(at(url), { method, headers: { 'User-Agent': 'SelfCast-Studio', ...headers }, body, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch (e) {
        throw new Error(`Couldn't reach ${label}: ${e.name === 'TimeoutError' ? 'no answer in 20 s' : e.cause ? e.cause.code || e.cause.message : e.message}`);
    }
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch {}
    if (!res.ok || (data && data.ok === false)) {
        const d = data || {};
        const detail = String(d.description || d.detail || d.title || d.message || (d.error && (d.error.message || d.error)) || d.error_description || text.slice(0, 200) || '').slice(0, 300);
        throw new NetError(res.status, detail);
    }
    return data || {};
}

function explain(net, e) {
    if (!(e instanceof NetError)) return e.message;
    const why = e.detail ? ` (${e.detail})` : '';
    if (e.status === 401 || e.status === 403) return `${net.label} refused the login${why}. Connect it again in Settings → Social media.`;
    if (e.status === 404) return `${net.label} can't find that account or channel any more${why}. Connect it again in Settings → Social media.`;
    if (e.status === 429) return `${net.label} says too many posts — try again in a few minutes${why}.`;
    return `${net.label} answered ${e.status}${why}`;
}

/* ---------- networks ---------- */
const trimSlash = (u) => String(u || '').trim().replace(/\/+$/, '');
const need = (v, what) => { v = String(v || '').trim(); if (!v) throw new Error(`Fill in ${what}.`); return v; };

// OAuth 1.0a (X): sign the request with the app's and the account's keys.
const pct = (s) => encodeURIComponent(s).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
export function oauth1(method, url, a, params = {}, nonce = crypto.randomBytes(16).toString('hex'), ts = Math.floor(Date.now() / 1000)) {
    const o = { oauth_consumer_key: a.apiKey, oauth_nonce: nonce, oauth_signature_method: 'HMAC-SHA1', oauth_timestamp: String(ts), oauth_token: a.accessToken, oauth_version: '1.0' };
    const u = new URL(url);
    const all = { ...params, ...o };
    for (const [k, v] of u.searchParams) all[k] = v;
    const base = [method.toUpperCase(), pct(u.origin + u.pathname), pct(Object.keys(all).sort().map(k => `${pct(k)}=${pct(all[k])}`).join('&'))].join('&');
    o.oauth_signature = crypto.createHmac('sha1', `${pct(a.apiSecret)}&${pct(a.accessSecret)}`).update(base).digest('base64');
    return 'OAuth ' + Object.keys(o).sort().map(k => `${pct(k)}="${pct(o[k])}"`).join(', ');
}

function linkFacets(text) {
    const facets = [];
    for (const m of text.matchAll(URL_RE)) {
        const byteStart = Buffer.byteLength(text.slice(0, m.index));
        facets.push({ index: { byteStart, byteEnd: byteStart + Buffer.byteLength(m[0]) }, features: [{ $type: 'app.bsky.richtext.facet#link', uri: m[0] }] });
    }
    return facets;
}

export const NETWORKS = {
    discord: {
        label: 'Discord', limit: 2000,
        fields: [{ k: 'webhook', label: 'Webhook link', secret: true, placeholder: 'https://discord.com/api/webhooks/…' }],
        help: 'In Discord: the channel\'s settings (⚙) → Integrations → Webhooks → New Webhook → Copy Webhook URL.',
        async connect(f) {
            const webhook = need(f.webhook, 'the webhook link');
            if (!/^https:\/\/(canary\.|ptb\.)?discord(app)?\.com\/api\/webhooks\/\d+\/[\w-]+$/.test(webhook))
                throw new Error("That isn't a Discord webhook link. In Discord: channel settings → Integrations → Webhooks → Copy Webhook URL.");
            const w = await call('Discord', webhook);
            return { keep: { webhook, guild: w.guild_id || '', channel: w.channel_id || '' }, account: w.name ? `webhook “${w.name}”` : 'a channel webhook' };
        },
        async post(a, text) {
            const m = await call('Discord', a.webhook + '?wait=true', { method: 'POST', json: { content: text, allowed_mentions: { parse: [] } } });
            return a.guild && m.channel_id && m.id ? `https://discord.com/channels/${a.guild}/${m.channel_id}/${m.id}` : '';
        }
    },
    bluesky: {
        label: 'Bluesky', limit: 300,
        fields: [
            { k: 'handle', label: 'Handle', placeholder: 'you.bsky.social' },
            { k: 'appPassword', label: 'App password', secret: true, placeholder: 'xxxx-xxxx-xxxx-xxxx' },
            { k: 'service', label: 'Server', placeholder: 'https://bsky.social', optional: true }
        ],
        help: 'In Bluesky: Settings → Privacy and security → App passwords → Add. Never your account password.',
        async session(a) {
            return call('Bluesky', `${a.service}/xrpc/com.atproto.server.createSession`, { method: 'POST', json: { identifier: a.handle, password: a.appPassword } });
        },
        async connect(f) {
            const handle = need(f.handle, 'your handle').replace(/^@/, '');
            const appPassword = need(f.appPassword, 'an app password');
            if (!/^[a-z0-9]{4}(-[a-z0-9]{4}){3}$/i.test(appPassword))
                throw new Error('Use an app password (it looks like xxxx-xxxx-xxxx-xxxx), not your account password. Bluesky: Settings → Privacy and security → App passwords.');
            const service = trimSlash(f.service) || 'https://bsky.social';
            if (!/^https?:\/\//.test(service)) throw new Error('The server must be a web address.');
            const s = await this.session({ handle, appPassword, service });
            return { keep: { handle: s.handle || handle, appPassword, service }, account: '@' + (s.handle || handle) };
        },
        async post(a, text) {
            const s = await this.session(a);
            const record = { $type: 'app.bsky.feed.post', text, createdAt: new Date().toISOString() };
            const facets = linkFacets(text);
            if (facets.length) record.facets = facets;
            const r = await call('Bluesky', `${a.service}/xrpc/com.atproto.repo.createRecord`, {
                method: 'POST', headers: { Authorization: 'Bearer ' + s.accessJwt }, json: { repo: s.did, collection: 'app.bsky.feed.post', record }
            });
            const rkey = String(r.uri || '').split('/').pop();
            return rkey ? `https://bsky.app/profile/${s.handle || a.handle}/post/${rkey}` : '';
        }
    },
    mastodon: {
        label: 'Mastodon', limit: 500, urlLen: 23,
        fields: [
            { k: 'server', label: 'Server', placeholder: 'https://mastodon.social' },
            { k: 'token', label: 'Access token', secret: true }
        ],
        help: 'On your server: Preferences → Development → New application, tick write:statuses (and read:accounts), Submit, then copy “Your access token”.',
        async connect(f) {
            let server = trimSlash(f.server);
            need(server, 'your server');
            if (!/^https?:\/\//.test(server)) server = 'https://' + server;
            const token = need(f.token, 'the access token');
            const me = await call('Mastodon', `${server}/api/v1/accounts/verify_credentials`, { headers: { Authorization: 'Bearer ' + token } });
            let limit = 500;
            try {
                const inst = await call('Mastodon', `${server}/api/v2/instance`);
                limit = Number(inst.configuration && inst.configuration.statuses && inst.configuration.statuses.max_characters) || 500;
            } catch {}
            return { keep: { server, token, limit }, account: `@${me.acct || me.username}@${new URL(server).host}` };
        },
        async post(a, text) {
            const r = await call('Mastodon', `${a.server}/api/v1/statuses`, {
                method: 'POST', headers: { Authorization: 'Bearer ' + a.token, 'Idempotency-Key': crypto.createHash('sha1').update(text + Math.floor(Date.now() / 60000)).digest('hex') },
                json: { status: text, visibility: 'public' }
            });
            return r.url || '';
        }
    },
    telegram: {
        label: 'Telegram', limit: 4096,
        fields: [
            { k: 'token', label: 'Bot token', secret: true, placeholder: '123456:ABC…' },
            { k: 'chat', label: 'Channel or group', placeholder: '@mychannel or -100…' }
        ],
        help: 'Make a bot with @BotFather (/newbot) and copy its token. Add the bot to your channel or group as an admin who can post.',
        async connect(f) {
            const token = need(f.token, 'the bot token');
            if (!/^\d+:[\w-]+$/.test(token)) throw new Error("That isn't a bot token. @BotFather gives one like 123456789:ABC-def…");
            let chat = need(f.chat, 'the channel or group');
            if (/^[A-Za-z]\w{3,}$/.test(chat)) chat = '@' + chat;
            const base = `https://api.telegram.org/bot${token}`;
            const me = await call('Telegram', `${base}/getMe`);
            const c = await call('Telegram', `${base}/getChat?chat_id=${encodeURIComponent(chat)}`);
            const r = c.result || {};
            return { keep: { token, chat, username: r.username || '' }, account: `${r.title || chat} (bot @${(me.result && me.result.username) || '?'})` };
        },
        async post(a, text) {
            const r = await call('Telegram', `https://api.telegram.org/bot${a.token}/sendMessage`, { method: 'POST', json: { chat_id: a.chat, text } });
            const m = r.result || {};
            return a.username && m.message_id ? `https://t.me/${a.username}/${m.message_id}` : '';
        }
    },
    facebook: {
        label: 'Facebook Page', limit: 60000,
        fields: [
            { k: 'page', label: 'Page ID', placeholder: '1234567890' },
            { k: 'token', label: 'Page access token', secret: true }
        ],
        help: 'Posts to a Facebook Page you manage (not a personal profile). Make an app at developers.facebook.com, then in the Graph API Explorer get a Page access token with pages_manage_posts and pages_read_engagement, and swap it for a long-lived one (the Access Token Debugger → Extend). The Page ID is under the Page\'s About → Page transparency.',
        graph: 'https://graph.facebook.com/v21.0',
        async connect(f) {
            const page = need(f.page, 'the Page ID');
            if (!/^\d+$/.test(page)) throw new Error('The Page ID is a number (Page → About → Page transparency).');
            const token = need(f.token, 'the Page access token');
            const p = await call('Facebook', `${this.graph}/${page}?fields=name&access_token=${encodeURIComponent(token)}`);
            return { keep: { page, token }, account: p.name || `Page ${page}` };
        },
        async post(a, text) {
            const link = (text.match(URL_RE) || [])[0];
            const r = await call('Facebook', `${this.graph}/${a.page}/feed`, { method: 'POST', form: { message: text, ...(link ? { link } : {}), access_token: a.token } });
            return r.id ? `https://www.facebook.com/${r.id}` : '';
        }
    },
    x: {
        label: 'X', limit: 280, urlLen: 23,
        fields: [
            { k: 'apiKey', label: 'API key', secret: true },
            { k: 'apiSecret', label: 'API key secret', secret: true },
            { k: 'accessToken', label: 'Access token', secret: true },
            { k: 'accessSecret', label: 'Access token secret', secret: true }
        ],
        help: 'At developer.x.com (the free plan allows posting): make a project and app, set its User authentication to Read and write, then under Keys and tokens copy the API key and secret, and generate the Access token and secret (generate them after setting Read and write).',
        api: 'https://api.x.com/2',
        async connect(f) {
            const a = {};
            for (const fl of this.fields) a[fl.k] = need(f[fl.k], fl.label);
            const url = `${this.api}/users/me`;
            const me = await call('X', url, { headers: { Authorization: oauth1('GET', url, a) } });
            const username = (me.data && me.data.username) || '';
            return { keep: { ...a, username }, account: username ? '@' + username : 'connected' };
        },
        async post(a, text) {
            const url = `${this.api}/tweets`;
            const r = await call('X', url, { method: 'POST', headers: { Authorization: oauth1('POST', url, a) }, json: { text } });
            const id = r.data && r.data.id;
            return id ? `https://x.com/${a.username || 'i/web'}/status/${id}` : '';
        }
    }
};

/* ---------- connect ---------- */
export async function connect(id, fields = {}) {
    const net = NETWORKS[id];
    if (!net) throw new Error('Unknown network.');
    let r;
    try { r = await net.connect(fields || {}); } catch (e) { throw new Error(explain(net, e)); }
    const s = cfg();
    s.accounts[id] = { ...r.keep, account: r.account, on: true, since: Date.now() };
    save();
    log('social', `${net.label} connected: ${r.account}`);
    return { id, account: r.account };
}

export function disconnect(id) {
    const s = cfg();
    if (!s.accounts[id]) return;
    delete s.accounts[id];
    save();
    log('social', `${NETWORKS[id] ? NETWORKS[id].label : id} disconnected`);
}

export function setOptions(o = {}) {
    const s = cfg();
    if (typeof o.template === 'string') s.template = o.template.slice(0, 1000);
    if ('autoLive' in o) s.autoLive = !!o.autoLive;
    if (o.on && typeof o.on === 'object') {
        for (const [id, v] of Object.entries(o.on)) if (s.accounts[id]) s.accounts[id].on = !!v;
    }
    save();
}

/* ---------- history ---------- */
let history = null;
function hist() {
    if (!history) { try { history = JSON.parse(fs.readFileSync(HISTORY_FILE, 'utf8')); } catch { history = []; } }
    if (!Array.isArray(history)) history = [];
    return history;
}
function remember(entry) {
    hist().unshift(entry);
    history = history.slice(0, 30);
    try { fs.writeFileSync(HISTORY_FILE, JSON.stringify(history, null, 1)); } catch (e) { log('social', 'Could not keep the history: ' + e.message); }
}

/** Everything the studio shows: no keys. */
export function status() {
    const s = cfg();
    return {
        template: s.template, autoLive: s.autoLive, vars: vars(),
        networks: Object.entries(NETWORKS).map(([id, n]) => {
            const a = s.accounts[id];
            return {
                id, label: n.label, limit: (a && a.limit) || n.limit, urlLen: n.urlLen || 0, help: n.help,
                fields: n.fields.map(({ k, label, secret, placeholder, optional }) => ({ k, label, secret: !!secret, placeholder: placeholder || '', optional: !!optional })),
                connected: !!a, account: a ? a.account : '', on: a ? a.on !== false : false
            };
        }),
        history: hist().slice(0, 10)
    };
}

/* ---------- blast ---------- */
const lastOk = {};          // network id → when it last took a post
let sending = false;

/**
 * Send `text` to the connected networks (`only` narrows it: ids). Answers
 * { at, text, results: [{ id, label, ok, link, error, shortened, skipped }] }.
 * `skip` ({ id: reason }) leaves a network out and says why on its line.
 */
export async function blast(text, { only, auto = false, skip = {} } = {}) {
    text = String(text || '').replace(/\r\n?/g, '\n').trim();
    if (!text) throw new Error('Write something to send.');
    if (text.length > 5000) throw new Error('That message is too long.');
    const s = cfg();
    const ids = Object.keys(NETWORKS).filter(id => s.accounts[id] && (only ? only.includes(id) : s.accounts[id].on !== false));
    if (!ids.length) throw new Error(only ? 'None of those networks is connected.' : 'Connect an account first (Settings → Social media).');
    if (sending) throw new Error('A blast is still going out.');
    sending = true;
    try {
        const results = await Promise.all(ids.map(async (id) => {
            const net = NETWORKS[id], a = s.accounts[id];
            const r = { id, label: net.label, ok: false, link: '', error: '' };
            if (skip[id]) { r.skipped = skip[id]; return r; }
            const ago = Date.now() - (lastOk[id] || 0);
            if (ago < REPEAT_MS) { r.error = `Already posted ${Math.max(1, Math.round(ago / 1000))} s ago — not sending it twice.`; return r; }
            const t = fit(text, (a.limit || net.limit), net.urlLen || 0);
            if (t !== text) r.shortened = true;
            try {
                r.link = await net.post(a, t);
                r.ok = true;
                lastOk[id] = Date.now();
            } catch (e) { r.error = explain(net, e); }
            return r;
        }));
        const entry = { id: crypto.randomBytes(5).toString('hex'), at: Date.now(), auto, text, results };
        remember(entry);
        log('social', `Blast${auto ? ' (going live)' : ''}: ${results.map(r => `${r.label} ${r.ok ? 'ok' : r.skipped ? 'skipped' : 'failed'}`).join(', ')}`, { failed: results.filter(r => !r.ok && !r.skipped).map(r => `${r.label}: ${r.error}`) });
        return entry;
    } finally { sending = false; }
}

/* ---------- one "we're live" per Discord channel ----------
   A station may already announce its shows in Discord by itself (its own
   webhooks). setAnnouncers(fn) tells the blaster which: fn() answers the
   webhook links that post "live" on their own. Going live then leaves the
   blaster's Discord out when it points at one of those channels, so the
   channel gets one post, not two. Without announcers nothing is skipped,
   and a blast pressed by hand always goes where it's ticked. */
let announcers = () => [];
export function setAnnouncers(fn) { announcers = typeof fn === 'function' ? fn : () => []; }
const channelOf = new Map();     // webhook link → its channel id (read once; links don't move)

async function hookChannel(url) {
    if (channelOf.has(url)) return channelOf.get(url);
    const w = await call('Discord', url);
    const ch = String(w.channel_id || '');
    if (ch) channelOf.set(url, ch);
    return ch;
}

/** Why going live should leave the blaster's Discord out (or '' to post as usual). */
export async function discordSkip() {
    const a = cfg().accounts.discord;
    if (!a || !a.webhook) return '';
    let list = [];
    try { list = (announcers() || []).map(u => String(u || '').trim()).filter(Boolean); } catch {}
    if (!list.length) return '';
    const why = 'skipped: the station already announces shows in this Discord channel';
    if (list.includes(a.webhook)) return why;
    try {
        if (!a.channel) { a.channel = await hookChannel(a.webhook); if (a.channel) save(); }
        if (!a.channel) return '';
        for (const u of list) {
            try { if (await hookChannel(u) === a.channel) return why; }
            catch (e) { log('social', "Couldn't read one of the station's Discord announcement webhooks: " + e.message); }
        }
    } catch (e) { log('social', "Couldn't tell which Discord channel the blaster's webhook posts to - posting as usual: " + e.message); }
    return '';
}

let lastAuto = 0;
/** Going live: post the template by itself, if the host asked for that. */
export async function onLive(live = {}) {
    const s = cfg();
    if (!s.autoLive || !Object.keys(s.accounts).length) return null;
    if (Date.now() - lastAuto < autoGap()) { log('social', 'Live again soon after the last automatic post — not posting again'); return null; }
    lastAuto = Date.now();
    try {
        const d = await discordSkip();
        return await blast(fill(s.template, vars(live)), { auto: true, skip: d ? { discord: d } : {} });
    }
    catch (e) { log('social', 'Automatic post failed: ' + e.message); return null; }
}

/* ---------- the studio's /api/social ---------- */
export async function api(method, b) {
    try {
        if (method === 'GET') return { code: 200, body: status() };
        if (method !== 'POST') return { code: 405, body: { error: 'Method not allowed.' } };
        b = b || {};
        if (b.connect) { const r = await connect(String(b.connect.id || ''), b.connect.fields); return { code: 200, body: { ...status(), connected: r } }; }
        if (b.disconnect) { disconnect(String(b.disconnect)); return { code: 200, body: status() }; }
        if (b.options) { setOptions(b.options); return { code: 200, body: status() }; }
        if (b.blast) {
            const only = Array.isArray(b.blast.only) ? b.blast.only.map(String) : undefined;
            return { code: 200, body: { result: await blast(b.blast.text, { only }), ...status() } };
        }
        return { code: 400, body: { error: 'Nothing to do.' } };
    } catch (e) {
        return { code: 400, body: { error: e.message } };
    }
}
