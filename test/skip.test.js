// Skip votes: more than half of the listeners skips an AutoDJ song through the panel's "Next Track".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createSkips } from '../engine/skip.js';

function setup({ listeners = 4, otp = false } = {}) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skip-'));
    const config = { secret: 's', skips: { on: true }, source: { panelApi: 'https://panel.test/api/v2', panelServer: 1, panelUser: 'me', panelPassword: 'pw' } };
    const calls = [];
    const fake = async (url, o) => {
        const p = url.replace('https://panel.test/api/v2/', '');
        calls.push(o.method + ' ' + p + (o.headers.Authorization ? ' [auth]' : ''));
        const res = (status, j) => ({ status, text: async () => JSON.stringify(j) });
        if (p === 'api-token-auth/') return otp ? res(400, { detail: 'otp_required' }) : res(200, { access: 'tok' });
        if (p === 'djs/?server=1') return res(200, [{ id: 7, cat: 'live', name: 'djhost' }, { id: 9, cat: 'auto', name: 'AutoDJ', on_air: true }]);
        if (p === 'djs/9/rewind/') return res(200, {});
        return res(404, {});
    };
    const state = { autodj: { musicId: 126, title: 'buckwheat inspired fireballs', artist: 'SickoCat' }, live: false, listeners };
    const s = createSkips({ config, dataDir: dir, autodj: () => state.autodj, live: () => state.live, listeners: () => state.listeners, onChange() {}, fetch: fake });
    return { s, calls, state, dir, config };
}
const key = (n) => 'voter-key-number-' + n;

test('more than half of the listeners skips it, with the panel’s Next Track for AutoDJ', async () => {
    const { s, calls, dir } = setup({ listeners: 4 });
    assert.deepEqual(s.status(), { on: true, musicId: 126, votes: 0, needed: 3, listeners: 4, skipped: false });
    await s.vote({ voter: key(1), musicId: 126, ip: 'a' });
    const again = await s.vote({ voter: key(1), musicId: 126, ip: 'a' });
    assert.equal(again.already, true);
    assert.equal(again.votes, 1);                                            // once per listener
    await s.vote({ voter: key(2), musicId: 126, ip: 'b' });
    assert.equal(calls.length, 0);                                           // 2 of 4 is not more than half
    const r = await s.vote({ voter: key(3), musicId: 126, ip: 'c' });
    assert.equal(r.skipped, true);
    assert.deepEqual(calls, ['POST api-token-auth/', 'GET djs/?server=1 [auth]', 'POST djs/9/rewind/ [auth]']);
    const f = s.list()[0];
    assert.equal(f.skips, 1); assert.equal(f.title, 'buckwheat inspired fireballs'); assert.equal(f.votes, 3);
    assert.ok(JSON.parse(fs.readFileSync(path.join(dir, 'skipped.json'), 'utf8'))['126']);
    assert.equal(s.forget(126).length, 0);
});

test('the song must be the one playing, not live, and only a few votes from one address', async () => {
    const { s, state } = setup({ listeners: 20 });
    assert.match((await s.vote({ voter: key(1), musicId: 99, ip: 'a' })).error, /just ended/);
    for (let i = 0; i < 3; i++) await s.vote({ voter: key(10 + i), musicId: 126, ip: 'same' });
    assert.match((await s.vote({ voter: key(20), musicId: 126, ip: 'same' })).error, /connection/);
    state.autodj = { musicId: 127, title: 'next' };
    assert.equal(s.status().votes, 0);                                       // a new song starts a new vote
    state.live = true;
    assert.equal(s.status().on, false);
    assert.match((await s.vote({ voter: key(1), musicId: 127, ip: 'a' })).error, /live/);
});

test('off without the switch or the login; a two-step login is explained', async () => {
    const a = setup(); a.config.skips.on = false;
    assert.equal(a.s.status().on, false);
    const b = setup({ otp: true });
    await assert.rejects(b.s.test(), /two-step/);
    const c = setup();
    assert.deepEqual(await c.s.test(), { ok: true, autodj: 'AutoDJ', onAir: true });
    assert.ok(!c.calls.some(x => /rewind/.test(x)));                        // the test never skips
});
