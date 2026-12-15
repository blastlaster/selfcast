/* =============================================================
   SUPER NICE KART — the Hall's racing game, seen from behind the kart.

   Anyone opens a lobby (🎮 Games): up to KART.max race in it, one race
   after another, KART.laps laps each, points per place adding up on a
   leaderboard and a vote on the next track between races, until the
   last one leaves. Anyone can watch. Practice is a lobby of one: one
   track over and over, or a circuit of all of them. The studio's button
   opens the station's lobby: the whole room is invited, and it starts by
   itself. Each race's winner gets the gold star; once someone's finished
   the rest have KART.afterFirstMs to cross the line.

   Each app drives its own kart (no waiting on the station); the engine
   is the referee: how fast a kart may go, that it stays on the track
   (or near it), and that it goes round in order — so laps, places and
   the winner are the engine's.

   engine → app  hall-kart {id, kind, host, state, until, laps, track, seats, racers, done, round, ms?, board, votes?, pick?, circuit?, times?, last?}
                   (to everyone; state '' when a lobby closes) — kind: public | practice | station;
                   state: lobby (waiting for the host; a practice lobby waits for its player's pick) → count (on the
                   grid) → race → results (last: this race's rows; board: the standings) → vote (votes: {h: track}) → count …
                   track: { id, name, w, wall, look, path: [x0, y0, x1, y1 …] } — the middle of the road,
                   a point every KART.step units, closed (the last joins the first); the start line is
                   at the first point, facing the second. w: half the road's width; wall: how far
                   past the road's edge the barrier is; look: its colours (TRACKS below).
                 hall-kart-invite {id, from}   come and race (from: who; '' the station, to everyone)
                 hall-kart-at {id, at: {h: [x, y, a, v, lap, f, m]}, pl: [h…]}   every kart, a few times a second
                                (a: where it points, in radians, 0 = +x; m: where it's going — not the same
                                in a drift; v: units/s; f: 1 drifting, 2 boosting; pl: who's 1st, 2nd…)
                 hall-kart-fix {id, x, y, a}  (to one racer) your kart is here: the grid, or back where it
                                            last was when a move didn't add up
   app → engine  hall-kart-new {mode: public|practice, track: id|random|circuit, laps, invite?}
                 hall-kart-join {id}  hall-kart-leave {id}  hall-kart-start {id, track?}  hall-kart-vote {id, track}
                 hall-kart-at {id, x, y, a, v, m?, f?}  where my kart is (≈10 a second, and when it starts or stops a drift or boost)
   Places are in the track's own units (KART.size across), nothing to do with the room's 0–1000.
   ============================================================= */

export const KART = {
    joinMs: 20000, countMs: 4000, raceMaxMs: 240000, afterFirstMs: 30000, doneMs: 12000,
    max: 8, laps: 3, lapsMin: 1, lapsMax: 9,
    sendMs: 100,
    maxV: 710,            // units a second: the fastest a kart goes (520 flat out on the road, a nitro takes it to about 700)
    slack: 1.35,          // how much faster than that a move may look (timing wobble)
    jump: 40,             // …plus this much, whatever the time
    step: 24,             // the path: a point every this many units
    starMs: 27000,        // the winner's gold star: the results (doneMs), then 15 s in the room
    roomV: 6,             // the room version (hall-join v) that can race
    size: 2400
};

/* The tracks: points the road goes through (pts, in order, round and back to the first) or the circles
   it goes round (circles: belt()), smoothed into the path; the first point is the start line. w: half the road's width; wall: the run-off
   past its edge, to the barrier. Every track has to pass checkTrack (test/hall-kart.test.js): no bend
   tighter than w + wall (the barrier on its inside would fold over itself) and no two stretches
   closer than two run-offs (they'd run into each other, with no barrier between). look: its
   colours (web/hall/hall-art.js kartTex and kartSky). */
const TRACKS = {
    neon: {
        name: 'Neon Loop', w: 105, wall: 90,
        pts: [[700, 2150], [1400, 2160], [1950, 2080], [2170, 1780], [2100, 1450], [1820, 1300], [1740, 1040], [1880, 830], [2060, 680],
            [2130, 480], [2040, 310], [1850, 240], [1400, 250], [900, 330], [550, 250], [260, 450], [300, 850], [650, 1100], [650, 1450],
            [300, 1700], [320, 1960]],
        look: { void: '#0d0a1a', dots: ['#1a1430', '#2a2050'], barrier: ['#39e6ff', '#ff4fd8'], tiles: ['#2a1f48', '#3a2a66', '#4a3680'],
            kerb: ['#ffffff', '#e8343c'], road: ['#3a3846', '#44424f', '#6a6878'], sky: ['#07051a', '#3a1a5a'], haze: [70, 30, 110],
            city: ['#140e22', '#1a1228', '#2e2448'], lights: ['#ff4fd8', '#39e6ff'], stars: '#c8c0ff', moon: '#fff3c8' }
    },
    sunset: {
        name: 'Sunset Speedway', w: 125, wall: 95,
        pts: [[700, 2100], [1500, 2120], [2000, 1980], [2160, 1550], [2000, 1100], [2050, 700], [1850, 330], [1200, 270], [700, 300],
            [360, 600], [430, 1100], [320, 1600], [380, 1960]],
        look: { void: '#3a1a10', dots: ['#4a2414', '#5a2e18'], barrier: ['#ffd34a', '#ff6a2a'], tiles: ['#c98a4a', '#d89a58', '#e8b070'],
            kerb: ['#ffffff', '#2f66b8'], road: ['#4e4844', '#58524c', '#8a847c'], sky: ['#2a1050', '#ff8a4a'], haze: [255, 150, 100],
            city: ['#3a1838', '#4a2040', '#5a2a4a'], lights: ['#ffd34a', '#ff6a2a'], stars: '#ffd8b0', moon: '#ffe080' }
    },
    frost: {
        name: 'Frostbite Hairpins', w: 100, wall: 90,
        pts: [[600, 2140], [1300, 2140], [1880, 2140], [2067, 2062], [2145, 1875], [2067, 1688], [1880, 1610], [1300, 1610], [960, 1610],
            [773, 1532], [695, 1345], [773, 1158], [960, 1080], [1500, 1080], [1880, 1080], [2067, 1002], [2145, 815], [2067, 628],
            [1880, 550], [1300, 550], [750, 550], [420, 620], [260, 900], [240, 1400], [260, 1850], [380, 2080]],
        look: { void: '#dfeaf6', dots: ['#ffffff', '#c8d8ea'], barrier: ['#2f66b8', '#7ef0ff'], tiles: ['#b8d4ee', '#cce2f6', '#e8f4ff'],
            kerb: ['#ffffff', '#2f66b8'], road: ['#56647a', '#617088', '#a8b8c8'], sky: ['#0a1838', '#5a88c0'], haze: [190, 215, 240],
            city: ['#1a2a48', '#24365a', '#30446a'], lights: ['#7ef0ff', '#ffffff'], stars: '#ffffff', moon: '#f0f6ff' }
    },
    // These are drawn with circles (belt()): every bend a true arc, so none is tighter than its circle.
    burger: {
        name: 'Burger Boulevard', w: 110, wall: 90,
        circles: [[1740, 1760, 400, -1], [1950, 450, 230, -1], [1600, 450, 230, -1], [1140, 1200, 230, 1], [680, 450, 230, -1], [450, 1960, 230, -1]],
        look: { void: '#2a5a1e', dots: ['#3a6a26', '#4a7a2e'], barrier: ['#ffd34a', '#e8343c'], tiles: ['#3f8a2a', '#4a9a32', '#5aaa3a'],
            kerb: ['#ffd34a', '#e8343c'], road: ['#4a4038', '#54483e', '#e8d8a8'], sky: ['#ff9a4a', '#ffe0a0'], haze: [255, 225, 160],
            city: ['#8a3a20', '#a04a28', '#c06030'], lights: ['#ffd34a', '#fff6d0'], stars: 'rgba(0,0,0,0)', moon: '#fff2a0' }
    },
    crop: {
        name: 'Crop Circle Raceway', w: 110, wall: 90,
        circles: [[1200, 1920, 280, -1], [1650, 1500, 230, 1], [1900, 780, 280, -1], [1200, 620, 230, 1], [500, 780, 280, -1], [750, 1500, 230, 1]],
        look: { void: '#1a1408', dots: ['#2a200e', '#3a2c14'], barrier: ['#7dff6a', '#3fae5a'], tiles: ['#8a7a2a', '#a08c32', '#b8a040'],
            kerb: ['#ffffff', '#7dff6a'], road: ['#3a3a2e', '#444436', '#7dff6a'], sky: ['#020812', '#1a3a1a'], haze: [60, 130, 60],
            city: ['#0a0e08', '#121a10', '#1a2a18'], lights: ['#7dff6a', '#ffe060'], stars: '#d0ffd0', moon: '#d8ffd0' }
    },
    static: {
        name: 'Static Peaks', w: 95, wall: 75,
        circles: [[1980, 1980, 215, -1], [1450, 800, 215, 1], [1980, 420, 215, -1], [420, 420, 215, -1], [950, 1500, 215, 1], [420, 1980, 215, -1]],
        look: { void: '#000000', dots: ['#062006', '#0a300a'], barrier: ['#33ff66', '#1a8a33'], tiles: ['#041804', '#062a06', '#0c4a0c'],
            kerb: ['#33ff66', '#000000'], road: ['#0a140a', '#0e1c0e', '#33ff66'], sky: ['#000000', '#062a0e'], haze: [20, 120, 40],
            city: ['#020802', '#041004', '#062006'], lights: ['#33ff66', '#99ffbb'], stars: '#33ff66', moon: '#99ffbb' }
    }
};
export const TRACK_IDS = Object.keys(TRACKS);

/**
 * A track like a belt round pulleys: circles [cx, cy, r, s] (s -1 a left turn, +1 a right turn; y down),
 * in the order you drive round them, joined by the straights tangent to each pair. Returns points
 * along it (close together on the bends), starting a third of the way down the longest straight.
 */
export function belt(circles) {
    const n = circles.length, tans = [];
    for (let i = 0; i < n; i++) {
        const [x1, y1, r1, s1] = circles[i], [x2, y2, r2, s2] = circles[(i + 1) % n];
        const dx = x2 - x1, dy = y2 - y1, k = s2 * r2 - s1 * r1, L = Math.sqrt(Math.max(0, dx * dx + dy * dy - k * k));
        const ang = Math.atan2(dy, dx) - Math.atan2(k, L), ux = Math.cos(ang), uy = Math.sin(ang), nx = -uy, ny = ux;
        tans.push([[x1 - s1 * r1 * nx, y1 - s1 * r1 * ny], [x2 - s2 * r2 * nx, y2 - s2 * r2 * ny]]);
    }
    let pts = [], longest = -1, li = 0;
    for (let i = 0; i < n; i++) {
        const [cx, cy, r, s] = circles[i], from = tans[(i - 1 + n) % n][1], to = tans[i][0];
        const a0 = Math.atan2(from[1] - cy, from[0] - cx), a1 = Math.atan2(to[1] - cy, to[0] - cx), TAU = Math.PI * 2;
        const sweep = s > 0 ? ((a1 - a0) % TAU + TAU) % TAU : -(((a0 - a1) % TAU + TAU) % TAU);
        const steps = Math.max(1, Math.floor(Math.abs(sweep) * 180 / Math.PI / 12));
        for (let k = 0; k <= steps; k++) { const a = a0 + sweep * k / steps; pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); }
        const [[ax, ay], [bx, by]] = tans[i], len = Math.hypot(bx - ax, by - ay), m = Math.floor(len / 180);
        for (let k = 1; k < m; k++) pts.push([ax + (bx - ax) * k / m, ay + (by - ay) * k / m]);
        if (len > longest) { longest = len; li = i; }
    }
    const [[ax, ay], [bx, by]] = tans[li], sx = ax + (bx - ax) * 0.35, sy = ay + (by - ay) * 0.35;
    let j = 0;
    pts.forEach((p, q) => { if (Math.hypot(p[0] - sx, p[1] - sy) < Math.hypot(pts[j][0] - sx, pts[j][1] - sy)) j = q; });
    pts = pts.slice(j).concat(pts.slice(0, j));
    const out = [];
    for (const [x, y] of pts) { const q = [Math.round(x), Math.round(y)], o = out[out.length - 1]; if (!o || Math.hypot(q[0] - o[0], q[1] - o[1]) > 30) out.push(q); }
    return out;
}

/** A closed Catmull-Rom curve through pts, then a point every `step` along it. */
export function smooth(pts, step) {
    const n = pts.length, fine = [];
    for (let i = 0; i < n; i++) {
        const p0 = pts[(i - 1 + n) % n], p1 = pts[i], p2 = pts[(i + 1) % n], p3 = pts[(i + 2) % n];
        for (let k = 0; k < 40; k++) {
            const t = k / 40, t2 = t * t, t3 = t2 * t;
            const f = (a, b, c, d) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
            fine.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])]);
        }
    }
    fine.push(fine[0]);
    const out = [fine[0]];
    let left = step;
    for (let i = 1; i < fine.length; i++) {
        let [ax, ay] = fine[i - 1];
        const [bx, by] = fine[i];
        let d = Math.hypot(bx - ax, by - ay);
        while (d >= left) {
            const k = left / d;
            ax += (bx - ax) * k; ay += (by - ay) * k;
            out.push([ax, ay]);
            d -= left; left = step;
        }
        left -= d;
    }
    if (Math.hypot(out[out.length - 1][0] - out[0][0], out[out.length - 1][1] - out[0][1]) < step * 0.5) out.pop();
    return out.map(([x, y]) => [Math.round(x), Math.round(y)]);
}

export function makeTrack(id = 'neon') {
    if (!TRACKS[id]) id = 'neon';
    const T = TRACKS[id];
    return { id, name: T.name, w: T.w, wall: T.wall, look: T.look, path: smooth(T.pts || belt(T.circles), KART.step) };
}
/** What's wrong with a track, if anything: [{kind: 'bend', i, r} | {kind: 'close', i, j, d} | {kind: 'edge', i}]. */
export function checkTrack(t) {
    const P = t.path, n = P.length, R = t.w + t.wall, out = [];
    for (let i = 0; i < n; i++) {
        const a = P[(i - 4 + n) % n], b = P[i], c = P[(i + 4) % n];
        const ab = Math.hypot(b[0] - a[0], b[1] - a[1]), bc = Math.hypot(c[0] - b[0], c[1] - b[1]), ca = Math.hypot(a[0] - c[0], a[1] - c[1]);
        const area2 = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
        const r = area2 ? ab * bc * ca / (2 * area2) : Infinity;
        if (r < R) out.push({ kind: 'bend', i, r: Math.round(r) });
        if (b[0] < R || b[1] < R || b[0] > KART.size - R || b[1] > KART.size - R) out.push({ kind: 'edge', i });
    }
    const near = Math.ceil(Math.PI * (R + 15) / KART.step), gap = 2 * R + 30;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
        if (Math.min(j - i, n - j + i) <= near) continue;
        const d = Math.hypot(P[i][0] - P[j][0], P[i][1] - P[j][1]);
        if (d < gap) out.push({ kind: 'close', i, j, d: Math.round(d) });
    }
    return out;
}

/* ---------- Super Nice Kart: lobbies ----------
   A lobby is a set of seats (up to KART.max) racing one race after another until nobody's left:
   lobby (the host starts it) → count → race → results (the leaderboard) → vote (the next track) → count …
   Someone who sits down while a race is on watches it and races the next one. Points per place
   (KART.points) add up across the lobby's races. A practice lobby is one player's: one track over and
   over, or a circuit of all of them; after each race (or circuit) it waits for them to pick again.
   The station's lobby (the studio's button) invites the whole room and starts by itself. */
export const LOBBY = { max: 4, voteMs: 12000, resultsMs: 7000, stationJoinMs: 20000, waitBusyMs: 5000, roomV: 10 };
export const POINTS = [15, 12, 10, 8, 7, 6, 5, 4];
const rid = () => Math.random().toString(36).slice(2, 8);
const pick = (a) => a[Math.floor(Math.random() * a.length)];

export class KartRace {
    /** hall: the Hall (people, byId(), all(), sendTo(), say(), now(), changed(), duels, dodge). */
    constructor(hall, opts = {}) {
        this.hall = hall;
        this.manual = !!opts.manual;            // tests step it by hand
        this.lobbies = new Map();               // id → lobby
        this.sim = null;
        this.timer = null;                      // (each lobby has its own; this one's for Hall.stop())
    }
    now() { return this.hall.now(); }
    /** A race being run (on the grid or on the track) anywhere: the room's big events wait for it. */
    get on() { for (const L of this.lobbies.values()) if (L.state === 'count' || L.state === 'race') return true; return false; }
    connOf(h) { for (const [c, p] of this.hall.people) if (p.h === h) return c; return null; }
    lobbyOf(p) { for (const L of this.lobbies.values()) if (L.seats.has(p.h)) return L; return null; }
    /** Racing (on the grid or on the track): not walking about the room. */
    racing(p) { const L = this.lobbyOf(p); return !!L && (L.state === 'count' || L.state === 'race') && L.racers.has(p.h); }

    out(L) {
        const now = this.now(), t = L.track;
        return { t: 'hall-kart', id: L.id, kind: L.kind, host: L.host, state: L.state, until: Math.max(0, L.until - now), laps: L.laps,
            track: { id: t.id, name: t.name, w: t.w, wall: t.wall, look: t.look, path: t.path.flat() },
            seats: [...L.seats.keys()], racers: [...L.racers.keys()], done: L.done.map(d => ({ h: d.h, ms: d.ms })), round: L.round,
            ...(L.startAt && L.state === 'race' ? { ms: now - L.startAt } : {}),
            board: this.board(L), ...(L.state === 'vote' ? { votes: Object.fromEntries([...L.votes].map(([h, v]) => [h, v])) } : {}),
            ...(L.kind === 'practice' ? { pick: L.pick, circuit: L.circuit ? { i: L.circuit.i, n: L.circuit.list.length } : null, times: L.times } : {}),
            ...(L.last ? { last: L.last } : {}) };
    }
    /** The standings: points (and races, wins), best first. */
    board(L) {
        return [...L.seats.values()].map(s => ({ h: s.h, pts: s.pts, races: s.races, wins: s.wins, best: s.best || 0 }))
            .sort((a, b) => b.pts - a.pts || b.wins - a.wins || (a.best || 9e9) - (b.best || 9e9));
    }
    send(L) { this.hall.all(this.out(L)); this.hall.changed(); }
    gone(L) { this.hall.all({ t: 'hall-kart', id: L.id, state: '' }); this.hall.changed(); }
    list() { return [...this.lobbies.values()].map(L => this.out(L)); }
    /** (For the studio and older callers: a summary.) */
    publicState() { return { state: this.on ? 'race' : this.lobbies.size ? 'lobby' : '' }; }
    soon(L, ms) { clearTimeout(L.timer); if (this.manual) return; L.timer = setTimeout(() => this.step(L), Math.max(20, ms)); L.timer.unref?.(); }
    running() {
        if (this.manual) return;
        if (this.lobbies.size && !this.sim) { this.sim = setInterval(() => this.tick(), KART.sendMs); this.sim.unref?.(); }
        if (!this.lobbies.size && this.sim) { clearInterval(this.sim); this.sim = null; }
    }

    /** Someone opens a lobby: kind public (anyone can sit down) or practice (just them); track: an id, 'random' or (practice) 'circuit'. */
    create(c, p, m = {}) {
        const H = this.hall, kind = m.mode === 'practice' ? 'practice' : 'public';
        if ((p.v || 1) < LOBBY.roomV) return H.say(c, `Your ${this.hall.room} is too old for Super Nice Kart — ` + 'reload the page.');
        if (this.lobbyOf(p)) return H.say(c, 'You’re in a race lobby already.');
        if (this.lobbies.size >= LOBBY.max) return H.say(c, 'All the tracks are busy — join a race that’s on, or try again in a moment.');
        const L = this.newLobby(kind, p.h, m);
        L.seats.set(p.h, this.seat(p.h));
        this.lobbies.set(L.id, L);
        if (kind === 'practice') this.begin(L);
        else {
            this.send(L);
            const q = m.invite && H.byId(String(m.invite));
            const qc = q && this.connOf(q.h);
            if (qc) H.sendTo(qc, { t: 'hall-kart-invite', id: L.id, from: p.h });
        }
        this.running();
    }
    newLobby(kind, host, m) {
        const laps = Math.max(KART.lapsMin, Math.min(KART.lapsMax, Math.round(Number(m.laps)) || KART.laps));
        let pk = String(m.track || 'random');
        if (!TRACK_IDS.includes(pk) && pk !== 'circuit') pk = 'random';
        if (pk === 'circuit' && kind !== 'practice') pk = 'random';
        const L = { id: rid(), kind, host, state: 'lobby', until: 0, laps, pick: pk, track: makeTrack(pk === 'random' || pk === 'circuit' ? pick(TRACK_IDS) : pk),
            seats: new Map(), racers: new Map(), votes: new Map(), done: [], round: 0, startAt: 0, dirty: false, timer: null, times: [], last: null,
            circuit: pk === 'circuit' ? { list: [...TRACK_IDS], i: 0, ms: 0 } : null };
        if (L.circuit) L.track = makeTrack(L.circuit.list[0]);
        return L;
    }
    seat(h) { return { h, pts: 0, races: 0, wins: 0, best: 0 }; }
    /** The studio's button: a public lobby for the whole room, starting by itself (laps; first track: track or random). */
    station(laps, track) {
        const H = this.hall;
        if (!H.people.size) return 'Nobody’s in the room to race.';
        if ([...this.lobbies.values()].some(L => L.kind === 'station')) return 'There’s a station race on already.';
        const L = this.newLobby('station', '', { laps, track: TRACK_IDS.includes(track) ? track : 'random' });
        L.until = this.now() + LOBBY.stationJoinMs;
        this.lobbies.set(L.id, L);
        this.send(L);
        H.all({ t: 'hall-kart-invite', id: L.id, from: '' });
        for (const [c, p] of H.people) {
            if ((p.v || 1) >= LOBBY.roomV) continue;
            H.sendTo(c, { t: 'error', message: c.app ? `There’s a kart race in ${this.hall.room}, but your SelfCast Studio is too old to join it. Update it (Settings → Updates → Restart to update)!` : `There’s a kart race in ${this.hall.room}! Reload this page to join it.` });
        }
        this.soon(L, LOBBY.stationJoinMs);
        this.running();
        return '';
    }
    closeStation() { for (const L of [...this.lobbies.values()]) if (L.kind === 'station') this.close(L); }
    /** Sit down: straight in if it isn't racing, else in for the next race (watching this one). */
    join(c, p, id) {
        const L = this.lobbies.get(id), H = this.hall;
        if (!L || L.kind === 'practice') return;
        if ((p.v || 1) < LOBBY.roomV) return H.say(c, `Your ${this.hall.room} is too old for Super Nice Kart — ` + 'reload the page.');
        const other = this.lobbyOf(p);
        if (other === L) return;
        if (other) this.leaveLobby(p, other);
        if (L.seats.size >= KART.max) return H.say(c, 'That race is full (8) — watch it, or start your own.');
        L.seats.set(p.h, this.seat(p.h));
        if (L.kind === 'station' && !L.host) L.host = p.h;
        this.send(L);
    }
    /** Get up (or leave the room): the host passes on; nobody left, it's closed. */
    leaveLobby(p, L = this.lobbyOf(p)) {
        if (!L || !L.seats.delete(p.h)) return;
        L.racers.delete(p.h); L.votes.delete(p.h);
        if (!L.seats.size) return this.close(L);
        if (L.host === p.h) L.host = [...L.seats.keys()][0];
        if (L.state === 'race' || L.state === 'count') {
            if (!L.racers.size) return this.results(L);
            if (L.state === 'race') this.checkAllDone(L);
        }
        if (this.lobbies.has(L.id)) this.send(L);
    }
    leave(p) { this.leaveLobby(p); }
    close(L) { clearTimeout(L.timer); this.lobbies.delete(L.id); this.gone(L); this.running(); }
    stop() { for (const L of [...this.lobbies.values()]) this.close(L); }
    /** The host starts it (from the lobby), or a practice player picks again (track: an id, 'circuit', or the same). */
    start(p, id, track) {
        const L = this.lobbies.get(id);
        if (!L || L.state !== 'lobby' || (L.host !== p.h && L.kind !== 'station')) return;
        if (track) {
            const pk = String(track);
            if (TRACK_IDS.includes(pk)) { L.pick = pk; L.circuit = null; L.track = makeTrack(pk); }
            else if (pk === 'circuit' && L.kind === 'practice') { L.pick = 'circuit'; L.circuit = { list: [...TRACK_IDS], i: 0, ms: 0 }; L.track = makeTrack(TRACK_IDS[0]); }
            else if (pk === 'random') { L.pick = 'random'; L.circuit = null; L.track = makeTrack(pick(TRACK_IDS)); }
        }
        this.begin(L);
    }
    vote(p, id, track) {
        const L = this.lobbies.get(id);
        if (!L || L.state !== 'vote' || !L.seats.has(p.h)) return;
        L.votes.set(p.h, TRACK_IDS.includes(track) ? track : 'random');
        if (L.votes.size >= L.seats.size) { this.send(L); return this.soon(L, 600); }       // everyone's voted
        this.send(L);
    }

    /** A race: everyone seated onto the grid (unless the room's busy with dodgeball: then in a moment). */
    begin(L) {
        const H = this.hall, now = this.now();
        if ((H.dodge && H.dodge.on)) {
            L.state = L.state === 'vote' ? 'vote' : 'lobby'; L.until = now + LOBBY.waitBusyMs; L.waiting = true;
            this.send(L); return this.soon(L, LOBBY.waitBusyMs);
        }
        L.waiting = false;
        if (H.duels) for (const h of L.seats.keys()) { const q = H.byId(h); if (q) H.duels.leave(q); }
        L.racers = new Map();
        for (const h of L.seats.keys()) L.racers.set(h, { h, x: 0, y: 0, a: 0, v: 0, at: 0, i: 0, prog: 0, lap: 1, done: 0, lapAt: 0, bestLap: 0 });
        L.done = []; L.round++; L.votes = new Map(); L.last = null;
        this.grid(L);
        L.state = 'count'; L.until = now + KART.countMs;
        this.send(L); this.sendAt(L, true);
        this.soon(L, KART.countMs);
    }
    /** The next state, when this one's time is up. */
    step(L) {
        if (!this.lobbies.has(L.id)) return;
        const now = this.now();
        if (L.state === 'lobby') { if (L.kind === 'station' || L.waiting) { if (L.seats.size) this.begin(L); else this.close(L); } return; }
        if (L.state === 'count') {
            L.state = 'race'; L.startAt = now; L.until = now + KART.raceMaxMs;
            for (const r of L.racers.values()) { r.at = now; r.lapAt = now; }
            this.send(L);
            return this.soon(L, KART.raceMaxMs);
        }
        if (L.state === 'race') return this.results(L);
        if (L.state === 'results') {
            if (L.kind === 'practice') {
                if (L.circuit && L.circuit.i < L.circuit.list.length - 1) { L.circuit.i++; L.track = makeTrack(L.circuit.list[L.circuit.i]); return this.begin(L); }
                L.state = 'lobby'; L.until = 0;                                 // over to them: again, another track, or leave
                return this.send(L);
            }
            L.state = 'vote'; L.until = now + LOBBY.voteMs; L.votes = new Map();
            this.send(L);
            return this.soon(L, LOBBY.voteMs);
        }
        if (L.state === 'vote') {
            // The most votes wins (a tie, or no votes: one of them, or any track at random).
            const count = {};
            for (const v of L.votes.values()) count[v] = (count[v] || 0) + 1;
            const top = Math.max(0, ...Object.values(count)), best = Object.keys(count).filter(k => count[k] === top);
            let id = best.length ? pick(best) : 'random';
            if (id === 'random') id = pick(TRACK_IDS);
            L.track = makeTrack(id);
            return this.begin(L);
        }
    }
    /** Everyone on the grid behind the line, two by two (the leaders at the back, so it isn't the same race every time). */
    grid(L) {
        const path = L.track.path, n = path.length, w = L.track.w;
        const order = [...L.racers.keys()].sort((a, b) => (L.seats.get(a).pts - L.seats.get(b).pts) || (Math.random() - 0.5));
        order.forEach((h, i) => {
            const r = L.racers.get(h), row = Math.floor(i / 2), side = i % 2 ? 1 : -1, idx = n - (row + 1) * 3;
            const [ax, ay] = path[idx], [bx, by] = path[(idx + 1) % n], a = Math.atan2(by - ay, bx - ax);
            r.x = Math.round(ax - Math.sin(a) * side * w * 0.42); r.y = Math.round(ay + Math.cos(a) * side * w * 0.42);
            r.a = a; r.v = 0; r.i = idx; r.prog = idx - n; r.lap = 1; r.done = 0;
            const c = this.connOf(h);
            if (c) this.hall.sendTo(c, { t: 'hall-kart-fix', id: L.id, x: r.x, y: r.y, a: +a.toFixed(3) });
        });
    }
    /** The race is over (everyone home, or time): points, the winner's star, the leaderboard. */
    results(L) {
        if (L.state === 'results') return;
        const now = this.now();
        clearTimeout(L.timer);
        const order = L.done.map(d => d.h).filter(h => L.racers.has(h));
        const last = [];
        order.forEach((h, i) => {
            const s = L.seats.get(h); if (!s) return;
            const pts = POINTS[i] || 0, ms = L.done.find(d => d.h === h).ms, r = L.racers.get(h);
            s.pts += pts; s.races++; if (!i) s.wins++;
            if (!s.best || ms < s.best) s.best = ms;
            last.push({ h, place: i + 1, pts, ms, lap: r ? r.bestLap : 0 });
        });
        for (const h of L.racers.keys()) if (!order.includes(h)) { const s = L.seats.get(h); if (s) s.races++; last.push({ h, place: 0, pts: 0, ms: 0, lap: 0 }); }
        L.last = { track: L.track.id, name: L.track.name, rows: last };
        if (L.kind === 'practice' && last[0] && last[0].ms) {
            L.times.push({ track: L.track.id, ms: last[0].ms, lap: last[0].lap });
            if (L.times.length > 30) L.times.shift();
            if (L.circuit) L.circuit.ms += last[0].ms;
        }
        const win = order[0] && this.hall.byId(order[0]);
        if (win && L.kind !== 'practice') win.star = now + KART.starMs;
        L.state = 'results'; L.until = now + LOBBY.resultsMs;
        this.send(L); this.sendAt(L, true);
        this.soon(L, LOBBY.resultsMs);
    }
    checkAllDone(L) {
        if (L.state === 'race' && L.racers.size && [...L.racers.values()].every(r => r.done)) this.results(L);
    }

    /** Nearest point of the path to (x, y), looking `reach` points either side of `from`. */
    nearest(L, x, y, from, reach) {
        const path = L.track.path, n = path.length;
        let best = from, bd = Infinity;
        for (let k = -reach; k <= reach; k++) {
            const i = ((from + k) % n + n) % n, d = Math.hypot(path[i][0] - x, path[i][1] - y);
            if (d < bd) { bd = d; best = i; }
        }
        return [best, bd];
    }

    /** A racer's app says where its kart is. */
    moved(c, p, m) {
        const L = this.lobbies.get(String(m.id || '')) || this.lobbyOf(p), r = L && L.racers.get(p.h);
        if (!r || L.state !== 'race') return;
        const x = Number(m.x), y = Number(m.y), a = Number(m.a), v = Number(m.v);
        if (![x, y, a, v].every(Number.isFinite)) return;
        const now = this.now(), dt = Math.max(50, now - r.at);
        const far = KART.maxV * KART.slack * dt / 1000 + KART.jump;
        const fix = () => this.hall.sendTo(c, { t: 'hall-kart-fix', id: L.id, x: Math.round(r.x), y: Math.round(r.y), a: +r.a.toFixed(3) });
        if (Math.hypot(x - r.x, y - r.y) > far) return fix();
        const [i, d] = this.nearest(L, x, y, r.i, Math.ceil(far / KART.step) + 3);
        if (d > L.track.w + L.track.wall + KART.step) return fix();          // through the barrier
        const n = L.track.path.length;
        let delta = i - r.i;
        if (delta > n / 2) delta -= n; else if (delta < -n / 2) delta += n;
        const mv = Number(m.m);
        r.x = x; r.y = y; r.a = a; r.m = Number.isFinite(mv) ? mv : a; r.f = (Number(m.f) | 0) & 3;
        r.v = Math.max(-KART.maxV, Math.min(KART.maxV, v)); r.at = now; r.i = i;
        if (!r.done) {
            const lapWas = r.lap;
            r.prog += delta;
            r.lap = Math.max(1, Math.min(L.laps, Math.floor(r.prog / n) + 1));
            const crossed = Math.floor(r.prog / n) + 1 > lapWas && r.prog >= n * lapWas - 1;
            if (crossed || r.prog >= L.laps * n) { const lt = now - r.lapAt; if (r.prog > 0 && (!r.bestLap || lt < r.bestLap)) r.bestLap = lt; r.lapAt = now; }
            if (r.prog >= L.laps * n) {
                r.done = now - L.startAt;
                L.done.push({ h: r.h, ms: r.done });
                if (L.done.length === 1) { L.until = Math.min(L.until, now + KART.afterFirstMs); this.soon(L, L.until - now); }
                this.send(L);
                this.checkAllDone(L);
            }
        }
        L.dirty = true;
    }

    /** Who's 1st, 2nd…: those home in the order they got there, then the rest by how far round they are. */
    places(L) {
        const home = L.done.map(d => d.h).filter(h => L.racers.has(h));
        const rest = [...L.racers.values()].filter(r => !r.done).sort((a, b) => b.prog - a.prog).map(r => r.h);
        return home.concat(rest);
    }
    sendAt(L, force) {
        if (!force && !L.dirty) return;
        L.dirty = false;
        const at = {};
        for (const r of L.racers.values()) at[r.h] = [Math.round(r.x), Math.round(r.y), +r.a.toFixed(3), Math.round(r.v), r.lap, r.f || 0, +(r.m == null ? r.a : r.m).toFixed(3)];
        this.hall.all({ t: 'hall-kart-at', id: L.id, at, pl: this.places(L) });
    }
    tick() { for (const L of this.lobbies.values()) if (L.state === 'race' || L.state === 'count') this.sendAt(L, false); }
}
