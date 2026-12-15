// The AutoDJ library index (engine/library-index.js): read from a pretend panel, page by page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LibraryIndex } from '../engine/library-index.js';

function fakePanel(total) {
    const all = Array.from({ length: total }, (_, i) => ({
        id: 100 + i, title: 'Song ' + i, author: i % 2 ? 'Someone' : 'Kek', album: 'Album ' + (i % 3), year: i ? '2013' : '0', length: 180000 + i,
        image_medium: i % 4 ? 'https://panel.test/media/tracks/trackImage' + (100 + i) + '_medium.jpg' : ''
    }));
    const asked = [];
    const fetch = async (url) => {
        asked.push(url);
        const u = new URL(url), limit = +u.searchParams.get('limit'), offset = +u.searchParams.get('offset');
        assert.equal(u.searchParams.get('requestable'), 'true');
        const results = all.slice(offset, offset + limit);
        return { ok: true, json: async () => ({ count: total, next: offset + limit < total ? 'more' : null, results }) };
    };
    return { fetch, asked };
}

test('the library index reads every page, keeps titles/artists/albums, and saves them', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lib-'));
    const p = fakePanel(1203);
    let changed = 0;
    const idx = new LibraryIndex({ file: path.join(dir, 'idx.json'), panel: () => ({ api: 'https://panel.test/api/v2/', server: 1 }), fetch: p.fetch, changed: () => changed++ });
    await idx.refresh();
    assert.equal(p.asked.length, 3, '500 a page');
    assert.equal(idx.count, 1203);
    assert.deepEqual(idx.data.tracks[1], [101, 'Song 1', 'Someone', 'Album 1', 2013, 180, 1]);
    assert.equal(idx.data.tracks[0][4], 0, 'no year');
    assert.equal(idx.data.tracks[0][6], 0, 'no picture');
    assert.equal(idx.data.img, 'https://panel.test/media/tracks/trackImage{id}_medium.jpg');
    assert.equal(changed, 1);
    await idx.refresh();
    assert.equal(changed, 1, 'the same list again is not news');
    // Kept for the next start.
    const again = new LibraryIndex({ file: path.join(dir, 'idx.json'), panel: () => null });
    assert.equal(again.count, 1203);
    assert.ok(again.body.length > 1000);
});

test('no panel, or a busy engine: nothing is fetched', async () => {
    const p = fakePanel(10);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lib-'));
    assert.equal(await new LibraryIndex({ file: path.join(dir, 'a.json'), panel: () => null, fetch: p.fetch }).refresh(), null);
    assert.equal(await new LibraryIndex({ file: path.join(dir, 'b.json'), panel: () => ({ api: 'https://x' }), fetch: p.fetch, busy: () => true }).refresh(), null);
    assert.equal(p.asked.length, 0);
});
