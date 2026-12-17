import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Directory, createServer, privateAddress, stationOrigin, limiter } from '../directory/server.mjs';
import { NetworkCheckin, listing, cleanOrigin } from '../engine/network.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sc-dir-'));
const status = (o = {}) => ({ live: false, listeners: 3, offAir: false, autodj: { song: 'Band - Song' }, ...o, station: { name: 'Test FM', tagline: 'hi', accent: '#ff0000', network: 'public', ...(o.station || {}) } });
/** A fetch that answers /api/status for each origin from `stations`. */
const fakeFetch = (stations) => async (url) => {
    const u = new URL(url), s = stations[u.origin];
    if (!s) throw new Error('connect ECONNREFUSED');
    return { ok: true, status: 200, text: async () => JSON.stringify(typeof s === 'function' ? s() : s) };
};
const publicDns = async () => [{ address: '93.184.216.34' }];

test('addresses: private ranges, station origins, listing', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.0.9', '172.20.0.1', '169.254.1.1', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1'])
        assert.equal(privateAddress(ip), true, ip);
    for (const ip of ['93.184.216.34', '8.8.8.8', '2606:4700::1111']) assert.equal(privateAddress(ip), false, ip);
    assert.equal(stationOrigin('https://radio.example.org/listen?x=1'), 'https://radio.example.org');
    assert.equal(stationOrigin('http://radio.example.org'), '');
    assert.equal(stationOrigin('http://127.0.0.1:7781', { allowLocal: true }), 'http://127.0.0.1:7781');
    assert.equal(stationOrigin('https://me:pw@radio.example.org'), '');
    assert.equal(stationOrigin('javascript:alert(1)'), '');
    assert.equal(cleanOrigin('ftp://x.org'), '');
    assert.equal(listing({ network: { listing: 'public' } }), 'public');
    assert.equal(listing({ network: { listing: 'weird' } }), 'private');
    assert.equal(listing({}), 'private');
});

test('directory lists only stations that say they are public, from their own address', async () => {
    const stations = { 'https://a.example.org': status(), 'https://b.example.org': status({ station: { network: 'unlisted' } }), 'https://c.example.org': { hello: 1 } };
    const d = new Directory({ dataDir: tmp(), fetch: fakeFetch(stations), lookup: publicDns });
    assert.deepEqual(await d.verify('https://a.example.org'), { listed: true });
    assert.match((await d.verify('https://b.example.org')).reason, /not set to Public/);
    assert.match((await d.verify('https://c.example.org')).reason, /not a SelfCast station/);
    assert.deepEqual(d.list().map(s => s.url), ['https://a.example.org']);
    // It turns unlisted: the next read takes it out.
    stations['https://a.example.org'] = status({ station: { network: 'unlisted' } });
    await d.verify('https://a.example.org');
    assert.equal(d.list().length, 0);
});

test('directory refuses private addresses and blocked hosts, and keeps the list on disk', async () => {
    const dataDir = tmp();
    const d = new Directory({ dataDir, fetch: fakeFetch({ 'https://a.example.org': status(), 'https://inside.example.org': status() }), lookup: async (h) => [{ address: h.startsWith('inside') ? '10.0.0.5' : '93.184.216.34' }] });
    assert.match((await d.verify('https://inside.example.org')).reason, /public internet/);
    await d.verify('https://a.example.org');
    assert.equal(new Directory({ dataDir, fetch: fakeFetch({}), lookup: publicDns }).list().length, 1);
    fs.writeFileSync(path.join(dataDir, 'blocked.txt'), '# spam\nA.example.org\n');
    assert.equal(d.list().length, 0);
    assert.match((await d.verify('https://a.example.org')).reason, /not allowed/);
});

test('directory order: live, then AutoDJ, then offline; busiest first; stale is offline', async () => {
    let t = 1_000_000;
    const stations = {
        'https://quiet.example.org': status({ listeners: 1 }),
        'https://busy.example.org': status({ listeners: 9 }),
        'https://live.example.org': status({ live: true, dj: 'Sam', show: 'Morning', listeners: 2 }),
        'https://off.example.org': status({ offAir: true }),
        'https://gone.example.org': status()
    };
    const d = new Directory({ dataDir: tmp(), fetch: fakeFetch(stations), lookup: publicDns, now: () => t });
    await d.verify('https://gone.example.org');
    t += 11 * 60e3;                                   // not read for 11 minutes
    for (const u of Object.keys(stations)) if (!u.includes('gone')) await d.verify(u);
    const l = d.list();
    assert.deepEqual(l.map(s => s.url.split('//')[1].split('.')[0]), ['live', 'busy', 'quiet', 'gone', 'off']);
    assert.equal(l[0].state, 'live'); assert.equal(l[0].show, 'Morning'); assert.equal(l[0].dj, 'Sam');
    assert.equal(l[1].song, 'Band - Song');
    assert.equal(l[3].state, 'offline'); assert.equal(l[3].listeners, null);
    // Gone for days: out of the list.
    t += 4 * 24 * 3600e3;
    delete stations['https://gone.example.org'];
    await d.sweep();
    assert.equal(d.list().some(s => s.url.includes('gone')), false);
});

test('directory cleans what stations send', async () => {
    const d = new Directory({ dataDir: tmp(), lookup: publicDns, fetch: fakeFetch({ 'https://x.example.org': status({ listeners: -5, station: { name: 'A\u0000B'.padEnd(200, 'x'), accent: 'red;background:url(x)', listenUrl: 'javascript:1' } }) }) });
    await d.verify('https://x.example.org');
    const s = d.list()[0];
    assert.equal(s.name.length, 60); assert.ok(!s.name.includes('\u0000'));
    assert.equal(s.accent, ''); assert.equal(s.listenUrl, ''); assert.equal(s.listeners, 0);
});

test('limiter', () => {
    const ok = limiter(2, 1000);
    assert.equal(ok('a', 0), true); assert.equal(ok('a', 10), true); assert.equal(ok('a', 20), false);
    assert.equal(ok('b', 20), true); assert.equal(ok('a', 1500), true);
});

test('directory over HTTP: check in, list, report', async () => {
    const dataDir = tmp();
    const stations = { 'http://127.0.0.1:1': status() };
    const d = new Directory({ dataDir, fetch: fakeFetch(stations), allowLocal: true });
    const srv = createServer(d).listen(0, '127.0.0.1');
    await new Promise(r => srv.once('listening', r));
    const base = `http://127.0.0.1:${srv.address().port}`;
    try {
        const post = (p, b) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
        let r = await post('/api/checkin', { url: 'ftp://nope' });
        assert.equal(r.status, 400);
        r = await post('/api/checkin', { url: 'http://127.0.0.1:1' });
        assert.deepEqual(await r.json(), { listed: true });
        r = await fetch(base + '/api/stations');
        assert.equal(r.headers.get('access-control-allow-origin'), '*');
        const j = await r.json();
        assert.equal(j.stations[0].name, 'Test FM');
        r = await post('/api/report', { url: 'http://127.0.0.1:1', reason: 'spam' });
        assert.deepEqual(await r.json(), { ok: true });
        assert.match(fs.readFileSync(path.join(dataDir, 'reports.jsonl'), 'utf8'), /"reason":"spam"/);
        r = await post('/api/report', { url: 'https://unknown.example.org', reason: 'spam' });
        assert.equal(r.status, 400);
        r = await fetch(base + '/');
        assert.match(r.headers.get('content-security-policy'), /default-src 'none'/);
        assert.match(await r.text(), /SelfCast network/);
        assert.match(await (await fetch(base + '/rules')).text(), /Listing rules/);
    } finally { srv.close(); }
});

test('station check-in: private never calls; public checks in with its own address', async () => {
    const calls = [];
    const fetchSpy = async (url, o) => { calls.push({ url, body: o && o.body }); return { ok: true, status: 200, json: async () => ({ listed: true }) }; };
    const config = { network: { listing: 'private', directory: 'https://dir.example.org/' } };
    const n = new NetworkCheckin({ config, publicUrl: () => 'https://my.example.org/', fetch: fetchSpy });
    await n.checkin();
    assert.equal(calls.length, 0);
    config.network.listing = 'unlisted';
    await n.checkin();
    assert.equal(calls.length, 0);
    config.network.listing = 'public';
    const s = await n.checkin();
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://dir.example.org/api/checkin');
    assert.deepEqual(JSON.parse(calls[0].body), { url: 'https://my.example.org' });
    assert.equal(s.listed, true);
    // No public address yet (tunnel still starting): it waits and says why.
    const m = new NetworkCheckin({ config, publicUrl: () => '', fetch: fetchSpy });
    assert.match((await m.checkin()).error, /no public address/);
    assert.equal(calls.length, 1);
});
