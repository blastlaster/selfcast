// Duels in The Hall (engine/hall-duel.js): challenge, bonk stuns, slaps chain fish → salmon → tuna, snowballs slow (three levels).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Hall } from '../engine/hall.js';
import { DUEL } from '../engine/hall-duel.js';

function conn() {
    const c = { got: [], ws: { readyState: 1, send(s) { c.got.push(JSON.parse(s)); } } };
    c.last = (t) => [...c.got].reverse().find(m => m.t === t);
    c.all = (t) => c.got.filter(m => m.t === t);
    return c;
}
function room() {
    let t = 1000;
    const h = new Hall({ send: (c, o) => c.ws.send(JSON.stringify(o)), now: () => t });
    h.stop();
    const a = conn(), b = conn(), c = conn();
    h.on(a, { t: 'hall-join', v: 3 }, 'ann'); h.on(b, { t: 'hall-join', v: 3 }, 'bo'); h.on(c, { t: 'hall-join', v: 3 }, 'cy');
    const id = (x) => x.last('hall-welcome').you;
    const add = (ms) => { t += ms; h.tick(); };
    return { h, a, b, c, ha: id(a), hb: id(b), hc: id(c), add, p: (x) => h.people.get(x) };
}
/** A duel between a and b, past the countdown, standing close enough to swing. */
function duel() {
    const r = room();
    r.h.on(r.a, { t: 'hall-duel', to: r.hb });
    const d = r.b.last('hall-duel');
    assert.equal(d.state, 'asked');
    r.h.on(r.b, { t: 'hall-duel-answer', id: d.id, ok: true });
    assert.equal(r.a.last('hall-duel').state, 'ready');
    r.add(DUEL.readyMs + 1);
    assert.equal(r.a.last('hall-duel').state, 'fighting');
    r.p(r.b).x = r.p(r.a).x + 60;                     // in reach
    const hit = (from, k) => { r.add(DUEL.hitEveryMs + 1); r.h.on(from, { t: 'hall-hit', to: from === r.a ? r.hb : r.ha, k }); };
    return { ...r, id: d.id, hit };
}

test('a duel: asked, accepted, both put in their places for a countdown, then the fight', () => {
    const r = room();
    r.h.on(r.a, { t: 'hall-duel', to: r.hb });
    const d = r.c.last('hall-duel');
    assert.equal(d.a, r.ha); assert.equal(d.b, r.hb);
    r.h.on(r.a, { t: 'hall-duel', to: r.hc });
    assert.match(r.a.last('error').message, /already/);
    r.h.on(r.a, { t: 'hall-duel-answer', id: d.id, ok: true });
    assert.equal(r.a.last('hall-duel').state, 'asked', 'only the one challenged can accept');
    r.h.on(r.b, { t: 'hall-duel-answer', id: d.id, ok: true });
    const put = r.c.last('hall-at');
    assert.ok(put.put && put.at[r.ha] && put.at[r.hb]);
    assert.equal(Math.abs(put.at[r.ha][0] - put.at[r.hb][0]), DUEL.gap);
    // Nobody walks during the countdown.
    const x = r.p(r.a).x;
    r.h.on(r.a, { t: 'hall-go', x: 10, y: 500 });
    assert.equal(r.p(r.a).x, x);
    r.add(DUEL.readyMs + 1);
    assert.equal(r.c.last('hall-duel').state, 'fighting');
});

test('duellists only hit each other, and nobody else can hit them', () => {
    const r = duel();
    r.p(r.c).x = r.p(r.a).x; r.p(r.c).y = r.p(r.a).y;
    r.add(1000);
    r.h.on(r.a, { t: 'hall-hit', to: r.hc, k: 'bonk' });
    assert.match(r.a.last('error').message, /opponent/);
    r.h.on(r.c, { t: 'hall-hit', to: r.ha, k: 'bonk' });
    assert.match(r.c.last('error').message, /in a duel/);
    assert.equal(r.c.all('hall-hit').length, 0);
});

test('three slaps in a row — fish, salmon, tuna — take the round, each knocking them back', () => {
    const r = duel();
    const x0 = r.p(r.b).x;
    r.hit(r.a, 'slap');
    let m = r.c.last('hall-hit');
    assert.equal(m.n, 1); assert.equal(m.duel, r.id);
    assert.equal(r.p(r.b).x, x0 + DUEL.knock, 'knocked away from the slapper');
    assert.deepEqual(m.to, [r.p(r.b).x, r.p(r.b).y]);
    r.hit(r.a, 'slap');
    assert.equal(r.c.last('hall-hit').n, 2);
    r.p(r.b).x = r.p(r.a).x + 60;
    r.hit(r.a, 'slap');
    assert.equal(r.c.last('hall-hit').n, 3);
    assert.ok(Math.abs(r.p(r.b).x - r.p(r.a).x) > DUEL.fling / 2, 'the tuna throws them across the room');
    const d = r.c.last('hall-duel');
    assert.equal(d.state, 'round'); assert.equal(d.win, r.ha); assert.deepEqual(d.score, [1, 0]);
});

test('a hit landed on you breaks your chain; too long between breaks it too', () => {
    const r = duel();
    r.hit(r.a, 'slap'); r.hit(r.a, 'slap');
    assert.equal(r.c.last('hall-duel').chain[r.ha].slap, 2);
    r.p(r.b).x = r.p(r.a).x + 60;
    r.hit(r.b, 'slap');                                  // b slaps back
    assert.equal(r.c.last('hall-duel').chain[r.ha].slap, 0);
    r.p(r.b).x = r.p(r.a).x + 60;
    r.hit(r.a, 'slap');
    assert.equal(r.c.last('hall-hit').n, 1, 'starts again with the fish');
    r.add(DUEL.chainMs + 10);
    r.p(r.b).x = r.p(r.a).x + 60;
    r.hit(r.a, 'slap');
    assert.equal(r.c.last('hall-hit').n, 1, 'left too long');
});

test('a bonk stuns: they can’t walk or hit back for a moment, and can’t be stunned again straight away', () => {
    const r = duel();
    r.hit(r.a, 'bonk');
    assert.ok(r.c.last('hall-duel').st[r.hb].stun > 0);
    const x = r.p(r.b).x;
    r.h.on(r.b, { t: 'hall-go', x: 10, y: 500 });
    assert.equal(r.p(r.b).x, x, 'rooted');
    const n = r.c.all('hall-hit').length;
    r.hit(r.b, 'slap');
    assert.equal(r.c.all('hall-hit').length, n, 'no hitting back while stunned');
    r.add(DUEL.stunMs);
    r.h.on(r.b, { t: 'hall-go', x: r.p(r.a).x + 60, y: r.p(r.a).y });
    assert.equal(r.p(r.b).x, r.p(r.a).x + 60, 'walks again');
    r.h.duels.of(r.p(r.a)).s[r.ha].bonkAt = 0;           // (as if a's bonk were ready again)
    r.hit(r.a, 'bonk');
    assert.equal(r.c.last('hall-duel').st[r.hb].stun, 0, 'just out of one: not stunned again straight away');
    r.add(DUEL.immuneMs + DUEL.bonkEveryMs);
    r.hit(r.a, 'bonk');
    assert.ok(r.c.last('hall-duel').st[r.hb].stun > 0, 'later, yes');
});

test('snowballs slow, more with each in a row (to 3, no freeze); a teched one breaks the chain', () => {
    const r = duel();
    const land = () => r.add(DUEL.snowLandMs + 1);
    r.p(r.b).x = 900; r.p(r.a).x = 100;                 // from anywhere
    r.hit(r.a, 'snowball'); land();
    let d = r.c.last('hall-duel');
    assert.ok(d.st[r.hb].slow > 0); assert.equal(d.st[r.hb].lvl, 1); assert.equal(d.chain[r.ha].snow, 1);
    r.hit(r.a, 'snowball');
    r.h.on(r.b, { t: 'hall-tech' });                    // dodged
    land();
    assert.equal(r.c.last('hall-duel').chain[r.ha].snow, 0, 'teched: the chain is broken');
    for (let i = 1; i <= 4; i++) {
        r.hit(r.a, 'snowball'); land();
        d = r.c.last('hall-duel');
        assert.equal(d.st[r.hb].lvl, Math.min(3, i), 'level ' + Math.min(3, i)); assert.ok(d.st[r.hb].slow > 0);
        assert.equal(d.st[r.hb].frozen, undefined, 'no freeze');
    }
    const x = r.p(r.b).x;
    r.h.on(r.b, { t: 'hall-go', x: 10, y: 500 });
    assert.notEqual(r.p(r.b).x, x, 'slow, but still walking');
});

test('best of three; leaving or giving up hands the other the duel', () => {
    const r = duel();
    for (let round = 0; round < 2; round++) {
        if (round) { r.add(DUEL.roundMs + 1); r.add(DUEL.readyMs + 1); }
        for (let i = 0; i < 3; i++) { r.p(r.b).x = r.p(r.a).x + 60; r.hit(r.a, 'slap'); }
    }
    let d = r.c.last('hall-duel');
    assert.equal(d.state, 'over'); assert.equal(d.win, r.ha); assert.deepEqual(d.score, [2, 0]);
    r.add(DUEL.overMs + 1);
    assert.ok(r.c.last('hall-duel-del'));
    assert.equal(r.p(r.a).duel, '', 'free to duel again');

    const q = duel();
    q.h.on(q.a, { t: 'hall-duel-quit', id: q.id });
    d = q.c.last('hall-duel');
    assert.equal(d.state, 'over'); assert.equal(d.win, q.hb); assert.equal(d.why, 'quit');
    const l = duel();
    l.h.leave(l.b);
    d = l.c.last('hall-duel');
    assert.equal(d.win, l.ha); assert.equal(d.why, 'left');
});

test('old rooms can’t be challenged, and safe people can’t duel', () => {
    const r = room();
    const old = conn();
    r.h.on(old, { t: 'hall-join' }, 'old');
    r.h.on(r.a, { t: 'hall-duel', to: old.last('hall-welcome').you });
    assert.match(r.a.last('error').message, /too old/);
    r.h.on(r.c, { t: 'hall-safe', on: true });
    r.h.on(r.a, { t: 'hall-duel', to: r.hc });
    assert.match(r.a.last('error').message, /doesn’t want/);
});
