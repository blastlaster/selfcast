// Dead air on the AutoDJ: the silence watch reads our own stream and skips after too long a silence.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { frameReader, createSilenceWatch, silenceSettings, COOLDOWN_MS } from '../engine/silence.js';
import { createSkips } from '../engine/skip.js';

/* MPEG-1 Layer III, 128 kb/s, 44.1 kHz, joint stereo: 417-byte frames of 1152 samples.
   A "sound" frame says it carries 1000 bits of audio (part2_3_length); a silent one, none. */
const FPS = 44100 / 1152;
function frame(sound) {
    const f = Buffer.alloc(417);
    f[0] = 0xFF; f[1] = 0xFB; f[2] = 0x90; f[3] = 0x40;
    if (sound) {
        // part2_3_length of granule 0, channel 0: 12 bits starting at side-info bit 20.
        const v = 1000, start = 4 * 8 + 20;
        for (let k = 0; k < 12; k++) if ((v >> (11 - k)) & 1) { const p = start + k; f[p >> 3] |= 1 << (7 - (p & 7)); }
    }
    return f;
}
const seconds = (s, sound) => Buffer.concat(Array.from({ length: Math.round(s * FPS) }, () => frame(sound)));

test('the frame reader tells silence from sound, across chunk boundaries and garbage', () => {
    const seen = [];
    const push = frameReader((secs, silent) => seen.push(silent));
    const bytes = Buffer.concat([Buffer.from('ID3 junk before the audio'), seconds(1, true), seconds(1, false)]);
    for (let i = 0; i < bytes.length; i += 1000) push(bytes.subarray(i, i + 1000));   // odd-sized chunks
    const sound = seen.filter(x => !x).length, quiet = seen.filter(x => x).length;
    assert.ok(Math.abs(sound - FPS) <= 1, 'one second of sound frames: ' + sound);
    assert.ok(Math.abs(quiet - FPS) <= 2, 'about a second of silent frames: ' + quiet);
    assert.equal(seen.indexOf(true), sound, 'in order');
});

test('settings default to on and 11 s, kept between 5 and 60', () => {
    assert.deepEqual(silenceSettings({}), { on: true, seconds: 11 });
    assert.deepEqual(silenceSettings({ skips: { silence: { on: false, seconds: 2 } } }), { on: false, seconds: 5 });
    assert.equal(silenceSettings({ skips: { silence: { seconds: 300 } } }).seconds, 60);
});

/** A watch over a pretend stream that delivers `audio` and then stays open. */
function watch(audio, { want = () => true, seconds: limit = 11 } = {}) {
    let clock = 1_000_000, opened = 0;
    const skipped = [];
    const config = { station: { listenUrl: 'http://stream.test/stream' }, skips: { silence: { on: true, seconds: limit } } };
    const fetch = async (url, o) => {
        opened++;
        const body = new ReadableStream({
            start(c) { c.enqueue(new Uint8Array(audio)); },
            cancel() {}
        });
        o.signal.addEventListener('abort', () => {});
        return { ok: true, status: 200, body };
    };
    const w = createSilenceWatch({ config, want, onSilence: async (secs) => { skipped.push(secs); }, fetch, now: () => clock });
    return { w, skipped, opened: () => opened, advance: (ms) => { clock += ms; }, config };
}
const settle = () => new Promise(r => setTimeout(r, 30));

test('more than 11 s of total silence skips once', async () => {
    const t = watch(Buffer.concat([seconds(2, true), seconds(12, false), seconds(3, true)]));
    t.w.tick(); await settle();
    assert.equal(t.opened(), 1);
    assert.equal(t.w.connected(), true);
    assert.equal(t.skipped.length, 1);
    assert.ok(t.skipped[0] >= 11 && t.skipped[0] <= 12);
    t.w.stop();
    assert.equal(t.w.connected(), false);
});

test('pauses shorter than the limit never skip, even many of them', async () => {
    const parts = [];
    for (let i = 0; i < 5; i++) parts.push(seconds(10, false), seconds(0.1, true));
    const t = watch(Buffer.concat(parts));
    t.w.tick(); await settle();
    assert.equal(t.skipped.length, 0);
    t.w.stop();
});

test('a long silence skips only once until the cooldown has passed', async () => {
    const t = watch(seconds(40, false));
    t.w.tick(); await settle();
    assert.equal(t.skipped.length, 1, 'the clock has not moved: one skip, then the cooldown');
    t.w.stop();
    assert.ok(COOLDOWN_MS >= 30000);
});

test('it only listens while it is wanted (AutoDJ on air, nobody live), and lets go when it isn’t', async () => {
    let wanted = false;
    const t = watch(seconds(12, false), { want: () => wanted });
    t.w.tick(); await settle();
    assert.equal(t.opened(), 0);
    assert.equal(t.skipped.length, 0);
    wanted = true;
    t.w.tick(); await settle();
    assert.equal(t.opened(), 1);
    wanted = false;
    t.w.tick();
    assert.equal(t.w.connected(), false);
});

test('a stream that fails never causes a skip; it tries again later', async () => {
    let clock = 0, tries = 0;
    const skipped = [];
    const config = { station: { listenUrl: 'http://stream.test/stream' }, skips: {} };
    const fetch = async () => { tries++; throw new Error('connection refused'); };
    const w = createSilenceWatch({ config, want: () => true, onSilence: (s) => skipped.push(s), fetch, now: () => clock });
    w.tick(); await settle();
    assert.equal(tries, 1);
    w.tick(); await settle();
    assert.equal(tries, 1, 'waits before trying again');
    clock += 6000;
    w.tick(); await settle();
    assert.equal(tries, 2);
    assert.equal(skipped.length, 0);
    assert.equal(w.connected(), false);
});

test('the skip itself: panel Next Track, noted as dead air, not as listener votes', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'silence-'));
    const calls = [], logs = [];
    const config = { secret: 's', skips: { on: false }, source: { panelApi: 'https://panel.test/api/v2', panelServer: 1, panelUser: 'me', panelPassword: 'pw' } };
    const fake = async (url, o) => {
        const p = url.replace('https://panel.test/api/v2/', '');
        calls.push(o.method + ' ' + p);
        const res = (status, j) => ({ status, text: async () => JSON.stringify(j) });
        if (p === 'api-token-auth/') return res(200, { access: 'tok' });
        if (p === 'djs/?server=1') return res(200, [{ id: 9, cat: 'auto', name: 'AutoDJ' }]);
        if (p === 'djs/9/rewind/') return res(200, {});
        return res(404, {});
    };
    const state = { autodj: { musicId: 55, title: 'Long Outro', artist: 'Anon' }, live: false };
    const s = createSkips({ config, dataDir: dir, autodj: () => state.autodj, live: () => state.live, listeners: () => 3, onChange() {}, log: (t, m) => logs.push(m), fetch: fake });
    assert.equal(s.canSkipSilence(), true, 'listener votes being off does not matter');
    assert.equal(await s.silenceSkip(14), true);
    assert.deepEqual(calls, ['POST api-token-auth/', 'GET djs/?server=1', 'POST djs/9/rewind/']);
    const f = s.list()[0];
    assert.equal(f.silence, 1); assert.equal(f.skips, 0);
    assert.match(logs[0], /Silence: skipped "Anon — Long Outro" after 14 s/);
    state.live = true;
    assert.equal(s.canSkipSilence(), false, 'never while someone is live');
    state.live = false; config.source.panelPassword = '';
    assert.equal(s.canSkipSilence(), false, 'needs the panel login');
});
