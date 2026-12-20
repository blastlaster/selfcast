import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { render, slug, Wiki } from '../directory/wiki.mjs';
import { Directory, createServer } from '../directory/server.mjs';

test('Markdown: the docs\' subset, and nothing in a file becomes HTML', () => {
    const r = render([
        '# The guide', '', 'Intro with **bold**, *italic*, `code <b>`, a [link](settings.md#station) and [web](https://example.org).', '',
        '## The network', '', '- one', '  - inside', '- two', '', '1. first', '2. second', '',
        '| A | B |', '|---|---|', '| `x` | <script>alert(1)</script> |', '', '```sh', 'node <x>', '```', '', '> quoted', '',
        '## The network', '', '<img src=x onerror=alert(1)> and [bad](javascript:alert(1))'
    ].join('\n'));
    assert.equal(r.title, 'The guide');
    assert.match(r.html, /<b>bold<\/b>/); assert.match(r.html, /<i>italic<\/i>/);
    assert.match(r.html, /<code>code &lt;b&gt;<\/code>/);
    assert.match(r.html, /href="\/wiki\/settings#station"/);
    assert.match(r.html, /href="https:\/\/example.org" target="_blank"/);
    assert.match(r.html, /<ul><li>one<ul><li>inside<\/li><\/ul><\/li><li>two<\/li><\/ul>/);
    assert.match(r.html, /<ol><li>first<\/li><li>second<\/li><\/ol>/);
    assert.match(r.html, /<td>&lt;script&gt;alert\(1\)&lt;\/script&gt;<\/td>/);
    assert.match(r.html, /<pre data-lang="sh"><code>node &lt;x&gt;<\/code><\/pre>/);
    assert.match(r.html, /<blockquote><p>quoted<\/p><\/blockquote>/);
    assert.ok(!/<img|<script|javascript:/.test(r.html.replace(/&lt;[^&]*&gt;/g, '')));
    assert.deepEqual(r.sections.map(s => s.id), ['the-network', 'the-network-1']);
    assert.match(r.sections[0].text, /inside/);
});

test('anchors match GitHub\'s', () => {
    assert.equal(slug('Off air'), 'off-air');
    assert.equal(slug('Tracks: make music on air'), 'tracks-make-music-on-air');
    assert.equal(slug('Video stream (YouTube)'), 'video-stream-youtube');
    assert.equal(slug('3. The stream'), '3-the-stream');
    assert.equal(slug('Welcome page, site and network'), 'welcome-page-site-and-network');
});

test('the real docs: every page renders, links between them work, search finds answers', () => {
    const w = new Wiki();
    const pages = w.pages();
    assert.ok(pages.length >= 5);
    const ids = new Set(); for (const p of pages) { ids.add(p.id); for (const s of p.sections) ids.add(p.id + '#' + s.id); }
    // Every link from one page to another section lands on a real section.
    for (const p of pages) for (const m of p.html.matchAll(/href="\/wiki\/([\w-]+)(?:#([\w-]+))?"/g)) {
        assert.ok(ids.has(m[1]), `${p.id} links to a page that isn't there: ${m[0]}`);
        if (m[2]) assert.ok(ids.has(m[1] + '#' + m[2]), `${p.id} links to a section that isn't there: ${m[0]}`);
    }
    assert.equal(w.search('how do I hand off listeners')[0].id, 'the-network');
    assert.deepEqual(w.search('update selfcast', 2).map(h => h.id).sort(), ['updates', 'updating-and-running-the-setup-again']);
    assert.deepEqual(w.search('the and of'), []);
    assert.equal(w.titles()['studio-guide#the-network'], 'The studio guide › The network');
});

test('the wiki over HTTP: pages, search, a strict CSP, and it notices edits', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-wiki-'));
    fs.mkdirSync(path.join(root, 'docs'));
    fs.writeFileSync(path.join(root, 'README.md'), '# Hello\n\n## Start here\n\nSee [the guide](docs/studio-guide.md#calls).\n');
    fs.writeFileSync(path.join(root, 'docs', 'studio-guide.md'), '# The studio guide\n\n## Calls\n\nCallers ring in.\n');
    const wiki = new Wiki({ root, editUrl: 'https://example.org/edit/master' });
    const srv = createServer(new Directory({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'sc-dir-')) }), { wiki }).listen(0, '127.0.0.1');
    await new Promise(r => srv.once('listening', r));
    const base = `http://127.0.0.1:${srv.address().port}`;
    try {
        let r = await fetch(base + '/wiki/overview');
        assert.match(r.headers.get('content-security-policy'), /script-src 'self'/);
        let html = await r.text();
        assert.match(html, /href="\/wiki\/studio-guide#calls"/);
        assert.match(html, /id="start-here"/);
        assert.match(html, /https:\/\/example.org\/edit\/master\/README.md/);
        assert.equal((await fetch(base + '/wiki/nope')).status, 404);
        assert.equal((await fetch(base + '/wiki/..%2Fpackage')).status, 404);
        const s = await (await fetch(base + '/wiki/api/search?q=callers')).json();
        assert.equal(s.results[0].id, 'calls');
        assert.match(await (await fetch(base + '/wiki/search?q=%3Cscript%3E')).text(), /“&lt;script&gt;”/);
        // Change the file: the wiki shows the new text.
        await new Promise(r => setTimeout(r, 20));
        fs.writeFileSync(path.join(root, 'docs', 'studio-guide.md'), '# The studio guide\n\n## Calls\n\nCallers ring in, now with voicemail.\n');
        fs.utimesSync(path.join(root, 'docs', 'studio-guide.md'), new Date(), new Date(Date.now() + 5000));
        html = await (await fetch(base + '/wiki/studio-guide')).text();
        assert.match(html, /now with voicemail/);
    } finally { srv.close(); }
});
