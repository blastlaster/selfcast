/* =============================================================
   DUELS in the Hall — two people fight it out with bonks,
   fish slaps and snowballs while the room watches (on the two
   duellists' screens everyone else fades).

     Bonk: stuns them for a moment (no walking, no hitting back),
           time to get some slaps in. Not again on them straight away.
     Slap: knocks them back a little. The first in a row is with a
           fish, the second a salmon, the third a tuna — and the
           tuna ends the round.
     Snowball: slows them — a little, then more, then a lot: the level
           is how many in a row (up to 3). Only a bonk roots them.
   "In a row": a chain of yours breaks when they land anything on
   you, when they dodge (tech) a snowball of yours (that chain), or
   when you leave it too long. Best of three rounds.

   engine → app  hall-duel {id, a, b, state, until, round, score: [a, b], win, why,
                            st: {h: {slow, lvl, stun}}  (ms left of each; lvl: how slow, 1–3),
                            chain: {h: {slap, snow}}}       (each one's chain on the other)
                 hall-hit {a, b, k, duel: id, n?, to?}      (n: the slap's number in the chain;
                                                             to: where it knocked them, in units)
                 hall-at {at, put: true}                    (to their places for a round)
   app → engine  hall-duel {to}  hall-duel-answer {id, ok}  hall-duel-quit {id}
                 hits are hall-hit {to, k}, as ever (engine/hall.js hands them here)
     state: asked → ready → fighting → round → … → over, or declined / expired.
     win: the winner's id ('' for nobody); why: '' | 'left' | 'quit' | 'time'
   ============================================================= */

import crypto from 'node:crypto';

export const DUEL = {
    askMs: 20000, readyMs: 3000, roundMs: 3000, overMs: 6000, fightMs: 120000,
    wins: 2, max: 6, everyMs: 8000,
    hitEveryMs: 450,             // a pause between your hits (outside a duel it's FUN.hitEveryMs)
    bonkEveryMs: 3000,           // and between your bonks
    stunMs: 1200, slowMs: 3000, immuneMs: 2000,   // immune: after a stun, not another straight away
    chainMs: 6000, snowLandMs: 450, knock: 45,
    fling: 450,                  // the tuna: thrown across the room
    gap: 320,                    // how far apart they start a round (room units)
    roomV: 3                     // the room version (hall-join v) that can duel
};
export const FISH = ['fish', 'salmon', 'tuna'];

export class Duels {
    /** hall: the Hall (people, all(), byId(), say(), sendTo(), moved, now()). */
    constructor(hall) {
        this.hall = hall;
        this.d = new Map();                  // id → duel
    }
    now() { return this.hall.now(); }
    get size() { return this.d.size; }
    of(p) { const d = p && p.duel && this.d.get(p.duel); return d || null; }
    other(d, p) { return d.a === p ? d.b : d.a; }
    /** Fighting in a duel: someone's hits only go to their opponent, and nobody else's reach them. */
    fighting(p) { const d = this.of(p); return d && d.state !== 'asked' ? d : null; }

    msg(d) {
        const now = this.now(), st = {}, chain = {};
        for (const p of [d.a, d.b]) {
            const s = d.s[p.h];
            const slow = Math.max(0, s.slowUntil - now);
            st[p.h] = { slow, lvl: slow ? s.lvl : 0, stun: Math.max(0, s.stunUntil - now) };
            chain[p.h] = { slap: s.slap, snow: s.snow };
        }
        return { t: 'hall-duel', id: d.id, a: d.a.h, b: d.b.h, state: d.state, until: Math.max(0, d.until - now), round: d.round,
            score: d.score, win: d.win, why: d.why, st, chain };
    }
    send(d) { this.hall.all(this.msg(d)); }
    list() { return [...this.d.values()].map(d => this.msg(d)); }

    challenge(c, p, to) {
        const q = this.hall.byId(to), now = this.now(), H = this.hall;
        if (!q || q === p) return;
        if (H.busy()) return H.say(c, 'Not right now — try again in a moment.');
        if (H.dodge.on) return H.say(c, 'Not during dodgeball.');
        if (p.s) return H.say(c, 'You’ve switched hitting off for yourself — switch it back on in 🎨 Look to duel.');
        if (q.s) return H.say(c, `${q.n} doesn’t want to be hit.`);
        if (p.duel) return H.say(c, 'You’re in a duel already.');
        if (q.duel) return H.say(c, `${q.n} is in a duel already.`);
        if ((q.v || 1) < DUEL.roomV) {
            const qc = [...H.people].find(([, x]) => x === q)?.[0];
            if (qc) H.sendTo(qc, { t: 'error', message: `${p.n} wants to duel you in ${this.hall.room}, but yours is too old. ` + (qc.app ? 'Update SelfCast Studio (Settings → Updates → Restart to update).' : 'Reload this page.') });
            return H.say(c, `${q.n}’s ${this.hall.room} is too old to duel — they need to reload their page.`);
        }
        if (p.duelAt && now - p.duelAt < DUEL.everyMs) return H.say(c, 'Give it a few seconds between challenges.');
        if (this.d.size >= DUEL.max) return H.say(c, 'Lots of duels going on — try again in a moment.');
        p.duelAt = now;
        const blank = () => ({ slowUntil: 0, lvl: 0, stunUntil: 0, immuneUntil: 0, slap: 0, slapAt: 0, snow: 0, snowAt: 0, hitAt: 0, bonkAt: 0 });
        const d = { id: crypto.randomBytes(4).toString('hex'), a: p, b: q, state: 'asked', until: now + DUEL.askMs, round: 0, score: [0, 0], win: '', why: '',
            s: { [p.h]: blank(), [q.h]: blank() }, snows: [] };
        p.duel = q.duel = d.id;
        this.d.set(d.id, d);
        this.send(d);
    }
    answer(p, id, ok) {
        const d = this.d.get(id);
        if (!d || d.state !== 'asked' || d.b !== p) return;
        if (!ok) return this.end(d, 'declined');
        this.ready(d);
    }
    quit(p, id) {
        const d = this.d.get(id);
        if (!d || (d.a !== p && d.b !== p)) return;
        if (d.state === 'asked') return this.end(d, d.b === p ? 'declined' : 'expired');
        if (d.state === 'over') return;
        this.over(d, this.other(d, p).h, 'quit');
    }

    /** A round about to start: both to their places, facing each other, everything wears off. */
    ready(d) {
        const now = this.now();
        d.state = 'ready'; d.until = now + DUEL.readyMs; d.round++; d.snows = [];
        for (const s of Object.values(d.s)) Object.assign(s, { slowUntil: 0, lvl: 0, stunUntil: 0, immuneUntil: 0, slap: 0, snow: 0 });
        const mx = Math.max(60 + DUEL.gap / 2, Math.min(940 - DUEL.gap / 2, (d.a.x + d.b.x) / 2));
        const my = Math.max(300, Math.min(950, Math.round((d.a.y + d.b.y) / 2)));
        const left = d.a.x <= d.b.x ? d.a : d.b, right = left === d.a ? d.b : d.a;
        [left.x, left.y] = [Math.round(mx - DUEL.gap / 2), my];
        [right.x, right.y] = [Math.round(mx + DUEL.gap / 2), my];
        this.hall.jump(left); this.hall.jump(right);
        this.hall.all({ t: 'hall-at', at: { [left.h]: [left.x, left.y], [right.h]: [right.x, right.y] }, put: true });
        this.send(d);
    }
    over(d, win, why) {
        d.state = 'over'; d.win = win; d.why = why; d.until = this.now() + DUEL.overMs; d.snows = [];
        if (d.a.duel === d.id) d.a.duel = '';
        if (d.b.duel === d.id) d.b.duel = '';
        this.send(d);
    }
    /** Gone from the list (declined, ran out, or a finished one's been up long enough). */
    end(d, state) {
        d.state = state;
        this.d.delete(d.id);
        if (d.a.duel === d.id) d.a.duel = '';
        if (d.b.duel === d.id) d.b.duel = '';
        this.send(d);
    }
    roundTo(d, win, why = '') {
        const now = this.now();
        if (win) d.score[win === d.a.h ? 0 : 1]++;
        d.win = win; d.why = why; d.snows = [];
        if (d.score.some(n => n >= DUEL.wins)) return this.over(d, win, why);
        d.state = 'round'; d.until = now + DUEL.roundMs;
        this.send(d);
    }

    /** Can't walk: stunned. */
    held(p) {
        const d = this.fighting(p), now = this.now();
        if (!d) return false;
        if (d.state === 'ready') return true;                // wait for it…
        const s = d.s[p.h];
        return d.state === 'fighting' && s.stunUntil > now;
    }

    /**
     * A hit by someone in a duel, or at someone in one. Returns true when it's
     * been dealt with here (sent, or refused), false when it's none of ours.
     */
    hit(c, p, q, k, melee, reach, A = p, B = q) {
        const H = this.hall, dp = this.fighting(p), dq = this.fighting(q), now = this.now();
        if (!dp && !dq) return false;
        if (dp !== dq) { H.say(c, dp ? 'You’re in a duel — hit your opponent!' : `${q.n} is in a duel.`); return true; }
        const d = dp;
        if (d.state !== 'fighting') return true;
        const a = d.s[p.h], b = d.s[q.h];
        if (a.stunUntil > now) return true;
        if (a.hitAt && now - a.hitAt < DUEL.hitEveryMs) return true;
        if (k === 'bonk' && a.bonkAt && now - a.bonkAt < DUEL.bonkEveryMs) return true;
        if (melee && !reach) { H.say(c, 'Get closer first.'); return true; }
        a.hitAt = now;
        if (a.slapAt && now - a.slapAt > DUEL.chainMs) a.slap = 0;
        if (a.snowAt && now - a.snowAt > DUEL.chainMs) a.snow = 0;
        const out = { t: 'hall-hit', a: p.h, b: q.h, k, duel: d.id };
        if (k === 'snowball') {
            // It lands a moment later, unless they tech it: then see what it does (land()).
            q.snow = { from: p.h, at: now };
            d.snows.push({ a: p, b: q, at: now });
            H.all(out);
            return true;
        }
        b.slap = 0; b.snow = 0;                                // anything landed on them breaks their chains
        if (k === 'bonk') {
            a.bonkAt = now;
            if (b.immuneUntil <= now) { b.stunUntil = now + DUEL.stunMs; b.immuneUntil = b.stunUntil + DUEL.immuneMs; }
            H.all(out);
            this.send(d);
            return true;
        }
        // A slap: the next fish in the chain, and a little knock back, away from them.
        a.slap = Math.min(3, a.slap + 1); a.slapAt = now;
        // (From where the slapper saw them: A and B, see Hall.seen.)
        let dir = B.x === A.x ? (Math.random() < 0.5 ? -1 : 1) : Math.sign(B.x - A.x);
        if (a.slap >= 3 && (dir > 0 ? 980 - B.x : B.x - 20) < DUEL.fling / 2) dir = -dir;     // against a wall: across the room the other way
        q.x = Math.round(Math.max(20, Math.min(980, B.x + dir * (a.slap >= 3 ? DUEL.fling : DUEL.knock)))); q.y = Math.round(B.y);
        H.jump(q);
        H.moved.add(q);
        out.n = a.slap; out.to = [q.x, q.y];
        H.all(out);
        if (a.slap >= 3) this.roundTo(d, p.h);                 // the tuna: that's the round
        else this.send(d);
        return true;
    }
    /** They dodged a snowball: that one misses, and the thrower's snowball chain is broken. */
    teched(q, from) {
        const d = this.fighting(q);
        if (!d) return;
        const i = d.snows.findIndex(x => x.b === q && x.a.h === from);
        if (i < 0) return;
        d.snows.splice(i, 1);
        d.s[from].snow = 0;
        this.send(d);
    }
    /** A snowball that got there: slower — as slow as how many in a row (1–3; it stays at 3 while the chain goes on). */
    land(d, x) {
        const now = this.now(), a = d.s[x.a.h], b = d.s[x.b.h];
        if (a.snowAt && now - a.snowAt > DUEL.chainMs + DUEL.snowLandMs) a.snow = 0;
        b.slap = 0; b.snow = 0;
        a.snow = Math.min(3, a.snow + 1); a.snowAt = now;
        b.lvl = a.snow; b.slowUntil = now + DUEL.slowMs;
        this.send(d);
    }

    /** Someone left: whoever's still there wins it. */
    leave(p) {
        const d = this.of(p);
        if (!d) return;
        if (d.state === 'asked') return this.end(d, 'gone');
        this.over(d, this.other(d, p).h, 'left');
    }
    stopAll() { for (const d of [...this.d.values()]) this.end(d, 'gone'); }

    /** Every tick of the room: snowballs landing, and time running out. */
    tick() {
        const now = this.now();
        for (const d of [...this.d.values()]) {
            for (const x of [...d.snows]) if (now - x.at >= DUEL.snowLandMs) { d.snows.splice(d.snows.indexOf(x), 1); if (d.state === 'fighting') this.land(d, x); }
            if (now < d.until) continue;
            if (d.state === 'asked') this.end(d, 'expired');
            else if (d.state === 'ready') { d.state = 'fighting'; d.until = now + DUEL.fightMs; this.send(d); }
            else if (d.state === 'fighting') this.roundTo(d, '', 'time');
            else if (d.state === 'round') this.ready(d);
            else if (d.state === 'over') { this.d.delete(d.id); this.hall.all({ t: 'hall-duel-del', id: d.id }); }
        }
    }
}
