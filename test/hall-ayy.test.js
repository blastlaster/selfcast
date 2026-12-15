// ayy lmao (engine/hall-ayy.js): alien heads rain on the room; every few times a UFO takes someone, and puts them back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Hall } from '../engine/hall.js';
import { AYY } from '../engine/hall-ayy.js';

function conn() {
    const c = { got: [], ws: { readyState: 1, send(s) { c.got.push(JSON.parse(s)); } } };
    c.last = (t) => [...c.got].reverse().find(m => m.t === t);
    c.all = (t) => c.got.filter(m => m.t === t);
    return c;
}
function room(n = 2, v = 5) {
    let t = 1000;
    const h = new Hall({ send: (c, o) => c.ws.send(JSON.stringify(o)), now: () => t });
    h.stop();
    const cs = [], hs = [];
    for (let i = 0; i < n; i++) {
        const c = conn();
        h.on(c, { t: 'hall-join', v }, 'p' + i);
        cs.push(c); hs.push(c.last('hall-welcome').you);
    }
    return { h, cs, hs, add: (ms) => { t += ms; }, p: (i) => h.byId(hs[i]) };
}

test('ayy lmao rains alien heads, not more than once a cooldown; other chat doesn’t', () => {
    const r = room(2);
    assert.equal(r.h.said('hello there'), false);
    assert.equal(r.h.said('AYYYY LMAOOO'), true);
    assert.ok(r.cs[1].last('hall-ayy').rain);
    assert.equal(r.h.said('ayy lmao'), false, 'cooling down');
    r.add(AYY.everyMs);
    assert.equal(r.h.said('lol ayy lmao'), true);
    assert.equal(r.cs[0].all('hall-ayy').length, 2);
    const e = room(0);
    assert.equal(e.h.said('ayy lmao'), false, 'nobody in the room: nothing');
});

test('every few rains the UFO takes someone; they can’t walk; they’re put back on the dance floor', () => {
    const r = room(1);
    r.h.ayy.next = 2;
    r.h.said('ayy lmao'); r.add(AYY.everyMs);
    assert.equal(r.cs[0].last('hall-ayy').ufo, undefined);
    r.h.said('ayy lmao');
    const m = r.cs[0].last('hall-ayy');
    assert.equal(m.ufo.h, r.hs[0]);
    assert.ok(r.h.ayy.taken(r.p(0)));
    assert.deepEqual(r.h.welcome(r.p(0)).ayy, [r.hs[0]], 'newcomers know who’s up there');
    const x = r.p(0).x;
    r.h.on(r.cs[0], { t: 'hall-go', x: 10, y: 10 }, 'p0');
    assert.equal(r.p(0).x, x, 'can’t walk off');
    r.add(AYY.awayMs - 1); r.h.ayy.tick();
    assert.ok(r.h.ayy.taken(r.p(0)), 'not yet');
    r.add(1); r.h.ayy.tick();
    const b = r.cs[0].last('hall-ayy');
    assert.equal(b.back, r.hs[0]);
    const F = AYY.floor;
    assert.ok(b.x >= F.x0 && b.x <= F.x1 && b.y >= F.y0 && b.y <= F.y1, 'on the dance floor');
    assert.equal(r.h.ayy.taken(r.p(0)), false);
    assert.ok(r.h.ayy.next >= AYY.ufoEvery[0] && r.h.ayy.n === 0, 'counting again');
});

test('nobody riding a UFO, on an old app or in a game is taken (the UFO waits for the next time)', () => {
    const r = room(2);
    r.p(0).l = { ...r.p(0).l, ride: AYY.ride };
    r.p(1).v = 4;
    r.h.ayy.next = 1;
    r.h.said('ayy lmao');
    assert.equal(r.cs[0].last('hall-ayy').ufo, undefined);
    r.p(1).v = 5;
    r.add(AYY.everyMs);
    r.h.said('ayy lmao');
    assert.equal(r.cs[0].last('hall-ayy').ufo.h, r.hs[1]);
    r.h.leave(r.cs[1]);
    assert.equal(r.h.ayy.list().length, 0, 'leaving while up there');
});
