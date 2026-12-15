/* =============================================================
   DODGEBALL — the Hall's first arena game.

   The host starts it from the studio. Everyone in the room is asked
   to play; those who say yes are split into two teams (red on the
   left half of the floor, blue on the right), everyone else stands
   along the back until it's over. One ball: whoever has it throws it
   the way they aim (holding to charge: slower walking, a faster ball).
   It rolls along the floor slowing down, bouncing off the walls, past
   teammates and the people at the back, and hits the first one of the
   other team it reaches: they're out (to their end of the floor) and
   the ball's their team's. Unless they tech it (a dash or jump just
   before it gets to them; the faster it's going, the less time there
   is): then they catch it, and it knocks them back a step. Let go just
   as a throw's fully charged and it's a perfect one, faster still. A
   ball that runs out of speed goes to whoever's nearest on that side. A team with nobody
   left loses the round; best of three wins.

   engine → app  hall-db {state, until, teams, out, score, round, ball, asked, win}
                 hall-db-charge {h, on}       hall-db-ball {id, a, x, y, vx, vy, perfect?}  (the throw: see ballAt)
                 hall-db-res {id, k: hit | catch | dead, a, b?, x, y, to?}  (to: where a catch knocked them, in units)
                 hall-at {at, put: true}  (moved into place: each app moves its own person too)
   app → engine  hall-db-join {yes}  hall-db-charge {on}  hall-db-throw {ax, ay, c}  hall-db-catch {id}
     (ax, ay: where they aimed, in room units; c: how charged, 0–1, or PERFECT for a perfect one)
     state: asking → ready → playing → round (a round's over) → … → over, then '' (no game)
     until: ms left in this state (asking, ready, round, over) or on the shot clock (playing)
   Places are in the room's units (0–1000 across, 0–1000 front to back).
   ============================================================= */

import crypto from 'node:crypto';

export const DODGE = {
    askMs: 15000, readyMs: 3000, roundMs: 3500, overMs: 8000,
    maxAnswers: 6,                 // yes/no changes one person may make while it's asking
    shotMs: 8000,                  // throw it by then, or it goes to the other team
    wins: 2, max: 20,
    roomV: 2                       // the room version (hall-join v) that can play
};
/* The ball, on the floor in the room's pixels (224 × 80 for the 1000 × 1000 units): its speed (px/s)
   from an uncharged to a fully charged throw, how fast it slows, when it's stopped; how close counts
   as reaching someone; and the catch: a tech up to `window` s before it reaches you (less when it's
   fast, never under `windowMin`), plus `earlyS` and `graceMs` for the messages' time on the way. */
export const BALL = { v0: 160, vMax: 400, drag: 0.9, vMin: 25, w: 224, h: 80, hitX: 5, hitY: 4, window: 0.3, windowMin: 0.1, earlyS: 0.15, graceMs: 350, knock: 9, seenMs: 600 };
/** A perfect throw (let go just as it's fully charged): this much charge, past full. */
export const PERFECT = 1.3;
const SX = BALL.w / 1000, SY = BALL.h / 1000;
const bounce = (u, L) => { const m = ((u % (2 * L)) + 2 * L) % (2 * L); return m <= L ? m : 2 * L - m; };
/** Where a throw is `s` seconds on (the page works it out the same way): slowing down, bouncing off the walls. */
export function ballAt(b, s) {
    const v0 = Math.hypot(b.vx, b.vy), k = BALL.drag, end = Math.log(Math.max(v0, BALL.vMin) / BALL.vMin) / k, st = Math.max(0, Math.min(s, end));
    const d = (1 - Math.exp(-k * st)) / k;
    return { x: bounce(b.x + b.vx * d, BALL.w), y: bounce(b.y + b.vy * d, BALL.h), v: v0 * Math.exp(-k * st), dead: s >= end };
}
/** How long before the ball gets to you a tech catches it, at that speed. */
export const catchWindow = (v) => Math.max(BALL.windowMin, Math.min(BALL.window, BALL.window * BALL.v0 / Math.max(1, v)));
// Where everyone may stand while a game is on (x0, x1, y0, y1).
const ZONE = {
    team: [[60, 470, 180, 1000], [530, 940, 180, 1000]],
    out: [[0, 45, 180, 1000], [955, 1000, 180, 1000]],
    side: [0, 1000, 0, 110]
};
const clampTo = (z, x, y) => [Math.max(z[0], Math.min(z[1], x)), Math.max(z[2], Math.min(z[3], y))];
const pick = (a) => a[Math.floor(Math.random() * a.length)];

export class Dodgeball {
    /** hall: the Hall (people, all(), byId(), say(), moved, now()); log(text) for the room's log. */
    constructor(hall) {
        this.hall = hall;
        this.g = null;
        this.timer = null;
    }
    get on() { return !!this.g; }
    now() { return this.hall.now(); }

    publicState() {
        const g = this.g;
        if (!g) return { state: '' };
        return {
            state: g.state, until: Math.max(0, g.until - this.now()), teams: g.teams, out: [...g.out], score: g.score, round: g.round,
            ball: g.ball && !g.flying ? g.ball : '', asked: g.state === 'asking' ? [...g.yes] : [], win: g.win
        };
    }
    send() { this.hall.all({ t: 'hall-db', ...this.publicState() }); this.hall.changed(); }      // (changed: the studio's button follows)
    soon(ms) { clearTimeout(this.timer); this.timer = setTimeout(() => this.tick(), Math.max(20, ms + 20)); this.timer.unref?.(); }

    /** The host starts a game: everyone's asked. */
    start() {
        if (this.g) return 'A game is on already.';
        if (this.hall.kart && this.hall.kart.on) return 'Wait for the kart race to finish.';
        if (this.hall.people.size < 2) return 'Nobody to play with yet.';
        if (this.hall.duels) this.hall.duels.stopAll();              // everyone's in this one
        this.g = { id: crypto.randomBytes(3).toString('hex'), state: 'asking', until: this.now() + DODGE.askMs, yes: new Set(), no: new Set(),
            teams: [[], []], out: new Set(), score: [0, 0], round: 0, ball: '', flying: null, win: -1 };
        this.send();
        this.soon(DODGE.askMs);
        // Anyone whose room is too old to show the game: tell them how to get in on it (that much an old room shows).
        for (const [c, p] of this.hall.people) {
            if (p.v >= DODGE.roomV) continue;
            this.hall.sendTo(c, { t: 'error', message: `Dodgeball’s starting in ${this.hall.room}! Reload this page to play.` });
        }
        return '';
    }
    /** The host ends it, whatever's happening. */
    stop() {
        if (!this.g) return;
        clearTimeout(this.timer); clearInterval(this.sim);
        this.g = null;
        this.send();
    }

    answer(p, yes) {
        const g = this.g;
        if (!g || g.state !== 'asking') return;
        // The same answer again changes nothing, and nobody changes their mind more than a few times a game: each
        // answer goes out to the whole room, so an app answering every update it gets (or one doing it on purpose)
        // would otherwise flood everyone, and the station with it.
        if ((yes ? g.yes : g.no).has(p.h)) return;
        g.flips = g.flips || new Map();
        const n = (g.flips.get(p.h) || 0) + 1;
        if (n > DODGE.maxAnswers) return;
        g.flips.set(p.h, n);
        if (yes) { g.yes.add(p.h); g.no.delete(p.h); } else { g.no.add(p.h); g.yes.delete(p.h); }
        this.send();
        // Everyone's answered: no need to wait.
        if (g.yes.size + g.no.size >= this.hall.people.size) { g.until = this.now(); this.tick(); }
    }

    teamOf(h) { const g = this.g; return !g ? -1 : g.teams[0].includes(h) ? 0 : g.teams[1].includes(h) ? 1 : -1; }
    inPlay(h) { return this.teamOf(h) >= 0 && !this.g.out.has(h); }
    left(team) { return this.g.teams[team].filter(h => !this.g.out.has(h) && this.hall.byId(h)); }

    /** Where someone may stand: their half, their team's end once they're out, or the back for everyone else. */
    clamp(p, x, y) {
        const g = this.g;
        if (!g || g.state === 'asking' || g.state === 'over') return [x, y];
        const t = this.teamOf(p.h);
        if (t < 0) return clampTo(ZONE.side, x, y);
        return clampTo(g.out.has(p.h) ? ZONE.out[t] : ZONE.team[t], x, y);
    }
    /** Everyone to their place (the start of a round). */
    place() {
        const g = this.g, at = (z) => [Math.round(z[0] + Math.random() * (z[1] - z[0])), Math.round(z[2] + Math.random() * (z[3] - z[2]))];
        const put = {};
        for (const p of this.hall.people.values()) {
            const t = this.teamOf(p.h);
            [p.x, p.y] = t < 0 ? (this.clamp(p, p.x, p.y)) : at(g.out.has(p.h) ? ZONE.out[t] : [ZONE.team[t][0] + 40, ZONE.team[t][1] - 40, 300, 950]);
            put[p.h] = [p.x, p.y];
            this.hall.jump(p);
        }
        this.hall.all({ t: 'hall-at', at: put, put: true });           // `put`: everyone's app moves them there, their own too
    }
    /** One person to where they must be now (out: to their end). */
    putBack(p) {
        [p.x, p.y] = this.clamp(p, p.x, p.y);
        this.hall.jump(p);
        this.hall.all({ t: 'hall-at', at: { [p.h]: [p.x, p.y] }, put: true });
    }

    /** The asking's over: teams, places, and the first round. */
    begin() {
        const g = this.g, yes = [...g.yes].filter(h => this.hall.byId(h));
        if (yes.length < 2) { this.hall.all({ t: 'error', message: 'Not enough people said yes to dodgeball. Maybe next time!' }); return this.stop(); }
        for (let i = yes.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [yes[i], yes[j]] = [yes[j], yes[i]]; }
        yes.slice(0, DODGE.max).forEach((h, i) => g.teams[i % 2].push(h));
        this.ready(Math.floor(Math.random() * 2));
    }
    /** A round about to start: everyone back in, to their places, the ball to `team`. */
    ready(team) {
        const g = this.g;
        g.state = 'ready'; g.until = this.now() + DODGE.readyMs; g.round++; g.out.clear(); g.flying = null; g.win = -1;
        g.ball = pick(this.left(team).length ? this.left(team) : this.left(1 - team)) || '';
        this.place();
        this.send();
        this.soon(DODGE.readyMs);
    }
    /** The ball to someone still in on `team` (shot clock from now). */
    give(team) {
        const g = this.g, them = this.left(team);
        g.ball = them.length ? pick(them) : pick(this.left(1 - team)) || '';
        g.until = this.now() + DODGE.shotMs;
    }

    /** Winding up (the room sees the ball glow in their hand). */
    charge(p, on) {
        const g = this.g;
        if (!g || g.state !== 'playing' || g.flying || g.ball !== p.h) return;
        this.hall.all({ t: 'hall-db-charge', h: p.h, on: !!on });
    }
    /** Let go: the ball goes the way they aimed, as fast as they charged it. */
    throwAt(c, p, m) {
        const g = this.g;
        if (!g || g.state !== 'playing' || g.flying || g.ball !== p.h) return;
        // From where the thrower's screen had them (if believable: Hall.seen), so the ball leaves their hand.
        const from = this.hall.seen(p, m.sx, m.sy), team = this.teamOf(p.h), x = from.x * SX, y = from.y * SY;
        let dx = Number(m.ax) * SX - x, dy = Number(m.ay) * SY - y;
        if (!Number.isFinite(dx) || !Number.isFinite(dy) || Math.hypot(dx, dy) < 1) { dx = team ? -1 : 1; dy = 0; }      // no aim: straight across
        const ch = Math.max(0, Math.min(PERFECT, Number(m.c) || 0)), v = BALL.v0 + (BALL.vMax - BALL.v0) * ch, n = Math.hypot(dx, dy);
        const f = { id: crypto.randomBytes(3).toString('hex'), a: p.h, team, x, y, vx: dx / n * v, vy: dy / n * v, at: this.now(), checked: this.now(), reach: null, tries: new Map() };
        g.flying = f; g.ball = '';
        this.hall.all({ t: 'hall-db-ball', id: f.id, a: f.a, x: +x.toFixed(2), y: +y.toFixed(2), vx: +f.vx.toFixed(2), vy: +f.vy.toFixed(2), ...(ch > 1 ? { perfect: true } : {}) });
        clearTimeout(this.timer);
        clearInterval(this.sim); this.sim = setInterval(() => this.tick(), 30); this.sim.unref?.();
    }
    /** A tech: the first one each person tries counts (too early, and it's gone). */
    catchIt(p, id, s) {
        const f = this.g && this.g.flying, now = this.now();
        if (!f || f.id !== id || f.tries.has(p.h) || !this.inPlay(p.h) || this.teamOf(p.h) === f.team) return;
        // When, on their screen (s: seconds into the throw as they saw it): the message took a
        // while to get here. Believed if it's not in the future and not from too long ago.
        const said = f.at + Number(s) * 1000;
        f.tries.set(p.h, Number.isFinite(said) && said <= now + 30 && said >= now - BALL.seenMs ? Math.min(now, said) : now);
    }
    /** The ball on its way, from where it was last looked at to now, a hundredth of a second at a time. */
    fly(now) {
        const g = this.g, f = g.flying;
        if (f.reach) return now - f.reach.at >= BALL.graceMs ? this.land() : undefined;
        const them = g.teams[1 - f.team].filter(h => !g.out.has(h)).map(h => this.hall.byId(h)).filter(Boolean);
        for (let t = f.checked + 10; t <= now; t += 10) {
            const b = ballAt(f, (t - f.at) / 1000);
            // Where they were then, on their walk (not just where they were heading).
            const q = them.find(q => { const w = this.hall.posAt(q, t); return Math.abs(w.x * SX - b.x) <= BALL.hitX && Math.abs(w.y * SY - b.y) <= BALL.hitY; });
            if (q) { f.reach = { h: q.h, at: t, v: b.v, x: b.x, y: b.y }; f.checked = t; return now - t >= BALL.graceMs ? this.land() : undefined; }
            if (b.dead) { f.reach = { h: '', at: t, v: 0, x: b.x, y: b.y }; return this.land(); }
            f.checked = t;
        }
    }
    /** It got to someone (caught, or a hit) or stopped. */
    land() {
        const g = this.g, f = g.flying, r = f.reach;
        g.flying = null; clearInterval(this.sim);
        const at = { x: +r.x.toFixed(1), y: +r.y.toFixed(1) };
        if (!r.h) {
            // Stopped: whoever's nearest on that side picks it up.
            const side = r.x < BALL.w / 2 ? 0 : 1, them = this.left(side).length ? this.left(side) : this.left(1 - side);
            const near = them.map(h => this.hall.byId(h)).sort((a, b) => Math.hypot(a.x * SX - r.x, a.y * SY - r.y) - Math.hypot(b.x * SX - r.x, b.y * SY - r.y))[0];
            this.hall.all({ t: 'hall-db-res', id: f.id, k: 'dead', a: f.a, ...at });
            g.ball = near ? near.h : ''; g.until = this.now() + DODGE.shotMs;
        } else {
            const tried = f.tries.get(r.h), w = catchWindow(r.v) + BALL.earlyS;
            const caught = tried !== undefined && tried >= r.at - w * 1000 && tried <= r.at + BALL.graceMs && !!this.hall.byId(r.h);
            const p = this.hall.byId(r.h);
            if (caught) {
                // Caught: the ball's theirs, and it knocks them back a step (the way it was going).
                const b = ballAt(f, (r.at - f.at) / 1000), b2 = ballAt(f, (r.at - f.at) / 1000 + 0.02), dx = b2.x - b.x, dy = b2.y - b.y, n = Math.hypot(dx, dy) || 1;
                [p.x, p.y] = this.clamp(p, Math.round(p.x + dx / n * BALL.knock / SX), Math.round(p.y + dy / n * BALL.knock / SY));
                this.hall.moved.add(p);
                this.hall.all({ t: 'hall-db-res', id: f.id, k: 'catch', a: f.a, b: r.h, ...at, to: [p.x, p.y] });
                g.ball = r.h; g.until = this.now() + DODGE.shotMs;
            } else {
                g.out.add(r.h);
                if (p) this.putBack(p);
                this.hall.all({ t: 'hall-db-res', id: f.id, k: 'hit', a: f.a, b: r.h, ...at });
                if (this.roundOver()) return;
                this.give(this.teamOf(r.h));
            }
        }
        this.send();
        this.soon(DODGE.shotMs);
    }
    /** A team with nobody left in loses the round (and the game, at two). */
    roundOver() {
        const g = this.g;
        const lost = [0, 1].find(t => !this.left(t).length);
        if (lost === undefined) return false;
        const won = 1 - lost;
        g.score[won]++; g.win = won; g.ball = ''; g.flying = null; clearInterval(this.sim);
        if (g.score[won] >= DODGE.wins || !g.teams[lost].some(h => this.hall.byId(h))) {
            g.state = 'over'; g.until = this.now() + DODGE.overMs;
        } else { g.state = 'round'; g.until = this.now() + DODGE.roundMs; }
        this.send();
        this.soon(g.until - this.now());
        return true;
    }

    /** Someone left the room: out of the game (and the ball, if they had it, goes on). */
    leave(p) {
        const g = this.g;
        if (!g) return;
        g.yes.delete(p.h); g.no.delete(p.h);
        if (this.teamOf(p.h) < 0) return;
        g.out.add(p.h);
        if (g.state !== 'playing' && g.state !== 'ready') return;
        if (this.roundOver()) return;
        if (g.ball === p.h) this.give(this.teamOf(p.h));
        this.send();
    }

    /** Time's up for whatever's happening. */
    tick() {
        const g = this.g;
        if (!g) return;
        const now = this.now();
        if (g.flying) return this.fly(now);
        if (now < g.until) return;
        if (g.state === 'asking') return this.begin();
        if (g.state === 'ready') { g.state = 'playing'; g.until = now + DODGE.shotMs; this.send(); return this.soon(DODGE.shotMs); }
        if (g.state === 'playing') {
            // Held too long: it goes to the other team.
            const t = this.teamOf(g.ball);
            this.give(t < 0 ? 0 : 1 - t);
            this.send();
            return this.soon(DODGE.shotMs);
        }
        if (g.state === 'round') return this.ready(1 - g.win);       // the team that lost the round starts with it
        if (g.state === 'over') return this.stop();
    }
}
