// The Hall in 2.5D (web/hall/hall-25d.js): when the camera counts as "far out" (names and bubbles hidden).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const src = readFileSync(new URL('../web/hall/hall-25d.js', import.meta.url), 'utf8');
const win = { HallArt: { H: 150 } };
vm.runInNewContext(src, { window: win, document: {} });
const { roomFit, isFar } = win.HallView25;

test('the room shot at any window shape is not far out (bubbles show on square and tall windows)', () => {
    for (const aspect of [2.4, 2.0, 1.6, 1.2, 1.0, 0.8, 0.6, 0.45]) {
        const d = roomFit(aspect).dist;
        assert.equal(isFar(d, d, null), false, 'aspect ' + aspect + ' (dist ' + Math.round(d) + ')');
        assert.equal(isFar(d * 1.08, d, 'dodge'), false, 'dodge shot at ' + aspect);
    }
    assert.ok(roomFit(0.8).dist > 380, 'a tall window really is further back than the old fixed line');
});

test('the station ID (outside) is far out at any window shape, and so is easing back from it', () => {
    for (const aspect of [2.0, 1.0, 0.6]) {
        const d = roomFit(aspect).dist;
        assert.equal(isFar(d, d, 'outside'), true);
        assert.equal(isFar(Math.max(560, d * 1.4), d, null), true);
    }
});
