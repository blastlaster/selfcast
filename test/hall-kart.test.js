// Super Nice Kart (engine/hall-kart.js): the tracks; lobbies (seats, the host, joining mid-race, leaving), the
// referee (speed, the barrier, laps in order), points across races, the vote, practice and circuits, the station's lobby.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Hall } from '../engine/hall.js';
import { KART, LOBBY, POINTS, makeTrack, checkTrack, TRACK_IDS } from '../engine/hall-kart.js';

function conn() {
    const c = { got: [], ws: { readyState: 1, send(s) { c.got.push(JSON.parse(s)); } } };
    c.last = (t) => [...c.got].reverse().find(m => m.t === t);
    c.all = (t) => c.got.filter(m => m.t === t);
    return c;
}
function room(n = 2, v = LOBBY.roomV) {
    let t = 1000;
    const h = new Hall({ send: (c, o) => c.ws.send(JSON.stringify(o)), now: () => t });
    h.stop();
    h.kart.manual = true;
    const cs = [], hs = [];
    for (let i = 0; i < n; i++) {
        const c = conn();
        h.on(c, { t: 'hall-join', v }, 'p' + i);
        cs.push(c); hs.push(c.last('hall-welcome').you);
    }
    return { h, cs, hs, add: (ms) => { t += ms; }, p: (i) => h.byId(hs[i]) };
}
const lobby = (r) => [...r.h.kart.lobbies.values()][0];
/** Racing round: point by point along the path from where they are, a message every 100 ms. */
function drive(r, i, points) {
    const L = lobby(r), P = L.track.path, n = P.length, rr = L.racers.get(r.hs[i]);
    let at = rr.i;
    for (let s = 0; s < points; s++) {
        at = (at + 2) % n;
        r.add(100);
        r.h.on(r.cs[i], { t: 'hall-kart-at', id: L.id, x: P[at][0], y: P[at][1], a: 0, v: 480 }, 'p' + i);
    }
}
const lap = (r) => Math.ceil(lobby(r).track.path.length / 2) + 6;     // points of drive() for one lap (from the grid)
/** Through the countdown to the green light. */
function go(r) { const L = lobby(r); r.h.kart.step(L); assert.equal(L.state, 'race'); }

test('the tracks: closed loops, evenly spaced, every one passing the check', () => {
    for (const id of TRACK_IDS) {
        const t = makeTrack(id);
        assert.ok(t.path.length > 200, id);
        for (let i = 0; i < t.path.length; i++) {
            const a = t.path[i], b = t.path[(i + 1) % t.path.length], d = Math.hypot(b[0] - a[0], b[1] - a[1]);
            assert.ok(d > KART.step * 0.5 && d < KART.step * 1.5, id + ': point ' + i + ' is ' + d + ' from the next');
        }
        assert.deepEqual(checkTrack(t), [], id);
        assert.ok(t.look && t.look.road, id + ' has its colours');
    }
    const bad = makeTrack('neon');
    bad.path = bad.path.map(([x, y]) => [x, y < 1300 ? y : 2600 - y]);
    assert.ok(checkTrack(bad).length > 0, 'the check catches a track that folds back on itself');
});

test('a public lobby: open it (and invite someone), sit down, the host starts; racers don’t walk; an old room is told', () => {
    const r = room(3);
    r.h.on(r.cs[0], { t: 'hall-kart-new', mode: 'public', track: 'frost', laps: 1, invite: r.hs[1] }, 'p0');
    const L = lobby(r);
    assert.equal(r.cs[2].last('hall-kart').state, 'lobby');
    assert.equal(r.cs[2].last('hall-kart').track.id, 'frost');
    assert.equal(r.cs[1].last('hall-kart-invite').id, L.id, 'the invite');
    assert.equal(r.cs[2].last('hall-kart-invite'), undefined, 'just to them');
    r.h.on(r.cs[1], { t: 'hall-kart-join', id: L.id }, 'p1');
    assert.deepEqual(r.cs[2].last('hall-kart').seats, [r.hs[0], r.hs[1]]);
    r.h.on(r.cs[1], { t: 'hall-kart-start', id: L.id }, 'p1');
    assert.equal(L.state, 'lobby', 'only the host starts it');
    r.h.on(r.cs[0], { t: 'hall-kart-start', id: L.id }, 'p0');
    assert.equal(L.state, 'count');
    assert.ok(r.cs[0].last('hall-kart-fix') && r.cs[1].last('hall-kart-fix'), 'both on the grid');
    assert.ok(r.h.kart.racing(r.p(0)) && !r.h.kart.racing(r.p(2)));
    const x = r.p(0).x;
    r.h.on(r.cs[0], { t: 'hall-go', x: 10, y: 10 }, 'p0');
    assert.equal(r.p(0).x, x, 'racers don’t walk the room');
    const o = room(1, LOBBY.roomV - 1);
    o.h.on(o.cs[0], { t: 'hall-kart-new', mode: 'public' }, 'p0');
    assert.equal(o.h.kart.lobbies.size, 0);
    assert.match(o.cs[0].last('error').message, /too old/);
});

test('the referee: too fast or through the barrier and you’re put back; going round the wrong way doesn’t count', () => {
    const r = room(2);
    r.h.on(r.cs[0], { t: 'hall-kart-new', mode: 'public', track: 'neon', laps: 1 }, 'p0');
    const L = lobby(r);
    r.h.on(r.cs[1], { t: 'hall-kart-join', id: L.id }, 'p1');
    r.h.on(r.cs[0], { t: 'hall-kart-start', id: L.id }, 'p0');
    go(r);
    const me = L.racers.get(r.hs[0]), x0 = me.x;
    r.add(100);
    const fixes = r.cs[0].all('hall-kart-fix').length;
    r.h.on(r.cs[0], { t: 'hall-kart-at', id: L.id, x: me.x + 400, y: me.y, a: 0, v: 520 }, 'p0');
    assert.equal(r.cs[0].all('hall-kart-fix').length, fixes + 1, 'a 400-unit jump in 0.1 s: put back');
    assert.equal(me.x, x0);
    r.add(3000);
    r.h.on(r.cs[0], { t: 'hall-kart-at', id: L.id, x: 1200, y: 1500, a: 0, v: 520 }, 'p0');
    assert.equal(r.cs[0].all('hall-kart-fix').length, fixes + 2, 'through the barrier');
    const P = L.track.path, n = P.length;
    let at = me.i;
    for (let s = 0; s < 20; s++) { at = (at - 2 + n) % n; r.add(100); r.h.on(r.cs[0], { t: 'hall-kart-at', id: L.id, x: P[at][0], y: P[at][1], a: 0, v: 480 }, 'p0'); }
    assert.ok(me.prog < -30, 'going the wrong way loses ground');
});

test('points add up over races; someone sitting down mid-race races the next; the vote picks the track', () => {
    const r = room(3);
    r.h.on(r.cs[0], { t: 'hall-kart-new', mode: 'public', track: 'neon', laps: 1 }, 'p0');
    const L = lobby(r);
    r.h.on(r.cs[1], { t: 'hall-kart-join', id: L.id }, 'p1');
    r.h.on(r.cs[0], { t: 'hall-kart-start', id: L.id }, 'p0');
    go(r);
    r.h.on(r.cs[2], { t: 'hall-kart-join', id: L.id }, 'p2');
    assert.ok(L.seats.has(r.hs[2]) && !L.racers.has(r.hs[2]), 'in for the next one, watching this one');
    drive(r, 1, lap(r)); drive(r, 0, lap(r));
    assert.equal(L.state, 'results', 'everyone home: the results');
    const m = r.cs[2].last('hall-kart');
    assert.deepEqual(m.last.rows.map(x => [x.h, x.pts]), [[r.hs[1], POINTS[0]], [r.hs[0], POINTS[1]]]);
    assert.equal(m.board[0].h, r.hs[1], 'the winner tops the board');
    assert.ok(r.p(1).star > r.h.now(), 'and gets the star');
    r.h.kart.step(L);
    assert.equal(L.state, 'vote');
    r.h.on(r.cs[0], { t: 'hall-kart-vote', id: L.id, track: 'sunset' }, 'p0');
    r.h.on(r.cs[1], { t: 'hall-kart-vote', id: L.id, track: 'sunset' }, 'p1');
    r.h.on(r.cs[2], { t: 'hall-kart-vote', id: L.id, track: 'frost' }, 'p2');
    assert.equal(r.cs[0].last('hall-kart').votes[r.hs[2]], 'frost');
    r.h.kart.step(L);
    assert.equal(L.track.id, 'sunset', 'the most votes');
    assert.equal(L.state, 'count');
    assert.equal(L.racers.size, 3, 'the latecomer’s racing now');
    go(r);
    drive(r, 2, lap(r)); drive(r, 0, lap(r)); drive(r, 1, lap(r));
    const b = r.cs[0].last('hall-kart').board.map(x => [x.h, x.pts]);
    assert.deepEqual(b, [[r.hs[0], POINTS[1] + POINTS[1]], [r.hs[1], POINTS[0] + POINTS[2]], [r.hs[2], POINTS[0]]].sort((a, c) => c[1] - a[1]), 'added up');
});

test('leaving: the host passes on; the last one out closes it; nobody’s booted between races', () => {
    const r = room(2);
    r.h.on(r.cs[0], { t: 'hall-kart-new', mode: 'public', laps: 1 }, 'p0');
    const L = lobby(r);
    r.h.on(r.cs[1], { t: 'hall-kart-join', id: L.id }, 'p1');
    r.h.on(r.cs[0], { t: 'hall-kart-leave', id: L.id }, 'p0');
    assert.equal(L.host, r.hs[1], 'the host passes on');
    r.h.on(r.cs[1], { t: 'hall-kart-start', id: L.id }, 'p1');
    go(r);
    drive(r, 1, lap(r));
    r.h.kart.step(L); r.h.kart.step(L);
    assert.equal(L.state, 'count', 'on to the next race, still seated');
    r.h.leave(r.cs[1]);
    assert.equal(r.h.kart.lobbies.size, 0, 'the last one gone: closed');
    assert.equal(r.cs[0].last('hall-kart').state, '');
});

test('practice: one player, the track they pick, again and again — or a circuit of every track', () => {
    const r = room(2);
    r.h.on(r.cs[0], { t: 'hall-kart-new', mode: 'practice', track: 'static', laps: 1 }, 'p0');
    const L = lobby(r);
    assert.equal(L.state, 'count', 'straight onto the grid');
    assert.equal(L.track.id, 'static');
    r.h.on(r.cs[1], { t: 'hall-kart-join', id: L.id }, 'p1');
    assert.equal(L.seats.size, 1, 'nobody else sits down');
    go(r); drive(r, 0, lap(r));
    assert.equal(r.cs[0].last('hall-kart').times.length, 1, 'their time');
    r.h.kart.step(L);
    assert.equal(L.state, 'lobby', 'over to them');
    r.h.on(r.cs[0], { t: 'hall-kart-start', id: L.id, track: 'circuit' }, 'p0');
    for (let i = 0; i < TRACK_IDS.length; i++) {
        assert.equal(L.track.id, TRACK_IDS[i]);
        go(r); drive(r, 0, lap(r));
        r.h.kart.step(L);
    }
    assert.equal(L.state, 'lobby', 'the circuit done');
    assert.equal(r.cs[0].last('hall-kart').circuit.i, TRACK_IDS.length - 1);
    assert.ok(L.circuit.ms > 0, 'its total time');
});

test('the station’s lobby: the whole room invited, it starts by itself, and closes when the studio says', () => {
    const r = room(2);
    assert.equal(r.h.kart.station(2), '');
    const L = lobby(r);
    assert.equal(L.kind, 'station');
    assert.equal(r.cs[1].last('hall-kart-invite').from, '');
    r.h.on(r.cs[1], { t: 'hall-kart-join', id: L.id }, 'p1');
    r.h.kart.step(L);
    assert.equal(L.state, 'count', 'by itself');
    r.h.kart.closeStation();
    assert.equal(r.h.kart.lobbies.size, 0);
    assert.match(new Hall({ send() {}, now: () => 0 }).kart.station(), /Nobody/);
});
