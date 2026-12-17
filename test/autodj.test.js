/* The station's own AutoDJ (engine/autodj.js): MP3 frames, pacing, handing over to a show. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { frameAt, mp3Frames, StationDJ, autodjMode } from '../engine/autodj.js';

// MPEG-1 layer III, 128 kbps, 44.1 kHz, no padding: 417 bytes, 1152 samples (about 26 ms).
const FRAME = Buffer.alloc(417); FRAME[0] = 0xFF; FRAME[1] = 0xFB; FRAME[2] = 0x90; FRAME[3] = 0x00;
const FRAME_SECS = 1152 / 44100;

/** An MP3 of `n` frames with an ID3v2 tag in front and an ID3v1 tag at the end. */
function mp3(n) {
    const id3 = Buffer.alloc(10 + 20); id3.write('ID3', 0, 'latin1'); id3[3] = 3; id3[9] = 20;   // 20 bytes of tag body
    id3.fill(0xFF, 12, 16);                                                                      // stray sync bytes inside the tag
    const tag = Buffer.alloc(128); tag.write('TAG', 0, 'latin1');
    return Buffer.concat([id3, ...Array(n).fill(FRAME), tag]);
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'autodj-'));
const song = (name, frames) => { const f = path.join(dir, name); fs.writeFileSync(f, mp3(frames)); return f; };

test('MP3 frames: tags skipped, length worked out from the frames', () => {
    assert.deepEqual(frameAt(FRAME, 0), { len: 417, secs: FRAME_SECS });
    assert.equal(frameAt(Buffer.from([0xFF, 0xFB, 0xF0, 0]), 0), null, 'bad bitrate index');
    const { frames, secs } = mp3Frames(mp3(100));
    assert.equal(frames.length, 100);
    assert.equal(frames[0].at, 30, 'starts after the ID3v2 tag');
    assert.ok(Math.abs(secs - 100 * FRAME_SECS) < 1e-9);
    assert.equal(mp3Frames(Buffer.from('not an mp3 at all, just text')).frames.length, 0);
});

test('who plays between shows: the station on Icecast, the panel on Shoutcast, unless set', () => {
    assert.equal(autodjMode({ source: { type: 'icecast' } }), 'station');
    assert.equal(autodjMode({ source: { type: 'shoutcast2' } }), 'panel');
    assert.equal(autodjMode({ source: { type: 'shoutcast1' }, autodj: { play: 'station' } }), 'station');
    assert.equal(autodjMode({ source: { type: 'icecast' }, autodj: { play: 'panel' } }), 'panel');
});

/** A stand-in for engine/source.js. */
function fakeSource(clock) {
    return {
        state: 'off', since: 0, bytes: 0, starts: 0, stops: 0, meta: [],
        async start() { this.starts++; this.state = 'live'; this.since = clock.t; },
        stop() { this.stops++; this.state = 'off'; },
        write(b) { this.bytes += b.length; },
        updateMeta(s) { this.meta.push(s); }
    };
}

test('plays the library at the speed it plays, a second ahead, and says what is on', () => {
    const clock = { t: 1000 };
    const src = fakeSource(clock);
    const files = [song('a.mp3', 200), song('b.mp3', 200)];
    let n = 0;
    const songs = [];
    const dj = new StationDJ({
        source: src, enabled: () => true, isLive: () => false, now: () => clock.t,
        pick: () => ({ id: 'id' + n, file: files[n++ % 2], title: 'Song ' + n, artist: 'Band' })
    });
    dj.on('song', (s) => songs.push(s));
    dj.tick();                                   // connects
    assert.equal(src.starts, 1);
    dj.tick();                                   // first second goes out
    const oneSec = Math.ceil(1 / FRAME_SECS) * 417;
    assert.equal(src.bytes, oneSec);
    assert.deepEqual(src.meta, ['Band - Song 1']);
    assert.ok(dj.playing());
    assert.equal(dj.nowInfo().title, 'Song 1');
    clock.t += 2000; dj.tick();                  // two seconds later: three seconds' worth in all
    assert.equal(src.bytes, Math.ceil(3 / FRAME_SECS) * 417);
    clock.t += 5000; dj.tick();                  // past the end of the first song (5.2 s): the next one
    assert.deepEqual(src.meta, ['Band - Song 1', 'Band - Song 2']);
    assert.equal(songs.filter(Boolean).length, 2);
    dj.stop();
    assert.equal(src.stops, 1, 'hangs up when stopped');
});

test('a show takes the connection over, and the music picks up when it ends', () => {
    const clock = { t: 0 };
    const src = fakeSource(clock);
    let live = false;
    const f = song('c.mp3', 400);
    const dj = new StationDJ({ source: src, enabled: () => true, isLive: () => live, now: () => clock.t,
        pick: () => ({ id: 'c', file: f, title: 'C', artist: '' }) });
    dj.tick(); dj.tick();
    const before = src.bytes;
    live = true;
    clock.t += 3000; dj.tick();
    assert.equal(src.bytes, before, 'nothing written over the show');
    assert.equal(src.stops, 0, 'and the connection stays up');
    assert.ok(!dj.playing() && dj.nowInfo() === null);
    live = false;
    clock.t += 1000; dj.tick();
    assert.ok(src.bytes > before, 'music again after the show');
    assert.deepEqual(src.meta, ['C', 'C'], 'a fresh song after the show');
});

test('nothing to play: no connection, and nothing playing', () => {
    const clock = { t: 0 };
    const src = fakeSource(clock);
    const notMp3 = path.join(dir, 'x.mp3'); fs.writeFileSync(notMp3, 'hello');
    let empty = true;
    const dj = new StationDJ({ source: src, enabled: () => true, isLive: () => false, now: () => clock.t,
        pick: () => empty ? null : { id: 'x', file: notMp3, title: 'X' } });
    dj.tick();
    assert.equal(src.starts, 0);
    assert.ok(!dj.playing() && dj.empty);
    empty = false; dj.tick();                    // only a file that isn't really an MP3
    assert.equal(src.starts, 0);
    assert.ok(dj.empty);
});

test('turned off (panel plays instead): it hangs up and stays quiet', () => {
    const clock = { t: 0 };
    const src = fakeSource(clock);
    let on = true;
    const f = song('d.mp3', 100);
    const dj = new StationDJ({ source: src, enabled: () => on, isLive: () => false, now: () => clock.t,
        pick: () => ({ id: 'd', file: f, title: 'D' }) });
    dj.tick(); dj.tick();
    on = false; dj.tick();
    assert.equal(src.stops, 1);
    const b = src.bytes;
    clock.t += 5000; dj.tick();
    assert.equal(src.bytes, b);
});
