/* =============================================================
   AYY LMAO in the Hall — say it in the chat (anywhere: the
   room, the listener page, the studio) and alien heads rain down
   on the room; not more than once every AYY.everyMs.

   Every few rains (AYY.ufoEvery) a UFO flies in too and takes
   someone off the floor: their screen goes dark, an alien says
   hello, and AYY.awayMs later they're put back on the dance floor.
   Their page counts the times (web/hall/hall.js REWARDS: five unlock
   the UFO to ride, LOOK ride 1), and nobody riding one is taken.

   engine → app  hall-ayy {rain: id}                      heads, everywhere
                 hall-ayy {rain: id, ufo: {h, x, y}}      and the UFO, for h (standing at x, y)
                 hall-ayy {back: h, x, y}                 h put back on the dance floor
   ============================================================= */

export const AYY = {
    re: /\bay+\s*lm+a+o+\b/i,       // ayy lmao, ayyyy lmaooo, AYY LMAO
    everyMs: 20000,                 // the cooldown
    ufoEvery: [3, 4],               // the UFO comes with every 3rd or 4th rain
    awayMs: 7500,                   // taken up (2.8 s in) till they're put back
    floor: { x0: 260, x1: 740, y0: 150, y1: 600 },   // the dance floor (the room's units): where they're put back
    ride: 1,                        // LOOK ride: the UFO (they can't be taken)
    roomV: 5                        // the room version (hall-join v) that can be taken
};

export class Ayy {
    /** hall: the Hall (people, byId(), posAt(), jump(), all(), inGame(), potato, now()). */
    constructor(hall, opts = {}) {
        this.hall = hall;
        this.manual = !!opts.manual;            // tests put people back by hand (tick())
        this.at = -Infinity;                    // the last rain
        this.n = 0;                             // rains since the last UFO
        this.next = this.pick();
        this.away = new Map();                  // h → { until, timer }
    }
    pick() { const [a, b] = AYY.ufoEvery; return a + Math.floor(Math.random() * (b - a + 1)); }
    taken(p) { return this.away.has(p.h); }
    list() { return [...this.away.keys()]; }

    /** Something said in the chat: ayy lmao? Then the rain (and now and then the UFO). True when it rained. */
    said(text) {
        const H = this.hall, now = H.now();
        if (typeof text !== 'string' || !AYY.re.test(text) || !H.people.size || now - this.at < AYY.everyMs) return false;
        this.at = now;
        const m = { t: 'hall-ayy', rain: Math.random().toString(36).slice(2, 8) };
        if (++this.n >= this.next) {
            const q = this.victim();
            if (q) { this.n = 0; this.next = this.pick(); m.ufo = this.take(q, now); }   // nobody to take: next time
        }
        H.all(m);
        return true;
    }
    /** Someone it can take: on a new enough app, not riding a UFO, not in a game or holding the lit bomb. */
    victim() {
        const H = this.hall;
        const can = [...H.people.values()].filter(p => (p.v || 1) >= AYY.roomV && !(p.l && p.l.ride === AYY.ride) && !this.away.has(p.h)
            && !H.inGame(p) && !H.potato.holds(p));
        return can.length ? can[Math.floor(Math.random() * can.length)] : null;
    }
    take(q, now) {
        const w = this.hall.posAt(q, now);
        q.x = Math.round(w.x); q.y = Math.round(w.y);
        this.hall.jump(q, now);
        const a = { until: now + AYY.awayMs, timer: null };
        if (!this.manual) { a.timer = setTimeout(() => this.back(q.h), AYY.awayMs); a.timer.unref?.(); }
        this.away.set(q.h, a);
        return { h: q.h, x: q.x, y: q.y };
    }
    /** Back on the dance floor, somewhere. */
    back(h) {
        const a = this.away.get(h);
        if (!a) return;
        clearTimeout(a.timer);
        this.away.delete(h);
        const p = this.hall.byId(h);
        if (!p) return;
        const F = AYY.floor;
        p.x = Math.round(F.x0 + Math.random() * (F.x1 - F.x0)); p.y = Math.round(F.y0 + Math.random() * (F.y1 - F.y0));
        this.hall.jump(p);
        this.hall.all({ t: 'hall-ayy', back: h, x: p.x, y: p.y });
    }
    /** (tests) Whoever's due back. */
    tick() { const now = this.hall.now(); for (const [h, a] of this.away) if (a.until <= now) this.back(h); }
    leave(p) { const a = this.away.get(p.h); if (a) { clearTimeout(a.timer); this.away.delete(p.h); } }
    stop() { for (const a of this.away.values()) clearTimeout(a.timer); this.away.clear(); }
}
