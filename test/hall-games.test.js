// Board games in The Hall: the rules (engine/hall-games.js) and the tables (engine/hall.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GAMES, STAR } from '../engine/hall-games.js';
import { Hall, TABLES } from '../engine/hall.js';

test('tic-tac-toe: taken squares are refused, three in a row wins, a full board is a draw', () => {
    const g = GAMES.ttt, b = g.start(2);
    assert.deepEqual(g.move(b, 0, { i: 4 }), {});
    assert.equal(g.move(b, 1, { i: 4 }), null, 'taken');
    assert.equal(g.move(b, 1, { i: 9 }), null, 'off the board');
    g.move(b, 1, { i: 0 }); g.move(b, 0, { i: 2 }); g.move(b, 1, { i: 1 });
    assert.deepEqual(g.move(b, 0, { i: 6 }), { win: 0 }, '2-4-6');
    const d = g.start(2);
    [0, 1, 2, 4, 3, 5, 7, 6].forEach((i, k) => g.move(d, k % 2, { i }));
    assert.deepEqual(g.move(d, 0, { i: 8 }), { win: -1 });
});

test('checkers: men step forward only, jumps are a must, multiple jumps keep the turn, the far row crowns', () => {
    const g = GAMES.checkers, b = g.start(2);
    assert.equal(b.rows[5], 'r.r.r.r.');
    assert.equal(b.rows[2], '.b.b.b.b');
    assert.equal(g.move(b, 0, { from: [5, 0], to: [6, 1] }), null, 'not backwards');
    assert.equal(g.move(b, 1, { from: [5, 0], to: [4, 1] }), null, 'not their piece');
    assert.equal(g.move(b, 0, { from: [5, 0], to: [3, 2] }), null, 'nothing to jump');
    assert.deepEqual(g.move(b, 0, { from: [5, 0], to: [4, 1] }), {});
    const p = { rows: ['........', '........', '..b.....', '........', '..b.....', '...r....', '........', '........'], must: null };
    assert.equal(g.move(p, 0, { from: [5, 3], to: [4, 4] }), null, 'a jump is there, so it has to be taken');
    assert.deepEqual(g.move(p, 0, { from: [5, 3], to: [3, 1] }), { again: true }, 'and there is another after it');
    assert.equal(g.move(p, 0, { from: [3, 1], to: [2, 0] }), null, 'it has to keep jumping');
    assert.deepEqual(g.move(p, 0, { from: [3, 1], to: [1, 3] }), { win: 0 }, 'black has nothing left');
    const k = { rows: ['........', '..r.....', '........', '........', '........', '........', '.....b..', '........'], must: null };
    assert.deepEqual(g.move(k, 0, { from: [1, 2], to: [0, 1] }), {});
    assert.equal(k.rows[0][1], 'R', 'crowned');
    assert.equal(g.move(k, 1, { from: [6, 5], to: [5, 4] }), null, 'black men go down the board, not up');
    assert.deepEqual(g.move(k, 1, { from: [6, 5], to: [7, 4] }), {});
    assert.deepEqual(g.move(k, 0, { from: [0, 1], to: [1, 0] }), {}, 'kings go both ways');
});

test('Chinese checkers: 121 holes, 10 pieces a player, steps and chains of hops, and the opposite point wins', () => {
    const g = GAMES.chinese;
    assert.equal(STAR.length, 121);
    for (const n of [2, 3, 4, 6]) {
        const b = g.start(n);
        const counts = Array(n).fill(0);
        for (const s of Object.values(b.cells)) counts[s]++;
        assert.deepEqual(counts, Array(n).fill(10), n + ' players');
    }
    const b = g.start(2);
    // Seat 0 starts in the bottom point (r > 4): its front row is r = 5, q from -4 to -1.
    assert.equal(b.cells['-1,5'], 0);
    assert.deepEqual(g.move(b, 0, { path: [[-1, 5], [-1, 4]] }), {}, 'a step to a free neighbour');
    assert.equal(g.move(b, 0, { path: [[-2, 6], [-2, 5]] }), null, 'onto a taken hole');
    assert.equal(g.move(b, 0, { path: [[-2, 6], [0, 4]] }), null, 'a hop needs a piece to go over');
    assert.deepEqual(g.move(b, 0, { path: [[-2, 5], [0, 3]] }), {}, 'a hop over the piece at -1,4');
    assert.equal(g.move(b, 0, { path: [[-1, 4], [-1, 3], [-1, 2]] }), null, 'steps don’t chain');
    assert.equal(g.move(b, 0, { path: [[-3, 5], [-1, 5], [1, 3]] }), null, 'every hop in a chain needs a piece');
    // A chain of hops, over anyone's pieces.
    const c = { cells: { '0,0': 0, '1,0': 1, '3,0': 1 }, points: [2, 5] };
    assert.deepEqual(g.move(c, 0, { path: [[0, 0], [2, 0], [4, 0]] }), {});
    assert.equal(c.cells['4,0'], 0);
    // The last piece walks into the top point: a win.
    const w = { cells: {}, points: [2, 5] };
    for (const [q, r] of STAR) if (r < -4 && !(q === 4 && r === -5)) w.cells[q + ',' + r] = 0;
    w.cells['4,-4'] = 0;
    assert.deepEqual(g.move(w, 0, { path: [[4, -4], [4, -5]] }), { win: 0 });
});

function conn() {
    const c = { got: [], ws: { readyState: 1, send(s) { c.got.push(JSON.parse(s)); } } };
    c.last = (t) => [...c.got].reverse().find(m => m.t === t);
    return c;
}

test('tables: sit down, play in turn, the room watches, and leaving or running out of time loses', () => {
    let t = 1000;
    const h = new Hall({ send: (c, o) => c.ws.send(JSON.stringify(o)), now: () => t });
    h.stop();
    const [a, b, w] = [conn(), conn(), conn()];
    h.on(a, { t: 'hall-join' }, 'a'); h.on(b, { t: 'hall-join' }, 'b'); h.on(w, { t: 'hall-join' }, 'watcher');
    const ha = a.last('hall-welcome').you, hb = b.last('hall-welcome').you;
    h.on(a, { t: 'hall-table-new', g: 'ttt' }, 'a');
    const id = w.last('hall-table').table.id;
    assert.equal(w.last('hall-table').table.state, 'waiting');
    h.on(a, { t: 'hall-table-new', g: 'checkers' }, 'a');
    assert.match(a.last('error').message, /at a table already/);
    h.on(b, { t: 'hall-table-sit', id }, 'b');
    let tb = w.last('hall-table').table;
    assert.equal(tb.state, 'playing'); assert.deepEqual(tb.seats, [ha, hb]); assert.equal(tb.turn, 0);
    h.on(b, { t: 'hall-table-move', id, m: { i: 0 } }, 'b');
    assert.equal(b.last('error').message, 'It isn’t your turn.');
    for (const [who, i] of [[a, 0], [b, 3], [a, 1], [b, 4]]) h.on(who, { t: 'hall-table-move', id, m: { i } }, '');
    h.on(a, { t: 'hall-table-move', id, m: { i: 4 } }, 'a');
    assert.equal(a.last('error').message, 'That move isn’t allowed.');
    h.on(a, { t: 'hall-table-move', id, m: { i: 2 } }, 'a');
    tb = w.last('hall-table').table;
    assert.equal(tb.state, 'done'); assert.equal(tb.win, 0, 'the watcher saw a win it all');
    // Free again: a checkers game, and b walks out of it.
    t += 20000;
    h.on(a, { t: 'hall-table-new', g: 'checkers' }, 'a');
    const id2 = a.last('hall-table').table.id;
    h.on(b, { t: 'hall-table-sit', id: id2 }, 'b');
    h.on(b, { t: 'hall-table-stand', id: id2 }, 'b');
    tb = w.last('hall-table').table;
    assert.equal(tb.win, 0); assert.equal(tb.why, 'left');
    // Chinese checkers for three: someone runs out of time and the other two carry on.
    t += TABLES.doneMs + 1; h.tick();
    assert.equal(h.tables.size, 0, 'finished games are cleared away');
    h.on(a, { t: 'hall-table-new', g: 'chinese', n: 3 }, 'a');
    const id3 = a.last('hall-table').table.id;
    h.on(b, { t: 'hall-table-sit', id: id3 }, 'b'); h.on(w, { t: 'hall-table-sit', id: id3 }, 'watcher');
    tb = w.last('hall-table').table;
    assert.equal(tb.state, 'playing'); assert.equal(Object.keys(tb.board.cells).length, 30);
    t += TABLES.turnMs + 1; h.tick();
    tb = w.last('hall-table').table;
    assert.deepEqual(tb.out, [0]); assert.equal(tb.turn, 1); assert.equal(tb.state, 'playing');
    assert.equal(Object.keys(tb.board.cells).length, 20, 'their pieces leave the board');
    h.leave(b);
    tb = w.last('hall-table').table;
    assert.equal(tb.state, 'done'); assert.equal(tb.win, 2);
});

test('rematch: a finished table plays again once every player asks (someone else goes first); rock paper scissors too', () => {
    let t = 1000;
    const h = new Hall({ send: (c, o) => c.ws.send(JSON.stringify(o)), now: () => t });
    h.stop();
    const [a, b, w] = [conn(), conn(), conn()];
    h.on(a, { t: 'hall-join' }, 'a'); h.on(b, { t: 'hall-join' }, 'b'); h.on(w, { t: 'hall-join' }, 'watcher');
    const ha = a.last('hall-welcome').you, hb = b.last('hall-welcome').you;
    h.on(a, { t: 'hall-table-new', g: 'ttt' }, 'a');
    const id = w.last('hall-table').table.id;
    h.on(b, { t: 'hall-table-sit', id }, 'b');
    for (const [who, i] of [[a, 0], [b, 3], [a, 1], [b, 4], [a, 2]]) h.on(who, { t: 'hall-table-move', id, m: { i } }, '');
    assert.equal(w.last('hall-table').table.state, 'done');
    h.on(w, { t: 'hall-table-again', id }, 'watcher');
    assert.deepEqual(w.last('hall-table').table.again, [], 'only the players');
    h.on(b, { t: 'hall-table-again', id }, 'b');
    let tb = w.last('hall-table').table;
    assert.equal(tb.state, 'done'); assert.deepEqual(tb.again, [1]);
    h.on(a, { t: 'hall-table-again', id }, 'a');
    tb = w.last('hall-table').table;
    assert.equal(tb.state, 'playing'); assert.equal(tb.id, id);
    assert.deepEqual(tb.seats, [hb, ha], 'turned one along: b goes first this time');
    assert.deepEqual(tb.board.cells, Array(9).fill(-1));
    // Rock paper scissors: both ask, and it's straight to picking.
    h.on(a, { t: 'hall-rps', to: hb }, 'a');
    const g = w.last('hall-rps');
    h.on(b, { t: 'hall-rps-answer', id: g.id, ok: true }, 'b');
    h.on(a, { t: 'hall-rps-pick', id: g.id, pick: 'rock' }, 'a'); h.on(b, { t: 'hall-rps-pick', id: g.id, pick: 'paper' }, 'b');
    assert.equal(w.last('hall-rps').state, 'done');
    h.on(a, { t: 'hall-rps-again', id: g.id }, 'a');
    assert.deepEqual(w.last('hall-rps-again'), { t: 'hall-rps-again', id: g.id, h: ha });
    h.on(b, { t: 'hall-rps-again', id: g.id }, 'b');
    const g2 = w.last('hall-rps');
    assert.notEqual(g2.id, g.id); assert.equal(g2.state, 'picking'); assert.deepEqual([g2.a, g2.b], [ha, hb]);
    // Too late for a rematch once it's been a while.
    h.on(a, { t: 'hall-rps-pick', id: g2.id, pick: 'rock' }, 'a'); h.on(b, { t: 'hall-rps-pick', id: g2.id, pick: 'rock' }, 'b');
    t += 21000; h.tick();
    h.on(a, { t: 'hall-rps-again', id: g2.id }, 'a');
    assert.equal(w.last('hall-rps-again').id, g.id, 'nothing new');
});
