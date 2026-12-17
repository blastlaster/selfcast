/* The installer: its answers land in the station's settings, the studio
   answers to its web address (and nothing else), and a whole
   "on this computer" setup runs from piped answers. */

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import WebSocket from 'ws';

const ROOT = path.resolve(import.meta.dirname, '..');
const tmp = (name) => fs.mkdtempSync(path.join(os.tmpdir(), `selfcast-${name}-`));
const SP = 17786, PP = 17787;

function apply(data, answers) {
    return spawnSync(process.execPath, ['cli/apply.mjs'], { cwd: ROOT, input: JSON.stringify(answers), env: { ...process.env, LT_DATA: data }, encoding: 'utf8' });
}

test('apply writes the answers into config.json, the password only as a hash', () => {
    const data = tmp('apply');
    const r = apply(data, {
        tunnel: { mode: 'off', publicUrl: 'https://radio.example.com/' },
        studio: { url: 'https://radio.example.com:8443' },
        stream: { kind: 'existing', type: 'icecast', host: 'stream.example.com', port: '8000', mount: 'live', user: 'source', password: 'source-secret', listenUrl: 'https://stream.example.com:8000/live' },
        admin: { user: 'Admin', password: 'correct horse battery' }
    });
    assert.equal(r.status, 0, r.stderr);
    const raw = fs.readFileSync(path.join(data, 'config.json'), 'utf8');
    const c = JSON.parse(raw);
    assert.equal(c.tunnel.mode, 'off');
    assert.equal(c.tunnel.publicUrl, 'https://radio.example.com');
    assert.equal(c.studio.url, 'https://radio.example.com:8443');
    assert.equal(c.source.type, 'icecast');
    assert.equal(c.source.mount, '/live');
    assert.equal(c.source.port, 8000);
    assert.equal(c.source.password, 'source-secret');
    assert.equal(c.station.listenUrl, 'https://stream.example.com:8000/live');
    assert.equal(c.djs.length, 1);
    assert.equal(c.djs[0].user, 'admin');
    assert.ok(c.djs[0].hash && c.djs[0].salt);
    assert.ok(!raw.includes('correct horse battery'));
});

test('apply takes the stream from data/icecast.json when the server runs Icecast', () => {
    const data = tmp('ice');
    fs.writeFileSync(path.join(data, 'icecast.json'), JSON.stringify({ port: 8000, mount: '/stream', sourcePassword: 'abc123', adminPassword: 'def456' }));
    const r = apply(data, { stream: { kind: 'icecast', listenUrl: 'https://radio.example.com/stream' } });
    assert.equal(r.status, 0, r.stderr);
    const c = JSON.parse(fs.readFileSync(path.join(data, 'config.json'), 'utf8'));
    assert.deepEqual([c.source.type, c.source.host, c.source.port, c.source.mount, c.source.user, c.source.password],
        ['icecast', '127.0.0.1', 8000, '/stream', 'source', 'abc123']);
    assert.equal(c.station.listenUrl, 'https://radio.example.com/stream');
});

/* ---------- the studio on the web ---------- */

let engine;
before(async () => {
    const data = tmp('studio');
    fs.writeFileSync(path.join(data, 'config.json'), JSON.stringify({ ports: { studio: SP, public: PP }, tunnel: { mode: 'off' }, studio: { url: 'https://radio.example.com:8443' }, hall: { intro: { on: false } } }));
    engine = spawn(process.execPath, ['engine/main.js', '--no-open', '--no-tunnel'], { cwd: ROOT, env: { ...process.env, LT_DATA: data, LT_NO_EMOTE_SEED: '1' }, stdio: 'pipe' });
    await new Promise((res, rej) => {
        engine.stdout.on('data', (d) => { if (/Public/.test(d)) res(); });
        engine.on('exit', (c) => rej(new Error('engine exited ' + c)));
        setTimeout(() => rej(new Error('engine did not start')), 8000);
    });
});
after(() => { if (engine) engine.kill(); });

function req(method, headers) {
    return new Promise((resolve, reject) => {
        const r = http.request({ host: '127.0.0.1', port: SP, path: '/', method, headers }, (res) => { res.resume(); resolve(res.statusCode); });
        r.on('error', reject);
        r.end();
    });
}

test('the studio answers to its web address and to 127.0.0.1, nothing else', async () => {
    assert.equal(await req('GET', { host: 'radio.example.com:8443' }), 200);
    assert.equal(await req('GET', { host: `127.0.0.1:${SP}` }), 200);
    assert.equal(await req('GET', { host: 'evil.example:8443' }), 403);
    assert.equal(await req('GET', { host: 'radio.example.com' }), 403);          // not the studio's port
    assert.notEqual(await req('POST', { host: 'radio.example.com:8443', origin: 'https://radio.example.com:8443' }), 403);
    assert.equal(await req('POST', { host: 'radio.example.com:8443', origin: 'https://evil.example' }), 403);
    assert.equal(await req('POST', { host: 'radio.example.com:8443', origin: 'http://radio.example.com:8443' }), 403);   // https only
});

function wsOpens(origin, host) {
    return new Promise((resolve) => {
        const ws = new WebSocket(`ws://127.0.0.1:${SP}/ws`, { origin, headers: { host } });
        ws.on('open', () => { ws.close(); resolve(true); });
        ws.on('error', () => resolve(false));
    });
}

test('the studio socket opens from its web address only', async () => {
    assert.equal(await wsOpens('https://radio.example.com:8443', 'radio.example.com:8443'), true);
    assert.equal(await wsOpens('https://evil.example', 'radio.example.com:8443'), false);
    assert.equal(await wsOpens('https://radio.example.com:8443', 'evil.example'), false);
});

/* ---------- the whole thing, on this computer ---------- */

test('selfcast setup on this computer, from piped answers', () => {
    const home = tmp('home');
    // The station folder gets its packages from npm; the test lends it ours.
    fs.mkdirSync(path.join(home, 'node_modules'), { recursive: true });
    fs.cpSync(path.join(ROOT, 'node_modules', 'ws'), path.join(home, 'node_modules', 'ws'), { recursive: true });
    const answers = [
        '2',                        // on this computer
        '2',                        // no web address for now
        '1',                        // an existing stream
        '1',                        // Shoutcast 2
        'https://stream.example.com:8020/',
        '8020',
        '1',                        // stream id
        '',                         // no DJ name
        'sc-password',
        '',                         // the listen address it guesses
        'admin',
        'longenough1', 'longenough1',
        'y'
    ].join('\n') + '\n';
    const r = spawnSync(process.execPath, ['cli/selfcast.mjs', 'setup'], {
        cwd: ROOT, input: answers, encoding: 'utf8', timeout: 30000,
        env: { ...process.env, SELFCAST_HOME: home, SELFCAST_STATE_DIR: home, SELFCAST_NO_START: '1', SELFCAST_NO_BROWSER: '1', LT_DATA: '' }
    });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /Ready/);
    assert.ok(!r.stdout.includes('sc-password') && !r.stdout.includes('longenough1'), 'secrets are never echoed');
    const c = JSON.parse(fs.readFileSync(path.join(home, 'data', 'config.json'), 'utf8'));
    assert.equal(c.source.type, 'shoutcast2');
    assert.equal(c.source.host, 'stream.example.com');
    assert.equal(c.source.port, 8020);
    assert.equal(c.source.password, 'sc-password');
    assert.equal(c.station.listenUrl, 'https://stream.example.com:8020/stream');
    assert.equal(c.tunnel.mode, 'off');
    assert.equal(c.studio.url, '');
    assert.equal(c.djs[0].user, 'admin');
    assert.ok(fs.existsSync(path.join(home, 'engine', 'main.js')));
    assert.ok(fs.existsSync(path.join(home, process.platform === 'win32' ? 'start-station.cmd' : 'start-station.sh')));
    assert.equal(JSON.parse(fs.readFileSync(path.join(home, '.selfcast.json'), 'utf8')).where, 'pc');
});

test('selfcast update --here: new code in, old code out, settings and music kept', () => {
    const dir = tmp('update'), state = tmp('update-state');
    for (const d of ['engine', 'data', 'music', 'node_modules/ws']) fs.mkdirSync(path.join(dir, d), { recursive: true });
    fs.writeFileSync(path.join(dir, 'engine', 'gone-in-new-version.js'), '// old');
    fs.writeFileSync(path.join(dir, 'engine', 'main.js'), '// old');
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ version: '0.0.1' }));
    fs.copyFileSync(path.join(ROOT, 'package-lock.json'), path.join(dir, 'package-lock.json'));
    fs.writeFileSync(path.join(dir, 'data', 'config.json'), '{"station":{"name":"Kept FM"}}');
    fs.writeFileSync(path.join(dir, 'music', 'song.mp3'), 'tune');
    fs.writeFileSync(path.join(state, '.selfcast.json'), JSON.stringify({ where: 'pc', folder: dir }));
    const r = spawnSync(process.execPath, ['cli/selfcast.mjs', 'update'], { cwd: ROOT, env: { ...process.env, SELFCAST_STATE_DIR: state }, encoding: 'utf8', input: 'y\n' });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /0\.0\.1 → /);
    assert.ok(!fs.existsSync(path.join(dir, 'engine', 'gone-in-new-version.js')), 'old code goes');
    assert.equal(fs.readFileSync(path.join(dir, 'engine', 'main.js'), 'utf8'), fs.readFileSync(path.join(ROOT, 'engine', 'main.js'), 'utf8'));
    assert.equal(fs.readFileSync(path.join(dir, 'data', 'config.json'), 'utf8'), '{"station":{"name":"Kept FM"}}');
    assert.equal(fs.readFileSync(path.join(dir, 'music', 'song.mp3'), 'utf8'), 'tune');
});
