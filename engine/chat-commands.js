/* =============================================================
   CHAT COMMANDS — a listener's chat line starting with /word is
   a command, not a message (engine/hub.js onChat asks here first).
   Replies only the one who typed it sees go out as a chat line of
   their own ({role: 'system', mine: true}, never saved).

     /nick name           your new name (the listener page keeps it: 'named' {nick: true})
     /afk [why]  /brb     away: a flag over you in the Hall, and anyone who mentions you hears so;
                          saying anything (or walking in the room) brings you back. Ten minutes idle in
                          the room does it too (engine/hub.js autoAway)
     /back                back
     /me does a thing     an action line ({me: true}: the apps show it in italics)
     /np                  what's playing (and who asked for it)
     /request             the request window (the apps open it themselves; older ones are told where it is)
     /who                 who's here, and who's in the Hall
     /ignore [name]       hide someone's lines from you (/unignore name); the listener page keeps the list ('ignore')
     /wave /dance …       an emote in the Hall
     /roll [max | a-b]    a random number, everyone sees it ({dice: true}); dubs, trips and the like get cheered
     /fortune             your fortune, the old way ({dice: true, tint})
     /help                these
   ============================================================= */

export const ROOM_EMOTES = ['wave', 'dance', 'jump', 'sit', 'cheer', 'clap', 'point', 'spin', 'headbang', 'sleep', 'robot', 'worm', 'breakdance', 'moonwalk', 'dab', '67', 'egyptian'];
export const COMMANDS = [
    ['/nick name', 'change your name'],
    ['/afk or /brb (why)', 'mark yourself away'],
    ['/back', 'you’re back (so does saying anything)'],
    ['/me does something', 'an action'],
    ['/np', 'what’s playing'],
    ['/request', 'the request window'],
    ['/who', 'who’s here'],
    ['/ignore name', 'hide their messages (/unignore name)'],
    ['/wave /dance /cheer…', 'emotes in the room'],
    ['/roll (max)', 'roll a number — check ’em'],
    ['/fortune', 'your fortune'],
    ['/help', 'this list']
];
export const NICK_EVERY_MS = 15000;
export const IGNORE_MAX = 50;

/* ---------- /fortune: the old imageboard fortunes, each in its colour ---------- */
export const FORTUNES = [
    ['Reply hazy, try again', '#f51c6a'], ['Excellent Luck', '#fd4d32'], ['Good Luck', '#e7890c'], ['Average Luck', '#bac200'],
    ['Bad Luck', '#7fec11'], ['Good news will come to you by mail', '#43fd3b'], ['（　´_ゝ`）ﾌｰﾝ', '#16f174'],
    ['ｷﾀ━━━━━━(ﾟ∀ﾟ)━━━━━━ !!!!', '#00cbb0'], ['You will meet a dark handsome stranger', '#0893e1'],
    ['Better not tell you now', '#2a56fb'], ['Outlook good', '#6023f8'], ['Very Bad Luck', '#9d05da'], ['Godly Luck', '#d302a7']
];
export function fortune(rand = Math.random) { const [text, tint] = FORTUNES[Math.floor(rand() * FORTUNES.length)]; return { text, tint }; }

/* ---------- /roll ---------- */
const REPEATS = ['', '', 'DUBS', 'TRIPS', 'QUADS', 'QUINTS', 'SEXTS', 'SEPTS', 'OCTS', 'NONS', 'DECS'];
const DIGIT_NAMES = ['ZEROES', 'ONES', 'TWOS', 'THREES', 'FOURS', 'FIVES', 'SIXES', 'SEVENS', 'EIGHTS', 'NINES'];
/** What's worth cheering in a roll (its digits as shown), or '' for nothing. The best one only. */
export function rollCheer(s) {
    s = String(s);
    let k = 1;
    while (k < s.length && s[s.length - 1 - k] === s[s.length - 1]) k++;
    if (s.length >= 3 && k === s.length) return 'ALL ' + DIGIT_NAMES[+s[0]] + '!!! 🤯';
    if (k >= 5) return (REPEATS[k] || k + ' IN A ROW') + '!!! 🤯';
    if (k === 4) return 'QUADS!! 🔥';
    // A straight at the end: 1234, 98765 (four or more, up or down).
    let up = 1, down = 1;
    for (let i = s.length - 1; i > 0 && +s[i] - +s[i - 1] === 1; i--) up++;
    for (let i = s.length - 1; i > 0 && +s[i - 1] - +s[i] === 1; i--) down++;
    const run = Math.max(up, down);
    if (run >= 5) return 'a ' + run + '-digit STRAIGHT!! 🃏';
    const specials = [['1337', 'L33T 😎'], ['80085', '( . Y . ) 😳'], ['8008', '( . Y . ) 😳'], ['777', 'JACKPOT 🎰'], ['666', 'the number of the beast 🤘'], ['420', 'blaze it 🌿']];
    if (k === 3) return 'TRIPS! 🎉';
    if (s.length >= 4 && s === [...s].reverse().join('')) return 'a PALINDROME! 🪞';
    if (run === 4) return 'a STRAIGHT! 🃏';
    for (const [end, cheer] of specials) if (s.endsWith(end)) return cheer;
    if (s.endsWith('69')) return 'nice 😏';
    if (k === 2) return 'DUBS! ✌️';
    return '';
}
/** A roll: /roll (an 8-digit number), /roll 20 (1–20), /roll 5-10. Returns { shown, cheer } or null for nonsense. */
export function roll(arg, rand = Math.random) {
    arg = String(arg || '').trim();
    let lo = 0, hi = 99999999, pad = 8;
    if (arg) {
        const m = /^(\d{1,12})(?:\s*-\s*(\d{1,12}))?$/.exec(arg);
        if (!m) return null;
        if (m[2] != null) { lo = +m[1]; hi = +m[2]; if (lo > hi) [lo, hi] = [hi, lo]; }
        else { lo = 1; hi = +m[1]; }
        if (hi < 1) return null;
        pad = 0;
    }
    const n = lo + Math.floor(rand() * (hi - lo + 1)), shown = String(n).padStart(pad, '0');
    return { n, shown, cheer: rollCheer(shown) };
}

/**
 * text: a cleaned chat line from a listener. Returns true when it was a command (handled here: don't post it).
 * hub: the Hub (tell, rename, setAfk, say, nowPlayingLine, whoLine, setIgnore, roomEmote).
 */
export function chatCommand(hub, c, text) {
    const m = /^\/([a-z0-9]+)(?:\s+([\s\S]*))?$/i.exec(text);       // (letters and digits: /67)
    if (!m) return false;                              // "/r/music", "/ ..." — just a message
    const cmd = m[1].toLowerCase(), arg = (m[2] || '').trim();
    const tell = (s) => hub.tell(c, s);
    if (ROOM_EMOTES.includes(cmd)) { if (!hub.roomEmote(c, cmd)) tell(`Walk into ${hub.roomName ? hub.roomName() : 'the room'} first, then /` + cmd + ' away.'); return true; }
    switch (cmd) {
        case 'nick': case 'name': {
            if (!arg) return tell('Type /nick and your new name.'), true;
            const now = Date.now();
            if (now - (c.nickAt || 0) < NICK_EVERY_MS) return tell('One name change every few seconds.'), true;
            const r = hub.rename(c, arg);
            if (r === 'same') tell(`You’re already ${c.name}.`);
            else if (!r) tell('That name won’t do — try another.');
            else c.nickAt = now;
            return true;
        }
        case 'afk': case 'brb': case 'away':
            hub.setAfk(c, { why: arg.slice(0, 60) || (cmd === 'brb' ? 'brb' : ''), at: Date.now() });
            tell('💤 You’re marked away' + (arg ? ': ' + arg.slice(0, 60) : '') + '. Say anything (or /back) when you’re back.');
            return true;
        case 'back':
            if (!c.afk) tell('You weren’t away.');
            else hub.setAfk(c, null);
            return true;
        case 'me':
            if (!arg) return tell('Type /me and what you’re doing — /me dances.'), true;
            hub.say(c, arg, { me: true });
            return true;
        case 'np': case 'nowplaying': case 'song':
            tell(hub.nowPlayingLine());
            return true;
        case 'request': case 'req': case 'r':        // (newer apps open their request window themselves)
            tell('🎵 Tap Request to ask for a song.');
            return true;
        case 'who': case 'users': case 'names':
            tell(hub.whoLine(c));
            return true;
        case 'ignore': case 'unignore': {
            const list = [...(c.ignore || [])];
            if (!arg) return tell(list.length ? '🙈 You’re ignoring: ' + list.join(', ') + '. /unignore name to see them again.' : 'You’re not ignoring anyone. /ignore name hides their messages from you.'), true;
            const who = arg.replace(/^@/, '').trim().slice(0, 32), key = who.toLowerCase();
            if (cmd === 'ignore') {
                if (key === String(c.name || '').toLowerCase()) return tell('You can’t ignore yourself.'), true;
                if (list.length >= IGNORE_MAX) return tell('That’s a lot of people — /unignore someone first.'), true;
                hub.setIgnore(c, [...list, key]);
                tell(`🙈 You won’t see ${who}’s messages any more. /unignore ${who} to undo.`);
            } else {
                if (!list.includes(key)) return tell(`You weren’t ignoring ${who}.`), true;
                hub.setIgnore(c, list.filter(n => n !== key));
                tell(`🙉 You’ll see ${who}’s messages again.`);
            }
            return true;
        }
        case 'roll': case 'dice': {
            const r = roll(arg);
            if (!r) return tell('Roll like /roll, /roll 20 or /roll 5-10.'), true;
            hub.say(c, '🎲 rolled ' + r.shown + (arg ? ' (' + arg.replace(/\s+/g, '') + ')' : '') + (r.cheer ? ' — ' + r.cheer : ''), { dice: true });
            return true;
        }
        case 'fortune': {
            const f = fortune();
            hub.say(c, '🔮 Your fortune: ' + f.text, { dice: true, tint: f.tint });
            return true;
        }
        case 'help': case 'commands':
            tell('Commands: ' + COMMANDS.map(([k, d]) => k + ' — ' + d).join(' · '));
            return true;
        default:
            tell(`There’s no /${cmd} — type /help for the commands.`);
            return true;
    }
}

/** The away people a message mentions by name (with or without @): [{ name, why, at }]. */
export function mentionedAway(text, people) {
    const low = ' ' + String(text).toLowerCase().replace(/[^\p{L}\p{N}_#]+/gu, ' ') + ' ';
    return people.filter(p => p.name && p.afk && low.includes(' ' + p.name.toLowerCase().replace(/[^\p{L}\p{N}_#]+/gu, ' ').trim() + ' '));
}
