// StationTV requests (engine/tv-requests.js): listeners' YouTube videos on the stage screen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TvRequests, TVREQ, parseLength, mmss } from '../engine/tv-requests.js';

/** A pretend YouTube: video pages from `vids` ({id: {title, sec, live, embed, status}}), and a results page. */
function fakeYT(vids) {
    return async (url) => {
        const u = new URL(url);
        if (u.pathname === '/watch') {
            const id = u.searchParams.get('v'), v = vids[id];
            if (!v) return { ok: true, text: async () => '<html>nothing</html>' };
            const p = { videoDetails: { videoId: id, title: v.title, lengthSeconds: String(v.live ? 0 : v.sec), isLiveContent: !!v.live, isLive: !!v.live },
                playabilityStatus: { status: v.status || 'OK', playableInEmbed: v.embed !== false }, microformat: { playerMicroformatRenderer: { liveBroadcastDetails: { isLiveNow: !!v.live } } } };
            return { ok: true, text: async () => '<script>var ytInitialPlayerResponse = ' + JSON.stringify(p) + ';var meta = 1;</script>' };
        }
        if (u.pathname === '/results') {
            const d = { contents: { list: Object.entries(vids).map(([id, v]) => ({ videoRenderer: { videoId: id, title: { runs: [{ text: v.title }] }, ...(v.live ? { badges: [{ metadataBadgeRenderer: { label: 'LIVE' } }] } : { lengthText: { simpleText: mmss(v.sec) } }), ownerText: { runs: [{ text: 'ch' }] } } })) } };
            return { ok: true, text: async () => '<script>var ytInitialData = ' + JSON.stringify(d) + ';</script>' };
        }
        return { ok: false, status: 404 };
    };
}
const VIDS = {
    aaaaaaaaaaa: { title: 'Short one', sec: 120 }, bbbbbbbbbbb: { title: 'Another', sec: 300 }, ccccccccccc: { title: 'Too long', sec: 1800 },
    ddddddddddd: { title: 'A live stream', live: true }, eeeeeeeeeee: { title: 'No embedding', sec: 100, embed: false }, fffffffffff: { title: 'Age-restricted', sec: 100, status: 'LOGIN_REQUIRED' },
    ggggggggggg: { title: 'Third', sec: 60 }, hhhhhhhhhhh: { title: 'Fourth', sec: 60 }
};
function setup(o = {}) {
    let t = 1e9;
    const sent = [], all = [], said = [], config = { tvReq: { on: true } };
    const state = { show: false, tvLive: false };
    const r = new TvRequests({ config, save: () => {}, now: () => t, fetch: fakeYT(VIDS), say: (x, c) => said.push((c ? c.name + ': ' : '') + x), all: (m) => all.push(m), sendTo: (c, m) => sent.push([c, m]),
        showLive: () => state.show, tvLive: () => state.tvLive, ...o });
    const c = (name) => ({ id: name, name });
    const errs = (c) => sent.filter(([x, m]) => x === c && m.t === 'error').map(([, m]) => m.message);
    return { r, sent, all, said, config, state, c, errs, go: (ms) => { t += ms; r.tick(); } };
}

test('lengths: read and written', () => {
    assert.equal(parseLength('6:10:58'), 22258);
    assert.equal(parseLength('2:00'), 120);
    assert.equal(parseLength(''), 0);
    assert.equal(mmss(600), '10:00');
    assert.equal(mmss(3725), '1:02:05');
});

test('a request plays straight away off air, the next in turn, then back to StationTV\'s own', async () => {
    const { r, all, said, c, go } = setup();
    const a = c('ann'), b = c('bob');
    await r.request(a, { vid: 'aaaaaaaaaaa' });
    assert.equal(r.now.vid, 'aaaaaaaaaaa');
    assert.match(said[0], /^ann: 📺 “Short one” \(2:00\)/);
    await r.request(b, { url: 'https://youtu.be/bbbbbbbbbbb' });
    go(3000);                                                       // (past the request gap)
    assert.equal(r.queue.length, 1);
    assert.equal(all[all.length - 1].now.vid, 'aaaaaaaaaaa');
    go(120000 + TVREQ.endPadMs);
    assert.equal(r.now.vid, 'bbbbbbbbbbb', 'the next one');
    go(300000 + TVREQ.endPadMs);
    assert.equal(r.now, null, 'none left: StationTV’s own video');
    assert.equal(all[all.length - 1].now, null);
});

test('turned away: too long, live, not embeddable, age-restricted, more than 3 each, the same one twice, while StationTV is live, when off', async () => {
    const { r, state, config, c, go } = setup();
    const a = c('ann');
    const asks = async (vid) => { try { await r.request(a, { vid }); return ''; } catch (e) { go(TVREQ.requestEveryMs); return e.message; } };
    assert.match(await asks('ccccccccccc'), /30:00 — the most is 10:00/);
    assert.match(await asks('ddddddddddd'), /Live streams can’t be requested/);
    assert.match(await asks('eeeeeeeeeee'), /can’t play outside YouTube/);
    assert.match(await asks('fffffffffff'), /can’t play here/);
    assert.equal(await asks('aaaaaaaaaaa'), ''); go(TVREQ.requestEveryMs);
    assert.match(await asks('aaaaaaaaaaa'), /already playing or waiting/);
    for (const v of ['bbbbbbbbbbb', 'ggggggggggg', 'hhhhhhhhhhh']) { assert.equal(await asks(v), ''); go(TVREQ.requestEveryMs); }
    assert.equal(r.queue.length, 3);
    config.tvReq.perPerson = 3;
    assert.match(await asks('hhhhhhhhhhh'), /already|3 waiting/);
    state.tvLive = true;
    assert.match(await asks('ggggggggggg'), /TV is live/);
    state.tvLive = false; config.tvReq.on = false;
    assert.match(await asks('ggggggggggg'), /requests are off/);
});

test('on air: requests wait for the host, who plays or removes them; off air again, they carry on', async () => {
    const { r, state, c, go, said } = setup();
    state.show = true;
    await r.request(c('ann'), { vid: 'aaaaaaaaaaa' });
    await r.request(c('bob'), { vid: 'bbbbbbbbbbb' });
    assert.equal(r.now, null, 'nothing plays by itself');
    assert.match(said[0], /for the host to play/);
    const [first, second] = r.queue;
    r.play(second.id);
    assert.equal(r.now.vid, 'bbbbbbbbbbb');
    r.remove(first.id);
    assert.equal(r.queue.length, 0);
    r.skip();
    assert.equal(r.now, null);
    go(3000);
    await r.request(c('cat'), { vid: 'ggggggggggg' });
    state.show = false;
    go(1000);
    assert.equal(r.now.vid, 'ggggggggggg', 'off air: on it goes');
});

test('the host: a longer limit; a live stream of their own (only they can); search', async () => {
    const { r, config, c, sent } = setup();
    r.set({ maxMin: 40, perPerson: 2 });
    assert.equal(config.tvReq.maxSec, 2400);
    await r.request(c('ann'), { vid: 'ccccccccccc' });
    assert.equal(r.now.vid, 'ccccccccccc', '30 minutes is fine now');
    const it = await r.add('https://www.youtube.com/watch?v=ddddddddddd', 'Host');
    assert.ok(it.live);
    assert.equal(r.now.vid, 'ddddddddddd');
    const s = c('sue');
    await r.onMessage(s, { t: 'hall-tv-search', q: 'anything' });
    const res = sent.find(([x, m]) => x === s && m.t === 'hall-tv-results')[1];
    assert.equal(res.items.length, Object.keys(VIDS).length);
    assert.ok(res.items.find(v => v.vid === 'ddddddddddd').live);
    assert.equal(res.items.find(v => v.vid === 'ccccccccccc').sec, 1800);
    r.set({ on: false });
    assert.equal(r.now, null);
    assert.equal(r.queue.length, 0);
});

test('a video its players can\'t play: skipped once two viewers say so (one, when they\'re the only one)', async () => {
    let viewers = 3;
    const { r, c, said } = setup({ viewers: () => viewers });
    await r.request(c('ann'), { vid: 'aaaaaaaaaaa' });
    const id = r.now.id;
    r.bad(c('x'), id, 150);
    r.bad(c('x'), id, 150);
    assert.equal(r.now && r.now.id, id, 'one viewer (twice) isn’t enough with three watching');
    r.bad(c('y'), id, 150);
    assert.equal(r.now, null);
    assert.match(said[said.length - 1], /won’t play here/);
    viewers = 1;
    await r.request(c('bob'), { vid: 'bbbbbbbbbbb' });
    r.bad(c('bob'), r.now.id, 101);
    assert.equal(r.now, null, 'the only one watching');
});

test('search: an empty answer is asked again and never kept', async () => {
    let calls = 0;
    const base = fakeYT(VIDS);
    const flaky = async (url) => {
        if (/\/results/.test(url) && calls++ < 2) return { ok: true, text: async () => '<script>var ytInitialData = {"contents":{}};</script>' };
        return base(url);
    };
    const { r, c, sent, go } = setup({ fetch: flaky });
    const s = c('sue');
    await r.onMessage(s, { t: 'hall-tv-search', q: 'anything' });
    assert.equal(sent.filter(([x, m]) => x === s && m.t === 'hall-tv-results').pop()[1].items.length, 0, 'twice empty: nothing this time');
    assert.equal(r.cache.size, 0, 'and not kept');
    go(TVREQ.searchEveryMs);
    await r.onMessage(s, { t: 'hall-tv-search', q: 'anything' });
    assert.ok(sent.filter(([x, m]) => x === s && m.t === 'hall-tv-results').pop()[1].items.length > 0, 'next time: results');
});

/* The station's server on a datacenter address: YouTube's pages say "sign in to confirm you're not a bot".
   With a key, the official API instead (videos.list; search.list when the results page is blocked). */
function walled() {
    return async (url) => {
        const u = new URL(url);
        if (u.pathname === '/watch') {
            const p = { videoDetails: { videoId: u.searchParams.get('v') }, playabilityStatus: { status: 'LOGIN_REQUIRED', reason: 'Sign in to confirm you’re not a bot' } };
            return { ok: true, text: async () => '<script>var ytInitialPlayerResponse = ' + JSON.stringify(p) + ';var x = 1;</script>' };
        }
        if (u.pathname === '/results') return { ok: true, text: async () => '<html>consent</html>' };
        return { ok: false, status: 404 };
    };
}
function withApi(key, seen) {
    const wall = walled();
    const video = (id, v) => ({ id, snippet: { title: v.title, liveBroadcastContent: v.live ? 'live' : 'none', channelTitle: 'ch', thumbnails: { medium: { url: 'https://i.ytimg.com/vi/' + id + '/mqdefault.jpg' } } },
        contentDetails: { duration: v.live ? 'P0D' : 'PT' + Math.floor(v.sec / 60) + 'M' + (v.sec % 60) + 'S', ...(v.age ? { contentRating: { ytRating: 'ytAgeRestricted' } } : {}) },
        status: { privacyStatus: 'public', uploadStatus: 'processed', embeddable: v.embed !== false } });
    return async (url) => {
        const u = new URL(url);
        if (u.hostname !== 'www.googleapis.com') return wall(url);
        seen.push(u.pathname);
        if (u.searchParams.get('key') !== key) return { ok: false, status: 400, json: async () => ({ error: { errors: [{ reason: 'keyInvalid' }] } }) };
        if (u.pathname.endsWith('/videos')) return { ok: true, json: async () => ({ items: u.searchParams.get('id').split(',').filter(id => VIDS[id]).map(id => video(id, { ...VIDS[id], age: VIDS[id].status === 'LOGIN_REQUIRED' })) }) };
        if (u.pathname.endsWith('/search')) return { ok: true, json: async () => ({ items: Object.keys(VIDS).map(id => ({ id: { videoId: id } })) }) };
        return { ok: false, status: 404, json: async () => ({}) };
    };
}

test('the server walled off with no key: plain words, not YouTube\'s sign-in text', async () => {
    const { r, c, sent, errs } = setup({ fetch: walled() });
    const a = c('ann');
    await assert.rejects(r.request(a, { vid: 'aaaaaaaaaaa' }), /blocking the station’s server/);
    await r.onMessage(a, { t: 'hall-tv-search', q: 'anything' });
    assert.match(errs(a).pop(), /^YouTube is blocking the station’s server/);
    assert.ok(!sent.some(([, m]) => /not a bot/.test(JSON.stringify(m))));
});

test('with a key: lookups through the API; search falls back to it when the page is walled; the key never shows', async () => {
    const seen = [], key = 'TEST-KEY-123';
    const { r, c, sent, go } = setup({ fetch: withApi(key, seen), apiKey: () => key });
    const a = c('ann');
    await r.request(a, { vid: 'aaaaaaaaaaa' });
    assert.equal(r.now.vid, 'aaaaaaaaaaa');
    assert.equal(r.now.sec, 120);
    go(TVREQ.requestEveryMs);
    await assert.rejects(r.request(a, { vid: 'ccccccccccc' }), /30:00 — the most is 10:00/);
    go(TVREQ.requestEveryMs);
    await assert.rejects(r.request(a, { vid: 'ddddddddddd' }), /Live streams/);
    go(TVREQ.requestEveryMs);
    await assert.rejects(r.request(a, { vid: 'eeeeeeeeeee' }), /can’t play outside YouTube/);
    go(TVREQ.requestEveryMs);
    await assert.rejects(r.request(a, { vid: 'fffffffffff' }), /age-restricted/);
    await r.onMessage(a, { t: 'hall-tv-search', q: 'anything' });
    const res = sent.filter(([x, m]) => x === a && m.t === 'hall-tv-results').pop()[1];
    assert.equal(res.items.length, Object.keys(VIDS).length);
    assert.equal(res.items.find(v => v.vid === 'ccccccccccc').sec, 1800);
    assert.ok(res.items.find(v => v.vid === 'ddddddddddd').live);
    assert.ok(seen.includes('/youtube/v3/search') && seen.includes('/youtube/v3/videos'));
    // A wrong key: an error in words, and never the key itself.
    const bad = setup({ fetch: withApi(key, []), apiKey: () => 'WRONG-KEY-999' });
    const b = bad.c('bob');
    await assert.rejects(bad.r.request(b, { vid: 'aaaaaaaaaaa' }), (e) => /API said no \(400, keyInvalid\)/.test(e.message) && !/WRONG-KEY|TEST-KEY/.test(e.message));
    assert.ok(!JSON.stringify(sent).includes(key));
});

test('ISO 8601 lengths', async () => {
    const { isoSeconds } = await import('../engine/tv-requests.js');
    assert.equal(isoSeconds('PT1H2M3S'), 3723);
    assert.equal(isoSeconds('PT4M'), 240);
    assert.equal(isoSeconds('P1DT1S'), 86401);
    assert.equal(isoSeconds('P0D'), 0);
});
