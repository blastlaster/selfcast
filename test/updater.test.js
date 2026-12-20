import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import { Updater, compare, repoOf, PARTS } from '../engine/updater.js';

test('versions and the repository', () => {
    assert.equal(compare('v0.2.0', '0.1.9'), 1);
    assert.equal(compare('0.1.0', 'v0.1.0'), 0);
    assert.equal(compare('0.10.0', '0.9.3'), 1);
    assert.equal(compare('1.0.0', '1.0.1'), -1);
    assert.equal(repoOf({ repository: { url: 'https://github.com/blastlaster/selfcast' } }), 'blastlaster/selfcast');
    assert.equal(repoOf({ repository: 'git+https://github.com/a/b.git' }), 'a/b');
    assert.equal(repoOf({ repository: 'github:a/b' }), 'a/b');
    assert.equal(repoOf({}), '');
});

/** A station folder at `version`, and a GitHub stand-in serving release `next` as a tarball. */
function station(version, extra = {}) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-upd-'));
    const data = path.join(root, 'data');
    fs.mkdirSync(data);
    const code = (dir, v, note) => {
        fs.mkdirSync(path.join(dir, 'engine'), { recursive: true });
        fs.mkdirSync(path.join(dir, 'web'), { recursive: true });
        fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'selfcast', version: v, repository: 'github:test/selfcast' }));
        fs.writeFileSync(path.join(dir, 'package-lock.json'), '{"lock":1}');
        fs.writeFileSync(path.join(dir, 'engine', 'main.js'), `// ${note}\n`);
        fs.writeFileSync(path.join(dir, 'web', 'studio.html'), note);
    };
    code(root, version, 'old');
    fs.writeFileSync(path.join(root, 'engine', 'gone.js'), 'only in the old version');
    fs.mkdirSync(path.join(root, 'node_modules', 'ws'), { recursive: true });
    fs.writeFileSync(path.join(data, 'config.json'), '{"keep":true}');
    fs.mkdirSync(path.join(root, 'music')); fs.writeFileSync(path.join(root, 'music', 'song.mp3'), 'x');
    return { root, data, code };
}

async function github(release) {
    const srv = http.createServer((req, res) => {
        if (req.url === '/repos/test/selfcast/releases/latest') {
            if (!release.version) { res.writeHead(404); return res.end('{}'); }
            res.writeHead(200, { 'content-type': 'application/json' });
            return res.end(JSON.stringify({ tag_name: 'v' + release.version, name: 'SelfCast Studio ' + release.version, body: 'New things.', html_url: 'https://example.org/r', tarball_url: `http://127.0.0.1:${srv.address().port}/tarball` }));
        }
        if (req.url === '/tarball' && release.file) { res.writeHead(200); return res.end(fs.readFileSync(release.file)); }
        res.writeHead(404); res.end();
    }).listen(0, '127.0.0.1');
    await new Promise(r => srv.once('listening', r));
    return { srv, api: `http://127.0.0.1:${srv.address().port}` };
}

function tarball(make, version) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-rel-'));
    const top = path.join(tmp, 'test-selfcast-abc123');
    make(top, version, 'new');
    fs.mkdirSync(path.join(top, 'directory')); fs.writeFileSync(path.join(top, 'directory', 'server.mjs'), 'not shipped');
    const r = spawnSync('tar', ['-czf', 'rel.tgz', 'test-selfcast-abc123'], { cwd: tmp });
    assert.equal(r.status, 0, String(r.stderr));
    return path.join(tmp, 'rel.tgz');
}

test('installs a newer release: code swapped, data and music kept, the old version kept until the new one runs', async () => {
    const s = station('0.1.0');
    const release = { version: '0.2.0', file: tarball(s.code, '0.2.0') };
    const { srv, api } = await github(release);
    let exited = null;
    try {
        const u = new Updater({ root: s.root, data: s.data, config: {}, api, exit: (c) => { exited = c; } });
        assert.equal(u.repo, 'test/selfcast');
        await u.check(true);
        assert.equal(u.status().available, true);
        assert.equal(u.status().latest.version, '0.2.0');
        await u.install();
        await new Promise(r => setTimeout(r, 1700));
        assert.equal(exited, 75);
        assert.equal(JSON.parse(fs.readFileSync(path.join(s.root, 'package.json'))).version, '0.2.0');
        assert.equal(fs.readFileSync(path.join(s.root, 'web', 'studio.html'), 'utf8'), 'new');
        assert.ok(!fs.existsSync(path.join(s.root, 'engine', 'gone.js')), 'old files go');
        assert.ok(!fs.existsSync(path.join(s.root, 'directory')), 'only the shipped parts');
        assert.ok(fs.existsSync(path.join(s.root, 'node_modules', 'ws')), 'same packages: node_modules kept');
        assert.equal(fs.readFileSync(path.join(s.data, 'config.json'), 'utf8'), '{"keep":true}');
        assert.ok(fs.existsSync(path.join(s.root, 'music', 'song.mp3')));
        assert.ok(fs.existsSync(path.join(s.root, '.previous', 'engine', 'gone.js')), 'the old version is kept for now');
        assert.ok(!fs.existsSync(path.join(s.root, '.incoming')));
        assert.ok(fs.existsSync(path.join(s.data, 'update-guard.sh')));

        // Three failed starts: the guard puts the old version back.
        if (spawnSync('sh', ['-c', 'exit 0']).status === 0) {
            const guard = path.join(s.data, 'update-guard.sh').replace(/\\/g, '/');
            for (let i = 0; i < 3; i++) assert.equal(spawnSync('sh', [guard]).status, 0);
            assert.equal(JSON.parse(fs.readFileSync(path.join(s.root, 'package.json'))).version, '0.2.0', 'three tries first');
            spawnSync('sh', [guard]);
            assert.equal(JSON.parse(fs.readFileSync(path.join(s.root, 'package.json'))).version, '0.1.0');
            assert.ok(fs.existsSync(path.join(s.root, 'engine', 'gone.js')));
            assert.ok(!fs.existsSync(path.join(s.root, '.previous')));
            assert.equal(fs.readFileSync(path.join(s.data, 'update-rolled-back'), 'utf8').trim(), '0.1.0');
            assert.equal(fs.readFileSync(path.join(s.data, 'config.json'), 'utf8'), '{"keep":true}');
            assert.equal(new Updater({ root: s.root, data: s.data, config: {}, api }).status().rolledBack, '0.1.0');
        }
    } finally { srv.close(); }
});

test('nothing changes when the download is bad, it is already current, or it is a git checkout', async () => {
    const s = station('0.1.0');
    const bad = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sc-bad-')), 'bad.tgz');
    fs.writeFileSync(bad, 'not a tarball');
    const release = { version: '0.2.0', file: bad };
    const { srv, api } = await github(release);
    let exited = null;
    try {
        const u = new Updater({ root: s.root, data: s.data, config: {}, api, exit: (c) => { exited = c; } });
        await assert.rejects(u.install(), /didn't work.*still on 0\.1\.0/);
        assert.equal(JSON.parse(fs.readFileSync(path.join(s.root, 'package.json'))).version, '0.1.0');
        for (const p of ['engine', 'web', 'package.json']) assert.ok(fs.existsSync(path.join(s.root, p)));
        assert.ok(!fs.existsSync(path.join(s.root, '.incoming')) && !fs.existsSync(path.join(s.root, '.previous')));
        assert.equal(u.status().busy, '');

        release.version = '0.1.0';
        await assert.rejects(u.install(), /Already on the newest/);
        release.version = '';
        await assert.rejects(u.check(true), /No release has been published yet/);

        fs.mkdirSync(path.join(s.root, '.git'));
        assert.match(u.status().blocked, /git checkout/);
        await assert.rejects(u.install(), /can't update itself/);
        assert.equal(exited, null);
    } finally { srv.close(); }
});

test('the parts a release replaces are the ones the setup ships', async () => {
    const { SHIP } = await import('../cli/setup.mjs');
    assert.deepEqual([...PARTS].sort(), [...SHIP].sort());
});
