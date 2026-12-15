/* =============================================================
   THE HALL — a room the station's listeners walk around in while
   the station plays. The engine only keeps who is in it, where
   they are heading, what they look like and what they are
   doing; every app draws the room and animates the walking
   itself. Chat is the station's own (hub.js tags a Hall
   speaker's lines with their `hid` so the bubble comes out of
   the right mouth).

   Cheap on purpose — it shares a PC with a live show:
     • where people walk goes out in one batch, a few times a
       second, and only when someone moved;
     • a busy engine sends that batch once a second and drops
       emotes and new looks until it calms down;
     • a cap on people, and per-person limits on moving,
       emotes and changing your look.

   Wire (all JSON over the station's /ws):
     app → engine  hall-join {look}  hall-go {x, y}  hall-emote {e}
                   hall-look {look}  hall-leave
     engine → app  hall-welcome {you, people, air, cap}  (air.screen: 'song' | 'tv')  hall-add {p}
                   hall-del {h}  hall-at {at: {h: [x, y]}}  hall-emote {h, e}
                   hall-look {h, l}  hall-name {h, n, c}  hall-air {…}
                   hall-booth {host, calls: [{k, n, l, talk}], vm: {n, l, talk} | null}
                     (who's on a call or a voicemail on air, and who's talking: the
                     speaker boxes in the corners; l is a look, or null for Anonymous)
                   hall-closed {reason}
   Feelings (a face and a little emoji over the head, from MOODS; '' for none):
     app → engine  hall-mood {f}      engine → app  hall-mood {h, f}
   Jumping and dashing (Space, Shift): app → engine hall-act {a}, engine → app hall-act {h, a}
   Holding something (any one emoji, or a station emote as ':name:'; '' to drop it — see holdable()):
     app → engine  hall-hold {o}      engine → app  hall-hold {h, o}
   Giving it to someone close by (it goes from your hands to theirs): app → engine hall-give {to},
     engine → app  hall-hold for both, then hall-give {a, b, o, nice}. nice: the giver earns a nice
     point (once per person they give to every NICE.everyMs; the page counts them: 11 unlock the petals aura).
   Hot potato (engine/hall-potato.js): giving someone a 💣 lights it; passing it on is a give too.
     engine → app  hall-bomb {…}   (and `bomb` in hall-welcome)
   Rock paper scissors, which the whole room watches:
     app → engine  hall-rps {to}  hall-rps-answer {id, ok}  hall-rps-pick {id, pick}
     engine → app  hall-rps {id, a, b, state, picks?, win?}  (and `games` in hall-welcome)
       state: asked → picking → done (picks shown, win = the winner's id, '' a draw),
       or declined / expired / gone. Picks stay on this PC until both are in.
     Rematch, after a game: app → engine  hall-rps-again {id}   engine → app  hall-rps-again {id, h}
       (when both have asked, a new game starts straight at picking)
   Bonk, fish slap, snowball (HITS): bonk and slap up close, a snowball from anywhere.
   Anyone can switch it off for themselves ("safe": nobody can hit them, and they
   can't hit anyone either):
     app → engine  hall-hit {to, k}  hall-safe {on}      engine → app  hall-hit {a, b, k}  hall-safe {h, s}
   Duels (engine/hall-duel.js): two people fight with bonks, slaps and snowballs, best of three:
     app → engine  hall-duel {to}  hall-duel-answer {id, ok}  hall-duel-quit {id}
     engine → app  hall-duel {…}  hall-duel-del {id}   (and `duels` in hall-welcome)
   A tech: dodging a snowball (a dash or a jump just before it lands; the target's app
   times it) — the snowball misses:   app → engine  hall-tech      engine → app  hall-tech {h, a}
   A glowstick (GLOWS, '' for none), waved with trails, and an aura around you (AURAS, with a
   colour for some: 'super:pink'; '' for none) — both at once if you like:
     app → engine  hall-glow {g}  hall-aura {a}      engine → app  hall-glow {h, g}  hall-aura {h, a}
   Stage effects: the studio sets how wild (air.fx: {level 0–3, on: {lasers, disco,
   smoke, spots, fire}, crowd}); level 1 at most while someone talks on air. Bursts
   (FX_BURSTS), from the studio or (CROWD_BURSTS, when `crowd` is on) a listener:
     app → engine  hall-fx {k}        engine → app  hall-fx {k, h}   (h '' for the studio)
   Board games at tables (engine/hall-games.js has the rules; the whole room can watch):
     app → engine  hall-table-new {g, n}  hall-table-sit {id}  hall-table-stand {id}  hall-table-move {id, m}
                   hall-table-again {id}  (a rematch: once every player has asked, the same table plays again,
                   the seats turned one along so someone else goes first)
     engine → app  hall-table {table}  hall-table-del {id}   (and `tables` in hall-welcome)
       table = { id, g, seats: [h or ''], state: waiting | playing | done, turn, board, out: [seat…],
                 win (a seat, -1 a draw), why ('' | 'left' | 'time'), last (the last move), until (ms left),
                 again: [seat…] (who wants a rematch, once it's done) }
   A person is { h, n, c, l, x, y, e, o, f, s, g }: id, name, name colour, look, where
   (0–1000 across, 0–1000 front to back), pose (it stays on while they walk),
   what they're holding, how they feel, safe from hits, glowstick.
   ============================================================= */

import crypto from 'node:crypto';
import { GAMES } from './hall-games.js';
import { Dodgeball } from './hall-dodge.js';
import { Duels } from './hall-duel.js';
import { KartRace } from './hall-kart.js';
import { Hockey } from './hall-hockey.js';
import { HotPotato } from './hall-potato.js';
import { Ayy } from './hall-ayy.js';

/** How many of each avatar part there are (the page draws them). */
// (extras 12–16, face 5
// (glowing eyes) and every `back` but 0 are earned with nice and ebil points — web/hall/hall.js REWARDS)
export const LOOK = { skin: 13, hair: 7, hairColor: 9, shirt: 10, pants: 6, extra: 17, top: 6, face: 6, back: 7, ride: 2 };
export const EMOTES = ['wave', 'dance', 'jump', 'sit', 'cheer', 'clap', 'point', 'spin', 'headbang', 'sleep', 'robot', 'worm', 'breakdance', 'moonwalk', 'dab', '67', 'egyptian',
    'popcorn', 'sip'];       // (popcorn, sip: sitting watching the video channel — the page offers them only there)
export const LIMITS = { cap: 40, tickMs: 300, gameTickMs: 100, busyTickMs: 1000, goPerSec: 12, emoteEveryMs: 800, lookEveryMs: 1500 };
/* Where someone is, not just where they're heading: every app walks people at the same
   speed (web/hall/hall.js SPEED, room pixels a second, on the floor's 224 × 80), so the
   engine can work it out too. `seenMs`: how far back a hit or catch may say it saw
   someone; `seen`: how far from where the engine has them it may say they were. */
export const WALK = { px: 52, sx: 224 / 1000, sy: 80 / 1000, keepMs: 2000, seenMs: 900, seenX: 70, seenY: 160 };
/* Sprinting (holding the dash key): this much faster, for up to `maxS` seconds at a go; it comes back
   at `regen` a second while you're not sprinting, and once it's run out you need `minS` before you can
   again. The engine keeps everyone's (web/hall/hall.js shows yours as a bar): hall-go {x, y, r: 1}. */
export const SPRINT = { mult: 1.7, maxS: 3, regen: 0.6, minS: 0.8 };
/** The picker's suggestions of things to carry around (anything holdable() takes will do). */
export const HOLDS = ["🔪", "🗡️", "🪓", "🔨", "🔫", "🍳", "🥖", "🧹", "🏹", "💣", "🏏", "🎸", "🎤", "🥁", "🎺", "📻", "📢", "🍕", "🍔", "🌭", "🍩", "🍌", "🐟", "🍺", "🥤", "☕", "🧴", "🌹", "💐", "🎈", "🎁", "🏆", "💰", "💎", "🔦", "🕯️", "🎊", "⚽", "🏀", "🎮", "📱", "🧸", "🐸", "🐈", "👻", "💀", "🔥", "⭐", "🚩", "📌", "🛡️", "💩"];
/* One emoji: a picture character (with its variation selector, skin tone, flag tags or
   zero-width joins), a keycap or a pair of flag letters — never words. */
const ONE_EMOJI = /^(?:\p{RI}\p{RI}|[#*0-9]️?⃣|\p{Extended_Pictographic}️?\p{EMod}?(?:[\u{E0020}-\u{E007E}]+\u{E007F})?(?:‍\p{Extended_Pictographic}️?\p{EMod}?)*)$/u;
/** What someone may hold: one emoji, or ':name:' for a station emote that `isEmote(name)` knows; '' otherwise. */
export function holdable(o, isEmote = () => false) {
    if (typeof o !== 'string' || !o || o.length > 32) return '';
    const pic = /^:([a-z0-9_]{2,30}):$/.exec(o);
    if (pic) return isEmote(pic[1]) ? o : '';
    return ONE_EMOJI.test(o) ? o : '';
}
/** Giving: how close (the room's units), how often, and how often the same person counts for a nice point. */
export const NICE = { reachX: 160, reachY: 230, everyMs: 1500, againMs: 5 * 60e3 };
/** How people can feel: a face, and a small emoji over the head (the page draws both). */
export const MOODS = ['happy', 'sad', 'angry', 'surprised', 'love', 'cry', 'smug', 'cool', 'confused', 'sick'];
export const ACTS = ['jump', 'dash'];
const ACTIVE = new Set(['hall-go', 'hall-emote', 'hall-act', 'hall-hold', 'hall-mood', 'hall-look', 'hall-give', 'hall-kart-join', 'hall-kart-at', 'hall-kart-new', 'hall-kart-vote', 'hall-rm-at', 'hall-rm-bomb', 'hall-hk-m', 'hall-hk-hit']);
export const HITS = ['bonk', 'slap', 'snowball'];
export const GLOWS = ['green', 'pink', 'cyan', 'yellow', 'orange', 'purple', 'rainbow'];
// (petals and on: earned with nice and ebil points — web/hall/hall.js REWARDS)
export const AURAS = ['glow', 'super', 'charge', 'rings', 'rainbow', 'shadow', 'ultra', 'petals',
    'hearts', 'butterflies', 'twinkle', 'heaven', 'fire', 'brimstone', 'hellfire', 'storm'];
const AURA_RE = new RegExp('^(' + AURAS.join('|') + ')(:(' + GLOWS.join('|') + '))?$');
const cleanAura = (a) => { a = String(a || '').replace(/^aura:/, ''); return AURA_RE.test(a) ? a : ''; };
export const FX = ['lasers', 'disco', 'smoke', 'spots', 'fire'];
export const FX_MODES = { off: 0, chill: 1, party: 2, rave: 3 };          // and 'auto': by what's on air
export const FX_BURSTS = ['fire', 'smoke', 'confetti', 'lasers'];
// The 2.5D view's camera moments the host can send (web/hall/hall-25d.js CUES): a few seconds each, then back. 2D rooms ignore them.
export const CAM_SHOTS = ['stage', 'outside'];
export const CROWD_BURSTS = ['fire', 'confetti'];
/** Hits: a pause between yours; how close bonks and slaps have to be (room units). Bursts: per person, and for the room. */
export const FUN = { hitEveryMs: 1500, reachX: 110, reachY: 170, burstEveryMs: 30000, roomBurstEveryMs: 6000, techMs: 1500 };
const MELEE = { bonk: 1, slap: 1 };
/** Board game tables: how many at once, how long a turn and an unfilled table can wait, how long a finished game stays up. */
export const TABLES = { max: 6, turnMs: 90000, waitMs: 5 * 60000, doneMs: 30000, newEveryMs: 10000 };
/** Name colours listeners may pick (chat and name tags): bright enough to read on dark backgrounds. */
export const NAME_COLORS = ['#ff6b6b', '#ff9f43', '#ffd34a', '#7ee36b', '#4fe0c0', '#00e0ff', '#5aa0ff', '#9f80ff', '#ff7ccc', '#ff4fd8', '#ffffff', '#c0c0c0'];
/** Rock paper scissors: seconds to answer and to pick, a pause between challenges, games at once. */
export const RPS = { answerMs: 20000, pickMs: 15000, everyMs: 8000, games: 10, againMs: 20000 };
const BEATS = { rock: 'scissors', paper: 'rock', scissors: 'paper' };

export function cleanLook(raw) {
    const out = {};
    for (const [k, n] of Object.entries(LOOK)) {
        const v = Math.floor(Number(raw && raw[k]));
        out[k] = v >= 0 && v < n ? v : 0;
    }
    return out;
}
const coord = (v) => Math.max(0, Math.min(1000, Math.round(Number(v)) || 0));

/**
 * How wild the stage is (0 nothing – 3 rave) and which effects are on. 'auto'
 * follows the air: quiet with nothing playing, a party with music; and
 * whatever the mode, no more than a glow while someone is talking on air.
 */
/** The name on the host's frame when they talk from off stage (the studio sets it). */
/** How far behind the studio listeners hear the show, in seconds: the room shows live, talk and music that much later. */
export const roomDelay = (s) => Math.max(0, Math.min(30, Math.round((Number(s) || 0) * 2) / 2));
export const hostTag = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, 40);

export function fxState(fx = {}, air = {}) {
    const mode = fx.mode in FX_MODES ? fx.mode : 'auto';
    let level = mode === 'auto' ? (air.music ? 2 : 0) : FX_MODES[mode];
    if (air.talking) level = Math.min(level, 1);
    const on = {};
    for (const k of FX) on[k] = fx[k] !== false;
    return { level, on, crowd: fx.crowd !== false };
}

export class Hall {
    /**
     * send(c, obj) writes to one connection; busy() is true while the
     * engine is lagging; open() says whether the studio has the Hall on.
     */
    constructor({ send, busy = () => false, open = () => true, cap = () => LIMITS.cap, now = Date.now, changed = () => {}, bans = [], saveBans = () => {}, emote = () => false, afkBack = () => {}, name = () => 'The Hall' }) {
        this.name = name;                   // what the station calls this room (station.hallName)
        this.afkBack = afkBack;            // someone away (/afk) walked about: they're back
        this.emote = emote;                 // is :name: one of the station's emotes (engine/emotes.js)?
        this.changed = changed;             // someone came or went: the studio's list
        this.saveBans = saveBans;
        // Kicked or banned, by their address's hash: { a, n, until }.
        this.bans = (Array.isArray(bans) ? bans : []).filter(b => b && b.a && b.until > now());
        this.sendTo = send;
        this.busy = busy;
        this.open = open;
        this.cap = cap;
        this.now = now;
        this.people = new Map();            // connection → person
        this.moved = new Set();             // people whose target changed since the last batch
        this.air = { live: false, talking: false, music: false, screen: 'song', fx: { level: 0, on: {}, crowd: false }, tag: hostTag(), delay: 0 };
        this.burstAt = 0;
        this.booth = { host: false, calls: [], vm: null };
        this.games = new Map();             // id → { id, a, b, state, picks, until }
        this.rpsDone = new Map();           // a finished game's id → { a, b, again: Set of ids, until }: for a rematch
        this.tables = new Map();            // id → a board game table (see tablePublic)
        this.dodge = new Dodgeball(this);   // the arena game (engine/hall-dodge.js)
        this.duels = new Duels(this);       // one on one (engine/hall-duel.js)
        this.kart = new KartRace(this);     // Super Nice Kart's lobbies (engine/hall-kart.js)
        this.hockey = new Hockey(this);     // air hockey, one on one (engine/hall-hockey.js)
        this.potato = new HotPotato(this);  // the bomb (engine/hall-potato.js)
        this.ayy = new Ayy(this);           // ayy lmao: alien heads, and the UFO (engine/hall-ayy.js)
        this.lastTick = 0;
        this.timer = setInterval(() => this.tick(), LIMITS.tickMs);
        // People in a duel or dodgeball: where they are goes out three times as often.
        this.fast = setInterval(() => this.gameTick(), LIMITS.gameTickMs);
        if (this.fast.unref) this.fast.unref();
        if (this.timer.unref) this.timer.unref();
    }

    get count() { return this.people.size; }
    /** A chat line (from anywhere): ayy lmao? (engine/hall-ayy.js) */
    said(text) { return this.ayy.said(text); }
    idOf(c) { const p = this.people.get(c); return p ? p.h : ''; }
    /** The look of whoever is in the room on this connection (a caller, say), or null. */
    lookOf(c) { const p = this.people.get(c); return p ? p.l : null; }

    all(obj, except) {
        const s = JSON.stringify(obj);
        for (const [c] of this.people) if (c !== except && c.ws && c.ws.readyState === 1) { try { c.ws.send(s); } catch { /* gone */ } }
    }

    newId() {
        const taken = new Set([...this.people.values()].map(p => p.h));
        let h;
        do h = crypto.randomBytes(3).toString('base64url').replace(/[-_]/g, 'x').slice(0, 4); while (taken.has(h));
        return h;
    }

    public(p) { return { h: p.h, n: p.n, c: p.c || '', l: p.l, x: p.x, y: p.y, e: p.e, o: p.o || '', f: p.f || '', s: !!p.s, g: p.g || '', a: p.a || '', star: Math.max(0, (p.star || 0) - this.now()), afk: p.afk || '' }; }     // star: ms left of the gold star

    /** One message from an app. `name` is who the hub knows them as. */
    on(c, m, name) {
        const p = this.people.get(c);
        switch (m.t) {
            case 'hall-join': {
                if (!this.open()) return this.sendTo(c, { t: 'hall-closed', reason: `${this.room} is closed right now.` });
                if (!name) return this.sendTo(c, { t: 'error', message: 'Pick a name first.' });
                if (p) return this.sendTo(c, this.welcome(p));
                const ban = c.addr && this.bans.find(b => b.a === c.addr && b.until > this.now());
                if (ban) return this.sendTo(c, { t: 'hall-closed', reason: `You can’t come into ${this.room} right now.` });
                if (this.people.size >= this.cap()) return this.sendTo(c, { t: 'hall-closed', reason: `${this.room} is full — try again in a bit.` });
                const me = {
                    h: this.newId(), n: name, c: c.color || '', l: cleanLook(m.look), e: '', activeAt: this.now(), afk: c.afk ? c.afk.why || 'afk' : '',
                    // In through the door at the front, somewhere along it.
                    x: 150 + Math.floor(Math.random() * 700), y: 900 + Math.floor(Math.random() * 80),
                    goes: [], emoteAt: 0, lookAt: 0, game: '', rpsAt: 0, o: '', holdAt: 0, f: '', moodAt: 0, acts: [],
                    v: Number(m.v) || 1,        // their room's version (ROOM_V): older ones can't play the newer games
                    s: !!m.safe, g: GLOWS.includes(m.glow) ? m.glow : '', a: cleanAura(m.aura || (String(m.glow).startsWith('aura:') ? m.glow : '')), auraAt: 0, hitAt: 0, glowAt: 0, fxAt: 0, table: '', tableAt: 0, duel: '', duelAt: 0
                };
                if (this.dodge.on) [me.x, me.y] = this.dodge.clamp(me, me.x, me.y);     // a game on: they watch from the back
                this.people.set(c, me);
                this.sendTo(c, this.welcome(me));
                this.all({ t: 'hall-add', p: this.public(me) }, c);
                this.changed();
                return;
            }
            case 'hall-leave': return this.leave(c);
        }
        if (!p) return;
        const now = this.now();
        // Doing something in the room: not idle (engine/hub.js autoAway), and not away any more (/afk).
        if (ACTIVE.has(m.t)) { p.activeAt = now; if (c.afk) this.afkBack(c); }
        switch (m.t) {
            case 'hall-go': {
                p.goes = p.goes.filter(t => now - t < 1000);
                if (p.goes.length >= LIMITS.goPerSec) return;
                p.goes.push(now);
                if (this.duels.held(p)) return;               // stunned or frozen in a duel: rooted to the spot
                if (this.potato.stunned(p)) return;           // blown up holding the bomb, for a moment
                if (this.ayy.taken(p)) return;                // up in the UFO
                if (this.kart.racing(p)) return;              // in a kart: the race has them
                if (this.hockey.playing(p)) return;           // at the air hockey table
                const from = this.posAt(p, now);              // (where they are on the way to the last place)
                this.sprint(p, !!m.r, now, from);
                p.x = coord(m.x); p.y = coord(m.y);           // a pose carries on while they walk
                if (this.dodge.on) [p.x, p.y] = this.dodge.clamp(p, p.x, p.y);
                this.track(p, now, from);
                this.moved.add(p);
                return;
            }
            case 'hall-emote': {
                if (this.busy() || now - p.emoteAt < LIMITS.emoteEveryMs) return;
                const e = EMOTES.includes(m.e) ? m.e : '';
                p.emoteAt = now; p.e = e;
                return this.all({ t: 'hall-emote', h: p.h, e });
            }
            case 'hall-look': {
                if (this.busy() || now - p.lookAt < LIMITS.lookEveryMs) return;
                p.lookAt = now; p.l = cleanLook(m.look);
                return this.all({ t: 'hall-look', h: p.h, l: p.l });
            }
            case 'hall-mood': {
                if (this.busy() || now - p.moodAt < LIMITS.emoteEveryMs) return;
                const f = MOODS.includes(m.f) ? m.f : '';
                p.moodAt = now; p.f = f;
                return this.all({ t: 'hall-mood', h: p.h, f });
            }
            case 'hall-act': {
                // A jump or a dash: a moment's animation, a few a second at most.
                if (this.busy() || !ACTS.includes(m.a) || this.potato.stunned(p) || this.ayy.taken(p)) return;
                p.acts = p.acts.filter(t => now - t < 1000);
                if (p.acts.length >= 3) return;
                p.acts.push(now);
                return this.all({ t: 'hall-act', h: p.h, a: m.a }, c);
            }
            case 'hall-hold': {
                if (this.busy() || now - p.holdAt < LIMITS.emoteEveryMs) return;
                if (this.potato.holds(p)) return this.say(c, 'It’s lit! Pass it on (J)!');   // no putting a lit bomb down
                const o = holdable(m.o, this.emote);
                p.holdAt = now; p.o = o;
                return this.all({ t: 'hall-hold', h: p.h, o });
            }
            case 'hall-give': {
                // What you're holding, into the hands of someone close by.
                const q = this.byId(String(m.to || ''));
                if (!q || q === p || !p.o) return;
                if (this.potato.give(c, p, q, m)) return;       // a bomb: hot potato
                if (this.busy() || now - (p.giveAt || 0) < NICE.everyMs) return;
                const A = this.posAt(p, now), B = this.posAt(q, now);
                if (Math.abs(B.x - A.x) > NICE.reachX || Math.abs(B.y - A.y) > NICE.reachY) return this.say(c, `Get closer to ${q.n} to give it to them.`);
                const o = p.o, key = q.n.toLowerCase(), gave = p.gave = p.gave || new Map();
                const nice = now - (gave.get(key) || -Infinity) >= NICE.againMs;
                if (nice) gave.set(key, now);
                p.giveAt = now; p.o = ''; q.o = o;
                this.all({ t: 'hall-hold', h: p.h, o: '' });
                this.all({ t: 'hall-hold', h: q.h, o });
                return this.all({ t: 'hall-give', a: p.h, b: q.h, o, nice });
            }
            case 'hall-hit': return this.hit(c, p, String(m.to || ''), String(m.k || ''), m);
            case 'hall-tech': {
                // Dodged the snowball coming at you: once per snowball, soon after it was thrown.
                const sb = p.snow;
                if (!sb || now - sb.at > FUN.techMs) return;
                p.snow = null;
                this.all({ t: 'hall-tech', h: p.h, a: sb.from });
                return this.duels.teched(p, sb.from);
            }
            case 'hall-safe': {
                const s = !!m.on;
                if (s === p.s) return;
                p.s = s;
                return this.all({ t: 'hall-safe', h: p.h, s });
            }
            case 'hall-glow': {
                if (this.busy() || now - p.glowAt < LIMITS.emoteEveryMs) return;
                const g = GLOWS.includes(m.g) ? m.g : '';
                p.glowAt = now; p.g = g;
                return this.all({ t: 'hall-glow', h: p.h, g });
            }
            case 'hall-aura': {
                if (this.busy() || now - p.auraAt < LIMITS.emoteEveryMs) return;
                const a = cleanAura(m.a);
                p.auraAt = now; p.a = a;
                return this.all({ t: 'hall-aura', h: p.h, a });
            }
            case 'hall-fx': {
                const k = String(m.k || '');
                if (!CROWD_BURSTS.includes(k)) return;
                if (!this.air.fx.crowd || !this.air.fx.level || (k === 'fire' && !this.air.fx.on.fire)) return this.say(c, 'The host has the effects to themselves right now.');
                if (this.busy()) return this.say(c, 'Not right now — try again in a moment.');
                if (p.fxAt && now - p.fxAt < FUN.burstEveryMs) return this.say(c, 'Give it a little while before the next one.');
                if (this.burstAt && now - this.burstAt < FUN.roomBurstEveryMs) return this.say(c, 'Someone just did that — try again in a few seconds.');
                p.fxAt = now;
                this.burst(k, p.h);
                return;
            }
            case 'hall-table-new': return this.newTable(c, p, String(m.g || ''), Number(m.n) || 2);
            case 'hall-table-sit': return this.sit(c, p, String(m.id || ''));
            case 'hall-table-stand': return this.stand(p, String(m.id || ''), 'left');
            case 'hall-table-move': return this.play(c, p, String(m.id || ''), m.m);
            case 'hall-table-again': return this.again(c, p, String(m.id || ''));
            case 'hall-db-join': return this.dodge.answer(p, !!m.yes);
            case 'hall-kart-new': return this.kart.create(c, p, { mode: String(m.mode || ''), track: String(m.track || ''), laps: m.laps, invite: m.invite });
            case 'hall-kart-join': return this.kart.join(c, p, String(m.id || ''));
            case 'hall-kart-leave': return this.kart.leaveLobby(p, this.kart.lobbies.get(String(m.id || '')) || undefined);
            case 'hall-kart-start': return this.kart.start(p, String(m.id || ''), m.track ? String(m.track) : '');
            case 'hall-kart-vote': return this.kart.vote(p, String(m.id || ''), String(m.track || ''));
            case 'hall-kart-at': return this.kart.moved(c, p, m);
            case 'hall-db-charge': return this.dodge.charge(p, !!m.on);
            case 'hall-db-throw': return this.dodge.throwAt(c, p, m);
            case 'hall-db-catch': return this.dodge.catchIt(p, String(m.id || ''), m.s);
            case 'hall-duel': return this.duels.challenge(c, p, String(m.to || ''));
            case 'hall-duel-answer': return this.duels.answer(p, String(m.id || ''), !!m.ok);
            case 'hall-duel-quit': return this.duels.quit(p, String(m.id || ''));
            case 'hall-hk': return this.hockey.challenge(c, p, String(m.to || ''), String(m.mode || 'classic'));
            case 'hall-hk-answer': return this.hockey.answer(p, String(m.id || ''), !!m.ok);
            case 'hall-hk-quit': return this.hockey.quit(p, String(m.id || ''));
            case 'hall-hk-m': return this.hockey.mallet(p, String(m.id || ''), Number(m.x), Number(m.y));
            case 'hall-hk-hit': return void this.hockey.claim(p, String(m.id || ''), Number(m.x), Number(m.y), Number(m.vx), Number(m.vy), Number(m.spin), !!m.pw, Number(m.pid) || 0);
            case 'hall-rps-again': return this.rpsAgain(c, p, String(m.id || ''));
            case 'hall-rps': return this.challenge(c, p, String(m.to || ''));
            case 'hall-rps-answer': return this.answer(p, String(m.id || ''), !!m.ok);
            case 'hall-rps-pick': return this.pick(p, String(m.id || ''), String(m.pick || ''));
        }
    }

    welcome(p) {
        return { t: 'hall-welcome', you: p.h, people: [...this.people.values()].map(x => this.public(x)), air: this.airOut(), booth: this.booth, cap: this.cap(),
            games: [...this.games.values()].map(g => this.gameMsg(g)), tables: [...this.tables.values()].map(tb => this.tablePublic(tb)), dodge: this.dodge.publicState(), duels: this.duels.list(), bomb: this.potato.state(), ayy: this.ayy.list(), kart: this.kart.list(), hk: this.hockey.list() };
    }

    /* ---------- board games at tables ---------- */
    tablePublic(tb) {
        const { id, g, seats, state, turn, board, out, win, why, last } = tb;
        return { id, g, seats, state, turn, board, out, win, why, last, until: Math.max(0, tb.until - this.now()), again: tb.again || [] };
    }
    sendTable(tb) { this.all({ t: 'hall-table', table: this.tablePublic(tb) }); }
    newTable(c, p, g, n) {
        const game = GAMES[g], now = this.now();
        if (!game) return;
        if (!game.seats.includes(n)) n = game.seats[0];
        if (this.busy()) return this.say(c, 'Not right now — try again in a moment.');
        if (p.table) return this.say(c, 'You’re at a table already — leave it first.');
        if (this.tables.size >= TABLES.max) return this.say(c, 'All the tables are taken — watch one, or try again soon.');
        if (p.tableAt && now - p.tableAt < TABLES.newEveryMs) return this.say(c, 'Give it a few seconds.');
        p.tableAt = now;
        const tb = { id: crypto.randomBytes(4).toString('hex'), g, seats: Array(n).fill(''), state: 'waiting', turn: 0, board: null,
            out: [], win: null, why: '', last: null, until: now + TABLES.waitMs };
        tb.seats[0] = p.h; p.table = tb.id;
        this.tables.set(tb.id, tb);
        this.sendTable(tb);
    }
    sit(c, p, id) {
        const tb = this.tables.get(id);
        if (!tb || tb.state !== 'waiting') return;
        if (p.table) return this.say(c, 'You’re at a table already — leave it first.');
        const i = tb.seats.indexOf('');
        if (i < 0) return;
        tb.seats[i] = p.h; p.table = tb.id;
        if (!tb.seats.includes('')) {
            // Everyone's here: play. The first seat goes first.
            tb.state = 'playing'; tb.turn = 0; tb.board = GAMES[tb.g].start(tb.seats.length); tb.until = this.now() + TABLES.turnMs;
        }
        this.sendTable(tb);
    }
    /** Up from the table: before it starts, just a free seat; during a game, out of it (`why`: left or time). */
    stand(p, id, why) {
        const tb = this.tables.get(id);
        if (!tb || !p || p.table !== id) return;
        const seat = tb.seats.indexOf(p.h);
        p.table = '';
        if (tb.state === 'waiting') {
            tb.seats[seat] = '';
            if (tb.seats.every(s => !s)) { this.tables.delete(id); return this.all({ t: 'hall-table-del', id }); }
            return this.sendTable(tb);
        }
        if (tb.state !== 'playing') return;
        tb.out.push(seat);
        if (GAMES[tb.g].out) GAMES[tb.g].out(tb.board, seat);
        const left = tb.seats.map((_, i) => i).filter(i => !tb.out.includes(i));
        if (left.length === 1) return this.finish(tb, left[0], why);
        if (tb.turn === seat) this.nextTurn(tb);
        this.sendTable(tb);
    }
    play(c, p, id, m) {
        const tb = this.tables.get(id);
        if (!tb || tb.state !== 'playing') return;
        const seat = tb.seats.indexOf(p.h);
        if (seat < 0 || seat !== tb.turn) return this.say(c, 'It isn’t your turn.');
        const r = GAMES[tb.g].move(tb.board, seat, m || {});
        if (!r) return this.say(c, 'That move isn’t allowed.');
        tb.last = { seat, m };
        if ('win' in r) return this.finish(tb, r.win, '');
        if (!r.again) this.nextTurn(tb);
        else tb.until = this.now() + TABLES.turnMs;
        this.sendTable(tb);
    }
    nextTurn(tb) {
        const n = tb.seats.length;
        for (let k = 1; k <= n; k++) { const s = (tb.turn + k) % n; if (!tb.out.includes(s)) { tb.turn = s; break; } }
        tb.until = this.now() + TABLES.turnMs;
    }
    /** A rematch at a finished table: when every player has asked (and is still about), it plays again. */
    again(c, p, id) {
        const tb = this.tables.get(id), now = this.now();
        if (!tb || tb.state !== 'done') return;
        const seat = tb.seats.indexOf(p.h);
        if (seat < 0) return;
        if (p.table) return this.say(c, 'You’re at another table now.');
        tb.again = tb.again || [];
        if (tb.again.includes(seat)) return;
        tb.again.push(seat);
        tb.until = Math.max(tb.until, now + TABLES.doneMs);          // time for the others to say yes
        const players = tb.seats.map(h => this.byId(h));
        if (tb.again.length === tb.seats.length && players.every(q => q && !q.table)) {
            tb.seats = [...tb.seats.slice(1), tb.seats[0]];
            Object.assign(tb, { state: 'playing', turn: 0, board: GAMES[tb.g].start(tb.seats.length), out: [], win: null, why: '', last: null, again: [], until: now + TABLES.turnMs });
            for (const q of players) q.table = tb.id;
        }
        this.sendTable(tb);
    }
    finish(tb, win, why) {
        tb.state = 'done'; tb.win = win; tb.why = why; tb.until = this.now() + TABLES.doneMs; tb.again = [];
        for (const h of tb.seats) { const q = this.byId(h); if (q && q.table === tb.id) q.table = ''; }
        this.sendTable(tb);
    }
    /** Turns that ran out, tables nobody filled, and finished games, cleared away. */
    expireTables() {
        const now = this.now();
        for (const tb of [...this.tables.values()]) {
            if (now <= tb.until) continue;
            if (tb.state === 'playing') this.stand(this.byId(tb.seats[tb.turn]) || { table: tb.id, h: tb.seats[tb.turn] }, tb.id, 'time');
            else {
                for (const h of tb.seats) { const q = this.byId(h); if (q && q.table === tb.id) q.table = ''; }
                this.tables.delete(tb.id);
                this.all({ t: 'hall-table-del', id: tb.id });
            }
        }
    }

    /* ---------- bonk, fish slap, snowball ---------- */
    /* ---------- where people are ----------
       A walk is a segment: from where they were (when they set off) to where they're
       heading, at WALK.px a second. Moves the engine makes itself (a game putting them
       in place, a knock back) are a jump. */
    track(p, now = this.now(), from = this.posAt(p, now)) {
        const segs = p.segs = p.segs || [];
        segs.push({ t: now, x0: from.x, y0: from.y, x1: p.x, y1: p.y, ...(p.run ? { v: WALK.px * SPRINT.mult } : {}) });
        while (segs.length > 1 && segs[1].t < now - WALK.keepMs) segs.shift();
    }
    /** Sprinting or not from now (if they've the breath for it): what they've used since the last word comes off, or comes back. */
    sprint(p, want, now, from) {
        if (p.stam == null) { p.stam = SPRINT.maxS; p.stamAt = now; }
        const s = (now - p.stamAt) / 1000, last = p.segs && p.segs[p.segs.length - 1];
        // Sprinting since then: only for as long as they were actually on the move.
        const moving = last && last.v ? Math.min(s, Math.hypot((last.x1 - last.x0) * WALK.sx, (last.y1 - last.y0) * WALK.sy) / last.v) : 0;
        p.stam = Math.max(0, Math.min(SPRINT.maxS, p.stam - moving + (s - moving) * SPRINT.regen));
        p.stamAt = now;
        if (p.stam <= 0.05) p.tired = true;
        if (p.tired && p.stam >= SPRINT.minS) p.tired = false;
        p.run = want && !p.tired && p.stam > 0.05;
        return p.run;
    }
    jump(p, now = this.now()) { p.segs = [{ t: now, x0: p.x, y0: p.y, x1: p.x, y1: p.y }]; }
    /** Where they were at time t (ms), as every app drew them. */
    posAt(p, t) {
        const segs = p.segs || [], last = segs[segs.length - 1];
        // Put somewhere by other means since (or never tracked): that's where they are.
        if (!last || last.x1 !== p.x || last.y1 !== p.y) return { x: p.x, y: p.y };
        let s = segs[0];
        for (let i = segs.length - 1; i >= 0; i--) if (segs[i].t <= t) { s = segs[i]; break; }
        const d = Math.hypot((s.x1 - s.x0) * WALK.sx, (s.y1 - s.y0) * WALK.sy);
        if (d < 0.01) return { x: s.x1, y: s.y1 };
        const k = Math.min(1, Math.max(0, (t - s.t) / 1000 * (s.v || WALK.px) / d));
        return { x: s.x0 + (s.x1 - s.x0) * k, y: s.y0 + (s.y1 - s.y0) * k };
    }
    /**
     * Where an app says it saw someone (a hit, a throw): believed if they were near
     * there in the last moment (the message took a while to get here), else where
     * the engine has them now. Lag compensation: what you saw is what counts.
     */
    seen(p, x, y, now = this.now()) {
        x = Number(x); y = Number(y);
        if (Number.isFinite(x) && Number.isFinite(y)) {
            for (let t = now - WALK.seenMs; t <= now; t += 50) {
                const q = this.posAt(p, t);
                if (Math.abs(q.x - x) <= WALK.seenX && Math.abs(q.y - y) <= WALK.seenY) return { x: coord(x), y: coord(y) };
            }
        }
        return this.posAt(p, now);
    }
    /** Where someone's heading for hall-at: [x, y, sprinting (1/0), where they are now x, y]. */
    atOut(p) {
        const w = this.posAt(p, this.now());
        return [p.x, p.y, p.run ? 1 : 0, Math.round(w.x), Math.round(w.y)];
    }
    inGame(p) { return !!this.duels.fighting(p) || (this.dodge.on && this.dodge.teamOf(p.h) >= 0) || this.kart.racing(p) || this.hockey.playing(p); }
    /** The people in a game who moved, sent now rather than with everyone else. */
    gameTick() {
        if (!this.moved.size || !(this.duels.size || this.dodge.on) || this.busy()) return;
        const at = {};
        let any = false;
        for (const p of this.moved) if (this.inGame(p)) { at[p.h] = this.atOut(p); this.moved.delete(p); any = true; }
        if (any) this.all({ t: 'hall-at', at });
    }

    hit(c, p, to, k, m = {}) {
        const now = this.now(), q = this.byId(to);
        if (!HITS.includes(k) || !q || q === p || this.busy()) return;
        if (p.s) return this.say(c, 'You’ve switched hitting off for yourself — switch it back on in 🎨 Look to join in.');
        if (q.s) return this.say(c, `${q.n} doesn’t want to be hit.`);
        // Up close, as the swinger's screen had it (if that's believable): see seen().
        const A = this.seen(p, m.ax, m.ay, now), B = this.seen(q, m.bx, m.by, now);
        const reach = Math.abs(B.x - A.x) <= FUN.reachX && Math.abs(B.y - A.y) <= FUN.reachY;
        if (this.duels.hit(c, p, q, k, !!MELEE[k], reach, A, B)) return;          // in a duel: its own rules
        if (p.hitAt && now - p.hitAt < FUN.hitEveryMs) return;
        if (MELEE[k] && !reach) return this.say(c, 'Get closer first.');
        p.hitAt = now;
        if (k === 'snowball') q.snow = { from: p.h, at: now };              // they may tech it
        this.all({ t: 'hall-hit', a: p.h, b: q.h, k });
    }

    /** A burst of an effect, for everyone: from the studio (h '') or a listener. */
    /** The host points everyone's 2.5D camera at something for a moment (hall-cam). */
    cam(shot) {
        if (!CAM_SHOTS.includes(shot)) return false;
        this.all({ t: 'hall-cam', shot });
        return true;
    }
    burst(k, h = '') {
        if (!FX_BURSTS.includes(k)) return false;
        this.burstAt = this.now();
        this.all({ t: 'hall-fx', k, h });
        return true;
    }

    /* ---------- rock paper scissors ---------- */
    byId(h) { for (const p of this.people.values()) if (p.h === h) return p; return null; }
    gameMsg(g) {
        const m = { t: 'hall-rps', id: g.id, a: g.a.h, b: g.b.h, state: g.state };
        if (g.state === 'done') { m.picks = { [g.a.h]: g.picks[g.a.h], [g.b.h]: g.picks[g.b.h] }; m.win = g.win; }
        return m;
    }
    say(c, message) { this.sendTo(c, { t: 'error', message }); }
    challenge(c, p, to) {
        const now = this.now(), q = this.byId(to);
        if (this.busy()) return this.say(c, 'Not right now — try again in a moment.');
        if (!q || q === p) return;
        if (p.game) return this.say(c, 'Finish your game first.');
        if (q.game) return this.say(c, `${q.n} is already playing.`);
        if (p.rpsAt && now - p.rpsAt < RPS.everyMs) return this.say(c, 'Give it a few seconds between challenges.');
        if (this.games.size >= RPS.games) return this.say(c, 'Lots of games going on — try again in a moment.');
        p.rpsAt = now;
        const g = { id: crypto.randomBytes(4).toString('hex'), a: p, b: q, state: 'asked', picks: {}, until: now + RPS.answerMs };
        p.game = q.game = g.id;
        this.games.set(g.id, g);
        this.all(this.gameMsg(g));
    }
    answer(p, id, ok) {
        const g = this.games.get(id);
        if (!g || g.state !== 'asked' || g.b !== p) return;
        if (!ok) return this.end(g, 'declined');
        g.state = 'picking'; g.until = this.now() + RPS.pickMs;
        this.all(this.gameMsg(g));
    }
    pick(p, id, choice) {
        const g = this.games.get(id);
        if (!g || g.state !== 'picking' || (g.a !== p && g.b !== p) || !BEATS[choice] || g.picks[p.h]) return;
        g.picks[p.h] = choice;
        const pa = g.picks[g.a.h], pb = g.picks[g.b.h];
        if (!pa || !pb) return;
        g.win = pa === pb ? '' : BEATS[pa] === pb ? g.a.h : g.b.h;
        this.end(g, 'done');
    }
    /** A rematch after a game: when both have asked, straight to picking. */
    rpsAgain(c, p, id) {
        const d = this.rpsDone.get(id), now = this.now();
        if (!d || (d.a !== p && d.b !== p) || d.again.has(p.h)) return;
        const other = d.a === p ? d.b : d.a;
        if (p.game) return this.say(c, 'Finish your game first.');
        if (!this.byId(other.h)) return this.say(c, `${other.n} has left.`);
        d.again.add(p.h);
        this.all({ t: 'hall-rps-again', id, h: p.h });
        if (d.again.size < 2) return;
        this.rpsDone.delete(id);
        if (other.game) return this.say(c, `${other.n} is playing someone else now.`);
        if (this.games.size >= RPS.games) return this.say(c, 'Lots of games going on — try again in a moment.');
        const g = { id: crypto.randomBytes(4).toString('hex'), a: d.a, b: d.b, state: 'picking', picks: {}, until: now + RPS.pickMs };
        g.a.game = g.b.game = g.id;
        this.games.set(g.id, g);
        this.all(this.gameMsg(g));
    }
    end(g, state) {
        g.state = state;
        this.games.delete(g.id);
        if (state === 'done') {
            this.rpsDone.set(g.id, { a: g.a, b: g.b, again: new Set(), until: this.now() + RPS.againMs });
            if (this.rpsDone.size > 50) this.rpsDone.delete(this.rpsDone.keys().next().value);
        }
        if (g.a.game === g.id) g.a.game = '';
        if (g.b.game === g.id) g.b.game = '';
        this.all(this.gameMsg(g));
    }
    /** Nobody answered, or nobody picked, in time. */
    expireGames() {
        const now = this.now();
        for (const g of [...this.games.values()]) if (now > g.until) this.end(g, 'expired');
        for (const [id, d] of this.rpsDone) if (now > d.until) this.rpsDone.delete(id);
    }

    /** Where everyone who moved is heading, in one message. */
    tick() {
        if (this.games.size || this.rpsDone.size) this.expireGames();
        if (this.tables.size) this.expireTables();
        if (this.dodge.on) this.dodge.tick();
        if (this.duels.size) this.duels.tick();
        if (!this.moved.size) return;
        const now = this.now();
        if (this.busy() && now - this.lastTick < LIMITS.busyTickMs) return;
        this.lastTick = now;
        const at = {};
        for (const p of this.moved) at[p.h] = this.atOut(p);
        this.moved.clear();
        this.all({ t: 'hall-at', at });
    }

    leave(c) {
        const p = this.people.get(c);
        if (!p) return;
        this.people.delete(c);
        this.moved.delete(p);
        const g = p.game && this.games.get(p.game);
        if (g) this.end(g, 'gone');
        if (p.table) this.stand(p, p.table, 'left');
        this.dodge.leave(p);
        this.duels.leave(p);
        this.hockey.leave(p);
        this.kart.leave(p);
        this.potato.leave(p);
        this.ayy.leave(p);
        this.all({ t: 'hall-del', h: p.h });
        this.changed();
    }

    /** Who is in the Hall, for the studio. */
    list() { return [...this.people.values()].map(p => ({ h: p.h, n: p.n })); }
    banList() {
        const now = this.now();
        return this.bans.filter(b => b.until > now).map(b => ({ a: b.a.slice(0, 8), n: b.n, until: b.until }));
    }

    /**
     * Out of the Hall. A kick keeps them out for a few minutes, a ban for
     * longer; both by their address, so a new name doesn't get round it.
     * Returns their name, or '' if they weren't here.
     */
    remove(h, minutes, reason) {
        const entry = [...this.people.entries()].find(([, p]) => p.h === h);
        if (!entry) return '';
        const [c, p] = entry;
        this.sendTo(c, { t: 'hall-closed', reason });
        this.leave(c);
        if (c.addr) {
            const now = this.now();
            this.bans = this.bans.filter(b => b.until > now && b.a !== c.addr);
            this.bans.push({ a: c.addr, n: p.n, until: now + minutes * 60e3 });
            this.saveBans(this.bans);
        }
        this.changed();
        return p.n;
    }
    /** The room's name, for messages ("The Hall" unless the station names it). */
    get room() { return this.name() || 'The Hall'; }

    kick(h) { return this.remove(h, 5, `The host asked you to leave ${this.room}. You can come back in a few minutes.`); }
    ban(h, hours) { return this.remove(h, Math.max(1, hours) * 60, `The host has banned you from ${this.room}.`); }
    /** Lift a ban (by the first characters of its hash, as banList shows it). */
    unban(prefix) {
        if (!prefix) return;
        const before = this.bans.length;
        this.bans = this.bans.filter(b => !b.a.startsWith(prefix));
        if (this.bans.length !== before) { this.saveBans(this.bans); this.changed(); }
    }

    /** Away (/afk, engine/chat-commands.js): a flag over them. afk: { why } or null. */
    setAfk(c, afk) {
        const p = this.people.get(c);
        if (!p) return;
        p.afk = afk ? afk.why || 'afk' : '';
        this.all({ t: 'hall-afk', h: p.h, afk: p.afk });
    }
    renamed(c, name, color = '') {
        const p = this.people.get(c);
        if (!p || !name || (p.n === name && p.c === color)) return;
        p.n = name; p.c = color;
        this.all({ t: 'hall-name', h: p.h, n: name, c: color });
    }

    /**
     * What the stage shows: live, someone talking on air, music playing, and the
     * effects (`fx`: the studio's settings — mode, which effects, listener bursts).
     */
    /** The speaker boxes: callers on air (and a voicemail playing), and who's talking. Sent only when it changes. */
    setBooth(b) {
        const next = {
            host: !!b.host,
            calls: (b.calls || []).slice(0, 3).map(x => ({ k: String(x.k).slice(0, 40), n: String(x.n || '').slice(0, 32), l: x.l ? cleanLook(x.l) : null, talk: !!x.talk })),
            vm: b.vm ? { n: String(b.vm.n || '').slice(0, 32), l: b.vm.l ? cleanLook(b.vm.l) : null, talk: !!b.vm.talk } : null
        };
        if (JSON.stringify(next) === JSON.stringify(this.booth)) return;
        this.booth = next;
        this.all({ t: 'hall-booth', ...next });
    }

    setAir(air) {
        const next = { live: !!air.live, talking: !!air.talking, music: !!air.music, screen: air.screen === 'tv' ? 'tv' : 'song', fx: fxState(air.fx, air),
            tag: hostTag(air.tag), delay: roomDelay(air.delay), intro: air.intro && air.intro.until ? { secs: Number(air.intro.secs) || 0, until: Number(air.intro.until) } : null };
        if (JSON.stringify(next) === JSON.stringify(this.air)) return;
        this.air = next;
        this.all({ t: 'hall-air', ...this.airOut() });
    }
    /** What the room is told about the stage: the countdown as time left. */
    airOut() {
        const { intro, ...rest } = this.air;
        return { ...rest, intro: intro ? { secs: intro.secs, left: Math.max(0, intro.until - Date.now()) } : null };
    }

    /** The studio switched the Hall off: everyone out. */
    closeAll(reason) {
        this.all({ t: 'hall-closed', reason });
        this.people.clear();
        this.moved.clear();
        this.games.clear();
        this.tables.clear();
        this.dodge.stop();
        this.duels.stopAll();
        this.hockey.stopAll();
        this.kart.stop();
        this.potato.stop();
        this.ayy.stop();
    }

    stop() { clearInterval(this.timer); clearInterval(this.fast); clearTimeout(this.dodge.timer); clearInterval(this.dodge.sim); this.kart.manual = true; for (const L of this.kart.lobbies.values()) clearTimeout(L.timer); clearInterval(this.kart.sim); clearInterval(this.hockey.sim); this.hockey.manual = true; this.potato.stop(); this.potato.manual = true; this.ayy.stop(); this.ayy.manual = true; }
}
