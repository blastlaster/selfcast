/* The social blaster: connecting accounts, one message to all of them,
   a plain result per network, and no key ever leaving the station.
   Every network is played by one small local server (LT_SOCIAL_MOCK),
   so nothing is ever posted for real. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const NP = 17790, SP = 17791, PP = 17792;
const MOCK = `http://127.0.0.1:${NP}`;
process.env.LT_SOCIAL_MOCK = MOCK;
process.env.LT_SOCIAL_REPEAT_MS = '300';
process.env.LT_SOCIAL_AUTO_GAP_MS = '60000';

const KEYS = {
    webhook: 'https://discord.com/api/webhooks/123/hook-SECRET-1',
    bsky: 'abcd-efgh-ijkl-mnop',
    masto: 'masto-SECRET-2',
    tg: '42:tg-SECRET-3',
    fb: 'fb-SECRET-4',
    x: { apiKey: 'xk-SECRET-5', apiSecret: 'xs-SECRET-6', accessToken: 'xt-SECRET-7', accessSecret: 'xa-SECRET-8' }
};
const seen = [];             // { method, path, auth, body }
const fail = {};             // path prefix → status to answer with
let net, social;

before(async () => {
    net = http.createServer(async (req, res) => {
        const chunks = []; for await (const c of req) chunks.push(c);
        const raw = Buffer.concat(chunks).toString('utf8');
        let body = null;
        try { body = raw ? JSON.parse(raw) : null; } catch { body = Object.fromEntries(new URLSearchParams(raw)); }
        const u = new URL(req.url, MOCK);
        seen.push({ method: req.method, path: u.pathname, query: u.search, auth: req.headers.authorization || '', body });
        const send = (code, o) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
        for (const [p, code] of Object.entries(fail)) if (u.pathname.startsWith(p)) return send(code, { error: 'nope', message: 'Invalid token', description: 'Unauthorized' });
        const p = u.pathname;
        // Discord
        if (p === '/api/webhooks/123/hook-SECRET-1' && req.method === 'GET') return send(200, { name: 'Station bot', guild_id: '9', channel_id: '8' });
        if (p === '/api/webhooks/123/hook-SECRET-1' && req.method === 'POST') return send(200, { id: '77', channel_id: '8' });
        // The station's own "we're live" webhooks: one in the same channel, one elsewhere (read only, never posted to)
        if (p === '/api/webhooks/500/same-channel' && req.method === 'GET') return send(200, { channel_id: '8' });
        if (p === '/api/webhooks/501/other-channel' && req.method === 'GET') return send(200, { channel_id: '99' });
        // Bluesky
        if (p === '/xrpc/com.atproto.server.createSession') return body.password === KEYS.bsky ? send(200, { did: 'did:plc:me', handle: 'me.bsky.social', accessJwt: 'jwt' }) : send(401, { message: 'Invalid identifier or password' });
        if (p === '/xrpc/com.atproto.repo.createRecord') return send(200, { uri: 'at://did:plc:me/app.bsky.feed.post/3kpost' });
        // Mastodon
        if (p === '/api/v1/accounts/verify_credentials') return req.headers.authorization === 'Bearer ' + KEYS.masto ? send(200, { acct: 'me' }) : send(401, { error: 'The access token is invalid' });
        if (p === '/api/v2/instance') return send(200, { configuration: { statuses: { max_characters: 1000 } } });
        if (p === '/api/v1/statuses') return send(200, { url: 'https://masto.example/@me/1' });
        // Telegram
        if (p === `/bot${KEYS.tg}/getMe`) return send(200, { ok: true, result: { username: 'stationbot' } });
        if (p === `/bot${KEYS.tg}/getChat`) return send(200, { ok: true, result: { title: 'Station news', username: 'stationnews' } });
        if (p === `/bot${KEYS.tg}/sendMessage`) return send(200, { ok: true, result: { message_id: 5 } });
        // Facebook
        if (p === '/v21.0/555' && req.method === 'GET') return send(200, { name: 'Station Page', id: '555' });
        if (p === '/v21.0/555/feed') return send(200, { id: '555_1' });
        // X
        if (p === '/2/users/me') return /^OAuth .*oauth_signature="/.test(req.headers.authorization || '') ? send(200, { data: { username: 'station' } }) : send(401, { title: 'Unauthorized' });
        if (p === '/2/tweets') return send(201, { data: { id: '1001' } });
        send(404, { error: 'not here' });
    }).listen(NP, '127.0.0.1');
    social = await import('../engine/social.js');
});
after(() => net.close());

test('the template fills in, and tidies what an empty word leaves', () => {
    assert.equal(social.fill(social.DEFAULT_TEMPLATE, { station: 'Test FM', host: 'Dee', show: 'Night Moves', url: 'https://test.example' }),
        '🔴 Dee is live on Test FM! Night Moves\nListen: https://test.example');
    assert.equal(social.fill(social.DEFAULT_TEMPLATE, { station: 'Test FM', host: 'Dee', show: '', url: '' }), '🔴 Dee is live on Test FM!');
});

test('a long message is shortened to fit, keeping the link at the end whole', () => {
    const url = 'https://test.example/listen';
    const long = 'word '.repeat(100) + url;
    const x = social.fit(long, 280, 23);
    assert.ok(x.endsWith('… ' + url), x.slice(-60));
    assert.ok(social.measure(x, 23) <= 280);
    const b = social.fit('🎶'.repeat(400), 300);
    assert.equal(social.measure(b), 300);
    assert.equal(social.fit('short', 300), 'short');
    // Links count as 23 on X and Mastodon, whatever their length.
    assert.equal(social.measure('hi https://example.org/' + 'x'.repeat(100), 23), 26);
});

test('X requests are signed the OAuth 1.0a way (the published example)', () => {
    const h = social.oauth1('POST', 'https://api.twitter.com/1.1/statuses/update.json?include_entities=true', {
        apiKey: 'xvz1evFS4wEEPTGEFPHBog', apiSecret: 'kAcSOqF21Fu85e7zjz7ZN2U4ZRhfV3WpwPAoE3Z7kBw',
        accessToken: '370773112-GmHxMAgYyLbNEtIKZeRNFsMKPR9EyMZeS9weJAEb', accessSecret: 'LswwdoUaIvS8ltyTt5jkRh4J50vUPVVHtR2YPi5kE'
    }, { status: 'Hello Ladies + Gentlemen, a signed OAuth request!' }, 'kYjzVBB8Y0ZFabxSWbWovY3uYSQ2pTgmZeNu2VS4cg', 1318622958);
    assert.match(h, /oauth_signature="hCtSmYh%2BiHYCEqBWrE7C7hYmtUk%3D"/);
});

test('connecting checks each account without posting, and wrong keys are refused', async () => {
    let r = await social.api('POST', { connect: { id: 'discord', fields: { webhook: 'https://evil.example/api/webhooks/1/x' } } });
    assert.equal(r.code, 400); assert.match(r.body.error, /isn't a Discord webhook/);
    r = await social.api('POST', { connect: { id: 'bluesky', fields: { handle: 'me.bsky.social', appPassword: 'my real password' } } });
    assert.equal(r.code, 400); assert.match(r.body.error, /app password/);
    r = await social.api('POST', { connect: { id: 'mastodon', fields: { server: MOCK, token: 'wrong' } } });
    assert.equal(r.code, 400); assert.match(r.body.error, /Mastodon refused the login/);
    assert.equal(social.status().networks.filter(n => n.connected).length, 0);

    const posted = () => seen.filter(s => /statuses$|createRecord|sendMessage|feed$|tweets/.test(s.path) || (s.path.includes('webhooks') && s.method === 'POST')).length;
    const before = posted();
    for (const [id, fields] of Object.entries({
        discord: { webhook: KEYS.webhook },
        bluesky: { handle: '@me.bsky.social', appPassword: KEYS.bsky },
        mastodon: { server: 'https://masto.example/', token: KEYS.masto },
        telegram: { token: KEYS.tg, chat: 'stationnews' },
        facebook: { page: '555', token: KEYS.fb },
        x: KEYS.x
    })) {
        r = await social.api('POST', { connect: { id, fields } });
        assert.equal(r.code, 200, id + ': ' + JSON.stringify(r.body));
    }
    assert.equal(posted(), before, 'connecting posted something');
    const st = social.status();
    const acc = Object.fromEntries(st.networks.map(n => [n.id, n.account]));
    assert.deepEqual(acc, { discord: 'webhook “Station bot”', bluesky: '@me.bsky.social', mastodon: '@me@masto.example', telegram: 'Station news (bot @stationbot)', facebook: 'Station Page', x: '@station' });
    assert.equal(st.networks.find(n => n.id === 'mastodon').limit, 1000);      // the server's own limit
    const out = JSON.stringify(st);
    for (const k of [KEYS.webhook, KEYS.bsky, KEYS.masto, KEYS.tg, KEYS.fb, ...Object.values(KEYS.x)]) assert.ok(!out.includes(k), 'status leaks ' + k);
});

test('one press posts to every account, with a result and a link for each', async () => {
    const text = '🔴 Dee is live on Test FM!\nListen: https://test.example/listen';
    seen.length = 0;
    const r = await social.api('POST', { blast: { text } });
    assert.equal(r.code, 200, JSON.stringify(r.body));
    const res = Object.fromEntries(r.body.result.results.map(x => [x.id, x]));
    assert.equal(Object.keys(res).length, 6);
    for (const x of Object.values(res)) assert.ok(x.ok, x.label + ': ' + x.error);
    assert.equal(res.discord.link, 'https://discord.com/channels/9/8/77');
    assert.equal(res.bluesky.link, 'https://bsky.app/profile/me.bsky.social/post/3kpost');
    assert.equal(res.mastodon.link, 'https://masto.example/@me/1');
    assert.equal(res.telegram.link, 'https://t.me/stationnews/5');
    assert.equal(res.facebook.link, 'https://www.facebook.com/555_1');
    assert.equal(res.x.link, 'https://x.com/station/status/1001');

    const at = (p) => seen.find(s => s.path.endsWith(p));
    assert.deepEqual(at('hook-SECRET-1').body.allowed_mentions, { parse: [] });      // no @everyone
    const rec = at('createRecord').body.record;
    assert.equal(rec.text, text);
    const link = rec.facets[0];                                                         // the link is clickable on Bluesky
    assert.equal(Buffer.from(text).subarray(link.index.byteStart, link.index.byteEnd).toString(), 'https://test.example/listen');
    assert.equal(at('/api/v1/statuses').auth, 'Bearer ' + KEYS.masto);
    assert.equal(at('/sendMessage').body.chat_id, '@stationnews');
    assert.equal(at('/555/feed').body.link, 'https://test.example/listen');
    assert.match(at('/2/tweets').auth, /^OAuth /);
    assert.equal(at('/2/tweets').body.text, text);
    assert.equal(social.status().history[0].text, text);
});

test('one network failing does not stop the others, says why, and can be tried again alone', async () => {
    await new Promise(r => setTimeout(r, 350));
    // Pressing twice in a row is refused per network.
    fail['/api/v1/statuses'] = 401;
    const r = await social.api('POST', { blast: { text: 'Second message https://test.example' } });
    const res = Object.fromEntries(r.body.result.results.map(x => [x.id, x]));
    assert.equal(res.mastodon.ok, false);
    assert.match(res.mastodon.error, /Mastodon refused the login.*Connect it again/);
    assert.ok(res.discord.ok && res.x.ok && res.bluesky.ok);

    const again = await social.api('POST', { blast: { text: 'Second message https://test.example' } });
    const twice = Object.fromEntries(again.body.result.results.map(x => [x.id, x]));
    assert.match(twice.discord.error, /not sending it twice/);

    delete fail['/api/v1/statuses'];
    const retry = await social.api('POST', { blast: { text: 'Second message https://test.example', only: ['mastodon'] } });
    assert.deepEqual(retry.body.result.results.map(x => [x.id, x.ok]), [['mastodon', true]]);

    // A network that can't be reached at all.
    await new Promise(r => setTimeout(r, 350));
    process.env.LT_SOCIAL_MOCK = 'http://127.0.0.1:9';
    const down = await social.api('POST', { blast: { text: 'Third', only: ['telegram'] } });
    assert.match(down.body.result.results[0].error, /Couldn't reach Telegram/);
    process.env.LT_SOCIAL_MOCK = MOCK;
});

test('going live posts by itself only when asked, and not twice in a row', async () => {
    await new Promise(r => setTimeout(r, 350));
    seen.length = 0;
    assert.equal(await social.onLive({ by: 'Dee', show: 'Night Moves' }), null);       // off by default
    assert.equal(seen.length, 0);
    await social.api('POST', { options: { autoLive: true, template: '{host} live: {show}', on: { facebook: false } } });
    const r = await social.onLive({ by: 'Dee', show: 'Night Moves' });
    assert.equal(r.auto, true);
    assert.equal(r.text, 'Dee live: Night Moves');
    assert.deepEqual(r.results.map(x => x.id).sort(), ['bluesky', 'discord', 'mastodon', 'telegram', 'x']);   // unticked: left out
    assert.equal(await social.onLive({ by: 'Dee' }), null);                             // a reconnect a minute later
});

test('going live leaves Discord out when the station already announces in that channel', async () => {
    const SAME = 'https://discord.com/api/webhooks/500/same-channel', OTHER = 'https://discord.com/api/webhooks/501/other-channel';
    const live = async () => { process.env.LT_SOCIAL_AUTO_GAP_MS = '0'; await new Promise(r => setTimeout(r, 350)); const r = await social.onLive({ by: 'Dee', show: 'Night Moves' }); process.env.LT_SOCIAL_AUTO_GAP_MS = '60000'; return Object.fromEntries(r.results.map(x => [x.id, x])); };
    // No announcers (SelfCast on its own): Discord posts.
    social.setAnnouncers(null);
    assert.equal(await social.discordSkip(), '');
    assert.equal((await live()).discord.ok, true);
    // The station announces in another channel: Discord still posts.
    social.setAnnouncers(() => [OTHER]);
    assert.equal((await live()).discord.ok, true);
    // ... in the same channel: one post there, not two, and the line says why.
    social.setAnnouncers(() => [OTHER, SAME]);
    seen.length = 0;
    let r = await live();
    assert.equal(r.discord.ok, false);
    assert.match(r.discord.skipped, /already announces shows in this Discord channel/);
    assert.equal(r.discord.error, '');
    assert.ok(r.bluesky.ok && r.mastodon.ok);
    assert.ok(!seen.some(s => s.method === 'POST' && s.path.includes('/webhooks/')), 'a Discord webhook was posted to');
    assert.match(social.status().history[0].results.find(x => x.id === 'discord').skipped, /skipped/);
    // The very same webhook: skipped without even asking Discord.
    social.setAnnouncers(() => [KEYS.webhook]);
    assert.match(await social.discordSkip(), /skipped/);
    // A blast pressed by hand goes everywhere it's ticked.
    social.setAnnouncers(() => [SAME]);
    await new Promise(r => setTimeout(r, 350));
    const hand = await social.api('POST', { blast: { text: 'By hand', only: ['discord'] } });
    assert.equal(hand.body.result.results[0].ok, true);
    social.setAnnouncers(null);
});

test('disconnecting deletes the key', async () => {
    await social.api('POST', { disconnect: 'x' });
    const cfg = fs.readFileSync(path.join(process.env.LT_DATA, 'config.json'), 'utf8');
    assert.ok(!cfg.includes(KEYS.x.apiKey));
    assert.ok(cfg.includes(KEYS.masto));                                                // the others stay
    assert.equal(social.status().networks.find(n => n.id === 'x').connected, false);
});

test('the studio route is for the host PC only, and never hands back a key', async () => {
    const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'lt-social-'));
    fs.writeFileSync(path.join(DATA, 'config.json'), JSON.stringify({
        ports: { studio: SP, public: PP }, tunnel: { mode: 'off' }, station: { name: 'Social FM', url: 'https://social.example' }
    }));
    const engine = spawn(process.execPath, ['engine/main.js', '--no-open', '--no-tunnel'], {
        env: { ...process.env, LT_DATA: DATA, LT_NO_EMOTE_SEED: '1', LT_SOCIAL_MOCK: MOCK }, stdio: 'pipe'
    });
    try {
        await new Promise((res, rej) => {
            engine.stdout.on('data', d => { if (/Public/.test(d)) res(); });
            engine.on('exit', c => rej(new Error('engine exited ' + c)));
            setTimeout(() => rej(new Error('engine did not start')), 8000);
        });
        const call = (base, body) => fetch(base + '/api/social', body ? { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify(body) } : {})
            .then(async r => ({ status: r.status, body: await r.json() }));
        const STUDIO = `http://127.0.0.1:${SP}`, PUBLIC = `http://127.0.0.1:${PP}`;
        assert.notEqual((await call(PUBLIC, { connect: { id: 'mastodon', fields: { server: 'https://masto.example', token: KEYS.masto } } })).status, 200);
        let r = await call(STUDIO, { connect: { id: 'mastodon', fields: { server: 'https://masto.example', token: KEYS.masto } } });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        r = await call(STUDIO);
        assert.equal(r.body.networks.find(n => n.id === 'mastodon').account, '@me@masto.example');
        assert.equal(r.body.vars.url, 'https://social.example');
        assert.ok(!JSON.stringify(r.body).includes(KEYS.masto));
        const me = await fetch(STUDIO + '/api/me').then(x => x.text());
        assert.ok(!me.includes(KEYS.masto), '/api/me leaks the token');
        r = await call(STUDIO, { blast: { text: 'Hello from the studio' } });
        assert.equal(r.body.result.results[0].ok, true);
        assert.notEqual((await call(PUBLIC)).status, 200);
    } finally { engine.kill(); }
});
