/* The people side of the engine, end to end over real sockets:
   the queue, "to the front", one caller on air, guest passes,
   DJ logins, signalling relay, and the studio port's locks.
   Runs a real engine on spare ports with a throwaway data dir. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import WebSocket from 'ws';

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'lt-hub-'));
const SP = 17780, PP = 17781;
const STUDIO = `http://127.0.0.1:${SP}`, PUBLIC = `http://127.0.0.1:${PP}`;
let engine;

before(async () => {
    // A one-track library so requests have something to find.
    const music = path.join(DATA, 'music');
    fs.mkdirSync(music);
    const wav = Buffer.alloc(44 + 400);
    wav.write('RIFF', 0); wav.writeUInt32LE(36 + 400, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28);
    wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(400, 40);
    fs.writeFileSync(path.join(music, 'Boards of Canada - Roygbiv.wav'), wav);
    globalThis.WAV = wav;
    // The call relay (engine/turn.js): its address and secret, as server/turn-setup.sh writes them.
    fs.writeFileSync(path.join(DATA, 'turn.json'), JSON.stringify({ urls: ['turn:203.0.113.7:3478?transport=udp'], secret: 'test-secret' }));
    fs.writeFileSync(path.join(DATA, 'config.json'), JSON.stringify({ ports: { studio: SP, public: PP }, tunnel: { mode: 'off' }, music: { folders: [music] }, hall: { intro: { on: false } } }));
    engine = spawn(process.execPath, ['engine/main.js', '--no-open', '--no-tunnel'], { env: { ...process.env, LT_DATA: DATA, LT_NO_EMOTE_SEED: '1', LT_STUDIO_GRACE_MS: '300', LT_HEARTBEAT_MS: '250', LT_CALL_GRACE_MS: '1500', LT_PING_COOLDOWN_MS: '700' }, stdio: 'pipe' });
    await new Promise((res, rej) => {
        engine.stdout.on('data', d => { if (/Public/.test(d)) res(); });
        engine.on('exit', c => rej(new Error('engine exited ' + c)));
        setTimeout(() => rej(new Error('engine did not start')), 8000);
    });
});
after(() => { engine.kill(); });

/** A socket that collects messages and can wait for one matching a test. */
function client(url, headers = {}) {
    const ws = new WebSocket(url, { headers });
    const msgs = [];
    const waiters = [];
    ws.on('message', (raw) => {
        const m = JSON.parse(raw);
        const w = waiters.find(x => x.fn(m));
        if (w) { waiters.splice(waiters.indexOf(w), 1); w.res(m); } else msgs.push(m);
    });
    return {
        ws, msgs,
        open: () => new Promise((r, j) => { ws.once('open', r); ws.once('error', j); ws.once('unexpected-response', (q, res) => j(new Error('HTTP ' + res.statusCode))); }),
        send: (o) => ws.send(JSON.stringify(o)),
        wait: (fn, ms = 3000) => {
            const hit = msgs.find(fn);
            if (hit) { msgs.splice(msgs.indexOf(hit), 1); return Promise.resolve(hit); }
            return new Promise((res, rej) => {
                const w = { fn, res };
                waiters.push(w);
                setTimeout(() => rej(new Error('timed out waiting')), ms);
            });
        },
        clear: () => { msgs.length = 0; },
        close: () => ws.close()
    };
}

const studioWs = () => client(`ws://127.0.0.1:${SP}/ws`, { Origin: STUDIO });
const publicWs = (q = '') => client(`ws://127.0.0.1:${PP}/ws${q}`);
const cmd = (c, name, a = {}) => c.send({ t: 'cmd', c: name, a });
const lastCall = (c) => c.wait(m => m.t === 'call');

test('studio port refuses other origins and other host names', async () => {
    const bad = client(`ws://127.0.0.1:${SP}/ws`, { Origin: 'https://evil.example' });
    await assert.rejects(bad.open());
    // fetch() will not let us forge Host, so use a raw request (DNS rebinding looks like this).
    const status = await new Promise((res, rej) => {
        http.get({ host: '127.0.0.1', port: SP, path: '/api/me', headers: { Host: 'evil.example' } }, (r) => { r.resume(); res(r.statusCode); }).on('error', rej);
    });
    assert.equal(status, 403);
    const r2 = await fetch(`${PUBLIC}/api/library`);
    assert.equal(r2.status, 401);
    const r3 = await fetch(`${PUBLIC}/studio.html`);
    assert.equal(r3.status, 404);
});

test('live sockets survive the heartbeat (regression: every socket was cut after one interval)', async () => {
    const studio = studioWs(); await studio.open();
    const l = publicWs(); await l.open();
    await new Promise(r => setTimeout(r, 1200));      // ~5 heartbeat intervals
    assert.equal(studio.ws.readyState, WebSocket.OPEN);
    assert.equal(l.ws.readyState, WebSocket.OPEN);
    studio.close(); l.close();
    await new Promise(r => setTimeout(r, 400));
});

test('the queue, the front, one caller on air, co-host passes, DJs', async () => {
    const studio = studioWs(); await studio.open();
    await studio.wait(m => m.t === 'welcome' && m.role === 'studio');

    // Lines closed: a caller is turned away politely.
    const a = publicWs(); await a.open();
    a.send({ t: 'hello', name: 'Alice' });
    a.send({ t: 'call', topic: 'the pyramids' });
    assert.equal((await lastCall(a)).state, 'closed');

    cmd(studio, 'calls.open', { open: true });
    await studio.wait(m => m.t === 'control' && m.state.config.calls.open);

    a.send({ t: 'call', topic: 'the pyramids' });
    let m = await a.wait(x => x.t === 'call' && x.state === 'queued');
    assert.equal(m.position, 1);

    // Both ends get the call relay, with a password that is the engine's to make (never the secret).
    const relayOk = (ice) => {
        assert.equal(ice.length, 1);
        assert.deepEqual(ice[0].urls, ['turn:203.0.113.7:3478?transport=udp']);
        assert.equal(ice[0].credential, crypto.createHmac('sha1', 'test-secret').update(ice[0].username).digest('base64'));
        assert.ok(+ice[0].username.split(':')[0] > Date.now() / 1000 + 3600);
        assert.ok(!JSON.stringify(ice).includes('test-secret'));
    };
    relayOk(m.ice);
    relayOk((await studio.wait(x => x.t === 'ice' && x.servers.length)).servers);

    const b = publicWs(); await b.open();
    b.send({ t: 'hello', name: 'Bob‮evil' });            // bidi override is stripped
    b.send({ t: 'call' });
    m = await b.wait(x => x.t === 'call' && x.state === 'queued');
    assert.equal(m.position, 2);

    const roster = await studio.wait(x => x.t === 'roster' && x.people.length === 2);
    const alice = roster.people.find(p => p.name === 'Alice');
    const bob = roster.people.find(p => p.name.startsWith('Bob'));
    assert.equal(bob.name, 'Bobevil');
    assert.equal(alice.topic, 'the pyramids');

    // Route Bob to the front.
    b.clear();
    cmd(studio, 'call.front', { id: bob.id });
    m = await b.wait(x => x.t === 'call' && x.position === 1);
    assert.equal(m.state, 'queued');

    // "On air" adds a caller to whoever is already on: two callers at once.
    cmd(studio, 'call.state', { id: alice.id, state: 'onair' });
    await a.wait(x => x.t === 'call' && x.state === 'onair');
    cmd(studio, 'call.state', { id: bob.id, state: 'onair' });
    await b.wait(x => x.t === 'call' && x.state === 'onair');
    await studio.wait(x => x.t === 'roster' && x.people.filter(p => p.state === 'onair').length === 2);

    // Making a caller a co-host mid-conversation keeps them on air.
    a.clear();
    cmd(studio, 'call.promote', { id: alice.id });
    m = await a.wait(x => x.t === 'call' && x.lane === 'cohost');
    assert.equal(m.state, 'onair');
    cmd(studio, 'call.state', { id: alice.id, state: 'backstage' });
    await a.wait(x => x.t === 'call' && x.state === 'backstage');

    // "Swap in" replaces the caller on air; co-hosts are never bumped.
    const c3 = publicWs(); await c3.open();
    c3.send({ t: 'hello', name: 'Carol' });
    c3.send({ t: 'call' });
    await c3.wait(x => x.t === 'call' && x.state === 'queued');
    const carol = (await studio.wait(x => x.t === 'roster' && x.people.some(p => p.name === 'Carol'))).people.find(p => p.name === 'Carol');
    b.clear();
    cmd(studio, 'call.state', { id: carol.id, state: 'onair', swap: true });
    await c3.wait(x => x.t === 'call' && x.state === 'onair');
    await b.wait(x => x.t === 'call' && x.state === 'queued');
    cmd(studio, 'call.state', { id: bob.id, state: 'onair' });
    await b.wait(x => x.t === 'call' && x.state === 'onair');
    cmd(studio, 'call.drop', { id: carol.id });
    await c3.wait(x => x.t === 'call' && x.state === 'ended');
    c3.close();

    // Signalling is relayed to the studio with the sender's id, and back.
    a.send({ t: 'rtc', data: { sdp: { type: 'offer', sdp: 'x' } } });
    m = await studio.wait(x => x.t === 'rtc');
    assert.equal(m.from, alice.id);
    studio.send({ t: 'rtc', to: alice.id, data: { sdp: { type: 'answer', sdp: 'y' } } });
    m = await a.wait(x => x.t === 'rtc');
    assert.equal(m.data.sdp.type, 'answer');

    // Listeners cannot send commands.
    cmd(a, 'call.drop', { id: bob.id });
    m = await a.wait(x => x.t === 'error');
    assert.match(m.message, /Not allowed/);

    // Guest pass: works once, lands backstage in the co-host lane.
    cmd(studio, 'pass.create', { name: 'Dr. Guest', hours: 1 });
    const { pass } = await studio.wait(x => x.t === 'pass');
    assert.match(pass.code, /^\d{6}$/);
    const g = publicWs(); await g.open();
    g.send({ t: 'hello', pass: pass.code.slice(0, 3) + ' ' + pass.code.slice(3) });
    m = await g.wait(x => x.t === 'welcome' && x.role === 'cohost');
    assert.equal(m.name, 'Dr. Guest');
    g.send({ t: 'call' });
    m = await g.wait(x => x.t === 'call');
    assert.equal(m.state, 'backstage');
    assert.equal(m.lane, 'cohost');

    const g2 = publicWs(); await g2.open();
    g2.send({ t: 'hello', pass: pass.code });
    m = await g2.wait(x => x.t === 'error');
    assert.match(m.message, /expired|used/);

    // A co-host on air does not knock the caller off.
    const r2 = await studio.wait(x => x.t === 'roster' && x.people.some(p => p.lane === 'cohost'));
    const guest = r2.people.find(p => p.lane === 'cohost');
    studio.clear();
    cmd(studio, 'call.state', { id: guest.id, state: 'onair' });
    const r3 = await studio.wait(x => x.t === 'roster' && x.people.filter(p => p.state === 'onair').length === 2);
    assert.deepEqual(r3.people.filter(p => p.state === 'onair').map(p => p.lane).sort(), ['caller', 'cohost']);

    // A DJ account, logged in from outside, can run the board.
    let r = await fetch(`${STUDIO}/api/djs`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ user: 'deejay', password: 'correct horse', name: 'Sam Deejay' }) });
    assert.equal(r.status, 200);
    r = await fetch(`${PUBLIC}/api/login`, { method: 'POST', body: JSON.stringify({ user: 'deejay', password: 'nope' }) });
    assert.equal(r.status, 401);
    r = await fetch(`${PUBLIC}/api/login`, { method: 'POST', body: JSON.stringify({ user: 'DeeJay', password: 'correct horse' }) });
    const { token } = await r.json();
    assert.ok(token);
    const dj = publicWs('?session=' + encodeURIComponent(token)); await dj.open();
    m = await dj.wait(x => x.t === 'welcome');
    assert.equal(m.role, 'dj');
    await dj.wait(x => x.t === 'control');

    cmd(dj, 'call.drop', { id: bob.id });
    m = await b.wait(x => x.t === 'call' && x.state === 'ended');
    assert.match(m.reason, /host ended/);

    // A DJ cannot change the broadcast password from outside.
    cmd(dj, 'station.update', { source: { password: 'stolen' } });
    m = await dj.wait(x => x.t === 'error');
    assert.match(m.message, /host PC/);

    // A DJ joining with their mic is a host lane, straight on air.
    dj.send({ t: 'call' });
    m = await dj.wait(x => x.t === 'call');
    assert.deepEqual([m.lane, m.state], ['host', 'onair']);

    // Studio closes: callers are told, DJs stay connected.
    studio.close();
    m = await a.wait(x => x.t === 'call' && x.state === 'ended');
    assert.match(m.reason, /studio closed/);
    for (const c of [a, b, g, g2, dj]) c.close();
});

test('chat: names required, rate limit, host moderation', async () => {
    const studio = studioWs(); await studio.open();
    const l = publicWs(); await l.open();
    l.send({ t: 'chat', text: 'no name yet' });
    assert.match((await l.wait(x => x.t === 'error')).message, /name/);
    l.send({ t: 'hello', name: 'Chatty' });
    for (let i = 0; i < 6; i++) l.send({ t: 'chat', text: 'msg ' + i });
    assert.match((await l.wait(x => x.t === 'error')).message, /few seconds/);
    const msg = (await studio.wait(x => x.t === 'chat' && x.msg.name === 'Chatty')).msg;
    cmd(studio, 'chat.hide', { mid: msg.id });
    assert.equal((await l.wait(x => x.t === 'chat-hide')).id, msg.id);
    studio.close(); l.close();
});

test('requests: library picks queue, the rest become slots, limits hold, slots can be filled', async () => {
    const studio = studioWs(); await studio.open();
    await studio.wait(x => x.t === 'control');
    const l = publicWs(); await l.open();

    // Listeners can search the music, titles and artists only.
    const found = await (await fetch(PUBLIC + '/api/requestable?q=roygbiv')).json();
    assert.equal(found.length, 1);
    assert.deepEqual(Object.keys(found[0]).sort(), ['artist', 'id', 'title']);

    l.send({ t: 'hello', name: 'Asker' });
    l.send({ t: 'request', id: found[0].id });
    let m = await studio.wait(x => x.t === 'cmd' && x.c === 'queue.request');
    assert.equal(m.a.id, found[0].id);
    assert.equal(m.a.by, 'Asker');
    assert.equal((await l.wait(x => x.t === 'requested')).queued, true);
    await studio.wait(x => x.t === 'chat' && x.msg.role === 'request');

    // Asking for a song that is already waiting moves it to the top instead of refusing.
    studio.send({ t: 'studio-state', state: { deck: { queue: [{ id: 'other' }, { id: found[0].id }] } } });
    await new Promise(r => setTimeout(r, 100));
    l.send({ t: 'request', id: found[0].id });
    m = await studio.wait(x => x.t === 'cmd' && x.c === 'queue.bump');
    assert.equal(m.a.id, found[0].id);
    assert.equal((await l.wait(x => x.t === 'requested')).bumped, true);
    // ...but the song on now cannot be moved.
    studio.send({ t: 'studio-state', state: { deck: { queue: [], track: { id: found[0].id } } } });
    await new Promise(r => setTimeout(r, 100));
    l.send({ t: 'request', id: found[0].id });
    assert.match((await l.wait(x => x.t === 'error')).message, /playing right now/);
    studio.send({ t: 'studio-state', state: { deck: { queue: [] } } });
    await new Promise(r => setTimeout(r, 100));

    // Not in the library: a slot for the host to fill.
    l.send({ t: 'request', song: 'Aphex Twin - Xtal', note: 'please' });
    m = await studio.wait(x => x.t === 'cmd' && x.c === 'queue.requestSlot');
    assert.match(m.a.text, /Xtal — please/);
    const reqId = m.a.reqId;

    // Fill it with an upload from the studio.
    const r = await fetch(STUDIO + '/api/requests/fill?reqId=' + reqId + '&name=xtal.wav', { method: 'POST', body: globalThis.WAV });
    assert.equal(r.status, 200);
    m = await studio.wait(x => x.t === 'cmd' && x.c === 'queue.fill');
    assert.equal(m.a.reqId, reqId);
    const again = await (await fetch(PUBLIC + '/api/requestable?q=xtal')).json();
    assert.equal(again.length, 1, 'filled song joins the library');

    // Per-listener limit comes from what the studio says is queued.
    studio.send({ t: 'studio-state', state: { deck: { queue: [1, 2, 3].map(i => ({ id: 'x' + i, requestedBy: 'Asker' })) } } });
    await new Promise(r => setTimeout(r, 100));
    l.send({ t: 'request', song: 'one more' });
    assert.match((await l.wait(x => x.t === 'error')).message, /already have 3/);
    studio.close(); l.close();
    await new Promise(r => setTimeout(r, 400));
});

test('the video stream: off unless switched on; "live now" by hand reaches listener pages', async () => {
    const studio = studioWs(); await studio.open();
    await studio.wait(x => x.t === 'control');
    let st = await (await fetch(PUBLIC + '/api/status')).json();
    assert.equal(st.station.tv, null, 'not switched on: pages are told nothing');

    const l = publicWs(); await l.open();
    cmd(l, 'tv.set', { on: true, mode: 'live', url: 'https://youtu.be/XEF1ymxcU6Y' });     // a listener cannot
    await new Promise(r => setTimeout(r, 150));
    st = await (await fetch(PUBLIC + '/api/status')).json();
    assert.equal(st.station.tv, null);

    cmd(studio, 'tv.set', { on: true, mode: 'live', url: 'https://www.youtube.com/watch?v=XEF1ymxcU6Y' });
    const m = await l.wait(x => x.t === 'status' && x.station && x.station.tv && x.station.tv.live);
    assert.equal(m.station.tv.videoId, 'XEF1ymxcU6Y');

    cmd(studio, 'tv.set', { mode: 'off' });
    const off = await l.wait(x => x.t === 'status' && x.station && x.station.tv && !x.station.tv.live);
    assert.equal(off.station.tv.videoId, '');
    cmd(studio, 'tv.set', { on: false });
    studio.close(); l.close();
    await new Promise(r => setTimeout(r, 400));
});

test('Current Events are set from a console and reach every listener page', async () => {
    const studio = studioWs(); await studio.open();
    await studio.wait(x => x.t === 'control');
    const l = publicWs(); await l.open();

    // A listener cannot set them.
    cmd(l, 'events.set', { items: [{ title: 'hijacked', url: 'https://example.com/' }] });
    await new Promise(r => setTimeout(r, 150));
    let st = await (await fetch(PUBLIC + '/api/status')).json();
    assert.ok(!(st.station.events || []).some(x => x.title === 'hijacked'));

    cmd(studio, 'events.set', { items: [
        { title: 'Albume 37 thread', url: 'https://example.com/forum/thread/123', note: 'post your songs' },
        { title: '', url: 'https://www.example.org/project' },
        { title: 'not a link', url: 'javascript:alert(1)' },
        { title: 'x'.repeat(300), url: 'https://example.com/long', note: 'y'.repeat(300) },
        ...Array(25).fill({ title: 'more', url: 'https://example.com/more' })
    ] });
    const m = await l.wait(x => x.t === 'status' && x.station && (x.station.events || []).length);
    const e = m.station.events;
    assert.deepEqual(e[0], { title: 'Albume 37 thread', url: 'https://example.com/forum/thread/123', note: 'post your songs' });
    assert.equal(e[1].title, 'example.org', 'no title: the site’s name');
    assert.ok(!e.some(x => /^javascript:/i.test(x.url)), 'only http(s) links');
    assert.equal(e[2].title.length, 100); assert.equal(e[2].note.length, 160);
    assert.equal(e.length, 20, 'twenty at most');
    assert.ok(!('by' in e[0]), 'listeners are not told who set them');
    const ctl = await studio.wait(x => x.t === 'control' && x.state.config.events && x.state.config.events.by);
    assert.ok(ctl.state.config.events.at > 0);

    cmd(studio, 'events.set', { items: [] });
    await new Promise(r => setTimeout(r, 150));
    st = await (await fetch(PUBLIC + '/api/status')).json();
    assert.deepEqual(st.station.events, []);
    studio.close(); l.close();
    await new Promise(r => setTimeout(r, 400));
});

test('the LED banner is set from a console and reaches every listener page', async () => {
    const studio = studioWs(); await studio.open();
    await studio.wait(x => x.t === 'control');
    const l = publicWs(); await l.open();

    // A listener cannot set it.
    cmd(l, 'banner.set', { on: true, items: ['hijacked'] });
    await new Promise(r => setTimeout(r, 150));
    let st = await (await fetch(PUBLIC + '/api/status')).json();
    assert.ok(!(st.station.banner.items || []).includes('hijacked'));

    cmd(studio, 'banner.set', { on: true, items: ['New albume out now!', '  ', 'x'.repeat(300), ...Array(12).fill('more')], color: 'rainbow', speed: 'fast', font: 'thin', effect: 'fire', caps: false });
    const m = await l.wait(x => x.t === 'status' && x.station && x.station.banner && x.station.banner.on);
    const b = m.station.banner;
    assert.equal(b.items[0], 'New albume out now!');
    assert.equal(b.items[1].length, 140, 'long messages are cut');
    assert.equal(b.items.length, 10, 'blank lines dropped, ten at most');
    assert.equal(b.color, 'rainbow'); assert.equal(b.speed, 'fast'); assert.equal(b.font, 'thin'); assert.equal(b.effect, 'fire'); assert.equal(b.caps, false);
    assert.ok(!('by' in b), 'listeners are not told who set it');
    const ctl = await studio.wait(x => x.t === 'control' && x.state.config.banner && x.state.config.banner.by);
    assert.ok(ctl.state.config.banner.at > 0);

    cmd(studio, 'banner.set', { color: 'not-a-colour', font: 'wingdings', effect: 'explode', on: false });
    st = await (await fetch(PUBLIC + '/api/status')).json();
    await new Promise(r => setTimeout(r, 150));
    st = await (await fetch(PUBLIC + '/api/status')).json();
    assert.equal(st.station.banner.on, false);
    assert.equal(st.station.banner.color, 'rainbow', 'unknown colours are ignored');
    assert.equal(st.station.banner.font, 'thin', 'unknown fonts are ignored');
    assert.equal(st.station.banner.effect, 'fire', 'unknown effects are ignored');
    studio.close(); l.close();
    await new Promise(r => setTimeout(r, 400));
});

test('call-in is offered only while live; listener count falls back to the page', async () => {
    const studio = studioWs(); await studio.open();
    await studio.wait(x => x.t === 'control');
    cmd(studio, 'calls.open', { open: true });
    await studio.wait(x => x.t === 'control' && x.state.config.calls.open);
    const l = publicWs(); await l.open();
    const st = await l.wait(x => x.t === 'status');
    assert.equal(st.live, false);
    assert.equal(st.callsOpen, false, 'no Call in button during AutoDJ');
    assert.ok(st.listeners >= 1);
    l.send({ t: 'hello', name: 'Early' });
    l.send({ t: 'call' });
    // The engine still accepts the call (lines are open), the page just does not offer it.
    await l.wait(x => x.t === 'call');
    studio.close(); l.close();
});

test('one studio: the most recently opened window wins, whoever reconnects first', async () => {
    const newer = client(`ws://127.0.0.1:${SP}/ws?claim=2000`, { Origin: STUDIO }); await newer.open();
    await newer.wait(x => x.t === 'welcome' && x.role === 'studio');
    // An older window reconnecting later must not steal the studio.
    const older = client(`ws://127.0.0.1:${SP}/ws?claim=1000`, { Origin: STUDIO }); await older.open();
    assert.equal((await older.wait(x => x.t === 'bye')).reason, 'other-window');
    // A window opened after both takes over, and the previous one is told.
    const newest = client(`ws://127.0.0.1:${SP}/ws?claim=3000`, { Origin: STUDIO }); await newest.open();
    await newest.wait(x => x.t === 'welcome' && x.role === 'studio');
    assert.equal((await newer.wait(x => x.t === 'bye')).reason, 'other-window');
    newest.close();
    // Let the engine see it go, or the next test's studio (claim 0) is rightly refused.
    await new Promise(r => setTimeout(r, 400));
});

test('chat to queue: loose search, random picks, requests carry what the host needs', async () => {
    const studio = studioWs(); await studio.open();
    await studio.wait(x => x.t === 'control');
    const get = async (u, opts) => (await fetch(STUDIO + u, opts)).json();

    // "can you play that roygbiv song" finds it; filler words alone find nothing.
    const hits = await get('/api/library/match?q=' + encodeURIComponent('can you play that roygbiv song please'));
    assert.equal(hits[0].title, 'Roygbiv');
    assert.deepEqual(await get('/api/library/match?q=' + encodeURIComponent('play that song please')), []);

    // Random picks skip what was just played when there is anything else.
    const all = await get('/api/library?q=');
    const pick = await get('/api/library/random', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ n: 1, exclude: [all.tracks[0].id] }) });
    assert.equal(pick.length, 1);
    if (all.tracks.length > 1) assert.notEqual(pick[0].id, all.tracks[0].id);

    // A free-text request shows up in chat with its slot id and the song.
    const l = publicWs(); await l.open();
    l.send({ t: 'hello', name: 'Chatreq' });
    l.send({ t: 'request', song: 'Roygbiv by Boards' });
    const msg = (await studio.wait(x => x.t === 'chat' && x.msg.role === 'request')).msg;
    assert.equal(msg.req.slot, true);
    assert.equal(msg.req.song, 'Roygbiv by Boards');
    assert.match(msg.req.reqId, /^[a-f0-9]{10}$/);
    studio.close(); l.close();
});

test('a caller whose phone drops the connection keeps their call, and a no-show is let go', async () => {
    const studio = studioWs(); await studio.open();
    await studio.wait(x => x.t === 'control');
    cmd(studio, 'live.start', {}); cmd(studio, 'calls.open', { open: true });
    await studio.wait(x => x.t === 'control' && x.state.config.calls.open);

    const a = publicWs(); await a.open();
    a.send({ t: 'hello', name: 'Pocket' });
    a.send({ t: 'call', topic: 'on the bus' });
    const first = await a.wait(x => x.t === 'call' && x.token);
    const roster = await studio.wait(x => x.t === 'roster' && x.people.some(p => p.name === 'Pocket'));
    const oldId = roster.people.find(p => p.name === 'Pocket').id;
    cmd(studio, 'call.state', { id: oldId, state: 'onair' });
    await a.wait(x => x.t === 'call' && x.state === 'onair');

    // The phone pauses the mic, then drops the connection altogether.
    a.send({ t: 'away', away: true });
    await studio.wait(x => x.t === 'roster' && x.people.some(p => p.id === oldId && p.away));
    a.ws.terminate();
    await studio.wait(x => x.t === 'roster' && x.people.some(p => p.id === oldId && p.reconnecting));

    // Back on a new connection with the token: same person, still on air.
    const back = publicWs(); await back.open();
    back.send({ t: 'resume', token: first.token });
    await back.wait(x => x.t === 'resumed-call');
    await studio.wait(x => x.t === 'peer-gone' && x.id === oldId);      // (another test's leftover may leave first)
    const r2 = await studio.wait(x => x.t === 'roster' && x.people.some(p => p.name === 'Pocket' && p.id !== oldId));
    const p2 = r2.people.find(p => p.name === 'Pocket');
    assert.deepEqual([p2.state, p2.topic, p2.away, p2.reconnecting], ['onair', 'on the bus', false, false]);
    assert.equal(r2.people.filter(p => p.name === 'Pocket').length, 1, 'no ghost of the old connection');

    // An old token is no use twice.
    const again = publicWs(); await again.open();
    again.send({ t: 'resume', token: first.token + 'x' });
    assert.equal((await again.wait(x => x.t === 'call')).state, 'ended');

    // Someone who never comes back is let go after the grace period.
    back.ws.terminate();
    await studio.wait(x => x.t === 'roster' && !x.people.some(p => p.name === 'Pocket'), 4000);
    cmd(studio, 'live.stop', {});
    studio.close(); again.close();
    await new Promise(r => setTimeout(r, 400));
});

test('go live counts down first (when the entrance is on), can be called off, and goes live at zero', async () => {
    const studio = studioWs(); await studio.open();
    await studio.wait(x => x.t === 'control');
    cmd(studio, 'hall.set', { intro: { on: true, secs: 3 } });
    let st = await studio.wait(x => x.t === 'control' && x.state.hall.intro.on && x.state.hall.intro.secs === 3);
    // Go live: a countdown, nothing on air yet.
    cmd(studio, 'live.start', { show: 'Intro test' });
    st = await studio.wait(x => x.t === 'control' && x.state.intro);
    assert.equal(st.state.live.on, false);
    assert.equal(st.state.intro.secs, 3);
    assert.ok(st.state.intro.left > 1500 && st.state.intro.left <= 3000);
    // Called off: still not live, no recording.
    cmd(studio, 'live.cancel');
    st = await studio.wait(x => x.t === 'control' && !x.state.intro);
    assert.equal(st.state.live.on, false);
    assert.equal(st.state.rec.active, false);
    await new Promise(r => setTimeout(r, 3300));
    studio.clear();
    // Again, and this time let it run out: live at zero, recording.
    cmd(studio, 'live.start', { show: 'Intro test' });
    await studio.wait(x => x.t === 'control' && x.state.intro);
    const t0 = Date.now();
    st = await studio.wait(x => x.t === 'control' && x.state.live.on, 6000);
    assert.ok(Date.now() - t0 > 2000, 'not before the countdown is over');
    assert.equal(st.state.intro, null);
    assert.equal(st.state.rec.active, true);
    cmd(studio, 'live.stop');
    await studio.wait(x => x.t === 'control' && !x.state.live.on);
    cmd(studio, 'hall.set', { intro: { on: false, secs: 3 } });
    await studio.wait(x => x.t === 'control' && !x.state.hall.intro.on);
    studio.close();
});

test('every show is recorded start to finish; away comes from the phone beacon or the studio', async () => {
    const studio = studioWs(); await studio.open();
    await studio.wait(x => x.t === 'control');

    // Going live starts a recording; ending the show stops it.
    cmd(studio, 'live.start', { show: 'Rec test' });
    let st = await studio.wait(x => x.t === 'control' && x.state.live.on);
    assert.equal(st.state.rec.active, true);
    assert.match(st.state.rec.file, /rec-test\.mp3$/);
    cmd(studio, 'live.stop', {});
    st = await studio.wait(x => x.t === 'control' && !x.state.live.on);
    assert.equal(st.state.rec.active, false);
    cmd(studio, 'live.start', {});
    st = await studio.wait(x => x.t === 'control' && x.state.live.on);
    assert.equal(st.state.rec.active, true, 'a new recording when the show comes back');

    cmd(studio, 'calls.open', { open: true });
    const a = publicWs(); await a.open();
    a.send({ t: 'hello', name: 'Beacon' });
    a.send({ t: 'call' });
    const { token } = await a.wait(x => x.t === 'call' && x.token);
    const id = (await studio.wait(x => x.t === 'roster' && x.people.some(p => p.name === 'Beacon'))).people.find(p => p.name === 'Beacon').id;

    // The phone's beacon, as a page is hidden (plain text, no preflight).
    const r = await fetch(PUBLIC + '/api/call/away', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ token, away: true }) });
    assert.equal(r.status, 204);
    await studio.wait(x => x.t === 'roster' && x.people.some(p => p.id === id && p.away));
    a.send({ t: 'away', away: false });
    await studio.wait(x => x.t === 'roster' && x.people.some(p => p.id === id && !p.away));

    // The studio hearing their audio stop marks them away on its own.
    studio.send({ t: 'peer-away', id, away: true });
    await studio.wait(x => x.t === 'roster' && x.people.some(p => p.id === id && p.away));
    studio.send({ t: 'peer-away', id, away: false });
    await studio.wait(x => x.t === 'roster' && x.people.some(p => p.id === id && !p.away));

    a.send({ t: 'hangup' });
    cmd(studio, 'live.stop', {});
    await studio.wait(x => x.t === 'control' && !x.state.live.on && !x.state.rec.active);
    studio.close(); a.close();
    await new Promise(r => setTimeout(r, 400));
});

test('voicemail: only audio gets in, it waits in quarantine, only the studio can clean it, limits hold', async () => {
    const studio = studioWs(); await studio.open();
    await studio.wait(x => x.t === 'control');
    const post = (body, q = '', headers = {}) => fetch(PUBLIC + '/api/voicemail' + q, { method: 'POST', body, headers: { 'Content-Type': 'application/octet-stream', ...headers, 'CF-Connecting-IP': '203.0.113.7' } });

    // A script (or anything else) wearing an audio name is refused by its bytes.
    let r = await post(Buffer.from('<script>alert(1)</script>'.repeat(10)), '?name=evil.mp3');
    assert.equal(r.status, 415);
    r = await post(Buffer.concat([Buffer.from('MZ'), Buffer.alloc(200)]));
    assert.equal(r.status, 415);

    // The standalone page (another site) is allowed to ask.
    r = await fetch(PUBLIC + '/api/voicemail', { method: 'OPTIONS' });
    assert.equal(r.status, 204);
    assert.equal(r.headers.get('access-control-allow-origin'), '*');

    // Real audio is accepted and waits in quarantine; the studio is told.
    r = await post(globalThis.WAV, '?name=Nightowl&note=' + encodeURIComponent('love the show\u202E'));
    assert.equal(r.status, 200);
    await studio.wait(x => x.t === 'vm-process');
    const list = await (await fetch(STUDIO + '/api/voicemail')).json();
    const v = list.items[0];
    assert.deepEqual([v.name, v.status], ['Nightowl', 'pending']);
    assert.equal(v.note, 'love the show', 'direction-flipping characters stripped');

    // The raw file: never public, never to a DJ console — only the studio.
    assert.equal((await fetch(PUBLIC + '/api/voicemail/raw/' + v.id)).status, 401);
    const raw = await fetch(STUDIO + '/api/voicemail/raw/' + v.id);
    assert.equal(raw.status, 200);
    assert.match(raw.headers.get('content-security-policy'), /sandbox/);
    assert.equal(raw.headers.get('content-type'), 'application/octet-stream');
    assert.match(raw.headers.get('content-disposition') || '', /attachment/);

    // The studio must hand back an MP3 — not the original, not anything else.
    r = await fetch(STUDIO + `/api/voicemail/${v.id}/clean?seconds=3`, { method: 'POST', body: globalThis.WAV });
    assert.equal(r.status, 400);
    const mp3 = Buffer.concat([Buffer.from([0xFF, 0xFB, 0x90, 0x00]), Buffer.alloc(800)]);
    r = await fetch(STUDIO + `/api/voicemail/${v.id}/clean?seconds=3`, { method: 'POST', body: mp3 });
    assert.equal(r.status, 200);
    assert.equal((await fetch(STUDIO + '/api/voicemail/raw/' + v.id)).status, 404, 'original deleted');
    const f = await fetch(STUDIO + '/api/voicemail/file/' + v.id);
    assert.equal(f.status, 200);
    assert.match(f.headers.get('content-security-policy'), /sandbox/);
    assert.equal((await fetch(PUBLIC + '/api/voicemail/file/' + v.id)).status, 401, 'listeners cannot fetch voicemails');

    // A bot filling the hidden field is thanked and ignored.
    const before = (await (await fetch(STUDIO + '/api/voicemail')).json()).items.length;
    r = await post(globalThis.WAV, '?website=spam', { 'CF-Connecting-IP': '198.51.100.9' });
    assert.equal(r.status, 200);
    assert.equal((await (await fetch(STUDIO + '/api/voicemail')).json()).items.length, before);

    // Per-listener limit: three an hour.
    await post(globalThis.WAV); await post(globalThis.WAV);
    r = await post(globalThis.WAV);
    assert.equal(r.status, 429);

    // Rejecting a message that will not decode deletes it outright.
    const pend = (await (await fetch(STUDIO + '/api/voicemail/pending')).json()).ids;
    for (const id of pend) assert.equal((await fetch(STUDIO + `/api/voicemail/${id}/reject`, { method: 'POST' })).status, 200);
    assert.deepEqual((await (await fetch(STUDIO + '/api/voicemail/pending')).json()).ids, []);
    studio.close();
});

test('call recordings are kept apart from the show; voicemails get readable names', async () => {
    const mp3 = Buffer.concat([Buffer.from([0xFF, 0xFB, 0x90, 0x00]), Buffer.alloc(3000)]);
    let r = await fetch(STUDIO + `/api/recordings/call?name=${encodeURIComponent('Night Owl/../x')}&at=${Date.UTC(2026, 8, 30, 21, 5)}&seconds=252&ext=mp3`, { method: 'POST', body: mp3 });
    assert.equal(r.status, 200);
    const { file } = await r.json();
    assert.match(file, /^\d{4}-\d\d-\d\d_\d{4}_call_Night-Owl.*_4m12s\.mp3$/);
    assert.ok(!file.includes('/') && !file.includes('..'));
    const list = await (await fetch(STUDIO + '/api/recordings')).json();
    assert.ok(list.some(x => x.file === 'calls/' + file && x.call));
    assert.equal((await fetch(STUDIO + '/recordings/calls/' + encodeURIComponent(file))).status, 200);
    // Only real audio, and only from the studio.
    assert.equal((await fetch(STUDIO + '/api/recordings/call?name=x&ext=mp3', { method: 'POST', body: Buffer.from('not audio at all, honest') })).status, 415);
    assert.equal((await fetch(PUBLIC + '/api/recordings/call?name=x&ext=mp3', { method: 'POST', body: mp3 })).status, 401);

    // Voicemail: "vm - name - subject - datetime", made safe for any OS.
    const v = await fetch(PUBLIC + '/api/voicemail?name=' + encodeURIComponent('Ann: "the" <host>') + '&note=' + encodeURIComponent('Re: who/what?'),
        { method: 'POST', body: globalThis.WAV, headers: { 'CF-Connecting-IP': '192.0.2.44' } });
    assert.equal(v.status, 200);
    const id = (await (await fetch(STUDIO + '/api/voicemail/pending')).json()).ids[0];
    await fetch(STUDIO + `/api/voicemail/${id}/clean?seconds=2`, { method: 'POST', body: mp3 });
    const item = (await (await fetch(STUDIO + '/api/voicemail')).json()).items.find(x => x.id === id);
    assert.match(item.file, /^vm - Ann the host - Re who what - \d{4}-\d\d-\d\d \d\d-\d\d\.mp3$/);
    assert.equal((await fetch(STUDIO + '/api/voicemail/file/' + id)).status, 200);
    await fetch(STUDIO + '/api/voicemail/' + id, { method: 'DELETE' });
    assert.equal((await fetch(STUDIO + '/api/voicemail/file/' + id)).status, 404);
});

test('pins: several, written or picked from chat, edited, moved, kept across restarts; the show is logged', async () => {
    const studio = studioWs(); await studio.open();
    await studio.wait(x => x.t === 'welcome' && x.role === 'studio');
    const l = publicWs(); await l.open();
    l.send({ t: 'hello', name: 'Pinner' });
    l.send({ t: 'chat', text: 'great show tonight' });
    const said = await studio.wait(x => x.t === 'chat' && x.msg.text === 'great show tonight');

    cmd(studio, 'chat.unpin', {});
    await l.wait(x => x.t === 'chat-pins' && x.pins.length === 0);
    cmd(studio, 'chat.pinAdd', { text: 'Welcome in! **Requests** open — see [the site](https://example.com)' });
    let m = await l.wait(x => x.t === 'chat-pins' && x.pins.length === 1);
    assert.equal(m.pins[0].name, 'Host');
    cmd(studio, 'chat.pin', { mid: said.msg.id });
    m = await l.wait(x => x.t === 'chat-pins' && x.pins.length === 2);
    assert.deepEqual(m.pins.map(p => p.name), ['Host', 'Pinner']);
    const [first, second] = m.pins;

    cmd(studio, 'chat.pinEdit', { pid: first.id, text: 'Edited <b>note</b>' });
    m = await l.wait(x => x.t === 'chat-pins' && x.pins[0].text === 'Edited <b>note</b>');
    cmd(studio, 'chat.pinMove', { pid: second.id, dir: -1 });
    m = await l.wait(x => x.t === 'chat-pins' && x.pins[0].id === second.id);

    // Listeners cannot pin.
    cmd(l, 'chat.pinAdd', { text: 'spam' });
    assert.match((await l.wait(x => x.t === 'error')).message, /Not allowed/);

    // Five at most.
    for (let i = 0; i < 3; i++) cmd(studio, 'chat.pinAdd', { text: 'note ' + i });
    await l.wait(x => x.t === 'chat-pins' && x.pins.length === 5);
    cmd(studio, 'chat.pinAdd', { text: 'one too many' });
    assert.match((await studio.wait(x => x.t === 'error')).message, /Up to 5/);

    // Kept on disk, and a newcomer sees them straight away.
    const saved = JSON.parse(fs.readFileSync(path.join(DATA, 'pins.json'), 'utf8'));
    assert.equal(saved.length, 5);
    const late = publicWs(); await late.open();
    m = await late.wait(x => x.t === 'welcome');
    assert.equal(m.pins.length, 5);

    // The day's log and chat transcript are written as it happens.
    studio.send({ t: 'log', kind: 'deadair', text: 'Dead air - nothing is going out' });
    await new Promise(r => setTimeout(r, 200));
    const logs = fs.readdirSync(path.join(DATA, 'logs'));
    const day = logs.find(f => f.endsWith('.log')), chat = logs.find(f => f.endsWith('.chat.txt'));
    assert.ok(day && chat, 'log files exist');
    const text = fs.readFileSync(path.join(DATA, 'logs', day), 'utf8');
    assert.match(text, /studio\s+Studio window connected/);
    assert.match(text, /deadair\s+Dead air - nothing is going out/);
    assert.match(fs.readFileSync(path.join(DATA, 'logs', chat), 'utf8'), /Pinner: great show tonight/);
    // A listener cannot write to the log.
    l.send({ t: 'log', kind: 'x', text: 'forged' });
    await new Promise(r => setTimeout(r, 150));
    assert.doesNotMatch(fs.readFileSync(path.join(DATA, 'logs', day), 'utf8'), /forged/);

    cmd(studio, 'chat.unpin', {});
    studio.close(); l.close(); late.close();
    await new Promise(r => setTimeout(r, 400));
});

test('tracks: projects, takes and exports live on this PC, audio only, studio only', async () => {
    const j = async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) });
    let r = await j(await fetch(`${STUDIO}/api/daw/projects`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Beat one' }) }));
    assert.equal(r.status, 200);
    const id = r.body.id;
    assert.match(id, /^[a-f0-9]{12}$/);

    // A take goes in only if it is audio.
    r = await j(await fetch(`${STUDIO}/api/daw/projects/${id}/audio`, { method: 'POST', body: Buffer.from('<script>alert(1)</script> not audio at all') }));
    assert.equal(r.status, 415);
    r = await j(await fetch(`${STUDIO}/api/daw/projects/${id}/audio`, { method: 'POST', body: globalThis.WAV }));
    assert.equal(r.status, 200);
    const file = r.body.file;
    assert.match(file, /^[a-f0-9]{16}\.wav$/);
    const got = await fetch(`${STUDIO}/api/daw/projects/${id}/audio/${file}`);
    assert.equal(got.status, 200);
    assert.equal(Buffer.from(await got.arrayBuffer()).length, globalThis.WAV.length);

    // The project keeps its shape; junk is dropped.
    r = await j(await fetch(`${STUDIO}/api/daw/projects/${id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
        name: 'Beat one', files: { [file]: { name: 'take', ch: 1, dur: 0.02 }, '../../config.json': {} },
        tracks: [{ id: 't1', name: 'Vox', vol: 9, pan: -5, mute: false, solo: true, input: 'mic-1', inputName: 'RC-505', evil: 1 }],
        clips: [{ id: 'c1', track: 't1', file, start: 1.5, offset: 0, dur: 0.02 }, { id: 'c2', track: 't1', file: '../../config.json', start: 0, offset: 0, dur: 1 }]
    }) }));
    assert.equal(r.status, 200);
    const p = await (await fetch(`${STUDIO}/api/daw/projects/${id}`)).json();
    assert.deepEqual(Object.keys(p.files), [file]);
    assert.equal(p.clips.length, 1);
    assert.deepEqual([p.tracks[0].vol, p.tracks[0].pan, p.tracks[0].inputName, p.tracks[0].evil], [2, -1, 'RC-505', undefined]);
    const list = await (await fetch(`${STUDIO}/api/daw/projects`)).json();
    assert.ok(list.some(x => x.id === id && x.name === 'Beat one' && x.clips === 1));

    // Exports land in the project's exports folder with a readable name.
    r = await j(await fetch(`${STUDIO}/api/daw/projects/${id}/export?name=${encodeURIComponent('Beat one - mix')}`, { method: 'POST', body: globalThis.WAV }));
    assert.equal(r.body.file, 'Beat one - mix.wav');
    assert.ok(fs.existsSync(path.join(DATA, 'daw', id, 'exports', 'Beat one - mix.wav')));

    // Nothing here from outside the host PC, and no wandering paths.
    assert.ok([401, 403].includes((await fetch(`${PUBLIC}/api/daw/projects`)).status));
    assert.ok([401, 403].includes((await fetch(`${PUBLIC}/api/daw/projects/${id}/audio/${file}`)).status));
    assert.equal((await fetch(`${STUDIO}/api/daw/projects/${id}/audio/..%2F..%2Fconfig.json`)).status, 404);
    assert.equal((await fetch(`${STUDIO}/api/daw/projects/zzz/audio`, { method: 'POST', body: globalThis.WAV })).status, 404);

    r = await j(await fetch(`${STUDIO}/api/daw/projects/${id}`, { method: 'DELETE' }));
    assert.equal(r.status, 200);
    assert.ok(!fs.existsSync(path.join(DATA, 'daw', id)));
});

test('tracks round two: settings kept, a mix into the library, a voicemail onto a pad', async () => {
    const post = (u, body, json) => fetch(STUDIO + u, { method: 'POST', body: json ? JSON.stringify(body) : body, headers: json ? { 'Content-Type': 'application/json' } : {} });
    const id = (await (await post('/api/daw/projects', { name: 'Round two' }, true)).json()).id;

    // Per-track EQ/FX and mastering survive a save, clamped to sane ranges.
    await post('/api/daw/projects/' + id, {
        name: 'Round two', files: {}, clips: [],
        tracks: [{ id: 't1', name: 'Vox', vol: 1, pan: 0, eq: { low: 40, mid: -3, high: 2, limit: 1 }, fx: { on: true, echo: 3, reverb: 0.4, tele: 1, robot: 0, delayMs: 5 } }],
        master: { on: true, preset: 'voice', low: -2, mid: 2, high: 3, threshold: -90, ratio: 3, attack: 0.01, release: 0.2, makeup: 4, ceiling: -1, target: -14 }
    }, true);
    const p = await (await fetch(STUDIO + '/api/daw/projects/' + id)).json();
    assert.deepEqual(p.tracks[0].eq, { low: 12, mid: -3, high: 2, limit: true });
    assert.deepEqual(p.tracks[0].fx, { on: true, echo: 1, reverb: 0.4, tele: true, robot: false, delayMs: 60 });
    assert.equal(p.master.threshold, -60);
    assert.equal(p.master.target, -14);
    assert.equal(p.master.preset, 'voice');

    // A mix goes into the library, findable and playable.
    let r = await post(`/api/daw/projects/${id}/library?name=${encodeURIComponent('Round two')}`, globalThis.WAV);
    assert.equal(r.status, 200);
    const t = await r.json();
    assert.equal(t.file, 'Round two.wav');
    assert.ok(fs.existsSync(path.join(DATA, 'made in tracks', 'Round two.wav')));
    assert.equal((await fetch(STUDIO + '/media/track/' + t.id)).status, 200);
    r = await post(`/api/daw/projects/${id}/library?name=x`, Buffer.from('nope, not audio, not at all'));
    assert.equal(r.status, 415);

    // A voicemail onto the soundboard: a copy, the voicemail stays.
    const mp3 = Buffer.concat([Buffer.from([0xFF, 0xFB, 0x90, 0x00]), Buffer.alloc(3000)]);
    await fetch(PUBLIC + '/api/voicemail?name=Padme', { method: 'POST', body: globalThis.WAV, headers: { 'CF-Connecting-IP': '192.0.2.77' } });
    const vid = (await (await fetch(STUDIO + '/api/voicemail/pending')).json()).ids[0];
    await post(`/api/voicemail/${vid}/clean?seconds=2`, mp3);
    r = await post(`/api/voicemail/${vid}/to-pad`, '');
    assert.equal(r.status, 200);
    const pad = await r.json();
    assert.equal(pad.file, 'vm - Padme.mp3');
    assert.equal(pad.label, 'Padme');
    assert.ok((await (await fetch(STUDIO + '/api/sfx')).json()).includes('vm - Padme.mp3'));
    assert.equal((await fetch(STUDIO + '/api/voicemail/file/' + vid)).status, 200);
    assert.ok([401, 403].includes((await fetch(PUBLIC + `/api/voicemail/${vid}/to-pad`, { method: 'POST' })).status));
    assert.equal((await post('/api/voicemail/aaaaaaaaaaaaaaaaaa/to-pad', '')).status, 404);

    await fetch(STUDIO + '/api/voicemail/' + vid, { method: 'DELETE' });
    await fetch(STUDIO + '/api/daw/projects/' + id, { method: 'DELETE' });
});

test('while live, what plays is noted on the recording clock: json, chapter-style txt, Audacity labels', async () => {
    const studio = studioWs(); await studio.open();
    await studio.wait(x => x.t === 'control');
    const audio = new WebSocket(`ws://127.0.0.1:${SP}/audio`, { headers: { Origin: STUDIO } });
    await new Promise((r, j) => { audio.once('open', r); audio.once('error', j); });
    const pause = (ms = 80) => new Promise(r => setTimeout(r, ms));
    const secs = async (s) => { audio.send(Buffer.alloc(Math.round(16000 * s))); await pause(); };   // 128 kbps
    const song = async (src, ev, meta) => { studio.send({ t: 'song', src, ev, meta }); await pause(); };

    // Already playing before the show starts: noted as continued from 0.
    await song('deck', 'start', { kind: 'song', title: 'Intro Theme', artist: 'FPFM' });
    cmd(studio, 'live.start', { show: 'Songs test' });
    const file = (await studio.wait(x => x.t === 'control' && x.state.live.on)).state.rec.file;
    await pause();
    await secs(1.5);
    await song('deck', 'end');
    await song('deck', 'start', { kind: 'request', title: 'Roygbiv', artist: 'Boards of Canada', album: 'Music Has the Right', requestedBy: 'Night Owl' });
    await secs(3);
    await song('deck', 'end');                                   // paused…
    await secs(1);
    await song('deck', 'start', { kind: 'request', title: 'Roygbiv', artist: 'Boards of Canada', requestedBy: 'Night Owl', continued: true });
    await secs(2);
    await song('deck', 'start', { kind: 'song', title: 'Skipped', artist: 'Nobody' });   // replaces, then…
    await secs(0.5);
    await song('deck', 'start', { kind: 'voicemail', title: 'Kewle', artist: 'hello' }); // …a blip under 1 s is dropped
    await secs(2);
    await song('tracks', 'start', { kind: 'tracks', title: 'Beat one' });              // Tracks alongside the deck
    await secs(1);
    // A listener cannot write notes.
    const l = publicWs(); await l.open();
    l.send({ t: 'song', src: 'deck', ev: 'start', meta: { title: 'forged' } });
    await pause();
    cmd(studio, 'live.stop', {});
    await studio.wait(x => x.t === 'control' && !x.state.live.on);
    await pause(300);

    const base = path.join(DATA, 'recordings', file.replace(/\.mp3$/, ''));
    const j = JSON.parse(fs.readFileSync(base + '.songs.json', 'utf8'));
    assert.equal(j.recording, file);
    const got = j.songs.map(s => [s.kind, s.title, s.start, s.end, s.continued]);
    assert.deepEqual(got, [
        ['song', 'Intro Theme', 0, 1.5, true],
        ['request', 'Roygbiv', 1.5, 4.5, false],
        ['request', 'Roygbiv', 5.5, 7.5, true],
        ['voicemail', 'Kewle', 8, 11, false],
        ['tracks', 'Beat one', 10, 11, false]
    ]);
    assert.equal(j.songs[1].requestedBy, 'Night Owl');
    assert.equal(j.songs[1].album, 'Music Has the Right');
    const txt = fs.readFileSync(base + '.songs.txt', 'utf8').trim().split('\n');
    assert.deepEqual(txt, [
        '0:00:00 Intro Theme — FPFM (continued)',
        '0:00:01 Roygbiv — Boards of Canada (requested by Night Owl)',
        '0:00:05 Roygbiv — Boards of Canada (requested by Night Owl) (continued)',
        '0:00:08 Voicemail: Kewle',
        '0:00:10 Tracks: Beat one'
    ]);
    const labels = fs.readFileSync(base + '.labels.txt', 'utf8');
    assert.match(labels, /^1\.500\t4\.500\t♪ Roygbiv — Boards of Canada \(requested by Night Owl\)$/m);
    assert.doesNotMatch(labels + JSON.stringify(j), /forged|Skipped/);
    const list = await (await fetch(`${STUDIO}/api/recordings`)).json();
    assert.ok(list.find(r => r.file === file).songs);
    assert.equal((await fetch(`${STUDIO}/recordings/${encodeURIComponent(file.replace(/\.mp3$/, '.songs.json'))}`)).status, 200);

    audio.close(); studio.close(); l.close();
    await pause(400);
});

test('live alerts: sent by hand, to the apps (status.ping) and ntfy; no web-push sign-ups any more', async () => {
    // A pretend ntfy, on this machine.
    const got = [];
    const fake = http.createServer((req, res) => {
        const parts = []; req.on('data', d => parts.push(d));
        req.on('end', () => { got.push({ url: req.url, headers: req.headers, body: Buffer.concat(parts) }); res.writeHead(200); res.end(); });
    });
    await new Promise(r => fake.listen(17789, '127.0.0.1', r));
    try {
        const studio = studioWs(); await studio.open();
        await studio.wait(x => x.t === 'control');
        cmd(studio, 'station.update', { alerts: { ntfyServer: 'http://127.0.0.1:17789', ntfyTopic: 'station-test', url: 'https://station.example/' } });
        await studio.wait(x => x.t === 'control' && x.state.config.alerts && x.state.config.alerts.ntfyTopic === 'station-test');

        // The retired web-push pieces are gone: no key in the status, no sign-up address.
        const status = await (await fetch(PUBLIC + '/api/status')).json();
        assert.equal(status.station.push, undefined);
        assert.ok([401, 403, 404].includes((await fetch(PUBLIC + '/api/push/subscribe', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: '{}' })).status));

        // Listeners cannot send alerts.
        const l = publicWs(); await l.open();
        cmd(l, 'push.send', { title: 'spam' });
        assert.match((await l.wait(x => x.t === 'error')).message, /Not allowed/);

        // The host sends one.
        cmd(studio, 'push.send', { title: 'Test FM is live', body: 'The host is on air — tap to listen ✨' });
        const note = await studio.wait(x => x.t === 'notice' && /Ping sent/.test(x.text), 8000);
        assert.match(note.text, /Ping sent to ntfy/);

        // ntfy got it, with a tap-to-open link; non-ASCII survives.
        const n = got.find(g => g.url === '/station-test');
        assert.equal(n.headers.title, 'Test FM is live');
        assert.equal(n.headers.click, 'https://station.example/');
        assert.equal(n.body.toString('utf8'), 'The host is on air — tap to listen ✨');

        // The apps see the latest ping in the status for an hour; the studio sees it was sent.
        const st = await studio.wait(x => x.t === 'control' && x.state.alerts && x.state.alerts.last);
        assert.equal(st.state.alerts.last.ntfy, true);
        assert.equal((await (await fetch(PUBLIC + '/api/status')).json()).ping.title, 'Test FM is live');

        // Not twice in a row.
        cmd(studio, 'push.send', {});
        assert.match((await studio.wait(x => x.t === 'error')).message, /just sent one/);

        cmd(studio, 'station.update', { alerts: { ntfyTopic: '' } });
        studio.close(); l.close();
        await new Promise(r => setTimeout(r, 400));
    } finally { fake.close(); }
});

test('name colours: a listener picks one from the palette; anything else gets them their own from their name', async () => {
    const a = publicWs(); await a.open();
    a.send({ t: 'hello', name: 'Painted', color: '#5aa0ff' });
    a.send({ t: 'chat', text: 'blue me' });
    let m = await a.wait(x => x.t === 'chat' && x.msg.text === 'blue me');
    assert.equal(m.msg.color, '#5aa0ff');
    a.send({ t: 'hello', name: 'Painted', color: 'red; background:url(x)' });
    a.send({ t: 'chat', text: 'plain me' });
    m = await a.wait(x => x.t === 'chat' && x.msg.text === 'plain me');
    assert.match(m.msg.color, /^#[0-9a-f]{6}$/, 'never no colour: a name always stands out from the words');
    assert.notEqual(m.msg.color, '#5aa0ff', 'the picked one is forgotten');
    assert.notEqual(m.msg.color, '#ffffff');
    a.close();
});

test('the Hall\'s speaker boxes: callers on air with their look (or Anonymous), who is talking, a voicemail', async () => {
    const studio = studioWs(); await studio.open();
    await studio.wait(x => x.t === 'control');
    cmd(studio, 'live.start', {}); cmd(studio, 'calls.open', { open: true });
    await studio.wait(x => x.t === 'control' && x.state.config.calls.open);

    // Someone in the Hall, watching.
    const w = publicWs(); await w.open();
    w.send({ t: 'hello', name: 'Watcher' });
    w.send({ t: 'hall-join', look: { skin: 1 } });
    await w.wait(x => x.t === 'hall-welcome');

    // A caller from the Hall sends their look; one from elsewhere sends none.
    const look = { skin: 3, hair: 2, hairColor: 4, shirt: 3, pants: 1, extra: 2, top: 1, face: 3, back: 0, ride: 0 };
    const a = publicWs(); await a.open();
    a.send({ t: 'hello', name: 'Looky' });
    a.send({ t: 'call', look });
    const b = publicWs(); await b.open();
    b.send({ t: 'hello', name: 'Webby' });
    b.send({ t: 'call' });
    const roster = await studio.wait(x => x.t === 'roster' && x.people.length >= 2 && x.people.some(p => p.name === 'Webby'));
    const ida = roster.people.find(p => p.name === 'Looky').id, idb = roster.people.find(p => p.name === 'Webby').id;
    cmd(studio, 'call.state', { id: ida, state: 'onair' });
    cmd(studio, 'call.state', { id: idb, state: 'onair' });
    let m = await w.wait(x => x.t === 'hall-booth' && x.calls.length === 2);
    assert.deepEqual(m.calls.map(c => c.n), ['Looky', 'Webby']);
    assert.deepEqual(m.calls[0].l, look);
    assert.equal(m.calls[1].l, null, 'no look: Anonymous');

    // The studio's levels say who's talking.
    studio.send({ t: 'levels', l: { voice: 0.3, host: 0.3, ['peer-' + idb]: 0.4 } });
    m = await w.wait(x => x.t === 'hall-booth' && x.host && x.calls.some(c => c.n === 'Webby' && c.talk));
    assert.equal(m.calls.find(c => c.n === 'Looky').talk, false);
    m = await w.wait(x => x.t === 'hall-booth' && !x.host && x.calls.every(c => !c.talk), 3000);

    // Hanging up: the boxes go.
    cmd(studio, 'call.drop', { id: ida }); cmd(studio, 'call.drop', { id: idb });
    await w.wait(x => x.t === 'hall-booth' && x.calls.length === 0);

    // A voicemail on air: its sender's box (Anonymous when there's no look).
    studio.send({ t: 'song', src: 'deck', ev: 'start', meta: { kind: 'voicemail', title: 'Someone - hi', vmId: 'nope' } });
    m = await w.wait(x => x.t === 'hall-booth' && x.vm);
    assert.deepEqual([m.vm.n, m.vm.l], ['Anonymous', null]);
    studio.send({ t: 'song', src: 'deck', ev: 'end' });
    await w.wait(x => x.t === 'hall-booth' && !x.vm);

    cmd(studio, 'live.stop', {});
    for (const c of [a, b, w, studio]) c.close();
});

test('the Hall while live: music from the deck even after the studio\'s socket blips, and the room delay goes out with the stage', async () => {
    const studio = studioWs(); await studio.open();
    await studio.wait(x => x.t === 'control');
    cmd(studio, 'hall.set', { delay: 4, intro: { on: false, secs: 3 } });
    await studio.wait(x => x.t === 'control' && x.state.hall.delay === 4);
    cmd(studio, 'live.start', {});
    await studio.wait(x => x.t === 'control' && x.state.live.on);
    const w = publicWs(); await w.open();
    w.send({ t: 'hello', name: 'Ears' });
    w.send({ t: 'hall-join', look: { skin: 1 } });
    const wel = await w.wait(x => x.t === 'hall-welcome');
    assert.equal(wel.air.delay, 4);
    assert.equal(wel.air.music, false);
    // No 'song' (that went with the old socket): the deck playing is enough.
    studio.send({ t: 'studio-state', state: { deck: { playing: true, queue: [] } } });
    const m = await w.wait(x => x.t === 'hall-air' && x.music);
    assert.equal(m.delay, 4);
    studio.send({ t: 'studio-state', state: { deck: { playing: false, queue: [] } } });
    await w.wait(x => x.t === 'hall-air' && !x.music);
    cmd(studio, 'live.stop');
    await studio.wait(x => x.t === 'control' && !x.state.live.on);
    cmd(studio, 'hall.set', { delay: 0 });
    await studio.wait(x => x.t === 'control' && x.state.hall.delay === 0);
    studio.close(); w.close();
    await new Promise(r => setTimeout(r, 300));
});

test('chat commands: /nick renames (and says so), /afk flags you till you speak, mentioning someone away tells you, /help; none of them is posted', async () => {
    const a = publicWs(); await a.open();
    const b = publicWs(); await b.open();
    a.send({ t: 'hello', name: 'Nicky' }); b.send({ t: 'hello', name: 'Bee' });
    a.send({ t: 'chat', text: '/nick Nicholas' });
    const n = await a.wait(x => x.t === 'named' && x.nick);
    assert.equal(n.name, 'Nicholas'); assert.equal(n.nick, true);
    await b.wait(x => x.t === 'chat' && x.msg.role === 'system' && /Nicky is now known as Nicholas/.test(x.msg.text));
    a.send({ t: 'chat', text: '/nick Again' });
    await a.wait(x => x.t === 'chat' && x.msg.mine && /every few seconds/.test(x.msg.text));
    a.send({ t: 'chat', text: '/brb getting coffee' });
    await a.wait(x => x.t === 'chat' && x.msg.mine && /marked away: getting coffee/.test(x.msg.text));
    b.send({ t: 'chat', text: 'hey @Nicholas you there?' });
    const told = await b.wait(x => x.t === 'chat' && x.msg.mine && /Nicholas is away: getting coffee/.test(x.msg.text));
    assert.equal(told.msg.role, 'system');
    a.send({ t: 'chat', text: 'back now' });
    await a.wait(x => x.t === 'chat' && x.msg.mine && /Welcome back/.test(x.msg.text));
    b.send({ t: 'chat', text: '/help' });
    await b.wait(x => x.t === 'chat' && x.msg.mine && /\/nick/.test(x.msg.text) && /\/afk/.test(x.msg.text));
    b.send({ t: 'chat', text: '/xyzzy' });
    await b.wait(x => x.t === 'chat' && x.msg.mine && /no \/xyzzy/.test(x.msg.text));
    b.send({ t: 'chat', text: '/r/music is great' });
    await b.wait(x => x.t === 'chat' && x.msg.text === '/r/music is great' && !x.msg.mine);
    assert.ok(!a.msgs.some(x => x.t === 'chat' && /^\/(nick|brb|help|xyzzy)/.test(x.msg.text)), 'commands never reach the chat');
    a.close(); b.close();
});

test('more chat commands: /me, /roll and /fortune go to everyone marked; /ignore hides someone (and /unignore); /who, /np; emotes need the room', async () => {
    const a = publicWs(); await a.open();
    const b = publicWs(); await b.open();
    a.send({ t: 'hello', name: 'Ann' }); b.send({ t: 'hello', name: 'Ben' });
    a.send({ t: 'chat', text: '/me waves hello' });
    let m = await b.wait(x => x.t === 'chat' && x.msg.name === 'Ann' && x.msg.me);
    assert.equal(m.msg.text, 'waves hello');
    a.send({ t: 'chat', text: '/roll 6' });
    m = await b.wait(x => x.t === 'chat' && x.msg.dice && /^🎲 rolled [1-6] \(6\)/.test(x.msg.text));
    a.send({ t: 'chat', text: '/fortune' });
    m = await b.wait(x => x.t === 'chat' && x.msg.dice && /^🔮 Your fortune: /.test(x.msg.text));
    assert.match(m.msg.tint, /^#[0-9a-f]{6}$/);
    b.send({ t: 'chat', text: '/ignore @ann' });
    const ig = await b.wait(x => x.t === 'ignore');
    assert.deepEqual(ig.names, ['ann']);
    a.send({ t: 'chat', text: 'can you see me' });
    await a.wait(x => x.t === 'chat' && x.msg.text === 'can you see me');
    b.send({ t: 'chat', text: '/who' });
    const who = await b.wait(x => x.t === 'chat' && x.msg.mine && /listening/.test(x.msg.text));
    assert.match(who.msg.text, /Ann/); assert.match(who.msg.text, /Ben/);
    assert.ok(!b.msgs.some(x => x.t === 'chat' && x.msg.text === 'can you see me'), 'ignored');
    b.send({ t: 'chat', text: '/unignore Ann' });
    await b.wait(x => x.t === 'ignore' && x.names.length === 0);
    a.send({ t: 'chat', text: 'and now?' });
    await b.wait(x => x.t === 'chat' && x.msg.text === 'and now?');
    b.send({ t: 'chat', text: '/np' });
    await b.wait(x => x.t === 'chat' && x.msg.mine && /playing/i.test(x.msg.text));
    b.send({ t: 'chat', text: '/dance' });
    await b.wait(x => x.t === 'chat' && x.msg.mine && /Walk into The Hall/.test(x.msg.text));
    b.send({ t: 'chat', text: '/67' });
    await b.wait(x => x.t === 'chat' && x.msg.mine && /Walk into The Hall first, then \/67 /.test(x.msg.text));
    a.close(); b.close();
});

test('network: listing in the status, and a show that hands its listeners on', async () => {
    const studio = studioWs(); await studio.open();
    await studio.wait(x => x.t === 'control');
    let status = await (await fetch(PUBLIC + '/api/status')).json();
    assert.equal(status.station.network, 'private');
    cmd(studio, 'station.update', { network: { listing: 'unlisted', directory: 'https://dir.example.org/some/path' } });
    await studio.wait(x => x.t === 'control' && x.state.config.network.listing === 'unlisted');
    status = await (await fetch(PUBLIC + '/api/status')).json();
    assert.equal(status.station.network, 'unlisted');
    const net = await (await fetch(STUDIO + '/api/network')).json();
    assert.equal(net.directory, 'https://dir.example.org');
    assert.equal((await fetch(PUBLIC + '/api/network')).status >= 400, true);       // studio only

    cmd(studio, 'live.start', { show: 'Hand-off test' });
    await studio.wait(x => x.t === 'control' && x.state.live && x.state.live.on);
    cmd(studio, 'live.stop', { handoff: { name: 'Next FM', url: 'https://next.example.org/listen' } });
    await studio.wait(x => x.t === 'control' && !x.state.live.on);
    status = await (await fetch(PUBLIC + '/api/status')).json();
    assert.deepEqual(status.handoff, { name: 'Next FM', url: 'https://next.example.org' });

    // A bad address is ignored; going live again clears it.
    cmd(studio, 'live.start', {});
    await studio.wait(x => x.t === 'control' && x.state.live && x.state.live.on);
    cmd(studio, 'live.stop', { handoff: { name: 'x', url: 'javascript:alert(1)' } });
    await studio.wait(x => x.t === 'control' && !x.state.live.on);
    status = await (await fetch(PUBLIC + '/api/status')).json();
    assert.equal(status.handoff, null);
    cmd(studio, 'station.update', { network: { listing: 'private', directory: '' } });
    studio.close();
});
