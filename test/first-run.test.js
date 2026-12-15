/* The studio's first-run page: its answers are checked and kept, a skipped
   question changes nothing, it is the studio's alone, and songs sent from
   the browser land in the station's music folder and nowhere else. */

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '..');
const SP = 17788, PP = 17789;
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'selfcast-firstrun-'));
let engine;

before(async () => {
    fs.writeFileSync(path.join(data, 'config.json'), JSON.stringify({ ports: { studio: SP, public: PP }, tunnel: { mode: 'off' }, hall: { intro: { on: false } } }));
    engine = spawn(process.execPath, ['engine/main.js', '--no-open', '--no-tunnel'], { cwd: ROOT, env: { ...process.env, LT_DATA: data, LT_NO_EMOTE_SEED: '1' }, stdio: 'pipe' });
    await new Promise((res, rej) => {
        engine.stdout.on('data', (d) => { if (/Public/.test(d)) res(); });
        engine.on('exit', (c) => rej(new Error('engine exited ' + c)));
        setTimeout(() => rej(new Error('engine did not start')), 8000);
    });
});
after(() => { if (engine) engine.kill(); });

function call(port, method, p, body) {
    return new Promise((resolve, reject) => {
        const buf = body == null ? null : Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body));
        const r = http.request({ host: '127.0.0.1', port, path: p, method, headers: { host: `127.0.0.1:${port}`, ...(buf ? { 'content-length': buf.length } : {}) } }, (res) => {
            let s = '';
            res.on('data', (d) => { s += d; });
            res.on('end', () => { let j = null; try { j = JSON.parse(s); } catch {} resolve({ status: res.statusCode, body: j }); });
        });
        r.on('error', reject);
        r.end(buf || undefined);
    });
}
const saved = () => JSON.parse(fs.readFileSync(path.join(data, 'config.json'), 'utf8'));

test('a new station starts with the page open, private, in the classic look', async () => {
    const r = await call(SP, 'GET', '/api/setup');
    assert.equal(r.status, 200);
    assert.equal(r.body.done, false);
    assert.equal(r.body.network, 'private');
    assert.equal(r.body.station.look, 'classic');
    assert.equal(r.body.looks.length, 6);
    assert.equal(r.body.site.mode, 'own');
});

test('only the studio can read or answer it', async () => {
    assert.notEqual((await call(PP, 'GET', '/api/setup')).status, 200);
    assert.notEqual((await call(PP, 'POST', '/api/setup', { network: 'public' })).status, 200);
    assert.equal(saved().network.listing, 'private');
});

test('answers are checked, then kept', async () => {
    let r = await call(SP, 'POST', '/api/setup', { station: { name: '  Night  Owl\nRadio ', hostName: 'Sam', tagline: 'Late music', accent: '#12AB34', autoAccent: '#00ccff', look: 'teletext' } });
    assert.equal(r.status, 200);
    let c = saved();
    assert.deepEqual([c.station.name, c.station.hostName, c.station.accent, c.station.look], ['Night Owl Radio', 'Sam', '#12ab34', 'teletext']);

    for (const bad of [{ station: { look: 'neon' } }, { station: { accent: 'red' } }, { site: { mode: 'myspace' } },
        { site: { mode: 'existing', url: '' } }, { site: { mode: 'existing', url: 'javascript:alert(1)' } },
        { video: { channel: 'not a channel at all' } }, { network: 'everyone' }]) {
        r = await call(SP, 'POST', '/api/setup', bad);
        assert.equal(r.status, 400, JSON.stringify(bad));
    }
    c = saved();
    assert.equal(c.station.look, 'teletext');
    assert.equal(c.site.mode, 'own');

    r = await call(SP, 'POST', '/api/setup', { site: { mode: 'existing', url: 'example.com/radio/' }, chat: { chattable: 'https://chattable.net/?chat=owls', toChattable: true },
        video: { channel: '@nightowl', match: 'radio', tvName: 'Owl TV' }, network: 'unlisted' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    c = saved();
    assert.equal(c.site.mode, 'existing');
    assert.equal(c.station.url, 'https://example.com/radio');
    assert.equal(c.station.chattable, 'owls');
    assert.equal(c.chat.toChattable.on, true);
    assert.deepEqual([c.tv.channel, c.tv.on, c.tv.match, c.station.tvName], ['@nightowl', true, 'radio', 'Owl TV']);
    assert.equal(c.network.listing, 'unlisted');
    assert.equal(c.setup.done, false);

    // The listener page learns the look.
    const st = await call(PP, 'GET', '/api/status');
    assert.equal(st.body.station.look, 'teletext');
});

test('a skipped question changes nothing; Finish closes the page', async () => {
    const before = saved();
    const r = await call(SP, 'POST', '/api/setup', { done: true });
    assert.equal(r.status, 200);
    assert.equal(r.body.done, true);
    const c = saved();
    assert.equal(c.station.name, before.station.name);
    assert.equal(c.network.listing, before.network.listing);
    assert.ok(c.setup.at > 0);
});

test('songs from the browser land in the station music folder, nowhere else', async () => {
    const mp3 = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(64)]);
    let r = await call(SP, 'POST', '/api/music/upload?name=' + encodeURIComponent('Song One.mp3') + '&dir=' + encodeURIComponent('Album/Disc 1'), mp3);
    assert.equal(r.status, 200);
    assert.ok(fs.existsSync(path.join(data, 'music', 'Album', 'Disc 1', 'Song One.mp3')));

    r = await call(SP, 'POST', '/api/music/upload?name=' + encodeURIComponent('../../escape.mp3') + '&dir=' + encodeURIComponent('../../..'), mp3);
    assert.equal(r.status, 200);
    assert.ok(fs.existsSync(path.join(data, 'music', 'escape.mp3')));
    assert.ok(!fs.existsSync(path.join(data, '..', 'escape.mp3')));

    r = await call(SP, 'POST', '/api/music/upload?name=run.exe', mp3);
    assert.equal(r.status, 415);
    r = await call(PP, 'POST', '/api/music/upload?name=x.mp3', mp3);
    assert.notEqual(r.status, 200);
    assert.ok(saved().music.folders.includes(path.join(data, 'music')));
});

test('the listener page has every look, and carries the station look when saved as one file', async () => {
    const css = fs.readFileSync(path.join(ROOT, 'web', 'css', 'listen.css'), 'utf8');
    for (const id of ['classic', 'teletext', 'msdos', 'win95', 'amber', 'comic']) assert.match(css, new RegExp(`body\.look-${id} \{`), id);
    const r = await new Promise((resolve, reject) => {
        http.get({ host: '127.0.0.1', port: SP, path: '/api/export/listener', headers: { host: `127.0.0.1:${SP}` } }, (res) => {
            let s = ''; res.on('data', (d) => { s += d; }); res.on('end', () => resolve(s));
        }).on('error', reject);
    });
    assert.match(r, /body\.look-win95 \{/);
    assert.match(r, /"look":"teletext"/);
});
