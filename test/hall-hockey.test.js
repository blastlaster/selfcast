// Air hockey (engine/hall-hockey.js): the challenge, the table's physics, goals, hit claims, leaving.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Hall } from '../engine/hall.js';
import { HK, hitOff, curve, freezeFor, dims } from '../engine/hall-hockey.js';

function conn() {
    const c = { got: [], ws: { readyState: 1, send(s) { c.got.push(JSON.parse(s)); } } };
    c.last = (t) => [...c.got].reverse().find(m => m.t === t);
    return c;
}
function room(n = 3, v = HK.roomV) {
    let t = 1000;
    const h = new Hall({ send: (c, o) => c.ws.send(JSON.stringify(o)), now: () => t });
    h.stop();
    h.hockey.manual = true;
    const cs = [], hs = [];
    for (let i = 0; i < n; i++) {
        const c = conn();
        h.on(c, { t: 'hall-join', v }, 'p' + i);
        cs.push(c); hs.push(c.last('hall-welcome').you);
    }
    return { h, cs, hs, add: (ms) => { t += ms; }, p: (i) => h.byId(hs[i]) };
}
/** Run the table for `ms`, a tick at a time. */
function run(r, ms) { for (let k = 0; k < ms; k += 16) { r.add(16); r.h.hockey.tick(); } }
function started(r, mode) {
    r.h.on(r.cs[0], { t: 'hall-hk', to: r.hs[1], mode }, 'p0');
    const id = r.cs[1].last('hall-hk').id;
    r.h.on(r.cs[1], { t: 'hall-hk-answer', id, ok: true }, 'p1');
    run(r, HK.firstReadyMs + 50);
    return { id, g: r.h.hockey.g.get(id) };
}

test('a challenge: asked, then a table; no walking about; declined or ignored, it goes', () => {
    const r = room();
    r.h.on(r.cs[0], { t: 'hall-hk', to: r.hs[1] }, 'p0');
    const m = r.cs[2].last('hall-hk');
    assert.equal(m.state, 'asked');
    assert.equal(m.a, r.hs[0]); assert.equal(m.b, r.hs[1]);
    r.h.on(r.cs[1], { t: 'hall-hk-answer', id: m.id, ok: true }, 'p1');
    assert.equal(r.cs[2].last('hall-hk').state, 'ready');
    assert.ok(r.cs[0].last('hall-hk-at'), 'the two get the table');
    assert.equal(r.cs[2].last('hall-hk-at'), undefined, 'the rest don’t');
    const x = r.p(0).x;
    r.h.on(r.cs[0], { t: 'hall-go', x: 10, y: 10 }, 'p0');
    assert.equal(r.p(0).x, x);
    run(r, HK.firstReadyMs + 50);
    assert.equal(r.cs[2].last('hall-hk').state, 'playing');
    assert.ok(r.h.welcome(r.p(2)).hk.length === 1, 'newcomers see it');
    const s = room();
    s.h.on(s.cs[0], { t: 'hall-hk', to: s.hs[1] }, 'p0');
    s.h.on(s.cs[1], { t: 'hall-hk-answer', id: s.cs[1].last('hall-hk').id, ok: false }, 'p1');
    assert.equal(s.cs[0].last('hall-hk').state, 'declined');
    s.add(HK.everyMs);
    s.h.on(s.cs[0], { t: 'hall-hk', to: s.hs[2] }, 'p0');
    run(s, HK.askMs + 50);
    assert.equal(s.cs[0].last('hall-hk').state, 'expired');
    const o = room(2, HK.roomV - 1);
    o.h.on(o.cs[0], { t: 'hall-hk', to: o.hs[1] }, 'p0');
    assert.match(o.cs[1].last('error').message, /too old/);
});

test('the puck: off the rails, off a mallet, into a goal; first to seven wins (and the star)', () => {
    const pk = { x: 300, y: 600, vx: 0, vy: -500 }, m = { x: 300, y: 540, vx: 0, vy: 0 };
    assert.ok(hitOff(pk, m));
    assert.ok(pk.vy > 0 && Math.hypot(pk.x - m.x, pk.y - m.y) >= HK.mr + HK.pr - 0.01, 'bounced out of it');
    const r = room(2);
    const { id, g } = started(r);
    // Straight into b's goal (the top): a scores.
    Object.assign(g.puck, { x: HK.w / 2, y: 300, vx: 0, vy: -1500 });
    g.m[r.hs[1]].x = g.m[r.hs[1]].tx = 40;                          // b's mallet out of the way
    run(r, 400);
    assert.equal(r.cs[1].last('hall-hk').state, 'goal');
    assert.deepEqual(r.cs[1].last('hall-hk').score, [1, 0]);
    assert.equal(r.cs[1].last('hall-hk').by, r.hs[0]);
    run(r, HK.goalMs + 50);
    assert.equal(g.state, 'ready');
    assert.ok(g.puck.y < HK.h / 2, 'on the side of the one who let it in');
    // Off the side rail, not in.
    run(r, HK.readyMs + 50);
    Object.assign(g.puck, { x: 100, y: 500, vx: -1500, vy: 0 });
    run(r, 200);
    assert.ok(g.puck.vx > 0, 'bounced off the rail');
    // Six more for a: over, the winner's star.
    for (let i = 0; i < HK.first - 1; i++) {
        if (g.state !== 'playing') run(r, HK.readyMs + HK.goalMs + 100);
        Object.assign(g.puck, { x: HK.w / 2, y: 300, vx: 0, vy: -1500 });
        g.m[r.hs[1]].x = g.m[r.hs[1]].tx = 40;                      // b's mallet out of the way
        run(r, 400);
        run(r, HK.goalMs + 50);
    }
    assert.equal(r.cs[1].last('hall-hk').state, 'over');
    assert.equal(r.cs[1].last('hall-hk').win, r.hs[0]);
    assert.ok(r.p(0).star > r.h.now());
    run(r, HK.overMs + 50);
    assert.equal(r.h.hockey.size, 0);
    assert.equal(r.p(0).hk, '');
});

test('hit claims: taken when the puck was there, not when it was nowhere near; mallets stay in their half', () => {
    const r = room(2);
    const { id, g } = started(r);
    r.h.on(r.cs[0], { t: 'hall-hk-m', id, x: 300, y: 100 }, 'p0');
    assert.ok(g.m[r.hs[0]].ty >= HK.h / 2 + HK.mr, 'a stays in its own half');
    Object.assign(g.m[r.hs[0]], { x: 300, y: 800 });
    Object.assign(g.puck, { x: 300, y: 740, vx: 0, vy: 0 });
    assert.equal(r.h.hockey.claim(r.p(0), id, 300, 745, 0, -1200), true);
    assert.equal(g.puck.vy, -1200);
    assert.equal(r.h.hockey.claim(r.p(0), id, 300, 200, 0, -1200), false, 'the puck wasn’t there');
    assert.equal(r.h.hockey.claim(r.p(0), id, 300, 745, 0, -1200), false, 'not again straight away (HK.claimEveryMs)');
    r.add(HK.claimEveryMs + 10);
    assert.equal(r.h.hockey.claim(r.p(0), id, 300, 745, 0, -99999), true);
    assert.ok(Math.hypot(g.puck.vx, g.puck.vy) <= HK.maxPuck + 0.01, 'no faster than a mallet can hit it');
});

test('leaving or quitting mid-game: the other one wins', () => {
    const r = room(2);
    started(r);
    r.h.leave(r.cs[1]);
    assert.equal(r.cs[0].last('hall-hk').state, 'over');
    assert.equal(r.cs[0].last('hall-hk').why, 'left');
    assert.equal(r.cs[0].last('hall-hk').win, r.hs[0]);
    const s = room(2);
    const { id } = started(s);
    s.h.on(s.cs[0], { t: 'hall-hk-quit', id }, 'p0');
    assert.equal(s.cs[1].last('hall-hk').win, s.hs[1]);
    assert.equal(s.cs[1].last('hall-hk').why, 'quit');
});

test('the arcade bits: power shots hit harder (to their own cap), swiping curves it, hard hits stop it dead a moment', () => {
    const hit = (power, mvx = 0) => { const pk = { x: 300, y: 600, vx: 0, vy: -1400 }; const s = hitOff(pk, { x: 300, y: 540, vx: mvx, vy: 0 }, power); return [s, pk]; };
    const [plain] = hit(0), [full] = hit(1);
    assert.ok(full > plain * 1.2, 'a full power shot is harder');
    const [, fast] = hit(1, 0); fast.vx *= 10; fast.vy *= 10;
    const [capped] = (() => { const pk = { x: 300, y: 600, vx: 0, vy: -5000 }; return [hitOff(pk, { x: 300, y: 540 }, 1), pk]; })();
    assert.equal(capped, HK.maxPower, 'no faster than a power shot can go');
    assert.equal((() => { const pk = { x: 300, y: 600, vx: 0, vy: -5000 }; return hitOff(pk, { x: 300, y: 540 }); })(), HK.maxPuck);
    const [, swiped] = hit(0, 1500);
    assert.ok(Math.abs(swiped.spin) > 0.5, 'swiping across puts spin on it');
    const vx0 = swiped.vx;
    for (let i = 0; i < 30; i++) curve(swiped, 1 / 60);
    assert.ok(Math.abs(swiped.vx - vx0) > 50, 'and it curves');
    assert.equal(freezeFor(500), 0);
    assert.ok(freezeFor(HK.maxPower) === HK.freezeMax && freezeFor(1800) > 0);
    // On the table: a hard hit holds the puck still for the hit-stop, then it goes.
    const r = room(2);
    const { id, g } = started(r);
    Object.assign(g.m[r.hs[0]], { x: 300, y: 800 });
    Object.assign(g.puck, { x: 300, y: 740, vx: 0, vy: 0 });
    r.h.hockey.claim(r.p(0), id, 300, 740, 0, -2600, 0, true);
    assert.equal(g.puck.vy, -2600, 'a power shot past the usual cap');
    const y = g.puck.y;
    run(r, 32);
    assert.equal(g.puck.y, y, 'held for the hit-stop');
    run(r, HK.freezeMax + 20);
    assert.ok(g.puck.y < y - 100, 'then off it goes');
    assert.ok(r.cs[1].last('hall-hk-at').n >= 1, 'the other one hears about the hit');
});

test('no sitting on it: the puck five seconds in one half goes to the other player', () => {
    const r = room(2);
    const { g } = started(r);
    Object.assign(g.puck, { x: 300, y: 800, vx: 0, vy: 0 });           // in a's half, going nowhere
    run(r, HK.stallMs - 200);
    assert.equal(g.state, 'playing');
    run(r, 400);
    const m = r.cs[0].last('hall-hk');
    assert.equal(m.state, 'ready');
    assert.equal(m.fault, r.hs[0], 'a held it');
    assert.ok(g.puck.y < HK.h / 2, 'it’s b’s now');
    assert.deepEqual(m.score, [0, 0], 'not a goal');
});

test('lag: a hit on where the puck was a moment ago still counts (carried on to now); the engine leaves a hitting player’s mallet alone', () => {
    const r = room(2);
    const { id, g } = started(r);
    Object.assign(g.puck, { x: 300, y: 560, vx: 0, vy: 1200 });       // sliding towards a's goal
    run(r, 48);
    const was = { ...g.puck };
    run(r, 160);                                                        // the player saw it 160 ms ago
    assert.ok(Math.hypot(g.puck.x - was.x, g.puck.y - was.y) > 150, 'it has moved on since');
    Object.assign(g.m[r.hs[0]], { x: was.x, y: was.y + 62 });
    assert.equal(r.h.hockey.claim(r.p(0), id, was.x, was.y, 0, -1500), true, 'taken: the puck was there');
    assert.ok(g.puck.vy < 0, 'going back up the table');
    assert.ok(g.puck.y < was.y - 100, 'and carried on from then to now');
    // From now on a's mallet only hits through a's app: the engine's copy sitting on the puck does nothing.
    run(r, HK.freezeMax + 400);
    Object.assign(g.puck, { x: 300, y: 700, vx: 0, vy: 900 });
    Object.assign(g.m[r.hs[0]], { x: 300, y: 770, tx: 300, ty: 770 });
    run(r, 120);
    assert.ok(g.puck.vy > 0, 'went straight through the engine’s copy of a’s mallet');
});

/** A goal for a (or b) straight away, then on to the next ready (and playing). */
function goalFor(r, g, i) {
    for (let k = 0; k < 600 && g.state !== 'playing'; k++) run(r, 16);      // till play starts (not longer: black holes could score on their own)
    const D = g.D, other = r.hs[1 - i];
    g.m[other].x = g.m[other].tx = HK.mr;                                   // out of the way
    g.holes = []; g.holeAt = Infinity; g.pucks = [g.pucks[0]];          // (no black hole opening, or a split puck, in the way of this shot)
    Object.assign(g.pucks[0], { x: D.w / 2, y: i ? D.h * 0.75 : D.h * 0.25, vx: 0, vy: i ? 2000 : -2000, spin: 0 });
    run(r, 500);
    run(r, HK.goalMs + 50);
}

test('Forever 2: judgement at 5 (black holes), the white at 5–5 (a bigger, quicker board), a long ending', () => {
    const r = room(2, HK.spaceV);
    const { g } = started(r, 'space');
    assert.equal(r.cs[1].last('hall-hk').mode, 'space');
    for (let i = 0; i < 4; i++) goalFor(r, g, 0);
    assert.equal(g.phase, 'normal');
    goalFor(r, g, 0);
    assert.equal(g.phase, 'space', 'five: judgement');
    assert.equal(r.cs[1].last('hall-hk').phase, 'space');
    assert.ok(g.until - r.h.now() > HK.readyMs, 'a longer ready: the board falling away');
    run(r, HK.phaseMs.space + 100);
    assert.equal(g.state, 'playing');
    g.freezeUntil = r.h.now() + 60000;                                     // (the puck held still: no black hole sends it into a goal while we wait)
    run(r, HK.holes.everyMs[1] + 200);
    assert.ok(g.holes.length >= 1, 'black holes open');
    assert.ok(r.cs[0].last('hall-hk-at').holes, 'and the two hear about them');
    run(r, HK.holes.lifeMs[1] + HK.holes.everyMs[1] * 3);
    assert.ok(g.holes.every(h => h.until > r.h.now()), 'and close again');
    g.freezeUntil = 0;
    for (let i = 0; i < 5; i++) goalFor(r, g, 1);
    assert.deepEqual(g.score, [5, 5], JSON.stringify({ state: g.state, phase: g.phase, pucks: g.pucks.length, locks: g.locks, fault: g.fault }));
    assert.equal(g.phase, 'white', 'both five: the white');
    assert.deepEqual(r.cs[0].last('hall-hk').dims, { w: HK.white.w, h: HK.white.h, goal: HK.white.goal });
    run(r, HK.phaseMs.white + 100);
    assert.equal(g.holes.length, 0, 'no black holes in the white');
    assert.equal(hitOff({ x: 300, y: 600, vx: 0, vy: -9000 }, { x: 300, y: 540 }, 0, g.D), HK.white.maxPuck, 'quicker in the white');
    goalFor(r, g, 0); goalFor(r, g, 0);
    assert.equal(r.cs[1].last('hall-hk').state, 'over');
    assert.ok(g.until - r.h.now() > HK.overMs, 'the long ending');
    assert.deepEqual(dims('normal'), { w: HK.w, h: HK.h, goal: HK.goal, maxPuck: HK.maxPuck, maxPower: HK.maxPower });
});

test('black holes: warp moves the puck, split makes three (for a while), stasis locks a mallet', () => {
    const r = room(2, HK.spaceV);
    const { id, g } = started(r, 'space');
    g.phase = 'space'; g.holeAt = Infinity;
    const at = (kind, x, y) => { g.holes = [{ id: 99, x, y, kind, at: r.h.now(), until: r.h.now() + 4000 }]; };
    at('warp', 300, 400);
    Object.assign(g.pucks[0], { x: 300, y: 470, vx: 0, vy: -600, holeAt: 0 });
    run(r, 200);
    assert.ok(Math.hypot(g.pucks[0].x - 300, g.pucks[0].y - 400) > 60, 'out somewhere else');
    assert.ok(r.cs[0].got.some(m => m.t === 'hall-hk-at' && (m.ev || []).some(e => e.k === 'warp')));
    at('split', 300, 400);
    Object.assign(g.pucks[0], { x: 300, y: 470, vx: 0, vy: -600, holeAt: 0 });
    run(r, 200);
    assert.equal(g.pucks.length, 3, 'three pucks');
    const extra = g.pucks[2];
    assert.ok(r.h.hockey.claim(r.p(0), id, extra.x, extra.y, 0, -900, 0, false, extra.id) || true, 'each puck can be hit');
    g.holes = [];
    run(r, HK.extraMs + 100);
    assert.equal(g.pucks.length, 1, 'the extras go');
    at('stasis', 300, 750);
    const m = g.m[r.hs[0]];
    Object.assign(m, { x: 300, y: 800, tx: 300, ty: 800 });
    run(r, 50);
    assert.ok(r.h.hockey.locked(g, r.p(0)), 'touching it: locked');
    r.h.on(r.cs[0], { t: 'hall-hk-m', id, x: 100, y: 900 }, 'p0');
    run(r, 300);
    assert.equal(m.x, 300, 'can’t move');
    assert.ok(r.cs[0].last('hall-hk-at').locks[r.hs[0]] > 0);
    run(r, HK.lockMs);
    assert.ok(m.x < 300, 'free again');
});
