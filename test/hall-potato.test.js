// Hot potato (engine/hall-potato.js): a 💣 handed over is lit; passing it on speeds it up; it goes off.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Hall } from '../engine/hall.js';
import { BOMB } from '../engine/hall-potato.js';

function conn() {
    const c = { got: [], ws: { readyState: 1, send(s) { c.got.push(JSON.parse(s)); } } };
    c.last = (t) => [...c.got].reverse().find(m => m.t === t);
    return c;
}
/** A room of n people standing close together (a clock moved by hand). */
function room(n = 3, v = 4) {
    let t = 1000;
    const h = new Hall({ send: (c, o) => c.ws.send(JSON.stringify(o)), now: () => t });
    h.stop();
    const cs = [], hs = [];
    for (let i = 0; i < n; i++) {
        const c = conn();
        h.on(c, { t: 'hall-join', v }, 'p' + i);
        const id = c.last('hall-welcome').you, p = h.byId(id);
        p.x = 400 + i * 60; p.y = 500;
        cs.push(c); hs.push(id);
    }
    return { h, cs, hs, add: (ms) => { t += ms; }, p: (i) => h.byId(hs[i]) };
}

test('handing someone a bomb lights it; it can’t be put down; one at a time', () => {
    const r = room(3);
    const [a, b, c] = r.cs;
    r.h.on(a, { t: 'hall-hold', o: BOMB.o }, 'p0');
    r.h.on(a, { t: 'hall-give', to: r.hs[1] }, 'p0');
    const m = c.last('hall-bomb');
    assert.equal(m.h, r.hs[1]); assert.equal(m.from, r.hs[0]); assert.equal(m.left, BOMB.fuseMs); assert.equal(m.ebil, true);
    assert.equal(r.p(1).o, BOMB.o); assert.equal(r.p(0).o, '');
    r.add(1000);
    r.h.on(b, { t: 'hall-hold', o: '🌹' }, 'p1');
    assert.equal(r.p(1).o, BOMB.o, 'still holding it');
    assert.match(b.last('error').message, /lit/);
    r.h.on(c, { t: 'hall-hold', o: BOMB.o }, 'p2');
    r.h.on(c, { t: 'hall-give', to: r.hs[0] }, 'p2');
    assert.match(c.last('error').message, /One bomb at a time/);
    assert.equal(r.h.welcome(r.p(2)).bomb.h, r.hs[1], 'newcomers see who has it');
});

test('passing it: close by only, not straight back, and faster each time', () => {
    const r = room(3);
    const [a, b, c] = r.cs;
    r.h.on(a, { t: 'hall-hold', o: BOMB.o }, 'p0');
    r.h.on(a, { t: 'hall-give', to: r.hs[1] }, 'p0');
    r.h.on(b, { t: 'hall-give', to: r.hs[2] }, 'p1');
    assert.equal(r.p(1).o, BOMB.o, 'a moment before you can pass it on');
    r.add(1000);
    r.p(2).x = 950;
    r.h.on(b, { t: 'hall-give', to: r.hs[2] }, 'p1');
    assert.match(b.last('error').message, /closer/);
    r.p(2).x = 520;
    r.h.on(b, { t: 'hall-give', to: r.hs[0] }, 'p1');
    assert.match(b.last('error').message, /Not straight back/);
    assert.equal(r.p(1).o, BOMB.o);
    r.h.on(b, { t: 'hall-give', to: r.hs[2] }, 'p1');
    const m = a.last('hall-bomb');
    assert.equal(m.h, r.hs[2]); assert.equal(m.n, 1);
    assert.equal(m.left, Math.round((BOMB.fuseMs - 1000) / BOMB.faster), 'burns faster from here');
});

test('it goes off: everyone close is blown back, far ones aren’t, and its holder flies far and is stunned (no halo)', () => {
    const r = room(4);
    const [a] = r.cs;
    r.p(3).x = 980; r.p(3).y = 60;                       // far away
    r.h.on(a, { t: 'hall-hold', o: BOMB.o }, 'p0');
    r.h.on(a, { t: 'hall-give', to: r.hs[1] }, 'p0');
    r.add(BOMB.fuseMs - 1);
    r.h.potato.tick();
    assert.equal(r.h.potato.on, true, 'not yet');
    r.add(1);
    const near = r.p(0).x, look = r.p(1).l, held = r.p(1).x;
    r.h.potato.tick();
    const m = a.last('hall-bomb');
    assert.equal(m.boom.h, r.hs[1]);
    assert.ok(m.boom.hits[r.hs[0]] && m.boom.hits[r.hs[2]], 'the ones close by');
    assert.equal(m.boom.hits[r.hs[3]], undefined, 'not the far one');
    assert.ok(r.p(0).x < near, 'blown away from it');
    assert.equal(r.p(1).l, look, 'their look stays as it was: no halo');
    assert.ok(Math.abs(r.p(1).x - held) >= BOMB.fly - 1, 'its holder flies right across the room');
    assert.deepEqual(m.boom.hits[r.hs[1]], [r.p(1).x, r.p(1).y]);
    assert.equal(m.boom.stun, BOMB.stunMs);
    const was = [r.p(1).x, r.p(1).y];
    r.add(100);
    r.h.on(r.cs[1], { t: 'hall-go', x: 300, y: 300 }, 'p1');
    assert.deepEqual([r.p(1).x, r.p(1).y], was, 'stunned: can’t walk');
    r.add(BOMB.stunMs);
    r.h.on(r.cs[1], { t: 'hall-go', x: 300, y: 300 }, 'p1');
    assert.equal(r.p(1).x, 300, 'and then they can');
    assert.equal(r.p(1).o, '');
    assert.equal(r.h.potato.on, false);
});

test('ebil points: one a pass, up to a few a game; leaving with it fizzles it; opted out and old rooms can’t play', () => {
    const r = room(2);
    const [a, b] = r.cs;
    r.h.on(a, { t: 'hall-hold', o: BOMB.o }, 'p0');
    r.h.on(a, { t: 'hall-give', to: r.hs[1] }, 'p0');
    const from = [a, b];
    for (let i = 0; i < 30; i++) { r.add(BOMB.backMs); r.h.on(from[(i + 1) % 2], { t: 'hall-give', to: r.hs[i % 2] }, 'x'); }
    const passes = a.got.filter(m => m.t === 'hall-bomb' && m.from === r.hs[0]);
    assert.ok(passes.length > BOMB.ebilPerGame);
    assert.equal(passes.filter(m => m.ebil).length, BOMB.ebilPerGame);
    const [gone, stay] = r.h.potato.g.h === r.hs[0] ? [a, b] : [b, a];
    r.h.leave(gone);
    assert.equal(stay.last('hall-bomb').fizzle, true);
    assert.equal(r.h.potato.on, false);

    const s = room(3);
    s.h.on(s.cs[2], { t: 'hall-safe', on: true }, 'p2');
    s.h.on(s.cs[0], { t: 'hall-hold', o: BOMB.o }, 'p0');
    s.h.on(s.cs[0], { t: 'hall-give', to: s.hs[2] }, 'p0');
    assert.match(s.cs[0].last('error').message, /doesn’t want to play/);
    assert.equal(s.h.potato.on, false);
    s.p(1).v = 3;
    s.h.on(s.cs[0], { t: 'hall-give', to: s.hs[1] }, 'p0');
    assert.match(s.cs[0].last('error').message, /too old/);
});
