import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Board, levelOf, xpFor, quotes } from '../directory/board.mjs';
import { Directory, createServer } from '../directory/server.mjs';
import { NetworkCheckin } from '../engine/network.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sc-board-'));
const statusOf = (name) => ({ live: false, station: { name, tagline: 'hi', genre: 'Dub', accent: '#123456', network: 'public' } });

/** Stations that answer /api/status and /api/board-proof with whatever `proofs` holds for them. */
function stations(proofs) {
    return async (url) => {
        const u = new URL(url);
        const name = u.hostname.split('.')[0];
        if (u.pathname === '/api/status') return { ok: true, status: 200, text: async () => JSON.stringify(statusOf(name.toUpperCase() + ' FM')) };
        if (u.pathname === '/api/board-proof') {
            const n = proofs[u.origin];
            return n ? { ok: true, status: 200, text: async () => JSON.stringify({ nonce: n }) } : { ok: false, status: 404, text: async () => '{}' };
        }
        throw new Error('ECONNREFUSED');
    };
}
const publicDns = async () => [{ address: '93.184.216.34' }];

async function member(board, proofs, url) {
    const { nonce } = await board.join(url);
    proofs[url] = nonce;
    const r = await board.verify(url);
    delete proofs[url];
    return r;
}

test('levels and quotes', () => {
    assert.equal(levelOf(0), 1); assert.equal(levelOf(2), 1); assert.equal(levelOf(3), 2);
    assert.equal(levelOf(xpFor(4)), 4); assert.equal(levelOf(xpFor(4) - 1), 3); assert.equal(levelOf(300), 11);
    assert.deepEqual(quotes('>>12 and >>345\n>>>/s4s/'), [12, 345]);
});

test('joining: the station must show the code at its own address', async () => {
    const proofs = {};
    const board = new Board({ dataDir: tmp(), fetch: stations(proofs), lookup: publicDns });
    await assert.rejects(board.join('http://a.example.org'), /https/);
    await assert.rejects(new Board({ dataDir: tmp(), fetch: stations(proofs), lookup: async () => [{ address: '10.0.0.1' }] }).join('https://a.example.org'), /public internet/);
    // Someone else asks to join as a.example.org: the station doesn't show their code, so no.
    await board.join('https://a.example.org');
    await assert.rejects(board.verify('https://a.example.org'), /could not read|right code/);
    proofs['https://a.example.org'] = 'wrong-code-wrong-code-xx';
    await assert.rejects(board.verify('https://a.example.org'), /right code/);
    // The real station.
    const r = await member(board, proofs, 'https://a.example.org');
    assert.ok(r.key.length > 30);
    assert.equal(r.member.name, 'A FM'); assert.equal(r.member.genre, 'Dub');
    // The key gets a one-time sign-in link; the link a session; the session the member.
    const { token } = await board.link(r.key);
    const s = board.session(token);
    assert.equal(board.who(s).name, 'A FM');
    assert.throws(() => board.session(token), /expired/);
    await assert.rejects(board.link('nope'), /not a member/);
    // Joining again replaces the key.
    const again = await member(board, proofs, 'https://a.example.org');
    await assert.rejects(board.link(r.key), /not a member/);
    await board.link(again.key);
});

test('posting, XP, thread level, quotes, archive', async () => {
    const proofs = {}; let t = Date.parse('2026-12-01T12:00:00Z');
    const board = new Board({ dataDir: tmp(), fetch: stations(proofs), lookup: publicDns, now: () => t, threadLevel: 4 });
    const a = board.db.members[(await member(board, proofs, 'https://a.example.org')).member.id];
    const b = board.db.members[(await member(board, proofs, 'https://b.example.org')).member.id];
    const intro = board.threads()[0];
    assert.equal(intro.title, 'Introduce your station'); assert.equal(intro.pinned, true);
    // Level 1: can reply, can't start.
    assert.throws(() => board.start(a, { section: 'collabs', title: 'Mix swap', text: 'Anyone up for a mix swap?' }), /level 4/);
    board.reply(a, intro.id, { text: 'Hi, I run A FM, dub all night.' });
    board.reply(a, intro.id, { text: 'Hi, I run A FM, dub all night.' });          // the same again: no XP
    board.reply(a, intro.id, { text: 'short' });                                   // too short: no XP
    assert.equal(a.xp, 10);
    board.reply(a, intro.id, { text: 'We go live on Fridays at nine.' });
    board.reply(a, intro.id, { text: 'Looking for guests who make dub.' });
    assert.equal(a.xp, 30); assert.equal(levelOf(a.xp), 4);
    const { id } = board.start(a, { section: 'collabs', title: 'Mix swap', text: 'Anyone up for a mix swap in January?' });
    assert.equal(a.xp, 40);
    assert.throws(() => board.start(a, { section: 'nope', title: 'x y z', text: 'hello there' }), /section/);
    // b quotes a: +10 for b, +5 for a.
    const first = board.thread(id).posts[0].no;
    board.reply(b, id, { text: `>>${first}\nYes! I have a dub set ready.` });
    assert.equal(b.xp, 10); assert.equal(a.xp, 45);
    assert.equal(board.repliesTo(a)[0].by.name, 'B FM');
    // The daily cap: 120 from posts.
    for (let i = 0; i < 20; i++) board.reply(b, id, { text: `Another real reply number ${i}` });
    assert.equal(b.xp, 120);
    t += 24 * 3600e3;
    board.reply(b, id, { text: 'A new day, a new reply.' });
    assert.equal(b.xp, 130);
    // Thirty days quiet: archived, read-only; the pinned intro stays.
    t += 31 * 24 * 3600e3;
    assert.throws(() => board.reply(a, id, { text: 'too late for this' }), /Archive/);
    assert.equal(board.threads({ archive: true })[0].id, id);
    assert.equal(board.threads()[0].title, 'Introduce your station');
});

test('keepers: pin, delete, ban, reports; members delete their own', async () => {
    const proofs = {};
    const board = new Board({ dataDir: tmp(), fetch: stations(proofs), lookup: publicDns, keepers: ['https://k.example.org'] });
    const k = board.db.members[(await member(board, proofs, 'https://k.example.org')).member.id];
    const a = board.db.members[(await member(board, proofs, 'https://a.example.org')).member.id];
    const aKey = (await member(board, proofs, 'https://a.example.org')).key;
    const { id } = board.start(k, { section: 'general', title: 'House rules', text: 'Be kind, credit each other.' });
    assert.equal(board.canStart(k), true);
    const { no } = board.reply(a, id, { text: 'Spam spam spam spam spam' });
    assert.throws(() => board.pin(a, id, true), /keepers only/);
    board.pin(k, id, true);
    board.report(a, no, 'testing the report');
    assert.equal(board.reports(k)[0].no, no);
    board.dismiss(k, board.reports(k)[0].i);
    assert.equal(board.reports(k).length, 0);
    assert.throws(() => board.remove(a, board.thread(id).posts[0].no), /own posts/);
    board.remove(a, no);
    assert.equal(board.thread(id).posts[1].deleted, true);
    assert.throws(() => board.ban(k, k.id), /keepers/);
    board.ban(k, a.id);
    await assert.rejects(board.link(aKey), /not a member|banned/);
    await assert.rejects(board.join('https://a.example.org'), /banned/);
    assert.equal(board.members().some(m => m.id === a.id), false);
});

test('board over HTTP: sign-in cookie, the X-Board header, members only', async () => {
    const proofs = {}, dataDir = tmp();
    const board = new Board({ dataDir, fetch: stations(proofs), lookup: publicDns });
    const srv = createServer(new Directory({ dataDir, fetch: stations(proofs), lookup: publicDns }), { board }).listen(0, '127.0.0.1');
    await new Promise(r => srv.once('listening', r));
    const base = `http://127.0.0.1:${srv.address().port}/board`;
    try {
        let r = await fetch(base);
        assert.match(r.headers.get('content-security-policy'), /script-src 'self'/);
        assert.match(await r.text(), /Creators' board/);
        assert.equal((await fetch(base + '/api/threads')).status, 401);
        assert.equal((await (await fetch(base + '/api/me')).json()).member, null);
        // The station side, over HTTP (as the engine does it).
        r = await fetch(base + '/api/join', { method: 'POST', body: JSON.stringify({ url: 'https://a.example.org' }) });
        proofs['https://a.example.org'] = (await r.json()).nonce;
        const { key } = await (await fetch(base + '/api/join/verify', { method: 'POST', body: JSON.stringify({ url: 'https://a.example.org' }) })).json();
        const { token } = await (await fetch(base + '/api/link', { method: 'POST', body: JSON.stringify({ key }) })).json();
        // Without the header, no session.
        assert.equal((await fetch(base + '/api/session', { method: 'POST', body: JSON.stringify({ token }) })).status, 403);
        r = await fetch(base + '/api/session', { method: 'POST', headers: { 'x-board': '1' }, body: JSON.stringify({ token }) });
        const set = r.headers.get('set-cookie');
        assert.match(set, /HttpOnly/); assert.match(set, /SameSite=Strict/);
        const cookie = set.split(';')[0];
        const me = await (await fetch(base + '/api/me', { headers: { cookie } })).json();
        assert.equal(me.member.name, 'A FM');
        const th = await (await fetch(base + '/api/threads', { headers: { cookie } })).json();
        // Writing needs the header too.
        assert.equal((await fetch(base + `/api/threads/${th.threads[0].id}/reply`, { method: 'POST', headers: { cookie }, body: JSON.stringify({ text: 'hello everyone here' }) })).status, 403);
        r = await fetch(base + `/api/threads/${th.threads[0].id}/reply`, { method: 'POST', headers: { cookie, 'x-board': '1' }, body: JSON.stringify({ text: 'hello everyone here' }) });
        assert.equal(r.status, 200);
        const t = await (await fetch(base + `/api/threads/${th.threads[0].id}`, { headers: { cookie } })).json();
        assert.equal(t.posts[1].by.name, 'A FM');
    } finally { srv.close(); }
});

test('station side: join serves the code at /api/board-proof, keeps the key, and opens with a link', async () => {
    const config = { network: { listing: 'unlisted', directory: 'https://dir.example.org' } };
    let n;
    const fetchSpy = async (url, o) => {
        const body = o && o.body ? JSON.parse(o.body) : {};
        if (url.endsWith('/board/api/join')) return { ok: true, json: async () => ({ nonce: 'abc' }) };
        if (url.endsWith('/board/api/join/verify')) {
            // The board reads the code back from the station: here, straight from the engine's own proof().
            assert.deepEqual(n.proof(), { nonce: 'abc' });
            assert.equal(body.url, 'https://my.example.org');
            return { ok: true, json: async () => ({ key: 'secret-key', member: { name: 'Mine' } }) };
        }
        if (url.endsWith('/board/api/link')) { assert.equal(body.key, 'secret-key'); return { ok: true, json: async () => ({ token: 'tok' }) }; }
        throw new Error('unexpected ' + url);
    };
    n = new NetworkCheckin({ config, publicUrl: () => 'https://my.example.org', fetch: fetchSpy });
    await assert.rejects(n.boardLink(), /join the board first/);
    await n.joinBoard();
    assert.equal(n.proof(), null);                    // the code is gone once joined
    assert.equal(config.network.boardKey, 'secret-key');
    assert.equal(n.boardJoined(), true);
    assert.equal(await n.boardLink(), 'https://dir.example.org/board#login=tok');
    // A station without a public address can't join.
    const m = new NetworkCheckin({ config: { network: { directory: 'https://dir.example.org' } }, publicUrl: () => '', fetch: fetchSpy });
    await assert.rejects(m.joinBoard(), /public address/);
});
