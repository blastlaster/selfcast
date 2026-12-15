// Chat commands (engine/chat-commands.js): who a message mentions.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mentionedAway } from '../engine/chat-commands.js';

test('mentioning someone away: by name, with or without @, whole names only, any case', () => {
    const ppl = [{ name: 'Bob', afk: { why: '' } }, { name: 'Anonymous#0881', afk: { why: 'x' } }, { name: 'Sam', afk: null }];
    assert.deepEqual(mentionedAway('hey @bob!', ppl).map(p => p.name), ['Bob']);
    assert.deepEqual(mentionedAway('bobby is here', ppl), []);
    assert.deepEqual(mentionedAway('anonymous#0881 u there', ppl).map(p => p.name), ['Anonymous#0881']);
    assert.deepEqual(mentionedAway('sam?', ppl), [], 'not away');
});

import { roll, rollCheer, fortune, FORTUNES } from '../engine/chat-commands.js';

test('/roll: an 8-digit number by default, 1–max or a range; nonsense refused', () => {
    assert.equal(roll('', () => 0).shown, '00000000');
    assert.equal(roll('', () => 0.9999999999).shown, '99999999');
    assert.equal(roll('20', () => 0).n, 1);
    assert.equal(roll('20', () => 0.9999).n, 20);
    assert.equal(roll('5-10', () => 0).n, 5);
    assert.equal(roll('10-5', () => 0.9999).n, 10);
    assert.equal(roll('banana'), null);
    assert.equal(roll('0'), null);
});

test('/roll cheers: repeats at the end, all the same, straights, palindromes and the famous ones', () => {
    assert.match(rollCheer('12345677'), /DUBS/);
    assert.match(rollCheer('48211777'), /TRIPS/);
    assert.match(rollCheer('31209999'), /QUADS/);
    assert.match(rollCheer('20011111'), /QUINTS/);
    assert.match(rollCheer('55555555'), /ALL FIVES/);
    assert.match(rollCheer('90812345'), /5-digit STRAIGHT/);
    assert.match(rollCheer('43219876'), /STRAIGHT/);
    assert.match(rollCheer('12344321'), /PALINDROME/);
    assert.match(rollCheer('00001337'), /L33T/);
    assert.match(rollCheer('12345420'), /blaze/);
    assert.match(rollCheer('10293869'), /nice/);
    assert.equal(rollCheer('48213907'), '');
    assert.equal(rollCheer('7'), '');
});

test('/fortune: one of the old fortunes, with its colour', () => {
    const f = fortune(() => 0.999);
    assert.equal(f.text, FORTUNES[FORTUNES.length - 1][0]);
    assert.match(f.tint, /^#[0-9a-f]{6}$/);
});
