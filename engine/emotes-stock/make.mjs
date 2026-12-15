/* =============================================================
   STOCK EMOTES — draws the chat emotes every new station starts
   with, as small pixel-art PNGs next to this file. Each is a
   16 × 16 picture (one letter a pixel, a palette below), scaled
   up three times so it stays crisp.

     node engine/emotes-stock/make.mjs

   Stations add their own in the studio; these are only the start.
   Free to use with the rest of Selfcast (AGPL-3.0-or-later).
   ============================================================= */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCALE = 3;

const PAL = {
    '.': null,
    k: [24, 20, 28], w: [255, 255, 255], y: [255, 212, 59], o: [255, 146, 43],
    r: [240, 62, 62], p: [255, 107, 157], b: [77, 171, 247], g: [81, 207, 102],
    n: [140, 90, 60], l: [200, 200, 210], d: [110, 110, 125], v: [151, 117, 250]
};

const EMOTES = {
    smile: `
.....kkkkkk.....
...kkyyyyyykk...
..kyyyyyyyyyyk..
.kyyyyyyyyyyyyk.
.kyyykyyyykyyyk.
kyyyykyyyykyyyyk
kyyyykyyyykyyyyk
kyyyyyyyyyyyyyyk
kyyyyyyyyyyyyyyk
kyykyyyyyyyykyyk
kyyykyyyyyykyyyk
.kyyykkkkkkyyyk.
.kyyyyyyyyyyyyk.
..kyyyyyyyyyyk..
...kkyyyyyykk...
.....kkkkkk.....`,
    lol: `
.....kkkkkk.....
...kkyyyyyykk...
..kyyyyyyyyyyk..
.kyyyyyyyyyyyyk.
.kyykkyyyykkyyk.
kyykyykyykyykyyk
kyyyyyyyyyyyyyyk
kbbyyyyyyyyyybbk
kbkkkkkkkkkkkkbk
kykwwwwwwwwwwkyk
kykrrrrrrrrrrkyk
.kykrrrrrrrrkyk.
.kyykkkkkkkkyyk.
..kyyyyyyyyyyk..
...kkyyyyyykk...
.....kkkkkk.....`,
    heart: `
................
................
..kkkk....kkkk..
.krrrrk..krrrrk.
krrwwrrkkrrrrrrk
krwwrrrrrrrrrrrk
krwrrrrrrrrrrrrk
krrrrrrrrrrrrrrk
.krrrrrrrrrrrrk.
..krrrrrrrrrrk..
...krrrrrrrrk...
....krrrrrrk....
.....krrrrk.....
......krrk......
.......kk.......
................`,
    fire: `
.......k........
......kok.......
......kok.......
.....kook...k...
....kooook.kok..
...kooyooookook.
...kooyyoooooook
..kooyyyyoooook.
..kooyyyyyooook.
.kooyywwyyyoook.
.kooyywwwyyyook.
.kooyywwwwyyook.
.koooyywwyyoook.
..kooooyyyoook..
...kkoooooookk..
.....kkkkkkk....`,
    star: `
.......kk.......
......kyyk......
......kyyk......
.....kyyyyk.....
kkkkkkyyyykkkkkk
kyyyyyyyyyyyyyyk
.kyyyywyyyyyyyk.
..kyyywyyyyyyk..
...kyyyyyyyyk...
...kyyyyyyyyk...
..kyyyyyyyyyyk..
..kyyyykkyyyyk..
.kyyykk..kkyyyk.
.kyykk....kkyyk.
kykk........kkyk
kk............kk`,
    music: `
................
......kkkkkkkkk.
......kvvvvvvvk.
......kvkkkkkvk.
......kvk...kvk.
......kvk...kvk.
......kvk...kvk.
......kvk...kvk.
......kvk...kvk.
...kkkkvk.kkkvk.
..kvvvvvk.kvvvk.
.kvvvvvvk.kvvvk.
.kvvvvvvkkvvvvk.
.kvvvvvk.kvvvk..
..kvvvk...kkk...
...kkk..........`,
    wave: `
..k..k..........
.kyk.kyk..k.....
.kyk.kyk.kyk....
.kyk.kyk.kyk....
.kyk.kyk.kyk.k..
.kyykkyykkyykyk.
.kyyyyyyyyyykyk.
.kyyyyyyyyyyyyk.
kykyyyyyyyyyyyk.
kyyyyyyyyyyyyyk.
.kyyyyyyyyyyyk..
..kyyyyyyyyyyk..
..kyyyyyyyyyk...
...kyyyyyyyk....
....kkkkkkk.....
................`,
    thumbsup: `
......kk........
.....kyyk.......
.....kyyk.......
....kyyyk.......
....kyyyk.......
...kyyyykkkkkk..
kkkkyyyyyyyyyyk.
kbbkyyyyykkkkkk.
kbbkyyyyyyyyyyk.
kbbkyyyyykkkkkk.
kbbkyyyyyyyyyyk.
kbbkyyyyykkkkkk.
kbbkyyyyyyyyyk..
kbbkyyyyykkkkk..
kkkkkkkkkk......
................`,
    eyes: `
................
................
................
..kkkkk..kkkkk..
.kwwwwwk.kwwwwwk
kwwwwwwkkwwwwwwk
kwwwkkwkkwwwkkwk
kwwwkkwkkwwwkkwk
kwwwwwwkkwwwwwwk
.kwwwwwk.kwwwwwk
..kkkkk..kkkkk..
................
................
................
................
................`,
    hundred: `
................
................
.kk..kkkk...kkkk
krk.krrrrk.krrrr
.rk.kr..rk.kr..r
.rk.kr..rk.kr..r
.rk.kr..rk.kr..r
.rk.kr..rk.kr..r
.rk.krrrrk.krrrr
.kk..kkkk...kkkk
................
.krrrrrrrrrrrrk.
..kkkkkkkkkkkk..
.krrrrrrrrrrk...
..kkkkkkkkkk....
................`,
    mic: `
......kkkk......
.....kllllk.....
....klwlddlk....
....kldldldk....
....klwlddlk....
....kldldldk....
....klwlddlk....
.k..kldldldk..k.
.kk.klllllldk.kk
..k..kddddk...k.
..kk..kkkk...kk.
...kkk.kk..kkk..
.....kkkkkkk....
.......kk.......
.....kkkkkk.....
....kddddddk....`
};

function crc32(buf) {
    let c, crc = 0xffffffff;
    for (let n = 0; n < buf.length; n++) {
        c = (crc ^ buf[n]) & 0xff;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        crc = (crc >>> 8) ^ c;
    }
    return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
}
function png(rows) {
    const h = rows.length * SCALE, w = rows[0].length * SCALE;
    const raw = Buffer.alloc((w * 4 + 1) * h);
    for (let y = 0; y < h; y++) {
        raw[y * (w * 4 + 1)] = 0;
        for (let x = 0; x < w; x++) {
            const c = PAL[rows[Math.floor(y / SCALE)][Math.floor(x / SCALE)]] || null;
            const o = y * (w * 4 + 1) + 1 + x * 4;
            if (c) { raw[o] = c[0]; raw[o + 1] = c[1]; raw[o + 2] = c[2]; raw[o + 3] = 255; }
        }
    }
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
    ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
    return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

for (const [name, art] of Object.entries(EMOTES)) {
    const rows = art.trim().split('\n').map(r => r.trim());
    if (rows.length !== 16 || rows.some(r => [...r].length !== 16)) throw new Error(`${name}: not 16 × 16`);
    for (const r of rows) for (const ch of r) if (!(ch in PAL)) throw new Error(`${name}: no colour "${ch}"`);
    fs.writeFileSync(path.join(HERE, name + '.png'), png(rows.map(r => [...r])));
}
console.log(`Drew ${Object.keys(EMOTES).length} emotes in ${HERE}`);
