/* =============================================================
   ASK — questions in a terminal, for `selfcast setup`.
   Works the same when answers are piped in (tests, scripts):
   each answer is one line. Secrets are typed without echo.
   ============================================================= */

import readline from 'node:readline';
import { Writable } from 'node:stream';

let muted = false;
let rl = null, closed = false;
const lines = [], waiters = [];

// Typed characters echo through here; muted while a secret is typed.
const echo = new Writable({ write(chunk, enc, cb) { if (!muted) process.stdout.write(chunk, enc); cb(); } });

function open() {
    if (rl) return;
    // No history: the up arrow would bring back a password typed a question earlier, in plain sight.
    rl = readline.createInterface({ input: process.stdin, output: echo, terminal: !!process.stdin.isTTY, historySize: 0 });
    rl.setPrompt('');
    rl.on('line', (l) => (waiters.length ? waiters.shift()(l) : lines.push(l)));
    rl.on('close', () => { closed = true; while (waiters.length) waiters.shift()(null); });
    // Ctrl+C: leave cleanly, nothing half-written is kept by the questions themselves.
    rl.on('SIGINT', () => { process.stdout.write('\n  Stopped. Nothing was changed after this point.\n'); process.exit(130); });
}

export function close() { if (rl) rl.close(); rl = null; }

async function line(prompt, secret = false) {
    open();
    process.stdout.write(prompt);
    muted = secret && !!process.stdin.isTTY;
    const l = lines.length ? lines.shift() : closed ? null : await new Promise((r) => waiters.push(r));
    muted = false;
    if (secret && process.stdin.isTTY) process.stdout.write('\n');
    if (l === null) throw new Error('No more answers (input ended).');
    return l.trim();
}

const tty = !!process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code, s) => (tty ? `\x1b[${code}m${s}\x1b[0m` : s);
export const say = (s = '') => process.stdout.write(s + '\n');
export const title = (s) => say('\n' + paint(1, s));
export const hint = (s) => say(paint(2, s));
export const warn = (s) => say(paint(33, s));

/** A free answer. `check(a)` returns an error message, or nothing when the answer will do. */
export async function ask(q, { def = '', check } = {}) {
    for (;;) {
        const a = (await line(`  ${q}${def ? ` [${def}]` : ''}: `)) || def;
        const bad = check ? check(a) : (a ? '' : 'An answer, please.');
        if (!bad) return a;
        warn('  ' + bad);
    }
}

/** One of `options` ([{ key, label, hint? }]); returns the key. Enter takes the default (the first unless `def`). */
export async function choose(q, options, def = options[0].key) {
    if (q) say(`  ${q}`);
    options.forEach((o, i) => {
        say(`    ${i + 1}) ${o.label}${o.key === def ? '  (default)' : ''}`);
        if (o.hint) hint(`       ${o.hint}`);
    });
    for (;;) {
        const a = await line('  Choose a number: ');
        if (!a) return def;
        const o = options[Number(a) - 1] || options.find((x) => x.key === a);
        if (o) return o.key;
        warn(`  A number from 1 to ${options.length}, please.`);
    }
}

export async function yes(q, def = true) {
    for (;;) {
        const a = (await line(`  ${q} ${def ? '[Y/n]' : '[y/N]'}: `)).toLowerCase();
        if (!a) return def;
        if (/^y(es)?$/.test(a)) return true;
        if (/^no?$/.test(a)) return false;
    }
}

/** A secret, typed twice when `twice`. Never echoed, never logged. */
export async function secret(q, { min = 1, twice = false } = {}) {
    for (;;) {
        const a = await line(`  ${q}: `, true);
        if (a.length < min) { warn(`  At least ${min} characters, please.`); continue; }
        if (twice && (await line('  Once more, to be sure: ', true)) !== a) { warn('  Those two didn\'t match. Again:'); continue; }
        return a;
    }
}
