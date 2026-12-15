/* =============================================================
   AIR HOCKEY in the Hall — one on one, first to HK.first.

   Challenge someone (like a duel); if they say yes, both of their
   screens turn into the table, seen from above, their own goal on
   their left. Each moves a mallet in their own half (mouse, finger
   or keys); the engine runs the puck.

   Two modes, the challenger's pick:
     classic — air hockey.
     space   — Air Hockey Forever 2: Air in Space Time. Once either player has HK.spaceAt,
               JUDGEMENT: the board falls away into space and black holes open and close
               at random (warp: the puck comes out somewhere else; split: it comes out as
               three; stasis: whoever's half it's in — or whose mallet touches it — is
               locked still for HK.lockMs). Once both have HK.whiteAt, THE WHITE: a giant
               black hole swallows them; the last points are played on a bigger, quiet board
               (no black holes) where the puck goes faster (a laser, at speed). At the end
               the two float to the middle, the winner cheering, the loser crying.

   The engine is the referee, but your own hits feel instant: your app
   moves the puck the moment it sees your mallet hit it, and tells the
   engine (hall-hk-hit). The engine takes it if the puck really was
   about there (lately: see claimNear) and moving at a speed a mallet
   could give it; once your app sends hits, the engine never hits the
   puck off your mallet itself.

   The table: x 0–w across, y 0–h end to end (HK.w × HK.h; bigger in the white: dims()).
   a defends the goal at y = h, b the goal at y = 0; each mallet stays in its own half.

   engine → app  hall-hk {id, a, b, state, until, score: [a, b], win, why, by, fault?, mode, phase, phaseAgo, dims}   (to everyone)
                   state: asked → ready (pucks placed) → playing → goal (by: who scored) → ready … → over,
                   or declined / expired; why: '' | 'left' | 'quit'; phase: normal | space | white;
                   phaseAgo: ms since the phase began; dims: {w, h, goal}
                 hall-hk-at {id, p: [x, y, vx, vy, spin×100], ps: [[pid, x, y, vx, vy, spin×100]…], m: {h: [x, y]},
                             fz, n, hb, hs, pw, hp, holes?: [[id, x, y, kind, msLeft, msOld]…], locks?: {h: ms}, ev?: […]}
                                     (to the two, HK.sendMs apart, and at once on a hit or a black hole doing
                                     something; p: the first puck, for older rooms; fz: ms of hit-stop left;
                                     n: hits so far, hb: whose, hs: how hard, pw: a power shot, hp: which puck;
                                     ev: {k: warp|split|lock|pop, pid?, h?, x, y, to?})
   app → engine  hall-hk {to, mode}  hall-hk-answer {id, ok}  hall-hk-quit {id}
                 hall-hk-m {id, x, y}                 where my mallet is (often)
                 hall-hk-hit {id, pid, x, y, vx, vy, spin, pw}   I hit that puck: here, this fast (pw: a power shot)
   ============================================================= */

import crypto from 'node:crypto';

export const HK = {
    w: 600, h: 1000, goal: 220,            // the table, and the goal mouths' width
    mr: 38, pr: 24,                        // mallet and puck radius
    maxPuck: 2100, maxMallet: 3200,        // units a second
    drag: 0.22,                            // the puck slows by this share a second (it's air hockey)
    wallE: 0.9, hitE: 0.95,                // bounciness off the rails and off a mallet
    first: 7,
    askMs: 20000, readyMs: 2500, firstReadyMs: 3500, goalMs: 1500, overMs: 6000,
    tickMs: 1000 / 60, sendMs: 33,
    // A hit claim is checked against where the puck has been lately (the player saw it a little while ago):
    // it must be within claimNear of the puck at some moment in the last histMs; the puck is then carried on
    // from that moment to now. A player whose app sends its own hits is the only one who hits with that
    // mallet (the engine's copy of it is always a bit behind, and would hit the puck late, from odd angles).
    claimNear: 160, histMs: 450, claimMs: 350,
    claimEveryMs: 60,                      // a player's hit claims count at most this often (the page: one per 80 ms at most)
    // The arcade part. A power shot (charged on the player's side, right mouse or Space) hits up to powerUp
    // harder, up to maxPower. Swiping across the puck as you hit it puts spin on it: it curves (its velocity
    // turns spin radians a second), the spin dying away. A hard hit stops the puck dead for a moment first
    // (the hit-stop: from freezeFrom units a second up to freezeMax ms), so it lands like a punch.
    hitEveryMs: 180,                        // one mallet's hits count (hit-stop and all) at most this often
    stallMs: 5000,                          // the first puck in one half this long (held, pinned, dawdled): it goes to the other player
    maxPower: 2900, powerUp: 1.35, spinPer: 1 / 900, spinMax: 2.6, spinDecay: 1.8, freezeFrom: 1300, freezeMax: 110,
    max: 4, everyMs: 8000,
    roomV: 8,                               // the room version (hall-join v) that can play
    // Air Hockey Forever 2: Air in Space Time.
    spaceV: 9,                              // …and the one that can play that
    spaceAt: 5, whiteAt: 5,                 // either at spaceAt: judgement; both at whiteAt: the white
    phaseMs: { space: 4200, white: 6000 },  // the ready after the phase changes (the board falling; the black hole)
    white: { w: 680, h: 1120, goal: 250, maxPuck: 2600, maxPower: 3500 },
    holes: { everyMs: [1400, 3000], lifeMs: [3000, 5000], max: 3, r: 50, pull: 170, pullA: 1100, mallet: 0.4 },
    lockMs: 1500, extraMs: 6000, maxPucks: 3, holeCoolMs: 700,
    overSpaceMs: 9000                       // the ending: floating together, then the white, then home
};
/** The table this game is played on now: the white's is bigger, and quicker. */
export function dims(phase) {
    const W = HK.white;
    return phase === 'white' ? { w: W.w, h: W.h, goal: W.goal, maxPuck: W.maxPuck, maxPower: W.maxPower }
        : { w: HK.w, h: HK.h, goal: HK.goal, maxPuck: HK.maxPuck, maxPower: HK.maxPower };
}
const rnd = (a, b) => a + Math.random() * (b - a);

export class Hockey {
    /** hall: the Hall (people, all(), byId(), say(), sendTo(), now(), busy(), dodge, kart). */
    constructor(hall, opts = {}) {
        this.hall = hall;
        this.manual = !!opts.manual;            // tests step it by hand
        this.g = new Map();                     // id → game
        this.sim = null;
    }
    now() { return this.hall.now(); }
    get size() { return this.g.size; }
    of(p) { const g = p && p.hk && this.g.get(p.hk); return g || null; }
    /** At the table (not just asked): not walking about the room. */
    playing(p) { const g = this.of(p); return !!g && g.state !== 'asked' && g.state !== 'over'; }

    msg(g) {
        const now = this.now();
        return { t: 'hall-hk', id: g.id, a: g.a.h, b: g.b.h, state: g.state, until: Math.max(0, g.until - now), score: g.score, win: g.win, why: g.why, by: g.by,
            ...(g.fault ? { fault: g.fault } : {}), mode: g.mode, phase: g.phase, phaseAgo: Math.max(0, now - g.phaseAt), dims: { w: g.D.w, h: g.D.h, goal: g.D.goal } };
    }
    send(g) { this.hall.all(this.msg(g)); }
    list() { return [...this.g.values()].map(g => this.msg(g)); }
    connOf(p) { for (const [c, x] of this.hall.people) if (x === p) return c; return null; }
    toBoth(g, m) { for (const p of [g.a, g.b]) { const c = this.connOf(p); if (c) this.hall.sendTo(c, m); } }

    challenge(c, p, to, mode = 'classic') {
        const q = this.hall.byId(to), now = this.now(), H = this.hall;
        mode = mode === 'space' ? 'space' : 'classic';
        if (!q || q === p) return;
        if (H.busy()) return H.say(c, 'Not right now — try again in a moment.');
        if ((H.kart && H.kart.on) || (H.dodge && H.dodge.on)) return H.say(c, 'Not while the room’s busy with something else.');
        if (p.hk || p.duel) return H.say(c, 'You’re in a game already.');
        if (q.hk || q.duel) return H.say(c, `${q.n} is in a game already.`);
        const need = mode === 'space' ? HK.spaceV : HK.roomV;
        if ((q.v || 1) < need) {
            const qc = this.connOf(q);
            if (qc) H.sendTo(qc, { t: 'error', message: `${p.n} wants to play you at air hockey in ${this.hall.room}, but yours is too old. ` + (qc.app ? 'Update SelfCast Studio (Settings → Updates → Restart to update).' : 'Reload this page.') });
            return H.say(c, `${q.n}’s ${this.hall.room} is too old for ${mode === 'space' ? 'that one' : 'air hockey'} — they need to reload their page.`);
        }
        if (p.hkAt && now - p.hkAt < HK.everyMs) return H.say(c, 'Give it a few seconds between challenges.');
        if (this.g.size >= HK.max) return H.say(c, 'All the tables are busy — try again in a moment.');
        p.hkAt = now;
        const g = { id: crypto.randomBytes(4).toString('hex'), a: p, b: q, mode, phase: 'normal', phaseAt: now, D: dims('normal'),
            state: 'asked', until: now + HK.askMs, score: [0, 0], win: '', why: '', by: '',
            pucks: [], m: {}, claimAt: {}, claims: {}, hitAt: {}, locks: {}, holes: [], holeAt: 0, ev: [], nextPid: 1, sentAt: 0, lastAt: now };
        g.puck = this.newPuck(g, g.D.w / 2, g.D.h / 2);
        g.pucks = [g.puck];
        g.m[p.h] = this.home(g, p); g.m[q.h] = this.home(g, q);
        p.hk = q.hk = g.id;
        this.g.set(g.id, g);
        this.send(g);
        this.running();
    }
    newPuck(g, x, y, vx = 0, vy = 0) { return { id: g.nextPid++, x, y, vx, vy, spin: 0, holeAt: 0, ttl: 0 }; }
    /** A mallet's place at the start: the middle of its own end. */
    home(g, p) { const D = g.D, y = p === g.a ? D.h - 150 : 150; return { x: D.w / 2, y, tx: D.w / 2, ty: y, vx: 0, vy: 0 }; }
    answer(p, id, ok) {
        const g = this.g.get(id);
        if (!g || g.state !== 'asked' || g.b !== p) return;
        if (!ok) return this.end(g, 'declined');
        this.ready(g, '', HK.firstReadyMs);
    }
    quit(p, id) {
        const g = this.g.get(id);
        if (!g || (g.a !== p && g.b !== p)) return;
        if (g.state === 'asked') return this.end(g, g.b === p ? 'declined' : 'expired');
        if (g.state === 'over') return;
        this.over(g, (g.a === p ? g.b : g.a).h, 'quit');
    }
    leave(p) {
        const g = this.of(p);
        if (!g) return;
        if (g.state === 'asked' || g.state === 'over') return this.end(g, g.state === 'over' ? 'gone' : 'expired');
        this.over(g, (g.a === p ? g.b : g.a).h, 'left');
    }
    stopAll() { for (const g of [...this.g.values()]) this.end(g, 'expired'); }

    /** One puck placed (on the side of whoever just let one in, or the middle to start), everyone still for a moment. */
    ready(g, conceded, ms = HK.readyMs, fault = '') {
        const now = this.now(), D = g.D;
        g.state = 'ready'; g.until = now + ms; g.by = ''; g.fault = fault; g.side = null; g.holes = []; g.locks = {}; g.hist = [];
        const y = conceded === g.a.h ? D.h * 0.68 : conceded === g.b.h ? D.h * 0.32 : D.h / 2;
        g.puck = this.newPuck(g, D.w / 2, y);
        g.pucks = [g.puck];
        g.m[g.a.h] = this.home(g, g.a); g.m[g.b.h] = this.home(g, g.b);
        g.holeAt = now + ms + rnd(...HK.holes.everyMs);
        this.send(g); this.sendAt(g, true);
    }
    over(g, win, why = '') {
        g.state = 'over'; g.win = win; g.why = why; g.until = this.now() + (g.mode === 'space' && !why ? HK.overSpaceMs : HK.overMs);
        const w = this.hall.byId(win);
        if (w && why === '') w.star = this.now() + 15000;                   // a real win: the gold star
        if (g.a.hk === g.id) g.a.hk = '';
        if (g.b.hk === g.id) g.b.hk = '';
        this.send(g);
    }
    end(g, state) {
        g.state = state;
        this.g.delete(g.id);
        if (g.a.hk === g.id) g.a.hk = '';
        if (g.b.hk === g.id) g.b.hk = '';
        this.send(g);
    }

    /** Where my mallet is: kept in my half; it gets there as fast as a mallet can (unless it's locked in stasis). */
    mallet(p, id, x, y) {
        const g = this.g.get(id);
        if (!g || (g.a !== p && g.b !== p) || !Number.isFinite(x) || !Number.isFinite(y)) return;
        const m = g.m[p.h];
        [m.tx, m.ty] = this.clampMallet(g, p, x, y);
    }
    clampMallet(g, p, x, y) {
        const D = g.D;
        x = Math.max(HK.mr, Math.min(D.w - HK.mr, x));
        y = p === g.a ? Math.max(D.h / 2 + HK.mr, Math.min(D.h - HK.mr, y)) : Math.max(HK.mr, Math.min(D.h / 2 - HK.mr, y));
        return [x, y];
    }
    locked(g, p, now = this.now()) { return (g.locks[p.h] || 0) > now; }
    /** My app saw my mallet hit a puck: take it, if that puck was about there lately and the speed's one a mallet could give. */
    claim(p, id, x, y, vx, vy, spin = 0, pw = false, pid = 0) {
        const g = this.g.get(id), now = this.now();
        if (!g || g.state !== 'playing' || (g.a !== p && g.b !== p) || ![x, y, vx, vy].every(Number.isFinite)) return false;
        // One claim a player per claimEveryMs at most (the page sends one every 80 ms at the most): each one is worked
        // out and sent to both straight away, so an app sending them nonstop would keep the station busy.
        if (now - (g.claimAt[p.h] || -Infinity) < HK.claimEveryMs) return false;
        const pk = g.pucks.find(q => q.id === pid) || (pid ? null : g.pucks[0]), m = g.m[p.h], D = g.D;
        if (!pk) return false;
        let best = Math.hypot(pk.x - x, pk.y - y), when = now;
        for (const [t, i, hx, hy] of g.hist || []) { if (i !== pk.id) continue; const d = Math.hypot(hx - x, hy - y); if (d < best) { best = d; when = t; } }
        if (best > HK.claimNear) return false;
        if (Math.hypot(m.x - x, m.y - y) > HK.mr + HK.pr + HK.claimNear + 250) return false;    // nowhere near my mallet (allowing for lag)
        const max = pw ? D.maxPower : D.maxPuck, sp = Math.hypot(vx, vy), k = sp > max ? max / sp : 1;
        Object.assign(pk, { x: Math.max(HK.pr, Math.min(D.w - HK.pr, x)), y, vx: vx * k, vy: vy * k,
            spin: Math.max(-HK.spinMax, Math.min(HK.spinMax, Number(spin) || 0)) });
        fly(pk, Math.min(HK.histMs, now - when) / 1000, D, g.holes);      // where it's got to since then
        g.hist = (g.hist || []).filter(h => h[1] !== pk.id);
        g.claimAt[p.h] = now;
        g.claims[p.h] = true;
        this.hitBy(g, p, sp * k, !!pw, now, pk.id);
        return true;
    }
    /** A hit landed (theirs or the engine's): count it, the hit-stop, and out to both at once. */
    hitBy(g, p, s, pw, now, pid = 0) {
        g.n = (g.n || 0) + 1; g.hb = p.h; g.hs = Math.round(s); g.pw = pw; g.hp = pid;
        g.freezeUntil = now + freezeFor(s);
        this.sendAt(g, true);
    }

    running() {
        if (this.manual) return;
        if (this.g.size && !this.sim) { this.sim = setInterval(() => this.tick(), HK.tickMs); this.sim.unref?.(); }
        if (!this.g.size && this.sim) { clearInterval(this.sim); this.sim = null; }
    }
    tick() {
        const now = this.now();
        for (const g of [...this.g.values()]) {
            const dt = Math.min(0.05, (now - g.lastAt) / 1000);
            g.lastAt = now;
            if (now >= g.until && g.state !== 'playing') this.next(g);
            else if (g.state === 'playing') this.step(g, dt, now);
            if (g.state === 'playing' || g.state === 'ready') this.sendAt(g, false);
        }
        this.running();
    }
    /** Time's up for this state. */
    next(g) {
        if (g.state === 'asked') return this.end(g, 'expired');
        if (g.state === 'ready') { g.state = 'playing'; g.until = Infinity; return this.send(g); }
        if (g.state === 'goal') {
            if (g.score[0] >= HK.first || g.score[1] >= HK.first) return this.over(g, g.score[0] >= HK.first ? g.a.h : g.b.h);
            // Forever 2: judgement once either has spaceAt, the white once both have whiteAt.
            let ms = HK.readyMs;
            if (g.mode === 'space') {
                const phase = Math.min(...g.score) >= HK.whiteAt ? 'white' : Math.max(...g.score) >= HK.spaceAt ? 'space' : 'normal';
                if (phase !== g.phase) { g.phase = phase; g.phaseAt = this.now(); g.D = dims(phase); ms = HK.phaseMs[phase] || ms; }
            }
            return this.ready(g, g.by === g.a.h ? g.b.h : g.a.h, ms);
        }
        if (g.state === 'over') return this.end(g, 'gone');
    }
    /** The physics: mallets towards where their players put them, the pucks sliding, off the rails, off the mallets, into a goal. */
    step(g, dt, now) {
        const D = g.D;
        for (const p of [g.a, g.b]) {
            const m = g.m[p.h];
            if (this.locked(g, p, now)) { m.vx = m.vy = 0; continue; }       // in stasis: stuck where it is
            const dx = m.tx - m.x, dy = m.ty - m.y, d = Math.hypot(dx, dy), s = Math.min(d, HK.maxMallet * dt);
            const nx = d ? m.x + dx / d * s : m.x, ny = d ? m.y + dy / d * s : m.y;
            m.vx = dt ? (nx - m.x) / dt : 0; m.vy = dt ? (ny - m.y) / dt : 0;
            m.x = nx; m.y = ny;
        }
        if (g.phase === 'space') this.blackHoles(g, now);
        g.hist = g.hist || [];
        for (const pk of g.pucks) g.hist.push([now, pk.id, pk.x, pk.y]);
        while (g.hist.length && now - g.hist[0][0] > HK.histMs) g.hist.shift();
        // The extra pucks a split made don't last.
        for (const pk of [...g.pucks]) if (pk.ttl && now > pk.ttl) { g.pucks = g.pucks.filter(q => q !== pk); g.ev.push({ k: 'pop', pid: pk.id, x: Math.round(pk.x), y: Math.round(pk.y) }); }
        if (now < (g.freezeUntil || 0)) return this.flushEv(g);              // the hit-stop: the pucks hold still
        // Too long in one half: a fault — the puck goes to the other player (nobody can sit on it, or pin it).
        const main = g.pucks[0];
        if (main) {
            const side = main.y > D.h / 2 ? g.a : g.b;
            if (!g.side || g.side.p !== side) g.side = { p: side, at: now };
            else if (now - g.side.at > HK.stallMs) return this.ready(g, side === g.a ? g.b.h : g.a.h, HK.readyMs, side.h);
        }
        for (const pk of [...g.pucks]) {
            const steps = Math.max(1, Math.ceil(Math.hypot(pk.vx, pk.vy) * dt / (HK.pr * 0.8)));
            for (let i = 0; i < steps; i++) {
                const h = dt / steps;
                curve(pk, h); pull(pk, g.holes, h);
                pk.x += pk.vx * h; pk.y += pk.vy * h;
                if (pk.x < HK.pr) { pk.x = HK.pr; pk.vx = Math.abs(pk.vx) * HK.wallE; }
                if (pk.x > D.w - HK.pr) { pk.x = D.w - HK.pr; pk.vx = -Math.abs(pk.vx) * HK.wallE; }
                const inMouth = Math.abs(pk.x - D.w / 2) < D.goal / 2 - HK.pr * 0.3;
                if (pk.y < -HK.pr && inMouth) return this.scored(g, g.a);
                if (pk.y > D.h + HK.pr && inMouth) return this.scored(g, g.b);
                if (!inMouth) {
                    if (pk.y < HK.pr) { pk.y = HK.pr; pk.vy = Math.abs(pk.vy) * HK.wallE; }
                    if (pk.y > D.h - HK.pr) { pk.y = D.h - HK.pr; pk.vy = -Math.abs(pk.vy) * HK.wallE; }
                }
                if (g.phase === 'space' && this.intoHole(g, pk, now)) break;
                for (const p of [g.a, g.b]) {
                    if (g.claims[p.h] || now - (g.claimAt[p.h] || 0) < HK.claimMs) continue;     // their page has their hits
                    const s = hitOff(pk, g.m[p.h], 0, D);
                    // A real hit counts (the hit-stop, the bang) — not the puck rattling between a mallet and a rail.
                    if (s && now - (g.hitAt[p.h] || 0) > HK.hitEveryMs) { g.hitAt[p.h] = now; this.hitBy(g, p, s, false, now, pk.id); }
                }
            }
            const k = Math.exp(-HK.drag * dt);
            pk.vx *= k; pk.vy *= k;
        }
        this.flushEv(g);
    }
    /** Black holes come and go (judgement only); a mallet touching a stasis one is locked. */
    blackHoles(g, now) {
        const B = HK.holes, D = g.D;
        g.holes = g.holes.filter(h => h.until > now);
        if (now >= g.holeAt && g.holes.length < B.max) {
            for (let tries = 0; tries < 12; tries++) {
                const x = rnd(90, D.w - 90), y = rnd(200, D.h - 200);
                if ([g.m[g.a.h], g.m[g.b.h], ...g.pucks].some(o => Math.hypot(o.x - x, o.y - y) < 150) || g.holes.some(h => Math.hypot(h.x - x, h.y - y) < 220)) continue;
                const r = Math.random(), kind = r < 0.4 ? 'warp' : r < 0.7 ? 'split' : 'stasis';
                g.holes.push({ id: g.nextPid++, x: Math.round(x), y: Math.round(y), kind, at: now, until: now + rnd(...B.lifeMs) });
                break;
            }
            g.holeAt = now + rnd(...B.everyMs);
            g.dirty = true;
        }
        for (const h of g.holes) {
            if (h.kind !== 'stasis') continue;
            for (const p of [g.a, g.b]) {
                const m = g.m[p.h];
                if (this.locked(g, p, now) || now - (g.lockedAt?.[p.h] || 0) < HK.lockMs + 800) continue;
                if (Math.hypot(m.x - h.x, m.y - h.y) < B.r + HK.mr * B.mallet) this.lock(g, p, now, h);
            }
        }
    }
    lock(g, p, now, h) {
        g.locks[p.h] = now + HK.lockMs;
        (g.lockedAt = g.lockedAt || {})[p.h] = now;
        g.ev.push({ k: 'lock', h: p.h, x: h.x, y: h.y });
    }
    /** A puck into a black hole: warped, split, or locking whoever's half it's in. True when it went. */
    intoHole(g, pk, now) {
        if (now - pk.holeAt < HK.holeCoolMs) return false;
        const h = g.holes.find(q => Math.hypot(q.x - pk.x, q.y - pk.y) < HK.holes.r * 0.7);
        if (!h) return false;
        const D = g.D, from = { x: Math.round(pk.x), y: Math.round(pk.y) };
        pk.holeAt = now;
        let kind = h.kind;
        if (kind === 'split' && g.pucks.length >= HK.maxPucks) kind = 'warp';
        if (kind === 'warp') {
            // Out somewhere else, going the same speed: away from the black holes and the mallets.
            for (let tries = 0; tries < 12; tries++) {
                const x = rnd(80, D.w - 80), y = rnd(150, D.h - 150);
                if ([g.m[g.a.h], g.m[g.b.h]].some(o => Math.hypot(o.x - x, o.y - y) < 140) || g.holes.some(q => Math.hypot(q.x - x, q.y - y) < 160)) continue;
                pk.x = x; pk.y = y; break;
            }
            g.ev.push({ k: 'warp', pid: pk.id, ...from, to: [Math.round(pk.x), Math.round(pk.y)] });
        } else if (kind === 'split') {
            // Two more, fanned out either side of it; they don't last (HK.extraMs).
            const sp = Math.max(500, Math.hypot(pk.vx, pk.vy)), a = Math.atan2(pk.vy, pk.vx);
            for (const da of [-0.6, 0.6]) {
                if (g.pucks.length >= HK.maxPucks) break;
                const q = this.newPuck(g, pk.x, pk.y, Math.cos(a + da) * sp, Math.sin(a + da) * sp);
                q.holeAt = now; q.ttl = now + HK.extraMs;
                g.pucks.push(q);
            }
            g.ev.push({ k: 'split', pid: pk.id, ...from });
        } else {
            const p = pk.y > D.h / 2 ? g.a : g.b;
            if (!this.locked(g, p, now)) this.lock(g, p, now, h);
        }
        return kind !== 'stasis';
    }
    flushEv(g) { if (g.ev.length || g.dirty) { g.dirty = false; this.sendAt(g, true); } }
    scored(g, p) {
        g.score[p === g.a ? 0 : 1]++;
        g.state = 'goal'; g.by = p.h; g.until = this.now() + HK.goalMs;
        for (const pk of g.pucks) { pk.vx = pk.vy = 0; pk.spin = 0; }
        g.holes = []; g.locks = {};
        this.send(g); this.sendAt(g, true);
    }
    sendAt(g, force) {
        const now = this.now();
        if (!force && now - g.sentAt < HK.sendMs) return;
        g.sentAt = now;
        const r = (v) => Math.round(v), pk = g.pucks[0] || g.puck;
        const m = { t: 'hall-hk-at', id: g.id, p: [r(pk.x), r(pk.y), r(pk.vx), r(pk.vy), r((pk.spin || 0) * 100)],
            ps: g.pucks.map(q => [q.id, r(q.x), r(q.y), r(q.vx), r(q.vy), r((q.spin || 0) * 100)]),
            m: { [g.a.h]: [r(g.m[g.a.h].x), r(g.m[g.a.h].y)], [g.b.h]: [r(g.m[g.b.h].x), r(g.m[g.b.h].y)] },
            fz: Math.max(0, r((g.freezeUntil || 0) - now)), n: g.n || 0, hb: g.hb || '', hs: g.hs || 0, pw: !!g.pw, hp: g.hp || 0 };
        if (g.mode === 'space') {
            if (g.holes.length) m.holes = g.holes.map(h => [h.id, h.x, h.y, h.kind, r(h.until - now), r(now - h.at)]);
            const locks = {};
            for (const [h, until] of Object.entries(g.locks)) if (until > now) locks[h] = r(until - now);
            if (Object.keys(locks).length) m.locks = locks;
        }
        if (g.ev.length) { m.ev = g.ev; g.ev = []; }
        this.toBoth(g, m);
    }
}

/**
 * The puck off a mallet (which doesn't give): out of it, and bounced with the mallet's own speed added;
 * the mallet's speed across the puck puts spin on it; a power shot (power 0–1) hits harder.
 * Returns how fast it's going after a hit (0 if the two only touched, or not at all).
 * web/hall/hall.js does the same sums (hkHitOff) for its own hits.
 */
export function hitOff(pk, m, power = 0, D = HK) {
    const dx = pk.x - m.x, dy = pk.y - m.y, d = Math.hypot(dx, dy), min = HK.mr + HK.pr;
    if (d >= min || d === 0) return 0;
    const nx = dx / d, ny = dy / d;
    pk.x = m.x + nx * min; pk.y = m.y + ny * min;
    const rvx = pk.vx - (m.vx || 0), rvy = pk.vy - (m.vy || 0), vn = rvx * nx + rvy * ny;
    if (vn >= 0) return 0;
    pk.vx -= (1 + HK.hitE) * vn * nx; pk.vy -= (1 + HK.hitE) * vn * ny;
    const across = (m.vx || 0) * -ny + (m.vy || 0) * nx;
    pk.spin = Math.max(-HK.spinMax, Math.min(HK.spinMax, across * HK.spinPer));
    let sp = Math.hypot(pk.vx, pk.vy);
    if (power > 0) { const k = 1 + (HK.powerUp - 1) * Math.min(1, power); pk.vx *= k; pk.vy *= k; sp *= k; }
    const max = power > 0 ? D.maxPower : D.maxPuck;
    if (sp > max) { pk.vx *= max / sp; pk.vy *= max / sp; sp = max; }
    return sp;
}
/** The puck on its own for `sec` (no mallets, no goals): spin, the black holes' pull, rails, slowing down. */
export function fly(pk, sec, D = HK, holes = []) {
    const n = Math.max(1, Math.ceil(sec / 0.008));
    for (let i = 0; i < n; i++) {
        const h = sec / n;
        curve(pk, h); pull(pk, holes, h);
        pk.x += pk.vx * h; pk.y += pk.vy * h;
        if (pk.x < HK.pr) { pk.x = HK.pr; pk.vx = Math.abs(pk.vx) * HK.wallE; }
        if (pk.x > D.w - HK.pr) { pk.x = D.w - HK.pr; pk.vx = -Math.abs(pk.vx) * HK.wallE; }
        if (Math.abs(pk.x - D.w / 2) >= D.goal / 2 - HK.pr * 0.3) {
            if (pk.y < HK.pr) { pk.y = HK.pr; pk.vy = Math.abs(pk.vy) * HK.wallE; }
            if (pk.y > D.h - HK.pr) { pk.y = D.h - HK.pr; pk.vy = -Math.abs(pk.vy) * HK.wallE; }
        }
        const k = Math.exp(-HK.drag * h); pk.vx *= k; pk.vy *= k;
    }
}
/** Spin: the puck's path bends (its velocity turns), the spin dying away. */
export function curve(pk, h) {
    const s = pk.spin || 0;
    if (!s) return;
    const a = s * h, c = Math.cos(a), si = Math.sin(a), vx = pk.vx;
    pk.vx = vx * c - pk.vy * si; pk.vy = vx * si + pk.vy * c;
    pk.spin = Math.abs(s) < 0.02 ? 0 : s * Math.exp(-HK.spinDecay * h);
}
/** The black holes pull the puck towards them (gently, from close by). holes: [{x, y}] */
export function pull(pk, holes, h) {
    for (const q of holes || []) {
        const dx = q.x - pk.x, dy = q.y - pk.y, d = Math.hypot(dx, dy);
        if (d < 1 || d > HK.holes.pull) continue;
        const a = HK.holes.pullA * (1 - d / HK.holes.pull) * h;
        pk.vx += dx / d * a; pk.vy += dy / d * a;
    }
}
/** How long a hit this hard stops the puck dead (ms). */
export const freezeFor = (s) => (s < HK.freezeFrom ? 0 : Math.min(HK.freezeMax, 40 + (s - HK.freezeFrom) / (HK.maxPower - HK.freezeFrom) * (HK.freezeMax - 40)));
