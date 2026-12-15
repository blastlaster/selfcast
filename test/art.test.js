/* Cover art: embedded ID3 and FLAC pictures, a cover image beside the
   file, and the panel-request credit the hosting service writes into
   titles. Uses a throwaway data dir and fixture files. */
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'lt-art-'));
const MUSIC = path.join(DATA, 'music');
process.env.LT_DATA = DATA;

// A 1x1 PNG, and a tiny fake JPEG (magic bytes are all art.js checks).
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da6364f8cf00000301010018dd8db00000000049454e44ae426082', 'hex');
const JPG = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]), Buffer.alloc(60, 7)]);

function syncsafe(n) { return Buffer.from([(n >> 21) & 127, (n >> 14) & 127, (n >> 7) & 127, n & 127]); }

/** ID3v2.3 tag: TIT2 + APIC, followed by one fake MPEG frame. */
function mp3WithCover(title, pic) {
    const tit = Buffer.concat([Buffer.from([0]), Buffer.from(title, 'latin1')]);
    const apicBody = Buffer.concat([Buffer.from([0]), Buffer.from('image/jpeg\0', 'latin1'), Buffer.from([3]), Buffer.from('\0'), pic]);
    const frame = (id, body) => { const h = Buffer.alloc(10); h.write(id, 0, 'latin1'); h.writeUInt32BE(body.length, 4); return Buffer.concat([h, body]); };
    const frames = Buffer.concat([frame('TIT2', tit), frame('APIC', apicBody)]);
    const head = Buffer.concat([Buffer.from('ID3'), Buffer.from([3, 0, 0]), syncsafe(frames.length)]);
    return Buffer.concat([head, frames, Buffer.from([0xFF, 0xFB, 0x90, 0x00]), Buffer.alloc(400)]);
}

/** FLAC: STREAMINFO then a PICTURE block. */
function flacWithCover(pic) {
    const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
    const mime = Buffer.from('image/png');
    const picture = Buffer.concat([u32(3), u32(mime.length), mime, u32(0), u32(1), u32(1), u32(32), u32(0), u32(pic.length), pic]);
    const block = (type, body, last) => Buffer.concat([Buffer.from([(last ? 0x80 : 0) | type, (body.length >> 16) & 255, (body.length >> 8) & 255, body.length & 255]), body]);
    return Buffer.concat([Buffer.from('fLaC'), block(0, Buffer.alloc(34), false), block(6, picture, true)]);
}

let lib, art, stats;
before(async () => {
    fs.mkdirSync(path.join(MUSIC, 'Album'), { recursive: true });
    fs.writeFileSync(path.join(MUSIC, 'Artist - Embedded.mp3'), mp3WithCover('Embedded', JPG));
    fs.writeFileSync(path.join(MUSIC, 'Artist - Lossless.flac'), flacWithCover(PNG));
    fs.writeFileSync(path.join(MUSIC, 'Album', 'Artist - Beside.mp3'), Buffer.concat([Buffer.from([0xFF, 0xFB, 0x90, 0]), Buffer.alloc(400)]));
    fs.writeFileSync(path.join(MUSIC, 'Album', 'cover.png'), PNG);
    fs.writeFileSync(path.join(MUSIC, 'Artist - Nothing.mp3'), Buffer.concat([Buffer.from([0xFF, 0xFB, 0x90, 0]), Buffer.alloc(400)]));
    fs.writeFileSync(path.join(DATA, 'config.json'), JSON.stringify({ music: { folders: [MUSIC] } }));
    lib = await import('../engine/library.js');
    art = await import('../engine/art.js');
    stats = await import('../engine/stats.js');
    await lib.scan();
});

const idOf = (title) => lib.search(title, 5).find(t => t.title === title).id;

test('embedded ID3 cover', async () => {
    const a = await art.get(idOf('Embedded'));
    assert.equal(a.mime, 'image/jpeg');
    assert.equal(a.buf.length, JPG.length);
});

test('embedded FLAC picture', async () => {
    const a = await art.get(idOf('Lossless'));
    assert.equal(a.mime, 'image/png');
});

test('cover.png beside the file', async () => {
    const a = await art.get(idOf('Beside'));
    assert.equal(a.mime, 'image/png');
});

test('no art anywhere is a clean miss, remembered', async () => {
    const id = idOf('Nothing');
    assert.equal(await art.get(id), null);
    assert.equal(art.known(id), false);
});

test('panel request credits come out of the title', () => {
    assert.deepEqual(stats.splitRequest('Always Need You [Requested by Rrr: ]'), { title: 'Always Need You', by: 'Rrr', note: '' });
    assert.deepEqual(stats.splitRequest('Song [Requested by Ann: play it loud]'), { title: 'Song', by: 'Ann', note: 'play it loud' });
    assert.deepEqual(stats.splitRequest('Plain'), { title: 'Plain', by: '', note: '' });
    const row = stats.panelSong({ title: 'Always Need You [Requested by Rrr: ]', author: '3bard', metadata: '', ts: 1 });
    assert.equal(row.title, 'Always Need You');
    assert.equal(row.requestedBy, 'Rrr');
});
