// The station's extras.json: taken over from the site once, its links edited from the studio.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.LT_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'extras-'));
const extras = await import('../engine/extras.js');

test('links: checked, trimmed, and only web or mailto addresses', () => {
    const out = extras.cleanLinks([{ title: ' Contact ', items: [
        { title: 'Email', url: 'mailto:someone@example.com' },
        { title: '', url: 'https://example.com/a' },
        { title: 'NSFW one', url: 'http://example.org', nsfw: 1 }
    ] }, { title: '', items: [] }]);
    assert.deepEqual(out, [{ title: 'Contact', items: [
        { title: 'Email', url: 'mailto:someone@example.com' },
        { title: 'https://example.com/a', url: 'https://example.com/a' },
        { title: 'NSFW one', url: 'http://example.org/', nsfw: true }
    ] }]);                                                                   // the empty group is dropped
    assert.throws(() => extras.cleanLinks([{ title: 'x', items: [{ title: 'bad', url: 'javascript:alert(1)' }] }]), /Group 1, link 1/);
    assert.throws(() => extras.cleanLinks('nope'));
});

test('taken over from the site once; editing links keeps the rest; nothing to publish before that', async () => {
    assert.equal(extras.body(), null);
    const site = { about: 'hi', albums: [{ id: 'a' }], links: [{ title: 'Old', items: [] }], board: { url: 'https://example.com/board/' } };
    await extras.importFrom('https://example.neocities.org/selfcast/extras.json', async () => ({ ok: true, status: 200, json: async () => site }));
    assert.deepEqual(extras.get(), site);
    extras.setLinks([{ title: 'Contact', items: [{ title: 'PayPal', url: 'https://www.paypal.com/donate/?hosted_button_id=X' }] }]);
    const saved = JSON.parse(fs.readFileSync(path.join(process.env.LT_DATA, 'extras.json'), 'utf8'));
    assert.equal(saved.about, 'hi');
    assert.deepEqual(saved.albums, [{ id: 'a' }]);
    assert.equal(saved.links[0].items[0].title, 'PayPal');
    assert.deepEqual(JSON.parse(extras.body()), saved);
    await assert.rejects(extras.importFrom('x', async () => ({ ok: false, status: 500 })), /answered 500/);
});
