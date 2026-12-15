/* =============================================================
   BOARD GAMES in the Hall — the rules, checked here so
   nobody's app can cheat: tic-tac-toe, checkers and Chinese
   checkers. engine/hall.js keeps the tables (who sits where,
   whose turn); this file only knows boards and moves.

   Every game is { name, seats: [allowed player counts],
   start(n) → board, move(board, seat, m) → result | null }.
   A move changes the board in place and returns
   { again } (the same player goes again: checkers' multiple
   jumps) or { win: seat } / { win: -1 } (a draw); null means
   it isn't allowed. `out(board, seat)` takes a player who left
   off the board, where a game has more than two.
   ============================================================= */

/* ---------- tic-tac-toe: { cells: [9 × seat or -1] }, move { i } ---------- */
const LINES = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];
const ttt = {
    name: 'Tic-tac-toe', seats: [2],
    start: () => ({ cells: Array(9).fill(-1) }),
    move(b, seat, m) {
        const i = m && Number.isInteger(m.i) ? m.i : -1;
        if (i < 0 || i > 8 || b.cells[i] !== -1) return null;
        b.cells[i] = seat;
        if (LINES.some(l => l.every(k => b.cells[k] === seat))) return { win: seat };
        if (b.cells.every(c => c !== -1)) return { win: -1 };
        return {};
    }
};

/* ---------- checkers (the usual rules: jumps are a must, men move and jump forward,
   a man reaching the far row is crowned and his turn ends) ----------
   { rows: 8 strings of 8: '.' empty, r/R seat 0 (bottom, moving up), b/B seat 1 (king in capitals);
     must: [row, col] while a piece has more jumps to make }, move { from: [row, col], to: [row, col] } */
const N = 8;
const mine = (ch, seat) => ch !== '.' && (ch.toLowerCase() === 'r') === (seat === 0);
const isKing = (ch) => ch === 'R' || ch === 'B';
const dirsOf = (ch) => isKing(ch) ? [[-1, -1], [-1, 1], [1, -1], [1, 1]] : ch.toLowerCase() === 'r' ? [[-1, -1], [-1, 1]] : [[1, -1], [1, 1]];
const inBoard = (r, c) => r >= 0 && r < N && c >= 0 && c < N;
const at = (b, r, c) => b.rows[r][c];
function put(b, r, c, ch) { b.rows[r] = b.rows[r].slice(0, c) + ch + b.rows[r].slice(c + 1); }
function jumpsFrom(b, r, c) {
    const ch = at(b, r, c), seat = ch.toLowerCase() === 'r' ? 0 : 1, out = [];
    for (const [dr, dc] of dirsOf(ch)) {
        const mr = r + dr, mc = c + dc, tr = r + 2 * dr, tc = c + 2 * dc;
        if (inBoard(tr, tc) && at(b, mr, mc) !== '.' && !mine(at(b, mr, mc), seat) && at(b, tr, tc) === '.') out.push([tr, tc]);
    }
    return out;
}
function stepsFrom(b, r, c) {
    return dirsOf(at(b, r, c)).map(([dr, dc]) => [r + dr, c + dc]).filter(([tr, tc]) => inBoard(tr, tc) && at(b, tr, tc) === '.');
}
function pieces(b, seat) {
    const out = [];
    for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) if (mine(at(b, r, c), seat)) out.push([r, c]);
    return out;
}
const anyJump = (b, seat) => pieces(b, seat).some(([r, c]) => jumpsFrom(b, r, c).length);
const canMove = (b, seat) => pieces(b, seat).some(([r, c]) => jumpsFrom(b, r, c).length || stepsFrom(b, r, c).length);
const checkers = {
    name: 'Checkers', seats: [2],
    start() {
        const rows = [];
        for (let r = 0; r < N; r++) {
            let s = '';
            for (let c = 0; c < N; c++) s += (r + c) % 2 === 1 ? (r < 3 ? 'b' : r > 4 ? 'r' : '.') : '.';
            rows.push(s);
        }
        return { rows, must: null };
    },
    move(b, seat, m) {
        const f = m && m.from, t = m && m.to;
        if (!Array.isArray(f) || !Array.isArray(t)) return null;
        const [fr, fc] = f.map(Number), [tr, tc] = t.map(Number);
        if (![fr, fc, tr, tc].every(Number.isInteger) || !inBoard(fr, fc) || !inBoard(tr, tc)) return null;
        if (b.must && (b.must[0] !== fr || b.must[1] !== fc)) return null;           // finish that piece's jumps
        const ch = at(b, fr, fc);
        if (!mine(ch, seat)) return null;
        const jump = jumpsFrom(b, fr, fc).some(([r, c]) => r === tr && c === tc);
        const step = !jump && stepsFrom(b, fr, fc).some(([r, c]) => r === tr && c === tc);
        if (!jump && (!step || b.must || anyJump(b, seat))) return null;             // a jump, when there is one, is a must
        put(b, fr, fc, '.');
        if (jump) put(b, (fr + tr) / 2, (fc + tc) / 2, '.');
        const crowned = !isKing(ch) && tr === (seat === 0 ? 0 : N - 1);
        put(b, tr, tc, crowned ? ch.toUpperCase() : ch);
        if (jump && !crowned && jumpsFrom(b, tr, tc).length) { b.must = [tr, tc]; return { again: true }; }
        b.must = null;
        if (!canMove(b, 1 - seat)) return { win: seat };                              // nothing left, or stuck
        return {};
    }
};

/* ---------- Chinese checkers on the six-pointed star (121 holes, axial [q, r]) ----------
   { cells: { "q,r": seat }, points: [the star point each seat started in] }, move { path: [[q, r], …] }:
   one step to a free neighbour, or a chain of hops over a single piece (anyone's) into a free hole.
   First to fill the point opposite their own wins. */
const DIRS = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];
const inStar = (q, r) => { const s = -q - r; return (q >= -4 && r >= -4 && s >= -4) || (q <= 4 && r <= 4 && s <= 4); };
// The six points, clockwise from the right-hand top one; i and i + 3 are opposite.
const POINT = [(q, r) => q > 4, (q, r) => -q - r < -4, (q, r) => r > 4, (q, r) => q < -4, (q, r) => -q - r > 4, (q, r) => r < -4];
// Which points the players start in: the first at the bottom, the rest spread round.
const LAYOUT = { 2: [2, 5], 3: [2, 4, 0], 4: [2, 3, 5, 0], 6: [2, 3, 4, 5, 0, 1] };
export const STAR = [];
for (let r = -8; r <= 8; r++) for (let q = -8; q <= 8; q++) if (inStar(q, r)) STAR.push([q, r]);
const key = (q, r) => q + ',' + r;
const pointOf = (q, r) => POINT.findIndex(f => f(q, r));
const chinese = {
    name: 'Chinese checkers', seats: [2, 3, 4, 6],
    start(n) {
        const points = LAYOUT[n] || LAYOUT[2], cells = {};
        for (const [q, r] of STAR) { const i = points.indexOf(pointOf(q, r)); if (i >= 0) cells[key(q, r)] = i; }
        return { cells, points };
    },
    move(b, seat, m) {
        const path = m && Array.isArray(m.path) ? m.path : null;
        if (!path || path.length < 2 || path.length > 40) return null;
        const pts = path.map(p => (Array.isArray(p) ? [Number(p[0]), Number(p[1])] : [NaN, NaN]));
        if (!pts.every(([q, r]) => Number.isInteger(q) && Number.isInteger(r) && inStar(q, r))) return null;
        const [q0, r0] = pts[0];
        if (b.cells[key(q0, r0)] !== seat) return null;
        const free = (q, r) => b.cells[key(q, r)] === undefined || (q === q0 && r === r0);
        const seen = new Set([key(q0, r0)]);
        for (let i = 1; i < pts.length; i++) {
            const [pq, pr] = pts[i - 1], [q, r] = pts[i], dq = q - pq, dr = r - pr;
            if (!free(q, r) || seen.has(key(q, r))) return null;
            seen.add(key(q, r));
            const one = DIRS.some(([a, c]) => a === dq && c === dr);
            const hop = DIRS.find(([a, c]) => 2 * a === dq && 2 * c === dr);
            if (one) { if (pts.length !== 2) return null; continue; }                   // a step is a whole move
            if (!hop || free(pq + hop[0], pr + hop[1])) return null;                    // a hop needs a piece to go over
        }
        const [qe, re] = pts[pts.length - 1];
        delete b.cells[key(q0, r0)];
        b.cells[key(qe, re)] = seat;
        const goal = (b.points[seat] + 3) % 6;
        const home = Object.entries(b.cells).filter(([, s]) => s === seat).map(([k]) => k.split(',').map(Number));
        if (home.every(([q, r]) => pointOf(q, r) === goal)) return { win: seat };
        return {};
    },
    out(b, seat) { for (const [k, s] of Object.entries(b.cells)) if (s === seat) delete b.cells[k]; }
};

export const GAMES = { ttt, checkers, chinese };
