// Dodgeball in The Hall (engine/hall-dodge.js, through engine/hall.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Hall } from '../engine/hall.js';
import { DODGE, BALL, PERFECT, ballAt, catchWindow } from '../engine/hall-dodge.js';

function conn() {
    const c = { got: [], ws: { readyState: 1, send(s) { c.got.push(JSON.parse(s)); } } };
    c.last = (t) => [...c.got].reverse().find(m => m.t === t);
    return c;
}
function room(n) {
    let t = 1000;
    const h = new Hall({ send: (c, o) => c.ws.send(JSON.stringify(o)), now: () => t });
    h.stop();
    const cs = Array.from({ length: n }, () => conn());
    cs.forEach((c, i) => h.on(c, { t: 'hall-join', v: 2 }, 'p' + i));
    const ids = cs.map(c => c.last('hall-welcome').you);
    const of = (id) => cs[ids.indexOf(id)];
    const go = (ms) => { t += ms; h.tick(); };
    return { h, cs, ids, of, go, state: () => cs[0].last('hall-db') };
}

test('dodgeball: everyone is asked, those who say yes make two teams, the rest stand at the back', () => {
    const { h, cs, ids, state } = room(5);
    assert.equal(h.dodge.start(), '');
    assert.equal(state().state, 'asking');
    assert.match(h.dodge.start(), /already/);
    cs.slice(0, 4).forEach((c, i) => h.on(c, { t: 'hall-db-join', yes: true }, 'p' + i));
    h.on(cs[4], { t: 'hall-db-join', yes: false }, 'p4');
    // Everyone answered: straight on.
    const s = state();
    assert.equal(s.state, 'ready'); assert.equal(s.round, 1);
    assert.deepEqual([s.teams[0].length, s.teams[1].length], [2, 2]);
    assert.ok(!s.teams.flat().includes(ids[4]));
    assert.ok(s.teams[0].concat(s.teams[1]).includes(s.ball), 'a player has the ball');
    // Everyone's moved into place; the one sitting out can't walk onto the floor.
    const put = cs[4].last('hall-at');
    assert.equal(put.put, true);
    for (const [hh, [x, y]] of Object.entries(put.at)) {
        const t = s.teams[0].includes(hh) ? 0 : s.teams[1].includes(hh) ? 1 : -1;
        if (t === 0) assert.ok(x <= 470 && y >= 180, 'red on the left');
        if (t === 1) assert.ok(x >= 530 && y >= 180, 'blue on the right');
        if (t < 0) assert.ok(y <= 110, 'sitting out: at the back');
    }
    h.on(cs[4], { t: 'hall-go', x: 500, y: 600 }, 'p4');
    assert.ok(h.byId(ids[4]).y <= 110);
    // A red player can't cross the middle.
    const red = h.byId(s.teams[0][0]);
    h.on(cs[ids.indexOf(red.h)], { t: 'hall-go', x: 900, y: 600 }, '');
    assert.ok(red.x <= 470);
});

test('dodgeball: the ball rolls the way it was thrown, slows down and bounces off the walls', () => {
    // Straight at the right-hand wall: it comes back off it.
    const b = { x: 200, y: 40, vx: 160, vy: 0 };
    const at = (s) => ballAt(b, s);
    assert.ok(at(0.1).x > 200);
    const back = [0.1, 0.2, 0.3, 0.4, 0.5].map(s => at(s).x);
    assert.ok(back.some(x => x > 215) && back[4] < back[2], 'it bounced: on the way back');
    assert.ok(at(0.5).v < at(0.1).v, 'slowing down');
    assert.ok(at(10).dead, 'and it stops');
    // A charged throw has less time to catch it.
    assert.ok(catchWindow(BALL.vMax) < catchWindow(BALL.v0));
    assert.ok(catchWindow(BALL.vMax) >= BALL.windowMin);
});

test('dodgeball: aimed throws, past teammates; a catch knocks the catcher back; a perfect throw; a tech too early is a hit; rounds and the game', () => {
    const { h, cs, of, go, state } = room(4);
    h.dodge.start();
    cs.forEach((c, i) => h.on(c, { t: 'hall-db-join', yes: true }, 'p' + i));
    go(DODGE.readyMs);
    let s = state();
    assert.equal(s.state, 'playing');
    const teamOf = (x) => s.teams[0].includes(x) ? 0 : 1;
    const holder = s.ball, T = teamOf(holder), mate = s.teams[T].find(x => x !== holder);
    const [o1, o2] = s.teams[1 - T];
    // Where everyone stands (red left, blue right): holder and o1 face each other; the mate is in the way; o2 far off.
    const xs = T === 0 ? [250, 400, 700] : [750, 600, 300];
    const put = (id, x, y) => { const p = h.byId(id); p.x = x; p.y = y; };
    put(holder, xs[0], 600); put(mate, xs[1], 600); put(o1, xs[2], 600); put(o2, xs[2], 150 + 50);
    /** Steps on until the ball gets to someone (or stops). */
    const until = () => { for (let i = 0; i < 600 && h.dodge.g.flying && !h.dodge.g.flying.reach; i++) go(10); return h.dodge.g.flying && h.dodge.g.flying.reach; };
    // Only whoever has it can throw.
    h.on(of(mate), { t: 'hall-db-throw', ax: xs[2], ay: 600, c: 0 }, '');
    assert.equal(cs[0].last('hall-db-ball'), undefined);
    // Charging: the room sees it.
    h.on(of(holder), { t: 'hall-db-charge', on: true }, '');
    assert.deepEqual(cs[0].last('hall-db-charge'), { t: 'hall-db-charge', h: holder, on: true });
    // Thrown at o1, right past the mate: o1 techs it in time. A catch: nobody's out, and it knocks o1 back.
    h.on(of(holder), { t: 'hall-db-throw', ax: xs[2], ay: 600, c: 0.3 }, '');
    const ball = cs[0].last('hall-db-ball');
    assert.equal(ball.a, holder);
    assert.ok(T === 0 ? ball.vx > 0 : ball.vx < 0, 'the way it was aimed');
    let r = until();
    assert.equal(r.h, o1, 'it went past the teammate to the other team');
    h.on(of(o1), { t: 'hall-db-catch', id: ball.id }, '');
    const before = h.byId(o1).x;
    go(BALL.graceMs);
    const res = cs[0].last('hall-db-res');
    assert.deepEqual([res.k, res.b], ['catch', o1]);
    assert.ok(T === 0 ? res.to[0] > before : res.to[0] < before, 'knocked back, the way the ball was going');
    assert.equal(h.byId(o1).x, res.to[0]);
    s = state();
    assert.equal(s.ball, o1); assert.deepEqual(s.out, [], 'catching doesn’t put anyone out');
    // A perfect throw (let go just as it's full) is faster than a fully charged one.
    // o1 throws it perfectly at the mate, who tries far too early: that try's gone, and it's a hit.
    put(mate, T === 0 ? 60 : 940, 600); put(holder, xs[0], 200);
    h.on(of(o1), { t: 'hall-db-throw', ax: T === 0 ? 60 : 940, ay: 600, c: 5 }, '');
    const b2 = cs[0].last('hall-db-ball');
    assert.equal(b2.perfect, true);
    assert.ok(Math.abs(Math.hypot(b2.vx, b2.vy) - (BALL.v0 + (BALL.vMax - BALL.v0) * PERFECT)) < 0.1, 'as fast as a perfect one gets, and no faster');
    h.on(of(mate), { t: 'hall-db-catch', id: b2.id }, '');
    r = until();
    assert.equal(r.h, mate);
    h.on(of(mate), { t: 'hall-db-catch', id: b2.id }, '');                // a second try doesn't count
    go(BALL.graceMs);
    assert.equal(cs[0].last('hall-db-res').k, 'hit');
    // Then the holder too: the round's theirs.
    s = state();
    assert.deepEqual(s.out, [mate]);
    assert.equal(s.ball, holder, 'the ball goes to the side that was hit');
    go(DODGE.shotMs);                                                      // held too long: over to the others
    s = state();
    put(s.ball, xs[2], 600); put(holder, xs[0], 600);
    h.on(of(s.ball), { t: 'hall-db-throw', ax: xs[0], ay: 600, c: 0.5 }, '');
    until(); go(BALL.graceMs);
    assert.equal(cs[0].last('hall-db-res').k, 'hit');
    s = state();
    assert.equal(s.state, 'round'); assert.equal(s.score[1 - T], 1);
    // Round two: a throw at nobody rolls to a stop; whoever's nearest on that side picks it up.
    go(DODGE.roundMs); go(DODGE.readyMs);
    s = state();
    assert.equal(s.state, 'playing'); assert.equal(s.round, 2);
    const h2 = s.ball, T2 = teamOf(h2);
    for (const id of s.teams.flat()) put(id, teamOf(id) === 0 ? 100 : 900, id === h2 ? 950 : 300);
    h.on(of(h2), { t: 'hall-db-throw', ax: T2 === 0 ? 300 : 700, ay: 960, c: 0 }, '');
    until();
    assert.equal(cs[0].last('hall-db-res').k, 'dead', 'nobody there: it stopped');
    assert.ok(state().ball, 'someone has it again');
    // The shot clock: hold it too long and it goes over.
    const holder3 = state().ball;
    go(DODGE.shotMs);
    assert.notEqual(teamOf(state().ball), teamOf(holder3));
});

test('dodgeball: too few players, and a whole team walking out', () => {
    const r = room(3);
    r.h.dodge.start();
    r.h.on(r.cs[0], { t: 'hall-db-join', yes: true }, 'p0');
    r.go(DODGE.askMs);
    assert.match(r.cs[0].last('error').message, /Not enough/);
    assert.equal(r.h.dodge.on, false);
    // Two play; one leaves mid-game: the other team wins.
    r.h.dodge.start();
    r.h.on(r.cs[0], { t: 'hall-db-join', yes: true }, 'p0'); r.h.on(r.cs[1], { t: 'hall-db-join', yes: true }, 'p1');
    r.go(DODGE.askMs);
    r.go(DODGE.readyMs);
    const s = r.state();
    r.h.leave(r.cs[0]);
    const e = r.cs[1].last('hall-db');
    assert.equal(e.state, 'over'); assert.equal(e.win, s.teams[0].includes(r.ids[0]) ? 1 : 0);
});

test('dodgeball: someone whose room is too old to play is told to reload the page to join in', () => {
    const { h, cs } = room(2);
    const oldPage = conn();
    h.on(oldPage, { t: 'hall-join' }, 'old page');
    h.dodge.start();
    assert.match(oldPage.last('error').message, /Reload this page/);
    assert.equal(cs[0].last('error'), undefined, 'not those who can play');
});

test('dodgeball catch: judged by when the catcher pressed on their own screen (believed if recent)', async () => {
    const { Hall } = await import('../engine/hall.js');
    let t = 1000;
    const h = new Hall({ send: (c, o) => c.ws.send(JSON.stringify(o)), now: () => t });
    h.stop();
    const g = { id: 'x', flying: null };
    h.dodge.g = { state: 'playing', teams: [['a'], ['b']], out: new Set(), flying: { id: 'f1', team: 0, at: 1000, tries: new Map() } };
    const p = { h: 'b' };
    h.byId = (x) => (x === 'b' ? p : null);
    t = 1400;
    h.dodge.catchIt(p, 'f1', 0.25);                         // pressed 250 ms in, on their screen: counts as 1250
    assert.equal(h.dodge.g.flying.tries.get('b'), 1250);
    h.dodge.g.flying.tries.clear();
    h.dodge.catchIt(p, 'f1', 5);                            // "in the future": not believed, so now
    assert.equal(h.dodge.g.flying.tries.get('b'), 1400);
    h.dodge.g.flying.tries.clear();
    t = 3000;
    h.dodge.catchIt(p, 'f1', 0.1);                          // too long ago: now
    assert.equal(h.dodge.g.flying.tries.get('b'), 3000);
    void g;
});

test('dodgeball: the same answer again sends nothing, and changing your mind is limited (no flooding the room)', () => {
    const { h, cs } = room(3);
    h.dodge.start();
    const before = cs[1].got.filter(m => m.t === 'hall-db').length;
    for (let i = 0; i < 50; i++) h.on(cs[0], { t: 'hall-db-join', yes: true }, 'p0');
    assert.equal(cs[1].got.filter(m => m.t === 'hall-db').length, before + 1, 'one answer, one update');
    for (let i = 0; i < 50; i++) h.on(cs[0], { t: 'hall-db-join', yes: i % 2 === 1 }, 'p0');
    assert.ok(cs[1].got.filter(m => m.t === 'hall-db').length <= before + DODGE.maxAnswers, 'flip-flopping stops counting');
    assert.equal(cs[1].last('hall-db').state, 'asking');
});
