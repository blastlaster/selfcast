/* Keeping a Neocities site pointed at the studio: linking a key,
   uploading only what changed, never leaking a secret, and telling
   the pages the studio is gone on the way out. Neocities itself is
   played by a small local server. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'lt-pub-'));
const SP = 17782, PP = 17783, NP = 17784;
const STUDIO = `http://127.0.0.1:${SP}`;
const KEY = 'k-' + Math.random().toString(36).slice(2);
const uploads = [];          // [{ name, body }] per request
let neo, engine;

before(async () => {
    neo = http.createServer(async (req, res) => {
        const send = (code, o) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
        if (req.headers.authorization !== 'Bearer ' + KEY) return send(401, { result: 'error', error_type: 'invalid_auth', message: 'invalid credentials' });
        if (req.url === '/api/info') return send(200, { result: 'success', info: { sitename: 'teststation' } });
        if (req.url === '/api/upload') {
            const chunks = []; for await (const c of req) chunks.push(c);
            const form = await new Request('http://x', { method: 'POST', headers: { 'content-type': req.headers['content-type'] }, body: Buffer.concat(chunks) }).formData();
            const batch = [];
            for (const [name, file] of form.entries()) batch.push({ name, body: Buffer.from(await file.arrayBuffer()).toString('utf8') });
            uploads.push(batch);
            return send(200, { result: 'success', message: 'ok' });
        }
        send(404, { result: 'error' });
    }).listen(NP, '127.0.0.1');

    fs.writeFileSync(path.join(DATA, 'config.json'), JSON.stringify({
        ports: { studio: SP, public: PP }, tunnel: { mode: 'off' },
        station: { name: 'Pub FM', listenUrl: 'https://example.org/stream', chattable: 'pubroom' },
        source: { password: 'hunter2-stream-secret' }
    }));
    engine = spawn(process.execPath, ['engine/main.js', '--no-open', '--no-tunnel'], {
        env: { ...process.env, LT_DATA: DATA, LT_NO_EMOTE_SEED: '1', LT_NEOCITIES_API: `http://127.0.0.1:${NP}/api` }, stdio: 'pipe'
    });
    await new Promise((res, rej) => {
        engine.stdout.on('data', d => { if (/Public/.test(d)) res(); });
        engine.on('exit', c => rej(new Error('engine exited ' + c)));
        setTimeout(() => rej(new Error('engine did not start')), 8000);
    });
});
after(() => { engine.kill(); neo.close(); });

const post = (base, body) => fetch(base + '/api/publish', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify(body)
}).then(async r => ({ status: r.status, body: await r.json() }));

test('a site is linked and kept in step, and no secret goes with it', async () => {
    // A wrong key is refused, and nothing is kept.
    let r = await post(STUDIO, { key: 'nope', now: true });
    assert.equal(r.status, 400);
    assert.match(r.body.error, /API key/);
    assert.equal(uploads.length, 0);

    // The key is set only at the host PC, never through the public side.
    r = await post(`http://127.0.0.1:${PP}`, { key: KEY, now: true });
    assert.notEqual(r.status, 200);
    assert.equal(uploads.length, 0);

    // Linking checks the key, learns the site, and publishes the folder.
    r = await post(STUDIO, { key: KEY, now: true });
    assert.equal(r.status, 200);
    assert.equal(r.body.site, 'teststation');
    assert.equal(r.body.sent, 10);
    const names = uploads[0].map(f => f.name).sort();
    assert.deepEqual(names, ['selfcast/hall-25d.js', 'selfcast/hall-3d.js', 'selfcast/hall-art.js', 'selfcast/hall.css', 'selfcast/hall.js', 'selfcast/index.html', 'selfcast/led-banner.js', 'selfcast/listen.js', 'selfcast/rtc-client.js', 'selfcast/station.json']);
    const st = JSON.parse(uploads[0].find(f => f.name === 'selfcast/station.json').body);
    assert.equal(st.engine, '');                       // no tunnel: the studio is not reachable
    assert.equal(st.station.name, 'Pub FM');
    assert.equal(st.station.chattable, 'pubroom');
    assert.equal(st.station.push, undefined);           // web-push sign-ups were retired
    // The plain listener page finds the studio through the file beside it.
    assert.match(uploads[0].find(f => f.name === 'selfcast/index.html').body, /"pointer":"station.json"/);
    for (const f of uploads[0]) {
        assert.ok(!f.body.includes('hunter2-stream-secret'), f.name + ' leaks the stream password');
        assert.ok(!f.body.includes(KEY), f.name + ' leaks the API key');
    }

    // Nothing changed: nothing is sent.
    r = await post(STUDIO, { now: true });
    assert.equal(r.body.sent, 0);
    assert.equal(uploads.length, 1);

    // A station change reaches the site by itself (auto): station.json, and the
    // plain page that carries the name for when the file cannot be read. Not the scripts.
    const ws = new (await import('ws')).default(`ws://127.0.0.1:${SP}/ws`, { origin: STUDIO });
    await new Promise(res => ws.on('open', res));
    ws.send(JSON.stringify({ t: 'cmd', c: 'station.update', a: { station: { name: 'Pub FM Two' } } }));
    for (let i = 0; i < 50 && uploads.length < 2; i++) await new Promise(res => setTimeout(res, 100));
    ws.close();
    assert.equal(uploads.length, 2);
    assert.deepEqual(uploads[1].map(f => f.name).sort(), ['selfcast/index.html', 'selfcast/station.json']);
    assert.equal(JSON.parse(uploads[1].find(f => f.name === 'selfcast/station.json').body).station.name, 'Pub FM Two');

    // The console learns that a key is set — never the key.
    const cfg = JSON.parse(fs.readFileSync(path.join(DATA, 'config.json'), 'utf8'));
    assert.equal(cfg.publish.neocities.key, KEY);
    const pub = await fetch(`http://127.0.0.1:${PP}/api/status`).then(x => x.text());
    assert.ok(!pub.includes(KEY));
});

test('on the way out, the pages are told the studio is gone', async () => {
    // Windows cannot send a test process a real Ctrl+C, so drive the publisher itself
    // (with the key the first test linked, from the same throwaway data folder).
    process.env.LT_DATA = DATA;
    process.env.LT_NEOCITIES_API = `http://127.0.0.1:${NP}/api`;
    const { Publisher } = await import('../engine/publish.js');
    const p = new Publisher((engine) => [{ name: 'station.json', body: JSON.stringify({ engine }) }]);
    await p.publish('https://old-address.trycloudflare.com', { force: true });
    const before = uploads.length;
    await p.goodbye();
    assert.equal(uploads.length, before + 1);
    assert.equal(JSON.parse(uploads.at(-1)[0].body).engine, '');
    assert.equal(p.status().engine, '');
});

test('folder names cannot climb out of the site', async () => {
    process.env.LT_DATA = DATA;         // never the real data folder
    const { cleanDir } = await import('../engine/publish.js');
    assert.equal(cleanDir('../../etc'), 'etc');
    assert.equal(cleanDir('/radio//live/'), 'radio/live');
    assert.equal(cleanDir('.hidden'), 'hidden');
    assert.equal(cleanDir(''), 'selfcast');
});
