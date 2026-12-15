/* Source protocol against fake servers — no real station touched.
   Run: node --test test/ */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

process.env.LT_DATA = path.join(os.tmpdir(), 'lt-test-' + process.pid);
const { Source } = await import('../engine/source.js');

/** A Shoutcast v1 DJ port: expects `accept` as the password line. */
function fakeShoutcast(accept) {
    const got = { audio: 0, headers: '' };
    const srv = net.createServer((s) => {
        let buf = '', authed = false;
        s.on('data', (d) => {
            if (authed) { got.audio += d.length; got.headers += d.toString('latin1'); return; }
            buf += d.toString('latin1');
            const i = buf.indexOf('\r\n');
            if (i < 0) return;
            if (buf.slice(0, i) === accept) { authed = true; s.write('OK2\r\nicy-caps:11\r\n\r\n'); }
            else { s.end('invalid password\r\n'); }
        });
        s.on('error', () => {});
    });
    return new Promise(r => srv.listen(0, '127.0.0.1', () => r({ srv, port: srv.address().port, got })));
}

const station = { name: 'Test FM', genre: 'Talk', url: '' };

test('learns port+1 and DJ-style login', async () => {
    const { srv, port } = await fakeShoutcast('Sam Deejay:hunter22');
    const src = { type: 'shoutcast1', host: '127.0.0.1', port: port - 1, user: 'Sam Deejay', password: 'hunter22', bitrate: 128, public: true };
    const s = new Source(() => ({ source: src, station }));
    const r = await s.test();
    assert.deepEqual(r, { port, style: 'userpass' });
    srv.close();
});

test('falls back to bare password', async () => {
    const { srv, port } = await fakeShoutcast('hunter22');
    const src = { type: 'shoutcast1', host: '127.0.0.1', port: port - 1, user: 'Sam Deejay', password: 'hunter22', bitrate: 128 };
    const r = await new Source(() => ({ source: src, station })).test();
    assert.equal(r.style, 'pass');
    srv.close();
});

test('wrong password is reported plainly', async () => {
    const { srv, port } = await fakeShoutcast('right');
    const src = { type: 'shoutcast1', host: '127.0.0.1', port: port - 1, user: '', password: 'wrong', bitrate: 128 };
    await assert.rejects(new Source(() => ({ source: src, station })).test(), /Wrong password/);
    srv.close();
});

test('goes live, sends icy headers and audio, reconnects after a drop', async () => {
    const { srv, port, got } = await fakeShoutcast('pw');
    const src = { type: 'shoutcast1', host: '127.0.0.1', port: port - 1, user: '', password: 'pw', bitrate: 128, public: true };
    const s = new Source(() => ({ source: src, station }));
    await s.start();
    assert.equal(s.state, 'live');
    s.write(Buffer.alloc(4096, 0xFF));
    await new Promise(r => setTimeout(r, 100));
    assert.match(got.headers, /icy-name:Test FM/);
    assert.ok(got.audio > 4096);

    // Kill every connection; the source should come back on its own.
    s.sock.destroy();
    await new Promise(r => setTimeout(r, 1500));
    assert.equal(s.state, 'live');
    s.stop();
    assert.equal(s.state, 'off');
    srv.close();
});
