// The Hall (engine/hall.js): joining, the cap, walking in batches, emotes, looks, leaving.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Hall, holdable, cleanLook, LOOK, roomDelay, NICE, SPRINT, WALK } from '../engine/hall.js';

function conn() {
    const c = { got: [], ws: { readyState: 1, send(s) { c.got.push(JSON.parse(s)); } } };
    c.last = (t) => [...c.got].reverse().find(m => m.t === t);
    return c;
}
function hall(opts = {}) {
    let t = 1000;
    const h = new Hall({ send: (c, o) => c.ws.send(JSON.stringify(o)), now: () => t, ...opts });
    h.stop();                               // tick by hand
    return { h, add: (ms) => { t += ms; } };
}

test('joining: a name is needed, everyone hears about you, and you get the room', () => {
    const { h } = hall();
    const a = conn(), b = conn();
    h.on(a, { t: 'hall-join', look: {} }, '');
    assert.equal(a.last('error').message, 'Pick a name first.');
    h.on(a, { t: 'hall-join', look: { skin: 2, hair: 99 } }, 'anon');
    const w = a.last('hall-welcome');
    assert.equal(w.people.length, 1);
    assert.deepEqual(w.people[0].l, { ...cleanLook({}), skin: 2 });           // out-of-range parts become 0
    h.on(b, { t: 'hall-join' }, 'bury');
    assert.equal(a.last('hall-add').p.n, 'bury');
    assert.equal(b.last('hall-welcome').people.length, 2);
    assert.equal(h.count, 2);
});

test('the cap and the studio switch turn people away', () => {
    let open = true;
    const { h } = hall({ cap: () => 2, open: () => open });
    const [a, b, c] = [conn(), conn(), conn()];
    h.on(a, { t: 'hall-join' }, 'a'); h.on(b, { t: 'hall-join' }, 'b'); h.on(c, { t: 'hall-join' }, 'c');
    assert.match(c.last('hall-closed').reason, /full/);
    h.closeAll('closed for now');
    assert.equal(a.last('hall-closed').reason, 'closed for now');
    assert.equal(h.count, 0);
    open = false;
    h.on(a, { t: 'hall-join' }, 'a');
    assert.match(a.last('hall-closed').reason, /closed/);
});

test('walking goes out in one batch, only when someone moved, and is limited per person', () => {
    const { h, add } = hall();
    const a = conn(), b = conn();
    h.on(a, { t: 'hall-join' }, 'a'); h.on(b, { t: 'hall-join' }, 'b');
    const ha = a.last('hall-welcome').you;
    b.got.length = 0;
    h.tick();
    assert.equal(b.got.length, 0, 'nothing moved, nothing sent');
    for (let i = 0; i < 20; i++) h.on(a, { t: 'hall-go', x: i * 10, y: 5000 }, 'a');
    h.tick();
    const at = b.last('hall-at').at;
    assert.deepEqual(at[ha].slice(0, 2), [110, 1000], 'the 12th move a second is the last one taken; coordinates are clamped');
    add(1100);
    h.on(a, { t: 'hall-go', x: 500, y: 500 }, 'a');
    h.tick();
    assert.deepEqual(b.last('hall-at').at[ha].slice(0, 2), [500, 500]);
});

test('the newer dances go out like the rest: the robot, the worm, breakdance, the moonwalk, the dab', () => {
    const { h, add } = hall();
    const a = conn(), b = conn();
    h.on(a, { t: 'hall-join' }, 'a'); h.on(b, { t: 'hall-join' }, 'b');
    for (const e of ['robot', 'worm', 'breakdance', 'moonwalk', 'dab', 'sleep', '67', 'egyptian']) {
        add(1000);
        h.on(a, { t: 'hall-emote', e }, 'a');
        assert.equal(b.last('hall-emote').e, e);
    }
});

test('a busy engine batches less often and drops emotes and looks', () => {
    let busy = false;
    const { h, add } = hall({ busy: () => busy });
    const a = conn(), b = conn();
    h.on(a, { t: 'hall-join' }, 'a'); h.on(b, { t: 'hall-join' }, 'b');
    h.on(a, { t: 'hall-emote', e: 'dance' }, 'a');
    assert.equal(b.last('hall-emote').e, 'dance');
    h.on(a, { t: 'hall-emote', e: 'nope' }, 'a');
    assert.equal(b.got.filter(m => m.t === 'hall-emote').length, 1, 'too soon after the last one');
    add(1000);
    h.on(a, { t: 'hall-emote', e: 'nope' }, 'a');
    assert.equal(b.last('hall-emote').e, '', 'an unknown emote just stops the current one');
    busy = true;
    add(1000);
    h.on(a, { t: 'hall-emote', e: 'wave' }, 'a');
    h.on(a, { t: 'hall-look', look: { shirt: 3 } }, 'a');
    assert.equal(b.last('hall-emote').e, '');
    assert.equal(b.last('hall-look'), undefined);
    h.on(a, { t: 'hall-go', x: 1, y: 1 }, 'a'); h.tick();
    const n = b.got.filter(m => m.t === 'hall-at').length;
    h.on(a, { t: 'hall-go', x: 2, y: 2 }, 'a'); add(300); h.tick();
    assert.equal(b.got.filter(m => m.t === 'hall-at').length, n, 'held back while busy');
    add(800); h.tick();
    assert.equal(b.got.filter(m => m.t === 'hall-at').length, n + 1);
});

test('leaving, renaming and the stage', () => {
    const { h } = hall();
    const a = conn(), b = conn();
    h.on(a, { t: 'hall-join' }, 'a'); h.on(b, { t: 'hall-join' }, 'b');
    const ha = a.last('hall-welcome').you;
    assert.equal(h.idOf(a), ha);
    h.renamed(a, 'night owl');
    assert.deepEqual(b.last('hall-name'), { t: 'hall-name', h: ha, n: 'night owl', c: '' });
    h.setAir({ live: true, talking: true, music: false });
    assert.equal(b.last('hall-air').talking, true);
    const n = b.got.length;
    h.setAir({ live: true, talking: true, music: false });
    assert.equal(b.got.length, n, 'no change, nothing sent');
    h.leave(a);
    assert.equal(b.last('hall-del').h, ha);
    assert.equal(h.idOf(a), '');
    assert.equal(Object.keys(LOOK).length, 10);
});

test('kick and ban: out now, kept out by address (not name), lifted on request, kept across restarts', () => {
    let saved = null;
    const { h, add } = hall({ saveBans: (b) => { saved = JSON.parse(JSON.stringify(b)); } });
    const a = conn(), b = conn();
    a.addr = 'addrA'; b.addr = 'addrB';
    h.on(a, { t: 'hall-join' }, 'troll'); h.on(b, { t: 'hall-join' }, 'b');
    const ha = a.last('hall-welcome').you;
    assert.equal(h.kick(ha), 'troll');
    assert.match(a.last('hall-closed').reason, /leave/);
    assert.equal(b.last('hall-del').h, ha);
    const again = conn(); again.addr = 'addrA';
    h.on(again, { t: 'hall-join' }, 'new name');
    assert.match(again.last('hall-closed').reason, /can’t come in/);
    add(6 * 60e3);
    h.on(again, { t: 'hall-join' }, 'new name');
    assert.ok(again.last('hall-welcome'), 'a kick lasts a few minutes');
    assert.equal(h.ban(again.last('hall-welcome').you, 24), 'new name');
    assert.equal(h.banList().length, 1);
    assert.equal(saved.length, 1);
    // A restart: the saved bans come back.
    const { h: h2 } = hall({ bans: saved, now: () => 1000 + 6 * 60e3 + 60e3 });
    const c = conn(); c.addr = 'addrA';
    h2.on(c, { t: 'hall-join' }, 'x');
    assert.match(c.last('hall-closed').reason, /can’t come in/);
    h2.unban(h2.banList()[0].a);
    h2.on(c, { t: 'hall-join' }, 'x');
    assert.ok(c.last('hall-welcome'));
    assert.equal(h.kick('nobody'), '');
});

test('rock paper scissors: the room sees it all, picks stay secret until both are in, and it times out', () => {
    const { h, add } = hall();
    const [a, b, w] = [conn(), conn(), conn()];
    h.on(a, { t: 'hall-join' }, 'a'); h.on(b, { t: 'hall-join' }, 'b'); h.on(w, { t: 'hall-join' }, 'watcher');
    const ha = a.last('hall-welcome').you, hb = b.last('hall-welcome').you;
    h.on(a, { t: 'hall-rps', to: ha }, 'a');
    assert.equal(w.last('hall-rps'), undefined, 'not yourself');
    h.on(a, { t: 'hall-rps', to: hb }, 'a');
    const asked = w.last('hall-rps');
    assert.deepEqual([asked.a, asked.b, asked.state], [ha, hb, 'asked'], 'the watcher sees the challenge');
    h.on(w, { t: 'hall-rps', to: hb }, 'watcher');
    assert.match(w.last('error').message, /already playing/);
    h.on(a, { t: 'hall-rps-answer', id: asked.id, ok: true }, 'a');
    assert.equal(w.last('hall-rps').state, 'asked', 'only the one challenged can accept');
    h.on(b, { t: 'hall-rps-answer', id: asked.id, ok: true }, 'b');
    assert.equal(w.last('hall-rps').state, 'picking');
    const n = w.got.length;
    h.on(a, { t: 'hall-rps-pick', id: asked.id, pick: 'rock' }, 'a');
    assert.equal(w.got.length, n, 'nothing about a pick goes out until both are in');
    h.on(a, { t: 'hall-rps-pick', id: asked.id, pick: 'paper' }, 'a');
    h.on(b, { t: 'hall-rps-pick', id: asked.id, pick: 'scissors' }, 'b');
    const done = w.last('hall-rps');
    assert.equal(done.state, 'done');
    assert.deepEqual(done.picks, { [ha]: 'rock', [hb]: 'scissors' }, 'the first pick sticks');
    assert.equal(done.win, ha, 'rock beats scissors');
    // A draw, after the pause between challenges.
    h.on(b, { t: 'hall-rps', to: ha }, 'b');
    const g2 = w.last('hall-rps');
    h.on(a, { t: 'hall-rps-answer', id: g2.id, ok: true }, 'a');
    h.on(a, { t: 'hall-rps-pick', id: g2.id, pick: 'paper' }, 'a');
    h.on(b, { t: 'hall-rps-pick', id: g2.id, pick: 'paper' }, 'b');
    assert.equal(w.last('hall-rps').win, '');
    // Too soon to challenge again; then nobody answers; then someone leaves mid-game.
    h.on(a, { t: 'hall-rps', to: hb }, 'a');
    assert.match(a.last('error').message, /few seconds/);
    add(9000);
    h.on(a, { t: 'hall-rps', to: hb }, 'a');
    add(21000); h.tick();
    assert.equal(w.last('hall-rps').state, 'expired');
    add(9000);
    h.on(a, { t: 'hall-rps', to: hb }, 'a');
    h.leave(b);
    assert.equal(w.last('hall-rps').state, 'gone');
    assert.equal(h.games.size, 0);
});

test('new looks and poses are accepted; unknown ones are not', () => {
    assert.deepEqual(cleanLook({ top: 5, face: 4, extra: 10 }), { skin: 0, hair: 0, hairColor: 0, shirt: 0, pants: 0, extra: 10, top: 5, face: 4, back: 0, ride: 0 });
    assert.equal(cleanLook({ extra: 11 }).extra, 11);                 // the secret burger
    assert.equal(cleanLook({ extra: 16, back: 6 }).extra, 16);        // earned ones (nice and ebil points)
    assert.equal(cleanLook({ extra: 17 }).extra, 0);
    assert.equal(cleanLook({ back: 7 }).back, 0);
    assert.equal(cleanLook({ ride: 1 }).ride, 1);                     // the UFO (5 abductions)
    assert.equal(cleanLook({ ride: 2 }).ride, 0);
    assert.equal(cleanLook({ face: 5 }).face, 5);                       // glowing eyes (666 nice points)
    assert.equal(cleanLook({ face: 6 }).face, 0);
    const { h } = hall();
    const a = conn(), b = conn();
    h.on(a, { t: 'hall-join' }, 'a'); h.on(b, { t: 'hall-join' }, 'b');
    h.on(a, { t: 'hall-emote', e: 'headbang' }, 'a');
    assert.equal(b.last('hall-emote').e, 'headbang');
});

test('holding things: any one emoji or a station emote, never words', () => {
    for (const o of ['🔪', '™️', '7️⃣', '🇬🇧', '👍🏽', '👨‍👩‍👧', '🫠']) assert.equal(holdable(o), o, o);
    for (const o of ['', 'hi', '7', '😀😀', ' 🔪', '<b>', ':nicedance:', null, {}, '🔪'.repeat(20)]) assert.equal(holdable(o), '', JSON.stringify(o));
    const known = (k) => k === 'nicedance';
    assert.equal(holdable(':nicedance:', known), ':nicedance:');
    assert.equal(holdable(':nope:', known), '');
    assert.equal(holdable(':Nice Dance:', () => true), '', 'emote names as the engine keeps them');
    const { h, add } = hall({ emote: known });
    const a = conn(), b = conn();
    h.on(a, { t: 'hall-join' }, 'a'); h.on(b, { t: 'hall-join' }, 'b');
    h.on(a, { t: 'hall-hold', o: ':nicedance:' }, 'a');
    assert.equal(b.last('hall-hold').o, ':nicedance:');
    add(1000);
    h.on(a, { t: 'hall-hold', o: '™️' }, 'a');
    assert.equal(b.last('hall-hold').o, '™️');
});

test('holding things: from the picker, everyone sees it, newcomers too, and it can be dropped', () => {
    const { h, add } = hall();
    const a = conn(), b = conn();
    h.on(a, { t: 'hall-join' }, 'a'); h.on(b, { t: 'hall-join' }, 'b');
    const ha = a.last('hall-welcome').you;
    h.on(a, { t: 'hall-hold', o: '🔪' }, 'a');
    assert.deepEqual(b.last('hall-hold'), { t: 'hall-hold', h: ha, o: '🔪' });
    add(1000);
    h.on(a, { t: 'hall-hold', o: 'slur in a box' }, 'a');
    assert.equal(b.last('hall-hold').o, '', 'anything that isn’t an emoji just empties the hand');
    add(1000);
    h.on(a, { t: 'hall-hold', o: '🐟' }, 'a');
    const c = conn();
    h.on(c, { t: 'hall-join' }, 'c');
    assert.equal(c.last('hall-welcome').people.find(p => p.h === ha).o, '🐟');
});

test('name colours: newcomers see them, and a change goes to everyone', () => {
    const { h } = hall();
    const a = conn(), b = conn();
    a.color = '#5aa0ff';
    h.on(a, { t: 'hall-join' }, 'a'); h.on(b, { t: 'hall-join' }, 'b');
    const ha = a.last('hall-welcome').you;
    assert.equal(b.last('hall-welcome').people.find(p => p.h === ha).c, '#5aa0ff');
    h.renamed(a, 'a', '#ff7ccc');
    assert.deepEqual(b.last('hall-name'), { t: 'hall-name', h: ha, n: 'a', c: '#ff7ccc' });
});

test('feelings, jumps and dashes reach the room; poses carry on while walking', () => {
    const { h, add } = hall();
    const a = conn(), b = conn();
    h.on(a, { t: 'hall-join' }, 'a'); h.on(b, { t: 'hall-join' }, 'b');
    const ha = a.last('hall-welcome').you;
    h.on(a, { t: 'hall-mood', f: 'love' }, 'a');
    assert.deepEqual(b.last('hall-mood'), { t: 'hall-mood', h: ha, f: 'love' });
    add(1000);
    h.on(a, { t: 'hall-mood', f: 'weird' }, 'a');
    assert.equal(b.last('hall-mood').f, '', 'only feelings from the list');
    h.on(a, { t: 'hall-act', a: 'jump' }, 'a');
    assert.deepEqual(b.last('hall-act'), { t: 'hall-act', h: ha, a: 'jump' });
    assert.equal(a.last('hall-act'), undefined, 'the jumper already shows their own jump');
    for (let i = 0; i < 5; i++) h.on(a, { t: 'hall-act', a: 'dash' }, 'a');
    assert.equal(b.got.filter(m => m.t === 'hall-act').length, 3, 'a few a second at most');
    add(1000);
    h.on(a, { t: 'hall-emote', e: 'dance' }, 'a');
    h.on(a, { t: 'hall-go', x: 100, y: 100 }, 'a');
    const c = conn();
    h.on(c, { t: 'hall-join' }, 'c');
    const seen = c.last('hall-welcome').people.find(p => p.h === ha);
    assert.equal(seen.e, 'dance', 'still dancing after walking');
    assert.equal(seen.f, '');
});

test('a snowball can be teched (dodged): once, by whoever it was thrown at, soon after it was thrown', () => {
    const { h, add } = hall();
    const a = conn(), b = conn(), c = conn();
    h.on(a, { t: 'hall-join' }, 'a'); h.on(b, { t: 'hall-join' }, 'b'); h.on(c, { t: 'hall-join' }, 'c');
    const ha = a.last('hall-welcome').you, hb = b.last('hall-welcome').you;
    // Nothing thrown at them: nothing to tech.
    h.on(b, { t: 'hall-tech' }, 'b');
    assert.equal(c.last('hall-tech'), undefined);
    h.on(a, { t: 'hall-hit', to: hb, k: 'snowball' }, 'a');
    add(300);
    h.on(c, { t: 'hall-tech' }, 'c');                              // not theirs
    assert.equal(a.last('hall-tech'), undefined);
    h.on(b, { t: 'hall-tech' }, 'b');
    assert.deepEqual(c.last('hall-tech'), { t: 'hall-tech', h: hb, a: ha });
    const n = c.got.length;
    h.on(b, { t: 'hall-tech' }, 'b');                              // once per snowball
    assert.equal(c.got.length, n);
    // Too late: long after the throw.
    add(1600);
    h.on(a, { t: 'hall-hit', to: hb, k: 'snowball' }, 'a');
    add(2000);
    h.on(b, { t: 'hall-tech' }, 'b');
    assert.equal(c.got.length, n + 1, 'just the second snowball, no tech');
});

test('bonk, fish slap and snowball: up close (not snowballs), a pause between, and anyone can opt out', () => {
    const { h, add } = hall();
    const a = conn(), b = conn();
    h.on(a, { t: 'hall-join' }, 'a'); h.on(b, { t: 'hall-join' }, 'b');
    const ha = a.last('hall-welcome').you, hb = b.last('hall-welcome').you;
    h.on(a, { t: 'hall-go', x: 100, y: 500 }, 'a'); h.on(b, { t: 'hall-go', x: 900, y: 500 }, 'b');
    for (const p of h.people.values()) h.jump(p);       // (there already, not still walking from the door)
    h.on(a, { t: 'hall-hit', to: hb, k: 'bonk' }, 'a');
    assert.equal(a.last('error').message, 'Get closer first.');
    h.on(a, { t: 'hall-hit', to: hb, k: 'snowball' }, 'a');
    assert.deepEqual(b.last('hall-hit'), { t: 'hall-hit', a: ha, b: hb, k: 'snowball' });
    h.on(b, { t: 'hall-go', x: 150, y: 520 }, 'b');
    const n = b.got.length;
    h.on(a, { t: 'hall-hit', to: hb, k: 'slap' }, 'a');
    assert.equal(b.got.length, n, 'too soon after the last one (and b is still on the way over)');
    add(3500);                                          // b has walked over by now
    h.on(a, { t: 'hall-hit', to: hb, k: 'slap' }, 'a');
    assert.equal(b.last('hall-hit').k, 'slap');
    h.on(a, { t: 'hall-hit', to: hb, k: 'punch' }, 'a');
    assert.equal(b.last('hall-hit').k, 'slap', 'only the known ones');
    // b opts out: nobody can hit them, and they can't hit anyone.
    h.on(b, { t: 'hall-safe', on: true }, 'b');
    assert.deepEqual(a.last('hall-safe'), { t: 'hall-safe', h: hb, s: true });
    add(1600);
    h.on(a, { t: 'hall-hit', to: hb, k: 'bonk' }, 'a');
    assert.equal(a.last('error').message, 'b doesn’t want to be hit.');
    h.on(b, { t: 'hall-hit', to: ha, k: 'bonk' }, 'b');
    assert.match(b.last('error').message, /switched hitting off/);
    const c = conn();
    h.on(c, { t: 'hall-join', safe: true, glow: 'pink' }, 'c');
    const me = c.last('hall-welcome').people.find(p => p.n === 'c');
    assert.equal(me.s, true); assert.equal(me.g, 'pink');
});

test('glowsticks and stage effects: the mode, quiet while someone talks, and bursts', () => {
    const { h, add } = hall();
    const a = conn(), b = conn();
    h.on(a, { t: 'hall-join' }, 'a'); h.on(b, { t: 'hall-join' }, 'b');
    const ha = a.last('hall-welcome').you;
    h.on(a, { t: 'hall-glow', g: 'rainbow' }, 'a');
    assert.deepEqual(b.last('hall-glow'), { t: 'hall-glow', h: ha, g: 'rainbow' });
    add(900); h.on(a, { t: 'hall-glow', g: 'plaid' }, 'a');
    assert.equal(b.last('hall-glow').g, '', 'not a colour: put away');
    h.setAir({ music: true, fx: {} });
    assert.equal(b.last('hall-air').fx.level, 2, 'auto: a party when music plays');
    h.setAir({ music: true, talking: true, live: true, fx: { mode: 'rave' } });
    assert.equal(b.last('hall-air').fx.level, 1, 'someone talking: a glow at most');
    h.setAir({ music: true, fx: { mode: 'rave', lasers: false } });
    assert.equal(b.last('hall-air').fx.level, 3);
    assert.equal(b.last('hall-air').fx.on.lasers, false);
    // Bursts: listeners get fire and confetti, not too often; the studio gets them all.
    h.on(a, { t: 'hall-fx', k: 'fire' }, 'a');
    assert.deepEqual(b.last('hall-fx'), { t: 'hall-fx', k: 'fire', h: ha });
    h.on(b, { t: 'hall-fx', k: 'confetti' }, 'b');
    assert.match(b.last('error').message, /just did that/);
    add(7000);
    h.on(a, { t: 'hall-fx', k: 'fire' }, 'a');
    assert.match(a.last('error').message, /little while/);
    h.on(b, { t: 'hall-fx', k: 'lasers' }, 'b');
    assert.equal(b.last('hall-fx').k, 'fire', 'lasers are the studio’s');
    assert.equal(h.burst('lasers'), true);
    assert.deepEqual(a.last('hall-fx'), { t: 'hall-fx', k: 'lasers', h: '' });
    h.setAir({ music: true, fx: { mode: 'rave', crowd: false } });
    add(40000);
    h.on(a, { t: 'hall-fx', k: 'fire' }, 'a');
    assert.match(a.last('error').message, /host has the effects/);
});

test('a glowstick and an aura at once: only known kinds and colours, newcomers see both', () => {
    const { h, add } = hall();
    const a = conn(), b = conn();
    h.on(a, { t: 'hall-join', glow: 'cyan', aura: 'super:rainbow' }, 'a');
    h.on(b, { t: 'hall-join' }, 'b');
    const ha = a.last('hall-welcome').you;
    const seen = b.last('hall-welcome').people.find(p => p.h === ha);
    assert.equal(seen.g, 'cyan'); assert.equal(seen.a, 'super:rainbow');
    add(900); h.on(a, { t: 'hall-aura', a: 'ultra' }, 'a');
    assert.deepEqual(b.last('hall-aura'), { t: 'hall-aura', h: ha, a: 'ultra' });
    add(900); h.on(a, { t: 'hall-aura', a: 'kamehameha' }, 'a');
    assert.equal(b.last('hall-aura').a, '', 'not a kind: off');
    add(900); h.on(a, { t: 'hall-aura', a: 'glow:plaid' }, 'a');
    assert.equal(b.last('hall-aura').a, '', 'not a colour: off');
    const c = conn();
    h.on(c, { t: 'hall-join', glow: 'aura:charge:pink' }, 'c');                    // an older page's way of saying it
    assert.equal(c.last('hall-welcome').people.find(p => p.n === 'c').a, 'charge:pink');
    assert.equal(c.last('hall-welcome').people.find(p => p.n === 'c').g, '');
});

test('room delay: kept to 0–30 s in half seconds, and sent with the stage', () => {
    assert.equal(roomDelay(undefined), 0);
    assert.equal(roomDelay('4.3'), 4.5);
    assert.equal(roomDelay(-2), 0);
    assert.equal(roomDelay(99), 30);
    const { h } = hall();
    const a = conn();
    h.on(a, { t: 'hall-join', look: {} }, 'listener');
    h.setAir({ live: true, delay: 6 });
    assert.equal(a.last('hall-air').delay, 6);
    assert.equal(a.last('hall-welcome').air.delay, 0, 'joined before the delay was set');
});

test('lag compensation: the engine knows where people are on their walk, and a hit counts where the swinger saw them (if believable)', () => {
    const { h, add } = hall();
    const a = conn(), b = conn();
    h.on(a, { t: 'hall-join' }, 'a'); h.on(b, { t: 'hall-join' }, 'b');
    const hb = b.last('hall-welcome').you;
    const pa = [...h.people.values()].find(p => p.n === 'a'), pb = [...h.people.values()].find(p => p.n === 'b');
    Object.assign(pa, { x: 100, y: 500 }); Object.assign(pb, { x: 160, y: 500 });
    // b walks off to the far side: on the way, not there at once.
    h.on(b, { t: 'hall-go', x: 900, y: 500 }, 'b');
    assert.equal(Math.round(h.posAt(pb, h.now()).x), 160);
    add(1000);
    const w = h.posAt(pb, h.now()).x;
    assert.ok(w > 350 && w < 450, 'about a second along: ' + w);
    // a's screen still had b next to them (the message took a moment): it counts.
    h.on(a, { t: 'hall-hit', to: hb, k: 'bonk', ax: 100, ay: 500, bx: 190, by: 500 }, 'a');
    assert.equal(b.last('hall-hit').k, 'bonk');
    // Claiming b was right there when b has been far away all along: not believed.
    add(3000);
    h.on(a, { t: 'hall-hit', to: hb, k: 'slap', ax: 100, ay: 500, bx: 130, by: 500 }, 'a');
    assert.equal(a.last('error').message, 'Get closer first.');
});

test('people in a game have their moves sent straight away (everyone else with the usual batch)', () => {
    const { h } = hall();
    const [a, b, c] = [conn(), conn(), conn()];
    h.on(a, { t: 'hall-join', v: 3 }, 'a'); h.on(b, { t: 'hall-join', v: 3 }, 'b'); h.on(c, { t: 'hall-join', v: 3 }, 'c');
    const hb = b.last('hall-welcome').you, hc = c.last('hall-welcome').you;
    h.on(a, { t: 'hall-duel', to: hb }, 'a');
    h.on(b, { t: 'hall-duel-answer', id: b.last('hall-duel').id, ok: true }, 'b');
    h.duels.d.forEach(d => { d.state = 'fighting'; });
    h.on(b, { t: 'hall-go', x: 400, y: 600 }, 'b');
    h.on(c, { t: 'hall-go', x: 700, y: 600 }, 'c');
    a.got.length = 0;
    h.gameTick();
    const at = a.last('hall-at').at;
    assert.deepEqual(at[hb].slice(0, 2), [400, 600]);
    assert.equal(at[hc], undefined, 'c waits for the usual batch');
    h.tick();
    assert.deepEqual(a.last('hall-at').at[hc].slice(0, 2), [700, 600]);
});

test('giving what you hold: up close, it changes hands, and a nice point once per person every few minutes', () => {
    const { h, add } = hall();
    const a = conn(), b = conn();
    h.on(a, { t: 'hall-join', look: {} }, 'giver');
    h.on(b, { t: 'hall-join', look: {} }, 'taker');
    const ha = a.last('hall-welcome').you, hb = b.last('hall-welcome').you;
    const pa = h.byId(ha), pb = h.byId(hb);
    pa.x = 500; pa.y = 500; pb.x = 560; pb.y = 520; h.jump(pa); h.jump(pb);
    h.on(a, { t: 'hall-give', to: hb }, 'giver');
    assert.equal(b.last('hall-give'), undefined, 'nothing in their hands, nothing to give');
    add(1000); h.on(a, { t: 'hall-hold', o: '💩' }, 'giver');
    h.on(a, { t: 'hall-give', to: hb }, 'giver');
    assert.deepEqual(b.last('hall-give'), { t: 'hall-give', a: ha, b: hb, o: '💩', nice: true });
    assert.equal(pa.o, ''); assert.equal(pb.o, '💩');
    // Straight back to the same person: it changes hands, but no second point for a while.
    add(NICE.everyMs); h.on(b, { t: 'hall-give', to: ha }, 'taker');
    add(NICE.everyMs); h.on(a, { t: 'hall-give', to: hb }, 'giver');
    assert.equal(b.last('hall-give').nice, false);
    add(NICE.againMs); h.on(b, { t: 'hall-give', to: ha }, 'taker');
    add(NICE.everyMs); h.on(a, { t: 'hall-give', to: hb }, 'giver');
    assert.equal(b.last('hall-give').nice, true);
    // Too far away: told to get closer.
    pb.x = 980; h.jump(pb);
    add(NICE.everyMs); h.on(b, { t: 'hall-give', to: ha }, 'taker');
    add(NICE.everyMs); h.on(b, { t: 'hall-hold', o: '🍕' }, 'taker');
    h.on(b, { t: 'hall-give', to: ha }, 'taker');
    assert.match(b.last('error').message, /Get closer/);
    assert.equal(cleanLook({}).extra, 0);
});

test('sprinting: faster where the engine has you, for a few seconds, then you need your breath back', () => {
    const { h, add } = hall();
    const a = conn();
    h.on(a, { t: 'hall-join', look: {} }, 'runner');
    const p = h.byId(a.last('hall-welcome').you);
    p.x = 0; p.y = 500; h.jump(p);
    h.on(a, { t: 'hall-go', x: 1000, y: 500, r: 1 }, 'runner');
    const t0 = h.now ? h.now() : 0;
    add(1000);
    const ran = h.posAt(p, t0 + 1000).x;
    assert.ok(Math.abs(ran * WALK.sx - WALK.px * SPRINT.mult) < 1, 'a second of sprinting: ' + ran);
    // Keep sprinting (back the other way just before the wall): out of breath after maxS, and walking pace from then.
    add(1400); h.on(a, { t: 'hall-go', x: 0, y: 500, r: 1 }, 'runner');
    assert.equal(p.run, true);
    add(1000); h.on(a, { t: 'hall-go', x: 1000, y: 500, r: 1 }, 'runner');
    assert.equal(p.run, false);
    assert.equal(p.tired, true);
    // Rested (not sprinting) long enough: can again.
    add(SPRINT.minS / SPRINT.regen * 1000 + 50); h.on(a, { t: 'hall-go', x: 10, y: 500, r: 1 }, 'runner');
    assert.equal(p.run, true);
});

test('where people are goes out with where they are heading, so rooms catch up instead of jumping them there', () => {
    const { h, add } = hall();
    const a = conn(), b = conn();
    h.on(a, { t: 'hall-join' }, 'a'); h.on(b, { t: 'hall-join' }, 'b');
    const ha = a.last('hall-welcome').you, p = h.byId(ha);
    p.x = 100; p.y = 500;
    h.on(a, { t: 'hall-go', x: 900, y: 500 }, 'a');
    add(1000);
    h.on(a, { t: 'hall-go', x: 900, y: 600 }, 'a');
    h.tick();
    const [x, y, run, nx, ny] = b.last('hall-at').at[ha];
    assert.deepEqual([x, y, run], [900, 600, 0]);
    assert.equal(ny, 500);
    assert.equal(nx, Math.round(100 + WALK.px / WALK.sx), 'a second along the first walk');
});
