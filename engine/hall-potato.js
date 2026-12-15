/* =============================================================
   HOT POTATO in the Hall — hand someone a 💣 and it's lit.

   Whoever holds it passes it on to someone close by (J, or the
   💣 Pass button, or click them → Give); the fuse starts at
   BOMB.fuseMs and burns faster with every pass. When it runs out
   it goes off: everyone close is blown back across the floor,
   and whoever was holding it flies right across the room, lands
   charred and is stunned for a moment (BOMB.stunMs: no walking).
   One bomb at a time. You can't pass it straight back to whoever
   passed it to you for BOMB.backMs.

   Passing a bomb (the first hand-over too) earns the passer an
   ebil point (at most BOMB.ebilPerGame a game; the page counts
   them: 11 unlock the fire aura, more further up).

   engine → app  hall-bomb {h, from, left, n, ebil?}   lit, or passed: h holds it, from passed it,
                                                       left: ms till it goes off, n: passes so far
                 hall-bomb {h: '', boom: {h, x, y, hits: {h: [x, y]}, stun}}   it went off (hits: where
                                                       each one close by lands, in the room's units, its
                                                       holder too; stun: ms the holder can't walk, from now)
                 hall-bomb {h: '', fizzle: true}       its holder left
   app → engine  hall-give {to, ax, ay, bx, by}        (engine/hall.js hands bomb ones here)
   ============================================================= */

export const BOMB = {
    o: '💣',
    fuseMs: 30000,               // the fuse, at its first speed
    faster: 1.15,                // each pass, it burns this much faster
    holdMs: 500,                 // got it: a moment before you can pass it on
    backMs: 2500,                // and a while longer before it can go straight back to whoever passed it
    reachX: 160, reachY: 230,    // how close to pass it (the room's units; the same as giving)
    blastX: 230, blastY: 320,    // who's close enough to be blown back
    push: 260,                   // and how far
    fly: 430,                    // how far its holder flies (across the room, away from the nearer wall)
    stunMs: 3600,                // its holder: in the air, charred, coughing, shaking off the dust
    ebilPerGame: 11,
    roomV: 4                     // the room version (hall-join v) that can play
};

export class HotPotato {
    /** hall: the Hall (people, byId(), posAt(), seen(), all(), say(), jump(), moved, now(), busy()). */
    constructor(hall, opts = {}) {
        this.hall = hall;
        this.manual = !!opts.manual;            // tests set it off by hand (tick())
        this.g = null;
        this.timer = null;
        this.stun = new Map();                  // h → when its last holder can walk again
    }
    get on() { return !!this.g; }
    now() { return this.hall.now(); }
    holds(p) { return !!this.g && this.g.h === p.h; }
    /** Blown up, still getting over it. */
    stunned(p) {
        const until = this.stun.get(p.h) || 0;
        if (until && until <= this.now()) this.stun.delete(p.h);
        return until > this.now();
    }
    left(now = this.now()) { const g = this.g; return g ? Math.max(0, Math.round((g.fuse - (now - g.at) * g.rate) / g.rate)) : 0; }
    state() { const g = this.g; return g ? { h: g.h, from: g.from, left: this.left(), n: g.n } : { h: '' }; }

    /** p hands q a bomb, or passes the lit one on. Returns true when it's been dealt with here. */
    give(c, p, q, m = {}) {
        const H = this.hall, g = this.g, now = this.now();
        if (p.o !== BOMB.o) return false;
        if (g && g.h !== p.h) { H.say(c, 'One bomb at a time — there’s one ticking already!'); return true; }
        if (p.s) { H.say(c, 'You’ve switched hitting off for yourself — switch it back on in 🎨 Look to play hot potato.'); return true; }
        if (q.s) { H.say(c, `${q.n} doesn’t want to play.`); return true; }
        if ((q.v || 1) < BOMB.roomV) { H.say(c, `${q.n}’s ${this.hall.room} is too old for hot potato.`); return true; }
        if (g && now - g.got < BOMB.holdMs) return true;
        if (g && q.h === g.from && now - g.got < BOMB.backMs) { H.say(c, `Not straight back to ${q.n}! Pass it to someone else, or hang on a moment.`); return true; }
        const A = H.seen(p, m.ax, m.ay, now), B = H.seen(q, m.bx, m.by, now);
        if (Math.abs(B.x - A.x) > BOMB.reachX || Math.abs(B.y - A.y) > BOMB.reachY) { H.say(c, `Get closer to ${q.n} to pass it.`); return true; }
        if (!g) this.g = { h: q.h, from: p.h, fuse: BOMB.fuseMs, rate: 1, at: now, got: now, n: 0, ebil: new Map() };
        else {
            // What's burnt so far at the old speed, then faster from here.
            g.fuse -= (now - g.at) * g.rate; g.at = now;
            g.rate *= BOMB.faster; g.n++;
            g.h = q.h; g.from = p.h; g.got = now;
        }
        const G = this.g, got = G.ebil.get(p.h) || 0, ebil = got < BOMB.ebilPerGame;
        if (ebil) G.ebil.set(p.h, got + 1);
        p.o = ''; q.o = BOMB.o;
        H.all({ t: 'hall-hold', h: p.h, o: '' });
        H.all({ t: 'hall-hold', h: q.h, o: BOMB.o });
        H.all({ t: 'hall-bomb', ...this.state(), ...(ebil ? { ebil: true } : {}) });
        this.arm();
        return true;
    }
    arm() {
        if (this.manual) return;
        clearTimeout(this.timer);
        this.timer = setTimeout(() => this.tick(), this.left() + 5);
        this.timer.unref?.();
    }
    /** Time's up? Then it goes off. */
    tick() {
        const g = this.g;
        if (!g) return;
        if (this.left() > 0) return this.arm();
        this.boom();
    }
    boom() {
        const H = this.hall, g = this.g, now = this.now();
        clearTimeout(this.timer);
        this.g = null;
        const p = H.byId(g.h);
        if (!p) return H.all({ t: 'hall-bomb', h: '', fizzle: true });
        const at = H.posAt(p, now), hits = {};
        p.o = '';
        H.all({ t: 'hall-hold', h: p.h, o: '' });
        // Everyone close: blown away from it (straight up and over, for anyone right on top of it).
        for (const q of H.people.values()) {
            if (q === p) continue;
            const w = H.posAt(q, now), dx = w.x - at.x, dy = w.y - at.y;
            if (Math.abs(dx) > BOMB.blastX || Math.abs(dy) > BOMB.blastY) continue;
            let ux = dx / BOMB.blastX, uy = dy / BOMB.blastY, n = Math.hypot(ux, uy);
            if (n < 0.05) { const a = Math.random() * Math.PI * 2; ux = Math.cos(a); uy = Math.sin(a); n = 1; }
            const k = BOMB.push * (1.2 - Math.min(1, n) * 0.5);            // nearer the bomb, further they fly
            q.x = Math.round(Math.max(20, Math.min(980, w.x + ux / n * k)));
            q.y = Math.round(Math.max(40, Math.min(990, w.y + uy / n * k * 1.3)));
            H.jump(q);
            hits[q.h] = [q.x, q.y];
        }
        // Its holder: blown right across the room (away from the nearer side wall), and stunned.
        const side = at.x < 500 ? 1 : -1;
        p.x = Math.round(Math.max(20, Math.min(980, at.x + side * BOMB.fly)));
        p.y = Math.round(Math.max(40, Math.min(990, at.y + (Math.random() - 0.5) * 160)));
        H.jump(p);
        hits[p.h] = [p.x, p.y];
        this.stun.set(p.h, now + BOMB.stunMs);
        H.all({ t: 'hall-bomb', h: '', boom: { h: p.h, x: Math.round(at.x), y: Math.round(at.y), hits, stun: BOMB.stunMs } });
    }
    /** Someone left: if it was in their hands, it fizzles out. */
    leave(p) {
        if (!this.g || this.g.h !== p.h) return;
        this.stop();
        this.hall.all({ t: 'hall-bomb', h: '', fizzle: true });
    }
    stop() { clearTimeout(this.timer); this.g = null; this.stun.clear(); }
}
