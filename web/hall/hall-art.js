/* =============================================================
   THE HALL'S ART — everything in the room, drawn in pixels on a
   240×150 canvas that the window scales up without smoothing.
   No image files: the room, the people and the stage are drawn
   from rectangles and a few small pixel maps, so a new hair
   style or colour is a line of code.
   ============================================================= */
(function () {
    'use strict';

    const W = 240, H = 150;
    /** Where people can walk, in room pixels (their feet). */
    const FLOOR = { x0: 8, x1: 232, y0: 66, y1: 146 };

    /* ---------- the parts a look is made of (counts match engine/hall.js LOOK) ---------- */
    // People colours, then fun ones: pink, red, purple, blue, green, yellow, grey.
    const SKIN = ['#f6d2b8', '#f1c19b', '#ddb08c', '#c98c5e', '#8d5a3b', '#5c3a24',
        '#ff9ad2', '#e8564a', '#a77cf0', '#6aa8ff', '#6fd46f', '#f5e04b', '#bdbdbd'];
    const HAIR_COLOR = ['#1b1b1b', '#3a2416', '#7a3b1e', '#c2402e', '#f2d24b', '#e8e4d8', '#5b5b66', '#3fae5a', '#d65ca8'];
    const SHIRT = [['#c8432f', '#ff6b4f'], ['#2f8f48', '#4fd36e'], ['#b84a8e', '#ff7ccc'], ['#2f66b8', '#5aa0ff'], ['#c9861f', '#ffc046'],
        ['#6448b0', '#9f80ff'], ['#24242c', '#44444f'], ['#c8c4d0', '#ffffff'], ['#1f9a9a', '#4fe0e0'], ['#b8a222', '#f5e04b']];
    const PANTS = ['#2b2b3a', '#3b5a9a', '#5a4632', '#6b6b75', '#1f4a2e', '#7a2a3a'];
    const PARTS = [
        { key: 'skin', label: 'Skin', colors: SKIN },
        { key: 'hair', label: 'Hair', names: ['None', 'Short', 'Spiky', 'Long', 'Bowl', 'Mohawk', 'Bun'] },
        { key: 'hairColor', label: 'Hair colour', colors: HAIR_COLOR },
        { key: 'face', label: 'Face', names: ['Plain', 'Beard', 'Moustache', 'Blush', 'Freckles', 'Glowing eyes'] },
        { key: 'top', label: 'Top', names: ['Tee', 'Hoodie', 'Jacket', 'Tank', 'Suit', 'Dress'] },
        { key: 'shirt', label: 'Colour', colors: SHIRT.map(s => s[1]) },
        { key: 'pants', label: 'Pants', colors: PANTS },
        { key: 'extra', label: 'Extra', names: ['None', 'Cap', 'Headphones', 'Shades', 'Crown', 'Beanie', 'Bow', 'Halo', 'Horns', 'Party hat', 'Flower', 'Burger',
            'Flower crown', 'Tiara', 'Skull mask', 'Demon horns', 'Crown of flames'] },
        { key: 'back', label: 'Back', names: ['None', 'Angel wings', 'Fairy wings', 'Seraph wings', 'Devil tail', 'Bat wings', 'Villain cape'] },
        { key: 'ride', label: 'Ride', names: ['None', 'UFO'] }
    ];
    // Anyone can have these; the rest are earned (what nice and ebil points unlock: web/hall/hall.js REWARDS).
    const FREE = { extra: 11, back: 1, face: 5, ride: 1 };
    const randomLook = () => Object.fromEntries(PARTS.map(p => [p.key, Math.floor(Math.random() * (FREE[p.key] || (p.colors || p.names).length))]));

    /* ---------- a tiny 3×5 pixel font (rows of 3 bits: 4 left, 2 middle, 1 right) ---------- */
    const FONT = {
        A: '25755', B: '65656', C: '34443', D: '65556', E: '74647', F: '74644', G: '34553', H: '55755', I: '72227', J: '11153',
        K: '55655', L: '44447', M: '57755', N: '65555', O: '25552', P: '65644', Q: '25563', R: '65655', S: '34216', T: '72222',
        U: '55557', V: '55552', W: '55775', X: '55255', Y: '55222', Z: '71247',
        0: '75557', 1: '26227', 2: '61247', 3: '61216', 4: '55711', 5: '74616', 6: '34656', 7: '71222', 8: '75757', 9: '75711',
        ' ': '00000', '-': '00700', '.': '00002', '!': '22202', "'": '22000', ':': '02020', '?': '61202', '&': '25253',
        '/': '11244', '(': '12221', ')': '42224', ',': '00024', '#': '57575', '+': '02720', '[': '64446', ']': '31113', '♪': '32266', '*': '05250', '%': '41214', '@': '25743', '=': '07070'
    };
    function text(l, str, x, y, color) {
        l.fillStyle = color;
        for (const ch of String(str).toUpperCase()) {
            const g = FONT[ch];
            if (!g) { x += 4; continue; }                 // a letter the little font hasn't got: a gap
            for (let r = 0; r < 5; r++) {
                const bits = +g[r];
                if (bits & 4) l.fillRect(x, y + r, 1, 1);
                if (bits & 2) l.fillRect(x + 1, y + r, 1, 1);
                if (bits & 1) l.fillRect(x + 2, y + r, 1, 1);
            }
            x += 4;
        }
        return x;
    }
    const textWidth = (str) => String(str).length * 4 - 1;

    /* ---------- drawing helpers ---------- */
    let l = null;                           // the low-res context being drawn
    const R = (x, y, w, h, c) => { l.fillStyle = c; l.fillRect(Math.round(x), Math.round(y), w, h); };
    /** Pixels along an arc, so it stays crisp when scaled. */
    function arc(cx, cy, r, a0, a1, c) {
        l.fillStyle = c;
        const steps = Math.max(6, Math.round(r * Math.abs(a1 - a0)));
        let last = '';
        for (let i = 0; i <= steps; i++) {
            const a = a0 + (a1 - a0) * i / steps, x = Math.round(cx + Math.cos(a) * r), y = Math.round(cy + Math.sin(a) * r), k = x + ',' + y;
            if (k !== last) { l.fillRect(x, y, 1, 1); last = k; }
        }
    }

    /* =========================================================
       THE HOST'S DESK — a studio microphone on a desk with an ON AIR
       lamp. Nobody sits there: the host is whoever's talking.
       ========================================================= */
    // G grille shade, g grille, b body, r its red light, s the stand
    const MIC = [
        '.......GGGGGG.......',
        '.....GGggggggGG.....',
        '....GgGgGgGgGgGG....',
        '....GggggggggggG....',
        '....GgGgGgGgGgGG....',
        '....GggggggggggG....',
        '....GgGgGgGgGgGG....',
        '.....GGggggggGG.....',
        '......bbbbbbbb......',
        '......bbrbbbbb......',
        '......bbbbbbbb......',
        '.......bbbbbb.......',
        '...s....bbbb....s...',
        '...ss....ss....ss...',
        '....ssssssssssss....',
        '.........ss.........',
        '.........ss.........',
        '.........ss.........',
        '......ssssssss......',
        '.....ssssssssss.....'
    ].map(r => r.padEnd(20, '.').slice(0, 20));
    const MIC_PAL = { G: '#5a5f6b', g: '#c9ccd4', b: '#2b2d35', r: '#ff3030', s: '#8a8f9c' };
    const MIC_DARK = { ...MIC_PAL, r: '#5a1a1a' };
    const RX = 120, RY = 13;                // the microphone's top centre
    /** The microphone, its top-left at (x, y): the red light on while live, blinking while someone talks. */
    function mic(x, y, t, live, talking) {
        const on = live && !(talking && Math.floor(t * 6) % 2);
        sprite(MIC, on ? MIC_PAL : MIC_DARK, x, y);
    }

    function host(t, air) {
        mic(RX - 10, RY + 10, t, air.live, air.talking);
        // Talk lines off the side of the microphone.
        if (air.talking) {
            const f = Math.floor(t * 6) % 2, x = RX + 8, y = RY + 14;
            R(x, y - 4 - f, 2 + f, 1, '#ffffff');
            R(x + 1, y, 3 + f, 1, '#ffffff');
            R(x, y + 4 + f, 2 + f, 1, '#ffffff');
        }
        desk(t, air.live);
    }
    /** The desk and its ON AIR lamp. */
    function desk(t, lit) {
        R(RX - 28, RY + 30, 56, 3, '#8a5a3a'); R(RX - 28, RY + 30, 56, 1, '#a8774f');
        R(RX - 26, RY + 33, 52, 11, '#5a3a22');
        // The ON AIR lamp on the desk's front.
        R(RX - 13, RY + 36, 26, 7, '#1a1020');
        text(l, 'ON AIR', RX - 11, RY + 37, lit ? (Math.floor(t * 2) % 2 ? '#ff4a4a' : '#ff2a2a') : '#4a2a2a');
    }

    /* =========================================================
       THE ENTRANCE — the go-live countdown. The screen counts down;
       near the end smoke fills the stage and the desk appears out of
       nowhere as it clears, its ON AIR lamp lighting at zero.
       `left` = seconds to live (0 or less: just gone live).
       ========================================================= */
    const ENTRANCE = 4.5;                   // seconds of smoke and desk (fewer if the countdown's shorter)
    function phases(secs) {
        const E = Math.min(ENTRANCE, Math.max(1, secs)), k = E / ENTRANCE;
        return { smoke: E, desk: E - 1.5 * k, clear: 1.5 * k, sit: 0.6 * k };
    }
    /** The middle of the stage during the countdown (in place of centre()). */
    function entrance(t, left, secs, air, info) {
        const P = phases(secs);
        if (left > P.desk) return centre(t, { ...air, live: false }, { ...info, tv: left > P.smoke && info.tv });
        if (left <= 0) return host(t, { ...air, live: true, talking: false });
        l.globalAlpha = Math.min(1, (P.desk - left) / 0.3);
        host(t, { ...air, live: false, talking: false });
        l.globalAlpha = 1;
    }
    /** Over everything: the countdown on the screen, the smoke, the magic, and ON AIR at zero (screenOnly: just the screen; the 2.5D view makes its own smoke). */
    function introOver(t, left, secs, screenOnly) {
        const P = phases(secs);
        // The right-hand screen counts down; at zero it says so.
        const S = SCREEN;
        R(S.x, S.y, S.w, S.h, '#0b0610');
        if (left > 0) {
            const n = String(Math.ceil(left)), frac = left - Math.floor(left), big = frac > 0.85 ? 4 : 3;
            text(l, 'LIVE IN', S.x + Math.round((S.w - textWidth('LIVE IN')) / 2), S.y + 2, '#ff9ad2');
            l.save(); l.translate(S.x + Math.round((S.w - textWidth(n) * big) / 2), S.y + 9 - (big - 3) * 2); l.scale(big, big);
            text(l, n, 0, 0, left <= 3 ? '#ff4a4a' : '#ffc046');
            l.restore();
        } else if (Math.floor(-left * 4) % 2 === 0) {
            l.save(); l.translate(S.x + Math.round((S.w - textWidth('ON AIR') * 2) / 2), S.y + 8); l.scale(2, 2);
            text(l, 'ON AIR', 0, 0, '#ff2a2a');
            l.restore();
        }
        if (screenOnly) return;
        // Smoke: thickening over the stage, then clearing to show the desk.
        const d = left > P.smoke ? 0 : left > P.desk ? (P.smoke - left) / (P.smoke - P.desk) : Math.max(0, 1 - (P.desk - left) / P.clear);
        if (d > 0) {
            l.fillStyle = '#d8d4f0';
            for (let i = 0; i < 26; i++) {
                const x = 30 + (i * 37) % 180 + Math.sin(t * 0.6 + i) * 6, y = 10 + (i * 13) % 44 + Math.cos(t * 0.5 + i * 2) * 3;
                puff(x, y, 24 + (i % 4) * 4, 11 + (i % 3) * 3, 0.95 * d);
            }
            l.globalAlpha = 1;
        }
        // The desk appearing: a flash, a ring and sparkles where it lands.
        const m = P.desk - left;
        if (m >= 0 && m < 0.9) {
            const f = 1 - m / 0.9;
            l.fillStyle = '#ffffff'; puff(RX, RY + 36, 34, 13, 1.4 * f); l.globalAlpha = f;
            arc(RX, RY + 36, 6 + m * 40, 0, Math.PI * 2, '#fff6a8');
            for (let i = 0; i < 18; i++) {
                const a = hash(i) * Math.PI * 2, r = 4 + m * (20 + hash(i + 9) * 24);
                R(RX + Math.cos(a) * r, RY + 36 + Math.sin(a) * r * 0.6, 1, 1, i % 3 ? '#fff6a8' : '#ffffff');
            }
            l.globalAlpha = 1;
        }
    }

    /**
     * The host off air, typing in chat: the studio microphone in a little
     * frame in the bottom-left corner, its light going. `k` 0–1 slides it in.
     * Returns the frame's top centre, for the speech bubble.
     */
    function cameo(t, talking, k, tag) {
        const fw = 26, fh = 32, x = Math.round(3 - (1 - k) * (fw + 6)), y = H - fh - 3;
        R(x - 1, y - 1, fw + 2, fh + 2, '#ffffff'); R(x, y, fw, fh, '#1d1830');
        for (let i = 0; i < fw; i += 4) R(x + i, y, 2, fh, '#211b37');           // the studio wall behind it
        mic(x + 3, y + 3, t, true, talking);
        if (talking && Math.floor(t * 6) % 2) { R(x + fw - 2, y + 15, 1, 1, '#ffffff'); R(x + fw - 3, y + 19, 2, 1, '#ffffff'); }
        // A little red name strip (the studio sets the name): centred if it fits, scrolling if it doesn't.
        const name = String(tag == null ? 'HOST' : tag).toUpperCase(), nw = textWidth(name);
        R(x, y + fh - 7, fw, 7, '#d0302a');
        if (nw <= fw - 2) text(l, name, x + Math.round((fw - nw) / 2), y + fh - 6, '#ffffff');
        else {
            const loop = nw + 12, off = Math.floor((t * 14) % loop);
            l.save(); l.beginPath(); l.rect(x + 1, y + fh - 7, fw - 2, 7); l.clip();
            text(l, name, x + 1 - off, y + fh - 6, '#ffffff'); text(l, name, x + 1 - off + loop, y + fh - 6, '#ffffff');
            l.restore();
        }
        return { x: x + fw / 2, y: y - 1 };
    }

    /* =========================================================
       SPEAKER BOXES — on a call (or a voicemail on air): the host's
       frame (the microphone) bottom-left, each caller's bottom-right, mouths going
       while they talk. A caller with no look is Anonymous: the
       green man, of 4chan fame.
       ========================================================= */
    // g green skin, G its shade, k eyes / mouth, w shirt, t tie, s suit
    const ANON_HEAD = [
        '......gggggggg......',
        '....gggggggggggG....',
        '...ggggggggggggggG..',
        '..gggggggggggggggG..',
        '..gggggggggggggggGG.',
        '..gggggggggggggggGG.',
        '..gggkkggggggkkggGG.',
        '..gggkkggggggkkggGG.',
        '..gggggggggggggggGG.',
        '..gggggggggggggggGG.',
        '..ggggkggggggkgggGG.',
        '..gggggkkkkkkggggG..',
        '...ggggggggggggggG..',
        '....ggggggggggggG...',
        '......ggggggggg.....',
        '.....wwwwwttwwww....',
        '...sssswwwttwwwsss..',
        '..sssssswwttwwsssss.',
        '.sssssssswttwsssssss',
        'sssssssssttssssssss.'
    ];
    const ANON_PAL = { g: '#7fbf6a', G: '#66a352', k: '#1c2a18', w: '#f2f2f2', t: '#1e1e26', s: '#2b2b33' };
    // Talking: the smile opens and closes.
    const ANON_MOUTH_OPEN = { 10: '..gggggggggggggggGG.', 11: '..gggggkkkkkkggggG..', 12: '...ggggkkkkkkgggggG.' };

    function sprite(rows, pal, x, y, swap) {
        rows.forEach((row, r) => {
            if (swap && swap[r]) row = swap[r].padEnd(20, '.').slice(0, 20);
            for (let c = 0; c < row.length; c++) if (row[c] !== '.') R(x + c, y + r, 1, 1, pal[row[c]]);
        });
    }

    /**
     * One speaker box. side -1 = bottom-left (sliding in from the left), 1 = bottom-right;
     * slot 0 is the corner, 1 and 2 sit further in. who = { host: true } | { look } | {} (Anonymous).
     * `k` 0–1 slides it in; returns the box's top centre (for a speech bubble).
     */
    function speakerBox(t, side, slot, k, talking, name, who, strip) {
        const fw = 26, fh = 32, gap = 4, off = (1 - k) * (fw + 6 + slot * (fw + gap));
        const x = side < 0 ? Math.round(3 + slot * (fw + gap) - off) : Math.round(W - 3 - fw - slot * (fw + gap) + off), y = H - fh - 3;
        R(x - 1, y - 1, fw + 2, fh + 2, talking ? '#ffffff' : '#bdb6d0'); R(x, y, fw, fh, '#1d1830');
        for (let i = 0; i < fw; i += 4) R(x + i, y, 2, fh, '#211b37');           // the wall behind them
        const flap = talking && Math.floor(t * 7) % 2 === 1, bob = talking ? Math.floor(t * 4) % 2 : 0;
        if (who.host) mic(x + 3, y + 3 + bob, t, true, flap);
        else if (who.look) {
            // Their own character, close up: twice the size, head and shoulders.
            l.save();
            l.beginPath(); l.rect(x, y, fw, fh - 7); l.clip();
            l.translate(x + fw / 2 - 1, y + 3 + bob); l.scale(2, 2);
            person(l, who.look, { x: 0, y: 15, face: side < 0 ? 1 : -1, t, talk: talking, noShadow: true });
            l.restore();
        } else sprite(ANON_HEAD, ANON_PAL, x + 3, y + 3 + bob, flap ? ANON_MOUTH_OPEN : null);
        // Little sound marks on the side facing the room.
        if (talking && Math.floor(t * 6) % 2) {
            const sx = side < 0 ? x + fw - 2 : x + 1;
            R(sx, y + 15, 1, 1, '#ffffff'); R(side < 0 ? sx - 1 : sx, y + 19, 2, 1, '#ffffff');
        }
        // A name strip: centred if it fits, scrolling if it doesn't.
        const label = String(name || 'ANONYMOUS').toUpperCase(), nw = textWidth(label);
        R(x, y + fh - 7, fw, 7, strip);
        if (nw <= fw - 2) text(l, label, x + Math.round((fw - nw) / 2), y + fh - 6, '#ffffff');
        else {
            const loop = nw + 12, o = Math.floor((t * 14) % loop);
            l.save(); l.beginPath(); l.rect(x + 1, y + fh - 7, fw - 2, 7); l.clip();
            text(l, label, x + 1 - o, y + fh - 6, '#ffffff'); text(l, label, x + 1 - o + loop, y + fh - 6, '#ffffff');
            l.restore();
        }
        return { x: x + fw / 2, y: y - 1 };
    }

    /* =========================================================
       THE ROOM
       ========================================================= */
    /** The Sign's colours (as on the LED sign itself). */
    const SIGN_COLORS = { red: '#ff3030', amber: '#ffb21c', green: '#33ff6e', cyan: '#2be6ff', pink: '#ff4fd8', white: '#f2f2ff', rainbow: '#ff4fd8' };
    const TILE = ['#2a1a40', '#1a2a40', '#40182c', '#183a30'];
    const LIT = ['#b04fd0', '#4f8cff', '#ff5a8a', '#3fd38f'];

    function speaker(x, t, music, side, noNoise) {
        R(x, 24, 20, 34, '#2a2438'); R(x, 24, 20, 1, '#3d3552');
        const pump = music && Math.floor(t * 4) % 2 ? 1 : 0;
        R(x + 6, 28, 8, 7, '#0c0a12'); R(x + 8, 30, 4, 3, '#2a2438');
        R(x + 3 - pump, 39 - pump, 14 + 2 * pump, 14 + 2 * pump, '#0c0a12');
        R(x + 7, 43, 6, 6, '#3d3552'); R(x + 9, 45, 2, 2, '#0c0a12');
        if (!music || noNoise) return;                     // noNoise: the 2.5D view draws them in the room itself
        // Noise lines: arcs rolling out of the woofer into the room.
        const cx = x + 10, cy = 46, out = side < 0 ? 0 : Math.PI;
        for (let i = 0; i < 3; i++) {
            const r = 12 + ((t * 18 + i * 6) % 18);
            const a = Math.max(0, 1 - (r - 12) / 18);
            l.globalAlpha = 0.25 + 0.75 * a;
            arc(cx, cy, r, out - 0.7, out + 0.7, i % 2 ? '#ffc046' : '#ffffff');
        }
        l.globalAlpha = 1;
    }

    /**
     * The whole room behind the people. `air` = { live, talking, music };
     * `info` = { station, song } for the sign and the screen.
     */
    function room(ctx, t, air, info) {
        l = ctx;
        const beat = Math.floor(t * 2);
        // Back wall.
        R(0, 0, W, 58, '#1d1830');
        for (let x = 0; x < W; x += 8) R(x, 0, 4, 58, '#211b37');
        R(0, 56, W, 2, '#120f1c');
        // The station's name in lights, on the left wall.
        const name = (info.station || 'SelfCast').toUpperCase().replace(/[^A-Z0-9 !&#+\-.]/g, '').trim().slice(0, 12) || 'ON AIR';
        const nw = textWidth(name), nx = Math.round(62 - nw / 2);
        R(nx - 3, 7, nw + 6, 11, '#120e1e');
        l.globalAlpha = 0.35; text(l, name, nx + 1, 11, '#ff5ab0'); l.globalAlpha = 1;
        text(l, name, nx, 10, air.music && beat % 2 ? '#ff9ad2' : '#ff5ab0');
        // The screen on the right: what's on. While live, the video channel plays here (the window lays
        // it over); off air it gets the centre of the stage instead (see centre()).
        const tvK = air.live ? info.tvK || 0 : 0;
        if (tvK > 0) {
            // Live with the video channel on: its screen moves off the wall to the middle of the stage, growing as it goes.
            const S = screenAt(true, tvK);
            floor(t, air, beat);
            if (tvK >= 1) screenStand(CENTRE_TV);
            R(S.x - 2, S.y - 2, S.w + 4, S.h + 4, '#05050a'); R(S.x, S.y, S.w, S.h, '#000000');
            if (info.tv) ticker(S.x - 2, S.y + S.h + 2, S.w + 4, t, info);
            return;
        }
        R(150, 6, 60, 30, '#05050a'); R(152, 8, 56, 26, '#0b1424');
        const chip = air.live ? 'LIVE' : 'AUTODJ';
        R(153, 9, textWidth(chip) + 2, 7, air.live ? '#d0302a' : '#2f66b8');
        text(l, chip, 154, 10, '#ffffff');
        const song = (info.song || '').toUpperCase();
        l.save(); l.beginPath(); l.rect(153, 17, 54, 6); l.clip();
        if (song) {
            const sw = textWidth(song) + 20, off = song.length > 13 ? (t * 14) % sw : 0;
            text(l, song, 154 - off, 18, '#ffc046');
            if (song.length > 13) text(l, song, 154 - off + sw, 18, '#ffc046');
        }
        l.restore();
        for (let i = 0; i < 13; i++) {
            const h = air.music ? 1 + Math.round((Math.sin(t * 7 + i * 1.3) * 0.5 + 0.5) * (beat % 2 ? 7 : 5)) : 1;
            R(154 + i * 4, 33 - h, 3, h, i % 2 ? '#ff6b4f' : '#ffc046');
        }
        floor(t, air, beat);
    }

    /** Under the video channel: the station's Sign scrolling (or what's playing, if the Sign is off). */
    function ticker(x, y, w, t, info) {
        R(x, y, w, 8, '#05050a'); R(x + 1, y + 1, w - 2, 6, '#140a06');
        const sign = info.sign && info.sign.items && info.sign.items.filter(Boolean);
        const msg = (sign && sign.length ? sign.map(s => String(s).replace(/\s+/g, ' ').trim()).join('    *    ') : '♪ ' + (info.song || 'ON AIR')).toUpperCase();
        const col = SIGN_COLORS[info.sign && info.sign.color] || SIGN_COLORS.amber;
        l.save(); l.beginPath(); l.rect(x + 2, y + 1, w - 4, 6); l.clip();
        const tw = textWidth(msg) + 24, off = (t * 16) % tw;
        text(l, msg, x + 3 - off, y + 2, col); text(l, msg, x + 3 - off + tw, y + 2, col);
        l.restore();
    }

    /* The middle of the stage: the host's desk while the show is live; off air,
       the video channel big in the middle if it's on, or else a big radio playing the AutoDJ. */
    const CENTRE_TV = { x: 84, y: 3, w: 72, h: 34 };
    function centre(t, air, info) {
        if (air.live) return deskSide(t, air, info.tvK || 0);
        if (info.tv) {
            const S = CENTRE_TV;
            screenStand(S);
            R(S.x - 3, S.y - 2, S.w + 6, S.h + 4, '#05050a'); R(S.x, S.y, S.w, S.h, '#000000');
            ticker(S.x - 3, S.y + S.h + 2, S.w + 6, t, info);
            return;
        }
        boombox(t, air);
    }
    /* The desk's teleport: the video channel coming on while live puts the desk where the
       wall screen was, in a puff of magic halfway through the screen's move; back again after. */
    const DESK_ASIDE = 60;
    const deskX = (k) => (k >= 0.5 ? DESK_ASIDE : 0);
    function deskSide(t, air, k) {
        const gone = k > 0.38 && k < 0.62;                                       // between the two places
        if (!gone) {
            l.save(); l.translate(deskX(k), 0);
            host(t, air);
            l.restore();
        }
        if (k <= 0.15 || k >= 0.85) return;
        // Puffs and sparkles at both places: strongest at the moment he goes.
        const f = Math.max(0, 1 - Math.abs(k - 0.5) / 0.35);
        for (const x of [RX, RX + DESK_ASIDE]) {
            l.fillStyle = '#e8e0ff'; puff(x, RY + 24, 26, 18, 0.9 * f);
            l.globalAlpha = f;
            for (let i = 0; i < 14; i++) {
                const a = hash(i + x) * Math.PI * 2, r = 6 + (1 - f) * 22 + hash(i * 7 + x) * 10;
                R(x + Math.cos(a) * r, RY + 24 + Math.sin(a) * r * 0.7, 1, 1, i % 3 ? '#fff6a8' : '#ffffff');
            }
            l.globalAlpha = 1;
        }
    }
    /** A projector screen's tripod: a pole down the middle and two legs splayed out onto the stage. */
    function screenStand(S) {
        const top = S.y + S.h, foot = 57, cx = S.x + S.w / 2, metal = '#7c7890', shine = '#b4b0c8', splay = 0.4;
        const legX = (side, y) => Math.round(cx + side * (S.w / 2 - 10) + side * (y - top) * splay);
        R(cx - 1, top, 2, foot - top, metal); R(cx - 1, top, 1, foot - top, shine);
        for (const side of [-1, 1]) {
            for (let y = top; y < foot; y++) { const x = legX(side, y); R(x, y, 2, 1, metal); R(side < 0 ? x : x + 1, y, 1, 1, shine); }
            const fx = legX(side, foot);
            R(fx - 1, foot, 4, 1, '#1a1424');                                     // its foot on the stage
        }
        R(cx - 2, foot, 4, 1, '#1a1424');
        const by = foot - 5;                                                      // the brace between the legs
        R(legX(-1, by) + 1, by, legX(1, by) - legX(-1, by), 1, metal);
    }
    function boombox(t, air) {
        const cx = RX, top = 16, pump = air.music && Math.floor(t * 4) % 2 ? 1 : 0;
        R(cx - 2, top - 9, 1, 9, '#8a8aa0');                                   // antenna
        R(cx - 20, top - 3, 40, 3, '#3d3552'); R(cx - 20, top - 3, 3, 6, '#3d3552'); R(cx + 17, top - 3, 3, 6, '#3d3552');   // handle
        R(cx - 30, top, 60, 33, '#2b2838'); R(cx - 30, top, 60, 2, '#4a4360'); R(cx - 30, top + 31, 60, 2, '#1a1724');
        for (const sx of [cx - 17, cx + 17]) {                                  // speakers, thumping with the music
            R(sx - 9 - pump, top + 9 - pump, 18 + 2 * pump, 18 + 2 * pump, '#0c0a12');
            R(sx - 6, top + 12, 12, 12, '#3d3552'); R(sx - 2, top + 16, 4, 4, '#0c0a12');
        }
        R(cx - 7, top + 5, 14, 9, '#0b1424');                                   // the dial
        text(l, 'FM', cx - 3, top + 7, air.music ? '#ffc046' : '#665');
        R(cx - 7, top + 17, 14, 2, '#5a5470'); R(cx - 7 + Math.round((Math.sin(t * 0.7) * 0.5 + 0.5) * 12), top + 16, 1, 4, '#ff4a4a');
        for (let i = 0; i < 3; i++) R(cx - 6 + i * 5, top + 23, 3, 2, i === 1 ? '#d0302a' : '#5a5470');   // buttons
        if (!air.music || air.noNoise) return;              // noNoise: the 2.5D view draws them in the room itself
        for (const [sx, dir] of [[cx - 17, Math.PI], [cx + 17, 0]]) {            // noise lines out of both sides
            for (let i = 0; i < 2; i++) {
                const r = 13 + ((t * 18 + i * 7) % 14);
                l.globalAlpha = Math.max(0.2, 1 - (r - 13) / 14);
                arc(sx, top + 18, r, dir - 0.6, dir + 0.6, i ? '#ffc046' : '#ffffff');
            }
        }
        l.globalAlpha = 1;
    }

    /** Lamps, stage, speakers and the dance floor. */
    function floor(t, air, beat) {
        // Lamps on the ceiling.
        R(58, 0, 6, 3, '#3a3448'); R(176, 0, 6, 3, '#3a3448');
        // Stage.
        R(30, 49, 180, 9, '#4a2e1c'); R(30, 49, 180, 1, '#7b573c');
        speaker(4, t, air.music, -1, air.noNoise);
        speaker(W - 24, t, air.music, 1, air.noNoise);
        // Floor: boards, and the dance floor in the middle.
        R(0, 58, W, H - 58, '#1a1424');
        for (let y = 62; y < H; y += 6) R(0, y, W, 1, '#151020');
        for (let ty = 0; ty < 6; ty++) for (let tx = 0; tx < 8; tx++) {
            const lit = air.music && (tx + ty + beat) % 4 === 0;
            R(56 + tx * 16, 70 + ty * 8, 15, 7, lit ? LIT[(tx + beat) % 4] : TILE[(tx + ty) % 4]);
        }
    }

    /* =========================================================
       STAGE EFFECTS — fx = { level 0–3, on: {lasers, disco, smoke,
       spots, fire}, bursts: [{k, at}] } (engine/hall.js fxState).
       fxBack goes behind the people, lights over them. The beat is
       the room's own (two a second): the station doesn't know a
       song's tempo.
       ========================================================= */
    const PARTY = ['#ff3b6b', '#ff9f1c', '#ffe600', '#39ff14', '#00e5ff', '#5a7bff', '#d14fff'];
    const hash = (n) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
    const burstOf = (fx, k, secs, t) => (fx.bursts || []).filter(b => b.k === k && t - b.at >= 0 && t - b.at < secs);

    function fxBack(ctx, t, air, fx) {
        l = ctx;
        if (!fx) return;
        const lv = fx.level || 0, on = fx.on || {}, beat = Math.floor(t * 2);
        if (on.disco && lv >= 2) discoBall(t, lv);
        // Fire jets either side of the stage on every other bar at a rave.
        if (on.fire && lv >= 3 && beat % 4 === 0 && (t * 2) % 1 < 0.7) { flame(37, t, 14); flame(203, t, 14); }
        // Someone set the fire off: jets from the stage's edges in to the middle, wave after wave, then all at once.
        for (const b of burstOf(fx, 'fire', FIRE_SECS, t)) {
            const s = t - b.at;
            FIRE_WAVES.forEach((xs, i) => { const a = s - i * 0.4; if (a >= 0 && a < 0.9) for (const x of xs) flame(x, t, (20 + i * 4) * Math.min(1, a / 0.12)); });
            if (s >= FIRE_ALL) for (const xs of FIRE_WAVES) for (const x of xs) flame(x, t, 36 * Math.min(1, (s - FIRE_ALL) / 0.12, (FIRE_SECS - s) / 0.25));
        }
    }
    const FIRE_WAVES = [[37, 203], [64, 176], [91, 149], [113, 127]], FIRE_ALL = 1.75, FIRE_SECS = 2.9;

    /** The disco ball over the dance floor, and its sparkles going round the room. */
    function discoBall(t, lv) {
        const cx = 120, cy = 7, r = 4, turn = Math.floor(t * 6);
        R(cx, 0, 1, cy - r, '#8a8aa0');
        for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) {
            if (x * x + y * y > r * r + 1) continue;
            const k = (x + turn + y * 2 + 99) % 3;
            R(cx + x, cy + y, 1, 1, k === 0 ? '#ffffff' : k === 1 ? '#c8c8dc' : '#7a7a92');
        }
        const n = lv >= 3 ? 26 : 16;
        for (let i = 0; i < n; i++) {
            const a = i / n * Math.PI * 2 + t * (lv >= 3 ? 1.1 : 0.6);
            const x = cx + Math.cos(a) * (40 + hash(i) * 75), y = 44 + Math.sin(a) * (14 + hash(i + 9) * 50);
            if (y < 1 || y > 148) continue;
            l.globalAlpha = 0.45 + 0.4 * hash(i + Math.floor(t * 4));
            R(x, y, 1 + (i % 2), 1, PARTY[i % PARTY.length]);
        }
        l.globalAlpha = 1;
    }

    /** A jet of fire standing on the stage. */
    function flame(x, t, h) {
        const top = 49;
        R(x - 3, top, 6, 2, '#2a2438');                                       // the burner
        const hh = Math.round(h * (0.75 + 0.25 * Math.sin(t * 23 + x)));
        for (let i = 0; i < hh; i++) {
            const k = i / hh, w = Math.max(1, Math.round((1 - k) * 6)), j = Math.round(Math.sin(t * 31 + i * 0.9 + x) * k * 2);
            R(x - w / 2 + j, top - 1 - i, w, 1, k < 0.2 ? '#fff3a0' : k < 0.45 ? '#ffc046' : k < 0.75 ? '#ff6a1f' : '#c8102e');
        }
    }

    /** Spotlights, lasers, smoke and confetti, over everything. */
    function lights(ctx, t, air, fx) {
        l = ctx;
        fx = fx || { level: air.music ? 2 : 0, on: { spots: true } };
        const lv = fx.level || 0, on = fx.on || {};
        const flash = Math.floor(t * 2) % 2 === 0 && (t * 2) % 1 < 0.25;
        if (on.spots && lv >= 1) {
            const sweep = Math.sin(t * (lv >= 3 ? 1.6 : lv >= 2 ? 0.8 : 0.35)) * (lv >= 2 ? 50 : 30);
            const beams = lv >= 3 ? [[61, '#ff7ccc', 1], [179, '#5aa0ff', -1], [100, '#ffe600', -1], [140, '#39ff14', 1]] : [[61, '#ff7ccc', 1], [179, '#5aa0ff', -1]];
            for (const [ox, col, dir] of beams) {
                const tx = ox + sweep * dir;
                l.globalAlpha = lv === 1 ? 0.08 : flash ? 0.22 : 0.13;
                l.fillStyle = col;
                l.beginPath(); l.moveTo(ox - 1, 3); l.lineTo(ox + 1, 3); l.lineTo(tx + 16, 140); l.lineTo(tx - 16, 140); l.closePath(); l.fill();
            }
            l.globalAlpha = 1;
        }
        const zap = burstOf(fx, 'lasers', 3, t).length > 0;
        if ((on.lasers && lv >= 2) || zap) lasers(t, zap ? 3 : lv);
        const puffs = burstOf(fx, 'smoke', 7, t);
        if ((on.smoke && lv >= 2) || puffs.length) smoke(t, lv, puffs);
        for (const b of burstOf(fx, 'confetti', CONFETTI_SECS, t)) confetti(t - b.at, b.at);
    }

    /** Laser beams fanning out from both sides of the stage; a strobe at a rave. */
    function lasers(t, lv) {
        if (lv >= 3 && (t * 4) % 1 > 0.7) return;
        const n = lv >= 3 ? 5 : 3;
        l.save();
        l.globalCompositeOperation = 'lighter';
        l.lineWidth = 1;
        for (const [ox, side] of [[34, 1], [206, -1]]) {
            for (let i = 0; i < n; i++) {
                const a = Math.sin(t * (lv >= 3 ? 2.2 : 1.2) + i * 0.9 + side) * 0.9;
                const tx = ox + side * (60 + i * 25) + Math.sin(a) * 90, ty = 150;
                l.strokeStyle = PARTY[(i * 2 + (side > 0 ? 0 : 3) + Math.floor(t * 2)) % PARTY.length];
                l.globalAlpha = 0.55;
                l.beginPath(); l.moveTo(ox + 0.5, 47.5); l.lineTo(tx + 0.5, ty); l.stroke();
            }
        }
        l.restore();
    }

    /** Haze rolling along the front of the stage (thicker at a rave), and puffs when someone sets it off. */
    function smoke(t, lv, puffs) {
        const haze = lv >= 3 ? 0.16 : lv >= 2 ? 0.1 : 0;
        l.fillStyle = '#d8d4f0';
        if (haze) for (let i = 0; i < 9; i++) {
            const x = ((i * 31 + t * (6 + i % 3 * 3)) % 300) - 30, y = 56 + (i % 3) * 6 + Math.sin(t * 0.7 + i) * 2;
            puff(x, y, 22, 5, haze * (0.6 + 0.4 * Math.sin(t + i)));
        }
        for (const b of puffs) {
            const s = t - b.at, fade = Math.max(0, 1 - s / 7);
            for (let i = 0; i < 14; i++) {
                const x = 20 + hash(i + b.at) * 200 + Math.sin(s * 0.8 + i) * 6, y = 62 + hash(i + 3) * 40 - s * 4;
                puff(x, y, 14 + s * 4, 6 + s * 2, 0.3 * fade);
            }
        }
        l.globalAlpha = 1;
    }

    /** A soft cloud: the same ellipse three times, smaller and thicker towards the middle. */
    function puff(x, y, rx, ry, a) {
        for (const k of [1, 0.7, 0.42]) {
            l.globalAlpha = a / 2.2;
            l.beginPath(); l.ellipse(x, y, rx * k, ry * k, 0, 0, Math.PI * 2); l.fill();
        }
    }

    /* Confetti: two cannons on either side of the room fire it up and across (twice each), then it
       flutters and rains all the way down to the floor, with glittery streamers curling among it.
       A piece flies with drag: it slows from its launch to a steady fall (and sways as it falls). */
    const CONFETTI_SECS = 7.5, DRAG = 2.4;
    function flight(side, s, vx, vy, fall) {
        const e = (1 - Math.exp(-DRAG * s)) / DRAG;
        return { x: side < 0 ? -2 + vx * e : W + 2 - vx * e, y: 64 + fall * s + (vy - fall) * e };
    }
    function confetti(s, seed) {
        const fade = Math.min(1, (CONFETTI_SECS - s) / 1.2);
        // The cannons going off: a flash at each side.
        for (const v of [0, 0.45]) {
            const f = 1 - (s - v) / 0.3;
            if (f > 0 && f <= 1) for (const side of [-1, 1]) {
                l.fillStyle = '#fff6c8'; puff(side < 0 ? 0 : W, 64, 10 * (2 - f), 6 * (2 - f), 0.9 * f);
            }
        }
        l.globalAlpha = 1;
        // Streamers: long glittery ribbons, a few per side, trailing behind where they've been.
        for (let i = 0; i < 12; i++) {
            const side = i % 2 ? 1 : -1, h1 = hash(i + seed * 3), h2 = hash(i * 5 + seed);
            const at = s - (i % 4 < 2 ? 0 : 0.45) - h2 * 0.1;
            if (at <= 0) continue;
            const vx = 90 + h1 * 190, vy = -(60 + h2 * 70), fall = 9 + h1 * 6, col = PARTY[(i * 3) % PARTY.length];
            let last = null;
            for (let k = 0; k < 14; k++) {
                const ts = at - k * 0.045;
                if (ts <= 0) break;
                const p = flight(side, ts, vx, vy, fall), x = p.x + Math.sin(ts * 3 + i + k * 0.6) * (2 + k * 0.4), y = p.y;
                if (y > 148) continue;
                l.globalAlpha = fade * (1 - k / 16);
                if (last) { const n = Math.max(1, Math.round(Math.max(Math.abs(x - last.x), Math.abs(y - last.y)))); for (let j = 0; j < n; j++) R(last.x + (x - last.x) * j / n, last.y + (y - last.y) * j / n, 1, 1, col); }
                // Glitter on the ribbon: points catching the light.
                if (hash(k + i * 17 + Math.floor(s * 12)) > 0.72) R(x, y, 1, 1, '#ffffff');
                last = { x, y };
            }
        }
        // The confetti: lots of little pieces, tumbling (now wide, now narrow) as they fall.
        for (let i = 0; i < 170; i++) {
            const side = i % 2 ? 1 : -1, h1 = hash(i + seed), h2 = hash(i * 3 + seed), h3 = hash(i * 7 + seed);
            const at = s - (i % 4 < 2 ? 0 : 0.45) - h3 * 0.15;
            if (at <= 0) continue;
            const p = flight(side, at, 60 + h1 * 250, -(55 + h2 * 95), 20 + h3 * 16);
            if (p.y > 149 || p.x < -3 || p.x > W + 3) continue;
            const x = p.x + Math.sin(at * (3 + h1 * 3) + i) * 3 * Math.min(1, at), turn = Math.sin(at * (8 + h2 * 8) + i);
            l.globalAlpha = fade;
            const glitter = i % 9 === 0;                                           // some of it is glitter: it twinkles
            const col = glitter ? (Math.floor(at * 10 + i) % 2 ? '#ffffff' : '#ffe680') : PARTY[i % PARTY.length];
            if (Math.abs(turn) < 0.25) R(x, p.y, 1, 1, col);                       // edge on
            else if (i % 2) R(x, p.y, 2, 1, col); else R(x, p.y, 1, 2, col);
        }
        l.globalAlpha = 1;
    }


    /* =========================================================
       AURAS (the Glow tab) — behind you, and a little in front for
       some: kind = glow super charge rings rainbow shadow ultra,
       `c` a colour (for those that take one). Feet at (x, y).
       ========================================================= */
    const AURA_COLORS = { yellow: '#ffd34a', green: '#39ff14', pink: '#ff2fd0', cyan: '#00e5ff', orange: '#ff7a00', purple: '#b04fff' };
    const rgba = (hex, a) => { const n = parseInt(hex.slice(1), 16); return 'rgba(' + (n >> 16) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')'; };
    /* The auras with colours of their own (petals, hearts, fire…) take a colour too: each of theirs moved to its hue
       (aura() sets shiftHue; null: their own). Whites and greys stay as they are. */
    let shiftHue = null;
    const tinted = new Map();
    function hexHsl(hex) {
        const n = parseInt(hex.slice(1), 16), r = (n >> 16) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
        const mx = Math.max(r, g, b), mn = Math.min(r, g, b), lt = (mx + mn) / 2, d = mx - mn;
        if (!d) return [0, 0, lt];
        const sat = d / (1 - Math.abs(2 * lt - 1));
        const h = mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
        return [h * 60, sat, lt];
    }
    function hslHexOf(h, sat, lt) {
        const a = sat * Math.min(lt, 1 - lt), f = (n) => { const k = (n + h / 30) % 12; return Math.round((lt - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))) * 255).toString(16).padStart(2, '0'); };
        return '#' + f(0) + f(8) + f(4);
    }
    function P(hex) {
        if (shiftHue == null) return hex;
        const key = Math.round(shiftHue) + hex;
        let out = tinted.get(key);
        if (!out) {
            const [, sat, lt] = hexHsl(hex);
            out = sat < 0.12 ? hex : hslHexOf(shiftHue, Math.max(sat, 0.6), Math.min(lt, 0.8));      // (pale ones a little deeper, to show it)
            if (tinted.size > 4000) tinted.clear();
            tinted.set(key, out);
        }
        return out;
    }
    const PA = (hex, a) => rgba(P(hex), a);
    function auraGlow(x, y, t, c, k) {
        const cy = y - 10, p = 0.8 + 0.2 * Math.sin(t * 3);
        const g = l.createRadialGradient(x, cy, 1, x, cy, 14 * k);
        g.addColorStop(0, rgba(c, 0.55 * p)); g.addColorStop(0.55, rgba(c, 0.25 * p)); g.addColorStop(1, rgba(c, 0));
        l.save(); l.globalCompositeOperation = 'lighter'; l.fillStyle = g;
        l.beginPath(); l.ellipse(x, cy, 9 * k, 14 * k, 0, 0, Math.PI * 2); l.fill(); l.restore();
    }
    /** A spiky flame shape all round you, tallest over the head: white-hot near you, the colour at the edge. */
    function auraFlames(x, y, t, c, tall) {
        l.save(); l.globalCompositeOperation = 'lighter';
        const tick = Math.floor(t * 12);
        for (let dx = -10; dx <= 10; dx++) {
            const e = Math.sqrt(Math.max(0, 1 - (dx / 11) ** 2)), spike = (dx + 30) % 3 === 0 ? 1 : 0.55;
            const top = y - 4 - e * (22 + 10 * spike * hash(dx * 13 + tick)) * tall, bottom = y - 1;
            for (let yy = Math.round(top); yy <= bottom; yy++) {
                const k = (yy - top) / (bottom - top), hot = (1 - Math.abs(dx) / 11) * k;
                l.fillStyle = hot > 0.55 ? rgba('#ffffff', 0.35) : rgba(c, 0.18 + 0.4 * (1 - k * 0.6));
                l.fillRect(Math.round(x + dx), yy, 1, 1);
            }
        }
        for (let i = 0; i < 8; i++) {                                         // sparks flying up
            const s = (t * 1.2 + hash(i)) % 1;
            l.fillStyle = rgba(i % 2 ? '#ffffff' : c, 1 - s);
            l.fillRect(Math.round(x + (hash(i + 3) - 0.5) * 22), Math.round(y - 6 - s * 34), 1, 1);
        }
        l.restore();
    }
    function auraLightning(x, y, t) {
        if (Math.floor(t * 8) % 3) return;                                    // now and then
        l.save(); l.globalCompositeOperation = 'lighter'; l.strokeStyle = 'rgba(255,255,255,0.9)'; l.lineWidth = 1;
        for (let b = 0; b < 2; b++) {
            const seed = Math.floor(t * 8) * 7 + b, side = b ? 1 : -1;
            let px = x + side * 6, py = y - 22;
            l.beginPath(); l.moveTo(px + 0.5, py + 0.5);
            for (let s = 0; s < 5; s++) { px += side * (hash(seed + s) * 3 - 1); py += 4; l.lineTo(Math.round(px) + 0.5, Math.round(py) + 0.5); }
            l.stroke();
        }
        l.restore();
    }
    function auraRings(x, y, t, c) {
        l.save(); l.globalCompositeOperation = 'lighter'; l.lineWidth = 1;
        for (let i = 0; i < 3; i++) {
            const s = (t * 0.7 + i / 3) % 1;
            l.strokeStyle = rgba(c, 0.7 * (1 - s));
            l.beginPath(); l.ellipse(x, y - 1, 5 + s * 12, 2 + s * 4, 0, 0, Math.PI * 2); l.stroke();
        }
        l.restore();
        auraGlow(x, y, t, c, 0.8);
    }
    function auraRainbow(x, y, t) {
        const hue = (t * 120) % 360;
        auraGlow(x, y, t, hslHex(hue), 1.1);
        l.save(); l.globalCompositeOperation = 'lighter';
        for (let i = 0; i < 10; i++) {
            const a = t * 2 + i / 10 * Math.PI * 2;
            l.fillStyle = 'hsla(' + ((hue + i * 36) % 360) + ',100%,65%,0.9)';
            l.fillRect(Math.round(x + Math.cos(a) * 9), Math.round(y - 10 + Math.sin(a) * 13), 1, 1);
        }
        l.restore();
    }
    function hslHex(h) {
        const f = (n) => { const k = (n + h / 30) % 12, v = 0.6 - 0.4 * Math.max(-1, Math.min(k - 3, 9 - k, 1)); return Math.round(Math.min(1, v) * 255).toString(16).padStart(2, '0'); };
        return '#' + f(0) + f(8) + f(4);
    }
    /** Dark smoke curling up off you, and a dark pool at your feet (some of the smoke goes in front). */
    function auraShadow(x, y, t, front) {
        if (!front) { l.fillStyle = PA('#140023', 0.45); l.beginPath(); l.ellipse(x, y, 10, 3, 0, 0, Math.PI * 2); l.fill(); }
        const n = front ? 6 : 14;
        for (let i = 0; i < n; i++) {
            const s = (t * 0.5 + hash(i + (front ? 40 : 0))) % 1;
            const sx = x + (hash(i + (front ? 9 : 5)) - 0.5) * (front ? 12 : 16) + Math.sin(t * 2 + i) * 3, sy = y - (front ? 4 : 2) - s * (front ? 22 : 30);
            l.fillStyle = i % 3 || front ? PA('#1e0532', (0.6 * (1 - s))) : PA('#8c32c8', (0.45 * (1 - s)));
            l.beginPath(); l.ellipse(sx, sy, 2 + s * 3, 1.5 + s * 2, 0, 0, Math.PI * 2); l.fill();
        }
    }
    /* Ultra: a thin bright edge hugging your outline exactly (your own shape, a pixel out), and
       quick afterimages of you when you move. Drawn from your own sprite on a little canvas. */
    let sil = null, tint = null;
    function silhouette(look, o, color, grow) {
        if (!sil) { sil = document.createElement('canvas'); sil.width = sil.height = 48; tint = document.createElement('canvas'); tint.width = tint.height = 48; }
        const s = sil.getContext('2d'), g = tint.getContext('2d'), keep = l;
        s.clearRect(0, 0, 48, 48);
        person(s, look, { ...o, x: 24, y: 40, noShadow: true });
        l = keep;
        g.clearRect(0, 0, 48, 48);
        g.globalCompositeOperation = 'source-over';
        // Grown by `grow` pixels, rounded (no square corners): every offset within that many steps.
        for (let dy = -grow; dy <= grow; dy++) for (let dx = -grow; dx <= grow; dx++) if ((dx || dy) && Math.abs(dx) + Math.abs(dy) <= grow) g.drawImage(sil, dx, dy);
        if (!grow) g.drawImage(sil, 0, 0);
        g.globalCompositeOperation = 'source-in';
        g.fillStyle = color; g.fillRect(0, 0, 48, 48);
        g.globalCompositeOperation = 'source-over';
        return tint;
    }
    function auraUltra(x, y, t, look, o, trail) {
        // Afterimages first (oldest, faintest), then the edge right round you.
        if (trail && trail.length) {
            const ghost = silhouette(look, o, P('#9cc8ff'), 0);
            l.save(); l.globalCompositeOperation = 'lighter';
            for (const [gx, gy, at] of trail) {
                const a = 1 - (t - at) / 0.35;
                if (a <= 0 || (Math.abs(gx - x) < 1 && Math.abs(gy - y) < 1)) continue;
                l.globalAlpha = 0.35 * a; l.drawImage(ghost, Math.round(gx - 24), Math.round(gy - 40));
            }
            l.restore();
        }
        const flick = 0.75 + 0.25 * Math.sin(t * 17) * Math.sin(t * 5.3);
        l.save();
        l.globalAlpha = 0.35 * flick; l.drawImage(silhouette(look, o, P('#6aa8ff'), 3), Math.round(x - 24), Math.round(y - 40));
        l.globalAlpha = 0.95 * flick; l.drawImage(silhouette(look, o, P('#e8f4ff'), 1), Math.round(x - 24), Math.round(y - 40));
        // A few silver flecks drifting up off you.
        l.globalCompositeOperation = 'lighter';
        for (let i = 0; i < 5; i++) {
            const s = (t * 0.8 + hash(i + 70)) % 1;
            l.globalAlpha = 0.9 * (1 - s);
            R(x + (hash(i + 71) - 0.5) * 12, y - 6 - s * 20, 1, 1, i % 2 ? '#ffffff' : P('#9cc8ff'));
        }
        l.restore();
    }
    const EARNED = { hearts: (...a) => auraHearts(...a), butterflies: (...a) => auraButterflies(...a), twinkle: (...a) => auraTwinkle(...a), heaven: (...a) => auraHeaven(...a),
        fire: (x, y, t, front) => auraFire(x, y, t, front, false), brimstone: (...a) => auraBrimstone(...a), hellfire: (...a) => auraHellfire(...a), storm: (...a) => auraStorm(...a) };
    /** An aura, behind the person (front false) or the bits over them (front true). */
    function aura(ctx, kind, color, x, y, t, front, look, o, trail) {
        l = ctx;
        const c = color === 'rainbow' ? hslHex((t * 120) % 360) : AURA_COLORS[color] || AURA_COLORS.yellow;
        shiftHue = color === 'rainbow' ? (t * 120) % 360 : AURA_COLORS[color] ? hexHsl(AURA_COLORS[color])[0] : null;
        if (front) {
            if (kind === 'shadow') auraShadow(x, y, t, true);
            if (kind === 'charge') auraLightning(x, y, t);
            if (kind === 'petals') auraPetals(x, y, t, true);
            if (EARNED[kind]) EARNED[kind](x, y, t, true);
            return;
        }
        if (EARNED[kind]) return EARNED[kind](x, y, t, false);
        if (kind === 'glow') auraGlow(x, y, t, c, 1);
        else if (kind === 'super') { auraGlow(x, y, t, c, 0.9); auraFlames(x, y, t, c, 1); }
        else if (kind === 'charge') { auraGlow(x, y, t, c, 1); auraFlames(x, y, t, c, 1.3); }
        else if (kind === 'rings') auraRings(x, y, t, c);
        else if (kind === 'rainbow') auraRainbow(x, y, t);
        else if (kind === 'shadow') auraShadow(x, y, t, false);
        else if (kind === 'ultra') auraUltra(x, y, t, look, o, trail);
        else if (kind === 'petals') auraPetals(x, y, t, false);
    }
    /** Flower petals blowing past on the wind: some behind you, some in front (front), drifting and turning. */
    function auraPetals(x, y, t, front) {
        const COL = [P('#ffb7d5'), P('#ff8fc0'), P('#fff0f6'), P('#ffd1e4'), P('#f7a1c4')];
        for (let i = front ? 1 : 0; i < 20; i += 2) {
            const k = ((t * (0.45 + (i % 3) * 0.12) + i * 0.137) % 1);           // how far across it's blown
            const px = x - 16 + k * 34 + Math.sin(t * 2 + i) * 1.5;
            const py = y - 20 + ((i * 7) % 18) + Math.sin(t * 3.1 + i * 1.7) * 3 + k * 4;
            const a = Math.min(1, k * 5, (1 - k) * 5);
            l.globalAlpha = a * (front ? 0.95 : 0.8);
            const c = COL[i % COL.length], flip = Math.floor(t * 6 + i) % 3;
            if (flip === 0) R(px, py, 2, 1, c); else if (flip === 1) { R(px, py, 1, 1, c); R(px + 1, py + 1, 1, 1, c); } else R(px, py, 1, 2, c);
        }
        l.globalAlpha = 1;
    }

    /* =========================================================
       PEOPLE — feet at (x, y); about 9 wide and 17 tall
       ========================================================= */
    /* Moves done on the floor — sleep (lying down), the worm and breakdancing: the person is drawn standing on a
       canvas of its own (feet at 20, 38; the middle of the body at 20, 30), then laid on the floor turned a
       quarter or half way round (whole quarter turns, so the pixels stay crisp). */
    const POSE = { w: 40, h: 44, cx: 20, cy: 30, fx: 20, fy: 38 };
    let poseCv = null, poseG = null, lieCv = null, lieG = null;
    /** Which way a dab points: the way they face, then the other way, swapping every 0.6 s or so. */
    const dabSide = (t, f) => (Math.floor(t / 0.6) % 2 ? -f : f);
    function floorMove(ctx, look, o, e) {
        if (!poseCv) {
            poseCv = document.createElement('canvas'); poseCv.width = POSE.w; poseCv.height = POSE.h; poseG = poseCv.getContext('2d');
            lieCv = document.createElement('canvas'); lieCv.width = 44; lieCv.height = 40; lieG = lieCv.getContext('2d');
        }
        const t = o.t, f = o.face < 0 ? -1 : 1, x = Math.round(o.x), y = Math.round(o.y);
        let inner = '_lie', ang = -f * Math.PI / 2, face = f, up = 4;
        if (e === 'breakdance') {
            // Round and round: a headstand (spinning on the head), then over on one side, the other, and back up on the head.
            const k = Math.floor(t * 6) % 4;
            inner = '_brk'; ang = [Math.PI, Math.PI, Math.PI / 2, -Math.PI / 2][k]; face = k === 1 ? -1 : 1; up = k < 2 ? 8 : 4;
        }
        poseG.clearRect(0, 0, POSE.w, POSE.h);
        person(poseG, look, { ...o, x: POSE.fx, y: POSE.fy, face, emote: inner, inner: true, noShadow: true, jumpT: null, dash: false, hover: 0 });
        l = ctx;
        R(x - 9, y - 1, 19, 2, 'rgba(0,0,0,0.45)');
        if (e === 'worm') {
            // Face down, a wave rippling along from the feet to the head.
            lieG.clearRect(0, 0, 44, 40);
            lieG.save(); lieG.translate(22, 20); lieG.rotate(ang); lieG.drawImage(poseCv, -POSE.cx, -POSE.cy); lieG.restore();
            for (let c = 0; c < 44; c++) {
                const along = f > 0 ? c : 43 - c, dy = Math.max(0, Math.round(3 * Math.sin(t * 7 - along * 0.45)));
                ctx.drawImage(lieCv, c, 0, 1, 40, x - 22 + c, y - 4 - 20 - dy, 1, 40);
            }
            return y - 12;
        }
        ctx.save(); ctx.translate(x, y - up); ctx.rotate(ang); ctx.drawImage(poseCv, -POSE.cx, -POSE.cy); ctx.restore();
        if (e === 'sleep') {                                            // Zs floating up from the head
            const k = (t * 0.8) % 1, hx = x - f * 9;
            l.globalAlpha = 1 - k;
            R(hx, y - 10 - Math.round(k * 6), 3, 1, '#ffffff'); R(hx + 1, y - 9 - Math.round(k * 6), 1, 1, '#ffffff'); R(hx, y - 8 - Math.round(k * 6), 3, 1, '#ffffff');
            l.globalAlpha = 1;
        }
        return y - (up === 8 ? 18 : 12);
    }
    /**
     * o = { x, y, face (1 right, -1 left), step (0/1 while walking), emote (wave dance jump sit cheer clap point spin headbang sleep
     *       robot worm breakdance moonwalk dab 67 egyptian), et (seconds into the emote), t, talk,
     *       part (3D, which builds each in blocks of its own: 'body' everything but what's on the back and the ride,
     *       'back' only what's on the back, 'ride' only the UFO; unset, all of it) }
     */
    function person(ctx, look, o) {
        l = ctx;
        const e0 = o.emote || '';
        const part = o.part || '';
        if (part === 'back' || part === 'ride') { if (e0 === 'sleep' || e0 === 'worm' || e0 === 'breakdance') return o.y; }
        if (!o.inner && (e0 === 'sleep' || e0 === 'worm' || e0 === 'breakdance')) return floorMove(ctx, look, o, e0);
        const L = look || {};
        const skin = SKIN[L.skin] || SKIN[0], hc = HAIR_COLOR[L.hairColor] || HAIR_COLOR[0];
        const sh = SHIRT[L.shirt] || SHIRT[0], pa = PANTS[L.pants] || PANTS[0];
        const t = o.t, e = o.emote || '';
        // Spinning turns them round and round; everyone else faces where they're going.
        const f = e === 'spin' ? (Math.floor(t * 8) % 2 ? 1 : -1) : o.face < 0 ? -1 : 1;
        let x = Math.round(o.x), y = Math.round(o.y), lift = 0;
        const jumpT = o.jumpT, mood = o.mood || '';
        if (e === 'jump') lift = Math.round(Math.abs(Math.sin(o.et * Math.PI / 0.6)) * 6);
        else if (e === 'dance') lift = Math.floor(t * 4) % 2;
        else if (e === 'cheer' || e === 'spin') lift = Math.floor(t * 5) % 2;
        else if (e === 'robot') lift = Math.floor(t * 3) % 2;                  // popping up and down, in steps
        else if (e === '67') lift = Math.floor(t * 4) % 2;                     // bobbing with the hands
        if (e === 'moonwalk') x -= f * Math.round(2 * Math.sin(t * 3));         // gliding back the way they're facing
        if (e === 'egyptian') x += f * Math.round(2 * Math.sin(t * 2.5));       // walking along the frieze, and back
        if (jumpT != null && jumpT >= 0 && jumpT < 0.6) lift = Math.max(lift, Math.round(Math.sin(jumpT / 0.6 * Math.PI) * 8));     // Space: a jump
        const ufo = L.ride === 1;
        if (ufo) lift += 2 + Math.round(Math.sin(t * 3) * 0.8 + 0.4) + Math.round(o.hover || 0);       // the UFO: always floating a little
        if (!o.noShadow && !part) R(x - 4, y - 1, 9, 2, 'rgba(0,0,0,0.45)');                   // shadow stays on the floor
        if (o.dash && !part) {                                                   // Shift: a dash, with speed lines behind
            const back = f > 0 ? -1 : 1;
            l.globalAlpha = 0.6;
            for (let i = 0; i < 3; i++) R(back > 0 ? x + 5 + i : x - 10 - i, y - 12 + i * 4, 6, 1, '#ffffff');
            l.globalAlpha = 1;
        }
        y -= lift;
        const sit = e === 'sit' || e === 'popcorn' || e === 'sip';      // (popcorn, sip: sitting watching the video channel)
        if (L.back && (!part || part === 'back')) backPiece(L.back, x, sit ? y + 1 : y, f, t, o.step === 0 || o.step === 1);
        if (part === 'back') return y;
        if (part === 'ride') { if (ufo) rideUfo(x, y, t, lift); return y; }
        if (sit) {
            R(x - 3 + (f > 0 ? 1 : -1), y - 3, 7, 2, pa);
            R(f > 0 ? x + 4 : x - 4, y - 3, 1, 2, '#15151c');
        } else {
            // Walking lifts one foot then the other; dancing too.
            const step = e === 'moonwalk' ? Math.floor(t * 3) % 2 : e === 'egyptian' ? Math.floor(t * 5) % 2 : o.step;     // stepping in place
            const walk = step === 0 || step === 1, dance = e === 'dance' ? Math.floor(t * 4) % 2 : -1;
            const la = walk ? step : dance === 1 ? 1 : 0, ra = walk ? 1 - step : dance === 0 ? 1 : 0;
            if (e === '_brk') {                                         // breakdancing: legs kicked out wide
                R(x - 5, y - 4, 2, 3, pa); R(x + 4, y - 4, 2, 3, pa); R(x - 2, y - 4, 5, 1, pa);
                R(x - 6, y - 2, 2, 1, '#15151c'); R(x + 5, y - 2, 2, 1, '#15151c');
            } else {
                R(x - 2, y - 4, 2, 4 - la, pa); R(x + 1, y - 4, 2, 4 - ra, pa);
                R(x - 2, y - 1 - la, 2, 1, '#15151c'); R(x + 1, y - 1 - ra, 2, 1, '#15151c');
            }
        }
        const by = sit ? y - 8 : y - 9;                                 // top of the body
        // The top: tee, hoodie, jacket, tank, suit or dress (the shirt colour runs through all of them).
        const top = L.top || 0, SUIT = '#26262e';
        const body = top === 4 ? SUIT : sh[0], sleeve = top === 3 ? skin : body;
        R(x - 3, by, 7, 5, body); R(x - 3, by, 7, 1, top === 4 ? '#3a3a46' : sh[1]);
        if (top === 1) { R(x - 3, by - 1, 7, 1, sh[1]); R(x - 1, by + 1, 1, 2, '#eeeeee'); R(x + 1, by + 1, 1, 2, '#eeeeee'); R(x - 2, by + 3, 5, 1, sh[1]); }
        else if (top === 2) { R(x - 1, by, 3, 5, '#e8e4f0'); R(x, by + 1, 1, 1, '#888'); R(x, by + 3, 1, 1, '#888'); }
        else if (top === 3) { R(x - 3, by, 1, 1, skin); R(x + 3, by, 1, 1, skin); }
        else if (top === 4) { R(x - 1, by, 3, 1, '#eeeeee'); R(x, by + 1, 1, 3, sh[1]); }
        else if (top === 5 && !sit) { R(x - 4, by + 4, 9, 3, sh[0]); R(x - 4, by + 6, 9, 1, sh[1]); }
        // Arms.
        const armUp = (side, wobble) => R(side < 0 ? x - 4 : x + 4, by - 3 - wobble, 1, 4, skin);
        const armDown = (side) => { R(side < 0 ? x - 4 : x + 4, by + 1, 1, 3, sleeve); R(side < 0 ? x - 4 : x + 4, by + 4, 1, 1, skin); };
        const armOut = (side) => { R(side < 0 ? x - 7 : x + 4, by + 1, 4, 1, sleeve); R(side < 0 ? x - 7 : x + 7, by + 1, 1, 1, skin); };
        if (e === 'wave') { armDown(-f); armUp(f, Math.floor(t * 6) % 2); }
        else if (e === 'cheer') { armUp(-1, 0); armUp(1, 0); }
        else if (e === 'dance') { const a = Math.floor(t * 2) % 2; if (a) { armUp(-1, 0); armDown(1); } else { armDown(-1); armUp(1, 0); } }
        else if (e === 'point') { armDown(-f); armOut(f); }
        else if (e === 'spin') { armOut(-1); armOut(1); }
        else if (e === 'clap') {
            R(x - 4, by + 1, 1, 2, sleeve); R(x + 4, by + 1, 1, 2, sleeve);
            if (Math.floor(t * 6) % 2) R(x - 1, by + 2, 3, 1, skin);                // hands together
            else { R(x - 3, by + 2, 1, 1, skin); R(x + 3, by + 2, 1, 1, skin); }
        }
        else if (e === 'headbang') { armUp(-1, 0); R(x + 4, by + 1, 1, 3, sleeve); R(x + 4, by + 4, 1, 1, skin); }
        else if (e === 'robot') {
            // Stiff elbows at right angles, one arm up and one forward, swapping in jerks.
            const k = Math.floor(t * 3) % 2, upS = k ? f : -f, fwd = -upS;
            R(upS < 0 ? x - 6 : x + 4, by + 1, 3, 1, sleeve); R(upS < 0 ? x - 6 : x + 6, by - 2, 1, 3, sleeve); R(upS < 0 ? x - 6 : x + 6, by - 3, 1, 1, skin);
            R(fwd < 0 ? x - 4 : x + 4, by + 1, 1, 2, sleeve); R(fwd < 0 ? x - 7 : x + 4, by + 3, 4, 1, sleeve); R(fwd < 0 ? x - 7 : x + 7, by + 3, 1, 1, skin);
        }
        else if (e === 'dab') {
            // One arm flung up and out, the other bent across the face (drawn after the head); then the other way, and back.
            const d = dabSide(t, f);
            for (let i = 0; i < 4; i++) R(x + d * (4 + i), by - i, 1, 1, i === 3 ? skin : sleeve);
            R(d > 0 ? x - 4 : x + 4, by - 1, 1, 2, sleeve);
        }
        else if (e === '_brk') { armOut(-1); armOut(1); }
        else if (e === 'popcorn' || e === 'sip') {
            // Snacking in front of the TV: the far hand rests in the lap, the near one goes to the mouth now and then (drawn after the head).
            armDown(-f);
            const up = e === 'popcorn' ? snackUp(o) : sipUp(o);
            if (!up) armDown(f);
        }
        else if (e === '67') {
            // Six, seven: both hands out in front, palms up, weighing it — one up while the other's down.
            const k = Math.floor(t * 4) % 2;
            for (const side of [-1, 1]) {
                const dy = (side < 0) === !!k ? -2 : 0, sx = side < 0 ? x - 4 : x + 4;
                R(sx, by + 1, 1, 2 + dy, sleeve);
                R(side < 0 ? x - 6 : x + 4, by + 2 + dy, 3, 1, sleeve); R(side < 0 ? x - 7 : x + 6, by + 1 + dy, 2, 1, skin);   // forearm, the palm up
            }
        }
        else if (e === 'egyptian') {
            // Walk like an Egyptian: elbows bent at right angles, one hand up by the face and one down at the waist,
            // both flat and pointing the way they're going; they swap now and then.
            const k = Math.floor(t / 1.2) % 2, hi = k ? 1 : -1;
            for (const side of [-1, 1]) {
                const sx = side < 0 ? x - 4 : x + 4, up = side === hi;
                if (up) { const ux = side < 0 ? x - 5 : x + 5; R(sx, by, 1, 1, sleeve); R(ux, by - 3, 1, 4, sleeve); R(f > 0 ? ux : ux - 3, by - 4, 4, 1, skin); }    // up: clear of the sliding head, hand flat over it
                else { R(sx, by + 1, 1, 3, sleeve); R(f > 0 ? sx : sx - 3, by + 4, 4, 1, skin); }                   // down: hand flat at the hip
            }
        }
        else { armDown(-1); armDown(1); }
        // Head, face.
        const hy = by - 6 + (e === 'headbang' && Math.floor(t * 8) % 2 ? 2 : 0) + (e === 'dab' ? 1 : 0);
        if (e === 'egyptian') x += Math.floor(t * 3) % 2 ? 1 : -1;          // the head sliding side to side (everything from here up)
        R(x - 3, hy, 7, 6, mood === 'sick' ? '#a8d08a' : skin);
        const ex = f > 0 ? [x, x + 2] : [x - 2, x];
        // Eyes, by how they feel.
        if (e === 'sleep' || e === '_lie') { R(ex[0] - 1, hy + 3, 2, 1, '#111'); R(ex[1], hy + 3, 2, 1, '#111'); }
        else if (e === 'robot') { R(ex[0], hy + 2, 1, 1, '#111'); R(ex[1], hy + 2, 1, 1, '#111'); }
        else if (mood === 'love') { for (const ey of ex) { R(ey - 1, hy + 2, 1, 1, '#ff3d6e'); R(ey + 1, hy + 2, 1, 1, '#ff3d6e'); R(ey, hy + 3, 1, 1, '#ff3d6e'); } }
        else if (mood === 'surprised') { R(ex[0], hy + 1, 1, 3, '#111'); R(ex[1], hy + 1, 1, 3, '#111'); }
        else if (mood === 'smug' || mood === 'happy') { R(ex[0], hy + 3, 1, 1, '#111'); R(ex[1], hy + 3, 1, 1, '#111'); R(ex[0], hy + 2, 1, 1, mood === 'happy' ? '#111' : 'rgba(0,0,0,0.35)'); R(ex[1], hy + 2, 1, 1, mood === 'happy' ? '#111' : 'rgba(0,0,0,0.35)'); }
        else if (mood === 'confused') { R(ex[0], hy + 2, 1, 2, '#111'); R(ex[1], hy + 3, 1, 1, '#111'); }
        else { R(ex[0], hy + 2, 1, 2, '#111'); R(ex[1], hy + 2, 1, 2, '#111'); }
        if (mood === 'angry') { R(ex[0] - 1, hy + 1, 2, 1, '#111'); R(ex[1], hy + 1, 2, 1, '#111'); }
        if (mood === 'cry' || mood === 'sad') { R(ex[0], hy + 4, 1, mood === 'cry' ? 2 : 1, '#6ab0ff'); if (mood === 'cry') R(ex[1], hy + 4, 1, 2, '#6ab0ff'); }
        if (mood === 'cool') { R(x - 3, hy + 2, 7, 1, '#111'); R(ex[0] - 1, hy + 2, 3, 2, '#111'); R(ex[1], hy + 2, 2, 2, '#111'); }
        // Face: beard, moustache, blush or freckles (drawn before the mouth so it shows through).
        switch (L.face) {
            case 1: R(x - 3, hy + 3, 7, 3, hc); R(x - 2, hy + 6, 5, 1, hc); break;
            case 2: R(x - 2, hy + 3, 5, 1, hc); break;
            case 3: R(ex[0] - 1, hy + 4, 1, 1, '#ff8a9a'); R(ex[1] + 1, hy + 4, 1, 1, '#ff8a9a'); break;
            case 4: R(ex[0] - 1, hy + 4, 1, 1, '#a0603a'); R(ex[0] + 1, hy + 4, 1, 1, '#a0603a'); R(ex[1] + 1, hy + 4, 1, 1, '#a0603a'); break;
        }
        // Mouth: talking, or how they feel.
        const mx = f > 0 ? x : x - 1;
        if (o.talk && Math.floor(t * 8) % 2) R(mx, hy + 4, 2, 1, '#6b2a2a');
        else if (mood === 'happy' || mood === 'love') { R(mx - 1, hy + 4, 4, 1, '#6b2a2a'); R(mx - 1, hy + 3, 1, 1, '#6b2a2a'); R(mx + 2, hy + 3, 1, 1, '#6b2a2a'); }
        else if (mood === 'sad' || mood === 'cry' || mood === 'sick') { R(mx, hy + 4, 2, 1, '#6b2a2a'); R(mx - 1, hy + 5, 1, 1, '#6b2a2a'); R(mx + 2, hy + 5, 1, 1, '#6b2a2a'); }
        else if (mood === 'surprised') R(mx, hy + 4, 2, 2, '#3a1414');
        else if (mood === 'angry') R(mx - 1, hy + 4, 4, 1, '#3a1414');
        else if (mood === 'smug') { R(mx, hy + 4, 3, 1, '#6b2a2a'); R(mx + 2, hy + 3, 1, 1, '#6b2a2a'); }
        else if (mood === 'confused') { R(mx - 1, hy + 4, 1, 1, '#6b2a2a'); R(mx, hy + 5, 1, 1, '#6b2a2a'); R(mx + 1, hy + 4, 1, 1, '#6b2a2a'); }
        else R(mx, hy + 4, 2, 1, 'rgba(90,40,40,0.55)');
        // Hair.
        switch (L.hair) {
            case 1: R(x - 3, hy - 1, 7, 2, hc); R(f > 0 ? x - 3 : x + 3, hy + 1, 1, 2, hc); break;
            case 2: R(x - 3, hy - 1, 7, 1, hc); R(x - 3, hy - 2, 1, 1, hc); R(x - 1, hy - 3, 1, 2, hc); R(x + 1, hy - 2, 1, 1, hc); R(x + 3, hy - 3, 1, 2, hc); break;
            case 3: R(x - 3, hy - 1, 7, 2, hc); R(x - 4, hy, 1, 7, hc); R(x + 4, hy, 1, 7, hc); break;
            case 4: R(x - 4, hy - 1, 9, 3, hc); break;
            case 5: R(x - 1, hy - 3, 2, 3, hc); break;
            case 6: R(x - 3, hy - 1, 7, 2, hc); R(x - 1, hy - 4, 3, 3, hc); break;
        }
        if (top === 1 && e !== 'headbang') { R(x - 4, hy + 1, 1, 5, sh[1]); R(x + 4, hy + 1, 1, 5, sh[1]); }   // the hood around the face
        // Extras.
        switch (L.extra) {
            case 1: R(x - 3, hy - 2, 7, 2, sh[1]); R(f > 0 ? x + 1 : x - 5, hy, 5, 1, sh[1]); break;
            case 2: R(x - 3, hy - 2, 7, 1, '#222'); R(x - 4, hy + 1, 1, 3, '#444'); R(x + 4, hy + 1, 1, 3, '#444'); break;
            case 3: R(x - 3, hy + 2, 7, 1, '#111'); R(ex[0] - 1, hy + 2, 3, 2, '#111'); R(ex[1], hy + 2, 2, 2, '#111'); break;
            case 4: R(x - 2, hy - 3, 5, 2, '#f5c542'); R(x - 2, hy - 4, 1, 1, '#f5c542'); R(x, hy - 4, 1, 1, '#f5c542'); R(x + 2, hy - 4, 1, 1, '#f5c542'); break;
            case 5: R(x - 3, hy - 2, 7, 3, '#3b7dd8'); R(x - 3, hy, 7, 1, '#2a5aa0'); R(x, hy - 3, 1, 1, '#ffffff'); break;
            case 6: R(x + 1, hy - 2, 2, 2, '#ff4f9a'); R(x + 4, hy - 2, 2, 2, '#ff4f9a'); R(x + 3, hy - 1, 1, 1, '#c02a6a'); break;          // bow
            case 7: R(x - 2, hy - 4, 5, 1, '#ffe066'); R(x - 3, hy - 3, 1, 1, '#ffe066'); R(x + 3, hy - 3, 1, 1, '#ffe066'); break;          // halo
            case 8: R(x - 3, hy - 2, 1, 2, '#c0392b'); R(x - 4, hy - 3, 1, 1, '#c0392b'); R(x + 3, hy - 2, 1, 2, '#c0392b'); R(x + 4, hy - 3, 1, 1, '#c0392b'); break;   // horns
            case 9: R(x - 2, hy - 1, 5, 1, '#5aa0ff'); R(x - 1, hy - 3, 3, 2, '#ff6bd0'); R(x, hy - 4, 1, 1, '#ffd34a'); R(x, hy - 5, 1, 1, '#ffffff'); break;   // party hat
            case 10: R(x - 4, hy - 1, 3, 3, '#ff7ccc'); R(x - 3, hy, 1, 1, '#ffd34a'); break;                                                // flower
            case 11:                                                                                                                         // a burger hat
                R(x - 3, hy - 2, 7, 1, '#d9893a'); R(x - 3, hy - 3, 7, 1, '#6b3a1f'); R(x - 4, hy - 3, 1, 1, '#ffcc33'); R(x - 3, hy - 4, 7, 1, '#5fd14f');
                R(x - 3, hy - 6, 7, 2, '#e89a45'); R(x - 2, hy - 7, 5, 1, '#e89a45'); R(x - 1, hy - 6, 1, 1, '#fff2c8'); R(x + 2, hy - 6, 1, 1, '#fff2c8'); break;
            case 12:                                                                                                                         // flower crown (nice points)
                R(x - 3, hy - 1, 7, 1, '#4fae4a');
                ['#ff7ccc', '#ffd34a', '#ffffff', '#ff9ad2'].forEach((c, i) => { R(x - 3 + i * 2, hy - 2, 1, 1, c); R(x - 3 + i * 2, hy - 3, 1, 1, i % 2 ? '#ffe9f4' : c); });
                break;
            case 13:                                                                                                                         // tiara (nice points)
                R(x - 2, hy - 2, 5, 1, '#e8e8f0'); R(x - 2, hy - 3, 1, 1, '#e8e8f0'); R(x + 2, hy - 3, 1, 1, '#e8e8f0'); R(x, hy - 4, 1, 1, '#e8e8f0');
                R(x, hy - 3, 1, 1, Math.floor(t * 3) % 4 ? '#5ad0ff' : '#ffffff'); break;
            case 14:                                                                                                                         // skull mask (ebil points)
                R(x - 3, hy + 1, 7, 5, '#ece8dc'); R(ex[0] - 1, hy + 2, 2, 2, '#111'); R(ex[1], hy + 2, 2, 2, '#111'); R(mx, hy + 4, 1, 1, '#333');
                R(x - 2, hy + 5, 5, 1, '#ece8dc'); R(x - 1, hy + 5, 1, 1, '#555'); R(x + 1, hy + 5, 1, 1, '#555'); break;
            case 15:                                                                                                                         // demon horns (ebil points)
                for (const s of [-1, 1]) {
                    R(x + s * 3, hy - 1, 1, 1, '#5a1414'); R(x + s * 4, hy - 2, 1, 2, '#6a1818'); R(x + s * 5, hy - 4, 1, 2, '#8a2020');
                    R(x + s * 4, hy - 5, 1, 1, '#b02a2a'); R(x + s * 3, hy - 6, 1, 1, '#e0d0b0');
                }
                break;
            case 16:                                                                                                                         // crown of flames (999 ebil)
                for (let i = 0; i < 5; i++) {
                    const fh = 2 + Math.round(hash(i * 7 + Math.floor(t * 12)) * 3);
                    R(x - 2 + i, hy - 3 - fh, 1, fh, i % 2 ? '#ffb020' : '#ff5a10'); R(x - 2 + i, hy - 3 - fh, 1, 1, '#ffe080');
                }
                R(x - 2, hy - 3, 5, 2, '#2a2a2a'); R(x - 2, hy - 4, 1, 1, '#2a2a2a'); R(x, hy - 4, 1, 1, '#2a2a2a'); R(x + 2, hy - 4, 1, 1, '#2a2a2a');
                R(x, hy - 2, 1, 1, '#ff2a2a'); break;
        }
        // Glowing eyes (666 nice points): white-hot, a golden glow round them, over anything on the face. Shut when asleep.
        if (L.face === 5 && e !== 'sleep' && e !== '_lie') {
            const p = 0.75 + 0.25 * Math.sin(t * 4);
            l.save(); l.globalCompositeOperation = 'lighter';
            for (const ey of ex) { l.globalAlpha = 0.5 * p; R(ey - 1, hy + 2, 1, 2, '#ffc020'); R(ey + 1, hy + 2, 1, 2, '#ffc020'); R(ey, hy + 1, 1, 1, '#ffc020'); R(ey, hy + 4, 1, 1, '#ffc020'); }
            l.restore();
            for (const ey of ex) { R(ey, hy + 2, 1, 2, '#ffe680'); R(ey, hy + 2, 1, 1, '#ffffff'); }
        }
        if (e === 'dab') { const d = dabSide(t, f); R(d > 0 ? x - 4 : x + 1, hy + 2, 4, 1, sleeve); R(d > 0 ? x : x + 1, hy + 2, 1, 1, skin); }    // the elbow over the face
        if (e === 'popcorn') {
            // A striped bucket in the lap; a hand to the mouth with a kernel, then chewing.
            const bx = f > 0 ? x + 2 : x - 5, up = snackUp(o);
            R(bx, by + 1, 4, 4, '#f2eee4'); R(bx, by + 1, 1, 4, '#d0302a'); R(bx + 2, by + 1, 1, 4, '#d0302a');
            R(bx, by, 4, 1, '#fff2b0'); R(bx + 1, by - 1, 2, 1, '#fff2b0');
            if (up) { R(f > 0 ? x + 3 : x - 3, by - 2, 1, 3, sleeve); R(mx + (f > 0 ? 1 : 0), hy + 4, 1, 1, skin); R(mx + (f > 0 ? 0 : 1), hy + 4, 1, 1, '#fff2b0'); }
            else R(bx + 1, by, 1, 1, skin);
        }
        if (e === 'sip') {
            // A bottle of water: up to the mouth, tipped, then back down in the hand.
            if (sipUp(o)) { R(f > 0 ? x + 3 : x - 3, by - 2, 1, 3, sleeve); R(f > 0 ? x + 2 : x - 5, hy + 2, 4, 2, '#bfe8ff'); R(f > 0 ? x + 1 : x - 1, hy + 3, 1, 1, '#3a8ad8'); R(f > 0 ? x + 3 : x - 4, hy + 2, 2, 1, '#e8f8ff'); }
            else { R(f > 0 ? x + 4 : x - 5, by + 1, 2, 4, '#bfe8ff'); R(f > 0 ? x + 4 : x - 5, by, 2, 1, '#3a8ad8'); R(f > 0 ? x + 4 : x - 5, by + 2, 1, 2, '#e8f8ff'); }
        }
        // A cheer: sparkles twinkling round them.
        if (e === 'cheer') {
            const C = ['#ffe14d', '#ffffff', '#ff8ac8', '#7ef0ff'];
            for (let i = 0; i < 4; i++) {
                const a = t * 3 + i * Math.PI / 2, sx = x + Math.round(Math.cos(a) * 8), sy = hy + 1 + Math.round(Math.sin(a) * 4);
                R(sx, sy, 1, 1, C[i]);
                if ((Math.floor(t * 6) + i) % 2) { R(sx - 1, sy, 3, 1, C[i]); R(sx, sy - 1, 1, 3, C[i]); }
            }
        }
        // Asleep (sitting, from an older room): Zs floating up.
        if (e === 'sleep') {
            const k = (t * 0.8) % 1;
            l.globalAlpha = 1 - k;
            R(x + 4, hy - 2 - Math.round(k * 6), 3, 1, '#ffffff'); R(x + 5, hy - 1 - Math.round(k * 6), 1, 1, '#ffffff'); R(x + 4, hy - Math.round(k * 6), 3, 1, '#ffffff');
            l.globalAlpha = 1;
        }
        if (ufo && !part) rideUfo(x, y, t, lift);
        return hy - lift;                                              // where a bubble goes
    }
    /** Snacking: is the hand up at the mouth now? (Popcorn every 1.6 s, a sip every 2.4 s, from when they started.) */
    function snackUp(o) { const k = ((o.et != null ? o.et : o.t) % 1.6 + 1.6) % 1.6; return k > 0.2 && k < 0.7; }
    function sipUp(o) { const k = ((o.et != null ? o.et : o.t) % 2.4 + 2.4) % 2.4; return k > 0.3 && k < 1.3; }
    /** The UFO they ride (5 abductions): a saucer round their legs, lights going round, a glow underneath. Feet at (x, y). */
    function rideUfo(x, y, t, lift) {
        for (let j = 0; j < Math.max(1, lift - 2); j++) {                          // the glow down to the floor, flickering
            l.globalAlpha = (0.1 + 0.12 * ((Math.floor(t * 12) + j) % 3 === 0)) * Math.min(1, lift / 4);
            R(x - 1 - (j > 3), y + j, 3 + 2 * (j > 3), 1, '#8dffb4');
        }
        l.globalAlpha = 1;
        R(x - 4, y - 6, 9, 1, '#d8dee8');
        R(x - 6, y - 5, 13, 1, '#c3cad6'); R(x - 5, y - 5, 3, 1, '#eef2f8');
        R(x - 7, y - 4, 15, 2, '#8c95a8');
        for (let i = 0; i < 5; i++) R(x - 6 + i * 3, y - 4, 1, 1, (Math.floor(t * 6) + i) % 3 === 0 ? '#ff5a5a' : (Math.floor(t * 6) + i) % 3 === 1 ? '#ffe34a' : '#5aff8a');
        R(x - 5, y - 2, 11, 1, '#5d6578');
        R(x - 2, y - 1, 5, 1, '#3e4454'); R(x - 1, y - 1, 3, 1, '#9dffc0');
    }

    /* ---------- ayy lmao (web/hall/hall.js, engine/hall-ayy.js) ---------- */
    const ALIEN = ['  ggggg  ', ' gGGgggg ', 'gGgggggdg', 'ggggggggd', 'gEEgggEEd', 'gEwEgEwEd', 'gEEEgEEEd', ' gEEgEEd ', '  gmmgd  ', '   ggd   '];
    const ALIEN_C = { g: '#7ddc5a', G: '#b4f58e', d: '#4f9e36', E: '#101418', w: '#ffffff', m: '#2a5a1e' };
    /** An alien head, (cx, cy) its middle, s a pixel, on any canvas (the room's, or the screen). */
    function alienHead(ctx, cx, cy, s, alpha = 1) {
        const x0 = Math.round(cx - 4.5 * s), y0 = Math.round(cy - 5 * s);
        ctx.save(); ctx.globalAlpha = alpha;
        ALIEN.forEach((r, j) => [...r].forEach((k, i) => { if (ALIEN_C[k]) { ctx.fillStyle = ALIEN_C[k]; ctx.fillRect(x0 + Math.round(i * s), y0 + Math.round(j * s), Math.ceil(s), Math.ceil(s)); } }));
        ctx.restore();
    }
    /** A crop circle burnt into the floor where the UFO took someone: (x, y) its middle, a 0–1 (fading out). */
    function cropCircle(x, y, a) {
        x = Math.round(x); y = Math.round(y);
        const ring = (rx, ry, c, gap) => {
            for (let i = 0, n = Math.round(rx * 4); i < n; i++) {
                if (gap && i % gap === 0) continue;
                const k = i / n * Math.PI * 2;
                R(x + Math.round(Math.cos(k) * rx), y + Math.round(Math.sin(k) * ry), 1, 1, c);
            }
        };
        l.globalAlpha = a * 0.22;
        for (let j = -5; j <= 5; j++) { const w = Math.round(15 * Math.sqrt(1 - (j / 6) ** 2)); R(x - w, y + j, w * 2 + 1, 1, '#b8e07a'); }   // the flattened patch
        l.globalAlpha = a * 0.75;
        ring(16, 6, '#d8f59a'); ring(10, 3.7, '#a6d46a', 7); ring(4, 1.5, '#d8f59a');
        R(x, y, 1, 1, '#f2ffd0');
        for (const s of [-1, 1]) { R(x + s * 20, y, 1, 1, '#d8f59a'); R(x + s * 21, y - 1, 1, 1, '#a6d46a'); R(x + s * 21, y + 1, 1, 1, '#a6d46a'); R(x + s * 22, y, 1, 1, '#a6d46a'); }   // little ones either side
        l.globalAlpha = 1;
    }
    /** Away (/afk): a little white flag on a pole over their head (top: the top of their head), waving, AFK on it. */
    const AFK_TXT = ['.#..###.#.#', '#.#.#...##.', '###.##..#.#', '#.#.#...#.#'];   // A F K, 3×4 each
    /**
     * A CRT on a low stand, its screen toward the room, for someone who's opened a game others can join (they sit
     * beside it). (x, y): the middle of its base on the floor. game: what's on the screen ('kart': a road rushing by;
     * anything else: a blinking cursor). Returns the top of the set.
     */
    function crt(x, y, t, game) {
        R(x - 7, y - 1, 14, 2, 'rgba(0,0,0,0.35)');
        R(x - 5, y - 4, 10, 4, '#000'); R(x - 4, y - 4, 8, 3, '#6a4420'); R(x - 4, y - 4, 8, 1, '#8a5a2a');      // the stand
        R(x - 9, y - 18, 18, 15, '#000'); R(x - 8, y - 17, 16, 13, '#3a3846'); R(x - 8, y - 17, 16, 1, '#5a5868');
        R(x + 5, y - 6, 2, 1, '#ff4040');                                                                       // the power light
        R(x - 4, y - 21, 1, 3, '#000'); R(x + 4, y - 22, 1, 4, '#000');                                         // rabbit ears
        const sx = x - 6, sy = y - 15, sw = 11, sh = 8;
        if (game === 'kart') {
            R(sx, sy, sw, sh, '#140c2a'); R(sx, sy, sw, 3, '#2a1f58');
            for (let r = 0; r < 5; r++) { const half = 1 + r; R(sx + 5 - half, sy + 3 + r, half * 2 + 1, 1, '#4a4858'); R(sx + 5 - half, sy + 3 + r, 1, 1, '#ff4fd8'); R(sx + 5 + half, sy + 3 + r, 1, 1, '#39e6ff'); }
            const dash = Math.floor(t * 8) % 3; R(sx + 5, sy + 3 + dash * 2, 1, 1, '#ffffff');
            R(sx + 4, sy + 6, 3, 2, '#ffd34a'); R(sx + 4 + (Math.floor(t * 3) % 2), sy + 6, 1, 1, '#ff4040');
        } else { R(sx, sy, sw, sh, '#062a06'); if (Math.floor(t * 2) % 2) R(sx + 2, sy + 5, 2, 1, '#33ff66'); }
        l.globalAlpha = 0.12 + 0.06 * Math.sin(t * 9); R(sx, sy, sw, sh, '#ffffff'); l.globalAlpha = 1;          // the flicker
        for (let r = 0; r < sh; r += 2) { l.globalAlpha = 0.18; R(sx, sy + r, sw, 1, '#000'); l.globalAlpha = 1; }   // scanlines
        return y - 22;
    }
    function afkFlag(x, top, t) {
        x = Math.round(x); top = Math.round(top);
        const px = x + 4, y = top - 9;
        R(px, y, 1, 10, '#8a7a5a'); R(px, y - 1, 1, 1, '#ffd34a');
        for (let i = 0; i < 14; i++) {                                          // the cloth
            const dy = i < 12 ? 0 : Math.round(Math.sin(t * 6 - i) * 0.7 + 0.3);         // the far edge flutters
            R(px + 1 + i, y + dy, 1, 6, i % 4 === 3 ? '#ece8f2' : '#ffffff');
            AFK_TXT.forEach((r, j) => { if (i >= 1 && r[i - 1] === '#') R(px + 1 + i, y + dy + 1 + j, 1, 1, '#3a2c5a'); });
        }
    }
    /** The UFO that takes people: (x, y) the middle of its saucer, an alien in the dome; beam 0–1 down to y + reach. */
    function ufo(x, y, t, beam, reach) {
        x = Math.round(x); y = Math.round(y);
        if (beam > 0) {
            const h = Math.max(4, Math.round(reach || 30));
            for (let j = 0; j < h; j++) {
                const w = 5 + Math.round(j / h * 9);
                l.globalAlpha = beam * (0.22 + 0.12 * ((Math.floor(t * 14) + j) % 4 === 0));
                R(x - w, y + 5 + j, w * 2 + 1, 1, '#9dffc0');
            }
            l.globalAlpha = 1;
        }
        // The dome, with him inside.
        l.globalAlpha = 0.9; R(x - 5, y - 9, 11, 9, '#2a4a5c'); R(x - 4, y - 10, 9, 1, '#2a4a5c'); l.globalAlpha = 1;
        alienHead(l, x, y - 5, 0.8);
        l.globalAlpha = 0.35; R(x - 5, y - 9, 11, 9, '#9fe8ff'); R(x - 4, y - 10, 9, 1, '#9fe8ff'); R(x - 3, y - 8, 2, 3, '#ffffff'); l.globalAlpha = 1;
        // The saucer.
        R(x - 11, y, 23, 1, '#e2e8f0'); R(x - 14, y + 1, 29, 1, '#b8c0ce'); R(x - 10, y + 1, 6, 1, '#f4f7fb');
        R(x - 15, y + 2, 31, 2, '#7f889c');
        for (let i = 0; i < 8; i++) R(x - 14 + i * 4, y + 2, 2, 1, (Math.floor(t * 8) + i) % 2 ? '#ffe34a' : '#ff5a5a');
        R(x - 11, y + 4, 23, 1, '#555d70'); R(x - 5, y + 5, 11, 1, '#3a4050'); R(x - 2, y + 5, 5, 1, beam > 0 ? '#c8ffd8' : '#5aff8a');
    }

    /** What's on their back (behind them): wings, a tail or a cape. Feet at (x, y), facing f. */
    function backPiece(k, x, y, f, t, walking) {
        // A wing on each side: rows of feathers (widths out from the body), flapping.
        const wing = (rows, top, cols, flap) => {
            const up = flap ? Math.round(Math.sin(t * flap) * 1.2) : 0;
            for (const s of [-1, 1]) rows.forEach((w, i) => {
                const yy = top + i - (i < 3 ? up : 0);
                R(s < 0 ? x - 3 - w : x + 4, yy, w, 1, cols[Math.min(cols.length - 1, i % cols.length)]);
            });
        };
        if (k === 1) wing([2, 4, 5, 5, 4, 3, 2, 1], y - 16, ['#ffffff', '#f2f2ff', '#dfe4f5'], 4);                       // angel wings
        else if (k === 2) {                                                                                               // fairy wings: see-through
            l.globalAlpha = 0.65;
            wing([3, 4, 5, 4, 2], y - 17, ['#a8f0ff', '#c8f8ff', '#ffb0f0'], 9);
            wing([2, 3, 2], y - 11, ['#ffb0f0', '#ffd0f8'], 9);
            l.globalAlpha = 1;
        } else if (k === 3) {                                                                                             // seraph wings: big and golden, glowing
            l.globalAlpha = 0.35; wing([3, 5, 7, 8, 8, 7, 6, 4, 3, 1], y - 20, ['#fff3b0'], 3); l.globalAlpha = 1;
            wing([2, 4, 6, 7, 7, 6, 5, 3, 2], y - 19, ['#fff8d8', '#ffe680', '#ffd34a'], 3);
        } else if (k === 4) {                                                                                             // devil tail, wagging
            const b = -f, w = Math.round(Math.sin(t * 5));
            R(x + b * 3, y - 6, 1, 1, '#a0141e'); R(x + b * 4, y - 5, 1, 1, '#a0141e'); R(x + b * 5, y - 5, 1, 1, '#a0141e');
            R(x + b * 6, y - 6 + w, 1, 1, '#a0141e'); R(x + b * 7, y - 7 + w, 1, 1, '#a0141e');
            R(x + b * 7 - (b < 0 ? 2 : 0), y - 9 + w, 3, 2, '#c0392b'); R(x + b * 8, y - 10 + w, 1, 1, '#c0392b');
        } else if (k === 5) {                                                                                             // bat wings: membranes and bones
            wing([1, 3, 5, 6, 6, 4, 2], y - 16, ['#3a1440', '#2a1030'], 5);
            for (const s of [-1, 1]) { R(s < 0 ? x - 9 : x + 4, y - 14, 6, 1, '#120612'); R(s < 0 ? x - 5 : x + 8, y - 11, 1, 1, '#120612'); R(s < 0 ? x - 8 : x + 7, y - 11, 1, 2, '#120612'); }
        } else if (k === 6) {                                                                                             // villain cape, flowing out behind
            const b = -f, wave = walking ? Math.floor(t * 8) % 2 : 0;
            R(x - 5, y - 11, 11, 10, '#1a0a14');
            R(x + b * 5 - (b < 0 ? 1 : 0), y - 9, 2, 8 + wave, '#1a0a14');
            R(b < 0 ? x - 5 : x + 5, y - 11, 1, 9, '#a0122a');
            R(x - 4, y - 12, 9, 1, '#a0122a');
        }
    }

    /* ---------- auras earned with nice and ebil points (web/hall/hall.js REWARDS) ---------- */
    /** Fire: real flames up from the feet, white-hot at the root, embers and a little smoke. */
    function auraFire(x, y, t, front, big) {
        const tick = Math.floor(t * 14), W2 = big ? 11 : 8, H2 = big ? 34 : 22;
        l.save(); l.globalCompositeOperation = 'lighter';
        for (let dx = -W2; dx <= W2; dx++) {
            if (front && (Math.abs(dx) > W2 - 2 || hash(dx + tick) < 0.5)) continue;           // in front: just a few low tongues
            const e = Math.cos(dx / (W2 + 1) * Math.PI / 2), hh = (front ? 6 : H2) * e * (0.6 + 0.4 * hash(dx * 3 + tick));
            for (let i = 0; i < hh; i++) {
                const k = i / Math.max(1, hh);
                l.fillStyle = k < 0.2 ? PA('#fff4a0', 0.55) : k < 0.5 ? PA('#ffaa1e', 0.5) : k < 0.8 ? PA('#ff4610', 0.42) : PA('#a01010', 0.3);
                l.fillRect(Math.round(x + dx + Math.sin(t * 9 + i * 0.5 + dx) * k * 1.5), Math.round(y - 1 - i), 1, 1);
            }
        }
        l.restore();
        if (front) return;
        for (let i = 0; i < (big ? 14 : 8); i++) {                                                // embers, then smoke
            const s = (t * 0.9 + hash(i + 5)) % 1;
            l.globalAlpha = 1 - s; R(x + (hash(i + 9) - 0.5) * W2 * 2.4 + Math.sin(t * 3 + i) * 2, y - 8 - s * H2 * 1.3, 1, 1, i % 2 ? P('#ffd040') : P('#ff6020'));
        }
        l.fillStyle = '#2a2024';
        for (let i = 0; i < 3; i++) { const s = (t * 0.4 + i / 3) % 1; puff(x + Math.sin(t + i * 2) * 4, y - H2 - s * 14, 4 + s * 4, 2 + s * 2, 0.35 * (1 - s)); }
        l.globalAlpha = 1;
    }
    /** Little pixel hearts floating up round you. */
    function heart(x, y, c) { R(x, y, 1, 1, c); R(x + 2, y, 1, 1, c); R(x, y + 1, 3, 1, c); R(x + 1, y + 2, 1, 1, c); }
    function auraHearts(x, y, t, front) {
        for (let i = front ? 1 : 0; i < 10; i += 2) {
            const s = (t * 0.5 + hash(i + 20)) % 1;
            l.globalAlpha = Math.min(1, s * 4, (1 - s) * 2);
            heart(Math.round(x - 10 + hash(i + 21) * 18 + Math.sin(t * 2 + i) * 2), Math.round(y - 4 - s * 26), [P('#ff3d6e'), P('#ff7ca8'), P('#ffb3c8')][i % 3]);
        }
        l.globalAlpha = 1;
    }
    /** Butterflies flitting round you, wings opening and shutting. */
    function auraButterflies(x, y, t, front) {
        const COL = [[P('#ffb020'), P('#ff7a00')], [P('#5ad0ff'), P('#2a7cff')], [P('#ff7ccc'), P('#d14fff')]];
        for (let i = 0; i < 3; i++) {
            const a = t * (0.9 + i * 0.2) + i * 2.1, bx = x + Math.cos(a) * 11, by = y - 12 + Math.sin(a * 1.7) * 7;
            if ((Math.sin(a) > 0) !== front) continue;                                      // the near side of the circle in front
            const open = Math.floor(t * 10 + i) % 2, [c1, c2] = COL[i];
            R(bx, by, 1, 2, '#2a1a10');
            if (open) { R(bx - 2, by - 1, 2, 2, c1); R(bx + 1, by - 1, 2, 2, c1); R(bx - 1, by + 1, 1, 1, c2); R(bx + 1, by + 1, 1, 1, c2); }
            else { R(bx - 1, by - 1, 1, 2, c1); R(bx + 1, by - 1, 1, 2, c1); }
        }
    }
    /** Twinkle: stars glinting on and off all round you, and two gold ones going round. */
    function auraTwinkle(x, y, t, front) {
        l.save(); l.globalCompositeOperation = 'lighter';
        for (let i = front ? 1 : 0; i < 12; i += 2) {
            const s = (t * 0.8 + hash(i + 40)) % 1, k = Math.sin(s * Math.PI);
            const sx = x - 12 + hash(i + 41) * 24, sy = y - 26 + hash(i + 42) * 26;
            l.globalAlpha = k; R(sx, sy, 1, 1, '#ffffff');
            if (k > 0.6) { R(sx - 1, sy, 1, 1, P('#fff3a0')); R(sx + 1, sy, 1, 1, P('#fff3a0')); R(sx, sy - 1, 1, 1, P('#fff3a0')); R(sx, sy + 1, 1, 1, P('#fff3a0')); }
        }
        l.restore();
        for (let i = 0; i < 2; i++) {
            const a = t * 2 + i * Math.PI;
            if ((Math.sin(a) > 0) !== front) continue;
            const sx = x + Math.cos(a) * 10, sy = y - 10 + Math.sin(a) * 3;
            R(sx, sy - 1, 1, 3, P('#ffd34a')); R(sx - 1, sy, 3, 1, P('#ffd34a'));
        }
        l.globalAlpha = 1;
    }
    /** Heaven: a shaft of light down on you from above, and feathers drifting down. */
    function auraHeaven(x, y, t, front) {
        if (!front) {
            const g = l.createLinearGradient(0, 0, 0, y);
            const p = 0.8 + 0.2 * Math.sin(t * 2);
            g.addColorStop(0, PA('#fff8c8', 0)); g.addColorStop(0.6, PA('#fff8c8', 0.16 * p)); g.addColorStop(1, PA('#fff8c8', 0.34 * p));
            l.save(); l.globalCompositeOperation = 'lighter'; l.fillStyle = g;
            l.beginPath(); l.moveTo(x - 6, 0); l.lineTo(x + 6, 0); l.lineTo(x + 11, y); l.lineTo(x - 11, y); l.fill(); l.restore();
            auraGlow(x, y, t, P('#fff3b0'), 1);
        }
        for (let i = front ? 1 : 0; i < 8; i += 2) {
            const s = (t * 0.25 + hash(i + 60)) % 1, fx = x - 12 + hash(i + 61) * 24 + Math.sin(t * 2 + i) * 3, fy = y - 34 + s * 34;
            l.globalAlpha = Math.min(1, s * 5, (1 - s) * 5);
            R(fx, fy, 2, 1, '#ffffff'); R(fx + (Math.floor(t * 2 + i) % 2 ? 2 : -1), fy + 1, 1, 1, P('#e0e4f5'));
        }
        l.globalAlpha = 1;
    }
    /** Brimstone: a glowing crack in the floor round you, embers and dark red smoke. */
    function auraBrimstone(x, y, t, front) {
        if (!front) {
            const p = 0.6 + 0.4 * Math.sin(t * 4);
            for (let i = 0; i < 14; i++) {
                const a = i / 14 * Math.PI * 2, r = 8 + hash(i + 80) * 4;
                l.globalAlpha = p; R(x + Math.cos(a) * r, y + Math.sin(a) * r * 0.3, 2, 1, i % 3 ? P('#ff4a10') : P('#ffb020'));
            }
            l.fillStyle = P('#5a1010');
            for (let i = 0; i < 5; i++) { const s = (t * 0.45 + hash(i + 82)) % 1; puff(x + (hash(i + 83) - 0.5) * 16 + Math.sin(t + i) * 3, y - 2 - s * 24, 1.5 + s * 3, 1 + s * 2, 0.3 * (1 - s)); }
        }
        for (let i = front ? 1 : 0; i < 10; i += 2) {
            const s = (t * 1.1 + hash(i + 85)) % 1;
            l.globalAlpha = 1 - s; R(x + (hash(i + 86) - 0.5) * 18, y - 2 - s * 26, 1, 1, i % 4 ? P('#ff6020') : P('#ffd040'));
        }
        l.globalAlpha = 1;
    }
    /** Hellfire: towering flames, a ring of lava in the floor. */
    function auraHellfire(x, y, t, front) {
        if (!front) {
            for (let i = 0; i < 22; i++) {
                const a = i / 22 * Math.PI * 2;
                l.globalAlpha = 0.7 + 0.3 * Math.sin(t * 6 + i);
                R(x + Math.cos(a) * 13, y + Math.sin(a) * 4, 2, 1, i % 2 ? P('#ff3a00') : P('#ffc030'));
            }
            l.globalAlpha = 1;
        }
        auraFire(x, y, t, front, true);
    }
    /** Storm: a dark cloud over your head, rain, and red lightning striking down now and then. */
    function auraStorm(x, y, t, front) {
        const cy = y - 30;
        if (front) {
            if (Math.floor(t * 6) % 9 === 0) {                                               // the strike
                const seed = Math.floor(t * 6);
                let px = x + (hash(seed) - 0.5) * 10, py = cy + 3;
                l.globalAlpha = 0.95;
                while (py < y) { R(px, py, 1, 3, P('#ff3040')); R(px + 1, py, 1, 1, P('#ffd0d0')); px += Math.round(hash(seed + py) * 2 - 1) * 2; py += 3; }
                l.globalAlpha = 1;
            }
            return;
        }
        for (let i = 0; i < 9; i++) { const s = (t * 2 + hash(i + 90)) % 1; l.globalAlpha = 0.6; R(x - 9 + hash(i + 91) * 18, cy + 3 + s * (y - cy - 3), 1, 2, P('#8fb0d8')); }
        l.globalAlpha = 1;
        // The cloud: dark, lit a little on top, rumbling.
        const r = Math.round(Math.sin(t * 9));
        for (const [dx, dy, w, h, c] of [[-9, 1, 18, 3, '#3a3846'], [-7, -1, 7, 3, '#4a4858'], [0, -2, 8, 4, '#4a4858'], [-4, -3, 5, 2, '#5c5a6c'], [2, -4, 4, 2, '#5c5a6c'], [-8, 3, 16, 1, '#2a2834']])
            R(x + dx + r, cy + dy, w, h, c);
    }

    /** A bomb going off at (x, y), s seconds ago: a flash, a fireball, smoke, bits flying. */
    function explosion(x, y, s) {
        if (s < 0 || s > 2.2) return;
        if (s < 0.12) { l.globalAlpha = 1 - s / 0.12; R(0, 0, W, H, '#fff6d0'); l.globalAlpha = 1; }
        const r = Math.min(1, s / 0.35) * 22 * (s < 0.6 ? 1 : Math.max(0, 1 - (s - 0.6) / 0.8));
        if (r > 0.5) {
            l.save(); l.globalCompositeOperation = 'lighter';
            for (const [k, c] of [[1, '#ff4a10'], [0.75, '#ffa020'], [0.45, '#fff2a0']]) {
                l.fillStyle = c; l.globalAlpha = 0.85;
                const rr = r * k, hy = Math.round(rr * 0.8);
                for (let yy = -hy; yy <= hy; yy++) { const w = Math.sqrt(Math.max(0, rr * rr - (yy / 0.8) ** 2)); l.fillRect(Math.round(x - w), Math.round(y - 8) + yy, Math.round(w * 2), 1); }
            }
            l.restore();
        }
        l.fillStyle = '#3a3438';
        for (let i = 0; i < 8; i++) {
            const a = hash(i + 3) * Math.PI * 2, d = 6 + s * 26, k = Math.max(0, 1 - s / 2.2);
            puff(x + Math.cos(a) * d, y - 10 + Math.sin(a) * d * 0.5 - s * 10, 5 + s * 6, 3 + s * 4, 0.9 * k);
        }
        l.globalAlpha = 1;
        for (let i = 0; i < 14; i++) {                                                       // bits flying out and falling
            const a = hash(i + 50) * Math.PI * 2, v = 40 + hash(i + 51) * 50, bx = x + Math.cos(a) * v * s, by = y - 8 - Math.abs(Math.sin(a)) * v * s + 70 * s * s;
            if (by > y + 6) continue;
            R(bx, by, 1, 1, i % 3 ? '#2a2a2a' : '#ff9020');
        }
    }
    /** Something heavy landing at (x, y), s seconds ago: a ring across the floor, cracks, dust. */
    function shockwave(x, y, s) {
        if (s < 0 || s > 1.4) return;
        const k = s / 0.6, a = Math.max(0, 1 - s / 1.4);
        if (k < 1) {
            l.strokeStyle = 'rgba(255,240,200,' + (0.9 * (1 - k)) + ')'; l.lineWidth = 2;
            l.beginPath(); l.ellipse(x, y, 4 + k * 34, 2 + k * 15, 0, 0, Math.PI * 2); l.stroke();
            l.strokeStyle = 'rgba(255,200,80,' + (0.7 * (1 - k)) + ')'; l.lineWidth = 1;
            l.beginPath(); l.ellipse(x, y, 2 + k * 22, 1 + k * 9, 0, 0, Math.PI * 2); l.stroke();
        }
        l.globalAlpha = a;
        for (let i = 0; i < 8; i++) {                                                        // cracks
            const ang = i / 8 * Math.PI * 2 + 0.3;
            for (let j = 2; j < 9; j++) R(x + Math.cos(ang) * j * 1.6 + (hash(i * 9 + j) - 0.5), y + Math.sin(ang) * j * 0.7, 1, 1, '#1a1018');
        }
        l.fillStyle = '#c8b8a0';
        for (let i = 0; i < 6; i++) puff(x + (i - 2.5) * (4 + s * 10), y - 2 - s * 6, 3 + s * 3, 1.5 + s * 1.5, 0.5 * a);
        l.globalAlpha = 1;
    }

    /** The stage screen's picture area, in room pixels (the video channel goes here). */
    const SCREEN = { x: 152, y: 8, w: 56, h: 26 };
    /** Where the video channel plays: the right-hand screen while live, the middle of the stage off air. */
    const screenFor = (live) => (live ? SCREEN : CENTRE_TV);
    function screenAt(live, k) {
        if (!live) return CENTRE_TV;
        const e = Math.max(0, Math.min(1, k)), m = e * e * (3 - 2 * e), lerp = (a, b) => Math.round(a + (b - a) * m);
        return { x: lerp(SCREEN.x, CENTRE_TV.x), y: lerp(SCREEN.y, CENTRE_TV.y), w: lerp(SCREEN.w, CENTRE_TV.w), h: lerp(SCREEN.h, CENTRE_TV.h) };
    }
    function star(x, y, t) {
        y = Math.round(y + Math.sin(t * 3));
        R(x, y - 3, 1, 1, '#ffe14d'); R(x - 1, y - 2, 3, 1, '#ffe14d'); R(x - 3, y - 1, 7, 1, '#ffd21a'); R(x - 2, y, 5, 1, '#ffd21a');
        R(x - 2, y + 1, 2, 1, '#e8b400'); R(x + 1, y + 1, 2, 1, '#e8b400'); R(x - 3, y + 2, 1, 1, '#e8b400'); R(x + 3, y + 2, 1, 1, '#e8b400');
    }
    /** The magic flash someone comes back in (k 0–1). */
    function sparkle(x, y, k) {
        l.save();
        l.globalAlpha = Math.max(0, 1 - k);
        const r = 3 + k * 16;
        for (let i = 0; i < 8; i++) {
            const a = i / 8 * Math.PI * 2 + k * 2;
            R(x + Math.cos(a) * r, y - 8 + Math.sin(a) * r * 0.7, 2, 2, ['#ffffff', '#ffe14d', '#b88cf2', '#7ef0ff'][i % 4]);
        }
        l.globalAlpha = Math.max(0, 0.8 - k * 1.6);
        R(x - 6, y - 18, 12, 18, '#ffffff');
        l.restore();
    }


    /* =========================================================
       THE KART RACE — behind the kart (engine/hall-kart.js)
       The track is drawn once, flat, into a texture (a pixel for every K7.s
       of the track's units); each frame the floor is that texture seen from
       a camera just behind and above the kart, a row of the screen at a time,
       and the karts are sprites shrunk with how far away they are.
       ========================================================= */
    const K7 = { hor: 58, focal: 110, camH: 100, back: 180, s: 4, size: 2400 };
    // A track's colours (engine/hall-kart.js TRACKS look); the Neon Loop's if it has none.
    const LOOK0 = { void: '#0d0a1a', dots: ['#1a1430', '#2a2050'], barrier: ['#39e6ff', '#ff4fd8'], tiles: ['#2a1f48', '#3a2a66', '#4a3680'],
        kerb: ['#ffffff', '#e8343c'], road: ['#3a3846', '#44424f', '#6a6878'], sky: ['#07051a', '#3a1a5a'], haze: [70, 30, 110],
        city: ['#140e22', '#1a1228', '#2e2448'], lights: ['#ff4fd8', '#39e6ff'], stars: '#c8c0ff', moon: '#fff3c8' };
    const lookOf = (track) => ({ ...LOOK0, ...((track && track.look) || {}) });
    /** The track's texture: the ground, the barrier, the run-off, kerbs, road, the start line. */
    function kartTex(track) {
        const S = K7.s, N = Math.ceil(K7.size / S), c = document.createElement('canvas'), L = lookOf(track);
        c.width = c.height = N;
        const g = c.getContext('2d'), P = track.path, w = track.w / S, wall = track.wall / S;
        g.fillStyle = L.void; g.fillRect(0, 0, N, N);
        for (let i = 0; i < 900; i++) { g.fillStyle = L.dots[i % 3 ? 0 : 1]; g.fillRect((i * 97) % N, (i * 61 + (i >> 3) * 13) % N, 1, 1); }
        const road = () => { g.beginPath(); g.moveTo(P[0] / S, P[1] / S); for (let i = 2; i < P.length; i += 2) g.lineTo(P[i] / S, P[i + 1] / S); g.closePath(); };
        g.lineJoin = 'round'; g.lineCap = 'round';
        const tile = document.createElement('canvas'); tile.width = tile.height = 20;
        const tg = tile.getContext('2d');
        tg.fillStyle = L.tiles[0]; tg.fillRect(0, 0, 20, 20); tg.fillStyle = L.tiles[1]; tg.fillRect(0, 0, 10, 10); tg.fillRect(10, 10, 10, 10);
        tg.fillStyle = L.tiles[2]; tg.fillRect(0, 0, 10, 1); tg.fillRect(10, 10, 10, 1);
        road(); g.strokeStyle = L.barrier[0]; g.lineWidth = 2 * wall + 2 * w + 4; g.stroke();
        road(); g.strokeStyle = L.barrier[1]; g.lineWidth = 2 * wall + 2 * w + 1; g.stroke();
        road(); g.strokeStyle = g.createPattern(tile, 'repeat'); g.lineWidth = 2 * wall + 2 * w - 1; g.stroke();
        road(); g.strokeStyle = L.kerb[0]; g.lineWidth = 2 * w + 6; g.stroke();
        road(); g.strokeStyle = L.kerb[1]; g.setLineDash([6, 6]); g.stroke(); g.setLineDash([]);
        road(); g.strokeStyle = L.road[0]; g.lineWidth = 2 * w; g.stroke();
        road(); g.strokeStyle = L.road[1]; g.lineWidth = 2 * w - 14; g.stroke();
        road(); g.strokeStyle = L.road[2]; g.lineWidth = 1; g.setLineDash([8, 10]); g.stroke(); g.setLineDash([]);
        // Asphalt grain: specks of light and dark scattered over the road (the same every time).
        let seed = 7;
        const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
        const n2 = P.length / 2;
        for (let i = 0; i < n2; i++) for (let k = 0; k < 6; k++) {
            const off = (rnd() * 2 - 1) * (w - 2), j = (i + 1) % n2, ax = P[i * 2], ay = P[i * 2 + 1], dx = P[j * 2] - ax, dy = P[j * 2 + 1] - ay, d = Math.hypot(dx, dy) || 1;
            g.fillStyle = rnd() < 0.5 ? 'rgba(255,255,255,0.10)' : 'rgba(0,0,0,0.18)';
            g.fillRect(Math.round(ax / S - dy / d * off + rnd() * dx / S), Math.round(ay / S + dx / d * off + rnd() * dy / S), 1, 1);
        }
        // The start line: two rows of checks across the road.
        const a = Math.atan2(P[3] - P[1], P[2] - P[0]);
        g.save(); g.translate(P[0] / S, P[1] / S); g.rotate(a);
        for (let j = -Math.ceil(w); j < w; j += 3) for (let k = 0; k < 2; k++) { g.fillStyle = ((j / 3 | 0) + k) % 2 ? '#ffffff' : '#111111'; g.fillRect(-3 + k * 3, j, 3, 3); }
        g.restore();
        // The grid: a painted box for each starting place behind the line (engine/hall-kart.js grid()).
        g.strokeStyle = 'rgba(255,255,255,0.55)'; g.lineWidth = 1;
        for (let row = 0; row < 4; row++) {
            const idx = n2 - (row + 1) * 3, j = (idx + 1) % n2, ga = Math.atan2(P[j * 2 + 1] - P[idx * 2 + 1], P[j * 2] - P[idx * 2]);
            for (const side of [-1, 1]) {
                g.save(); g.translate(P[idx * 2] / S - Math.sin(ga) * side * w * 0.42, P[idx * 2 + 1] / S + Math.cos(ga) * side * w * 0.42); g.rotate(ga);
                g.beginPath(); g.moveTo(4, -6); g.lineTo(-3, -6); g.lineTo(-3, 6); g.lineTo(4, 6); g.stroke();
                g.restore();
            }
        }
        const data = new Uint32Array(g.getImageData(0, 0, N, N).data.buffer);
        return { canvas: c, data, n: N, s: S, void: data[0], look: L };
    }
    let floorImg = null, floor32 = null, skyline = null, skyFor = null;
    /** The floor, from the camera {x, y, a}. */
    function kartFloor(ctx, tex, cam) {
        const rows = H - K7.hor;
        if (!floorImg) { floorImg = ctx.createImageData(W, rows); floor32 = new Uint32Array(floorImg.data.buffer); }
        const ca = Math.cos(cam.a), sa = Math.sin(cam.a), n = tex.n, s = tex.s, d = tex.data, vd = tex.void;
        for (let r = 0; r < rows; r++) {
            const z = K7.camH * K7.focal / (r + 0.5), k = z / K7.focal;
            const dx = -sa * k, dy = ca * k;
            let wx = cam.x + ca * z - dx * W / 2, wy = cam.y + sa * z - dy * W / 2, o = r * W;
            for (let x = 0; x < W; x++, wx += dx, wy += dy) {
                const tx = Math.floor(wx / s), ty = Math.floor(wy / s);
                floor32[o++] = tx >= 0 && ty >= 0 && tx < n && ty < n ? d[ty * n + tx] : vd;
            }
        }
        ctx.putImageData(floorImg, 0, K7.hor);
        // Haze where the floor meets the sky.
        const hz = ctx.createLinearGradient(0, K7.hor, 0, K7.hor + 22), [hr, hg, hb] = (tex.look || LOOK0).haze;
        hz.addColorStop(0, 'rgba(' + hr + ',' + hg + ',' + hb + ',0.95)'); hz.addColorStop(1, 'rgba(' + hr + ',' + hg + ',' + hb + ',0)');
        ctx.fillStyle = hz; ctx.fillRect(0, K7.hor, W, 22);
    }
    /** The sky over the track (its colours: tex.look): stars, a moon and a city of speakers and towers that turns as you do. */
    function kartSky(ctx, a, t, tex) {
        l = ctx;
        const L = (tex && tex.look) || LOOK0, g = ctx.createLinearGradient(0, 0, 0, K7.hor);
        g.addColorStop(0, L.sky[0]); g.addColorStop(1, L.sky[1]);
        ctx.fillStyle = g; ctx.fillRect(0, 0, W, K7.hor);
        const off = ((-a / (Math.PI * 2)) * 480 % 480 + 480) % 480;
        for (let i = 0; i < 40; i++) {
            const x = ((i * 53 + off * 0.5) % 480 + 480) % 480 - 120, y = (i * 29) % (K7.hor - 20);
            if (x >= 0 && x < W) R(x, y, 1, 1, (i + Math.floor(t * 2)) % 7 ? L.stars : '#ffffff');
        }
        const mx = ((330 + off * 0.5) % 480 + 480) % 480 - 120;
        if (mx > -12 && mx < W + 12) { R(mx - 4, 8, 9, 9, L.moon); R(mx - 5, 10, 11, 5, L.moon); R(mx - 1, 10, 3, 2, 'rgba(0,0,0,0.1)'); }
        if (skyFor !== L) { skyline = null; skyFor = L; }
        if (!skyline) {
            skyline = document.createElement('canvas'); skyline.width = 480; skyline.height = 30;
            const s = skyline.getContext('2d');
            let x = 0, i = 0;
            while (x < 480) {
                const bw = 10 + (i * 37) % 22, bh = 8 + (i * 53) % 20, spk = i % 5 === 2;
                s.fillStyle = L.city[spk ? 1 : 0]; s.fillRect(x, 30 - bh, bw, bh);
                if (spk) { s.fillStyle = L.city[2]; s.fillRect(x + bw / 2 - 3, 30 - bh + 3, 6, 6); s.fillRect(x + bw / 2 - 2, 30 - bh + 11, 4, 4); }
                else for (let wy = 30 - bh + 2; wy < 28; wy += 3) for (let wx = x + 2; wx < x + bw - 2; wx += 3) if ((wx * 7 + wy * 3 + i) % 5 === 0) { s.fillStyle = L.lights[(wx + wy) % 3 ? 0 : 1]; s.fillRect(wx, wy, 1, 1); }
                x += bw + (i * 11) % 4; i++;
            }
        }
        ctx.drawImage(skyline, Math.round(off - 480), K7.hor - 30); ctx.drawImage(skyline, Math.round(off), K7.hor - 30);
    }
    /** Where (x, y) on the track lands on the screen from the camera: sx, sy (its foot), k (its size, 1 = the kart you drive). */
    function kartProject(cam, x, y) {
        const dx = x - cam.x, dy = y - cam.y, ca = Math.cos(cam.a), sa = Math.sin(cam.a);
        const z = dx * ca + dy * sa, side = -dx * sa + dy * ca;
        if (z < 30) return null;
        return { sx: W / 2 + side * K7.focal / z, sy: K7.hor + K7.camH * K7.focal / z, k: K7.back / z, z };
    }
    /**
     * A kart, its ground point at (x, y), about 26 wide: the driver (their look, sitting) in a kart in their shirt colour.
     * view: 0 from behind, 1 / -1 from the side (facing right / left), 2 from the front. o: { steer (-1–1), go (on the gas), boost }.
     * Returns the top of the driver's head.
     */
    function kart(ctx, look, x, y, view, t, o) {
        l = ctx; o = o || {};
        const L = look || {}, sh = SHIRT[L.shirt] || SHIRT[0], body = sh[0], lite = sh[1], dark = '#2a2834', tyre = '#18171f';
        x = Math.round(x); y = Math.round(y);
        const spin = Math.floor(t * 14) % 2, lean = Math.round((o.steer || 0) * 1.4);
        R(x - 12, y - 1, 25, 2, 'rgba(0,0,0,0.45)');
        const rider = (rx, ry, f) => person(ctx, L, { x: rx, y: ry, face: f, emote: 'sit', et: 0, t, noShadow: true });
        if (view === 0) {
            const t3 = o.t3 || 0;
            if (t3) {                                                        // turned a little: the side shows
                const sx = t3 > 0 ? x - 16 : x + 10;
                R(sx, y - 8, 7, 5, body); R(sx, y - 8, 7, 1, lite);
                R(t3 > 0 ? x - 18 : x + 14, y - 6, 5, 6, tyre);
            }
            // Fat tyres with treads rolling.
            for (const tx of [x - 14, x + 9]) { R(tx, y - 8, 6, 8, '#000'); R(tx + 1, y - 7, 4, 7, tyre); for (let k = 0; k < 3; k++) R(tx + 1, y - 7 + ((k * 3 + spin * 2) % 7), 4, 1, '#3a3846'); R(tx + 1, y - 7, 1, 7, '#2a2834'); }
            rider(x + lean, y - 6, t3 < 0 ? -1 : 1);
            // From behind: the back of their head (hair, or a bare head).
            const hc = L.hair ? (HAIR_COLOR[L.hairColor] || HAIR_COLOR[0]) : (SKIN[L.skin] || SKIN[0]);
            R(x + lean - 3, y - 19, 7, 4, hc); R(x + lean - 3, y - 15, 7, 1, SKIN[L.skin] || SKIN[0]);
            R(x - 6, y - 12, 13, 4, dark); R(x - 6, y - 12, 13, 1, '#3a3846');
            // The body: outlined, a racing stripe down the middle, a number plate, the tail lights.
            R(x - 10, y - 10, 21, 8, '#000');
            R(x - 9, y - 9, 19, 6, body); R(x - 9, y - 9, 19, 1, lite); R(x - 9, y - 4, 19, 1, 'rgba(0,0,0,0.35)');
            R(x - 1, y - 9, 3, 5, lite); R(x, y - 9, 1, 5, '#ffffff');
            R(x - 4, y - 7, 9, 3, '#000'); R(x - 3, y - 7, 7, 2, '#f4f2e8'); R(x - 2, y - 7, 1, 2, '#1a1430'); R(x + 1, y - 7, 2, 1, '#1a1430'); R(x + 2, y - 6, 1, 1, '#1a1430');
            R(x - 10, y - 4, 21, 2, dark); R(x - 10, y - 4, 21, 1, '#4a4858');
            R(x - 9, y - 8, 2, 2, '#ff4040'); R(x + 8, y - 8, 2, 2, '#ff4040'); R(x - 9, y - 8, 1, 1, '#ffb0b0'); R(x + 8, y - 8, 1, 1, '#ffb0b0');
            // Chrome exhausts.
            for (const ex of [x - 6, x + 4]) { R(ex, y - 4, 3, 2, '#c8c4d0'); R(ex + 1, y - 3, 1, 1, '#1a1430'); R(ex, y - 4, 3, 1, '#ffffff'); }
            // The rear wing, up on two struts.
            R(x - 7, y - 13, 1, 4, '#000'); R(x + 7, y - 13, 1, 4, '#000');
            R(x - 11, y - 15, 23, 3, '#000'); R(x - 10, y - 14, 21, 1, body); R(x - 10, y - 14, 21, 1, lite); R(x - 2, y - 14, 5, 1, '#ffffff');
            if (o.boost) {                                                   // a boost: long blue flames
                const fl = 3 + spin * 2;
                R(x - 6, y - 2, 3, fl, '#7ef0ff'); R(x + 4, y - 2, 3, fl, '#7ef0ff'); R(x - 6, y - 2, 3, 1, '#ffffff'); R(x + 4, y - 2, 3, 1, '#ffffff');
            } else if (o.go && spin) { R(x - 6, y - 2, 3, 2, '#ffb020'); R(x + 4, y - 2, 3, 2, '#ffb020'); R(x - 5, y - 2, 1, 1, '#ffe14d'); R(x + 5, y - 2, 1, 1, '#ffe14d'); }
            if (o.drift) for (let i = 0; i < 3; i++) { l.globalAlpha = 0.5 - i * 0.12; R(x - 15 - i * 2 + ((t * 30 + i) % 2), y - 2 - i * 2, 3, 2, '#d8d4e4'); R(x + 13 + i * 2 - ((t * 30 + i) % 2), y - 2 - i * 2, 3, 2, '#d8d4e4'); l.globalAlpha = 1; }
            return y - 21;
        }
        if (view === 2) {
            for (const tx of [x - 13, x + 9]) { R(tx, y - 7, 5, 7, '#000'); R(tx + 1, y - 6, 3, 6, tyre); R(tx + 1, y - 6 + spin * 2, 3, 1, '#3a3846'); }
            rider(x, y - 6, 1);
            R(x - 9, y - 9, 19, 7, '#000');
            R(x - 8, y - 8, 17, 5, body); R(x - 8, y - 8, 17, 1, lite); R(x - 1, y - 8, 3, 5, lite);
            R(x - 7, y - 7, 3, 2, '#fff6a0'); R(x + 5, y - 7, 3, 2, '#fff6a0'); R(x - 7, y - 7, 1, 1, '#ffffff'); R(x + 5, y - 7, 1, 1, '#ffffff');
            R(x - 11, y - 3, 23, 2, '#000'); R(x - 10, y - 3, 21, 1, dark); R(x - 10, y - 3, 21, 1, '#4a4858');
            return y - 21;
        }
        const f = view < 0 ? -1 : 1;
        R(x - 6 * f - (f < 0 ? 2 : 0), y - 11, 3, 4, dark);               // the seat back
        rider(x - 2 * f, y - 5, f);
        R(x - 14, y - 8, 28, 6, '#000');
        R(x - 13, y - 7, 26, 4, body); R(x - 13, y - 7, 26, 1, lite); R(x - 13, y - 5, 26, 1, lite);
        R(x - 2, y - 7, 5, 4, '#000'); R(x - 1, y - 7, 3, 3, '#f4f2e8'); R(x, y - 6, 1, 2, '#1a1430');   // a number roundel
        R(f > 0 ? x + 13 : x - 15, y - 6, 2, 3, body);                       // the nose
        R(f > 0 ? x - 15 : x + 12, y - 10, 3, 2, dark); R(f > 0 ? x - 14 : x + 13, y - 8, 1, 2, dark);     // the wing
        const back = x - 10 * f, front = x + 8 * f;
        for (const wx of [back, front]) { R(wx - 2, y - 4, 5, 4, tyre); R(wx - 1 + spin, y - 3, 1, 2, '#3a3846'); }
        if (o.boost) { const fl = 4 + spin * 2; R(f > 0 ? x - 13 - fl : x + 13, y - 6, fl, 2, '#7ef0ff'); }
        if (o.drift) { l.globalAlpha = 0.45; R(back - 5 * f - 2, y - 3 - spin, 4, 2, '#d8d4e4'); l.globalAlpha = 1; }
        return y - 20;
    }
    /** A boost: streaks flying past at the sides (blue for a nitro). */
    function kartSpeed(ctx, t, nitro) {
        l = ctx;
        for (let i = 0; i < 10; i++) {
            const side = i % 2 ? 1 : -1, k = ((t * 3 + i * 0.37) % 1), y = K7.hor + 6 + ((i * 37) % (H - K7.hor - 10)), len = 6 + k * 18;
            const x = side < 0 ? 4 + k * 30 : W - 4 - k * 30 - len;
            l.globalAlpha = 0.25 + k * 0.5; R(x, y, len, 1, nitro ? '#7ef0ff' : '#ffffff'); l.globalAlpha = 1;
        }
    }
    /** The nitro gauge, bottom right: the bar filling as you drift, and a slot for each nitro you have. */
    function kartGauge(ctx, x, y, gauge, have, max, t, gotAt) {
        l = ctx;
        R(x - 1, y - 1, 48, 8, '#000000'); R(x, y, 46, 6, '#1a1430');
        const col = gauge > 0.66 ? '#7ef0ff' : gauge > 0.33 ? '#ffb020' : '#ffe14d';
        R(x, y, Math.round(30 * gauge), 6, col); R(x, y, Math.round(30 * gauge), 1, '#ffffff');
        for (let i = 0; i < max; i++) {
            const sx = x + 32 + i * 7, on = i < have, flash = on && gotAt && t - gotAt < 0.6 && i === have - 1 && Math.floor(t * 12) % 2;
            R(sx, y, 6, 6, on ? (flash ? '#ffffff' : '#ff4fd8') : '#3a2a66');
            if (on) R(sx + 2, y + 1, 2, 4, '#ffe14d');
        }
    }
    /* Scenery: what stands outside the barrier, each track its own (and chevrons on the tight corners, an arch
       over the start). Each is drawn once into a canvas of its own, feet at the bottom middle, and scaled with
       distance like the karts (k = 1: as big as the kart you drive). */
    const DECOS = { neon: ['speaker', 'neonpole'], sunset: ['palm', 'cactus'], frost: ['pine', 'snowman'], burger: ['burger', 'ketchup'], crop: ['corn', 'silo'], static: ['tower', 'crt'] };
    const ANIMATED = { speaker: 1, neonpole: 1, tower: 1, crt: 1 };
    const decoCache = new Map();
    /** Where the scenery goes along a track: every few points, either side, out past the barrier (never on another stretch). */
    function kartDecos(track) {
        const P = track.path, n = P.length / 2, R0 = track.w + track.wall + 60, kinds = DECOS[track.id] || DECOS.neon, out = [];
        const nearest = (x, y) => { let d = Infinity; for (let i = 0; i < n; i++) d = Math.min(d, Math.hypot(P[i * 2] - x, P[i * 2 + 1] - y)); return d; };
        const dirAt = (i) => { const j = (i + 1) % n; return Math.atan2(P[j * 2 + 1] - P[i * 2 + 1], P[j * 2] - P[i * 2]); };
        for (let i = 6; i < n - 2; i += 7) {
            const a = dirAt(i), side = (i / 7 | 0) % 2 ? 1 : -1, x = P[i * 2] - Math.sin(a) * side * R0, y = P[i * 2 + 1] + Math.cos(a) * side * R0;
            if (nearest(x, y) < R0 - 12 || x < 30 || y < 30 || x > 2370 || y > 2370) continue;
            out.push({ x, y, kind: kinds[(i / 7 | 0) % 2 ? 0 : 1] });
        }
        // Chevrons on the outside of the tight bends, pointing the way it turns.
        for (let i = 0; i < n; i += 3) {
            const turn = Math.atan2(Math.sin(dirAt((i + 4) % n) - dirAt((i - 4 + n) % n)), Math.cos(dirAt((i + 4) % n) - dirAt((i - 4 + n) % n)));
            if (Math.abs(turn) < 0.5) continue;
            const a = dirAt(i), side = turn > 0 ? -1 : 1, r = track.w + track.wall + 14, x = P[i * 2] - Math.sin(a) * side * r, y = P[i * 2 + 1] + Math.cos(a) * side * r;
            if (nearest(x, y) < r - 6) continue;
            out.push({ x, y, kind: 'chevron', turn: turn > 0 ? 1 : -1 });
        }
        out.push({ x: P[0], y: P[1], kind: 'arch', a: dirAt(0) });
        return out;
    }
    /** One piece of scenery's canvas (cached; the animated ones twice a second). */
    function decoCanvas(kind, look, t, turn) {
        const frame = ANIMATED[kind] ? Math.floor(t * 4) % 2 : 0, key = kind + frame + (turn || '') + (look ? look.barrier[0] : '');
        let c = decoCache.get(key);
        if (c) return c;
        const arch = kind === 'arch';
        c = document.createElement('canvas'); c.width = arch ? 150 : 40; c.height = arch ? 64 : 48;
        const sv = l; l = c.getContext('2d');
        const fx = c.width / 2, fy = c.height - 2, L = look || {}, b0 = (L.barrier || ['#39e6ff'])[0], b1 = (L.barrier || ['', '#ff4fd8'])[1];
        const disc = (cx, cy, r, col) => { l.fillStyle = col; l.beginPath(); l.arc(cx, cy, r, 0, Math.PI * 2); l.fill(); };
        R(fx - 8, fy - 1, 16, 2, 'rgba(0,0,0,0.35)');
        switch (kind) {
            case 'speaker':      // a speaker stack, cones thumping, a neon edge
                R(fx - 8, fy - 30, 16, 30, '#000'); R(fx - 7, fy - 29, 14, 28, '#1a1228');
                R(fx - 7, fy - 29, 14, 1, frame ? b1 : b0); R(fx - 7, fy - 2, 14, 1, frame ? b0 : b1);
                disc(fx, fy - 21, frame ? 5 : 4, '#2e2448'); disc(fx, fy - 21, 2, '#4a3870'); disc(fx, fy - 8, frame ? 6 : 5, '#2e2448'); disc(fx, fy - 8, 2, '#4a3870'); break;
            case 'neonpole':     // a pole with a neon bar, buzzing
                R(fx - 1, fy - 34, 2, 34, '#2a2834'); R(fx - 7, fy - 36, 14, 4, '#000');
                R(fx - 6, fy - 35, 12, 2, frame ? b0 : b1); l.globalAlpha = 0.3; R(fx - 9, fy - 38, 18, 8, frame ? b0 : b1); l.globalAlpha = 1; break;
            case 'palm':
                for (let k = 0; k < 7; k++) R(fx - 1 + Math.round(Math.sin(k * 0.4) * 2), fy - 4 - k * 4, 3, 4, k % 2 ? '#8a5a2a' : '#6a4420');
                for (const [dx, dy] of [[-10, 2], [10, 2], [-7, -3], [7, -3], [0, -5]]) { l.strokeStyle = '#2f8f48'; l.lineWidth = 2; l.beginPath(); l.moveTo(fx, fy - 32); l.quadraticCurveTo(fx + dx * 0.6, fy - 36 + dy, fx + dx, fy - 30 + dy + 4); l.stroke(); }
                disc(fx - 1, fy - 31, 2, '#7a4a20'); disc(fx + 2, fy - 31, 2, '#7a4a20'); break;
            case 'cactus':
                R(fx - 2, fy - 24, 5, 24, '#2f8f48'); R(fx - 8, fy - 16, 4, 8, '#2f8f48'); R(fx - 8, fy - 9, 7, 3, '#2f8f48'); R(fx + 4, fy - 20, 4, 9, '#2f8f48'); R(fx + 2, fy - 12, 6, 3, '#2f8f48');
                R(fx - 1, fy - 24, 1, 24, '#4fd36e'); R(fx - 2, fy - 25, 5, 1, '#ff8ac8'); break;
            case 'pine':
                R(fx - 1, fy - 6, 3, 6, '#5a3a20');
                for (let k = 0; k < 4; k++) { const wd = 16 - k * 3, yy = fy - 8 - k * 7; l.fillStyle = '#1f6a3a'; l.beginPath(); l.moveTo(fx - wd / 2, yy); l.lineTo(fx + wd / 2, yy); l.lineTo(fx, yy - 10); l.fill(); R(fx - wd / 2 + 1, yy - 1, wd - 2, 1, '#ffffff'); }
                break;
            case 'snowman':
                disc(fx, fy - 6, 6, '#ffffff'); disc(fx, fy - 16, 5, '#ffffff'); disc(fx, fy - 24, 4, '#ffffff');
                R(fx - 1, fy - 25, 1, 1, '#000'); R(fx + 1, fy - 25, 1, 1, '#000'); R(fx, fy - 23, 3, 1, '#ff8a2a');
                R(fx - 4, fy - 29, 8, 1, '#1a1a1a'); R(fx - 3, fy - 33, 6, 4, '#1a1a1a'); R(fx - 3, fy - 30, 6, 1, '#c8432f');
                R(fx - 1, fy - 17, 1, 1, '#000'); R(fx - 1, fy - 14, 1, 1, '#000'); break;
            case 'burger':       // a giant burger on a pole
                R(fx - 1, fy - 20, 2, 20, '#4a4858');
                R(fx - 10, fy - 34, 20, 5, '#e8a040'); R(fx - 9, fy - 35, 18, 1, '#f0b860'); R(fx - 6, fy - 33, 1, 1, '#fff6d0'); R(fx + 3, fy - 33, 1, 1, '#fff6d0');
                R(fx - 11, fy - 29, 22, 2, '#4fd36e'); R(fx - 10, fy - 27, 20, 2, '#ffd34a'); R(fx - 10, fy - 25, 20, 3, '#6a3a20'); R(fx - 10, fy - 22, 20, 3, '#e8a040'); break;
            case 'ketchup':
                R(fx - 4, fy - 22, 9, 22, '#000'); R(fx - 3, fy - 21, 7, 21, '#e8343c'); R(fx - 2, fy - 21, 1, 21, '#ff6a6a');
                R(fx - 2, fy - 26, 5, 5, '#ffffff'); R(fx, fy - 29, 1, 3, '#ffffff'); R(fx - 2, fy - 14, 5, 4, '#fff6d0'); break;
            case 'corn':
                R(fx - 1, fy - 34, 2, 34, '#4f8a2a');
                for (const [dx, yy] of [[-6, 10], [6, 16], [-6, 22], [6, 28]]) { l.strokeStyle = '#3f8a2a'; l.lineWidth = 2; l.beginPath(); l.moveTo(fx, fy - yy); l.lineTo(fx + dx, fy - yy + 4); l.stroke(); }
                R(fx + 1, fy - 26, 3, 7, '#ffd34a'); R(fx + 1, fy - 26, 1, 7, '#ffe98a'); break;
            case 'silo':
                R(fx - 7, fy - 30, 14, 30, '#8a8a96'); R(fx - 7, fy - 30, 3, 30, '#a8a8b4'); disc(fx, fy - 30, 7, '#a8a8b4');
                for (let k = 0; k < 5; k++) R(fx - 7, fy - 26 + k * 5, 14, 1, '#6a6a76'); break;
            case 'tower':        // an antenna tower, its light blinking
                l.strokeStyle = '#33ff66'; l.lineWidth = 1;
                l.beginPath(); l.moveTo(fx - 7, fy); l.lineTo(fx, fy - 40); l.lineTo(fx + 7, fy); l.stroke();
                for (let k = 1; k < 6; k++) { const yy = fy - k * 7, wd = 7 - k * 1.2; l.beginPath(); l.moveTo(fx - wd, yy); l.lineTo(fx + wd, yy - 3); l.stroke(); }
                if (frame) { disc(fx, fy - 41, 2, '#ff3b3b'); l.globalAlpha = 0.35; disc(fx, fy - 41, 5, '#ff3b3b'); l.globalAlpha = 1; } break;
            case 'crt':          // an old monitor, green static
                R(fx - 9, fy - 20, 18, 16, '#000'); R(fx - 8, fy - 19, 16, 14, '#1a2a1a'); R(fx - 6, fy - 17, 12, 10, '#062a06');
                for (let k = 0; k < 10; k++) R(fx - 6 + ((k * 5 + frame * 3) % 12), fy - 17 + ((k * 7) % 10), 1, 1, '#33ff66');
                R(fx - 3, fy - 4, 6, 4, '#1a2a1a'); break;
            case 'chevron':      // a sign with arrows, pointing round the bend
                R(fx - 1, fy - 12, 2, 12, '#4a4858'); R(fx - 10, fy - 22, 20, 11, '#000'); R(fx - 9, fy - 21, 18, 9, b0);
                for (let k = 0; k < 3; k++) { const cx = fx - 6 + k * 6, d = turn || 1; l.fillStyle = '#000'; l.beginPath(); l.moveTo(cx - 2 * d, fy - 20); l.lineTo(cx + 2 * d, fy - 17); l.lineTo(cx - 2 * d, fy - 14); l.lineTo(cx - 1 * d, fy - 17); l.fill(); }
                break;
            case 'arch': {       // over the start: two pillars and a chequered banner
                R(fx - 70, fy - 50, 6, 50, '#000'); R(fx + 64, fy - 50, 6, 50, '#000'); R(fx - 69, fy - 49, 4, 49, b0); R(fx + 65, fy - 49, 4, 49, b0);
                R(fx - 70, fy - 58, 140, 12, '#000');
                for (let k = 0; k < 34; k++) for (let r = 0; r < 2; r++) R(fx - 68 + k * 4, fy - 56 + r * 4, 4, 4, (k + r) % 2 ? '#ffffff' : '#111111');
                R(fx - 22, fy - 57, 44, 10, '#000'); R(fx - 21, fy - 56, 42, 8, b1);
                text(l, 'START', fx - 9, fy - 54, '#ffffff');
                break;
            }
        }
        l = sv;
        decoCache.set(key, c);
        if (decoCache.size > 200) decoCache.clear();
        return c;
    }
    /** The little map in the corner: the track, and a dot for every kart (yours bigger). */
    let miniOf = null;
    function kartMini(ctx, track, x0, y0, size, dots) {
        if (!miniOf || miniOf.track !== track || miniOf.size !== size) {
            const c = document.createElement('canvas'); c.width = c.height = size;
            const g = c.getContext('2d'), P = track.path, k = size / K7.size;
            g.fillStyle = 'rgba(10,6,24,0.55)'; g.fillRect(0, 0, size, size);
            g.beginPath(); g.moveTo(P[0] * k, P[1] * k); for (let i = 2; i < P.length; i += 2) g.lineTo(P[i] * k, P[i + 1] * k); g.closePath();
            g.strokeStyle = '#c8c4d0'; g.lineWidth = 2; g.lineJoin = 'round'; g.stroke();
            g.fillStyle = '#ffffff'; g.fillRect(Math.round(P[0] * k) - 1, Math.round(P[1] * k) - 1, 3, 3);
            miniOf = { track, size, c };
        }
        ctx.drawImage(miniOf.c, x0, y0);
        l = ctx;
        const k = size / K7.size;
        for (const d of dots) { const s = d.me ? 3 : 2; R(x0 + d.x * k - s / 2, y0 + d.y * k - s / 2, s, s, d.me ? '#000' : 'rgba(0,0,0,0.6)'); R(x0 + d.x * k - s / 2 + (d.me ? 0.5 : 0), y0 + d.y * k - s / 2, s - (d.me ? 1 : 0), s - (d.me ? 1 : 0), d.c); }
    }

    window.HallArt = { W, H, FLOOR, FREE, SCREEN, screenFor, screenAt, deskX, PARTS, randomLook, room, lights, fxBack, person, aura, AURA_COLORS, HOST_MOUTH: { x: RX + 4, y: RY + 14 },
        host: (ctx, t, air) => { l = ctx; host(t, air); },
        centre: (ctx, t, air, info) => { l = ctx; centre(t, air, info); },
        entrance: (ctx, t, left, secs, air, info) => { l = ctx; entrance(t, left, secs, air, info); },
        introOver: (ctx, t, left, secs, screenOnly) => { l = ctx; introOver(t, left, secs, screenOnly); },
        ENTRANCE,
        cameo: (ctx, t, talking, k, tag) => { l = ctx; return cameo(t, talking, k, tag); },
        speakerBox: (ctx, t, side, slot, k, talking, name, who, strip) => { l = ctx; const r = speakerBox(t, side, slot, k, talking, name, who, strip || '#d0302a'); l = ctx; return r; },
        star: (ctx, x, y, t) => { l = ctx; star(x, y, t); },
        sparkle: (ctx, x, y, k) => { l = ctx; sparkle(x, y, k); },
        explosion: (ctx, x, y, s) => { l = ctx; explosion(x, y, s); },
        shockwave: (ctx, x, y, s) => { l = ctx; shockwave(x, y, s); },
        alienHead, ufo: (ctx, x, y, t, beam, reach) => { l = ctx; ufo(x, y, t, beam, reach); },
        cropCircle: (ctx, x, y, a) => { l = ctx; cropCircle(x, y, a); },
        afkFlag: (ctx, x, top, t) => { l = ctx; afkFlag(x, top, t); },
        crt: (ctx, x, y, t, game) => { l = ctx; return crt(x, y, t, game); },
        snackUp, sipUp,
        K7, kartTex, kartFloor, kartSky, kartProject, kart, kartMini, kartSpeed, kartGauge, kartDecos, decoCanvas };
})();
